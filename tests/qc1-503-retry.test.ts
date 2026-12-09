// HTTP 503 retry on the drafter caller path: 503 only, at most 3 attempts per stage, 13 s from the 503 arrival plus
// jitter (0-10 s, then 0-20 s), one injected caller call per attempt, opt-in only (off by default), off in
// zero-billed-test mode. Fake clock and stub
// callers; globalThis.fetch is replaced by a guard for the whole file, so no request can leave the process.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { GoogleGenAI } from "@google/genai";
import { draftRow, type DraftRowOptions } from "../lib/ai/qc1-drafter";
import { AiProviderError } from "../lib/ai/errors";
import { makeGeminiDraftCaller, type DraftCaller, type DraftRequest } from "../lib/ai/qc1-gemini-adapter";
import {
  abortableSleep, providerHttpStatus, QC1_503_GAP_MS, QC1_503_MAX_ATTEMPTS, QC1_503_RETRY_IN_TESTER_MODE, retry503WaitMs, runTimed,
  type CallLogEntry, type TimedAttempt, type TimerClock,
} from "../lib/ai/qc1-timeouts";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function fakeClock() {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: TimerClock & { advance: (ms: number) => Promise<void>; pending: () => number } = {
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
    pending: () => timers.size,
  };
  return clock;
}

let realFetch: typeof fetch;
let blocked = 0;
before(() => {
  realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { blocked += 1; throw new Error("network blocked in this test file"); }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  assert.equal(blocked, 0, "no test may reach the network");
});

const status = (code: number) => Object.assign(new Error("provider failure"), { status: code });
const providerError = (code: number) => new AiProviderError({ message: "x", kind: code === 429 ? "rate_limited" : "upstream", statusCode: code });
const stuck = (signal: AbortSignal) => new Promise<never>((_, reject) => {
  signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
});
const QUESTION = "Synthetic zebra question about quokka timing?";
const PACK = [{ sectionId: "unit-a", citationLabel: "SO 1", heading: "Heading", sectionContent: "Pack text that must never be logged here." }] as unknown as DraftRowOptions["pack"];
const REPLY = { text: JSON.stringify({ bl: "Plain answer.", items: [] }), finishReason: "STOP" };

/** A caller that fails with the given statuses in order (null = answers), counting calls and start times per task. */
function scripted(plan: Array<number | null>, clock: TimerClock) {
  const calls: Array<{ task: string; at: number }> = [];
  const caller: DraftCaller = async (request: DraftRequest) => {
    const step = plan[calls.length];
    calls.push({ task: request.task, at: clock.now() });
    if (step === undefined || step === null) return REPLY;
    throw status(step);
  };
  return { caller, calls };
}

test("503 then 200 succeeds on attempt 2, after at least 13 s from the 503 arrival", async () => {
  const clock = fakeClock();
  const log: TimedAttempt[] = [];
  let calls = 0;
  const run = runTimed({ task: "answer.generate", clock, attempts: log, retry503: true, random: () => 0,
    attempt: async () => { calls += 1; if (calls === 1) throw status(503); return "done"; } });
  await clock.advance(QC1_503_GAP_MS - 1);
  assert.equal(calls, 1);
  await clock.advance(1);
  assert.equal(await run, "done");
  assert.equal(calls, 2);
  assert.deepEqual(log.map((item) => item.outcome), ["other", "ok"]);

  const rowClock = fakeClock();
  const { caller, calls: rowCalls } = scripted([503, null], rowClock);
  const row = draftRow({ question: QUESTION, pack: PACK, caller, clock: rowClock, random: () => 0.5, retry503: true });
  await rowClock.advance(200_000);
  const outcome = await row;
  assert.deepEqual(outcome.trace.draft.attempts.map((item) => item.outcome), ["other", "ok"]);
  assert.equal(outcome.trace.draft.code, "draft_no_claims", "the provider answered; the empty stub draft fails later checks");
  assert.equal(outcome.trace.draft.attempts[1].finishReason, "STOP");
  assert.equal(rowCalls[1].at - rowCalls[0].at, 13_000 + 5_000);
});

