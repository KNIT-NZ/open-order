import { AiProviderError } from "./errors";
import type { AiGenerateJsonRequest, AiStreamTextRequest, AiTask, ProviderAttempt } from "./types";

const PROVIDER_ID = "groq";
const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

/** Same retry bound as the OpenAI-compatible provider: two retries after the first attempt. */
const MAX_RETRIES = 2;
const INITIAL_BACKOFF_MS = 700;
const MAX_BACKOFF_MS = 2500;
/** Retry-After above this is not waited out. The stage uses its existing fallback. */
export const GROQ_RETRY_AFTER_CAP_MS = 10_000;
/**
 * Groq free-tier tokens per minute for the allowlisted models: 8,000. Groq counts input tokens and the requested
 * max_tokens against it, so one adjudication call must keep input plus max_tokens at or under this.
 */
export const GROQ_FREE_TIER_TPM = 8_000;
/**
 * Output cap for every Groq call other than adjudication. The largest measured output in the combined token runs
 * is 688 tokens (answer validation); the rest of the cap is room for reasoning tokens.
 */
export const GROQ_MAX_OUTPUT_TOKENS = 1024;
/** Output cap for a Groq adjudication call (set by the 5 Dec 2026 estimator ruling, as amended). */
export const GROQ_ADJUDICATION_MAX_TOKENS = 1536;
/**
 * Characters per token in the Groq input estimate (set by the 5 Dec 2026 estimator ruling). At most one decimal
 * place, so the estimate stays exact in integer arithmetic.
 */
export const GROQ_ESTIMATE_CHARS_PER_TOKEN = 4.0;
/**
 * Estimated input budget for an adjudication call (set by the 5 Dec 2026 estimator ruling, as amended). The estimate
 * it is compared with already includes GROQ_ESTIMATE_CALL_OVERHEAD, so the largest adjudication request is
 * 6,464 + 1,536 = 8,000 estimated tokens: exactly GROQ_FREE_TIER_TPM. The STOP-guard test pins this.
 */
export const GROQ_ADJUDICATION_INPUT_BUDGET = 6_464;
/** Fixed per-call allowance in the input estimate, for chat formatting. */
export const GROQ_ESTIMATE_CALL_OVERHEAD = 70;

/** Estimate of the Groq input tokens of one call: ceil(chars / GROQ_ESTIMATE_CHARS_PER_TOKEN) + 70 over the system and user text. */
export function estimateGroqTokens(systemInstruction: string, prompt: string): number {
  const chars = systemInstruction.length + prompt.length;
  // Divided in tenths (chars * 10 / 40 for 4.0) so the boundary is exact in integer arithmetic.
  return Math.ceil((chars * 10) / Math.round(GROQ_ESTIMATE_CHARS_PER_TOKEN * 10)) + GROQ_ESTIMATE_CALL_OVERHEAD;
}

/** max_tokens sent on a Groq call for this task. */
export function groqMaxTokensFor(task: AiTask): number {
  return task === "scenario.adjudication" ? GROQ_ADJUDICATION_MAX_TOKENS : GROQ_MAX_OUTPUT_TOKENS;
}
/** Hard cap on Groq HTTP requests for one question, across every stage and wrapper retry. */
export const GROQ_QUESTION_REQUEST_CAP = 9;

export type GroqQuestionBudget = { remaining: number };

/** One shared counter for every Groq call in a question. Other providers ignore it. */
export function createGroqQuestionBudget(): GroqQuestionBudget {
  return { remaining: GROQ_QUESTION_REQUEST_CAP };
}

/**
 * A missing budget becomes a 9-request cap on this request object, shared by its
 * retries and by later calls that reuse it. Invalid counts fail closed. A count
 * above the cap is clamped. The caller's object is kept so stages share it.
 */
