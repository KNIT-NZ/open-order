// Source-verification retry. Mocked providers only: no model or network call.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AiProviderError } from "../lib/ai/errors";
import {
  AiOperationFailure,
  runClaimValidationWithRetry,
  STAGE_RETRY_DELAY_MAX_MS,
  STAGE_RETRY_RESERVE_MS,
} from "../lib/ai/provider-resilience";
import { ANSWER_STREAM_DEADLINE_MS } from "../lib/open-order/answer-stream";
import { runRouteScenario } from "../scripts/differential/route-harness";

const START = 1_000_000;
const DEADLINE = START + ANSWER_STREAM_DEADLINE_MS;
const RETRY_LABEL = "Retrying source verification after a transient AI-service error";

function statusError(status: number): AiProviderError {
  return new AiProviderError({
    message: "synthetic",
    kind: status === 429 ? "rate_limited" : status >= 500 && status !== 501 ? "unavailable" : "upstream",
    statusCode: status,
    retryable: status === 429 || status === 500 || status === 502 || status === 503 || status === 504,
    provider: "gemini",
  });
}

async function invoke(input: {
  mode: "production" | "zero-billed-test";
  failures: Array<number | "timeout" | "deadline" | "network">;
  sourceVerification?: boolean;
  phase?: "planning" | "drafting" | "claim_validation" | "post_validation";
  at?: number;
  signal?: AbortSignal;
  emitted?: () => boolean;
}): Promise<{ calls: number; outcome: unknown }> {
  let calls = 0;
  const outcome = await runClaimValidationWithRetry({
    phase: input.phase,
    sourceVerification: input.sourceVerification,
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

test("source.verify uses the single retry wrapper", () => {
  const source = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  const flagAt = source.indexOf("sourceVerification: true");
  assert.ok(flagAt > 0);
  const wrapperAt = source.lastIndexOf("runClaimValidationWithRetry(", flagAt);
  assert.ok(wrapperAt > 0);
  const head = source.slice(wrapperAt, wrapperAt + 700);
  assert.match(head, /sourceVerification: true/);
  assert.match(head, /deadlineAt: budgetDeadlineAt/);
  assert.match(head, /signal: activeSignal/);
  const ownedAt = source.lastIndexOf("retryOwned: true", flagAt);
  assert.ok(ownedAt > wrapperAt - 800 && ownedAt < flagAt);
  assert.equal(source.includes(RETRY_LABEL), true);
  assert.equal(source.split("sourceVerification: true").length - 1, 1);
});

test("a 5xx then success is one retry in the tester lane and in production", async () => {
  for (const mode of ["zero-billed-test", "production"] as const) {
    for (const status of [500, 502, 503, 504]) {
      const result = await invoke({ mode, failures: [status], sourceVerification: true });
      assert.equal(result.calls, 2, `${mode} ${status}`);
      assert.deepEqual(result.outcome, { value: "ok", attempts: 2 }, `${mode} ${status}`);
    }
  }
});

test("a second 5xx fails closed and never makes a third attempt", async () => {
  for (const mode of ["zero-billed-test", "production"] as const) {
    const result = await invoke({ mode, failures: [503, 503, 503], sourceVerification: true });
    assert.equal(result.calls, 2, mode);
    assert.ok(result.outcome instanceof AiOperationFailure, mode);
    assert.equal(result.outcome.diagnostic.httpStatus, 503, mode);
    assert.equal(result.outcome.diagnostic.attempts, 2, mode);
  }
});

test("429, other 4xx, 501, timeout, abort and network errors are not retried", async () => {
  for (const mode of ["zero-billed-test", "production"] as const) {
    for (const fault of [429, 400, 403, 404, 501, 520, "timeout", "deadline", "network"] as const) {
      const result = await invoke({ mode, failures: [fault, 503], sourceVerification: true });
      assert.equal(result.calls, 1, `${mode} ${fault}`);
      assert.ok(result.outcome instanceof AiOperationFailure, `${mode} ${fault}`);
      assert.equal(result.outcome.diagnostic.attempts, 1, `${mode} ${fault}`);
    }
  }
});

test("an aborted signal, sent text, or a deadline inside the reserve skips the retry", async () => {
  const aborted = new AbortController();
  aborted.abort();
  const signal = await invoke({
    mode: "zero-billed-test", failures: [503, 503], sourceVerification: true, signal: aborted.signal,
  });
  assert.equal(signal.calls, 1);
  assert.ok(signal.outcome instanceof DOMException);
  assert.equal(signal.outcome.name, "AbortError");

  const emitted = await invoke({
    mode: "zero-billed-test", failures: [503, 503], sourceVerification: true, emitted: () => true,
  });
  assert.equal(emitted.calls, 1);

  const late = START + ANSWER_STREAM_DEADLINE_MS - STAGE_RETRY_DELAY_MAX_MS - STAGE_RETRY_RESERVE_MS;
  const inside = await invoke({ mode: "zero-billed-test", failures: [503], sourceVerification: true, at: late });
  assert.equal(inside.calls, 1);
  const room = await invoke({ mode: "zero-billed-test", failures: [503], sourceVerification: true, at: late - 1 });
  assert.equal(room.calls, 2);
});

test("other stages do not gain the source-verification retry in the tester lane", async () => {
  const tester = await invoke({ mode: "zero-billed-test", failures: [503, 503], phase: "planning" });
  assert.equal(tester.calls, 1);
  const production = await invoke({ mode: "production", failures: [503, 503], phase: "planning" });
  assert.equal(production.calls, 2);
  const flaggedOtherPhase = await invoke({
    mode: "zero-billed-test", failures: [503, 503], phase: "planning", sourceVerification: true,
  });
  assert.equal(flaggedOtherPhase.calls, 1);
});

test("route: a failed verify after the retry withholds only when the act facet is set", async () => {
  const withheld = await runRouteScenario({
    id: "verify-failed-facet",
    body: "The Chair may adjourn the debate.",
    quote: "The Chair may adjourn the debate.",
    action: "adjourn the debate",
    verb: "adjourn",
    object: "debate",
    question: "Explain the rule on adjourning the debate.",
    bottom: "The Chair may adjourn the debate [SO 730].",
    label: "SO 730",
    adjudicationRoute: "planner_explain_rule",
    check: "clean",
    units: [
      { citationLabel: "SO 730", body: "The Chair may adjourn the debate." },
      { citationLabel: "SO 731", body: "A member may reserve the gallery for visitors during the proceeding." },
    ],
    verification: { mode: "failed" },
  });
  assert.equal(withheld.served, false);
  assert.equal(withheld.fallbackCode, "no_authority_selected");
  assert.equal(withheld.answerState, "not_answered");

  const served = await runRouteScenario({
    id: "verify-failed-clean",
    body: "The Chair may adjourn the debate.",
    quote: "The Chair may adjourn the debate.",
    action: "adjourn the debate",
    verb: "adjourn",
    object: "debate",
    question: "Explain the rule on adjourning the debate.",
    bottom: "The Chair may adjourn the debate [SO 732].",
    label: "SO 732",
    adjudicationRoute: "planner_explain_rule",
    check: "clean",
    units: [{ citationLabel: "SO 732", body: "The Chair may adjourn the debate." }],
    verification: { mode: "failed" },
  });
  assert.equal(served.served, true);
  assert.equal(served.fallbackCode, "none");
});
