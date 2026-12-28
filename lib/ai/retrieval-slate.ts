import { askedTokens } from "@/lib/ai/ask";
import { provisionsFor, verbLemma } from "@/lib/ai/act-identity";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";
import { inventoryTermOnRepairedClause, inventoryTermRejected, recordedDependencyTokens } from "@/lib/ai/structured-authority";
import { ADVERBS, ARTICLES, AUXILIARIES, CLOSED_CLASS, CONJUNCTIONS, DEMONSTRATIVES, DETERMINERS, MODALS, NEGATION, PREPOSITIONS, PRONOUNS, QUANTIFIERS, RELATIVES } from "@/lib/closed-class.js";
import { GRANTEE_SUBJECT_LEAD } from "@/lib/procedural-mechanisms";

const PREPOSITION = new Set<string>(PREPOSITIONS);
const MODAL = new Set<string>(MODALS);
const AUXILIARY = new Set<string>(AUXILIARIES);
const DETERMINER = new Set<string>([...ARTICLES, ...DETERMINERS, ...QUANTIFIERS]);
const PRONOUN = new Set<string>(PRONOUNS);
const CONJUNCTION = new Set<string>(CONJUNCTIONS);
const RELATIVE = new Set<string>(RELATIVES);
const NEGATED = new Set<string>(NEGATION);
const DO_SUPPORT = new Set(["do", "does", "did"]);
const COPULA = new Set(["am", "are", "is", "was", "were", "be"]);
const QUESTION_WORD = new Set(["what", "who", "which", "whom", "whose", "when", "where", "why", "how"]);
const CLAUSE_OPENER = new Set(["if", "unless", "although", "though", "when", "whenever", "while", "because", "whether"]);
const COMPLEMENT_LINK = new Set(["of", "on", "for"]);
const LIMITING = new Set(["only", "except"]);
const GRAMMAR_ADVERB = new Set(["already", "again", "now", "then", "still", "also", "further"]);
const CIRCUMSTANCE = new Set(["before", "after", "while", "whilst", "until", "without", "once", "when", "whenever", "during"]);
/** The distal singular demonstrative and the wh-determiner can also open a relative clause. */
const AMBIGUOUS_RELATIVE = new Set<string>([
  ...DEMONSTRATIVES.filter((word) => word !== DEMONSTRATIVES[0] && !word.endsWith("e")),
  ...DETERMINERS.filter((word) => QUESTION_WORD.has(word) && !RELATIVE.has(word) && word.length === 5 && word.startsWith(RELATIVES[0].slice(0, 2))),
]);
const CLAUSE_ADVERB = new Set<string>([...ADVERBS, ...GRAMMAR_ADVERB]);
import { foldPlural } from "@/lib/plural-fold.js";
import { committeeNameTokens, isGenericCommitteePhrase, nameShapedCommitteeText } from "@/lib/committee-names.js";

const ACT_TERMS = new Map((inventoryData as Array<{ act_id: string; terms: string[] }>).map((entry) => [entry.act_id, entry.terms]));

/**
 * Default off. Active only when OPEN_ORDER_RETRIEVAL_SLATE is exactly "1".
 *
 * The discovery slate is the existing dossier, at most 32 units. This carry is
 * smaller: at most RETRIEVAL_SLATE_BOUND units the v5.17 selector did not admit
 * are placed in the pack. A unit the selector marked grantee-scope ineligible
 * keeps its discovery-slate place. The rest of the slate is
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
 * Discovery-slate order is kept within one level of evidence. Already-admitted units are not repeated.
 * A unit with no body, or from another corpus, is not carried.
 */