test("503 three times ends as draft_provider_error with attempts=3; the caller is invoked once per attempt", async () => {
  const clock = fakeClock();
  let calls = 0;
  const log: TimedAttempt[] = [];
  const settled = runTimed({ task: "answer.generate", clock, attempts: log, retry503: true, random: () => 0,
    attempt: async () => { calls += 1; throw status(503); } }).then(() => null, (error: unknown) => providerHttpStatus(error));
  await clock.advance(100_000);
  assert.equal(await settled, 503);
  assert.equal(calls, QC1_503_MAX_ATTEMPTS);
  assert.equal(calls, 3);
  assert.equal(log.length, 3);

  const rowClock = fakeClock();
  const { caller, calls: rowCalls } = scripted([503, 503, 503, 503, 503, 503, 503], rowClock);
  const row = draftRow({ question: QUESTION, pack: PACK, caller, clock: rowClock, random: () => 0, retry503: true });
  await rowClock.advance(400_000);
  const outcome = await row;
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.code, "draft_provider_error");
  assert.equal(outcome.trace.draft.code, "draft_provider_error");
  assert.equal(outcome.trace.draft.attempts.length, 3);
  assert.deepEqual(outcome.trace.draft.attempts.map((item) => item.outcome), ["other", "other", "other"]);
  assert.equal(outcome.trace.repair.attempts.length, 3, "the repair stage has its own 3 attempts");
  assert.deepEqual(rowCalls.map((call) => call.task), ["answer.generate", "answer.generate", "answer.generate", "answer.repair", "answer.repair", "answer.repair"]);
});

test("429, billing, other 4xx and other 5xx are not retried (one call, draft_provider_error)", async () => {
  for (const code of [429, 400, 401, 402, 403, 404, 500, 502, 504]) {
    for (const make of [status, providerError]) {
      const clock = fakeClock();
      let calls = 0;
      const log: TimedAttempt[] = [];
      const settled = runTimed({ task: "answer.generate", clock, attempts: log, retry503: true, random: () => 0,
        attempt: async () => { calls += 1; throw make(code); } }).then(() => "ok", () => "failed");
      await clock.advance(100_000);
      assert.equal(await settled, "failed");
      assert.equal(calls, 1, `status ${code}`);
      assert.equal(log.length, 1);
    }
    const rowClock = fakeClock();
    const { caller } = scripted([code, null, null], rowClock);
    const row = draftRow({ question: QUESTION, pack: PACK, caller, clock: rowClock, budgetDeadlineAt: 50_000, retry503: true });
    await rowClock.advance(60_000);
    const outcome = await row;
    assert.equal(outcome.code, "draft_provider_error");
    assert.equal(outcome.trace.draft.attempts.length, 1, `status ${code}`);
  }
  const clock = fakeClock();
  let calls = 0;
  const settled = runTimed({ task: "answer.generate", clock, retry503: true,
    attempt: async () => { calls += 1; throw new AiProviderError({ message: "x", kind: "configuration" }); } }).then(() => "ok", () => "failed");
  await clock.advance(100_000);
  assert.equal(await settled, "failed");
  assert.equal(calls, 1, "a failure with no status is not retried");
});

