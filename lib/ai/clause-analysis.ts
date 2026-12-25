import { ADVERBS, AUXILIARIES, CLOSED_CLASS, CONJUNCTIONS, DETERMINERS, MODALS, PREPOSITIONS } from "@/lib/closed-class.js";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";

/**
 * One grammatical reading of a clause.
 * subject is the agent of the finite verb, when the clause is active.
 * predicate is that verb's tense, polarity, modality and aspect.
 * complement is what is attached to the subject: the vote's own result,
 * another proceeding, a modifier, the body on an office, an office, a
 * committee's own complement, a question addressed to someone, or a further point.
 * Grammatical categories (auxiliary, modal, preposition, conjunction, aspectual
 * verb, deontic participle) fill the fields. A check does not keep a list of
 * content words.
 */
export type ClausePredicate = {
  /** Lemma of the finite lexical verb, or "be" when the clause is copular. */
  lemma: string;
  tense: "present" | "past" | "future";
  polarity: "affirmative" | "negative";
  modality: "actual" | "possibility" | "obligation" | "prospective";
  /** occurrence is the event itself; phase is its beginning, end or result; state is not the event. */
  aspect: "occurrence" | "phase" | "state";
  /** Passive: the grammatical subject is the patient, not the agent of the act. */
  voice: "active" | "passive";
};

export type ClauseComplement = {
  head: string;
  role: "result" | "other" | "modifier" | "body" | "office" | "committee" | "recipient" | "further";
  /** True when the body named on an office is this House. False when it is another body. */
  house?: boolean;
};

export type ClauseCircumstance = {
  text: string;
  predicate: ClausePredicate | null;
  complement: ClauseComplement | null;
  /** The vote this circumstance names, when it names one. */
  voteKind: "party" | "personal" | null;
  /** The vote's own predicate says that vote is closed. Another proceeding's predicate does not. */
  voteClosed: boolean;
  /** The vote is occurring now. */
  occurringNow: boolean;
  /** The placement is before or after the asked act, or the House has already left it. */
  displaced: boolean;
  forum: "whole" | "other" | "house" | null;
  /** A when-condition that restricts the act. */
  bound: boolean;
};

export type ClauseAnalysis = {
  subject: string | null;
  predicate: ClausePredicate | null;
  /** Surface of the finite predicate. Empty when that predicate is not the subject's own. */
  predicateSurface: string;
  complement: ClauseComplement | null;
  /** A leading circumstance of the asking clause. It does not replace the subject. */
  circumstance: ClauseCircumstance | null;
  /** Committee of the whole House, or another committee named in the question. */
  forum: "whole" | "other" | "house" | null;
  /** The clause contrasts one vote with the rest of a party. */
  contrast: boolean;
  /** A party or personal vote named anywhere in the question. */
  voteKind: "party" | "personal" | null;
  /** The clause's own predicate, when it has one. */
  focus: string;
  /** The clause begins after another act. */
  sequel: boolean;
  /** Content lemmas of the clause. */
  anchors: string[];
  /** The question asks when, not whether. */
  asksTime: boolean;
  /** The question asks where. */
  asksPlace: boolean;
  /** What the clause asks or decides: whether the act is done, when, where, what follows, or what must be stated. */
  point: "whether" | "when" | "where" | "follows" | "content";
  /** Every circumstance of the asking clause. */
  circumstances: ClauseCircumstance[];
  /** Lemmas of the object and of a prepositional complement that belongs to the act. */
  objectWords: string[];
  /** Later asking clauses coordinated with this one. */
  restClauses: string[];
  /** The clause itself is a condition that restricts an act. */
  restricts: boolean;
};

const AUX = new Set<string>([...AUXILIARIES, ...MODALS, "ought"]);
const PREP = new Set<string>(PREPOSITIONS);
const DETERMINER = new Set<string>(DETERMINERS);
const ADVERB = new Set<string>(ADVERBS);
const CONJUNCTION = new Set<string>(CONJUNCTIONS);
const MODAL = new Set<string>([...MODALS, "ought"]);

const LOCATIVE = new Set(["after", "at", "before", "behind", "by", "during", "for", "from", "in", "inside", "into", "near", "of", "on", "over", "past", "to", "under", "upon", "within", "with"]);

function boundaryVerb(lemma: string): boolean {
  return /^(?:begin|start|commence|end|finish|conclude|stop|cease|complete|fail|approach)$/.test(lemma);
}

function inchoativeVerb(lemma: string): boolean {
  return /^(?:begin|start|commence)$/.test(lemma);
}

function completiveParticle(word: string): boolean {
  return PREP.has(word) && !LOCATIVE.has(word);
}

function lightVerb(lemma: string): boolean {
  return lemma === "hold" || lemma === "take";
}

function presentDeixis(word: string): boolean {
  return word === "current" || word === "present" || word === "sitting" || word === "incumbent";
}

function pastDeixis(word: string): boolean {
  return word === "former" || word === "previous" || word === "previously";
}

let officeHeads: Set<string> | null = null;
let officeMods: Set<string> | null = null;

function officeLexicon(): { heads: Set<string>; mods: Set<string> } {
  if (officeHeads && officeMods) return { heads: officeHeads, mods: officeMods };
  officeHeads = new Set();
  officeMods = new Set();
  for (const entry of inventoryData as Array<{ terms: string[] }>) {
    for (const term of entry.terms) {
      const parts = term.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 0);
      const verb = lemmaOf(parts[0] ?? "");
      if (verb !== "appoint" && verb !== "elect") continue;
      for (let index = 1; index < parts.length; index += 1) {
        const word = parts[index] ?? "";
        if (word !== "speaker" && word !== "chairperson") continue;
        officeHeads.add(word);
        const modifier = parts[index - 1] ?? "";
        if (modifier && !CLOSED_CLASS.has(modifier) && modifier !== "a" && modifier !== "the") officeMods.add(modifier);
      }
    }
  }
  return { heads: officeHeads, mods: officeMods };
}

function officeHead(word: string): boolean {
  return officeLexicon().heads.has(word);
}

function officeMod(word: string): boolean {
  return officeLexicon().mods.has(word);
}

let houseWords: Set<string> | null = null;

function thisHouse(word: string): boolean {
  if (!houseWords) {
    houseWords = new Set(["house", "parliament"]);
    for (const entry of inventoryData as Array<{ terms: string[] }>) {
      for (const term of entry.terms) {
        const parts = term.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 0);
        if (!parts.includes("house") && !parts.includes("parliament") && !parts.includes("zealand")) continue;
        for (const item of parts) if (!CLOSED_CLASS.has(item)) houseWords.add(lemmaOf(item));
      }
    }
    for (const item of "representatives aotearoa whare mangai".split(" ")) houseWords.add(item);
  }
  return houseWords.has(word);
}
const CONDITIONAL = new Set(["if", "unless", "except", "provided", "providing", "supposing", "assuming", "suppose", "assume"]);
const SHIFT_FUTURE = new Set(["after", "before", "until", "later", "tomorrow", "soon", "next"]);
const SHIFT_PAST = new Set(["yesterday", "previously"]);
const OTHER_POSSESSOR = new Set(DETERMINERS.filter((word) => word !== "our" && word !== "such" && word !== "what" && word !== "whatever" && word !== "which" && word !== "whichever" && word !== "whose"));

type Token = { bare: string; lemma: string };

