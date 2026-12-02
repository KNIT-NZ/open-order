import { reserveTesterModelAttempt } from "./tester-admission";
// lib/ai/gemini.ts
import {
  FinishReason,
  GoogleGenAI,
  ThinkingLevel,
  type GenerateContentParameters,
  type GoogleGenAIOptions,
} from "@google/genai";
import { AiProviderError } from "./errors";
import type { AiTask } from "./types";

export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

/** Explicit allow-list. gemini-3.5-flash-lite is the only Gemini model. */
export const GEMINI_FREE_TIER_ALLOWLIST = ["gemini-3.5-flash-lite"] as const;

const MODEL_ID = /^gemini-[a-z0-9][a-z0-9._-]{0,60}$/i;

export function geminiAllowList(): string[] {
  const raw = process.env.GEMINI_FREE_TIER_MODELS ?? GEMINI_FREE_TIER_ALLOWLIST.join(",");
  const allowed = new Set<string>(GEMINI_FREE_TIER_ALLOWLIST);
  return raw.split(",").map((model) => model.trim()).filter((model) => allowed.has(model) && MODEL_ID.test(model));
}

/** Tester mode stays on the pinned model. Otherwise the configured model, or flash-lite, is primary. */
export function geminiFreeTierChain(): string[] {
  if (process.env.OPEN_ORDER_INFERENCE_MODE?.trim() === "zero-billed-test") {
    return [GEMINI_MODEL];
  }
  const allow = geminiAllowList();
  const allowSet = new Set(allow.length > 0 ? allow : GEMINI_FREE_TIER_ALLOWLIST);
  const preferred = process.env.GEMINI_MODEL?.trim();
  const primary = preferred && allowSet.has(preferred) ? preferred : "gemini-3.5-flash-lite";
  const chain = allowSet.has(primary) ? [primary] : [];
  for (const model of allowSet) if (!chain.includes(model)) chain.push(model);
  return chain.length > 0 ? chain : ["gemini-3.5-flash-lite"];
}

/**
 * Per-task output cap and thinking level. Thinking tokens count toward
 * maxOutputTokens, so each cap includes thinking headroom.
 * Env: GEMINI_MAX_OUTPUT_TOKENS_<TASK> and GEMINI_THINKING_LEVEL_<TASK>,
 * where <TASK> is the task id upper-cased with "." as "_" (e.g. ANSWER_VALIDATE).
 * scenario.adjudication and answer.validate: GEMINI_THINKING_ADJ_VALIDATE is the
 * only gate. Unless it is "low" (trimmed, case-insensitive), send no
 * thinkingConfig, even when GEMINI_THINKING_LEVEL_<TASK> is set. When it is
 * "low", that per-task level applies, otherwise LOW. Other tasks keep the
 * level below.
 */
export const GEMINI_TASK_GENERATION: Record<AiTask, { maxOutputTokens: number; thinkingLevel: ThinkingLevel }> = {
  "query.plan": { maxOutputTokens: 2048, thinkingLevel: ThinkingLevel.LOW },
  "scenario.adjudication": { maxOutputTokens: 2048, thinkingLevel: ThinkingLevel.LOW },
  "source.recovery": { maxOutputTokens: 2048, thinkingLevel: ThinkingLevel.LOW },
  "answer.generate": { maxOutputTokens: 3072, thinkingLevel: ThinkingLevel.LOW },
  "answer.validate": { maxOutputTokens: 2048, thinkingLevel: ThinkingLevel.LOW },
  "answer.repair": { maxOutputTokens: 3072, thinkingLevel: ThinkingLevel.LOW },
};
export const GEMINI_MIN_OUTPUT_TOKENS = 256;
export const GEMINI_MAX_OUTPUT_TOKENS = 65_536;

/** Levels each allowlisted model accepts (Gemini thinking guide, checked 2026-11-29). */
const GEMINI_THINKING_LEVELS: Record<string, readonly ThinkingLevel[]> = {
  "gemini-3.6-flash": [ThinkingLevel.MINIMAL, ThinkingLevel.LOW, ThinkingLevel.MEDIUM, ThinkingLevel.HIGH],
  "gemini-3.5-flash-lite": [ThinkingLevel.MINIMAL, ThinkingLevel.LOW, ThinkingLevel.MEDIUM, ThinkingLevel.HIGH],
};

const warnedEnv = new Set<string>();
function warnOnce(name: string): void {
  if (warnedEnv.has(name)) return;
  warnedEnv.add(name);
  console.warn(`${name} is not a valid value; using the default.`);
}

