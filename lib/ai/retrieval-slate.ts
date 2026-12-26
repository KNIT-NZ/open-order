import { askedTokens } from "@/lib/ai/ask";
import { provisionsFor, verbLemma } from "@/lib/ai/act-identity";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";
import { inventoryTermRejected, recordedDependencyTokens } from "@/lib/ai/structured-authority";
import { CLOSED_CLASS, PREPOSITIONS } from "@/lib/closed-class.js";

const PREPOSITION = new Set<string>(PREPOSITIONS);
import { foldPlural } from "@/lib/plural-fold.js";

const ACT_TERMS = new Map((inventoryData as Array<{ act_id: string; terms: string[] }>).map((entry) => [entry.act_id, entry.terms]));

/**
 * Default off. Active only when OPEN_ORDER_RETRIEVAL_SLATE is exactly "1".
 *
 * The discovery slate is the existing dossier, at most 32 units. This carry is
 * smaller: at most RETRIEVAL_SLATE_BOUND units the v5.17 selector did not admit
 * are placed in the pack. A unit the selector marked grantee-scope ineligible
 * is taken first, so the bound includes that mark. The rest of the slate is
 * not copied into the served answer.
 */
export const RETRIEVAL_SLATE_ENV = "OPEN_ORDER_RETRIEVAL_SLATE";

/** Units carried past the selector. Two, against a discovery slate of 32. */
export const RETRIEVAL_SLATE_BOUND = 2;

export function retrievalSlateEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[RETRIEVAL_SLATE_ENV] === "1";
}

export type RetrievalSlateUnit = {
  sectionId: string;
  citationLabel: string;
  documentCorpus: string;
  sectionContent?: string | null;
};

/**
 * At most `bound` units the selector did not admit.
 * Grantee-scope units come first. Already-admitted units are not repeated.
 * A unit with no body, or from another corpus, is not carried.
 */
export function carryRetrievalSlate<T extends RetrievalSlateUnit>(input: {
  admittedIds: ReadonlySet<string>;
  slate: readonly T[];
  granteeScope: readonly T[];
  bound?: number;
}): T[] {
  const bound = input.bound ?? RETRIEVAL_SLATE_BOUND;
  const carried: T[] = [];
  const seen = new Set<string>();
  const take = (unit: T | undefined) => {
    if (!unit || carried.length >= bound) return;
    const id = unit.sectionId;
    if (!id || seen.has(id) || input.admittedIds.has(id)) return;
    if (String(unit.sectionContent ?? "").trim().length === 0) return;
    if (unit.documentCorpus !== "standing_orders" && unit.documentCorpus !== "speakers_rulings") return;
    seen.add(id);
    carried.push(unit);
  };
  for (const unit of input.granteeScope) take(unit);
  for (const unit of input.slate) take(unit);
  return carried;
}

/** Content words. An ordinary plural is folded before the act reader's inflection. */
export function contentLemmas(text: string): string[] {
  const out: string[] = [];
  for (const raw of String(text ?? "").toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/)) {
    if (raw.length < 3 || CLOSED_CLASS.has(raw)) continue;
    const lemma = verbLemma(foldPlural(raw));
    if (lemma.length >= 3 && !CLOSED_CLASS.has(lemma)) out.push(lemma);
  }
  return out;
}

/** Heading words appear in this order. They need not be contiguous. */
function wordsInOrder(have: readonly string[], need: readonly string[]): boolean {
  let cursor = 0;
  for (const word of have) {
    if (word === need[cursor]) cursor += 1;
    if (cursor === need.length) return true;
  }
  return need.length === 0 ? false : cursor === need.length;
}

function phraseLemmas(tokens: ClauseToken[], head: number): string[] {
  const ids = new Set<number>([head]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const token of tokens) {
      if (ids.has(token.i) || !ids.has(token.head)) continue;
      if (token.dep === "compound" || token.dep === "amod" || token.dep === "prep" || token.dep === "pobj" || token.dep === "pcomp") {
        ids.add(token.i);
        grew = true;
      }
    }
  }
  return contentLemmas(tokens.filter((token) => ids.has(token.i)).map((token) => token.lemma).join(" "));
}