function adoptQuestionBudget(request: { groqQuestionBudget?: { remaining: number } }): GroqQuestionBudget {
  if (!request.groqQuestionBudget) {
    request.groqQuestionBudget = { remaining: GROQ_QUESTION_REQUEST_CAP };
  }
  const budget = request.groqQuestionBudget;
  const remaining = budget.remaining;
  if (typeof remaining !== "number" || !Number.isSafeInteger(remaining) || remaining < 0) {
    budget.remaining = 0;
  } else if (remaining > GROQ_QUESTION_REQUEST_CAP) {
    budget.remaining = GROQ_QUESTION_REQUEST_CAP;
  }
  return budget;
}

/** Same default durations and budget margin as the Cloudflare fetch provider. Not read from its env vars. */
const JSON_TIMEOUT_MS = 30_000;
const DRAFT_TIMEOUT_MS = 75_000;
const REQUEST_BUDGET_MARGIN_MS = 1_000;

/** Allowed model ids. Nothing here is a production default. Preview models are excluded. */
export const GROQ_MODEL_CANDIDATES = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
] as const;

const ALLOWED_MODELS = new Set<string>(GROQ_MODEL_CANDIDATES);

export type GroqStatusClass =
  | "429"
  | "4xx"
  | "5xx"
  | "timeout"
  | "configuration"
  | "transport"
  | "parse"
  /** No request sent: the adjudication input could not be fitted to the free-tier budget. Not a provider status. */
  | "input_budget";

