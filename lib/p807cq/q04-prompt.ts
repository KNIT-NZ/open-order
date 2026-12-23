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
 * A ruling id such as 20/1 in the label head of a SCOPE line.
 * A fraction later in a sentence, such as 2/3, is not this prefix.
 */
const RULING_ID_PREFIX = /^\s*scope\s+(?:(?!of\b)\S+\s+){0,6}\d+\/\d+\b\s*(?::|$)/i;

/**
 * The prompt slot line, with pipes in any order, or the same slot names written in capitals without pipes.
 */
const SCOPE_SLOT_BODY = /\|[\s\S]*\b(?:[Ss]ource\s+[Aa]ctor|[Aa]ction|[Oo]bject|[Pp]roceeding)\b|\b(?:[Ss]ource\s+[Aa]ctor|[Aa]ction|[Oo]bject|[Pp]roceeding)\b[\s\S]*\||\b(?:ACTOR|ACTION|OBJECT|PROCEEDING)\b[\s\S]*\b(?:ACTOR|ACTION|OBJECT|PROCEEDING)\b/;

const COPULA_OR_MODAL = /^(?:is|are|was|were|be|been|being|am|may|might|must|shall|should|can|could|will|would|do|does|did|has|have|had)$/i;
const PROSE_CHAR = /[^\p{L}\p{M}\p{N}\s.,;:!?()'"\u2018\u2019\u201C\u201D\u201E\u201F\u00AB\u00BB\u2026\u2010\u2011\u2012\u2013\u2014\u2015\u2212/|\-\[\] ]/u;
/** A kept Scope sentence has at least this many words. Dropping it keeps label fragments. */
const SCOPE_SENTENCE_MIN_WORDS = 3;
/** Other scratchpad kinds, and a later Scope word judged as a label or as prose. */
const LATER_SCRATCHPAD = /\s+(?:part\s+[12]\s*,|part\s+3\s*,\s*answer\b|condition\s+\d+\s*:|placement\s+question_conditions\b|question-act\s+|sweep\b|scope\b)/ig;

function plainWord(token: string): string {
  return token.replace(/^[^\p{L}\p{N}/]+|[^\p{L}\p{N}/]+$/gu, "");
}

/** Compatibility forms: fullwidth digits, glued codes, and hyphenated verdicts. */
function normalizeScopeLine(line: string): string {
  return line.normalize("NFKC")
    .replace(/\b(same|different)\s*-\s*(acts?)\b/gi, "$1 $2")
    .replace(/\b(so|sr|s\.o\.|s\.r\.)(?=\d)/gi, "$1 ")
    .replace(/\(\s*(\d+\/\d+|[A-Za-z.]{1,4}\s*\d+(?:\/\d+)?)\s*\)/g, " $1 ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A citation at the end of a sentence. A bracketed identifier used as the label stays. */
function withoutTrailingCitation(line: string): string {
  return line.replace(/\s*\[(?:so|s\.o\.|standing\s+orders?|sr|s\.r\.|speakers?'?s?\s+rulings?)\s+[\d/]+\]\s*$/i, "").trim();
}

function wordIsVerb(token: string): boolean {
  const word = plainWord(token);
  if (!word || !/\p{L}/u.test(word)) return false;
  if (COPULA_OR_MODAL.test(word)) return true;
  return /^[\p{L}]{4,}(?:ies|es|ed|s)$/iu.test(word);
}

/** An act-identity verdict in any position, including a hyphen, a plural, a negation, or the bare word. */
function sameOrDifferentActLabel(bare: string): boolean {
  if (/\b(?:same|different)\s+acts?\b/i.test(bare)) return true;
  return /\b(?:is|are|was|were|be|been|remains?|records?|stays?)\s+(?:not\s+)?(?:the\s+|a\s+|an\s+)?(?:same|different)\b/i.test(bare);
}

function textBeforeVerb(rest: string): string {
  const tokens = rest.split(/\s+/);
  const verbAt = tokens.findIndex((token) => wordIsVerb(token));
  return verbAt < 0 ? rest : tokens.slice(0, verbAt).join(" ");
}

/**
 * The Scope word introduces a ruling or standing-order identifier as the label.
 * A fraction that is the subject, "2/3 of the House", is not that label.
 */
function introducesIdentifierLabel(bare: string): boolean {
  const rest = bare.replace(/^scope\s+/i, "");
  const head = textBeforeVerb(rest);
  if (/\d+\/\d+\s+of\s+(?:the|a|an)\b/i.test(head)) return false;
  if (/\d+\/\d+\b/.test(head) || /\[[^\]]*\d+\/\d+[^\]]*\]/.test(head)) return true;
  if (/(?:^|\s)[A-Za-z]{1,4}\s+\d+\b/.test(head)) return true;
  if (/^(?:standing\s+)?(?:speaker(?:'s|s)?\s+)?(?:orders?|rulings?)\b/i.test(rest)) return true;
  return /\b(?:standing\s+)?(?:speaker(?:'s|s)?\s+)?(?:orders?|rulings?)\s+\d/i.test(head);
}

/** Slot names from the prompt, in any case, including after a copula. */
function slotList(bare: string): boolean {
  const found = ["actor", "action", "object", "proceeding"].filter((name) => new RegExp(`\\b${name}\\b`, "i").test(bare));
  return found.length >= 3 || (/\bsource\s+actor\b/i.test(bare) && found.length >= 2);
}

/**
 * The line as a whole, after compatibility normalization, against the prompt's SCOPE line.
 * Ordinary prose is kept. A scratchpad label or an ambiguous line is not.
 */
function readsAsScopeProse(line: string): boolean {
  const bare = withoutTrailingCitation(normalizeScopeLine(line));
  if (!/^scope\s+\S/i.test(bare)) return false;
  if (PROSE_CHAR.test(bare) || bare.includes("|")) return false;
  if (sameOrDifferentActLabel(bare) || introducesIdentifierLabel(bare) || slotList(bare)) return false;
  if (/\bcondition\s+the\s+ruling\s+attaches\b/i.test(bare)) return false;
  const colon = bare.indexOf(":");
  if (colon >= 0) {
    const left = bare.slice(0, colon).replace(/^scope\s+/i, "");
    const leftWords = left.split(/\s+/).filter(Boolean);
    if (!/\b(?:of|the|a|an)\b/i.test(left) && leftWords.length < 2) return false;
  }
  const words = bare.split(/\s+/);
  return words.length >= SCOPE_SENTENCE_MIN_WORDS && words.some((token) => wordIsVerb(token));
}

/** True when the selector keeps this line: ordinary Scope prose, not a scratchpad label. */
export function scopeProseLineKept(line: string): boolean {
  if (!/^\s*scope(?:\s|$)/i.test(line)) return false;
  if (RULING_ID_PREFIX.test(line)) return false;
  if (SCOPE_SLOT_BODY.test(line)) return false;
  return readsAsScopeProse(line);
}

function scratchpadLine(line: string, keepScopeProse: boolean): boolean {
  if (!keepScopeProse) return SCRATCHPAD_LINE.test(line);
  if (/^\s*scope(?:\s|$)/i.test(line)) return !scopeProseLineKept(line);
  return SCRATCHPAD_LINE.test(line);
}

/** Cut a later piece only when that piece is itself a scratchpad label. */
function withoutLaterScratchpad(line: string): string {
  const pattern = new RegExp(LATER_SCRATCHPAD.source, LATER_SCRATCHPAD.flags);
  let match = pattern.exec(line);
  while (match) {
    if (match.index > 0) {
      const keyword = match[0];
      const structural = !/\bscope\b/i.test(keyword);
      const segment = line.slice(match.index).trim();
      if (structural || !readsAsScopeProse(segment)) {
        const head = line.slice(0, match.index).trimEnd();
        return readsAsScopeProse(head) ? head : line;
      }
    }
    match = pattern.exec(line);
  }
  return line;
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
    .map((line) => (keepScopeProse ? withoutLaterScratchpad(line) : line))
    .filter((line) => !scratchpadLine(line, keepScopeProse))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
