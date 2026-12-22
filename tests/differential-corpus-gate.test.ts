// Gate probes for the differential runner. No provider, database or network call is made.
import assert from "node:assert/strict";
import test from "node:test";
import { differentialGate } from "../scripts/differential/gate";
import { readAnswerDoneEvent } from "../scripts/differential/route-harness";

test("differential gate fails on zero total or an empty corpus", () => {
  assert.equal(differentialGate([652, 32, 500], 0), "PASS");
  assert.equal(differentialGate([], 0), "FAIL");
  assert.equal(differentialGate([0], 0), "FAIL");
  assert.equal(differentialGate([652, 0, 500], 0), "FAIL");
  assert.equal(differentialGate([32], 1), "FAIL");
});

test("a missing SSE done event throws instead of counting as withheld", () => {
  assert.throws(() => readAnswerDoneEvent(""), /no SSE done event/);
  assert.throws(() => readAnswerDoneEvent("event: token\ndata: {\"abstained\":false}\n\n", "grid:0"), /for grid:0/);
  assert.throws(() => readAnswerDoneEvent("event: done\n\n"), /no SSE done event/);
  const done = readAnswerDoneEvent('event: done\ndata: {"abstained":false,"answerState":"answered"}\n\n');
  assert.equal(done.abstained, false);
  assert.equal(done.answerState, "answered");
});
