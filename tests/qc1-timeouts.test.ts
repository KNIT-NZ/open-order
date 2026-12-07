// Per-attempt timers on the drafter caller path (fake clock, stub caller; zero calls).
import assert from "node:assert/strict";
import test from "node:test";
import { draftRow } from "../lib/ai/qc1-drafter";
import { abortableSleep, armedTimeoutMs, runTimed, setQc1TimeoutsForTests, taskTimeoutMs, type TimedAttempt, type TimerClock } from "../lib/ai/qc1-timeouts";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function fakeClock(start = 0) {
  let now = start;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: TimerClock & { advance: (ms: number) => Promise<void>; pending: () => number } = {
    now: () => now,
    setTimeout: (fn, ms) => { id += 1; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: (handle) => { timers.delete(handle as number); },
    async advance(ms: number) {
      const target = now + ms;
      for (;;) {
        await flush();
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        now = due[1].at;
        timers.delete(due[0]);
        due[1].fn();
      }
      now = target;
      await flush();
    },
    pending: () => timers.size,
  };
  return clock;
}
const stuck = (signal: AbortSignal) => new Promise<string>((_, reject) => {
  signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
});

test("1. a stuck draft aborts at 75 s and a stuck JSON call at 30 s; outcome timeout, source per_call", async () => {
  for (const [task, ms] of [["answer.generate", 75_000], ["answer.validate", 30_000]] as const) {
    const clock = fakeClock();
    const log: TimedAttempt[] = [];
    const run = runTimed({ task, attempt: stuck, clock, attempts: log, maxAttempts: 1 });
    const settled = run.then(() => "ok", (error: { rawMessage?: string }) => error.rawMessage);
    await clock.advance(ms - 1);
    assert.equal(log.length, 0);
    await clock.advance(1);
    assert.equal(await settled, "gemini_timeout");
    assert.deepEqual(log, [{ outcome: "timeout", timeoutSource: "per_call", armedMs: ms, durationMs: ms }]);
  }
});

test("2. a stream that stalls mid-loop aborts and returns no partial text", async () => {
  const clock = fakeClock();
  const chunks: string[] = [];
  const caller = async ({ signal }: { signal: AbortSignal }) => {
    chunks.push("partial");
    await stuck(signal);
    return { text: chunks.join(""), finishReason: "STOP" };
  };
  const row = draftRow({ question: "Q?", pack: [], caller, clock, budgetDeadlineAt: 100_000 });
  await clock.advance(75_000);
  await clock.advance(75_000);
  const outcome = await row;
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.code, "draft_timeout");
  assert.ok(!outcome.answerText.includes("partial"));
  assert.ok(!JSON.stringify(outcome).includes("partial"));
});

test("3. the caller signal firing first rethrows AbortError, no retry, source caller_abort", async () => {
  const clock = fakeClock();
  const controller = new AbortController();
  const log: TimedAttempt[] = [];
  const run = runTimed({ task: "answer.generate", attempt: stuck, clock, attempts: log, callerSignal: controller.signal });
  const settled = run.then(() => "ok", (error: Error) => error.name);
  await clock.advance(1_000);
  controller.abort();
  assert.equal(await settled, "AbortError");
  assert.equal(log.length, 1);
  assert.equal(log[0].timeoutSource, "caller_abort");
});

test("4. a deadline 20 s away arms 19 s; 0.5 s away makes no call", async () => {
  assert.equal(armedTimeoutMs("answer.generate", 0, 20_000), 19_000);
  const clock = fakeClock();
  let calls = 0;
  const log: TimedAttempt[] = [];
  await assert.rejects(runTimed({ task: "answer.generate", attempt: async () => { calls += 1; return "x"; }, clock, attempts: log, budgetDeadlineAt: 500 }),
    (error: { rawMessage?: string }) => error.rawMessage === "gemini_timeout");
  assert.equal(calls, 0);
  assert.equal(log[0].timeoutSource, "request_deadline");
});

test("5. a timer timeout then success on retry records two attempts, the first stays timeout", async () => {
  const clock = fakeClock();
  const log: TimedAttempt[] = [];
  let calls = 0;
  const run = runTimed({ task: "answer.generate", clock, attempts: log, attempt: (signal) => { calls += 1; return calls === 1 ? stuck(signal) : Promise.resolve("done"); } });
  await clock.advance(75_000);
  await clock.advance(700);
  assert.equal(await run, "done");
  assert.deepEqual(log.map((item) => item.outcome), ["timeout", "ok"]);
});

