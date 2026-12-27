import { assessCitations } from "@/lib/citations/grammar";
import { abbreviationPeriod, PLACEHOLDER_BRACKET, removeRecordedPlaceholderBrackets, type PlaceholderSpan } from "@/lib/citations/placeholder";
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
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !SCRATCHPAD_LINE.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const SLOT_WORD = /^(?:LIMBS|BEARING|ACTS|ACTOR|ACTION|OBJECT|PROCEEDING)\b/;
const LIST_MARKER = /^(?:-(?!\*)|\*(?!\*)|[(]\d+[)]|\d+\.)[ \t]+/;
const PROVISION_LABEL = /^(?:This|That|These|Those|Its|The|An|A|this|that|these|those|its|the|an|a) provision(?:'s|’s)?\s+/;
const LEGACY_SOURCE = /^(?:SO|SR|Speaker ruling|Appendix)\s+[0-9A-Za-z]+(?:\/[0-9A-Za-z]+)?/;

type ScaffoldHit = { end: number; continuesField: boolean; inSlot: boolean; inner: boolean };

const PROVISION_WORD = new RegExp(PROVISION_LABEL.source.replace(/\\s\+$/, ""));
const PIN_GROUP = /^(?:\(\d+[A-Za-z]?\)|\([a-z]{1,2}\)|\([ivxlcdm]+\))/;
const QUOTE_PAIR: Record<string, string> = { "\"": "\"", "'": "'", "“": "”", "‘": "’" };

/** A subparagraph is the citation grammar's pin form. A capital letter, capital roman or capital abbreviation is not one. */
function pinLength(fragment: string): number {
  let end = 0;
  while (end < fragment.length) {
    const group = PIN_GROUP.exec(fragment.slice(end));
    if (!group) break;
    end += group[0].length;
  }
  return end;
}

function balancedClose(slice: string): number {
  if (slice[0] !== "(") return -1;
  let depth = 0;
  for (let index = 0; index < slice.length; index += 1) {
    if (slice[index] === "(") depth += 1;
    else if (slice[index] === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function quotedPlaceholderEnd(fragment: string): number {
  const open = fragment[0] ?? "";
  const close = QUOTE_PAIR[open];
  if (!close || !fragment.startsWith(`${open}${PLACEHOLDER_BRACKET}${close}`)) return 0;
  return PLACEHOLDER_BRACKET.length + 2;
}

function placeholderEnd(fragment: string): number {
  const quoted = quotedPlaceholderEnd(fragment);
  if (quoted > 0) return quoted;
  return fragment.startsWith(PLACEHOLDER_BRACKET) ? PLACEHOLDER_BRACKET.length : 0;
}

function skipSpaces(line: string, index: number): number {
  let cursor = index;
  while (cursor < line.length && (line[cursor] === " " || line[cursor] === "\t")) cursor += 1;
  return cursor;
}

function hasLeftBoundary(line: string, index: number): boolean {
  return index <= 0 || !/[A-Za-z0-9]/.test(line[index - 1] ?? "");
}

/** A line whose first non-space character is a pipe is a markdown table row. */
function isMarkdownTableRow(line: string): boolean {
  return /^\s*\|/.test(line);
}

/** A recorded placeholder, and a subparagraph glued to it, extends a source the grammar already read. */
function attachSourceTail(fragment: string, end: number): number {
  if (end < 0) return -1;
  let cursor = end + pinLength(fragment.slice(end));
  const at = skipSpaces(fragment, cursor);
  const holder = placeholderEnd(fragment.slice(at));
  if (holder > 0) cursor = at + holder + pinLength(fragment.slice(at + holder));
  return cursor;
}

/** End of a citation span that starts at the beginning of the fragment, or -1. */
function citationEnd(fragment: string): number {
  if (!fragment) return -1;
  const assessment = assessCitations(fragment, []);
  let end = -1;
  for (const bracket of assessment.brackets) {
    if (bracket.start === 0 && bracket.end > end) end = bracket.end;
  }
  for (const mention of assessment.mentions) {
    if (mention.start === 0 && mention.kind !== "editorial" && mention.end > end) end = mention.end;
  }
  const word = PROVISION_WORD.exec(fragment);
  if (word) {
    const afterWord = skipSpaces(fragment, word[0].length);
    const inner = citationEnd(fragment.slice(afterWord));
    if (inner > 0) end = Math.max(end, afterWord + inner);
    else {
      const quoted = placeholderEnd(fragment.slice(afterWord));
      if (quoted > 0) end = Math.max(end, afterWord + quoted);
      const pins = pinLength(fragment.slice(word[0].length));
      const holderAt = skipSpaces(fragment, word[0].length + pins);
      const holder = placeholderEnd(fragment.slice(holderAt));
      if (pins > 0 && holder > 0) end = Math.max(end, holderAt + holder);
    }
  }
  const legacy = LEGACY_SOURCE.exec(fragment);
  if (legacy && legacy[0].length > end) end = legacy[0].length;
  return attachSourceTail(fragment, end);
}

function opensLabel(line: string, index: number): boolean {
  if (!hasLeftBoundary(line, index)) return false;
  const slice = line.slice(index);
  return /^(?:CONDITION\s+\d+|PLACEMENT\b|QUESTION-ACT\b|SCOPE\b|SWEEP\b|LIMBS\b|BEARING\b|ACTS\b|ACTOR\b|ACTION\b|OBJECT\b|PROCEEDING\b|matching sources\b|source_conditions\b)/i.test(slice);
}

/**
 * Remove one scaffold label at a field position. A SCOPE or SWEEP source label
 * is whatever the citation grammar reads there, and only when a colon follows.
 * The word "source" after a SCOPE label is removed only when a slot label follows.
 * Returns null when the token is not a label.
 */
function consumeScaffoldLabel(line: string, index: number, midLineScope: boolean): ScaffoldHit | null {
  let cursor = index;
  const bold = line.startsWith("**", cursor);
  if (bold) cursor += 2;
  const slice = line.slice(cursor);
  let end = cursor;
  let kind: "scope" | "question-act" | "slot" | "other" | null = null;
  let slotWord = "";
  if (/^CONDITION\s+\d+\b/.test(slice)) {
    const matched = /^CONDITION\s+\d+\s*:?/.exec(slice);
    if (!matched || midLineScope) return null;
    end = cursor + matched[0].length;
    kind = "other";
  } else if (/^PLACEMENT\s+question_conditions\s*:/.test(slice)) {
    if (midLineScope) return null;
    end = cursor + /^PLACEMENT\s+question_conditions\s*:/.exec(slice)![0].length;
    kind = "other";
  } else if (/^QUESTION-ACT\b/.test(slice)) {
    if (midLineScope) return null;
    end = cursor + "QUESTION-ACT".length;
    kind = "question-act";
  } else if (/^(?:SCOPE|SWEEP)\b/.test(slice)) {
    end = cursor + /^(?:SCOPE|SWEEP)\b/.exec(slice)![0].length;
    kind = "scope";
  } else if (SLOT_WORD.test(slice)) {
    if (midLineScope) return null;
    slotWord = SLOT_WORD.exec(slice)![0];
    end = cursor + slotWord.length;
    kind = "slot";
  } else if (/^matching sources\s*:/i.test(slice) || /^source_conditions\s*:/i.test(slice)) {
    if (midLineScope) return null;
    const matched = /^(?:matching sources|source_conditions)\s*:/i.exec(slice);
    if (!matched) return null;
    end = cursor + matched[0].length;
    kind = "other";
  } else {
    return null;
  }
  if (kind === "scope") {
    const isScope = /^SCOPE\b/.test(slice);
    const probe = skipSpaces(line, end);
    // A colon before the next slot label ends the source label, even when the
    // citation grammar reads only a prefix of what the draft wrote.
    const colonAt = sourceColon(line, probe);
    if (colonAt >= 0) {
      end = colonAt + 1;
      if (isScope) {
        const wordAt = skipSpaces(line, end);
        if (/^source\b/.test(line.slice(wordAt))) {
          const afterWord = skipSpaces(line, wordAt + "source".length);
          if (SLOT_WORD.test(line.slice(afterWord))) end = wordAt + "source".length;
        }
      }
    } else if (proseColonBlocksHead(line, probe) || midLineScope) {
      return null;
    }
  }
  const closer = skipSpaces(line, end);
  if (bold && closingBold(line, closer)) end = closer + 2;
  let inSlot = false;
  let continuesField = kind === "question-act" || kind === "scope" || kind === "slot";
  if (kind === "slot") {
    const probe = skipSpaces(line, end);
    const none = /^none\b/i.exec(line.slice(probe));
    if (none) {
      const afterNone = probe + none[0].length;
      const bounded = residueFollows(line, afterNone);
      if (bounded) end = afterNone;
      else {
        inSlot = false;
        continuesField = false;
      }
    } else if (slotWord !== "ACTS") {
      inSlot = true;
    }
  }
  return { end, continuesField, inSlot, inner: slotWord === "ACTS" };
}

type Tracked = { text: string; origin: number[] };

/** One origin per UTF-16 code unit, so an astral character keeps both of its units. */
function utf16Origin(text: string): number[] {
  const origin = new Array<number>(text.length);
  for (let cursor = 0; cursor < text.length; cursor += 1) origin[cursor] = cursor;
  return origin;
}
type Segment = Tracked & { slot: boolean };

const SECTION_HEADINGS = new Set([
  "Bottom line:",
  "What this means:",
  "Your options:",
  "Risks or constraints:",
  "Best authorities to inspect or cite:",
]);

function replaceTracked(state: Tracked, pattern: RegExp, replacement: string): Tracked {
  const expression = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  const text: string[] = [];
  const origin: number[] = [];
  let last = 0;
  for (const match of state.text.matchAll(expression)) {
    const from = match.index ?? 0;
    if (from < last) continue;
    for (let cursor = last; cursor < from; cursor += 1) {
      text.push(state.text[cursor]);
      origin.push(state.origin[cursor] ?? -1);
    }
    for (let cursor = 0; cursor < replacement.length; cursor += 1) {
      text.push(replacement[cursor]);
      origin.push(state.origin[from] ?? -1);
    }
    last = from + match[0].length;
  }
  for (let cursor = last; cursor < state.text.length; cursor += 1) {
    text.push(state.text[cursor]);
    origin.push(state.origin[cursor] ?? -1);
  }
  return { text: text.join(""), origin };
}

function tidyTracked(state: Tracked): Tracked {
  let next = state;
  next = replaceTracked(next, /\*\*\s*\*\*/g, " ");
  next = replaceTracked(next, /\[\s*\]/g, "");
  next = replaceTracked(next, /^\s*:\s*/, "");
  next = replaceTracked(next, /[ \t]{2,}/g, " ");
  next = replaceTracked(next, /[ \t]+(?=[.,;:!?])/g, "");
  next = replaceTracked(next, /(?:^|\s)\|\|(?:\s|$)/g, " ");
  next = replaceTracked(next, /^\s*\|\s*/, "");
  next = replaceTracked(next, /\s*\|\s*$/, "");
  next = replaceTracked(next, /[ \t]{2,}/g, " ");
  let start = 0;
  let end = next.text.length;
  while (start < end && (next.text[start] === " " || next.text[start] === "\t")) start += 1;
  while (end > start && (next.text[end - 1] === " " || next.text[end - 1] === "\t")) end -= 1;
  return { text: next.text.slice(start, end), origin: next.origin.slice(start, end) };
}

function loneListMarker(value: string): boolean {
  return /^(?:[-*]|\(\d+\)|\d+\.)$/.test(value.trim());
}

const FINITE_AUXILIARY = /^(?:am|is|are|was|were|be|been|being|has|have|had|do|does|did|can|could|may|might|must|shall|should|will|would)\b/i;

/** A slot word opens a scaffold slot unless a finite auxiliary takes it as its subject. */
function slotOpens(line: string, index: number): boolean {
  if (!hasLeftBoundary(line, index) || !SLOT_WORD.test(line.slice(index))) return false;
  const word = SLOT_WORD.exec(line.slice(index))![0];
  const after = line.slice(skipSpaces(line, index + word.length));
  return !FINITE_AUXILIARY.test(after);
}

function isTimeColon(line: string, index: number): boolean {
  return /[0-9]/.test(line[index - 1] ?? "") && /[0-9]/.test(line[index + 1] ?? "");
}

function restAfterColon(line: string, colon: number): string {
  let cursor = colon + 1;
  if (line.startsWith("**", cursor)) cursor += 2;
  return line.slice(skipSpaces(line, cursor));
}

/** Scaffold after a source-label colon: a slot, "source" plus a slot, or a verdict. */
function scaffoldFollowsColon(line: string, colon: number): boolean {
  const rest = restAfterColon(line, colon);
  if (/^source\s+(?:LIMBS|BEARING|ACTS|ACTOR|ACTION|OBJECT|PROCEEDING)\b/.test(rest)) return true;
  if (SLOT_WORD.test(rest)) return true;
  if (/^(?:same|different) act\b/.test(rest)) return true;
  if (/^condition the ruling attaches\b/i.test(rest)) return true;
  return false;
}

/** The citation or legacy source sits immediately before this colon. */
function sourceAnchorsColon(line: string, from: number, colon: number): boolean {
  const span = citationEnd(line.slice(from));
  if (span <= 0) return false;
  let after = skipSpaces(line, from + span);
  if (line.startsWith("**", after)) after += 2;
  return skipSpaces(line, after) === colon;
}

/** The colon that belongs to the SCOPE or SWEEP word itself, not a later colon in the line. */
function headColon(line: string, from: number): number {
  let at = from;
  const head = /^(?:\*\*)?(?:SCOPE|SWEEP)\b/.exec(line.slice(from));
  if (head) {
    at = skipSpaces(line, from + head[0].length);
    if (line.startsWith("**", at)) at = skipSpaces(line, at + 2);
  }
  if (line[at] !== ":" || isTimeColon(line, at)) return -1;
  return at;
}

/**
 * A colon ends a SCOPE or SWEEP source label when it belongs to the head, when scaffold
 * material follows it, or when a real source label sits immediately before it.
 * A colon between digits is a time.
 */
function sourceColon(line: string, from: number): number {
  const attached = headColon(line, from);
  if (attached >= 0) return attached;
  for (let cursor = from; cursor < line.length; cursor += 1) {
    if (line[cursor] !== ":") continue;
    if (isTimeColon(line, cursor)) continue;
    if (scaffoldFollowsColon(line, cursor) || sourceAnchorsColon(line, from, cursor)) return cursor;
  }
  return -1;
}

/** A later colon followed by ordinary prose, so SCOPE or SWEEP does not open a scaffold head. */
function proseColonBlocksHead(line: string, from: number): boolean {
  const attached = headColon(line, from);
  for (let cursor = from; cursor < line.length; cursor += 1) {
    if (line[cursor] !== ":" || cursor === attached || isTimeColon(line, cursor)) continue;
    return !(scaffoldFollowsColon(line, cursor) || sourceAnchorsColon(line, from, cursor));
  }
  return false;
}

/**
 * SCOPE or SWEEP after a sentence or field boundary is ordinary prose when it has no
 * source-label colon and a lowercase prose word follows it.
 */
function proseScopeHead(line: string, index: number): boolean {
  const bold = line.startsWith("**", index) ? 2 : 0;
  const head = /^(?:SCOPE|SWEEP)\b/.exec(line.slice(index + bold));
  if (!head) return false;
  const after = index + bold + head[0].length;
  const probe = skipSpaces(line, after);
  if (probe === after) return false;
  if (sourceColon(line, probe) >= 0) return false;
  const next = line.slice(probe);
  if (!/^[a-z]/.test(next)) return false;
  if (/^(?:same|different) act\b/.test(next) || /^source\b/.test(next) || /^none\b/.test(next)) return false;
  if (/^condition the ruling attaches\b/i.test(next)) return false;
  return true;
}

/** A SCOPE verdict is only "same act" or "different act". A condition ends at its own value. */
function consumeVerdict(line: string, index: number): ScaffoldHit | null {
  const slice = line.slice(index);
  const verdict = /^(?:different|same) act\b/.exec(slice);
  const matchField = /^(?:ACTOR|ACTION) match\b/.exec(slice);
  const condition = /^condition the ruling attaches\s*:/i.exec(slice);
  const matched = verdict ?? matchField ?? condition;
  if (!matched) return null;
  let end = index + matched[0].length;
  if (verdict) {
    if (line[end] === ".") end += 1;
    return { end, continuesField: true, inSlot: false, inner: false };
  }
  const probe = skipSpaces(line, end);
  const none = condition ? /^none\b/i.exec(line.slice(probe)) : null;
  if (none) return { end: probe + none[0].length, continuesField: true, inSlot: false, inner: false };
  const next = line[probe] ?? "";
  const hasValue = probe < line.length && next !== "|" && next !== "[";
  return { end, continuesField: false, inSlot: hasValue, inner: false };
}

const PIN = String.raw`\(\d+[A-Za-z]?\)(?:\([A-Za-z0-9]+\))*`;
const LIMB_BODY = new RegExp(String.raw`^(?:` +
  String.raw`\d+=(?:whole|${PIN})|` +
  String.raw`whole|` +
  String.raw`${PIN}|` +
  String.raw`\[SO\s+\d+(?:\(\d+\))?(?:\([A-Za-z0-9]+\))*\]|` +
  String.raw`\d+(?:\(\d+\))?|` +
  String.raw`(?:SO|SR|Appendix|Speaker ruling)\s+[0-9A-Za-z]+(?:\/[0-9A-Za-z]+)?(?:\([^)]*\))*` +
  String.raw`)\s+`);

/** Length of a checklist limb label, including the space before the slot it introduces. */
function limbLength(line: string, index: number): number {
  const match = LIMB_BODY.exec(line.slice(index));
  if (!match) return 0;
  const after = index + match[0].length;
  if (!slotOpens(line, after)) return 0;
  return match[0].length;
}

/** An ACTS value is a scaffold act record, or ordinary prose. */
function actsValueKind(line: string, index: number): "record" | "prose" {
  const at = skipSpaces(line, index);
  const slice = line.slice(at);
  if (!slice) return "prose";
  if (/^(?:same|different) act\b/.test(slice)) return "record";
  if (slotOpens(line, at)) return "record";
  if (limbLength(line, at) > 0) return "record";
  return "prose";
}

function skipLimbLabel(line: string, index: number): number {
  const at = skipSpaces(line, index);
  const length = limbLength(line, at);
  return length > 0 ? at + length : index;
}

/** Marks that sit beside a citation and do not continue its field. A pin or a parenthesised citation is not one. */
function skipBoundaryMarks(line: string, index: number): number {
  let cursor = index;
  while (cursor < line.length) {
    const spaced = skipSpaces(line, cursor);
    if (spaced > cursor) {
      cursor = spaced;
      continue;
    }
    if (line.startsWith("**", cursor)) {
      cursor += 2;
      continue;
    }
    const mark = line[cursor] ?? "";
    if (mark === "(" && (pinLength(line.slice(cursor)) > 0 || citationBoundary(line, cursor) > cursor)) break;
    if (/[,;:]/.test(mark) || mark === "-" || mark === "—" || mark === "–" || /["'“”‘’()]/.test(mark)) {
      cursor += 1;
      continue;
    }
    break;
  }
  return cursor;
}

/** A bare subparagraph ends the field when a citation follows that subparagraph. */
function subparagraphEndsField(line: string, index: number): boolean {
  if (!hasLeftBoundary(line, index)) return false;
  const pins = pinLength(line.slice(index));
  if (pins <= 0) return false;
  const after = skipSpaces(line, index + pins);
  return citationBoundary(line, after) > after;
}

/** The residue value "none" ends at a citation, a bare subparagraph, or the record end. */
function residueFollows(line: string, index: number): boolean {
  const at = skipSpaces(line, index);
  if (at >= line.length || line[at] === "|" || line.startsWith("**", at)) return true;
  if (citationBoundary(line, at) > at || pinLength(line.slice(at)) > 0) return true;
  if (/[.,;:!?]/.test(line[at] ?? "")) return true;
  return opensLabel(line, at);
}

/** A pipe ends a residue field. A pipe inside the one kept slot does not, unless a scaffold field follows it. */
function pipeSeparates(line: string, index: number, residue: boolean): boolean {
  if (line[index] !== "|") return false;
  const after = skipSpaces(line, index + (line.startsWith("||", index) ? 2 : 1));
  if (tailHasScaffold(line, after)) return true;
  const label = consumeScaffoldLabel(line, after, false);
  if (label && (!SLOT_WORD.test(line.slice(after)) || slotOpens(line, after))) return true;
  return residue;
}

/** A sentence-ending mark that is not an abbreviation. */
function sentenceMark(line: string, index: number): boolean {
  return /[.!?]/.test(line[index] ?? "") && !abbreviationPeriod(line, index);
}

/**
 * A citation ends a residue field. A sentence-ending mark does not end a kept slot,
 * and it does not hide the next slot label.
 */
function citationEndsField(line: string, index: number, residue: boolean): boolean {
  if (boldCheckedProse(line, index)) return true;
  const end = citationBoundary(line, index);
  if (end < 0) return false;
  const cursor = skipBoundaryMarks(line, end);
  if (sentenceMark(line, cursor)) {
    const next = skipSpaces(line, cursor + 1);
    if (slotOpens(line, next)) return false;
    return residue;
  }
  if (cursor >= line.length) return true;
  if (pipeSeparates(line, cursor, residue)) return true;
  if (citationBoundary(line, cursor) > cursor || subparagraphEndsField(line, cursor)) return true;
  if (/^[A-Z]/.test(line[cursor] ?? "") && !slotOpens(line, cursor) && !/^(?:same|different) act\b/.test(line.slice(cursor))) return true;
  return false;
}

/**
 * On a list-marked line, a capitalised checked sentence after a filled residue value
 * ends that value. The sentence runs to its own sentence mark and a citation follows it.
 */
function listedCheckedSentence(line: string, index: number): boolean {
  if (!hasLeftBoundary(line, index)) return false;
  const slice = line.slice(index);
  if (!/^[A-Z][a-z]/.test(slice)) return false;
  if (slotOpens(line, index) || citationBoundary(line, index) > index) return false;
  let cursor = index;
  let words = 0;
  while (cursor < line.length) {
    const ch = line[cursor] ?? "";
    if (ch === "|" || ch === "[") return false;
    if (hasLeftBoundary(line, cursor) && slotOpens(line, cursor)) return false;
    if (/[A-Za-z]/.test(ch) && (cursor === index || !/[A-Za-z]/.test(line[cursor - 1] ?? ""))) words += 1;
    if (sentenceMark(line, cursor)) {
      if (words < 2) return false;
      const after = skipSpaces(line, cursor + 1);
      return after >= line.length || citationBoundary(line, after) > after || line[after] === "|";
    }
    cursor += 1;
  }
  return false;
}

/** A bold sentence ends a residue field only when a citation, or the end of the field, follows it. */
function boldCheckedProse(line: string, index: number): boolean {
  if (!hasLeftBoundary(line, index) || !line.startsWith("**", index)) return false;
  const close = line.indexOf("**", index + 2);
  if (close < 0) return false;
  const innerAt = skipSpaces(line, index + 2);
  if (citationBoundary(line, innerAt) > innerAt) return false;
  const inner = line.slice(index + 2, close).trim();
  if (!/^[A-Z]/.test(inner) || !/[.!?]/.test(inner)) return false;
  const after = skipSpaces(line, close + 2);
  if (after >= line.length || citationBoundary(line, after) > after) return true;
  const mark = line[after] ?? "";
  return mark === "|" || mark === "," || mark === ";" || subparagraphEndsField(line, after);
}

type MarkFrame = { kind: "quote" | "bold"; close: string };

/** An open marker is live only when a matching closer follows it on this line. */
function frameClosesLater(line: string, index: number, frame: MarkFrame): boolean {
  return line.indexOf(frame.close, index) >= 0;
}

/** Pair quotation marks and bold markers. A closer matches only the open frame. */
function takeMark(line: string, index: number, frames: MarkFrame[]): { next: number; closed: boolean; opened: boolean } | null {
  if (line.startsWith("**", index)) {
    const top = frames[frames.length - 1];
    if (top?.kind === "bold") {
      frames.pop();
      return { next: index + 2, closed: true, opened: false };
    }
    frames.push({ kind: "bold", close: "**" });
    return { next: index + 2, closed: false, opened: true };
  }
  const mark = line[index] ?? "";
  const previous = line[index - 1] ?? "";
  const next = line[index + 1] ?? "";
  if ((mark === "'" || mark === "’") && /[A-Za-z]/.test(previous) && (/[A-Za-z]/.test(next) || next === "'" || next === "’")) return null;
  const closeFor: Record<string, string> = { "\"": "\"", "'": "'", "“": "”", "‘": "’" };
  const top = frames[frames.length - 1];
  if (top?.kind === "quote" && (mark === top.close || (top.close === "\"" && mark === "\""))) {
    frames.pop();
    return { next: index + 1, closed: true, opened: false };
  }
  const close = closeFor[mark];
  if (!close || mark === "”" || mark === "’") return null;
  frames.push({ kind: "quote", close });
  return { next: index + 1, closed: false, opened: true };
}

/** A sentence-ending mark closes a verdict continuation. The mark belongs to the verdict. */
function clauseEnd(line: string, index: number): boolean {
  if (!/[.!?]/.test(line[index] ?? "") || abbreviationPeriod(line, index)) return false;
  let after = skipSpaces(line, index + 1);
  while (after < line.length) {
    if (line.startsWith("**", after)) {
      after = skipSpaces(line, after + 2);
      continue;
    }
    if (/["'“”‘’]/.test(line[after] ?? "")) {
      after = skipSpaces(line, after + 1);
      continue;
    }
    break;
  }
  if (after >= line.length) return true;
  if (citationBoundary(line, after) > after) return true;
  return /^[A-Z]/.test(line[after] ?? "");
}

/** The closing bold of a removed SCOPE or SWEEP record, not bold that wraps prose which stays. */
function closingBold(line: string, index: number): boolean {
  if (!line.startsWith("**", index)) return false;
  const next = line[index + 2] ?? "";
  if (next === "" || /\s/.test(next) || next === "|" || next === "[") return true;
  if (/[,;:.!?)\-—–"'“”‘’]/.test(next)) return true;
  return citationBoundary(line, index + 2) > index + 2;
}

/** Lowercase words on the same clause continue a verdict until a pipe or a new field. */
function verdictContinuation(line: string, index: number): boolean {
  const slice = line.slice(index);
  if (!slice || slice[0] === "|" || slice[0] === "[") return false;
  if (slotOpens(line, index) || /^(?:same|different) act\b/.test(slice)) return false;
  if (/^condition the ruling attaches\b/i.test(slice)) return false;
  if (citationBoundary(line, index) > index) return false;
  return /^[a-z]/.test(slice);
}

function tailHasScaffold(line: string, index: number): boolean {
  for (let cursor = index; cursor < line.length; cursor += 1) {
    if (!hasLeftBoundary(line, cursor)) continue;
    if (slotOpens(line, cursor)) return true;
    if (limbLength(line, cursor) > 0) return true;
    const rest = line.slice(cursor);
    if (/^(?:same|different) act\b/.test(rest) || /^condition the ruling attaches\b/i.test(rest)) return true;
  }
  return false;
}

/** A citation that follows a field, in the forms the citation grammar reads. */
function readsField(value: string): boolean {
  return value === "slot" || value === "verdict";
}

function citationBoundary(line: string, index: number): number {
  if (!hasLeftBoundary(line, index)) return -1;
  const slice = line.slice(index);
  const quoted = quotedPlaceholderEnd(slice);
  if (quoted > 0) return index + quoted;
  const direct = citationEnd(slice);
  if (direct > 0) return index + direct;
  if (slice.startsWith("(")) {
    const close = balancedClose(slice);
    if (close > 1 && citationEnd(slice.slice(1, close)) === close - 1) return index + close + 1;
  }
  if (slice.startsWith("**")) {
    const inner = skipSpaces(line, index + 2);
    const cited = citationBoundary(line, inner);
    if (cited > inner && line.startsWith("**", skipSpaces(line, cited))) return skipSpaces(line, cited) + 2;
  }
  return -1;
}

function sentenceHasCheckedCitation(sentence: string): boolean {
  const assessment = assessCitations(sentence, []);
  const placeholder = (start: number, end: number) => {
    const slice = sentence.slice(start, end).replace(/\s+/g, " ").trim().toLowerCase();
    return slice === "citation not verified" || slice === "[citation not verified]";
  };
  for (const bracket of assessment.brackets) {
    if (bracket.class === "not_citation" || placeholder(bracket.start, bracket.end)) continue;
    return true;
  }
  for (const mention of assessment.mentions) {
    if (mention.kind === "editorial" || mention.status === "not_citation" || placeholder(mention.start, mention.end)) continue;
    return true;
  }
  return false;
}

function dropEmptyHeadings(text: string): string {
  const lines = text.split("\n");
  const drop = new Set<number>();
  for (let index = 0; index < lines.length; index += 1) {
    if (!SECTION_HEADINGS.has(lines[index]?.trim() ?? "")) continue;
    let next = index + 1;
    while (next < lines.length && lines[next]?.trim() === "") next += 1;
    if (next < lines.length && !SECTION_HEADINGS.has(lines[next]?.trim() ?? "")) continue;
    for (let cursor = index; cursor < next; cursor += 1) drop.add(cursor);
  }
  if (drop.size === 0) return text;
  return lines.filter((_, index) => !drop.has(index)).join("\n");
}

function locateSpan(origin: readonly number[], start: number, end: number): { start: number; end: number } | null {
  const need = end - start;
  if (need <= 0) return null;
  for (let index = 0; index + need <= origin.length; index += 1) {
    if (origin[index] !== start) continue;
    let matches = true;
    for (let cursor = 1; cursor < need; cursor += 1) {
      if (origin[index + cursor] !== start + cursor) {
        matches = false;
        break;
      }
    }
    if (matches) return { start: index, end: index + need };
  }
  return null;
}

type RichSegment = Segment & {
  role: "prose" | "slot" | "verdict" | "tail";
  slotKind: string;
  actRecord: boolean;
  follows: number;
};

/** A slot word after a sentence mark opens a field when the rest of the line still carries scaffold. */
function laterSlotField(line: string, index: number): boolean {
  const word = SLOT_WORD.exec(line.slice(index));
  if (!word) return false;
  const rest = line.slice(index + word[0].length);
  if (/\|/.test(rest)) return true;
  return /(?:^|\s)(?:LIMBS|BEARING|ACTS|ACTOR|ACTION|OBJECT|PROCEEDING)\b/.test(rest);
}

/** Remove internal labels that open a scaffold field. A table row is left unchanged. */
function stripScaffoldLine(line: string): Tracked {
  const identity = (): Tracked => ({ text: line, origin: [...line].map((_, cursor) => cursor) });
  if (isMarkdownTableRow(line)) return identity();
  let index = 0;
  let lead = "";
  let checked = "";
  let checkedOrigin: number[] = [];
  const segments: RichSegment[] = [];
  let scaffold = false;
  let field = true;
  let inSlot = false;
  let scopeLine = false;
  let sweepLine = false;
  let ordinaryActs = false;
  let actRecordMode = false;
  let role: RichSegment["role"] = "prose";
  let slotKind = "";
  let segmentAct = false;
  let readingVerdict = false;
  let follows = -1;
  let afterVerdict = false;
  let scaffoldTail = false;
  let citationClosed = false;
  let boldFieldEnded = false;
  let citationGuard = -1;
  let boldWrapped = false;
  let removedEmpty = false;
  let markFrames: MarkFrame[] = [];
  const flush = () => {
    const filled = /\S/.test(checked);
    if (filled) {
      segments.push({
        text: checked,
        origin: checkedOrigin,
        slot: role === "slot",
        role,
        slotKind,
        actRecord: segmentAct,
        follows,
      });
    }
    checked = "";
    checkedOrigin = [];
    follows = -1;
  };
  const releaseField = () => {
    inSlot = false;
    readingVerdict = false;
    role = "prose";
    slotKind = "";
    segmentAct = false;
    ordinaryActs = false;
  };
  const indent = line.length - line.trimStart().length;
  const marker = LIST_MARKER.exec(line.slice(indent));
  if (marker) {
    lead = line.slice(0, indent + marker[0].length);
    index = indent + marker[0].length;
    field = true;
  }
  const labelWord = (at: number) => /^(?:SCOPE|SWEEP|LIMBS|BEARING|ACTS|ACTOR|ACTION|OBJECT|PROCEEDING)\b/.exec(line.slice(at).replace(/^\*\*/, ""));
  const apply = (hit: ScaffoldHit, at: number) => {
    flush();
    scaffold = true;
    index = hit.end;
    field = hit.continuesField;
    inSlot = hit.inSlot;
    readingVerdict = false;
    const word = labelWord(at);
    const name = word?.[0] ?? "";
    if (name === "SCOPE") scopeLine = true;
    if (name === "SWEEP") sweepLine = true;
    if ((name === "SCOPE" || name === "SWEEP") && line.startsWith("**", at) && !line.slice(at + 2, index).includes("**")) boldWrapped = true;
    if (name === "ACTS") {
      role = "slot";
      slotKind = "ACTS";
      if (actsValueKind(line, hit.end) === "record") {
        actRecordMode = true;
        ordinaryActs = false;
        segmentAct = true;
        index = skipLimbLabel(line, hit.end);
        field = true;
        inSlot = false;
      } else {
        ordinaryActs = true;
        actRecordMode = false;
        segmentAct = false;
        inSlot = true;
        field = false;
      }
      return;
    }
    if (/^(?:LIMBS|BEARING|ACTOR|ACTION|OBJECT|PROCEEDING)$/.test(name)) {
      afterVerdict = false;
      if (!inSlot) {
        removedEmpty = true;
        const next = skipSpaces(line, index);
        if (citationBoundary(line, next) > next) {
          role = "slot";
          slotKind = name;
          field = false;
        } else {
          role = "prose";
          field = true;
        }
        return;
      }
      role = "slot";
      slotKind = name;
      segmentAct = actRecordMode;
      ordinaryActs = false;
      return;
    }
    role = "prose";
    slotKind = "";
    segmentAct = false;
    ordinaryActs = false;
  };
  const applyVerdict = (hit: ScaffoldHit) => {
    flush();
    scaffold = true;
    index = hit.end;
    field = hit.continuesField;
    inSlot = hit.inSlot;
    readingVerdict = hit.inSlot;
    role = hit.inSlot ? "verdict" : "prose";
    slotKind = "";
    segmentAct = actRecordMode;
    ordinaryActs = false;
    afterVerdict = hit.continuesField && !hit.inSlot;
    if (!hit.inSlot) removedEmpty = true;
    markFrames = [];
  };
  const scopeHead = (at: number) => /^(?:\*\*)?(?:SCOPE|SWEEP)\b/.test(line.slice(at));
  while (index < line.length) {
    if (field) {
      const at = skipSpaces(line, index);
      const midField = at > indent + (marker ? marker[0].length : 0);
      const hit = midField && proseScopeHead(line, at) ? null : consumeScaffoldLabel(line, at, false);
      if (hit) {
        apply(hit, at);
        continue;
      }
      if (scopeLine || actRecordMode) {
        const verdict = consumeVerdict(line, at);
        if (verdict) {
          applyVerdict(verdict);
          continue;
        }
      }
      const limb = limbLength(line, at);
      if (limb > 0 && (scaffoldTail || sweepLine || actRecordMode)) {
        actRecordMode = true;
        scaffold = true;
        segmentAct = true;
        index = at + limb;
        field = true;
        continue;
      }
      if (afterVerdict && verdictContinuation(line, at)) {
        readingVerdict = true;
        role = "verdict";
        inSlot = true;
        field = false;
        afterVerdict = false;
        markFrames = [];
        index = at;
      } else {
        index = at;
        field = false;
        afterVerdict = false;
      }
    }
    if (!inSlot && !readingVerdict && !ordinaryActs && hasLeftBoundary(line, index) && slotOpens(line, index) && (scaffold || laterSlotField(line, index))) {
      let previous = index - 1;
      while (previous >= 0 && (line[previous] === " " || line[previous] === "\t")) previous -= 1;
      if (sentenceMark(line, previous)) {
        const hit = consumeScaffoldLabel(line, index, false);
        if (hit) {
          apply(hit, index);
          continue;
        }
      }
    }
    if ((inSlot || scaffoldTail) && !ordinaryActs && hasLeftBoundary(line, index) && slotOpens(line, index)) {
      const hit = consumeScaffoldLabel(line, index, false);
      if (hit) {
        apply(hit, index);
        continue;
      }
    }
    if (hasLeftBoundary(line, index) && scopeHead(index) && !proseScopeHead(line, index)) {
      const hit = consumeScaffoldLabel(line, index, true);
      if (hit) {
        apply(hit, index);
        continue;
      }
    }
    if (/^CONDITION\s+\d+\s*:/.test(line.slice(index))) {
      const hit = consumeScaffoldLabel(line, index, false);
      if (hit) {
        apply(hit, index);
        continue;
      }
    }
    if (/^(?:matching sources|source_conditions)\s*:/i.test(line.slice(index)) || /^PLACEMENT\s+question_conditions\s*:/.test(line.slice(index)) || /^QUESTION-ACT\b/.test(line.slice(index))) {
      const hit = consumeScaffoldLabel(line, index, false);
      if (hit) {
        apply(hit, index);
        continue;
      }
    }
    if ((readsField(role) || readingVerdict) && subparagraphEndsField(line, index)) {
      flush();
      releaseField();
    }
    const residueField = readingVerdict
      || segmentAct
      || (sweepLine && (slotKind === "LIMBS" || slotKind === "BEARING"))
      || segments.some((item) => item.role === "slot" && !item.actRecord && item.slotKind !== "ACTS" && !(sweepLine && (item.slotKind === "LIMBS" || item.slotKind === "BEARING")));
    if (marker && sweepLine && readsField(role) && (slotKind === "LIMBS" || slotKind === "BEARING") && /\S/.test(checked) && listedCheckedSentence(line, index)) {
      flush();
      releaseField();
    }
    if ((readsField(role) || readingVerdict) && citationEndsField(line, index, residueField)) {
      const cited = citationBoundary(line, index);
      if (residueField && boldCheckedProse(line, index)) boldFieldEnded = true;
      flush();
      releaseField();
      if (cited > index) {
        citationClosed = true;
        citationGuard = cited;
      }
    }
    if (scaffold && (line.startsWith("||", index) || line[index] === "|")) {
      const width = line.startsWith("||", index) ? 2 : 1;
      const after = skipSpaces(line, index + width);
      const opens = width === 2
        || (!proseScopeHead(line, after) && consumeScaffoldLabel(line, after, false) !== null && (!SLOT_WORD.test(line.slice(after)) || slotOpens(line, after)))
        || ((scopeLine || actRecordMode) && consumeVerdict(line, after) !== null)
        || limbLength(line, after) > 0;
      const anotherFilledSlot = segments.some((item) => item.role === "slot" && !item.actRecord && item.slotKind !== "ACTS" && !(sweepLine && (item.slotKind === "LIMBS" || item.slotKind === "BEARING")));
      const residuePipe = readsField(role) && /\S/.test(checked) && (
        opens
        || tailHasScaffold(line, after)
        || (sweepLine && (slotKind === "LIMBS" || slotKind === "BEARING"))
        || segmentAct
        || readingVerdict
        || anotherFilledSlot
      );
      if (opens || !/\S/.test(checked) || residuePipe || citationClosed || boldFieldEnded) {
        boldFieldEnded = false;
        flush();
        index += width;
        field = opens || residuePipe || limbLength(line, after) > 0;
        if (residuePipe || opens || citationClosed) scaffoldTail = true;
        citationClosed = false;
        releaseField();
        continue;
      }
    }
    const mark = line[index] ?? "";
    if (readingVerdict) {
      const paired = takeMark(line, index, markFrames);
      if (paired) {
        for (let cursor = index; cursor < paired.next; cursor += 1) {
          checked += line[cursor] ?? "";
          checkedOrigin.push(cursor);
        }
        index = paired.next;
        if (paired.closed && markFrames.length === 0) {
          const width = line.startsWith("**", index - 2) ? 2 : 1;
          const inside = index - width - 1;
          const endsSentence = inside >= 0 && sentenceMark(line, inside);
          const next = skipSpaces(line, index);
          if (endsSentence && (next >= line.length || (/^[A-Z]/.test(line[next] ?? "") && !slotOpens(line, next)))) {
            flush();
            releaseField();
          }
        }
        continue;
      }
      const liveFrames = markFrames.filter((frame) => frameClosesLater(line, index, frame));
      if (liveFrames.length === 0 && sentenceMark(line, index)) {
        const after = skipSpaces(line, index + 1);
        const fresh = after < line.length && takeMark(line, after, [])?.opened === true;
        if (after >= line.length || fresh || (/^[A-Z]/.test(line[after] ?? "") && !slotOpens(line, after))) {
          flush();
          releaseField();
          index += 1;
          continue;
        }
      }
    }
    if (boldWrapped && !inSlot && !readingVerdict && closingBold(line, index)) {
      index += 2;
      boldWrapped = false;
      continue;
    }
    if (citationClosed && index >= citationGuard && /[A-Za-z0-9]/.test(mark)) {
      citationClosed = false;
      citationGuard = -1;
    }
    checked += mark;
    checkedOrigin.push(index);
    index += 1;
    field = false;
  }
  flush();
  if (!scaffold) return identity();
  const countable = segments.filter((segment) => segment.role === "slot"
    && !segment.actRecord
    && segment.slotKind !== "ACTS"
    && !(sweepLine && (segment.slotKind === "LIMBS" || segment.slotKind === "BEARING")));
  const keepSlot = (segment: RichSegment) => {
    if (segment.role !== "slot") return false;
    if (segment.actRecord) return false;
    if (sweepLine && (segment.slotKind === "LIMBS" || segment.slotKind === "BEARING")) return false;
    if (segment.slotKind === "ACTS") return true;
    if (countable.length >= 2) return false;
    return countable.length === 1 && countable[0] === segment;
  };
  const withoutLeadingPipe = (segment: RichSegment): RichSegment => {
    const match = /^\s*\|+\s*/.exec(segment.text);
    if (!match) return { ...segment, role: "prose" };
    return { ...segment, role: "prose", text: segment.text.slice(match[0].length), origin: segment.origin.slice(match[0].length) };
  };
  const chosen = segments.flatMap((segment) => {
    if (segment.role === "tail") {
      const parent = segments[segment.follows];
      if (parent && keepSlot(parent)) return [segment];
      const prose = withoutLeadingPipe(segment);
      return prose.text.trim() ? [prose] : [];
    }
    if (segment.role === "prose" || keepSlot(segment)) return [segment];
    return [];
  });
  if (lead) {
    chosen.unshift({ text: lead, origin: [...lead].map((_, cursor) => cursor), slot: false, role: "prose", slotKind: "", actRecord: false, follows: -1 });
  }
  const combined = chosen.reduce<Tracked>((left, segment) => ({
    text: `${left.text}${segment.text}`,
    origin: [...left.origin, ...segment.origin],
  }), { text: "", origin: [] });
  const tidied = tidyTracked(combined);
  const prose = tidied.text.replace(/\[[^\]]*\]/g, "").replace(/\|/g, " ");
  const removedField = removedEmpty || segments.some((segment) => (segment.role === "slot" || segment.role === "verdict" || segment.actRecord) && !keepSlot(segment));
  if ((!removedField && !/[A-Za-z0-9]/.test(prose)) || loneListMarker(tidied.text.replace(/\[[^\]]*\]/g, ""))) {
    return { text: "", origin: [] };
  }
  return tidied;
}

export type ScaffoldSpan = { start: number; end: number; remove: boolean };

/** One request's ordered scaffold spans, taken from the original answer before any removal. */
export type ScaffoldCarry = { text: string; spans: ScaffoldSpan[] };

function scaffoldSpans(text: string): ScaffoldSpan[] {
  const spans: ScaffoldSpan[] = [];
  const push = (start: number, end: number, remove: boolean) => {
    if (end <= start) return;
    const last = spans[spans.length - 1];
    if (last && last.remove === remove && last.end === start) last.end = end;
    else spans.push({ start, end, remove });
  };
  let offset = 0;
  const lines = text.split("\n");
  lines.forEach((line, lineIndex) => {
    const tracked = stripScaffoldLine(line);
    const kept = new Set(tracked.origin.filter((origin) => origin >= 0));
    const decided = tracked.text !== line;
    for (let index = 0; index < line.length; index += 1) {
      push(offset + index, offset + index + 1, decided && !kept.has(index));
    }
    if (lineIndex < lines.length - 1) push(offset + line.length, offset + line.length + 1, false);
    offset += line.length + 1;
  });
  return spans;
}

/** Build the span list for this request's original answer. The caller keeps it. */
export function snapshotScaffoldText(text: string): ScaffoldCarry {
  const source = String(text ?? "").replace(/\r\n/g, "\n");
  return { text: source, spans: scaffoldSpans(source) };
}

function removalMask(carry: ScaffoldCarry): Uint8Array {
  const mask = new Uint8Array(carry.text.length);
  for (const span of carry.spans) {
    if (!span.remove) continue;
    for (let index = span.start; index < span.end && index < mask.length; index += 1) mask[index] = 1;
  }
  return mask;
}

/**
 * Align the shortened text to the original. A kept original character is preferred
 * over a removed one, and a contiguous run is preferred over a jump.
 * Returns, for each shortened index, the original index or -1.
 */
/**
 * Align the shortened text to the original. A kept original character is preferred
 * over a removed one, and a contiguous run is preferred over a jump.
 * Returns, for each shortened index, the original index or -1.
 * Long texts use the same decisions as short ones.
 */
function alignShortened(before: string, after: string, removed: Uint8Array): Int32Array {
  const n = before.length;
  const m = after.length;
  if (n === 0 || m === 0 || before === after || n * m <= 6_000_000) return alignExact(before, after, removed);
  return alignLong(before, after, removed);
}

function alignExact(before: string, after: string, removed: Uint8Array): Int32Array {
  const n = before.length;
  const m = after.length;
  const map = new Int32Array(m).fill(-1);
  if (n === 0 || m === 0) return map;
  if (before === after) {
    for (let index = 0; index < m; index += 1) map[index] = index;
    return map;
  }
  const width = m + 1;
  const score = new Float64Array((n + 1) * width);
  const move = new Uint8Array((n + 1) * width);
  // 1 diagonal, 2 up (skip before), 3 left (skip after)
  for (let i = 1; i <= n; i += 1) {
    move[i * width] = 2;
    const b = before.charCodeAt(i - 1);
    const kept = removed[i - 1] === 0;
    for (let j = 1; j <= m; j += 1) {
      const cell = i * width + j;
      let best = score[(i - 1) * width + j];
      let how = 2;
      const left = score[i * width + (j - 1)];
      if (left > best) {
        best = left;
        how = 3;
      }
      if (b === after.charCodeAt(j - 1)) {
        const prev = (i - 1) * width + (j - 1);
        const contiguous = move[prev] === 1 ? 1.5 : 0;
        const diag = score[prev] + (kept ? 3 : 1) + contiguous;
        if (diag >= best) {
          best = diag;
          how = 1;
        }
      }
      score[cell] = best;
      move[cell] = how;
    }
  }
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const how = move[i * width + j];
    if (how === 1) {
      map[j - 1] = i - 1;
      i -= 1;
      j -= 1;
    } else if (how === 2) i -= 1;
    else j -= 1;
  }
  return map;
}

/**
 * The alignment score of the shortened text against the original, restricted to the
 * band lo <= i - j <= hi. Uses the same weights and tie rules as alignExact.
 */
function alignBand(before: string, after: string, removed: Uint8Array, lo: number, hi: number): { map: Int32Array; score: number; edge: boolean } | null {
  const n = before.length;
  const m = after.length;
  if (n - m < lo || n - m > hi || lo > 0 || hi < 0) return null;
  const width = hi - lo + 1;
  const none = Number.NEGATIVE_INFINITY;
  const score = new Float64Array((n + 1) * width).fill(none);
  const move = new Uint8Array((n + 1) * width);
  const at = (i: number, j: number) => {
    const d = i - j;
    return d < lo || d > hi ? -1 : i * width + (d - lo);
  };
  const value = (i: number, j: number) => {
    const cell = at(i, j);
    return cell < 0 ? none : score[cell]!;
  };
  for (let j = 0; j <= m; j += 1) {
    const cell = at(0, j);
    if (cell < 0) continue;
    if (j === 0) score[cell] = 0;
    else {
      score[cell] = value(0, j - 1);
      move[cell] = 3;
    }
  }
  for (let i = 1; i <= n; i += 1) {
    const b = before.charCodeAt(i - 1);
    const kept = removed[i - 1] === 0;
    const from = Math.max(0, i - hi);
    const to = Math.min(m, i - lo);
    for (let j = from; j <= to; j += 1) {
      const cell = i * width + (i - j - lo);
      if (j === 0) {
        score[cell] = value(i - 1, 0);
        move[cell] = 2;
        continue;
      }
      let best = value(i - 1, j);
      let how = 2;
      const left = value(i, j - 1);
      if (left > best) {
        best = left;
        how = 3;
      }
      if (b === after.charCodeAt(j - 1)) {
        const prev = at(i - 1, j - 1);
        if (prev >= 0 && score[prev]! > none) {
          const contiguous = move[prev] === 1 ? 1.5 : 0;
          const diag = score[prev]! + (kept ? 3 : 1) + contiguous;
          if (diag >= best) {
            best = diag;
            how = 1;
          }
        }
      }
      score[cell] = best;
      move[cell] = how;
    }
  }
  const map = new Int32Array(m).fill(-1);
  let i = n;
  let j = m;
  let edge = false;
  while (i > 0 && j > 0) {
    const d = i - j;
    if ((d === lo && lo > -m) || (d === hi && hi < n)) edge = true;
    const how = move[at(i, j)];
    if (how === 1) {
      map[j - 1] = i - 1;
      i -= 1;
      j -= 1;
    } else if (how === 2) i -= 1;
    else j -= 1;
  }
  return { map, score: value(n, m), edge };
}

/**
 * Align a long shortened text with the decisions of alignExact. The search stays in a
 * band around the deletions and rewrites between the two texts and widens until the
 * chosen path lies inside it. There is no greedy fallback.
 */
function alignLong(before: string, after: string, removed: Uint8Array): Int32Array {
  const n = before.length;
  const m = after.length;
  const deleted = Math.max(0, n - m);
  const inserted = Math.max(0, m - n);
  let slack = 16;
  let previous: { map: Int32Array; score: number; edge: boolean } | null = null;
  for (;;) {
    const lo = Math.max(-m, -inserted - slack);
    const hi = Math.min(n, deleted + slack);
    const whole = lo === -m && hi === n;
    if (whole || (n + 1) * (hi - lo + 1) > 64_000_000) {
      if (previous && !previous.edge) return previous.map;
      return alignCheckpointed(before, after, removed);
    }
    const band = alignBand(before, after, removed, lo, hi);
    if (band && !band.edge) {
      if (previous && previous.score === band.score && sameMap(previous.map, band.map)) return band.map;
      previous = band;
      slack *= 2;
      continue;
    }
    previous = band;
    slack *= 2;
  }
}

/**
 * The same alignment as alignExact, recomputing traceback from row checkpoints so a
 * long text does not need the whole table in memory.
 */
function alignCheckpointed(before: string, after: string, removed: Uint8Array): Int32Array {
  const n = before.length;
  const m = after.length;
  const map = new Int32Array(m).fill(-1);
  if (n === 0 || m === 0) return map;
  const step = Math.max(1, Math.floor(Math.sqrt(n)));
  const checkpoints: Array<{ score: Float64Array; move: Uint8Array }> = [];
  let prevScore = new Float64Array(m + 1);
  let prevMove = new Uint8Array(m + 1);
  let curScore = new Float64Array(m + 1);
  let curMove = new Uint8Array(m + 1);
  const fillRow = (i: number, fromScore: Float64Array, fromMove: Uint8Array, toScore: Float64Array, toMove: Uint8Array) => {
    const b = before.charCodeAt(i - 1);
    const kept = removed[i - 1] === 0;
    toScore[0] = fromScore[0]!;
    toMove[0] = 2;
    for (let j = 1; j <= m; j += 1) {
      let best = fromScore[j]!;
      let how = 2;
      const left = toScore[j - 1]!;
      if (left > best) {
        best = left;
        how = 3;
      }
      if (b === after.charCodeAt(j - 1)) {
        const contiguous = fromMove[j - 1] === 1 ? 1.5 : 0;
        const diag = fromScore[j - 1]! + (kept ? 3 : 1) + contiguous;
        if (diag >= best) {
          best = diag;
          how = 1;
        }
      }
      toScore[j] = best;
      toMove[j] = how;
    }
  };
  checkpoints.push({ score: prevScore.slice(), move: prevMove.slice() });
  for (let i = 1; i <= n; i += 1) {
    fillRow(i, prevScore, prevMove, curScore, curMove);
    const swapScore = prevScore;
    prevScore = curScore;
    curScore = swapScore;
    const swapMove = prevMove;
    prevMove = curMove;
    curMove = swapMove;
    if (i % step === 0) checkpoints.push({ score: prevScore.slice(), move: prevMove.slice() });
  }
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const block = Math.floor((i - 1) / step);
    const base = block * step;
    const saved = checkpoints[block]!;
    const rows = i - base;
    const moves: Uint8Array[] = [];
    let s0 = saved.score;
    let m0 = saved.move;
    for (let r = 1; r <= rows; r += 1) {
      const s1 = new Float64Array(m + 1);
      const m1 = new Uint8Array(m + 1);
      fillRow(base + r, s0, m0, s1, m1);
      moves.push(m1);
      s0 = s1;
      m0 = m1;
    }
    while (i > base && j > 0) {
      const how = moves[i - base - 1]![j];
      if (how === 1) {
        map[j - 1] = i - 1;
        i -= 1;
        j -= 1;
      } else if (how === 2) i -= 1;
      else j -= 1;
    }
  }
  return map;
}

function sameMap(left: Int32Array, right: Int32Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

/** A kept neighbour that frames a carried removal on the original line. */
function frameBefore(before: string, removed: Uint8Array, at: number): string | null {
  let start = at;
  while (start > 0 && before[start - 1] !== "\n" && (before[start - 1] === " " || before[start - 1] === "\t")) start -= 1;
  if (start === 0 || before[start - 1] === "\n") return before.slice(start, at);
  if (before[start - 1] === "]") {
    let open = start - 2;
    while (open >= 0 && before[open] !== "[" && before[open] !== "\n") open -= 1;
    if (open >= 0 && before[open] === "[") {
      for (let i = open; i < at; i += 1) if (removed[i] === 1) return null;
      return before.slice(open, at);
    }
    return null;
  }
  if (/[.!?]/.test(before[start - 1] ?? "")) {
    if (removed[start - 1] === 1) return null;
    return before.slice(start - 1, at);
  }
  return null;
}

function frameAfter(before: string, removed: Uint8Array, at: number): string | null {
  let end = at;
  while (end < before.length && before[end] !== "\n" && (before[end] === " " || before[end] === "\t")) end += 1;
  if (end >= before.length || before[end] === "\n") return before.slice(at, end);
  if (before[end] === "[") {
    const close = before.indexOf("]", end + 1);
    if (close > end && !before.slice(end, close).includes("\n")) {
      for (let i = at; i <= close; i += 1) if (removed[i] === 1) return null;
      return before.slice(at, close + 1);
    }
    return null;
  }
  const word = /^[A-Za-z][A-Za-z']*/.exec(before.slice(end));
  if (!word) return null;
  const stop = end + word[0].length;
  for (let i = at; i < stop; i += 1) if (removed[i] === 1) return null;
  return before.slice(at, stop);
}

function residuePiece(piece: string): boolean {
  if (!/\S/.test(piece)) return false;
  if (piece.includes("\n")) return false;
  return /(?:^|\s)(?:LIMBS|BEARING|ACTS|ACTOR|ACTION|OBJECT|PROCEEDING)\b/.test(piece) || /\|/.test(piece);
}

/**
 * On later text that is not a shortening, drop only a surviving piece of a carried
 * removal that still sits between the same kept neighbours the original recorded.
 */
function dropFramedResidue(text: string, spans: PlaceholderSpan[], carry: ScaffoldCarry, removed: Uint8Array, until: number): {
  text: string;
  spans: PlaceholderSpan[];
} {
  const before = carry.text;
  const drop = new Uint8Array(text.length);
  const lineOf = (at: number) => {
    let start = at;
    while (start > 0 && text[start - 1] !== "\n") start -= 1;
    let end = at;
    while (end < text.length && text[end] !== "\n") end += 1;
    return { start, end };
  };
  let rs = 0;
  while (rs < before.length) {
    if (removed[rs] !== 1) {
      rs += 1;
      continue;
    }
    let re = rs + 1;
    while (re < before.length && removed[re] === 1 && before[re] !== "\n") re += 1;
    const removal = before.slice(rs, re);
    const left = frameBefore(before, removed, rs);
    const right = frameAfter(before, removed, re);
    const leftAtLine = rs === 0 || before[rs - 1] === "\n" || /^[ \t]*$/.test(before.slice(before.lastIndexOf("\n", rs - 1) + 1, rs));
    if (left !== null && right !== null && residuePiece(removal) && (left.length > 0 || leftAtLine) && (right.length > 0 || re >= before.length || before[re] === "\n")) {
      const rightIsWord = /^[ \t]*[A-Za-z]/.test(right);
      let from = 0;
      while (from < until) {
        const hit = left.length === 0 ? from : text.indexOf(left, from);
        if (hit < 0 || hit >= until) break;
        from = hit + 1;
        const line = lineOf(hit);
        if (isMarkdownTableRow(text.slice(line.start, line.end))) continue;
        if (leftAtLine && hit !== line.start) continue;
        const pieceAt = hit + left.length;
        if (pieceAt >= line.end) continue;
        // Longest surviving suffix of the carried removal that ends at the same right neighbour.
        let best = -1;
        for (let cut = 0; cut < removal.length; cut += 1) {
          if (cut > 0 && !/[ \t]/.test(removal[cut - 1] ?? "")) continue;
          const piece = removal.slice(cut);
          if (!residuePiece(piece)) continue;
          if (rightIsWord && !/\|[ \t]*$/.test(piece)) continue;
          if (!text.startsWith(piece, pieceAt)) continue;
          const afterPiece = pieceAt + piece.length;
          if (afterPiece > line.end) continue;
          if (right.length === 0) {
            if (afterPiece !== line.end) continue;
          } else if (!text.startsWith(right, afterPiece)) continue;
          best = afterPiece;
          break;
        }
        if (best > pieceAt) {
          for (let i = pieceAt; i < best && i < until; i += 1) drop[i] = 1;
        }
      }
    }
    rs = re;
  }
  if (!drop.some((bit) => bit === 1)) return { text, spans };
  const kept: string[] = [];
  const oldToNew = new Int32Array(text.length + 1);
  for (let index = 0; index < text.length; index += 1) {
    oldToNew[index] = kept.length;
    if (drop[index] === 1) continue;
    kept.push(text[index] ?? "");
  }
  oldToNew[text.length] = kept.length;
  const shifted = spans.flatMap((span) => {
    const start = oldToNew[Math.max(0, Math.min(span.start, text.length))] ?? 0;
    const end = oldToNew[Math.max(0, Math.min(span.end, text.length))] ?? 0;
    if (end <= start) return [];
    return [{ start, end }];
  });
  return { text: kept.join(""), spans: shifted };
}

function dropCarriedSpans(text: string, spans: PlaceholderSpan[], carry: ScaffoldCarry | null | undefined): {
  text: string;
  spans: PlaceholderSpan[];
  covered: boolean[];
} {
  const lines = text.split("\n");
  const uncovered = lines.map(() => false);
  if (!carry || carry.text.length === 0) {
    return { text, spans: spans.map((span) => ({ ...span })), covered: uncovered };
  }
  const removed = removalMask(carry);
  if (!removed.some((bit) => bit === 1)) {
    return { text, spans: spans.map((span) => ({ ...span })), covered: uncovered };
  }
  let map: Int32Array;
  let regionStart = 0;
  if (derivedByDeletion(carry.text, text)) {
    map = alignShortened(carry.text, text, removed);
  } else {
    regionStart = wrappedRegion(carry.text, text);
    if (regionStart < 0) {
      const framed = dropFramedResidue(text, spans.map((span) => ({ ...span })), carry, removed, text.length);
      return { text: framed.text, spans: framed.spans, covered: uncovered };
    }
    const inner = alignShortened(carry.text, text.slice(regionStart), removed);
    map = new Int32Array(text.length).fill(-1);
    map.set(inner, regionStart);
  }
  const derived = true;
  const drop = new Uint8Array(text.length);
  const lineCoveredAt = new Uint8Array(text.length);
  const anchor = new Uint8Array(text.length);
  {
    let cursor = 0;
    while (cursor < text.length) {
      const origin = map[cursor] ?? -1;
      if (origin < 0 || text[cursor] === "\n" || carry.text[origin] !== text[cursor] || removed[origin] === 1) {
        cursor += 1;
        continue;
      }
      let end = cursor + 1;
      while (
        end < text.length
        && text[end] !== "\n"
        && map[end] === origin + (end - cursor)
        && carry.text[map[end]!] === text[end]
        && removed[map[end]!] === 0
      ) end += 1;
      const length = end - cursor;
      const substantial = /[A-Za-z0-9]/.test(text.slice(cursor, end));
      if (length >= 3 && substantial) {
        for (let at = cursor; at < end; at += 1) anchor[at] = 1;
      }
      cursor = end;
    }
  }
  const originalLineStart = (origin: number) => {
    let start = origin;
    while (start > 0 && carry.text[start - 1] !== "\n") start -= 1;
    return start;
  };
  const originalLineEnd = (origin: number) => {
    let end = origin;
    while (end < carry.text.length && carry.text[end] !== "\n") end += 1;
    return end;
  };
  const allRemoved = (from: number, to: number) => {
    if (to <= from) return false;
    for (let at = from; at < to; at += 1) if (removed[at] !== 1) return false;
    return true;
  };
  const rewrittenPlaceholder = (slice: string) => {
    const rest = slice
      .split(PLACEHOLDER_BRACKET).join(" ")
      .replace(/\[ph[a-j0-9]+\]/g, " ")
      .replace(/\b(?:This|That|These|Those|Its|The|An|A|this|that|these|those|its|the|an|a)\s+provision(?:'s|’s)?\b/g, " ")
      .replace(/\(\d+[A-Za-z]?\)|\([a-z]{1,2}\)|\([ivxlcdm]+\)/g, " ");
    return !/[A-Za-z0-9]/.test(rest);
  };
  type CarryUnit = { start: number; end: number; kind: "placeholder" | "bracket" | "word" | "other" };
  const unitsOf = (left: number, right: number): CarryUnit[] => {
    const units: CarryUnit[] = [];
    const slice = text.slice(left, right);
    const placeholder = /(?:(?:This|That|These|Those|Its|The|An|A|this|that|these|those|its|the|an|a)\s+provision(?:'s|’s)?(?:\s*(?:\[citation not verified\]|\[ph[a-j0-9]+\]))?|\(\s*(?:This|That|These|Those|Its|The|An|A|this|that|these|those|its|the|an|a)\s+provision(?:'s|’s)?(?:\s*(?:\[citation not verified\]|\[ph[a-j0-9]+\]))?\s*\)|\[citation not verified\]|\[ph[a-j0-9]+\])(?:\(\d+[A-Za-z]?\)|\([a-z]{1,2}\)|\([ivxlcdm]+\))*/y;
    let at = 0;
    while (at < slice.length) {
      placeholder.lastIndex = at;
      const hit = placeholder.exec(slice);
      if (hit && hit[0].length > 0) {
        units.push({ start: left + at, end: left + at + hit[0].length, kind: "placeholder" });
        at += hit[0].length;
        continue;
      }
      const ch = slice[at]!;
      if (ch === "[") {
        const close = slice.indexOf("]", at + 1);
        if (close > at) {
          units.push({ start: left + at, end: left + close + 1, kind: "bracket" });
          at = close + 1;
          continue;
        }
      }
      if (/[A-Za-z0-9]/.test(ch)) {
        let end = at + 1;
        while (end < slice.length && /[A-Za-z0-9'’/.-]/.test(slice[end]!)) end += 1;
        while (end > at + 1 && /[./-]/.test(slice[end - 1]!)) end -= 1;
        units.push({ start: left + at, end: left + end, kind: "word" });
        at = end;
        continue;
      }
      units.push({ start: left + at, end: left + at + 1, kind: "other" });
      at += 1;
    }
    return units;
  };
  const hitsOf = (unit: CarryUnit) => {
    let removedHits = 0;
    let keptHits = 0;
    for (let at = unit.start; at < unit.end; at += 1) {
      const origin = map[at] ?? -1;
      if (origin < 0 || carry.text[origin] !== text[at]) continue;
      if (removed[origin] === 1) removedHits += 1;
      else keptHits += 1;
    }
    return { removedHits, keptHits };
  };
  const keptCitationIn = (from: number, to: number) => {
    let kept = "";
    for (let at = from; at < to; at += 1) kept += removed[at] === 1 ? " " : carry.text[at];
    return /(?:\b(?:SO|SR|Standing Order|Speaker'?s? ruling)\b|\[[^\]]+\]|\d)/i.test(kept);
  };
  const keptOriginalSentences = carry.text.split("\n").map((line, lineIndex, lines) => {
    let offset = 0;
    for (let i = 0; i < lineIndex; i += 1) offset += lines[i]!.length + 1;
    let kept = "";
    for (let i = 0; i < line.length; i += 1) if (removed[offset + i] !== 1) kept += line[i];
    return kept.replace(/\s+/g, " ").trim();
  }).filter((line) => line.length > 0);
  const insertedProse = (slice: string) => {
    const words = slice.match(/[A-Za-z][A-Za-z'’-]*/g) ?? [];
    if (words.length < 3) return false;
    if (!/[.!?]/.test(slice)) return false;
    if (/\b(?:SCOPE|SWEEP|LIMBS|BEARING|ACTS|ACTOR|ACTION|OBJECT|PROCEEDING)\b/.test(slice)) return false;
    const normal = slice.replace(/\s+/g, " ").trim();
    return keptOriginalSentences.some((kept) => kept.includes(normal.replace(/[.!?]+$/, "")));
  };
  const dropUnit = (unit: CarryUnit) => {
    for (let at = unit.start; at < unit.end; at += 1) drop[at] = 1;
  };
  const applySegment = (left: number, right: number, from: number, to: number) => {
    if (right <= left || to < from) return;
    let originalHasRemoval = false;
    for (let at = from; at < to; at += 1) if (removed[at] === 1) originalHasRemoval = true;
    if (!originalHasRemoval) return;
    const served = text.slice(left, right);
    const original = carry.text.slice(from, to);
    if (served === original) {
      for (let at = 0; at < served.length; at += 1) if (removed[from + at] === 1) drop[left + at] = 1;
      return;
    }
    const fullyRemoved = allRemoved(from, to);
    const keptCitation = keptCitationIn(from, to);
    const units = unitsOf(left, right);
    const decision: Array<"drop" | "keep" | "open"> = units.map(() => "open");
    // An unmapped sentence that repeats kept original prose stays.
    let run = 0;
    while (run < units.length) {
      const hits = hitsOf(units[run]!);
      if (hits.removedHits > 0 || hits.keptHits > 0) {
        run += 1;
        continue;
      }
      let end = run + 1;
      while (end < units.length) {
        const next = hitsOf(units[end]!);
        if (next.removedHits > 0 || next.keptHits > 0) break;
        end += 1;
      }
      const slice = text.slice(units[run]!.start, units[end - 1]!.end);
      if (insertedProse(slice)) {
        for (let i = run; i < end; i += 1) decision[i] = "keep";
      }
      run = end;
    }
    units.forEach((unit, index) => {
      if (decision[index] !== "open") return;
      const hits = hitsOf(unit);
      if (unit.kind === "placeholder") {
        if (fullyRemoved) decision[index] = "drop";
        else if (keptCitation) decision[index] = "keep";
        else decision[index] = hits.keptHits > 0 ? "keep" : "drop";
        return;
      }
      if (unit.kind === "bracket") {
        if (fullyRemoved) decision[index] = "drop";
        else if (hits.keptHits > 0) decision[index] = "keep";
        else if (hits.removedHits > 0) decision[index] = "drop";
        else decision[index] = keptCitation ? "keep" : "drop";
        return;
      }
      if (unit.kind === "word") {
        if (hits.keptHits > 0 && hits.keptHits >= hits.removedHits) decision[index] = "keep";
        else if (hits.removedHits > 0) decision[index] = "drop";
        else if (fullyRemoved) decision[index] = "drop";
        else decision[index] = "open";
        return;
      }
      if (hits.removedHits > 0 && hits.keptHits === 0) decision[index] = "drop";
      else if (hits.keptHits > 0) decision[index] = "keep";
      else if (fullyRemoved) decision[index] = "drop";
    });
    // Unmapped words in a mixed interval follow the removed scaffold beside them.
    units.forEach((unit, index) => {
      if (decision[index] !== "open" || unit.kind !== "word") return;
      const label = /^(?:SCOPE|SWEEP|LIMBS|BEARING|ACTS|ACTOR|ACTION|OBJECT|PROCEEDING)$/.test(text.slice(unit.start, unit.end));
      if (label) {
        decision[index] = "drop";
        return;
      }
      let prev = index - 1;
      while (prev >= 0 && units[prev]!.kind === "other") prev -= 1;
      let next = index + 1;
      while (next < units.length && units[next]!.kind === "other") next += 1;
      const prevDrop = prev >= 0 && decision[prev] === "drop";
      const nextDrop = next < units.length && decision[next] === "drop";
      decision[index] = prevDrop && nextDrop ? "drop" : "keep";
    });
    units.forEach((unit, index) => {
      if (decision[index] === "drop") dropUnit(unit);
      else if (decision[index] === "open" && unit.kind === "other") {
        const prevDrop = index > 0 && decision[index - 1] === "drop";
        const nextDrop = index + 1 < units.length && decision[index + 1] === "drop";
        if (prevDrop || nextDrop) {
          const ch = text[unit.start] ?? "";
          if (ch === "|" || /\s/.test(ch) || ch === ":") dropUnit(unit);
        }
      }
    });
  };
  let lineStart = 0;
  while (lineStart <= text.length) {
    let lineEnd = lineStart;
    while (lineEnd < text.length && text[lineEnd] !== "\n") lineEnd += 1;
    const anchors: number[] = [];
    if (lineStart < regionStart) {
      if (lineEnd >= text.length) break;
      lineStart = lineEnd + 1;
      continue;
    }
    for (let at = lineStart; at < lineEnd; at += 1) if (anchor[at] === 1) anchors.push(at);
    if (anchors.length > 0) {
      const first = anchors[0]!;
      const last = anchors[anchors.length - 1]!;
      const firstOrigin = map[first]!;
      const lastOrigin = map[last]!;
      const covered = lineHasRemoval(removed, carry.text, firstOrigin) && lineWithinOrigin(carry.text, text, map, lineStart, lineEnd, firstOrigin);
      if (covered) {
        for (let at = lineStart; at < lineEnd; at += 1) lineCoveredAt[at] = 1;
        applySegment(lineStart, first, originalLineStart(firstOrigin), firstOrigin);
        applySegment(last + 1, lineEnd, lastOrigin + 1, originalLineEnd(lastOrigin));
        for (let k = 0; k + 1 < anchors.length; k += 1) {
          const left = anchors[k]!;
          const right = anchors[k + 1]!;
          if (right === left + 1 && map[right] === map[left]! + 1) continue;
          const from = map[left]! + 1;
          const to = map[right]!;
          if (to < from) continue;
          applySegment(left + 1, right, from, to);
        }
      }
    } else {
      // No kept anchor. If the aligned characters of this line all fall in one removed original line, drop the line.
      let removedHits = 0;
      let keptHits = 0;
      for (let at = lineStart; at < lineEnd; at += 1) {
        const origin = map[at] ?? -1;
        if (origin < 0 || carry.text[origin] !== text[at]) continue;
        if (removed[origin] === 1) removedHits += 1;
        else keptHits += 1;
      }
      let letters = 0;
      for (let at = lineStart; at < lineEnd; at += 1) if (/[A-Za-z0-9]/.test(text[at] ?? "")) letters += 1;
      const lineText = text.slice(lineStart, lineEnd);
      if (derived && removedHits > 0 && keptHits === 0 && (removedHits >= letters * 0.8 || rewrittenPlaceholder(lineText))) {
        for (let at = lineStart; at < lineEnd; at += 1) {
          drop[at] = 1;
          lineCoveredAt[at] = 1;
        }
      }
    }
    if (lineEnd >= text.length) break;
    lineStart = lineEnd + 1;
  }
  const keptChars: string[] = [];
  const oldToNew = new Int32Array(text.length + 1);
  const covered: boolean[] = [];
  let lineCovered = false;
  for (let index = 0; index < text.length; index += 1) {
    oldToNew[index] = keptChars.length;
    const ch = text[index] ?? "";
    if (ch === "\n") {
      covered.push(lineCovered);
      lineCovered = false;
      keptChars.push(ch);
      continue;
    }
    if (lineCoveredAt[index] === 1) lineCovered = true;
    if (drop[index] === 1) continue;
    keptChars.push(ch);
  }
  oldToNew[text.length] = keptChars.length;
  covered.push(lineCovered);
  const shifted = spans.flatMap((span) => {
    const start = oldToNew[Math.max(0, Math.min(span.start, text.length))] ?? 0;
    const end = oldToNew[Math.max(0, Math.min(span.end, text.length))] ?? 0;
    if (end <= start) return [];
    return [{ start, end }];
  });
  return { text: keptChars.join(""), spans: shifted, covered };
}

/** End of a rewriteable source unit that starts at index, or -1. */
function rewriteUnitEnd(text: string, index: number): number {
  const slice = text.slice(index);
  if (slice.startsWith("[")) {
    const close = slice.indexOf("]");
    if (close > 0 && !slice.slice(1, close).includes("\n")) return index + close + 1;
    return -1;
  }
  if (!hasLeftBoundary(text, index)) return -1;
  const provision = PROVISION_WORD.exec(slice);
  if (provision) {
    let end = provision[0].length;
    const at = skipSpaces(slice, end);
    const holder = placeholderEnd(slice.slice(at));
    if (holder > 0) end = at + holder;
    else {
      const token = /^\[ph[a-j0-9]+\]/.exec(slice.slice(at));
      if (token) end = at + token[0].length;
    }
    return index + end + pinLength(slice.slice(end));
  }
  const legacy = LEGACY_SOURCE.exec(slice);
  if (legacy) return index + legacy[0].length + pinLength(slice.slice(legacy[0].length));
  const named = /^(?:Standing Order|Speaker'?s? ruling)\s+[0-9A-Za-z]+(?:\/[0-9A-Za-z]+)?/.exec(slice);
  if (named) return index + named[0].length + pinLength(slice.slice(named[0].length));
  return -1;
}

/**
 * The later text is derived from the original by deletions. A rewritten bracket or
 * source unit may stand for one original source unit. Any other inserted character
 * means the later text was replaced or restructured.
 */
function derivedByDeletion(before: string, after: string): boolean {
  if (before === after) return true;
  const n = before.length;
  const m = after.length;
  // reach[j] is the earliest original offset after matching after[0, j).
  let cursor = 0;
  let j = 0;
  while (j < m) {
    const unit = rewriteUnitEnd(after, j);
    // Prefer an exact character match when the next original characters still hold it.
    let found = -1;
    for (let i = cursor; i < n; i += 1) {
      if (before.charCodeAt(i) === after.charCodeAt(j)) {
        found = i;
        break;
      }
    }
    if (unit > j) {
      const later = after.slice(j, unit);
      // An original unit that equals this one is an ordinary match.
      let exact = -1;
      for (let i = cursor; i + later.length <= n; i += 1) {
        if (before.startsWith(later, i)) {
          exact = i;
          break;
        }
      }
      if (exact >= 0 && (found < 0 || exact === found)) {
        cursor = exact + later.length;
        j = unit;
        continue;
      }
      // Otherwise this unit may replace the next original source unit.
      let replaced = -1;
      for (let i = cursor; i < n; i += 1) {
        const end = rewriteUnitEnd(before, i);
        if (end > i) {
          replaced = end;
          break;
        }
      }
      if (replaced > 0 && (found < 0 || exact < 0)) {
        // Use the rewrite only when the literal unit is not already present ahead of it.
        if (exact < 0 || replaced <= exact) {
          cursor = replaced;
          j = unit;
          continue;
        }
      }
    }
    // A source fragment left in front of a rewritten provision unit is part of that rewrite.
    if (/[A-Z]/.test(after[j] ?? "") && hasLeftBoundary(after, j)) {
      let frag = j;
      while (frag < m && frag - j < 2 && /[A-Z]/.test(after[frag] ?? "")) frag += 1;
      const gap = skipSpaces(after, frag);
      const rewritten = gap > frag ? rewriteUnitEnd(after, gap) : -1;
      if (rewritten > gap && PROVISION_WORD.test(after.slice(gap))) {
        const fragment = after.slice(j, frag);
        for (let i = cursor; i < n; i += 1) {
          const end = rewriteUnitEnd(before, i);
          if (end > i && before.startsWith(fragment, i) && LEGACY_SOURCE.test(before.slice(i))) {
            cursor = end;
            j = rewritten;
            return derivedByDeletion(before.slice(cursor), after.slice(j));
          }
        }
      }
    }
    if (found < 0) return false;
    cursor = found + 1;
    j += 1;
  }
  return true;
}

/**
 * When inserted layout lines precede a later text, the offset where the remaining
 * lines are still derived by deletions from the original. -1 when there is none.
 */
function wrappedRegion(before: string, after: string): number {
  const first = after.split("\n", 1)[0]?.trim() ?? "";
  if (!SECTION_HEADINGS.has(first)) return -1;
  if (before.split("\n", 1)[0]?.trim() === first) return -1;
  let at = 0;
  while (at < after.length) {
    const next = after.indexOf("\n", at);
    if (next < 0) return -1;
    at = next + 1;
    const rest = after.slice(at);
    if (!/\S/.test(rest)) return -1;
    if (!derivedByDeletion(before, rest)) continue;
    if (holdsOriginalRun(before, rest)) return at;
  }
  return -1;
}

/** The later text still holds a run of the original answer's prose, read in order. */
function holdsOriginalRun(before: string, after: string): boolean {
  const words = after.match(/[A-Za-z][A-Za-z']*/g) ?? [];
  if (words.length < 3) return false;
  for (let index = 0; index + 2 < words.length; index += 1) {
    const run = words.slice(index, index + 3).join(" ");
    if (before.includes(run)) return true;
  }
  return false;
}

/** A served line is covered only when its aligned characters all sit on the one original line it came from. */
function lineWithinOrigin(before: string, after: string, map: Int32Array, lineStart: number, lineEnd: number, anchorOrigin: number): boolean {
  let start = anchorOrigin;
  while (start > 0 && before[start - 1] !== "\n") start -= 1;
  let end = anchorOrigin;
  while (end < before.length && before[end] !== "\n") end += 1;
  for (let at = lineStart; at < lineEnd; at += 1) {
    const origin = map[at] ?? -1;
    if (origin < 0 || before[origin] !== after[at]) continue;
    if (origin < start || origin >= end) return false;
  }
  return true;
}

function lineHasRemoval(removed: Uint8Array, text: string, origin: number): boolean {
  let start = origin;
  while (start > 0 && text[start - 1] !== "\n") start -= 1;
  let end = origin;
  while (end < text.length && text[end] !== "\n") end += 1;
  for (let index = start; index < end; index += 1) if (removed[index] === 1) return true;
  return false;
}

function tidyCoveredLine(line: string): Tracked {
  const state: Tracked = { text: line, origin: utf16Origin(line) };
  if (isMarkdownTableRow(line)) return state;
  return tidyTracked(state);
}

/**
 * Remove internal draft labels from served answer text, then recorded placeholder
 * brackets. A token is a label only when it opens a scaffold field. Checked prose
 * and citations stay. A line with none of these labels, and no recorded placeholder,
 * is returned unchanged.
 */
export function stripServedDraftLabels(text: string, placeholderSpans: readonly PlaceholderSpan[] = [], carry: ScaffoldCarry | null = null): string {
  const original = String(text ?? "").replace(/\r\n/g, "\n");
  const prepared = dropCarriedSpans(original, [...placeholderSpans], carry);
  const source = prepared.text;
  const carriedSpans = prepared.spans;
  const lines = source.split("\n");
  const pieces: string[] = [];
  const mapped: PlaceholderSpan[] = [];
  let sourceAt = 0;
  let outputAt = 0;
  let changed = source !== original;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? "";
    const stripped = prepared.covered[lineIndex] ? tidyCoveredLine(line) : stripScaffoldLine(line);
    if (stripped.text !== line) changed = true;
    for (const span of carriedSpans) {
      if (span.start < sourceAt || span.end > sourceAt + line.length) continue;
      const local = locateSpan(stripped.origin, span.start - sourceAt, span.end - sourceAt);
      if (local) mapped.push({ start: outputAt + local.start, end: outputAt + local.end });
    }
    pieces.push(stripped.text);
    outputAt += stripped.text.length + 1;
    sourceAt += line.length + 1;
  }
  const labelled = pieces.join("\n");
  const withoutPlaceholders = removeRecordedPlaceholderBrackets(labelled, mapped, sentenceHasCheckedCitation);
  if (withoutPlaceholders !== labelled) changed = true;
  if (!changed) return text;
  return dropEmptyHeadings(withoutPlaceholders).replace(/\n{3,}/g, "\n\n").trim();
}
