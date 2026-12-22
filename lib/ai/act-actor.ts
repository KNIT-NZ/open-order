import { suffixStem } from "../procedural-mechanisms.js";

/**
 * Act attribution: the actor a text gives an act to.
 *
 * A question can name the actor who does an act ("the Speaker suspends a member", "when named by the
 * Speaker", "the suspension of a member by the Speaker"), and a unit can give the same act to an actor
 * ("a member suspended by the House", "on being ordered by the House", "the House may suspend"). When the
 * question gives an act to a named actor and a cited unit gives that act only to a different actor, the unit
 * does not support an answer about the asked actor, whatever the question shape.
 *
 * Withhold only. The check reads the question and the unit text; it never admits, adds or restores a unit.
 * A unit that gives the act to no actor, or that also gives it to the asked actor, is left as it was.
 */

/** Internal code recorded when a unit is dropped because it gives the asked act to a different actor. */
export const DIFFERENT_ACTOR_CODE = "different_actor_attribution";

export type ActAttribution = { actor: string; act: string };

const ACTOR_HEADS = new Set([
  "speaker", "house", "member", "minister", "clerk", "chairperson", "chair", "committee", "leader",
  "whip", "government", "opposition", "officer", "president", "secretary", "convener", "sponsor",
  "mover", "assembly", "panel", "board", "party", "governor",
]);
const OFFICE_MODIFIERS = new Set(["deputy", "assistant", "acting", "temporary", "prime", "vice", "associate", "presiding"]);
const DETERMINERS = new Set(["the", "a", "an", "any", "another", "each", "every", "that", "this"]);
const AUXILIARIES = new Set(["may", "must", "shall", "should", "can", "could", "will", "would", "might", "does", "do", "did", "has", "have", "had"]);
const ADVERBS = new Set(["not", "never", "also", "only", "then", "so", "first", "thereupon", "immediately", "forthwith"]);
const PASSIVE = new Set(["is", "are", "was", "were", "be", "been", "being", "having"]);
/** Words that are never the act or part of an actor phrase. */
const NOT_ACT = new Set([
  "of", "and", "or", "in", "on", "at", "to", "for", "with", "from", "by", "under", "who", "which", "that",
  "whose", "whom", "the", "a", "an", "any", "its", "his", "her", "their", "it", "if", "when", "where",
  "while", "unless", "as", "than", "into", "upon", "after", "before", "during", "there", "here", "this",
  "these", "those", "what", "why", "how", "whether", "no", "all", "each", "every", "another", "poss",
]);
/**
 * A noun phrase after one of these is an object, not the subject of the next verb. This is what stops a subject read
 * inside an of-phrase: in "a motion of the House may ..." the subject is the motion, never the House, whichever actor
 * or determiner follows "of".
 */
const OBJECT_PREPOSITIONS = new Set(["by", "of", "to", "from", "with", "against", "than", "for", "between", "among"]);
/** -ing words that work as prepositions or plain nouns, never as an act. */
const NON_ACT_ING = new Set(["during", "following", "concerning", "including", "regarding", "notwithstanding", "pending", "according", "excepting", "sitting"]);
const IRREGULAR_PARTICIPLES = new Set([
  "made", "held", "set", "put", "laid", "led", "met", "read", "sent", "sought", "brought", "kept", "told",
  "paid", "done", "given", "taken", "chosen", "seen", "shown", "heard", "struck", "withdrawn", "begun", "bound",
]);
const BOUNDARY = "|";

function tokens(text: string): string[] {
  return String(text ?? "")
    .toLowerCase()
    .replace(/([a-z])[\u0027\u2019]s\b/g, "$1 poss")
    .replace(/[.,;:?!()\u2014\u2013]/g, " | ")
    .replace(/[^a-z0-9|]+/g, " ")
    .split(" ")
    .filter((word) => word.length > 0);
}

function headOf(word: string | undefined): string | null {
  if (!word) return null;
  if (ACTOR_HEADS.has(word)) return word;
  if (word.endsWith("ies") && ACTOR_HEADS.has(word.slice(0, -3) + "y")) return word.slice(0, -3) + "y";
  if (word.endsWith("s") && ACTOR_HEADS.has(word.slice(0, -1))) return word.slice(0, -1);
  return null;
}

const isWord = (word: string | undefined): word is string => typeof word === "string" && /^[a-z]{3,}$/.test(word);
const isParticiple = (word: string | undefined) => isWord(word) && (/^[a-z]{3,}(?:ed|en)$/.test(word) || IRREGULAR_PARTICIPLES.has(word));
const isActNoun = (word: string | undefined) => isWord(word) && /^[a-z]{3,}(?:sion|tion|ment|al)s?$/.test(word);
/** Any -ing act word (naming, ordering, suspending), except the prepositional and noun -ing words above. */
const isGerund = (word: string | undefined) => isWord(word) && /^[a-z]{3,}ing$/.test(word) && !NON_ACT_ING.has(word);

const ROOT_SUFFIX = /(?:ations|ation|ments|ment|sions|sion|tions|tion|ings|ing|ied|ies|ed|es|al|s|e)$/;
function actRoot(word: string): string {
  const cut = word.replace(ROOT_SUFFIX, "");
  return cut.length >= 3 ? cut : word;
}

/** The shortest root that may match a longer root by prefix. */
const MIN_PREFIX_ROOT = 4;
/** The most letters a longer root may add to a shorter root and still name the same act. */
const MAX_ROOT_EXTENSION = 2;

/**
 * True when two words name the same act: suspend, suspends, suspended and suspension share one act.
 * The rule: strip one inflection or act-noun suffix from each word (its root). The words name the same act when the
 * roots are equal, or when the shorter root has at least MIN_PREFIX_ROOT letters and the longer root is that root
 * plus at most MAX_ROOT_EXTENSION letters (suspen + d, direc + t, nomin + at). A longer different word that only
 * starts with the act stem (refer and referenc, count and countermand) is never the same act.
 */
export function sameAct(left: string, right: string): boolean {
  const a = actRoot(left);
  const b = actRoot(right);
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= MIN_PREFIX_ROOT && long.startsWith(short) && long.length - short.length <= MAX_ROOT_EXTENSION;
}

type ActorPhrase = { key: string; end: number };

/** Reads one actor phrase at start: an optional determiner, up to two qualifying words, then an actor head. */
function actorPhrase(words: string[], start: number, requireDeterminer: boolean): ActorPhrase | null {
  let index = start;
  const determiner = DETERMINERS.has(words[index] ?? "");
  if (determiner) index += 1;
  else if (requireDeterminer) return null;
  const modifiers: string[] = [];
  for (let step = 0; step < 3 && index < words.length; step += 1) {
    const head = headOf(words[index]);
    if (head) {
      let end = index;
      while (end + 1 < words.length && headOf(words[end + 1])) end += 1;
      const compound = words.slice(index, end).map((word) => headOf(word) as string);
      return { key: [...modifiers, ...compound, headOf(words[end]) as string].join(" "), end };
    }
    const word = words[index];
    if (!isWord(word) || NOT_ACT.has(word) || PASSIVE.has(word) || AUXILIARIES.has(word)) return null;
    modifiers.push(word);
    index += 1;
  }
  return null;
}

/** One actor phrase, or several joined by and / or. */
function actorList(words: string[], start: number, requireDeterminer: boolean): { actors: string[]; end: number } | null {
  const first = actorPhrase(words, start, requireDeterminer);
  if (!first) return null;
  const actors = [first.key];
  let end = first.end;
  while (words[end + 1] === "or" || words[end + 1] === "and") {
    const next = actorPhrase(words, end + 2, false);
    if (!next) break;
    actors.push(next.key);
    end = next.end;
  }
  return { actors, end };
}

/** The act an agent phrase (by the X) attaches to: a participle, a gerund or an act noun, before by or before of. */
function agentAct(words: string[], byIndex: number): string | null {
  const previous = words[byIndex - 1];
  if (isParticiple(previous) || isActNoun(previous) || isGerund(previous)) return previous as string;
  for (let index = byIndex - 1; index >= Math.max(1, byIndex - 5); index -= 1) {
    if (words[index] === BOUNDARY) break;
    if (words[index] === "of" && (isActNoun(words[index - 1]) || isGerund(words[index - 1]))) return words[index - 1];
  }
  return null;
}

/** The act a subject does: its verb after any auxiliary or adverb, or the act noun after a possessive. */
function subjectAct(words: string[], start: number): string | null {
  let index = start;
  if (words[index] === "poss") {
    const noun = words[index + 1];
    return isActNoun(noun) || isGerund(noun) ? (noun as string) : null;
  }
  let auxiliary = false;
  while (AUXILIARIES.has(words[index] ?? "") || ADVERBS.has(words[index] ?? "")) {
    if (AUXILIARIES.has(words[index] ?? "")) auxiliary = true;
    index += 1;
  }
  if (words[index] === "the" && words[index + 1] === "power" && words[index + 2] === "to") index += 3;
  else if (words[index] === "power" && words[index + 1] === "to") index += 2;
  const verb = words[index];
  if (!isWord(verb) || PASSIVE.has(verb) || NOT_ACT.has(verb) || AUXILIARIES.has(verb) || headOf(verb)) return null;
  // A participle followed by an agent phrase is passive: the subject is acted on.
  if (words[index + 1] === "by") return null;
  // A bare -ed form is active only with a following object ("the Speaker suspended a member"), not in a reduced
  // passive ("a member suspended under this order").
  if (!auxiliary && isParticiple(verb) && !DETERMINERS.has(words[index + 1] ?? "") && !headOf(words[index + 1])) return null;
  return verb;
}

/** Every act the text gives to an actor, by an agent phrase, a participle, a possessive or a grammatical subject. */
export function actAttributions(text: string): ActAttribution[] {
  const words = tokens(text);
  const found: ActAttribution[] = [];
  // The last word of an actor list already read: a later actor in the same list is not a new subject.
  let readThrough = -1;
  for (let index = 0; index < words.length; index += 1) {
    if (words[index] === "by") {
      const agents = actorList(words, index + 1, false);
      const act = agents ? agentAct(words, index) : null;
      if (agents) readThrough = Math.max(readThrough, agents.end);
      if (agents && act) for (const actor of agents.actors) found.push({ actor, act });
      continue;
    }
    if (index > readThrough && DETERMINERS.has(words[index]) && !OBJECT_PREPOSITIONS.has(words[index - 1] ?? "")) {
      const subjects = actorList(words, index, true);
      const act = subjects ? subjectAct(words, subjects.end + 1) : null;
      if (subjects) readThrough = Math.max(readThrough, subjects.end);
      if (subjects && act) for (const actor of subjects.actors) found.push({ actor, act });
    }
  }
  return found;
}

/** HN-1: the given actor covers the asked actor (same head, same office words, given modifiers within the asked ones). */
function actorCovers(given: string, asked: string): boolean {
  const g = given.split(" ");
  const a = asked.split(" ");
  if (g[g.length - 1] !== a[a.length - 1]) return false;
  const office = (list: string[]) => list.slice(0, -1).filter((word) => OFFICE_MODIFIERS.has(word)).sort().join(" ");
  if (office(g) !== office(a)) return false;
  return g.slice(0, -1).filter((word) => !OFFICE_MODIFIERS.has(word)).every((word) => a.includes(word));
}

/**
 * True when the question gives an act to a named actor and the unit gives the same act to a different actor,
 * and never to the asked one. A question that names no actor, or a unit that names no actor for the act, is false.
 */
export function unitGivesActToOtherActor(question: string, unitText: string): boolean {
  const asked = actAttributions(question);
  if (asked.length === 0) return false;
  const given = actAttributions(unitText);
  if (given.length === 0) return false;
  return asked.some((item) => {
    const sameActGiven = given.filter((entry) => sameAct(entry.act, item.act));
    if (sameActGiven.length === 0) return false;
    const askedActors = asked.filter((entry) => sameAct(entry.act, item.act)).map((entry) => entry.actor);
    return !sameActGiven.some((entry) => askedActors.some((actor) => actorCovers(entry.actor, actor)));
  });
}

/** Drops every unit that gives the asked act to a different actor. Only removes; the order is kept. */
export function dropDifferentActorUnits<T extends { sectionContent?: string | null }>(question: string, units: readonly T[]): { kept: T[]; dropped: number } {
  const kept = units.filter((unit) => !unitGivesActToOtherActor(question, String(unit.sectionContent ?? "")));
  return { kept, dropped: units.length - kept.length };
}

type LabelledUnit = { citationLabel?: string | null; sectionContent?: string | null };
const escapeLabel = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** True when the text cites the unit by its label (not as the prefix of a longer number). */
function citedIn(text: string, unit: LabelledUnit): boolean {
  const label = String(unit.citationLabel ?? "").trim();
  return label.length > 0 && new RegExp(`${escapeLabel(label)}(?![0-9])`).test(text);
}

/** Internal code recorded when a decision rule names a body other than the asked one. */
export const DECISION_RULE_HOLDER_CODE = "verify_holder_mismatch";
/** Internal code recorded when a decision rule cannot ground the answer: open rule, no named body, another act, a Yes. */
export const DECISION_RULE_NO_GROUND_CODE = "verify_no_ground";

const DECISION_VERBS = new Set(["reach", "reaches", "make", "makes", "take", "takes", "arrive", "arrives"]);
/** Verbs that fix a decision basis with no decision noun: "the X decides by ...". */
const DIRECT_DECISION_VERBS = new Set(["decide", "decides", "determine", "determines"]);
/** Words that name a decision as the asked act. */
const DECISION_ACT_WORDS = new Set([
  "decision", "decisions", "determination", "determinations", "decide", "decides", "decided", "determine", "determines", "determined",
]);
/** Words that state the value of a decision basis (the mode and its modifiers), never the asked act or object. */
const DECISION_VALUE_WORDS = new Set([
  "majority", "majorities", "unanimity", "unanimous", "unanimously", "consensus", "vote", "votes", "voting", "ballot",
  "ordinary", "simple", "absolute", "overwhelming", "special", "qualified", "near", "two", "thirds", "three", "quarters",
  "half", "per", "cent", "percent", "present",
]);
/** Words that frame a question about a decision and name no act or object. */
const QUESTION_FRAME = new Set([
  "what", "which", "how", "why", "whether", "is", "are", "was", "were", "be", "been", "being", "need", "needs", "needed",
  "require", "requires", "required", "make", "makes", "made", "reach", "reaches", "reached", "take", "takes", "taken",
  "kind", "type", "sort", "much", "many", "basis", "there", "get", "use", "used",
]);
const DECISION_NOUNS = new Set(["decision", "decisions", "determination", "determinations"]);
/** Words that ask about the mode of a decision. */
const DECISION_MODE_WORDS = new Set(["majority", "unanimity", "unanimous", "unanimously", "consensus", "vote", "votes", "voting", "ballot"]);
/** An agentless decision rule: "decisions are made on the basis of ...". */
const AGENTLESS_RULE = /\b(?:decisions?|determinations?) (?:are|is|must be|shall be|will be) (?:made|taken|reached|arrived at) (?:on the basis of|by)\b/;
/** Forms that leave a decision rule open: a permission, an alternative left open, or an open list. */
const OPEN_RULE = /\b(?:may|or such other|including|such as|etc|and other)\b/;

/**
 * The holders a decision rule names: a subject actor phrase whose verb fixes the basis of its decisions
 * ("the X reaches decisions on the basis of ...", "the X makes its determinations by ..."). An agentless rule names none.
 */
export function decisionRuleHolders(text: string): string[] {
  const words = tokens(text);
  const holders: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    if (!DETERMINERS.has(words[index]) || OBJECT_PREPOSITIONS.has(words[index - 1] ?? "")) continue;
    const subjects = actorList(words, index, true);
    if (!subjects) continue;
    let verb = subjects.end + 1;
    while (AUXILIARIES.has(words[verb] ?? "") || ADVERBS.has(words[verb] ?? "")) verb += 1;
    if (DIRECT_DECISION_VERBS.has(words[verb] ?? "") && /^(?:on the basis of|by)\b/.test(words.slice(verb + 1, verb + 5).join(" "))) {
      for (const actor of subjects.actors) if (!holders.includes(actor)) holders.push(actor);
      continue;
    }
    if (!DECISION_VERBS.has(words[verb] ?? "")) continue;
    let noun = verb + 1;
    if (["its", "their", "all"].includes(words[noun] ?? "")) noun += 1;
    if (!DECISION_NOUNS.has(words[noun] ?? "")) continue;
    const basis = words.slice(noun + 1, noun + 5).join(" ");
    if (!/^(?:on the basis of|by)\b/.test(basis)) continue;
    for (const actor of subjects.actors) if (!holders.includes(actor)) holders.push(actor);
  }
  return holders;
}

