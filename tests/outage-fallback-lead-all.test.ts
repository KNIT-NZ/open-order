import assert from "node:assert/strict";
import test from "node:test";
import { FALLBACK_NOTICE, OUTAGE_NOTICE_SECTION, type StatusLine } from "../lib/open-order/status-line";
import { leadWithFallbackNotice } from "../lib/procedural-reasoning";
import { answerDraft, askRoute, assertWithheldPayload, QUOTE, type AskInput } from "./answer-route-harness";

// Every fallback leads with exactly one notice. Mocks only.
const draft = (label: string) => answerDraft([
  ["Bottom line:", [`${QUOTE} [${label}]`]],
  ["What this means:", [`${QUOTE} [${label}]`]],
]);
const count = (text: string, notice: string) => text.split(notice).length - 1;

const SITES: ReadonlyArray<readonly [string, AskInput, string]> = [
  ["an empty draft", { draft: "" }, "empty_draft"],
  ["a draft citing no listed source", { draft: draft("SO 9") }, "prune_emptied_draft"],
  ["a claim-check rejection of every claim", { draft: draft("SO 1"), reject: ["claim-1", "claim-2"] }, "bottom_line_lost"],
];

for (const [name, input, code] of SITES) {
  test(`fallback notice: ${name} under an adjudication outage leads with the outage notice once`, async () => {
    const result = await askRoute({ ...input, incident: true, adjudicator: "throw" });
    const { done } = result;
    // The route still builds the fallback in memory; the browser gets its lead notice only.
    const answer = String(result.serverAnswerText);
    assertWithheldPayload(result, [OUTAGE_NOTICE_SECTION]);
    assert.equal(done.fallbackCode, code);
    assert.equal(answer.startsWith(`${OUTAGE_NOTICE_SECTION}\n\nBottom line:\n`), true);
    assert.equal(count(answer, OUTAGE_NOTICE_SECTION), 1);
    assert.equal(count(answer, FALLBACK_NOTICE), 0);
    assert.equal((done.statusLine as StatusLine).status, "not_verified");
    assert.equal(done.answerState, "not_answered");
  });

  test(`fallback notice: ${name} without an outage leads with the fallback notice once`, async () => {
    const result = await askRoute({ ...input });
    const { done } = result;
    const answer = String(result.serverAnswerText);
    assertWithheldPayload(result, [FALLBACK_NOTICE]);
    assert.equal(done.fallbackCode, code);
    assert.equal(answer.startsWith(`${FALLBACK_NOTICE}\n\nBottom line:\n`), true);
    assert.equal(count(answer, FALLBACK_NOTICE), 1);
    assert.equal(count(answer, OUTAGE_NOTICE_SECTION), 0);
    assert.equal((done.statusLine as StatusLine).status, "not_verified");
    assert.equal(done.answerState, "not_answered");
  });
}

test("fallback notice: a served answer carries neither notice", async () => {
  const { done } = await askRoute({ draft: draft("SO 1") });
  const answer = String(done.answerText);
  assert.equal(done.fallbackCode, "none");
  assert.equal(answer.startsWith("Bottom line:\n"), true);
  assert.equal(count(answer, FALLBACK_NOTICE), 0);
  assert.equal(count(answer, OUTAGE_NOTICE_SECTION), 0);
});

test("fallback notice: leading placement is idempotent", () => {
  const text = "Bottom line:\nNothing was concluded.";
  const once = leadWithFallbackNotice(text);
  assert.equal(once, `${FALLBACK_NOTICE}\n\n${text}`);
  assert.equal(leadWithFallbackNotice(once), once);
  assert.equal(leadWithFallbackNotice(""), FALLBACK_NOTICE);
});
