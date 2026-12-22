/** Fail closed when a flip appears, the run has no cases, or any corpus is empty. */
export function differentialGate(caseCounts: readonly number[], withholdToServe: number): "PASS" | "FAIL" {
  const totalCases = caseCounts.reduce((sum, count) => sum + count, 0);
  if (withholdToServe > 0 || totalCases === 0 || caseCounts.some((count) => count === 0)) return "FAIL";
  return "PASS";
}
