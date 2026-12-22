import { citationKeys } from "@/lib/ai/hybrid-retrieval";
import { quoteAttestsActAndObject } from "@/lib/procedural-mechanisms";

export type GoverningAuthorityUnit = {
  documentCorpus?: string | null;
  citationLabel?: string | null;
  sectionContent?: string | null;
};

export type GoverningAuthorityGuardInput = {
  nominationCount: number;
  evidenceRecovery: boolean;
  actAttestationUnconfirmed: boolean;
  authorities: readonly GoverningAuthorityUnit[];
  action?: string | null;
  verb?: string | null;
  object?: string | null;
  /**
   * Null when source.verify did not run. Otherwise the number of assessments
   * whose governsDirectly flag is true.
   */
  governsDirectlyCount: number | null;
};

const STANDING_ORDER_KEY = /^SO /;

/** Counts source.verify assessments that say the candidate governs directly. */
export function countDirectGovernAdmissions(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  const assessments = (value as { assessments?: unknown }).assessments;
  if (!Array.isArray(assessments)) return 0;
  let count = 0;
  for (const item of assessments) {
    if (item && typeof item === "object" && (item as { governsDirectly?: unknown }).governsDirectly === true) {
      count += 1;
    }
  }
  return count;
}

function standingOrderKeys(text: string): string[] {
  return citationKeys(text).filter((key) => STANDING_ORDER_KEY.test(key));
}

function positivelyAttests(unit: GoverningAuthorityUnit, input: GoverningAuthorityGuardInput): boolean {
  return quoteAttestsActAndObject(
    String(unit.sectionContent ?? ""),
    input.action || undefined,
    input.verb || undefined,
    input.object || undefined,
  );
}

/**
 * True only when a pack that would otherwise be drafted should be withheld.
 * Nominated and recovered packs are left alone. An empty pack is already withheld.
 *
 * The act-attestation facet withholds even when a survivor has passed the act-and-object
 * check. On the explain-rule path that check is what let the unit remain, so a passing
 * survivor is not confirmation that the unit governs. Without this, the facet only caps
 * the answer at partial.
 *
 * A speakers' rulings pack that cites a standing order absent from the pack is withheld.
 * source.verify with no direct governing assessment withholds when no survivor attests the act.
 */
export function withholdForUnverifiedGoverningAuthority(input: GoverningAuthorityGuardInput): boolean {
  if (input.nominationCount !== 0 || input.evidenceRecovery) return false;
  if (input.authorities.length === 0) return false;
  if (input.actAttestationUnconfirmed) return true;

  const present = new Set<string>();
  let standingOrders = 0;
  for (const unit of input.authorities) {
    if (unit.documentCorpus === "standing_orders") standingOrders += 1;
    for (const key of standingOrderKeys(String(unit.citationLabel ?? ""))) present.add(key);
  }
  if (standingOrders === 0) {
    const citesAbsentOrder = input.authorities.some((unit) =>
      standingOrderKeys(String(unit.sectionContent ?? "")).some((key) => !present.has(key)),
    );
    if (citesAbsentOrder) return true;
  }

  if (input.governsDirectlyCount === 0 && !input.authorities.some((unit) => positivelyAttests(unit, input))) {
    return true;
  }
  return false;
}
