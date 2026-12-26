// Internal draft labels stay out of the served answer. Synthetic drafts only.
import assert from "node:assert/strict";
import test from "node:test";
import { THREE_PART_BOTTOM_LINE_ENV } from "../lib/ai/three-part-bottom-line";
import { QUOTE, answerDraft, askRoute } from "./answer-route-harness";

const SENTENCE = `${QUOTE} [SO 1]`;
const CONDITION = "CONDITION 1: a violet lantern vote on the motion | matching sources: [SO 1]";
const PLACEMENT = "PLACEMENT question_conditions: a violet lantern vote | source_conditions: the Speaker decides [SO 1]";

function served(draft: string): Promise<string> {
  return askRoute({
    draft,
    question: "May the House suspend the sitting?",
  }).then((result) => String(result.done.answerText));
}

async function withSelector<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const previous = process.env[THREE_PART_BOTTOM_LINE_ENV];
  if (value === undefined) delete process.env[THREE_PART_BOTTOM_LINE_ENV];
  else process.env[THREE_PART_BOTTOM_LINE_ENV] = value;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env[THREE_PART_BOTTOM_LINE_ENV];
    else process.env[THREE_PART_BOTTOM_LINE_ENV] = previous;
  }
}

test("an ordinary draft is served without internal labels, and the checked answer and citations stay", async () => {
  const text = await served(answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["What this means:", [
      CONDITION,
      PLACEMENT,
      "QUESTION-ACT ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING debate",
      "SCOPE",
      "SWEEP",
    ]],
  ]));
  assert.equal(text.includes(QUOTE), true);
  assert.equal(text.includes("[SO 1]"), true);
  assert.equal(text.includes("a violet lantern vote on the motion"), true);
  assert.equal(text.includes("the Speaker decides"), true);
  for (const label of ["CONDITION 1:", "CONDITION", "PLACEMENT question_conditions:", "PLACEMENT", "matching sources:", "source_conditions:", "QUESTION-ACT", "SCOPE", "SWEEP"]) {
    assert.equal(text.includes(label), false, label);
  }
});

test("an inline internal label is removed and the checked sentence and citation stay", async () => {
  const text = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} CONDITION 1: matching sources: [SO 1]`]],
  ]));
  assert.equal(text.includes(QUOTE), true);
  assert.equal(text.includes("[SO 1]"), true);
  assert.equal(text.includes("CONDITION"), false);
  assert.equal(text.includes("matching sources:"), false);
});

test("a bare cited condition line is served without its label when the three-part selector is on", async () => {
  await withSelector("1", async () => {
    const text = await served(`CONDITION 1: ${SENTENCE}`);
    assert.equal(text.includes(QUOTE), true);
    assert.equal(text.includes("[SO 1]"), true);
    assert.equal(text.includes("CONDITION"), false);
    assert.equal(text.includes("matching sources:"), false);
  });
});
