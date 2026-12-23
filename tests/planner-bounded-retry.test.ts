// Planner retry selector. Mocked invokes only: no model or network call.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AiProviderError } from "../lib/ai/errors";
import {
  AiOperationFailure,
  PLANNER_RETRY_ENV,
  plannerRetryFromEnv,
  runClaimValidationWithRetry,
  STAGE_RETRY_DELAY_MAX_MS,
  STAGE_RETRY_RESERVE_MS,
} from "../lib/ai/provider-resilience";
import { ANSWER_STREAM_DEADLINE_MS } from "../lib/open-order/answer-stream";

const START = 1_700_000;
const DEADLINE = START + ANSWER_STREAM_DEADLINE_MS;
const OFF: { readonly [key: string]: string | undefined } = {};
const ON = { [PLANNER_RETRY_ENV]: "1" } as const;

function statusError(status: number): AiProviderError {
  return new AiProviderError({
    message: "synthetic",
    kind: status === 429 ? "rate_limited" : status >= 500 && status !== 501 ? "unavailable" : "upstream",
    statusCode: status,
    retryable: status === 429 || status === 500 || status === 502 || status === 503 || status === 504,
    provider: "gemini",
  });
}

type Phase = "planning" | "drafting" | "claim_validation" | "post_validation";
type Fault = number | "timeout" | "deadline" | "network";

async function invoke(input: {
  mode: "production" | "zero-billed-test";
  failures: Fault[];
  phase?: Phase;
  selector?: { readonly [key: string]: string | undefined };
  omitSelector?: boolean;
  answerValidation?: boolean;
  sourceVerification?: boolean;
  at?: number;
  signal?: AbortSignal;
  emitted?: () => boolean;
}): Promise<{ calls: number; outcome: unknown }> {
  let calls = 0;
  const outcome = await runClaimValidationWithRetry({
    phase: input.phase ?? "planning",
    answerValidation: input.answerValidation,
    sourceVerification: input.sourceVerification,
    ...(input.omitSelector ? {} : { plannerRetryEnv: input.selector ?? OFF }),
    testerLane: input.mode === "zero-billed-test",
    requestStartedAt: START,
    deadlineAt: DEADLINE,
    now: () => input.at ?? START,
    sleep: async () => undefined,
    signal: input.signal,
    emitted: input.emitted,
    invoke: async () => {
      calls += 1;
      if (calls > 4) throw new Error("runaway retry");
      const fault = input.failures[calls - 1];
      if (fault === undefined) return "ok";
      if (fault === "timeout") {
        const error = new Error("synthetic timeout");
        error.name = "AbortError";
        throw error;
      }
      if (fault === "deadline") throw Object.assign(new Error("synthetic deadline"), { code: "DEADLINE_EXCEEDED" });
      if (fault === "network") throw Object.assign(new Error("fetch failed"), { code: "ECONNRESET" });
      throw statusError(fault);
    },
  }).catch((error: unknown) => error);
  return { calls, outcome };
}

test("the planner selector is on only for the exact value 1", () => {
  assert.equal(PLANNER_RETRY_ENV, "OPEN_ORDER_PLANNER_RETRY");
  assert.equal(plannerRetryFromEnv(ON), true);
  const rejected = [undefined, "", "0", "2", "true", "yes", "on", " 1", "1 ", "01", "1\n"];
  for (const value of rejected) {
    assert.equal(plannerRetryFromEnv({ [PLANNER_RETRY_ENV]: value }), false, JSON.stringify(value));
  }
  assert.equal(plannerRetryFromEnv(OFF), false);
});

test("query.plan uses the planning phase of the single retry wrapper", () => {
  const source = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  const taskAt = source.indexOf('task: "query.plan"');
  assert.ok(taskAt > 0);
  assert.equal(source.split('task: "query.plan"').length - 1, 1);
  const wrapperAt = source.lastIndexOf("runClaimValidationWithRetry(", taskAt);
  assert.ok(wrapperAt > 0 && taskAt - wrapperAt < 900);
  const head = source.slice(wrapperAt, taskAt);
  assert.match(head, /phase: "planning"/);
  assert.match(head, /deadlineAt: budgetDeadlineAt/);
  assert.match(head, /signal: activeSignal/);
  const owned = source.indexOf("retryOwned: true", taskAt);
  const close = source.indexOf("})).value", taskAt);
  assert.ok(owned > taskAt && close > owned && owned < close);
});

test("selector off: a planning 5xx stays one attempt in the tester lane and two in production", async () => {
  for (const status of [500, 502, 503, 504]) {
    const tester = await invoke({ mode: "zero-billed-test", failures: [status, status], selector: OFF });
    assert.equal(tester.calls, 1, String(status));
    assert.ok(tester.outcome instanceof AiOperationFailure, String(status));
    assert.equal((tester.outcome as AiOperationFailure).diagnostic.attempts, 1, String(status));
    assert.equal((tester.outcome as AiOperationFailure).diagnostic.phase, "planning", String(status));
    const production = await invoke({ mode: "production", failures: [status], selector: OFF });
    assert.equal(production.calls, 2, String(status));
    assert.deepEqual(production.outcome, { value: "ok", attempts: 2 }, String(status));
  }
});