/** A prepositional phrase that opens the sentence, before the question clause, is a circumstance. */
function frontedLimit(tokens: ClauseToken[]): number {
  const first = tokens[0];
  if (!first || first.dep !== "prep") return -1;
  const comma = tokens.find((token) => token.pos === "PUNCT" && token.i > first.i);
  return comma ? comma.i : -1;
}

/** Object of the preposition that introduces the topic, or the verb's object when there is none. */
function topicObject(tokens: ClauseToken[]): ClauseToken | null {
  const limit = frontedLimit(tokens);
  const root = tokens.find((token) => token.dep === "ROOT");
  const preps = tokens.filter((token) => token.dep === "prep" && token.i > limit);
  const main = new Set(tokens.filter((token) => root && token.head === root.i && (token.dep === "nsubj" || token.dep === "attr" || token.dep === "dobj" || token.dep === "obj")).map((token) => token.i));
  const prep = preps.find((token) => main.has(token.head)) ?? preps[0];
  if (prep) return tokens.find((token) => token.head === prep.i && (token.dep === "pobj" || token.dep === "pcomp")) ?? null;
  return tokens.find((token) => (token.dep === "dobj" || token.dep === "obj") && tokens.some((verb) => verb.i === token.head && verb.pos === "VERB")) ?? null;
}

/** Topic phrase from the words, skipping a circumstance that opens the sentence. */
function lexicalTopic(question: string): string[] | null {
  const words = (String(question ?? "").toLowerCase().match(/[a-z]+|,/g) ?? []) as string[];
  const comma = words.findIndex((word) => word === ",");
  const start = comma > 0 && PREPOSITION.has(words[0] ?? "") ? comma + 1 : 0;
  const clause = words.slice(start);
  const prepAt = clause.findIndex((word) => PREPOSITION.has(word));
  if (prepAt < 0) return null;
  const phrase = contentLemmas(clause.slice(prepAt + 1).join(" "));
  return phrase.length > 0 ? phrase : null;
}

/** The noun phrase the question asks about. */
function askedNounLemmas(question: string): string[] | null {
  const tokens = tokensFor(question);
  if (!tokens) return lexicalTopic(question);
  const object = topicObject(tokens);
  if (!object) return lexicalTopic(question);
  const phrase = phraseLemmas(tokens, object.i);
  return phrase.length > 0 ? phrase : lexicalTopic(question);
}

function headingWordsNamed(question: string, heading: string): boolean {
  const need = contentLemmas(heading);
  if (need.length === 0) return false;
  if (!wordsInOrder(contentLemmas(question), need)) return false;
  if (need.length === 1) {
    const phrase = askedNounLemmas(question);
    return Boolean(phrase && phrase.length === 1 && phrase[0] === need[0]);
  }
  return true;
}

export type SlateHeading = string | null | undefined | { heading?: string | null; kept?: boolean };

function keptHeading(other: SlateHeading): { text: string; kept: boolean } | null {
  if (other == null || typeof other === "string") return other == null ? null : { text: other, kept: true };
  return { text: other.heading ?? "", kept: other.kept !== false };
}

function containsWords(longer: readonly string[], need: readonly string[]): boolean {
  const pool = [...longer];
  for (const word of need) {
    const at = pool.indexOf(word);
    if (at < 0) return false;
    pool.splice(at, 1);
  }
  return true;
}

/** A longer heading is the intended one when it is named, or the question has one of its extra words. */
function longerIsIntended(question: string, heading: string, longer: readonly string[], shorter: readonly string[]): boolean {
  if (headingWordsNamed(question, heading)) return true;
  const have = new Set(contentLemmas(question));
  const inside = new Set(shorter);
  return longer.some((word) => !inside.has(word) && have.has(word));
}

