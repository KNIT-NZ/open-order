import assert from "node:assert/strict";
import test from "node:test";
import { FinishReason, ThinkingLevel } from "@google/genai";
import { AiProviderError } from "../lib/ai/errors";
import {
  assertGeminiCandidates,
  assertGeminiFinished,
  generateJson,
  streamText,
  type GeminiContentModels,
  type GeminiModelResponse,
} from "../lib/ai/gemini";

const PROMPT = "oo-prompt-marker";
const SYSTEM = "oo-system-marker";
const BLOCKED = "oo-blocked-marker";
const SERVED = "oo-served-marker";
const PRIMARY = "gemini-3.6-flash";
const FALLBACK = "gemini-3.5-flash-lite";

const savedEnv = {
  mode: process.env.OPEN_ORDER_INFERENCE_MODE,
  models: process.env.GEMINI_FREE_TIER_MODELS,
  model: process.env.GEMINI_MODEL,
};
process.env.OPEN_ORDER_INFERENCE_MODE = "";
delete process.env.GEMINI_FREE_TIER_MODELS;
delete process.env.GEMINI_MODEL;

test.after(() => {
  if (savedEnv.mode === undefined) delete process.env.OPEN_ORDER_INFERENCE_MODE;
  else process.env.OPEN_ORDER_INFERENCE_MODE = savedEnv.mode;
  if (savedEnv.models === undefined) delete process.env.GEMINI_FREE_TIER_MODELS;
  else process.env.GEMINI_FREE_TIER_MODELS = savedEnv.models;
  if (savedEnv.model === undefined) delete process.env.GEMINI_MODEL;
  else process.env.GEMINI_MODEL = savedEnv.model;
});

function finished(text: string, finishReason?: FinishReason): GeminiModelResponse {
  return { text, candidates: [{ finishReason }] };
}

function scripted(
  byModel: Record<string, { json?: GeminiModelResponse; stream?: GeminiModelResponse[] }>,
): { client: GeminiContentModels; models: string[]; configs: unknown[] } {
  const models: string[] = [];
  const configs: unknown[] = [];
  return {
    models,
    configs,
    client: {
      async generateContent(params) {
        models.push(params.model);
        configs.push(params.config);
        const json = byModel[params.model]?.json;
        if (!json) throw new Error("unexpected json call");
        return json;
      },
      async generateContentStream(params) {
        models.push(`stream:${params.model}`);
        configs.push(params.config);
        const stream = byModel[params.model]?.stream;
        if (!stream) throw new Error("unexpected stream call");
        return (async function* () {
          for (const chunk of stream) yield chunk;
        })();
      },
    },
  };
}

async function withoutNetwork(run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch;
  let liveAttempt = false;
  globalThis.fetch = async () => {
    liveAttempt = true;
    throw new Error("stubbed fetch");
  };
  try {
    await run();
  } catch (error) {
    if (liveAttempt) throw new Error("live fetch was attempted");
    throw error;
  } finally {
    globalThis.fetch = original;
  }
  if (liveAttempt) throw new Error("live fetch was attempted");
}

function privateLogs(): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const originals = {
    log: console.log,
    warn: console.warn,
    error: console.error,
    info: console.info,
    debug: console.debug,
  };
  const sink = (...args: unknown[]) => {
    lines.push(args.map((arg) => {
      if (typeof arg === "string") return arg;
      if (arg instanceof Error) return arg.message;
      return "";
    }).join(" "));
  };
  console.log = sink;
  console.warn = sink;
  console.error = sink;
  console.info = sink;
  console.debug = sink;
  return {
    lines,
    restore: () => {
      console.log = originals.log;
      console.warn = originals.warn;
      console.error = originals.error;
      console.info = originals.info;
      console.debug = originals.debug;
    },
  };
}

function assertPrivate(text: string): void {
  assert.equal(text.includes(PROMPT), false);
  assert.equal(text.includes(SYSTEM), false);
  assert.equal(text.includes(BLOCKED), false);
}

test("blocked finish reasons are non-retryable parse errors", () => {
  const cases: Array<[FinishReason, string]> = [
    [FinishReason.MAX_TOKENS, "gemini_truncated"],
    [FinishReason.SAFETY, "gemini_safety"],
    [FinishReason.RECITATION, "gemini_recitation"],
    [FinishReason.OTHER, "gemini_other"],
  ];
  for (const [reason, rawMessage] of cases) {
    assert.throws(() => assertGeminiFinished(reason), (error: unknown) =>
      error instanceof AiProviderError && error.kind === "parse" && error.retryable === false &&
      error.provider === "gemini" && error.rawMessage === rawMessage &&
      !error.message.includes(PROMPT) && !error.message.includes(BLOCKED));
  }
  assert.doesNotThrow(() => assertGeminiFinished(FinishReason.STOP));
  assert.doesNotThrow(() => assertGeminiFinished(undefined));
  assert.doesNotThrow(() => assertGeminiFinished(FinishReason.LANGUAGE));
});

