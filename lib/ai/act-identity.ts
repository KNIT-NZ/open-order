import { CLOSED_CLASS } from "@/lib/closed-class.js";
import { suffixStem } from "@/lib/procedural-mechanisms";
import { parseQuestionAct } from "@/lib/ai/question-act";
import provisions from "@/lib/ai/operative-provision-data.json";

type AskedAct = { verb?: string | null; action?: string | null; object?: string | null };

/**
 * Stored identity of one operative provision. The selector compares these
 * values. It does not read the provision text and it does not consult a synonym list.
 */
export type Deontic = "must" | "must_not" | "may" | "may_not" | "nothing_requires" | "is" | "is_not";

export type OperativeProvision = {
  act_id: string;
  deontic: Deontic;
};

export type ProvisionCarrier = {
  sectionId?: string;
  sectionKey?: string;
  citationLabel?: string;
  operativeProvisions?: readonly { act_id: string; deontic: string }[] | null;
};

const STORED = provisions as Record<string, OperativeProvision[]>;

/** Provisions that carry a stored act identity. Each section is counted once. */
export function storedProvisionCount(): number {
  let count = 0;
  for (const [key, rows] of Object.entries(STORED)) {
    if (!key.startsWith("so-") && !key.startsWith("appendix-")) continue;
    count += rows.length;
  }
  return count;
}

function contentWord(text: string): string | null {
  for (const word of String(text ?? "").toLowerCase().split(/[^a-z]+/)) {
    if (word.length >= 3 && !CLOSED_CLASS.has(word)) return word;
  }
  return null;
}

function objectHead(word: string): string {
  return word.endsWith("s") && word.length > 4 && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

/** Identity of one act, from the verb and object already chosen for it. */
export function actIdFor(verb: string, object: string): string | null {
  const stem = suffixStem(verb);
  const head = objectHead(object.toLowerCase());
  if (!stem || stem.length < 3 || CLOSED_CLASS.has(stem)) return null;
  if (head.length < 3 || CLOSED_CLASS.has(head)) return null;
  return `act:${stem}:${head}`;
}

/** The asked act, resolved from the planner and, failing that, from the question. */
export function askedActId(planner: AskedAct, question: string): string | null {
  const asked = parseQuestionAct(question);
  const verb = contentWord(planner.verb || "") ?? contentWord(planner.action || "") ?? contentWord(asked.act);
  const object = contentWord(planner.object || "")
    ?? contentWord((planner.action ?? "").split(/\s+/).slice(1).join(" "))
    ?? contentWord(asked.object);
  if (!verb || !object) return null;
  return actIdFor(verb, object);
}

export function provisionsFor(unit: ProvisionCarrier): readonly { act_id: string; deontic: string }[] {
  if (unit.operativeProvisions && unit.operativeProvisions.length > 0) return unit.operativeProvisions;
  for (const key of [unit.sectionKey, unit.sectionId, unit.citationLabel]) {
    if (!key) continue;
    const found = STORED[key];
    if (found) return found;
  }
  return [];
}

/** True when one of the unit's own operative provisions has the asked act identity. */
export function provisionGovernsAskedAct(unit: ProvisionCarrier, planner: AskedAct, question: string): boolean {
  const id = askedActId(planner, question);
  if (!id) return false;
  return provisionsFor(unit).some((item) => item.act_id === id);
}