export function geminiGenerationConfig(
  task: AiTask,
  model: string,
  env: Record<string, string | undefined> = process.env,
): { maxOutputTokens: number; thinkingConfig?: { thinkingLevel: ThinkingLevel } } {
  const defaults = GEMINI_TASK_GENERATION[task] ?? GEMINI_TASK_GENERATION["answer.generate"];
  const key = task.replace(/\./g, "_").toUpperCase();
  const capName = `GEMINI_MAX_OUTPUT_TOKENS_${key}`;
  const rawCap = env[capName]?.trim() ?? "";
  let maxOutputTokens = defaults.maxOutputTokens;
  if (rawCap) {
    if (/^\d{1,7}$/.test(rawCap)) {
      maxOutputTokens = Math.min(GEMINI_MAX_OUTPUT_TOKENS, Math.max(GEMINI_MIN_OUTPUT_TOKENS, Number(rawCap)));
    } else {
      warnOnce(capName);
    }
  }
  const supported = GEMINI_THINKING_LEVELS[model];
  // thinkingConfig on a model without thinking is an API error, so an unknown model gets none.
  if (!supported) return { maxOutputTokens };
  if ((task === "scenario.adjudication" || task === "answer.validate") &&
      env.GEMINI_THINKING_ADJ_VALIDATE?.trim().toLowerCase() !== "low") {
    return { maxOutputTokens };
  }
  const levelName = `GEMINI_THINKING_LEVEL_${key}`;
  const rawLevel = env[levelName]?.trim().toUpperCase() ?? "";
  let thinkingLevel = defaults.thinkingLevel;
  if (rawLevel) {
    const parsed = (ThinkingLevel as Record<string, string>)[rawLevel] as ThinkingLevel | undefined;
    if (parsed && supported.includes(parsed)) thinkingLevel = parsed;
    else warnOnce(levelName);
  }
  if (!supported.includes(thinkingLevel)) return { maxOutputTokens };
  return { maxOutputTokens, thinkingConfig: { thinkingLevel } };
}

const NON_SERVABLE_FINISH: Partial<Record<FinishReason, { rawMessage: string; message: string }>> = {
  [FinishReason.MAX_TOKENS]: {
    rawMessage: "gemini_truncated",
    message: "The AI provider response was truncated.",
  },
  [FinishReason.SAFETY]: {
    rawMessage: "gemini_safety",
    message: "The AI provider stopped for a safety reason.",
  },
  [FinishReason.RECITATION]: {
    rawMessage: "gemini_recitation",
    message: "The AI provider stopped for a recitation reason.",
  },
  [FinishReason.OTHER]: {
    rawMessage: "gemini_other",
    message: "The AI provider stopped for an unspecified reason.",
  },
};

function geminiNotServable(rawMessage: string, message: string): AiProviderError {
  return new AiProviderError({
    message,
    kind: "parse",
    retryable: false,
    provider: "gemini",
    rawMessage,
  });
}

/** A blocked or truncated stop is never served. A parse error falls through the model chain. */
export function assertGeminiFinished(finishReason: FinishReason | undefined): void {
  const blocked = finishReason ? NON_SERVABLE_FINISH[finishReason] : undefined;
  if (blocked) throw geminiNotServable(blocked.rawMessage, blocked.message);
}

/** No candidate is the same class of failure as a blocked finish reason. */
export function assertGeminiCandidates(
  candidates: ReadonlyArray<{ finishReason?: FinishReason } | undefined> | null | undefined,
): void {
  const candidate = candidates?.[0];
  if (!candidate) {
    throw geminiNotServable("gemini_empty_candidates", "The AI provider returned no candidate.");
  }
  assertGeminiFinished(candidate.finishReason);
}

export type GeminiModelResponse = {
  text?: string;
  candidates?: Array<{ finishReason?: FinishReason } | undefined>;
};

/** Test seam. Production omits it and constructs the SDK client. */
export type GeminiContentModels = {
  generateContent: (params: GenerateContentParameters) => Promise<GeminiModelResponse>;
  generateContentStream: (
    params: GenerateContentParameters,
  ) => Promise<AsyncIterable<GeminiModelResponse>>;
};

async function contentModels(override?: GeminiContentModels): Promise<GeminiContentModels> {
  if (override) return override;
  const gemini = await getClient();
  return {
    generateContent: (params) => gemini.models.generateContent(params),
    generateContentStream: (params) => gemini.models.generateContentStream(params),
  };
}