test("a missing candidate is not servable", () => {
  for (const candidates of [undefined, null, [], [undefined]]) {
    assert.throws(() => assertGeminiCandidates(candidates), (error: unknown) =>
      error instanceof AiProviderError && error.kind === "parse" && error.retryable === false &&
      error.rawMessage === "gemini_empty_candidates");
  }
  assert.doesNotThrow(() => assertGeminiCandidates([{}]));
  assert.doesNotThrow(() => assertGeminiCandidates([{ finishReason: FinishReason.STOP }]));
  assert.throws(() => assertGeminiCandidates([{ finishReason: FinishReason.SAFETY }]), (error: unknown) =>
    error instanceof AiProviderError && error.rawMessage === "gemini_safety");
});

test("JSON and text paths fall through blocked finishes and empty candidates", async () => {
  const blockedJson = [
    finished(JSON.stringify({ marker: BLOCKED }), FinishReason.SAFETY),
    finished(JSON.stringify({ marker: BLOCKED }), FinishReason.RECITATION),
    finished(JSON.stringify({ marker: BLOCKED }), FinishReason.OTHER),
    finished(JSON.stringify({ marker: BLOCKED }), FinishReason.MAX_TOKENS),
    { text: JSON.stringify({ marker: BLOCKED }), candidates: [] },
    { text: JSON.stringify({ marker: BLOCKED }) },
  ];
  const servedJson = finished(JSON.stringify({ marker: SERVED }), FinishReason.STOP);
  for (const blocked of blockedJson) {
    const stub = scripted({
      [PRIMARY]: { json: blocked },
      [FALLBACK]: { json: servedJson },
    });
    await withoutNetwork(async () => {
      const value = await generateJson<{ marker: string }>({
        task: "answer.validate",
        systemInstruction: SYSTEM,
        prompt: PROMPT,
        contentClient: stub.client,
      });
      assert.equal(value.marker, SERVED);
    });
    assert.deepEqual(stub.models, [PRIMARY, FALLBACK]);
  }

  const servedText = finished(SERVED, FinishReason.STOP);
  for (const blocked of [
    finished(BLOCKED, FinishReason.SAFETY),
    { text: BLOCKED, candidates: [] },
    { text: BLOCKED },
  ]) {
    const stub = scripted({
      [PRIMARY]: { json: blocked },
      [FALLBACK]: { json: servedText },
    });
    await withoutNetwork(async () => {
      const value = await streamText({
        task: "answer.generate",
        systemInstruction: SYSTEM,
        prompt: PROMPT,
        contentClient: stub.client,
      });
      assert.equal(value, SERVED);
    });
    assert.deepEqual(stub.models, [PRIMARY, FALLBACK]);
  }
});

test("the stream path delivers only a servable fallback", async () => {
  const stub = scripted({
    [PRIMARY]: {
      stream: [
        { text: BLOCKED, candidates: [{}] },
        { candidates: [{ finishReason: FinishReason.SAFETY }] },
      ],
    },
    [FALLBACK]: {
      stream: [
        { text: "served-", candidates: [{}] },
        { text: "marker", candidates: [{ finishReason: FinishReason.STOP }] },
      ],
    },
  });
  const chunks: string[] = [];
  await withoutNetwork(async () => {
    const value = await streamText({
      task: "answer.generate",
      systemInstruction: SYSTEM,
      prompt: PROMPT,
      onChunk: (text) => chunks.push(text),
      contentClient: stub.client,
    });
    assert.equal(value, "served-marker");
  });
  assert.deepEqual(chunks, ["served-", "marker"]);
  assert.equal(chunks.some((chunk) => chunk.includes(BLOCKED)), false);
  assert.deepEqual(stub.models, [`stream:${PRIMARY}`, `stream:${FALLBACK}`]);

  const empty = scripted({
    [PRIMARY]: { stream: [{ text: BLOCKED, candidates: [] }] },
    [FALLBACK]: { stream: [{ text: SERVED, candidates: [{ finishReason: FinishReason.STOP }] }] },
  });
  const emptyChunks: string[] = [];
  await withoutNetwork(async () => {
    const value = await streamText({
      task: "answer.generate",
      systemInstruction: SYSTEM,
      prompt: PROMPT,
      onChunk: (text) => emptyChunks.push(text),
      contentClient: empty.client,
    });
    assert.equal(value, SERVED);
  });
  assert.deepEqual(emptyChunks, [SERVED]);
});

test("a fully blocked chain raises a code and logs no prompt or answer", async () => {
  const stub = scripted({
    [PRIMARY]: { json: finished(JSON.stringify({ marker: BLOCKED }), FinishReason.RECITATION) },
    [FALLBACK]: { json: { text: JSON.stringify({ marker: BLOCKED }) } },
  });
  const logs = privateLogs();
  try {
    await withoutNetwork(async () => {
      await assert.rejects(() => generateJson({
        task: "answer.validate",
        systemInstruction: SYSTEM,
        prompt: PROMPT,
        contentClient: stub.client,
      }), (error: unknown) => {
        assert.ok(error instanceof AiProviderError);
        assert.equal(error.kind, "parse");
        assert.equal(error.retryable, false);
        assert.equal(error.rawMessage, "gemini_empty_candidates");
        assertPrivate(`${error.message} ${error.rawMessage ?? ""}`);
        return true;
      });
    });
  } finally {
    logs.restore();
  }
  const rendered = logs.lines.join("\n");
  assertPrivate(rendered);
  assert.equal(rendered.includes(SERVED), false);
  assert.deepEqual(stub.models, [PRIMARY, FALLBACK]);
});

