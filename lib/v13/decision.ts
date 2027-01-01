/** Helpers shared by every decision backend. Nothing here knows a provider. */
import { bundledCorpusEnabled } from "@/lib/corpus/selector";
import { pipelineConfig, type PipelineConfig } from "./config";
import { decisionPipelineEnabled, testerModeEnabled } from "./switch";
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

/**
 * Open a backend for use. It opens only with the switch on, in tester mode, with its own fitted thresholds
 * and with an admission check. Every decision is admitted here before the backend sees it, whatever the
 * backend does itself; a backend that calls admit again for a retry is charged again.
 * 'config' is for a caller that has already built the config from this backend's calibration.
 * With 'retryOwned', as the answer route opens it, the bundled corpus must be on and every attempt, retries
 * included, is admitted with its token estimate, scaled by the backend's admissionScale.
 */
export function openBackend(spec: DecisionBackendSpec, options: DecisionOpenOptions = {}, config?: PipelineConfig): DecisionBackend {
  if (!decisionPipelineEnabled()) throw new DecisionClientError("disabled");
  const admit = options.admit;
  if (!testerModeEnabled() || typeof admit !== "function") throw new DecisionClientError("not_configured");
  if (!config) pipelineConfig(spec.calibration);
  if (options.retryOwned) return openOwned(spec, options, admit);
  let prepaid = 0;
  const inner = spec.open({ ...options, admit: async () => { if (prepaid > 0) { prepaid--; return; } await admit(); } });
  return bindBackend(spec, async (input, questions, tag) => {
    if (options.signal?.aborted) return { ok: false, answers: null, tokens: 0, requests: 0, error: "timeout", status: 0 };
    try { await admit(); } catch { return { ok: false, answers: null, tokens: 0, requests: 0, error: "not_admitted", status: 0 }; }
    prepaid++;
    try { return await inner(input, questions, tag); } finally { prepaid = 0; }
  });
}

/** Tokens charged to admission for a request of 'estimate' tokens. */
export function admissionCharge(spec: Pick<DecisionBackendSpec, "admissionScale">, estimate: number): number {
  const scale = spec.admissionScale ?? 1;
  return scale === 1 ? estimate : Math.ceil(estimate * scale);
}

function openOwned(spec: DecisionBackendSpec, options: DecisionOpenOptions, admit: (tokens?: number) => Promise<void>): DecisionBackend {
  if (!bundledCorpusEnabled()) throw new DecisionClientError("not_configured");
  const scale = spec.admissionScale ?? 1;
  if (typeof scale !== "number" || !(scale > 0 && scale <= 1)) throw new DecisionClientError("not_configured");
  const estimateOf = spec.estimateTokens ?? estimateDecisionTokens;
  const charge = async (tokens: number) => {
    if (!bundledCorpusEnabled() || !testerModeEnabled() || !Number.isFinite(tokens) || tokens < 0) throw new Error("not_admitted");
    await admit(tokens);
  };
  let current: { tokens: number; prepaid: boolean } | null = null;
  const inner = spec.open({ ...options, admit: async () => {
    const c = current;
    if (!c) throw new Error("not_admitted");
    if (c.prepaid) { c.prepaid = false; return; }
    await charge(c.tokens);
  } });
  let queue: Promise<unknown> = Promise.resolve();
  const one: Decide = async (input, questions, tag) => {
    if (options.signal?.aborted) return { ok: false, answers: null, tokens: 0, requests: 0, error: "timeout", status: 0 };
    let tokens: number;
    try { tokens = admissionCharge(spec, estimateOf({ input, questions })); await charge(tokens); }
    catch { return { ok: false, answers: null, tokens: 0, requests: 0, error: "not_admitted", status: 0 }; }
    if (options.signal?.aborted) return { ok: false, answers: null, tokens: 0, requests: 0, error: "timeout", status: 0 };
    current = { tokens, prepaid: true };
    try { return await inner(input, questions, tag); } finally { current = null; }
  };
  return bindBackend(spec, (input, questions, tag) => {
    const turn = queue.then(() => one(input, questions, tag));
    queue = turn.catch(() => {});
    return turn;
  });
}