/**
 * The question names a heading when every content word is present in the
 * heading's order. A one-word heading is named only when it is the whole asked
 * noun phrase. A longer kept heading that contains those words suppresses it.
 */
export function questionNamesHeading(
  question: string,
  heading: string | null | undefined,
  others: readonly SlateHeading[] = [],
): boolean {
  const text = heading ?? "";
  if (!headingWordsNamed(question, text)) return false;
  const need = contentLemmas(text);
  for (const other of others) {
    const candidate = keptHeading(other);
    if (!candidate?.kept) continue;
    const longer = contentLemmas(candidate.text);
    if (longer.length <= need.length) continue;
    if (!containsWords(longer, need)) continue;
    if (longerIsIntended(question, candidate.text, longer, need)) return false;
  }
  return true;
}

type ClauseToken = { i: number; lemma: string; pos: string; dep: string; head: number };

function lemmaOf(token: ClauseToken | undefined): string | undefined {
  return token ? contentLemmas(token.lemma)[0] : undefined;
}

/**
 * A verb with its own object, or a to-complement with that complement's object.
 * The outer verb paired with the complement's object is not a pair.
 */
function verbObjectPairs(tokens: ClauseToken[]): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const verb of tokens) {
    if (verb.pos !== "VERB") continue;
    const direct = tokens.find((token) => token.head === verb.i && (token.dep === "dobj" || token.dep === "obj" || token.dep === "attr"));
    const verbText = lemmaOf(verb);
    const directText = lemmaOf(direct);
    if (verbText && directText) pairs.push([verbText, directText]);
    const complement = tokens.find((token) => token.head === verb.i && token.dep === "xcomp" && token.pos === "VERB");
    const complementObject = complement
      ? tokens.find((token) => token.head === complement.i && (token.dep === "dobj" || token.dep === "obj" || token.dep === "attr"))
      : undefined;
    const complementText = lemmaOf(complement);
    const complementObjectText = lemmaOf(complementObject);
    if (complementText && complementObjectText) pairs.push([complementText, complementObjectText]);
  }
  return pairs;
}

/** The same pairs from the words, when no dependency tree is available. */
function lexicalPairs(question: string): Array<[string, string]> {
  const words = String(question ?? "").toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/).filter((word) => word.length > 0);
  const pairs: Array<[string, string]> = [];
  const contentAt = (index: number) => {
    for (let cursor = index; cursor < words.length; cursor += 1) {
      const lemma = contentLemmas(words[cursor])[0];
      if (lemma) return { lemma, index: cursor };
    }
    return null;
  };
  for (let index = 0; index < words.length; index += 1) {
    if (words[index] !== "to") continue;
    const complement = contentAt(index + 1);
    const object = complement ? contentAt(complement.index + 1) : null;
    if (complement && object) pairs.push([complement.lemma, object.lemma]);
  }
  for (let index = 0; index < words.length; index += 1) {
    if (words[index + 1] === "to" || words[index - 1] === "to") continue;
    const lemma = contentLemmas(words[index])[0];
    if (!lemma || lemma === words[index]) continue;
    const object = contentAt(index + 1);
    if (object) pairs.push([lemma, object.lemma]);
  }
  return pairs;
}

const tokenCache = new Map<string, ClauseToken[]>();

function tokensFor(question: string): ClauseToken[] | null {
  if (tokenCache.has(question)) return tokenCache.get(question) ?? null;
  const recorded = recordedDependencyTokens(question);
  const tokens = recorded ?? askedTokens(question);
  if (tokens) tokenCache.set(question, tokens);
  return tokens;
}

function decidesText(value: string | readonly string[] | undefined): string {
  if (Array.isArray(value)) return value.join(" ");
  return String(value ?? "");
}

