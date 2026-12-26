import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";

type Token = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

const TIMEOUT_MS = 30000;
const SLOT = 8;
const CAPACITY = 1024 * 1024;

const PARSER_WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const { spawn } = require("node:child_process");
const { Atomics, Int32Array, Buffer } = globalThis;
const control = new Int32Array(workerData.shared, 0, 2);
const bytes = Buffer.from(workerData.shared, ${SLOT});
let child = null;

function releaseChild() {
  if (!child) return;
  const current = child;
  child = null;
  if (current.exitCode === null && !current.killed) current.kill();
}

function ensureChild() {
  if (child && child.exitCode === null && !child.killed && child.stdin && child.stdout) return child;
  releaseChild();
  const next = spawn(workerData.command, [workerData.script], {
    stdio: ["pipe", "pipe", "ignore"],
    env: workerData.env,
  });
  next.stdout.setEncoding("utf8");
  next.on("error", () => {});
  next.stdin.on("error", () => {});
  next.stdout.on("error", () => {});
  child = next;
  return next;
}

function readLine(proc) {
  if (!proc.stdout || proc.exitCode !== null || proc.killed) return Promise.resolve(null);
  return new Promise((resolve) => {
    let buffer = "";
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      proc.stdout.off("data", onData);
      proc.stdout.off("end", onEnd);
      proc.off("exit", onEnd);
      resolve(value);
    };
    const onData = (chunk) => {
      buffer += chunk;
      const nl = buffer.indexOf("\\n");
      if (nl < 0) return;
      const rest = buffer.slice(nl + 1);
      if (rest) proc.stdout.unshift(rest);
      finish(buffer.slice(0, nl));
    };
    const onEnd = () => finish(null);
    proc.stdout.on("data", onData);
    proc.stdout.once("end", onEnd);
    proc.once("exit", onEnd);
    if (proc.exitCode !== null) finish(null);
  });
}

async function reply(state, text) {
  const encoded = Buffer.from(text || "");
  if (state === 2 && encoded.length <= bytes.length) bytes.set(encoded);
  Atomics.store(control, 1, state === 2 ? encoded.length : 0);
  Atomics.store(control, 0, state);
  Atomics.notify(control, 0);
}

parentPort.on("message", async (message) => {
  if (message === "release") {
    releaseChild();
    return;
  }
  const length = Atomics.load(control, 1);
  const line = bytes.subarray(0, length).toString("utf8");
  try {
    const proc = ensureChild();
    if (!proc.stdin || !proc.stdout) throw new Error("parser closed");
      const pending = readLine(proc);
      try {
        proc.stdin.write(line);
      } catch {
        throw new Error("parser closed");
      }
      const answer = await pending;
    if (answer == null) throw new Error("parser closed");
    await reply(2, answer);
  } catch {
    releaseChild();
    await reply(3, "");
  }
});
`;

type ParserSession = {
  command: string;
  pythonPath: string;
  worker: Worker;
  control: Int32Array;
  bytes: Buffer;
};

let session: ParserSession | null = null;

const PIN_PROBE = [
  "import importlib.metadata as metadata",
  "try:",
  "    ok = metadata.version('spacy') == '3.8.21' and metadata.version('en-core-web-sm') == '3.8.0'",
  "except metadata.PackageNotFoundError:",
  "    ok = False",
  "raise SystemExit(0 if ok else 1)",
].join("\n");

function parserEnv(): NodeJS.ProcessEnv {
  return { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1", PYTHONNOUSERSITE: "1" };
}

function helperPath(): string {
  return fileURLToPath(new URL("dependency_parser.py", import.meta.url));
}

function bundledPython(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  while (true) {
    const candidate = path.join(dir, "vendor", "cpython-3.13", "bin", "python3.13");
    if (existsSync(/* turbopackIgnore: true */ candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function interpreterHasPin(command: string): boolean {
  const probe = spawnSync(/* turbopackIgnore: true */ command, ["-c", PIN_PROBE], {
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    env: parserEnv(),
  });
  return probe.status === 0;
}

let selectedInterpreter: string | null = null;

/** The configured interpreter, or the bundled 3.13 when python3 cannot load the pin. */
export function parserCommand(): string {
  const configured = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  if (configured) return configured;
  if (selectedInterpreter) return selectedInterpreter;
  selectedInterpreter = interpreterHasPin("python3") ? "python3" : (bundledPython() ?? "python3");
  return selectedInterpreter;
}

function valid(token: Token): boolean {
  return Boolean(token)
    && Number.isInteger(token.i)
    && typeof token.text === "string"
    && typeof token.lemma === "string"
    && typeof token.pos === "string"
    && typeof token.tag === "string"
    && typeof token.dep === "string"
    && Number.isInteger(token.head)
    && typeof token.morph === "string";
}

function releaseSession(): void {
  if (!session) return;
  const current = session;
  session = null;
  current.worker.postMessage("release");
  void current.worker.terminate();
}

function ensureSession(command: string): ParserSession | null {
  const pythonPath = process.env.PYTHONPATH || "";
  if (session && session.command === command && session.pythonPath === pythonPath) return session;
  releaseSession();
  try {
    const shared = new SharedArrayBuffer(SLOT + CAPACITY);
    const worker = new Worker(PARSER_WORKER, {
      eval: true,
      workerData: {
        shared,
        command,
        script: helperPath(),
        env: parserEnv(),
      },
    });
    worker.unref();
    worker.on("error", () => {
      if (session?.worker === worker) session = null;
    });
    worker.on("exit", () => {
      if (session?.worker === worker) session = null;
    });
    session = { command, pythonPath, worker, control: new Int32Array(shared, 0, 2), bytes: Buffer.from(shared, SLOT) };
    return session;
  } catch {
    return null;
  }
}

/** Tokens for one question. Null when the parser cannot run or the record is not valid. */
export function askedTokens(question: string): Token[] | null {
  const command = parserCommand();
  const current = ensureSession(command);
  if (!current) return null;
  const request = Buffer.from(`${JSON.stringify({ question })}\n`);
  if (request.length > current.bytes.length) return null;
  current.bytes.set(request);
  Atomics.store(current.control, 1, request.length);
  Atomics.store(current.control, 0, 1);
  current.worker.postMessage("parse");
  const waited = Atomics.wait(current.control, 0, 1, TIMEOUT_MS);
  const state = Atomics.load(current.control, 0);
  if (waited === "timed-out" || state !== 2) {
    releaseSession();
    return null;
  }
  const length = Atomics.load(current.control, 1);
  const line = current.bytes.subarray(0, length).toString("utf8");
  Atomics.store(current.control, 0, 0);
  Atomics.notify(current.control, 0);
  let parsed: { tokens?: Token[] };
  try {
    parsed = JSON.parse(line) as { tokens?: Token[] };
  } catch {
    releaseSession();
    return null;
  }
  if (!Array.isArray(parsed.tokens) || parsed.tokens.some((token) => !valid(token))) {
    releaseSession();
    return null;
  }
  return parsed.tokens;
}
