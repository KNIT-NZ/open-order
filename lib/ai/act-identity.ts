import { readFileSync } from "node:fs";
import { AUXILIARIES, CLOSED_CLASS, CONJUNCTIONS, MODALS, PREPOSITIONS } from "@/lib/closed-class.js";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";
import provisions from "@/lib/ai/operative-provision-data.json";
import { analyzeClause, lemmaOf } from "@/lib/ai/clause-analysis";
import { occurringSurface, structuredAskedActs, structuredGoverning, structuredRowDecides, type OperativeLike } from "@/lib/ai/structured-authority";

type AskedAct = { verb?: string | null; action?: string | null; object?: string | null };

/**
 * One procedural act. act_id is assigned. It is not built from a verb or an object spelling.
 * terms are the phrases that name that act.
 */
export type ProceduralAct = {
  act_id: string;
  terms: readonly string[];
  /** The broader inventory act this act is a kind of, when one is authored. */
  containing_act?: string;
};

export type Deontic = "must" | "must_not" | "may" | "may_not" | "nothing_requires" | "is" | "is_not";

export type OperativeProvision = {
  act_id: string;
  deontic: Deontic;
  /** The setting in which this provision regulates the act, in each authored wording. The act generally, when absent. */
  setting?: string | readonly string[];
  /** The point or points this provision decides, in each authored wording. */
  decides?: string | readonly string[];
  /** Every actor this provision gives the act to. One actor, or each of them. */
  actor?: string | readonly string[];
  /** The setting confines the act. A question recovers the row only when it places that setting. */
  setting_restricts?: boolean;
};

export type ProvisionCarrier = {
  sectionId?: string;
  sectionKey?: string;
  citationLabel?: string;
  sectionContent?: string | null;
  operativeProvisions?: readonly { act_id: string; deontic: string; setting?: string | readonly string[]; decides?: string | readonly string[] }[] | null;
};

const INVENTORY = inventoryData as ProceduralAct[];
const STORED = provisions as Record<string, OperativeProvision[]>;

/** Verbs whose infinitive ends in e, so the past drops that e. Used only to match a stored term. */
const E_FINAL = new Set([
  "move", "name", "state", "note", "close", "use", "require", "notice", "revoke", "include",
  "provide", "decide", "vote", "divide", "continue", "determine", "propose", "oppose",
  "prescribe", "approve", "observe", "declare", "become", "revise", "debate", "introduce",
  "conclude", "receive", "agree", "resume", "recognise", "recognize", "raise", "serve",
  "cause", "change", "complete", "exercise", "convene", "entitle", "leave", "require", "authorise", "authorize", "issue",
  "nominate", "contribute", "circulate", "authenticate", "involve", "create", "relate",
  "allocate", "disclose", "postpone", "exclude", "damage", "lodge", "discharge", "house",
]);

const IRREGULAR: Record<string, string> = {
  made: "make", held: "hold", left: "leave", given: "give", gave: "give", taken: "take", took: "take", taking: "take",
  sat: "sit", sits: "sit", laid: "lay", lay: "lie", found: "find", kept: "keep", meant: "mean", sent: "send",
  built: "build", felt: "feel", heard: "hear", lost: "lose", told: "tell", paid: "pay", said: "say",
  met: "meet", led: "lead", done: "do", seen: "see", known: "know", shown: "show", written: "write",
  spoke: "speak", spoken: "speak", began: "begin", begun: "begin", became: "become", came: "come",
  ran: "run", sought: "seek", taught: "teach", thought: "think", brought: "bring", caught: "catch",
  bought: "buy", stood: "stand", understood: "understand", withdrawn: "withdraw",
};

export function verbLemma(word: string): string {
  let value = word.toLowerCase().replace(/[^a-z]/g, "");
  if (IRREGULAR[value]) return IRREGULAR[value];
  if (value.endsWith("wn") && value.length > 5) value = value.slice(0, -1);
  let stripped = false;
  if (value.endsWith("ies") && value.length > 4) value = `${value.slice(0, -3)}y`;
  else if (value.endsWith("ied") && value.length > 4) value = `${value.slice(0, -3)}y`;
  else if (value.endsWith("ing") && value.length > 5) {
    value = value.slice(0, -3);
    stripped = true;
  } else if (value.endsWith("ed") && value.length > 4) {
    value = value.slice(0, -2);
    stripped = true;
  } else if (/(?:ches|shes|ses|xes|zes|ces)$/.test(value) && value.length > 4) {
    value = value.slice(0, -2);
  } else if (value.endsWith("s") && !value.endsWith("ss") && value.length > 4) {
    const minusS = value.slice(0, -1);
    const doubledS = minusS.endsWith("e") && minusS.at(-2) === "s" && minusS.at(-3) === "s";
    value = doubledS ? value.slice(0, -2) : minusS;
  }
  if (stripped) {
    const doubled = value.length > 3 ? value.at(-1) : "";
    if (doubled && doubled === value.at(-2) && !"aeioul".includes(doubled)) value = value.slice(0, -1);
  }
  if (E_FINAL.has(`${value}e`)) value = `${value}e`;
  return value;
}

function lemmas(text: string): string[] {
  const out: string[] = [];
  const words = String(text ?? "").toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/).filter((word) => word.length > 0);
  words.forEach((raw, index) => {
    if (raw === "be") {
      out.push("be");
      return;
    }
    if (raw.length < 3 || CLOSED_CLASS.has(raw)) return;
    const lemma = verbLemma(raw);
    if (lemma.length >= 3 && !CLOSED_CLASS.has(lemma)) out.push(lemma);
  });
  return out;
}

const CONTAINING = new Map<string, string>();
for (const entry of INVENTORY) {
  if (entry.containing_act) CONTAINING.set(entry.act_id, entry.containing_act);
}

type ActHit = { id: string; score: number; lemmas: readonly string[]; start: number };

/** Token index where a term's lemmas sit together, with no other content word between them. Latest such window. */
function tightStart(words: readonly string[], termWords: readonly string[]): number {
  let found = -1;
  for (let end = 0; end < words.length; end += 1) {
    const window: string[] = [];
    for (let start = end; start >= 0 && window.length <= termWords.length; start -= 1) {
      window.push(...lemmas(words[start] ?? ""));
      if (window.length !== termWords.length) continue;
      const same = termWords.every((part) => window.includes(part)) && window.every((part) => termWords.includes(part));
      if (same) found = start;
    }
  }
  return found;
}

/** A whose-noun that is the vote's own result is not the verb of another act. */
function resultNouns(phrase: string): Set<string> {
  const nouns = new Set<string>();
  const patterns = [/\bwhose\s+([a-z]+)/gi, /\b(?:the\s+)?([a-z]+)\s+of\s+which\b/gi];
  for (const pattern of patterns) {
    for (const match of phrase.matchAll(pattern)) {
      const noun = match[1] ?? "";
      const framed = pattern.source.includes("whose") ? `whose ${noun}` : `the ${noun} of which`;
      if (analyzeClause(framed).complement?.role === "result") nouns.add(lemmas(noun)[0] ?? noun);
    }
  }
  return nouns;
}

function actHits(phrase: string): ActHit[] {
  const words = wordsOf(phrase);
  const present = new Set(lemmas(phrase));
  if (present.size === 0) return [];
  const resultNoun = resultNouns(phrase);
  const found: ActHit[] = [];
  for (const entry of INVENTORY) {
    let best: ActHit | null = null;
    for (const term of entry.terms) {
      const termWords = lemmas(term);
      if (termWords.length < 1 || !termWords.every((word) => present.has(word))) continue;
      if (resultNoun.has(termWords[0] ?? "")) continue;
      const start = tightStart(words, termWords);
      const hit = { id: entry.act_id, score: termWords.length, lemmas: termWords, start };
      if (!best || hit.score > best.score || (hit.score === best.score && hit.start > best.start)) best = hit;
    }
    if (best) found.push(best);
  }
  return found;
}

/** A stored act is a kind of a broader act when the authored relation says so. Downward only. */
function isKindOf(kind: string, broader: string): boolean {
  const seen = new Set<string>();
  let current = CONTAINING.get(kind);
  while (current && !seen.has(current)) {
    if (current === broader) return true;
    seen.add(current);
    current = CONTAINING.get(current);
  }
  return false;
}

const YES_NO = /^(?:does|do|did|is|are|was|were|may|might|must|can|could|should|shall|will|would|has|have|had)\b/i;
/** The question itself begins here, including a wh-form. A leading circumstance is whatever precedes it. */
const QUESTION_START = /^(?:what|who|whom|whose|which|how|why|when|where|does|do|did|is|are|was|were|may|might|must|can|could|should|shall|will|would|has|have|had)\b/i;
/** A following subordinate clause. Coordinators stay in the asking clause. Drawn from the closed-class conjunctions. */
const SUBORDINATOR = /\b(?:after|although|because|case|despite|during|if|lest|once|provided|since|so|than|though|unless|until|when|whenever|where|wherever|whereas|whether|while|whilst|without)\b/gi;

const INVERSION_AUX = new Set(["does", "do", "did", "is", "are", "was", "were", "may", "might", "must", "can", "could", "should", "shall", "will", "would", "has", "have", "had"]);
const QUESTION_WORD = new Set(["what", "who", "whom", "whose", "which", "how", "why", "when", "where"]);
const PRONOUN = new Set(["it", "he", "she", "they", "we", "you", "i"]);

function bareWord(word: string): string {
  return word.toLowerCase().replace(/[^a-z]/g, "");
}

function participle(word: string): boolean {
  const bare = bareWord(word);
  return bare.endsWith("ing") || (bare.endsWith("ed") && bare.length > 4);
}

/** A non-finite verb, including an irregular participle such as spoken. */
function verbForm(word: string): boolean {
  const bare = bareWord(word);
  if (!bare) return false;
  return participle(word) || Object.prototype.hasOwnProperty.call(IRREGULAR, bare);
}

/** A finite lexical verb: its form is not the lemma, and it is not an auxiliary. */
function finiteVerb(word: string): boolean {
  const bare = bareWord(word);
  if (!bare || INVERSION_AUX.has(bare) || verbForm(word)) return false;
  const lemma = lemmas(word)[0];
  return Boolean(lemma && lemma !== bare);
}

const WH_SUBJECT = new Set(["what", "who", "whom", "whose", "which"]);

/**
 * The main clause is the question's own clause. That is an inverted auxiliary
 * before its subject, including a bare noun subject, or a wh-word that is itself
 * the subject of a finite verb. A leading circumstance stays in front of it.
 * A wh-word inside a clause that has already inverted is not a new main clause.
 */