/** The sentences of a text that fix the basis of a decision, with or without a named holder. */
function decisionRuleSentences(text: string): string[] {
  return String(text ?? "").split(/[.;\n]+/).filter((sentence) =>
    decisionRuleHolders(sentence).length > 0 || AGENTLESS_RULE.test(tokens(sentence).filter((word) => word !== BOUNDARY).join(" ")));
}

/** Every actor phrase the text names that is not inside an object phrase (an of-, by- or to-phrase). */
function headActors(text: string): string[] {
  const words = tokens(text);
  const actors: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    if (!DETERMINERS.has(words[index]) || OBJECT_PREPOSITIONS.has(words[index - 1] ?? "")) continue;
    const phrase = actorPhrase(words, index, true);
    if (phrase && !actors.includes(phrase.key)) actors.push(phrase.key);
  }
  return actors;
}

/** Every actor phrase the text names, at any position (subject, object or of-phrase). */
function namedActors(text: string): string[] {
  const words = tokens(text);
  const actors: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    if (!DETERMINERS.has(words[index])) continue;
    const phrase = actorPhrase(words, index, true);
    if (phrase && !actors.includes(phrase.key)) actors.push(phrase.key);
  }
  return actors;
}

/** True when the question asks about the mode of a decision (majority, unanimity, a vote). */
export function questionAsksDecisionMode(question: string): boolean {
  return tokens(question).some((word) => DECISION_MODE_WORDS.has(word));
}

/** True when the question names a decision as its act (a decision, a determination, to decide or determine). */
export function questionNamesDecision(question: string): boolean {
  return tokens(question).some((word) => DECISION_ACT_WORDS.has(word));
}

/** True when the question asks a permission in its wording (May / Can the X ...?, is X allowed or permitted to ...). */
export function questionAsksPermission(question: string): boolean {
  const text = String(question ?? "").trim().toLowerCase();
  return /^(?:may|can|could|might)\b/.test(text) || /\b(?:is|are)\b[^?.;]*\b(?:allowed|permitted|entitled|empowered) to\b/.test(text);
}

/**
 * True when a clause that confers a power covers the asked decision mode: with a mode word in the question, the part
 * of the clause that carries its positive "may" (up to the next comma or semicolon) must state one of the asked mode
 * words; a quorum or other rule joined on after it does not count. A question with no mode word leaves any conferring
 * clause as before.
 */
export function conferralCoversAskedMode(question: string, clauseText: string): boolean {
  const asked = tokens(question).filter((word) => DECISION_MODE_WORDS.has(word));
  if (asked.length === 0) return true;
  const parts = String(clauseText ?? "").split(/[,;]/).filter((part) => /\bmay\b(?!\s+not\b)/i.test(part));
  return parts.some((part) => {
    const words = new Set(tokens(part));
    return asked.some((word) => words.has(word));
  });
}

/**
 * The bodies a question asks to decide: the actors it gives an act to (subject or agent), and an actor in an of- or
 * by-phrase straight after a decision word ("a determination of the X"). With none, the actors it names outside an
 * object phrase ("a committee of the X" asks about the committee); with none of those either, every actor it names.
 */
export function askedDecisionActors(question: string): string[] {
  const words = tokens(question);
  const found: string[] = [];
  const add = (actor: string) => { if (!found.includes(actor)) found.push(actor); };
  for (const entry of actAttributions(question)) add(entry.actor);
  for (let index = 0; index < words.length; index += 1) {
    if (!DECISION_ACT_WORDS.has(words[index]) || !["of", "by"].includes(words[index + 1] ?? "")) continue;
    const phrase = actorList(words, index + 2, true);
    if (phrase) for (const actor of phrase.actors) add(actor);
  }
  if (found.length > 0) return found;
  const heads = headActors(question);
  return heads.length > 0 ? heads : namedActors(question);
}

/** The same body: each actor phrase covers the other (same head, same office words, same other modifiers). */
function sameActor(left: string, right: string): boolean {
  return actorCovers(left, right) && actorCovers(right, left);
}

/**
 * True when the unit shows the asked act and object: every content word of the question that is not a frame word, a
 * decision value word or part of a named actor has the same act root in the unit text.
 */
export function decisionActShown(question: string, unitText: string): boolean {
  const words = tokens(question);
  const actorWords = new Set(askedDecisionActors(question).flatMap((actor) => actor.split(" ")));
  const content = words.filter((word) => isWord(word) && !NOT_ACT.has(word) && !DETERMINERS.has(word) && !AUXILIARIES.has(word)
    && !PASSIVE.has(word) && !ADVERBS.has(word) && !QUESTION_FRAME.has(word) && !DECISION_VALUE_WORDS.has(word)
    && !actorWords.has(word) && !headOf(word));
  const unit = tokens(unitText).filter(isWord);
  return content.every((word) => unit.some((other) => sameAct(word, other)));
}

export type DecisionRuleStatus = "not_rule" | "ok" | "holder_mismatch" | "no_ground";

/**
 * How a unit stands as the ground for an answer about a decision. not_rule: the unit fixes no decision basis.
 * holder_mismatch: the rule names a body and none is the body the question asks to decide. no_ground: the rule is open
 * (a permission, an open alternative or an open list), the rule or the question names no body, or the unit does not
 * show the asked act and object. ok: a closed rule for the asked body, on the asked act and object.
 */
export function decisionRuleStatus(question: string, unitText: string): DecisionRuleStatus {
  const sentences = decisionRuleSentences(unitText);
  if (sentences.length === 0) return "not_rule";
  const holders = decisionRuleHolders(unitText);
  const asked = askedDecisionActors(question);
  if (holders.length > 0 && asked.length > 0 && !holders.some((holder) => asked.some((actor) => sameActor(holder, actor)))) return "holder_mismatch";
  if (sentences.some((sentence) => OPEN_RULE.test(sentence.toLowerCase()))) return "no_ground";
  if (holders.length === 0 && asked.length > 0) return "no_ground";
  if (!decisionActShown(question, unitText)) return "no_ground";
  return "ok";
}

/**
 * How a final pack stands as a decision-rule ground. Read only for a question about a decision (a mode word, a planner
 * permission relation, a decision word or permission wording). A pack where some unit confers the asked mode
 * (conferring returns the sentences of a unit that confer a power) is not a decision-rule ground. Otherwise, when any
 * unit is a decision rule, the pack is a decision-rule ground, and every rule in it must be ok: holder_mismatch when
 * every rule names another body, no_ground when any rule is open, holderless, off the asked act or object, or for
 * another body.
 */
export function decisionRulePack<T extends { sectionContent?: string | null }>(
  question: string,
  units: readonly T[],
  options: { permissionRelation: boolean; conferring: (unitText: string) => string[] },
): { ground: boolean; withhold: null | typeof DECISION_RULE_HOLDER_CODE | typeof DECISION_RULE_NO_GROUND_CODE } {
  if (units.length === 0) return { ground: false, withhold: null };
  if (!questionAsksDecisionMode(question) && !options.permissionRelation && !questionNamesDecision(question) && !questionAsksPermission(question)) {
    return { ground: false, withhold: null };
  }
  const texts = units.map((unit) => String(unit.sectionContent ?? ""));
  if (texts.some((text) => options.conferring(text).some((sentence) => conferralCoversAskedMode(question, sentence)))) return { ground: false, withhold: null };
  const statuses = texts.map((text) => decisionRuleStatus(question, text)).filter((status) => status !== "not_rule");
  if (statuses.length === 0) return { ground: false, withhold: null };
  if (statuses.every((status) => status === "ok")) return { ground: true, withhold: null };
  return { ground: true, withhold: statuses.every((status) => status === "holder_mismatch") ? DECISION_RULE_HOLDER_CODE : DECISION_RULE_NO_GROUND_CODE };
}

/**
 * True when the question names no body to decide and the answer does not name the body its cited decision rule names:
 * a rule for one named body is not a rule for decisions in general. An answer that names that holder is read as before.
 */
export function decisionHolderUnnamed(question: string, answerText: string, units: ReadonlyArray<{ citationLabel?: string | null; sectionContent?: string | null }>): boolean {
  if (askedDecisionActors(question).length > 0) return false;
  const answer = String(answerText ?? "");
  const holders = units.filter((unit) => citedIn(answer, unit)).flatMap((unit) => decisionRuleHolders(String(unit.sectionContent ?? "")));
  if (holders.length === 0) return false;
  const named = namedActors(answer);
  return !holders.some((holder) => named.some((actor) => sameActor(holder, actor)));
}

/** True when the unit text fixes the basis of a decision (a decision rule, with or without a named holder). */
export function isDecisionRule(unitText: string): boolean {
  return decisionRuleSentences(unitText).length > 0;
}

/** True for the old reading kept for callers: a decision rule that names only bodies other than the asked one. */
export function decisionRuleForOtherHolder(question: string, unitText: string): boolean {
  return decisionRuleStatus(question, unitText) === "holder_mismatch";
}

const flat = (text: string) => String(text ?? "").normalize("NFC").replace(/[\u2018\u2019]/g, "\u0027").replace(/[\u2010-\u2015\u2212]/g, "-")
  .replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The answer bottom line: the paragraph after "Bottom line:" (every line up to a blank line or the next labelled line),
 * else the first paragraph of the answer.
 */
export function bottomLineText(answerText: string): string {
  const text = String(answerText ?? "");
  const header = /bottom line:[ \t]*/i.exec(text);
  const rest = (header ? text.slice(header.index + header[0].length) : text).split("\n").map((item) => item.trim());
  let start = 0;
  while (start < rest.length && rest[start].length === 0) start += 1;
  const lines: string[] = [];
  for (let index = start; index < rest.length; index += 1) {
    const line = rest[index];
    if (line.length === 0 || (index > start && /^[A-Z][A-Za-z ]{0,40}:(?:\s|$)/.test(line))) break;
    lines.push(line);
  }
  return lines.join(" ");
}

const YES_NO_OPENERS = new Set([
  "can", "may", "could", "might", "does", "do", "did", "is", "are", "was", "were",
  "must", "should", "shall", "will", "would",
]);

function yesNoQuestion(question: string): boolean {
  const text = String(question ?? "").trim().toLowerCase();
  if (!text.endsWith("?")) return false;
  const space = text.indexOf(" ");
  const first = (space < 0 ? text : text.slice(0, space)).replace("?", "");
  return YES_NO_OPENERS.has(first);
}

function bareYesLength(line: string): number {
  return line.startsWith("Yes, ") ? 5 : 0;
}

function wordEnd(text: string, index: number): number {
  let next = index + 1;
  while (next < text.length && letterChar(text.charCodeAt(next))) next += 1;
  return next;
}

function actIndex(text: string, act: string): number {
  const stem = suffixStem(act);
  let index = 0;
  while (index < text.length) {
    while (index < text.length && !letterChar(text.charCodeAt(index))) index += 1;
    if (index >= text.length) return -1;
    const next = wordEnd(text, index);
    const token = text.slice(index, next);
    if (token === act || suffixStem(token) === stem) return index;
    index = next;
  }
  return -1;
}

function hasPermissionMark(text: string, index: number): boolean {
  if (!boundaryBefore(text, index)) return false;
  for (const mark of ["is permitted to", "are permitted to", "is allowed to", "are allowed to", "is entitled to", "are entitled to", "is able to", "are able to", "may", "can", "could"]) {
    if (text.startsWith(mark, index) && boundaryAfter(text, index + mark.length)) return true;
  }
  return false;
}

/**
 * The leave qualifier of this act, copied from the sentence.
 * "only" is included only when the sentence writes it immediately before the leave.
 * A leave form on another permission in the same sentence is not this act's qualifier.
 */
function leaveQualifierSlice(sentence: string, act: string): string {
  const lower = sentence.toLowerCase();
  const actAt = actIndex(lower, act);
  if (actAt < 0) return "";
  let clauseFrom = 0;
  for (let index = actAt - 1; index >= 0; index -= 1) {
    const char = lower[index];
    if (char === "." || char === ";" || char === "!" || char === "?") {
      clauseFrom = index + 1;
      break;
    }
  }
  let clauseTo = lower.length;
  for (let index = actAt; index < lower.length; index += 1) {
    const char = lower[index];
    if (char === "." || char === ";" || char === "!" || char === "?" || char === "[") {
      clauseTo = index;
      break;
    }
  }
  let modalAt = -1;
  let earlierPermission = false;
  for (let index = clauseFrom; index < actAt; index += 1) {
    if (!hasPermissionMark(lower, index)) continue;
    if (modalAt >= 0) earlierPermission = true;
    modalAt = index;
  }
  const regionFrom = earlierPermission && modalAt >= 0 ? modalAt : clauseFrom;
  let regionTo = clauseTo;
  for (let index = actAt; index < clauseTo; index += 1) {
    if (hasPermissionMark(lower, index)) {
      regionTo = index;
      break;
    }
  }
  const forms = ["only with leave", "with the leave", "by leave", "with leave"];
  let bestStart = -1;
  let bestEnd = -1;
  for (const form of forms) {
    let at = regionFrom;
    while (at < regionTo) {
      const found = lower.indexOf(form, at);
      if (found < 0 || found >= regionTo) break;
      const end = found + form.length;
      if (boundaryBefore(lower, found) && boundaryAfter(lower, end) && !leaveFormNegated(lower, found)
        && (bestStart < 0 || found < bestStart || (found === bestStart && end > bestEnd))) {
        bestStart = found;
        bestEnd = end;
      }
      at = found + 1;
    }
  }
  if (bestStart < 0) return "";
  return sentence.slice(bestStart, bestEnd);
}

function claimHasAct(claim: string, word: string): boolean {
  const stem = suffixStem(word);
  let index = 0;
  while (index < claim.length) {
    while (index < claim.length && !letterChar(claim.charCodeAt(index))) index += 1;
    if (index >= claim.length) return false;
    let next = index + 1;
    while (next < claim.length && letterChar(claim.charCodeAt(next))) next += 1;
    const token = claim.slice(index, next);
    if (token === word || suffixStem(token) === stem) return true;
    index = next;
  }
  return false;
}

function prohibitedLeaveAct(content: string, claim: string): string {
  const claimFlat = flat(claim);
  for (const clause of polarityClauses(content)) {
    if (prohibitionSpans(clause).length === 0) continue;
    const leave = exceptionArms(clause).some((limit) => limit.limiter === "without leave" || limit.limiter === "without the leave"
      || limit.limiter === "with leave" || limit.limiter === "with the leave"
      || (limit.limiter === "except" && limit.arm.includes("leave"))
      || (limit.limiter === "only with" && limit.arm.includes("leave")));
    if (!leave) continue;
    const stops = nextStops(clause);
    const brackets = nextCloseBrackets(clause);
    for (const span of prohibitionSpans(clause)) {
      const read = polarityAct(clause, span.end, stops, brackets);
      if (read && claimHasAct(claimFlat, read.word)) return read.word;
    }
  }
  return "";
}

/** Uppercase the first letter of a rewritten bottom line. Every later character stays as written. */
function capitaliseLead(line: string): string {
  if (line.length === 0) return line;
  const code = line.charCodeAt(0);
  if (code < 97 || code > 122) return line;
  return line[0].toUpperCase() + line.slice(1);
}

/**
 * A bare "Yes," over a prohibition that states a leave exception.
 * An explanatory question drops that token and the one space after it.
 * A yes/no question leads with the qualifier copied from this act, or with nothing when the sentence has none.
 * The label does not add "only". Only the first letter of the line is uppercased.
 * The qualifier inside the sentence stays, citation included.
 */
export function shapeProhibitionLeaveLead(
  answerText: string,
  question: string,
  units: readonly LabelledUnit[],
): string {
  const answer = String(answerText ?? "");
  const bottom = bottomLineText(answer);
  const lead = bareYesLength(bottom);
  if (lead === 0) return answer;
  const rest = bottom.slice(lead);
  let act = "";
  for (const unit of units) {
    if (!citedIn(answer, unit)) continue;
    act = prohibitedLeaveAct(String(unit.sectionContent ?? ""), rest);
    if (act) break;
  }
  if (!act) return answer;
  const qualifier = leaveQualifierSlice(rest, act);
  if (!yesNoQuestion(question) && !qualifier) return answer;
  const shaped = capitaliseLead(yesNoQuestion(question) && qualifier ? `${qualifier}: ${rest}` : rest);
  const at = answer.indexOf(bottom);
  if (at < 0) return answer;
  return answer.slice(0, at) + shaped + answer.slice(at + bottom.length);
}

