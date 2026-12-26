import { randomBytes } from "node:crypto";

/**
 * Wording for a placeholder the route inserts in place of an ungrounded mention.
 * The bracket text is fixed. Whether that bracket is trusted is decided by the
 * span the rewrite recorded, not by finding the words in the answer.
 */

export const PLACEHOLDER_CITATION = "citation not verified";
export const PLACEHOLDER_BRACKET = `[${PLACEHOLDER_CITATION}]`;

export type PlaceholderSpan = { start: number; end: number };

const CLOSER = /[\s.,;:!?\]\)"'“”‘’—–\-…}*]/;
const MARKER_BODY = String.raw`o\s*o\s*-\s*r\s*o\s*u\s*t\s*e\s*-\s*p\s*l\s*a\s*c\s*e\s*h\s*o\s*l\s*d\s*e\s*r`;
const MARKER_BRACKET = new RegExp(`[\\[［〔【]\\s*${MARKER_BODY}\\s*[\\]］〕】]`, "gi");
const ABBREVIATIONS = new Set(["eg", "ie", "etc", "cf", "cl", "para", "approx", "sch", "pt", "s", "ss", "app", "viz", "hon", "rt", "p", "ch", "art", "no", "dr", "mr", "mrs", "ms", "st", "vs", "al"]);
const SUBSTANTIVE_SECTIONS = new Set(["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"]);

const mintedForTests: string[] = [];

/** A fresh token for this request. Digits are letters so the token cannot look like a provision number. */
export function mintPlaceholderToken(): string {
  const token = `ph${randomBytes(16).toString("hex").replace(/[0-9]/g, (digit) => "abcdefghij"[Number(digit)])}`;
  if (process.env.NODE_ENV !== "production") {
    if (mintedForTests.length >= 20) mintedForTests.shift();
    mintedForTests.push(token);
  }
  return token;
}

/** Tokens minted while tests are running. Production does not record them. */
export function placeholderTokensMintedInTests(): readonly string[] {
  return mintedForTests;
}

export function resetPlaceholderTokensMintedInTests(): void {
  mintedForTests.length = 0;
}

/** A bracketed copy of the old marker becomes an ordinary ungrounded citation. Prose is left as written. */
export function neutraliseForgedMarkers(text: string): string {
  return text.replace(MARKER_BRACKET, PLACEHOLDER_BRACKET);
}

/** A substantive line whose every citation is the placeholder cannot stay supported. */
export function answerHasPlaceholderOnlyLine(answer: string): boolean {
  let section: string | null = null;
  for (const rawLine of answer.split("\n")) {
    const trimmed = rawLine.trim();
    if (SUBSTANTIVE_SECTIONS.has(trimmed)) {
      section = trimmed;
      continue;
    }
    if (!section || !trimmed) continue;
    const citations = [...trimmed.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1]?.trim().toLowerCase() ?? "");
    if (citations.length > 0 && citations.every((item) => item === PLACEHOLDER_CITATION)) return true;
  }
  return false;
}

export function applyPlaceholderOnlyCap<T extends { settlement: "supported" | "partial" | "not_answered" | null; partial: string[] }>(state: T, answer: string): T {
  if (!answerHasPlaceholderOnlyLine(answer)) return state;
  const partial = state.partial.includes("partial") ? state.partial : [...state.partial, "partial"];
  const settlement = state.settlement === "supported" ? "partial" : state.settlement;
  return { ...state, partial, settlement };
}

export function renderInsertedPlaceholders(text: string, token: string): string {
  if (!token) return text;
  return text.split(`[${token}]`).join(PLACEHOLDER_BRACKET);
}

/** The route's token brackets become the visible placeholder, and recorded spans move with them. */
export function renderPlaceholderBrackets(text: string, token: string, spans: readonly PlaceholderSpan[]): { text: string; spans: PlaceholderSpan[] } {
  const from = token ? `[${token}]` : "";
  if (!from || !text.includes(from)) return { text, spans: spans.map((span) => ({ ...span })) };
  const to = PLACEHOLDER_BRACKET;
  const delta = to.length - from.length;
  const replacements: Array<{ start: number; end: number }> = [];
  for (let search = 0; search <= text.length;) {
    const at = text.indexOf(from, search);
    if (at < 0) break;
    replacements.push({ start: at, end: at + from.length });
    search = at + from.length;
  }
  const mapped = spans.flatMap((span) => {
    let shift = 0;
    for (const replacement of replacements) {
      if (replacement.end <= span.start) {
        shift += delta;
        continue;
      }
      if (replacement.start === span.start && replacement.end === span.end) {
        return [{ start: span.start + shift, end: span.start + shift + to.length }];
      }
      if (replacement.start < span.end && replacement.end > span.start) return [];
      break;
    }
    return [{ start: span.start + shift, end: span.end + shift }];
  });
  return { text: text.split(from).join(to), spans: mapped };
}