function mainClause(question: string): { text: string; yesNo: boolean } | null {
  const trimmed = question.trim();
  const words = wordsOf(trimmed);
  let inversion = -1;
  for (let index = 0; index < words.length; index += 1) {
    if (!INVERSION_AUX.has(bareWord(words[index] ?? ""))) continue;
    const next = words[index + 1] ?? "";
    if (!next || participle(next)) continue;
    const nextBare = bareWord(next);
    const previous = words[index - 1] ?? "";
    const broke = previous.includes(",");
    const prevBare = bareWord(previous);
    const subjectBefore = !broke && prevBare.length > 0 && !QUESTION_WORD.has(prevBare) && !verbForm(previous)
      && (PRONOUN.has(prevBare) || lemmas(previous).length > 0);
    const newSubject = nextBare === "a" || nextBare === "an" || nextBare === "the" || PRONOUN.has(nextBare);
    // "of which are over" is a relative copula, not the question's inversion.
    const relativeCopula = (prevBare === "which" || prevBare === "who" || prevBare === "that") && !newSubject;
    // "there is a vacancy" is existential, inside the circumstance, not the question.
    if (relativeCopula || prevBare === "there" || (subjectBefore && !newSubject)) continue;
    const commaBefore = words.slice(0, index).some((word) => word.includes(","));
    if (commaBefore) {
      const earlier = inversion >= 0 ? (words[inversion] ?? "").replace(/[^a-z]/gi, "").toLowerCase() : "";
      if (earlier === "should" || inversion < 0) inversion = index;
      break;
    }
    if (inversion < 0) inversion = index;
  }
  let whSubject = -1;
  for (let index = 1; index < words.length; index += 1) {
    if (!WH_SUBJECT.has(bareWord(words[index] ?? ""))) continue;
    if (!finiteVerb(words[index + 1] ?? "")) continue;
    whSubject = index;
    break;
  }
  if (whSubject > 0 && (inversion < 0 || whSubject < inversion)) {
    const text = words.slice(whSubject).join(" ");
    if (text.length < trimmed.length) return { text, yesNo: false };
  }
  if (inversion >= 0) {
    const previous = words[inversion - 1] ?? "";
    const includeWh = QUESTION_WORD.has(bareWord(previous)) && !previous.includes(",");
    const start = includeWh ? inversion - 1 : inversion;
    const text = words.slice(start).join(" ");
    if (text.length < trimmed.length) return { text, yesNo: true };
  }
  return null;
}

/**
 * The clause that asks the question. It is the main clause. A leading circumstance stays outside it.
 */
function askingText(question: string): { text: string; yesNo: boolean } {
  const trimmed = question.trim();
  const asked = QUESTION_START.test(trimmed) || trimmed.includes("?");
  if (asked) {
    const main = mainClause(question);
    if (main) return main;
  }
  return { text: question, yesNo: YES_NO.test(trimmed) };
}

/** Word bounds of a stored term whose content words sit together. Latest such window. */
function tightBounds(words: readonly string[], termWords: readonly string[]): { start: number; end: number } | null {
  let found: { start: number; end: number } | null = null;
  for (let end = 0; end < words.length; end += 1) {
    const window: string[] = [];
    for (let start = end; start >= 0 && window.length <= termWords.length; start -= 1) {
      window.push(...lemmas(words[start] ?? ""));
      if (window.length !== termWords.length) continue;
      const same = termWords.every((part) => window.includes(part)) && window.every((part) => termWords.includes(part));
      if (same) found = { start, end };
    }
  }
  return found;
}

/** The subordinator at this character is inside a stored name that this text names. */
function subordinatorInStoredName(text: string, charIndex: number): boolean {
  const words = wordsOf(text);
  let from = 0;
  let wordIndex = -1;
  const lower = text.toLowerCase();
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? "";
    const at = lower.indexOf(word.toLowerCase(), from);
    if (at < 0) break;
    if (charIndex >= at && charIndex < at + word.length) {
      wordIndex = index;
      break;
    }
    from = at + word.length;
  }
  if (wordIndex < 0) return false;
  const marker = (words[wordIndex] ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (!marker) return false;
  const markerPattern = new RegExp(`\\b${marker}\\b`, "i");
  const present = new Set(lemmas(text));
  for (const entry of INVENTORY) {
    for (const term of entry.terms) {
      if (!markerPattern.test(term)) continue;
      const termWords = lemmas(term);
      if (termWords.length < 1 || !termWords.every((word) => present.has(word))) continue;
      const bounds = tightBounds(words, termWords);
      if (bounds && wordIndex >= bounds.start && wordIndex <= bounds.end) return true;
    }
  }
  return false;
}

/**
 * A following subordinate clause is outside the asking clause. A subordinator that
 * is part of the act's own stored name stays inside that clause. Once the clause
 * has named its act, a later finite clause does not decide that act, on a yes/no
 * question or a wh-form, whatever word introduces the later clause and whatever
 * verb it uses. The clause's own infinitive passive stays.
 */
function dropLaterFiniteClause(text: string): string {
  const prefix = askingPrefix(text);
  if (actHits(prefix).length === 0) return text;
  const words = wordsOf(text);
  const start = wordsOf(prefix).length;
  for (let index = start; index < words.length; index += 1) {
    const word = words[index] ?? "";
    const bare = bareWord(word);
    if (bare === "be" || verbForm(word)) continue;
    if (!INVERSION_AUX.has(bare) && !finiteVerb(word)) continue;
    const before = words.slice(0, index).join(" ");
    const at = text.toLowerCase().indexOf(bare, before.length);
    if (at > 0 && !subordinatorInStoredName(text, at)) return before.trim();
  }
  return text;
}

function withoutFollowingCircumstance(text: string, yesNo: boolean): string {
  let cut = text;
  const conditional = text.match(/\bshould\s+(?:the|a|an)\s+[a-z]/i);
  if (conditional && conditional.index && conditional.index > 0) {
    const before = text.slice(0, conditional.index).trim();
    if (before) cut = before;
  }
  for (const marker of cut.matchAll(SUBORDINATOR)) {
    const index = marker.index ?? 0;
    if (index === 0) continue;
    const word = (marker[0] ?? "").toLowerCase();
    if (!yesNo && word !== "while" && word !== "whilst" && word !== "during" && word !== "when") continue;
    if (subordinatorInStoredName(text, index)) continue;
    const before = text.slice(0, index).trim();
    if (!before) continue;
    if (!yesNo && actHits(before).length === 0) continue;
    cut = before;
    break;
  }
  return dropLaterFiniteClause(cut);
}

function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter((word) => word.length > 0);
}

const TERM_LEMMAS: readonly (readonly string[])[] = INVENTORY.flatMap((entry) =>
  entry.terms.map((term) => lemmas(term)).filter((words) => words.length > 0));

/** A closed-class word, or a word that still belongs to a longer name of the act already named. */
function staysWithAct(best: ActHit, word: string): boolean {
  const got = lemmas(word);
  if (got.length === 0) return true;
  return got.every((lemma) => TERM_LEMMAS.some((term) => term.length > best.score
    && best.lemmas.every((part) => term.includes(part))
    && term.includes(lemma)));
}

function compatible(best: ActHit, hit: ActHit): boolean {
  const hitHasBest = best.lemmas.every((word) => hit.lemmas.includes(word));
  const bestHasHit = hit.lemmas.every((word) => best.lemmas.includes(word));
  return hitHasBest || bestHasHit;
}

/**
 * The prefix of the asking clause that names its act. Words after that prefix
 * stay only while they lengthen that same act. A later term that does not
 * lengthen it is a circumstance and is left out.
 */
function askingPrefix(text: string): string {
  const words = wordsOf(text);
  if (words.length === 0) return text;
  let anchorEnd = -1;
  let anchor: ActHit[] = [];
  for (let index = 0; index < words.length; index += 1) {
    const hits = actHits(words.slice(0, index + 1).join(" "));
    if (hits.length === 0) continue;
    anchorEnd = index;
    anchor = hits;
    break;
  }
  if (anchorEnd < 0) return text;
  let end = anchorEnd;
  for (let index = anchorEnd + 1; index < words.length; index += 1) {
    const best = anchor.reduce((left, right) => (left.score >= right.score ? left : right));
    const word = words[index] ?? "";
    // A word that does not itself lengthen the act still belongs to the name when a
    // later word does: the longer name is split, including by a passive. A following
    // circumstance has no such later word.
    if (!staysWithAct(best, word)) {
      const laterExtends = words.slice(index + 1).some((later) => lemmas(later).length > 0 && staysWithAct(best, later));
      if (!laterExtends) break;
    }
    end = index;
    const hits = actHits(words.slice(0, index + 1).join(" "));
    const kept = hits.filter((hit) => compatible(best, hit));
    if (kept.length > 0) anchor = kept;
  }
  return words.slice(0, end + 1).join(" ");
}

function chooseAct(candidates: readonly ActHit[]): string | null {
  const present = new Set(candidates.map((hit) => hit.id));
  const narrowed = candidates.filter((hit) => !candidates.some((other) => other.id !== hit.id && present.has(other.id) && isKindOf(other.id, hit.id)));
  let best: ActHit | null = null;
  for (const hit of narrowed) {
    if (!best || hit.score > best.score || (hit.score === best.score && hit.start > best.start)) best = hit;
  }
  return best?.id ?? null;
}

/**
 * The inventory act named by the clause that asks the question, wherever that
 * clause sits. A term that occurs only in a circumstance or a condition does
 * not decide the act, before or after that clause. When the asking clause names
 * no act, a circumstance term does not decide it either.
 * A named kind of a broader act is that kind. The broader act is used when the
 * phrase names only the broader act.
 */
const AGENT = new Set(["member", "speaker", "minister", "house", "committee", "chairperson", "clerk"]);

/**
 * The person who performs the act is not a word of the act's name.
 * That person may sit before the act's verb under does, may, can, is, or no auxiliary.
 */
/** Token span of a stored name whose content words occur in order. */
function nameSpan(words: readonly string[], term: readonly string[]): { start: number; end: number } | null {
  let matched = 0;
  let start = -1;
  for (let index = 0; index < words.length; index += 1) {
    const lemma = lemmas(words[index] ?? "")[0];
    if (!lemma) continue;
    if (lemma === term[matched]) {
      if (matched === 0) start = index;
      matched += 1;
      if (matched === term.length) return { start, end: index };
    } else if (matched > 0) {
      matched = lemma === term[0] ? 1 : 0;
      start = matched === 1 ? index : -1;
    }
  }
  return null;
}

function insideStoredName(words: readonly string[], index: number): boolean {
  const present = new Set(lemmas(words.join(" ")));
  return TERM_LEMMAS.some((term) => term.length > 1 && term.every((part) => present.has(part)) && (() => {
    const span = nameSpan(words, term);
    return Boolean(span && index >= span.start && index <= span.end);
  })());
}

function withoutAgentSubject(text: string): string | null {
  if (!QUESTION_START.test(text.trim()) && !text.includes("?")) return null;
  const words = wordsOf(text);
  const present = new Set(lemmas(text));
  const drop = new Set<number>();
  for (let index = 0; index < words.length; index += 1) {
    const lemma = lemmas(words[index] ?? "")[0];
    const namesAct = Boolean(lemma) && TERM_LEMMAS.some((term) => term[0] === lemma && term.every((part) => present.has(part)));
    if (!namesAct) continue;
    let cursor = index - 1;
    while (cursor >= 0) {
      const earlier = lemmas(words[cursor] ?? "")[0];
      if (earlier && earlier !== "able") break;
      cursor -= 1;
    }
    const role = lemmas(words[cursor] ?? "")[0];
    if (cursor < 0 || !role || !AGENT.has(role) || insideStoredName(words, cursor)) continue;
    drop.add(cursor);
    const determiner = (words[cursor - 1] ?? "").toLowerCase().replace(/[^a-z]/g, "");
    if (determiner === "a" || determiner === "an" || determiner === "the") drop.add(cursor - 1);
  }
  if (drop.size === 0) return null;
  return words.filter((_, index) => !drop.has(index)).join(" ");
}

/**
 * A for-phrase names a further act of this clause when it is the whole complement
 * of a stored name built as a verb plus for, or when asking or calling takes a
 * stored act as its object even if that act's own verb is different. A for-phrase
 * that only states the occasion of an act the clause already names does not, and
 * neither does a for-phrase in a later clause.
 */
