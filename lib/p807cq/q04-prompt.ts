import { Q04_INSTRUCTION_LINES } from "@/lib/p807cq/q04-instructions";
import { frozenSourceHeader, type P807SourceAuthority } from "@/lib/p807cq/source-body";
import { deriveScopeVerdicts, type ScopeVerdict } from "@/lib/p807cq/scope-verdicts";

export type P807Exchange = {
  systemInstruction: string;
  prompt: string;
  /** The text the guard reads. It contains the same sources as the prompt. */
  body: string;
  verdicts: Record<string, ScopeVerdict>;
};

function lineIndex(prefix: string): number {
  const index = Q04_INSTRUCTION_LINES.findIndex((line) => line.startsWith(prefix));
  if (index < 0) throw new Error("p807cq_prompt_unavailable");
  return index;
}

function sourceBlocks(authorities: readonly P807SourceAuthority[], kind: "so" | "sr" | "app"): string[] {
  const blocks: string[] = [];
  for (const authority of authorities) {
    const header = frozenSourceHeader(authority.citationLabel);
    if (!header) continue;
    const isSo = header.startsWith("[SO ");
    const isSr = header.startsWith("[Speaker ruling ");
    const isApp = header.startsWith("[Appendix ");
    if (kind === "so" && !isSo) continue;
    if (kind === "sr" && !isSr) continue;
    if (kind === "app" && !isApp) continue;
    const content = String(authority.sectionContent ?? "").replace(/\r\n/g, "\n").trim();
    blocks.push(content ? `${header}\n${content}` : header);
  }
  return blocks;
}

function checklist(authorities: readonly P807SourceAuthority[]): string[] {
  const lines: string[] = [];
  for (const authority of authorities) {
    const header = frozenSourceHeader(authority.citationLabel);
    const match = header ? /^\[SO (\d+[A-Za-z]?)\]$/.exec(header) : null;
    if (!match) continue;
    const pins = [...String(authority.sectionContent ?? "").matchAll(/\(\d+[A-Za-z]?\)(?:\([0-9A-Za-z]+\))*/g)]
      .map((item) => item[0]);
    const unique: string[] = [];
    for (const pin of pins) {
      if (!unique.includes(pin)) unique.push(pin);
    }
    const items = unique.length === 0
      ? ["1=whole"]
      : unique.map((pin, index) => `${index + 1}=${pin}`);
    lines.push(`SO ${match[1]}: ${items.join(" ")}`);
  }
  return lines;
}

function verdictLines(verdicts: Record<string, ScopeVerdict>): string[] {
  return Object.entries(verdicts).map(([label, verdict]) => `SCOPE-VERDICT [Speaker ruling ${label}]: ${verdict}`);
}

/**
 * The Q04 instructions, with this question and these retrieved sources in the
 * slots the shared instructions leave for them. The per-record evaluation
 * bodies are not used.
 */
export function buildP807Exchange(input: {
  question: string;
  authorities: readonly P807SourceAuthority[];
}): P807Exchange {
  const lines = Q04_INSTRUCTION_LINES;
  const questionAt = lineIndex("Question:");
  const sourcesAt = lineIndex("Sources:");
  const ordersAt = lineIndex("Standing Orders 2026 excerpts:");
  const rulingsAt = lineIndex("Speakers rulings excerpts:");
  const instructionsAt = lineIndex("Instructions for your answer.");
  const sweepAt = lineIndex("SWEEP <Standing Order label>:");
  const part3At = lineIndex("Part 3, ANSWER.");
  const verdicts = deriveScopeVerdicts(input.question, input.authorities);
  const promptLines = [
    ...lines.slice(questionAt, sourcesAt),
    input.question.trim(),
    ...lines.slice(sourcesAt, ordersAt + 1),
    ...sourceBlocks(input.authorities, "so"),
    ...lines.slice(rulingsAt, rulingsAt + 1),
    ...sourceBlocks(input.authorities, "sr"),
    ...sourceBlocks(input.authorities, "app"),
    ...lines.slice(instructionsAt, sweepAt),
    ...verdictLines(verdicts),
    ...lines.slice(sweepAt, part3At),
    ...checklist(input.authorities),
    ...lines.slice(part3At),
  ];
  const systemInstruction = lines.slice(0, questionAt).filter((line) => line.trim()).join("\n");
  const prompt = promptLines.join("\n");
  return {
    systemInstruction,
    prompt,
    body: `${systemInstruction}\n${prompt}`,
    verdicts,
  };
}