function bare(word: string): string {
  return word.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z]/g, "");
}

let verbHeads: Set<string> | null = null;

function inventoryVerb(lemma: string): boolean {
  if (!verbHeads) {
    verbHeads = new Set();
    for (const entry of inventoryData as Array<{ terms: string[] }>) {
      for (const term of entry.terms) {
        const head = term.toLowerCase().split(/[^a-z]+/).find((word) => word.length > 2 && !CLOSED_CLASS.has(word)) ?? "";
        if (head) verbHeads.add(lemmaOf(head));
      }
    }
  }
  return verbHeads.has(lemma);
}

export function lemmaOf(word: string): string {
  let value = bare(word);
  if (value === "held") return "hold";
  if (value === "taken" || value === "took") return "take";
  if (value === "begun" || value === "began") return "begin";
  if (value === "spoke" || value === "spoken") return "speak";
  if (value === "been") return "be";
  if (value === "was" || value === "were") return "be";
  if (value.endsWith("ies") && value.length > 4) value = `${value.slice(0, -3)}y`;
  else if (value.endsWith("ing") && value.length > 5) {
    value = value.slice(0, -3);
    if (value.length > 3 && value.at(-1) === value.at(-2)) value = value.slice(0, -1);
  } else if (value.endsWith("ed") && value.length > 4) {
    value = value.slice(0, -2);
    if (value.length > 3 && value.at(-1) === value.at(-2)) {
      const stripped = value.slice(0, -1);
      const inventoryHead = (candidate: string) => (inventoryData as Array<{ terms: string[] }>).some((entry) => entry.terms.some((term) => (term.toLowerCase().split(/[^a-z]+/)[0] ?? "") === candidate));
      value = inventoryHead(value) && !inventoryHead(stripped) ? value : stripped;
    }
    if (/[^s][csvz]$/.test(value)) value = `${value}e`;
    const withE = `${value}e`;
    if (withE !== value && (inventoryData as Array<{ terms: string[] }>).some((entry) => entry.terms.some((term) => {
      const head = term.toLowerCase().split(/[^a-z]+/)[0] ?? "";
      return head === withE;
    }))) value = withE;
    if (value === "expect" || value === "requir" || value === "oblig") {
      /* keep the stem the deontic category uses */
    }
  } else if (/(?:ches|shes|sses|xes|zes|oes)$/.test(value) && value.length > 4) value = value.slice(0, -2);
  else if (value.endsWith("s") && !value.endsWith("ss") && value.length > 3) value = value.slice(0, -1);
  if (value === "requir") return "require";
  if (value === "oblig") return "oblige";
  if (value === "compell") return "compel";
  return value;
}

