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
const ABBREVIATIONS = new Set(["eg", "ie", "etc", "cf", "cl", "para", "approx", "sch", "pt", "s", "ss", "app", "viz", "hon", "rt", "p", "ch", "art", "no", "nos", "dr", "mr", "mrs", "ms", "st", "vs", "al"]);
const SUBSTANTIVE_SECTIONS = new Set(["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"]);

const mintedForTests: string[] = [];
const renderedForTests: string[] = [];

/** A fresh token for this request. Digits are letters so the token cannot look like a provision number. */
export function mintPlaceholderToken(): string {
  const token = `ph${randomBytes(16).toString("hex").replace(/[0-9]/g, (digit) => "abcdefghij"[Number(digit)])}`;
  rememberTestToken(mintedForTests, token);
  return token;
}

/** Tokens minted while NODE_ENV is exactly test. The array is a copy. */
export function placeholderTokensMintedInTests(): readonly string[] {
  return mintedForTests.slice();
}

/** Tokens passed to renderInsertedPlaceholders while NODE_ENV is exactly test. */
export function placeholderTokensRenderedInTests(): readonly string[] {
  return renderedForTests.slice();
}

export function resetPlaceholderTokensMintedInTests(): void {
  mintedForTests.length = 0;
  renderedForTests.length = 0;
}

function rememberTestToken(bucket: string[], token: string): void {
  if (process.env.NODE_ENV !== "test" || !token) return;
  if (bucket.length >= 20) bucket.shift();
  bucket.push(token);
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
  rememberTestToken(renderedForTests, token);
  if (!token) return text;
  return text.split(`[${token}]`).join(PLACEHOLDER_BRACKET);
}

export function provisionPlaceholder(before: string, after: string, citation = PLACEHOLDER_CITATION): { text: string; consumeBefore: number; consumeAfter: number } {
  const tail = before.slice(-80);
  const determiner = /(?:^|[^A-Za-z])((?:This|That|These|Those|Its|The|An|A|His|Each|this|that|these|those|its|the|an|a|his|each))\s+$/u.exec(tail);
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
    const noun = /^(?:these|those)$/i.test(word) ? "provisions" : "provision";
    phrase = `${article} ${noun}`;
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

export function isSentenceStart(before: string): boolean {
  const end = before.slice(-64);
  const breakAt = end.lastIndexOf("\n");
  const line = breakAt >= 0 ? end.slice(breakAt + 1) : end;
  const atLineStart = breakAt >= 0 || before.length === end.length;
  const lead = line.replace(/[\s"'“”‘’(\[]+$/u, "");
  if (lead.length === 0) return atLineStart;
  if (/^(?:[-*•>]|\([A-Za-z0-9]{1,4}\)|[A-Za-z0-9]{1,4}\))$/.test(lead)) return true;
  if (/[!?]$/.test(lead)) return true;
  if (!lead.endsWith(".")) return false;
  const token = (lead.split(/\s+/).pop() ?? "").toLowerCase().replace(/\./g, "");
  if (token.length <= 1) return false;
  return !ABBREVIATIONS.has(token);
}
