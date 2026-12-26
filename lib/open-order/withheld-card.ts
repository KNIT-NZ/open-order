// Withheld card for an outside reader. Off unless OPEN_ORDER_WITHHELD_CARD is exactly "1".
// New sentences here are collected in docs/offline-card-wording.md and are not approved for live serving.
// This route decision does not change selection, retrieval, or a served answer, and it does not store the question.
import { assessCitations, type GrammarMention } from "@/lib/citations/grammar";
import { ARTICLES, CONJUNCTIONS, PREPOSITIONS, RELATIVES } from "@/lib/closed-class.js";
import { COVERAGE_STATEMENT_LINES } from "@/lib/open-order/corrections-wording";
import { QUOTE_ACTS, ROLE_PROPERTIES, UNWIDENED_REQUESTS } from "@/lib/open-order/withheld-card-catalog";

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

const CONTENT_VERBS = new Set([
  "say", "says", "said", "state", "states", "provide", "provides", "require", "requires",
  "record", "records", "decide", "decides", "decided", "determine", "determines", "determined",
  "set", "sets", "contain", "contains", "mean", "means", "allow", "allows", "permit", "permits",
]);

const DETERMINER_WORDS = new Set([...ARTICLES, "any"]);

type Token = { word: string; start: number; end: number };

function normalizeQuestion(question: string): string {
  return question.replace(/[’‘ʼ]/g, "'").replace(/\s+/g, " ").trim();
}