/** Words that may open a clause before a negator that governs its modal. */
const CLAUSE_OPENERS = new Set(["and", "or", "but", "so", "then", "thereafter"]);
/**
 * After a negator, a closed exceptive and contrast list: an exception or a contrast names who may (no member other than X
 * may, no member with the exception of X may, no member bar X may, no member aside from X may, not the Speaker but the
 * Clerk may, not the Speaker yet the Clerk may).
 */
const EXCEPTIVE = /\b(?:except|excepting|exception|other than|but|yet|save|bar|unless|only|besides|apart|aside|instead)\b/;
/** Participles that open an absolute phrase after a negator (no objection being taken the Clerk may). */
const ABSOLUTE_PARTICIPLES = new Set(["being", "having"]);
/** Words that open a new subject; one after an absolute phrase is the subject of the modal. */
const SUBJECT_OPENERS = new Set(["the", "a", "an", "any", "each", "every", "this", "that"]);
/** Prepositions: a determiner after one opens an object, not a new subject. */
const OBJECT_LEADS = new Set(["by", "of", "to", "from", "with", "for", "in", "on", "at", "into", "under", "upon"]);
/** A subordinate or relative clause in the span: the negator may sit inside it, not on the modal. */
const SUBORDINATE = /\b(?:if|where|wherever|when|whenever|unless|while|whilst|who|whom|whose|which|that|once|until|provided|because|since|after|before|though|although|whether)\b/;
const NEGATORS = new Set(["no", "not", "never", "neither", "nor", "none", "nothing", "cannot"]);
/** "No I" and "no the" are answer polarity, the same closed list negatedBefore uses. */
const ANSWER_PRONOUNS = new Set(["i", "you", "he", "she", "it", "we", "they"]);
/**
 * Single words of the exceptive regex. "other than" is the one two-word mark. Kept in step with that regex:
 * a word here is exceptive only in the text after the negator.
 */
const EXCEPTIVE_WORDS = new Set(["except", "excepting", "exception", "but", "yet", "save", "bar", "unless", "only", "besides", "apart", "aside", "instead"]);
/** Single words of the subordinate regex, including the negator word and any joining word before it. */
const SUBORDINATE_WORDS = new Set(["if", "where", "wherever", "when", "whenever", "unless", "while", "whilst", "who", "whom", "whose", "which", "that", "once", "until", "provided", "because", "since", "after", "before", "though", "although", "whether"]);
/**
 * Words that may sit between "no" and the subject ("no other member", "no such motion").
 * "other" is not itself a subject: dropping it from this set must stop "no other member" opening a clause.
 */
const SUBJECT_MODIFIERS = new Set(["other", "such", "further"]);
/** The same words are not subjects when they are absent from SUBJECT_MODIFIERS. */
const NOT_SUBJECT = new Set(["other", "such", "further"]);
/**
 * Directly before a modal, these negate that modal ("and no longer may").
 * Before any other word they do not open a ban ("no later than", "no longer a member may").
 */
const MODAL_ADVERBS = new Set(["sooner", "longer", "later", "more", "less"]);
/** "no fewer than N members may" and "no earlier" are not bans. "no doubt" and "no matter" are not either. */
const NON_BAN = new Set(["fewer", "earlier", "doubt", "matter"]);
const CLAUSE_MODALS = new Set(["may", "shall", "must", "can", "could"]);
/** A word that can open a negated clause on its own, besides the shared NEGATORS list. */
const STAND_ALONE_NEGATORS = new Set(["nobody", "no-one", "neither", "nor", "none", "nothing", "never"]);
/** Fronted conditional bans open with if, when, where or while. "unless" and "outside" do not. */
const CONDITIONAL_OPENERS = new Set(["if", "when", "where", "while"]);
/** Prohibition marks that close a fronted condition. Longest first. */
const CONDITIONAL_BANS = ["must not", "shall not", "may not", "can not", "cannot"];

/**
 * True only when a negator governs the modal at index: the clause before it (back to the last comma, semicolon, colon
 * or stop) opens with the negator (after at most a joining word), holds no exception after it and no subordinate or
 * relative clause, so the modal states no power for anyone (no further such motion may be moved). Otherwise the modal
 * is read as asserting a grant: a negator inside a conditional, an exceptive, or a negator on another noun phrase.
 * "No" followed by a determiner or pronoun is the answer polarity, not a negator of the subject.
 */
function negatedBefore(text: string, index: number): boolean {
  const start = Math.max(text.lastIndexOf(",", index - 1), text.lastIndexOf(";", index - 1), text.lastIndexOf(":", index - 1), text.lastIndexOf(".", index - 1));
  const span = text.slice(start + 1, index).toLowerCase();
  const words = span.split(/[^a-z\u0027-]+/).filter((word) => word.length > 0);
  const at = CLAUSE_OPENERS.has(words[0] ?? "") ? 1 : 0;
  const negator = words[at];
  if (negator === undefined || !NEGATORS.has(negator)) return false;
  const rest = words.slice(at + 1);
  if (negator === "no" && rest.length > 0 && (DETERMINERS.has(rest[0]) || ANSWER_PRONOUNS.has(rest[0]))) return false;
  if (EXCEPTIVE.test(rest.join(" ")) || SUBORDINATE.test(words.join(" "))) return false;
  // An absolute phrase (no objection being taken) followed by a new subject: the negator is on the phrase, not the modal.
  const absolute = rest.findIndex((word) => ABSOLUTE_PARTICIPLES.has(word));
  if (absolute >= 0 && rest.some((word, at) => at > absolute && SUBJECT_OPENERS.has(word) && !OBJECT_LEADS.has(rest[at - 1]))) return false;
  return true;
}

/** Exceptions after a governed modal, a closed list: the modal then grants the act on that exception. */
const POST_MODAL_EXCEPTION = /\b(?:unless|except|other than|save|without (?:the )?leave|with (?:the )?leave|only if|subject to)\b/;
/** Negative verbs after a governed modal: "no member may be denied (prevented from) X" asserts an entitlement to X. */
const NEGATIVE_VERB = /^(?:deny|denies|denied|refuse|refuses|refused|prevent|prevents|prevented|prohibit|prohibits|prohibited|preclude|precludes|precluded|bar|bars|barred|stop|stops|stopped|exclude|excludes|excluded)$/;
/** Words between a negative verb and the act it bars (prevented from referring, denied the right to refer). */
const ENTITLEMENT_FILLER = new Set(["from", "the", "a", "an", "right", "opportunity", "chance", "to", "of", "his", "her", "its", "their"]);

/**
 * For a modal a negator governs, the act it still grants, else null. text is flat; end is the index just after the
 * modal. A negative verb straight after it (no member may be denied, prevented from) grants the act it bars. An
 * exception after it from the closed list (unless, except, other than, save, with or without leave, only if, subject
 * to) grants the act on that exception, unless a cited body states the same exception whole (bodies are flat).
 */
function governedGrant(text: string, end: number, bodies: readonly string[]): string | null {
  const tail = text.slice(end).split(/[.;[]/)[0];
  const words = tail.split(/[^a-z\u0027-]+/).filter((word) => word.length > 0);
  const verbAt = words[0] === "be" ? 1 : 0;
  if (words[verbAt] !== undefined && NEGATIVE_VERB.test(words[verbAt])) {
    const act = words.slice(verbAt + 1).find((word) => !ENTITLEMENT_FILLER.has(word));
    return act ?? words[verbAt];
  }
  const exception = POST_MODAL_EXCEPTION.exec(tail);
  if (!exception) return null;
  const phrase = tail.slice(exception.index).replace(/[\s,]+$/, "").trim();
  if (bodies.some((body) => body.includes(phrase))) return null;
  return words[verbAt] ?? "";
}

/** The flat bodies of the units the answer cites. */
function citedFlatBodies(answerText: string, units: readonly LabelledUnit[]): string[] {
  const answer = String(answerText ?? "");
  return units.filter((unit) => citedIn(answer, unit)).map((unit) => flat(String(unit.sectionContent ?? "")));
}

/** A power the bottom line asserts after its No: a positive modal or an express entitlement, with the words after it. */
const INSTEAD_POWER = /\b(?:may|can|could|might|(?:is|are) (?:entitled|permitted|allowed|able|empowered) to|ha(?:s|ve) (?:the )?power to)(?! not\b)((?: [a-z0-9-]+){1,4})/g;

/**
 * True when the answer bottom line is a plain No: the whole bottom-line paragraph opens with No and no instead-leg
 * asserts the asked act ("No, but the X may <asked act> ..." is not a plain No). A leg is read as asserting the asked
 * act when a word in the four after its modal shares an act root with a content word of the question; with no
 * question, any positive modal leg counts. A leg for another act (a point of order may be raised instead) is left.
 * A leg a negator governs is skipped, unless an exception or a negative verb after its modal still grants an act
 * (governedGrant); an exception the cited units (units) state whole is read as theirs.
 */
export function bottomLineIsNo(answerText: string, question = "", units: readonly LabelledUnit[] = []): boolean {
  const line = bottomLineText(answerText);
  const bodies = citedFlatBodies(answerText, units);
  if (!/^no\b/i.test(line)) return false;
  const asked = tokens(question).filter((word) => isWord(word) && !NOT_ACT.has(word) && !DETERMINERS.has(word)
    && !AUXILIARIES.has(word) && !PASSIVE.has(word) && !ADVERBS.has(word) && !headOf(word));
  const legs = flat(line).replace(/^no\b/, "");
  for (const match of legs.matchAll(INSTEAD_POWER)) {
    const at = match.index ?? 0;
    if (negatedBefore(legs, at)) {
      // A governed modal with an exception or a negative verb after it still grants an act: not a plain No.
      if (governedGrant(legs, at + match[0].length - match[1].length, bodies) === null) continue;
      return false;
    }
    if (question.trim().length === 0) return false;
    const leg = match[1].trim().split(" ").filter((word) => isWord(word) && !NOT_ACT.has(word) && !PASSIVE.has(word) && !DETERMINERS.has(word));
    if (leg.some((word) => asked.some((other) => sameAct(word, other)))) return false;
  }
  return true;
}

/** Words that leave a denied value unmodified: denying it denies every majority or vote. */
const BARE_VALUE = /^(?:(?:a|an|the) )?(?:majority|majority vote|vote|ballot|unanimity|consensus)$/;

/** True when the body states the value whole as a basis ("by X", "on the basis of X"), not negated, ending at a boundary. */
function bodyStatesValue(body: string, value: string): boolean {
  for (const lead of ["on the basis of ", "by "]) {
    const phrase = lead + value;
    for (let at = body.indexOf(phrase); at >= 0; at = body.indexOf(phrase, at + 1)) {
      if (/\bnot $/.test(body.slice(Math.max(0, at - 4), at))) continue;
      const next = body.charAt(at + phrase.length);
      if (next === "" || /[.,;:)]/.test(next)) return true;
    }
  }
  return false;
}

