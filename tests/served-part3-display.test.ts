// Display of a served Part 3 answer. No provider, database or network call.
import assert from "node:assert/strict";
import test from "node:test";
import { FALLBACK_NOTICE, OUTAGE_NOTICE_SECTION, buildStatusLine } from "../lib/open-order/status-line";
import {
  dropUnverifiedCitationClaims,
  presentCitedPart3Answer,
  suppressCitedServedNotices,
} from "../lib/open-order/served-part3-display";
import { QUOTE, askRoute, authority } from "./answer-route-harness";

const Q04 = "These requirements do not apply if a provision [citation not verified] applies to the bill, or if urgency has been accorded to the bill's first and second readings, as provided in Standing Order 295(3). [SO 295]";

function notVerifiedLine() {
  return buildStatusLine({
    editionFacts: { ok: false, reason: "query_failed" },
    displayStatus: "supported",
  });
}

function threePart(answer: string): string {
  return [
    "Part 1, CONDITIONS.",
    "CONDITION 1: suspending the sitting | matching sources: [SO 1]",
    "",
    "Part 2, PLACEMENT.",
    "PLACEMENT question_conditions: suspending the sitting | source_conditions: when the Speaker so decides [SO 1]",
    "QUESTION-ACT ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING a sitting",
    "",
    "Part 3, ANSWER.",
    "",
    answer,
  ].join("\n");
}

test("a supported cited Part 3 shows no not-verified notice", () => {
  const line = notVerifiedLine();
  const shown = suppressCitedServedNotices({
    answerText: `${OUTAGE_NOTICE_SECTION}\n\n${QUOTE} [SO 1].`,
    answerState: "supported",
    authorityCount: 1,
    statusLine: line,
  });
  assert.equal(shown.answerText.includes("No answer to quote"), false);
  assert.equal(shown.statusLine?.status, "supported");
  assert.equal(shown.statusLine?.text.includes("Status: not verified"), false);
  assert.match(shown.statusLine?.text ?? "", /Status: supported$/);
});

test("a placeholder inside a sentence removes that sentence and keeps the rest", () => {
  const text = `${QUOTE} [SO 1]. ${Q04}`;
  const dropped = dropUnverifiedCitationClaims(text);
  assert.equal(dropped.grounded, true);
  assert.equal(dropped.removed, 1);
  assert.equal(dropped.text.includes("citation not verified"), false);
  assert.match(dropped.text, /suspend the sitting/);
  assert.match(dropped.text, /\[SO 1\]/);
});

test("a placeholder in the only claim uses the frozen fallback", () => {
  const shown = presentCitedPart3Answer({
    answerText: Q04,
    answerState: "supported",
    authorityCount: 1,
    statusLine: notVerifiedLine(),
  });
  assert.equal(shown.fallback, true);
  assert.equal(shown.abstained, true);
  assert.equal(shown.answerState, "not_answered");
  assert.equal(shown.answerText, FALLBACK_NOTICE);
  assert.equal(shown.answerText.includes("citation not verified"), false);
});

test("a withheld answer keeps its notice and not-verified status", () => {
  const line = notVerifiedLine();
  const shown = suppressCitedServedNotices({
    answerText: `${OUTAGE_NOTICE_SECTION}\n\n${FALLBACK_NOTICE}`,
    answerState: "not_answered",
    authorityCount: 0,
    statusLine: line,
  });
  assert.equal(shown.answerText, `${OUTAGE_NOTICE_SECTION}\n\n${FALLBACK_NOTICE}`);
  assert.equal(shown.statusLine?.status, "not_verified");
  assert.match(shown.statusLine?.text ?? "", /Status: not verified$/);
});

test("Q04 served text renders without a placeholder", async () => {
  const rendered = presentCitedPart3Answer({
    answerText: `${QUOTE} [SO 295]. ${Q04}`,
    answerState: "partial",
    authorityCount: 1,
    statusLine: notVerifiedLine(),
  });
  assert.equal(rendered.answerText.includes("[citation not verified]"), false);
  assert.equal(rendered.answerText.includes("[citation needed]"), false);
  assert.match(rendered.answerText, /suspend the sitting/);
  assert.equal(rendered.statusLine?.status, "partial");
  assert.equal(rendered.statusLine?.text.includes("Status: not verified"), false);

  const pass = async ({ answer }: { answer: string }) => ({ status: "clean" as const, text: answer });
  const served = await askRoute({
    draft: threePart(`${QUOTE} [SO 1]. ${Q04}`),
    authorities: [authority("SO 1", "s1"), { ...authority("SO 295", "s295"), sectionContent: "Urgency may be accorded to the first and second readings." }],
    question: "May the House suspend the sitting?",
    applyAnswerCheck: pass,
  });
  const answer = String(served.done.answerText);
  assert.equal(answer.includes("[citation not verified]"), false, answer);
  assert.equal(answer.includes("No answer to quote"), false, answer);
  if (served.done.abstained !== true) {
    assert.match(answer, /suspend the sitting/);
    assert.equal(served.done.answerState === "supported" || served.done.answerState === "partial", true);
    const status = served.done.statusLine as { status?: string; text?: string } | undefined;
    assert.notEqual(status?.status, "not_verified");
    assert.equal(String(status?.text ?? "").includes("Status: not verified"), false);
  }
});
