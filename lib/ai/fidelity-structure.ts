/**
 * Withhold-only fidelity check. Active only when OPEN_ORDER_FIDELITY_STRUCTURE is exactly "1".
 * The decision reads the dependency structure from lib/ai/dependency_parser.py.
 * Selector-off does not start the parser. An unavailable parse withholds the claim.
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readSync, writeSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FIDELITY_STRUCTURE_ENV = "OPEN_ORDER_FIDELITY_STRUCTURE";

export type FidelityStructureAuthority = {
  citationLabel?: string | null;
  sectionContent?: string | null;
  documentCorpus?: string | null;
};

export type FidelityStructureResult = {
  ok: boolean;
  claims: number;
  codes: string[];
};

const KEPT: FidelityStructureResult = { ok: true, claims: 0, codes: [] };

export function fidelityStructureEnabled(): boolean {
  return process.env[FIDELITY_STRUCTURE_ENV] === "1";
}

type Worker = { child: ChildProcessWithoutNullStreams; buffer: string; command: string };

let worker: Worker | null = null;

function scriptPath(): string {
  return fileURLToPath(new URL("fidelity_structure.py", import.meta.url));
}

const PIN_PROBE = [
  "import importlib.metadata as metadata",
  "try:",
  "    import spacy",
  "    import en_core_web_sm",
  "    ok = spacy.__version__ == '3.8.21' and metadata.version('en-core-web-sm') == '3.8.0'",
  "except Exception:",
  "    ok = False",
  "raise SystemExit(0 if ok else 1)",
].join("\n");

function bundledPython(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  while (true) {
    const candidate = path.join(dir, "vendor", "cpython-3.13", "bin", "python3.13");
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function interpreterHasPin(command: string): boolean {
  const probe = spawnSync(command, ["-c", PIN_PROBE], { encoding: "utf8", timeout: 30000 });
  return probe.status === 0;
}

let selectedInterpreter: string | null = null;
let selectedKey = "";

/** A configured interpreter is used as given. An unready one does not fall through. */
export function parserCommand(): string {
  const configured = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  if (configured) {
    if (selectedInterpreter === configured && selectedKey === configured) return configured;
    selectedKey = configured;
    selectedInterpreter = configured;
    return configured;
  }
  const bundled = bundledPython();
  const key = `\n${bundled ?? ""}`;
  if (selectedInterpreter && selectedKey === key) return selectedInterpreter;
  selectedKey = key;
  // This branch uses vendor/cpython-3.13 and vendor/spacy-3.8.21 when those trees are present.
  // When they are absent, an unavailable parse withholds the claim.
  selectedInterpreter = interpreterHasPin("python3") ? "python3" : (bundled ?? "python3");
  return selectedInterpreter;
}

function command(): string {
  return parserCommand();
}

function unavailable(): FidelityStructureResult {
  return { ok: false, claims: 0, codes: ["fidelity_unparsed"] };
}

function startWorker(): Worker | null {
  try {
    const child = spawn(command(), ["-u", scriptPath()], {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    const stdout = child.stdout as ChildProcessWithoutNullStreams["stdout"] & { _handle?: { fd?: number; setBlocking?: (blocking: boolean) => void } };
    const stdin = child.stdin as ChildProcessWithoutNullStreams["stdin"] & { _handle?: { setBlocking?: (blocking: boolean) => void } };
    stdout._handle?.setBlocking?.(true);
    stdin._handle?.setBlocking?.(true);
    child.stderr?.resume();
    child.unref();
    for (const stream of [child.stderr, child.stdout, child.stdin]) {
      (stream as { unref?: () => void } | null)?.unref?.();
    }
    child.on("exit", () => {
      if (worker?.child === child) worker = null;
    });
    return { child, buffer: "", command: "" };
  } catch {
    return null;
  }
}

function ensure(): Worker | null {
  const wanted = command();
  if (worker && worker.command === wanted && worker.child.exitCode === null && !worker.child.killed) return worker;
  if (worker) {
    worker.child.kill();
    worker = null;
  }
  worker = startWorker();
  if (worker) worker.command = wanted;
  return worker;
}

function outputFd(current: Worker): number | null {
  const stdout = current.child.stdout as ChildProcessWithoutNullStreams["stdout"] & { _handle?: { fd?: number } };
  return typeof stdout._handle?.fd === "number" ? stdout._handle.fd : null;
}

function readResult(current: Worker): FidelityStructureResult | null {
  const fd = outputFd(current);
  if (fd === null) return null;
  const buf = Buffer.alloc(65536);
  while (!current.buffer.includes("\n")) {
    let n = 0;
    try {
      n = readSync(fd, buf, 0, buf.length, null);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "EAGAIN") continue;
      return null;
    }
    if (n <= 0) return null;
    current.buffer += buf.subarray(0, n).toString("utf8");
  }
  const end = current.buffer.indexOf("\n");
  const line = current.buffer.slice(0, end);
  current.buffer = current.buffer.slice(end + 1);
  const parsed = JSON.parse(line) as { ok?: unknown; claims?: unknown; codes?: unknown };
  if (parsed.ok !== true && parsed.ok !== false) return null;
  const codes = Array.isArray(parsed.codes) ? parsed.codes.filter((code): code is string => typeof code === "string") : [];
  const claims = typeof parsed.claims === "number" && Number.isFinite(parsed.claims) ? parsed.claims : 0;
  return { ok: parsed.ok, claims, codes };
}

function ask(answerText: string, authorities: readonly FidelityStructureAuthority[]): FidelityStructureResult {
  const current = ensure();
  if (!current) return unavailable();
  try {
    const input = current.child.stdin as ChildProcessWithoutNullStreams["stdin"] & { _handle?: { fd?: number } };
    if (typeof input._handle?.fd !== "number") return unavailable();
    writeSync(input._handle.fd, `${JSON.stringify({
      answer: answerText,
      authorities: authorities.map((authority) => ({
        citationLabel: authority.citationLabel ?? "",
        sectionContent: authority.sectionContent ?? "",
        documentCorpus: authority.documentCorpus ?? "",
      })),
    })}\n`);
    return readResult(current) ?? unavailable();
  } catch {
    worker = null;
    return unavailable();
  }
}

/** Kept when the selector is off. An unavailable parse does not count as a checked serve. */
export function checkFidelityStructure(input: {
  answerText: string;
  authorities: readonly FidelityStructureAuthority[];
}): FidelityStructureResult {
  if (!fidelityStructureEnabled()) return { ...KEPT };
  return ask(input.answerText, input.authorities);
}
