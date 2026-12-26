// Withheld card for an outside reader. Off unless OPEN_ORDER_WITHHELD_CARD is exactly "1".
// New sentences here are collected in docs/offline-card-wording.md and are not approved for live serving.
// This route decision does not change selection, retrieval, or a served answer, and it does not store the question.
import { assessCitations, type GrammarMention } from "@/lib/citations/grammar";
import { COVERAGE_STATEMENT_LINES } from "@/lib/open-order/corrections-wording";

export const WITHHELD_CARD_ENV = "OPEN_ORDER_WITHHELD_CARD";

/** The stream's unfinished-answer message. The unfinished card keeps this sentence and is not either withheld case. */
export const ANSWER_DEADLINE_MESSAGE = "The answer did not finish before the response deadline.";

export const HELD_NOT_SERVED_CASE_LINE =
  "Open Order did not give a checked answer to this question. It still holds the Standing Orders 2026 and Speakers' Rulings 2023.";
export const HELD_NOT_SERVED_NEXT_STEP =
  "Search the Standing Orders and Speakers' Rulings in Open Order, or read the official sources.";
export const UNFINISHED_NEXT_STEP =
  "Ask again, or search the Standing Orders and Speakers' Rulings in Open Order.";

/** The not-held next step is the existing coverage sentence, not a new one. */
export const NOT_HELD_NEXT_STEP = COVERAGE_STATEMENT_LINES[4];

export const LABEL_WHAT_OPEN_ORDER_HOLDS = "What Open Order holds";
export const LABEL_ASK_STANDING_ORDERS_INSTEAD = "Ask about the Standing Orders instead";
export const LABEL_SEARCH_OPEN_ORDER = "Search Open Order";
export const LABEL_OFFICIAL_STANDING_ORDERS = "Official Standing Orders";
export const LABEL_OFFICIAL_SPEAKERS_RULINGS = "Official Speakers' Rulings";
export const LABEL_ASK_AGAIN = "Ask again";

/** Official publisher pages already linked from /sources. A card link is left off unless that page uses the same URL. */
export const OFFICIAL_STANDING_ORDERS_HREF = "https://www3.parliament.nz/en/pb/parliamentary-rules/standing-orders/";
export const OFFICIAL_SPEAKERS_RULINGS_HREF = "https://www3.parliament.nz/en/pb/parliamentary-rules/speakers-rulings/";
export const SOURCES_PAGE_OFFICIAL_HREFS = [OFFICIAL_STANDING_ORDERS_HREF, OFFICIAL_SPEAKERS_RULINGS_HREF] as const;

export type WithheldCardRoute = "not_held" | "held_not_served";

export type WithheldCardDecision = {
  route: WithheldCardRoute;
  /** Coverage-list phrase for a not_held card. Null on the default route. */
  namedSource: string | null;
};

const NOT_HELD_PREFIX = "It does not hold ";

/** Phrases on the approved coverage statement's not-held list, in that list's order. */
export function notHeldCoverageNames(line: string = COVERAGE_STATEMENT_LINES[1]): readonly string[] {
  if (!line.startsWith(NOT_HELD_PREFIX) || !line.endsWith(".")) return [];
  return line.slice(NOT_HELD_PREFIX.length, -1).replace(/, or /g, ", ").split(", ");
}

export function withheldCardEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[WITHHELD_CARD_ENV] === "1";
}

export function notHeldCaseLine(namedSource: string): string {
  return `Open Order does not hold ${namedSource}.`;
}

/** Label for an official publisher link. No not-held publisher URL is settled, so the card does not show it. */
export function notHeldOfficialLabel(namedSource: string): string {
  return `Open the official ${namedSource}`;
}

/** No official publisher URL is settled for a not-held source. Do not invent one. */
export function notHeldOfficialHref(_namedSource: string): null {
  return null;
}

export function heldOfficialHrefs(sourcesPageHrefs: readonly string[]): {
  standingOrders: string | null;
  speakersRulings: string | null;
} {
  return {
    standingOrders: sourcesPageHrefs.includes(OFFICIAL_STANDING_ORDERS_HREF) ? OFFICIAL_STANDING_ORDERS_HREF : null,
    speakersRulings: sourcesPageHrefs.includes(OFFICIAL_SPEAKERS_RULINGS_HREF) ? OFFICIAL_SPEAKERS_RULINGS_HREF : null,
  };
}

