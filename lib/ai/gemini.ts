import { reserveTesterModelAttempt } from "./tester-admission";
// lib/ai/gemini.ts
import { GoogleGenAI } from "@google/genai";
import { AiProviderError } from "./errors";
import { runClaimValidationWithRetry } from "./provider-resilience";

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

/** See ProviderAttempt in lib/ai/types.ts. `other` is every failure that is not 429, 5xx, or timeout. */
export type ProviderAttemptOutcome = "ok" | "429" | "5xx" | "timeout" | "other";

export function providerAttemptOutcome(error: unknown, signal?: AbortSignal): ProviderAttemptOutcome {
  if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) return "timeout";
  const classified = error instanceof AiProviderError ? error : classifyError(error);
  if (classified.kind === "rate_limited" || classified.statusCode === 429) return "429";
  if (classified.statusCode !== null && classified.statusCode >= 500 && classified.statusCode <= 599) return "5xx";
  return "other";
}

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
  return new GoogleGenAI({ apiKey });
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

/**
 * End index (exclusive) of the balanced JSON value opening at `start`, or
 * "invalid" when a closer does not match, or "open" when the text ends first.
 * Brackets inside double-quoted strings, including escaped quotes, are ignored.
 */
function balancedEnd(text: string, start: number): number | "invalid" | "open" {
  const closers: string[] = [];
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") inString = true;
    else if (char === "{") closers.push("}");
    else if (char === "[") closers.push("]");
    else if (char === "}" || char === "]") {
      if (closers.pop() !== char) return "invalid";
      if (closers.length === 0) return index + 1;
    }
  }
  return "open";
}

/**
 * The first balanced JSON value in a model reply, ignoring fences, preamble
 * and trailing prose. A balanced span that does not parse (bracketed prose)
 * is skipped whole, so nothing inside it is taken instead. A value cut off
 * before it closes, or with a mismatched closer, is never repaired: the reply
 * is returned as is and fails to parse. An array whose only element is an
 * object yields that object; any other array is returned as is.
 */
export function extractLikelyJson(input: string): string {
  const cleaned = stripCodeFences(input);
  let from = 0;
  for (;;) {
    const brace = cleaned.indexOf("{", from);
    const bracket = cleaned.indexOf("[", from);
    const start = brace < 0 ? bracket : bracket < 0 ? brace : Math.min(brace, bracket);
    if (start < 0) return cleaned;
    const end = balancedEnd(cleaned, start);
    if (end === "open" || end === "invalid") return cleaned;
    const candidate = cleaned.slice(start, end);
    let value: unknown;
    try {
      value = JSON.parse(candidate);
    } catch {
      from = end;
      continue;
    }
    if (Array.isArray(value) && value.length === 1 && isJsonObject(value[0])) return JSON.stringify(value[0]);
    return candidate;
  }
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

/**
 * One call per model. Provider retries are runClaimValidationWithRetry, not this
 * loop. `sleep` and `onRetry` remain so existing callers still type-check.
 * A 429 or 5xx moves to the next allow-listed model. A 400, JSON parse, or schema
 * mismatch falls through once. 401, 403 and 404 throw this model's error.
 * A timeout, or a failure after streamed text was sent, is not tried again.
 */
export async function runGeminiChain<T>(
  operation: (model: string) => Promise<T>,
  hooks?: {
    sleep?: (ms: number) => Promise<void>;
    onRetry?: () => void;
    signal?: AbortSignal;
    onAttempt?: (attempt: { model: string; outcome: ProviderAttemptOutcome }) => void;
    onAttemptStart?: (model: string) => void;
    /** True once a streamed chunk was handed to the caller. */
    chunkSent?: () => boolean;
  },
): Promise<T> {
  const chain = geminiFreeTierChain();
  let lastError: AiProviderError | null = null;
  for (const model of chain) {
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
      if (outcome === "timeout" || hooks?.chunkSent?.()) throw error;
      const classified = classifyError(error);
      lastError = classified;
      if (classified.kind === "configuration") throw classified;
      const rateLimited = outcome === "429";
      const structuredFallback = outcome === "other" && (classified.statusCode === 400 || classified.kind === "parse");
      if (rateLimited || classified.retryable || structuredFallback) continue;
      throw classified;
    }
  }
  throw lastError ?? new AiProviderError({
    message: "The AI provider failed after retries.",
    kind: "unknown",
    retryable: false,
    provider: "gemini",
  });
}