const BASIS_FORM = /\b(not )?on the basis of ([^[\].;]+?)(?=\s*(?:\[|[.;]|,\s*not\b|$))/g;
const BY_FORM = /\b(not )?by ([^[\].;,]+?)(?=\s*(?:\[|[.;,]|$))/g;

/**
 * True when a decision-rule answer states a basis or a denied value that its own cited rule does not show. Each sentence
 * is read against the decision rules it cites (else the rules the answer cites): every stated basis ("on the basis of X",
 * "by X" with a mode word) must be in one of those rule units, whole; a denied value ("not by X") must carry a modifier
 * (not a bare majority or vote) and must not be a basis those rules state. With no cited rule nothing can be shown.
 */
export function decisionGroundUnshown(answerText: string, units: readonly LabelledUnit[]): boolean {
  const answer = String(answerText ?? "");
  const rules = units.filter((unit) => isDecisionRule(String(unit.sectionContent ?? "")));
  const answerRules = rules.filter((unit) => citedIn(answer, unit));
  for (const sentence of answer.split(/(?<=[.;])\s+|\n+/)) {
    const text = flat(sentence);
    const bases: string[] = [];
    const denied: string[] = [];
    for (const match of text.matchAll(BASIS_FORM)) (match[1] ? denied : bases).push(match[2].trim());
    for (const match of text.matchAll(BY_FORM)) {
      const value = match[2].trim();
      if (!value.split(" ").some((word) => DECISION_VALUE_WORDS.has(word))) continue;
      (match[1] ? denied : bases).push(value);
    }
    if (bases.length === 0 && denied.length === 0) continue;
    const sentenceRules = rules.filter((unit) => citedIn(sentence, unit));
    const bodies = (sentenceRules.length > 0 ? sentenceRules : answerRules).map((unit) => flat(String(unit.sectionContent ?? "")));
    if (bodies.length === 0) return true;
    if (bases.some((value) => !bodies.some((body) => bodyStatesValue(body, value)))) return true;
    if (denied.some((value) => BARE_VALUE.test(value) || bodies.some((body) => bodyStatesValue(body, value)))) return true;
  }
  return false;
}

/**
 * True when the answer states a basis ("on the basis of X") that no unit states whole: the unit must carry the same
 * phrase, with every modifier, ending at a phrase boundary. A basis the answer negates ("not on the basis of") is not read.
 */
export function basisPhraseUngrounded(answerText: string, unitTexts: readonly string[]): boolean {
  const answer = flat(answerText);
  const bodies = unitTexts.map(flat);
  for (const match of answer.matchAll(/\bon the basis of ([^[\].;]+?)(?=\s*(?:\[|[.;]|,\s*not\b|$))/g)) {
    if (/\bnot $/.test(answer.slice(Math.max(0, (match.index ?? 0) - 4), match.index ?? 0))) continue;
    const phrase = `on the basis of ${match[1].trim()}`;
    const whole = bodies.some((body) => {
      for (let at = body.indexOf(phrase); at >= 0; at = body.indexOf(phrase, at + 1)) {
        const next = body.charAt(at + phrase.length);
        if (next === "" || /[.,;:)]/.test(next)) return true;
      }
      return false;
    });
    if (!whole) return true;
  }
  return false;
}

/** Internal code recorded when the bottom line grants an act that the cited units only prohibit. */
export const PROHIBITED_ACT_CODE = "verify_prohibited_act";
const POSITIVE_MODAL = /\b(?:may|can|could)(?! not\b)(?: be)? ([a-z]+)/g;

/**
 * True when the answer bottom line states an act may (or can) be done, and the cited units state that act only in a
 * prohibition ("may not") with no clause that permits it. clauses returns the modal clauses of a unit text, each with
 * its verb and whether it is negative. Withhold only; a bottom line with no positive modal is never caught.
 */
export function bottomLineGrantsProhibitedAct(
  answerText: string,
  units: readonly LabelledUnit[],
  clauses: (unitText: string) => Array<{ verb: string; negative: boolean; modal: string }>,
): boolean {
  const line = flat(bottomLineText(answerText));
  const bodies = citedFlatBodies(answerText, units);
  const acts = [...line.matchAll(POSITIVE_MODAL)].flatMap((match) => {
    const at = match.index ?? 0;
    if (!negatedBefore(line, at)) return [match[1]];
    const granted = governedGrant(line, at + match[0].search(/\s/), bodies);
    return granted === null ? [] : [granted];
  }).filter((word) => isWord(word) && !NOT_ACT.has(word) && !PASSIVE.has(word));
  if (acts.length === 0) return false;
  const answer = String(answerText ?? "");
  const cited = units.filter((unit) => citedIn(answer, unit)).flatMap((unit) => clauses(String(unit.sectionContent ?? "")))
    .filter((clause) => clause.modal === "may");
  return acts.some((act) => {
    const same = cited.filter((clause) => clause.verb.split(" ").some((word) => isWord(word) && sameAct(word, act)));
    if (!(same.length > 0 && same.every((clause) => clause.negative))) return false;
    // A bottom line that states leave for this act does not grant a ban whose only arm is that leave.
    if (bottomLineStatesLeaveForAct(line, act) && bodiesLeaveQualified(bodies, act)) return false;
    return true;
  });
}

/** True when a positive leave form sits after this act and before the next modal. */
function bottomLineStatesLeaveForAct(line: string, act: string): boolean {
  let at = 0;
  while (at < line.length) {
    const found = line.indexOf(act, at);
    if (found < 0) return false;
    if (boundaryBefore(line, found) && boundaryAfter(line, found + act.length)) {
      let to = line.length;
      for (const mark of [" may ", " can ", " could ", "."]) {
        const next = line.indexOf(mark, found + act.length);
        if (next >= 0 && next < to) to = next;
      }
      if (claimStatesBareLeave(line, "without leave", found, to)) return true;
    }
    at = found + Math.max(1, act.length);
  }
  return false;
}

/**
 * "leave" when some cited body prohibits this act only by a leave arm, and none prohibits it otherwise.
 * A second ban of the act, with no leave arm, keeps the bottom line withheld.
 */
function bodiesLeaveQualified(bodies: readonly string[], act: string): boolean {
  let leave = false;
  for (const body of bodies) {
    for (const clause of polarityClauses(body)) {
      const stops = nextStops(clause);
      const brackets = nextCloseBrackets(clause);
      const spans = prohibitionSpans(clause);
      for (let index = 0; index < spans.length; index += 1) {
        const span = spans[index];
        const read = polarityAct(clause, span.end, stops, brackets);
        if (!read || !sameAct(read.word, act)) continue;
        const next = index + 1 < spans.length ? spans[index + 1].start : clause.length;
        const qualified = exceptionArms(clause.slice(span.end, next)).some((limit) => limit.limiter === "without leave"
          || limit.limiter === "without the leave" || limit.limiter === "with leave" || limit.limiter === "with the leave"
          || (limit.limiter === "except" && (limit.arm.includes(" with leave") || limit.arm.includes(" with the leave") || limit.arm.includes(" by leave"))));
        if (!qualified) return false;
        leave = true;
      }
    }
  }
  return leave;
}

/**
 * Words skipped between a permission or prohibition and its act, the same fillers the restriction reader skips.
 * The first word that remains is the act, as the bottom-line guard takes the word after may, can or could.
 */
const POLARITY_FILLER = new Set(["be", "been", "not", "only", "ever", "again", "then", "thereafter"]);
/** A prohibition, longest first so a longer mark is taken at the same start. */
const PROHIBITION_MARKS = [
  "is not entitled to", "are not entitled to",
  "is prohibited from", "are prohibited from",
  "is not permitted to", "are not permitted to", "is not allowed to", "are not allowed to",
  "may never", "must never", "shall never", "is not to", "are not to",
  "mustn't", "shan't", "cannot", "can't", "must not", "shall not", "may not", "can not",
];
/**
 * Exception limiters that can carve a permission out. Longest first at a shared start.
 * "other than" excludes an actor or an object in this drafting, so it is not an arm here.
 * "no member other than X may" stays on the pre-modal exceptive path.
 */
const EXCEPTION_LIMITERS = [
  "without the leave", "without leave", "with the leave", "with leave",
  "only with", "subject to", "unless", "except",
];
/**
 * Permission-form of an exception limiter. "unless" and "except" are the ban's exception, so the claim
 * states them only with "if" or with leave, not by repeating unless.
 */
const PERMISSION_FORMS: Readonly<Record<string, readonly string[]>> = {
  "unless": ["if"],
  "except": ["if", "with the leave", "with leave", "by leave"],
  "without the leave": ["with the leave", "with leave", "by leave"],
  "without leave": ["with the leave", "with leave", "by leave"],
  "with the leave": ["with the leave", "with leave", "by leave"],
  "with leave": ["with the leave", "with leave", "by leave"],
  "subject to": ["subject to"],
  "only with": ["only with"],
};
/** Leave a claim can state in place of a bare without-leave arm. Longest first. */
const LEAVE_FORMS = ["with the leave", "with leave", "by leave"];
const LEAVE_NEGATORS = new Set(["not", "no", "never", "nor", "neither", "without", "except", "excepting", "save", "unless"]);
const LEAVE_SKIP = new Set(["only", "the", "just", "merely", "solely", "that"]);
const REPORT_VERBS = new Set([
  "establish", "establishes", "say", "says", "state", "states", "show", "shows", "hold", "holds",
  "find", "finds", "report", "reports", "confirm", "confirms", "indicate", "indicates",
  "provide", "provides", "mean", "means", "suggest", "suggests",
]);
const ARM_STOP = new Set([
  "that", "this", "with", "from", "into", "under", "upon", "once", "when", "where", "which", "while",
  "after", "before", "their", "them", "they", "have", "been", "being", "having", "such", "there",
  "only", "than", "then", "also", "over", "about", "your", "other", "some", "same", "very", "does",
  "will", "would", "shall", "must", "could",
]);
/** A positive permission phrase, longest first. */
const PERMISSION_PHRASES = [
  "is permitted to", "are permitted to", "is allowed to", "are allowed to",
  "is entitled to", "are entitled to", "is able to", "are able to",
];
const PERMISSION_WORDS = ["may", "can", "could"];
/** A ban limited only by one of these is still excused by a cited grant of the same act. */
const TIMING_SCOPE = ["within", "during", "before", "after", "until", "while", "where", "when", "if", "outside"];
/**
 * Unlimited-scope markers. A claim that carries one keeps a timing or scope ban, even when a grant of the act is cited.
 * Longest first is unnecessary: any one match is enough, and boundaries keep "limit" off "limitation".
 */
const UNLIMITED_SCOPE = ["without restriction", "without limit", "at any time", "any time", "whenever", "always"];

function tokenChar(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 39;
}
function boundaryBefore(text: string, index: number): boolean {
  return index <= 0 || !tokenChar(text.charCodeAt(index - 1));
}
function boundaryAfter(text: string, index: number): boolean {
  return index >= text.length || !tokenChar(text.charCodeAt(index));
}

function letterChar(code: number): boolean {
  return code >= 97 && code <= 122;
}

/** Next sentence stop (`. ; ! ?`) at or after each index, or text.length. One backward pass. */
function nextStops(text: string): Int32Array {
  const next = new Int32Array(text.length + 1);
  let stop = text.length;
  next[text.length] = text.length;
  for (let index = text.length - 1; index >= 0; index -= 1) {
    const char = text[index];
    if (char === "." || char === ";" || char === "!" || char === "?") stop = index;
    next[index] = stop;
  }
  return next;
}

/** The next `]` at or after each index, or -1. One backward pass, so a bracket skip does not rescan. */
function nextCloseBrackets(text: string): Int32Array {
  const next = new Int32Array(text.length + 1);
  next[text.length] = -1;
  let close = -1;
  for (let index = text.length - 1; index >= 0; index -= 1) {
    if (text[index] === "]") close = index;
    next[index] = close;
  }
  return next;
}

/** The act word after end, and the index just after that word. A comma phrase and a bracketed citation are skipped; a stop ends the read. */
function polarityAct(text: string, end: number, stops: Int32Array, brackets: Int32Array): { word: string; to: number } | null {
  let index = end;
  while (index < text.length) {
    while (index < text.length && !letterChar(text.charCodeAt(index))) {
      const char = text[index];
      if (char === "[") {
        const close = brackets[index + 1];
        if (close < 0) return null;
        index = close + 1;
        continue;
      }
      if (char === ",") {
        const close = text.indexOf(",", index + 1);
        // stops was computed once for this sentence. The same bound holds for every comma before it.
        if (close >= 0 && close < stops[index + 1]) {
          index = close + 1;
          continue;
        }
        index += 1;
        continue;
      }
      if (char === "." || char === ";" || char === "!" || char === "?") return null;
      index += 1;
    }
    if (index >= text.length) return null;
    let next = index;
    while (next < text.length && letterChar(text.charCodeAt(next))) next += 1;
    const word = text.slice(index, next);
    if (!POLARITY_FILLER.has(word)) {
      return isWord(word) && !NOT_ACT.has(word) && !PASSIVE.has(word) ? { word, to: next } : null;
    }
    index = next;
  }
  return null;
}

/** End index after "no <noun> may/shall", or -1. One to six words, then the modal. */
function noNounModalEnd(text: string, index: number): number {
  if (!text.startsWith("no", index) || !boundaryAfter(text, index + 2)) return -1;
  let at = index + 2;
  let words = 0;
  while (words < 6 && at < text.length) {
    while (at < text.length && !letterChar(text.charCodeAt(at))) {
      const char = text[at];
      if (char === "." || char === ";" || char === "!" || char === "?" || char === ",") return -1;
      at += 1;
    }
    if (at >= text.length) return -1;
    let next = at;
    while (next < text.length && letterChar(text.charCodeAt(next))) next += 1;
    const word = text.slice(at, next);
    if ((word === "may" || word === "shall") && words > 0) {
      const after = text.slice(next, next + 7);
      if (after.startsWith(" not") || after.startsWith("'t") || after.startsWith(" never")) return -1;
      return next;
    }
    if (word.length === 0) return -1;
    words += 1;
    at = next;
  }
  return -1;
}

/** Spans of prohibition marks in flat text. Linear in the text; the mark list is fixed. */
function prohibitionSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  for (let index = 0; index < text.length; index += 1) {
    if (!boundaryBefore(text, index)) continue;
    let taken = false;
    for (const mark of PROHIBITION_MARKS) {
      if (text.startsWith(mark, index) && boundaryAfter(text, index + mark.length)) {
        spans.push({ start: index, end: index + mark.length });
        index += mark.length - 1;
        taken = true;
        break;
      }
    }
    if (taken) continue;
    const noEnd = noNounModalEnd(text, index);
    if (noEnd > index) {
      spans.push({ start: index, end: noEnd });
      index = noEnd - 1;
    }
  }
  return spans;
}

function wordAt(text: string, index: number, word: string): boolean {
  return boundaryBefore(text, index) && text.startsWith(word, index) && boundaryAfter(text, index + word.length);
}

/** Index just after "not <report verb> that", or -1. The look-ahead stops at a sentence boundary. */
function reportPatternEnd(text: string, index: number): number {
  let at = index + 3;
  while (at < text.length && !letterChar(text.charCodeAt(at))) {
    const char = text[at];
    if (char === "." || char === ";" || char === "!" || char === "?") return -1;
    at += 1;
  }
  let next = at;
  while (next < text.length && letterChar(text.charCodeAt(next))) next += 1;
  if (!REPORT_VERBS.has(text.slice(at, next))) return -1;
  at = next;
  while (at < text.length && !letterChar(text.charCodeAt(at))) {
    const char = text[at];
    if (char === "." || char === ";" || char === "!" || char === "?") return -1;
    at += 1;
  }
  if (!wordAt(text, at, "that")) return -1;
  return at + 4;
}

/**
 * blocked[i] is 1 when "whether" or a completed "not <report> that" sits earlier in the sentence.
 * One forward pass. A sentence stop (`. ; ! ?`) clears it. Commas do not.
 */
function reportBlocks(text: string): Uint8Array {
  const blocked = new Uint8Array(text.length + 1);
  let whetherOn = false;
  let reportAt = Number.POSITIVE_INFINITY;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "." || char === ";" || char === "!" || char === "?") {
      whetherOn = false;
      reportAt = Number.POSITIVE_INFINITY;
      blocked[index] = 0;
      continue;
    }
    blocked[index] = whetherOn || index >= reportAt ? 1 : 0;
    if (!boundaryBefore(text, index) || !letterChar(text.charCodeAt(index))) continue;
    if (wordAt(text, index, "whether")) {
      whetherOn = true;
      continue;
    }
    if (!wordAt(text, index, "not")) continue;
    const end = reportPatternEnd(text, index);
    if (end >= 0 && end < reportAt) reportAt = end;
  }
  blocked[text.length] = whetherOn || text.length >= reportAt ? 1 : 0;
  return blocked;
}

/** True when "whether" or a negated report ("not establish that") sits before the modal in this sentence. */
function inReportOrWhether(blocked: Uint8Array, modalAt: number): boolean {
  return blocked[modalAt] === 1;
}

/** A letter, apostrophe or hyphen: the same word characters negatedBefore keeps in a token. */
function negationWordChar(code: number): boolean {
  return (code >= 97 && code <= 122) || code === 39 || code === 45;
}

type NegationWord = { start: number; end: number; word: string };

/** The next word at or after index, or null if a clause mark comes first. `!` and `?` are not clause marks. */
function nextNegationWord(text: string, index: number): NegationWord | null {
  let at = index;
  while (at < text.length && !negationWordChar(text.charCodeAt(at))) {
    const char = text[at];
    if (char === "," || char === ";" || char === ":" || char === ".") return null;
    at += 1;
  }
  if (at >= text.length) return null;
  const start = at;
  at += 1;
  while (at < text.length && negationWordChar(text.charCodeAt(at))) at += 1;
  return { start, end: at, word: text.slice(start, at) };
}

/**
 * True when a coordinating and or or is followed by a negator subject: nobody, no-one, no one,
 * neither, nor, none, nothing, never, or no plus a subject (no member, no other member).
 * "no fewer" and "no earlier" are not subjects. "no longer" is a subject only when the next word is a modal.
 */
function negatorSubjectAfter(text: string, index: number): boolean {
  const first = nextNegationWord(text, index);
  if (!first) return false;
  if (STAND_ALONE_NEGATORS.has(first.word)) return true;
  if (first.word !== "no") return false;
  let at = first.end;
  let seenModifier = false;
  for (let count = 0; count < 6; count += 1) {
    const word = nextNegationWord(text, at);
    if (!word) return seenModifier;
    if (MODAL_ADVERBS.has(word.word)) {
      const after = nextNegationWord(text, word.end);
      return after !== null && CLAUSE_MODALS.has(after.word);
    }
    if (NON_BAN.has(word.word) || DETERMINERS.has(word.word) || ANSWER_PRONOUNS.has(word.word)) return false;
    if (CLAUSE_MODALS.has(word.word)) return seenModifier;
    if (SUBJECT_MODIFIERS.has(word.word)) {
      seenModifier = true;
      at = word.end;
      continue;
    }
    if (NOT_SUBJECT.has(word.word)) return false;
    return true;
  }
  return seenModifier;
}

/** A negator that can head a governed span. "no the" and "no one" are distinguished by the following word. */
function opensGovernance(word: string, next: string | undefined): boolean {
  if (word === "nobody" || word === "no-one" || word === "never" || word === "neither" || word === "nor" || word === "none" || word === "nothing" || word === "not") return true;
  if (word !== "no") return false;
  if (next !== undefined && (DETERMINERS.has(next) || ANSWER_PRONOUNS.has(next))) return false;
  return true;
}

/** True when this word stops a negator from governing what follows. One site, so the subordinate check cannot be skipped unnoticed. */
function blocksGovernance(word: string, previous: string): boolean {
  if (SUBORDINATE_WORDS.has(word) || EXCEPTIVE_WORDS.has(word)) return true;
  if (word === "than" && previous === "other") return true;
  return false;
}

/** Mark every index of a word a clause-initial negator governs. One pass, the same shape as negatedBefore. */
function markGovernedClause(words: readonly NegationWord[], flags: Uint8Array): void {
  if (words.length === 0) return;
  const opener = CLAUSE_OPENERS.has(words[0].word) ? 1 : 0;
  if (opener >= words.length) return;
  const negator = words[opener].word;
  const after = words[opener + 1];
  if (!opensGovernance(negator, after?.word)) return;
  let blocked = false;
  let seenAbsolute = false;
  for (let index = 0; index <= opener; index += 1) {
    if (SUBORDINATE_WORDS.has(words[index].word)) blocked = true;
  }
  for (let index = opener + 1; index < words.length; index += 1) {
    if (!blocked) flags.fill(1, words[index].start, words[index].end);
    const word = words[index].word;
    const previous = words[index - 1].word;
    if (blocksGovernance(word, previous)) blocked = true;
    if (ABSOLUTE_PARTICIPLES.has(word)) seenAbsolute = true;
    if (seenAbsolute && SUBJECT_OPENERS.has(word) && !OBJECT_LEADS.has(previous)) blocked = true;
  }
}

/**
 * flags[i] is 1 when a token covering i is governed by a negator. One forward pass.
 * A comma, semicolon, colon or stop ends a clause. A coordinating and or or followed by a negator subject
 * (no member, no other member, nobody, no-one, no one, neither, nor, never) starts the next clause, even with no mark between.
 * Callers pass flat text, so the letters are already lower case.
 */