/** Search text for Open Order's own search. No corpus and no provision are preselected. The question is not stored. */
export function openOrderSearchRequest(question: string): { query: string; corpus: ""; focus: null } {
  return { query: question.trim(), corpus: "", focus: null };
}

/** Move the reader back to the question box. The question text is left as it is. */
export function returnToQuestionBox(box: { focus: () => void } | null): void {
  box?.focus();
}

type Hit = { name: string };

const CONTENT_VERB = String.raw`say|says|said|state|states|provide|provides|require|requires|record|records|decide|decides|decided|determine|determines|determined|set|sets|contain|contains|mean|means|allow|allows|permit|permits`;

function normalizeQuestion(question: string): string {
  return question.replace(/[’‘ʼ]/g, "'").replace(/\s+/g, " ").trim();
}

function heldCitations(text: string): GrammarMention[] {
  return assessCitations(text, []).mentions.filter(
    (mention) => mention.kind === "standing_order" || mention.kind === "speakers_ruling",
  );
}

function withoutPassingMentions(text: string, source: RegExp): string {
  const s = source.source;
  const spans = [
    new RegExp(String.raw`\b(?:as|also)\s+(?:noted|discussed|mentioned|recorded|described|set\s+out)\s+in\s+(?:the\s+|a\s+|an\s+)?(?:${s})\b`, "gi"),
    new RegExp(String.raw`\(\s*(?:see|cf\.?|compare)\s+(?:the\s+|a\s+|an\s+)?(?:${s})\b[^)]*\)`, "gi"),
    new RegExp(String.raw`\b(?:see|cf\.?|compare|unlike|including|alongside)\s+(?:the\s+|a\s+|an\s+)?(?:${s})\b`, "gi"),
    new RegExp(String.raw`\brather\s+than\s+(?:the\s+|a\s+|an\s+)?(?:${s})\b`, "gi"),
    new RegExp(String.raw`\bmentioned\s+in\s+(?:the\s+|a\s+|an\s+)?(?:${s})\b`, "gi"),
    new RegExp(String.raw`\b(?:the\s+|a\s+|an\s+)?(?:${s})\s+(?:also\s+)?(?:mentions?|notes?|discusses)\b`, "gi"),
  ];
  let out = text;
  for (const span of spans) out = out.replace(span, " ");
  return out;
}

function asksWhetherMemberMayQuote(text: string, source: RegExp): boolean {
  const s = source.source;
  return [
    new RegExp(String.raw`\b(?:can|may|might|could)\s+(?:a\s+|an\s+|the\s+)?(?:members?|mps?|someone)\s+quote(?:\s+from)?\s+(?:the\s+|a\s+|an\s+)?(?:${s})\b`, "i"),
    new RegExp(String.raw`\b(?:is|are)\s+quot(?:e|es|ed|ing)\s+(?:from\s+)?(?:the\s+|a\s+|an\s+)?(?:${s})\b[^?.!]{0,24}?\b(?:allow(?:ed)?|permitted|permissible)\b`, "i"),
    new RegExp(String.raw`\bquot(?:e|es|ed|ing)\s+(?:from\s+)?(?:the\s+|a\s+|an\s+)?(?:${s})\b[^?.!]{0,40}?\b(?:allow(?:ed)?|permitted|permissible)\b`, "i"),
  ].some((pattern) => pattern.test(text));
}

function asksProceduralRole(text: string, source: RegExp): boolean {
  const s = source.source;
  return new RegExp(String.raw`\b(?:${s})(?:'s)?\s+role\b|\brole\s+of\s+(?:the\s+|a\s+|an\s+)?(?:${s})\b`, "i").test(text);
}

