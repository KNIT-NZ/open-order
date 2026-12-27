// Withheld card for an outside reader. Off unless OPEN_ORDER_WITHHELD_CARD is exactly "1".
// New sentences here are collected in docs/offline-card-wording.md and are not approved for live serving.
// This route decision does not change selection, retrieval, or a served answer, and it does not store the question.
import { assessCitations, type GrammarMention } from "@/lib/citations/grammar";
import { ARTICLES, AUXILIARIES, CLOSED_CLASS, CONJUNCTIONS, MODALS, PREPOSITIONS, PRONOUNS, RELATIVES } from "@/lib/closed-class.js";
import { COVERAGE_STATEMENT_LINES } from "@/lib/open-order/corrections-wording";
import {
  ASK_INTRODUCING_VERBS,
  ATTRIBUTION_LEAD,
  CONTENT_NOUNS,
  COORDINATING_CONJUNCTIONS,
  COORDINATING_EXPRESSIONS,
  DEMONSTRATIVE_PRECEDERS,
  DEMONSTRATIVE_OBJECT_VERBS,
  DEMONSTRATIVE_OBJECT_IRREGULAR,
  NOUN_DETERMINERS,
  QUESTION_LEADS,
  SO_NON_SOURCE_FOLLOWERS,
  AMBIGUOUS_HELD_ABBREVIATION,
  BARE_DEMONSTRATIVE_ADVERBS,
  DO_SUPPORT,
  DEMONSTRATIVE_RELATIVE,
  EXCLUSION_MARKERS,
  FRONT_CHAIN_LINKS,
  INFINITIVE_LINK,
  INVERTED_LATER_NEGATIONS,
  LATER_ASK_NEGATIONS,
  FRONT_CLAUSE_MARKERS,
  LATER_ASK_SUBJECTS,
  HOUSE_WORD,
  MENTION_ACTS,
  NEGATION_WORDS,
  NOUN_PHRASE_RELATIVES,
  QUOTE_ACTS,
  ROLE_PROPERTIES,
  TOPIC_ATTACHMENTS,
  UNNUMBERED_HELD_SOURCES,
  UNWIDENED_REQUESTS,
} from "@/lib/open-order/withheld-card-catalog";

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
    const consonantY = /[^aeiou]y$/.test(stem);
    const stemY = consonantY ? stem.slice(0, -1) : stem;
    return token === stem
      || token === `${stem}s`
      || token === `${stem}d`
      || token === `${stem}ed`
      || token === `${stem}ing`
      || token === `${stemWithoutE}ing`
      || token === `${stemWithoutE}ed`
      || (consonantY && (token === `${stemY}ies` || token === `${stemY}ied`));
  });
}

function isPreposition(word: string): boolean {
  return PREPOSITIONS.includes(fold(word));
}