test("a timeout is not retried by the 503 rule: the same single timer retry, 700 ms later, as without it", async () => {
  for (const retry503 of [true, false]) {
    const clock = fakeClock();
    const starts: number[] = [];
    const log: TimedAttempt[] = [];
    const settled = runTimed({ task: "answer.generate", clock, attempts: log, retry503, random: () => 0,
      attempt: (signal) => { starts.push(clock.now()); return stuck(signal); } }).then(() => "ok", (error: { rawMessage?: string }) => error.rawMessage);
    await clock.advance(400_000);
    assert.equal(await settled, "gemini_timeout");
    assert.deepEqual(starts, [0, 75_700]);
    assert.deepEqual(log.map((item) => item.timeoutSource), ["per_call", "per_call"]);
  }
  const clock = fakeClock();
  const { caller } = scripted([], clock);
  let calls = 0;
  const row = draftRow({ question: QUESTION, pack: PACK, clock, budgetDeadlineAt: 80_000, retry503: true,
    caller: async (request) => { calls += 1; await stuck(request.signal); return caller(request); } });
  await clock.advance(80_000);
  const outcome = await row;
  assert.equal(outcome.code, "draft_timeout");
  assert.equal(calls, 1);
});

test("a 503 followed by a timeout ends as a timeout; a timeout then a 503 still gets its 503 retry", async () => {
  const clock = fakeClock();
  let calls = 0;
  const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0,
    attempt: (signal) => { calls += 1; if (calls === 1) return Promise.reject(status(503)); return stuck(signal); } })
    .then(() => "ok", (error: { rawMessage?: string }) => error.rawMessage);
  await clock.advance(400_000);
  assert.equal(await settled, "gemini_timeout");
  assert.equal(calls, 2);

  const second = fakeClock();
  let count = 0;
  const run = runTimed({ task: "answer.generate", clock: second, retry503: true, random: () => 0,
    attempt: (signal) => { count += 1; if (count === 1) return stuck(signal); if (count === 2) return Promise.reject(status(503)); return Promise.resolve("done"); } });
  await second.advance(400_000);
  assert.equal(await run, "done");
  assert.equal(count, 3);
});

test("gap and jitter bounds: 13 s plus [0, 10 s) before retry 1 and 13 s plus [0, 20 s) before retry 2", async () => {
  for (const draw of [0, 0.25, 0.5, 0.999999]) {
    const clock = fakeClock();
    const arrivals: number[] = [];
    const starts: number[] = [];
    const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => draw,
      attempt: async () => { starts.push(clock.now()); arrivals.push(clock.now() + 1_000); await new Promise((resolve) => clock.setTimeout(() => resolve(null), 1_000)); throw status(503); } })
      .then(() => "ok", () => "failed");
    await clock.advance(200_000);
    assert.equal(await settled, "failed");
    assert.equal(starts.length, 3);
    const gap1 = starts[1] - arrivals[0];
    const gap2 = starts[2] - arrivals[1];
    assert.equal(gap1, 13_000 + Math.floor(draw * 10_000));
    assert.equal(gap2, 13_000 + Math.floor(draw * 20_000));
    assert.ok(gap1 >= 13_000 && gap1 < 23_000);
    assert.ok(gap2 >= 13_000 && gap2 < 33_000);
  }
  assert.equal(retry503WaitMs(1, () => 0), 13_000);
  assert.equal(retry503WaitMs(1, () => 0.999999), 22_999);
  assert.equal(retry503WaitMs(2, () => 0), 13_000);
  assert.equal(retry503WaitMs(2, () => 0.999999), 32_999);
  assert.equal(retry503WaitMs(2, () => 0.75), 28_000);
  assert.equal(retry503WaitMs(1, () => 5), 23_000, "an out-of-range draw is clamped to the bound");
  assert.equal(retry503WaitMs(2, () => -1), 13_000);
  for (let index = 0; index < 200; index += 1) {
    const first = retry503WaitMs(1);
    const second = retry503WaitMs(2);
    assert.ok(first >= 13_000 && first <= 23_000);
    assert.ok(second >= 13_000 && second <= 33_000);
  }
});

