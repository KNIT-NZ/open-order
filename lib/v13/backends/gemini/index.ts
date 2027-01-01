/** The Gemini decision backend: its client with the thresholds and staged policy calibrated for it. */
import decision from "./decision.json";
import staged from "./staged.json";
import thresholds from "./thresholds.json";
import type { DecisionBackendSpec } from "../../types";
import { DECISION_MODEL, createDecisionClient } from "./client";

/**
 * Share of the default token estimate charged to admission. On recorded requests actual tokens were about
 * 83% of the estimate in total, and nearly every request was at or below this share.
 */
export const ADMISSION_SCALE = 0.9;

export const geminiBackend: DecisionBackendSpec = {
  model: DECISION_MODEL,
  admissionScale: ADMISSION_SCALE,
  calibration: { decision, staged, thresholds },
  open: (options) => createDecisionClient({ ...options, apiKey: options.apiKey ?? process.env.GEMINI_API_KEY ?? "" }),
};
