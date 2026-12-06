import assert from "node:assert/strict";
import test from "node:test";
import { FALLBACK_NOTICE, OUTAGE_DRAFT_MARKER, OUTAGE_NOTICE_SECTION, type StatusLine } from "../lib/open-order/status-line";
import { demoteOutageDraft, leadWithOutageNotice } from "../lib/procedural-reasoning";
import { answerDraft, askRoute, assertWithheldPayload, authority, QUOTE } from "./answer-route-harness";

// After an adjudication outage the served draft has no Bottom line, leads with the
// notice, and carries the do-not-quote marker once, ahead of every draft section. Mocks only.
const count = (text: string, part: string) => text.split(part).length - 1;
const FORUM_CAVEAT = "has not been confirmed to be the body the question is about.";
const bottomLineLines = (text: string) => text.split("\n").filter((line) => line.trim() === "Bottom line:").length;
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 1]`, `${QUOTE} [SO 1]`]],
]);
// A path the forum check reads as uncertain for the Chamber, so the hedge places forum caveats.
const FORUM = [{ ...authority("SO 1", "s1"), path: ["Select committees"] }];

test("outage draft: no Bottom line survives; notice, then marker, then every draft line", async () => {
  const { done } = await askRoute({ draft: DRAFT, incident: true, adjudicator: "throw" });
  const answer = String(done.answerText);
  assert.equal(bottomLineLines(answer), 0);
  assert.equal(answer.startsWith(`${OUTAGE_NOTICE_SECTION}\n\n${OUTAGE_DRAFT_MARKER}\n\n`), true);
  assert.equal(count(answer, OUTAGE_NOTICE_SECTION), 1);
  assert.equal(count(answer, OUTAGE_DRAFT_MARKER), 1);
  assert.equal(count(answer, FALLBACK_NOTICE), 0);
  assert.equal(count(answer, `${QUOTE} [SO 1]`), 3);
  assert.ok(answer.indexOf(OUTAGE_DRAFT_MARKER) < answer.indexOf(QUOTE));
  assert.ok(answer.includes("What this means:"));
  assert.equal((done.statusLine as StatusLine).status, "not_verified");
  assert.notEqual(done.answerState, "supported");
  assert.equal(done.fallbackCode, "none");
});

test("outage draft: a claim-check rejection under the outage is still removed", async () => {
  const two = [authority("SO 1", "s1"), authority("SO 2", "s2")];
  const draft = answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 1]`]],
    ["What this means:", [`${QUOTE} [SO 1]`, `${QUOTE} [SO 2]`]],
  ]);
  const { done } = await askRoute({ draft, authorities: two, incident: true, adjudicator: "throw", reject: ["claim-3"] });
  const answer = String(done.answerText);
  assert.equal(answer.includes("[SO 2]"), false);
  assert.equal(bottomLineLines(answer), 0);
  assert.equal(count(answer, OUTAGE_DRAFT_MARKER), 1);
  assert.equal(done.fallbackCode, "none");
});

test("outage draft: forum caveats keep their count and lines after the Bottom line is removed", async () => {
  const plain = await askRoute({ draft: DRAFT, authorities: FORUM });
  const outage = await askRoute({ draft: DRAFT, authorities: FORUM, incident: true, adjudicator: "throw" });
  const before = String(plain.done.answerText);
  const after = String(outage.done.answerText);
  assert.equal(count(before, FORUM_CAVEAT), 2);
  assert.equal(count(after, FORUM_CAVEAT), 2);
  const body = (text: string) => text.split("\n").filter((line) => line.trim() && line.trim() !== "Bottom line:"
    && line !== OUTAGE_NOTICE_SECTION && line !== OUTAGE_DRAFT_MARKER);
  assert.deepEqual(body(after), body(before));
});

test("outage draft: no outage keeps the Bottom line and adds no marker", async () => {
  const { done } = await askRoute({ draft: DRAFT });
  const answer = String(done.answerText);
  assert.equal(answer.startsWith("Bottom line:\n"), true);
  assert.equal(count(answer, OUTAGE_DRAFT_MARKER), 0);
  assert.equal(count(answer, OUTAGE_NOTICE_SECTION), 0);
});

test("outage fallback: the fallback Bottom line is kept and carries no draft marker (Q1)", async () => {
  const result = await askRoute({ draft: DRAFT, incident: true, adjudicator: "throw", validator: "throw" });
  const { done } = result;
  const answer = String(result.serverAnswerText);
  assertWithheldPayload(result, [OUTAGE_NOTICE_SECTION]);
  assert.equal(done.fallbackCode, "validation_unavailable");
  assert.equal(bottomLineLines(answer), 1);
  assert.equal(count(answer, OUTAGE_DRAFT_MARKER), 0);
});

test("demoteOutageDraft: exact-line heading only, idempotent, a no-op without a Bottom line", () => {
  const text = leadWithOutageNotice("Bottom line:\nThe answer [SO 1].\nThe Bottom line: stays in prose.\n\nWhat this means:\nMore [SO 1].");
  const once = demoteOutageDraft(text);
  assert.equal(once, `${OUTAGE_NOTICE_SECTION}\n\n${OUTAGE_DRAFT_MARKER}\n\nThe answer [SO 1].\nThe Bottom line: stays in prose.\n\nWhat this means:\nMore [SO 1].`);
  assert.equal(demoteOutageDraft(once), once);
  const none = leadWithOutageNotice("What this means:\nMore [SO 1].");
  assert.equal(demoteOutageDraft(none), none);
});

test("demoteOutageDraft: a marker line already in the draft is not doubled and moves under the notice", () => {
  const text = leadWithOutageNotice(`Bottom line:\nThe answer [SO 1].\n\nWhat this means:\n${OUTAGE_DRAFT_MARKER}\nMore [SO 1].`);
  const out = demoteOutageDraft(text);
  assert.equal(count(out, OUTAGE_DRAFT_MARKER), 1);
  assert.equal(out, `${OUTAGE_NOTICE_SECTION}\n\n${OUTAGE_DRAFT_MARKER}\n\nThe answer [SO 1].\n\nWhat this means:\nMore [SO 1].`);
});
