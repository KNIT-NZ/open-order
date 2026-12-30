// A post-draft abstain is not_answered. A partial answer stays partial. A pre-serve
// fallback is unchanged. The abstain sentence is the same text. Synthetic only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { answerGateFromDone, withheldNotices } from "../lib/open-order/answer-gate";
import { FALLBACK_NOTICE, WITHHELD_CARD_NOTICE, type StatusLine } from "../lib/open-order/status-line";
import type { AiAuthority } from "../lib/open-order/types";
import { P807_ABSTAIN_TEXT } from "../lib/p807cq/abstain-text";
import { answerDraft, askRoute, QUOTE } from "./answer-route-harness";
import { panel } from "./withheld-render-fixtures";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const SUPPORTED_DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 1]`]],
]);

const PARTIAL_DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", ["The House may suspend the sitting when the Speaker so decides [SO 1]."]],
], "partial");

async function rendered(done: Record<string, unknown>): Promise<string> {
  return panel({
    answerGate: answerGateFromDone(done),
    answerText: String(done.answerText ?? ""),
    authorities: (done.authorities as AiAuthority[]) ?? [],
    statusLine: (done.statusLine as StatusLine | null) ?? null,
  });
}

test("a post-draft abstain is not_answered and the sentence is unchanged", async () => {
  const result = await askRoute({
    draft: SUPPORTED_DRAFT,
    applyAnswerCheck: async () => ({ status: "residual", text: "still residual" }),
  });
  const { done } = result;
  assert.equal(done.answerState, "not_answered");
  assert.equal(done.abstained, true);
  assert.equal(done.fallbackCode, "sources_insufficient");
  assert.equal(done.answerText, P807_ABSTAIN_TEXT);
  assert.equal(result.serverAnswerText, P807_ABSTAIN_TEXT);
  assert.deepEqual(withheldNotices(String(done.answerText)), [P807_ABSTAIN_TEXT]);
  assert.equal(answerGateFromDone(done), "withheld");

  const html = await rendered(done);
  assert.equal(html.split(P807_ABSTAIN_TEXT).length - 1, 1);
  assert.equal(html.includes(WITHHELD_CARD_NOTICE), false);
  assert.equal(html.includes(FALLBACK_NOTICE), false);
  assert.equal(sha(html), "0a851eaf88628037885d08930117f1ba8ead228983fc7bb8e515e6945f4ca451");
});

test("a genuine partial stays partial", async () => {
  const { done } = await askRoute({
    draft: PARTIAL_DRAFT,
    applyAnswerCheck: async ({ answer }) => ({ status: "clean", text: answer }),
  });
  assert.equal(done.answerState, "partial");
  assert.equal(done.abstained, false);
  assert.equal(done.fallbackCode, "none");
  assert.equal(String(done.answerText).includes(P807_ABSTAIN_TEXT), false);
  assert.equal(answerGateFromDone(done), "served");
  const html = await rendered(done);
  assert.equal(html.includes("Status: partial"), true);
  assert.equal(html.includes(P807_ABSTAIN_TEXT), false);
});

test("a pre-serve empty draft stays a not_answered fallback", async () => {
  const result = await askRoute({ draft: "   " });
  const { done } = result;
  assert.equal(done.answerState, "not_answered");
  assert.equal(done.abstained, true);
  assert.equal(done.fallbackCode, "empty_draft");
  assert.equal(done.answerText, FALLBACK_NOTICE);
  assert.equal(String(done.answerText).includes(P807_ABSTAIN_TEXT), false);
  assert.equal(String(result.serverAnswerText).startsWith(`${FALLBACK_NOTICE}\n\n`), true);
  const html = await rendered(done);
  assert.equal(html.includes(WITHHELD_CARD_NOTICE), true);
  assert.equal(html.includes(P807_ABSTAIN_TEXT), false);
  assert.equal(html.includes(FALLBACK_NOTICE), false);
  assert.equal(sha(html), "3efdee8e8ef8259057249cf2b613dcd3c6abbe1307afc79dc03bd0a67582e5b6");
});
