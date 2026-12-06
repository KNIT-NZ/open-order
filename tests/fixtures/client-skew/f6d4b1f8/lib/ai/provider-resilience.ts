/**
 * Open Order v38.1 — bounded, source-safe diagnostics and retry for AI validation.
 *
 * We do not infer a transient provider failure from a friendly error message.
 * Only typed statuses/codes are sufficient for retry.  Never record upstream
 * error bodies or messages, because they can contain prompt/source material.
 */
import { ANSWER_STREAM_DEADLINE_MS } from "../open-order/answer-stream";

export type AiOperationPhase =
  | "planning"
  | "drafting"
  | "claim_validation"
  | "post_validation";

export type AiFailureKind =
  | "provider_transient"
  | "provider_nonretryable"
  | "validation_format"
  | "application_or_unknown";

export type AiFailureDiagnostic = {
  phase: AiOperationPhase;
  kind: AiFailureKind;
  httpStatus: number | null;
  code: string | null;
  provider: string | null;
  upstreamErrorName: string | null;
  retryable: boolean;
  attempts: number;
  elapsedMs: number;
};

export const DIAGNOSTIC_KINDS = [
  "provider_transient",
  "provider_nonretryable",
  "validation_format",
  "application_or_unknown",
] as const;

/** Shared retryable HTTP statuses. 501 is excluded. 520–529 are handled beside this set. */
export const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export function isTransientHttpStatus(status: number): boolean {
  return TRANSIENT_STATUSES.has(status) || (status >= 520 && status <= 529);
}
export const TRANSIENT_CODES = new Set([
  "RESOURCE_EXHAUSTED",
  "UNAVAILABLE",
  "DEADLINE_EXCEEDED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "RATE_LIMITED",
  "RATE_LIMIT",
  "SERVICE_UNAVAILABLE",
  "OVERLOADED",
  "CF_3040",
  "CF_10429",
  "CF_971",
]);
export const NONRETRYABLE_CODES = new Set([
  "INVALID_ARGUMENT",
  "PERMISSION_DENIED",
  "UNAUTHENTICATED",
  "NOT_FOUND",
  "FAILED_PRECONDITION",
  "CF_3036",
  "CF_5028",
  "CF_3042",
  "CF_5007",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function statusNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) {
    return value >= 400 && value <= 599 ? value : null;
  }
  if (typeof value === "string" && /^[45]\d\d$/.test(value)) {
    return Number(value);
  }
  return null;
}

function safeCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.toUpperCase().trim();
  return /^[A-Z][A-Z0-9_.-]{0,47}$/.test(code) ? code : null;
}

/** Extract only structured metadata from at most four nested error causes. */
export function classifyAiError(error: unknown, phase: AiOperationPhase):
  Omit<AiFailureDiagnostic, "attempts" | "elapsedMs"> {
  const seen = new Set<unknown>();
  let next: unknown = error;
  let httpStatus: number | null = null;
  let code: string | null = null;
  let provider: string | null = null;
  let upstreamErrorName: string | null = null;
  let formatFailure = false;
  let providerCode: number | null = null;
  let retryAfterExceedsCap = false;
  for (let depth = 0; depth < 4 && isObject(next) && !seen.has(next); depth += 1) {
    seen.add(next);
    const record = next;
    if (provider === null && (record.provider === "gemini" ||
      record.provider === "openai-compatible" || record.provider === "cloudflare" ||
      record.provider === "groq" || record.provider === "router")) {
      provider = record.provider;
    }
    if (upstreamErrorName === null && typeof record.name === "string" &&
      record.name !== "AiProviderError" && /^[A-Za-z][A-Za-z0-9]{0,47}$/.test(record.name)) {
      upstreamErrorName = record.name;
    }
    if (record.name === "ZodError" || record.name === "SyntaxError") {
      formatFailure = true;
    }
    if (providerCode === null && typeof record.providerCode === "number" && Number.isInteger(record.providerCode)) {
      providerCode = record.providerCode;
    }
    if (record.retryAfterPlan === "stop") retryAfterExceedsCap = true;
    if (record.code === "ECONNRESET" || record.code === "ETIMEDOUT" || record.code === "EAI_AGAIN"
      || record.message === "fetch failed") {
      code = code ?? "ECONNRESET";
    }
    if (httpStatus === null) {
      httpStatus = statusNumber(record.status) ?? statusNumber(record.statusCode) ??
        (isObject(record.response) ? statusNumber(record.response.status) : null) ??
        (isObject(record.error) ?
          (statusNumber(record.error.code) ?? statusNumber(record.error.status)) : null) ??
        statusNumber(record.code);
    }
    if (code === null) {
      // A provider kind is not a code. An unknown outer code must not hide a known inner one.
      const raw = safeCode(record.code) ??
        (isObject(record.error) ?
          (safeCode(record.error.code) ?? safeCode(record.error.status)) : null);
      if (raw && (TRANSIENT_CODES.has(raw) || NONRETRYABLE_CODES.has(raw))) code = raw;
    }
    next = record.cause;
  }

  // A schema failure is an invalid validation result, not a capacity signal.
  if (formatFailure) {
    return { phase, kind: "validation_format", httpStatus, code, provider, upstreamErrorName, retryable: false };
  }
  // 3036 is the daily neuron allocation, carried on HTTP 429. It must not be retried.
  if (providerCode === 3036) {
    return { phase, kind: "provider_nonretryable", httpStatus, code: "CF_3036", provider, upstreamErrorName, retryable: false };
  }
  if (providerCode === 5028 || providerCode === 3042 || providerCode === 5007) {
    return {
      phase, kind: "provider_nonretryable", httpStatus,
      code: `CF_${providerCode}`, provider, upstreamErrorName, retryable: false,
    };
  }
  if (providerCode === 3040) {
    return { phase, kind: "provider_transient", httpStatus, code: "CF_3040", provider, upstreamErrorName, retryable: true };
  }
  // 10429 and 971 are third-party rate-limit reports, including inside HTTP 200 success:false.
  if (providerCode === 10429 || providerCode === 971) {
    return {
      phase, kind: "provider_transient", httpStatus,
      code: providerCode === 10429 ? "CF_10429" : "CF_971",
      provider, upstreamErrorName, retryable: true,
    };
  }
  if (providerCode !== null && code === null) code = `CF_${providerCode}`;
  // A Retry-After above the provider cap is not a cue to try again.
  if (retryAfterExceedsCap) {
    return { phase, kind: "provider_nonretryable", httpStatus, code, provider, upstreamErrorName, retryable: false };
  }
  if (httpStatus === 501) {
    return { phase, kind: "provider_nonretryable", httpStatus, code, provider, upstreamErrorName, retryable: false };
  }
  const typedTransient = (httpStatus !== null && isTransientHttpStatus(httpStatus)) ||
    (code !== null && TRANSIENT_CODES.has(code));
  if (typedTransient) {
    return { phase, kind: "provider_transient", httpStatus, code, provider, upstreamErrorName, retryable: true };
  }
  const typedNonretryable = httpStatus !== null || (code !== null && NONRETRYABLE_CODES.has(code));
  if (typedNonretryable) {
    return { phase, kind: "provider_nonretryable", httpStatus, code, provider, upstreamErrorName, retryable: false };
  }
  return { phase, kind: "application_or_unknown", httpStatus, code, provider, upstreamErrorName, retryable: false };
}

