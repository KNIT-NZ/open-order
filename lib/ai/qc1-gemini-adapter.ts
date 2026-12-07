/**
 * Thin Gemini adapter for the spike drafter. It follows the lib/ai/gemini.ts call shape (GEMINI_API_KEY, the
 * configured GEMINI_MODEL through the free-tier chain, tester-mode guard and reservation) and adds, in this adapter
 * only: maxOutputTokens 8192, thinkingLevel MINIMAL, responseMimeType application/json and a flat
 * responseJsonSchema. It returns the raw text and the finishReason; it parses nothing. One call per attempt: the
 * per-attempt timer and the single retry live in qc1-timeouts.ts. Never imported by tests with a real client.
 */
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { AiProviderError } from "./errors";
import { geminiFreeTierChain, GEMINI_MODEL } from "./gemini";
import { reserveTesterModelAttempt } from "./tester-admission";
import type { TimedTask } from "./qc1-timeouts";

export const QC1_MAX_OUTPUT_TOKENS = 8192;
export const QC1_MAX_ITEMS = 16;

/** Flat schema, short keys, every field required. The API enforces syntax only; lengths are enforced in code. */
export const QC1_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    bl: { type: "string" },
    items: {
      type: "array",
      maxItems: QC1_MAX_ITEMS,
      items: {
        type: "object",
        properties: {
          k: { type: "string", enum: ["c", "q", "p"] },
          t: { type: "string" },
          u: { type: "string" },
          l: { type: "string" },
          s: { type: "string" },
          u2: { type: "string" },
          l2: { type: "string" },
          s2: { type: "string" },
        },
        required: ["k", "t", "u", "l", "s", "u2", "l2", "s2"],
        additionalProperties: false,
      },
    },
  },
  required: ["bl", "items"],
  additionalProperties: false,
} as const;

/** Token counts from usageMetadata: numbers only, null when absent or not a non-negative integer. */
export type UsageCounts = {
  promptTokens: number | null;
  candidatesTokens: number | null;
  thoughtsTokens: number | null;
  cachedTokens: number | null;
  totalTokens: number | null;
};
export type DraftTransportResult = { text: string; finishReason: string | null; usage?: UsageCounts | null };

const count = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null);

/** Numbers only from a usageMetadata object; anything else (details, modality names) is ignored. */
export function readUsage(metadata: unknown): UsageCounts | null {
  if (!metadata || typeof metadata !== "object") return null;
  const record = metadata as Record<string, unknown>;
  return {
    promptTokens: count(record.promptTokenCount),
    candidatesTokens: count(record.candidatesTokenCount),
    thoughtsTokens: count(record.thoughtsTokenCount),
    cachedTokens: count(record.cachedContentTokenCount),
    totalTokens: count(record.totalTokenCount),
  };
}

/** finishReason as a code: upper-case letters and underscores only, else UNRECOGNISED; null when absent. */
export function finishReasonCode(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === "string" && /^[A-Z][A-Z_]{0,39}$/.test(value) ? value : "UNRECOGNISED";
}
export type DraftRequest = { systemInstruction: string; prompt: string; signal: AbortSignal; task: TimedTask };
export type DraftCaller = (request: DraftRequest) => Promise<DraftTransportResult>;

type GenerateClient = { models: { generateContent: (request: Record<string, unknown>) => Promise<unknown> } };

/** The exact request body the adapter sends. Pure, so tests can pin it with no call. */
export function qc1GeminiRequest(model: string, request: Omit<DraftRequest, "task">): Record<string, unknown> {
  return {
    model,
    contents: request.prompt,
    config: {
      systemInstruction: request.systemInstruction,
      temperature: 0.2,
      maxOutputTokens: QC1_MAX_OUTPUT_TOKENS,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      responseMimeType: "application/json",
      responseJsonSchema: QC1_RESPONSE_SCHEMA,
      abortSignal: request.signal,
    },
  };
}

/** finishReason and text of a generateContent response, read defensively. */
export function readGeminiResponse(response: unknown): DraftTransportResult {
  const record = (response ?? {}) as { text?: unknown; candidates?: Array<{ finishReason?: unknown }>; usageMetadata?: unknown };
  const finish = record.candidates?.[0]?.finishReason;
  let text = "";
  try {
    text = typeof record.text === "string" ? record.text : "";
  } catch {
    text = "";
  }
  return { text, finishReason: typeof finish === "string" ? finish : null, usage: readUsage(record.usageMetadata) };
}

async function defaultClient(): Promise<GenerateClient> {
  if (process.env.OPEN_ORDER_INFERENCE_MODE?.trim() === "zero-billed-test" && GEMINI_MODEL !== "gemini-3.5-flash-lite") {
    throw new Error("Tester mode rejected a non-allowlisted Gemini model.");
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AiProviderError({ message: "Missing GEMINI_API_KEY in server environment.", kind: "configuration", retryable: false });
  }
  await reserveTesterModelAttempt();
  return new GoogleGenAI({ apiKey }) as unknown as GenerateClient;
}

export function makeGeminiDraftCaller(deps: { client?: () => Promise<GenerateClient>; model?: string } = {}): DraftCaller {
  return async (request) => {
    const client = await (deps.client ?? defaultClient)();
    const model = deps.model ?? geminiFreeTierChain()[0];
    const response = await client.models.generateContent(qc1GeminiRequest(model, request));
    return readGeminiResponse(response);
  };
}
