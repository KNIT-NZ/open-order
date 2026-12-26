import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type ClauseToken = { text: string; lemma: string; dep: string };

const cache = new Map<string, ClauseToken[]>();

function interpreter(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  while (true) {
    const candidate = path.join(dir, "vendor", "cpython-3.13", "bin", "python3.13");
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function parseTexts(texts: string[]): void {
  const unique = [...new Set(texts.filter((text) => text && !cache.has(text)))];
  if (!unique.length) return;
  for (const text of unique) cache.set(text, []);
  const command = interpreter();
  if (!command) return;
  const script = fileURLToPath(new URL("dependency_parser.py", import.meta.url));
  const input = unique.map((text) => JSON.stringify({ question: text })).join("\n") + "\n";
  const result = spawnSync(command, [script], {
    input,
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1", PYTHONNOUSERSITE: "1" },
  });
  const lines = (result.stdout || "").split("\n").filter((line) => line);
  for (let index = 0; index < unique.length; index += 1) {
    const line = lines[index];
    const key = unique[index] || "";
    if (!line) continue;
    try {
      const parsed = JSON.parse(line) as { tokens?: ClauseToken[] };
      cache.set(key, parsed.tokens ?? []);
    } catch {
      cache.set(key, []);
    }
  }
}

/** Parse stored decisions with the bundled parser and remember relcl and ccomp tokens. */
export function prepareClauseRelations(texts: string[]): void {
  parseTexts(texts);
}

/** The parser relation of a stored span: relcl, ccomp, or empty when the span is neither. */
export function clauseRelation(decision: string, span: string): string {
  if (!decision || !span) return "";
  if (!cache.has(decision)) parseTexts([decision]);
  const tokens = cache.get(decision) ?? [];
  const body = decision.toLowerCase();
  const lower = span.toLowerCase();
  const at = body.indexOf(lower);
  if (at < 0 || !tokens.length) return "";
  const end = at + lower.length;
  let cursor = 0;
  let relation = "";
  for (const tok of tokens) {
    const surface = (tok.text || "").toLowerCase();
    if (!surface) continue;
    const found = body.indexOf(surface, cursor);
    if (found < 0) continue;
    cursor = found + surface.length;
    if (found < at || found >= end) continue;
    if (tok.dep === "relcl") return "relcl";
    if (tok.dep === "ccomp") relation = "ccomp";
  }
  return relation;
}