/** See ProviderAttempt in lib/ai/types.ts. `other` is every failure that is not 429, 5xx, or timeout. */
export type ProviderAttemptOutcome = "ok" | "429" | "5xx" | "timeout" | "other";

export function providerAttemptOutcome(error: unknown, signal?: AbortSignal): ProviderAttemptOutcome {
  if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) return "timeout";
  const classified = error instanceof AiProviderError ? error : classifyError(error);
  if (classified.kind === "rate_limited" || classified.statusCode === 429) return "429";
  if (classified.statusCode !== null && classified.statusCode >= 500 && classified.statusCode <= 599) return "5xx";
  return "other";
}

// Disable application-managed retries for the zero-billed tester mode.
// SDK HTTP retries stay off: geminiSdkClientOptions omits retryOptions.
const GEMINI_MAX_RETRIES =
  process.env.OPEN_ORDER_INFERENCE_MODE?.trim() === "zero-billed-test" ? 0 : 2;
const GEMINI_INITIAL_BACKOFF_MS = 700;
const GEMINI_MAX_BACKOFF_MS = 2500;

export { AiProviderError } from "./errors";
export type { AiErrorKind } from "./errors";

function getApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new AiProviderError({
      message: "Missing GEMINI_API_KEY in server environment.",
      kind: "configuration",
      retryable: false,
    });
  }

  return apiKey;
}

async function getClient(): Promise<GoogleGenAI> {
  // Defence in depth if a future caller imports the Gemini adapter directly.
  if (process.env.OPEN_ORDER_INFERENCE_MODE?.trim() === "zero-billed-test") {
    if (GEMINI_MODEL !== "gemini-3.5-flash-lite") {
      throw new Error("Tester mode rejected a non-allowlisted Gemini model.");
    }
  }
  const apiKey = getApiKey();
  await reserveTesterModelAttempt();
  return new GoogleGenAI(geminiSdkClientOptions(apiKey));
}

/**
 * SDK 1.48.0 retries only when `httpOptions.retryOptions` is set. Omitting it
 * keeps a single fetch and preserves the provider ApiError. Passing attempts
 * of 0 or 1 would switch that call onto p-retry and replace the status code.
 */
export function geminiSdkClientOptions(apiKey: string): GoogleGenAIOptions {
  return { apiKey };
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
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
  if (objectStart >= 0 && objectEnd > objectStart) {
    return cleaned.slice(objectStart, objectEnd + 1);
  }

  const arrayStart = cleaned.indexOf("[");
  const arrayEnd = cleaned.lastIndexOf("]");
  if (arrayStart >= 0 && arrayEnd > arrayStart) {
    return cleaned.slice(arrayStart, arrayEnd + 1);
  }

  return cleaned;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeBackoffMs(attempt: number): number {
  const base = Math.min(
    GEMINI_INITIAL_BACKOFF_MS * Math.pow(2, attempt),
    GEMINI_MAX_BACKOFF_MS,
  );

  const jitter = Math.floor(Math.random() * 250);
  return base + jitter;
}

function safeJsonParse(input: string): unknown | null {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

function extractStatusCode(error: unknown): number | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object" && !seen.has(current); depth += 1) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    const nested = record.error && typeof record.error === "object"
      ? record.error as Record<string, unknown> : null;
    for (const raw of [record.status, record.statusCode, nested?.code]) {
      const status = typeof raw === "number" ? raw :
        typeof raw === "string" && /^[45]\d\d$/.test(raw) ? Number(raw) : null;
      if (status !== null && Number.isInteger(status) && status >= 400 && status <= 599) return status;
    }
    current = record.cause;
  }
  // Some SDK versions embed only a JSON error body in the exception message.
  const message = error instanceof Error ? error.message : "";
  const parsed = safeJsonParse(message);
  if (parsed && typeof parsed === "object" && "error" in parsed &&
      parsed.error && typeof parsed.error === "object" && "code" in parsed.error) {
    const code = parsed.error.code;
    if (typeof code === "number" && Number.isInteger(code) && code >= 400 && code <= 599) return code;
  }
  return null;
}

function extractErrorCode(error: unknown): string | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object" && !seen.has(current); depth += 1) {
    seen.add(current);
    const value = current as Record<string, unknown>;
    const nested = value.error && typeof value.error === "object"
      ? value.error as Record<string, unknown> : null;
    for (const raw of [value.code, value.status, nested?.status, nested?.code]) {
      if (typeof raw === "string" && /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(raw)) return raw.toUpperCase();
    }
    current = value.cause;
  }
  return null;
}

