/**
 * Withhold-only fidelity check. Active only when OPEN_ORDER_FIDELITY_STRUCTURE is exactly "1".
 * The decision reads the dependency structure from lib/ai/dependency_parser.py.
 * Selector-off does not start the parser. An unavailable parse withholds a structured source.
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

type Worker = { child: ChildProcessWithoutNullStreams; buffer: string };

let worker: Worker | null = null;

function scriptPath(): string {
  return fileURLToPath(new URL("fidelity_structure.py", import.meta.url));
}

const PIN_PROBE = [
  "import importlib.metadata as metadata",
  "try:",
  "    ok = metadata.version('spacy') == '3.8.21' and metadata.version('en-core-web-sm') == '3.8.0'",
  "except metadata.PackageNotFoundError:",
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

/** The configured interpreter, or the bundled 3.13 when python3 cannot load the pin. */
export function parserCommand(): string {
  const configured = process.env.OPEN_ORDER_DEPENDENCY_PARSER;
  if (configured) return configured;
  if (selectedInterpreter) return selectedInterpreter;
  selectedInterpreter = interpreterHasPin("python3") ? "python3" : (bundledPython() ?? "python3");
  return selectedInterpreter;
}

function command(): string {
  return parserCommand();
}

const MARK = /\b(?:if|unless|except|provided|whenever|must|shall|should|may|will)\b/i;

function sourceStructured(authorities: readonly FidelityStructureAuthority[]): boolean {
  return authorities.some((authority) => MARK.test(String(authority.sectionContent ?? "")));
}

function unavailable(authorities: readonly FidelityStructureAuthority[]): FidelityStructureResult {
  if (!sourceStructured(authorities)) return { ...KEPT };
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
    return { child, buffer: "" };
  } catch {
    return null;
  }
}

function ensure(): Worker | null {
  if (worker && worker.child.exitCode === null && !worker.child.killed) return worker;
  worker = startWorker();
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
  if (!current) return unavailable(authorities);
  try {
    const input = current.child.stdin as ChildProcessWithoutNullStreams["stdin"] & { _handle?: { fd?: number } };
    if (typeof input._handle?.fd !== "number") return unavailable(authorities);
    writeSync(input._handle.fd, `${JSON.stringify({
      answer: answerText,
      authorities: authorities.map((authority) => ({
        citationLabel: authority.citationLabel ?? "",
        sectionContent: authority.sectionContent ?? "",
        documentCorpus: authority.documentCorpus ?? "",
      })),
    })}\n`);
    return readResult(current) ?? unavailable(authorities);
  } catch {
    worker = null;
    return unavailable(authorities);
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