/**
 * Hands one non-empty stream chunk to the user, and records that before the callback runs.
 * @internal Exported for the single-retry tests. Production calls stay in this module.
 */
export function deliverStreamChunk(
  text: string,
  onChunk: ((text: string) => void) | undefined,
  markSent: () => void,
): void {
  if (!text) return;
  markSent();
  onChunk?.(text);
}

export async function generateJson<T>({
  systemInstruction,
  prompt,
  temperature = 0.2,
  onProviderRetry,
  onProviderAttempt,
  onProviderAttemptStart,
  signal,
  validate,
  deadlineAt,
  retryOwned,
}: {
  systemInstruction: string;
  prompt: string;
  temperature?: number;
  onProviderRetry?: () => void;
  onProviderAttempt?: (attempt: { model: string; outcome: ProviderAttemptOutcome }) => void;
  onProviderAttemptStart?: (model: string) => void;
  signal?: AbortSignal;
  validate?: (value: unknown) => void;
  /** Absolute answer-stream deadline. Ignored when a caller already owns the retry. */
  deadlineAt?: number;
  /** The answer route already retries this call. Do not start another. */
  retryOwned?: boolean;
}): Promise<T> {
  const startedAt = Date.now();
  const outcome = await runClaimValidationWithRetry({
    requestStartedAt: startedAt,
    deadlineAt,
    retryOwned,
    signal,
    onRetry: onProviderRetry,
    invoke: () => runGeminiChain(async (model) => {
    const gemini = await getClient();

    const response = await gemini.models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction,
        temperature,
        responseMimeType: "application/json",
        abortSignal: signal,
      },
    });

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
  }, { onAttempt: onProviderAttempt, onAttemptStart: onProviderAttemptStart, signal }),
  });
  return outcome.value;
}

export async function streamText({
  systemInstruction,
  prompt,
  temperature = 0.2,
  onChunk,
  onProviderRetry,
  onProviderAttempt,
  onProviderAttemptStart,
  signal,
  deadlineAt,
  retryOwned,
}: {
  systemInstruction: string;
  prompt: string;
  temperature?: number;
  onChunk?: (text: string) => void;
  onProviderRetry?: () => void;
  onProviderAttempt?: (attempt: { model: string; outcome: ProviderAttemptOutcome }) => void;
  onProviderAttemptStart?: (model: string) => void;
  signal?: AbortSignal;
  /** Absolute answer-stream deadline. Ignored when a caller already owns the retry. */
  deadlineAt?: number;
  /** The answer route already retries this call. Do not start another. */
  retryOwned?: boolean;
}): Promise<string> {
  const startedAt = Date.now();
  let streamedToUser = false;
  const outcome = await runClaimValidationWithRetry({
    requestStartedAt: startedAt,
    deadlineAt,
    retryOwned,
    signal,
    phase: "drafting",
    onRetry: onProviderRetry,
    emitted: () => streamedToUser,
    invoke: () => runGeminiChain(async (model) => {
    const gemini = await getClient();

    // The answer route has no onChunk consumer: avoid an unnecessary streaming
    // transport while retaining true streaming for callers that request it.
    if (!onChunk) {
      const response = await gemini.models.generateContent({
        model,
        contents: prompt,
        config: { systemInstruction, temperature, abortSignal: signal },
      });
      return response.text ?? "";
    }

    const response = await gemini.models.generateContentStream({
      model,
      contents: prompt,
      config: { systemInstruction, temperature, abortSignal: signal },
    });

    let fullText = "";

    for await (const chunk of response) {
      const text = chunk.text ?? "";
      if (!text) continue;

      fullText += text;
      deliverStreamChunk(text, onChunk, () => { streamedToUser = true; });
    }

    return fullText;
  }, {
    onAttempt: onProviderAttempt,
    onAttemptStart: onProviderAttemptStart,
    signal,
    chunkSent: () => streamedToUser,
  }),
  });
  return outcome.value;
}
