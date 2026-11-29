import { AiProviderError } from "./errors";
import type { AiGenerateJsonRequest, AiStreamTextRequest, AiTask, ProviderAttempt } from "./types";

const PROVIDER_ID = "groq";
const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

/** Same retry bound as the OpenAI-compatible provider: two retries after the first attempt. */
const MAX_RETRIES = 2;
const INITIAL_BACKOFF_MS = 700;
const MAX_BACKOFF_MS = 2500;

/** Same default durations and budget margin as the Cloudflare fetch provider. Not read from its env vars. */
const JSON_TIMEOUT_MS = 30_000;
const DRAFT_TIMEOUT_MS = 75_000;
const REQUEST_BUDGET_MARGIN_MS = 1_000;

/** Allowed model ids. Nothing here is a production default. */
export const GROQ_MODEL_CANDIDATES = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
] as const;

const ALLOWED_MODELS = new Set<string>(GROQ_MODEL_CANDIDATES);

export type GroqStatusClass =
  | "429"
  | "4xx"
  | "5xx"
  | "timeout"
  | "configuration"
  | "transport"
  | "parse";

export type GroqLogRecord = {
  provider: "groq";
  statusClass: GroqStatusClass;
  retryAfterMs: number | null;
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type GroqDetail = {
  statusClass: GroqStatusClass;
  retryAfterMs: number | null;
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

function detail(statusClass: GroqStatusClass, retryAfterMs: number | null): GroqDetail {
  return { statusClass, retryAfterMs };
}

function failure(params: {
  message: string;
  kind: AiProviderError["kind"];
  statusCode?: number | null;
  retryable: boolean;
  rawMessage: string;
  statusClass: GroqStatusClass;
  retryAfterMs: number | null;
}): AiProviderError {
  return new AiProviderError({
    message: params.message,
    kind: params.kind,
    statusCode: params.statusCode ?? null,
    retryable: params.retryable,
    provider: PROVIDER_ID,
    rawMessage: params.rawMessage,
    cause: detail(params.statusClass, params.retryAfterMs),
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
      statusClass === "transport" || statusClass === "parse"
    ) {
      const retryAfterMs = typeof record.retryAfterMs === "number" && Number.isFinite(record.retryAfterMs)
        ? record.retryAfterMs
        : null;
      return { statusClass, retryAfterMs };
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

function httpFailure(status: number, retryAfterMs: number | null): AiProviderError {
  const retryable = status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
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
    rawMessage: `groq_http_${status}`,
    statusClass,
    retryAfterMs,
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

function boundedRetryAfterMs(header: string | null, now: number): number | null {
  if (header === null) return null;
  const trimmed = header.trim();
  let raw: number | null = null;
  if (/^\d{1,6}$/.test(trimmed)) {
    raw = Number(trimmed) * 1000;
  } else {
    const date = Date.parse(trimmed);
    if (!Number.isNaN(date)) raw = Math.max(0, date - now);
  }
  if (raw === null || !Number.isFinite(raw)) return null;
  return Math.min(MAX_BACKOFF_MS, Math.max(0, Math.trunc(raw)));
}

function backoffMs(attempt: number, error?: AiProviderError): number {
  if (error) {
    const retryAfterMs = detailOf(error).retryAfterMs;
    if (retryAfterMs !== null) return retryAfterMs;
  }
  const base = Math.min(INITIAL_BACKOFF_MS * Math.pow(2, attempt), MAX_BACKOFF_MS);
  return base + Math.floor(Math.random() * 250);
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

function completionText(payload: unknown): string {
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

function parseModelJson(text: string): unknown {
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

async function withRetries<T>(params: {
  task: AiTask;
  drafting: boolean;
  model: string;
  hooks: AttemptHooks;
  emitted?: () => boolean;
  run: (signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  let last: AiProviderError | null = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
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
      if (attempt >= MAX_RETRIES) throw last;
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
      if (emitted || !classified.retryable || attempt >= MAX_RETRIES) throw classified;
      params.hooks.onProviderRetry?.();
      await sleepImpl(backoffMs(attempt, classified), params.hooks.signal);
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
  model: string;
  systemInstruction: string;
  prompt: string;
  temperature: number | undefined;
  stream: boolean;
}): string {
  return JSON.stringify({
    model: params.model,
    messages: [
      { role: "system", content: params.systemInstruction },
      { role: "user", content: params.prompt },
    ],
    temperature: params.temperature ?? 0.2,
    stream: params.stream,
  });
}

async function postChat(params: {
  key: string;
  body: string;
  signal: AbortSignal;
  fetchImpl: FetchLike;
}): Promise<Response> {
  let response: Response;
  try {
    response = await params.fetchImpl(ENDPOINT, requestInit(params.key, params.body, params.signal));
  } catch (error) {
    if (isAbortError(error) || callerAborted(params.signal)) throw error;
    throw transportFailure();
  }
  if (!response.ok) {
    const retryAfterMs = boundedRetryAfterMs(response.headers.get("retry-after"), Date.now());
    await discard(response);
    throw httpFailure(response.status, retryAfterMs);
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

export async function generateJson<T>(
  request: AiGenerateJsonRequest,
  fetchImpl: FetchLike = platformFetch(),
): Promise<T> {
  const { key, model } = requireConfig();
  return withRetries({
    task: request.task,
    drafting: false,
    model,
    hooks: request,
    run: async (signal) => {
      const response = await postChat({
        key,
        body: chatBody({
          model,
          systemInstruction: request.systemInstruction,
          prompt: request.prompt,
          temperature: request.temperature,
          stream: false,
        }),
        signal,
        fetchImpl,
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
  if (!request.onChunk) {
    return withRetries({
      task: request.task,
      drafting: true,
      model,
      hooks: request,
      run: async (signal) => {
        const response = await postChat({
          key,
          body: chatBody({
            model,
            systemInstruction: request.systemInstruction,
            prompt: request.prompt,
            temperature: request.temperature,
            stream: false,
          }),
          signal,
          fetchImpl,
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
    emitted: () => emittedText,
    run: async (signal) => {
      emittedText = false;
      const response = await postChat({
        key,
        body: chatBody({
          model,
          systemInstruction: request.systemInstruction,
          prompt: request.prompt,
          temperature: request.temperature,
          stream: true,
        }),
        signal,
        fetchImpl,
      });
      return consumeSse(response, (text) => {
        emittedText = true;
        request.onChunk?.(text);
      });
    },
  });
}