const PART3_HEADING = /^\s*part\s+3\s*,\s*answer\b\.?\s*/i;
const PART1_HEADING = /^\s*part\s+1\s*,\s*conditions\b/i;
const PART2_HEADING = /^\s*part\s+2\s*,/i;
/** Scratchpad lines that must not be shown or checked as the answer. */
const SCRATCHPAD_LINE = /^\s*(?:part\s+[12]\s*,|part\s+3\s*,\s*answer\b|condition\s+\d+\s*:|placement\s+question_conditions\b|question-act\s+|scope\s+|sweep\s+)/i;

/** Active only when the value is exactly "1". Any other value leaves stripping unchanged. */
export const SCOPE_PROSE_KEEP_ENV = "OPEN_ORDER_SCOPE_PROSE_KEEP";

export function scopeProseKeepFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[SCOPE_PROSE_KEEP_ENV] === "1";
}

/**
 * A ruling id in the label, such as 20/1, in any spelling of the label around it.
 * This is the prefix of a scratchpad SCOPE line.
 */
const RULING_ID_PREFIX = /^\s*scope\s+\S.*\b\d+\/\d+\b/i;

/**
 * The prompt slot line, including a broken or reordered one.
 * A pipe and a slot name are enough; the label spelling does not matter.
 */
const SCOPE_SLOT_BODY = /\|[\s\S]*\b(?:source\s+actor|action|object|proceeding)\b|\b(?:source\s+actor|action|object|proceeding)\b[\s\S]*\|/i;

/**
 * Ordinary prose is one sentence: "Scope" and then words.
 * A ruling id or a slot body is still a scratchpad line.
 * Any other character means the line is a label or is ambiguous.
 */
const ORDINARY_SCOPE_PROSE = /^\s*Scope\s+[a-z][A-Za-z0-9'\u2019/]*(?:\s+[A-Za-z0-9][A-Za-z0-9'\u2019/]*)*[.?!]?\s*$/;

function scopeScratchpadLabel(line: string): boolean {
  if (RULING_ID_PREFIX.test(line)) return true;
  if (SCOPE_SLOT_BODY.test(line)) return true;
  return !ORDINARY_SCOPE_PROSE.test(line);
}

function scratchpadLine(line: string, keepScopeProse: boolean): boolean {
  if (!keepScopeProse) return SCRATCHPAD_LINE.test(line);
  if (/^\s*scope(?:\s|$)/i.test(line)) return scopeScratchpadLabel(line);
  return SCRATCHPAD_LINE.test(line);
}

function partHeadingKind(line: string): 1 | 2 | 3 | null {
  if (PART1_HEADING.test(line)) return 1;
  if (PART2_HEADING.test(line)) return 2;
  if (PART3_HEADING.test(line)) return 3;
  return null;
}

/** True when the draft uses the three-part Q04 headings, including "Part 3, ANSWER." */
export function isThreePartDraft(draft: string): boolean {
  const lines = String(draft ?? "").replace(/\r\n/g, "\n").split("\n");
  return lines.some((line) => partHeadingKind(line) === 1) && lines.some((line) => partHeadingKind(line) === 3);
}

/**
 * True when a Part 1, Part 2, or Part 3 heading is present, including a partial
 * draft that has only one of them. A standalone "Part 2," heading counts.
 * A complete three-part draft is also matched.
 */
export function hasThreePartHeading(draft: string): boolean {
  const lines = String(draft ?? "").replace(/\r\n/g, "\n").split("\n");
  return lines.some((line) => partHeadingKind(line) !== null);
}

/**
 * Part 3 body lines only, or null when that heading is absent or has no body.
 * A Part 1 or Part 2 section, including its unprefixed continuation lines, ends
 * at the next part heading and is left out. Heading lines themselves are not
 * part of the answer, including a later "Part 3, ANSWER." line.
 */
export function extractPart3Answer(draft: string): string | null {
  const lines = String(draft ?? "").replace(/\r\n/g, "\n").split("\n");
  const body: string[] = [];
  let inPart3 = false;
  let sawPart3 = false;
  for (const line of lines) {
    const kind = partHeadingKind(line);
    if (kind !== null) {
      inPart3 = kind === 3;
      if (kind === 3) {
        sawPart3 = true;
        const inline = line.replace(PART3_HEADING, "").trim();
        if (inline) body.push(inline);
      }
      continue;
    }
    if (inPart3) body.push(line);
  }
  if (!sawPart3) return null;
  const text = body.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return text || null;
}

/** Drop part headings and Part 1 or Part 2 scratchpad lines so they cannot be checked or served. */
export function stripPartScratchpad(text: string): string {
  const keepScopeProse = scopeProseKeepFromEnv();
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !scratchpadLine(line, keepScopeProse))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
