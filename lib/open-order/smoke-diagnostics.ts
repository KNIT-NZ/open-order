// Content-free fields for a smoke run. Nothing here is written to the operational log.

const CODE = /^[a-z0-9_]{1,40}$/;

function isCitationLabel(value: string): boolean {
  return value.length > 0 && value.length <= 40 && !/[.!?]/.test(value) && value.split(/\s+/).length <= 6;
}

export function smokeDiagnosticsEnabled(env: {
  OPEN_ORDER_SMOKE?: string;
  NODE_ENV?: string;
  VERCEL_ENV?: string;
} = process.env): boolean {
  if (env.OPEN_ORDER_SMOKE !== "1") return false;
  if (env.NODE_ENV === "production") return false;
  if (env.VERCEL_ENV === "production") return false;
  return true;
}

export function contentFreeSmokeDiagnostics(input: {
  claimCheckTrace: readonly string[];
  claimRemovalCounts: Readonly<Record<string, number>>;
  selectedLabels: readonly string[];
  officeFiltered?: readonly string[];
}): {
  claimCheckTrace: string[];
  claimRemovalCounts: Record<string, number>;
  selectedLabels: string[];
  officeFiltered: string[];
} {
  const claimCheckTrace = input.claimCheckTrace.filter((item) => CODE.test(item)).slice(0, 40);
  const claimRemovalCounts: Record<string, number> = {};
  for (const [key, value] of Object.entries(input.claimRemovalCounts)) {
    if (!CODE.test(key)) continue;
    const count = Math.trunc(Number(value));
    if (count > 0) claimRemovalCounts[key] = Math.min(count, 99);
  }
  const selectedLabels = input.selectedLabels.filter((item) => isCitationLabel(item)).slice(0, 8);
  const officeFiltered = (input.officeFiltered ?? []).filter((item) => isCitationLabel(item)).slice(0, 8);
  return { claimCheckTrace, claimRemovalCounts, selectedLabels, officeFiltered };
}