function termConfirms(question: string, rows: ReturnType<typeof provisionsFor>): boolean {
  const have = contentLemmas(question);
  return rows.some((row) => (ACT_TERMS.get(row.act_id) ?? []).some((term) => {
    const need = contentLemmas(term);
    if (need.length < 2 || !wordsInOrder(have, need)) return false;
    return !inventoryTermRejected(question, row.act_id, term);
  }));
}

function decisionHasPair(rows: ReturnType<typeof provisionsFor>, pairs: Array<[string, string]>): boolean {
  return rows.some((row) => {
    const decision = new Set(contentLemmas(decidesText(row.decides)));
    return pairs.some(([verb, object]) => decision.has(verb) && decision.has(object));
  });
}

/**
 * The unit stores the asked act when a stored inventory term is in the question
 * in the term's order, or a stored decision contains the asked verb and object.
 * A to-complement is confirmed by the complement verb and its object.
 */
export function unitStoresAskedAct(unit: { sectionId?: string; sectionKey?: string; citationLabel?: string }, question: string): boolean {
  const rows = provisionsFor(unit);
  if (rows.length === 0) return false;
  if (termConfirms(question, rows)) return true;
  const tokens = tokensFor(question);
  const pairs = tokens ? verbObjectPairs(tokens) : lexicalPairs(question);
  return decisionHasPair(rows, pairs);
}

/**
 * Keep for one pack unit when the slate selector is on.
 * An empty planner act is not attestation. A unit stays when the 399c1299 check
 * already keeps it, or when the question names its heading, or when the stored
 * authority stores it for the act the dependency reader identified.
 * Unconfirmed attestation does not keep a unit those signals do not confirm.
 */
export function slateKeepsUnit(input: {
  baselineStays: boolean;
  actIdentified: boolean;
  attestation: "clean" | "unconfirmed";
  headingNamed: boolean;
  actStored: boolean;
}): boolean {
  if (input.baselineStays) return true;
  const confirmed = input.headingNamed || input.actStored;
  if (!input.actIdentified || input.attestation !== "clean") return confirmed;
  return confirmed;
}

export type SlateHandUnit = {
  sectionId: string;
  citationLabel: string;
  heading?: string | null;
  documentCorpus?: string;
  path?: readonly string[];
};

