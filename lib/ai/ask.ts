import { existsSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { pathToFileURL } from "node:url";

type Token = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

const TIMEOUT_MS = 30000;
const RESULT_BYTES = 1024 * 1024;
const PARSER_OFF = "false";

let worker: Worker | null = null;
let pendingSignal: Int32Array | null = null;

function workerFile(): string {
  return join(process.cwd(), "lib/ai/js-dependency-worker.mjs");
}

function noteWorkerGone(current: Worker): void {
  if (worker === current) worker = null;
  const signal = pendingSignal;
  if (!signal) return;
  if (Atomics.compareExchange(signal, 0, 0, 2) === 0) Atomics.notify(signal, 0);
}

function startWorker(): Worker | null {
  if (worker) return worker;
  try {
    const file = workerFile();
    if (!existsSync(file)) return null;
    const current = new Worker(pathToFileURL(file), { execArgv: [] });
    current.unref();
    current.on("error", () => noteWorkerGone(current));
    current.on("exit", () => noteWorkerGone(current));
    worker = current;
    return current;
  } catch {
    return null;
  }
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

function readResult(bytes: SharedArrayBuffer): Token[] | null {
  const header = new DataView(bytes);
  const length = header.getInt32(0, true);
  if (length <= 0) return null;
  let parsed: { tokens?: Token[] | null };
  try {
    parsed = JSON.parse(Buffer.from(bytes).subarray(4, 4 + length).toString("utf8")) as { tokens?: Token[] | null };
  } catch {
    return null;
  }
  const tokens = parsed.tokens;
  if (!Array.isArray(tokens) || tokens.length === 0 || tokens.some((token) => !valid(token))) return null;
  if (tokens.some((token, index) => token.i !== index || token.head < 0 || token.head >= tokens.length)) return null;
  return tokens;
}

/** Tokens for one question. Null when the parser cannot run or the record is not valid. */
export function askedTokens(question: string): Token[] | null {
  if (process.env.OPEN_ORDER_DEPENDENCY_PARSER === PARSER_OFF) return null;
  const current = startWorker();
  if (!current) return null;
  const signal = new Int32Array(new SharedArrayBuffer(4));
  const bytes = new SharedArrayBuffer(RESULT_BYTES);
  pendingSignal = signal;
  try {
    current.postMessage({ question, signal, bytes });
  } catch {
    pendingSignal = null;
    return null;
  }
  Atomics.wait(signal, 0, 0, TIMEOUT_MS);
  if (pendingSignal === signal) pendingSignal = null;
  if (Atomics.load(signal, 0) !== 1) return null;
  return readResult(bytes);
}