function tokenize(text: string): Token[] {
  const raw = text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[’']/g, "'");
  const parts = raw.split(/[^a-z']+/).filter((word) => word.length > 0);
  const tokens: Token[] = [];
  for (const part of parts) {
    if (part === "can't" || part === "cannot") {
      tokens.push({ bare: "can", lemma: "can" }, { bare: "not", lemma: "not" });
      continue;
    }
    if (part.endsWith("n't")) {
      const stem = part.slice(0, -3);
      const bareStem = stem === "wo" ? "will" : stem === "ca" ? "can" : stem === "sha" ? "shall" : stem;
      tokens.push({ bare: bareStem, lemma: lemmaOf(bareStem) }, { bare: "not", lemma: "not" });
      continue;
    }
    if (part === "that's" || part === "that're") {
      tokens.push({ bare: "is", lemma: "be" });
      continue;
    }
    tokens.push({ bare: part, lemma: lemmaOf(part) });
  }
  return tokens;
}

function isAux(token: Token): boolean {
  return AUX.has(token.bare) || AUX.has(token.lemma) || token.bare === "ought";
}

function isParticiple(token: Token): boolean {
  return token.bare.endsWith("ing") || (token.bare.endsWith("ed") && token.bare.length > 4) || (token.bare.endsWith("en") && token.bare.length > 4 && token.bare !== "been") || token.bare === "begun" || token.bare === "held" || token.bare === "taken" || token.bare === "gone" || token.bare === "put" || token.bare === "rung" || token.bare === "hung";
}

function closed(token: Token): boolean {
  return CLOSED_CLASS.has(token.bare) || CLOSED_CLASS.has(token.lemma) || isAux(token);
}

/** A whose-noun is another proceeding when it is itself an inventory act, not the vote. */
function otherProceeding(noun: string): boolean {
  const head = lemmaOf(noun);
  if (head === "vote") return false;
  for (const entry of inventoryData as Array<{ terms: string[] }>) {
    for (const term of entry.terms) {
      const parts = term.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 2 && !CLOSED_CLASS.has(word));
      if (lemmaOf(parts[parts.length - 1] ?? "") !== head) continue;
      const first = lemmaOf(parts[0] ?? "");
      if (first !== "declare" && first !== head) return true;
    }
  }
  return false;
}

function pluralNoun(noun: string): boolean {
  const value = bare(noun);
  if (!value.endsWith("s") || value.endsWith("ss")) return false;
  const stem = lemmaOf(value);
  return stem !== value;
}

function phaseLemma(lemma: string): boolean {
  return boundaryVerb(lemma);
}

/**
 * The predicate that belongs to the vote. A relative whose antecedent is the vote
 * is that predicate. A singular complement that is not another proceeding is the
 * vote's own result. A plural complement, a modifier, or another proceeding is not.
 */
function voteAttachment(tokens: Token[]): { role: "result" | "other" | "modifier"; head: string; rest: Token[] } | null {
  let index = 0;
  while (index < tokens.length && (tokens[index]?.bare === "the" || tokens[index]?.bare === "a")) index += 1;
  const first = tokens[index];
  if (!first) return null;
  if (first.bare === "whereof") {
    let cursor = index + 1;
    while (tokens[cursor] && (tokens[cursor]?.bare === "the" || tokens[cursor]?.bare === "a" || tokens[cursor]?.bare === "an")) cursor += 1;
    const noun = tokens[cursor];
    if (!noun) return null;
    const role = otherProceeding(noun.bare) ? "other" : "result";
    return { role, head: noun.lemma, rest: tokens.slice(cursor + 1) };
  }
  if (first.bare === "whose") {
    const noun = tokens[index + 1];
    if (!noun) return null;
    const role = otherProceeding(noun.bare) ? "other" : pluralNoun(noun.bare) ? "modifier" : "result";
    return { role, head: noun.lemma, rest: tokens.slice(index + 2) };
  }
  if (first.bare === "who") return { role: "result", head: "", rest: tokens.slice(index + 1) };
  const ofWhich = tokens.slice(index).findIndex((token, at) => token.bare === "of" && tokens[index + at + 1]?.bare === "which");
  if (ofWhich > 0) {
    const noun = tokens[index + ofWhich - 1];
    if (!noun || closed(noun)) return null;
    const role = otherProceeding(noun.bare) ? "other" : pluralNoun(noun.bare) ? "modifier" : "result";
    return { role, head: noun.lemma, rest: tokens.slice(index + ofWhich + 2) };
  }
  if (first.bare === "that" || first.bare === "which") return { role: "result", head: "", rest: tokens.slice(index + 1) };
  if (first.bare === "having") return { role: "result", head: "", rest: tokens.slice(index) };
  return null;
}

function leadingOfModifier(tokens: Token[]): Token[] {
  let rest = tokens;
  while (rest[0]?.bare === "of" || rest[0]?.bare === "on") {
    let cursor = 1;
    while (rest[cursor] && (DETERMINER.has(rest[cursor]?.bare ?? "") || rest[cursor]?.bare === "the" || rest[cursor]?.bare === "a" || rest[cursor]?.bare === "an")) cursor += 1;
    if (!rest[cursor] || closed(rest[cursor]!)) break;
    cursor += 1;
    rest = rest.slice(cursor);
  }
  return rest;
}

function obligationLemma(token: Token): boolean {
  return token.lemma === "expect" || token.bare.startsWith("expect") || token.bare.startsWith("requir") || token.bare.startsWith("oblig") || token.bare.startsWith("compel") || token.bare === "bound" || token.bare === "duty" || token.bare === "incumbent" || token.bare === "obligation";
}

function readCluster(tokens: Token[]): { predicate: ClausePredicate; surface: string } | null {
  if (tokens.length === 0) return null;
  const surface = tokens.map((token) => token.bare).join(" ");
  const polarity = tokens.some((token) => token.bare === "not" || token.bare === "never" || token.bare === "no") || /\bno\s+longer\b/.test(surface) ? "negative" : "affirmative";
  let tense: ClausePredicate["tense"] = "present";
  let modality: ClausePredicate["modality"] = "actual";
  let voice: ClausePredicate["voice"] = "active";
  if (tokens.some((token) => token.bare === "will" || token.bare === "would")) tense = "future";
  if (tokens.some((token) => token.bare === "shall")) {
    modality = "obligation";
    tense = "future";
  }
  if (tokens.some((token) => token.bare === "was" || token.bare === "were" || token.bare === "previously")) tense = "past";
  const had = tokens.findIndex((token) => token.bare === "had");
  if (had >= 0) tense = "past";
  if (tokens.some((token) => MODAL.has(token.bare) && (token.bare === "may" || token.bare === "might" || token.bare === "could" || token.bare === "can")) && !surface.includes("cannot") && !/\bcan not\b/.test(surface)) modality = "possibility";
  if (surface.includes("cannot") || /\bcan not\b/.test(surface)) modality = "actual";
  if (tokens.some((token) => token.bare === "must" || token.bare === "should" || token.bare === "ought")) modality = "obligation";
  const haveTo = tokens.findIndex((token, index) => (token.bare === "have" || token.bare === "has" || token.bare === "need" || token.bare === "needs") && tokens[index + 1]?.bare === "to");
  if (haveTo >= 0) modality = "obligation";
  if (tokens.some((token) => obligationLemma(token) || token.bare === "duty" || token.bare === "incumbent")) modality = "obligation";
  const aboutTo = /\babout\s+to\b/.test(surface) || /\bgoing\s+to\b/.test(surface);
  if (aboutTo) modality = "prospective";
  const copulaFrame = tokens.findIndex((token, index) => (token.lemma === "be" || token.bare === "is" || token.bare === "are" || token.bare === "be") && tokens[index + 1] && !isAux(tokens[index + 1]!) && (tokens[index + 2]?.bare === "to" || tokens[index + 2]?.bare === "of"));
  if (copulaFrame >= 0 && modality === "actual") {
    const word = tokens[copulaFrame + 1];
    if (word && !obligationLemma(word) && !surface.includes("cannot")) modality = "possibility";
  }
  if (/\bat\s+\w+\s+to\b/.test(surface) && modality === "actual") modality = "possibility";
  if (tense === "future" && modality === "possibility") {
    /* a future modal of possibility stays possibility */
  }
  const finiteHave = tokens.findIndex((token) => token.bare === "have" || token.bare === "has" || token.bare === "having" || token.bare === "had");
  const afterHave = finiteHave >= 0 ? tokens.slice(finiteHave + 1).find((token) => !isAux(token) && token.bare !== "not" && token.bare !== "to") : undefined;
  const progressive = tokens.findIndex((token, index) => (token.bare === "is" || token.bare === "are" || token.bare === "be" || token.bare === "was" || token.bare === "were") && tokens[index + 1] && (tokens[index + 1]!.bare.endsWith("ing") || tokens[index + 1]!.bare === "being"));
  const being = tokens.findIndex((token) => token.bare === "being");
  let lemma = "be";
  let aspect: ClausePredicate["aspect"] = "state";
  if (being >= 0 && tokens[being + 1] && isParticiple(tokens[being + 1]!)) {
    voice = "passive";
    lemma = tokens[being + 1]!.lemma;
    aspect = phaseLemma(lemma) ? "phase" : "occurrence";
  } else if (progressive >= 0 && tokens[progressive + 1]?.bare.endsWith("ing")) {
    const verb = tokens[progressive + 1]!;
    lemma = verb.lemma === "ongo" ? "go" : verb.lemma;
    const after = tokens.slice(progressive + 2);
    const particle = after.find((token) => !ADVERB.has(token.bare) && token.bare !== "its" && token.bare !== "the" && token.bare !== "a");
    const depleted = particle != null && (completiveParticle(particle.bare) || (particle.bare === "short" && after.some((token) => token.bare === "of")));
    if (verb.bare === "pending") aspect = "phase";
    else if (phaseLemma(lemma) || depleted) aspect = "phase";
    else aspect = "occurrence";
  } else if (afterHave && isParticiple(afterHave)) {
    lemma = afterHave.lemma;
    if (afterHave.lemma === "be" || afterHave.bare === "been") tense = "past";
    else if (inchoativeVerb(lemma) && tense !== "past") aspect = "occurrence";
    else aspect = "phase";
    if (tokens.some((token) => token.bare === "was" || token.bare === "were")) voice = "passive";
  } else {
    const verbLike = (token: Token, index: number) => {
      if (isAux(token) || closed(token) || token.bare === "not" || token.bare === "to" || token.bare === "of") return false;
      if (isParticiple(token)) return true;
      if (PREP.has(tokens[index - 1]?.bare ?? "")) return false;
      const lemma = lemmaOf(token.bare);
      if (token.bare === `${lemma}s` && token.bare !== lemma) return true;
      return index > 0 && isAux(tokens[index - 1]!) && token.bare === lemma;
    };
    const lexicalAt = tokens.findIndex((token, index) => verbLike(token, index));
    const stood = lexicalAt >= 0 && (tokens[lexicalAt]?.lemma === "stand" || tokens[lexicalAt]?.lemma === "remain");
    const participleAfter = stood ? tokens.findIndex((token, index) => index > lexicalAt && isParticiple(token)) : -1;
    const lexical = tokens[participleAfter >= 0 ? participleAfter : lexicalAt];
    const copulaParticiple = tokens.findIndex((token, index) => (token.bare === "is" || token.bare === "are" || token.bare === "be" || token.bare === "been") && tokens[index + 1] && isParticiple(tokens[index + 1]!) && !tokens[index + 1]!.bare.endsWith("ing"));
    if (copulaParticiple >= 0) {
      voice = "passive";
      lemma = tokens[copulaParticiple + 1]!.lemma;
      aspect = lightVerb(lemma) && !phaseLemma(lemma) ? "occurrence" : "phase";
    } else if (/\b(?:over|pending)\b/.test(surface)) {
      lemma = "be";
      aspect = "phase";
    } else if (/\b(?:in\s+progress|under\s+way|in\s+session|underway)\b/.test(surface) || tokens.some((token) => token.bare === "ongoing" || token.bare === "underway")) {
      lemma = "be";
      aspect = "occurrence";
    } else if (lexical && !phaseLemma(lexical.lemma)) {
      lemma = lexical.lemma;
      const afterIndex = tokens.lastIndexOf(lexical);
      const particle = tokens.slice(afterIndex + 1).find((token) => completiveParticle(token.bare) || token.bare === "short");
      const manner = tokens.slice(afterIndex + 1).some((token) => token.bare === "of") && particle?.bare === "short";
      const copularAdjective = tokens.some((token) => token.bare === "is" || token.bare === "are") && !lexical.bare.endsWith("ing") && !isParticiple(lexical);
      if (particle && (completiveParticle(particle.bare) || manner || particle.bare === "short")) aspect = "phase";
      else if (copularAdjective) aspect = "phase";
      else if (lexical.bare.endsWith("ing") && phaseLemma(lexical.lemma)) aspect = "phase";
      else aspect = "occurrence";
      if (tokens.some((token) => token.bare === "is" || token.bare === "are") && isParticiple(lexical) && !lexical.bare.endsWith("ing") && !lightVerb(lemma)) {
        voice = "passive";
        aspect = "phase";
      }
    } else if (lexical && phaseLemma(lexical.lemma)) {
      lemma = lexical.lemma;
      aspect = "phase";
    }
  }
  if (modality !== "actual" || polarity === "negative" || tense !== "present") {
    if (aspect === "occurrence" && modality !== "actual") aspect = "state";
    if (polarity === "negative" || tense !== "present") aspect = tense === "present" && modality === "actual" ? aspect : "phase";
  }
  if (polarity === "negative") aspect = "phase";
  if (tense !== "present") aspect = "phase";
  if (modality !== "actual") aspect = "state";
  return { predicate: { lemma, tense, polarity, modality, aspect, voice }, surface };
}

function applyOpener(tokens: Token[], predicate: ClausePredicate): ClausePredicate {
  const first = tokens[0];
  if (!first) return predicate;
  const next = { ...predicate };
  if (CONDITIONAL.has(first.bare) || ((first.bare.endsWith("ing") || first.bare.endsWith("ed")) && !isAux(first) && !PREP.has(first.bare) && !CONJUNCTION.has(first.bare) && !ADVERB.has(first.bare) && first.bare !== "having")) {
    if (next.modality === "actual") next.modality = "possibility";
  } else if (SHIFT_FUTURE.has(first.bare)) {
    if (next.tense === "present") next.tense = "future";
  } else if (SHIFT_PAST.has(first.bare)) {
    next.tense = "past";
  }
  if (next.tense !== "present" || next.polarity !== "affirmative" || next.modality !== "actual") {
    if (next.aspect === "occurrence") next.aspect = next.modality === "actual" ? "phase" : "state";
  }
  return next;
}

function officeAt(tokens: Token[]): number {
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token || !officeHead(token.lemma)) continue;
    return index;
  }
  return -1;
}