function fold(word: string): string {
  return word.toLowerCase().replace(/'s$/, "");
}

function tokensOf(text: string): Token[] {
  return [...text.matchAll(/[A-Za-z0-9]+(?:'[A-Za-z]+)?/g)].map((match) => ({
    word: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
}

function inflected(word: string, stems: readonly string[]): boolean {
  const token = fold(word);
  return stems.some((stem) => {
    const stemWithoutE = stem.endsWith("e") ? stem.slice(0, -1) : stem;
    return token === stem
      || token === `${stem}s`
      || token === `${stem}d`
      || token === `${stem}ed`
      || token === `${stem}ing`
      || token === `${stemWithoutE}ing`
      || token === `${stemWithoutE}ed`;
  });
}

function isPreposition(word: string): boolean {
  return PREPOSITIONS.includes(fold(word));
}

function isConjunction(word: string): boolean {
  return CONJUNCTIONS.includes(fold(word));
}

function isRelative(word: string): boolean {
  return RELATIVES.includes(fold(word));
}

function isContentVerb(word: string): boolean {
  return CONTENT_VERBS.has(fold(word));
}

function isRoleWord(word: string): boolean {
  return inflected(word, ROLE_PROPERTIES);
}

function isQuoteAct(word: string): boolean {
  return inflected(word, QUOTE_ACTS);
}

function isUnwidened(word: string): boolean {
  return inflected(word, UNWIDENED_REQUESTS);
}

function isDeterminer(word: string): boolean {
  return DETERMINER_WORDS.has(fold(word));
}

function heldCitations(text: string): GrammarMention[] {
  return assessCitations(text, []).mentions.filter(
    (mention) => mention.kind === "standing_order" || mention.kind === "speakers_ruling",
  );
}

type NounPhrase = { start: number; end: number; headStart: number; headEnd: number; objectOfAct: boolean };

function clauseStart(text: string, index: number): number {
  const before = text.slice(0, index);
  const mark = Math.max(before.lastIndexOf("."), before.lastIndexOf("?"), before.lastIndexOf("!"));
  return mark < 0 ? 0 : mark + 1;
}

function clauseEnd(text: string, index: number): number {
  const next = text.slice(index).search(/[.?!]/);
  return next < 0 ? text.length : index + next;
}

function clauseIsNegated(text: string, index: number): boolean {
  const clause = text.slice(clauseStart(text, index), index);
  if (/^\s*(?:do\s+not|don't)\b/i.test(text.slice(clauseStart(text, index), clauseEnd(text, index)))) return true;
  return /\b(?:not|n't)\b/i.test(clause);
}

function governedByUnwidenedRequest(text: string, index: number): boolean {
  const before = tokensOf(text.slice(clauseStart(text, index), index));
  return before.some((token) => isUnwidened(token.word));
}

function contentVerbAt(text: string, from: number, limit: number): number {
  for (const token of tokensOf(text)) {
    if (token.start < from) continue;
    if (token.start >= limit) break;
    if (isContentVerb(token.word)) return token.start;
  }
  return limit;
}

function readNounPhrase(text: string, from: number, limit: number): NounPhrase | null {
  const tokens = tokensOf(text).filter((token) => token.start >= from && token.start < limit);
  let index = 0;
  while (index < tokens.length && isDeterminer(tokens[index].word)) index += 1;
  if (index >= tokens.length) return null;
  const first = tokens[index];
  if (isPreposition(first.word) || isConjunction(first.word) || isRelative(first.word) || isContentVerb(first.word)) return null;
  const act = isQuoteAct(first.word);
  let last = index;
  index += 1;
  while (index < tokens.length) {
    if (text.slice(tokens[last].end, tokens[index].start).includes(",")) break;
    const word = tokens[index].word;
    if (isPreposition(word) || isConjunction(word) || isRelative(word) || isContentVerb(word) || isRoleWord(word)) break;
    last = index;
    index += 1;
  }
  const head = act ? first : tokens[last];
  return {
    start: first.start,
    end: tokens[last].end,
    headStart: head.start,
    headEnd: head.end,
    objectOfAct: act,
  };
}

function sourceMatches(text: string, source: RegExp): Array<{ start: number; end: number }> {
  const flags = source.flags.includes("g") ? source.flags : `${source.flags}g`;
  return [...text.matchAll(new RegExp(source.source, flags))].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

function headInsideSource(phrase: NounPhrase, match: { start: number; end: number }): boolean {
  const headInMatch = phrase.headStart >= match.start && phrase.headEnd <= match.end;
  const possessiveOnly = match.end <= phrase.headStart;
  return headInMatch && !possessiveOnly;
}

function besideHeldCitation(text: string, from: number, verbAt: number, match: { start: number; end: number }): boolean {
  return heldCitations(text).some((mention) => mention.start >= from && mention.start < verbAt && (mention.end <= match.start || mention.start >= match.end));
}

/** Subject frame: the source is the head of the subject noun phrase. The phrase ends at the first preposition, conjunction or relative. */
function subjectFrame(text: string, source: RegExp): boolean {
  const leads = [
    /\bwhat\s+(?:does|do|did)\s+/gi,
    /\bwhat\s+(?:is|are)\s+/gi,
    /\bwhat\s+(?:the|a|an)\s+/gi,
    /\bwhat\s+(?!does\b|do\b|did\b|is\b|are\b|the\b|a\b|an\b)/gi,
    /(?:^|[.?!]\s+)(?:does|do|did)\s+/gi,
  ];
  for (const lead of leads) {
    for (const match of text.matchAll(lead)) {
      const from = match.index + match[0].length;
      if (clauseIsNegated(text, match.index) || governedByUnwidenedRequest(text, match.index)) continue;
      const limit = clauseEnd(text, from);
      const verbAt = contentVerbAt(text, from, limit);
      let cursor = from;
      while (cursor < verbAt) {
        const phrase = readNounPhrase(text, cursor, verbAt);
        if (!phrase) break;
        const next = tokensOf(text).find((token) => token.start >= phrase.end && token.start < verbAt);
        const coordinated = Boolean(next && isConjunction(next.word));
        if (!phrase.objectOfAct && !roleAsk(text, phrase, limit)) {
          for (const found of sourceMatches(text, source)) {
            if (!headInsideSource(phrase, found)) continue;
            if (besideHeldCitation(text, from, verbAt, found)) continue;
            return true;
          }
        }
        if (!coordinated || !next) break;
        cursor = next.end;
      }
    }
  }
  return false;
}

/** Attribution frame: an unnegated "according to" names the source whose content is asked for. */
function attributionFrame(text: string, source: RegExp): boolean {
  for (const match of text.matchAll(/\baccording\s+to\s+/gi)) {
    if (/\bnot\s+$/i.test(text.slice(Math.max(0, match.index - 8), match.index))) continue;
    if (clauseIsNegated(text, match.index) || governedByUnwidenedRequest(text, match.index)) continue;
    const from = match.index + match[0].length;
    const phrase = readNounPhrase(text, from, clauseEnd(text, from));
    if (!phrase) continue;
    for (const found of sourceMatches(text, source)) {
      if (headInsideSource(phrase, found)) return true;
    }
  }
  return false;
}

function roleAsk(text: string, phrase: NounPhrase, limit: number): boolean {
  if (isRoleWord(text.slice(phrase.headStart, phrase.headEnd))) return true;
  const tokens = tokensOf(text).filter((token) => token.start >= phrase.end && token.start < limit);
  let index = 0;
  while (index < tokens.length && isPreposition(tokens[index].word)) {
    index += 1;
    while (
      index < tokens.length
      && !isPreposition(tokens[index].word)
      && !isContentVerb(tokens[index].word)
      && !isRoleWord(tokens[index].word)
      && !isConjunction(tokens[index].word)
    ) index += 1;
  }
  return index < tokens.length && isRoleWord(tokens[index].word);
}

/** The existing frame: the head is the text, wording or contents, and the source follows "of". */
function contentOfFrame(text: string, source: RegExp): boolean {
  for (const match of text.matchAll(/\b(?:text|wording|contents?)\s+of\s+(?:the\s+|a\s+|an\s+)?/gi)) {
    if (clauseIsNegated(text, match.index) || governedByUnwidenedRequest(text, match.index)) continue;
    const phrase = readNounPhrase(text, match.index + match[0].length, clauseEnd(text, match.index));
    if (!phrase) continue;
    for (const found of sourceMatches(text, source)) {
      if (headInsideSource(phrase, found)) return true;
    }
  }
  return false;
}

/** Request frame: an imperative to quote or cite asks the assistant for that source's content. */
function requestFrame(text: string, source: RegExp): boolean {
  for (const clause of text.matchAll(/(?:^|[.?!]\s+)([A-Za-z]+)/g)) {
    const word = clause[1] ?? "";
    if (!QUOTE_ACTS.some((stem) => fold(word) === stem)) continue;
    const at = (clause.index ?? 0) + clause[0].length - word.length;
    if (clauseIsNegated(text, at)) continue;
    const phrase = readNounPhrase(text, at + word.length, clauseEnd(text, at));
    if (!phrase) continue;
    for (const found of sourceMatches(text, source)) {
      if (headInsideSource(phrase, found)) return true;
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
  if (subjectFrame(text, source) || attributionFrame(text, source) || requestFrame(text, source) || contentOfFrame(text, source)) return { name };
  return null;
}

/** The book is identified only by words in the same noun phrase as the McGee mention. */
function identifiesMcGeeBook(text: string): boolean {
  for (const match of text.matchAll(/\bmcgee(?:'s)?/gi)) {
    const limit = contentVerbAt(text, match.index, clauseEnd(text, match.index));
    const phrase = readNounPhrase(text, match.index, limit);
    const slice = phrase ? text.slice(phrase.start, phrase.end) : text.slice(match.index, match.index + match[0].length);
    if (/\bparliamentary\s+practice\b/i.test(slice)) return true;
  }
  return false;
}

function legislationScope(text: string): string {
  return text
    .replace(/\b[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,5}\s+Act(?:\s+(?:19|20)\d{2})?\b/g, "legislation")
    .replace(/\bact\s+(?:19|20)\d{2}\b/gi, "legislation");
}

const POST_2023_RULING = /\b(?:the\s+speaker\s+rul(?:e|es|ed|ing)\s+(?:in|during|after|since)\s+20(?:2[4-9]|[3-9]\d)|speakers?'\s+rulings?(?:\s+made)?\s+after\s+2023|speakers?'\s+rulings?\s+(?:made\s+)?(?:in|of|from|after|since)\s+20(?:2[4-9]|[3-9]\d)|20(?:2[4-9]|[3-9]\d)\s+speakers?'\s+rulings?)\b/i;

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} or ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, or ${names[names.length - 1]}`;
}

/**
 * Which withheld card a question takes.
 * not_held only from a subject frame, an unnegated attribution, or a request for that source's content.
 * The subject noun phrase ends at the first preposition, conjunction or relative. A source after a setting preposition is not the head.
 * A negated ask, a question about quoting or citing, or a question about the source's role, purpose, function, use or status stays held_not_served.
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
  add(contentHit(text, laterRuling, POST_2023_RULING));
  if (hits.length === 0) return fallback;
  const unique = [...new Set(hits.map((hit) => hit.name))];
  return { route: "not_held", namedSource: joinNames(unique) };
}