test("no 503 retry when the wait would leave under 10 s of the budget; the 503 stays final", async () => {
  const clock = fakeClock();
  let calls = 0;
  const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0, budgetDeadlineAt: 23_999,
    attempt: async () => { calls += 1; throw status(503); } }).then(() => null, (error: unknown) => providerHttpStatus(error));
  await clock.advance(100_000);
  assert.equal(await settled, 503);
  assert.equal(calls, 1);

  const roomy = fakeClock();
  let more = 0;
  const run = runTimed({ task: "answer.generate", clock: roomy, retry503: true, random: () => 0, budgetDeadlineAt: 24_000,
    attempt: async () => { more += 1; if (more === 1) throw status(503); return "done"; } });
  await roomy.advance(100_000);
  assert.equal(await run, "done");
  assert.equal(more, 2);
});

test("a caller abort during the 503 wait stops with no further call", async () => {
  const clock = fakeClock();
  const controller = new AbortController();
  let calls = 0;
  const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0, callerSignal: controller.signal,
    attempt: async () => { calls += 1; throw status(503); } }).then(() => "ok", (error: Error) => error.name);
  await clock.advance(5_000);
  controller.abort();
  assert.equal(await settled, "AbortError");
  await clock.advance(100_000);
  assert.equal(calls, 1);
});

test("the 503 retry is off by default in runTimed and draftRow; retry503 true turns it on, false keeps it off", async () => {
  const clock = fakeClock();
  let calls = 0;
  const entries: CallLogEntry[] = [];
  const settled = runTimed({ task: "answer.generate", clock, onCall: (entry) => entries.push(entry),
    attempt: async () => { calls += 1; throw status(503); } }).then(() => "ok", () => "failed");
  await clock.advance(100_000);
  assert.equal(await settled, "failed");
  assert.equal(calls, 1);
  assert.deepEqual(entries, []);

  for (const retry503 of [undefined, false]) {
    const off = fakeClock();
    const { caller, calls: offCalls } = scripted([503, null, null], off);
    const offEntries: CallLogEntry[] = [];
    const row = draftRow({ question: QUESTION, pack: PACK, caller, clock: off, random: () => 0, budgetDeadlineAt: 50_000,
      onCall: (entry) => offEntries.push(entry), ...(retry503 === undefined ? {} : { retry503 }) });
    await off.advance(60_000);
    const outcome = await row;
    assert.equal(outcome.code, "draft_provider_error", `retry503 ${String(retry503)}`);
    assert.equal(outcome.trace.draft.attempts.length, 1);
    assert.equal(offCalls.length, 1);
    assert.deepEqual(offEntries, []);
  }

  const on = fakeClock();
  const { caller, calls: onCalls } = scripted([503, null, null], on);
  const row = draftRow({ question: QUESTION, pack: PACK, caller, clock: on, random: () => 0, budgetDeadlineAt: 50_000, retry503: true });
  await on.advance(60_000);
  assert.deepEqual((await row).trace.draft.attempts.map((item) => item.outcome), ["other", "ok"]);
  assert.equal(onCalls.length, 2);
});

test("zero-billed-test mode makes exactly 1 attempt on 503, unchanged from today, with no call log", async () => {
  assert.equal(QC1_503_RETRY_IN_TESTER_MODE, false);
  const previous = process.env.OPEN_ORDER_INFERENCE_MODE;
  process.env.OPEN_ORDER_INFERENCE_MODE = "zero-billed-test";
  try {
    const clock = fakeClock();
    let calls = 0;
    const entries: CallLogEntry[] = [];
    const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0, onCall: (entry) => entries.push(entry),
      attempt: async () => { calls += 1; throw status(503); } }).then(() => "ok", () => "failed");
    await clock.advance(100_000);
    assert.equal(await settled, "failed");
    assert.equal(calls, 1);
    assert.deepEqual(entries, []);

    const outcomes: string[] = [];
    for (const retry503 of [true, undefined, false]) {
      const rowClock = fakeClock();
      const { caller, calls: rowCalls } = scripted([503, 503, 503, 503], rowClock);
      const row = draftRow({ question: QUESTION, pack: PACK, caller, clock: rowClock, random: () => 0, ...(retry503 === undefined ? {} : { retry503 }) });
      await rowClock.advance(200_000);
      const outcome = await row;
      assert.equal(outcome.code, "draft_provider_error");
      assert.equal(outcome.trace.draft.attempts.length, 1);
      assert.equal(rowCalls.length, 2, "one draft call and one repair call, as today");
      outcomes.push(JSON.stringify(outcome));
    }
    assert.equal(outcomes[0], outcomes[2], "an explicit retry503 true in this mode is byte-for-byte the retry-off outcome");
    assert.equal(outcomes[1], outcomes[2], "the default in this mode is byte-for-byte the retry-off outcome");
  } finally {
    if (previous === undefined) delete process.env.OPEN_ORDER_INFERENCE_MODE;
    else process.env.OPEN_ORDER_INFERENCE_MODE = previous;
  }
});