function withoutNegatedAsks(text: string, source: RegExp): string {
  const s = source.source;
  return text
    .replace(new RegExp(String.raw`\bnot\s+asking\s+what\s+(?:the\s+|a\s+|an\s+)?(?:${s})\b[^?.!]*`, "gi"), " ")
    .replace(new RegExp(String.raw`\bnot\s+according\s+to\s+(?:the\s+|a\s+|an\s+)?(?:${s})\b`, "gi"), " ")
    .replace(new RegExp(String.raw`\bnot\s+what\s+(?:the\s+|a\s+|an\s+)?(?:${s})\s+(?:says?|said|records?|states?|provides?)\b`, "gi"), " ");
}

function subjectSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  const verb = new RegExp(String.raw`\b(?:${CONTENT_VERB})\b`, "i");
  const leads = [
    /\bwhat\s+(?:does|do|did)\s+/gi,
    /\bwhat\s+(?:the\s+|a\s+|an\s+)/gi,
    /(?:^|[.?!]\s+)(?:does|do|did)\s+(?:the\s+|a\s+|an\s+)?/gi,
  ];
  for (const lead of leads) {
    for (const match of text.matchAll(lead)) {
      const from = match.index + match[0].length;
      const found = verb.exec(text.slice(from));
      if (!found || found.index > 120) continue;
      if (/[?.!]/.test(text.slice(from, from + found.index))) continue;
      if (found.index > 0) spans.push({ start: from, end: from + found.index });
    }
  }
  for (const match of text.matchAll(/\bwhat\s+(?:is|are)\s+(?:the\s+|a\s+|an\s+)?/gi)) {
    const from = match.index + match[0].length;
    const tail = text.slice(from);
    const stop = /[.?!]|\b(?:when|while|if|about|during)\b/i.exec(tail);
    const end = from + Math.min(stop?.index ?? 60, 60);
    if (end > from) spans.push({ start: from, end });
  }
  for (const match of text.matchAll(/\b(?:text|wording|contents?)\s+of\s+(?:the\s+|a\s+|an\s+)?/gi)) {
    const from = match.index + match[0].length;
    spans.push({ start: from, end: from + 80 });
  }
  return spans;
}

function heldBeside(held: readonly GrammarMention[], start: number, end: number): boolean {
  return held.some((mention) => mention.start < end && mention.end > start);
}

/** The not-held source is the subject of an ask for its own content. A setting, a quotation, a negation, or a held citation in that subject is not enough. */
function sourceIsContentSubject(text: string, source: RegExp): boolean {
  const flags = source.flags.includes("g") ? source.flags : `${source.flags}g`;
  const re = new RegExp(source.source, flags);
  const held = heldCitations(text);
  for (const match of text.matchAll(re)) {
    const at = match.index;
    const to = at + match[0].length;
    for (const span of subjectSpans(text)) {
      if (at >= span.end || to <= span.start) continue;
      if (heldBeside(held, span.start, span.end)) continue;
      return true;
    }
  }
  return false;
}

function contentHit(
  text: string,
  name: string,
  source: RegExp,
  accept: (value: string) => boolean = () => true,
): Hit | null {
  if (!name || !accept(text) || !source.test(text)) return null;
  if (asksProceduralRole(text, source) || asksWhetherMemberMayQuote(text, source)) return null;
  const scope = withoutNegatedAsks(withoutPassingMentions(text, source), source);
  if (!source.test(scope) || !sourceIsContentSubject(scope, source)) return null;
  return { name };
}

