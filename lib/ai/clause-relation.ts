import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type ClauseToken = { i: number; text: string; lemma: string; dep: string; head: number };

const cache = new Map<string, ClauseToken[]>();

function bundledInterpreter(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  while (true) {
    const candidate = path.join(dir, "vendor", "cpython-3.13", "bin", "python3.13");
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function configuredParser(): string | null {
  const configured = (process.env.OPEN_ORDER_DEPENDENCY_PARSER || "").trim();
  if (!configured || configured === "false") return null;
  const binary = configured.split(/\s+/)[0] || "";
  if (!binary) return null;
  if ((binary.startsWith("/") || binary.startsWith(".")) && !existsSync(binary)) return null;
  return configured;
}

function parserEnv(): NodeJS.ProcessEnv {
  return { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1", PYTHONNOUSERSITE: "1" };
}

function parseWith(command: string, texts: string[]): (ClauseToken[] | null)[] | null {
  const script = fileURLToPath(new URL("dependency_parser.py", import.meta.url));
  const input = texts.map((text) => JSON.stringify({ question: text })).join("\n") + "\n";
  const result = spawnSync(command, [script], {
    input,
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 64 * 1024 * 1024,
    env: parserEnv(),
  });
  if (result.status !== 0) return null;
  const lines = (result.stdout || "").split("\n").filter((line) => line);
  if (lines.length < texts.length) return null;
  const parsed: (ClauseToken[] | null)[] = [];
  for (let index = 0; index < texts.length; index += 1) {
    const line = lines[index];
    if (!line) {
      parsed.push(null);
      continue;
    }
    try {
      const record = JSON.parse(line) as { tokens?: ClauseToken[] };
      parsed.push(record.tokens && record.tokens.length ? record.tokens : null);
    } catch {
      parsed.push(null);
    }
  }
  return parsed;
}

function remember(texts: string[], parsed: (ClauseToken[] | null)[] | null): void {
  if (!parsed) return;
  for (let index = 0; index < texts.length; index += 1) {
    const tokens = parsed[index];
    const key = texts[index] || "";
    if (tokens && tokens.length) cache.set(key, tokens);
  }
}

function parseTexts(texts: string[]): void {
  const pending = [...new Set(texts.filter((text) => text && !cache.has(text)))];
  if (!pending.length) return;
  const bundled = bundledInterpreter();
  const first = bundled ? parseWith(bundled, pending) : null;
  const missing = !first || first.some((item) => !item);
  if (!missing) {
    remember(pending, first);
    return;
  }
  const alternate = configuredParser();
  const second = alternate && alternate !== bundled ? parseWith(alternate, pending) : null;
  if (second) remember(pending, second.map((item, index) => item || first?.[index] || null));
  else remember(pending, first);
}

/** Parse stored decisions with the bundled parser and remember relcl and ccomp tokens. */
export function prepareClauseRelations(texts: string[]): void {
  parseTexts(texts);
}

function ownClause(tokens: ClauseToken[], span: string, decision: string): string {
  const body = decision.toLowerCase();
  const lower = span.toLowerCase();
  const at = body.indexOf(lower);
  if (at < 0) return "";
  const end = at + lower.length;
  const inside: ClauseToken[] = [];
  let cursor = 0;
  for (const tok of tokens) {
    const surface = (tok.text || "").toLowerCase();
    if (!surface) continue;
    const found = body.indexOf(surface, cursor);
    if (found < 0) continue;
    cursor = found + surface.length;
    if (found >= at && found < end) inside.push(tok);
  }
  const byIndex = new Map(tokens.map((tok) => [tok.i, tok]));
  const clauses = inside.filter((tok) => tok.dep === "relcl" || tok.dep === "ccomp");
  const clauseIds = new Set(clauses.map((tok) => tok.i));
  const nested = (tok: ClauseToken) => {
    const seen = new Set<number>();
    let current = byIndex.get(tok.head);
    while (current && !seen.has(current.i)) {
      if (clauseIds.has(current.i)) return true;
      seen.add(current.i);
      current = byIndex.get(current.head);
    }
    return false;
  };
  const own = clauses.filter((tok) => !nested(tok));
  if (own.some((tok) => tok.dep === "ccomp")) return "ccomp";
  if (own.some((tok) => tok.dep === "relcl")) return "relcl";
  return "";
}

/** The relation of the span's own clause, or null when the parse failed and must be retried. */
export function clauseRelation(decision: string, span: string): string | null {
  if (!decision || !span) return "";
  if (!cache.has(decision)) parseTexts([decision]);
  const tokens = cache.get(decision);
  if (!tokens) return null;
  return ownClause(tokens, span, decision);
}
