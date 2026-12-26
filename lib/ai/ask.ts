import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

type Token = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

const TIMEOUT_MS = 30000;

function helperPath(): string {
  return fileURLToPath(new URL("dependency_parser.py", import.meta.url));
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

/** Tokens for one question. Null when the parser cannot run or the record is not valid. */
export function askedTokens(question: string): Token[] | null {
  const command = process.env.OPEN_ORDER_DEPENDENCY_PARSER || "python3";
  let result;
  try {
    result = spawnSync(/* turbopackIgnore: true */ command, [helperPath()], {
      input: JSON.stringify({ question }),
      encoding: "utf8",
      timeout: TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1" },
    });
  } catch {
    return null;
  }
  if (!result || result.error || result.status !== 0) return null;
  let parsed: { tokens?: Token[] };
  try {
    parsed = JSON.parse(result.stdout) as { tokens?: Token[] };
  } catch {
    return null;
  }
  if (!Array.isArray(parsed.tokens) || parsed.tokens.some((token) => !valid(token))) return null;
  return parsed.tokens;
}