test("selector on: a 5xx then success is one retry in the tester lane and in production", async () => {
  for (const mode of ["zero-billed-test", "production"] as const) {
    for (const status of [500, 502, 503, 504]) {
      const result = await invoke({ mode, failures: [status], selector: ON });
      assert.equal(result.calls, 2, `${mode} ${status}`);
      assert.deepEqual(result.outcome, { value: "ok", attempts: 2 }, `${mode} ${status}`);
    }
  }
});

test("selector on: a second 5xx fails closed and never makes a third attempt", async () => {
  for (const mode of ["zero-billed-test", "production"] as const) {
    const result = await invoke({ mode, failures: [503, 503, 503], selector: ON });
    assert.equal(result.calls, 2, mode);
    assert.ok(result.outcome instanceof AiOperationFailure, mode);
    assert.equal(result.outcome.diagnostic.httpStatus, 503, mode);
    assert.equal(result.outcome.diagnostic.attempts, 2, mode);
    assert.equal(result.outcome.diagnostic.phase, "planning", mode);
    assert.equal(result.outcome.diagnostic.retryable, true, mode);
  }
});

test("selector on: 429, other 4xx, 501, timeout, abort and network errors are not retried", async () => {
  for (const mode of ["zero-billed-test", "production"] as const) {
    for (const fault of [429, 400, 403, 404, 408, 501, 520, "timeout", "deadline", "network"] as const) {
      const result = await invoke({ mode, failures: [fault, 503], selector: ON });
      assert.equal(result.calls, 1, `${mode} ${fault}`);
      assert.ok(result.outcome instanceof AiOperationFailure, `${mode} ${fault}`);
      assert.equal(result.outcome.diagnostic.attempts, 1, `${mode} ${fault}`);
    }
  }
});

test("selector on: an aborted signal, sent text, or a deadline inside the reserve skips the retry", async () => {
  const aborted = new AbortController();
  aborted.abort();
  const signal = await invoke({
    mode: "zero-billed-test", failures: [503, 503], selector: ON, signal: aborted.signal,
  });
  assert.equal(signal.calls, 1);
  assert.ok(signal.outcome instanceof DOMException);
  assert.equal((signal.outcome as DOMException).name, "AbortError");

  const emitted = await invoke({
    mode: "zero-billed-test", failures: [503, 503], selector: ON, emitted: () => true,
  });
  assert.equal(emitted.calls, 1);
  assert.ok(emitted.outcome instanceof AiOperationFailure);

  const late = START + ANSWER_STREAM_DEADLINE_MS - STAGE_RETRY_DELAY_MAX_MS - STAGE_RETRY_RESERVE_MS;
  const inside = await invoke({ mode: "zero-billed-test", failures: [503], selector: ON, at: late });
  assert.equal(inside.calls, 1);
  const room = await invoke({ mode: "zero-billed-test", failures: [503], selector: ON, at: late - 1 });
  assert.equal(room.calls, 2);
  assert.deepEqual(room.outcome, { value: "ok", attempts: 2 });
});

test("selector on does not give other stages the planning retry", async () => {
  for (const phase of ["drafting", "claim_validation", "post_validation"] as const) {
    const tester = await invoke({
      mode: "zero-billed-test", failures: [503, 503], phase, selector: ON,
    });
    assert.equal(tester.calls, 1, phase);
    const production = await invoke({ mode: "production", failures: [503, 503], phase, selector: ON });
    assert.equal(production.calls, 2, phase);
  }
});

test("values other than 1 leave the tester-lane planner at one attempt", async () => {
  for (const value of ["", "0", "true", " 1", "1 "]) {
    const result = await invoke({
      mode: "zero-billed-test",
      failures: [503, 503],
      selector: { [PLANNER_RETRY_ENV]: value },
    });
    assert.equal(result.calls, 1, JSON.stringify(value));
  }
});

test("answer validation and source verification keep their retry with the selector off or on", async () => {
  for (const selector of [OFF, ON]) {
    const validate = await invoke({
      mode: "zero-billed-test",
      failures: [503],
      phase: "claim_validation",
      answerValidation: true,
      selector,
    });
    assert.equal(validate.calls, 2);
    const verify = await invoke({
      mode: "zero-billed-test",
      failures: [503],
      phase: "claim_validation",
      sourceVerification: true,
      selector,
    });
    assert.equal(verify.calls, 2);
    const shared = await invoke({
      mode: "zero-billed-test",
      failures: [503, 503],
      phase: "claim_validation",
      selector,
    });
    assert.equal(shared.calls, 1);
  }
});

test("an omitted selector follows the process value for a planning 503", async () => {
  const enabled = plannerRetryFromEnv();
  const result = await invoke({
    mode: "zero-billed-test", failures: [503, 503], omitSelector: true,
  });
  assert.equal(result.calls, enabled ? 2 : 1);
  assert.equal(enabled, process.env[PLANNER_RETRY_ENV] === "1");
});