function abbreviationPeriod(line: string, index: number): boolean {
  if (line[index] !== ".") return false;
  const before = line.slice(0, index);
  if (/(?:^|[\s(\["“‘'])[ei]$/i.test(before) && /^\.(?:g|e)\./i.test(line.slice(index))) return true;
  if (/(?:^|[\s(\["“‘'])[ei]\.[ge]$/i.test(before)) return true;
  const token = (before.split(/\s+/).pop() ?? "").toLowerCase().replace(/\./g, "");
  return ABBREVIATIONS.has(token);
}

/** A sentence plus the citation brackets that follow its terminator. */
function sentenceSpans(line: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  let start = 0;
  for (let index = 0; index < line.length; index += 1) {
    if (!/[.!?]/.test(line[index]) || abbreviationPeriod(line, index)) continue;
    let end = index + 1;
    while (end < line.length) {
      const citation = /^\s*\[[^\]]+\]/.exec(line.slice(end));
      if (!citation) break;
      end += citation[0].length;
    }
    spans.push({ start, end });
    start = end;
  }
  if (start < line.length) spans.push({ start, end: line.length });
  return spans;
}

/** Opening and closing quotation marks. A straight apostrophe inside a word is neither. */
function quoteRoles(line: string): Array<"open" | "close" | ""> {
  const roles: Array<"open" | "close" | ""> = Array.from({ length: line.length }, () => "");
  let doubleOpen = false;
  let singleOpen = false;
  for (let index = 0; index < line.length; index += 1) {
    const mark = line[index];
    const previous = line[index - 1] ?? "";
    const next = line[index + 1] ?? "";
    if (mark === "“" || mark === "‘") {
      roles[index] = "open";
      continue;
    }
    if (mark === "”" || mark === "’") {
      roles[index] = "close";
      continue;
    }
    if (mark === "\"") {
      roles[index] = doubleOpen ? "close" : "open";
      doubleOpen = !doubleOpen;
      continue;
    }
    if (mark !== "'") continue;
    if (/[A-Za-z]/.test(previous) && (/[A-Za-z]/.test(next) || next === "'")) continue;
    if (singleOpen) {
      roles[index] = "close";
      singleOpen = false;
    } else if (!/[A-Za-z]/.test(previous)) {
      roles[index] = "open";
      singleOpen = true;
    }
  }
  return roles;
}

/** Quotes that enclose the removed placeholder: the left mark opens and the right mark closes. */
function quotesAroundPlaceholder(line: string, start: number, end: number): { start: number; end: number } | null {
  let left = start;
  let right = end;
  while (left > 0 && (line[left - 1] === " " || line[left - 1] === "\t")) left -= 1;
  while (right < line.length && (line[right] === " " || line[right] === "\t")) right += 1;
  const roles = quoteRoles(line);
  if (roles[left - 1] !== "open" || roles[right] !== "close") return null;
  return { start: left - 1, end: right + 1 };
}

function tidyPlaceholderLine(value: string): string {
  return value
    .replace(/\[\s*\]/g, "")
    .replace(/[ \t]+\)/g, ")")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .trim();
}

/**
 * Remove placeholder brackets the route recorded. A span that is not that bracket
 * is left alone, so the same words in checked prose stay. A substantive sentence
 * whose every citation was one of those brackets is dropped. A sentence that still
 * has another citation keeps that citation.
 */
export function removeRecordedPlaceholderBrackets(
  text: string,
  spans: readonly PlaceholderSpan[],
  hasCheckedCitation: (sentence: string) => boolean = () => false,
): string {
  const cuts = spans.filter((span) => span.start >= 0 && span.end <= text.length && text.slice(span.start, span.end) === PLACEHOLDER_BRACKET);
  if (cuts.length === 0) return text;
  const covered = (start: number, end: number) => cuts.some((span) => span.start === start && span.end === end);
  let offset = 0;
  let changed = false;
  const lines = text.split("\n").map((line) => {
    const lineStart = offset;
    offset += line.length + 1;
    let kept = "";
    let lineChanged = false;
    for (const part of sentenceSpans(line)) {
      const sentence = line.slice(part.start, part.end);
      const citations = [...sentence.matchAll(/\[[^\]]+\]/g)];
      const placeholderCitation = (match: RegExpMatchArray) => {
        const start = lineStart + part.start + (match.index ?? 0);
        return covered(start, start + match[0].length);
      };
      const substantive = /[A-Za-z]/.test(sentence.replace(/\[[^\]]+\]/g, ""));
      if (substantive && citations.length > 0 && citations.every(placeholderCitation) && !hasCheckedCitation(sentence)) {
        lineChanged = true;
        continue;
      }
      let next = sentence;
      const removals = citations
        .filter(placeholderCitation)
        .map((match) => {
          const index = match.index ?? 0;
          const wrapped = quotesAroundPlaceholder(sentence, index, index + match[0].length);
          return wrapped ?? { start: index, end: index + match[0].length };
        })
        .sort((left, right) => right.start - left.start);
      for (const removal of removals) {
        next = `${next.slice(0, removal.start)}${next.slice(removal.end)}`;
        lineChanged = true;
      }
      kept += next;
    }
    if (!lineChanged) return line;
    changed = true;
    return tidyPlaceholderLine(kept);
  });
  if (!changed) return text;
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function provisionPlaceholder(before: string, after: string, citation = PLACEHOLDER_CITATION): { text: string; consumeBefore: number; consumeAfter: number } {
  const tail = before.slice(-80);
  const determiner = /(?:^|[^A-Za-z])((?:This|That|These|Those|Its|The|An|A|this|that|these|those|its|the|an|a))\s+$/u.exec(tail);
  const possessive = /^[\s\u00a0]*['’]s/u.exec(after.slice(0, 8));
  const consumeAfter = possessive?.[0].length ?? 0;
  const mark = possessive?.[0].includes("’") ? "’" : "'";
  let phrase: string;
  let consumeBefore = 0;
  if (determiner?.[1]) {
    const word = determiner[1];
    const at = tail.length - determiner[0].length + (determiner[0].startsWith(word) ? 0 : 1);
    consumeBefore = tail.length - at;
    const article = word.toLowerCase() === "an" ? (word.startsWith("A") ? "A" : "a") : word;
    phrase = `${article} provision`;
  } else if (isSentenceStart(before)) {
    phrase = "A provision";
  } else {
    phrase = "a provision";
  }
  if (possessive) phrase += `${mark}s`;
  let text = `${phrase} [${citation}]`;
  const preceding = before.slice(0, before.length - consumeBefore).slice(-1);
  if (preceding && /[A-Za-z0-9\]]/.test(preceding)) text = ` ${text}`;
  const following = after.slice(consumeAfter)[0] ?? "";
  if (following && !CLOSER.test(following)) text = `${text} `;
  return { text, consumeBefore, consumeAfter };
}

/** Keep recorded spans aligned when a region is replaced. */
export function shiftPlaceholderSpans(spans: PlaceholderSpan[], replaceStart: number, replaceEnd: number, delta: number): PlaceholderSpan[] {
  return spans.flatMap((span) => {
    if (span.end <= replaceStart) return [span];
    if (span.start >= replaceEnd) return [{ start: span.start + delta, end: span.end + delta }];
    return [];
  });
}

/** After formatting, the inserted bracket still identifies the span. */
export function realignPlaceholderSpans(before: string, after: string, spans: PlaceholderSpan[]): PlaceholderSpan[] {
  if (before === after) return spans;
  let cursor = 0;
  const mapped: PlaceholderSpan[] = [];
  for (const span of [...spans].sort((left, right) => left.start - right.start)) {
    const snippet = before.slice(span.start, span.end);
    if (!snippet) continue;
    const at = after.indexOf(snippet, cursor);
    if (at < 0) continue;
    mapped.push({ start: at, end: at + snippet.length });
    cursor = at + snippet.length;
  }
  return mapped;
}

function isSentenceStart(before: string): boolean {
  const end = before.slice(-64);
  const breakAt = end.lastIndexOf("\n");
  const line = breakAt >= 0 ? end.slice(breakAt + 1) : end;
  const atLineStart = breakAt >= 0 || before.length === end.length;
  const lead = line.replace(/[\s"'“”‘’(\[]+$/u, "");
  if (lead.length === 0) return atLineStart;
  if (/^(?:[-*•]|\([A-Za-z0-9]{1,4}\))$/.test(lead)) return true;
  if (/[!?]$/.test(lead)) return true;
  if (!lead.endsWith(".")) return false;
  const token = (lead.split(/\s+/).pop() ?? "").toLowerCase().replace(/\./g, "");
  return !ABBREVIATIONS.has(token);
}