/** The first question, before a coordinated second question. */
function firstQuestion(text: string): string {
  const cut = text.search(/,\s*and\s+(?:what|who|whom|whose|which|how|why|when|where|may|might|must|can|could|should|shall|will|would|does|do|did|is|are|was|were)\b/i);
  return cut > 0 ? text.slice(0, cut).trim() : text;
}

const BE_FORM = new Set(["be", "is", "are", "was", "were", "been", "being"]);

/** The verb the asking clause itself uses: its passive participle, or the verb after the subject. */
function clauseVerb(text: string): string | null {
  if (!QUESTION_START.test(text.trim()) && !text.includes("?")) return null;
  const able = text.match(/\bable\s+to\s+([A-Za-z]+)/);
  if (able) {
    const lemma = lemmas(able[1] ?? "")[0];
    if (lemma && TERM_LEMMAS.some((term) => term[0] === lemma)) return lemma;
  }
  const words = wordsOf(text);
  let aux = -1;
  for (let index = 0; index < words.length; index += 1) {
    if (INVERSION_AUX.has(bareWord(words[index] ?? ""))) { aux = index; break; }
  }
  if (aux >= 0 && BE_FORM.has(bareWord(words[aux] ?? ""))) {
    let participleVerb: string | null = null;
    for (let index = aux + 1; index < words.length; index += 1) {
      const word = words[index] ?? "";
      if (!verbForm(word) && !bareWord(word).endsWith("ed")) continue;
      const lemma = lemmas(word)[0];
      if (lemma) participleVerb = lemma;
    }
    if (participleVerb) return participleVerb;
  }
  for (let index = 0; index < words.length; index += 1) {
    if (bareWord(words[index] ?? "") !== "be") continue;
    const next = words[index + 1] ?? "";
    if (!verbForm(next) && !bareWord(next).endsWith("ed")) continue;
    const lemma = lemmas(next)[0];
    if (lemma) return lemma;
  }
  for (let index = aux + 1; index < words.length; index += 1) {
    const lemma = lemmas(words[index] ?? "")[0];
    if (!lemma || AGENT.has(lemma)) continue;
    if (TERM_LEMMAS.some((term) => term[0] === lemma)) return lemma;
  }
  return null;
}

/** change names amend when the clause uses that other verb for the same object. */
const OTHER_VERB: Record<string, string> = { change: "amend" };

function otherVerbActs(text: string, verb: string | null): ActHit[] {
  const stored = verb ? OTHER_VERB[verb] : undefined;
  if (!verb || !stored) return [];
  const present = new Set(lemmas(text));
  if (TERM_LEMMAS.some((term) => term[0] === verb && term.every((part) => present.has(part)))) return [];
  const found: ActHit[] = [];
  for (const entry of INVENTORY) {
    for (const term of entry.terms) {
      const parts = lemmas(term);
      if (parts[0] !== stored || parts.length < 2) continue;
      if (!parts.slice(1).every((part) => present.has(part))) continue;
      if (found.some((hit) => hit.id === entry.act_id)) continue;
      found.push({ id: entry.act_id, score: parts.length, lemmas: parts, start: 0 });
    }
  }
  return found;
}

function actsIn(text: string): ActHit[] {
  return actHits(text);
}

/** Words that only say a named kind is taking place, in whatever wording. They are not part of its object. */
const RETIRED_OCCURRING = new Set(["way", "progress", "place", "take", "tak", "ongoing", "ongo", "occur"]);

function authorityRecoveryOn(): boolean {
  return process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1";
}

function occurringWords(): Set<string> {
  return RETIRED_OCCURRING;
}

function namesStoredAct(verb: string, objectWords: readonly string[]): boolean {
  if (!verb || objectWords.length === 0) return false;
  return INVENTORY.some((entry) => entry.terms.some((term) => {
    const parts = lemmas(term);
    return parts[0] === verb && objectWords.every((word) => parts.includes(word));
  }));
}

/**
 * The predicate says this kind is occurring: it happens, proceeds, continues, goes on,
 * or is in session, or it uses a stored taking-place word. Ending in -ing or -s does not.
 */
function saysOccurring(raw: string, objectWords: readonly string[], leading: string): boolean {
  const bare = raw.toLowerCase().replace(/[^a-z]/g, "");
  const lemma = lemmas(raw)[0] ?? bare;
  const text = leading.toLowerCase();
  if (!authorityRecoveryOn()) return retiredOccurring(lemma, bare, objectWords, text);
  return catalogOccurring(lemma, bare, objectWords, text);
}

function retiredOccurring(lemma: string, bare: string, objectWords: readonly string[], text: string): boolean {
  const words = occurringWords();
  if (words.has(lemma) || words.has(bare)) return true;
  if ([...words].some((word) => word.length >= 3 && lemma.endsWith(word) && lemma !== word)) return true;
  if (namesStoredAct(lemma, objectWords)) return false;
  if ((lemma === "go" || bare === "going" || bare === "goes") && /\b(?:going|goes|go)\s+on\b/.test(text)) return true;
  if (lemma === "session" && /\bin\s+session\b/.test(text)) return true;
  if (lemma === "run" || bare === "running" || bare === "runs") {
    if (/\b(?:may|might|could|would|shall|will)\b/i.test(text) || /\b(?:about|going|due)\s+to\b/i.test(text)) return false;
    return true;
  }
  if (lemma === "course" && /\bruns?\s+its\s+course\b/.test(text)) return true;
  return lemma === "happen" || lemma === "proceed" || lemma === "continue";
}

function catalogOccurring(lemma: string, bare: string, objectWords: readonly string[], text: string): boolean {
  for (const form of occurringSurface()) {
    const parts = form.split(" ");
    if (parts.length === 1) {
      if (parts[0] === lemma || parts[0] === bare) return true;
      continue;
    }
    if (parts[0] !== lemma && parts[0] !== bare && !bare.startsWith(parts[0])) continue;
    const rest = parts.slice(1).join(" ");
    if (rest && (text.includes(`${parts[0]} ${rest}`) || text.includes(`${bare} ${rest}`))) return true;
  }
  if (namesStoredAct(lemma, objectWords)) return false;
  return false;
}

/**
 * A direct kind of the asked act whose object the circumstance names.
 * Words that only say the kind is occurring are not part of that object, so they
 * do not stop the circumstance from naming the kind. An exact object still wins.
 */
/** The clause that names these object words. A later clause does not qualify them. */
function holdingClause(text: string, needed: readonly string[]): string {
  const pieces = text.split(/,|(?=\b(?:if|who|which)\b)/i);
  const hit = pieces.find((piece) => {
    const words = new Set(lemmas(piece));
    return needed.length > 0 && needed.every((word) => words.has(word));
  });
  return hit ?? text;
}

