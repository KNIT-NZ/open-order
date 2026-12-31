/** The Gemini decision backend: its client with the thresholds and staged policy calibrated for it. */
import decision from "./decision.json";
import staged from "./staged.json";
import thresholds from "./thresholds.json";
import type { DecisionBackendSpec } from "../../types";
import { DECISION_MODEL, createDecisionClient } from "./client";

export const geminiBackend: DecisionBackendSpec = {
  model: DECISION_MODEL,
  calibration: { decision, staged, thresholds },
  open: (options) => createDecisionClient({ ...options, apiKey: options.apiKey ?? process.env.GEMINI_API_KEY ?? "" }),
};