export type GroqLogRecord = {
  provider: "groq";
  statusClass: GroqStatusClass;
  retryAfterMs: number | null;
  /** input_budget records only: the number of source units in the refused prompt. A count; never text or a hash. */
  sourceUnits?: number;
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type RetryAfterPlan = "default" | "minimum" | "honour" | "stop";

type GroqDetail = {
  statusClass: GroqStatusClass;
  retryAfterMs: number | null;
  retryAfterPlan: RetryAfterPlan;
  /** Stable classifier code. Absent unless the failure is a timeout or a dropped connection. */
  code?: "DEADLINE_EXCEEDED" | "ECONNRESET";
};

let timeoutOverrideMs: number | null = null;
let sleepImpl: (ms: number, signal?: AbortSignal) => Promise<void> = sleep;
let logger: (record: GroqLogRecord) => void = () => undefined;

/** Only the exact value "true" enables Groq. Every other value, including unset, is off. */
export function groqEnabled(): boolean {
  return process.env.OPEN_ORDER_GROQ_ENABLED === "true";
}

function apiKey(): string | null {
  const value = process.env.GROQ_API_KEY?.trim() ?? "";
  return value.length > 0 ? value : null;
}

function configuredModel(): string | null {
  const value = process.env.GROQ_MODEL?.trim() ?? "";
  if (!ALLOWED_MODELS.has(value)) return null;
  return value;
}

export function isGroqConfigured(): boolean {
  return groqEnabled() && apiKey() !== null && configuredModel() !== null;
}

/** True only when GROQ_MODEL is exactly one of the allowlisted ids. */
export function isGroqModelAllowlisted(): boolean {
  return configuredModel() !== null;
}

function draftTask(task: string, drafting: boolean): boolean {
  return drafting || task === "answer.generate" || task === "answer.repair";
}

export function groqRequestTimeoutMs(task: string, drafting = false): number {
  if (timeoutOverrideMs !== null) return timeoutOverrideMs;
  return draftTask(task, drafting) ? DRAFT_TIMEOUT_MS : JSON_TIMEOUT_MS;
}

/** The armed timer is the task timeout, or the time left before the request deadline. */
export function groqArmedTimeoutMs(
  task: string,
  drafting = false,
  now = Date.now(),
  budgetDeadlineAt?: number,
): number {
  const taskTimeout = groqRequestTimeoutMs(task, drafting);
  if (budgetDeadlineAt === undefined || !Number.isFinite(budgetDeadlineAt)) return taskTimeout;
  const remaining = Math.trunc(budgetDeadlineAt - now - REQUEST_BUDGET_MARGIN_MS);
  return Math.min(taskTimeout, Math.max(0, remaining));
}

export function setGroqRequestTimeoutForTests(ms: number): void {
  timeoutOverrideMs = ms;
}

export function setGroqSleepForTests(next: ((ms: number) => Promise<void>) | null): void {
  sleepImpl = next ? (ms) => next(ms) : sleep;
}

export function setGroqLoggerForTests(next: ((record: GroqLogRecord) => void) | null): void {
  logger = next ?? (() => undefined);
}

export function resetGroqForTests(): void {
  timeoutOverrideMs = null;
  sleepImpl = sleep;
  logger = () => undefined;
}

function configurationFailure(): AiProviderError {
  return new AiProviderError({
    message: "AI model configuration is missing on the server.",
    kind: "configuration",
    retryable: false,
    provider: PROVIDER_ID,
    rawMessage: "groq_unconfigured",
    cause: detail("configuration", null),
  });
}

function requireConfig(): { key: string; model: string } {
  const key = apiKey();
  const model = configuredModel();
  if (!groqEnabled() || !key || !model) throw configurationFailure();
  return { key, model };
}

function detail(
  statusClass: GroqStatusClass,
  retryAfterMs: number | null,
  retryAfterPlan: RetryAfterPlan = "default",
  code?: GroqDetail["code"],
): GroqDetail {
  return code ? { statusClass, retryAfterMs, retryAfterPlan, code } : { statusClass, retryAfterMs, retryAfterPlan };
}

function failure(params: {
  message: string;
  kind: AiProviderError["kind"];
  statusCode?: number | null;
  retryable: boolean;
  rawMessage: string;
  statusClass: GroqStatusClass;
  retryAfterMs: number | null;
  retryAfterPlan?: RetryAfterPlan;
  code?: GroqDetail["code"];
}): AiProviderError {
  return new AiProviderError({
    message: params.message,
    kind: params.kind,
    statusCode: params.statusCode ?? null,
    retryable: params.retryable,
    provider: PROVIDER_ID,
    rawMessage: params.rawMessage,
    cause: detail(params.statusClass, params.retryAfterMs, params.retryAfterPlan, params.code),
  });
}

function detailOf(error: AiProviderError): GroqDetail {
  const cause = error.cause;
  if (cause && typeof cause === "object" && "statusClass" in cause) {
    const record = cause as Partial<GroqDetail>;
    const statusClass = record.statusClass;
    if (
      statusClass === "429" || statusClass === "4xx" || statusClass === "5xx" ||
      statusClass === "timeout" || statusClass === "configuration" ||
      statusClass === "transport" || statusClass === "parse" || statusClass === "input_budget"
    ) {
      const retryAfterMs = typeof record.retryAfterMs === "number" && Number.isFinite(record.retryAfterMs)
        ? record.retryAfterMs
        : null;
      const retryAfterPlan = record.retryAfterPlan === "minimum" || record.retryAfterPlan === "honour" ||
        record.retryAfterPlan === "stop" || record.retryAfterPlan === "default"
        ? record.retryAfterPlan
        : "default";
      const code = record.code === "DEADLINE_EXCEEDED" || record.code === "ECONNRESET" ? record.code : undefined;
      return { statusClass, retryAfterMs, retryAfterPlan, code };
    }
  }
  return detail("transport", null);
}

function logFailure(error: AiProviderError): void {
  const recorded = detailOf(error);
  logger({
    provider: "groq",
    statusClass: recorded.statusClass,
    retryAfterMs: recorded.retryAfterMs,
  });
}

function httpFailure(status: number, plan: RetryAfterPlan, retryAfterMs: number | null): AiProviderError {
  const retryable = plan !== "stop" && (status === 429 || status === 500 || status === 502 || status === 503 || status === 504);
  const statusClass: GroqStatusClass = status === 429 ? "429" : status >= 500 ? "5xx" : "4xx";
  const kind = status === 429 ? "rate_limited"
    : status === 503 ? "unavailable"
      : status === 401 || status === 403 ? "configuration"
        : "upstream";
  const message = status === 429
    ? "The AI model is temporarily rate limited. Please try again."
    : status === 503
      ? "The AI provider is temporarily unavailable."
      : status === 401 || status === 403
        ? "AI model configuration is missing on the server."
        : `The AI provider returned HTTP ${status}.`;
  return failure({
    message,
    kind,
    statusCode: status,
    retryable,
    rawMessage: plan === "stop" ? "groq_retry_after_cap" : `groq_http_${status}`,
    statusClass,
    retryAfterMs,
    retryAfterPlan: plan,
  });
}

function timeoutFailure(): AiProviderError {
  return failure({
    message: "The AI provider timed out.",
    kind: "unavailable",
    retryable: true,
    rawMessage: "groq_timeout",
    statusClass: "timeout",
    retryAfterMs: null,
    code: "DEADLINE_EXCEEDED",
  });
}

function transportFailure(): AiProviderError {
  return failure({
    message: "The AI provider is temporarily unavailable.",
    kind: "unavailable",
    retryable: true,
    rawMessage: "groq_transport",
    statusClass: "transport",
    retryAfterMs: null,
    code: "ECONNRESET",
  });
}

function budgetExhausted(): AiProviderError {
  return failure({
    message: "The AI provider returned HTTP 400.",
    kind: "upstream",
    statusCode: 400,
    retryable: false,
    rawMessage: "groq_budget",
    statusClass: "4xx",
    retryAfterMs: null,
  });
}

function inputBudgetFailure(): AiProviderError {
  return failure({
    message: "The AI provider returned HTTP 400.",
    kind: "upstream",
    statusCode: 400,
    retryable: false,
    rawMessage: "groq_input_budget",
    statusClass: "input_budget",
    retryAfterMs: null,
  });
}

function truncatedFailure(): AiProviderError {
  return failure({
    message: "The AI provider response was truncated.",
    kind: "parse",
    retryable: false,
    rawMessage: "groq_truncated",
    statusClass: "parse",
    retryAfterMs: null,
  });
}

function parseFailure(): AiProviderError {
  return failure({
    message: "The AI provider returned a response that could not be read.",
    kind: "parse",
    retryable: false,
    rawMessage: "groq_parse",
    statusClass: "parse",
    retryAfterMs: null,
  });
}

function retryAfterPlan(header: string | null, now: number): { plan: RetryAfterPlan; retryAfterMs: number | null } {
  if (header === null) return { plan: "default", retryAfterMs: null };
  const trimmed = header.trim();
  let rawMs: number | null = null;
  if (/^\d{1,15}$/.test(trimmed)) {
    const seconds = Number(trimmed);
    rawMs = Number.isSafeInteger(seconds) ? seconds * 1000 : Number.POSITIVE_INFINITY;
  } else if (/^-\d+$/.test(trimmed)) {
    return { plan: "minimum", retryAfterMs: null };
  } else {
    const date = Date.parse(trimmed);
    if (Number.isNaN(date)) return { plan: "minimum", retryAfterMs: null };
    rawMs = date - now;
  }
  if (rawMs === null || !Number.isFinite(rawMs)) {
    return rawMs !== null && rawMs > GROQ_RETRY_AFTER_CAP_MS
      ? { plan: "stop", retryAfterMs: null }
      : { plan: "minimum", retryAfterMs: null };
  }
  const delay = Math.trunc(rawMs);
  if (delay < INITIAL_BACKOFF_MS) return { plan: "minimum", retryAfterMs: null };
  if (delay > GROQ_RETRY_AFTER_CAP_MS) return { plan: "stop", retryAfterMs: null };
  return { plan: "honour", retryAfterMs: delay };
}

function backoffMs(attempt: number): number {
  const base = Math.min(INITIAL_BACKOFF_MS * Math.pow(2, attempt), MAX_BACKOFF_MS);
  return base + Math.floor(Math.random() * 250);
}

function minimumBackoffMs(): number {
  return backoffMs(0);
}

function delayFor(attempt: number, error: AiProviderError): number {
  const recorded = detailOf(error);
  if (recorded.retryAfterPlan === "honour" && recorded.retryAfterMs !== null) return recorded.retryAfterMs;
  if (recorded.retryAfterPlan === "minimum") return minimumBackoffMs();
  return backoffMs(attempt);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("The answer deadline elapsed.", "AbortError"));
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("The answer deadline elapsed.", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function callerAborted(signal: AbortSignal | undefined): boolean {
  return Boolean(signal?.aborted);
}

function elapsedAbort(): DOMException {
  return new DOMException("The answer deadline elapsed.", "AbortError");
}

async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The unread body is not retained.
  }
}