function objectKind(leading: string, mainAct: string): string | null {
  const words = [...new Set(lemmas(leading).filter((word) => !AGENT.has(word) && !occurringWords().has(word)))];
  if (words.length === 0) return null;
  const namedAct = new Set((INVENTORY.find((item) => item.act_id === mainAct)?.terms ?? []).flatMap((term) => lemmas(term)));
  let best: string | null = null;
  let bestExtras = Number.POSITIVE_INFINITY;
  let bestLength = 0;
  for (const entry of INVENTORY) {
    if (CONTAINING.get(entry.act_id) !== mainAct) continue;
    for (const term of entry.terms) {
      const rest = lemmas(term).slice(1);
      if (rest.length === 0 || !rest.every((word) => words.includes(word))) continue;
      const clause = holdingClause(leading, rest);
      const voteKind = (rest.includes("party") || rest.includes("personal")) && rest.includes("vote")
        ? (rest.includes("personal") ? "personal" : "party")
        : null;
      if (voteKind && voteIsClosed(clause, voteKind)) continue;
      const occurringNow = voteKind != null && votePredicateNow(clause, voteKind);
      const clauseWords = [...new Set(lemmas(clause).filter((word) => !AGENT.has(word) && !occurringWords().has(word)))];
      const extras = clauseWords.filter((word) => !rest.includes(word));
      // A word of the act already named, or a word that says something other than that the
      // kind is occurring, is part of the circumstance and stops this kind.
      // A word in another clause does not. The predicate of a vote that is occurring now does not.
      const rawWords = clause.toLowerCase().split(/[^a-z'’]+/).filter((word) => word.length > 0);
      const occurring = (lemma: string) => rawWords.some((word) => (lemmas(word)[0] ?? "") === lemma && saysOccurring(word, rest, clause));
      if (!occurringNow && extras.some((word) => namedAct.has(word) || !occurring(word))) continue;
      if (extras.length < bestExtras || (extras.length === bestExtras && rest.length > bestLength)) {
        best = entry.act_id;
        bestExtras = extras.length;
        bestLength = rest.length;
      }
    }
  }
  return best;
}

function leadingKind(question: string, mainText: string, mainAct: string): string | null {
  const at = question.toLowerCase().indexOf(mainText.toLowerCase());
  if (at <= 0) return null;
  const leading = question.slice(0, at);
  const main = actsIn(mainText).find((hit) => hit.id === mainAct) ?? actsIn(leading).find((hit) => hit.lemmas.includes("vote") && hit.id === mainAct);
  const mainLemmas = main?.lemmas ?? [];
  if (mainLemmas.length === 0) {
    const entry = INVENTORY.find((item) => item.act_id === mainAct);
    const shortest = entry?.terms.map((term) => lemmas(term)).sort((left, right) => left.length - right.length)[0] ?? [];
    if (shortest.length === 0) return objectKind(leading, mainAct);
    const kind = actsIn(leading).find((hit) => (isKindOf(hit.id, mainAct) || shortest.every((word) => hit.lemmas.includes(word))) && hit.lemmas.length > shortest.length);
    return kind?.id ?? objectKind(leading, mainAct);
  }
  const kind = actsIn(leading).find((hit) => hit.id !== mainAct && (isKindOf(hit.id, mainAct) || mainLemmas.every((word) => hit.lemmas.includes(word))) && hit.lemmas.length > mainLemmas.length);
  return kind?.id ?? objectKind(leading, mainAct);
}

/** Offices of the House, longest first so a modified office is read before the shorter one. */
const HOUSE_OFFICES = ["acting chairperson", "assistant speaker", "deputy speaker", "chairperson", "speaker"];

/** The office word, with a straight or curly possessive removed. */
function officeToken(word: string): string {
  return word.toLowerCase().replace(/['’]s$/i, "").replace(/[^a-z]/g, "");
}

/** A House office occupies these words, longest office first. */
function officeCovers(words: readonly string[], index: number): boolean {
  return HOUSE_OFFICES.some((office) => {
    const parts = office.split(" ");
    if (index < 0 || index + parts.length > words.length) return false;
    return parts.every((part, offset) => {
      const token = officeToken(words[index + offset] ?? "");
      return token === part || token === `${part}s`;
    });
  });
}

/**
 * The office is the office elected when it is the complement or the modifier of
 * election. A later clause, and an election modified by something other than that
 * office, do not elect the office.
 */
function officeSpan(words: readonly string[], start: number): number {
  for (const name of HOUSE_OFFICES) {
    const parts = name.split(" ");
    if (parts.every((part, offset) => {
      const token = officeToken(words[start + offset] ?? "");
      return token === part || token === `${part}s`;
    })) return parts.length;
  }
  return 0;
}

/**
 * The word names this House. The reading's complement says whether that word is
 * this House's name. A different body, and a past office, are not.
 */
function namesThisHouse(word: string): boolean {
  return analyzeClause(word).complement?.house === true;
}

/**
 * The office is an office of another body when the complement attached to it,
 * whatever attaches it, is not this House.
 */
function officeOfAnotherBody(words: readonly string[], at: number): boolean {
  let start = -1;
  let span = 0;
  for (let index = 0; index <= at; index += 1) {
    const length = officeSpan(words, index);
    if (length > span && index + length - 1 >= at) {
      start = index;
      span = length;
    }
  }
  if (start < 0) return false;
  const phrase = words.slice(Math.max(0, start - 6), Math.min(words.length, start + span + 12)).join(" ");
  return analyzeClause(phrase).complement?.house === false;
}

function houseOfficeElection(text: string): boolean {
  const words = wordsOf(text);
  const link = new Set(["of", "for", "a", "an", "the"]);
  for (let index = 0; index < words.length; index += 1) {
    if (!/^elections?$/.test(bareWord(words[index] ?? ""))) continue;
    let modifier = index - 1;
    while (modifier >= 0 && link.has(bareWord(words[modifier] ?? "")) && bareWord(words[modifier] ?? "") !== "of" && bareWord(words[modifier] ?? "") !== "for") modifier -= 1;
    const modifiedByOffice = HOUSE_OFFICES.some((office) => officeCovers(words, modifier - office.split(" ").length + 1));
    const modifierWord = bareWord(words[modifier] ?? "");
    if (modifier >= 0 && modifierWord && !CLOSED_CLASS.has(modifierWord) && !modifiedByOffice) continue;
    if (modifiedByOffice && !officeOfAnotherBody(words, modifier)) return true;
    let after = index + 1;
    while (after < words.length) {
      const word = bareWord(words[after] ?? "");
      if (!link.has(word) && !namesThisHouse(word) && word !== "te") break;
      after += 1;
    }
    if (officeCovers(words, after) && !officeOfAnotherBody(words, after)) return true;
  }
  return false;
}

/**
 * An election is one the House holds only when it is an election of an office of the House.
 * Plural elections is still an election. An act whose own stored name is that election is not placed in another one.
 */
function electionTheHouseDoesNotHold(text: string, act: string): boolean {
  if (!/\belections?\b/i.test(text)) return false;
  if (houseOfficeElection(text)) return false;
  const present = new Set(lemmas(text));
  const entry = INVENTORY.find((item) => item.act_id === act);
  return !entry?.terms.some((term) => /\belections?\b/i.test(term) && lemmas(term).every((word) => present.has(word)));
}

/** A proxy vote the leading circumstance places during a party vote or a personal vote. */
function proxyPlaced(question: string, mainText: string, mainAct: string): string | null {
  if (mainAct !== "pa-405") return null;
  const at = question.toLowerCase().indexOf(mainText.toLowerCase());
  if (at <= 0) return null;
  const place = objectKind(question.slice(0, at), "pa-14");
  if (place !== "pa-54" && place !== "pa-55") return null;
  for (const entry of INVENTORY) {
    if (CONTAINING.get(entry.act_id) !== place) continue;
    if (entry.terms.some((term) => lemmas(term).includes("proxy"))) return entry.act_id;
  }
  return null;
}

function placedOutsideHouse(text: string, act: string): boolean {
  if (!/\boutside\b[\s\S]{0,40}\bhouse\b/i.test(text)) return false;
  const present = new Set(lemmas(text));
  const entry = INVENTORY.find((item) => item.act_id === act);
  return !entry?.terms.some((term) => {
    const parts = lemmas(term);
    return parts.length > 0 && parts.every((word) => present.has(word)) && [...present].every((word) => parts.includes(word) || AGENT.has(word));
  });
}

function furtherActs(text: string): ActHit[] {
  const clause = firstQuestion(text);
  const match = clause.match(/\bfor\s+(.+)$/i);
  if (!match || match.index == null) return [];
  const purpose = match[1] ?? "";
  const words = new Set(lemmas(purpose));
  if (words.size === 0) return [];
  const before = clause.slice(0, match.index);
  const lead = lemmas(before).at(-1);
  const asksOrCalls = lead === "ask" || lead === "call";
  const occasion = actHits(before).some((hit) => hit.lemmas[0] !== "ask" && hit.lemmas[0] !== "call");
  const found: ActHit[] = [];
  for (const entry of INVENTORY) {
    for (const term of entry.terms) {
      const parts = lemmas(term);
      const rest = parts.slice(1);
      if (rest.length !== words.size || !rest.every((word) => words.has(word))) continue;
      const builtWithFor = /\bfor\b/i.test(term);
      if (!builtWithFor && !(asksOrCalls && !occasion)) continue;
      if (found.some((hit) => hit.id === entry.act_id)) continue;
      found.push({ id: entry.act_id, score: parts.length, lemmas: parts, start: 0 });
    }
  }
  return found;
}

function resolveClause(text: string): string | null {
  const prefix = askingPrefix(text);
  const named = actHits(prefix);
  const further = furtherActs(text).filter((hit) => !named.some((have) => have.id === hit.id));
  const verb = clauseVerb(text);
  const verbAligned = verb == null ? [] : actHits(text).filter((hit) => hit.lemmas[0] === verb);
  const candidates = further.length > 0
    ? [...named, ...further]
    : verbAligned.length > 0
      ? verbAligned
      : [...named, ...otherVerbActs(text, verb)];
  if (candidates.length === 0) return null;
  return chooseAct(candidates);
}

export function resolveActId(phrase: string): string | null {
  const clauseAnalysis = analyzeClause(phrase);
  const asking = askingText(phrase);
  const focused = firstQuestion(asking.text);
  const clause = withoutFollowingCircumstance(focused, asking.yesNo || focused !== asking.text);
  const predicate = withoutAgentSubject(clause);
  const byNoun = /^(?:is|are|was|were)\b/i.test(clause.trim()) || /\b(?:is|are)\s+there\b/i.test(clause);
  const main = (predicate && resolveClause(predicate)) || resolveClause(clause) || (byNoun ? nounOfAct(clause) : null);
  const office = clauseAnalysis.complement?.role === "office" ? appointedOffice(clause) : null;
  // Bare suspending of the proceedings is the committee's act only while the House
  // is in committee. A circumstance that the House has been in committee does not place it there.
  let chosen = office ?? main;
  // "in committee" elsewhere is not the name "proceedings of the committee".
  // That name is this act. A bare suspending is this act only while the House is in committee now.
  if (chosen === "pa-705" && !/\bproceedings\s+of\s+(?:the\s+)?committee\b/i.test(phrase) && !placedInWholeCommittee(phrase)) chosen = null;
  if (!chosen) return suspendsInWholeCommittee(phrase);
  if (!chosen || placedOutsideHouse(clause, chosen) || electionTheHouseDoesNotHold(phrase, chosen)) return null;
  const resolved = proxyPlaced(phrase, focused, chosen) ?? leadingKind(phrase, focused, chosen) ?? objectKind(clause, chosen) ?? chosen;
  // Putting a question to a person asks a question. The complement is that person. It is not putting the question on a motion.
  if ((resolved === "pa-18" || resolved == null) && clauseAnalysis.complement?.role === "recipient") return "pa-79";
  // "A personal vote is being taken" predicates the vote. It is not the act of taking the votes.
  if (resolved === "pa-109") {
    const personal = voteClause(phrase, "personal");
    const party = voteClause(phrase, "party");
    if (personal) return votePredicateNow(personal, "personal") ? "pa-55" : null;
    if (party) return votePredicateNow(party, "party") ? "pa-54" : null;
  }
  return resolved;
}

/** Electing an office asks the stored appointing or electing of that office, the longer office first. */
function appointedOffice(text: string): string | null {
  const present = new Set(lemmas(text));
  if (present.has("vote") || present.has("cast")) return null;
  if (analyzeClause(text).complement?.role !== "office") return null;
  let best: { id: string; length: number } | null = null;
  for (const entry of INVENTORY) {
    for (const term of entry.terms) {
      const parts = lemmas(term);
      if (parts[0] !== "appoint" && parts[0] !== "elect") continue;
      const rest = parts.slice(1);
      if (rest.length < 2 || !rest.every((word) => present.has(word))) continue;
      if (!best || rest.length > best.length) best = { id: entry.act_id, length: rest.length };
    }
  }
  return best?.id ?? null;
}

/** The noun of a stored act, when the clause names that act's object and not a different verb. */
function deverbal(word: string): string | null {
  const bare = word.toLowerCase().replace(/[^a-z]/g, "");
  const appointed = bare === "appointment";
  if (!appointed && (!bare.endsWith("ion") || bare.length < 5)) return null;
  const stems = appointed
    ? ["appoint"]
    : bare.endsWith("tion")
    ? [bare.slice(0, -4), `${bare.slice(0, -4)}e`, bare.slice(0, -3)]
    : [bare.slice(0, -3), `${bare.slice(0, -3)}e`];
  for (const candidate of stems) {
    if (INVENTORY.some((entry) => entry.terms.some((term) => lemmas(term)[0] === candidate))) return candidate;
  }
  return null;
}

function nounOfAct(text: string): string | null {
  const present = new Set(lemmas(text));
  let best: { id: string; length: number } | null = null;
  for (const word of present) {
    const verb = deverbal(word);
    if (!verb) continue;
    for (const entry of INVENTORY) {
      for (const term of entry.terms) {
        const parts = lemmas(term);
        if (parts[0] !== verb) continue;
        const rest = parts.slice(1).filter((item) => !AGENT.has(item));
        if (rest.length === 0 || !rest.every((item) => present.has(item))) continue;
        if (!best || rest.length > best.length) best = { id: entry.act_id, length: rest.length };
      }
    }
  }
  if (best) return best.id;
  for (const entry of INVENTORY) {
    for (const term of entry.terms) {
      const parts = lemmas(term);
      const rest = parts.slice(1).filter((word) => !AGENT.has(word));
      if (rest.length < 2 || !rest.every((word) => present.has(word))) continue;
      if (parts[0] && present.has(parts[0])) continue;
      if (!best || rest.length > best.length) best = { id: entry.act_id, length: rest.length };
    }
  }
  return best?.id ?? null;
}

/**
 * The asked act, resolved from the act the question itself asks about.
 * A planner act does not override the question.
 */
export function askedActId(_planner: AskedAct, question: string): string | null {
  return resolveActId(question);
}

/** True when the stored act is the asked act, or a kind of the asked act. Not the reverse, and not a sibling. */
export function actContainsAskedAct(storedActId: string, asked: string): boolean {
  return storedActId === asked || isKindOf(storedActId, asked);
}

/** Provisions that carry a stored act identity. Each section is counted once. */
export function storedProvisionCount(): number {
  let count = 0;
  for (const [key, rows] of Object.entries(STORED)) {
    if (!key.startsWith("so-") && !key.startsWith("appendix-") && !/^\d+\/\d+$/.test(key)) continue;
    count += rows.length;
  }
  return count;
}

const SECTION_KEY = /^(?:so-|sr-|appendix-)/;

/** Citations whose stored provisions govern the asked act. Section keys are not citations. */
export function governingCitations(planner: AskedAct, question: string): string[] {
  return structuredGoverning(question);
}

export function provisionsFor(unit: ProvisionCarrier): readonly { act_id: string; deontic: string; setting?: string | readonly string[]; decides?: string | readonly string[] }[] {
  if (unit.operativeProvisions && unit.operativeProvisions.length > 0) return unit.operativeProvisions;
  for (const key of [unit.sectionKey, unit.sectionId, unit.citationLabel]) {
    if (!key) continue;
    const found = STORED[key];
    if (found && found.length > 0) return found;
  }
  return [];
}

function questionHas(question: string, phrase: string): boolean {
  const have = new Set(lemmas(question));
  const need = lemmas(phrase);
  return need.length > 0 && need.every((word) => have.has(word));
}

/** Closed-class words that place an act in a setting. Content words alone do not. */
const PLACING = new Set(["once", "before", "after", "while", "whilst", "during", "when", "whenever", "where", "wherever", "within", "until", "into", "in", "on"]);

function placingWords(phrase: string): string[] {
  return phrase.toLowerCase().split(/[^a-z]+/).filter((word) => PLACING.has(word));
}

/** Content words of the question that are not the asked act and not the person who performs it. */
function pointWords(question: string, asked: string): string[] {
  const entry = INVENTORY.find((item) => item.act_id === asked);
  const have = new Set(lemmas(question));
  const named = entry?.terms.map((term) => lemmas(term)).filter((parts) => parts.every((word) => have.has(word))) ?? [];
  const actWords = new Set(named.sort((left, right) => right.length - left.length)[0] ?? []);
  return lemmas(question).filter((word) => !actWords.has(word) && !AGENT.has(word));
}

/** If states a when-setting. Once, or the election already done, states an after-setting. */
function placingHeld(question: string, word: string, phrase: string): boolean {
  const raw = new Set(question.toLowerCase().split(/[^a-z]+/));
  if (raw.has(word)) return true;
  if (word === "when" && raw.has("if")) return true;
  if (word === "after" && raw.has("once")) return true;
  return word === "after" && /\belect/.test(phrase) && /\b(?:elected|electing|elects)\b/i.test(question);
}

function settingStated(question: string, setting: string | readonly string[]): boolean {
  const phrases = typeof setting === "string" ? [setting] : setting;
  return phrases.some((phrase) => {
    const have = new Set(lemmas(question));
    const need = lemmas(phrase);
    const missing = need.filter((word) => !have.has(word) && !(word.startsWith("vacan") && [...have].some((got) => got.startsWith("vacan"))));
    return need.length > 0 && missing.every((word) => word === "time") && placingWords(phrase).every((word) => placingHeld(question, word, phrase));
  });
}

function contrastStem(word: string): string | null {
  if (word.startsWith("separat")) return "separate";
  if (word.startsWith("differ")) return "different";
  return null;
}

function votingWord(word: string): boolean {
  return word === "cast" || word === "vote";
}

function placerRelation(word: string): string {
  if (word === "during" || word === "while" || word === "whilst") return "current";
  if (word === "when" || word === "whenever") return "time";
  if (word === "where" || word === "wherever") return "location";
  if (word === "in" || word === "on" || word === "into" || word === "within") return "location";
  if (word === "after") return "ended";
  if (word === "before") return "prior";
  return word;
}

/**
 * A placing word satisfies the decided point only in the same relation.
 * A time word does not satisfy a place word. A word that says the occasion has
 * ended does not place the act in that occasion. A preposition whose complement
 * is the occasion does place it there.
 */
function placersSatisfied(question: string, wording: string, placers: readonly string[], raw: Set<string>): boolean {
  if (placers.length === 0) return true;
  if (placers.every((word) => raw.has(word))) return true;
  const questionPlacers = [...raw].filter((word) => PLACING.has(word));
  const sameRelation = placers.every((decided) => questionPlacers.some((got) => placerRelation(decided) === placerRelation(got)));
  if (sameRelation && placers.every((word) => placerRelation(word) === "current" || placerRelation(word) === "time")) return true;
  if (!placers.every((word) => placerRelation(word) === "current")) return false;
  const parts = wording.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 0);
  const at = parts.findIndex((word) => placerRelation(word) === "current");
  const occasion = lemmas(parts.slice(at + 1).join(" "));
  if (occasion.length === 0) return false;
  const words = question.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 0);
  for (let index = 0; index < words.length; index += 1) {
    if ((lemmas(words[index] ?? "")[0] ?? "") !== occasion[0]) continue;
    let cursor = index;
    const fits = occasion.every((need) => {
      while (cursor < words.length && CLOSED_CLASS.has(words[cursor] ?? "") && (lemmas(words[cursor] ?? "")[0] ?? "") !== need) cursor += 1;
      if ((lemmas(words[cursor] ?? "")[0] ?? "") !== need) return false;
      cursor += 1;
      return true;
    });
    if (!fits) continue;
    let intro = index - 1;
    while (intro >= 0 && (words[intro] === "a" || words[intro] === "an" || words[intro] === "the")) intro -= 1;
    const word = words[intro] ?? "";
    if (word === "after" || word === "before" || word === "until" || word === "once") return false;
    if (placerRelation(word) === "current" || placerRelation(word) === "location") return true;
    if (CLOSED_CLASS.has(word) && !PLACING.has(word)) return true;
  }
  return false;
}

/** Another committee is named when a word of its own stands on committee. */
function namesAnotherCommittee(question: string): boolean {
  return analyzeClause(question).complement?.role === "committee";
}

/**
 * Unqualified in committee, in the committee, and in a committee of the House are
 * committee of the whole House. Another named committee is not.
 */
function namesWholeCommittee(question: string): boolean {
  if (namesAnotherCommittee(question)) return false;
  return /\b(?:in|during)\s+(?:the\s+|a\s+)?committee\b/i.test(question) || /\bcommittee\s+of\s+the\s+(?:whole|house)\b/i.test(question);
}

/**
 * The House is in committee of the whole House now: the placement is present,
 * affirmative, and the time of the asked act. Another committee, a negation,
 * a past or future, or a shift off that time, is not now.
 */
/** The clause that places the House in committee, split from a later or earlier clause. */
function committeePieces(question: string): string[] {
  return question.split(/,|(?=\b(?:before|if|after|when|while|unless|until|except)\b)/i).map((piece) => piece.trim()).filter((piece) => piece.length > 0);
}

function placesWholeCommittee(piece: string): boolean {
  return /\bcommittee\s+of\s+the\s+whole\b/i.test(piece)
    || /\b(?:in|into)\s+committee\b/i.test(piece)
    || /\bduring\s+(?:the\s+|a\s+)?committee\b/i.test(piece);
}

/** A verbless adjunct before the placement, such as a time, shifts that placement off now. */
function verblessAdjunct(piece: string): boolean {
  return !/\b(?:is|are|was|were|has|have|had|been|will|shall|would|could|might|can|may|must|do|does|did|goes|go|going|sitting|meeting)\b/i.test(piece);
}

/**
 * The placement clause itself is not now when its own verb is negative, past,
 * modal or prospective, or a shifter introduces that clause. The same said of
 * another clause does not decide this placement.
 */
/** A deictic time that is not now, read from the clause rather than from a list of occasions. */
/** A bare time after the proceedings. A following clause, with its own finite verb, is not that time. */
function laterTime(piece: string): boolean {
  const after = piece.replace(/^[\s\S]*\bproceedings\b/i, "").trim();
  const tokens = after.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 0);
  const first = tokens[0] ?? "";
  if (!first) return false;
  if (PREPOSITIONS.includes(first) || CONJUNCTIONS.includes(first)) return false;
  const finite = new Set<string>([...AUXILIARIES, ...MODALS, "ought"]);
  if (tokens.some((word) => finite.has(word))) return false;
  return true;
}

function placementShifted(clause: string): boolean {
  const predicate = analyzeClause(clause).predicate;
  if (!predicate) return false;
  return predicate.tense !== "present" || predicate.polarity !== "affirmative" || predicate.modality !== "actual";
}

function placedInWholeCommittee(question: string): boolean {
  const pieces = committeePieces(question);
  const placement = pieces.find((piece) => placesWholeCommittee(piece));
  if (!placement || namesAnotherCommittee(placement)) return false;
  const index = pieces.indexOf(placement);
  const before = index > 0 ? pieces[index - 1] ?? "" : "";
  if (before.length > 0 && verblessAdjunct(before)) return false;
  if (pieces.some((piece, at) => at !== index && /\bsuspend\w*/i.test(piece) && laterTime(piece))) return false;
  return !placementShifted(placement);
}

function suspendsInWholeCommittee(question: string): string | null {
  if (!/\bsuspend\w*\s+(?:the\s+)?proceedings\b/i.test(question)) return null;
  return placedInWholeCommittee(question) ? "pa-705" : null;
}

function inCommitteeSetting(setting: string | readonly string[]): boolean {
  const phrases = typeof setting === "string" ? [setting] : setting;
  return phrases.some((phrase) => {
    if (/\b(?:after|before|until|unless|been|had|was|were|will|never)\b/i.test(phrase)) return false;
    const words = phrase.toLowerCase().split(/[^a-z]+/);
    return words.includes("in") && words.includes("committee");
  });
}

/** The general party-vote or personal-vote point, with no further decision. */
function generalVoteKind(wording: string): "party" | "personal" | null {
  const point = lemmas(wording).filter((word) => !votingWord(word) && word !== "hold");
  if (point.length === 1 && point[0] === "party") return "party";
  if (point.length === 1 && point[0] === "personal") return "personal";
  return null;
}

function voteClause(question: string, kind: "party" | "personal"): string {
  const name = kind === "party" ? /\bparty\s+votes?\b/i : /\bpersonal\s+votes?\b/i;
  const pieces = question.split(/,|(?=\b(?:if|while)\b)/i);
  return pieces.find((piece) => name.test(piece)) ?? "";
}

/** The words after the vote, including a relative clause whose antecedent is the vote. */
function voteTail(clause: string, kind: "party" | "personal"): string {
  const name = kind === "party" ? "party\\s+votes?" : "personal\\s+votes?";
  const rest = (new RegExp(`\\b${name}\\b([\\s\\S]*)$`, "i").exec(clause)?.[1] ?? "").replace(/[’']/g, "'").trim();
  return rest.split(/,|(?=\b(?:may|might|can|could|must|should|shall|will|would|does|do|did|where)\b)/i)[0]?.trim() ?? "";
}

/**
 * The vote's own predicate. A prepositional modifier, and a whose-clause whose
 * subject is something else, are not that predicate. A that/which clause is.
 */
function voteOwnTail(tail: string): string {
  const reading = analyzeClause(tail);
  if (reading.complement?.role === "other" || reading.complement?.role === "modifier") return "";
  return reading.predicateSurface;
}

/** The vote's own predicate, not a modifier and not a word merely because it inflects. */
function voteHasPredicate(tail: string): boolean {
  const own = voteOwnTail(tail);
  if (!own) return false;
  if (/^(?:is|are|was|were|has|have|had|been|being|will|shall|would|could|might|can|about|going|due)\b/i.test(own)) return true;
  const first = own.split(/\s+/)[0] ?? "";
  return /(?:ed|ing)$/i.test(first) || (/s$/i.test(first) && !/ss$/i.test(first));
}

/**
 * The vote is occurring now when its own predicate is a present occurrence of that vote.
 * A modal, a prospective, or a completed run is not that vote occurring now.
 * A manner or a duration of a run that is still going, and a present passive, are.
 */
function predicateOccursNow(tail: string): boolean {
  const predicate = analyzeClause(tail).predicate;
  if (!predicate) return false;
  return predicate.tense === "present" && predicate.polarity === "affirmative" && predicate.modality === "actual" && predicate.aspect === "occurrence";
}

/** The vote is closed when the circumstance that names it predicates something other than the vote occurring now. */
function voteIsClosed(clause: string, kind: "party" | "personal"): boolean {
  const tail = voteTail(clause, kind);
  return voteHasPredicate(tail) && !predicateOccursNow(tail);
}

function votePredicateNow(clause: string, kind: "party" | "personal"): boolean {
  const tail = voteTail(clause, kind);
  if (predicateOccursNow(tail)) return true;
  if (voteHasPredicate(tail)) return false;
  return /\b(?:during|in)\b/i.test(clause);
}


/** The stored point is this act's own name, so another grammatical form of that act asks it. */
function namesThisAct(wording: string, actId: string): boolean {
  const decided = lemmas(wording).filter((word) => word !== "be");
  const entry = INVENTORY.find((item) => item.act_id === actId);
  if (!entry || decided.length === 0) return false;
  return entry.terms.some((term) => {
    const parts = lemmas(term).filter((word) => word !== "be");
    return parts.length === decided.length && parts.every((word) => decided.includes(word));
  });
}

/**
 * The clause asks this stored point in this act's own words, in the noun of that act,
 * or in another stored term that names the same object. A different object of the same
 * act is a different point.
 */
function asksStoredPoint(question: string, wording: string, actId: string): boolean {
  if (!namesThisAct(wording, actId)) return false;
  const have = new Set(lemmas(question));
  const decided = lemmas(wording).filter((word) => word !== "be");
  const missing = decided.filter((word) => !have.has(word));
  if (missing.length === 0 || (missing.length === 1 && missing[0] === decided[0])) return true;
  const entry = INVENTORY.find((item) => item.act_id === actId);
  if (entry?.terms.some((term) => {
    const parts = lemmas(term);
    return parts.length === 1 && have.has(parts[0] ?? "");
  })) return true;
  const head = decided[decided.length - 1];
  return entry?.terms.some((term) => {
    const parts = lemmas(term).filter((word) => word !== "be");
    if (parts.length === 0 || parts[parts.length - 1] !== head) return false;
    if (parts.every((word) => have.has(word))) return true;
    const rest = parts.slice(1);
    return rest.length >= 1 && rest.every((word) => have.has(word)) && (parts.length === 1 || rest[rest.length - 1] === head);
  }) ?? false;
}

/** The question asks a decided point in other words: a vote apart from the party, or one act after another. */
function asksInOtherWords(question: string, wording: string): boolean {
  const decided = lemmas(wording).filter((word) => word !== "be");
  const have = lemmas(question);
  const haveSet = new Set(have);
  const placers = placingWords(wording);
  const raw = new Set(question.toLowerCase().split(/[^a-z]+/));
  if (placers.length > 0 && !placers.every((word) => raw.has(word))) return false;
  if (decided.includes("follow") && /\bafter\b/i.test(question)) {
    return decided.filter((word) => word !== "follow").every((word) => haveSet.has(word));
  }
  if (decided.some((word) => contrastStem(word)) && have.some((word) => contrastStem(word))) {
    return decided.filter((word) => !contrastStem(word)).every((word) => haveSet.has(word) || (votingWord(word) && have.some((got) => votingWord(got))));
  }
  return false;
}


function coordinatedAskedActs(question: string): string[] {
  const primary = resolveActId(question);
  const ids = primary ? [primary] : [];
  const cut = question.search(/,\s*and\s+(?:what|who|whom|whose|which|how|why|when|where|may|might|must|can|could|should|shall|will|would|does|do|did|is|are|was|were)\b/i);
  if (cut > 0) {
    const second = resolveActId(question.slice(cut).replace(/^,\s*and\s+/i, "").trim());
    if (second && !ids.includes(second)) ids.push(second);
  }
  return ids;
}

function decisionLemmas(row: { setting?: string | readonly string[]; decides?: string | readonly string[] }): Set<string> {
  const decides = !row.decides ? [] : typeof row.decides === "string" ? [row.decides] : [...row.decides];
  const setting = !row.setting ? [] : typeof row.setting === "string" ? [row.setting] : [...row.setting];
  return new Set([...decides, ...setting].flatMap((phrase) => lemmas(phrase)));
}

/**
 * The question gives this act to another actor. The subject and the finite
 * predicate say who the clause gives the act to. A passive subject is the
 * patient. An actor that is only a word of the decision is the thing acted on.
 */
/** The actor the row names, not a later "of the House" on some other thing. */
function namedAgents(actor: string | readonly string[] | undefined): string[] {
  const found: string[] = [];
  for (const phrase of phrasesOf(actor)) {
    const first = lemmas(phrase)[0];
    if (first && AGENT.has(first)) found.push(first);
  }
  return found;
}



/** The decision is the asked act placed in its own setting, and nothing narrower in the object. */
function actInItsOwnSetting(wording: string, actId: string): boolean {
  const entry = INVENTORY.find((item) => item.act_id === actId);
  if (!entry) return false;
  const keep = (word: string) => {
    const bare = word.toLowerCase();
    if (!bare || CLOSED_CLASS.has(bare)) return [] as string[];
    const out = lemmas(word);
    return out.length > 0 ? out : [bare];
  };
  const decided = wording.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 0).flatMap(keep);
  const terms = entry.terms.map((item) => lemmas(item)).filter((parts) => parts.length > 0 && parts.every((word) => decided.includes(word)));
  const longest = terms.reduce((best, parts) => Math.max(best, parts.length), 0);
  if (longest === 0) return false;
  const raw = wording.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 0);
  const temporal = new Set(["at", "when", "whenever", "after", "before", "while", "whilst", "during", "once", "until", "within"]);
  const placeAt = raw.findIndex((word) => temporal.has(word));
  if (placeAt < 0) return false;
  const before = new Set(raw.slice(0, placeAt).flatMap(keep));
  const after = new Set(raw.slice(placeAt).flatMap(keep));
  return terms.filter((parts) => parts.length === longest).some((term) => {
    if (before.size > 0 && [...before].some((word) => !term.includes(word))) return false;
    const extra = decided.filter((word) => !term.includes(word));
    return extra.length > 0 && extra.every((word) => after.has(word));
  });
}

function stemOf(word: string): string {
  const value = word.toLowerCase().replace(/[^a-z]/g, "");
  return value.length >= 5 ? value.slice(0, 5) : value;
}

function readingWords(reading: ReturnType<typeof analyzeClause>): string[] {
  return lemmas([reading.subject ?? "", reading.predicate?.lemma ?? "", reading.complement?.head ?? "", reading.predicateSurface].join(" "))
    .map(stemOf)
    .filter((word) => word.length >= 3);
}

function questionReadings(question: string): Array<ReturnType<typeof analyzeClause>> {
  const pieces = question.split(/,|(?=\b(?:if|when|while|after|before|where|unless|once|and)\b)/i);
  return [analyzeClause(question), ...pieces.map((piece) => analyzeClause(piece.trim()))];
}

/** A circumstance the question does not share. Silence does not contradict a scene. */
function restrictiveCircumstance(phrase: string): boolean {
  const reading = analyzeClause(phrase);
  const first = phrase.toLowerCase().match(/[a-z]+/)?.[0] ?? "";
  if (CONJUNCTIONS.includes(first) || first === "after" || first === "before" || first === "once") return true;
  const predicate = reading.predicate;
  if (!predicate) return false;
  return predicate.aspect === "phase" || predicate.polarity === "negative" || predicate.tense !== "present";
}

function circumstanceShared(question: string, phrase: string): boolean {
  const asked = analyzeClause(question);
  const actId = resolveActId(question);
  const termWords = (INVENTORY.find((item) => item.act_id === actId)?.terms ?? []).flatMap((term) => lemmas(term).map(stemOf));
  const skip = new Set([stemOf(asked.predicate?.lemma ?? ""), stemOf(asked.subject ?? ""), ...termWords].filter((word) => word.length >= 3));
  const need = readingWords(analyzeClause(phrase)).filter((word) => !skip.has(word));
  if (need.length === 0) return true;
  const have = new Set(questionReadings(question).flatMap(readingWords));
  return need.some((word) => have.has(word));
}

function phrasesOf(value: string | readonly string[] | undefined): string[] {
  if (!value) return [];
  return typeof value === "string" ? [value] : [...value];
}

function citationSettings(row: { setting?: string | readonly string[] }): string[] {
  return phrasesOf(row.setting);
}

function sharesStem(text: string, lemma: string): boolean {
  const stem = lemmas(lemma)[0] ?? "";
  if (stem.length < 4) return false;
  return lemmas(text).some((word) => {
    if (stem.length <= 4 || word.length <= 4) return stem === word || word.startsWith(stem) || stem.startsWith(word);
    const size = Math.min(stem.length, word.length, 5);
    return stem.slice(0, size) === word.slice(0, size);
  });
}

function timeQuestion(question: string): boolean {
  return /^(?:how soon|when)\b/i.test(question.trim());
}










function actorHead(phrase: string): string | null {
  const reading = analyzeClause(phrase);
  if (reading.subject && reading.subject !== "be" && !CLOSED_CLASS.has(reading.subject)) return reading.subject;
  return lemmas(phrase)[0] ?? null;
}

function sameActor(left: string, right: string): boolean {
  if (left === right) return true;
  return left.startsWith(right) || right.startsWith(left);
}

/** A circumstance, or the patient of a passive, is not an actor of the act. */
function storedNotActor(phrase: string, decides: string): boolean {
  const first = phrase.toLowerCase().match(/[a-z]+/)?.[0] ?? "";
  if (CONJUNCTIONS.includes(first) || PREPOSITIONS.includes(first) || first === "when" || first === "where") return true;
  if (/^the fact that\b/i.test(phrase)) return true;
  const decided = analyzeClause(decides);
  if (decided.predicate?.voice !== "passive") return false;
  const own = analyzeClause(phrase);
  return !own.subject || own.predicate?.voice === "passive";
}

function subjectOfAct(clause: string): string | null {
  const reading = analyzeClause(clause);
  if (reading.predicate?.voice === "passive" && /^(?:is|are|was|were|be|been)\b/i.test(clause.trim())) return null;
  const tokens = clause.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 0);
  let to = -1;
  for (let index = 0; index < tokens.length - 1; index += 1) {
    if (tokens[index] !== "to" || CLOSED_CLASS.has(tokens[index + 1] ?? "")) continue;
    to = index;
    break;
  }
  if (to > 0) {
    let cursor = to - 1;
    while (cursor >= 0 && CLOSED_CLASS.has(tokens[cursor] ?? "")) cursor -= 1;
    const word = lemmas(tokens[cursor] ?? "")[0];
    if (word && word !== "oblige" && word !== "force" && word !== "require") return word;
  }
  if (reading.subject && !CLOSED_CLASS.has(reading.subject)) return reading.subject;
  return null;
}

