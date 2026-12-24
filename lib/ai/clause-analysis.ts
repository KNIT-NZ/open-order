import { AUXILIARIES, CLOSED_CLASS, COMPLEMENT_PREPOSITIONS, DETERMINERS, MODALS, PREPOSITIONS } from "@/lib/closed-class.js";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";

/**
 * One clause, read once. The relation checks read these fields.
 * Grammatical categories (auxiliary, modal, polarity, complement preposition,
 * aspectual verb, deictic time) fill the fields. A check does not keep its own
 * list of content words.
 */
export type ClausePredicate = {
  tense: "present" | "past" | "future";
  polarity: "affirmative" | "negative";
  modality: "actual" | "possibility" | "obligation" | "prospective";
  /** occurrence is the event itself; phase is its beginning or end; state is not the event. */
  aspect: "occurrence" | "phase" | "state";
};

export type ClauseAnalysis = {
  /** The subject the finite verb belongs to, when one is named. */
  subject: string | null;
  /** Finite predicate of that subject. */
  predicate: ClausePredicate | null;
  /** Surface of that predicate, for a caller that still matches wording. */
  predicateSurface: string;
  /** Complement attached to the subject: whose-noun, of/on phrase, or the body named on an office. */
  complement: { head: string; role: "result" | "other" | "modifier" | "body" } | null;
  /** The body named on an office is the New Zealand House of Representatives. */
  thisHouse: boolean;
  /** A committee's own complement names another committee. */
  committeeOther: boolean;
  /** This clause is not the time of the act. */
  displaced: boolean;
  /** The predicate appoints or elects the office in its complement. */
  appointsOffice: boolean;
  /** The clause asks a further point, the stage or the effect, rather than the act. */
  furtherPoint: boolean;
};

const AUX = new Set<string>(AUXILIARIES);
const MODAL = new Set<string>(MODALS);
const PREP = new Set<string>(PREPOSITIONS);
const COMPLEMENT = new Set<string>(COMPLEMENT_PREPOSITIONS);
const DETERMINER = new Set<string>(DETERMINERS);

/** Aspectual verbs: they place an event at its beginning or its end. They are not the event. */
const ASPECTUAL = new Set(["begin", "start", "end", "finish", "fail", "approach", "pend", "conclude", "defer"]);
/** A particle that completes a run rather than describing one that is still going. */
const COMPLETION = new Set(["out", "down", "off", "short"]);
/** Passive of a verb that is the event being conducted. */
const CONDUCTED = new Set(["hold", "take", "run"]);
/** Deictic time that is not now. */
const DEICTIC = new Set(["tomorrow", "yesterday", "soon", "next", "later"]);
/** A shifter introduces a clause that is not the time of the act. */
const SHIFTER = new Set(["after", "before", "until", "unless", "except", "supposing", "suppose", "assuming"]);
/** A past marker. */
const PAST = new Set(["was", "were", "been", "had", "previously"]);
/** Possessor that is not this House. Grammatical, not a name. */
const OTHER_POSSESSOR = new Set(["another", "other", "their", "its", "his", "her", "my", "former", "foreign"]);
/** A present, deictic modifier of an office. It does not name a body. */
const PRESENT_MODIFIER = new Set(["current", "new", "sitting", "present", "incumbent"]);
/** The name of this House, including Te Whare Māngai o Aotearoa. */
const THIS_HOUSE = new Set(["house", "representative", "representatives", "parliament", "zealand", "aotearoa", "whare", "mangai", "our"]);

function bare(word: string): string {
  return word.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z]/g, "");
}

function lemma(word: string): string {
  let value = bare(word);
  if (value === "held") return "hold";
  if (value === "taken") return "take";
  if (value.endsWith("ies") && value.length > 4) value = `${value.slice(0, -3)}y`;
  else if (value.endsWith("ing") && value.length > 5) {
    value = value.slice(0, -3);
    if (value.length > 3 && value.at(-1) === value.at(-2) && ASPECTUAL.has(value.slice(0, -1))) value = value.slice(0, -1);
  }
  else if (value.endsWith("ed") && value.length > 4) {
    const stem = value.slice(0, -2);
    value = ASPECTUAL.has(`${stem}e`) ? `${stem}e` : stem;
  }
  else if (value.endsWith("es") && ASPECTUAL.has(value.slice(0, -2))) value = value.slice(0, -2);
  else if (value.endsWith("s") && !value.endsWith("ss") && value.length > 3) value = value.slice(0, -1);
  return value;
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/['’]/g, "'").split(/[^a-z']+/).filter((word) => word.length > 0);
}

/** A whose-noun is another proceeding when it is itself an inventory act, not the vote's result. */
function otherProceeding(noun: string): boolean {
  const head = lemma(noun);
  if (head === "vote") return false;
  for (const entry of inventoryData as Array<{ terms: string[] }>) {
    for (const term of entry.terms) {
      const parts = term.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 2 && !CLOSED_CLASS.has(word));
      if (parts[parts.length - 1] !== head) continue;
      const first = parts[0] ?? "";
      if (first !== "declare" && first !== head) return true;
    }
  }
  return false;
}