function stripCodeFences(input: string): string {
  return input
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function extractLikelyJson(input: string): string {
  const cleaned = stripCodeFences(input);
  const objectStart = cleaned.indexOf("{");
  const objectEnd = cleaned.lastIndexOf("}");
  if (objectStart >= 0 && objectEnd > objectStart) return cleaned.slice(objectStart, objectEnd + 1);
  const arrayStart = cleaned.indexOf("[");
  const arrayEnd = cleaned.lastIndexOf("]");
  if (arrayStart >= 0 && arrayEnd > arrayStart) return cleaned.slice(arrayStart, arrayEnd + 1);
  return cleaned;
}

function finishReason(payload: unknown): string | null {
  if (!isRecord(payload) || !Array.isArray(payload.choices)) return null;
  const first = payload.choices[0];
  if (!isRecord(first) || typeof first.finish_reason !== "string") return null;
  return first.finish_reason;
}

function assertNotTruncated(payload: unknown): void {
  if (finishReason(payload) === "length") throw truncatedFailure();
}

function completionText(payload: unknown): string {
  assertNotTruncated(payload);
  if (!isRecord(payload) || !Array.isArray(payload.choices)) throw parseFailure();
  const first = payload.choices[0];
  if (!isRecord(first) || !isRecord(first.message)) throw parseFailure();
  if (typeof first.message.content !== "string") throw parseFailure();
  return first.message.content;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw parseFailure();
  }
}