function extractRawMessage(error: unknown): string {
  if (error instanceof Error && typeof error.message === "string") {
    return error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function isRetryableStatus(statusCode: number | null): boolean {
  return (
    statusCode === 429 ||
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504
  );
}

function classifyError(error: unknown): AiProviderError {
  if (error instanceof AiProviderError) return error;
  const rawMessage = extractRawMessage(error);
  const statusCode = extractStatusCode(error);
  const errorCode = extractErrorCode(error);
  const codeTransient = errorCode !== null && ["UNAVAILABLE", "RESOURCE_EXHAUSTED",
    "DEADLINE_EXCEEDED", "ECONNRESET", "ETIMEDOUT", "EAI_AGAIN"].includes(errorCode);
  const retryable = isRetryableStatus(statusCode) || codeTransient;
  if (statusCode === 429 || errorCode === "RESOURCE_EXHAUSTED") {
    return new AiProviderError({ message: "The AI model is temporarily rate limited. Please try again.",
      kind: "rate_limited", statusCode, retryable: true, provider: "gemini", rawMessage, cause: error });
  }
  if (statusCode === 503 || errorCode === "UNAVAILABLE") {
    return new AiProviderError({ message: "The AI provider is temporarily unavailable.",
      kind: "unavailable", statusCode, retryable: true, provider: "gemini", rawMessage, cause: error });
  }
  if (retryable) {
    return new AiProviderError({ message: "The AI provider is temporarily unavailable.",
      kind: "upstream", statusCode, retryable: true, provider: "gemini", rawMessage, cause: error });
  }
  if (statusCode !== null) {
    return new AiProviderError({ message: statusCode === 404
      ? `The configured Gemini model "${GEMINI_MODEL}" was not found or is unavailable.`
      : `The AI provider returned HTTP ${statusCode}.`, kind: "upstream", statusCode,
      retryable: false, provider: "gemini", rawMessage, cause: error });
  }
  if (rawMessage.includes("Missing GEMINI_API_KEY") || rawMessage.includes("server environment")) {
    return new AiProviderError({ message: "AI model configuration is missing on the server.",
      kind: "configuration", provider: "gemini", retryable: false, rawMessage, cause: error });
  }
  return new AiProviderError({ message: "An unexpected AI provider error occurred.",
    kind: "unknown", provider: "gemini", retryable: false, rawMessage, cause: error });
}

export async function runGeminiChain<T>(
  operation: (model: string) => Promise<T>,
  hooks?: {
    sleep?: (ms: number) => Promise<void>;
    onRetry?: () => void;
    signal?: AbortSignal;
    onAttempt?: (attempt: { model: string; outcome: ProviderAttemptOutcome }) => void;
    onAttemptStart?: (model: string) => void;
  },
): Promise<T> {
  const pause = hooks?.sleep ?? sleep;
  const chain = geminiFreeTierChain();
  let lastError: AiProviderError | null = null;
  for (const model of chain) {
    if (hooks?.signal?.aborted) {
      hooks.onAttemptStart?.(model);
      hooks.onAttempt?.({ model, outcome: "timeout" });
      throw new DOMException("The answer deadline elapsed.", "AbortError");
    }
    const attempts = GEMINI_MAX_RETRIES > 0 ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (hooks?.signal?.aborted) {
        hooks.onAttemptStart?.(model);
        hooks.onAttempt?.({ model, outcome: "timeout" });
        throw new DOMException("The answer deadline elapsed.", "AbortError");
      }
      hooks?.onAttemptStart?.(model);
      try {
        const value = await operation(model);
        hooks?.onAttempt?.({ model, outcome: "ok" });
        return value;
      } catch (error) {
        const outcome = providerAttemptOutcome(error, hooks?.signal);
        hooks?.onAttempt?.({ model, outcome });
        if (outcome === "timeout") throw error;
        const classified = classifyError(error);
        lastError = classified;
        if (classified.kind === "configuration") throw classified;
        const rateLimited = outcome === "429";
        if (classified.retryable && attempt + 1 < attempts) {
          hooks?.onRetry?.();
          await pause(computeBackoffMs(attempt));
          continue;
        }
        // 429/5xx move on after the same-model retry. A 400, JSON parse, or schema
        // mismatch falls through once. 401, 403 and 404 throw this model's error.
        const structuredFallback = outcome === "other" && (classified.statusCode === 400 || classified.kind === "parse");
        if (rateLimited || classified.retryable || structuredFallback) break;
        throw classified;
      }
    }
  }
  throw lastError ?? new AiProviderError({
    message: "The AI provider failed after retries.",
    kind: "unknown",
    retryable: false,
    provider: "gemini",
  });
}

export async function generateJson<T>({
  task = "answer.validate",
  systemInstruction,
  prompt,
  temperature = 0.2,
  onProviderRetry,
  onProviderAttempt,
  onProviderAttemptStart,
  signal,
  validate,
  contentClient,
}: {
  task?: AiTask;
  systemInstruction: string;
  prompt: string;
  temperature?: number;
  onProviderRetry?: () => void;
  onProviderAttempt?: (attempt: { model: string; outcome: ProviderAttemptOutcome }) => void;
  onProviderAttemptStart?: (model: string) => void;
  signal?: AbortSignal;
  validate?: (value: unknown) => void;
  contentClient?: GeminiContentModels;
}): Promise<T> {
  return runGeminiChain(async (model) => {
    const client = await contentModels(contentClient);

    const response = await client.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction,
        temperature,
        responseMimeType: "application/json",
        abortSignal: signal,
        ...geminiGenerationConfig(task, model),
      },
    });

    assertGeminiCandidates(response.candidates);
    const text = response.text ?? "";
    const jsonText = extractLikelyJson(text);

    let parsed: T;
    try {
      parsed = JSON.parse(jsonText) as T;
    } catch (error) {
      throw new AiProviderError({
        message: "Failed to parse AI JSON response.",
        kind: "parse",
        retryable: false,
        rawMessage: `Raw response:\n${text}\n\nParsed candidate:\n${jsonText}\n\nError: ${
          error instanceof Error ? error.message : String(error)
        }`,
      });
    }
    if (validate) {
      try {
        validate(parsed);
      } catch (error) {
        throw new AiProviderError({
          message: "The model response did not match the required structure.",
          kind: "parse",
          retryable: false,
          rawMessage: error instanceof Error ? error.message : String(error),
          cause: error,
        });
      }
    }
    return parsed;
  }, { onRetry: onProviderRetry, onAttempt: onProviderAttempt, onAttemptStart: onProviderAttemptStart, signal });
}

