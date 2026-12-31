/** Helpers shared by every decision backend. Nothing here knows a provider. */
import type { Decide, DecisionBackend, DecisionBackendSpec, DecisionOpenOptions, DecisionQuestions } from "./types";

export const MAX_DECISION_REQUEST_TOKENS = 30_000;

export type DecisionError = "rate_limited" | "unavailable" | "timeout" | "refused" | "rejected" | "malformed" | "missing_answers" | "too_large" | "bad_request" | "not_admitted" | "disabled";

export const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** JSON with a space after each separator, the form the token estimate was measured on. */
export function spacedJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(spacedJson).join(", ") + "]";
  if (isRecord(value)) return "{" + Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => JSON.stringify(k) + ": " + spacedJson(v)).join(", ") + "}";
  return JSON.stringify(value ?? null);
}

const codePoints = (s: string) => { let n = 0; for (const _ of s) { void _; n++; } return n; };

/** Default estimate of the input tokens of one decision request. A backend may give its own. */
export function estimateDecisionTokens(body: { input: string; questions: DecisionQuestions }): number {
  const n = codePoints(spacedJson(body.input)) + codePoints(spacedJson(body.questions));
  return Math.trunc(n / 3.8) + 80 + 15 * Object.keys(body.questions).length;
}

export function validDecisionRequest(input: unknown, questions: unknown): boolean {
  if (typeof input !== "string" || !isRecord(questions)) return false;
  const keys = Object.keys(questions);
  return keys.length >= 1 && keys.length <= 1000 && keys.every((k) => /^[A-Za-z0-9_-]{1,64}$/.test(k) && isRecord(questions[k]));
}

export class DecisionClientError extends Error {
  constructor(readonly code: "disabled" | "not_configured") { super("decision_client_" + code); }
}

/** Bind a backend to one decide function. */
export function bindBackend(spec: Omit<DecisionBackendSpec, "open">, decide: Decide): DecisionBackend {
  return { model: spec.model, calibration: spec.calibration, ...(spec.estimateTokens ? { estimateTokens: spec.estimateTokens } : {}), decide };
}

export function openBackend(spec: DecisionBackendSpec, options: DecisionOpenOptions = {}): DecisionBackend {
  return bindBackend(spec, spec.open(options));
}
