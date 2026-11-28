import assert from "node:assert/strict";
import test from "node:test";
import { AiProviderError } from "../lib/ai/errors";
import { AiOperationFailure, runClaimValidationWithRetry } from "../lib/ai/provider-resilience";

const T0 = Date.parse("2026-11-29T00:00:00.000Z");
const DEADLINE = T0 + 270_000;

function transient(): AiProviderError {
  return new AiProviderError({
    message: "The AI provider is temporarily unavailable.",
    kind: "unavailable",
    statusCode: 503,
    retryable: true,
    provider: "gemini",
  });
}

/** A manual clock: each invoke advances it by the call's duration, and sleep advances it too. */
function harness(start: number, callMs: number[]) {
  let clock = start;
  let invokes = 0;
  return {
    now: () => clock,
    sleep: async (ms: number) => { clock += ms; },
    invoke: async () => {
      clock += callMs[invokes] ?? 0;
      invokes += 1;
      if (invokes === 1) throw transient();
      return "ok";
    },
    invokes: () => invokes,
  };
}

test("a slow request with a fast failed call still retries once", async () => {
  const h = harness(T0 + 200_000, [2_000, 2_000]);
  const result = await runClaimValidationWithRetry({
    invoke: h.invoke, budgetDeadlineAt: DEADLINE, now: h.now, sleep: h.sleep,
  });
  assert.equal(result.value, "ok");
  assert.equal(result.attempts, 2);
  assert.equal(h.invokes(), 2);
});

test("a failed call longer than the window is not retried", async () => {
  const h = harness(T0 + 1_000, [30_000]);
  const failure = await runClaimValidationWithRetry({
    invoke: h.invoke, budgetDeadlineAt: DEADLINE, now: h.now, sleep: h.sleep,
  }).catch((error: unknown) => error);
  assert.ok(failure instanceof AiOperationFailure);
  assert.equal(failure.diagnostic.retryable, true);
  assert.equal(h.invokes(), 1);
});

test("a retry that would not finish before the deadline margin is skipped", async () => {
  // Fails 9s before the deadline after a 4s call: needs 0.5s + 5s + 5s = 10.5s.
  const h = harness(DEADLINE - 13_000, [4_000]);
  const failure = await runClaimValidationWithRetry({
    invoke: h.invoke, budgetDeadlineAt: DEADLINE, now: h.now, sleep: h.sleep,
  }).catch((error: unknown) => error);
  assert.ok(failure instanceof AiOperationFailure);
  assert.equal(h.invokes(), 1);
});

test("an already-aborted caller does not sleep or report a retry", async () => {
  const before = new AbortController();
  before.abort();
  const h = harness(T0, [1_000, 1_000]);
  let slept = 0;
  let retried = 0;
  await runClaimValidationWithRetry({
    invoke: h.invoke,
    budgetDeadlineAt: DEADLINE,
    signal: before.signal,
    now: h.now,
    sleep: async () => { slept += 1; },
    onRetry: () => { retried += 1; },
  }).catch(() => undefined);
  assert.equal(h.invokes(), 1);
  assert.equal(slept, 0);
  assert.equal(retried, 0);
});

test("the five-second call floor is what skips a retry", async () => {
  // A 4s call that fails with 10s left needs 10.5s with the floor and 9.5s without it.
  const h = harness(DEADLINE - 14_000, [4_000, 4_000]);
  const failure = await runClaimValidationWithRetry({
    invoke: h.invoke, budgetDeadlineAt: DEADLINE, now: h.now, sleep: h.sleep,
  }).catch((error: unknown) => error);
  assert.ok(failure instanceof AiOperationFailure);
  assert.equal(h.invokes(), 1);
});

test("an aborted caller is never retried, before or during the backoff", async () => {
  const before = new AbortController();
  before.abort();
  const h1 = harness(T0, [1_000, 1_000]);
  await runClaimValidationWithRetry({
    invoke: h1.invoke, budgetDeadlineAt: DEADLINE, signal: before.signal, now: h1.now, sleep: h1.sleep,
  }).catch(() => undefined);
  assert.equal(h1.invokes(), 1);

  const during = new AbortController();
  const h2 = harness(T0, [1_000, 1_000]);
  await runClaimValidationWithRetry({
    invoke: h2.invoke, budgetDeadlineAt: DEADLINE, signal: during.signal, now: h2.now,
    sleep: async (ms) => { await h2.sleep(ms); during.abort(); },
  }).catch(() => undefined);
  assert.equal(h2.invokes(), 1);
});
