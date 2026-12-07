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
