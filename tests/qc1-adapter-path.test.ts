// The spike adapter path: the direct SDK call leaves through globalThis.fetch, and the timeout spec (75 s per attempt,
// abort reaches the request) applies on that path. globalThis.fetch is stubbed for the whole test; a fake key is
// passed in code; no environment value is read and nothing leaves the process. Zero calls.
import assert from "node:assert/strict";
import test from "node:test";
import { GoogleGenAI } from "@google/genai";
import { draftRow } from "../lib/ai/qc1-drafter";
import { makeGeminiDraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { runTimed, type TimedAttempt, type TimerClock } from "../lib/ai/qc1-timeouts";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function fakeClock() {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: TimerClock & { advance: (ms: number) => Promise<void> } = {
    now: () => now,
    setTimeout: (fn, ms) => { id += 1; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: (handle) => { timers.delete(handle as number); },
    async advance(ms: number) {
      const target = now + ms;
      for (;;) {
        for (let index = 0; index < 5; index += 1) await flush();
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        now = due[1].at;
        timers.delete(due[0]);
        due[1].fn();
      }
      now = target;
      for (let index = 0; index < 5; index += 1) await flush();
    },
  };
  return clock;
}

type Seen = { host: string; path: string; signal: AbortSignal | null };
async function withStubbedFetch<T>(reply: (seen: Seen) => Promise<Response>, body: (seen: Seen[]) => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  const seen: Seen[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const entry = { host: url.host, path: url.pathname, signal: init?.signal ?? null };
    seen.push(entry);
    return reply(entry);
  }) as typeof fetch;
  try {
    return await body(seen);
  } finally {
    globalThis.fetch = original;
  }
}
const sdkCaller = () => makeGeminiDraftCaller({ model: "gemini-3.5-flash-lite", client: async () => new GoogleGenAI({ apiKey: "zero-call-test-key" }) as never });
const hang = (seen: Seen) => new Promise<Response>((_, reject) => {
  seen.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
});

test("the direct SDK call leaves through globalThis.fetch: one request, to the Gemini host only, with the attempt signal", async () => {
  const reply = { candidates: [{ content: { parts: [{ text: "{}" }], role: "model" }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 3, totalTokenCount: 4 } };
  const result = await withStubbedFetch(async () => new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } }), async (seen) => {
    const value = await sdkCaller()({ systemInstruction: "S", prompt: "P", signal: new AbortController().signal, task: "answer.generate" });
    assert.equal(seen.length, 1, "one fetch per attempt: no SDK retry layer");
    assert.equal(seen[0].host, "generativelanguage.googleapis.com");
    assert.match(seen[0].path, /gemini-3\.5-flash-lite:generateContent$/);
    assert.ok(seen[0].signal, "the attempt abort signal reaches the request");
    return value;
  });
  assert.equal(result.finishReason, "STOP");
  assert.equal(result.usage?.promptTokens, 3);
});

test("timeout spec on the adapter path: a hung SDK request is aborted at 75 s, per_call, and the request signal fires", async () => {
  await withStubbedFetch(hang, async (seen) => {
    const clock = fakeClock();
    const log: TimedAttempt[] = [];
    const caller = sdkCaller();
    const settled = runTimed({ task: "answer.generate", clock, attempts: log, maxAttempts: 1,
      attempt: (signal) => caller({ systemInstruction: "S", prompt: "P", signal, task: "answer.generate" }) })
      .then(() => "ok", (error: { rawMessage?: string }) => error.rawMessage);
    await clock.advance(74_999);
    assert.equal(log.length, 0);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].signal?.aborted, false);
    await clock.advance(1);
    assert.equal(await settled, "gemini_timeout");
    assert.deepEqual(log, [{ outcome: "timeout", timeoutSource: "per_call", armedMs: 75_000, durationMs: 75_000 }]);
    assert.equal(seen[0].signal?.aborted, true, "the abort reaches the SDK request");
  });
});

test("timeout spec on the adapter path through draftRow: one retry after a timeout, then draft_timeout", async () => {
  await withStubbedFetch(hang, async (seen) => {
    const clock = fakeClock();
    const row = draftRow({ question: "Q?", pack: [], caller: sdkCaller(), clock, budgetDeadlineAt: 160_000 });
    await clock.advance(160_000);
    const outcome = await row;
    assert.equal(outcome.trace.draft.code, "draft_timeout");
    assert.deepEqual(outcome.trace.draft.attempts.map((attempt) => [attempt.outcome, attempt.timeoutSource, attempt.armedMs]), [["timeout", "per_call", 75_000], ["timeout", "per_call", 75_000]]);
    assert.equal(outcome.trace.repair.state, "repair_skipped_budget");
    assert.equal(seen.length, 2);
    assert.ok(seen.every((entry) => entry.signal?.aborted === true));
  });
});