test("the call log carries only attempt number, start time and status: no query content", async () => {
  const clock = fakeClock();
  const entries: Array<Record<string, unknown>> = [];
  const { caller } = scripted([503, 503, null], clock);
  const row = draftRow({ question: QUESTION, pack: PACK, caller, clock, random: () => 0, budgetDeadlineAt: 100_000, retry503: true, onCall: (entry) => entries.push(entry) });
  await clock.advance(200_000);
  await row;
  assert.deepEqual(entries.slice(0, 3), [
    { attempt: 1, at: 0, status: 503 },
    { attempt: 2, at: 13_000, status: 503 },
    { attempt: 3, at: 26_000, status: 200 },
  ]);
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry).sort(), ["at", "attempt", "status"]);
    assert.ok(typeof entry.attempt === "number" && typeof entry.at === "number" && (entry.status === null || typeof entry.status === "number"));
  }
  const text = JSON.stringify(entries);
  for (const fragment of ["zebra", "quokka", "Pack text", "unit-a", "SO 1", "Plain answer"]) assert.ok(!text.includes(fragment), fragment);

  const timed = fakeClock();
  const timedEntries: CallLogEntry[] = [];
  const settled = runTimed({ task: "answer.generate", clock: timed, retry503: true, onCall: (entry) => timedEntries.push(entry), attempt: stuck }).then(() => "ok", () => "failed");
  await timed.advance(400_000);
  assert.equal(await settled, "failed");
  assert.deepEqual(timedEntries, [{ attempt: 1, at: 0, status: null }, { attempt: 2, at: 75_700, status: null }]);
});

test("each call log timestamp is that attempt start, not its completion, when attempts take time", async () => {
  const clock = fakeClock();
  const entries: CallLogEntry[] = [];
  const starts: number[] = [];
  const takes = (ms: number) => new Promise<void>((resolve) => { clock.setTimeout(() => resolve(), ms); });
  let calls = 0;
  const run = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0, onCall: (entry) => entries.push(entry),
    attempt: async () => {
      calls += 1;
      starts.push(clock.now());
      if (calls < 3) { await takes(2_000); throw status(503); }
      await takes(4_000);
      return "done";
    } });
  await clock.advance(200_000);
  assert.equal(await run, "done");
  assert.deepEqual(starts, [0, 15_000, 30_000], "each wait runs 13 s from the 503 arrival");
  assert.deepEqual(entries, [
    { attempt: 1, at: 0, status: 503 },
    { attempt: 2, at: 15_000, status: 503 },
    { attempt: 3, at: 30_000, status: 200 },
  ]);
});

