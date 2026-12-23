import { parseQuestionAct } from "@/lib/ai/question-act";
import { askedActId, provisionsFor, provisionGovernsAskedAct, type ProvisionCarrier } from "@/lib/ai/act-identity";
import { quoteAttestsActAndObject } from "@/lib/procedural-mechanisms";

/**
 * Default off. Active only when the variable is exactly "1".
 * With the selector on, a unit stays when one of its own operative provisions
 * carries the asked act identity. A different act identity is cleared.
 * A unit with no stored identity is not recovered from its wording.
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

/** True when the planner or the question names an act for the selector to judge. */
export function askedActPresent(planner: PlannerActRecord, question: string): boolean {
  return Boolean(planner.verb || planner.action || planner.object || parseQuestionAct(question).act);
}

function carrier(unit: ProvisionCarrier | string | null | undefined): ProvisionCarrier {
  return unit && typeof unit === "object" ? unit : {};
}

/**
 * True when a stored operative provision on the unit has the asked act identity.
 * Wording is not consulted. A prohibition of that act carries the same identity and stays.
 */
export function unitGovernsAskedAct(
  unit: ProvisionCarrier | string | null | undefined,
  planner: PlannerActRecord,
  question: string,
): boolean {
  return provisionGovernsAskedAct(carrier(unit), planner, question);
}

/**
 * Selector-on keep. A stored identity decides when the unit has one.
 * A unit with no stored identity is not cleared when the selector-off act check keeps it,
 * and it is not recovered by that check either: recovery uses unitGovernsAskedAct.
 */
export function selectedUnitStays(
  unit: ProvisionCarrier | string | null | undefined,
  planner: PlannerActRecord,
  question: string,
): boolean {
  if (!askedActPresent(planner, question)) return true;
  const source = carrier(unit);
  const rows = provisionsFor(source);
  const id = askedActId(planner, question);
  if (rows.length > 0 && id) return rows.some((item) => item.act_id === id);
  return quoteAttestsActAndObject(
    "sectionContent" in source ? String(source.sectionContent ?? "") : "",
    planner.action ?? "",
    planner.verb ?? "",
    planner.object ?? "",
  );
}