test("each blocked finish falls through JSON, text, and stream with the task config", async () => {
  const reasons = [FinishReason.MAX_TOKENS, FinishReason.SAFETY, FinishReason.RECITATION, FinishReason.OTHER];
  const paths = ["json", "text", "stream"] as const;
  for (const reason of reasons) {
    for (const path of paths) {
      const task = path === "json" ? "answer.validate" : "answer.generate";
      const blocked = finished(path === "json" ? JSON.stringify({ marker: BLOCKED }) : BLOCKED, reason);
      const served = finished(path === "json" ? JSON.stringify({ marker: SERVED }) : SERVED, FinishReason.STOP);
      const stub = scripted({
        [PRIMARY]: path === "stream" ? { stream: [blocked] } : { json: blocked },
        [FALLBACK]: path === "stream" ? { stream: [served] } : { json: served },
      });
      await withoutNetwork(async () => {
        if (path === "json") {
          const value = await generateJson<{ marker: string }>({
            task, systemInstruction: SYSTEM, prompt: PROMPT, contentClient: stub.client,
          });
          assert.equal(value.marker, SERVED);
        } else {
          const chunks: string[] = [];
          const value = await streamText({
            task, systemInstruction: SYSTEM, prompt: PROMPT, contentClient: stub.client,
            onChunk: path === "stream" ? (text) => chunks.push(text) : undefined,
          });
          assert.equal(value, SERVED);
          if (path === "stream") assert.deepEqual(chunks, [SERVED]);
        }
      });
      assert.equal(stub.models[0]?.replace(/^stream:/, ""), PRIMARY);
      assert.equal(stub.models.at(-1)?.replace(/^stream:/, ""), FALLBACK);
      for (const config of stub.configs) {
        const record = config as { temperature?: unknown; maxOutputTokens?: number; thinkingConfig?: { thinkingLevel?: string } };
        assert.equal(record.temperature, undefined);
        assert.equal(record.maxOutputTokens, task === "answer.generate" ? 3072 : 2048);
        assert.equal(record.thinkingConfig?.thinkingLevel, ThinkingLevel.LOW);
      }
    }
  }
});

test("a non-final finish is kept when a later chunk has none, and a later block wins", async () => {
  const kept = scripted({
    [PRIMARY]: {
      stream: [
        finished(BLOCKED, FinishReason.SAFETY),
        { text: "trailing", candidates: [{}] },
      ],
    },
    [FALLBACK]: { stream: [finished(SERVED, FinishReason.STOP)] },
  });
  await withoutNetwork(async () => {
    const value = await streamText({
      task: "answer.generate", systemInstruction: SYSTEM, prompt: PROMPT,
      onChunk: () => undefined, contentClient: kept.client,
    });
    assert.equal(value, SERVED);
  });

  const overruled = scripted({
    [PRIMARY]: {
      stream: [
        { text: "partial", candidates: [{ finishReason: FinishReason.STOP }] },
        finished("tail", FinishReason.MAX_TOKENS),
      ],
    },
    [FALLBACK]: { stream: [finished(SERVED, FinishReason.STOP)] },
  });
  await withoutNetwork(async () => {
    const value = await streamText({
      task: "answer.generate", systemInstruction: SYSTEM, prompt: PROMPT,
      onChunk: () => undefined, contentClient: overruled.client,
    });
    assert.equal(value, SERVED);
  });
});

test("a STOP candidate is served from the first model", async () => {
  const stub = scripted({
    [PRIMARY]: { json: finished(JSON.stringify({ marker: SERVED }), FinishReason.STOP) },
    [FALLBACK]: { json: finished(JSON.stringify({ marker: BLOCKED }), FinishReason.STOP) },
  });
  await withoutNetwork(async () => {
    const value = await generateJson<{ marker: string }>({
      task: "query.plan",
      systemInstruction: SYSTEM,
      prompt: PROMPT,
      contentClient: stub.client,
    });
    assert.equal(value.marker, SERVED);
  });
  assert.deepEqual(stub.models, [PRIMARY]);
  const config = stub.configs[0] as {
    temperature?: number;
    maxOutputTokens?: number;
    thinkingConfig?: { thinkingLevel: ThinkingLevel };
  };
  assert.equal(config.temperature, undefined);
  assert.equal(config.maxOutputTokens, 2048);
  assert.deepEqual(config.thinkingConfig, { thinkingLevel: ThinkingLevel.LOW });
});