/** The restrictive relative holds when its predicate and its anterior adjunct hold. */
function qualificationHeld(phrase: string, question: string): boolean {
  const relative = phrase.split(/\bwho\b/i)[1] ?? "";
  if (!relative.trim()) return true;
  const skip = new Set(["be", "have", "has", "had", "is", "are", "was", "were", "been", "being", "from", "of", "to", "the", "a", "an", "who", "that"]);
  let lemma = "";
  for (const word of relative.toLowerCase().split(/[^a-z]+/)) {
    if (!word || skip.has(word)) continue;
    const head = lemmas(word)[0] ?? word;
    if (skip.has(head) || head.length < 4) continue;
    lemma = head;
    break;
  }
  if (lemma && !sharesStem(question, lemma)) return false;
  const anterior = /\b(?:prior|before|previous|previously)\b/i;
  return !anterior.test(relative) || anterior.test(question);
}



type StoredRow = { act_id: string; actor?: string | readonly string[]; setting?: string | readonly string[]; decides?: string | readonly string[]; setting_restricts?: boolean };

function joinPhrases(value: string | readonly string[] | undefined): string {
  if (!value) return "";
  return typeof value === "string" ? value : value.join(" ");
}

function sameStem(left: string, right: string): boolean {
  if (!left || !right || left.length < 3 || right.length < 3) return false;
  return left === right || stemOf(left) === stemOf(right);
}

