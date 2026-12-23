import { CLOSED_CLASS } from "@/lib/closed-class.js";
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
  sectionContent?: string | null;
  operativeProvisions?: readonly { act_id: string; deontic: string }[] | null;
};

const STORED = provisions as Record<string, OperativeProvision[]>;

/** Provisions that carry a stored act identity. Each section is counted once. */
export function storedProvisionCount(): number {
  let count = 0;
  for (const [key, rows] of Object.entries(STORED)) {
    if (!key.startsWith("so-") && !key.startsWith("appendix-") && !key.startsWith("sr-")) continue;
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

/** Verbs whose infinitive ends in e, so the past drops that e. */
const E_FINAL = new Set([
  "move", "name", "state", "note", "close", "use", "require", "notice", "revoke", "include",
  "provide", "decide", "vote", "divide", "continue", "determine", "propose", "oppose",
  "prescribe", "approve",
]);

/** One identity for adjourn and suspend. They are one act. */
const CANONICAL_VERB: ReadonlyMap<string, string> = new Map([
  ["adjourn", "suspend"],
]);

/** Lemma of one verb. Apostrophes are not part of the identity. */
export function verbLemma(word: string): string {
  let value = word.toLowerCase().replace(/[^a-z]/g, "");
  if (value.endsWith("ies") && value.length > 4) value = `${value.slice(0, -3)}y`;
  else if (value.endsWith("ied") && value.length > 4) value = `${value.slice(0, -3)}y`;
  else if (value.endsWith("ing") && value.length > 5) value = value.slice(0, -3);
  else if (value.endsWith("ed") && value.length > 4) value = value.slice(0, -2);
  else if (value.endsWith("es") && value.length > 4) value = value.slice(0, -2);
  else if (value.endsWith("s") && value.length > 4 && !value.endsWith("ss")) value = value.slice(0, -1);
  if (E_FINAL.has(`${value}e`)) value = `${value}e`;
  return CANONICAL_VERB.get(value) ?? value;
}

function objectHead(word: string): string {
  const plain = word.toLowerCase().replace(/[^a-z]/g, "");
  return plain.endsWith("s") && plain.length > 4 && !plain.endsWith("ss") ? plain.slice(0, -1) : plain;
}

/** Head of an object phrase: the last content word, so "suspension motion" is motion. */
export function objectPhraseHead(tokens: readonly string[]): string | null {
  let head: string | null = null;
  for (const word of tokens) {
    const plain = word.toLowerCase().replace(/[^a-z]/g, "");
    if (plain.length < 3 || CLOSED_CLASS.has(plain)) continue;
    head = objectHead(plain);
  }
  return head;
}

/** Identity of one act. Adjourn and suspend share it. The spelling of the provision is not the identity. */
export function actIdFor(verb: string, object: string): string | null {
  const stem = verbLemma(verb);
  const head = objectHead(object);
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
  for (const key of [unit.sectionKey, unit.sectionId]) {
    if (!key) continue;
    const found = STORED[key];
    if (found) return found;
  }
  if (!unit.sectionId && !unit.sectionKey && unit.citationLabel) return STORED[unit.citationLabel] ?? [];
  return [];
}

/** True when one of the unit's own operative provisions has the asked act identity. */
export function provisionGovernsAskedAct(unit: ProvisionCarrier, planner: AskedAct, question: string): boolean {
  const id = askedActId(planner, question);
  if (!id) return false;
  return provisionsFor(unit).some((item) => item.act_id === id);
}
