/**
 * Loosenings of the QC1 drafter verification. Each lands in its own change, only after the cross-unit table and
 * loader, the row gate, the row holder checks and their acceptance fixtures. A loosening marks its code with a
 * comment "QC1-LOOSENING:<id>" and registers the id here; the guard test (tests/qc1-xunit-guard.test.ts) refuses a
 * marker without a registration or a registration without a marker, and refuses any loosening when a prerequisite
 * is missing.
 */
export const QC1_LOOSENING_IDS = ["lead_in_credit", "qual_union", "compound_split", "agentless_verbatim"] as const;
export type Qc1LooseningId = (typeof QC1_LOOSENING_IDS)[number];
/** Loosenings landed, in order. */
export const QC1_LOOSENINGS: readonly Qc1LooseningId[] = ["lead_in_credit", "qual_union", "compound_split", "agentless_verbatim"];