// Index of the bracket that closes the JSON array opening at start, or -1 when the array never closes or a
// bracket does not match. Brackets inside JSON strings are skipped.
function closingArrayIndex(text: string, start: number): number {
  const expected: string[] = [];
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const ch = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") inString = true;
    else if (ch === "[") expected.push("]");
    else if (ch === "{") expected.push("}");
    else if (ch === "]" || ch === "}") {
      if (expected.pop() !== ch) return -1;
      if (expected.length === 0) return index;
    }
  }
  return -1;
}

export function parseModelJson(text: string): unknown {
  // When the first JSON bracket after fences and any prose opens an array, that array must close and parse whole
  // as JSON, or the reply is a parse failure. No object is ever taken from inside a cut-off array.
  const cleaned = stripCodeFences(text);
  const start = cleaned.search(/[[{]/);
  if (start >= 0 && cleaned[start] === "[") {
    const end = closingArrayIndex(cleaned, start);
    if (end < 0) throw parseFailure();
    try {
      JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      throw parseFailure();
    }
  }
  try {
    return JSON.parse(extractLikelyJson(text));
  } catch {
    throw parseFailure();
  }
}

function outcomeFor(error: AiProviderError): ProviderAttempt["outcome"] {
  const recorded = detailOf(error);
  if (recorded.statusClass === "timeout") return "timeout";
  if (recorded.statusClass === "429" || error.statusCode === 429) return "429";
  if (recorded.statusClass === "5xx" || (error.statusCode !== null && error.statusCode >= 500)) return "5xx";
  return "other";
}

function classifyThrown(error: unknown, timedOut: boolean): AiProviderError {
  if (error instanceof AiProviderError) return error;
  if (timedOut || isAbortError(error)) return timeoutFailure();
  return transportFailure();
}

type AttemptHooks = {
  signal?: AbortSignal;
  budgetDeadlineAt?: number;
  onProviderRetry?: () => void;
  onProviderAttempt?: (attempt: ProviderAttempt) => void;
  onProviderAttemptStart?: (model: string) => void;
};

function retryCeiling(wrapped: boolean | undefined): number {
  return wrapped ? 0 : MAX_RETRIES;
}

function reserveQuestionRequest(budget: GroqQuestionBudget | undefined): void {
  if (!budget) return;
  if (budget.remaining <= 0) throw budgetExhausted();
  budget.remaining -= 1;
}

async function withRetries<T>(params: {
  task: AiTask;
  drafting: boolean;
  model: string;
  hooks: AttemptHooks;
  wrapped?: boolean;
  budget?: GroqQuestionBudget;
  emitted?: () => boolean;
  run: (signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const retryLimit = retryCeiling(params.wrapped);
  let last: AiProviderError | null = null;
  for (let attempt = 0; attempt <= retryLimit; attempt += 1) {
    if (callerAborted(params.hooks.signal)) {
      params.hooks.onProviderAttemptStart?.(params.model);
      params.hooks.onProviderAttempt?.({ model: params.model, outcome: "timeout" });
      throw elapsedAbort();
    }
    params.hooks.onProviderAttemptStart?.(params.model);
    const armed = groqArmedTimeoutMs(params.task, params.drafting, Date.now(), params.hooks.budgetDeadlineAt);
    if (armed <= 0) {
      last = timeoutFailure();
      logFailure(last);
      params.hooks.onProviderAttempt?.({ model: params.model, outcome: "timeout" });
      if (attempt >= retryLimit) throw last;
      params.hooks.onProviderRetry?.();
      await sleepImpl(backoffMs(attempt), params.hooks.signal);
      continue;
    }
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), armed);
    const signal = params.hooks.signal ? AbortSignal.any([params.hooks.signal, timeout.signal]) : timeout.signal;
    try {
      const value = await params.run(signal);
      params.hooks.onProviderAttempt?.({ model: params.model, outcome: "ok" });
      return value;
    } catch (error) {
      if (callerAborted(params.hooks.signal)) {
        params.hooks.onProviderAttempt?.({ model: params.model, outcome: "timeout" });
        throw isAbortError(error) ? error : elapsedAbort();
      }
      const classified = classifyThrown(error, timeout.signal.aborted);
      last = classified;
      logFailure(classified);
      params.hooks.onProviderAttempt?.({ model: params.model, outcome: outcomeFor(classified) });
      const emitted = params.emitted?.() ?? false;
      if (emitted || detailOf(classified).retryAfterPlan === "stop" || !classified.retryable || attempt >= retryLimit) {
        throw classified;
      }
      // A 503 is retried only while the question budget has a request left. With none left the
      // budget failure is thrown now, as the next attempt would throw it, with no wait first.
      if (classified.statusCode === 503 && params.budget && params.budget.remaining <= 0) throw budgetExhausted();
      params.hooks.onProviderRetry?.();
      await sleepImpl(delayFor(attempt, classified), params.hooks.signal);
    } finally {
      clearTimeout(timer);
    }
  }
  throw last ?? configurationFailure();
}

function requestInit(key: string, body: string, signal: AbortSignal): RequestInit {
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body,
    signal,
  };
}

function chatBody(params: {
  task: AiTask;
  model: string;
  systemInstruction: string;
  prompt: string;
  temperature: number | undefined;
  stream: boolean;
}): string {
  // A structured-output schema would be attached here. Strict mode needs its own gate check before it is enabled.
  return JSON.stringify({
    model: params.model,
    messages: [
      { role: "system", content: params.systemInstruction },
      { role: "user", content: params.prompt },
    ],
    temperature: params.temperature ?? 0.2,
    max_tokens: groqMaxTokensFor(params.task),
    stream: params.stream,
  });
}

async function postChat(params: {
  key: string;
  body: string;
  signal: AbortSignal;
  fetchImpl: FetchLike;
  budget?: GroqQuestionBudget;
}): Promise<Response> {
  reserveQuestionRequest(params.budget);
  let response: Response;
  try {
    response = await params.fetchImpl(ENDPOINT, requestInit(params.key, params.body, params.signal));
  } catch (error) {
    if (isAbortError(error) || callerAborted(params.signal)) throw error;
    throw transportFailure();
  }
  if (!response.ok) {
    const planned = retryAfterPlan(response.headers.get("retry-after"), Date.now());
    await discard(response);
    throw httpFailure(response.status, planned.plan, planned.retryAfterMs);
  }
  return response;
}

function deltaText(payload: unknown): string {
  if (!isRecord(payload) || !Array.isArray(payload.choices)) return "";
  const first = payload.choices[0];
  if (!isRecord(first) || !isRecord(first.delta)) return "";
  return typeof first.delta.content === "string" ? first.delta.content : "";
}

async function consumeSse(response: Response, onChunk: (text: string) => void): Promise<string> {
  if (!response.body) throw parseFailure();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  const processLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(":") || !trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let payload: unknown;
    try {
      payload = JSON.parse(data) as unknown;
    } catch {
      throw parseFailure();
    }
    if (isRecord(payload) && "error" in payload) {
      throw failure({
        message: "The AI provider is temporarily unavailable.",
        kind: "upstream",
        retryable: false,
        rawMessage: "groq_stream",
        statusClass: "transport",
        retryAfterMs: null,
      });
    }
    if (finishReason(payload) === "length") throw truncatedFailure();
    const text = deltaText(payload);
    if (!text) return;
    fullText += text;
    onChunk(text);
  };
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
      while (true) {
        const newlineIndex = buffer.indexOf("\n");
        if (newlineIndex < 0) break;
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        processLine(line);
      }
    }
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    if (isAbortError(error)) throw error;
    throw parseFailure();
  }
  buffer += decoder.decode();
  if (buffer.trim()) processLine(buffer);
  return fullText;
}

