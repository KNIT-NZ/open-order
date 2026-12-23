import { sameAct } from "@/lib/ai/act-actor";
import { parseQuestionAct } from "@/lib/ai/question-act";
import { CLOSED_CLASS, CONJUNCTIONS, OF, PREPOSITIONS } from "@/lib/closed-class.js";
import { quoteAttestsActAndObject, suffixStem } from "@/lib/procedural-mechanisms";

/**
 * Default off. Active only when the variable is exactly "1".
 * A unit governs the asked act when its own grant or operative statement is that act.
 * The grant may be a permission or a prohibition, active or passive, and it may use the
 * other word already fixed for that act. Sharing the object is not enough. A mention is not a grant.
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

/** True when the planner or the question names an act for the selector to judge. */
export function askedActPresent(planner: PlannerActRecord, question: string): boolean {
  return Boolean(planner.verb || planner.action || planner.object || parseQuestionAct(question).act);
}

function askedVerb(planner: PlannerActRecord, question: string): string | null {
  return contentWords(planner.verb || "")[0]
    ?? contentWords(planner.action || "")[0]
    ?? contentWords(parseQuestionAct(question).act)[0]
    ?? null;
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

/**
 * Fixed names of the same act. Adjourn names suspend; pull names withdraw.
 * No further spelling is added.
 */
const SAME_ACT: ReadonlyArray<readonly [string, string]> = [
  ["suspend", "adjourn"],
  ["withdraw", "pull"],
];

function sameActVerb(left: string, right: string): boolean {
  if (sameWord(left, right)) return true;
  return SAME_ACT.some(([one, other]) =>
    (sameWord(left, one) && sameWord(right, other)) || (sameWord(left, other) && sameWord(right, one)));
}

const SKIP_BEFORE_VERB = new Set(["also", "only", "then", "still"]);
const BE = new Set(["be", "been", "being"]);
const NEGATED = new Set(["not", "never"]);
/** Stops the grant object. "of" stays inside "notice of motion". */
const OBJECT_STOP = new Set([...PREPOSITIONS, ...CONJUNCTIONS].filter((word) => word !== OF));

function wordsOf(text: string): string[] {
  return text.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 0);
}

function objectWords(tokens: string[]): string[] {
  const out: string[] = [];
  for (const word of tokens) {
    if (word === OF) continue;
    if (OBJECT_STOP.has(word)) break;
    if (CLOSED_CLASS.has(word)) continue;
    if (word.length >= 3) out.push(word);
  }
  return out;
}

function subjectWords(before: string): string[] {
  const tail = before.split(/[,;]/).pop() ?? before;
  return objectWords(wordsOf(tail));
}

type Grant = { verb: string; objects: string[] };

/** Permission or prohibition, active or passive. A that/who mention is not a grant. */
function grants(sentence: string): Grant[] {
  const text = sentence.toLowerCase()
    .replace(/\bmayn['’]?t\b/g, "may not")
    .replace(/\bcannot\b/g, "can not")
    .replace(/\bcan['’]t\b/g, "can not");
  const found: Grant[] = [];
  for (const match of text.matchAll(/\b(?:may|must|shall|can)\b/g)) {
    const at = match.index ?? 0;
    const before = text.slice(0, at);
    const after = wordsOf(text.slice(at + match[0].length));
    let index = 0;
    while (index < after.length && SKIP_BEFORE_VERB.has(after[index] ?? "")) index += 1;
    if (NEGATED.has(after[index] ?? "")) index += 1;
    if (BE.has(after[index] ?? "")) {
      const participle = after[index + 1];
      if (!participle || CLOSED_CLASS.has(participle)) continue;
      // "may be adjourned" keeps the subject. "may be granted leave" also keeps the words after the participle.
      found.push({ verb: participle, objects: [...subjectWords(before), ...objectWords(after.slice(index + 2))] });
      continue;
    }
    const verb = after[index];
    if (!verb || CLOSED_CLASS.has(verb)) continue;
    found.push({ verb, objects: objectWords(after.slice(index + 1)) });
  }
  return found;
}

function covers(granted: string[], objects: string[]): boolean {
  return objects.some((object) => granted.some((word) => sameWord(word, object)));
}

function operativeStatement(sentence: string, verb: string, objects: string[]): boolean {
  const main = sentence.replace(/\b(?:who|which|that)\b[^,.;]*/gi, " ");
  const words = contentWords(main);
  return words.some((word) => sameWord(word, verb)) && covers(words, objects);
}

function sentenceGoverns(sentence: string, verb: string, objects: string[]): boolean {
  return grants(sentence).some((grant) => sameActVerb(grant.verb, verb) && covers(grant.objects, objects));
}

/**
 * True when a modal grant in the unit is the asked act.
 * A permission, a prohibition, and a passive grant stay, including the other word fixed
 * for that act. A grant of a different act does not, even on the same object.
 * A report, a later mention, and a sentence with no modal do not.
 */
export function unitGovernsAskedAct(unitText: string, planner: PlannerActRecord, question: string): boolean {
  const verb = askedVerb(planner, question);
  const objects = askedObjects(planner, question);
  if (!verb || objects.length === 0) return false;
  return String(unitText ?? "").split(/[.;\n]+/).some((sentence) => sentenceGoverns(sentence, verb, objects));
}

function plannerVerb(planner: PlannerActRecord): string | null {
  return contentWords(planner.verb || "")[0] ?? contentWords(planner.action || "")[0] ?? null;
}

function plannerObjects(planner: PlannerActRecord): string[] {
  const source = planner.object
    ? planner.object
    : (planner.action ?? "").split(/\s+/).slice(1).join(" ");
  return [...new Set(contentWords(source))];
}

/**
 * Selector-on keep. The unit governs the asked act, or its own operative clause
 * states the planner verb and object. A different act, a report, and a later mention do not.
 */
export function selectedUnitStays(unitText: string, planner: PlannerActRecord, question: string): boolean {
  if (!askedActPresent(planner, question)) return true;
  if (unitGovernsAskedAct(unitText, planner, question)) return true;
  const verb = plannerVerb(planner);
  const objects = plannerObjects(planner);
  if (!verb || objects.length === 0) return false;
  if (!quoteAttestsActAndObject(unitText, planner.action ?? "", verb, planner.object || objects[0] || "")) return false;
  return String(unitText ?? "").split(/[.;\n]+/).some((sentence) => operativeStatement(sentence, verb, objects));
}