/**
 * The predicate that belongs to the vote. A relative whose antecedent is the vote
 * is that predicate. A complement that is the vote's own result is that predicate.
 * A modifier, or a complement that is another proceeding, is not.
 */
export function votePredicate(tail: string): { surface: string; predicate: ClausePredicate | null } {
  let rest = tail.trim().replace(/[’']/g, "'");
  if (/^who\b/i.test(rest)) rest = rest.replace(/^who\s+/i, "");
  const whose = /^whose\s+([a-z]+)\b\s*([\s\S]*)$/i.exec(rest);
  if (whose) {
    if (otherProceeding(whose[1] ?? "")) return { surface: "", predicate: null };
    rest = (whose[2] ?? "").trim();
  }
  while (/^(?:of|on)\b/i.test(rest)) {
    const next = rest.replace(/^(?:of|on)\s+(?:(?:the|a|an|its|their)\s+)?[a-z][a-z'-]*/i, "").trim();
    if (next === rest) break;
    rest = next;
  }
  rest = rest.replace(/^that(?:'s|'re)\b/i, "is").replace(/^(?:that|which)\s+/i, "").trim();
  if (!rest) return { surface: "", predicate: null };
  return { surface: rest, predicate: classifyPredicate(rest) };
}

function classifyPredicate(surface: string): ClausePredicate {
  const text = surface.toLowerCase();
  const polarity = /n't|\bnot\b|\bnever\b/.test(text) ? "negative" : "affirmative";
  let modality: ClausePredicate["modality"] = "actual";
  if (/\b(?:about|going|due)\s+to\b/.test(text)) modality = "prospective";
  else if (/\b(?:may|might|could|can)\b/.test(text)) modality = "possibility";
  else if (/\b(?:must|should|ought)\b|\boblig|\b(?:bound|compelled)\s+to\b|\bincumbent\s+upon\b|\bduty\b|\brequired\b|\b(?:have|has|need|needs)\s+to\b/.test(text)) modality = "obligation";
  let tense: ClausePredicate["tense"] = "present";
  if (/\b(?:will|shall|would)\b/.test(text)) tense = "future";
  else if (/\b(?:was|were|been|had|previously)\b/.test(text)) tense = "past";
  let aspect: ClausePredicate["aspect"] = "state";
  const run = /\b(running|runs|run)\b([\s\S]*)$/.exec(text);
  if (run) {
    const after = (run[2] ?? "").trim();
    aspect = COMPLETION.has(bare(after.split(/\s+/)[0] ?? "")) ? "phase" : "occurrence";
  } else if (/\b(?:in\s+progress|under\s+way|in\s+session)\b/.test(text) || /\b(?:underway|ongoing)\b/.test(text)) {
    aspect = "occurrence";
  } else {
    const tokens = wordsOf(text);
    const lexical = tokens.map(lemma).find((word) => word.length > 2 && !AUX.has(word) && !MODAL.has(word) && !CLOSED_CLASS.has(word) && !COMPLETION.has(word) && !DEICTIC.has(word));
    const progressive = tokens.some((word) => word.endsWith("ing") && lemma(word) !== "be" && !ASPECTUAL.has(lemma(word)));
    const copula = /\b(?:is|are|was|were|being)\b/.test(text);
    if (lexical && ASPECTUAL.has(lexical)) aspect = "phase";
    else if (progressive) aspect = "occurrence";
    else if (lexical && CONDUCTED.has(lexical) && copula) aspect = "occurrence";
    else if (lexical && !copula && tense === "present" && modality === "actual") aspect = "occurrence";
  }
  return { tense, polarity, modality, aspect };
}

/** The subject of the finite verb, after any auxiliary. Not limited to one list of modals. */
export function clauseSubject(text: string): string | null {
  const match = /\b(?:may|must|shall|can|could|does|do|did|will|would|should|is|are)\s+(?:the|a|an)\s+([a-z]+)/i.exec(text);
  return match?.[1]?.toLowerCase() ?? null;
}

export function wordNamesThisHouse(word: string): boolean {
  return THIS_HOUSE.has(bare(word));
}

/** The named body is this House when every word that names it is a name of this House. */
export function bodyIsThisHouse(words: readonly string[]): boolean {
  const raw = words.map(bare).filter((word) => word.length > 0);
  if (raw.some((word) => OTHER_POSSESSOR.has(word))) return false;
  const naming = raw.filter((word) => word !== "s" && word !== "te" && word !== "o" && !PRESENT_MODIFIER.has(word) && !CLOSED_CLASS.has(word));
  if (naming.length === 0) return true;
  return naming.every((word) => wordNamesThisHouse(word));
}

/** A committee complement names another committee when its head is not the whole House. */
export function committeeNamesOther(question: string): boolean {
  const namedBefore = [...question.matchAll(/\b([a-z]+)\s+committee\b/gi)].some((match) => {
    const word = (match[1] ?? "").toLowerCase();
    return word.length > 0 && !CLOSED_CLASS.has(word) && word !== "whole";
  });
  if (namedBefore) return true;
  const preps = [...PREP].join("|");
  const pattern = new RegExp(`\\bcommittee\\s+(?:${preps})\\s+(?!the\\s+(?:whole|house)\\b)(?!(?:whole|house)\\b)[a-z]`, "i");
  return pattern.test(question);
}

/** The clause itself is off the time of the act. A shift said of another clause is not read here. */
export function clauseDisplaced(clause: string): boolean {
  const text = clause.trim().toLowerCase();
  const first = bare(text.split(/\s+/)[0] ?? "");
  if (SHIFTER.has(first)) return true;
  if (DEICTIC.has(first) || /^later\s+today\b/.test(text)) return true;
  if (/n't|\bnot\b|\bnever\b|\bno\s+longer\b|\bnot\s+yet\b/.test(text)) return true;
  if ([...PAST].some((word) => new RegExp(`\\b${word}\\b`).test(text))) return true;
  if (/\b(?:will|shall|would|might|could|should|cannot|can't|ought)\b/.test(text)) return true;
  if (/\b(?:going|about|due)\s+to\b/.test(text)) return true;
  return false;
}

const OFFICE = /\b(?:deputy\s+speaker|assistant\s+speaker|speaker|chairperson)\b/i;

/** Electing, appointing, choosing, selecting, nominating or proposing an office. */
export function clauseAppointsOffice(text: string): boolean {
  if (/\b(?:votes?|cast)\b/i.test(text)) return false;
  const appoints = /\b(?:elects?|appoints?|chooses?|choose|nominates?|proposes?)\b/i.test(text)
    || /\belections?\b/i.test(text)
    || /\bselects?\b(?!\s+committees?\b)/i.test(text);
  return appoints && OFFICE.test(text);
}

/** The question asks the stage or the effect of the act, a further point. */
export function clauseAsksFurther(question: string): boolean {
  return /\b(?:at\s+what\s+stage|what\s+stage|when\s+can|what\s+effect|what\s+does\s+it\s+mean)\b/i.test(question);
}

/** Obligation, including a duty and compelled to, read as modality. Permission is not obligation. */
export function clauseModality(question: string): ClausePredicate["modality"] {
  if (/\b(?:may|allowed|permitted)\b/i.test(question) && !/\b(?:must|shall|should|ought|duty|compelled|bound|incumbent|oblig|required)\b/i.test(question) && !/\b(?:have|has|need|needs)\s+to\b/i.test(question)) return "possibility";
  if (/\b(?:must|shall|should|ought)\b|\boblig|\b(?:bound|compelled)\s+to\b|\bincumbent\s+upon\b|\bduty\b|\brequired\b|\b(?:have|has|need|needs)\s+to\b|\bunder\s+an\s+obligation\b/i.test(question)) return "obligation";
  return "actual";
}

export function analyzeClause(text: string): ClauseAnalysis {
  const vote = votePredicate(text);
  return {
    subject: clauseSubject(text),
    predicate: vote.predicate,
    predicateSurface: vote.surface,
    complement: null,
    thisHouse: bodyIsThisHouse(wordsOf(text)),
    committeeOther: committeeNamesOther(text),
    displaced: clauseDisplaced(text),
    appointsOffice: clauseAppointsOffice(text),
    furtherPoint: clauseAsksFurther(text),
  };
}

export { AUX, COMPLEMENT, DETERMINER };