function normalHeading(value: string | null | undefined): string {
  return String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Standing Order, ruling item, or appendix clause/row, for adjacency. */
export function provisionSeries(label: string): { series: string; n: number } | null {
  const text = label.trim();
  const standing = /^so\s+(\d+)/i.exec(text);
  if (standing) return { series: "so", n: Number(standing[1]) };
  const ruling = /^(\d+)\/(\d+)/.exec(text);
  if (ruling) return { series: `sr-${ruling[1]}`, n: Number(ruling[2]) };
  const clause = /^appendix\s+([a-z])\s+cl(?:ause)?\s+(\d+)/i.exec(text);
  if (clause) return { series: `appendix-${clause[1].toLowerCase()}-cl`, n: Number(clause[2]) };
  const row = /^appendix\s+([a-z])\s+(table|part)\s+(\d+)\s+row\s+(\d+)/i.exec(text);
  if (row) return { series: `appendix-${row[1].toLowerCase()}-${row[2].toLowerCase()}-${row[3]}`, n: Number(row[4]) };
  return null;
}

function sharedHeadingWord(left: SlateHandUnit, right: SlateHandUnit): boolean {
  const words = new Set(contentLemmas(left.heading ?? ""));
  return contentLemmas(right.heading ?? "").some((word) => words.has(word));
}

function sameChapter(left: SlateHandUnit, right: SlateHandUnit): boolean {
  const a = left.path?.[0]?.toLowerCase() ?? "";
  const b = right.path?.[0]?.toLowerCase() ?? "";
  return a.length > 0 && a === b;
}

function appendixAccompaniesOrder(left: SlateHandUnit, right: SlateHandUnit): boolean {
  const appendix = /^appendix\s/i;
  const order = /^so\s+\d/i;
  const pair = (appendix.test(left.citationLabel) && order.test(right.citationLabel))
    || (appendix.test(right.citationLabel) && order.test(left.citationLabel));
  return pair && sharedHeadingWord(left, right);
}

/**
 * Adjacent in one series, the same heading, a shared heading word in one chapter,
 * or an appendix provision that accompanies a Standing Order.
 */
export function unitsAreNeighbours(left: SlateHandUnit, right: SlateHandUnit): boolean {
  const a = provisionSeries(left.citationLabel);
  const b = provisionSeries(right.citationLabel);
  if (a && b && a.series === b.series && Math.abs(a.n - b.n) === 1) return true;
  const heading = normalHeading(left.heading);
  if (heading.length >= 3 && heading === normalHeading(right.heading)) return true;
  if (sameChapter(left, right) && sharedHeadingWord(left, right)) return true;
  return appendixAccompaniesOrder(left, right);
}

/**
 * A neighbour of the governing unit is served only when it governs or qualifies
 * that unit. A neighbour that only sits beside it is omitted, and is not listed first.
 * With no governing or qualifying unit, the list is unchanged.
 */
export function handSlateAuthorities<T extends SlateHandUnit>(input: {
  units: readonly T[];
  preference: readonly string[];
  governs: (unit: T) => boolean;
  qualifies: (unit: T) => boolean;
  /** Discovery slate. A heading-only neighbour is omitted when one of these is stored-act confirmed. */
  slate?: readonly SlateHandUnit[];
  stored?: (unit: SlateHandUnit) => boolean;
  /** Units carried past the selector. A heading-named carried unit leads an admitted heading-only sibling. */
  carried?: ReadonlySet<string>;
}): T[] {
  if (input.units.length === 0) return [];
  const byId = new Map(input.units.map((unit) => [unit.sectionId, unit]));
  const preferred = input.preference.flatMap((id) => {
    const unit = byId.get(id);
    return unit ? [unit] : [];
  });
  const rank = (unit: T) => input.qualifies(unit) ? 0 : (/^so\s+\d/i.test(unit.citationLabel) || /^\d+\/\d+/.test(unit.citationLabel) ? 1 : 2);
  const governing = [...preferred, ...input.units].filter((unit, index, all) => input.governs(unit) && all.findIndex((item) => item.sectionId === unit.sectionId) === index);
  const stored = input.stored ?? ((unit: SlateHandUnit) => input.qualifies(unit as T));
  const carriedIds = input.carried ?? new Set<string>();
  const carriedHeading = (unit: T) => carriedIds.has(unit.sectionId) && input.governs(unit) && !stored(unit);
  const storedPrimary = governing.filter((unit) => stored(unit)).sort((left, right) => rank(left) - rank(right))[0];
  const primary = storedPrimary
    ?? governing.find((unit) => carriedHeading(unit))
    ?? [...governing].sort((left, right) => rank(left) - rank(right))[0]
    ?? preferred.find((unit) => input.qualifies(unit))
    ?? input.units.find((unit) => input.qualifies(unit))
    ?? null;
  if (!primary) return [...input.units];
  const slate = input.slate ?? [];
  const beside = (unit: T) => unit.sectionId !== primary.sectionId && unitsAreNeighbours(unit, primary);
  const strictPrimary = stored(primary) || carriedHeading(primary);
  const kept = input.units.filter((unit) => {
    if (unit.sectionId === primary.sectionId || stored(unit)) return true;
    const headingOnlyNeighbour = slate.some((other) =>
      other.sectionId !== unit.sectionId && stored(other) && unitsAreNeighbours(unit, other));
    if (headingOnlyNeighbour) return false;
    if (strictPrimary && beside(unit) && !input.qualifies(unit)) return false;
    return !beside(unit) || input.qualifies(unit);
  });
  if (!kept.some((unit) => unit.sectionId === primary.sectionId)) return kept;
  return [primary, ...kept.filter((unit) => unit.sectionId !== primary.sectionId)];
}