function platformFetch(): FetchLike {
  return (input, init) => globalThis.fetch(input, init);
}

/**
 * Number of leading sources that are never dropped: every source up to and including the last one whose label is
 * in preliminarySelection (the code-admitted pack, which the dossier places first), and never fewer than one.
 */
function keptSourceFloor(parsed: Record<string, unknown>, sources: unknown[]): number {
  const admitted = new Set(Array.isArray(parsed.preliminarySelection)
    ? parsed.preliminarySelection.filter((label): label is string => typeof label === "string")
    : []);
  let floor = Math.min(1, sources.length);
  sources.forEach((source, index) => {
    if (isRecord(source) && typeof source.citationLabel === "string" && admitted.has(source.citationLabel)) floor = index + 1;
  });
  return floor;
}

/**
 * Fits an adjudication prompt to the Groq input budget. Whole sources are dropped one at a time from the end of the
 * list only. Kept sources stay byte-for-byte as given and in their order; the question, situation, selection and
 * instruction are never changed. The admitted pack and the first source are never dropped. Returns null when the
 * prompt is still over budget with only those left, or cannot be read, so the call fails closed with no request.
 * Other providers never call this.
 */
type GroqAdjudicationFit =
  | { ok: true; prompt: string; droppedUnits: number }
  | { ok: false; sourceUnits: number };

