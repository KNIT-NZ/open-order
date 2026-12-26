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
  return after >= line.length || citationBoundary(line, after) > after;
}

type MarkFrame = { kind: "quote" | "bold"; close: string };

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
      const hit = consumeScaffoldLabel(line, at, false);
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
    if (!inSlot && !readingVerdict && !ordinaryActs && hasLeftBoundary(line, index) && slotOpens(line, index)) {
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
    if (hasLeftBoundary(line, index) && scopeHead(index)) {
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
    if ((readsField(role) || readingVerdict) && citationEndsField(line, index, residueField)) {
      const cited = citationBoundary(line, index);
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
        || (consumeScaffoldLabel(line, after, false) !== null && (!SLOT_WORD.test(line.slice(after)) || slotOpens(line, after)))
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
      if (opens || !/\S/.test(checked) || residuePipe || citationClosed) {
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
          const next = skipSpaces(line, index);
          if (next >= line.length || (/^[A-Z]/.test(line[next] ?? "") && !slotOpens(line, next))) {
            flush();
            releaseField();
          }
        }
        continue;
      }
      if (markFrames.length === 0 && sentenceMark(line, index)) {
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

type CarriedPipe = { start: number; end: number };
let scaffoldCarry: { text: string; pipes: CarriedPipe[] } | null = null;

function separatorPipes(text: string): CarriedPipe[] {
  const pipes: CarriedPipe[] = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    const tracked = stripScaffoldLine(line);
    const kept = new Set(tracked.origin);
    for (let index = 0; index < line.length; index += 1) {
      if (line[index] !== "|" || kept.has(index)) continue;
      let end = index + 1;
      while (line[end] === "|" && !kept.has(end)) end += 1;
      pipes.push({ start: offset + index, end: offset + end });
      index = end - 1;
    }
    offset += line.length + 1;
  }
  return pipes;
}

/** The span list for the original answer, kept so a later shortened line still knows which pipes ended a residue field. */
export function snapshotScaffoldText(text: string): void {
  const source = String(text ?? "").replace(/\r\n/g, "\n");
  scaffoldCarry = { text: source, pipes: separatorPipes(source) };
}

function alignToShortened(before: string, after: string): number[] {
  const map = new Array<number>(before.length).fill(-1);
  let from = 0;
  let to = 0;
  while (from < before.length && to < after.length) {
    if (before[from] === after[to]) {
      map[from] = to;
      from += 1;
      to += 1;
      continue;
    }
    const probe = after.slice(to, to + 16);
    const found = probe.length >= 8 ? before.indexOf(probe, from) : -1;
    if (found > from) {
      from = found;
      continue;
    }
    to += 1;
  }
  return map;
}

function dropCarriedPipes(text: string, spans: PlaceholderSpan[]): { text: string; spans: PlaceholderSpan[] } {
  const carry = scaffoldCarry;
  if (!carry || carry.pipes.length === 0 || !text.includes("Bottom line:") || text.length < carry.text.length * 0.35) {
    return { text, spans: spans.map((span) => ({ ...span })) };
  }
  const map = alignToShortened(carry.text, text);
  const cuts: CarriedPipe[] = [];
  for (const pipe of carry.pipes) {
    let runStart = -1;
    let runEnd = -1;
    let sourceStart = -1;
    const flush = () => {
      const carriedSlice = carry.text.slice(sourceStart, sourceStart + (runEnd - runStart));
      if (runStart >= 0 && /^\|+$/.test(carriedSlice) && text.slice(runStart, runEnd) === carriedSlice) {
        cuts.push({ start: runStart, end: runEnd });
      }
      runStart = -1;
    };
    for (let index = pipe.start; index < pipe.end && index < map.length; index += 1) {
      const at = map[index] ?? -1;
      if (at < 0) {
        flush();
        continue;
      }
      if (runStart >= 0 && at === runEnd) runEnd = at + 1;
      else {
        flush();
        runStart = at;
        runEnd = at + 1;
        sourceStart = index;
      }
    }
    flush();
  }
  let next = text;
  let shifted = spans.map((span) => ({ ...span }));
  for (const cut of cuts.sort((left, right) => right.start - left.start)) {
    const width = cut.end - cut.start;
    next = `${next.slice(0, cut.start)}${next.slice(cut.end)}`;
    shifted = shifted.flatMap((span) => {
      if (span.end <= cut.start) return [span];
      if (span.start >= cut.end) return [{ start: span.start - width, end: span.end - width }];
      return [];
    });
  }
  return { text: next, spans: shifted };
}

/**
 * Remove internal draft labels from served answer text, then recorded placeholder
 * brackets. A token is a label only when it opens a scaffold field. Checked prose
 * and citations stay. A line with none of these labels, and no recorded placeholder,
 * is returned unchanged.
 */
export function stripServedDraftLabels(text: string, placeholderSpans: readonly PlaceholderSpan[] = []): string {
  const original = String(text ?? "").replace(/\r\n/g, "\n");
  const prepared = dropCarriedPipes(original, [...placeholderSpans]);
  const source = prepared.text;
  const carriedSpans = prepared.spans;
  const lines = source.split("\n");
  const pieces: string[] = [];
  const mapped: PlaceholderSpan[] = [];
  let sourceAt = 0;
  let outputAt = 0;
  let changed = source !== original;
  for (const line of lines) {
    const stripped = stripScaffoldLine(line);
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