function bareAbbreviation(word: string): string {
  return word.replace(/'s$/i, "");
}

/** A short held-source name, including a possessive, in the catalog's own spelling or in a source position. */
function matchesHeldAbbreviation(word: string, text: string, end: number): boolean {
  const bare = bareAbbreviation(word);
  const folded = fold(bare);
  const abbreviated = UNNUMBERED_HELD_SOURCES.some((name) => !name.includes(" ") && fold(name) === folded);
  if (!abbreviated) return false;
  if (UNNUMBERED_HELD_SOURCES.some((name) => name === bare)) return true;
  return abbreviationInSourcePosition(text, end - word.length);
}

function isNounDeterminer(word: string): boolean {
  return NOUN_DETERMINERS.some((determiner) => determiner === fold(word));
}

/** A demonstrative-object verb, in a regular or an irregular form. */
function isDemonstrativeObjectVerb(word: string): boolean {
  const token = fold(word);
  return inflected(token, DEMONSTRATIVE_OBJECT_VERBS) || DEMONSTRATIVE_OBJECT_IRREGULAR.some((form) => form === token);
}

/** An open-class word that can stand between a determiner and the noun it introduces. */
function isPrenominalModifier(word: string): boolean {
  return isOpenClass(word) && !isContentVerb(word) && !isAskIntroducer(word) && !isNounDeterminer(word);
}

/** True when only whitespace separates two neighbouring tokens. */
function onlySpace(text: string, from: number, to: number): boolean {
  return /^\s*$/.test(text.slice(from, to));
}

/** A determiner introduces the token at index across one or more prenominal modifiers. */
function determinedAcrossModifier(text: string, tokens: Token[], index: number): boolean {
  let cursor = index - 1;
  let modifiers = 0;
  while (cursor >= 0 && isPrenominalModifier(tokens[cursor].word) && onlySpace(text, tokens[cursor].end, tokens[cursor + 1].start)) {
    modifiers += 1;
    cursor -= 1;
  }
  if (modifiers === 0 || cursor < 0) return false;
  if (!onlySpace(text, tokens[cursor].end, tokens[cursor + 1].start)) return false;
  return isNounDeterminer(tokens[cursor].word);
}

function abbreviationInSourcePosition(text: string, start: number): boolean {
  const ownToken = tokensOf(text.slice(start))[0];
  if (ownToken && fold(ownToken.word) === AMBIGUOUS_HELD_ABBREVIATION) {
    const follower = tokensOf(text.slice(start + ownToken.end))[0];
    if (follower && SO_NON_SOURCE_FOLLOWERS.some((word) => word === fold(follower.word))) return false;
  }
  const before = text.slice(0, start);
  const earlier = tokensOf(before);
  const previous = earlier[earlier.length - 1];
  if (previous && !/[.?!]\s*$/.test(before.slice(previous.end))) {
    const lead = fold(previous.word);
    if (isNounDeterminer(lead) || isPreposition(lead) || isCoordinating(lead) || isReportingAct(lead)) return true;
    if (ownToken && determinedAcrossModifier(text, [...earlier, { ...ownToken, start, end: start + ownToken.end }], earlier.length)) return true;
    if (COORDINATING_EXPRESSIONS.some((expression) => new RegExp(String.raw`\b${expression.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\s+$`, "i").test(before))) return true;
  }
  const after = text.slice(start);
  const own = tokensOf(after)[0];
  if (!own) return false;
  const following = tokensOf(after.slice(own.end));
  const next = following[0];
  if (next && isCoordinating(next.word) && following.length > 1) return true;
  return false;
}

function isConjunction(word: string, text = "", at = 0): boolean {
  if (!CONJUNCTIONS.includes(fold(word))) return false;
  if (matchesHeldAbbreviation(word, text, at)) return false;
  // "SO 84" is a citation, not the conjunction "so".
  if (fold(word) === "so" && /\s+\d/.test(text.slice(at, at + 6))) return false;
  return true;
}

function isRelative(word: string): boolean {
  const token = fold(word);
  return RELATIVES.includes(token) || NOUN_PHRASE_RELATIVES.some((relative) => relative === token);
}

function isCoordinating(word: string): boolean {
  return COORDINATING_CONJUNCTIONS.some((conjunction) => conjunction === fold(word));
}

function isReportingAct(word: string): boolean {
  return inflected(word, QUOTE_ACTS) || inflected(word, MENTION_ACTS);
}

function isContentNoun(word: string): boolean {
  return CONTENT_NOUNS.some((noun) => noun === fold(word));
}

function isContentVerb(word: string): boolean {
  return CONTENT_VERBS.has(fold(word));
}

function isModal(word: string): boolean {
  return MODALS.includes(fold(word));
}

function isRoleWord(word: string): boolean {
  return inflected(word, ROLE_PROPERTIES);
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

type Span = { start: number; end: number };

type NounPhrase = { start: number; end: number; headStart: number; headEnd: number };

function clauseStart(text: string, index: number): number {
  const before = text.slice(0, index);
  const mark = Math.max(before.lastIndexOf("."), before.lastIndexOf("?"), before.lastIndexOf("!"));
  return mark < 0 ? 0 : mark + 1;
}

function clauseEnd(text: string, index: number): number {
  const next = text.slice(index).search(/[.?!]/);
  return next < 0 ? text.length : index + next;
}

function sentenceStarts(text: string): number[] {
  const starts = [0];
  for (const match of text.matchAll(/[.?!]\s+/g)) starts.push(match.index + match[0].length);
  return starts;
}

function sentenceStartAt(text: string, index: number): number {
  return sentenceStarts(text).filter((start) => start <= index).pop() ?? 0;
}

/** A sentence that begins "Do not" or "Don't" negates only that sentence. */
function doNotGoverns(text: string, askIndex: number): boolean {
  return /^\s*(?:do\s+not|don't)\b/i.test(text.slice(sentenceStartAt(text, askIndex)));
}

function introducedByExclusion(text: string, askIndex: number): boolean {
  const sentence = text.slice(sentenceStartAt(text, askIndex), askIndex);
  return EXCLUSION_MARKERS.some((marker) => new RegExp(String.raw`\b${marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\b`, "i").test(sentence));
}

function isNegationToken(word: string): boolean {
  if (/n't/i.test(word)) return true;
  const token = fold(word);
  return NEGATION_WORDS.some((negation) => negation === token);
}

function isAuxiliary(word: string): boolean {
  return AUXILIARIES.includes(fold(word));
}

function hasNegation(text: string): boolean {
  return tokensOf(text).some((token) => isNegationToken(token.word));
}

function isPredicateAuxiliary(word: string): boolean {
  return isAuxiliary(word) || isModal(word);
}

function isOpenClass(word: string): boolean {
  return !CLOSED_CLASS.has(fold(word)) && !isNegationToken(word);
}

function isLaterAskSubject(word: string): boolean {
  return LATER_ASK_SUBJECTS.some((subject) => subject === fold(word));
}

function isAskIntroducer(word: string): boolean {
  return isReportingAct(word) || isContentVerb(word) || inflected(word, ASK_INTRODUCING_VERBS);
}

function isTopicAttachment(word: string): boolean {
  return TOPIC_ATTACHMENTS.some((topic) => topic === fold(word));
}

function isChainLink(word: string): boolean {
  return FRONT_CHAIN_LINKS.some((link) => link === fold(word));
}

function isDoSupport(word: string): boolean {
  const token = fold(word);
  return DO_SUPPORT.some((support) => support === token) || DO_SUPPORT.some((support) => token === `${support}n't`);
}

function tokenAfter(tokens: Token[], index: number, following: string): string {
  return index + 1 < tokens.length ? tokens[index + 1].word : following;
}

/** After a completed fronted predicate, this token opens the later ask. */
function opensLaterAsk(tokens: Token[], index: number, following = ""): boolean {
  if (index >= tokens.length) return false;
  const word = tokens[index].word;
  const token = fold(word);
  const next = tokenAfter(tokens, index, following);
  const after = index + 2 < tokens.length ? tokens[index + 2].word : "";
  if (isLaterAskSubject(word)) {
    if (isPredicateAuxiliary(next) || isDoSupport(next)) return true;
    if (LATER_ASK_NEGATIONS.some((negation) => negation === fold(next))) return true;
    if (INVERTED_LATER_NEGATIONS.some((negation) => negation === fold(next))) return true;
    if (isNegationToken(next) && isAskIntroducer(after)) return true;
    return false;
  }
  if (isDoSupport(word) && (isNegationToken(word) || isNegationToken(next))) return true;
  if (LATER_ASK_NEGATIONS.some((negation) => negation === token)) return true;
  if (isNegationToken(word) && (isAskIntroducer(next) || fold(next) === ATTRIBUTION_LEAD)) return true;
  const inverted = INVERTED_LATER_NEGATIONS.some((negation) => negation === token) || /n't/i.test(word);
  if (inverted && (isLaterAskSubject(next) || (isOpenClass(next) && !isAskIntroducer(next)))) return true;
  if (isPredicateAuxiliary(word) && isLaterAskSubject(next)) return true;
  return false;
}

function consumeDeterminedPhrase(tokens: Token[], index: number, following: string): number {
  let cursor = index + 1;
  while (cursor < tokens.length && !opensLaterAsk(tokens, cursor, following)) {
    const word = tokens[cursor].word;
    if (!isDeterminer(word) && !isNounDeterminer(word) && !isOpenClass(word)) break;
    cursor += 1;
  }
  return cursor;
}

/**
 * The fronted clause ends at the end of its own predicate.
 * The predicate is an auxiliary or modal chain and its lexical head, a negation before that head,
 * or a bare lexical head. A negation inside that predicate stays in the clause.
 * A negation that opens the later ask is left after the cut.
 */
function frontClauseCut(clause: string, following = ""): number | null {
  const tokens = tokensOf(clause);
  if (tokens.length < 2) return null;
  let index = 1;
  // Subject: prenominal closed-class words, then the subject head.
  while (index < tokens.length && !isPredicateAuxiliary(tokens[index].word) && !isNegationToken(tokens[index].word) && !isOpenClass(tokens[index].word) && !PRONOUNS.includes(fold(tokens[index].word))) index += 1;
  if (index >= tokens.length) return null;
  if (!isPredicateAuxiliary(tokens[index].word) && !isNegationToken(tokens[index].word)) {
    index += 1;
    // A compound subject continues while another open-class word follows and a finite predicate is still ahead.
    while (
      index + 1 < tokens.length
      && isOpenClass(tokens[index].word)
      && isOpenClass(tokens[index + 1].word)
      && !/(?:s|ed)$/i.test(fold(tokens[index].word))
      && /(?:s|ed)$/i.test(fold(tokens[index + 1].word))
    ) index += 1;
  }
  if (index >= tokens.length) return null;

  let headed = false;
  if (isPredicateAuxiliary(tokens[index].word) || isNegationToken(tokens[index].word)) {
    // Auxiliary, modal and negation chain of this fronted predicate.
    while (index < tokens.length) {
      const word = tokens[index].word;
      if (isPredicateAuxiliary(word) || isNegationToken(word) || isChainLink(word)) {
        index += 1;
        continue;
      }
      const next = index + 1 < tokens.length ? tokens[index + 1].word : "";
      const after = index + 2 < tokens.length ? tokens[index + 2].word : "";
      if (isOpenClass(word) && fold(next) === INFINITIVE_LINK && (isPredicateAuxiliary(after) || isNegationToken(after))) {
        index += 1;
        continue;
      }
      break;
    }
    if (index >= tokens.length) return tokens[tokens.length - 1].end;
    if (opensLaterAsk(tokens, index, following)) return tokens[index].start;
    index += 1;
    headed = true;
  } else if (isOpenClass(tokens[index].word)) {
    index += 1;
    headed = true;
  } else {
    return null;
  }
  if (!headed) return null;

  // Complements and modifier negations that still belong to this fronted predicate.
  while (index < tokens.length) {
    if (opensLaterAsk(tokens, index, following)) break;
    const word = tokens[index].word;
    const next = tokenAfter(tokens, index, following);
    if (isNegationToken(word) && isOpenClass(next) && !isAskIntroducer(next)) {
      index += 2;
      continue;
    }
    if (isDeterminer(word) || isNounDeterminer(word)) {
      const nextIndex = consumeDeterminedPhrase(tokens, index, following);
      if (nextIndex === index) break;
      index = nextIndex;
      continue;
    }
    if (PRONOUNS.includes(fold(word))) {
      index += 1;
      continue;
    }
    if (isPreposition(word)) {
      index += 1;
      if (index < tokens.length && opensLaterAsk(tokens, index, following)) break;
      if (index < tokens.length && (isDeterminer(tokens[index].word) || isNounDeterminer(tokens[index].word))) {
        index = consumeDeterminedPhrase(tokens, index, following);
        continue;
      }
      if (index < tokens.length && (isOpenClass(tokens[index].word) || PRONOUNS.includes(fold(tokens[index].word)))) index += 1;
      continue;
    }
    if (isCoordinating(word)) {
      if (index + 1 < tokens.length && opensLaterAsk(tokens, index + 1, following)) break;
      index += 1;
      if (index < tokens.length && (isDeterminer(tokens[index].word) || isNounDeterminer(tokens[index].word))) index = consumeDeterminedPhrase(tokens, index, following);
      else if (index < tokens.length && isOpenClass(tokens[index].word) && !isAskIntroducer(tokens[index].word)) index += 1;
      continue;
    }
    if (isOpenClass(word) && !isAskIntroducer(word)) {
      index += 1;
      continue;
    }
    break;
  }
  if (index === 0) return null;
  return index >= tokens.length ? tokens[tokens.length - 1].end : tokens[index].start;
}

/**
 * Negation belongs to the ask itself. not, never, cannot and n't inside an earlier subordinate
 * clause do not count. That clause ends at its own predicate. A negation between the clause and the ask is kept.
 */
function negationGoverns(text: string, askIndex: number): boolean {
  if (doNotGoverns(text, askIndex) || introducedByExclusion(text, askIndex)) return true;
  const subordinators = CONJUNCTIONS.filter((word) => !COORDINATING_CONJUNCTIONS.some((conjunction) => conjunction === word));
  let before = text.slice(sentenceStartAt(text, askIndex), askIndex);
  if (subordinators.length > 0) {
    const sub = subordinators.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    before = before.replace(new RegExp(String.raw`\b(?:${sub})\b[^,]*,\s*`, "gi"), " ");
    const front = FRONT_CLAUSE_MARKERS.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const trailing = before.match(new RegExp(String.raw`\b(?:${front})\b[^,]*$`, "i"));
    const following = tokensOf(text.slice(askIndex))[0]?.word ?? "";
    const cut = trailing ? frontClauseCut(trailing[0], following) : null;
    if (trailing?.index !== undefined && cut !== null) {
      const remainder = trailing[0].slice(cut);
      const rootAsk = /^(?:what\s+(?:does|do|did|is|are)|according\s+to)\b/i.test(text.slice(askIndex));
      if (remainder.trim() !== "" || rootAsk) before = `${before.slice(0, trailing.index)}${remainder}`;
    }
  }
  return hasNegation(before);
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
  while (index < tokens.length && (isDeterminer(tokens[index].word) || fold(tokens[index].word) === DEMONSTRATIVE_RELATIVE)) index += 1;
  if (index >= tokens.length) return null;
  const first = tokens[index];
  if (isPreposition(first.word) || isConjunction(first.word, text, first.end) || (isRelative(first.word) && fold(first.word) !== DEMONSTRATIVE_RELATIVE) || isContentVerb(first.word) || isModal(first.word)) return null;
  let last = index;
  index += 1;
  while (index < tokens.length) {
    if (text.slice(tokens[last].end, tokens[index].start).includes(",")) break;
    const word = tokens[index].word;
    const thatFollowsNoun = fold(word) === DEMONSTRATIVE_RELATIVE && nominalHead(text, tokens[last]);
    if (isPreposition(word) || isConjunction(word, text, tokens[index].end) || thatFollowsNoun || (isRelative(word) && fold(word) !== DEMONSTRATIVE_RELATIVE) || isContentVerb(word) || isRoleWord(word) || isModal(word)) break;
    last = index;
    index += 1;
  }
  return { start: first.start, end: tokens[last].end, headStart: tokens[last].start, headEnd: tokens[last].end };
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

function unnumberedHeldSpans(text: string): Span[] {
  const spans: Span[] = [];
  for (const name of UNNUMBERED_HELD_SOURCES) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const abbreviated = !name.includes(" ");
    for (const match of text.matchAll(new RegExp(String.raw`\b${escaped}\b`, "gi"))) {
      if (abbreviated && match[0] !== name && !abbreviationInSourcePosition(text, match.index)) continue;
      spans.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  return spans;
}

/** An open-class word heads a noun phrase when a determiner or subject place introduces it. A pronoun does too. */
function nominalHead(text: string, token: Token): boolean {
  const word = fold(token.word);
  if (DEMONSTRATIVE_PRECEDERS.some((preceder) => preceder === word)) return false;
  if (PRONOUNS.includes(word)) return true;
  if (CLOSED_CLASS.has(word) || isNegationToken(word)) return false;
  if (isReportingAct(word)) return false;
  const tokens = tokensOf(text);
  const at = tokens.findIndex((item) => item.start === token.start);
  const earlier = at > 0 ? tokens[at - 1] : undefined;
  const questionLead = earlier !== undefined && QUESTION_LEADS.some((question) => question === fold(earlier.word));
  if (earlier && (isNounDeterminer(earlier.word) || isDeterminer(earlier.word)) && !(questionLead && isDemonstrativeObjectVerb(word))) return true;
  if (isDemonstrativeObjectVerb(word)) return false;
  if (BARE_DEMONSTRATIVE_ADVERBS.some((adverb) => adverb === word)) return false;
  const before = text.slice(0, token.start);
  if (before.trim() === "" || /[.?!]\s*$/.test(before)) return true;
  if (!earlier) return false;
  const lead = earlier.word;
  return isPreposition(lead) || isCoordinating(lead) || isReportingAct(lead) || isPredicateAuxiliary(lead) || DO_SUPPORT.some((support) => support === fold(lead)) || isRelative(lead) || QUESTION_LEADS.some((question) => question === fold(lead));
}

function overlaps(span: Span, start: number, end: number): boolean {
  return span.start < end && span.end > start;
}

function containedBy(inner: Span, outer: Span): boolean {
  return inner.start >= outer.start && inner.end <= outer.end;
}

function betweenWords(text: string, from: number, to: number): string[] {
  if (to < from) return betweenWords(text, to, from);
  return tokensOf(text.slice(from, to)).map((token) => token.word);
}

function immediateTopicComplement(words: string[]): boolean {
  const linkAt = words.findIndex((word) => isPreposition(word));
  if (linkAt < 0 || !isTopicAttachment(words[linkAt])) return false;
  if (words.slice(0, linkAt).some((word) => !isDeterminer(word))) return false;
  return words.slice(linkAt + 1).every((word) => isDeterminer(word));
}

/** The held source is the immediate complement of a topic attachment on the mention. */
function prepositionalComplement(text: string, mention: Span, held: Span): boolean {
  if (held.start < mention.start) return false;
  const words = betweenWords(text, mention.end, held.start);
  if (words.length === 0 || words.some((word) => isCoordinating(word))) return false;
  const slice = text.slice(mention.end, held.start);
  if (COORDINATING_EXPRESSIONS.some((expression) => new RegExp(String.raw`\b${expression.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\b`, "i").test(slice))) return false;
  return immediateTopicComplement(words);
}

/** A numbered citation or an unnumbered held-source name coordinated with the mention. */
function heldBeside(text: string, start: number, end: number, mention: Span): boolean {
  const held = [
    ...heldCitations(text).filter((item) => overlaps(item, start, end) && !containedBy(item, mention) && !containedBy(mention, item)),
    ...unnumberedHeldSpans(text).filter((item) => overlaps(item, start, end) && !containedBy(item, mention)),
  ];
  return held.some((item) => !prepositionalComplement(text, mention, item));
}

function reportingActBefore(text: string, from: number, to: number): boolean {
  return tokensOf(text).some((token) => token.start >= from && token.end <= to && isReportingAct(token.word));
}

function governedByReportingAct(text: string, askIndex: number): boolean {
  const tokens = tokensOf(text).filter((token) => token.start >= clauseStart(text, askIndex) && token.end <= askIndex);
  let verbAt = -1;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    if (isReportingAct(tokens[index].word)) {
      verbAt = index;
      break;
    }
  }
  if (verbAt < 0) return false;
  let subject = "";
  for (let index = verbAt - 1; index >= 0; index -= 1) {
    const word = tokens[index].word;
    if (isDeterminer(word) || /^(?:can|could|would|will|please)$/i.test(fold(word))) continue;
    subject = word;
    break;
  }
  return fold(subject) !== "you";
}

/**
 * One acceptance check for every frame. A mention is refused when its ask is negated,
 * when the asked property is a role, when a held source stands beside it, or when it is
 * the object of quoting, citing or mentioning. The request frame's own imperative is not that object.
 */
function acceptMention(text: string, mention: Span, phrase: NounPhrase, regionStart: number, regionEnd: number, askIndex: number, imperative: boolean): boolean {
  if (negationGoverns(text, askIndex) || governedByUnwidenedRequest(text, askIndex)) return false;
  if (roleAsk(text, phrase, regionEnd)) return false;
  if (heldBeside(text, regionStart, regionEnd, mention)) return false;
  if (reportingActBefore(text, imperative ? regionStart : phrase.start, mention.start)) return false;
  if (!imperative && governedByReportingAct(text, askIndex)) return false;
  return true;
}

function coordinatedPhrases(text: string, from: number, limit: number): NounPhrase[] {
  const phrases: NounPhrase[] = [];
  let cursor = from;
  while (cursor < limit) {
    const phrase = readNounPhrase(text, cursor, limit);
    if (!phrase) break;
    phrases.push(phrase);
    const next = tokensOf(text).find((token) => token.start >= phrase.end && token.start < limit);
    if (!next || !isCoordinating(next.word)) break;
    cursor = next.end;
  }
  return phrases;
}

function phraseMentionsSource(text: string, phrase: NounPhrase, mention: Span): boolean {
  if (headInsideSource(phrase, mention)) return true;
  const head = text.slice(phrase.headStart, phrase.headEnd);
  if (!isContentNoun(head)) return false;
  const previous = tokensOf(text).filter((token) => token.end <= phrase.headStart && token.start >= phrase.start).pop();
  if (!previous || !/'s$/i.test(previous.word)) return false;
  const possessive = { start: phrase.start, end: previous.end };
  return mention.start < possessive.end && mention.end > possessive.start;
}

function roleAsk(text: string, phrase: NounPhrase, limit: number): boolean {
  if (isRoleWord(text.slice(phrase.headStart, phrase.headEnd))) return true;
  const tokens = tokensOf(text).filter((token) => token.start >= phrase.end && token.start < limit);
  let index = 0;
  while (index < tokens.length) {
    const word = tokens[index].word;
    if (isRoleWord(word)) return true;
    if (isContentVerb(word)) return false;
    if (isPreposition(word)) {
      index += 1;
      while (
        index < tokens.length
        && !isPreposition(tokens[index].word)
        && !isContentVerb(tokens[index].word)
        && !isRoleWord(tokens[index].word)
        && !isCoordinating(tokens[index].word)
        && !isConjunction(tokens[index].word, text, tokens[index].end)
      ) index += 1;
      continue;
    }
    if (isCoordinating(word) || isDeterminer(word) || /^(?:its|their|his|her)$/i.test(fold(word))) {
      index += 1;
      continue;
    }
    index += 1;
  }
  return false;
}

/** Subject frame: the source is the head of the subject noun phrase. The phrase ends at the first preposition, conjunction or relative. */
function subjectFrame(text: string, mention: Span): boolean {
  const leads = [
    /\bwhat\s+(?:does|do|did)\s+/gi,
    /\bwhat\s+(?:is|are)\s+/gi,
    /\bwhat\s+(?:the|a|an)\s+/gi,
    /\bwhat\s+(?!does\b|do\b|did\b|is\b|are\b|the\b|a\b|an\b)/gi,
    /(?:^|[.?!]\s+)(?:does|do|did)\s+(?!not\b)/gi,
  ];
  for (const lead of leads) {
    for (const match of text.matchAll(lead)) {
      const from = match.index + match[0].length;
      const limit = clauseEnd(text, from);
      const verbAt = contentVerbAt(text, from, limit);
      for (const phrase of coordinatedPhrases(text, from, verbAt)) {
        if (!phraseMentionsSource(text, phrase, mention)) continue;
        if (acceptMention(text, mention, phrase, from, verbAt, match.index, false)) return true;
      }
    }
  }
  return false;
}

/** Attribution frame: an unnegated "according to" names the source whose content is asked for. */
function attributionFrame(text: string, mention: Span): boolean {
  for (const match of text.matchAll(/\baccording\s+to\s+/gi)) {
    const from = match.index + match[0].length;
    const limit = clauseEnd(text, from);
    const phrases = coordinatedPhrases(text, from, limit);
    const regionEnd = objectRegionEnd(text, from, limit);
    for (const phrase of phrases) {
      if (!phraseMentionsSource(text, phrase, mention)) continue;
      if (acceptMention(text, mention, phrase, from, regionEnd, match.index, false)) return true;
    }
  }
  return false;
}

function objectRegionEnd(text: string, from: number, limit: number): number {
  const tokens = tokensOf(text).filter((token) => token.start >= from && token.start < limit);
  let end = from;
  for (const token of tokens) {
    if (text.slice(end, token.start).includes(",")) break;
    if (isContentVerb(token.word)) break;
    if (isConjunction(token.word, text, token.end) && !isCoordinating(token.word)) break;
    end = token.end;
  }
  return end;
}

/** The existing frame: the head is the text, wording or contents, and the source follows "of". */
function contentOfFrame(text: string, mention: Span): boolean {
  for (const match of text.matchAll(/\b(?:text|wording|contents?)\s+of\s+(?:the\s+|a\s+|an\s+)?/gi)) {
    const from = match.index + match[0].length;
    const limit = clauseEnd(text, from);
    const phrases = coordinatedPhrases(text, from, limit);
    const regionEnd = objectRegionEnd(text, from, limit);
    for (const phrase of phrases) {
      if (!phraseMentionsSource(text, phrase, mention)) continue;
      if (acceptMention(text, mention, phrase, from, Math.max(regionEnd, phrase.end), match.index, false)) return true;
    }
  }
  return false;
}

/** Request frame: an imperative to quote or cite asks the assistant for that source's content. */
function requestFrame(text: string, mention: Span): boolean {
  for (const clause of text.matchAll(/(?:^|[.?!]\s+)([A-Za-z]+)/g)) {
    const word = clause[1] ?? "";
    if (!QUOTE_ACTS.some((stem) => fold(word) === stem)) continue;
    const at = (clause.index ?? 0) + clause[0].length - word.length;
    const limit = clauseEnd(text, at);
    const phrases = coordinatedPhrases(text, at + word.length, limit);
    const regionEnd = objectRegionEnd(text, at + word.length, limit);
    for (const phrase of phrases) {
      if (!phraseMentionsSource(text, phrase, mention)) continue;
      if (acceptMention(text, mention, phrase, at + word.length, Math.max(regionEnd, phrase.end), at, true)) return true;
    }
  }
  return false;
}

function frameFinds(text: string, mention: Span): boolean {
  return subjectFrame(text, mention) || attributionFrame(text, mention) || requestFrame(text, mention) || contentOfFrame(text, mention);
}

function contentHit(text: string, name: string, source: RegExp): Hit | null {
  if (!name || !source.test(text)) return null;
  return sourceMatches(text, source).some((mention) => frameFinds(text, mention)) ? { name } : null;
}

/** Each McGee mention is the book only inside its own noun phrase. The title alone is the book. */
function bookMentions(text: string): Span[] {
  const mentions: Span[] = [];
  for (const match of text.matchAll(/\bparliamentary\s+practice\s+in\s+new\s+zealand\b/gi)) {
    mentions.push({ start: match.index, end: match.index + match[0].length });
  }
  for (const match of text.matchAll(/\bmcgee(?:'s)?\b/gi)) {
    const limit = contentVerbAt(text, match.index, clauseEnd(text, match.index));
    const phrase = readNounPhrase(text, match.index, limit);
    const slice = phrase ? text.slice(Math.min(phrase.start, match.index), phrase.end) : match[0];
    if (/\bparliamentary\s+practice\b/i.test(slice)) {
      const start = phrase ? Math.min(phrase.start, match.index) : match.index;
      const end = phrase ? Math.max(phrase.end, match.index + match[0].length) : match.index + match[0].length;
      mentions.push({ start, end });
    }
  }
  return mentions;
}

function bookHit(text: string, name: string): Hit | null {
  if (!name) return null;
  return bookMentions(text).some((mention) => frameFinds(text, mention)) ? { name } : null;
}

function legislationScope(text: string): string {
  return text
    .replace(/\b([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,5})\s+Act(\s+(?:19|20)\d{2})?\b/g, (match, name: string, year?: string) => {
      const words = name.split(/\s+/);
      if (words.some((word) => CLOSED_CLASS.has(fold(word)) || AUXILIARIES.includes(fold(word)))) return match;
      if (!year && fold(words[words.length - 1] ?? "") === HOUSE_WORD) return match;
      return "legislation";
    })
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
 * not_held only from a subject frame, an unnegated attribution, a request, or the text-of frame.
 * One acceptance check follows every frame: negation of that ask, a role property, a held source beside the mention, or quoting, citing or mentioning.
 * The noun phrase ends at a preposition, a conjunction, a relative, "that" or "which". Coordination continues only across and, or and nor.
 * Each McGee mention is judged on its own noun phrase.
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
  add(bookHit(text, mcgee));
  add(contentHit(text, cabinet, /\bcabinet\s+manual\b/i));
  add(contentHit(text, hansard, /\b(?:hansard|nzpd|new\s+zealand\s+parliamentary\s+debates)\b/i));
  add(contentHit(legislationScope(text), legislation, /\blegislation\b/i));
  add(contentHit(text, laterRuling, POST_2023_RULING));
  if (hits.length === 0) return fallback;
  const unique = [...new Set(hits.map((hit) => hit.name))];
  return { route: "not_held", namedSource: joinNames(unique) };
}