export class AiOperationFailure extends Error {
  readonly diagnostic: AiFailureDiagnostic;
  /** The last error from the wrapped operation. Kept server-side only. */
  readonly upstream: unknown;
  constructor(diagnostic: AiFailureDiagnostic, upstream?: unknown) {
    super("AI operation failed; see structured diagnostic");
    this.name = "AiOperationFailure";
    this.diagnostic = diagnostic;
    this.upstream = upstream;
  }
}

export function failureDiagnostic(
  error: unknown,
  phase: AiOperationPhase,
  attempts: number,
  elapsedMs: number,
): AiFailureDiagnostic {
  if (error instanceof AiOperationFailure) return error.diagnostic;
  return {
    ...classifyAiError(error, phase),
    attempts,
    elapsedMs: Math.max(0, elapsedMs),
  };
}

/** Most calls one wrapped stage makes to its invoke: the first try and one retry. */
export const STAGE_MAX_ATTEMPTS = 2;
/** Fixed wait before the single retry. */
export const STAGE_RETRY_BACKOFF_MS = 1_000;
/** Time kept free after a retry so the request can still finish with a terminal event. */
export const STAGE_RETRY_RESERVE_MS = 60_000;

/** True in the opt-in zero-billed tester lane, where application retries are disabled. */
export function zeroBilledTesterMode(): boolean {
  return process.env.OPEN_ORDER_INFERENCE_MODE?.trim() === "zero-billed-test";
}

/**
 * Retry exactly once for a typed transient provider error, provided the retry
 * still leaves the reserve before the request deadline. The deadline is the
 * request stream budget (maxDuration less its safety margin), not a fixed 30s.
 * Never repeat an otherwise successful draft or an invalid-format response, and
 * never retry in the zero-billed tester lane.
 */
export async function runClaimValidationWithRetry<T>(input: {
  invoke: () => Promise<T>;
  requestStartedAt: number;
  /** Absolute request deadline. Defaults to requestStartedAt plus the stream budget. */
  deadlineAt?: number;
  phase?: AiOperationPhase;
  onRetry?: (diagnostic: AiFailureDiagnostic) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ value: T; attempts: number }> {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((ms: number) =>
    new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  const deadlineAt = input.deadlineAt ?? input.requestStartedAt + ANSWER_STREAM_DEADLINE_MS;
  const phase = input.phase ?? "claim_validation";
  const maxAttempts = zeroBilledTesterMode() ? 1 : STAGE_MAX_ATTEMPTS;
  const operationStartedAt = now();
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return { value: await input.invoke(), attempts: attempt };
    } catch (error) {
      const diagnostic: AiFailureDiagnostic = {
        ...classifyAiError(error, phase),
        attempts: attempt,
        elapsedMs: Math.max(0, now() - operationStartedAt),
      };
      // Do not keep a streaming response open for a retry that could run
      // into the request deadline; the reserve keeps room for a terminal event.
      if (!diagnostic.retryable || attempt >= maxAttempts ||
          now() + STAGE_RETRY_BACKOFF_MS + STAGE_RETRY_RESERVE_MS >= deadlineAt) {
        throw new AiOperationFailure(diagnostic, error);
      }
      input.onRetry?.(diagnostic);
      await sleep(STAGE_RETRY_BACKOFF_MS);
    }
  }
  throw new Error("Unreachable validation retry state");
}

/** A code only. No HTTP status, attempt count, or provider prose. */
export function publicFailureReason(diagnostic: AiFailureDiagnostic): string {
  return diagnostic.phase === "drafting" ? "drafting_unavailable" : "validation_unavailable";
}
