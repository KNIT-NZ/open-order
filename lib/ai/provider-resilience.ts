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
/**
 * Uniform wait before the single retry, inclusive. The deadline check uses the
 * upper bound so a retry is not started when the longest wait would miss it.
 */
export const STAGE_RETRY_DELAY_MIN_MS = 1_500;
export const STAGE_RETRY_DELAY_MAX_MS = 2_500;
/** Time kept free after a retry so the request can still finish with a terminal event. */
export const STAGE_RETRY_RESERVE_MS = 60_000;

/** HTTP statuses that may be retried once. 429, 501, other 4xx, and 520–529 are not. */
const RETRYABLE_HTTP_STATUSES = new Set([500, 502, 503, 504]);

function stageRetryDelayMs(random: () => number = Math.random): number {
  const span = STAGE_RETRY_DELAY_MAX_MS - STAGE_RETRY_DELAY_MIN_MS + 1;
  return STAGE_RETRY_DELAY_MIN_MS + Math.floor(random() * span);
}

/**
 * True only for a typed transient HTTP 500, 502, 503, or 504.
 * Timeouts, abort errors, and transient codes without one of those statuses
 * are not retried: existing classifiers keep them distinct from HTTP 5xx.
 */
function shouldRetryOnce(diagnostic: Omit<AiFailureDiagnostic, "attempts" | "elapsedMs">): boolean {
  if (!diagnostic.retryable || diagnostic.kind === "validation_format") return false;
  return diagnostic.httpStatus !== null && RETRYABLE_HTTP_STATUSES.has(diagnostic.httpStatus);
}

/**
 * Default off. Exactly "1" gives query.plan one HTTP 5xx retry in the
 * zero-billed tester lane, the same retry answer validation and source
 * verification already have. Any other value leaves that lane at one planning
 * attempt. Production retries are unchanged either way.
 */
export const PLANNER_RETRY_ENV = "OPEN_ORDER_PLANNER_RETRY";

export function plannerRetryFromEnv(
  env: { readonly [key: string]: string | undefined } = process.env,
): boolean {
  return env[PLANNER_RETRY_ENV] === "1";
}

/**
 * True in the opt-in zero-billed tester lane. Application retries are disabled
 * there, except one HTTP 5xx retry for answer validation, one for source
 * verification, and, when OPEN_ORDER_PLANNER_RETRY is exactly "1", one for planning.
 */
export function zeroBilledTesterMode(): boolean {
  return process.env.OPEN_ORDER_INFERENCE_MODE?.trim() === "zero-billed-test";
}

/**
 * The only provider retry. One retry, so two attempts, and only for HTTP 500,
 * 502, 503, or 504. Never retries 429, 501, other 4xx, malformed output,
 * validation rejections, timeouts, or a failure after streamed text was sent.
 * The wait is 1,500–2,500 ms with uniform jitter. The retry is skipped when
 * that wait plus the reserve would meet the stream deadline, or when the
 * caller's AbortSignal has already aborted. The zero-billed tester lane skips
 * it too, except answer validation and source verification, which each keep
 * this one HTTP 5xx retry. Planning keeps it in that lane only when
 * OPEN_ORDER_PLANNER_RETRY is exactly "1". An abort during the wait clears the
 * timer and rejects with that signal's AbortError, or with the deadline
 * AbortError when the signal has none. Callers that already sit inside this
 * function pass retryOwned so they do not start a second retry. This module
 * stays free of Node-only imports because the browser bundle loads it
 * for diagnostic codes.
 */
