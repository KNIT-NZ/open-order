import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { FinishReason, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { AiProviderError } from "../lib/ai/errors";
import { generateJson as routeJson, streamText as routeText } from "../lib/ai";
import {
  assertGeminiFinished,
  GEMINI_MAX_OUTPUT_TOKENS,
  GEMINI_MIN_OUTPUT_TOKENS,
  geminiAllowList,
  geminiFreeTierChain,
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
    { maxOutputTokens: 1536 });
  assert.deepEqual(geminiGenerationConfig("answer.validate", "gemini-3.6-flash", {
    ...env,
    GEMINI_THINKING_ADJ_VALIDATE: "low",
  }), { maxOutputTokens: 1536, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } });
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

test("a level outside the model allowlist keeps the default", () => {
  assert.deepEqual(geminiGenerationConfig("query.plan", "gemini-3.6-flash", {
    GEMINI_THINKING_LEVEL_QUERY_PLAN: "THINKING_LEVEL_UNSPECIFIED",
  }), { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
  assert.deepEqual(geminiGenerationConfig("answer.generate", "gemini-3.5-flash-lite", {
    GEMINI_THINKING_LEVEL_ANSWER_GENERATE: "THINKING_LEVEL_UNSPECIFIED",
  }), { maxOutputTokens: 3072, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
});

test("a model without a known level list gets a cap but no thinkingConfig", () => {
  assert.deepEqual(geminiGenerationConfig("query.plan", "gemini-unknown", {}), { maxOutputTokens: 2048 });
  assert.equal("XHIGH" in ThinkingLevel, false);
});

test("invalid env overrides warn once by name and never echo the value", () => {
  const capValue = "SENTINEL-CAP-2k";
  const levelValue = "SENTINEL-LEVEL-XHIGH";
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (message?: unknown) => { warnings.push(String(message ?? "")); };
  try {
    const env = {
      GEMINI_MAX_OUTPUT_TOKENS_SCENARIO_ADJUDICATION: capValue,
      GEMINI_THINKING_LEVEL_SOURCE_RECOVERY: levelValue,
    };
    const first = geminiGenerationConfig("scenario.adjudication", "gemini-3.6-flash", env);
    const second = geminiGenerationConfig("source.recovery", "gemini-3.5-flash-lite", env);
    geminiGenerationConfig("scenario.adjudication", "gemini-3.6-flash", env);
    geminiGenerationConfig("source.recovery", "gemini-3.6-flash", env);
    assert.equal(first.maxOutputTokens, 2048);
    assert.equal(first.thinkingConfig, undefined);
    assert.equal(second.thinkingConfig?.thinkingLevel, ThinkingLevel.LOW);
    const optedIn = geminiGenerationConfig("scenario.adjudication", "gemini-3.6-flash", {
      ...env,
      GEMINI_THINKING_ADJ_VALIDATE: "low",
    });
    assert.equal(optedIn.maxOutputTokens, 2048);
    assert.equal(optedIn.thinkingConfig?.thinkingLevel, ThinkingLevel.LOW);
  } finally {
    console.warn = original;
  }
  assert.deepEqual(warnings.sort(), [
    "GEMINI_MAX_OUTPUT_TOKENS_SCENARIO_ADJUDICATION is not a valid value; using the default.",
    "GEMINI_THINKING_LEVEL_SOURCE_RECOVERY is not a valid value; using the default.",
  ]);
  const rendered = warnings.join("\n");
  assert.equal(rendered.includes(capValue), false);
  assert.equal(rendered.includes(levelValue), false);
});

const CHAIN_MODELS = ["gemini-3.6-flash", "gemini-3.5-flash-lite"] as const;

test("adjudication sends no thinking level when the opt-in is off", () => {
  for (const model of CHAIN_MODELS) {
    assert.deepEqual(geminiGenerationConfig("scenario.adjudication", model, {}), { maxOutputTokens: 2048 });
    assert.deepEqual(geminiGenerationConfig("scenario.adjudication", model, {
      GEMINI_THINKING_ADJ_VALIDATE: "minimal",
    }), { maxOutputTokens: 2048 });
  }
});

test("adjudication sends LOW thinking when GEMINI_THINKING_ADJ_VALIDATE=low", () => {
  for (const model of CHAIN_MODELS) {
    assert.deepEqual(geminiGenerationConfig("scenario.adjudication", model, {
      GEMINI_THINKING_ADJ_VALIDATE: "low",
    }), { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
  }
});

test("validation sends no thinking level when the opt-in is off", () => {
  for (const model of CHAIN_MODELS) {
    assert.deepEqual(geminiGenerationConfig("answer.validate", model, {}), { maxOutputTokens: 2048 });
    assert.deepEqual(geminiGenerationConfig("answer.validate", model, {
      GEMINI_THINKING_ADJ_VALIDATE: "high",
    }), { maxOutputTokens: 2048 });
  }
});

test("validation sends LOW thinking when GEMINI_THINKING_ADJ_VALIDATE=low", () => {
  for (const model of CHAIN_MODELS) {
    assert.deepEqual(geminiGenerationConfig("answer.validate", model, {
      GEMINI_THINKING_ADJ_VALIDATE: " LOW ",
    }), { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
  }
});

test("adjudication thinking follows the GEMINI_THINKING_ADJ_VALIDATE gate", () => {
  for (const model of CHAIN_MODELS) {
    assert.deepEqual(geminiGenerationConfig("scenario.adjudication", model, {
      GEMINI_THINKING_LEVEL_SCENARIO_ADJUDICATION: "HIGH",
    }), { maxOutputTokens: 2048 });
    assert.deepEqual(geminiGenerationConfig("scenario.adjudication", model, {
      GEMINI_THINKING_ADJ_VALIDATE: "low",
    }), { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
    assert.deepEqual(geminiGenerationConfig("scenario.adjudication", model, {
      GEMINI_THINKING_ADJ_VALIDATE: "low",
      GEMINI_THINKING_LEVEL_SCENARIO_ADJUDICATION: "HIGH",
    }), { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } });
  }
});

test("validation thinking follows the GEMINI_THINKING_ADJ_VALIDATE gate", () => {
  for (const model of CHAIN_MODELS) {
    assert.deepEqual(geminiGenerationConfig("answer.validate", model, {
      GEMINI_THINKING_LEVEL_ANSWER_VALIDATE: "HIGH",
    }), { maxOutputTokens: 2048 });
    assert.deepEqual(geminiGenerationConfig("answer.validate", model, {
      GEMINI_THINKING_ADJ_VALIDATE: "low",
    }), { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
    assert.deepEqual(geminiGenerationConfig("answer.validate", model, {
      GEMINI_THINKING_ADJ_VALIDATE: "low",
      GEMINI_THINKING_LEVEL_ANSWER_VALIDATE: "HIGH",
    }), { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } });
  }
});

test("source recovery still applies its per-task thinking override", () => {
  assert.deepEqual(geminiGenerationConfig("source.recovery", "gemini-3.5-flash-lite", {
    GEMINI_THINKING_LEVEL_SOURCE_RECOVERY: "HIGH",
  }), { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } });
});

test("draft generation keeps its cap and LOW thinking", () => {
  for (const model of CHAIN_MODELS) {
    for (const env of [{}, { GEMINI_THINKING_ADJ_VALIDATE: "low" }]) {
      assert.deepEqual(geminiGenerationConfig("answer.generate", model, env),
        { maxOutputTokens: 3072, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } });
    }
  }
});

function generationConfig(body: string): { maxOutputTokens?: number; temperature?: unknown; thinkingConfig?: { thinkingLevel?: string } } {
  const parsed = JSON.parse(body) as { generationConfig?: { maxOutputTokens?: number; temperature?: unknown; thinkingConfig?: { thinkingLevel?: string } }; request?: { generationConfig?: { maxOutputTokens?: number; temperature?: unknown; thinkingConfig?: { thinkingLevel?: string } } } };
  return parsed.generationConfig ?? parsed.request?.generationConfig ?? {};
}

test("the router forwards a non-default repair task, temperature, and cap on both paths", async () => {
  const repairCap = "4096";
  const saved = {
    key: process.env.GEMINI_API_KEY,
    mode: process.env.OPEN_ORDER_INFERENCE_MODE,
    model: process.env.GEMINI_MODEL,
    repairCap: process.env.GEMINI_MAX_OUTPUT_TOKENS_ANSWER_REPAIR,
    cloudflareAccount: process.env.CLOUDFLARE_ACCOUNT_ID,
    cloudflareToken: process.env.CLOUDFLARE_API_TOKEN,
    openAiKey: process.env.AI_OPENAI_COMPATIBLE_API_KEY,
    openAiUrl: process.env.AI_OPENAI_COMPATIBLE_BASE_URL,
  };
  process.env.GEMINI_API_KEY = "oo-stub-key";
  process.env.OPEN_ORDER_INFERENCE_MODE = "";
  process.env.GEMINI_MAX_OUTPUT_TOKENS_ANSWER_REPAIR = repairCap;
  delete process.env.GEMINI_MODEL;
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.AI_OPENAI_COMPATIBLE_API_KEY;
  delete process.env.AI_OPENAI_COMPATIBLE_BASE_URL;
  const bodies: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    bodies.push(String(init?.body ?? ""));
    return new Response(JSON.stringify({
      candidates: [{ finishReason: "STOP", content: { parts: [{ text: "{\"ok\":true}" }] } }],
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    await routeJson({ task: "answer.repair", systemInstruction: "sys", prompt: "ping", temperature: 0 }).catch(() => undefined);
    await routeText({ task: "answer.repair", systemInstruction: "sys", prompt: "ping", temperature: 0.1 }).catch(() => undefined);
  } finally {
    globalThis.fetch = original;
    if (saved.key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = saved.key;
    if (saved.mode === undefined) delete process.env.OPEN_ORDER_INFERENCE_MODE;
    else process.env.OPEN_ORDER_INFERENCE_MODE = saved.mode;
    if (saved.model === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = saved.model;
    if (saved.repairCap === undefined) delete process.env.GEMINI_MAX_OUTPUT_TOKENS_ANSWER_REPAIR;
    else process.env.GEMINI_MAX_OUTPUT_TOKENS_ANSWER_REPAIR = saved.repairCap;
    if (saved.cloudflareAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = saved.cloudflareAccount;
    if (saved.cloudflareToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = saved.cloudflareToken;
    if (saved.openAiKey === undefined) delete process.env.AI_OPENAI_COMPATIBLE_API_KEY;
    else process.env.AI_OPENAI_COMPATIBLE_API_KEY = saved.openAiKey;
    if (saved.openAiUrl === undefined) delete process.env.AI_OPENAI_COMPATIBLE_BASE_URL;
    else process.env.AI_OPENAI_COMPATIBLE_BASE_URL = saved.openAiUrl;
  }
  assert.equal(bodies.length >= 2, true);
  const jsonConfig = generationConfig(bodies[0] ?? "");
  const textConfig = generationConfig(bodies[1] ?? "");
  assert.equal(jsonConfig.maxOutputTokens, 4096);
  assert.equal(jsonConfig.thinkingConfig?.thinkingLevel, ThinkingLevel.LOW);
  assert.equal(jsonConfig.temperature, 0);
  assert.equal(textConfig.maxOutputTokens, 4096);
  assert.equal(textConfig.thinkingConfig?.thinkingLevel, ThinkingLevel.LOW);
  assert.equal(textConfig.temperature, 0.1);
  assert.equal(bodies.some((body) => body.includes("oo-stub-key")), false);
  assert.equal(bodies.some((body) => body.includes("gemini-3.6-flash")), false);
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

test("a malformed free-tier model list is refused and no provider request is sent", async () => {
  const malformed = "not-a-model, gemini-3.6-flash";
  const previous = {
    mode: process.env.OPEN_ORDER_INFERENCE_MODE,
    models: process.env.GEMINI_FREE_TIER_MODELS,
    model: process.env.GEMINI_MODEL,
    key: process.env.GEMINI_API_KEY,
  };
  process.env.OPEN_ORDER_INFERENCE_MODE = "";
  process.env.GEMINI_FREE_TIER_MODELS = malformed;
  process.env.GEMINI_MODEL = "not-a-model";
  delete process.env.GEMINI_API_KEY;
  const fetches: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    fetches.push(String(input));
    throw new Error("provider request was sent");
  };
  try {
    assert.deepEqual(geminiAllowList(), []);
    assert.deepEqual(geminiFreeTierChain(), ["gemini-3.5-flash-lite"]);
    await assert.rejects(
      () => routeJson({ task: "answer.validate", systemInstruction: "sys", prompt: "ping" }),
      (error: unknown) => error instanceof AiProviderError && error.kind === "configuration",
    );
  } finally {
    globalThis.fetch = original;
    if (previous.mode === undefined) delete process.env.OPEN_ORDER_INFERENCE_MODE;
    else process.env.OPEN_ORDER_INFERENCE_MODE = previous.mode;
    if (previous.models === undefined) delete process.env.GEMINI_FREE_TIER_MODELS;
    else process.env.GEMINI_FREE_TIER_MODELS = previous.models;
    if (previous.model === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previous.model;
    if (previous.key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous.key;
  }
  assert.equal(fetches.length, 0);
  assert.equal(fetches.join("\n").includes(malformed), false);
  assert.equal(fetches.join("\n").includes("gemini-3.6-flash"), false);
});

test("tester mode refuses a 3.6 Flash request and sends no provider request", async () => {
  const previous = {
    mode: process.env.OPEN_ORDER_INFERENCE_MODE,
    model: process.env.GEMINI_MODEL,
    key: process.env.GEMINI_API_KEY,
  };
  process.env.OPEN_ORDER_INFERENCE_MODE = "zero-billed-test";
  process.env.GEMINI_MODEL = "gemini-3.6-flash";
  process.env.GEMINI_API_KEY = "oo-stub-key";
  const fetches: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    fetches.push(String(input));
    throw new Error("provider request was sent");
  };
  let message = "";
  try {
    await routeJson({ task: "answer.validate", systemInstruction: "sys", prompt: "ping" });
  } catch (error) {
    message = error instanceof Error ? error.message : "";
  } finally {
    globalThis.fetch = original;
    if (previous.mode === undefined) delete process.env.OPEN_ORDER_INFERENCE_MODE;
    else process.env.OPEN_ORDER_INFERENCE_MODE = previous.mode;
    if (previous.model === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previous.model;
    if (previous.key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous.key;
  }
  assert.match(message, /Flash-Lite/);
  assert.equal(message.includes("oo-stub-key"), false);
  assert.equal(message.includes("ping"), false);
  assert.equal(fetches.length, 0);
});

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

function adapterChild(script: string, env: Record<string, string>): { stdout: string; stderr: string; status: number | null } {
  const run = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
    cwd: repoRoot,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  return { stdout: run.stdout, stderr: run.stderr, status: run.status };
}

test("tester mode with Flash-Lite requests exactly Flash-Lite", () => {
  const run = adapterChild(`
    const models = [];
    let fetches = 0;
    globalThis.fetch = async () => { fetches += 1; throw new Error("sent"); };
    const loaded = await import("./lib/ai/gemini.ts");
    const api = loaded.generateJson ? loaded : loaded.default;
    const chain = api.geminiFreeTierChain();
    await api.generateJson({
      task: "answer.validate",
      systemInstruction: "sys",
      prompt: "ping",
      temperature: 0,
      contentClient: {
        async generateContent(params) {
          models.push(String(params.model));
          return { text: "{\\"ok\\":true}", candidates: [{ finishReason: "STOP" }] };
        },
        async generateContentStream() { throw new Error("no stream"); },
      },
    });
    process.stdout.write(JSON.stringify({ chain, models, fetches }));
  `, {
    OPEN_ORDER_INFERENCE_MODE: "zero-billed-test",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
    GEMINI_API_KEY: "oo-stub-key",
  });
  assert.equal(run.status, 0, run.stderr);
  const reported = JSON.parse(run.stdout) as { chain: string[]; models: string[]; fetches: number };
  assert.deepEqual(reported.chain, ["gemini-3.5-flash-lite"]);
  assert.deepEqual(reported.models, ["gemini-3.5-flash-lite"]);
  assert.equal(reported.fetches, 0);
});

test("the Gemini adapter rejects a non-Lite model configured before import", () => {
  const run = adapterChild(`
    let fetches = 0;
    globalThis.fetch = async () => { fetches += 1; throw new Error("sent"); };
    let message = "";
    let raw = "";
    try {
      const loaded = await import("./lib/ai/gemini.ts");
      const api = loaded.generateJson ? loaded : loaded.default;
      await api.generateJson({ task: "answer.validate", systemInstruction: "sys", prompt: "ping", temperature: 0 });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
      raw = error && typeof error === "object" && "rawMessage" in error ? String(error.rawMessage) : "";
      if (error instanceof Error && error.cause instanceof Error) raw = raw + " " + error.cause.message;
    }
    process.stdout.write(JSON.stringify({ fetches, message, raw }));
  `, {
    OPEN_ORDER_INFERENCE_MODE: "zero-billed-test",
    GEMINI_MODEL: "gemini-3.6-flash",
    GEMINI_API_KEY: "oo-stub-key",
  });
  assert.equal(run.status, 0, run.stderr);
  const reported = JSON.parse(run.stdout) as { fetches: number; message: string; raw: string };
  const rendered = `${reported.message}\n${reported.raw}`;
  assert.equal(reported.fetches, 0);
  assert.match(rendered, /non-allowlisted Gemini model/);
  assert.equal(rendered.includes("oo-stub-key"), false);
  assert.equal(rendered.includes("ping"), false);
});