export function carryRetrievalSlate<T extends RetrievalSlateUnit>(input: {
  admittedIds: ReadonlySet<string>;
  slate: readonly T[];
  granteeScope: readonly T[];
  bound?: number;
  /** A unit the heading check or the stored-act check confirms is carried before an unconfirmed mark. */
  confirmed?: (unit: T) => boolean;
  /** A unit that attests the asked act is carried before a unit whose heading alone is named. */
  attested?: (unit: T) => boolean;
  /** A circumstance or fronted-clause witness kept for an earlier closure. It follows every gate-meeting unit. */
  witness?: (unit: T) => boolean;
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
  const confirmed = input.confirmed ?? (() => false);
  const attested = input.attested ?? (() => false);
  // Discovery-slate order. A grantee-scope unit that the discovery slate did not find follows that slate.
  // Within one level of evidence a later unit does not go ahead of an earlier discovery-slate unit.
  const order: T[] = [];
  const placed = new Set<string>();
  for (const unit of input.slate) {
    if (!unit.sectionId || placed.has(unit.sectionId)) continue;
    placed.add(unit.sectionId);
    order.push(unit);
  }
  for (const unit of input.granteeScope) {
    if (!unit.sectionId || placed.has(unit.sectionId)) continue;
    placed.add(unit.sectionId);
    order.push(unit);
  }
  // A discovered unit that meets the gate is carried before any unit that meets neither.
  // Attestation of the asked act is stronger evidence than a named heading alone.
  // A grantee-scope mark is not itself stronger evidence.
  const witness = input.witness ?? (() => false);
  for (const unit of order) if (confirmed(unit) && attested(unit)) take(unit);
  for (const unit of order) if (confirmed(unit)) take(unit);
  for (const unit of order) if (witness(unit)) take(unit);
  for (const unit of order) take(unit);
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
  const punct = tokens.find((token) => token.pos === "PUNCT" && token.i > first.i);
  const opener = tokens.find((token) => token.i > first.i && (QUESTION_WORD.has(token.lemma.toLowerCase()) || MODAL.has(token.lemma.toLowerCase()) || AUXILIARY.has(token.lemma.toLowerCase())));
  if (punct && (!opener || punct.i < opener.i)) return punct.i;
  if (opener) return opener.i - 1;
  return -1;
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

function isContent(word: string): boolean {
  return !GRAMMAR_ADVERB.has(word) && contentLemmas(word).length > 0;
}

function isPredicateMark(word: string): boolean {
  return MODAL.has(word) || AUXILIARY.has(word);
}

/** Words of the question, with clause punctuation kept. */
function questionWords(question: string): string[] {
  return (String(question ?? "").toLowerCase().replace(/['’]/g, "").match(/[a-z]+|[,;:.?]/g) ?? []) as string[];
}

const PUNCT = new Set([",", ";", ":", ".", "?"]);

/** Skip a circumstance that opens the sentence, with or without punctuation after it. */
function afterFrontedCircumstance(words: readonly string[]): number {
  if (!PREPOSITION.has(words[0] ?? "")) return 0;
  for (let index = 1; index < words.length; index += 1) {
    const word = words[index];
    if (PUNCT.has(word)) return index + 1;
    if (QUESTION_WORD.has(word) || isPredicateMark(word)) return index;
  }
  return 0;
}

/** The noun phrase that begins at index. It ends at a later clause or a new predicate. */
function nounPhraseAt(words: readonly string[], index: number): string[] {
  const taken: string[] = [];
  let cursor = index;
  let sawHead = false;
  while (cursor < words.length) {
    const word = words[cursor];
    if (PUNCT.has(word) || QUESTION_WORD.has(word) || CLAUSE_OPENER.has(word) || isPredicateMark(word)) break;
    if (sawHead && CONJUNCTION.has(word) && word !== "and" && word !== "or") break;
    if (sawHead && PREPOSITION.has(word) && !COMPLEMENT_LINK.has(word)) {
      let next = cursor + 1;
      while (next < words.length && DETERMINER.has(words[next])) next += 1;
      if (!isContent(words[next] ?? "")) break;
    }
    if (sawHead && isContent(word) && cursor > 0 && isContent(words[cursor - 1]) && (words[cursor].endsWith("ed") || words[cursor].endsWith("ing"))) break;
    taken.push(word);
    if (isContent(word)) sawHead = true;
    cursor += 1;
  }
  return contentLemmas(taken.join(" "));
}

/** Topic phrase from the words, skipping a circumstance that opens the sentence. */
function lexicalTopic(question: string): string[] | null {
  const words = questionWords(question);
  const start = afterFrontedCircumstance(words);
  const clause = words.slice(start);
  const prepAt = clause.findIndex((word) => PREPOSITION.has(word));
  if (prepAt >= 0) {
    const phrase = nounPhraseAt(clause, prepAt + 1);
    return phrase.length > 0 ? phrase : null;
  }
  const predicate = lexicalPredicate(clause);
  if (!predicate) return null;
  const phrase = nounPhraseAt(clause, predicate.objectAt);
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


/** Dependency relations that open an adjunct or a modifying clause. */
const ADJUNCT_DEP = new Set(["advcl", "relcl", "acl", "acl:relcl", "parataxis"]);
/** Dependency relations of the subject, object or complement of a clause. */
const ARGUMENT_DEP = new Set(["nsubj", "nsubjpass", "csubj", "csubjpass", "dobj", "obj", "attr", "acomp", "oprd", "dative", "iobj"]);
/** Dependents that stay inside one noun phrase. */
const NOMINAL_DEP = new Set(["compound", "amod", "poss", "nummod", "det", "nmod", "quantmod", "appos", "conj", "cc"]);

function tokenById(tokens: ClauseToken[], id: number): ClauseToken | undefined {
  return tokens.find((token) => token.i === id);
}

function childrenOf(tokens: ClauseToken[], id: number): ClauseToken[] {
  return tokens.filter((token) => token.head === id && token.i !== id);
}

/** The predicate of the asking clause in a dependency tree. */
function askingRoot(tokens: ClauseToken[]): ClauseToken | undefined {
  const root = tokens.find((token) => token.dep === "ROOT");
  if (!root) return undefined;
  return root;
}

/** A token sits in an adjunct when an adjunct relation is crossed on the way up to the asking clause. */
/** The topic complement of a copular question, including the modifiers inside that complement. */
function topicSpan(tokens: ClauseToken[], head: number): Set<number> {
  const ids = new Set<number>([head]);
  const queue = [head];
  while (queue.length) {
    const at = queue.shift()!;
    for (const child of childrenOf(tokens, at)) {
      if (ids.has(child.i)) continue;
      if (child.dep === "relcl" || child.dep === "acl:relcl" || child.dep === "parataxis" || child.dep === "punct") continue;
      if (child.dep === "advcl" && child.i < at) continue;
      ids.add(child.i);
      queue.push(child.i);
    }
  }
  return ids;
}

function insideAdjunct(tokens: ClauseToken[], token: ClauseToken, root: ClauseToken): boolean {
  let current: ClauseToken | undefined = token;
  const seen = new Set<number>();
  while (current && current.i !== root.i && !seen.has(current.i)) {
    seen.add(current.i);
    if (ADJUNCT_DEP.has(current.dep)) return true;
    if (current.dep === "prep" || current.dep === "case") {
      const lemma = current.lemma.toLowerCase();
      if (CIRCUMSTANCE.has(lemma) || CLAUSE_OPENER.has(lemma)) return true;
    }
    current = tokenById(tokens, current.head);
  }
  return false;
}

/** Tokens of one noun phrase headed by head. Adjunct clauses and circumstance phrases stay out. */
function nominalSpan(tokens: ClauseToken[], head: number): Set<number> {
  const ids = new Set<number>([head]);
  const queue = [head];
  while (queue.length) {
    const at = queue.shift()!;
    for (const child of childrenOf(tokens, at)) {
      if (ids.has(child.i)) continue;
      if (ADJUNCT_DEP.has(child.dep)) continue;
      const parent = tokenById(tokens, at);
      if (NOMINAL_DEP.has(child.dep)) {
        ids.add(child.i);
        queue.push(child.i);
        continue;
      }
      if (child.dep === "prep" || child.dep === "case") {
        const lemma = child.lemma.toLowerCase();
        if (CIRCUMSTANCE.has(lemma) || CLAUSE_OPENER.has(lemma)) continue;
        ids.add(child.i);
        queue.push(child.i);
        continue;
      }
      if ((child.dep === "pobj" || child.dep === "pcomp") && parent && (parent.dep === "prep" || parent.dep === "case")) {
        ids.add(child.i);
        queue.push(child.i);
        continue;
      }
      // An infinitival restriction inside the noun phrase, as in a heading's own "not to be referred to".
      if ((child.dep === "xcomp" || child.dep === "aux" || child.dep === "auxpass" || child.dep === "neg" || child.dep === "prt")
        && parent && (parent.pos === "NOUN" || parent.pos === "PROPN" || parent.pos === "VERB" || parent.dep === "xcomp")) {
        if (child.dep === "xcomp" && child.pos === "VERB" && parent.pos !== "NOUN" && parent.pos !== "PROPN" && parent.dep !== "xcomp") continue;
        ids.add(child.i);
        queue.push(child.i);
      }
    }
  }
  return ids;
}

/** True when the preposition opens the sentence before the asking clause. */
function frontedPrep(tokens: ClauseToken[], prep: ClauseToken): boolean {
  const limit = frontedLimit(tokens);
  return limit >= 0 && prep.i <= limit;
}

type ArgumentPhrase = { head: number; span: Set<number> };

/** Subject, object and complement noun phrases of the asking clause. */
function dependencyArguments(tokens: ClauseToken[]): ArgumentPhrase[] {
  const root = askingRoot(tokens);
  if (!root) return [];
  const out: ArgumentPhrase[] = [];
  const add = (head: ClauseToken | undefined) => {
    if (!head || out.some((item) => item.head === head.i)) return;
    if (insideAdjunct(tokens, head, root)) return;
    out.push({ head: head.i, span: nominalSpan(tokens, head.i) });
  };
  const prepObject = (prep: ClauseToken) => childrenOf(tokens, prep.i).find((child) => child.dep === "pobj" || child.dep === "pcomp");
  const attachPrep = (prep: ClauseToken) => {
    if (frontedPrep(tokens, prep)) return;
    const lemma = prep.lemma.toLowerCase();
    if (CIRCUMSTANCE.has(lemma) || CLAUSE_OPENER.has(lemma)) return;
    add(prepObject(prep));
  };
  const clauseHeads = [root];
  // A noun root marked by a modal is the asking predicate the tree buried.
  // The noun before it is the subject, and a noun after it is the object.
  const buriedRoot = (root.pos === "NOUN" || root.pos === "PROPN")
    && childrenOf(tokens, root.i).some((child) => (child.dep === "aux" || child.dep === "auxpass") && child.i < root.i);
  if (buriedRoot) {
    for (const child of childrenOf(tokens, root.i)) {
      if (child.pos !== "NOUN" && child.pos !== "PROPN") continue;
      if (child.dep === "compound" || child.dep === "nsubj" || child.dep === "dobj" || child.dep === "obj") add(child);
    }
  }
  // A determiner-led noun and the bare complement after it are one object noun phrase
  // when the tree reads that noun phrase's head as a complement verb.
  for (const child of childrenOf(tokens, root.i)) {
    if ((child.dep !== "ccomp" && child.dep !== "xcomp") || child.pos !== "VERB") continue;
    const previous = tokenById(tokens, child.i - 1);
    if (!previous || (previous.pos !== "NOUN" && previous.pos !== "PROPN")) continue;
    if (previous.head !== child.i || (previous.dep !== "nsubj" && previous.dep !== "compound")) continue;
    const lead = tokenById(tokens, previous.i - 1);
    if (!lead || lead.pos !== "DET") continue;
    if (childrenOf(tokens, child.i).some((inner) => inner.dep === "dobj" || inner.dep === "obj" || inner.dep === "prep")) continue;
    const span = new Set<number>([lead.i, previous.i, child.i]);
    for (const inner of childrenOf(tokens, previous.i)) if (NOMINAL_DEP.has(inner.dep)) span.add(inner.i);
    out.push({ head: child.i, span });
  }
  // A complement clause of the asking predicate carries that clause's own arguments.
  for (const child of childrenOf(tokens, root.i)) {
    if ((child.dep === "xcomp" || child.dep === "ccomp") && child.pos === "VERB") clauseHeads.push(child);
  }
  for (const clause of clauseHeads) {
    for (const child of childrenOf(tokens, clause.i)) {
      if (ARGUMENT_DEP.has(child.dep)) {
        add(child);
        // The prepositional complement of a copular attribute is the topic the clause asks about.
        if (child.dep === "attr" || child.dep === "acomp" || child.dep === "nsubj" && COPULA.has(clause.lemma.toLowerCase())) {
          for (const prep of childrenOf(tokens, child.i)) {
            if (prep.dep !== "prep") continue;
            if (frontedPrep(tokens, prep) || CIRCUMSTANCE.has(prep.lemma.toLowerCase())) continue;
            const topic = prepObject(prep);
            if (!topic || insideAdjunct(tokens, topic, root)) continue;
            out.push({ head: topic.i, span: topicSpan(tokens, topic.i) });
          }
        }
      }
      if (child.dep === "prep") attachPrep(child);
    }
  }
  // A copular root can be the attribute noun itself.
  if (!buriedRoot && (root.pos === "NOUN" || root.pos === "PROPN")) {
    add(root);
    for (const prep of childrenOf(tokens, root.i)) if (prep.dep === "prep") attachPrep(prep);
  }
  return out;
}

/** The heading's content words form this argument noun phrase, and that phrase's own head is one of them. */
/**
 * A copular topic question asks about the complement after the topic preposition.
 * Later parts of that complement are often attached beside it, so the complement
 * is the run of tokens that follows that preposition up to the end of the clause.
 */
function dependencyTopicComplement(tokens: ClauseToken[]): ArgumentPhrase | null {
  const ordered = [...tokens].sort((a, b) => a.i - b.i);
  const copula = ordered.find((token) => COPULA.has(token.lemma.toLowerCase()) || (token.pos === "AUX" && COPULA.has(String((token as ClauseToken & { text?: string }).text ?? "").toLowerCase())));
  if (!copula) return null;
  const opener = ordered.find((token) => token.i > frontedLimit(tokens) && token.pos !== "PUNCT");
  if (!opener || !QUESTION_WORD.has(opener.lemma.toLowerCase())) return null;
  if (copula.i < opener.i) return null;
  const attr = ordered.find((token) => token.i > copula.i && (token.pos === "NOUN" || token.pos === "PROPN"));
  if (!attr) return null;
  const prep = ordered.find((token) => token.i > attr.i && (token.dep === "prep" || token.pos === "ADP"));
  if (!prep || CIRCUMSTANCE.has(prep.lemma.toLowerCase())) return null;
  const head = ordered.find((token) => token.head === prep.i && (token.dep === "pobj" || token.dep === "pcomp"))
    ?? ordered.find((token) => token.i > prep.i && (token.pos === "NOUN" || token.pos === "PROPN" || token.pos === "ADJ" || token.pos === "VERB"));
  if (!head) return null;
  const span = new Set<number>();
  for (const token of ordered) {
    if (token.i <= prep.i) continue;
    if (token.dep === "relcl" || token.dep === "acl:relcl") break;
    if (RELATIVE.has(token.lemma.toLowerCase()) && token.i > head.i) break;
    span.add(token.i);
  }
  // The head of this complement is its first nominal head.
  let nominal = head;
  if (nominal.dep === "amod" || nominal.dep === "compound") {
    const parent = tokenById(tokens, nominal.head);
    if (parent && span.has(parent.i)) nominal = parent;
  }
  return { head: nominal.i, span };
}

/** A participial modifier of another noun, even when the tree labels it as a compound of a later noun. */
function participialModifier(tokens: ClauseToken[], token: ClauseToken): boolean {
  const text = String((token as ClauseToken & { text?: string }).text ?? token.lemma).toLowerCase();
  if (!participial(text)) return false;
  const previous = tokens.find((item) => item.i === token.i - 1);
  if (!previous || (previous.pos !== "NOUN" && previous.pos !== "PROPN")) return false;
  return token.dep === "compound" || token.dep === "acl" || token.dep === "amod" || token.dep === "advcl";
}

function dependencyHeadingIdentifies(tokens: ClauseToken[], need: readonly string[]): boolean {
  const phrases = dependencyArguments(tokens);
  const topic = dependencyTopicComplement(tokens);
  if (topic) phrases.push(topic);
  for (const phrase of phrases) {
    const ordered = tokens.filter((token) => phrase.span.has(token.i)).sort((a, b) => a.i - b.i);
    const lemmas: { lemma: string; i: number }[] = [];
    for (const token of ordered) {
      const lemma = lemmaOf(token);
      if (lemma) lemmas.push({ lemma, i: token.i });
    }
    // Find the heading words in order inside this phrase.
    let cursor = 0;
    const matched: number[] = [];
    for (const item of lemmas) {
      if (item.lemma === need[cursor]) {
        matched.push(item.i);
        cursor += 1;
        if (cursor === need.length) break;
      }
    }
    if (cursor !== need.length) continue;
    const first = tokenById(tokens, matched[0]);
    if (first && participialModifier(tokens, first)) continue;
    const head = tokenById(tokens, phrase.head);
    const headLemma = lemmaOf(head);
    // The phrase identifies the unit when the heading names that phrase's own head.
    if (headLemma && need.includes(headLemma) && matched.includes(phrase.head)) return true;
    // A coordinated head of the same phrase is also that phrase's head.
    if (head && childrenOf(tokens, head.i).some((child) => child.dep === "conj" && matched.includes(child.i)) && need.includes(headLemma ?? "")) return true;
  }
  return false;
}

/** Skip a fronted circumstance, including a fronted conditional clause. */
function askingClauseStart(words: readonly string[]): number {
  const fronted = afterFrontedCircumstance(words);
  if (fronted > 0) return fronted;
  if (CLAUSE_OPENER.has(words[0] ?? "") || CIRCUMSTANCE.has(words[0] ?? "")) {
    for (let index = 1; index < words.length; index += 1) {
      if (PUNCT.has(words[index])) return index + 1;
    }
  }
  return 0;
}

type LexicalSpan = { words: string[]; head: string | undefined };

/** One lexical noun phrase from start. It ends at a clause, a new predicate or a participial modifier. */
function lexicalNominal(words: readonly string[], start: number): LexicalSpan {
  const taken: string[] = [];
  let head: string | undefined;
  let cursor = start;
  let nested = false;
  while (cursor < words.length) {
    const word = words[cursor];
    if (PUNCT.has(word)) break;
    if (RELATIVE.has(word) || CLAUSE_OPENER.has(word) || CIRCUMSTANCE.has(word)) break;
    if (AMBIGUOUS_RELATIVE.has(word) && head && isContent(words[cursor - 1] ?? "")) break;
    if (isPredicateMark(word) && head && !nested) {
      // An infinitive inside the noun phrase continues it.
      if (words[cursor - 1] === "to" || words[cursor + 1] === "to") {
        taken.push(word);
        cursor += 1;
        continue;
      }
      break;
    }
    if (head && participial(word) && isContent(words[cursor - 1] ?? "")) break;
    if (head && QUESTION_WORD.has(word)) break;
    if (PREPOSITION.has(word)) nested = true;
    taken.push(word);
    if (isContent(word) && !nested && !head) head = lemmaAt(words, cursor);
    else if (isContent(word) && !nested) head = lemmaAt(words, cursor);
    cursor += 1;
  }
  return { words: taken, head };
}

/**
 * The topic complement of a copular question is one noun phrase.
 * Participles, circumstance prepositions and an internal wh-word inside that
 * complement belong to it. A relative clause after it does not.
 */
function lexicalTopicComplement(words: readonly string[], start: number): LexicalSpan {
  const taken: string[] = [];
  let head: string | undefined;
  let nested = false;
  let cursor = start;
  while (cursor < words.length) {
    const word = words[cursor];
    if (PUNCT.has(word)) break;
    if (RELATIVE.has(word) || CLAUSE_OPENER.has(word)) break;
    if (AMBIGUOUS_RELATIVE.has(word) && head && isContent(words[cursor - 1] ?? "")) break;
    if (PREPOSITION.has(word)) nested = true;
    taken.push(word);
    if (isContent(word) && !nested) head = lemmaAt(words, cursor);
    cursor += 1;
  }
  return { words: taken, head };
}

/** Subject, object and complement noun phrases read from the asking clause's words. */
function lexicalArguments(question: string): LexicalSpan[] {
  const words = questionWords(question);
  const start = askingClauseStart(words);
  const clause = words.slice(start);
  const out: LexicalSpan[] = [];
  if (clause.length === 0) return out;
  // A copular topic question: the prepositional complement after the attribute is the topic.
  const copulaAt = clause.findIndex((word) => COPULA.has(word));
  const first = clause[0];
  const topicForm = copulaAt >= 0 && (QUESTION_WORD.has(first) || copulaAt <= 2);
  if (topicForm) {
    let attrAt = copulaAt + 1;
    while (attrAt < clause.length && (DETERMINER.has(clause[attrAt]) || PRONOUN.has(clause[attrAt]))) attrAt += 1;
    if (attrAt < clause.length && isContent(clause[attrAt])) out.push(lexicalNominal(clause, attrAt));
    let prepAt = -1;
    for (let index = copulaAt + 1; index < clause.length; index += 1) {
      if (PUNCT.has(clause[index])) break;
      if (PREPOSITION.has(clause[index])) {
        prepAt = index;
        break;
      }
    }
    if (prepAt >= 0 && !CIRCUMSTANCE.has(clause[prepAt])) out.push(lexicalTopicComplement(clause, prepAt + 1));
    if (QUESTION_WORD.has(first) && COPULA.has(clause[1] ?? "")) return out;
  }
  const predicate = lexicalPredicate(clause);
  if (!predicate) {
    // No finite predicate was read. The first noun phrase after an opener is the clause's subject.
    let index = 0;
    while (index < clause.length && (isPredicateMark(clause[index]) || QUESTION_WORD.has(clause[index]) || DETERMINER.has(clause[index]))) index += 1;
    if (index < clause.length && isContent(clause[index])) out.push(lexicalNominal(clause, index));
    return out;
  }
  // Subject before the predicate.
  let subjectAt = 0;
  while (subjectAt < predicate.verbAt && (isPredicateMark(clause[subjectAt]) || QUESTION_WORD.has(clause[subjectAt]) || DETERMINER.has(clause[subjectAt]) || NEGATED.has(clause[subjectAt]))) subjectAt += 1;
  if (subjectAt < predicate.verbAt && isContent(clause[subjectAt])) {
    const subject = lexicalNominal(clause.slice(0, predicate.verbAt), subjectAt);
    out.push(subject);
  }
  // Object or complement after the predicate.
  let objectAt = predicate.verbAt + 1;
  while (objectAt < clause.length && (DETERMINER.has(clause[objectAt]) || NEGATED.has(clause[objectAt]) || GRAMMAR_ADVERB.has(clause[objectAt]))) objectAt += 1;
  if (objectAt < clause.length) {
    if (isContent(clause[objectAt])) out.push(lexicalNominal(clause, objectAt));
    else if (PREPOSITION.has(clause[objectAt]) && !CIRCUMSTANCE.has(clause[objectAt])) out.push(lexicalNominal(clause, objectAt + 1));
    else if (clause[objectAt] === "to") {
      let complementAt = objectAt + 1;
      while (complementAt < clause.length && DETERMINER.has(clause[complementAt])) complementAt += 1;
      if (complementAt < clause.length && isContent(clause[complementAt])) {
        let inner = complementAt + 1;
        while (inner < clause.length && DETERMINER.has(clause[inner])) inner += 1;
        if (inner < clause.length && isContent(clause[inner])) out.push(lexicalNominal(clause, inner));
      }
    }
  }
  return out;
}

function lexicalHeadingIdentifies(question: string, need: readonly string[]): boolean {
  for (const span of lexicalArguments(question)) {
    const lemmas = contentLemmas(span.words.join(" "));
    if (!wordsInOrder(lemmas, need)) continue;
    if (span.head && need.includes(span.head)) return true;
  }
  return false;
}

/**
 * The named heading identifies the unit as the one asked about.
 * Its content words form one noun phrase, and that phrase is the subject,
 * object or complement of the asking clause.
 */
function headingIdentifiesAskedUnit(question: string, heading: string): boolean {
  const need = contentLemmas(heading);
  if (need.length === 0) return false;
  const tokens = tokensFor(question);
  if (tokens && tokens.length > 0) return dependencyHeadingIdentifies(tokens, need);
  return lexicalHeadingIdentifies(question, need);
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

/** The heading's content words occur consecutively, in the heading's order, among the question's content words. */
function headingWordsContiguous(question: string, heading: string): boolean {
  const need = contentLemmas(heading);
  if (need.length === 0) return false;
  const have = contentLemmas(question);
  for (let at = 0; at + need.length <= have.length; at += 1) {
    if (need.every((word, index) => have[at + index] === word)) return true;
  }
  return false;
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
  unit?: { sectionId?: string; sectionKey?: string; citationLabel?: string },
): boolean {
  const text = heading ?? "";
  if (!headingWordsNamed(question, text)) return false;
  if (!headingIdentifiesAskedUnit(question, text)) return false;
  if (unit && headingYieldsToPredicate(question, text, unit)) return false;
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

/**
 * A longer kept heading that contains this heading's words is the intended one.
 * This is the longer-heading suppression questionNamesHeading applies.
 */
function longerHeadingSuppresses(question: string, heading: string, others: readonly SlateHeading[]): boolean {
  const need = contentLemmas(heading);
  if (need.length === 0) return false;
  for (const other of others) {
    const candidate = keptHeading(other);
    if (!candidate?.kept) continue;
    const longer = contentLemmas(candidate.text);
    if (longer.length <= need.length) continue;
    if (!containsWords(longer, need)) continue;
    if (longerIsIntended(question, candidate.text, longer, need)) return true;
  }
  return false;
}

/**
 * A legacy-selector admission's own heading words are named and contiguous,
 * and no longer intended heading suppresses that heading.
 * The heading need not identify the asked unit, and it may yield to the asking predicate.
 */
export function legacyHeadingNamedTogether(
  question: string,
  heading: string | null | undefined,
  others: readonly SlateHeading[] = [],
): boolean {
  const text = heading ?? "";
  if (!headingWordsNamed(question, text)) return false;
  if (!headingWordsContiguous(question, text)) return false;
  return !longerHeadingSuppresses(question, text, others);
}

/**
 * Keep a legacy-selector admission when its heading words are named together
 * and no other unit in that set meets the v12 gate.
 * The v12 gate is that the other unit's own heading identifies it, or that it stores the asked act.
 */
export function legacyChoiceKeep<T extends { sectionId: string; heading?: string | null }>(input: {
  unit: T;
  question: string;
  legacy: ReadonlySet<string>;
  carried?: ReadonlySet<string>;
  headings?: readonly SlateHeading[];
  set: readonly T[];
  v12Gate: (unit: T) => boolean;
}): boolean {
  const { unit } = input;
  if (!input.legacy.has(unit.sectionId)) return false;
  if (input.carried?.has(unit.sectionId)) return false;
  if (!legacyHeadingNamedTogether(input.question, unit.heading, input.headings ?? [])) return false;
  return !input.set.some((other) => other.sectionId !== unit.sectionId && input.v12Gate(other));
}

type ClauseToken = { i: number; lemma: string; pos: string; dep: string; head: number };

function lemmaOf(token: ClauseToken | undefined): string | undefined {
  return token ? contentLemmas(token.lemma)[0] : undefined;
}

/**
 * A verb with its own object, or a to-complement with that complement's object.
 * The outer verb paired with the complement's object is not a pair.
 */
type AskedPair = { verb: string; object: string; before: string[]; after: string[]; headingOnly?: boolean };

function tokenModifiers(tokens: ClauseToken[], object: ClauseToken): { before: string[]; after: string[] } {
  const before: string[] = [];
  const after: string[] = [];
  for (const token of tokens) {
    if (token.head !== object.i) continue;
    const lemma = lemmaOf(token);
    if (!lemma) continue;
    if (token.dep === "amod" || token.dep === "compound") {
      if (token.i < object.i) before.push(lemma);
      else after.push(lemma);
    }
    if (token.dep === "prep" && COMPLEMENT_LINK.has(token.lemma.toLowerCase())) {
      const pobj = tokens.find((item) => item.head === token.i && (item.dep === "pobj" || item.dep === "pcomp"));
      const pobjLemma = lemmaOf(pobj);
      if (pobjLemma) after.push(pobjLemma);
    }
  }
  return { before, after };
}

function verbObjectPairs(tokens: ClauseToken[]): AskedPair[] {
  const pairs: AskedPair[] = [];
  const add = (verb: ClauseToken, object: ClauseToken | undefined) => {
    const verbText = lemmaOf(verb);
    const directText = lemmaOf(object);
    if (!verbText || !directText || !object) return;
    const mods = tokenModifiers(tokens, object);
    pairs.push({ verb: verbText, object: directText, before: mods.before, after: mods.after });
  };
  for (const verb of tokens) {
    if (verb.pos !== "VERB") continue;
    const direct = tokens.find((token) => token.head === verb.i && (token.dep === "dobj" || token.dep === "obj" || token.dep === "attr"));
    add(verb, direct);
    const complement = tokens.find((token) => token.head === verb.i && token.dep === "xcomp" && token.pos === "VERB");
    const complementObject = complement
      ? tokens.find((token) => token.head === complement.i && (token.dep === "dobj" || token.dep === "obj" || token.dep === "attr"))
      : undefined;
    if (complement) add(complement, complementObject);
  }
  return pairs;
}

type LexicalPredicate = { verbAt: number; objectAt: number; verb: string; object: string | null };

function splitClauses(words: readonly string[]): string[][] {
  const clauses: string[][] = [];
  let current: string[] = [];
  for (const word of words) {
    if (PUNCT.has(word)) {
      if (current.length) clauses.push(current);
      current = [];
      continue;
    }
    if (CLAUSE_OPENER.has(word) && current.length) {
      clauses.push(current);
      current = [word];
      continue;
    }
    current.push(word);
  }
  if (current.length) clauses.push(current);
  return clauses;
}

/** Consume a subject noun phrase and return the index after it. */
function afterSubject(words: readonly string[], index: number): number {
  let cursor = index;
  let heads = 0;
  while (cursor < words.length) {
    const word = words[cursor];
    if (DETERMINER.has(word) || NEGATED.has(word)) {
      cursor += 1;
      continue;
    }
    if (PRONOUN.has(word) && heads === 0) {
      return cursor + 1;
    }
    if (isContent(word)) {
      if (heads === 0) {
        heads += 1;
        cursor += 1;
        continue;
      }
      // A compound noun continues the subject when another content word follows it
      // and that following word is the predicate.
      const next = words[cursor + 1];
      const after = words[cursor + 2];
      if (next && isContent(next) && !(after && DETERMINER.has(after) && isContent(next) && false)) {
        const followingContent = words.slice(cursor + 1).find((item) => isContent(item));
        if (followingContent && DETERMINER.has(words[cursor + 1] ?? "")) break;
        if (isContent(next)) {
          cursor += 1;
          continue;
        }
      }
      break;
    }
    if (heads > 0 && PREPOSITION.has(word)) {
      cursor += 1;
      while (cursor < words.length && (DETERMINER.has(words[cursor]) || PRONOUN.has(words[cursor]))) cursor += 1;
      if (cursor < words.length && isContent(words[cursor])) cursor += 1;
      // compound inside the prepositional phrase
      while (cursor < words.length && isContent(words[cursor]) && cursor + 1 < words.length && isContent(words[cursor + 1])) cursor += 1;
      continue;
    }
    if (heads > 0 && (word === "and" || word === "or")) {
      cursor += 1;
      continue;
    }
    if (heads > 0 && RELATIVE.has(word)) {
      cursor += 1;
      continue;
    }
    break;
  }
  return cursor;
}

/** The predicate of one clause, read from the words. */
function lexicalPredicate(clause: readonly string[]): LexicalPredicate | null {
  let index = 0;
  while (index < clause.length && CLAUSE_OPENER.has(clause[index])) index += 1;
  if (index >= clause.length) return null;
  const first = clause[index];
  if (QUESTION_WORD.has(first) && COPULA.has(clause[index + 1] ?? "")) return null;
  let verbAt = -1;
  if (isPredicateMark(first)) {
    const next = clause[index + 1] ?? "";
    if (DO_SUPPORT.has(first) && isContent(next) && DETERMINER.has(clause[index + 2] ?? "")) {
      verbAt = index + 1;
    } else {
      const subjectEnd = afterSubject(clause, index + 1);
      let cursor = subjectEnd;
      while (cursor < clause.length && (isPredicateMark(clause[cursor]) || NEGATED.has(clause[cursor]) || GRAMMAR_ADVERB.has(clause[cursor]))) cursor += 1;
      if (cursor < clause.length && isContent(clause[cursor])) verbAt = cursor;
    }
  } else if (QUESTION_WORD.has(first) || PRONOUN.has(first) || first === "someone" || first === "anyone" || first === "everyone" || first === "nobody") {
    let cursor = index + 1;
    while (cursor < clause.length && (isPredicateMark(clause[cursor]) || NEGATED.has(clause[cursor]) || GRAMMAR_ADVERB.has(clause[cursor]))) cursor += 1;
    if (cursor < clause.length && isContent(clause[cursor])) verbAt = cursor;
  } else {
    const subjectEnd = afterSubject(clause, index);
    let cursor = subjectEnd;
    while (cursor < clause.length && (isPredicateMark(clause[cursor]) || NEGATED.has(clause[cursor]) || GRAMMAR_ADVERB.has(clause[cursor]))) cursor += 1;
    if (cursor < clause.length && isContent(clause[cursor]) && cursor > index) verbAt = cursor;
  }
  if (verbAt < 0) return null;
  const verb = contentLemmas(clause[verbAt])[0];
  if (!verb) return null;
  let objectAt = verbAt + 1;
  while (objectAt < clause.length && (DETERMINER.has(clause[objectAt]) || NEGATED.has(clause[objectAt]))) objectAt += 1;
  let object: string | null = null;
  if (objectAt < clause.length && isContent(clause[objectAt])) object = contentLemmas(clause[objectAt])[0] ?? null;
  return { verbAt, objectAt, verb, object };
}

/** The same pairs from the words, when no dependency tree is available. */
function lexicalPairs(question: string): AskedPair[] {
  const pairs: AskedPair[] = [];
  for (const clause of splitClauses(questionWords(question))) {
    const predicate = lexicalPredicate(clause);
    if (!predicate) continue;
    const verbAt = predicate.verbAt;
    if (clause[verbAt + 1] === "to") {
      let complementAt = verbAt + 2;
      while (complementAt < clause.length && DETERMINER.has(clause[complementAt])) complementAt += 1;
      if (complementAt < clause.length && isContent(clause[complementAt])) {
        const complement = contentLemmas(clause[complementAt])[0];
        let objectAt = complementAt + 1;
        while (objectAt < clause.length && DETERMINER.has(clause[objectAt])) objectAt += 1;
        if (complement && objectAt < clause.length && isContent(clause[objectAt])) {
          const object = contentLemmas(clause[objectAt])[0];
          if (object) pairs.push(lexicalPair(clause, complementAt, objectAt, complement, object));
        }
      }
      continue;
    }
    if (predicate.object) pairs.push(lexicalPair(clause, verbAt, predicate.objectAt, predicate.verb, predicate.object));
    else {
      // An intransitive predicate is paired with the content of the circumstance around it.
      const circumstance = contentLemmas(clause.join(" ")).filter((word) => word !== predicate.verb && !GRAMMAR_ADVERB.has(word));
      for (const word of circumstance) {
        if (clause.slice(verbAt + 1).some((item) => contentLemmas(item)[0] === word)) {
          pairs.push({ verb: predicate.verb, object: word, before: [], after: [], headingOnly: true });
        }
      }
    }
  }
  return pairs;
}

function lexicalPair(clause: readonly string[], verbAt: number, objectAt: number, verb: string, object: string): AskedPair {
  const before = contentLemmas(clause.slice(verbAt + 1, objectAt).join(" "));
  const after: string[] = [];
  let cursor = objectAt + 1;
  while (cursor < clause.length && isContent(clause[cursor])) {
    after.push(...contentLemmas(clause[cursor]));
    cursor += 1;
  }
  if (cursor < clause.length && COMPLEMENT_LINK.has(clause[cursor])) {
    cursor += 1;
    while (cursor < clause.length && DETERMINER.has(clause[cursor])) cursor += 1;
    if (cursor < clause.length && isContent(clause[cursor])) after.push(...contentLemmas(clause[cursor]));
  }
  return { verb, object, before, after };
}

/** Dependency pairs. When a tree gives none, the words of the question are read. */
function askedPairs(question: string): AskedPair[] {
  const tokens = tokensFor(question);
  if (!tokens) return lexicalPairs(question);
  const pairs = verbObjectPairs(tokens);
  return pairs.length > 0 ? pairs : lexicalPairs(question);
}

/** The content predicate of the asking clause, when the question states one. */
function ownPredicate(question: string): string | undefined {
  const tokens = tokensFor(question);
  if (tokens) {
    const verbs = tokens.filter((token) => token.pos === "VERB" && !COPULA.has(token.lemma.toLowerCase()));
    if (verbs.length > 0) {
      const root = tokens.find((token) => token.dep === "ROOT");
      const clausal = root
        ? tokens.find((token) => token.head === root.i && (token.dep === "csubj" || token.dep === "csubjpass") && token.pos === "VERB")
        : undefined;
      const chosen = clausal ?? (root && root.pos === "VERB" && !COPULA.has(root.lemma.toLowerCase()) ? root : verbs[0]);
      return lemmaOf(chosen);
    }
  }
  const words = questionWords(question);
  const clause = words.slice(afterFrontedCircumstance(words));
  const predicate = lexicalPredicate(clause);
  if (!predicate) return undefined;
  if (COPULA.has(clause[predicate.verbAt] ?? "")) return undefined;
  return predicate.verb;
}

function unitMentions(unit: { sectionId?: string; sectionKey?: string; citationLabel?: string }, word: string): boolean {
  return provisionsFor(unit).some((row) => {
    if (contentLemmas(decidesText(row.decides)).includes(word)) return true;
    return (ACT_TERMS.get(row.act_id) ?? []).some((term) => contentLemmas(term).includes(word));
  });
}

/**
 * A heading is not named when the question's own predicate is a different act
 * that this unit does not store. A one-word heading and a longer heading both
 * yield to that predicate.
 */
function headingYieldsToPredicate(
  question: string,
  heading: string,
  unit: { sectionId?: string; sectionKey?: string; citationLabel?: string },
): boolean {
  const need = contentLemmas(heading);
  if (need.length === 0) return false;
  const rows = provisionsFor(unit);
  if (rows.length === 0) return false;
  const predicate = ownPredicate(question);
  if (!predicate || need.includes(predicate)) return false;
  return !unitMentions(unit, predicate);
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

/** The term's later words sit only in a prepositional complement of the verb's own object. */
function termObjectIsComplement(question: string, need: readonly string[]): boolean {
  const words = questionWords(question);
  const predicate = need[0];
  const rest = need.slice(1);
  for (let verbAt = 0; verbAt < words.length; verbAt += 1) {
    if (lemmaAt(words, verbAt) !== predicate) continue;
    let cursor = verbAt + 1;
    while (cursor < words.length && (DETERMINER.has(words[cursor]) || NEGATED.has(words[cursor]))) cursor += 1;
    const own = new Set<string>();
    while (cursor < words.length && isContent(words[cursor])) {
      const lemma = lemmaAt(words, cursor);
      if (lemma) own.add(lemma);
      cursor += 1;
    }
    if (own.size === 0) continue;
    if (need.some((word) => own.has(word))) return false;
    const later = new Set<string>();
    let inside = false;
    for (; cursor < words.length; cursor += 1) {
      if (PUNCT.has(words[cursor])) break;
      if (PREPOSITION.has(words[cursor])) inside = true;
      if (!inside) continue;
      const lemma = lemmaAt(words, cursor);
      if (lemma) later.add(lemma);
    }
    if (rest.some((word) => later.has(word))) return true;
  }
  return false;
}

/** The of-complement that qualifies the subject of the asking clause. */
function subjectQualifier(question: string): { head: string; qualifier: string } | null {
  const words = questionWords(question);
  const clause = words.slice(afterFrontedCircumstance(words));
  let index = 0;
  while (index < clause.length && (isPredicateMark(clause[index]) || CLAUSE_OPENER.has(clause[index]))) index += 1;
  while (index < clause.length && DETERMINER.has(clause[index])) index += 1;
  if (index >= clause.length || !isContent(clause[index])) return null;
  let headAt = index;
  let cursor = index + 1;
  while (cursor < clause.length && isContent(clause[cursor])) {
    headAt = cursor;
    cursor += 1;
  }
  if (clause[cursor] !== "of") return null;
  cursor += 1;
  while (cursor < clause.length && DETERMINER.has(clause[cursor])) cursor += 1;
  if (cursor >= clause.length || !isContent(clause[cursor])) return null;
  const head = lemmaAt(clause, headAt);
  const qualifier = lemmaAt(clause, cursor);
  if (!head || !qualifier || head === qualifier) return null;
  return { head, qualifier };
}

function storedMentions(rows: ReturnType<typeof provisionsFor>, heading: string | null | undefined, word: string): boolean {
  if (contentLemmas(heading ?? "").includes(word)) return true;
  return rows.some((row) => {
    if (contentLemmas(decidesText(row.decides)).includes(word)) return true;
    const actor = (row as { actor?: string | readonly string[] }).actor;
    const phrases = actor == null ? [] : typeof actor === "string" ? [actor] : actor;
    if (phrases.some((phrase) => contentLemmas(phrase).includes(word))) return true;
    return (ACT_TERMS.get(row.act_id) ?? []).some((term) => contentLemmas(term).includes(word));
  });
}

/** The stored actor is the bare subject head, and the unit does not share the subject's qualifier. */
function missesSubjectQualifier(rows: ReturnType<typeof provisionsFor>, heading: string | null | undefined, question: string): boolean {
  const asked = subjectQualifier(question);
  if (!asked) return false;
  const actorHead = rows.some((row) => {
    const actor = (row as { actor?: string | readonly string[] }).actor;
    const phrases = actor == null ? [] : typeof actor === "string" ? [actor] : actor;
    return phrases.some((phrase) => contentLemmas(phrase).includes(asked.head));
  });
  return actorHead && !storedMentions(rows, heading, asked.qualifier);
}

/** A circumstance still confirms a unit that names the asked subject's qualifier. */
function sharesSubjectQualifier(rows: ReturnType<typeof provisionsFor>, question: string): boolean {
  const asked = subjectQualifier(question);
  return Boolean(asked && storedMentions(rows, null, asked.qualifier));
}

/** The term occurs only inside a circumstance before or after the question's own predicate. */
function termOnlyInCircumstance(question: string, need: readonly string[], rows: ReturnType<typeof provisionsFor>): boolean {
  const words = questionWords(question);
  let cursor = 0;
  let start = -1;
  for (const word of need) {
    let at = -1;
    for (let index = cursor; index < words.length; index += 1) {
      if (lemmaAt(words, index) === word) {
        at = index;
        break;
      }
    }
    if (at < 0) return false;
    if (start < 0) start = at;
    cursor = at + 1;
  }
  let marker = -1;
  for (let index = start - 1; index >= 0; index -= 1) {
    if (PUNCT.has(words[index])) break;
    if (CIRCUMSTANCE.has(words[index])) {
      marker = index;
      break;
    }
  }
  if (marker < 0) return false;
  const main = mainPredicate(question);
  if (!main || need.includes(main)) return false;
  const earlier = words.slice(0, marker).some((_, index) => lemmaAt(words, index) === main);
  if (!earlier) return false;
  if (sharesSubjectQualifier(rows, question)) return false;
  return !rows.some((row) => contentLemmas(decidesText(row.decides)).includes(main)
    || (ACT_TERMS.get(row.act_id) ?? []).some((term) => contentLemmas(term).includes(main)));
}

/** The leading predicate of the question, including a passive "be" predicate. */
function mainPredicate(question: string): string | undefined {
  const tokens = tokensFor(question);
  if (tokens) {
    const root = tokens.find((token) => token.dep === "ROOT");
    if (root && root.pos === "VERB") return lemmaOf(root);
  }
  const words = questionWords(question);
  let index = afterFrontedCircumstance(words);
  while (index < words.length && (isPredicateMark(words[index]) || COPULA.has(words[index]) || NEGATED.has(words[index]) || DETERMINER.has(words[index]))) index += 1;
  if (index < words.length && isContent(words[index]) && index > 0) return lemmaAt(words, index);
  return ownPredicate(question);
}

/** The stored decision of this row states at least one content word of the inventory term. */
function decisionSupportsTerm(decision: string, need: readonly string[]): boolean {
  const decided = new Set(contentLemmas(decision));
  return need.some((word) => decided.has(word));
}

/** Inventory terms of this unit that the question states. */
function statedTerms(unit: SlateHandUnit, question: string): { act: string; need: string[]; decision: string }[] {
  const have = contentLemmas(question);
  const out: { act: string; need: string[]; decision: string }[] = [];
  for (const row of provisionsFor(unit)) {
    for (const term of ACT_TERMS.get(row.act_id) ?? []) {
      const need = contentLemmas(term);
      if (need.length < 2 || !wordsInOrder(have, need)) continue;
      out.push({ act: row.act_id, need, decision: decidesText(row.decides) });
    }
  }
  return out;
}

/** The stored actor of this unit is named by the question. */
function actorNamedByQuestion(unit: SlateHandUnit, question: string): boolean {
  const have = new Set(contentLemmas(question));
  return provisionsFor(unit).some((row) => {
    const actor = (row as { actor?: string | readonly string[] }).actor;
    const phrases = actor == null ? [] : typeof actor === "string" ? [actor] : actor;
    return phrases.some((phrase) => {
      const need = contentLemmas(phrase);
      return need.length > 0 && need.every((word) => have.has(word));
    });
  });
}

/** This unit is confirmed only by an inventory term its own decision does not state. */
function termWithoutDecision(unit: SlateHandUnit, question: string): boolean {
  const terms = statedTerms(unit, question);
  if (terms.length === 0) return false;
  if (actorNamedByQuestion(unit, question)) return false;
  if (terms.some((term) => decisionSupportsTerm(term.decision, term.need))) return false;
  const pairs = askedPairs(question);
  const questionWordsSet = new Set(contentLemmas(question));
  return !provisionsFor(unit).some((row) => pairs.some((pair) => !pair.headingOnly && decisionStatesPair(decidesText(row.decides), pair, questionWordsSet)));
}

/** Another unit stores the same act and its decision states the inventory term. */
function decisionWitness(unit: SlateHandUnit, other: SlateHandUnit, question: string): boolean {
  const acts = new Set(statedTerms(unit, question).map((term) => term.act));
  return statedTerms(other, question).some((term) => acts.has(term.act) && decisionSupportsTerm(term.decision, term.need));
}

/**
 * The dependency tree left the asking clause's lexical predicate unmarked as a verb.
 * The stored term is scored again on that clause rebuilt from the word order.
 * A term the rebuilt clause still rejects stays rejected.
 */
function termOnRepairedClause(question: string, actId: string, term: string, need: readonly string[]): boolean {
  const tokens = tokensFor(question);
  if (!tokens || tokens.length === 0) return false;
  const predicate = need[0];
  if (!predicate) return false;
  const words = questionWords(question);
  let verbAt = -1;
  for (let index = 0; index < words.length; index += 1) {
    if (lemmaAt(words, index) === predicate) {
      verbAt = index;
      break;
    }
  }
  if (verbAt < 0) return false;
  // The stored predicate must follow a subject. A term that opens the question is not this repair.
  if (verbAt === 0) return false;
  const aligned: number[] = [];
  let at = 0;
  for (const word of words) {
    while (at < tokens.length) {
      const token = tokens[at];
      const lemma = String(token.lemma ?? "").toLowerCase();
      const text = String((token as ClauseToken & { text?: string }).text ?? "").toLowerCase();
      at += 1;
      if (lemma === word || text === word || (PUNCT.has(word) && token.pos === "PUNCT") || verbLemma(word) === verbLemma(lemma)) {
        aligned.push(token.i);
        break;
      }
    }
  }
  const index = aligned[verbAt];
  if (index === undefined) return false;
  const marked = tokens.find((token) => token.i === index);
  if (!marked) return false;
  const buried = marked.pos !== "VERB" || marked.dep === "compound" || marked.dep === "amod" || marked.dep === "pobj" || marked.dep === "nmod";
  if (!buried) return false;
  return inventoryTermOnRepairedClause(question, actId, term, index) === true;
}


/** The same predicate stem across a dropped e, a passive -ed or a doubled consonant. */
function predicateStem(left: string, right: string): boolean {
  if (sameStem(left, right)) return true;
  const strip = (word: string) => {
    if (word.endsWith("ied") && word.length > 4) return word.slice(0, -3) + "y";
    if (word.endsWith("ed") && word.length > 3) return word.slice(0, -2);
    if (word.endsWith("ing") && word.length > 4) return word.slice(0, -3);
    return word;
  };
  const a = strip(left);
  const b = strip(right);
  if (sameStem(a, b)) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  return shorter.length >= 4 && longer.startsWith(shorter) && longer.length - shorter.length <= 2;
}

/** The stored term's words occur in order inside one phrase of the question. */
function termInOnePhrase(question: string, need: readonly string[], term: string): boolean {
  const words = questionWords(question);
  const inside = new Set(questionWords(term));
  const positions: number[][] = need.map((word) => {
    const at: number[] = [];
    for (let index = 0; index < words.length; index += 1) if (lemmaAt(words, index) === word) at.push(index);
    return at;
  });
  if (positions.some((at) => at.length === 0)) return false;
  const crosses = (from: number, to: number) => {
    for (let index = from + 1; index < to; index += 1) {
      const word = words[index];
      if (PUNCT.has(word)) return true;
      // A marker that the stored term itself contains stays inside that stored act.
      if (inside.has(word)) continue;
      if (CLAUSE_OPENER.has(word) || RELATIVE.has(word) || CIRCUMSTANCE.has(word)) return true;
      if (isPredicateMark(word) && !COPULA.has(word)) return true;
    }
    return false;
  };
  const walk = (step: number, previous: number): boolean => {
    if (step === need.length) return true;
    for (const at of positions[step]) {
      if (at <= previous) continue;
      if (previous >= 0 && crosses(previous, at)) continue;
      if (walk(step + 1, at)) return true;
    }
    return false;
  };
  return walk(0, -1);
}

/** A complement clause after this decision's own predicate names the given verb. */
function complementNames(own: { verb: string; at: number; words: string[] }, verb: string): boolean {
  for (let index = own.at + 1; index < own.words.length; index += 1) {
    const word = own.words[index];
    if (PUNCT.has(word)) return false;
    const opens = AMBIGUOUS_RELATIVE.has(word) || word === "to" || CLAUSE_OPENER.has(word);
    if (!opens) continue;
    for (let inner = index + 1; inner < own.words.length; inner += 1) {
      if (PUNCT.has(own.words[inner])) return false;
      const lemma = lemmaAt(own.words, inner);
      if (lemma && predicateStem(lemma, verb)) return true;
    }
  }
  return false;
}

/**
 * This row's own stored predicate, or a complement clause of that predicate, names the term.
 * The inventory term is this row's stored predicate. The decision names a different act only
 * when its own predicate is another stored act and the decision does not restate this term.
 */
function ownPredicateNamesTerm(row: ReturnType<typeof provisionsFor>[number], need: readonly string[]): boolean {
  const terms = (ACT_TERMS.get(row.act_id) ?? []).map((term) => contentLemmas(term)).filter((item) => item.length > 0);
  if (terms.length === 0 || need.length === 0) return false;
  const decision = decidesText(row.decides);
  const own = decisionPredicate(decision);
  if (!own) return true;
  if (predicateStem(own.verb, need[0])) return true;
  if (complementNames(own, need[0])) return true;
  const decided = contentLemmas(decision);
  if (decided.some((item) => predicateStem(item, need[0]))) return true;
  if (need.slice(1).some((word) => decided.some((item) => predicateStem(item, word)))) return true;
  // The decision's own predicate is a different act only when that predicate and its object
  // together are another stored act. A shared verb alone does not name that other act.
  const objectWords: string[] = [];
  for (let index = own.at + 1; index < own.words.length; index += 1) {
    if (PUNCT.has(own.words[index])) break;
    const lemma = lemmaAt(own.words, index);
    if (lemma) objectWords.push(lemma);
  }
  const otherAct = [...ACT_TERMS.entries()].some(([actId, list]) => actId !== row.act_id
    && list.some((term) => {
      const item = contentLemmas(term);
      if (item.length === 0 || !predicateStem(item[0], own.verb)) return false;
      if (item.length === 1) return true;
      return item.slice(1).every((word) => objectWords.some((have) => predicateStem(have, word)));
    }));
  if (!otherAct) return true;
  return terms.some((item) => predicateStem(item[0], own.verb));
}

/** This row's own stored predicate, or a complement clause of that predicate, names the asked pair. */
function rowOwnsPair(row: ReturnType<typeof provisionsFor>[number], pair: AskedPair): boolean {
  const terms = (ACT_TERMS.get(row.act_id) ?? []).map((term) => contentLemmas(term)).filter((item) => item.length > 0);
  if (terms.length === 0) return false;
  if (terms.some((item) => predicateStem(item[0], pair.verb) && item.some((word) => sameStem(word, pair.object)))) return true;
  const own = decisionPredicate(decidesText(row.decides));
  if (!own) return false;
  if (predicateStem(own.verb, pair.verb)) return true;
  return complementNames(own, pair.verb);
}

function termConfirms(question: string, rows: ReturnType<typeof provisionsFor>): boolean {
  const have = contentLemmas(question);
  return rows.some((row) => (ACT_TERMS.get(row.act_id) ?? []).some((term) => {
    const need = contentLemmas(term);
    if (need.length < 2 || !wordsInOrder(have, need)) return false;
    if (!termInOnePhrase(question, need, term)) return false;
    if (!ownPredicateNamesTerm(row, need)) return false;
    if (inventoryTermRejected(question, row.act_id, term) && !termOnRepairedClause(question, row.act_id, term, need)) return false;
    if (termObjectIsComplement(question, need)) return false;
    return !termOnlyInCircumstance(question, need, rows);
  }));
}

/** Content words that distinguish the asked object of this verb. */
function objectModifiers(question: string, pair: AskedPair): string[] {
  const found: string[] = [];
  const add = (lemma: string | undefined) => {
    if (lemma && lemma !== pair.object && lemma !== pair.verb && !found.includes(lemma)) found.push(lemma);
  };
  for (const clause of splitClauses(questionWords(question))) {
    const verbAt = clause.findIndex((_, index) => lemmaAt(clause, index) === pair.verb);
    if (verbAt < 0) continue;
    let cursor = verbAt + 1;
    while (cursor < clause.length && (DETERMINER.has(clause[cursor]) || NEGATED.has(clause[cursor]) || GRAMMAR_ADVERB.has(clause[cursor]))) cursor += 1;
    const phrase: number[] = [];
    while (cursor < clause.length && (isContent(clause[cursor]) || DETERMINER.has(clause[cursor]))) {
      if (isContent(clause[cursor])) phrase.push(cursor);
      cursor += 1;
    }
    if (phrase.length === 0) continue;
    if (!phrase.some((index) => lemmaAt(clause, index) === pair.object)) continue;
    const head = phrase[phrase.length - 1];
    for (const index of phrase) {
      if (index === head) continue;
      add(lemmaAt(clause, index));
    }
    while (cursor < clause.length) {
      const word = clause[cursor];
      if (PUNCT.has(word) || QUESTION_WORD.has(word)) break;
      if (isContent(word)) {
        add(lemmaAt(clause, cursor));
      } else if (!(PREPOSITION.has(word) || word === "to" || DETERMINER.has(word) || NEGATED.has(word)
        || isPredicateMark(word) || CONJUNCTION.has(word) || GRAMMAR_ADVERB.has(word) || PRONOUN.has(word))) {
        break;
      }
      cursor += 1;
    }
  }
  for (const lemma of [...pair.before, ...pair.after]) add(lemma);
  return found;
}

/** The confirming decision or heading shares the nearest distinguishing modifier of the asked object. */
function sharesModifier(text: string, modifiers: readonly string[]): boolean {
  if (modifiers.length === 0) return true;
  const have = new Set(contentLemmas(text));
  return have.has(modifiers[0]);
}

/** This pair's verb is only inside a circumstance after the question's main predicate. */
function pairOnlyInCircumstance(question: string, pair: AskedPair, rows: ReturnType<typeof provisionsFor>): boolean {
  const words = questionWords(question);
  const main = mainPredicate(question);
  if (!main || main === pair.verb) return false;
  let verbAt = -1;
  for (let index = 0; index < words.length; index += 1) {
    if (lemmaAt(words, index) === pair.verb) {
      verbAt = index;
      break;
    }
  }
  if (verbAt < 0) return false;
  let marker = -1;
  for (let index = verbAt - 1; index >= 0; index -= 1) {
    if (PUNCT.has(words[index])) break;
    if (CIRCUMSTANCE.has(words[index])) {
      marker = index;
      break;
    }
  }
  if (marker < 0) return false;
  if (!words.slice(0, marker).some((_, index) => lemmaAt(words, index) === main)) return false;
  if (sharesSubjectQualifier(rows, question)) return false;
  return !rows.some((row) => contentLemmas(decidesText(row.decides)).includes(main)
    || (ACT_TERMS.get(row.act_id) ?? []).some((term) => contentLemmas(term).includes(main)));
}

function lemmaAt(words: readonly string[], index: number): string | undefined {
  return contentLemmas(words[index] ?? "")[0];
}

/**
 * The stored decision states this pair when the object is the verb's own object
 * and the decision does not distinguish that object in a way the question does not.
 */
function decisionStatesPair(decision: string, pair: AskedPair, questionWordsSet: ReadonlySet<string>): boolean {
  const words = questionWords(decision);
  for (let verbAt = 0; verbAt < words.length; verbAt += 1) {
    if (lemmaAt(words, verbAt) !== pair.verb) continue;
    // A decision may state the object before the verb: "debate ... now close".
    for (let back = verbAt - 1; back >= 0; back -= 1) {
      if (PUNCT.has(words[back])) break;
      if (lemmaAt(words, back) !== pair.object) continue;
      const laterObject = words.slice(verbAt + 1).some((word, offset, rest) => {
        if (PUNCT.has(word)) return false;
        return isContent(word) && rest.slice(0, offset).every((item) => !PUNCT.has(item));
      });
      if (laterObject) break;
      const between = words.slice(back + 1, verbAt);
      const direct = between[0];
      if (direct && isContent(direct) && !questionWordsSet.has(lemmaAt(words, back + 1) ?? "")) break;
      const prior: string[] = [];
      for (let cursor = back - 1; cursor >= 0 && isContent(words[cursor]); cursor -= 1) {
        const lemma = lemmaAt(words, cursor);
        if (lemma) prior.push(lemma);
      }
      if (prior.some((word) => !questionWordsSet.has(word))) break;
      return true;
    }
    let objectAt = -1;
    let blocked = false;
    for (let cursor = verbAt + 1; cursor < words.length; cursor += 1) {
      const word = words[cursor];
      if (PUNCT.has(word)) break;
      if (lemmaAt(words, cursor) === pair.object) {
        objectAt = cursor;
        break;
      }
      if (PREPOSITION.has(word) && word !== "to") {
        // A prepositional restriction between the verb and a later object.
        let inner = cursor + 1;
        while (inner < words.length && DETERMINER.has(words[inner])) inner += 1;
        const innerLemma = lemmaAt(words, inner);
        if (innerLemma && innerLemma !== pair.object && !questionWordsSet.has(innerLemma)) {
          blocked = true;
          break;
        }
      }
      if (isPredicateMark(word) && cursor > verbAt + 1 && !COPULA.has(word)) break;
    }
    if (blocked || objectAt < 0) continue;
    const before = contentLemmas(words.slice(verbAt + 1, objectAt).join(" ")).filter((word) => word !== pair.object);
    if (before.some((word) => !questionWordsSet.has(word))) continue;
    const after: string[] = [];
    let cursor = objectAt + 1;
    while (cursor < words.length && isContent(words[cursor])) {
      const lemma = lemmaAt(words, cursor);
      if (lemma) after.push(lemma);
      cursor += 1;
    }
    if (cursor < words.length && COMPLEMENT_LINK.has(words[cursor])) {
      cursor += 1;
      while (cursor < words.length && DETERMINER.has(words[cursor])) cursor += 1;
      const lemma = lemmaAt(words, cursor);
      if (lemma) after.push(lemma);
    }
    if (after.some((word) => !questionWordsSet.has(word))) continue;
    if (pair.after.length > 0 && after.length > 0 && !pair.after.some((word) => after.includes(word))) continue;
    return true;
  }
  return false;
}

/** The first content predicate of a stored decision, after its modal or auxiliary. */
function decisionPredicate(decision: string): { verb: string; at: number; words: string[] } | null {
  const words = questionWords(decision);
  // A stored decision that opens with its modal states that decision's own predicate next.
  if (words.length > 1 && isPredicateMark(words[0]) && !COPULA.has(words[0])) {
    let cursor = 1;
    while (cursor < words.length && (isPredicateMark(words[cursor]) || NEGATED.has(words[cursor]) || COPULA.has(words[cursor]))) cursor += 1;
    if (cursor < words.length && isContent(words[cursor])) {
      const verb = lemmaAt(words, cursor);
      if (verb) return { verb, at: cursor, words };
    }
  }
  const predicate = lexicalPredicate(words);
  if (predicate) return { verb: predicate.verb, at: predicate.verbAt, words };
  // A decision that opens with its modal states the predicate after that modal.
  for (let index = 0; index < words.length; index += 1) {
    if (!isPredicateMark(words[index])) continue;
    let cursor = index + 1;
    while (cursor < words.length && (isPredicateMark(words[cursor]) || NEGATED.has(words[cursor]) || COPULA.has(words[cursor]))) cursor += 1;
    if (cursor < words.length && isContent(words[cursor])) {
      const verb = lemmaAt(words, cursor);
      if (verb) return { verb, at: cursor, words };
    }
    return null;
  }
  return null;
}

/**
 * The stored row's own act names this pair. An inventory term of that row
 * names the asked verb and object. When the inventory does not describe this
 * decision, the decision's own predicate names the pair. A complement clause
 * of the decision's own stored predicate also names the pair. A later mention
 * of that verb inside another act does not store the asked act.
 */
function storedActNamesPair(row: ReturnType<typeof provisionsFor>[number], pair: AskedPair): boolean {
  const terms = (ACT_TERMS.get(row.act_id) ?? []).map((term) => contentLemmas(term)).filter((need) => need.length > 0);
  if (terms.length === 0) return false;
  // The stored act's own predicate is the asked verb. A later mention of that verb inside another act is weaker.
  if (terms.some((need) => need[0] === pair.verb && need.includes(pair.object))) return true;
  const decision = decidesText(row.decides);
  const own = decisionPredicate(decision);
  if (!own) return false;
  const decided = contentLemmas(decision);
  const inventoryDescribes = terms.some((need) => decided.some((word) => sameStem(word, need[0])));
  if (!inventoryDescribes) return sameStem(own.verb, pair.verb);
  if (!terms.some((need) => sameStem(need[0], own.verb))) return false;
  // A complement clause opened after the stored predicate states that predicate's content.
  let opener = -1;
  for (let index = own.at + 1; index < own.words.length; index += 1) {
    if (PUNCT.has(own.words[index])) break;
    if (AMBIGUOUS_RELATIVE.has(own.words[index])) {
      opener = index;
      break;
    }
  }
  if (opener < 0) return false;
  for (let index = opener + 1; index < own.words.length; index += 1) {
    if (PUNCT.has(own.words[index])) break;
    const lemma = lemmaAt(own.words, index);
    if (lemma && sameStem(lemma, pair.verb)) return true;
  }
  return false;
}

/**
 * When another act is identified, this row's own stored predicate names the pair.
 * A stored term that narrows the asked object with a word the question does not use
 * names a different act. An inventory with no terms is not evidence.
 */
function ownStoredPredicateNamesPair(row: ReturnType<typeof provisionsFor>[number], pair: AskedPair, question: string): boolean {
  const terms = (ACT_TERMS.get(row.act_id) ?? []).map((term) => contentLemmas(term)).filter((need) => need.length > 0);
  if (terms.length === 0) return false;
  const asked = new Set(contentLemmas(question));
  const direct = terms.filter((need) => need[0] === pair.verb && need.includes(pair.object));
  if (direct.length > 0) {
    return direct.some((need) => {
      const objectAt = need.indexOf(pair.object);
      return need.slice(1, objectAt).every((word) => asked.has(word));
    });
  }
  return storedActNamesPair(row, pair);
}

function decisionHasPair(rows: ReturnType<typeof provisionsFor>, pairs: AskedPair[], question: string, heading?: string | null, ownOnly = false): boolean {
  const questionWordsSet = new Set(contentLemmas(question));
  return rows.some((row) => pairs.some((pair) => {
    if (pair.headingOnly || pairOnlyInCircumstance(question, pair, rows)) return false;
    const decision = decidesText(row.decides);
    if (!decisionStatesPair(decision, pair, questionWordsSet)) return false;
    if (!storedActNamesPair(row, pair)) return false;
    if (!ownStoredPredicateNamesPair(row, pair, question)) return false;
    const modifiers = objectModifiers(question, pair);
    const inventory = (ACT_TERMS.get(row.act_id) ?? []).filter((term) => {
      const need = contentLemmas(term);
      return need.includes(pair.verb) && need.includes(pair.object);
    }).join(" ");
    const witness = decision + " " + (heading ?? "") + " " + inventory;
    return sharesModifier(witness, modifiers);
  }));
}

/**
 * The unit stores the asked act when a stored inventory term is in the question
 * in the term's order, or a stored decision contains the asked verb and object.
 * A to-complement is confirmed by the complement verb and its object.
 */
/** The heading limits the unit to a named committee the question does not name. */
function headingNamesOtherCommittee(heading: string | null | undefined, question: string): boolean {
  if (!heading || !nameShapedCommitteeText(heading)) return false;
  const tokens = committeeNameTokens(heading);
  if (tokens.length === 0 || isGenericCommitteePhrase(tokens)) return false;
  const named = tokens.flatMap((token) => contentLemmas(token));
  if (named.length === 0) return false;
  const asked = new Set(contentLemmas(question));
  return named.some((token) => !asked.has(token));
}

/** A unit that stores only the bare subject head does not govern a qualified subject. */
export function slateMissesSubjectQualifier(unit: { sectionId?: string; sectionKey?: string; citationLabel?: string; heading?: string | null }, question: string): boolean {
  const rows = provisionsFor(unit);
  return rows.length > 0 && missesSubjectQualifier(rows, unit.heading, question);
}

export function unitStoresAskedAct(unit: { sectionId?: string; sectionKey?: string; citationLabel?: string; heading?: string | null }, question: string): boolean {
  const rows = provisionsFor(unit);
  if (rows.length === 0) return false;
  if (headingNamesOtherCommittee(unit.heading, question)) return false;
  if (missesSubjectQualifier(rows, unit.heading, question)) return false;
  const pairs = askedPairs(question);
  if (termConfirms(question, rows)) return true;
  if (verblessDecisionPredicate(rows, question)) return true;
  // A decision pair attests only when this unit's own stored predicate,
  // or a complement clause of that stored predicate, names the pair.
  // An inventory with no terms is not evidence of that own predicate.
  if (decisionHasPair(rows, pairs, question, unit.heading, true)) return true;
  return headingStatesStoredPair(rows, unit.heading, pairs, question);
}

/**
 * The heading states the asked verb and object, and the same unit's stored act
 * names that pair. A heading alone does not attest.
 */
function headingStatesStoredPair(rows: ReturnType<typeof provisionsFor>, heading: string | null | undefined, pairs: AskedPair[], question: string): boolean {
  if (!heading) return false;
  const have = contentLemmas(heading);
  const asked = new Set(contentLemmas(question));
  return pairs.some((pair) => {
    if (!have.includes(pair.verb) || !have.includes(pair.object)) return false;
    if (!rows.some((row) => storedActNamesPair(row, pair) && rowOwnsPair(row, pair))) return false;
    if (!sharesModifier(heading, objectModifiers(question, pair))) return false;
    const extras = have.filter((word) => !asked.has(word));
    if (extras.length === 0) return true;
    const words = questionWords(heading);
    const verbAt = words.findIndex((_, index) => lemmaAt(words, index) === pair.verb);
    const objectAt = words.findIndex((_, index) => lemmaAt(words, index) === pair.object);
    if (extras.length !== 1 || verbAt < 0 || objectAt < 0) return false;
    const extraAt = words.findIndex((_, index) => lemmaAt(words, index) === extras[0]);
    const lo = Math.min(verbAt, objectAt);
    const hi = Math.max(verbAt, objectAt);
    return extraAt > lo && extraAt < hi;
  });
}

/**
 * A dependency tree with no verb cannot read the predicate. The words can.
 * A stored decision whose own predicate is that verb confirms when the same
 * stored row's inventory term names that verb and that object.
 */
/** The same stem when one reading dropped a final e. */
function sameStem(left: string, right: string): boolean {
  return left === right || left + "e" === right || right + "e" === left;
}

function verblessDecisionPredicate(rows: ReturnType<typeof provisionsFor>, question: string): boolean {
  const tokens = tokensFor(question);
  if (!tokens || tokens.some((token) => token.pos === "VERB")) return false;
  const pairs = lexicalPairs(question).filter((pair) => !pair.headingOnly);
  return rows.some((row) => {
    const decision = contentLemmas(decidesText(row.decides));
    const terms = ACT_TERMS.get(row.act_id) ?? [];
    return pairs.some((pair) => decision.some((word) => sameStem(word, pair.verb)) && rowOwnsPair(row, pair) && terms.some((term) => {
      const need = contentLemmas(term);
      return need.includes(pair.verb) && need.includes(pair.object) && !termObjectIsComplement(question, need);
    }));
  });
}

type ObjectCircumstance = {
  predicate: string;
  subject: string[];
  objectHead: string;
  outside: string[];
  inside: string[];
};

/** A participial form that opens a reduced clause after a noun. */
function participial(word: string): boolean {
  return word.length > 4 && isContent(word) && (word.endsWith("ing") || word.endsWith("ed"));
}

/**
 * The asking clause's own predicate, its subject and object, and a circumstance
 * attached to that object. The circumstance is a participial or relative clause,
 * or a marked circumstance, that follows the object noun phrase. A circumstance
 * after an intransitive predicate is not attached to an object.
 */
/** A finite verb form read from the words: an auxiliary, a modal, or an inflected verb. */
function inflectedVerb(word: string): boolean {
  if (isPredicateMark(word) || COPULA.has(word)) return true;
  if (!isContent(word)) return false;
  if (word.endsWith("ed") && word.length > 3) return true;
  return word.endsWith("s") && !word.endsWith("ss") && word.length > 2;
}

/** The dependency reading of an ambiguous opener after the object, when a tree is present. */
function dependencyOpener(question: string, clause: readonly string[], openerAt: number, offset: number): "relative" | "other" | null {
  const tokens = tokensFor(question);
  if (!tokens || tokens.length === 0) return null;
  // Align the clause words with the tree by their order.
  const aligned: number[] = [];
  let at = 0;
  const words = questionWords(question);
  for (const word of words) {
    while (at < tokens.length) {
      const token = tokens[at];
      const lemma = String(token.lemma ?? "").toLowerCase();
      at += 1;
      if (lemma === word || (PUNCT.has(word) && token.pos === "PUNCT") || verbLemma(word) === verbLemma(lemma)) {
        aligned.push(token.i);
        break;
      }
    }
  }
  const index = aligned[offset + openerAt];
  if (index === undefined) return null;
  const opener = tokens.find((token) => token.i === index);
  if (!opener) return null;
  if (opener.dep === "det") return "other";
  const head = tokens.find((token) => token.i === opener.head);
  if (!head) return null;
  // The clause's own verb is the opener's head.
  if (head.dep === "relcl" || head.dep === "acl" || head.dep === "acl:relcl") return "relative";
  if (head.dep === "ccomp" || head.dep === "xcomp" || head.dep === "advcl") return "other";
  return null;
}

/**
 * An ambiguous opener after the object noun phrase opens a relative clause when
 * that clause modifies the object and has its own finite verb. A determiner or a
 * complementizer is not a relative opener.
 */
function relativeAfterObject(question: string, clause: readonly string[], openerAt: number, headAt: number, offset: number): boolean {
  if (!AMBIGUOUS_RELATIVE.has(clause[openerAt] ?? "")) return false;
  if (openerAt <= headAt) return false;
  const before = clause[openerAt - 1] ?? "";
  const commaSeparated = before === "," && openerAt - 1 > headAt && isContent(clause[openerAt - 2] ?? "");
  if (!isContent(before) && !commaSeparated) return false;
  const tree = dependencyOpener(question, clause, openerAt, offset);
  // A comma-separated opener that is itself the subject of the next finite verb is a non-restrictive relative,
  // even when the dependency tree labels that clause as a complement.
  const subjectOpener = commaSeparated && inflectedVerb(clause[openerAt + 1] ?? "");
  if (tree === "other" && !subjectOpener) return false;
  let end = openerAt + 1;
  while (end < clause.length && !PUNCT.has(clause[end])) end += 1;
  const rest = clause.slice(openerAt + 1, end);
  if (rest.length === 0) return false;
  let cursor = 0;
  while (cursor < rest.length && (CLAUSE_ADVERB.has(rest[cursor]) || NEGATED.has(rest[cursor]))) cursor += 1;
  const next = rest[cursor] ?? "";
  if (!next) return false;
  const objectHead = clause[headAt] ?? "";
  const pluralHead = objectHead.endsWith("s") && !objectHead.endsWith("ss");
  // The opener is the subject of the relative clause.
  if (inflectedVerb(next)) {
    // A plural noun after the opener is a determiner's noun when nothing follows it as a verb's complement
    // and the object head is singular? An inflected form directly after the opener is the clause's verb.
    if (tree === "relative") return true;
    return true;
  }
  if (isContent(next) && !DETERMINER.has(next)) {
    // A bare verb after a plural object head, with its own complement after it.
    const after = rest[cursor + 1] ?? "";
    if (pluralHead && after && !PUNCT.has(after) && (isContent(after) || DETERMINER.has(after) || PREPOSITION.has(after) || PRONOUN.has(after))) {
      return true;
    }
    if (tree === "relative") return true;
    return false;
  }
  // The opener is the object of the relative clause, which has its own subject.
  if (!(DETERMINER.has(next) || PRONOUN.has(next))) return tree === "relative";
  let subject = cursor;
  let sawSubject = false;
  while (subject < rest.length) {
    const word = rest[subject];
    if (sawSubject && (inflectedVerb(word) || (isContent(word) && subject > cursor + 1 && !DETERMINER.has(rest[subject - 1] ?? "")))) break;
    if (PRONOUN.has(word) && !DETERMINER.has(word)) {
      sawSubject = true;
      subject += 1;
      break;
    }
    if (isContent(word)) {
      if (sawSubject) break;
      sawSubject = true;
    }
    subject += 1;
  }
  while (subject < rest.length && (CLAUSE_ADVERB.has(rest[subject]) || NEGATED.has(rest[subject]))) subject += 1;
  const verb = rest[subject] ?? "";
  if (!sawSubject || !verb) return false;
  const finite = inflectedVerb(verb) || isContent(verb);
  if (!finite) return false;
  if (tree === "relative") return true;
  // An object relative leaves a gap after its verb. A complement clause fills that place.
  let tail = subject + 1;
  while (tail < rest.length && (isPredicateMark(rest[tail]) || NEGATED.has(rest[tail]) || CLAUSE_ADVERB.has(rest[tail]))) tail += 1;
  if (tail >= rest.length) return true;
  const last = rest[rest.length - 1] ?? "";
  if (PREPOSITION.has(last)) return true;
  return false;
}

function objectCircumstance(question: string): ObjectCircumstance | null {
  const words = questionWords(question);
  const start = afterFrontedCircumstance(words);
  const clause = words.slice(start);
  if (clause.length === 0) return null;
  const first = clause[0];
  if (!isPredicateMark(first) && !QUESTION_WORD.has(first)) return null;
  const predicate = lexicalPredicate(clause);
  if (!predicate || !predicate.object) return null;
  if (COPULA.has(clause[predicate.verbAt] ?? "")) return null;
  const objectAt = predicate.objectAt;
  if (PREPOSITION.has(clause[objectAt] ?? "") || !isContent(clause[objectAt] ?? "")) return null;
  let cursor = objectAt;
  let headAt = objectAt;
  let circumstanceAt = -1;
  while (cursor < clause.length) {
    const word = clause[cursor];
    if (PUNCT.has(word)) {
      const next = clause[cursor + 1] ?? "";
      // A comma-separated non-restrictive relative opened by that or which modifies the object.
      if (word === "," && cursor > objectAt && AMBIGUOUS_RELATIVE.has(next)
        && relativeAfterObject(question, clause, cursor + 1, headAt, start)) {
        circumstanceAt = cursor + 1;
      }
      break;
    }
    if (cursor > objectAt) {
      if (RELATIVE.has(word) || CIRCUMSTANCE.has(word)) {
        circumstanceAt = cursor;
        break;
      }
      if (AMBIGUOUS_RELATIVE.has(word)) {
        if (relativeAfterObject(question, clause, cursor, headAt, start)) {
          circumstanceAt = cursor;
          break;
        }
        break;
      }
      if (participial(word) && isContent(clause[cursor - 1] ?? "")) {
        const next = clause[cursor + 1] ?? "";
        if (isContent(next) || DETERMINER.has(next) || PREPOSITION.has(next)) {
          circumstanceAt = cursor;
          break;
        }
      }
      if (PREPOSITION.has(word)) {
        if (!COMPLEMENT_LINK.has(word)) break;
        cursor += 1;
        continue;
      }
      if (CONJUNCTION.has(word) && word !== "and" && word !== "or") break;
      if (isPredicateMark(word) || QUESTION_WORD.has(word) || CLAUSE_OPENER.has(word)) break;
    }
    if (isContent(word)) headAt = cursor;
    cursor += 1;
  }
  if (circumstanceAt < 0) return null;
  let end = circumstanceAt;
  while (end < clause.length && !PUNCT.has(clause[end])) end += 1;
  const inside = contentLemmas(clause.slice(circumstanceAt, end).join(" "));
  if (inside.length === 0) return null;
  const outsideWords = [...words.slice(0, start), ...clause.slice(0, circumstanceAt), ...clause.slice(end)];
  const outside = contentLemmas(outsideWords.join(" "));
  const subject = contentLemmas(clause.slice(0, predicate.verbAt).filter((word) => !isPredicateMark(word) && !QUESTION_WORD.has(word)).join(" "));
  const objectHead = lemmaAt(clause, headAt);
  if (!objectHead) return null;
  return { predicate: predicate.verb, subject, objectHead, outside, inside };
}

/**
 * The carried unit's heading is named only inside a circumstance attached to
 * the object of the asking clause. A heading that names the asked predicate
 * itself, or any word outside that circumstance, is not circumstance-only.
 */
export function headingOnlyInObjectCircumstance(
  question: string,
  heading: string | null | undefined,
  unit?: { sectionId?: string; sectionKey?: string; citationLabel?: string },
): boolean {
  const text = heading ?? "";
  if (!headingWordsNamed(question, text)) return false;
  if (unit && headingYieldsToPredicate(question, text, unit)) return false;
  const frame = objectCircumstance(question);
  if (!frame) return false;
  const need = contentLemmas(text);
  if (need.length === 0 || need.includes(frame.predicate)) return false;
  if (need.some((word) => frame.outside.includes(word))) return false;
  return need.every((word) => frame.inside.includes(word));
}

/**
 * An already-admitted unit's text attests the asked act when it names the
 * object of the asking clause and either that clause's predicate or its subject.
 * The reading comes from the question's own clause. An empty text is not attestation.
 */

/**
 * A heading named only inside an object circumstance does not identify the asked unit.
 * It is a witness for the earlier retention closure when an admitted unit attests the asked act.
 */
export function slateCircumstanceWitness(
  question: string,
  unit: { sectionId?: string; sectionKey?: string; citationLabel?: string; heading?: string | null },
): boolean {
  const heading = unit.heading ?? "";
  if (questionNamesHeading(question, heading, [], unit)) return false;
  return headingOnlyInObjectCircumstance(question, heading, unit);
}

/**
 * A heading named only inside a fronted clause does not identify the asked unit.
 * It accompanies a unit that stores the act that fronted clause states.
 */
export function slateFrontedCompanion(
  question: string,
  unit: { sectionId?: string; sectionKey?: string; citationLabel?: string; heading?: string | null },
  pack: readonly { sectionId?: string; sectionKey?: string; citationLabel?: string; heading?: string | null }[],
): boolean {
  const heading = unit.heading ?? "";
  if (questionNamesHeading(question, heading, [], unit)) return false;
  if (!headingWordsNamed(question, heading)) return false;
  if (headingYieldsToPredicate(question, heading, unit)) return false;
  const words = questionWords(question);
  const start = askingClauseStart(words);
  if (start <= 0) return false;
  const fronted = words.slice(0, start);
  const need = contentLemmas(heading);
  if (need.length === 0 || !wordsInOrder(contentLemmas(fronted.join(" ")), need)) return false;
  const rest = contentLemmas(words.slice(start).join(" "));
  if (need.some((word) => rest.includes(word))) return false;
  return pack.some((other) => other.sectionId !== unit.sectionId && unitStoresAskedAct(other, question));
}

export function admittedUnitAttestsAskedAct(unit: { sectionContent?: string | null }, question: string): boolean {
  const frame = objectCircumstance(question);
  if (!frame) return false;
  const text = contentLemmas(unit.sectionContent ?? "");
  if (text.length === 0) return false;
  const has = (word: string) => text.some((item) => sameStem(item, word));
  if (!has(frame.objectHead)) return false;
  if (has(frame.predicate)) return true;
  return frame.subject.length > 0 && frame.subject.every(has);
}

/**
 * Already-admitted units that stay when every slate-confirmed unit in the pack
 * is a carried unit whose heading is named only by an object circumstance.
 */
export function retainedAdmittedUnits<T extends { sectionId: string; sectionKey?: string; citationLabel?: string; heading?: string | null; sectionContent?: string | null }>(
  pack: readonly T[],
  carried: ReadonlySet<string>,
  question: string,
  confirmed: (unit: T) => boolean,
): Set<string> {
  const out = new Set<string>();
  const circumstanceOnly = (unit: T) => carried.has(unit.sectionId)
    && headingOnlyInObjectCircumstance(question, unit.heading, unit)
    && !unitStoresAskedAct(unit, question);
  // A carried circumstance witness confirms this retention closure. It does not identify the asked unit.
  const confirming = pack.filter((unit) => confirmed(unit) || circumstanceOnly(unit));
  if (confirming.length === 0 || !confirming.every(circumstanceOnly)) return out;
  for (const unit of pack) {
    if (carried.has(unit.sectionId)) continue;
    if (admittedUnitAttestsAskedAct(unit, question)) out.add(unit.sectionId);
  }
  return out;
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

/**
 * The slate gate. The question names the unit's own heading, or the unit attests
 * the asked act. An empty act is not attestation. A grantee-scope mark is not a bar.
 */
export function slateMeetsGate(input: { headingNamed: boolean; actAttested: boolean }): boolean {
  return input.headingNamed || input.actAttested;
}

/**
 * A legacy selector choice is handed only when it meets the gate or is retained
 * by a gate-meeting carried unit. An act identified from the question's content
 * words does not keep that choice.
 */
export function legacyChoiceStays(input: { actIdentified?: boolean; meetsGate: boolean; retained: boolean; legacyKeep?: boolean }): boolean {
  return input.meetsGate || input.retained || input.legacyKeep === true;
}

export type SlateHandUnit = {
  sectionId: string;
  citationLabel: string;
  heading?: string | null;
  documentCorpus?: string;
  path?: readonly string[];
  sectionKey?: string;
};

function isStandingOrder(unit: SlateHandUnit): boolean {
  return /^so\s+\d/i.test(unit.citationLabel.trim());
}

function isAppendix(unit: SlateHandUnit): boolean {
  return /^appendix\s/i.test(unit.citationLabel.trim());
}

function hasStoredAct(unit: SlateHandUnit): boolean {
  return provisionsFor(unit).length > 0;
}

/** Both units store the same act, so a longer heading does not make either the weaker witness. */
function sharesStoredAct(left: SlateHandUnit, right: SlateHandUnit): boolean {
  const acts = new Set(provisionsFor(left).map((row) => row.act_id));
  return provisionsFor(right).some((row) => acts.has(row.act_id));
}

/** A stored decision that limits the act with "only" and a preposition the question does not use. */
function limitsAskedAct(unit: SlateHandUnit, question: string): boolean {
  if (questionWords(question).some((word) => LIMITING.has(word))) return false;
  const asked = new Set(contentLemmas(question));
  return provisionsFor(unit).some((row) => {
    const words = questionWords(decidesText(row.decides));
    return words.some((word, index) => {
      if (!LIMITING.has(word) || !PREPOSITION.has(words[index + 1] ?? "")) return false;
      const rest = contentLemmas(words.slice(index + 1).join(" "));
      return rest.some((item) => !asked.has(item));
    });
  });
}

/** Content words in the heading that the question does not name. */
function unnamedHeading(unit: SlateHandUnit, question: string): number {
  const asked = new Set(contentLemmas(question));
  return contentLemmas(unit.heading ?? "").filter((word) => !asked.has(word)).length;
}

/** A stored decision attaches a purpose the question does not name to the asked act. */
function purposeLimitsAskedAct(unit: SlateHandUnit, question: string): boolean {
  const asked = new Set(contentLemmas(question));
  const pairs = askedPairs(question);
  const verbs = new Set(pairs.map((pair) => pair.verb));
  if (verbs.size === 0) return false;
  return provisionsFor(unit).some((row) => {
    const words = questionWords(decidesText(row.decides));
    return words.some((word, index) => {
      if (word !== "to" || !isContent(words[index + 1] ?? "")) return false;
      if (GRANTEE_SUBJECT_LEAD.has(words[index - 1] ?? "")) return false;
      const purpose = lemmaAt(words, index + 1);
      if (!purpose || asked.has(purpose)) return false;
      return words.slice(0, index).some((_, at) => verbs.has(lemmaAt(words, at) ?? ""));
    });
  });
}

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
  /** Units carried past the selector. */
  carried?: ReadonlySet<string>;
  /** Search-result order. Used only between same-heading siblings that both have a stored act row. */
  searchOrder?: readonly string[];
  question?: string;
  /** Already-admitted units kept against a carried unit named only by an object circumstance. */
  retained?: ReadonlySet<string>;
  /** A discovered unit that meets the slate gate. */
  gate?: (unit: T) => boolean;
  /** Units already in the selector's set before carry and the slate-lane append. */
  legacy?: ReadonlySet<string>;
  /** Headings used for the longer-heading suppression of a legacy choice. */
  legacyHeadings?: readonly SlateHeading[];
  /** The v12 gate: the unit's own heading identifies it, or it stores the asked act. */
  v12Gate?: (unit: T) => boolean;
}): T[] {
  if (input.units.length === 0) return [];
  const byId = new Map(input.units.map((unit) => [unit.sectionId, unit]));
  const preferred = input.preference.flatMap((id) => {
    const unit = byId.get(id);
    return unit ? [unit] : [];
  });
  const rank = (unit: T) => input.qualifies(unit) ? 0 : (/^so\s+\d/i.test(unit.citationLabel) || /^\d+\/\d+/.test(unit.citationLabel) ? 1 : 2);
  const governing = [...preferred, ...input.units].filter((unit, index, all) => input.governs(unit) && all.findIndex((item) => item.sectionId === unit.sectionId) === index);
  const storedMark = input.stored ?? ((unit: SlateHandUnit) => input.qualifies(unit as T));
  // A stored mark counts only when this unit's own stored predicate, or a complement of it, names the asked act.
  const stored = (unit: SlateHandUnit) => storedMark(unit) && (!input.question || unitStoresAskedAct(unit, input.question));
  const carriedIds = input.carried ?? new Set<string>();
  const failedStoredMark = (unit: SlateHandUnit) => Boolean(input.question) && storedMark(unit) && !stored(unit);
  const carriedHeading = (unit: T) => carriedIds.has(unit.sectionId) && input.governs(unit) && !stored(unit) && !failedStoredMark(unit);
  const slate = input.slate ?? [];
  const search = input.searchOrder ?? [];
  const searchRank = (unit: T) => {
    const at = search.indexOf(unit.sectionId);
    return at < 0 ? search.length + 1 : at;
  };
  const question = input.question ?? "";
  const legacyIds = input.legacy;
  const v12Gate = input.v12Gate;
  // The legacy-choice keep reads every unit in input.units, including one an earlier hand clause omitted.
  const legacyChoiceKept = (unit: T) => Boolean(legacyIds && v12Gate && question) && legacyChoiceKeep({
    unit,
    question,
    legacy: legacyIds!,
    carried: carriedIds,
    headings: input.legacyHeadings ?? [],
    set: input.units,
    v12Gate: v12Gate!,
  });
  const siblingLeads = (left: T, right: T) => {
    if (isAppendix(left) !== isAppendix(right)) return isAppendix(left) ? 1 : -1;
    const leftAdmittedOrder = isStandingOrder(left) && !carriedIds.has(left.sectionId);
    const rightAdmittedOrder = isStandingOrder(right) && !carriedIds.has(right.sectionId);
    if (leftAdmittedOrder !== rightAdmittedOrder) {
      const other = leftAdmittedOrder ? right : left;
      if (carriedIds.has(other.sectionId) && !isStandingOrder(other)) return leftAdmittedOrder ? -1 : 1;
    }
    if (hasStoredAct(left) !== hasStoredAct(right)) return hasStoredAct(left) ? -1 : 1;
    if (search.length > 0 && searchRank(left) !== searchRank(right)) return searchRank(left) - searchRank(right);
    const leftAdmitted = !carriedIds.has(left.sectionId);
    const rightAdmitted = !carriedIds.has(right.sectionId);
    if (leftAdmitted !== rightAdmitted) return leftAdmitted ? -1 : 1;
    return rank(left) - rank(right);
  };
  const weakerStored = (unit: T) => {
    if (!stored(unit) || !question) return false;
    return input.units.some((other) => {
      if (other.sectionId === unit.sectionId || !input.governs(other)) return false;
      if (stored(other)
        && !questionNamesHeading(question, unit.heading, [], unit)
        && purposeLimitsAskedAct(unit, question)
        && !purposeLimitsAskedAct(other, question)) return true;
      if (stored(other) && termWithoutDecision(unit, question) && decisionWitness(unit, other, question)) return true;
      if (!unitsAreNeighbours(unit, other)) return false;
      if (limitsAskedAct(unit, question) && !limitsAskedAct(other, question)) return true;
      if (unnamedHeading(unit, question) > unnamedHeading(other, question) && !sharesStoredAct(unit, other)) return true;
      if (isAppendix(unit) && isStandingOrder(other)) return true;
      return false;
    });
  };
  const storedPrimary = governing.filter((unit) => stored(unit) && !weakerStored(unit)).sort(siblingLeads)[0]
    ?? governing.filter((unit) => stored(unit)).sort(siblingLeads)[0];
  let primary = storedPrimary
    ?? [...governing].sort(siblingLeads)[0]
    ?? preferred.find((unit) => input.qualifies(unit))
    ?? input.units.find((unit) => input.qualifies(unit))
    ?? null;
  // With no governing unit, a carried circumstance witness still holds the earlier retention closure.
  if (!primary && question) {
    const held = input.retained ?? new Set<string>();
    const witness = input.units.find((unit) => carriedIds.has(unit.sectionId)
      && headingOnlyInObjectCircumstance(question, unit.heading, unit)
      && !stored(unit));
    if (witness && input.units.some((unit) => held.has(unit.sectionId))) primary = witness;
  }
  if (!primary) {
    const open = input.gate;
    if (!open) return [...input.units];
    const held = input.retained ?? new Set<string>();
    return input.units.filter((unit) => open(unit) || held.has(unit.sectionId) || legacyChoiceKept(unit));
  }
  const retained = input.retained ?? new Set<string>();
  const circumstancePrimary = carriedIds.has(primary.sectionId)
    && headingOnlyInObjectCircumstance(question, primary.heading, primary)
    && !stored(primary);
  const lead = circumstancePrimary ? input.units.find((unit) => retained.has(unit.sectionId)) : undefined;
  const formerPrimary = lead ? primary : null;
  if (lead) primary = lead;
  if (failedStoredMark(primary) && question) {
    const identified = input.units.find((unit) => unit.sectionId !== primary!.sectionId
      && unitsAreNeighbours(unit, primary!)
      && questionNamesHeading(question, unit.heading, [], unit));
    if (identified) primary = identified;
  }
  const beside = (unit: T) => unit.sectionId !== primary.sectionId && unitsAreNeighbours(unit, primary);
  const strictPrimary = stored(primary) || carriedHeading(primary);
  const kept = input.units.filter((unit) => {
    if (unit.sectionId === primary.sectionId) return true;
    if (retained.has(unit.sectionId)) return true;
    if (formerPrimary && unit.sectionId !== formerPrimary.sectionId && unitsAreNeighbours(unit, formerPrimary) && !input.qualifies(unit)) return false;
    if (weakerStored(unit)) return false;
    if (stored(unit)) return true;
    // Only a stored mark that meets the revised stored-act reading omits a heading-identified neighbour.
    const headingOnlyNeighbour = slate.some((other) =>
      other.sectionId !== unit.sectionId && stored(other) && unitsAreNeighbours(unit, other));
    if (headingOnlyNeighbour) return false;
    // A neighbouring stored mark that fails the stored-act reading does not omit a heading-identified unit.
    const identifiedBesideFailedMark = failedStoredMark(primary) && Boolean(question)
      && questionNamesHeading(question, unit.heading, [], unit);
    if (identifiedBesideFailedMark && beside(unit)) return true;
    if (strictPrimary && beside(unit) && !input.qualifies(unit)) return false;
    return !beside(unit) || input.qualifies(unit);
  });
  const gate = input.gate;
  if (!gate) {
    if (!kept.some((unit) => unit.sectionId === primary.sectionId)) return kept;
    return [primary, ...kept.filter((unit) => unit.sectionId !== primary.sectionId)];
  }
  // A legacy choice stays only when it meets the gate or is retained by a gate-meeting carried unit,
  // or when its heading words are named together and no other unit meets the v12 gate.
  // The neighbour omissions above have already run and are not overridden here.
  const stays = (unit: T) => gate(unit) || retained.has(unit.sectionId) || legacyChoiceKept(unit);
  const ordered = !kept.some((unit) => unit.sectionId === primary.sectionId)
    ? kept
    : [primary, ...kept.filter((unit) => unit.sectionId !== primary.sectionId)];
  const gated = ordered.filter(stays);
  // A discovered unit that meets the gate is not dropped when no other gate-meeting unit remains.
  // Neighbour omissions stay when a stronger gate-meeting unit is still handed.
  if (gated.some((unit) => gate(unit))) return gated;
  const restored = input.units.filter((unit) => gate(unit) && !gated.some((item) => item.sectionId === unit.sectionId));
  const restoredLead = restored.find((unit) => stored(unit)) ?? restored[0];
  if (!restoredLead) return gated;
  return [restoredLead, ...restored.filter((unit) => unit.sectionId !== restoredLead.sectionId), ...gated];
}
