import assert from "node:assert/strict";
import test from "node:test";
import { OUTAGE_DRAFT_MARKER, OUTAGE_NOTICE_SECTION, type StatusLine } from "../lib/open-order/status-line";
import {
  OUTAGE_NOTICE_PLACEMENT,
  appendOutageNotice,
  leadWithOutageNotice,
  placeOutageNotice,
} from "../lib/procedural-reasoning";
import { answerDraft, askRoute, authority, QUOTE } from "./answer-route-harness";

function count(text: string): number {
  return text.split(OUTAGE_NOTICE_SECTION).length - 1;
}

test("outage notice: an adjudication outage serves only checked lines, led by the notice", async () => {
  const draft = answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 1]`]],
    ["What this means:", [`${QUOTE} [SO 1]`]],
  ]);
  const { done, validatorCalls } = await askRoute({ draft, incident: true, adjudicator: "throw" });
  const answer = String(done.answerText);
  assert.ok(validatorCalls >= 1, "the claim check ran before the draft was served");
  assert.equal(answer.startsWith(`${OUTAGE_NOTICE_SECTION}\n\n${OUTAGE_DRAFT_MARKER}\n\n${QUOTE} [SO 1]`), true);
  assert.equal(count(answer), 1);
  assert.equal(answer.includes("Bottom line:"), false);
  assert.equal((done.statusLine as StatusLine).status, "not_verified");
  assert.notEqual(done.answerState, "supported");
  const authorities = done.authorities as Array<{ unconfirmed?: boolean }>;
  assert.ok(authorities.length >= 1);
  assert.ok(authorities.every((item) => item.unconfirmed === true));
});

test("outage notice: a claim-check rejection under an outage is still removed", async () => {
  const two = [authority("SO 1", "s1"), authority("SO 2", "s2")];
  const draft = answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 1]`]],
    ["What this means:", [`${QUOTE} [SO 1]`, `${QUOTE} [SO 2]`]],
  ]);
  const { done } = await askRoute({ draft, authorities: two, incident: true, adjudicator: "throw", reject: ["claim-3"] });
  const answer = String(done.answerText);
  assert.equal(answer.startsWith(OUTAGE_NOTICE_SECTION), true);
  assert.equal(answer.includes("[SO 2]"), false);
  assert.equal((done.statusLine as StatusLine).status, "not_verified");
});

test("outage notice: the leading placement is idempotent and switchable", () => {
  assert.equal(OUTAGE_NOTICE_PLACEMENT, "lead");
  const text = "Bottom line:\nA direct answer.";
  const once = leadWithOutageNotice(text);
  assert.equal(once, `${OUTAGE_NOTICE_SECTION}\n\n${text}`);
  assert.equal(leadWithOutageNotice(once), once);
  assert.equal(leadWithOutageNotice(""), OUTAGE_NOTICE_SECTION);
  assert.equal(placeOutageNotice(text), once);
  assert.equal(placeOutageNotice(text, "end"), appendOutageNotice(text));
  assert.equal(count(placeOutageNotice(placeOutageNotice(text, "end"))), 1);
});