function actHeadOf(actId: string): string {
  for (const term of INVENTORY.find((item) => item.act_id === actId)?.terms ?? []) {
    const head = lemmas(term)[0] ?? "";
    if (head.length > 2) return head;
  }
  return "";
}

function termWords(actId: string): string[] {
  return (INVENTORY.find((item) => item.act_id === actId)?.terms ?? []).flatMap((term) => lemmas(term));
}

function clauseAsksKind(asking: ReturnType<typeof analyzeClause>, question: string, kindId: string, asked: string): boolean {
  if (resolveActId(question) === kindId) return true;
  if (asking.voteKind === "party" && (kindId === "pa-54" || isKindOf(kindId, "pa-54"))) {
    const separate = kindId === "pa-650" || isKindOf(kindId, "pa-650");
    return separate ? asking.contrast : true;
  }
  if (asking.voteKind === "personal" && (kindId === "pa-55" || isKindOf(kindId, "pa-55"))) return kindId === "pa-55" || !isKindOf(kindId, "pa-650");
  if (asking.asksTime && isKindOf(kindId, asked) && termWords(kindId).some((word) => word === "before" || word === "after" || word === "soon")) return true;
  const parent = CONTAINING.get(kindId);
  if (parent == null || resolveActId(question) !== parent) return false;
  const parentWords = new Set(termWords(parent));
  const have = [asking.subject ?? "", asking.predicate?.lemma ?? "", asking.complement?.head ?? "", asking.focus, asking.circumstance?.predicate?.lemma ?? "", asking.circumstance?.complement?.head ?? ""];
  return (INVENTORY.find((item) => item.act_id === kindId)?.terms ?? []).some((term) => {
    const extra = lemmas(term).filter((word) => !parentWords.has(word) && word.length > 2);
    const missing = extra.filter((word) => !have.some((got) => sameStem(got, word)) && !(asking.forum === "whole" && (word === "committee" || word === "whole" || word === "house")));
    return extra.length > 0 && (missing.length === 0 || (missing.length === 1 && extra.length <= 2));
  });
}