function bodyWordsAroundOffice(tokens: Token[]): Token[] {
  const at = officeAt(tokens);
  if (at < 0) return tokens;
  const body: Token[] = [];
  for (let cursor = at - 1; cursor >= 0; cursor -= 1) {
    const token = tokens[cursor];
    if (!token) break;
    if (token.bare === "the" || token.bare === "a" || token.bare === "an") continue;
    if (token.bare === "of" || token.bare === "for") break;
    if (presentDeixis(token.bare) || thisHouse(token.lemma) || pastDeixis(token.bare) || OTHER_POSSESSOR.has(token.bare) || officeMod(token.bare) || !closed(token)) {
      body.unshift(token);
      continue;
    }
    break;
  }
  let cursor = at + 1;
  const next = tokens[cursor];
  if (next?.bare === "s") cursor += 1;
  const link = tokens[cursor];
  const participial = link && (link.bare.endsWith("ed") || link.bare.endsWith("ing")) && !isAux(link);
  if (participial) cursor += 1;
  if (PREP.has(tokens[cursor]?.bare ?? "") || tokens[cursor]?.bare === "of" || tokens[cursor]?.bare === "for" || tokens[cursor]?.bare === "with" || tokens[cursor]?.bare === "to") {
    cursor += 1;
    while (cursor < tokens.length) {
      const token = tokens[cursor];
      if (!token || isAux(token) || token.bare === "may" || token.bare === "must") break;
      body.push(token);
      cursor += 1;
    }
  }
  return body;
}

function houseOf(tokens: Token[]): boolean {
  const naming = tokens.filter((token) => {
    if (token.bare === "s" || token.bare === "te" || token.bare === "o") return false;
    if (presentDeixis(token.bare) || presentDeixis(token.lemma)) return false;
    if (officeMod(token.bare) || officeHead(token.lemma)) return false;
    if (closed(token) || PREP.has(token.bare)) return false;
    return true;
  });
  if (tokens.some((token) => pastDeixis(token.bare) || OTHER_POSSESSOR.has(token.bare))) return false;
  if (naming.length === 0) return true;
  return naming.every((token) => thisHouse(token.lemma) || thisHouse(token.bare));
}

function anotherCommittee(tokens: Token[]): boolean {
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index]?.lemma !== "committee") continue;
    const previous = tokens[index - 1];
    if (previous && !closed(previous) && !LOCATIVE.has(previous.bare) && previous.bare !== "whole" && !thisHouse(previous.lemma)) return true;
    const prep = tokens[index + 1];
    if (!prep || prep.bare !== "of") continue;
    const rest = tokens.slice(index + 2).filter((token) => !closed(token) && !PREP.has(token.bare));
    if (rest.length === 0) continue;
    if (rest.every((token) => token.bare === "whole" || thisHouse(token.lemma) || thisHouse(token.bare))) continue;
    return true;
  }
  return false;
}

function appointsOffice(tokens: Token[], predicate: ClausePredicate | null): ClauseComplement | null {
  if (predicate?.lemma === "vote" || predicate?.lemma === "cast") return null;
  if (tokens.some((token) => token.lemma === "vote" || token.lemma === "cast")) return null;
  const at = officeAt(tokens);
  if (at < 0) return null;
  let cursor = at - 1;
  while (cursor >= 0 && (officeMod(tokens[cursor]?.bare ?? "") || tokens[cursor]?.bare === "the" || tokens[cursor]?.bare === "a" || tokens[cursor]?.bare === "an")) cursor -= 1;
  const governor = tokens[cursor];
  if (!governor) return null;
  const link = governor.bare === "of" || governor.bare === "for" || governor.bare === "forward";
  const nominal = governor.bare.endsWith("ing") || governor.bare.endsWith("ion") || governor.bare.endsWith("ment") || governor.bare.endsWith("al");
  const auxBefore = tokens.slice(0, cursor).some((token) => isAux(token));
  const verb = auxBefore && !closed(governor) && !PREP.has(governor.bare) && predicate?.voice !== "passive";
  if (!link && !nominal && !verb) return null;
  const head = tokens.slice(Math.max(0, at - 2), at + 1).filter((token) => officeMod(token.bare) || officeHead(token.lemma)).map((token) => token.bare).join(" ");
  return { head, role: "office" };
}