test("a timeout or abort logs status null even when the stub rejects with a status-carrying error", async () => {
  const clock = fakeClock();
  const entries: CallLogEntry[] = [];
  const rejectsOnAbort = (signal: AbortSignal) => new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(status(503)), { once: true });
  });
  const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0, onCall: (entry) => entries.push(entry), attempt: rejectsOnAbort })
    .then(() => "ok", (error: { rawMessage?: string }) => error.rawMessage ?? "other");
  await clock.advance(400_000);
  assert.equal(await settled, "gemini_timeout");
  assert.deepEqual(entries, [{ attempt: 1, at: 0, status: null }, { attempt: 2, at: 75_700, status: null }]);

  // The stub hooks its 503 rejection to the caller signal before runTimed hooks its own abort error, so the 503
  // settles the race first and the null guard for caller aborts is what keeps the status out of the log.
  const aborted = fakeClock();
  const controller = new AbortController();
  const abortEntries: CallLogEntry[] = [];
  const pending = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(status(503)), { once: true });
  });
  pending.catch(() => undefined);
  const stopped = runTimed({ task: "answer.generate", clock: aborted, retry503: true, random: () => 0, callerSignal: controller.signal,
    onCall: (entry) => abortEntries.push(entry), attempt: () => pending }).then(() => "ok", (error: Error) => error.name);
  await aborted.advance(1_000);
  controller.abort();
  assert.equal(await stopped, "AbortError");
  assert.deepEqual(abortEntries, [{ attempt: 1, at: 0, status: null }]);
});

test("providerHttpStatus reads status or statusCode integers only", () => {
  assert.equal(providerHttpStatus(status(503)), 503);
  assert.equal(providerHttpStatus(providerError(503)), 503);
  assert.equal(providerHttpStatus({ status: "503" }), null);
  assert.equal(providerHttpStatus({ status: 503.5 }), null);
  assert.equal(providerHttpStatus(null), null);
  assert.equal(providerHttpStatus("503"), null);
  assert.equal(providerHttpStatus({ status: undefined, statusCode: 503 }), 503);
});

test("a 503 nested only under error.cause is not retried: one call, and the stage fails", async () => {
  const clock = fakeClock();
  let calls = 0;
  const wrapped = () => Object.assign(new Error("wrapped provider failure"), { cause: { status: 503 } });
  assert.equal(providerHttpStatus(wrapped()), null);
  const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0,
    attempt: async () => { calls += 1; throw wrapped(); } }).then(() => "ok", () => "failed");
  await clock.advance(100_000);
  assert.equal(await settled, "failed");
  assert.equal(calls, 1);

  const rowClock = fakeClock();
  let rowCalls = 0;
  const row = draftRow({ question: QUESTION, pack: PACK, clock: rowClock, budgetDeadlineAt: 50_000, retry503: true, random: () => 0,
    caller: async () => { rowCalls += 1; throw wrapped(); } });
  await rowClock.advance(60_000);
  const outcome = await row;
  assert.equal(outcome.code, "draft_provider_error");
  assert.equal(outcome.trace.draft.attempts.length, 1);
  assert.equal(rowCalls, 1);
});

test("the 503 wait goes through the deadline cap: with a NaN deadline the capped wait never fires on the fake clock", async () => {
  const clock = fakeClock();
  let calls = 0;
  const run = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0, budgetDeadlineAt: Number.NaN,
    attempt: async () => { calls += 1; if (calls === 1) throw status(503); return "done"; } });
  run.catch(() => undefined);
  await clock.advance(100_000);
  const state = await Promise.race([run.then(() => "done"), new Promise((resolve) => setImmediate(() => resolve("pending")))]);
  assert.equal(state, "pending", "an uncapped 13 s wait would have retried and finished");
  assert.equal(calls, 1);
});

test("a 503 nested only under error.response is not retried: one call, and the stage fails", async () => {
  const clock = fakeClock();
  let calls = 0;
  const wrapped = () => Object.assign(new Error("wrapped provider failure"), { response: { status: 503 } });
  assert.equal(providerHttpStatus(wrapped()), null);
  const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0,
    attempt: async () => { calls += 1; throw wrapped(); } }).then(() => "ok", () => "failed");
  await clock.advance(100_000);
  assert.equal(await settled, "failed");
  assert.equal(calls, 1);
});