function governedNegation(text: string): Uint8Array {
  const flags = new Uint8Array(text.length);
  let index = 0;
  while (index < text.length) {
    const words: NegationWord[] = [];
    let at = index;
    let next = text.length;
    while (at < text.length) {
      const char = text[at];
      if (char === "," || char === ";" || char === ":" || char === ".") {
        next = at + 1;
        break;
      }
      if (!negationWordChar(text.charCodeAt(at))) {
        at += 1;
        continue;
      }
      const start = at;
      at += 1;
      while (at < text.length && negationWordChar(text.charCodeAt(at))) at += 1;
      const word = text.slice(start, at);
      if (words.length > 0 && (word === "and" || word === "or") && negatorSubjectAfter(text, at)) {
        next = start;
        break;
      }
      words.push({ start, end: at, word });
    }
    markGovernedClause(words, flags);
    index = next > index ? next : index + 1;
  }
  return flags;
}

/**
 * Spans of positive permission marks. may not, may never, cannot, can't and not permitted are not permissions.
 * A modal a negator governs, or that sits in a whether-complement or a negated report, is not a permission.
 * The whether/report marks and the negator marks are each one forward pass.
 */
function permissionSpans(text: string): Array<{ start: number; end: number }> {
  const blocked = reportBlocks(text);
  const governed = governedNegation(text);
  const spans: Array<{ start: number; end: number }> = [];
  for (let index = 0; index < text.length; index += 1) {
    if (!boundaryBefore(text, index)) continue;
    let phrase = "";
    for (const mark of PERMISSION_PHRASES) {
      if (text.startsWith(mark, index) && boundaryAfter(text, index + mark.length)) {
        phrase = mark;
        break;
      }
    }
    if (phrase) {
      if (governed[index] !== 1 && !inReportOrWhether(blocked, index)) spans.push({ start: index, end: index + phrase.length });
      index += phrase.length - 1;
      continue;
    }
    for (const word of PERMISSION_WORDS) {
      if (!text.startsWith(word, index) || !boundaryAfter(text, index + word.length)) continue;
      const at = index + word.length;
      if (text.startsWith(" not", at) || text.startsWith("'t", at) || text.startsWith(" never", at)) break;
      if (governed[index] !== 1 && !inReportOrWhether(blocked, index)) spans.push({ start: index, end: index + word.length });
      index += word.length - 1;
      break;
    }
  }
  return spans;
}

/** Clauses of a unit after flat(), so capitals, apostrophes and line breaks are already folded. Stops separate clauses. */
function polarityClauses(text: string): string[] {
  const flatText = flat(text);
  const clauses: string[] = [];
  let start = 0;
  const push = (end: number) => {
    const clause = flatText.slice(start, end).trim();
    if (clause) clauses.push(clause);
    start = end + 1;
  };
  for (let index = 0; index < flatText.length; index += 1) {
    const char = flatText[index];
    if (char === "." || char === ";" || char === "!" || char === "?") push(index);
  }
  push(flatText.length);
  return clauses;
}

type ExceptionLimit = { limiter: string; arm: string };

type NamedSubject = { head: string; mods: string[] };

/**
 * A qualification on one grant of an act. condition words come from a fronted if, when, where or while.
 * proviso words come from a later ban of the same act in that clause. anchors are condition words that
 * no other grant of the act in the unit uses. Subject words are not stored here: a grant's subject is never read.
 */
type ActQualification = {
  act: string;
  condition: string[];
  anchors: string[];
  proviso: string[];
  clauseIndex: number;
  /** Citation forms that carry the condition, such as "178(1)(c)" or "(1)(c)". */
  crossRefs: string[];
};

type ProhibitionRead = {
  act: string;
  limits: ExceptionLimit[];
  timingLimited: boolean;
  condition: string[] | null;
  subject: NamedSubject | null;
  /** Leading circumstance words when this ban is one item of a lettered list, else null. */
  circumstance: string[] | null;
  /** Items cut from one list share an id. 0 when the ban is not a list item. */
  listGroup: number;
};

/** A permission completed by a lettered list of who may do the act. */
type ListedGrant = {
  act: string;
  /** Content words between the act and the list. */
  circumstance: string[];
  /** Content words of each list item. */
  items: string[][];
};

type UnitPolarity = {
  unit: LabelledUnit;
  label: string;
  prohibitions: ProhibitionRead[];
  permissions: string[];
  qualifications: ActQualification[];
  listedGrants: ListedGrant[];
};

/** Words that sit inside a noun phrase and are not part of the named subject or its modifiers. */
const SUBJECT_SKIP = new Set([
  "of", "or", "and", "in", "on", "to", "for", "by", "any", "under", "with", "from", "than", "into", "upon",
  "after", "before", "during", "such", "other", "over", "about", "without", "within", "between", "among",
  "provided", "providing", "proviso", "also", "only", "into", "onto", "per", "via", "out",
]);

type IndexedWord = { word: string; start: number; end: number };

/** One pass. Each word is sliced once, so a later window does not walk the clause again. */
function indexedWords(text: string): IndexedWord[] {
  const words: IndexedWord[] = [];
  let index = 0;
  while (index < text.length) {
    if (!letterChar(text.charCodeAt(index))) {
      index += 1;
      continue;
    }
    let next = index + 1;
    while (next < text.length && letterChar(text.charCodeAt(next))) next += 1;
    words.push({ word: text.slice(index, next), start: index, end: next });
    index = next;
  }
  return words;
}

/** First word whose start is at or after mark. The word list is ordered, so the search is logarithmic. */
function wordIndexAt(words: readonly IndexedWord[], mark: number): number {
  let lo = 0;
  let hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start < mark) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function keepContentWord(word: string): boolean {
  return word.length >= 4
    && !SUBJECT_SKIP.has(word)
    && !ARM_STOP.has(word)
    && !NOT_ACT.has(word)
    && !PASSIVE.has(word)
    && !AUXILIARIES.has(word)
    && !POLARITY_FILLER.has(word)
    && !CONDITIONAL_OPENERS.has(word)
    && !CLAUSE_OPENERS.has(word);
}

function nounStem(word: string): string {
  if (word.length > 5 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/** Never replaced by a shorter stem. "government" must not meet "govern", nor "statement" meet "state". */
const UNSTEMMED = new Set(["government", "statement", "general", "total", "original", "proposal", "approval"]);

/**
 * The condition stem. suffixStem is the stemmer act lemmas use, so "suspend" and "suspended" meet,
 * and "suspension" meets them too. Its own floor is three letters. A stripped result shorter than five
 * is discarded and the word is kept, which stops "section" becoming "sec". "statement" stems to "state",
 * which is five letters, so the closed list, not that floor, keeps it whole.
 */
function conditionStem(word: string): string {
  const raw = String(word ?? "").toLowerCase();
  const plural = nounStem(raw);
  if (UNSTEMMED.has(raw) || UNSTEMMED.has(plural)) return plural;
  const stemmed = suffixStem(raw);
  if (stemmed.length < 5) return raw;
  return stemmed;
}

function uniqueContent(words: readonly IndexedWord[], dropActors = false): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const item of words) {
    if (!keepContentWord(item.word)) continue;
    if (dropActors && headOf(item.word)) continue;
    const stem = nounStem(item.word);
    if (seen.has(stem)) continue;
    seen.add(stem);
    found.push(item.word);
  }
  return found;
}

/**
 * The ban names a subject only when that subject opens the clause and the ban is its first modal:
 * a head noun that is not an actor, plus at least one following modifier. A later ban, a bare noun,
 * and an actor are not named subjects. The window is the opening words, so a long clause is not reread per ban.
 */
function openingNamedSubject(words: readonly IndexedWord[], banWordIndex: number): NamedSubject | null {
  if (banWordIndex <= 0 || banWordIndex > 48) return null;
  const content = uniqueContent(words.slice(0, banWordIndex));
  if (content.length < 2) return null;
  const head = content[0];
  if (headOf(head)) return null;
  return { head, mods: content.slice(1) };
}

/** True when the claim's object is the ban's named subject. A bare head, or any modifier the subject does not name, is not a match. */
function objectMatchesSubject(object: NamedSubject | null, subject: NamedSubject | null): boolean {
  if (!object || !subject || object.mods.length === 0 || subject.mods.length === 0) return false;
  if (nounStem(object.head) !== nounStem(subject.head)) return false;
  const mods = new Set(subject.mods.map(nounStem));
  const lead = nounStem(subject.mods[0]);
  if (!object.mods.some((word) => nounStem(word) === lead)) return false;
  return object.mods.every((word) => mods.has(nounStem(word)));
}

/** The object after an act word, up to the next comma or stop. One slice of that span's words, already indexed. */
function objectAfter(words: readonly IndexedWord[], actEnd: number, text: string): NamedSubject | null {
  const begin = wordIndexAt(words, actEnd);
  const picked: IndexedWord[] = [];
  for (let index = begin; index < words.length && picked.length < 24; index += 1) {
    const previous = index === begin ? actEnd : words[index - 1].end;
    let comma = false;
    for (let at = previous; at < words[index].start; at += 1) {
      const char = text[at];
      if (char === "," || char === ";" || char === "." || char === "!" || char === "?") {
        comma = true;
        break;
      }
    }
    if (comma) break;
    picked.push(words[index]);
  }
  const content = uniqueContent(picked);
  if (content.length === 0) return null;
  return { head: content[0], mods: content.slice(1) };
}

function phraseOccurs(text: string, phrase: string): boolean {
  let at = 0;
  while (at < text.length) {
    const found = text.indexOf(phrase, at);
    if (found < 0) return false;
    if (boundaryBefore(text, found) && boundaryAfter(text, found + phrase.length)) return true;
    at = found + 1;
  }
  return false;
}

function nextArmEnd(text: string, index: number): number {
  for (let at = index; at < text.length; at += 1) {
    const char = text[at];
    if (char === "," || char === ";" || char === ".") return at;
  }
  return text.length;
}

/** Exception limiters in a clause, each with the arm that follows it. A later limiter inside an arm is part of that arm. */
function exceptionArms(clause: string): Array<{ limiter: string; arm: string }> {
  const found: Array<{ limiter: string; arm: string }> = [];
  for (let index = 0; index < clause.length; index += 1) {
    if (!boundaryBefore(clause, index)) continue;
    let limiter = "";
    for (const mark of EXCEPTION_LIMITERS) {
      if (clause.startsWith(mark, index) && boundaryAfter(clause, index + mark.length)) {
        limiter = mark;
        break;
      }
    }
    if (!limiter) continue;
    const armEnd = nextArmEnd(clause, index + limiter.length);
    found.push({ limiter, arm: clause.slice(index + limiter.length, armEnd) });
    index = Math.max(index, armEnd - 1);
  }
  return found;
}

/** True when the clause contains a timing or scope word as its own word. */
function hasTimingOrScope(clause: string): boolean {
  return TIMING_SCOPE.some((word) => phraseOccurs(clause, word));
}

/** True when the claim carries an unlimited-scope marker as its own words. */
function hasUnlimitedMarker(text: string): boolean {
  return UNLIMITED_SCOPE.some((phrase) => phraseOccurs(text, phrase));
}

type ConditionalBan = { words: string[]; from: number };

/**
 * A fronted conditional ban: if, when, where or while, with or without a comma, then
 * must not, may not, shall not, cannot, or "no <noun> may/shall".
 * "unless" and "outside" are not openers. A condition with no content words is not this shape.
 * One pass from the opener to the ban mark. The span before that mark is sliced once.
 */
function leadingConditionalBan(clause: string): ConditionalBan | null {
  let at = 0;
  while (at < clause.length && !negationWordChar(clause.charCodeAt(at))) at += 1;
  if (at >= clause.length) return null;
  let end = at + 1;
  while (end < clause.length && negationWordChar(clause.charCodeAt(end))) end += 1;
  let word = clause.slice(at, end);
  if (CLAUSE_OPENERS.has(word)) {
    at = end;
    while (at < clause.length && !negationWordChar(clause.charCodeAt(at))) {
      const char = clause[at];
      if (char === "," || char === ";" || char === ":" || char === ".") return null;
      at += 1;
    }
    if (at >= clause.length) return null;
    end = at + 1;
    while (end < clause.length && negationWordChar(clause.charCodeAt(end))) end += 1;
    word = clause.slice(at, end);
  }
  if (!CONDITIONAL_OPENERS.has(word)) return null;
  const contentStart = end;
  let lastComma = -1;
  for (let index = contentStart; index < clause.length; index += 1) {
    const char = clause[index];
    if (char === "," ) {
      lastComma = index;
      continue;
    }
    if (char === ";" || char === "." || char === ":" ) break;
    if (!boundaryBefore(clause, index)) continue;
    let banAt = -1;
    for (const mark of CONDITIONAL_BANS) {
      if (clause.startsWith(mark, index) && boundaryAfter(clause, index + mark.length)) {
        banAt = index;
        break;
      }
    }
    if (banAt < 0 && clause.startsWith("no", index) && boundaryAfter(clause, index + 2) && noNounModalEnd(clause, index) > index) {
      banAt = index;
    }
    if (banAt < 0) continue;
    const spanEnd = lastComma >= contentStart ? lastComma : banAt;
    const words = requiredArmContent(clause.slice(contentStart, spanEnd));
    if (words.length === 0) return null;
    return { words, from: contentStart };
  }
  return null;
}

/** A parenthesized letter marking a list item, such as "(c)". Digits, longer tokens, and the "(c)" in "(1)(c)" are not markers. */
function isListMarker(text: string, index: number): boolean {
  if (text[index] !== "(") return false;
  const letter = text.charCodeAt(index + 1);
  if (letter < 97 || letter > 122 || text[index + 2] !== ")") return false;
  if (index > 0 && tokenChar(text.charCodeAt(index - 1))) return false;
  const after = index + 3;
  if (after < text.length && tokenChar(text.charCodeAt(after))) return false;
  // "(1)(c)" is a cross-reference, not a sibling list item.
  if (index >= 3 && text[index - 1] === ")") {
    let cursor = index - 2;
    while (cursor >= 0 && text.charCodeAt(cursor) >= 48 && text.charCodeAt(cursor) <= 57) cursor -= 1;
    if (text[cursor] === "(" && cursor < index - 2) return false;
  }
  return true;
}

/** "(1)(c)" or "(1)" starting at index, after optional spaces. Empty when none. */
function markerChainAt(text: string, index: number): string {
  let at = index;
  while (at < text.length && text[at] === " ") at += 1;
  let chain = "";
  while (text[at] === "(") {
    let end = at + 1;
    const body = end;
    while (end < text.length) {
      const code = text.charCodeAt(end);
      if (!((code >= 48 && code <= 57) || (code >= 97 && code <= 122))) break;
      end += 1;
    }
    if (end === body || text[end] !== ")") break;
    chain += text.slice(at, end + 1);
    at = end + 1;
    while (at < text.length && text[at] === " ") at += 1;
  }
  return chain;
}

function labelNumber(label: string): string {
  const folded = flat(label);
  let start = 0;
  while (start < folded.length && (folded.charCodeAt(start) < 48 || folded.charCodeAt(start) > 57)) start += 1;
  let end = start;
  while (end < folded.length && folded.charCodeAt(end) >= 48 && folded.charCodeAt(end) <= 57) end += 1;
  return end > start ? folded.slice(start, end) : "";
}

/** True when this word is only there to point at a paragraph or item, as in "paragraph (1)(c)". */
function isCrossRefToken(text: string, word: IndexedWord): boolean {
  if (word.word !== "paragraph" && word.word !== "subparagraph" && word.word !== "clause" && word.word !== "item" && word.word !== "standing" && word.word !== "order") {
    return false;
  }
  if (word.word === "standing") {
    let at = word.end;
    while (at < text.length && text[at] === " ") at += 1;
    return text.startsWith("order", at) && boundaryAfter(text, at + 5);
  }
  const chain = markerChainAt(text, word.end);
  if (chain.length > 0) return true;
  if (word.word !== "order") return false;
  let at = word.end;
  while (at < text.length && text[at] === " ") at += 1;
  let digits = at;
  while (digits < text.length && text.charCodeAt(digits) >= 48 && text.charCodeAt(digits) <= 57) digits += 1;
  return digits > at && markerChainAt(text, digits).length > 0;
}

