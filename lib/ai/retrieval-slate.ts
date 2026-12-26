import { askedTokens } from "@/lib/ai/ask";
import { provisionsFor, verbLemma } from "@/lib/ai/act-identity";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";
import { structuredAskedActs } from "@/lib/ai/structured-authority";
import { CLOSED_CLASS } from "@/lib/closed-class.js";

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

/** Content words, with the act reader's inflection. Closed-class words are not content. */
export function contentLemmas(text: string): string[] {
  const out: string[] = [];
  for (const raw of String(text ?? "").toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/)) {
    if (raw.length < 3 || CLOSED_CLASS.has(raw)) continue;
    const lemma = verbLemma(raw);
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

/** The noun phrase the question asks about, from the default parser. */
function askedNounLemmas(question: string): string[] | null {
  const tokens = tokensFor(question);
  if (!tokens) return null;
  const on = tokens.find((token) => token.lemma === "on" && token.dep === "prep");
  const topic = on ? tokens.find((token) => token.head === on.i && (token.dep === "pobj" || token.dep === "pcomp")) : undefined;
  const object = topic ?? tokens.find((token) => (token.dep === "dobj" || token.dep === "obj") && tokens.some((verb) => verb.i === token.head && verb.pos === "VERB"));
  if (!object) return null;
  return phraseLemmas(tokens, object.i);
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

/**
 * The question names a heading when every content word is present in the
 * heading's order. A one-word heading is named only when it is the whole asked
 * noun phrase. A shorter heading inside a longer named heading is not named.
 */
export function questionNamesHeading(
  question: string,
  heading: string | null | undefined,
  others: readonly (string | null | undefined)[] = [],
): boolean {
  const text = heading ?? "";
  if (!headingWordsNamed(question, text)) return false;
  const need = contentLemmas(text);
  for (const other of others) {
    const longer = contentLemmas(other ?? "");
    if (longer.length <= need.length) continue;
    if (!wordsInOrder(longer, need)) continue;
    if (headingWordsNamed(question, other ?? "")) return false;
  }
  return true;
}

type ClauseToken = { i: number; lemma: string; pos: string; dep: string; head: number };

/** Verb lemma and the object of that verb. Two content lemmas are enough. */
function verbObjectPairs(tokens: ClauseToken[]): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const verb of tokens) {
    if (verb.pos !== "VERB") continue;
    const direct = tokens.find((token) => token.head === verb.i && (token.dep === "dobj" || token.dep === "obj" || token.dep === "attr"));
    const complement = tokens.find((token) => token.head === verb.i && token.dep === "xcomp" && token.pos === "VERB");
    const complementObject = complement
      ? tokens.find((token) => token.head === complement.i && (token.dep === "dobj" || token.dep === "obj" || token.dep === "attr"))
      : undefined;
    const object = direct ?? complementObject;
    const verbLemmaText = contentLemmas(verb.lemma)[0];
    const objectLemma = object ? contentLemmas(object.lemma)[0] : undefined;
    if (verbLemmaText && objectLemma) pairs.push([verbLemmaText, objectLemma]);
  }
  return pairs;
}

const tokenCache = new Map<string, ReturnType<typeof askedTokens>>();

function tokensFor(question: string): ReturnType<typeof askedTokens> {
  if (tokenCache.has(question)) return tokenCache.get(question) ?? null;
  const tokens = askedTokens(question);
  tokenCache.set(question, tokens);
  return tokens;
}

function decidesText(value: string | readonly string[] | undefined): string {
  if (Array.isArray(value)) return value.join(" ");
  return String(value ?? "");
}

/**
 * The unit stores the asked act when a stored decision contains a verb of the
 * question and that verb's object, or a stored inventory term of the unit has
 * every content word in the question. The term must be one the reader identified.
 */
export function unitStoresAskedAct(unit: { sectionId?: string; sectionKey?: string; citationLabel?: string }, question: string): boolean {
  const rows = provisionsFor(unit);
  if (rows.length === 0) return false;
  const have = new Set(contentLemmas(question));
  const asked = structuredAskedActs(question).filter((id) => (ACT_TERMS.get(id) ?? []).some((term) => {
    const need = contentLemmas(term);
    return need.length > 0 && need.every((word) => have.has(word));
  }));
  if (asked.length > 0 && rows.some((row) => asked.includes(row.act_id))) return true;
  const tokens = tokensFor(question);
  if (!tokens) return false;
  const pairs = verbObjectPairs(tokens);
  return rows.some((row) => {
    const decision = new Set(contentLemmas(decidesText(row.decides)));
    return pairs.some(([verb, object]) => decision.has(verb) && decision.has(object));
  });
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
}): T[] {
  if (input.units.length === 0) return [];
  const byId = new Map(input.units.map((unit) => [unit.sectionId, unit]));
  const preferred = input.preference.flatMap((id) => {
    const unit = byId.get(id);
    return unit ? [unit] : [];
  });
  const rank = (unit: T) => input.qualifies(unit) ? 0 : (/^so\s+\d/i.test(unit.citationLabel) || /^\d+\/\d+/.test(unit.citationLabel) ? 1 : 2);
  const governing = [...preferred, ...input.units].filter((unit, index, all) => input.governs(unit) && all.findIndex((item) => item.sectionId === unit.sectionId) === index);
  const primary = governing.sort((left, right) => rank(left) - rank(right))[0]
    ?? preferred.find((unit) => input.qualifies(unit))
    ?? input.units.find((unit) => input.qualifies(unit))
    ?? null;
  if (!primary) return [...input.units];
  const stored = input.stored ?? ((unit: SlateHandUnit) => input.qualifies(unit as T));
  const slate = input.slate ?? [];
  const beside = (unit: T) => unit.sectionId !== primary.sectionId && unitsAreNeighbours(unit, primary);
  const kept = input.units.filter((unit) => {
    if (stored(unit)) return true;
    const headingOnlyNeighbour = slate.some((other) =>
      other.sectionId !== unit.sectionId && stored(other) && unitsAreNeighbours(unit, other));
    if (headingOnlyNeighbour) return false;
    return !beside(unit) || input.qualifies(unit);
  });
  if (!kept.some((unit) => unit.sectionId === primary.sectionId)) return kept;
  return [primary, ...kept.filter((unit) => unit.sectionId !== primary.sectionId)];
}