test("timeout, then 503, then 503 ends at once on the 503 provider error, with no further wait", async () => {
  const clock = fakeClock();
  let calls = 0;
  let endedAt = -1;
  const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0,
    attempt: (signal) => { calls += 1; if (calls === 1) return stuck(signal); return Promise.reject(status(503)); } })
    .then(() => "ok", (error: { status?: number; rawMessage?: string }) => { endedAt = clock.now(); return error.rawMessage ?? String(error.status); });
  await clock.advance(400_000);
  assert.equal(await settled, "503");
  assert.equal(calls, 3);
  assert.equal(endedAt, 75_000 + 700 + 13_000);

  const rowClock = fakeClock();
  let rowCalls = 0;
  const row = draftRow({ question: QUESTION, pack: PACK, clock: rowClock, retry503: true, random: () => 0, budgetDeadlineAt: 150_000,
    caller: async (request) => { rowCalls += 1; if (rowCalls === 1) return stuck(request.signal); throw status(503); } });
  await rowClock.advance(400_000);
  const outcome = await row;
  assert.equal(outcome.trace.draft.code, "draft_provider_error");
  assert.equal(outcome.code, "draft_provider_error");
  assert.equal(outcome.trace.draft.attempts.length, 3);
  assert.equal(outcome.trace.repair.state, "repair_skipped_budget");
});

test("an error with status 500 and statusCode 503 is not retried: the top-level status wins", async () => {
  const both = () => Object.assign(new Error("provider failure"), { status: 500, statusCode: 503 });
  assert.equal(providerHttpStatus(both()), 500);
  const clock = fakeClock();
  let calls = 0;
  const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0,
    attempt: async () => { calls += 1; throw both(); } }).then(() => "ok", () => "failed");
  await clock.advance(100_000);
  assert.equal(await settled, "failed");
  assert.equal(calls, 1);
});

test("a caller abort during the 503 wait leaves no timer pending", async () => {
  const sleepClock = fakeClock();
  const sleepController = new AbortController();
  const sleeping = abortableSleep(13_000, sleepClock, sleepController.signal).then(() => "slept", (error: Error) => error.name);
  await sleepClock.advance(1_000);
  sleepController.abort();
  assert.equal(await sleeping, "AbortError");
  assert.equal(sleepClock.pending(), 0);

  const clock = fakeClock();
  const controller = new AbortController();
  let calls = 0;
  const settled = runTimed({ task: "answer.generate", clock, retry503: true, random: () => 0, callerSignal: controller.signal,
    attempt: async () => { calls += 1; throw status(503); } }).then(() => "ok", (error: Error) => error.name);
  await clock.advance(5_000);
  controller.abort();
  assert.equal(await settled, "AbortError");
  assert.equal(clock.pending(), 0);
  assert.equal(calls, 1);
});

test("adapter path: an SDK 503 then 200 through a stubbed fetch is retried once by the drafter, one request per attempt", async () => {
  const reply = { candidates: [{ content: { parts: [{ text: REPLY.text }], role: "model" }, finishReason: "STOP" }] };
  const guard = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    seen.push(url.host);
    if (seen.length === 1) return new Response(JSON.stringify({ error: { code: 503, status: "UNAVAILABLE" } }), { status: 503, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const clock = fakeClock();
    const caller = makeGeminiDraftCaller({ model: "gemini-3.5-flash-lite", client: async () => new GoogleGenAI({ apiKey: "zero-call-test-key" }) as never });
    const row = draftRow({ question: QUESTION, pack: PACK, caller, clock, random: () => 0, budgetDeadlineAt: 90_000, retry503: true });
    await clock.advance(100_000);
    const outcome = await row;
    assert.deepEqual(outcome.trace.draft.attempts.map((item) => item.outcome), ["other", "ok"]);
    assert.equal(seen.length, 2);
    assert.ok(seen.every((host) => host === "generativelanguage.googleapis.com"));
  } finally {
    globalThis.fetch = guard;
  }
});
