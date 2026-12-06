/**
 * Ruling guard for actor-power questions.
 *
 * A Speakers ruling regulates how a power is used; the power itself is conferred by another unit
 * (a Standing Order). Served alone, a regulating ruling would read as authority for the power, so a
 * ruling cited without its conferring unit is not governing and the item is withheld (fail closed).
 *
 * Withhold only. The guard never adds, swaps or reorders a unit and never turns a non-serve into a
 * serve. Its outcome is a code; it holds no question, answer or source text.
 */
import {
  RULING_WITHOUT_CONFERRING,
  type CiteTargetStop,
  citeTargetCountRulingWithheld,
  citeTargetFailClosed,
  hasConferringNonRuling,
  isRulingUnit,
  parseActorPowerQuestion,
  type CiteTargetMonitor,
  type CiteTargetUnit,
} from "@/lib/ai/cite-target";

export type RulingGuardOutcome =
  | "not_actor_power"
  | "not_served"
  | "no_ruling"
  | "ruling_with_conferring"
  | "withheld_ruling_without_conferring";

/** Which serve path the final list came from. */
export type AuthorityGuardPath = "cite_target" | "recovery" | "qualification_only" | "none";

/**
 * The authority-guard outcome on the debug record of every row: codes only, never question,
 * answer or source text and never a unit label. not_reached marks a row that ended before the guard.
 */
export type AuthorityGuardTrace = {
  outcome: RulingGuardOutcome | "not_reached";
  path: AuthorityGuardPath;
  stop: CiteTargetStop | null;
};

export const AUTHORITY_GUARD_NOT_REACHED: AuthorityGuardTrace = Object.freeze({ outcome: "not_reached", path: "none", stop: null });

/**
 * The record for a row. A withhold by the cite-target rule for the same reason leaves the guard an
 * empty list; the record names the withhold rather than an empty serve.
 */
export function authorityGuardRecord(input: {
  outcome: RulingGuardOutcome;
  path: AuthorityGuardPath;
  stop: CiteTargetStop | null | undefined;
}): AuthorityGuardTrace {
  const stop = input.stop ?? null;
  const outcome = input.outcome === "not_served" && stop === "stop8_ruling_without_conferring"
    ? "withheld_ruling_without_conferring"
    : input.outcome;
  return { outcome, path: input.path, stop };
}

export type RulingGuardResult<T extends CiteTargetUnit> = {
  outcome: RulingGuardOutcome;
  withheld: boolean;
  reason: typeof RULING_WITHOUT_CONFERRING | null;
  authorities: T[];
};

/**
 * Judges a final serve set. On an actor-power question a set that holds a ruling must also hold a
 * unit, not a ruling, whose own text confers the asked act; otherwise the whole item is withheld.
 * When a cite-target monitor is given, a withhold fails it closed with the ruling STOP code.
 */
export function rulingConferringGuard<T extends CiteTargetUnit>(input: {
  question: string;
  served: readonly T[];
  monitor?: CiteTargetMonitor | null;
}): RulingGuardResult<T> {
  const served = [...input.served];
  const act = parseActorPowerQuestion(input.question);
  const pass = (outcome: RulingGuardOutcome): RulingGuardResult<T> => ({ outcome, withheld: false, reason: null, authorities: served });
  if (!act) return pass("not_actor_power");
  if (served.length === 0) return pass("not_served");
  if (!served.some(isRulingUnit)) return pass("no_ruling");
  if (hasConferringNonRuling(served, act)) return pass("ruling_with_conferring");
  if (input.monitor) {
    citeTargetFailClosed(input.monitor, "stop8_ruling_without_conferring");
    citeTargetCountRulingWithheld(input.monitor, served);
  }
  return { outcome: "withheld_ruling_without_conferring", withheld: true, reason: RULING_WITHOUT_CONFERRING, authorities: [] };
}