function fitAdjudication(systemInstruction: string, prompt: string): GroqAdjudicationFit {
  if (estimateGroqTokens(systemInstruction, prompt) <= GROQ_ADJUDICATION_INPUT_BUDGET) return { ok: true, prompt, droppedUnits: 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(prompt) as unknown;
  } catch {
    return { ok: false, sourceUnits: 0 };
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.sources)) return { ok: false, sourceUnits: 0 };
  const sources = parsed.sources as unknown[];
  const floor = keptSourceFloor(parsed, sources);
  for (let keep = sources.length - 1; keep >= floor; keep -= 1) {
    const fitted = JSON.stringify({ ...parsed, sources: sources.slice(0, keep) });
    if (estimateGroqTokens(systemInstruction, fitted) <= GROQ_ADJUDICATION_INPUT_BUDGET) {
      return { ok: true, prompt: fitted, droppedUnits: sources.length - keep };
    }
  }
  return { ok: false, sourceUnits: sources.length };
}

export function fitGroqAdjudicationPrompt(systemInstruction: string, prompt: string): string | null {
  const fit = fitAdjudication(systemInstruction, prompt);
  return fit.ok ? fit.prompt : null;
}

/**
 * Only adjudication calls carry a candidate list to fit. Every other Groq call is sent as given. The fit is reported
 * to the caller as counts only. A refusal is logged under its own input_budget class with the source-unit count, and
 * never with prompt, question or source text.
 */
