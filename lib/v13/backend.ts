/**
 * The one place that chooses the decision backend. To use another model, add a backend beside this one,
 * with its own calibration, and return it here.
 */
import { geminiBackend } from "./backends/gemini";
import type { DecisionBackendSpec } from "./types";

export function selectedBackend(): DecisionBackendSpec {
  return geminiBackend;
}