export async function streamText({
  task = "answer.generate",
  systemInstruction,
  prompt,
  temperature = 0.2,
  onChunk,
  onProviderRetry,
  onProviderAttempt,
  onProviderAttemptStart,
  signal,
  contentClient,
}: {
  task?: AiTask;
  systemInstruction: string;
  prompt: string;
  temperature?: number;
  onChunk?: (text: string) => void;
  onProviderRetry?: () => void;
  onProviderAttempt?: (attempt: { model: string; outcome: ProviderAttemptOutcome }) => void;
  onProviderAttemptStart?: (model: string) => void;
  signal?: AbortSignal;
  contentClient?: GeminiContentModels;
}): Promise<string> {
  return runGeminiChain(async (model) => {
    const client = await contentModels(contentClient);

    // The answer route has no onChunk consumer: avoid an unnecessary streaming
    // transport while retaining true streaming for callers that request it.
    if (!onChunk) {
      const response = await client.generateContent({
        model,
        contents: prompt,
        config: { systemInstruction, temperature, abortSignal: signal, ...geminiGenerationConfig(task, model) },
      });
      assertGeminiCandidates(response.candidates);
      return response.text ?? "";
    }

    const response = await client.generateContentStream({
      model,
      contents: prompt,
      config: { systemInstruction, temperature, abortSignal: signal, ...geminiGenerationConfig(task, model) },
    });

    // Hold text until the finish is known. A blocked stream is then not
    // delivered, and the model chain can fall through without serving it.
    let finishReason: FinishReason | undefined;
    let sawCandidate = false;
    const pending: string[] = [];

    for await (const chunk of response) {
      const candidate = chunk.candidates?.[0];
      if (candidate) sawCandidate = true;
      finishReason = candidate?.finishReason ?? finishReason;
      const text = chunk.text ?? "";
      if (text) pending.push(text);
    }

    if (!sawCandidate) {
      throw geminiNotServable("gemini_empty_candidates", "The AI provider returned no candidate.");
    }
    assertGeminiFinished(finishReason);
    for (const text of pending) onChunk?.(text);
    return pending.join("");
  }, { onRetry: onProviderRetry, onAttempt: onProviderAttempt, onAttemptStart: onProviderAttemptStart, signal });
}
