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
/** Comparison words for an act-identity verdict, including a synonym of same or different. */
const IDENTITY_WORD = "same|different|identical|equivalent|alike|equal|distinct|dissimilar";
/** A kept Scope sentence has at least this many words. Dropping it keeps label fragments. */
const SCOPE_SENTENCE_MIN_WORDS = 3;
/** Other scratchpad kinds, and a later Scope word judged by the same prose decision. */
const LATER_SCRATCHPAD = /\s+(?:part\s+[12]\s*,|part\s+3\s*,\s*answer\b|condition\s+\d+\s*:|placement\s+question_conditions\b|question-act\s+|sweep\b|scope\b)/ig;
const SENTENCE_CITATION = /\s*\[(?:so|s\.?\s*o\.?|standing\s+orders?|sr|s\.?\s*r\.?|speakers?'?s?\s+rulings?)\s+[\d/]+\](?=\s*(?:[.)]|$))/gi;

function plainWord(token: string): string {
  return token.replace(/^[^\p{L}\p{N}/]+|[^\p{L}\p{N}/]+$/gu, "");
}

/** Compatibility forms: fullwidth digits, dotted or glued codes, and hyphenated verdicts. */
function normalizeScopeLine(line: string): string {
  return line.normalize("NFKC")
    .replace(new RegExp(`\\b(${IDENTITY_WORD})\\s*-\\s*(acts?)\\b`, "gi"), "$1 $2")
    .replace(/\b((?:[A-Za-z]\.){1,4})(?=\s*\d)/g, (code) => code.replace(/\./g, ""))
    .replace(/\b(so|sr)(?=\d)/gi, "$1 ")
    .replace(/\(\s*(\d+\/\d+|[A-Za-z.]{1,6}\s*\d+(?:\/\d+)?)\s*\)/g, " $1 ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Sentence-final citations. A bracket used as the label, before the predicate, stays. */
function withoutSentenceCitations(line: string): string {
  return line.replace(SENTENCE_CITATION, " ").replace(/\s+/g, " ").trim();
}

function wordIsVerb(token: string): boolean {
  const word = plainWord(token);
  if (!word || !/\p{L}/u.test(word)) return false;
  if (COPULA_OR_MODAL.test(word)) return true;
  return /^[\p{L}]{4,}(?:ies|es|ed|s)$/iu.test(word);
}

function instrumentWord(word: string): boolean {
  return /^(?:orders?|rulings?|rules?|appendices|appendix|standing|speakers?)$/i.test(word);
}

function textBeforePredicate(rest: string): string {
  const tokens = rest.split(/\s+/);
  const copulaAt = tokens.findIndex((token) => COPULA_OR_MODAL.test(plainWord(token)));
  const verbAt = copulaAt >= 0
    ? copulaAt
    : tokens.findIndex((token) => wordIsVerb(token) && !instrumentWord(plainWord(token)));
  return verbAt < 0 ? rest : tokens.slice(0, verbAt).join(" ");
}

/**
 * The subject is one an ordinary sentence can have: "of the sitting", "and purpose",
 * a count, a fraction, a single name, or a plural noun with a preposition.
 * Anything else is an ambiguous or label head.
 */
function positiveOrdinarySubject(rest: string): boolean {
  if (/^of\s+(?:the|a|an)\b/i.test(rest)) return true;
  if (/^and\s+\p{L}/iu.test(rest)) return true;
  if (/^\d+\/\d+\s+of\s+(?:the|a|an)\b/i.test(rest)) return true;
  if (/^\d+\s+\p{L}{3,}/u.test(rest)) return true;
  if (/^\p{Lu}\p{L}*\s+\S/u.test(rest)) return true;
  return /^\p{L}+s\s+(?:on|in|of|for|about|at|from|with|by)\b/iu.test(rest);
}

/** An act-identity verdict: the comparison, or that word alone after any verb. */
function sameOrDifferentActLabel(bare: string): boolean {
  const identity = new RegExp(`\\b(?:${IDENTITY_WORD})\\s+acts?\\b`, "i");
  if (identity.test(bare)) return true;
  const tokens = bare.replace(/^scope\s+/i, "").split(/\s+/);
  for (let i = 0; i < tokens.length; i += 1) {
    if (!wordIsVerb(tokens[i] ?? "")) continue;
    const rest = tokens.slice(i + 1).map(plainWord).filter(Boolean);
    let at = 0;
    while (at < rest.length && /^(?:not|the|a|an|as|to|be)$/i.test(rest[at] ?? "")) at += 1;
    if (!new RegExp(`^(?:${IDENTITY_WORD})$`, "i").test(rest[at] ?? "")) continue;
    const after = rest[at + 1];
    if (!after || /^acts?$/i.test(after)) return true;
  }
  return false;
}

/** A code, a ruling id, a bracketed identifier, or a bare authority-noun phrase in the label head. */
function authorityLabelHead(head: string): boolean {
  if (/\[[^\]]*\d[^\]]*\]/.test(head)) return true;
  const ruling = /\d+\/\d+\b/g;
  let found = ruling.exec(head);
  while (found) {
    const after = head.slice(found.index + found[0].length);
    if (!/^\s+of\s+(?:the|a|an)\b/i.test(after)) return true;
    found = ruling.exec(head);
  }
  if (/(?:^|\s)[A-Za-z]{1,4}\s+\d+\b/.test(head)) return true;
  if (/\b(?:orders?|rulings?|rules?|appendices|appendix)\s+\d/i.test(head)) return true;
  const words = head.split(/\s+/).map(plainWord).filter(Boolean);
  if (!words.some((word) => /^(?:orders?|rulings?|rules?|appendices|appendix)$/i.test(word))) return false;
  return !words.some((word) => /^(?:of|and|the|a|an|on|in|for|about|at|from|with|by)$/i.test(word));
}

/** Two or more slot names, singular or plural, in any case, not ordinary "the action". */
function slotList(bare: string): boolean {
  const names = /\b(actors?|actions?|objects?|proceedings?)\b/gi;
  let count = 0;
  let found = names.exec(bare);
  while (found) {
    const before = bare.slice(Math.max(0, found.index - 6), found.index);
    if (!/\b(?:the|a|an)\s+$/i.test(before)) count += 1;
    found = names.exec(bare);
  }
  return count >= 2;
}

function hasPredicate(tokens: string[]): boolean {
  if (tokens.some((token) => wordIsVerb(token))) return true;
  const last = plainWord(tokens[tokens.length - 1] ?? "");
  const prev = plainWord(tokens[tokens.length - 2] ?? "");
  return /^[\p{L}]{4,}$/u.test(last) && !/^(?:the|a|an|of|and)$/i.test(prev);
}

/**
 * Kept only when the whole line is an ordinary sentence.
 * A scratchpad class, or a line that is not positively that sentence, is not kept.
 */
function readsAsScopeProse(line: string): boolean {
  const bare = withoutSentenceCitations(normalizeScopeLine(line));
  if (!/^scope\s+\S/i.test(bare)) return false;
  if (PROSE_CHAR.test(bare) || bare.includes("|")) return false;
  const rest = bare.replace(/^scope\s+/i, "");
  if (!positiveOrdinarySubject(rest)) return false;
  const head = textBeforePredicate(rest);
  if (authorityLabelHead(head) || sameOrDifferentActLabel(bare) || slotList(bare)) return false;
  if (/\bconditions?\s+the\s+ruling\s+attaches\b/i.test(bare)) return false;
  const words = bare.split(/\s+/).filter((token) => /\p{L}|\p{N}/u.test(token));
  return words.length >= SCOPE_SENTENCE_MIN_WORDS && hasPredicate(words);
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