/** Cross-references inside a condition span, plus the same item under this unit's number ("178(1)(c)"). */
function crossReferenceForms(text: string, from: number, to: number, label: string): string[] {
  const forms: string[] = [];
  const seen = new Set<string>();
  const add = (form: string) => {
    if (!form || seen.has(form)) return;
    seen.add(form);
    forms.push(form);
  };
  const number = labelNumber(label);
  for (let index = from; index < to; index += 1) {
    if (!boundaryBefore(text, index)) continue;
    let key = "";
    if (text.startsWith("paragraph", index) && boundaryAfter(text, index + 9)) key = "paragraph";
    else if (text.startsWith("subparagraph", index) && boundaryAfter(text, index + 12)) key = "subparagraph";
    else if (text.startsWith("order", index) && boundaryAfter(text, index + 5)) key = "order";
    if (!key) continue;
    let chain = "";
    if (key === "order") {
      let at = index + key.length;
      while (at < text.length && text[at] === " ") at += 1;
      let digits = at;
      while (digits < to && text.charCodeAt(digits) >= 48 && text.charCodeAt(digits) <= 57) digits += 1;
      if (digits > at) {
        chain = text.slice(at, digits) + markerChainAt(text, digits);
        add(chain);
      }
      continue;
    }
    chain = markerChainAt(text, index + key.length);
    if (!chain || chain[1] < "0" || chain[1] > "9") continue;
    add(chain);
    if (number) add(number + chain);
  }
  return forms;
}

/**
 * Where the fronted condition stops. When the permission sits inside a later lettered item,
 * sibling items are not part of the condition: only the words before the first marker count.
 * A modal that merely follows a long list is left unchanged.
 */
function conditionWordEnd(text: string, words: readonly IndexedWord[], openerEnd: number, permissionStart: number): number {
  const markers: number[] = [];
  for (let index = openerEnd; index < permissionStart; index += 1) {
    if (isListMarker(text, index)) markers.push(index);
  }
  if (markers.length < 2) return permissionStart;
  const last = markers[markers.length - 1];
  const gap = wordIndexAt(words, permissionStart) - wordIndexAt(words, last);
  if (gap > 10) return permissionStart;
  return markers[0];
}

/**
 * Condition words of a fronted if, when, where or while that governs this permission.
 * The permission has to be the first modal in the clause. A fronted ban keeps its own condition.
 * At most the opening 120 words, so a repeated modal does not reread the clause.
 * A lettered list whose later item holds the modal does not fold the earlier items into the condition.
 */
function grantConditionWords(
  text: string,
  words: readonly IndexedWord[],
  permissionStart: number,
  firstBanStart: number,
  label: string,
): { words: string[]; crossRefs: string[] } {
  const empty = { words: [] as string[], crossRefs: [] as string[] };
  if (firstBanStart >= 0 && firstBanStart < permissionStart) return empty;
  const openerAt = wordIndexAt(words, 0);
  const opener = words[openerAt];
  if (!opener || !CONDITIONAL_OPENERS.has(opener.word)) return empty;
  if (opener.start > permissionStart) return empty;
  const modalAt = wordIndexAt(words, permissionStart);
  if (modalAt <= openerAt || modalAt - openerAt > 120) return empty;
  const limit = conditionWordEnd(text, words, opener.end, permissionStart);
  const limitAt = wordIndexAt(words, limit);
  const span = words.slice(openerAt + 1, limitAt).filter((word) => !isCrossRefToken(text, word));
  // Actor words are the grant's subject, not the condition. They never adopt the grant and never count as carried.
  return { words: uniqueContent(span, true), crossRefs: crossReferenceForms(text, opener.end, limit, label) };
}

/** The actor head nearest the modal, or null when the modal names none. Looks a few words back and inside a "no noun may" mark. */
function actorNearModal(words: readonly IndexedWord[], markStart: number, markEnd: number): string | null {
  const from = wordIndexAt(words, markStart);
  const to = wordIndexAt(words, markEnd);
  for (let index = to - 1; index >= from; index -= 1) {
    const head = headOf(words[index].word);
    if (head) return head;
  }
  for (let index = from - 1; index >= Math.max(0, from - 6); index -= 1) {
    const head = headOf(words[index].word);
    if (head) return head;
  }
  return null;
}

/** Positions of lettered list markers. One pass. A "(c)" inside "(1)(c)" is not a marker. */
function listMarkerPositions(text: string): number[] {
  const marks: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    if (isListMarker(text, index)) marks.push(index);
  }
  return marks;
}

