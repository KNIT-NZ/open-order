import { sameAct } from "@/lib/ai/act-actor";
import { citeTargetStem } from "@/lib/ai/cite-target";
import { parseQuestionAct } from "@/lib/ai/question-act";
import { CLOSED_CLASS } from "@/lib/closed-class.js";
import { suffixStem } from "@/lib/procedural-mechanisms";

/**
 * Default off. Active only when the variable is exactly "1".
 * The decision reads the unit's own words against the planner act and the act the question asks.
 * A word matches by the existing same-act root (one inflection or act-noun suffix) or the same
 * suffix stem. It does not use a synonym list.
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

function askedWords(planner: PlannerActRecord, question: string): { verbs: string[]; objects: string[] } {
  const verbs: string[] = [];
  const objects: string[] = [];
  const addVerb = (value: string | null) => {
    const [first] = contentWords(value ?? "");
    if (first) verbs.push(first);
  };
  const addObjects = (value: string | null) => {
    for (const word of contentWords(value ?? "")) objects.push(word);
  };
  if (planner.verb) addVerb(planner.verb);
  else addVerb(planner.action);
  if (planner.object) addObjects(planner.object);
  else if (planner.action) {
    for (const word of contentWords(planner.action).slice(1)) objects.push(word);
  }
  const asked = parseQuestionAct(question);
  if (asked.act) {
    addVerb(asked.act);
    addObjects(asked.object);
  }
  return { verbs: [...new Set(verbs)], objects: [...new Set(objects)] };
}

const AUX_AFTER_MODAL = new Set(["be", "been", "being", "not", "never", "also", "only", "then", "still"]);

/** The content verb of a may, must, shall or can grant, skipping a copula or a negator. */
function grantVerb(sentence: string): string | null {
  const lower = sentence.toLowerCase();
  const match = /\b(?:may|must|shall|can)\b/.exec(lower);
  if (!match) return null;
  const after = lower.slice(match.index + match[0].length).split(/[^a-z]+/).filter((word) => word.length > 0);
  for (const word of after) {
    if (AUX_AFTER_MODAL.has(word)) continue;
    return word;
  }
  return null;
}

function sentenceGoverns(sentence: string, verbs: string[], objects: string[]): boolean {
  const tokens = contentWords(sentence);
  const verbOk = verbs.some((verb) => tokens.some((word) => sameWord(word, verb)));
  const objectOk = objects.some((object) => tokens.some((word) => sameWord(word, object)));
  if (!verbOk || !objectOk) return false;
  const granted = grantVerb(sentence);
  if (!granted) return true;
  return verbs.some((verb) => sameWord(granted, verb));
}

/**
 * True when the unit's own text governs the asked act.
 * The act may be stated with another form of the same word, or in the question's own words
 * when those differ from the planner's verb and object.
 * A grant of a different verb does not govern the asked act.
 */
export function unitGovernsAskedAct(unitText: string, planner: PlannerActRecord, question: string): boolean {
  const asked = askedWords(planner, question);
  if (asked.verbs.length === 0 || asked.objects.length === 0) return false;
  return String(unitText ?? "").split(/[.;\n]+/).some((sentence) => sentenceGoverns(sentence, asked.verbs, asked.objects));
}

/**
 * True when the unit governs the asked act in a form the cite-target stem check does not already accept.
 * A unit that only repeats the asked verb stem, without conferring it, stays cleared by that rule.
 */
export function unitGovernsInOtherWords(unitText: string, planner: PlannerActRecord, question: string): boolean {
  if (!unitGovernsAskedAct(unitText, planner, question)) return false;
  const asked = askedWords(planner, question);
  return contentWords(unitText).some((word) =>
    asked.verbs.some((verb) => sameWord(word, verb) && citeTargetStem(word) !== citeTargetStem(verb)));
}
