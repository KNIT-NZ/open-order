/** Checksums that the Sources page may show as a reconciled 2026 Standing Orders corpus. */
export const RECONCILED_STANDING_ORDERS_CHECKSUMS = new Set([
  "34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100",
  "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80",
]);

export function describeStandingOrders(edition: string | null, sourceChecksum: string | null): { label: string; reconciled: boolean } {
  if (edition !== "2023" && edition !== "2026") return { label: "not verified", reconciled: false };
  const reconciled = edition === "2026" && sourceChecksum !== null && RECONCILED_STANDING_ORDERS_CHECKSUMS.has(sourceChecksum);
  if (reconciled) return { label: "2026 (reconciled source checksum recorded)", reconciled: true };
  return { label: edition === "2023" ? "2023 (superseded)" : "2026 (database edition label)", reconciled: false };
}