function asksRecipient(tokens: Token[]): boolean {
  const put = tokens.findIndex((token) => token.lemma === "put");
  const question = tokens.findIndex((token) => token.lemma === "question");
  if (put < 0 || question < 0) return false;
  const to = tokens.findIndex((token, index) => token.bare === "to" && index > Math.min(put, question));
  return to >= 0 && tokens.slice(to + 1).some((token) => !closed(token));
}

function asksFurther(tokens: Token[]): boolean {
  const surface = tokens.map((token) => token.bare).join(" ");
  if (/\bat\s+what\s+[a-z]+/.test(surface)) return true;
  if (/\bwhat\s+(?:[a-z]+\s+)?does\b/.test(surface)) return true;
  if (/\bwhen\s+can\b/.test(surface)) return true;
  return false;
}

const QUESTION_AUX = new Set(["can", "could", "may", "might", "must", "should", "shall", "will", "would", "does", "do", "did"]);

/** The finite of the question, not the finite of a leading circumstance or a relative. */
function questionAuxIndex(tokens: Token[]): number {
  let found = -1;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token || !QUESTION_AUX.has(token.bare)) continue;
    const previous = tokens[index - 1];
    if (previous && (previous.bare === "which" || previous.bare === "who" || previous.bare === "that" || previous.bare === "whereof")) continue;
    return index;
  }
  if (found >= 0) return found;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token || (token.bare !== "is" && token.bare !== "are" && token.bare !== "was" && token.bare !== "were")) continue;
    const next = tokens[index + 1];
    if (next && isParticiple(next)) return index;
    const previous = tokens[index - 1];
    if (previous && !QUESTION_AUX.has(previous.bare) && previous.bare !== "where" && previous.bare !== "when" && previous.bare !== "what" && previous.bare !== "who" && index !== 0) continue;
    return index;
  }
  return -1;
}

function askingCluster(tokens: Token[]): { subject: string | null; voice: "active" | "passive"; lemma: string; start: number } | null {
  const preferred = questionAuxIndex(tokens);
  for (let index = 0; index < tokens.length; index += 1) {
    if (preferred >= 0 && index !== preferred) continue;
    const token = tokens[index];
    if (!token || !isAux(token)) continue;
    const beAt = tokens.findIndex((item, at) => at > index && item.lemma === "be" && tokens[at + 1] && isParticiple(tokens[at + 1]!));
    if (beAt >= 0) {
      const before = tokens.slice(0, beAt).filter((item) => !closed(item) && !isAux(item) && !PREP.has(item.bare));
      return { subject: before.length > 0 ? before[before.length - 1]!.lemma : null, voice: "passive", lemma: tokens[beAt + 1]!.lemma, start: index };
    }
    const previous = tokens[index - 1];
    const following = tokens[index + 1];
    if (previous && (previous.bare === "which" || previous.bare === "who" || previous.bare === "that") && following && following.bare !== "the" && following.bare !== "a" && following.bare !== "an") continue;
    let cursor = index + 1;
    if (tokens[cursor]?.bare === "not") cursor += 1;
    if ((token.bare === "is" || token.bare === "are" || token.bare === "was" || token.bare === "were") && tokens[cursor] && isParticiple(tokens[cursor])) {
      const before = tokens.slice(0, index).filter((item) => !closed(item) && !isAux(item) && !PREP.has(item.bare));
      return { subject: before.length > 0 ? before[before.length - 1]!.lemma : null, voice: "passive", lemma: tokens[cursor].lemma, start: index };
    }
    if (tokens[cursor]?.bare === "the" || tokens[cursor]?.bare === "a" || tokens[cursor]?.bare === "an") cursor += 1;
    const noun = tokens[cursor];
    if (!noun || closed(noun) || isAux(noun)) continue;
    const modalQuestion = QUESTION_AUX.has(token.bare);
    const inventoryVerb = (item: Token) => item.lemma.length > 2 && (inventoryData as Array<{ terms: string[] }>).some((entry) => entry.terms.some((term) => term.toLowerCase().startsWith(`${item.lemma} `) || term.toLowerCase() === item.lemma));
    if (modalQuestion && noun && inventoryVerb(noun)) {
      const before = tokens.slice(0, index).filter((item) => !closed(item) && !isAux(item));
      return { subject: before.length > 0 ? before[before.length - 1]!.lemma : null, voice: "active", lemma: noun.lemma, start: index };
    }
    if (modalQuestion) {
      let head = noun;
      let look = cursor + 1;
      while (tokens[look] && !inventoryVerb(tokens[look]) && !isAux(tokens[look]) && tokens[look].bare !== "to" && tokens[look].bare !== "be" && look < cursor + 4) {
        if (!closed(tokens[look]!)) head = tokens[look]!;
        look += 1;
      }
      const passiveWord = (item: Token | undefined) => item != null && (isParticiple(item) || item.bare === "put" || item.bare === "set");
      const afterNoun = tokens[look];
      if (afterNoun && (afterNoun.bare === "be" || afterNoun.lemma === "be") && passiveWord(tokens[look + 1])) {
        return { subject: null, voice: "passive", lemma: tokens[look + 1]!.lemma, start: index };
      }
      if (tokens[look] && inventoryVerb(tokens[look])) return { subject: head.lemma, voice: "active", lemma: tokens[look].lemma, start: index };
      const following = tokens[cursor + 1];
      if (following && (following.bare === "be" || following.lemma === "be") && tokens[cursor + 2] && isParticiple(tokens[cursor + 2])) {
        return { subject: null, voice: "passive", lemma: tokens[cursor + 2].lemma, start: index };
      }
      if (following && (following.bare === "who" || following.bare === "which" || following.bare === "that")) {
        const verb = tokens.slice(cursor + 2).find((item) => inventoryVerb(item) && !isParticiple(item));
        if (verb) return { subject: noun.lemma, voice: "active", lemma: verb.lemma, start: index };
      }
      if (following && !isAux(following) && following.bare !== "be" && following.bare !== "to") return { subject: noun.lemma, voice: "active", lemma: following.lemma, start: index };
    }
    let end = cursor;
    while (tokens[end + 1]) {
      const follow = tokens[end + 1]!;
      const infinitive = tokens[end + 2]?.bare === "to";
      if (isParticiple(follow) && infinitive) break;
      if (isAux(follow) || follow.bare === "to" || follow.bare === "whether" || follow.bare === "if" || follow.bare === "be" || follow.lemma === "be" || inventoryVerb(follow)) break;
      end += 1;
      if (end > cursor + 3) break;
    }
    const next = tokens[end + 1];
    if (next && (next.bare === "be" || next.lemma === "be") && tokens[end + 2] && isParticiple(tokens[end + 2]!)) {
      return { subject: null, voice: "passive", lemma: tokens[end + 2]!.lemma, start: index };
    }
    const head = tokens[end] ?? noun;
    const agentNoun = noun && !closed(noun) && noun.bare !== "it" && noun.bare !== "there" ? noun : head;
    const agent = agentNoun.bare === "it" || agentNoun.bare === "there" ? null : agentNoun.lemma;
    const infinitiveAt = tokens.findIndex((token, at) => at > end && token.bare === "to" && tokens[at + 1] && !isAux(tokens[at + 1]!));
    const verb = infinitiveAt >= 0
      ? tokens[infinitiveAt + 1]
      : tokens.slice(end + 1).find((item) => !isAux(item) && item.bare !== "to" && item.bare !== "of" && item.bare !== "not" && !DETERMINER.has(item.bare));
    return { subject: agent, voice: "active", lemma: verb?.lemma ?? "be", start: index };
  }
  return null;
}

