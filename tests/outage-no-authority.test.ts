import assert from "node:assert/strict";
import test from "node:test";
import { FALLBACK_NOTICE, OUTAGE_NOTICE_SECTION, type StatusLine } from "../lib/open-order/status-line";
import { answerDraft, askRoute, authority, QUOTE } from "./answer-route-harness";

// A heading the source-scope filter rejects for this question ("suspending a member").
const OFF_SCOPE = [{ ...authority("SO 1", "s1"), heading: "Suspending a member" }];
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 1]`]],
]);

function count(text: string): number {
  return text.split(OUTAGE_NOTICE_SECTION).length - 1;
}

test("outage fallback: an adjudication outage that leaves no source adds the notice once", async () => {
  const { done, validatorCalls } = await askRoute({ draft: DRAFT, authorities: OFF_SCOPE, incident: true, adjudicator: "throw" });
  const answer = String(done.answerText);
  assert.equal(done.fallbackCode, "no_authority_selected");
  assert.equal(validatorCalls, 0);
  assert.equal(answer.includes(QUOTE), false);
  assert.equal(count(answer), 1);
  assert.equal(answer.startsWith(`${OUTAGE_NOTICE_SECTION}\n\nBottom line:\n`), true);
  assert.equal(answer.includes(FALLBACK_NOTICE), false);
  assert.equal((done.statusLine as StatusLine).status, "not_verified");
});

test("outage fallback: no selected source without an outage adds no outage notice and leads with the fallback notice", async () => {
  const { done } = await askRoute({ draft: DRAFT, authorities: OFF_SCOPE, incident: true, adjudicatorSelects: [] });
  assert.equal(done.fallbackCode, "no_authority_selected");
  assert.equal(count(String(done.answerText)), 0);
  assert.equal(String(done.answerText).startsWith(`${FALLBACK_NOTICE}\n\nBottom line:\n`), true);
});
