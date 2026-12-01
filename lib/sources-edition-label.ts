import { REVIEWED_SO_PACK } from "@/lib/open-order/status-line";

const OLD_PACK_SHA256 = "34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100";

export function describeStandingOrders(edition: string | null, sourceChecksum: string | null): { label: string; reconciled: boolean } {
  if (edition === "2023") return { label: "2023 (superseded)", reconciled: false };
  if (edition !== "2026") return { label: "not verified", reconciled: false };
  if (sourceChecksum === REVIEWED_SO_PACK.sha256) return { label: "2026 (reconciled source checksum recorded)", reconciled: true };
  if (sourceChecksum === OLD_PACK_SHA256) return { label: "2026 (source checksum recorded)", reconciled: false };
  return { label: "2026 (database edition label)", reconciled: false };
}