test("6. the retry is suppressed when the next armed window is under 10 s", async () => {
  const clock = fakeClock();
  const log: TimedAttempt[] = [];
  const run = runTimed({ task: "answer.generate", attempt: stuck, clock, attempts: log, budgetDeadlineAt: 20_000 });
  const settled = run.then(() => "ok", (error: { rawMessage?: string }) => error.rawMessage);
  await clock.advance(19_000);
  assert.equal(await settled, "gemini_timeout");
  assert.equal(log.length, 1);
});

test("7. the backoff sleep aborts on the caller signal and never passes the deadline", async () => {
  const clock = fakeClock();
  const controller = new AbortController();
  const sleeping = abortableSleep(700, clock, controller.signal).then(() => "slept", (error: Error) => error.name);
  controller.abort();
  assert.equal(await sleeping, "AbortError");
  const capped = abortableSleep(5_000, clock, undefined, 1_500);
  await clock.advance(500);
  await capped;
  assert.equal(clock.now(), 500);
});

test("8. offline (no signal, no deadline) is bounded by the task timer", async () => {
  const clock = fakeClock();
  const log: TimedAttempt[] = [];
  const settled = runTimed({ task: "answer.generate", attempt: stuck, clock, attempts: log }).then(() => "ok", () => "timeout");
  await clock.advance(75_000);
  await clock.advance(700);
  await clock.advance(75_000);
  assert.equal(await settled, "timeout");
  assert.equal(log.length, 2);
});

test("9. the timer is cleared on success: no dangling handle", async () => {
  const clock = fakeClock();
  assert.equal(await runTimed({ task: "answer.generate", attempt: async () => "x", clock }), "x");
  assert.equal(clock.pending(), 0);
});

test("10. tester mode makes one attempt only", async () => {
  const before = process.env.OPEN_ORDER_INFERENCE_MODE;
  process.env.OPEN_ORDER_INFERENCE_MODE = "zero-billed-test";
  try {
    const clock = fakeClock();
    const log: TimedAttempt[] = [];
    const settled = runTimed({ task: "answer.generate", attempt: stuck, clock, attempts: log }).then(() => "ok", () => "timeout");
    await clock.advance(75_000);
    assert.equal(await settled, "timeout");
    assert.equal(log.length, 1);
  } finally {
    if (before === undefined) delete process.env.OPEN_ORDER_INFERENCE_MODE;
    else process.env.OPEN_ORDER_INFERENCE_MODE = before;
  }
});

test("11. route level: a draft timeout withholds, and repair is skipped when the remaining budget is under the floor", async () => {
  const clock = fakeClock();
  let calls = 0;
  const row = draftRow({ question: "Q?", pack: [], clock, budgetDeadlineAt: 80_000,
    caller: async ({ signal }) => { calls += 1; await stuck(signal); return { text: "", finishReason: "STOP" }; } });
  await clock.advance(79_000);
  const outcome = await row;
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.trace.repair.state, "repair_skipped_budget");
  assert.equal(calls, 1);
});

test("timer values: 75 s draft and repair, 30 s plan and validate; overrides clamp to 10-120 s; a test hook", () => {
  assert.equal(taskTimeoutMs("answer.repair"), 75_000);
  assert.equal(taskTimeoutMs("query.plan"), 30_000);
  const before = process.env.GEMINI_DRAFT_TIMEOUT_MS;
  process.env.GEMINI_DRAFT_TIMEOUT_MS = "500";
  try {
    assert.equal(taskTimeoutMs("answer.generate"), 10_000);
    process.env.GEMINI_DRAFT_TIMEOUT_MS = "999999";
    assert.equal(taskTimeoutMs("answer.generate"), 120_000);
  } finally {
    if (before === undefined) delete process.env.GEMINI_DRAFT_TIMEOUT_MS;
    else process.env.GEMINI_DRAFT_TIMEOUT_MS = before;
  }
  setQc1TimeoutsForTests({ draft: 5 });
  assert.equal(taskTimeoutMs("answer.generate"), 5);
  setQc1TimeoutsForTests(null);
  assert.equal(taskTimeoutMs("answer.generate"), 75_000);
});
