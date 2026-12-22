// Claim validation wraps the Gemini adapter. Fetch is mocked, and the backoff uses fake timers.
import assert from "node:assert/strict";
import { after, before, describe, mock, test } from "node:test";
import { generateJson } from "../lib/ai";
import { AiOperationFailure, runClaimValidationWithRetry, STAGE_RETRY_DELAY_MAX_MS } from "../lib/ai/provider-resilience";
import { ANSWER_STREAM_DEADLINE_MS } from "../lib/open-order/answer-stream";

const START = 1_000_000;
const ENV_KEYS = [
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "GEMINI_FREE_TIER_MODELS",
  "OPEN_ORDER_INFERENCE_MODE",
  "OPEN_ORDER_ALLOW_NON_GEMINI",
  "AI_ROUTE_OVERRIDE",
  "GOOGLE_API_KEY",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GOOGLE_GEMINI_BASE_URL",
  "GOOGLE_VERTEX_BASE_URL",
] as const;

const OK_BODY = JSON.stringify({
  candidates: [{
    content: { parts: [{ text: "{\"ok\":true}" }], role: "model" },
    finishReason: "STOP",
  }],
});

function installEnv(): () => void {
  const saved = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.GEMINI_API_KEY = "gemini_key_not_real";
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function jsonResponse(status: number): Response {
  if (status === 200) {
    return new Response(OK_BODY, { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return new Response(JSON.stringify({ error: { code: status, message: "busy", status: "UNAVAILABLE" } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

type Settled =
  | { ok: true; attempts: number; value: { ok: boolean } }
  | { ok: false; error: unknown };

// Statuses repeat after the script ends, so a stacked retry shows up as extra fetches.
async function runWrapped(statuses: number[]): Promise<{ calls: number; callsBeforeBackoff: number; settled: Settled; outerRetries: number; innerRetries: number }> {
  let calls = 0;
  let outerRetries = 0;
  let innerRetries = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return jsonResponse(statuses[Math.min(calls, statuses.length) - 1]);
  }) as typeof fetch;
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let settled: Settled | undefined;
    const pending = runClaimValidationWithRetry({
      requestStartedAt: START,
      deadlineAt: START + ANSWER_STREAM_DEADLINE_MS,
      now: () => START,
      onRetry: () => { outerRetries += 1; },
      invoke: () => generateJson<{ ok: boolean }>({
        task: "answer.validate",
        systemInstruction: "Reply with JSON.",
        prompt: "May the House sit?",
        temperature: 0,
        retryOwned: true,
        onProviderRetry: () => { innerRetries += 1; },
      }),
    }).then(
      (result) => { settled = { ok: true, attempts: result.attempts, value: result.value }; },
      (error: unknown) => { settled = { ok: false, error }; },
    );
    await flushMicrotasks();
    const callsBeforeBackoff = calls;
    for (let step = 0; step < 4 && settled === undefined; step += 1) {
      mock.timers.tick(STAGE_RETRY_DELAY_MAX_MS);
      await flushMicrotasks();
    }
    if (settled === undefined) throw new Error(`the provider call did not finish after ${calls} fetches`);
    await pending;
    return { calls, callsBeforeBackoff, settled, outerRetries, innerRetries };
  } finally {
    globalThis.fetch = original;
    mock.timers.reset();
  }
}

function failure(settled: Settled): AiOperationFailure {
  assert.equal(settled.ok, false);
  if (settled.ok) throw new Error("unreachable");
  assert.ok(settled.error instanceof AiOperationFailure);
  return settled.error;
}

describe("gemini claim validation", { concurrency: 1 }, () => {
  let restoreEnv: () => void;
  before(() => { restoreEnv = installEnv(); });
  after(() => { restoreEnv(); });

  test("two gemini 503 responses make two fetches", async () => {
    const outcome = await runWrapped([503, 503]);
    assert.equal(outcome.callsBeforeBackoff, 1);
    assert.equal(outcome.calls, 2);
    const error = failure(outcome.settled);
    assert.equal(error.diagnostic.httpStatus, 503);
    assert.equal(error.diagnostic.attempts, 2);
  });

  test("a gemini 503 then a 200 makes two fetches and succeeds", async () => {
    const outcome = await runWrapped([503, 200]);
    assert.equal(outcome.callsBeforeBackoff, 1);
    assert.equal(outcome.calls, 2);
    assert.equal(outcome.settled.ok, true);
    if (!outcome.settled.ok) throw new Error("unreachable");
    assert.equal(outcome.settled.value.ok, true);
    assert.equal(outcome.settled.attempts, 2);
    // The outer wrapper owns the one retry. The provider must not start another.
    assert.equal(outcome.outerRetries, 1);
    assert.equal(outcome.innerRetries, 0);
  });

  test("a gemini 429 makes one fetch", async () => {
    const outcome = await runWrapped([429]);
    assert.equal(outcome.callsBeforeBackoff, 1);
    assert.equal(outcome.calls, 1);
    const error = failure(outcome.settled);
    assert.equal(error.diagnostic.httpStatus, 429);
    assert.equal(error.diagnostic.attempts, 1);
  });
});
