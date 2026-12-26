import { assessCitations } from "@/lib/citations/grammar";
import { removeRecordedPlaceholderBrackets, type PlaceholderSpan } from "@/lib/citations/placeholder";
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
  const wrapped = PROVISION_LABEL.exec(fragment);
  if (wrapped) {
    const inner = citationEnd(fragment.slice(wrapped[0].length));
    if (inner > 0) end = Math.max(end, wrapped[0].length + inner);
  }
  const legacy = LEGACY_SOURCE.exec(fragment);
  if (legacy && legacy[0].length > end) end = legacy[0].length;
  return end;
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
    } else if (midLineScope) {
      return null;
    }
  }
  if (bold && line.startsWith("**", skipSpaces(line, end))) end = skipSpaces(line, end) + 2;
  let inSlot = false;
  let continuesField = kind === "question-act" || kind === "scope" || kind === "slot";
  if (kind === "slot") {
    const probe = skipSpaces(line, end);
    const none = /^none\b/i.exec(line.slice(probe));
    if (none) {
      const afterNone = probe + none[0].length;
      const boundary = skipSpaces(line, afterNone);
      const next = line[boundary] ?? "";
      const bounded = boundary >= line.length || next === "|" || next === "[" || /[.,;:!?]/.test(next) || opensLabel(line, boundary);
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

/** The first colon on this stretch, unless a slot, verdict or condition label comes first. */
function sourceColon(line: string, from: number): number {
  for (let cursor = from; cursor < line.length; cursor += 1) {
    if (line[cursor] === ":") return cursor;
    if (!hasLeftBoundary(line, cursor)) continue;
    const rest = line.slice(cursor);
    if (SLOT_WORD.test(rest) || /^(?:same|different) act\b/.test(rest) || /^condition the ruling attaches\b/i.test(rest)) return -1;
  }
  return -1;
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
  if (verdict) return { end, continuesField: false, inSlot: false, inner: false };
  const probe = skipSpaces(line, end);
  const none = condition ? /^none\b/i.exec(line.slice(probe)) : null;
  if (none) end = probe + none[0].length;
  const next = line[skipSpaces(line, end)] ?? "";
  const hasValue = !none && probe < line.length && next !== "|" && next !== "[";
  return { end, continuesField: false, inSlot: hasValue, inner: false };
}

const SLOT_AHEAD = String.raw`(?=(?:LIMBS|BEARING|ACTS|ACTOR|ACTION|OBJECT|PROCEEDING)\b)`;
const LIMB_BEFORE_SLOT = new RegExp(String.raw`^\s*(?:` +
  String.raw`\d+=\([^)]*\)|` +
  String.raw`whole|` +
  String.raw`\(\d+\)(?:\([A-Za-z0-9]+\))?|` +
  String.raw`\[[^\]]+\]|` +
  String.raw`\d+(?:\(\d+\))?|` +
  String.raw`(?:SO|SR|Appendix|Speaker ruling)\s+[0-9A-Za-z]+(?:\/[0-9A-Za-z]+)?(?:\([^)]*\))*` +
  String.raw`)\s+${SLOT_AHEAD}`);

/** An ACTS value is a scaffold act record, or ordinary prose. */
function actsValueKind(line: string, index: number): "record" | "prose" {
  const slice = line.slice(skipSpaces(line, index));
  if (!slice) return "prose";
  if (/^(?:same|different) act\b/.test(slice)) return "record";
  if (SLOT_WORD.test(slice)) return "record";
  if (LIMB_BEFORE_SLOT.test(slice)) return "record";
  return "prose";
}

function skipLimbLabel(line: string, index: number): number {
  const match = LIMB_BEFORE_SLOT.exec(line.slice(index));
  if (!match) return index;
  return index + match[0].length;
}

/** A citation that follows a field, in the forms the citation grammar reads. */
function readsField(value: string): boolean {
  return value === "slot" || value === "verdict";
}

function citationBoundary(line: string, index: number): number {
  if (!hasLeftBoundary(line, index)) return -1;
  const slice = line.slice(index);
  const direct = citationEnd(slice);
  if (direct > 0) return index + direct;
  if (slice.startsWith("(")) {
    const close = slice.indexOf(")");
    if (close > 1 && citationEnd(slice.slice(1, close)) === close - 1) return index + close + 1;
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
    field = false;
    inSlot = hit.inSlot;
    readingVerdict = hit.inSlot;
    role = hit.inSlot ? "verdict" : "prose";
    slotKind = "";
    segmentAct = actRecordMode;
    ordinaryActs = false;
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
      index = at;
      field = false;
    }
    if (inSlot && !ordinaryActs && hasLeftBoundary(line, index) && SLOT_WORD.test(line.slice(index))) {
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
    if ((readsField(role) || readingVerdict) && citationBoundary(line, index) > index) {
      flush();
      releaseField();
    }
    if (scaffold && (line.startsWith("||", index) || line[index] === "|")) {
      const width = line.startsWith("||", index) ? 2 : 1;
      const after = skipSpaces(line, index + width);
      const opens = width === 2
        || consumeScaffoldLabel(line, after, false) !== null
        || ((scopeLine || actRecordMode) && consumeVerdict(line, after) !== null);
      if (opens || !/\S/.test(checked)) {
        flush();
        index += width;
        field = opens;
        releaseField();
        continue;
      }
      if (readsField(role)) {
        flush();
        follows = segments.length - 1;
        role = "tail";
        inSlot = false;
        readingVerdict = false;
        ordinaryActs = false;
      }
    }
    checked += line[index];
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
  const removedField = segments.some((segment) => (segment.role === "slot" || segment.role === "verdict" || segment.actRecord) && !keepSlot(segment));
  if ((!removedField && !/[A-Za-z0-9]/.test(prose)) || loneListMarker(tidied.text.replace(/\[[^\]]*\]/g, ""))) {
    return { text: "", origin: [] };
  }
  return tidied;
}

/**
 * Remove internal draft labels from served answer text, then recorded placeholder
 * brackets. A token is a label only when it opens a scaffold field. Checked prose
 * and citations stay. A line with none of these labels, and no recorded placeholder,
 * is returned unchanged.
 */
export function stripServedDraftLabels(text: string, placeholderSpans: readonly PlaceholderSpan[] = []): string {
  const source = String(text ?? "").replace(/\r\n/g, "\n");
  const lines = source.split("\n");
  const pieces: string[] = [];
  const mapped: PlaceholderSpan[] = [];
  let sourceAt = 0;
  let outputAt = 0;
  let changed = false;
  for (const line of lines) {
    const stripped = stripScaffoldLine(line);
    if (stripped.text !== line) changed = true;
    for (const span of placeholderSpans) {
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
