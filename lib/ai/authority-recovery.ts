import { sameAct } from "@/lib/ai/act-actor";
import { parseQuestionAct } from "@/lib/ai/question-act";
import { CLOSED_CLASS, CONJUNCTIONS, OF, PREPOSITIONS } from "@/lib/closed-class.js";
import { quoteAttestsActAndObject, suffixStem } from "@/lib/procedural-mechanisms";

/**
 * Default off. Active only when the variable is exactly "1".
 * A unit governs the asked act when its own text has a positive modal grant whose object is the
 * asked object. The grant verb may be other words than the planner verb. A negated grant and a
 * sentence that only mentions the act do not govern. This is not a spelling list of synonyms.
 */
export const AUTHORITY_RECOVERY_ENV = "OPEN_ORDER_AUTHORITY_RECOVERY";

export type PlannerActRecord = {
  action: string | null;
  verb: string | null;
  object: string | null;
};

export function authorityRecoveryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[AUTHORITY_RECOVERY_ENV] === "1";
}

function textOrNull(value: string | undefined): string | null {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : null;
}

/** Planner act, verb and object for an offline replay. Empty fields stay null. */
export function plannerActRecord(situation: { action?: string; verb?: string; object?: string } | null | undefined): PlannerActRecord {
  return {
    action: textOrNull(situation?.action),
    verb: textOrNull(situation?.verb),
    object: textOrNull(situation?.object),
  };
}

function contentWords(text: string): string[] {
  return String(text ?? "").toLowerCase().split(/[^a-z]+/)
    .filter((word) => word.length >= 3 && !CLOSED_CLASS.has(word));
}

function sameWord(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (left === right || sameAct(left, right)) return true;
  const a = suffixStem(left);
  const b = suffixStem(right);
  return a.length >= 3 && a === b;
}

function askedObjects(planner: PlannerActRecord, question: string): string[] {
  const asked = parseQuestionAct(question);
  const source = asked.object
    ? asked.object
    : planner.object
      ? planner.object
      : (planner.action ?? "").split(/\s+/).slice(1).join(" ");
  return [...new Set(contentWords(source))];
}

const SKIP_BEFORE_VERB = new Set(["be", "been", "being", "also", "only", "then", "still"]);
const NEGATED = new Set(["not", "never"]);
/** Stops the grant object. "of" stays inside "notice of motion". */
const OBJECT_STOP = new Set([...PREPOSITIONS, ...CONJUNCTIONS].filter((word) => word !== OF));

/**
 * Object words of one positive modal grant. Null when the sentence has no such grant:
 * no modal, or the modal is negated. The verb itself is not required to be the planner verb.
 */
function positiveGrantObject(sentence: string): string[] | null {
  const lower = sentence.toLowerCase();
  const match = /\b(?:may|must|shall|can)\b/.exec(lower);
  if (!match) return null;
  const after = lower.slice(match.index + match[0].length).split(/[^a-z]+/).filter((word) => word.length > 0);
  let index = 0;
  while (index < after.length && SKIP_BEFORE_VERB.has(after[index] ?? "")) index += 1;
  if (NEGATED.has(after[index] ?? "")) return null;
  if (index >= after.length) return null;
  const objectWords: string[] = [];
  for (const word of after.slice(index + 1)) {
    if (word === OF) continue;
    if (OBJECT_STOP.has(word) || (CLOSED_CLASS.has(word) && word !== OF)) {
      if (OBJECT_STOP.has(word)) break;
      continue;
    }
    if (word.length >= 3) objectWords.push(word);
  }
  return objectWords;
}

function sentenceGoverns(sentence: string, objects: string[]): boolean {
  const granted = positiveGrantObject(sentence);
  if (!granted || granted.length === 0) return false;
  return objects.some((object) => granted.some((word) => sameWord(word, object)));
}

/**
 * True when the unit's own text governs the asked act.
 * A positive modal grant whose object is the asked object governs it, including when the
 * grant uses other words for the act. A negated grant does not. A sentence that only
 * mentions the act does not.
 */
export function unitGovernsAskedAct(unitText: string, planner: PlannerActRecord, question: string): boolean {
  const objects = askedObjects(planner, question);
  if (objects.length === 0) return false;
  return String(unitText ?? "").split(/[.;\n]+/).some((sentence) => sentenceGoverns(sentence, objects));
}

function negatedAskedGrant(unitText: string, objects: string[]): boolean {
  return String(unitText ?? "").split(/[.;\n]+/).some((sentence) => {
    const lower = sentence.toLowerCase();
    const match = /\b(?:may|must|shall|can)\s+(?:not|never)\b/.exec(lower);
    if (!match) return false;
    const after = lower.slice(match.index + match[0].length).split(/[^a-z]+/).filter((word) => word.length > 0);
    const objectWords: string[] = [];
    for (const word of after.slice(1)) {
      if (word === OF) continue;
      if (OBJECT_STOP.has(word)) break;
      if (CLOSED_CLASS.has(word)) continue;
      if (word.length >= 3) objectWords.push(word);
    }
    return objects.some((object) => objectWords.some((word) => sameWord(word, object)));
  });
}

/** The asked verb survives only inside a who/which/that clause, not as the sentence's own act. */
function mereMention(unitText: string, planner: PlannerActRecord, question: string): boolean {
  const verbs = contentWords(planner.verb || planner.action || parseQuestionAct(question).act);
  const verb = verbs[0];
  if (!verb) return false;
  return String(unitText ?? "").split(/[.;\n]+/).some((sentence) => {
    if (!contentWords(sentence).some((word) => sameWord(word, verb))) return false;
    if (positiveGrantObject(sentence)) return false;
    const stripped = sentence.replace(/\b(?:who|which|that)\s+(?:\S+\s+){0,6}/gi, " ");
    return !contentWords(stripped).some((word) => sameWord(word, verb));
  });
}

/**
 * Selector-on keep. A positive grant of the asked object stays, including in other words.
 * The existing word check still keeps an operative statement. A negated grant and a mere mention do not.
 */
export function selectedUnitStays(unitText: string, planner: PlannerActRecord, question: string): boolean {
  if (unitGovernsAskedAct(unitText, planner, question)) return true;
  const lexical = quoteAttestsActAndObject(unitText, planner.action ?? undefined, planner.verb ?? undefined, planner.object ?? undefined);
  if (!lexical) return false;
  const objects = askedObjects(planner, question);
  if (negatedAskedGrant(unitText, objects) || mereMention(unitText, planner, question)) return false;
  return true;
}