function firstMarkerAt(markers: readonly number[], from: number): number {
  let lo = 0;
  let hi = markers.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (markers[mid] < from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Two to sixteen lettered items in [from, to). More than sixteen, or fewer than two, is not a list.
 * The pieces partition the span, so their lengths sum to the span.
 */
function listPieces(text: string, markers: readonly number[], from: number, to: number): string[] | null {
  const start = firstMarkerAt(markers, from);
  let end = start;
  while (end < markers.length && markers[end] < to && end - start < 17) end += 1;
  const count = end - start;
  if (count < 2 || count > 16) return null;
  const pieces: string[] = [];
  for (let index = start; index < end; index += 1) {
    const pieceStart = markers[index] + 3;
    const pieceEnd = index + 1 < end ? markers[index + 1] : to;
    pieces.push(text.slice(pieceStart, pieceEnd > pieceStart ? pieceEnd : pieceStart));
  }
  return pieces;
}

/** Up to eight content words. When stopAtException is set, an exception limiter ends the read. */
function keptWords(text: string, stopAtException: boolean): string[] {
  const found: string[] = [];
  let index = 0;
  while (index < text.length && found.length < 8) {
    if (!letterChar(text.charCodeAt(index))) {
      index += 1;
      continue;
    }
    if (stopAtException && boundaryBefore(text, index)) {
      let stopped = false;
      for (const mark of EXCEPTION_LIMITERS) {
        if (text.startsWith(mark, index) && boundaryAfter(text, index + mark.length)) {
          stopped = true;
          break;
        }
      }
      if (stopped) break;
    }
    let next = index + 1;
    while (next < text.length && letterChar(text.charCodeAt(next))) next += 1;
    const word = text.slice(index, next);
    if (keepContentWord(word)) found.push(word);
    index = next;
  }
  return found;
}

/** Prohibited and permitted acts of one unit, computed once per call. */
function unitPolarity(unit: LabelledUnit): UnitPolarity {
  const prohibitions: UnitPolarity["prohibitions"] = [];
  const permissions: string[] = [];
  const qualifications: ActQualification[] = [];
  const listedGrants: ListedGrant[] = [];
  const clauseTexts: string[] = [];
  const permissionClauses: number[][] = [];
  let listGroup = 1;
  for (const clause of polarityClauses(String(unit.sectionContent ?? ""))) {
    const clauseIndex = clauseTexts.length;
    clauseTexts.push(clause);
    permissionClauses.push([]);
    const stops = nextStops(clause);
    const brackets = nextCloseBrackets(clause);
    const words = indexedWords(clause);
    // An empty arm is still an arm. Dropping it would let a cited grant excuse the ban.
    const limits = exceptionArms(clause);
    const timingLimited = hasTimingOrScope(clause);
    const conditional = leadingConditionalBan(clause);
    const bans = prohibitionSpans(clause);
    const markers = listMarkerPositions(clause);
    const firstBanStart = bans.length > 0 ? bans[0].start : -1;
    // Earliest permission-mark end for each act word. One entry per act, so a later ban does not rescan every grant.
    const earliestGrantEnd = new Map<string, number>();
    const clauseGrants: Array<{ act: string; end: number; actor: string | null }> = [];
    const latestGrantActor = new Map<string, string | null>();
    let grantCursor = 0;
    let clauseQual: ActQualification | null = null;
    let conditionUsed = false;
    for (const span of permissionSpans(clause)) {
      const read = polarityAct(clause, span.end, stops, brackets);
      if (!read) continue;
      const prior = earliestGrantEnd.get(read.word);
      if (prior === undefined || span.end < prior) earliestGrantEnd.set(read.word, span.end);
      permissions.push(read.word);
      permissionClauses[clauseIndex].push(permissions.length - 1);
      clauseGrants.push({ act: read.word, end: span.end, actor: actorNearModal(words, span.start, span.end) });
      const grantPieces = listPieces(clause, markers, read.to, clause.length);
      if (grantPieces) {
        const markerAt = markers[firstMarkerAt(markers, read.to)];
        listedGrants.push({
          act: read.word,
          circumstance: keptWords(clause.slice(read.to, markerAt), false),
          items: grantPieces.map((piece) => keptWords(piece, false)),
        });
      }
      if (conditionUsed) continue;
      const condition = grantConditionWords(clause, words, span.start, firstBanStart, String(unit.citationLabel ?? ""));
      conditionUsed = true;
      if (condition.words.length === 0 && condition.crossRefs.length === 0) continue;
      clauseQual = { act: read.word, condition: condition.words, anchors: [], proviso: [], clauseIndex, crossRefs: condition.crossRefs };
      qualifications.push(clauseQual);
    }
    for (let banIndex = 0; banIndex < bans.length; banIndex += 1) {
      const span = bans[banIndex];
      const read = polarityAct(clause, span.end, stops, brackets);
      if (!read) continue;
      // A later ban of the same act is a proviso on the earlier grant. Its fronted condition stays unset,
      // so a different grant of the act can still excuse a timing ban. The proviso words stay on the grant.
      // A ban that names a different actor is not that proviso.
      let earlierGrant = false;
      let grantActor: string | null = null;
      for (const [granted, at] of earliestGrantEnd) {
        if (at < span.end && sameAct(granted, read.word)) {
          earlierGrant = true;
          break;
        }
      }
      // Grants are in order. Advance a cursor so each ban sees only earlier grants, in linear time.
      while (grantCursor < clauseGrants.length && clauseGrants[grantCursor].end < span.end) {
        const grant = clauseGrants[grantCursor];
        latestGrantActor.set(grant.act, grant.actor);
        grantCursor += 1;
      }
      for (const [granted, actor] of latestGrantActor) {
        if (sameAct(granted, read.word)) {
          grantActor = actor;
          break;
        }
      }
      const banActor = actorNearModal(words, span.start, span.end);
      const sameActorProviso = !banActor || banActor === grantActor;
      const condition = conditional && span.end > conditional.from && !earlierGrant ? conditional.words : null;
      const banWords = wordIndexAt(words, span.start);
      const subject = span.start === firstBanStart && !earlierGrant
        ? openingNamedSubject(words, banWords)
        : null;
      if (earlierGrant && sameActorProviso) {
        const after = wordIndexAt(words, span.end);
        const proviso = uniqueContent(words.slice(after, Math.min(words.length, after + 40)), true)
          .filter((word) => !sameAct(word, read.word));
        if (proviso.length > 0) {
          if (clauseQual && sameAct(clauseQual.act, read.word)) {
            if (clauseQual.proviso.length === 0) clauseQual.proviso = proviso;
          } else {
            qualifications.push({ act: read.word, condition: [], anchors: [], proviso, clauseIndex, crossRefs: [] });
          }
        }
      }
      const nextBan = banIndex + 1 < bans.length ? bans[banIndex + 1].start : clause.length;
      const pieces = listPieces(clause, markers, span.end, nextBan);
      if (pieces) {
        const group = listGroup;
        listGroup += 1;
        for (const piece of pieces) {
          prohibitions.push({
            act: read.word,
            limits: exceptionArms(piece),
            timingLimited,
            condition,
            subject,
            circumstance: keptWords(piece, true),
            listGroup: group,
          });
        }
      } else {
        prohibitions.push({ act: read.word, limits, timingLimited, condition, subject, circumstance: null, listGroup: 0 });
      }
    }
  }
  for (const qual of qualifications) {
    if (qual.condition.length === 0) continue;
    const elsewhere: string[] = [];
    for (let index = 0; index < clauseTexts.length; index += 1) {
      if (index === qual.clauseIndex) continue;
      const acts = permissionClauses[index].map((at) => permissions[at]);
      if (!acts.some((word) => sameAct(word, qual.act))) continue;
      elsewhere.push(clauseTexts[index]);
    }
    qual.anchors = qual.condition.filter((word) => elsewhere.every((text) => !phraseOccurs(text, word)));
  }
  return { unit, label: String(unit.citationLabel ?? "").trim(), prohibitions, permissions, qualifications, listedGrants };
}

type LabelNode = { child: Map<number, LabelNode>; hits: number[] };

/** One trie of the citation labels. A scan of the answer is then linear in the answer. */
function labelTrie(labels: readonly string[]): LabelNode {
  const root: LabelNode = { child: new Map(), hits: [] };
  for (let id = 0; id < labels.length; id += 1) {
    const label = labels[id];
    if (!label) continue;
    let node = root;
    for (let index = 0; index < label.length; index += 1) {
      const code = label.charCodeAt(index);
      let next = node.child.get(code);
      if (!next) {
        next = { child: new Map(), hits: [] };
        node.child.set(code, next);
      }
      node = next;
    }
    node.hits.push(id);
  }
  return root;
}

/** A letter or digit. A label match cannot start or end against one, so SO 5 is not SO 5A and 84/2 is not 184/2. */
function labelEdge(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/** Unit ids whose label occurs as its own token: not after a letter or digit, and not before one. */
function citedIds(text: string, trie: LabelNode, stamp: Int32Array, generation: number, out: number[]): void {
  for (let start = 0; start < text.length; start += 1) {
    if (start > 0 && labelEdge(text.charCodeAt(start - 1))) continue;
    let node = trie;
    let index = start;
    while (index < text.length) {
      const next = node.child.get(text.charCodeAt(index));
      if (!next) break;
      node = next;
      index += 1;
      if (node.hits.length === 0) continue;
      const after = text.charCodeAt(index);
      if (labelEdge(after)) continue;
      for (const id of node.hits) {
        if (stamp[id] === generation) continue;
        stamp[id] = generation;
        out.push(id);
      }
    }
  }
}

/** Paragraphs, split on a blank line. Linear in the text. */
function answerParagraphs(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== "\n") continue;
    let next = index + 1;
    while (next < text.length && (text[next] === " " || text[next] === "\t" || text[next] === "\r")) next += 1;
    if (next >= text.length || text[next] !== "\n") continue;
    const piece = text.slice(start, index).trim();
    if (piece) parts.push(piece);
    while (next < text.length && (text[next] === "\n" || text[next] === " " || text[next] === "\t" || text[next] === "\r")) next += 1;
    start = next;
    index = next - 1;
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts.length > 0 ? parts : (text.trim() ? [text.trim()] : []);
}

/** Sentences of a paragraph: a stop or a line break. Linear in the paragraph. */
function answerSentences(paragraph: string): string[] {
  const parts: string[] = [];
  let start = 0;
  const push = (end: number) => {
    const piece = paragraph.slice(start, end).trim();
    if (piece) parts.push(piece);
    start = end + 1;
  };
  for (let index = 0; index < paragraph.length; index += 1) {
    const char = paragraph[index];
    if (char === "\n") {
      push(index);
      continue;
    }
    if (char !== "." && char !== "!" && char !== "?" && char !== ";") continue;
    const next = paragraph[index + 1];
    if (next === undefined || next === " " || next === "\n" || next === "\t") push(index + 1);
  }
  push(paragraph.length);
  return parts;
}

function armWords(arm: string): string[] {
  const words: string[] = [];
  for (let index = 0; index < arm.length; index += 1) {
    if (!letterChar(arm.charCodeAt(index))) continue;
    let next = index;
    while (next < arm.length && letterChar(arm.charCodeAt(next))) next += 1;
    const word = arm.slice(index, next);
    if (word.length >= 4 && !ARM_STOP.has(word) && !NOT_ACT.has(word) && !PASSIVE.has(word) && !AUXILIARIES.has(word)) {
      words.push(word);
    }
    index = next;
  }
  return words;
}

/** Content the claim must state. Actor words count only when the arm has no other content. An empty arm is empty. */
function requiredArmContent(arm: string): string[] {
  const words = armWords(arm);
  if (words.length === 0) return [];
  const rest = words.filter((word) => headOf(word) === null);
  return rest.length > 0 ? rest : words;
}

function regionHasWord(region: string, word: string): boolean {
  return phraseOccurs(region, word);
}

/** Next comma, semicolon or period at or after each index, or text.length. One backward pass. `!` and `?` do not end an arm. */
function nextArmEnds(text: string): Int32Array {
  const next = new Int32Array(text.length + 1);
  let end = text.length;
  next[text.length] = text.length;
  for (let index = text.length - 1; index >= 0; index -= 1) {
    const char = text[index];
    if (char === "," || char === ";" || char === ".") end = index;
    next[index] = end;
  }
  return next;
}

function formHasWord(form: string, word: string): boolean {
  let at = 0;
  while (at < form.length) {
    const found = form.indexOf(word, at);
    if (found < 0) return false;
    if (boundaryBefore(form, found) && boundaryAfter(form, found + word.length)) return true;
    at = found + 1;
  }
  return false;
}

/** True when a negator governs this leave form. "only", "the" and "that" do not, so "only with leave" still states leave and "except that by leave" is still read as except. "except", "excepting", "save" and "unless" do, so "except by leave" does not state leave. */
function leaveFormNegated(claim: string, index: number): boolean {
  let cursor = index;
  for (let hop = 0; hop < 3; hop += 1) {
    while (cursor > 0 && claim.charCodeAt(cursor - 1) === 32) cursor -= 1;
    let start = cursor;
    while (start > 0 && letterChar(claim.charCodeAt(start - 1))) start -= 1;
    if (start === cursor) return false;
    const word = claim.slice(start, cursor);
    if (LEAVE_NEGATORS.has(word)) return true;
    if (!LEAVE_SKIP.has(word)) return false;
    cursor = start;
  }
  return false;
}

/**
 * True when an actor other than the House follows this leave form before a comma or stop.
 * A bare without-leave arm is the House's leave. Leave of another actor is not that arm.
 */
function nonHouseActorFollows(claim: string, from: number, to: number): boolean {
  let index = from;
  const end = to < claim.length ? to : claim.length;
  let seen = 0;
  while (index < end && seen < 8) {
    if (!letterChar(claim.charCodeAt(index))) {
      const char = claim[index];
      if (char === "," || char === ";" || char === "." || char === "!" || char === "?" || char === "[") return false;
      index += 1;
      continue;
    }
    let next = index + 1;
    while (next < end && letterChar(claim.charCodeAt(next))) next += 1;
    const head = headOf(claim.slice(index, next));
    if (head && head !== "house") return true;
    seen += 1;
    index = next;
  }
  return false;
}

/**
 * True when [from, to) states with the leave, with leave, or by leave, and a negator does not govern it.
 * A following actor other than the House keeps it from being bare leave.
 * A bare without-leave arm is the only empty arm this meets. The search starts at from and stops at to.
 */
function claimStatesBareLeave(claim: string, limiter: string, from: number, to: number): boolean {
  if (limiter !== "without leave" && limiter !== "without the leave") return false;
  for (const form of LEAVE_FORMS) {
    let at = from;
    while (at < to) {
      const found = claim.indexOf(form, at);
      if (found < 0 || found >= to) break;
      if (boundaryBefore(claim, found) && boundaryAfter(claim, found + form.length)
        && !leaveFormNegated(claim, found)
        && !nonHouseActorFollows(claim, found + form.length, to)) return true;
      at = found + 1;
    }
  }
  return false;
}

/**
 * True when the claim makes this exception the condition of this permission: a content word of the arm
 * sits at or after the permission-form of the limiter (if, with leave, by leave, subject to, only with).
 * Repeating unless does not count. An empty arm never counts, except a bare without-leave arm stated as
 * leave inside [from, to), which is this permission and not a later one.
 * A negated leave does not state it. A leave form must sit in [from, to). Other forms may sit anywhere.
 * Words of the leave form itself do not satisfy a further word of the arm, so "by leave" does not carry
 * "by leave of the committee". Trigger and scope words are not exceptions.
 * Arm ends are computed once. A match advances past that arm, so a later "if" inside it is not scanned again.
 */
function claimCarriesException(claim: string, limiter: string, arm: string, ends: Int32Array, from: number, to: number): boolean {
  const required = requiredArmContent(arm);
  if (required.length === 0) return claimStatesBareLeave(claim, limiter, from, to);
  const forms = PERMISSION_FORMS[limiter] ?? [];
  const wholeArm = armWords(arm);
  for (const form of forms) {
    const leaveForm = form === "with the leave" || form === "with leave" || form === "by leave";
    let at = leaveForm ? from : 0;
    const limit = leaveForm ? to : claim.length;
    while (at < limit) {
      const found = claim.indexOf(form, at);
      if (found < 0 || found >= limit) break;
      if (boundaryBefore(claim, found) && boundaryAfter(claim, found + form.length) && !(leaveForm && leaveFormNegated(claim, found))) {
        const armEnd = ends[found];
        const region = claim.slice(found, armEnd);
        if (leaveForm) {
          const rest = wholeArm.filter((word) => !formHasWord(form, word));
          if (rest.length === 0 || rest.every((word) => regionHasWord(region, word))) return true;
        } else if (required.some((word) => regionHasWord(region, word))) {
          return true;
        }
        at = armEnd < claim.length ? armEnd + 1 : claim.length;
        continue;
      }
      at = found + 1;
    }
  }
  return false;
}

/** True when every exception arm is stated. A bare without-leave arm is stated by leave on this permission. */
function statesProhibitionException(
  claim: string,
  limits: readonly ExceptionLimit[],
  ends: Int32Array,
  from: number,
  to: number,
): boolean {
  if (limits.length === 0) return false;
  for (const limit of limits) {
    if (!claimCarriesException(claim, limit.limiter, limit.arm, ends, from, to)) return false;
  }
  return true;
}

/**
 * True when this list item applies to the claim. A claim that names another item of the same list
 * is not about this item. A claim that names no item is about every item.
 */
function listItemApplies(bans: readonly ProhibitionRead[], ban: ProhibitionRead, claimWords: ReadonlySet<string>): boolean {
  if (ban.listGroup === 0) return true;
  const head = ban.circumstance?.[0];
  if (head && claimWords.has(head)) return true;
  for (const other of bans) {
    if (other.listGroup !== ban.listGroup) continue;
    const otherHead = other.circumstance?.[0];
    if (otherHead && claimWords.has(otherHead)) return false;
  }
  return true;
}

function contentBeside(
  words: readonly IndexedWord[],
  text: string,
  origin: number,
  direction: "before" | "after",
): string[] {
  const at = wordIndexAt(words, origin);
  const found: string[] = [];
  if (direction === "after") {
    for (let index = at; index < words.length && found.length < 8; index += 1) {
      const word = words[index];
      const previous = index === at ? origin : words[index - 1].end;
      let stop = false;
      for (let cursor = previous; cursor < word.start; cursor += 1) {
        const char = text[cursor];
        if (char === "," || char === ";" || char === "." || char === "[" || char === "!" || char === "?") {
          stop = true;
          break;
        }
      }
      if (stop) break;
      if (keepContentWord(word.word)) found.push(word.word);
    }
    return found;
  }
  for (let index = at - 1; index >= 0 && found.length < 8; index -= 1) {
    const word = words[index];
    const nextStart = index + 1 < at ? words[index + 1].start : origin;
    let stop = false;
    for (let cursor = word.end; cursor < nextStart; cursor += 1) {
      const char = text[cursor];
      if (char === "," || char === ";" || char === "." || char === "!" || char === "?") {
        stop = true;
        break;
      }
    }
    if (stop) break;
    if (keepContentWord(word.word)) found.push(word.word);
  }
  found.reverse();
  return found;
}

function sharedItemWords(items: readonly string[][]): Set<string> {
  const shared = new Set(items[0] ?? []);
  for (let index = 1; index < items.length; index += 1) {
    const have = new Set(items[index]);
    for (const word of shared) if (!have.has(word)) shared.delete(word);
  }
  return shared;
}

/**
 * True when the claim restates this permission's lettered list: its subject words, including an actor,
 * are one listed item, and every circumstance word after the act is one the permission itself states.
 * A dropped circumstance, or a circumstance the permission does not state, is not a restatement.
 */
function listedGrantCovers(
  grants: readonly ListedGrant[],
  act: string,
  words: readonly IndexedWord[],
  text: string,
  modalStart: number,
  actEnd: number,
): boolean {
  if (grants.length === 0) return false;
  let subject: string[] | null = null;
  let after: string[] | null = null;
  for (const grant of grants) {
    if (!sameAct(grant.act, act) || grant.items.length === 0) continue;
    if (subject === null || after === null) {
      subject = contentBeside(words, text, modalStart, "before");
      after = contentBeside(words, text, actEnd, "after");
    }
    const subjectWords = subject;
    const afterWords = after;
    if (subjectWords.length === 0 || !subjectWords.some((word) => headOf(word)) || afterWords.length === 0) return false;
    if (afterWords.some((word) => !grant.circumstance.includes(word))) continue;
    const shared = sharedItemWords(grant.items);
    for (const item of grant.items) {
      if (!item.some((word) => headOf(word))) continue;
      if (!subjectWords.every((word) => item.includes(word))) continue;
      // The whole listed name has to be in the claim. A shorter name drops part of that authority.
      if (!item.every((word) => subjectWords.includes(word))) continue;
      if (subjectWords.some((word) => !shared.has(word))) return true;
    }
  }
  return false;
}

/** Letter words of one arm, in order. The arm is one slice; this walk does not rescan the claim. */
function armLetterWords(arm: string): string[] {
  const words: string[] = [];
  let cursor = 0;
  while (cursor < arm.length) {
    if (!letterChar(arm.charCodeAt(cursor))) {
      cursor += 1;
      continue;
    }
    let wordEnd = cursor + 1;
    while (wordEnd < arm.length && letterChar(arm.charCodeAt(wordEnd))) wordEnd += 1;
    words.push(arm.slice(cursor, wordEnd));
    cursor = wordEnd;
  }
  return words;
}

/**
 * True when one negator governs every needed word.
 * A word after the negator is governed until a subordinate or exceptive word.
 * A word before the negator is governed only when the negator also governs a needed word after it,
 * and no subordinate or exceptive word sits between them. A negator after a subordinate word does not count.
 */
function governedContent(words: readonly string[], needed: ReadonlySet<string>): boolean {
  let negatorAt = -1;
  let subordinate = false;
  for (let index = 0; index < words.length; index += 1) {
    if (SUBORDINATE_WORDS.has(words[index])) {
      subordinate = true;
      continue;
    }
    if (subordinate) continue;
    if (opensGovernance(words[index], words[index + 1])) negatorAt = index;
  }
  if (negatorAt < 0) return false;
  const governed = new Set<string>();
  let blocked = false;
  let seenAbsolute = false;
  for (let index = negatorAt + 1; index < words.length; index += 1) {
    const word = words[index];
    const previous = words[index - 1];
    if (!blocked && needed.has(word)) governed.add(word);
    if (blocksGovernance(word, previous)) blocked = true;
    if (ABSOLUTE_PARTICIPLES.has(word)) seenAbsolute = true;
    if (seenAbsolute && SUBJECT_OPENERS.has(word) && !OBJECT_LEADS.has(previous)) blocked = true;
  }
  if (governed.size === 0) return false;
  blocked = false;
  for (let index = 0; index < negatorAt; index += 1) {
    const word = words[index];
    const previous = index > 0 ? words[index - 1] : "";
    if (blocksGovernance(word, previous)) blocked = true;
    if (!blocked && needed.has(word)) governed.add(word);
  }
  return governed.size === needed.size;
}

/**
 * True when the claim states that the condition does not hold.
 * An if, when, where or while arm counts only when a negator governs every content word.
 * An unless arm counts when it holds every content word and no negator.
 * Each arm is sliced once. An empty condition is never unmet.
 */
function claimStatesConditionUnmet(claim: string, words: readonly string[]): boolean {
  if (words.length === 0) return false;
  const needed = new Set(words);
  const openers = ["unless", "while", "where", "when", "if"];
  let index = 0;
  while (index < claim.length) {
    if (!boundaryBefore(claim, index) || !letterChar(claim.charCodeAt(index))) {
      index += 1;
      continue;
    }
    let opener = "";
    for (const candidate of openers) {
      if (wordAt(claim, index, candidate)) {
        opener = candidate;
        break;
      }
    }
    if (!opener) {
      while (index < claim.length && letterChar(claim.charCodeAt(index))) index += 1;
      continue;
    }
    const armStart = index + opener.length;
    let armEnd = armStart;
    while (armEnd < claim.length) {
      const char = claim[armEnd];
      if (char === "," || char === ";" || char === ".") break;
      armEnd += 1;
    }
    const armWordsFound = armLetterWords(claim.slice(armStart, armEnd));
    if (opener === "unless") {
      let negator = false;
      const seen = new Set<string>();
      for (let at = 0; at < armWordsFound.length; at += 1) {
        const item = armWordsFound[at];
        if (opensGovernance(item, armWordsFound[at + 1])) negator = true;
        if (needed.has(item)) seen.add(item);
      }
      if (!negator && seen.size === needed.size) return true;
    } else if (governedContent(armWordsFound, needed)) {
      return true;
    }
    index = armEnd + 1;
  }
  return false;
}

/** How many cited grants name this act. A single grant is the only one the claim can be using. */
function citedPermissionCount(cited: readonly UnitPolarity[], act: string): number {
  let count = 0;
  for (const read of cited) {
    for (const word of read.permissions) if (sameAct(word, act)) count += 1;
  }
  return count;
}

/**
 * Stems of the claim's words. One pass, so a later half-word check does not rescan.
 * onClaimStems counts evaluations for a test. Production does not pass one.
 */
function claimStems(claim: string, onClaimStems?: () => void): Set<string> {
  onClaimStems?.();
  const stems = new Set<string>();
  let index = 0;
  while (index < claim.length) {
    if (!letterChar(claim.charCodeAt(index))) {
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < claim.length && letterChar(claim.charCodeAt(end))) end += 1;
    stems.add(conditionStem(claim.slice(index, end)));
    index = end;
  }
  return stems;
}

/** True when at least half of the words, rounded up, occur in the claim under conditionStem. Fewer than that is an omission. */
function carriesMostWords(words: readonly string[], stems: ReadonlySet<string>): boolean {
  if (words.length === 0) return true;
  let present = 0;
  for (const word of words) if (stems.has(conditionStem(word))) present += 1;
  return present * 2 >= words.length;
}

/** True when the claim cites this cross-reference, ignoring spaces. A longer marker chain does not count. */
function claimCites(claim: string, ref: string): boolean {
  for (let index = 0; index < claim.length; index += 1) {
    if (index > 0 && tokenChar(claim.charCodeAt(index - 1))) continue;
    let cursor = index;
    let matched = 0;
    while (matched < ref.length && cursor < claim.length) {
      if (claim[cursor] === " ") {
        cursor += 1;
        continue;
      }
      if (claim[cursor] !== ref[matched]) break;
      cursor += 1;
      matched += 1;
    }
    if (matched !== ref.length) continue;
    while (cursor < claim.length && claim[cursor] === " ") cursor += 1;
    // A further "(ii)" is a longer chain. A following word, as in "(1)(c) of", is still this citation.
    if (cursor < claim.length && claim[cursor] === "(") continue;
    return true;
  }
  return false;
}

/**
 * True when the claim drops a condition or a proviso attached to this act.
 * A grant's subject is never read. An omission only withholds: it never excuses a ban and never serves.
 * With several grants of the act, the claim adopts a qualified grant only by a condition word none of the
 * others use. The only grant of the act is adopted even when the claim repeats none of its condition.
 * Carrying at least half of the words counts. A paraphrase that keeps the condition is not an omission.
 * Dropping the necessity words, or the words of a later ban, is.
 */
/** True when a cross-reference names another paragraph of this same order, as 178(3) does for 178(1)(c). */
function sameOrderCrossRef(crossRefs: readonly string[], label: string): boolean {
  const number = labelNumber(label);
  return number.length > 0 && crossRefs.some((ref) => ref.startsWith(number));
}

function omitsActQualification(
  cited: readonly UnitPolarity[],
  act: string,
  claim: string,
  orderClaimFor: (label: string) => { text: string; stems: Set<string> },
  onClaimStems?: () => void,
): boolean {
  const sole = citedPermissionCount(cited, act) <= 1;
  for (const read of cited) {
    for (const qual of read.qualifications) {
      if (!sameAct(qual.act, act)) continue;
      if (qual.condition.length === 0 && qual.proviso.length === 0 && qual.crossRefs.length === 0) continue;
      const adopted = sole || qual.anchors.some((word) => phraseOccurs(claim, word)) || qual.crossRefs.some((ref) => claimCites(claim, ref));
      if (!adopted) continue;
      // A same-order cross-reference is scored on every paragraph that cites the order, not only this one.
      // The order claim's stems were taken once, when that claim was built.
      const prepared = sameOrderCrossRef(qual.crossRefs, read.label) ? orderClaimFor(read.label) : undefined;
      const wide = prepared && prepared.text.length > 0 ? prepared.text : claim;
      const citedRef = qual.crossRefs.some((ref) => claimCites(wide, ref));
      const wideStems = prepared && prepared.text.length > 0 ? prepared.stems : undefined;
      const conditionCarried = qual.condition.length === 0
        ? qual.crossRefs.length === 0 || citedRef
        : citedRef || carriesMostWords(qual.condition, wideStems ?? claimStems(claim, onClaimStems));
      if (!conditionCarried) return true;
      if (qual.proviso.length > 0 && !carriesMostWords(qual.proviso, claimStems(claim, onClaimStems))) return true;
    }
  }
  return false;
}

function checkProhibitedAct(
  answerText: string,
  units: readonly LabelledUnit[],
  onClaimStems?: () => void,
): boolean {
  const answer = String(answerText ?? "");
  if (units.length === 0) return false;
  const reads = units.map(unitPolarity);
  if (!reads.some((read) => read.prohibitions.length > 0 || read.qualifications.length > 0)) return false;
  const trie = labelTrie(reads.map((read) => read.label));
  const orderClaims = new Map<string, { text: string; stems: Set<string> }>();
  const orderClaimFor = (label: string): { text: string; stems: Set<string> } => {
    const cached = orderClaims.get(label);
    if (cached !== undefined) return cached;
    const parts: string[] = [];
    for (const paragraph of answerParagraphs(answer)) {
      if (citedIn(paragraph, { citationLabel: label })) parts.push(flat(paragraph));
    }
    const text = parts.join(" ");
    const value = { text, stems: claimStems(text, onClaimStems) };
    orderClaims.set(label, value);
    return value;
  };
  const stamp = new Int32Array(reads.length);
  let generation = 1;
  const ids: number[] = [];
  const citedReads = (text: string): UnitPolarity[] => {
    ids.length = 0;
    generation += 1;
    if (generation >= 0x7fffffff) {
      stamp.fill(0);
      generation = 1;
    }
    citedIds(text, trie, stamp, generation, ids);
    const picked: UnitPolarity[] = [];
    for (const id of ids) picked.push(reads[id]);
    return picked;
  };
  for (const paragraph of answerParagraphs(answer)) {
    const sentences = answerSentences(paragraph);
    const paragraphHits = citedReads(paragraph);
    for (let sentenceIndex = 0; sentenceIndex < sentences.length; sentenceIndex += 1) {
      const sentence = sentences[sentenceIndex];
      const flatSentence = flat(sentence);
      // A grant and its proviso may be split across the neighbouring sentences of this paragraph.
      const qualificationClaim = flat([sentences[sentenceIndex - 1], sentence, sentences[sentenceIndex + 1]].filter((item) => item).join(" "));
      const spans = permissionSpans(flatSentence);
      if (spans.length === 0) continue;
      const sentenceHits = citedReads(sentence);
      const cited = sentenceHits.length > 0 ? sentenceHits : paragraphHits;
      if (cited.length === 0) continue;
      const stops = nextStops(flatSentence);
      const brackets = nextCloseBrackets(flatSentence);
      const sentenceWords = indexedWords(flatSentence);
      const claimWords = new Set<string>();
      for (const item of sentenceWords) claimWords.add(item.word);
      let armEnds: Int32Array | null = null;
      let unlimited: boolean | null = null;
      const armEndsOf = () => (armEnds ??= nextArmEnds(flatSentence));
      const claimUnlimited = () => (unlimited ??= hasUnlimitedMarker(flatSentence));
      const exceptionCarried = new Map<ProhibitionRead, Map<number, boolean>>();
      const conditionUnmet = new Map<string, boolean>();
      const carriesException = (ban: ProhibitionRead, from: number, to: number): boolean => {
        if (ban.limits.length === 0) return false;
        let bySpan = exceptionCarried.get(ban);
        if (!bySpan) {
          bySpan = new Map();
          exceptionCarried.set(ban, bySpan);
        }
        const cached = bySpan.get(from);
        if (cached !== undefined) return cached;
        const value = statesProhibitionException(flatSentence, ban.limits, armEndsOf(), from, to);
        bySpan.set(from, value);
        return value;
      };
      const unmet = (words: readonly string[]): boolean => {
        const key = words.join(" ");
        const cached = conditionUnmet.get(key);
        if (cached !== undefined) return cached;
        const value = claimStatesConditionUnmet(flatSentence, words);
        conditionUnmet.set(key, value);
        return value;
      };
      const seenActs = new Set<string>();
      for (let spanIndex = 0; spanIndex < spans.length; spanIndex += 1) {
        const span = spans[spanIndex];
        const readAct = polarityAct(flatSentence, span.end, stops, brackets);
        if (!readAct || seenActs.has(readAct.word)) continue;
        seenActs.add(readAct.word);
        const act = readAct.word;
        const nextPermission = spanIndex + 1 < spans.length ? spans[spanIndex + 1].start : flatSentence.length;
        // Leave before the first permission belongs to that permission. A later permission does not inherit it.
        const permissionFrom = spanIndex === 0 ? 0 : span.start;
        // A dropped condition or proviso withholds before any grant can excuse a ban.
        // Neighbouring sentences count, so stating the proviso next to the grant is not an omission.
        if (omitsActQualification(cited, act, qualificationClaim, orderClaimFor, onClaimStems)) return true;
        const claimObject = objectAfter(sentenceWords, readAct.to, flatSentence);
        let permitted = false;
        for (const read of cited) {
          if (read.permissions.some((word) => sameAct(word, act))) {
            permitted = true;
            break;
          }
        }
        for (const read of cited) {
          for (const ban of read.prohibitions) {
            if (!sameAct(ban.act, act)) continue;
            // A list item the claim is not about does not apply. An exception arm stays in force unless
            // this permission carries it. A grant excuses only a ban with no such arm. A listed permission
            // excuses a ban only when the claim restates that list. A fronted conditional ban stays in force
            // unless the claim states that its condition is not met. Unlimited time keeps a timing ban.
            // A named subject the claim's object matches is not excused. Anything short of a match leaves the old result.
            if (!listItemApplies(read.prohibitions, ban, claimWords)) continue;
            if (carriesException(ban, permissionFrom, nextPermission)) continue;
            if (objectMatchesSubject(claimObject, ban.subject)) return true;
            if (listedGrantCovers(read.listedGrants, act, sentenceWords, flatSentence, span.start, readAct.to)) continue;
            if (ban.condition) {
              if (permitted && !(ban.timingLimited && claimUnlimited()) && unmet(ban.condition)) continue;
              return true;
            }
            if (permitted && ban.limits.length === 0 && !(ban.timingLimited && claimUnlimited())) continue;
            return true;
          }
        }
      }
    }
  }
  return false;
}

/**
 * True when any sentence, in any section, states a permission to do an act that a unit it cites prohibits,
 * and the claim does not state that prohibition's exception as the condition of the permission.
 * A positive may, can, could, or is or are permitted, allowed, entitled or able to, is a permission claim
 * unless a negator governs it, or it sits in a whether-complement or a negated report.
 * The cited units are the labels in the sentence, or in its paragraph when the sentence cites none.
 * A cited clause prohibits the act on must not, shall not, may not, cannot, can not, can't, mustn't,
 * shan't, may never, must never, shall never, no noun may or shall, is or are not permitted, allowed,
 * entitled or to, or is or are prohibited from. Trigger and scope words never carve the claim out.
 * A cited grant of the same act excuses a ban with no exception arm, including one limited only by a timing or
 * scope word, and by "outside". It does not excuse a ban whose exception arm has content. A bare "without leave"
 * arm is met when this same permission states with leave, with the leave, or by leave. A negated leave, or a
 * leave attached to a different act, does not meet it, and a claim that states the ban without that leave stays
 * withheld. Any other empty arm stays unexcused. A leave form does not by itself carry a further word of the
 * arm, so "by leave" does not carry "by leave of the committee".
 * A lettered list after a ban is one circumstance per item. An item applies when the claim names its leading
 * word, or when the claim names no item in that list. A permission completed by a lettered list of who may
 * act excuses a ban only when the claim restates one listed name and every circumstance word the permission
 * states. That restatement is not a subject match.
 * A fronted conditional ban (if, when, where or while, with or without a comma, then must not, may not,
 * shall not, cannot, or no noun may) is not excused by a grant unless the claim states that the condition
 * is not met. "unless" and "outside" are not that shape, and a bare "If so" has no condition words.
 * A ban that opens its clause with a named subject is not excused by a grant when the claim's object matches
 * that subject. A match only withholds. It never serves a claim, never drops a ban, and never excuses a grant,
 * including a grant whose own subject matches, a ban with no named subject, and a claim whose object does not match.
 * A fronted condition on a grant, and a later ban of the same act and the same actor (or an unstated actor)
 * in that clause, are qualifications. Sibling items of a lettered list are not condition words. The claim is
 * withheld when the sentence and its neighbours in the paragraph omit one. A same-order cross-reference
 * is scored on every paragraph that cites the order. The later ban is not read only
 * from the words "provided that". A ban that names a different actor is not a proviso.
 * A timing or scope ban is kept when the claim says at any time, any time, whenever, always, without restriction,
 * or without limit. Withhold only. No length cap.
 */
export function answerGrantsProhibitedAct(
  answerText: string,
  units: readonly LabelledUnit[],
): boolean {
  return checkProhibitedAct(answerText, units);
}

/** @internal Test-only entry point for tests/claim-stem-memo.test.ts. */
export function answerGrantsProhibitedActForTest(
  answerText: string,
  units: readonly LabelledUnit[],
  onClaimStems: () => void,
): boolean {
  return checkProhibitedAct(answerText, units, onClaimStems);
}

/** Internal code recorded when the bottom line restates a cited restriction and drops a limiter its clause states. */
export const QUAL_DROPPED_CODE = "verify_qual_dropped";
/** A restriction or requirement modal. */
const RESTRICTION_MODAL = /\b(?:may not|must not|shall not|cannot|can not|need not|may only|can only|must|shall)\b/g;
/** A positive may or can: a restriction when a negator governs it (no further such motion may be moved). */
const PLAIN_MAY = /\b(?:may|can)\b(?! not\b)(?! only\b)/g;
/**
 * The closed limiter list: an exception or condition (unless, except, only, if, subject to, with or without leave), a
 * time limit (until, while, within) and a referent word (further, such).
 */
const LIMITERS = ["unless", "except", "only", "until", "while", "within", "if", "subject to", "without leave", "without the leave",
  "with leave", "with the leave", "further", "such"];
/** Words skipped when reading the act after a restriction modal. */
const MODAL_FILLER = new Set(["be", "been", "not", "only", "ever", "again", "then", "thereafter"]);
/** Short words and frame words that do not make two clauses about the same subject. */
const SUBJECT_STOP = new Set(["that", "this", "with", "from", "into", "under", "upon", "once", "when", "where", "which", "while",
  "records", "provides", "states", "said", "such", "further", "there", "their", "them", "they", "have", "been", "being", "having",
  "after", "before", "unless", "except", "only", "until", "within", "subject"]);

type Restriction = { act: string; subject: Set<string>; sentence: string };

const limiterPattern = (limiter: string) => new RegExp(`(?:^|[^a-z])${limiter.replace(/ /g, "\\s+")}(?![a-z])`);
function hasLimiter(text: string, limiter: string): boolean {
  return limiterPattern(limiter).test(text);
}
/** Referent limiters: kept only by the word itself. */
const REFERENT_LIMITERS = new Set(["further", "such"]);

/**
 * True when the answer sentence carries the limiter: the limiter word itself, or, for an exception, condition or time
 * limit, a content word of its arm (the text after it up to the next comma, semicolon or stop) that the clause does not
 * already state before the limiter; an arm with no such word counts as carried. "who has been ordered to
 * withdraw" carries "if he has been ordered to withdraw", and "during a division" carries "while a division is held".
 */
function carriesLimiter(said: string, source: string, limiter: string): boolean {
  if (hasLimiter(said, limiter)) return true;
  if (REFERENT_LIMITERS.has(limiter)) return false;
  const found = limiterPattern(limiter).exec(source);
  if (!found) return true;
  // Arm words the clause already states before the limiter (its subject or act) are not evidence the arm is carried.
  const before = subjectWords(source.slice(0, found.index));
  const arm = [...subjectWords(source.slice(found.index + found[0].length).split(/[,;.]/)[0])].filter((word) => !before.has(word));
  if (arm.length === 0) return true;
  const words = subjectWords(said);
  return arm.some((word) => words.has(word));
}

function subjectWords(text: string): Set<string> {
  return new Set(text.split(/[^a-z]+/).filter((word) => word.length >= 4 && !SUBJECT_STOP.has(word) && !NOT_ACT.has(word)
    && !PASSIVE.has(word) && !AUXILIARIES.has(word)));
}

/** The restrictions a flat sentence states: a restriction modal, or a positive modal a negator governs with no grant. */
function restrictionsOf(sentence: string): Restriction[] {
  const found: Restriction[] = [];
  const add = (at: number, end: number) => {
    const act = sentence.slice(end).split(/[^a-z\u0027-]+/).filter((word) => word.length > 0).find((word) => !MODAL_FILLER.has(word));
    if (act === undefined || !isWord(act) || NOT_ACT.has(act) || PASSIVE.has(act)) return;
    found.push({ act, subject: subjectWords(sentence.slice(0, at)), sentence });
  };
  for (const match of sentence.matchAll(RESTRICTION_MODAL)) add(match.index ?? 0, (match.index ?? 0) + match[0].length);
  for (const match of sentence.matchAll(PLAIN_MAY)) {
    const at = match.index ?? 0;
    const end = at + match[0].length;
    if (negatedBefore(sentence, at) && governedGrant(sentence, end, []) === null) add(at, end);
  }
  return found;
}

const flatSentences = (text: string) => String(text ?? "").split(/(?<=[.;])\s+|\n+/).map((sentence) => flat(sentence.replace(/\[[^\]]*\]/g, " ")))
  .filter((sentence) => sentence.length > 0);

/**
 * True when a bottom-line sentence restates a restriction or requirement of a cited clause (the same act after the
 * modal, and a subject word in common before it) and the cited sentence, its lead-in included, states a limiter from
 * the closed list (LIMITERS) that the answer sentence does not carry (carriesLimiter). Cited units only; withhold only. Not a general
 * qualifier check: a limiter outside the list, or a restatement with another act, is not read.
 */
export function limiterDropped(answerText: string, units: readonly LabelledUnit[]): boolean {
  const answer = String(answerText ?? "");
  const cited = units.filter((unit) => citedIn(answer, unit)).flatMap((unit) => flatSentences(String(unit.sectionContent ?? "")))
    .flatMap(restrictionsOf);
  if (cited.length === 0) return false;
  for (const said of flatSentences(bottomLineText(answer)).flatMap(restrictionsOf)) {
    for (const source of cited) {
      if (!sameAct(said.act, source.act) || ![...said.subject].some((word) => source.subject.has(word))) continue;
      if (LIMITERS.some((limiter) => hasLimiter(source.sentence, limiter) && !carriesLimiter(said.sentence, source.sentence, limiter))) return true;
    }
  }
  return false;
}

/** Internal code recorded when an answer fails a pack check with one of the units that share a cited label. */
export const LABEL_AMBIGUOUS_CODE = "verify_label_ambiguous";

/**
 * The packs to check again when two or more units share one citation label with different bodies: for each such label,
 * one pack per unit, holding that unit and none of the others under the label. Empty when no label is shared.
 */
export function sameLabelVariants<T extends LabelledUnit>(units: readonly T[]): T[][] {
  const variants: T[][] = [];
  const labels = [...new Set(units.map((unit) => String(unit.citationLabel ?? "").trim()))].filter((label) => label.length > 0);
  for (const label of labels) {
    const group = units.filter((unit) => String(unit.citationLabel ?? "").trim() === label);
    if (new Set(group.map((unit) => String(unit.sectionContent ?? ""))).size < 2) continue;
    for (const kept of group) variants.push(units.filter((unit) => String(unit.citationLabel ?? "").trim() !== label || unit === kept));
  }
  return variants;
}
