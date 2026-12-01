import assert from "node:assert/strict";
import test from "node:test";
import { STATUS_EXPLANATIONS, type StatusLine } from "../lib/open-order/status-line";
import { answerDraft, askRoute, authority, QUOTE } from "./answer-route-harness";

const TWO = [authority("SO 1", "s1"), authority("SO 2", "s2")];
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 2]`]],
]);

test("bottom-line rebuild outage: only the checked lines are served, as partial", async () => {
  const { done } = await askRoute({ draft: DRAFT, authorities: TWO, reject: ["claim-1"], recoveryThrow: true });
  const answer = String(done.answerText);
  assert.equal(done.fallbackCode, "none");
  assert.equal(done.answerState, "partial");
  const line = done.statusLine as StatusLine;
  assert.equal(line.status, "partial");
  assert.equal(line.text.endsWith("· Status: partial"), true);
  assert.equal(STATUS_EXPLANATIONS[line.status], STATUS_EXPLANATIONS.partial);
  assert.equal(answer.includes("Bottom line:"), false);
  assert.match(answer, /^What this means:\n/);
  assert.equal(answer.includes(`${QUOTE} [SO 2]`), true);
  assert.equal(answer.includes("[SO 1]"), false);
  assert.match(String(done.claimValidationNote), /bottom_line_recovery=unavailable_original_rejection_preserved/);
});

test("bottom-line rebuild outage: an incident question still abstains", async () => {
  const { done } = await askRoute({
    draft: DRAFT, authorities: TWO, reject: ["claim-1"], recoveryThrow: true,
    incident: true, adjudicatorSelects: ["SO 1", "SO 2"],
  });
  assert.equal(done.fallbackCode, "bottom_line_lost");
  assert.equal(done.answerState, "not_answered");
  assert.equal((done.statusLine as StatusLine).status, "not_verified");
});

test("bottom-line rebuild outage: a rejection outside the Bottom line still abstains", async () => {
  const three = [...TWO, authority("SO 3", "s3")];
  const draft = answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 1]`]],
    ["What this means:", [`${QUOTE} [SO 2]`, `${QUOTE} [SO 3]`]],
  ]);
  const { done } = await askRoute({ draft, authorities: three, reject: ["claim-1", "claim-3"], recoveryThrow: true });
  assert.equal(done.fallbackCode, "bottom_line_lost");
  assert.equal(done.answerState, "not_answered");
});

test("bottom-line rebuild outage: nothing left to serve still abstains", async () => {
  const { done } = await askRoute({ draft: DRAFT, authorities: TWO, reject: ["claim-1", "claim-2"], recoveryThrow: true });
  assert.equal(done.fallbackCode, "bottom_line_lost");
});

test("bottom-line rebuild: a rebuild that runs and is rejected still abstains", async () => {
  const { done } = await askRoute({ draft: DRAFT, authorities: TWO, reject: ["claim-1"] });
  assert.equal(done.fallbackCode, "bottom_line_lost");
  assert.equal(done.answerState, "not_answered");
});