function readComplement(tokens: Token[], predicate: ClausePredicate | null): { complement: ClauseComplement | null; predicateTokens: Token[]; owned: boolean } {
  const attachment = voteAttachment(tokens);
  if (attachment && (attachment.role === "other" || attachment.role === "modifier")) {
    return { complement: { head: attachment.head, role: attachment.role }, predicateTokens: [], owned: false };
  }
  if (attachment?.role === "result") {
    return { complement: attachment.head ? { head: attachment.head, role: "result" } : null, predicateTokens: leadingOfModifier(attachment.rest), owned: true };
  }
  const stripped = leadingOfModifier(tokens);
  if (asksRecipient(tokens)) return { complement: { head: "question", role: "recipient" }, predicateTokens: stripped, owned: true };
  const office = appointsOffice(tokens, predicate);
  if (office) return { complement: office, predicateTokens: stripped, owned: true };
  if (asksFurther(tokens)) return { complement: { head: "further", role: "further" }, predicateTokens: stripped, owned: true };
  if (anotherCommittee(tokens)) return { complement: { head: "committee", role: "committee" }, predicateTokens: stripped, owned: true };
  const around = officeAt(tokens) >= 0 ? bodyWordsAroundOffice(tokens) : null;
  if (around && around.length > 0) {
    const house = houseOf(around);
    const head = [...around].reverse().find((token) => !closed(token) && !PREP.has(token.bare))?.lemma ?? "";
    return { complement: { head, role: "body", house }, predicateTokens: stripped, owned: true };
  }
  if (tokens.length === 1 && officeAt(tokens) < 0) {
    const token = tokens[0]!;
    const house = presentDeixis(token.bare) || token.bare === "our" || thisHouse(token.lemma) || thisHouse(token.bare);
    if (house || !closed(token)) return { complement: { head: token.lemma, role: "body", house }, predicateTokens: stripped, owned: true };
  }
  if (tokens.length > 1 && tokens.length <= 6 && officeAt(tokens) < 0 && !tokens.some((token) => isAux(token))) {
    const house = houseOf(tokens);
    const head = [...tokens].reverse().find((token) => !closed(token))?.lemma ?? tokens[0]?.lemma ?? "";
    return { complement: { head, role: "body", house }, predicateTokens: stripped, owned: true };
  }
  return { complement: null, predicateTokens: stripped, owned: true };
}

/** Tokens of the clause that asks, from its own aux up to a later aux. A leading circumstance stays out. */
function askingTokens(text: string): Token[] {
  const tokens: Token[] = [];
  const breakBefore: boolean[] = [];
  let afterBreak = false;
  for (const chunk of text.split(/([,;])/)) {
    if (chunk === "," || chunk === ";") {
      afterBreak = true;
      continue;
    }
    for (const token of tokenize(chunk)) {
      breakBefore.push(afterBreak);
      afterBreak = false;
      tokens.push(token);
    }
  }
  const auxes: number[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    if (!QUESTION_AUX.has(tokens[index]?.bare ?? "")) continue;
    const previous = tokens[index - 1];
    if (previous && (previous.bare === "which" || previous.bare === "who" || previous.bare === "that" || previous.bare === "whereof")) continue;
    auxes.push(index);
  }
  const start = auxes.find((index) => breakBefore[index]) ?? auxes[0] ?? -1;
  if (start < 0) return tokens;
  const next = auxes.find((index) => index > start) ?? tokens.length;
  return tokens.slice(start, next);
}

function forumOf(tokens: Token[]): "whole" | "other" | "house" | null {
  if (anotherCommittee(tokens)) return "other";
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index]?.lemma !== "committee") continue;
    const previous = tokens[index - 1];
    const named = previous && !closed(previous) && !LOCATIVE.has(previous.bare) && previous.bare !== "whole" && !thisHouse(previous.lemma);
    if (named) return "other";
    return "whole";
  }
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token || (token.lemma !== "house" && !thisHouse(token.lemma) && !thisHouse(token.bare))) continue;
    if (tokens[index - 1]?.bare === "of") continue;
    return "house";
  }
  return null;
}

function voteKindOf(tokens: Token[]): "party" | "personal" | null {
  const words = tokens.map((token) => token.lemma);
  if (words.includes("personal") && words.includes("vote")) return "personal";
  if (words.includes("party") && words.includes("vote")) return "party";
  return null;
}

function contrastOf(tokens: Token[]): boolean {
  return tokens.some((token) => token.lemma.startsWith("differ") || token.lemma.startsWith("separat") || token.bare.startsWith("differ") || token.bare.startsWith("separat"));
}

function completion(lemma: string): boolean {
  return lemma === "be" || lemma === "final" || lemma === "finish" || lemma === "end" || lemma === "over" || boundaryVerb(lemma);
}

function markCircumstance(text: string, predicate: ClausePredicate | null, complement: ClauseComplement | null): ClauseCircumstance {
  const tokens = tokenize(text);
  const whoseAt = tokens.findIndex((token) => token.bare === "whose" || token.bare === "whereof");
  const ofWhich = tokens.findIndex((token, index) => token.bare === "of" && tokens[index + 1]?.bare === "which");
  const whichAt = tokens.findIndex((token) => token.bare === "which" || token.bare === "that");
  const attachment = whoseAt >= 0
    ? voteAttachment(tokens.slice(whoseAt))
    : ofWhich > 0
      ? voteAttachment(tokens.slice(Math.max(0, ofWhich - 1)))
      : whichAt >= 0
        ? voteAttachment(tokens.slice(whichAt))
        : voteAttachment(tokens);
  const vacant = tokens.find((token) => token.lemma === "vacant" || token.bare === "vacant" || token.bare === "emergency" || token.bare === "necessary");
  const attached = vacant
    ? { head: vacant.bare === "emergency" || vacant.bare === "necessary" ? "necessary" : vacant.lemma, role: "body" as const }
    : attachment
    ? { head: attachment.head, role: attachment.role === "modifier" ? "modifier" as const : attachment.role }
    : complement;
  const aboutVote = tokens.some((token) => token.lemma === "vote");
  const other = attached?.role === "other" || attached?.role === "modifier";
  const phase = predicate?.aspect === "phase" || predicate?.tense === "past";
  const resultHead = attached?.head ?? "";
  const ownResult = resultHead === "count" || resultHead === "tally";
  const bare = !resultHead && phase && predicate != null && completion(predicate.lemma);
  const resultOpen = predicate?.polarity === "negative" || predicate?.aspect === "occurrence";
  const voteClosed = aboutVote && !other && !resultOpen && (ownResult || bare);
  const occurringNow = aboutVote && !other && !voteClosed && predicate != null && predicate.polarity === "affirmative" && predicate.modality === "actual" && predicate.tense === "present" && (predicate.aspect === "occurrence" || predicate.lemma === "vote" || predicate.lemma === "course" || predicate.lemma === "occur");
  const displaced = tokens[0]?.bare === "before" || tokens.some((token) => token.bare === "been" || token.bare === "were" || token.bare === "was");
  const negative = tokens.some((token) => token.bare === "not" || token.bare === "outside" || token.bare === "no");
  const marked = predicate && negative ? { ...predicate, polarity: "negative" as const } : predicate;
  const bound = tokens[0]?.bare === "when" || tokens[0]?.bare === "whenever" || tokens[0]?.bare === "if";
  return { text, predicate: marked, complement: attached, voteKind: voteKindOf(tokens), voteClosed, occurringNow, displaced, forum: forumOf(tokens), bound };
}

