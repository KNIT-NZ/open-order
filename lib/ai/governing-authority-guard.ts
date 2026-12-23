import { citationKeys, type HybridRetrievalReport, type HybridVerifyStatus } from "@/lib/ai/hybrid-retrieval";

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
  /** The pack already contains a unit whose stored provision governs the asked act. */
  packGovernsAskedAct?: boolean;
  /** Null when hybrid retrieval did not run. */
  verification: Pick<
    HybridRetrievalReport,
    "verifyCalls" | "skippedReason" | "admittedCount" | "admittedLabels" | "verifyStatus"
  > | null;
};

const STANDING_ORDER_KEY = /^SO /;

function standingOrderKeys(text: string): string[] {
  return citationKeys(text).filter((key) => STANDING_ORDER_KEY.test(key));
}

function labelOf(unit: GoverningAuthorityUnit): string {
  return String(unit.citationLabel ?? "").trim();
}

function verifyStatusOf(report: NonNullable<GoverningAuthorityGuardInput["verification"]>): HybridVerifyStatus {
  if (report.verifyStatus) return report.verifyStatus;
  if (report.verifyCalls > 0 && report.skippedReason === null) return "completed";
  if (report.skippedReason !== null) return "skipped";
  return "not_run";
}

/** Verifier confirmed a governing unit, and none of those units remain in the pack. */
function verifiedAdmissionDropped(input: GoverningAuthorityGuardInput): boolean {
  const report = input.verification;
  if (!report || verifyStatusOf(report) !== "completed") return false;
  if (!(report.verifyCalls > 0) || report.skippedReason !== null || !(report.admittedCount > 0)) return false;
  const admitted = new Set(report.admittedLabels.map((label) => label.trim()).filter((label) => label.length > 0));
  return !input.authorities.some((unit) => admitted.has(labelOf(unit)));
}

/** source.verify was attempted and did not finish, and the act facet is set. */
function verifyFailedAfterRetry(input: GoverningAuthorityGuardInput): boolean {
  if (!input.actAttestationUnconfirmed) return false;
  const report = input.verification;
  return report !== null && verifyStatusOf(report) === "failed";
}

function subordinateRulingCitesAbsentOrder(authorities: readonly GoverningAuthorityUnit[]): boolean {
  const present = new Set<string>();
  let standingOrders = 0;
  for (const unit of authorities) {
    if (unit.documentCorpus === "standing_orders") standingOrders += 1;
    for (const key of standingOrderKeys(labelOf(unit))) present.add(key);
  }
  if (standingOrders > 0) return false;
  return authorities.some((unit) =>
    standingOrderKeys(String(unit.sectionContent ?? "")).some((key) => !present.has(key)),
  );
}

/**
 * True only when a pack that would otherwise be drafted should be withheld.
 * Nominated and recovered packs are left alone. An empty pack is already withheld.
 * A verifier that never ran, or was skipped before the call, does not withhold.
 */
export function withholdForUnverifiedGoverningAuthority(input: GoverningAuthorityGuardInput): boolean {
  if (input.nominationCount !== 0 || input.evidenceRecovery) return false;
  if (input.authorities.length === 0) return false;
  if (!input.packGovernsAskedAct && verifiedAdmissionDropped(input)) return true;
  if (verifyFailedAfterRetry(input)) return true;
  return subordinateRulingCitesAbsentOrder(input.authorities);
}
