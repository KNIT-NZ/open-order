import assert from "node:assert/strict";
import test from "node:test";
import { FALLBACK_NOTICE, OUTAGE_NOTICE_SECTION, type StatusLine } from "../lib/open-order/status-line";
import { answerDraft, askRoute, assertWithheldPayload, QUOTE } from "./answer-route-harness";

const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 1]`]],
]);

function count(text: string): number {
  return text.split(OUTAGE_NOTICE_SECTION).length - 1;
}

for (const [name, failing, code, reason] of [
  ["a claim-check outage", { validator: "throw" }, "validation_unavailable", "The claim check did not complete."],
  ["a drafting outage", { drafter: "throw" }, "drafting_unavailable", "Answer generation did not complete."],
] as const) {
  test(`outage fallback: adjudication outage plus ${name} names the step that did not complete`, async () => {
    const result = await askRoute({ draft: DRAFT, incident: true, adjudicator: "throw", ...failing });
    const { done } = result;
    // The route still builds the fallback in memory; the browser gets its lead notice only, with no cite list.
    const answer = String(result.serverAnswerText);
    assertWithheldPayload(result, [OUTAGE_NOTICE_SECTION]);
    assert.equal(done.fallbackCode, code);
    assert.equal(answer.startsWith(`${OUTAGE_NOTICE_SECTION}\n\nBottom line:\n${reason}\n`), true);
    assert.equal(answer.includes("Bottom line:\nSources were retrieved"), false);
    assert.match(answer, /Possibly relevant, not confirmed to apply:\n- \[SO 1\]/);
    assert.equal(count(answer), 1);
    assert.equal(answer.endsWith(OUTAGE_NOTICE_SECTION), false);
    assert.equal(answer.includes(FALLBACK_NOTICE), false);
    assert.equal((done.statusLine as StatusLine).status, "not_verified");
    assert.equal(done.answerState, "not_answered");
  });

  test(`outage fallback: ${name} without an adjudication outage leads with the fallback notice, not the outage notice`, async () => {
    const result = await askRoute({ draft: DRAFT, ...failing });
    const { done } = result;
    const answer = String(result.serverAnswerText);
    assertWithheldPayload(result, [FALLBACK_NOTICE]);
    assert.equal(done.fallbackCode, code);
    assert.equal(answer.startsWith(`${FALLBACK_NOTICE}\n\nBottom line:\n${reason.slice(0, -1)}; the selected authorities are available for inspection [SO 1].\n`), true);
    assert.equal(count(answer), 0);
    assert.equal(answer.split(FALLBACK_NOTICE).length - 1, 1);
  });
}