function readClause(text: string): ClauseAnalysis {
  const parts = text.split(/,\s*and\s+/i);
  if (parts.length > 1) {
    const main = readClause(parts[0] ?? text);
    return { ...main, restClauses: [...parts.slice(1).map((part) => part.trim()), ...main.restClauses] };
  }
  const leadCut = text.match(/^\s*(?:when|while|after|once|before|if|should)\b[^,]*,\s*/i);
  const afterLead = leadCut ? text.slice(leadCut[0].length) : "";
  if (leadCut && leadCut[0].length < text.length && /^(?:may|might|can|could|must|shall|does|do|did|is|are|was|were|what|when|where|how|by|who)\b/i.test(afterLead)) {
    const inner = readClause(afterLead);
    const lead = leadCut[0].replace(/,\s*$/, "").trim();
    const circumstances = lead.split(/\s+and\s+/i).map((part) => {
      const partReading = readClause(part);
      const light = partReading.predicate?.lemma === "occur" || partReading.predicate?.lemma === "become" || partReading.predicate?.lemma === "arise" || partReading.predicate?.lemma === "exist";
      const named = partReading.subject || partReading.anchors.find((word) => word.length > 4 && word !== partReading.predicate?.lemma) || "";
      const predicate = light && named ? { ...partReading.predicate!, lemma: named } : partReading.predicate;
      return markCircumstance(part, predicate, partReading.complement);
    });
    const forum = circumstances.some((item) => item.forum === "other") ? "other" as const : circumstances.some((item) => item.forum === "whole") ? "whole" as const : inner.forum;
    const voteKind = circumstances.find((item) => item.voteKind)?.voteKind ?? inner.voteKind;
    return { ...inner, circumstance: circumstances[0] ?? inner.circumstance, circumstances: [...circumstances, ...inner.circumstances], forum, voteKind };
  }
  const happens = text.match(/^\s*what\s+happens\s+if\s+/i);
  if (happens) {
    const inner = readClause(text.slice(happens[0].length));
    return { ...inner, point: "follows" };
  }
  const medialWhile = text.search(/\bwhile\b/i);
  const trailingWhen = text.search(/\bwhen\b/i);
  const concessive = text.search(/\beven though\b|\balthough\b/i);
  const medialIf = text.search(/\bif\b/i);
  const cutAt = medialWhile > 0 ? medialWhile : concessive > 0 ? concessive : trailingWhen > 0 ? trailingWhen : medialIf > 0 ? medialIf : -1;
  const askingSource = cutAt > 0 ? text.slice(0, cutAt) : text;
  const tokens = askingTokens(askingSource);
  const asking = askingCluster(tokens);
  const preliminary = readCluster(tokens);
  const read = readComplement(tokens, preliminary?.predicate ?? null);
  const clusterTokens = read.owned ? read.predicateTokens : [];
  const cluster = clusterTokens.length > 0 ? readCluster(clusterTokens) : null;
  let predicate = cluster?.predicate ?? null;
  if (!predicate && asking && asking.lemma && asking.lemma !== "be") {
    const modality = tokens.some((item) => item.bare === "may" || item.bare === "might" || item.bare === "can" || item.bare === "could") && !text.includes("cannot")
      ? "possibility"
      : tokens.some((item) => item.bare === "must" || item.bare === "should" || item.bare === "shall")
        ? "obligation"
        : "actual";
    predicate = { lemma: asking.lemma, tense: "present", polarity: "affirmative", modality, aspect: "occurrence", voice: asking.voice };
  }
  if (predicate) predicate = applyOpener(tokens, predicate);
  if (predicate && (PREP.has(predicate.lemma) || DETERMINER.has(predicate.lemma))) {
    const lexical = tokens.find((token) => !PREP.has(token.lemma) && !DETERMINER.has(token.lemma) && !closed(token) && token.lemma.length > 2 && (inventoryData as Array<{ terms: string[] }>).some((entry) => entry.terms.some((term) => term.toLowerCase().startsWith(`${token.lemma} `))));
    if (lexical) predicate = { ...predicate, lemma: lexical.lemma };
  }
  if (predicate && asking && asking.lemma !== "be" && !PREP.has(asking.lemma)) predicate = { ...predicate, lemma: asking.lemma, voice: predicate.voice === "passive" ? "passive" : asking.voice };
  if (predicate) {
    const wrapper = tokens.findIndex((token) => token.lemma === "try" || token.lemma === "need" || token.lemma === "oblige" || token.lemma === "require" || token.bare === "incumbent" || token.bare === "obliged");
    if (wrapper >= 0) {
      const marker = tokens.findIndex((token, index) => index > wrapper && (token.bare === "to" || token.bare === "and"));
      const governed = marker >= 0 ? tokens.slice(marker + 1).find((token) => !closed(token) && !isAux(token) && !PREP.has(token.bare)) : undefined;
      if (governed) predicate = { ...predicate, lemma: governed.lemma };
    }
  }
  const noAt = tokens.findIndex((token, index) => token.bare === "no" && (tokens[index - 1]?.bare === "is" || tokens[index - 1]?.bare === "are"));
  if (predicate && noAt >= 0 && tokens[noAt + 1] && !closed(tokens[noAt + 1]!)) predicate = { ...predicate, lemma: tokens[noAt + 1]!.lemma, polarity: "negative" };
  if (predicate && tokens.some((token) => token.bare === "been") && tokens.some((token) => token.lemma === "committee")) predicate = { ...predicate, lemma: "committee" };
  if (predicate && asking && predicate.voice !== "passive") predicate = { ...predicate, voice: asking.voice };
  let subject = asking?.subject ?? null;
  if (predicate && (predicate.lemma === "happen" || predicate.lemma === "occur" || predicate.lemma === "possible" || predicate.lemma === "be") && subject) {
    const name = subject;
    const named = (inventoryData as Array<{ terms: string[] }>).flatMap((entry) => entry.terms.map((term) => term.toLowerCase().split(/[^a-z]+/)[0] ?? "")).find((head) => head.length > 3 && (name.startsWith(head) || (name.endsWith("ion") && head.startsWith(name.slice(0, 6)))));
    if (named) predicate = { ...predicate, lemma: named };
  }
  if (subject === "officer" && tokens.some((token) => token.bare === "presiding")) subject = "chairperson";
  const nominal = predicate && (predicate.lemma.endsWith("ion") || predicate.lemma.endsWith("ing") || predicate.lemma === "be" || predicate.lemma === "happen" || predicate.lemma === "possible" || predicate.lemma === "explain" || predicate.lemma === "rule")
    ? (predicate.lemma === "explain" || predicate.lemma === "rule" ? tokens.find((token) => token.bare.endsWith("ing"))?.bare ?? subject : (predicate.lemma.endsWith("ion") || predicate.lemma.endsWith("ing") ? predicate.lemma : subject))
    : null;
  if (predicate && nominal) {
    const named = (inventoryData as Array<{ terms: string[] }>).flatMap((entry) => entry.terms.map((term) => lemmaOf(term.toLowerCase().split(/[^a-z]+/).find((word) => word.length > 2) ?? ""))).find((head) => head.length > 3 && (nominal.startsWith(head) || head.startsWith(nominal.slice(0, Math.min(6, nominal.length)))));
    if (named && named !== "be") predicate = { ...predicate, lemma: named };
  }
  const predicateSurface = read.owned ? cluster?.surface ?? "" : "";
  let complement = read.complement;
  if (complement?.role === "body" && officeAt(tokens) < 0 && tokens.length > 8) complement = null;
  const objectWords: string[] = [];
  if (predicate && predicate.lemma !== "be") {
    const verbAt = tokens.findIndex((token) => token.lemma === predicate.lemma || lemmaOf(token.bare) === predicate.lemma);
    const rest = tokens.slice(Math.max(0, verbAt) + 1);
    const take = (token: Token | undefined) => {
      if (!token || closed(token) || PREP.has(token.bare) || token.lemma.length < 3) return;
      if (!objectWords.includes(token.lemma)) objectWords.push(token.lemma);
    };
    for (const token of rest) {
      if (PREP.has(token.bare) || PREP.has(token.lemma)) break;
      take(token);
    }
    const prepAt = rest.findIndex((token) => token.bare === "for" || token.bare === "to" || token.bare === "on" || token.bare === "of");
    if (prepAt >= 0) rest.slice(prepAt + 1, prepAt + 5).forEach((token) => take(token));
    const ofAt = tokens.findIndex((token) => token.bare === "of");
    if (ofAt >= 0 && (predicate.lemma.endsWith("e") || subject?.endsWith("ion") || subject?.endsWith("ing"))) tokens.slice(ofAt + 1, ofAt + 4).forEach((token) => take(token));
    if (!complement && objectWords.length > 0) complement = { head: objectWords[objectWords.length - 1] ?? "", role: "body" };
  }
  if (predicate?.voice === "passive") {
    const auxAt = tokens.findIndex((token) => token.lemma === "be" || token.bare === "be");
    tokens.slice(0, auxAt < 0 ? 0 : auxAt).forEach((token) => {
      if (!closed(token) && !isAux(token) && token.lemma.length > 2 && !objectWords.includes(token.lemma)) objectWords.push(token.lemma);
    });
  }
  const tailLead = cutAt > 0 ? text.slice(cutAt).replace(/\?+\s*$/, "").trim() : "";
  const comma = askingSource.indexOf(",");
  const commaLead = comma > 0 ? askingSource.slice(0, comma).trim() : "";
  const lead = tailLead || commaLead;
  let circumstance: ClauseCircumstance | null = null;
  if (lead && !/^(?:can|could|may|might|must|shall|will|does|do|did|is|are|was|were)\b/i.test(lead)) {
    const leadTokens = tokenize(lead);
    const leadCluster = readCluster(leadTokens);
    const leadRead = readComplement(leadTokens, leadCluster?.predicate ?? null);
    circumstance = markCircumstance(lead, leadCluster?.predicate ?? null, leadRead.complement);
  }
  const all = tokenize(text);
  const focus = predicate && predicate.lemma.length > 2 && predicate.lemma !== "be" && predicate.lemma !== "the" ? predicate.lemma : (complement?.head ?? "");
  const sequel = all[0]?.bare === "after";
  const anchors = [...new Set(all.map((token) => token.lemma).filter((word) => word.length > 4 && !CLOSED_CLASS.has(word)))];
  const asksTime = (all[0]?.bare === "how" && all[1]?.bare === "soon") || (all[0]?.bare === "when" && (all[1]?.bare === "must" || all[1]?.bare === "can"));
  const asksPlace = all[0]?.bare === "where";
  let point = asksPlace ? "where" as const : asksTime || (all[0]?.bare === "at" && all[1]?.bare === "what") ? "when" as const : all[0]?.bare === "what" && (all[1]?.lemma === "happen" || all.some((token) => token.lemma === "state")) ? (all.some((token) => token.lemma === "state") ? "content" as const : "follows" as const) : "whether" as const;
  const timeWord = all.some((token) => token.bare === "afterwards" || token.lemma === "soon" || token.bare === "earliest");
  if (point === "whether" && timeWord) point = "when";
  const circumstances = circumstance ? [circumstance] : [];
  const inCommittee = all.findIndex((token, index) => (token.bare === "in" || token.bare === "into") && all[index + 1]?.lemma === "committee");
  const inAt = all.findIndex((token, index) => token.bare === "in" && all[index + 1] && !PREP.has(all[index + 1]!.bare));
  if (inAt >= 0 && !circumstances.some((item) => item.complement?.head && otherProceeding(item.complement.head))) {
    const head = [...all.slice(inAt + 1, inAt + 6)].reverse().find((token) => !closed(token) && !PREP.has(token.bare));
    if (head && otherProceeding(head.lemma)) circumstances.push(markCircumstance(all.slice(inAt, inAt + 5).map((token) => token.bare).join(" "), null, { head: head.lemma, role: "other" }));
  }
  if (inCommittee >= 0 && !circumstances.some((item) => item.forum === "whole" || item.forum === "other")) {
    const phrase = all.slice(inCommittee, inCommittee + 2).map((token) => token.bare).join(" ");
    circumstances.push(markCircumstance(phrase, null, { head: "committee", role: "committee" }));
  }
  const emergencyAt = all.findIndex((token) => token.bare === "emergency");
  if (emergencyAt >= 0 && !circumstances.some((item) => item.complement?.head === "necessary")) {
    circumstances.push(markCircumstance(all.slice(Math.max(0, emergencyAt - 1), emergencyAt + 1).map((token) => token.bare).join(" "), null, { head: "necessary", role: "body" }));
  }
  const onAt = all.findIndex((token) => token.bare === "on");
  if (onAt >= 0 && !circumstances.some((item) => item.text.toLowerCase().includes(all[onAt + 1]?.bare ?? "\u0000"))) {
    const phrase = all.slice(onAt, onAt + 3).map((token) => token.bare).join(" ");
    circumstances.push(markCircumstance(phrase, null, { head: all[onAt + 1]?.lemma ?? "", role: "modifier" }));
  }
  let forum = forumOf(all);
  const otherForum = circumstances.find((item) => item.forum === "other");
  const wholeForum = circumstances.find((item) => item.forum === "whole");
  if (otherForum) forum = "other";
  else if (wholeForum) forum = "whole";
  const restricts = /^(?:when|whenever|if|after|once|while|before|where)\b/i.test(text);
  return { subject, predicate, predicateSurface, complement, circumstance: circumstances[0] ?? null, circumstances, forum, contrast: contrastOf(all), voteKind: voteKindOf(all), focus, sequel, anchors, asksTime, asksPlace, point, objectWords, restClauses: [], restricts };
}

let clauseOverride: ((text: string, reading: ClauseAnalysis) => ClauseAnalysis) | null = null;

/** A test changes one field of the reading. The checks read that field. */
export function setClauseReading(next: ((text: string, reading: ClauseAnalysis) => ClauseAnalysis) | null): void {
  clauseOverride = next;
}

const clauseCache = new Map<string, ClauseAnalysis>();

export function analyzeClause(text: string): ClauseAnalysis {
  if (!clauseOverride) {
    const cached = clauseCache.get(text);
    if (cached) return cached;
  }
  const reading = readClause(text);
  const result = clauseOverride ? clauseOverride(text, reading) : reading;
  if (!clauseOverride) clauseCache.set(text, result);
  return result;
}