function pointDecides(asking: ReturnType<typeof analyzeClause>, decided: ReturnType<typeof analyzeClause>, rowAct: string, asked: string, kind: boolean): boolean {
  if (kind) return decided.forum !== "other" || asking.forum !== "whole";
  const askedLemma = asking.predicate?.lemma ?? "";
  const decidesLemma = decided.predicate?.lemma ?? "";
  const head = actHeadOf(rowAct);
  if (rowAct === "pa-55" && asked === "pa-55" && asking.circumstance?.voteKind === "party" && !asking.circumstance.occurringNow && !asking.circumstance.voteClosed) return true;
  if (rowAct === asked) return decided.forum !== "other" || asking.forum === "other";
  const sameVerb = sameStem(decidesLemma, askedLemma) || sameStem(decidesLemma, head) || sameStem(askedLemma, head);
  if (!sameVerb) return false;
  if (decided.complement?.head && asking.complement?.head && !sameStem(decided.complement.head, asking.complement.head)) return false;
  if (decided.forum === "other" && asking.forum === "whole") return false;
  return true;
}

function contradictsSetting(asking: ReturnType<typeof analyzeClause>, setting: ReturnType<typeof analyzeClause>): boolean {
  const circ = asking.circumstance;
  if (!circ?.predicate || !setting.predicate) {
    if (circ?.displaced && circ.forum === "whole" && !setting.sequel && !setting.forum) return true;
    if (asking.forum === "other" && setting.forum === "whole" && asking.subject !== "committee") return true;
    return circ?.predicate?.polarity === "negative" && setting.forum === "whole";
  }
  if (sameStem(circ.predicate.lemma, setting.predicate.lemma) && circ.predicate.polarity !== setting.predicate.polarity) return true;
  if (sameStem(circ.predicate.lemma, setting.predicate.lemma) && setting.predicate.tense === "present" && circ.predicate.tense === "past") return true;
  if (asking.forum === "other" && setting.forum === "whole" && asking.subject !== "committee") return true;
  if (circ.displaced && circ.forum === "whole" && setting.predicate.aspect === "phase") return true;
  return false;
}

function placesSetting(asking: ReturnType<typeof analyzeClause>, setting: ReturnType<typeof analyzeClause>): boolean {
  const circ = asking.circumstance;
  if (!circ) return false;
  if (circ.predicate && setting.predicate && sameStem(circ.predicate.lemma, setting.predicate.lemma)) return true;
  if (asking.predicate && setting.predicate && sameStem(asking.predicate.lemma, setting.predicate.lemma)) return true;
  if (circ.forum && setting.forum && circ.forum === setting.forum && !circ.displaced) return true;
  if (circ.voteKind && setting.voteKind && circ.voteKind === setting.voteKind) return true;
  if (circ.displaced && circ.forum === "whole" && setting.sequel && setting.complement?.role !== "office") return true;
  const need = setting.anchors.filter((word) => word.length > 4);
  const hit = need.filter((word) => asking.anchors.some((have) => sameStem(have, word)));
  return need.length > 0 && hit.length * 2 >= need.length;
}

function actorAllows(row: StoredRow, asking: ReturnType<typeof analyzeClause>, decided: ReturnType<typeof analyzeClause>): boolean {
  const phrases = phrasesOf(row.actor);
  if (phrases.length === 0 || !asking.subject || asking.predicate?.voice === "passive") return true;
  const heads = phrases.flatMap((phrase) => {
    const read = analyzeClause(phrase);
    const head = read.subject && read.subject !== "be" ? read.subject : (read.predicate?.lemma && read.predicate.lemma !== "be" ? read.predicate.lemma : (lemmas(phrase)[0] ?? ""));
    const person = head === "minister" || head === "speaker" || head === "member" || head === "clerk" || head === "chairperson" || head === "house" || head === "leader" || head === "whip" || head === "committee";
    if (decided.predicate?.voice === "passive" && !person) return [];
    return head.length > 2 ? [head] : [];
  });
  if (heads.length === 0) return true;
  const headAct = actHeadOf(row.act_id);
  if (sameStem(asking.subject ?? "", headAct)) return true;
  if (heads.some((head) => sameStem(head, asking.subject ?? "") || sameStem(head, asking.complement?.head ?? ""))) return true;
  if (phrases.some((phrase) => lemmas(phrase).some((word) => sameStem(word, asking.subject ?? "")))) return true;
  const persons = heads.filter((head) => !sameStem(head, headAct) && !sameStem(head, "vote"));
  if (persons.length === 0) return true;
  const askedLemma = asking.predicate?.lemma ?? "";
  const sameAct = sameStem(askedLemma, headAct) || sameStem(decided.predicate?.lemma ?? "", askedLemma) || sameStem(decided.predicate?.lemma ?? "", headAct);
  return !sameAct;
}

function forumAllows(asking: ReturnType<typeof analyzeClause>, decided: ReturnType<typeof analyzeClause>, setting: ReturnType<typeof analyzeClause> | null): boolean {
  const forum = asking.forum ?? asking.circumstance?.forum ?? null;
  const stored = decided.forum ?? setting?.forum ?? null;
  if (forum === "other" && stored === "whole") return false;
  if (asking.circumstance?.displaced && stored === "whole") return false;
  if (asking.circumstance?.predicate?.polarity === "negative" && stored === "whole") return false;
  return true;
}

function termBare(word: string): string {
  if (word.endsWith("ing") && word.length > 5) {
    let stem = word.slice(0, -3);
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) stem = stem.slice(0, -1);
    return stem;
  }
  if (word.endsWith("ed") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) return word.slice(0, -1);
  return word;
}

function splitTerm(term: string): string[] {
  const out: string[] = [];
  let current = "";
  const push = () => {
    if (current.length > 2 && current !== "the" && current !== "and" && current !== "for" && current !== "with" && current !== "from" && current !== "that" && current !== "this") out.push(lemmaOf(current));
    current = "";
  };
  for (const ch of term.toLowerCase()) {
    if (ch >= "a" && ch <= "z") current += ch;
    else push();
  }
  push();
  return out;
}

function near(left: string, right: string): boolean {
  if (!left || !right || left.length < 3 || right.length < 3) return false;
  const stem = (word: string) => word.length >= 5 ? word.slice(0, 5) : word;
  return left === right || stem(left) === stem(right);
}

type AliasFile = { aliases: { act_id: string; terms: readonly string[] }[] };
let aliasCache: AliasFile | null = null;

function selectorAliases(): AliasFile {
  if (!aliasCache) {
    const url = new URL("selector-act-aliases.json", import.meta.url);
    aliasCache = JSON.parse(readFileSync(url, "utf8")) as AliasFile;
  }
  return aliasCache;
}

function selectorWords(reading: ReturnType<typeof analyzeClause>): string[] {
  const words = [
    reading.predicate?.lemma ?? "",
    reading.subject ?? "",
    reading.complement?.head ?? "",
    ...reading.objectWords,
    ...reading.circumstances.flatMap((item) => [item.predicate?.lemma ?? "", item.complement?.head ?? ""]),
  ].filter((word) => word.length > 2);
  return [...new Set(words.flatMap((word) => [word, termBare(word)]))];
}

function termHead(parts: string[]): { head: string; rest: string[] } {
  const start = parts[0] === "be" ? 1 : 0;
  return { head: parts[start] ?? "", rest: parts.slice(start + 1) };
}

function covered(rest: string[], words: string[]): boolean {
  return rest.every((word) => words.some((got) => near(got, word)));
}

function placedInCommitteeNow(reading: ReturnType<typeof analyzeClause>): boolean {
  if (reading.forum !== "whole") return false;
  const circ = reading.circumstances.find((item) => item.forum === "whole");
  if (circ?.displaced || circ?.predicate?.polarity === "negative" || circ?.predicate?.tense === "past") return false;
  if (circ?.predicate && circ.predicate.modality !== "actual" && circ.predicate.modality !== "possibility") return false;
  return true;
}

function actFromReading(question: string): string | null {
  const acts = structuredAskedActs(question);
  return acts[0] ?? null;
}

