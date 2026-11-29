export type SafetyCause =
  | "parse-failure"
  | "unsupported-construction"
  | "ambiguous-scope"
  | "positive-authority-claim"
  | "other"
  | "parsed";

export type ClauseVerdict = "keep" | "intervene" | "hold" | "uncertain";

export type StructuralReading = { verdict: ClauseVerdict; cause: SafetyCause };

/**
 * The parser may add an intervention the frozen path did not make.
 * It may not serve a sentence that path would swap, withhold, or hold.
 * A parse failure, an unsupported construction, or an ambiguous scope falls
 * back to the frozen verdict instead of withholding.
 */
export function composeWithBaseline(baseline: ClauseVerdict, structural: StructuralReading): ClauseVerdict {
  if (baseline !== "keep") return baseline;
  if (structural.verdict === "intervene" && structural.cause === "parsed") return "intervene";
  if ((structural.verdict === "hold" || structural.verdict === "uncertain") && structural.cause === "positive-authority-claim") {
    return structural.verdict;
  }
  return "keep";
}