export async function runClaimValidationWithRetry<T>(input: {
  invoke: () => Promise<T>;
  requestStartedAt: number;
  /** Absolute request deadline. Defaults to requestStartedAt plus the stream budget. */
  deadlineAt?: number;
  phase?: AiOperationPhase;
  onRetry?: (diagnostic: AiFailureDiagnostic) => void;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** True once answer text has been sent to the user. A later failure is not retried. */
  emitted?: () => boolean;
  /** The caller already owns the single retry. Invoke once and do not retry. */
  retryOwned?: boolean;
  /**
   * Set only for answer.validate. With phase claim_validation, the zero-billed
   * tester lane still allows one retry, and only for HTTP 500, 502, 503, or 504.
   */
  answerValidation?: boolean;
  /**
   * Set only for source.verify. With phase claim_validation, the zero-billed
   * tester lane still allows one retry, and only for HTTP 500, 502, 503, or 504.
   */
  sourceVerification?: boolean;
  /**
   * Env for OPEN_ORDER_PLANNER_RETRY. Tests pass a plain object so they do not
   * change process.env. Production callers leave it unset. The selector is on
   * only when the value is exactly "1". With it on, phase planning keeps one
   * HTTP 5xx retry in the zero-billed tester lane. With it off, that lane stays
   * at one planning attempt.
   */
  plannerRetryEnv?: { readonly [key: string]: string | undefined };
  /**
   * Overrides the process lane for this call. Tests pass it so they do not
   * change OPEN_ORDER_INFERENCE_MODE. Production callers leave it unset.
   */
  testerLane?: boolean;
  /** Aborts the backoff. An abort skips the retry and rejects without a second attempt. */
  signal?: AbortSignal;
}): Promise<{ value: T; attempts: number }> {
  if (input.retryOwned) {
    return { value: await input.invoke(), attempts: 1 };
  }
  return performProviderRetry(input);
}

function elapsedAbort(): DOMException {
  return new DOMException("The answer deadline elapsed.", "AbortError");
}

/**
 * Rejection for an aborted backoff. The signal's own AbortError when it has
 * one, so a disconnect is not reported as the deadline. Any other value,
 * including a missing reason, stays the deadline AbortError callers already read.
 */
function backoffAbort(signal?: AbortSignal): DOMException {
  const reason = signal?.reason;
  if (reason instanceof DOMException && reason.name === "AbortError") return reason;
  return elapsedAbort();
}

/**
 * The jittered wait. With no signal this is a plain timer. An abort clears that
 * timer and rejects at once, so the retry does not start a second attempt.
 */
function retryBackoff(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(backoffAbort(signal));
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const onAbort = () => {
      clearTimeout(timer);
      reject(backoffAbort(signal));
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function performProviderRetry<T>(input: {
  invoke: () => Promise<T>;
  requestStartedAt: number;
  deadlineAt?: number;
  phase?: AiOperationPhase;
  onRetry?: (diagnostic: AiFailureDiagnostic) => void;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  emitted?: () => boolean;
  answerValidation?: boolean;
  sourceVerification?: boolean;
  plannerRetryEnv?: { readonly [key: string]: string | undefined };
  testerLane?: boolean;
  signal?: AbortSignal;
}): Promise<{ value: T; attempts: number }> {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? retryBackoff;
  const deadlineAt = input.deadlineAt ?? input.requestStartedAt + ANSWER_STREAM_DEADLINE_MS;
  const phase = input.phase ?? "claim_validation";
  // Answer validation and source verification each keep a single 5xx retry in
  // the tester lane. query.plan keeps that same retry only when the selector is
  // exactly "1". Other stages, including callers that share this default phase,
  // stay at one attempt there. The status check below still refuses 429 and 4xx.
  const validateRetry = input.answerValidation === true && phase === "claim_validation";
  const verifyRetry = input.sourceVerification === true && phase === "claim_validation";
  const planRetry = phase === "planning" && plannerRetryFromEnv(input.plannerRetryEnv);
  const testerLane = input.testerLane ?? zeroBilledTesterMode();
  const maxAttempts = testerLane && !validateRetry && !verifyRetry && !planRetry ? 1 : STAGE_MAX_ATTEMPTS;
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
      const delayMs = stageRetryDelayMs();
      // The reserve keeps room for a terminal event. The upper bound of the
      // jitter is what must fit, so a started retry cannot sleep past it.
      const outOfTime = now() + STAGE_RETRY_DELAY_MAX_MS + STAGE_RETRY_RESERVE_MS >= deadlineAt;
      if (!shouldRetryOnce(diagnostic) || attempt >= maxAttempts || outOfTime || input.emitted?.()) {
        throw new AiOperationFailure(diagnostic, error);
      }
      if (input.signal?.aborted) throw backoffAbort(input.signal);
      input.onRetry?.(diagnostic);
      await sleep(delayMs, input.signal);
    }
  }
  throw new Error("Unreachable validation retry state");
}

/** A code only. No HTTP status, attempt count, or provider prose. */
export function publicFailureReason(diagnostic: AiFailureDiagnostic): string {
  return diagnostic.phase === "drafting" ? "drafting_unavailable" : "validation_unavailable";
}