function actFromReadingUnused(reading: ReturnType<typeof analyzeClause>): string | null {
  const verb = reading.predicate?.lemma ?? "";
  if (!verb || verb === "be") return null;
  const words = selectorWords(reading);
  const entries = [
    ...selectorAliases().aliases.map((entry) => ({ id: entry.act_id, terms: entry.terms })),
    ...INVENTORY.map((entry) => ({ id: entry.act_id, terms: entry.terms })),
  ];
  let best: { id: string; score: number } | null = null;
  for (const entry of entries) {
    for (const term of entry.terms) {
      const parts = termHead(splitTerm(term));
      if (!near(parts.head, verb)) continue;
      if (!covered(parts.rest, words)) continue;
      if (!best || parts.rest.length > best.score) best = { id: entry.id, score: parts.rest.length };
    }
  }
  if (!best) return null;
  let chosen = best;
  for (const entry of entries) {
    if (!isKindOf(entry.id, chosen.id)) continue;
    for (const term of entry.terms) {
      const termReading = analyzeClause(term);
      const parts = termHead(splitTerm(term));
      const extras = parts.rest.filter((word) => !near(word, verb));
      const extrasCovered = covered(extras, words);
      const sameVote = reading.voteKind != null && termReading.voteKind === reading.voteKind && (near(parts.head, verb) || parts.rest.some((word) => near(word, verb)));
      const named = sameVote && extrasCovered && !termReading.contrast;
      const contrasted = sameVote && reading.contrast && termReading.contrast;
      const placed = (reading.forum === "whole" || reading.forum === "other") && termReading.forum === reading.forum && near(parts.head, verb) && extrasCovered && isKindOf(entry.id, chosen.id);
      if (!named && !contrasted && !placed) continue;
      const score = parts.rest.length + (contrasted ? 3 : 0);
      if (entry.id !== chosen.id && score > chosen.score) chosen = { id: entry.id, score };
    }
  }
  const winner = entries.find((entry) => entry.id === chosen.id);
  const committeeAct = winner?.terms.some((term) => {
    const termReading = analyzeClause(term);
    return termReading.forum === "whole" || termReading.complement?.role === "committee";
  });
  if (committeeAct && (reading.forum === "other" || !placedInCommitteeNow(reading))) {
    const broader = INVENTORY.find((entry) => entry.act_id === chosen.id)?.containing_act ?? null;
    return broader;
  }
  return chosen.id;
}

function fieldWords(reading: ReturnType<typeof analyzeClause>): string[] {
  const words = [
    reading.predicate?.lemma ?? "",
    reading.subject ?? "",
    reading.complement?.head ?? "",
    reading.focus,
    ...reading.anchors,
    ...reading.circumstances.flatMap((item) => [item.predicate?.lemma ?? "", item.complement?.head ?? ""]),
  ].filter((word) => word.length > 2);
  return [...new Set(words.flatMap((word) => [word, termBare(word)]))];
}

/** The inventory act named by the asking clause's predicate and object. */
export function selectorAskedAct(question: string): string | null {
  return actFromReading(question);
}

function selectorAskedActs(question: string): string[] {
  return structuredAskedActs(question);
}

function decisionWords(reading: ReturnType<typeof analyzeClause>): string[] {
  return selectorWords(reading);
}

function sharedWord(word: string, reading: ReturnType<typeof analyzeClause>): boolean {
  if (word.length < 3) return true;
  return decisionWords(reading).some((have) => near(have, word));
}

function furtherMatter(asking: ReturnType<typeof analyzeClause>, decided: ReturnType<typeof analyzeClause>): boolean {
  if (decided.predicate?.polarity === "negative" && decided.complement?.head && !sharedWord(decided.complement.head, asking)) return true;
  if (decided.predicate?.polarity === "negative" && decided.circumstances.some((item) => item.complement?.head && !sharedWord(item.complement.head, asking))) return true;
  return decided.circumstances.some((item) => {
    if (!item.bound) return false;
    const words = [item.predicate?.lemma ?? "", item.complement?.head ?? ""].filter((word) => word.length > 2);
    return words.length > 0 && words.every((word) => !sharedWord(word, asking));
  });
}

function pointsMatch(asking: ReturnType<typeof analyzeClause>, decided: ReturnType<typeof analyzeClause>): boolean {
  const askingMode = asking.predicate?.modality;
  const decidedMode = decided.predicate?.modality;
  if (askingMode === "possibility" && decidedMode === "obligation") return false;
  if (askingMode === "obligation" && decidedMode === "possibility") return false;
  if (furtherMatter(asking, decided)) return false;
  if (asking.point === decided.point) return true;
  if (asking.point === "follows") return decided.point === "whether" || decided.point === "follows";
  return decided.point === "whether";
}

function sameCondition(left: { predicate?: { lemma: string } | null; complement?: { head: string } | null; forum: string | null; displaced?: boolean }, right: { predicate?: { lemma: string } | null; complement?: { head: string } | null; forum: string | null; displaced?: boolean }): boolean {
  if (left.forum && right.forum && left.forum !== right.forum) return false;
  const leftVerb = left.predicate?.lemma ?? "";
  const rightVerb = right.predicate?.lemma ?? "";
  if (leftVerb.length > 2 && rightVerb.length > 2 && near(leftVerb, rightVerb)) return true;
  const leftHead = left.complement?.head ?? "";
  const rightHead = right.complement?.head ?? "";
  if (leftHead.length > 2 && rightHead.length > 2 && near(leftHead, rightHead)) return true;
  return Boolean(left.forum && right.forum && left.forum === right.forum && left.displaced === right.displaced && left.displaced);
}

function holdsTogether(asking: ReturnType<typeof analyzeClause>, setting: ReturnType<typeof analyzeClause>): boolean {
  if (asking.forum && setting.forum && asking.forum !== setting.forum) return false;
  if (setting.voteKind && setting.voteKind !== asking.voteKind) return false;
  const marked = asking.circumstances.filter((item) => item.bound || item.displaced || item.forum);
  if (marked.length === 0) return true;
  const settingParts = [setting, ...setting.circumstances];
  return marked.some((item) => settingParts.some((part) => sameCondition(item, part)));
}

function placesRestriction(asking: ReturnType<typeof analyzeClause>, setting: ReturnType<typeof analyzeClause>): boolean {
  const bounds = setting.circumstances.filter((item) => item.bound);
  const settingParts = [setting, ...setting.circumstances];
  const askingParts = asking.point === "follows" ? [asking, ...asking.circumstances] : asking.circumstances;
  const main = setting.circumstances.find((item) => item.forum || item.displaced) ?? null;
  if (main && !askingParts.some((item) => settingParts.some((part) => sameCondition(item, part)))) return false;
  const boundPlaced = (item: (typeof bounds)[number]) => {
    const words = [item.predicate?.lemma ?? "", item.complement?.head ?? ""].filter((word) => word.length > 2);
    if (words.length === 0) return askingParts.some((part) => sameCondition(part, item));
    return words.some((word) => asking.circumstances.some((part) => near(part.predicate?.lemma ?? "", word) || near(part.complement?.head ?? "", word)));
  };
  if (setting.restricts) {
    const verb = setting.predicate?.lemma ?? "";
    const placed = verb.length > 2 && askingParts.some((part) => near(part.predicate?.lemma ?? "", verb) || near(part.complement?.head ?? "", verb));
    if (!placed) return false;
  }
  if (!bounds.every(boundPlaced)) return false;
  return asking.circumstances.filter((item) => item.bound).every((item) => {
    const verb = item.predicate?.lemma ?? "";
    if (verb.length < 3) return true;
    return bounds.some((part) => [part.predicate?.lemma ?? "", part.complement?.head ?? ""].some((word) => word.length > 2 && near(word, verb))) || near(setting.predicate?.lemma ?? "", verb);
  });
}

function performerAllows(row: StoredRow, asking: ReturnType<typeof analyzeClause>, decided: ReturnType<typeof analyzeClause>): boolean {
  const phrases = phrasesOf(row.actor);
  if (phrases.length === 0) return true;
  let qualified = false;
  const heads = phrases.flatMap((phrase) => {
    const read = analyzeClause(phrase);
    if (read.circumstances.some((item) => {
      const word = item.predicate?.lemma || item.complement?.head || "";
      return word.length > 2 && !sharedWord(word, asking);
    })) { qualified = true; return []; }
    const head = read.subject && read.subject !== "be" ? read.subject : (read.complement?.head || read.anchors[0] || (read.predicate?.lemma && read.predicate.lemma !== "be" ? read.predicate.lemma : ""));
    return head ? [head] : [];
  });
  if (heads.length === 0 && qualified) return false;
  if (!asking.subject || heads.length === 0) return true;
  if (heads.some((head) => near(head, asking.subject ?? "") || near(head, asking.complement?.head ?? ""))) return true;
  if (decided.predicate?.voice === "passive" && heads.some((head) => near(head, decided.subject ?? "") || near(head, decided.complement?.head ?? ""))) return true;
  if (near(asking.subject, decided.complement?.head ?? "") || near(asking.subject, decided.subject ?? "")) return true;
  if (!near(asking.predicate?.lemma ?? "", decided.predicate?.lemma ?? "")) return true;
  return decisionWords(decided).some((word) => near(word, asking.subject ?? ""));
}

function conductClosed(asking: ReturnType<typeof analyzeClause>, decided: ReturnType<typeof analyzeClause>): boolean {
  const circ = asking.circumstance?.voteKind ? asking.circumstance : asking.circumstances.find((item) => item.voteKind);
  if (!circ?.voteClosed || circ.occurringNow || circ.complement?.role === "other" || circ.complement?.role === "modifier") return false;
  if (decided.voteKind && decided.voteKind === circ.voteKind) return true;
  return decided.circumstances.some((item) => item.voteKind === circ.voteKind);
}

function rowEligible(rowAct: string, asked: string): boolean {
  return rowAct === asked || isKindOf(rowAct, asked) || isKindOf(asked, rowAct);
}

function rowDecidesAskedAct(row: StoredRow, asked: string, question: string): boolean {
  return structuredRowDecides(row as OperativeLike, asked, question);
}

function rowDecidesAskedActUnused(row: StoredRow, asked: string, question: string): boolean {
  if (!row.decides) return false;
  const asking = analyzeClause(question);
  if (!asking.predicate) return false;
  if (!rowEligible(row.act_id, asked)) return false;
  const decided = analyzeClause(joinPhrases(row.decides));
  if (!decided.predicate) return false;
  if (!pointsMatch(asking, decided)) return false;
  const settingText = joinPhrases(row.setting);
  const setting = settingText ? { ...analyzeClause(settingText) } : null;
  if (setting && phrasesOf(row.actor).length > 0) {
    const actorForum = analyzeClause(phrasesOf(row.actor)[0] ?? "").forum;
    if (actorForum === "other" && setting.forum !== "other") setting.forum = "other";
  }
  if (setting && row.setting_restricts !== true && !holdsTogether(asking, setting)) return false;
  if (row.setting_restricts === true && (!setting || !placesRestriction(asking, setting))) return false;
  if (conductClosed(asking, decided)) return false;
  if (!performerAllows(row, asking, decided)) return false;
  return true;
}

function restrictivePieces(text: string): string[] {
  const found = text.match(/\b(?:if|when|while|after|before|once|where|unless|until|whenever|during|at)\b[^.;]*/gi) ?? [];
  return found.map((piece) => {
    const comma = piece.indexOf(",");
    const fronted = comma > 8 ? piece.slice(0, comma) : piece;
    const tokens = fronted.trim().split(/\s+/);
    const cut = tokens.findIndex((word, index) => index > 3 && /^(?:before|after|within|five|minute|minutes)$/i.test(word));
    return (cut > 3 ? tokens.slice(0, cut) : tokens).join(" ");
  });
}

/** True when one of the unit's own operative provisions has the asked inventory act. */
export function provisionGovernsAskedAct(unit: ProvisionCarrier, planner: AskedAct, question: string): boolean {
  const ids = selectorAskedActs(question);
  if (ids.length === 0) return false;
  return provisionsFor(unit).some((item) => ids.some((id) => rowDecidesAskedAct(item, id, question)));
}