function groqPrompt(request: {
  task: AiTask;
  systemInstruction: string;
  prompt: string;
  onGroqInputFit?: AiGenerateJsonRequest["onGroqInputFit"];
}): string {
  if (request.task !== "scenario.adjudication") return request.prompt;
  const fit = fitAdjudication(request.systemInstruction, request.prompt);
  if (!fit.ok) {
    logger({ provider: "groq", statusClass: "input_budget", retryAfterMs: null, sourceUnits: fit.sourceUnits });
    request.onGroqInputFit?.({ droppedUnits: 0, refused: true });
    throw inputBudgetFailure();
  }
  request.onGroqInputFit?.({ droppedUnits: fit.droppedUnits, refused: false });
  return fit.prompt;
}

export async function generateJson<T>(
  request: AiGenerateJsonRequest,
  fetchImpl: FetchLike = platformFetch(),
): Promise<T> {
  const { key, model } = requireConfig();
  const prompt = groqPrompt(request);
  const budget = adoptQuestionBudget(request);
  return withRetries({
    task: request.task,
    drafting: false,
    model,
    hooks: request,
    wrapped: request.groqWrappedRetry,
    budget,
    run: async (signal) => {
      const response = await postChat({
        key,
        body: chatBody({
          task: request.task,
          model,
          systemInstruction: request.systemInstruction,
          prompt,
          temperature: request.temperature,
          stream: false,
        }),
        signal,
        fetchImpl,
        budget,
      });
      const payload = await readJson(response);
      let parsed: unknown;
      try {
        parsed = parseModelJson(completionText(payload));
      } catch (error) {
        if (error instanceof AiProviderError) throw error;
        throw parseFailure();
      }
      if (request.validate) {
        try {
          request.validate(parsed);
        } catch {
          throw parseFailure();
        }
      }
      return parsed as T;
    },
  });
}

export async function streamText(
  request: AiStreamTextRequest,
  fetchImpl: FetchLike = platformFetch(),
): Promise<string> {
  const { key, model } = requireConfig();
  const prompt = groqPrompt(request);
  const budget = adoptQuestionBudget(request);
  if (!request.onChunk) {
    return withRetries({
      task: request.task,
      drafting: true,
      model,
      hooks: request,
      wrapped: request.groqWrappedRetry,
      budget,
      run: async (signal) => {
        const response = await postChat({
          key,
          body: chatBody({
            task: request.task,
            model,
            systemInstruction: request.systemInstruction,
            prompt,
            temperature: request.temperature,
            stream: false,
          }),
          signal,
          fetchImpl,
          budget,
        });
        const payload = await readJson(response);
        return completionText(payload);
      },
    });
  }
  let emittedText = false;
  return withRetries({
    task: request.task,
    drafting: true,
    model,
    hooks: request,
    wrapped: request.groqWrappedRetry,
    budget,
    emitted: () => emittedText,
    run: async (signal) => {
      emittedText = false;
      const response = await postChat({
        key,
        body: chatBody({
          task: request.task,
          model,
          systemInstruction: request.systemInstruction,
          prompt,
          temperature: request.temperature,
          stream: true,
        }),
        signal,
        fetchImpl,
        budget,
      });
      return consumeSse(response, (text) => {
        emittedText = true;
        request.onChunk?.(text);
      });
    },
  });
}
