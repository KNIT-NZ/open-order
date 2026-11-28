import assert from "node:assert/strict";
import test from "node:test";
import { FinishReason, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { AiProviderError } from "../lib/ai/errors";
import {
  assertGeminiFinished,
  GEMINI_MAX_OUTPUT_TOKENS,
  GEMINI_MIN_OUTPUT_TOKENS,
  geminiGenerationConfig,
  geminiSdkClientOptions,
} from "../lib/ai/gemini";

test("each task gets its cap and LOW thinking on both chain models", () => {
  for (const model of ["gemini-3.6-flash", "gemini-3.5-flash-lite"]) {
    assert.deepEqual(geminiGenerationConfig("query.plan", model, {}),
      { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
    assert.deepEqual(geminiGenerationConfig("answer.generate", model, {}),
      { maxOutputTokens: 3072, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
    assert.equal(geminiGenerationConfig("answer.validate", model, {}).maxOutputTokens, 2048);
  }
});

test("valid env overrides apply case-insensitively and caps are clamped", () => {
  const env = {
    GEMINI_THINKING_LEVEL_ANSWER_VALIDATE: " minimal ",
    GEMINI_MAX_OUTPUT_TOKENS_ANSWER_VALIDATE: "1536",
    GEMINI_MAX_OUTPUT_TOKENS_QUERY_PLAN: "10",
    GEMINI_MAX_OUTPUT_TOKENS_ANSWER_GENERATE: "9999999",
  };
  assert.deepEqual(geminiGenerationConfig("answer.validate", "gemini-3.6-flash", env),
    { maxOutputTokens: 1536, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } });
  assert.equal(geminiGenerationConfig("query.plan", "gemini-3.6-flash", env).maxOutputTokens,
    GEMINI_MIN_OUTPUT_TOKENS);
  assert.equal(geminiGenerationConfig("answer.generate", "gemini-3.6-flash", env).maxOutputTokens,
    GEMINI_MAX_OUTPUT_TOKENS);
});

test("invalid env values fall back to the defaults", () => {
  const env = {
    GEMINI_THINKING_LEVEL_QUERY_PLAN: "XHIGH",
    GEMINI_MAX_OUTPUT_TOKENS_QUERY_PLAN: "2k",
    GEMINI_THINKING_LEVEL_ANSWER_REPAIR: "-1",
    GEMINI_MAX_OUTPUT_TOKENS_ANSWER_REPAIR: "-5",
  };
  assert.deepEqual(geminiGenerationConfig("query.plan", "gemini-3.6-flash", env),
    { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
  assert.deepEqual(geminiGenerationConfig("answer.repair", "gemini-3.6-flash", env),
    { maxOutputTokens: 3072, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
});

test("a model without a known level list gets a cap but no thinkingConfig", () => {
  assert.deepEqual(geminiGenerationConfig("query.plan", "gemini-unknown", {}), { maxOutputTokens: 2048 });
});

test("a MAX_TOKENS finish is rejected as a non-retryable parse error", () => {
  assert.throws(() => assertGeminiFinished(FinishReason.MAX_TOKENS), (error: unknown) =>
    error instanceof AiProviderError && error.kind === "parse" && error.retryable === false &&
    error.rawMessage === "gemini_truncated");
  assert.doesNotThrow(() => assertGeminiFinished(FinishReason.STOP));
  assert.doesNotThrow(() => assertGeminiFinished(undefined));
});

test("the SDK client is constructed with HTTP retries off", async () => {
  const stubKey = "oo-stub-key";
  const options = geminiSdkClientOptions(stubKey);
  assert.equal(options.httpOptions, undefined);
  assert.equal(options.apiKey, stubKey);

  const fetches: number[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    fetches.push(1);
    return new Response(JSON.stringify({
      error: { code: 503, message: "unavailable", status: "UNAVAILABLE" },
    }), { status: 503, headers: { "content-type": "application/json" } });
  };
  const logs: string[] = [];
  const originals = {
    log: console.log,
    warn: console.warn,
    error: console.error,
    info: console.info,
    debug: console.debug,
  };
  const sink = (...args: unknown[]) => {
    logs.push(args.map((arg) => typeof arg === "string" ? arg : "").join(" "));
  };
  console.log = sink;
  console.warn = sink;
  console.error = sink;
  console.info = sink;
  console.debug = sink;
  let message = "";
  try {
    const ai = new GoogleGenAI(options);
    await ai.models.generateContent({ model: "gemini-3.6-flash", contents: "ping" });
  } catch (caught) {
    message = caught instanceof Error ? caught.message : "";
  } finally {
    globalThis.fetch = original;
    console.log = originals.log;
    console.warn = originals.warn;
    console.error = originals.error;
    console.info = originals.info;
    console.debug = originals.debug;
  }
  assert.equal(fetches.length, 1);
  assert.equal(message.includes("Retryable HTTP Error"), false);
  assert.equal(message.includes(stubKey), false);
  assert.equal(logs.some((line) => line.includes(stubKey) || line.includes("ping")), false);
});