/** A bare "McGee" names the book only when the question identifies Parliamentary Practice. */
function identifiesMcGeeBook(text: string): boolean {
  return /\bparliamentary\s+practice\s+in\s+new\s+zealand\b/i.test(text)
    || /\bmcgee(?:'s)?\s+parliamentary\s+practice\b/i.test(text);
}

function mentionsPost2023Ruling(text: string): boolean {
  if (!/\b(?:speakers?'\s+rulings?|the\s+speaker\s+rul(?:e|es|ed|ing))\b/i.test(text)) return false;
  if (/\b(?:made\s+)?after\s+2023\b/i.test(text)) return true;
  if (/\b(?:since|from|in|during|of)\s+20(?:2[4-9]|[3-9]\d)\b/i.test(text)) return true;
  return /\b20(?:2[4-9]|[3-9]\d)\s+speakers?'\s+rulings?\b/i.test(text);
}

function legislationScope(text: string): string {
  return text
    .replace(/\b[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,5}\s+Act(?:\s+(?:19|20)\d{2})?\b/g, "legislation")
    .replace(/\bact\s+(?:19|20)\d{2}\b/gi, "legislation");
}

function post2023RulingHit(text: string, name: string): Hit | null {
  if (!name || !mentionsPost2023Ruling(text)) return null;
  const plain = [
    /\bwhat\s+(?:did|does|do)\s+the\s+speaker\s+rule\s+(?:in|during|after|since)\s+20(?:2[4-9]|[3-9]\d)\b/i,
    /\bwhat\s+(?:is|are|does|do|did)\s+(?:the\s+|a\s+|any\s+)?speakers?'\s+rulings?\s+(?:made\s+)?after\s+2023\b/i,
    /\bwhat\s+(?:is|are|does|do|did)\s+(?:the\s+|a\s+|any\s+)?(?:20(?:2[4-9]|[3-9]\d)\s+)?speakers?'\s+rulings?\s+(?:made\s+)?(?:in|of|from|after|since)\s+20(?:2[4-9]|[3-9]\d)\b/i,
  ].some((pattern) => pattern.test(text));
  if (!plain) return null;
  return { name };
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} or ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, or ${names[names.length - 1]}`;
}

/**
 * Which withheld card a question takes.
 * not_held only when the question asks for the content of a coverage not-held source and that source is the subject.
 * A setting, a quotation, a negated source, a procedural role, or a source beside a held citation stays held_not_served.
 * A bare McGee is not_held only when the question identifies the book.
 * Leave decisions and post-2023 rulings that do not match these content asks stay held_not_served.
 * Anything unsure, including an empty question, is held_not_served.
 */
export function withheldCardDecision(question: string): WithheldCardDecision {
  const fallback: WithheldCardDecision = { route: "held_not_served", namedSource: null };
  const names = notHeldCoverageNames();
  if (names.length < 9) return fallback;
  const text = normalizeQuestion(question);
  if (!text) return fallback;
  const [
    sessional,
    amendments,
    business,
    selectPractice,
    mcgee,
    cabinet,
    hansard,
    legislation,
    laterRuling,
  ] = names;
  const hits: Hit[] = [];
  const add = (hit: Hit | null) => {
    if (hit) hits.push(hit);
  };
  add(contentHit(text, sessional, /\bsessional\s+orders?\b/i));
  add(contentHit(text, amendments, /\b(?:later|subsequent)\s+amendments?\b|\bamendments?\s+made\s+after\s+2023\b/i));
  add(contentHit(
    text,
    business,
    /\b(?:business\s+committee(?:'s)?\s+(?:decisions?|determinations?|decided|determined|decide|determines?)|(?:decisions?|determinations?)\s+of\s+the\s+business\s+committee)\b/i,
  ));
  add(contentHit(
    text,
    selectPractice,
    /\b(?:select\s+committee\s+practice(?:\s+(?:notes?|material))?|practice\s+of\s+select\s+committees|guide\s+to\s+(?:the\s+)?select\s+committee(?:\s+process)?)\b/i,
  ));
  add(contentHit(
    text,
    mcgee,
    /\b(?:mcgee(?:'s)?(?:\s+parliamentary\s+practice(?:\s+in\s+new\s+zealand)?)?|parliamentary\s+practice\s+in\s+new\s+zealand)\b/i,
    identifiesMcGeeBook,
  ));
  add(contentHit(text, cabinet, /\bcabinet\s+manual\b/i));
  add(contentHit(text, hansard, /\b(?:hansard|nzpd|new\s+zealand\s+parliamentary\s+debates)\b/i));
  add(contentHit(legislationScope(text), legislation, /\blegislation\b/i));
  add(post2023RulingHit(text, laterRuling));
  if (hits.length === 0) return fallback;
  const unique = [...new Set(hits.map((hit) => hit.name))];
  return { route: "not_held", namedSource: joinNames(unique) };
}
