// Internal draft labels stay out of the served answer. Synthetic drafts only.
import assert from "node:assert/strict";
import test from "node:test";
import { THREE_PART_BOTTOM_LINE_ENV } from "../lib/ai/three-part-bottom-line";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { stripServedDraftLabels } from "../lib/p807cq/q04-prompt";
import { QUOTE, answerDraft, askRoute, eventPayloads, type AskInput } from "./answer-route-harness";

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

test("slot labels are removed from cited lines in the streamed answer and the done answer", async () => {
  const result = await askRoute({
    draft: answerDraft([
      ["Bottom line:", [`QUESTION-ACT ACTOR ${SENTENCE}`]],
      ["What this means:", [
        `LIMBS ${SENTENCE}`,
        `BEARING ${SENTENCE}`,
        `ACTS ${SENTENCE}`,
      ]],
    ]),
    question: "May the House suspend the sitting?",
  });
  const done = String(result.done.answerText);
  const deltas = eventPayloads(result.text, "answer_delta").map((payload) => String((payload as { text?: string }).text ?? ""));
  for (const text of [done, ...deltas]) {
    assert.equal(text.includes(QUOTE), true);
    assert.equal(text.includes("[SO 1]"), true);
    for (const label of ["QUESTION-ACT", "ACTOR", "ACTION", "OBJECT", "PROCEEDING", "LIMBS", "BEARING", "ACTS"]) {
      assert.equal(text.includes(label), false, label);
    }
  }
});

test("an uncited sweep line keeps a checked sentence and drops a line that has none", async () => {
  assert.equal(
    stripServedDraftLabels("SWEEP The House may suspend the sitting when the Speaker so decides."),
    "The House may suspend the sitting when the Speaker so decides.",
  );
  assert.equal(stripServedDraftLabels("SCOPE"), "");
  assert.equal(stripServedDraftLabels("QUESTION-ACT"), "");
  assert.equal(stripServedDraftLabels("SWEEP"), "");
  const text = await served(answerDraft([
    ["Bottom line:", [`SWEEP ${SENTENCE}`]],
  ]));
  assert.equal(text.includes(QUOTE), true);
  assert.equal(text.includes("[SO 1]"), true);
  assert.equal(text.includes("SWEEP"), false);
});

test("SCOPE and SWEEP inside a checked sentence stay", async () => {
  const text = await served(answerDraft([
    ["Bottom line:", [`The SCOPE of the sitting stays with the House. [SO 1]`]],
    ["What this means:", [`The House may SWEEP nothing from that sentence. [SO 1]`]],
  ]));
  assert.equal(text.includes("The SCOPE of the sitting stays with the House."), true);
  assert.equal(text.includes("The House may SWEEP nothing from that sentence."), true);
  assert.equal(text.includes("[SO 1]"), true);
});

test("a pipe in checked content stays while a scaffold pipe is removed", async () => {
  const text = await served(answerDraft([
    ["Bottom line:", ["CONDITION 1: one | two | matching sources: [SO 1]"]],
  ]));
  assert.equal(text.includes("one | two"), true);
  assert.equal(text.includes("[SO 1]"), true);
  assert.equal(text.includes("matching sources:"), false);
  assert.equal(text.includes("CONDITION"), false);
});

test("a bold condition label and a scoped colon leave no empty marker", async () => {
  const text = await served(answerDraft([
    ["Bottom line:", [`**CONDITION 1:** ${SENTENCE}`]],
    ["What this means:", [`SCOPE: ${SENTENCE}`]],
  ]));
  assert.equal(text.includes(QUOTE), true);
  assert.equal(text.includes("[SO 1]"), true);
  assert.equal(text.includes("**"), false);
  assert.equal(text.includes("CONDITION"), false);
  assert.equal(text.includes("SCOPE"), false);
  assert.equal(/\n:\s/.test(text), false);
});

test("a condition number without a colon and a capitalised field name are removed", async () => {
  const text = await served(answerDraft([
    ["Bottom line:", [`CONDITION 1 ${SENTENCE}`]],
    ["What this means:", [`Matching sources: ${SENTENCE}`]],
  ]));
  assert.equal(text.includes(QUOTE), true);
  assert.equal(text.includes("[SO 1]"), true);
  assert.equal(text.includes("CONDITION 1"), false);
  assert.equal(text.includes("Matching sources:"), false);
});

test("the serve backstop checks the text after internal labels are removed", async () => {
  let seen = "";
  const route: AskInput["route"] = (request, deps) => runAnswerRoute(request, {
    ...deps,
    claimSupportVerifier: (input) => {
      seen = input.answerText;
      return { ok: true, claims: 1 };
    },
  });
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [`QUESTION-ACT ACTOR ${SENTENCE}`]]]),
    question: "May the House suspend the sitting?",
    route,
  });
  const done = String(result.done.answerText);
  assert.equal(result.done.abstained, false);
  assert.equal(seen.includes("ACTOR"), false);
  assert.equal(seen.includes("QUESTION-ACT"), false);
  assert.equal(done.includes("ACTOR"), false);
  assert.equal(done.includes(QUOTE), true);
  assert.equal(done, seen);
  assert.equal(result.serverAnswerText, done);
});

test("SCOPE and SWEEP open a scaffold field after a list marker and after a sentence", () => {
  assert.equal(
    stripServedDraftLabels("- SCOPE SR 1: The House may suspend the sitting when the Speaker so decides. [SO 1]"),
    "- The House may suspend the sitting when the Speaker so decides. [SO 1]",
  );
  assert.equal(
    stripServedDraftLabels("(1) SWEEP SO 1: The House may suspend the sitting when the Speaker so decides. [SO 1]"),
    "(1) The House may suspend the sitting when the Speaker so decides. [SO 1]",
  );
  assert.equal(
    stripServedDraftLabels("The answer stands. SCOPE SR 1: LIMBS none"),
    "The answer stands.",
  );
  assert.equal(stripServedDraftLabels("The SCOPE of the sitting stays with the House. [SO 1]").includes("SCOPE"), true);
});

test("slot labels stay when they are words inside a checked sentence", () => {
  const text = stripServedDraftLabels([
    "The OBJECT of this rule is the sitting. [SO 1]",
    "Any ACTION taken is recorded. [SO 1]",
    "The House ACTS on the motion. [SO 1]",
  ].join("\n"));
  assert.equal(text.includes("The OBJECT of this rule"), true);
  assert.equal(text.includes("Any ACTION taken"), true);
  assert.equal(text.includes("The House ACTS on the motion."), true);
  assert.equal(stripServedDraftLabels(`LIMBS ${SENTENCE}`).includes("LIMBS"), false);
});

test("CONDITION 1 stays inside a checked sentence and is removed when it opens a field", () => {
  assert.equal(
    stripServedDraftLabels("Under CONDITION 1 the Speaker may suspend the sitting. [SO 1]"),
    "Under CONDITION 1 the Speaker may suspend the sitting. [SO 1]",
  );
  assert.equal(stripServedDraftLabels(`CONDITION 1 ${SENTENCE}`).includes("CONDITION"), false);
});

test("a markdown table row keeps its separators and cells", () => {
  const row = "| SCOPE | LIMBS | one | two |";
  assert.equal(stripServedDraftLabels(row), row);
});

test("scaffold separators are removed on a scaffold line and a content pipe stays", () => {
  const text = stripServedDraftLabels(`SCOPE SR 1: ACTOR the Speaker || ${SENTENCE}`);
  assert.equal(text.includes("||"), false);
  assert.equal(text.includes("SCOPE"), false);
  assert.equal(text.includes("ACTOR"), false);
  assert.equal(text.includes(QUOTE), true);
  assert.equal(stripServedDraftLabels("CONDITION 1: one | two | matching sources: [SO 1]").includes("one | two"), true);
});

test("an uncited sweep line with only an empty scaffold value is dropped", () => {
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS none"), "");
  assert.equal(
    stripServedDraftLabels("SWEEP The House may suspend the sitting when the Speaker so decides."),
    "The House may suspend the sitting when the Speaker so decides.",
  );
});

const HOUSE = "The House may suspend the sitting when the Speaker so decides.";

test("a source label after SCOPE or SWEEP is recognised at the line start and inline", () => {
  for (const label of ["[SR 1/2]", "[SO 50]", "SO 50(1)", "Standing Order 50", "Appendix A", "Appendix A clause 1", "[citation not verified]", "a provision [citation not verified]"]) {
    const line = `SCOPE ${label}: ${SENTENCE}`;
    assert.equal(stripServedDraftLabels(line), SENTENCE, label);
    assert.equal(stripServedDraftLabels(`The answer stands. SWEEP ${label}: LIMBS none`), "The answer stands.", label);
  }
});

test("an uncited scaffold line is dropped only when the remainder is slot residue", () => {
  assert.equal(stripServedDraftLabels("SWEEP A short note"), "A short note");
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: LIMBS the member who has the call and the member who follows"),
    "",
  );
  assert.equal(stripServedDraftLabels("SCOPE SR 1: [SO 1]"), "");
  const once = stripServedDraftLabels("ACTS ACTOR the House ACTION suspend OBJECT the sitting PROCEEDING debate");
  assert.equal(once, "");
  assert.equal(stripServedDraftLabels(once), once);
  const kept = stripServedDraftLabels(`ACTION ${HOUSE}`);
  assert.equal(kept, HOUSE);
  assert.equal(stripServedDraftLabels(kept), kept);
});

test("a source label without a colon and a none that starts checked text stay", () => {
  assert.equal(stripServedDraftLabels("SCOPE SO 50 applies to this sitting."), "SO 50 applies to this sitting.");
  assert.equal(
    stripServedDraftLabels("ACTION none of the members may take is recorded."),
    "none of the members may take is recorded.",
  );
});

test("a leftover scaffold pipe is removed and a mid-line label needs a left boundary", () => {
  assert.equal(
    stripServedDraftLabels(`SCOPE SR 1: | ${HOUSE}`),
    HOUSE,
  );
  assert.equal(
    stripServedDraftLabels(`TELESCOPE SR 1: ${HOUSE}`),
    `TELESCOPE SR 1: ${HOUSE}`,
  );
  assert.equal(
    stripServedDraftLabels(`SCOPE SR 1: source ${HOUSE}`),
    `source ${HOUSE}`,
  );
  assert.equal(stripServedDraftLabels(`SCOPE SR 1: source ACTOR ${HOUSE}`), HOUSE);
});

test("a recorded placeholder bracket is removed and a sentence is kept only when another citation remains", () => {
  const bracket = "[citation not verified]";
  const keptLine = `${HOUSE} [SO 1] ${bracket}`;
  const keptAt = keptLine.indexOf(bracket);
  const kept = stripServedDraftLabels(keptLine, [{ start: keptAt, end: keptAt + bracket.length }]);
  assert.equal(kept, `${HOUSE} [SO 1]`);
  assert.equal(stripServedDraftLabels(kept, [{ start: keptAt, end: keptAt + bracket.length }]), kept);
  const droppedLine = `${HOUSE} ${bracket} The Speaker decides the same sitting. [SO 1]`;
  const droppedAt = droppedLine.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(droppedLine, [{ start: droppedAt, end: droppedAt + bracket.length }]),
    "The Speaker decides the same sitting. [SO 1]",
  );
  const prose = "The words citation not verified stay in the checked answer. [SO 1]";
  assert.equal(stripServedDraftLabels(prose, [{ start: 0, end: 0 }]), prose);
  const tidy = `The House may sit ${bracket}. [SO 1]`;
  const tidyAt = tidy.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(tidy, [{ start: tidyAt, end: tidyAt + bracket.length }]),
    "The House may sit. [SO 1]",
  );
});

test("the served delta, the done answer and the observer omit a recorded placeholder before the backstop", async () => {
  let seen = "";
  const route: AskInput["route"] = (request, deps) => runAnswerRoute(request, {
    ...deps,
    claimSupportVerifier: (input) => {
      seen = input.answerText;
      return { ok: true, claims: 1 };
    },
  });
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [`Under SO 99 ${HOUSE} [SO 1]`]]]),
    question: "May the House suspend the sitting?",
    route,
  });
  const done = String(result.done.answerText);
  const deltas = eventPayloads(result.text, "answer_delta").map((payload) => String((payload as { text?: string }).text ?? ""));
  assert.equal(result.done.abstained, false);
  for (const text of [done, seen, String(result.serverAnswerText), ...deltas]) {
    assert.equal(text.includes("[citation not verified]"), false);
    assert.equal(text.includes("[SO 1]"), true);
    assert.equal(text.includes(HOUSE), true);
    assert.equal(/\s{2,}|\[\s*\]|\s[.,;:!?]/.test(text), false);
  }
  assert.equal(done, seen);
  assert.equal(result.serverAnswerText, done);
});

test("a rewritten source label is stripped while its placeholder is still in the text", () => {
  const bracket = "[citation not verified]";
  const line = `SCOPE a provision ${bracket}: ${SENTENCE}`;
  const at = line.indexOf(bracket);
  assert.equal(stripServedDraftLabels(line, [{ start: at, end: at + bracket.length }]), SENTENCE);
  const sweep = `SWEEP a provision ${bracket}: ${SENTENCE}`;
  const sweepAt = sweep.indexOf(bracket);
  assert.equal(stripServedDraftLabels(sweep, [{ start: sweepAt, end: sweepAt + bracket.length }]), SENTENCE);
});

test("scaffold residue follows the scaffold fields and a single slot keeps its prose", () => {
  assert.equal(
    stripServedDraftLabels("ACTION The Speaker may suspend the sitting in an emergency"),
    "The Speaker may suspend the sitting in an emergency",
  );
  assert.equal(stripServedDraftLabels("SCOPE SR 1: different act | condition the ruling attaches: none"), "");
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is 10 a.m. | BEARING applies."), "");
  assert.equal(stripServedDraftLabels("(1) SCOPE SR 1: LIMBS none"), "");
  assert.equal(stripServedDraftLabels("CONDITION 1: one | two | matching sources: [SO 1]").includes("one | two"), true);
  assert.equal(stripServedDraftLabels(`SCOPE SR 1: | ${HOUSE}`).includes("|"), false);
});

test("a bold scope label whose colon follows the closing bold is removed", () => {
  assert.equal(stripServedDraftLabels(`**SCOPE SR 1**: ${SENTENCE}`), SENTENCE);
  assert.equal(stripServedDraftLabels(`**SWEEP SO 50**: ${SENTENCE}`), SENTENCE);
});

test("an uppercase slot word inside checked prose after ACTS stays", () => {
  assert.equal(
    stripServedDraftLabels("ACTS The House ACTION is recorded."),
    "The House ACTION is recorded.",
  );
});

test("a placeholder sentence keeps a grammar citation and does not split e.g. or i.e.", () => {
  const bracket = "[citation not verified]";
  const cited = `The House may sit under SO 1 ${bracket}.`;
  const citedAt = cited.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(cited, [{ start: citedAt, end: citedAt + bracket.length }]),
    "The House may sit under SO 1.",
  );
  const example = `See e.g. the sitting rule ${bracket}. The Speaker decides the same sitting. [SO 1]`;
  const exampleAt = example.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(example, [{ start: exampleAt, end: exampleAt + bracket.length }]),
    "The Speaker decides the same sitting. [SO 1]",
  );
  const that = `See i.e. the sitting rule ${bracket}. The Speaker decides the same sitting. [SO 1]`;
  const thatAt = that.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(that, [{ start: thatAt, end: thatAt + bracket.length }]),
    "The Speaker decides the same sitting. [SO 1]",
  );
});

test("removing a recorded placeholder leaves no space before a parenthesis, no empty quotes, and no empty heading", () => {
  const bracket = "[citation not verified]";
  const paren = `The House may sit (see ${bracket}). [SO 1]`;
  const parenAt = paren.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(paren, [{ start: parenAt, end: parenAt + bracket.length }]),
    "The House may sit (see). [SO 1]",
  );
  const quoted = `The House said "${bracket}" and sat. [SO 1]`;
  const quotedAt = quoted.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(quoted, [{ start: quotedAt, end: quotedAt + bracket.length }]),
    "The House said and sat. [SO 1]",
  );
  const headed = `Bottom line:\nThe House may sit ${bracket}.\n\nWhat this means:\n${HOUSE} [SO 1]`;
  const headedAt = headed.indexOf(bracket);
  const served = stripServedDraftLabels(headed, [{ start: headedAt, end: headedAt + bracket.length }]);
  assert.equal(served.includes("Bottom line:"), false);
  assert.equal(served.includes("What this means:"), true);
  assert.equal(served.includes(`${HOUSE} [SO 1]`), true);
});

test("a later strip does not realign a cleared placeholder span onto answer-check prose", async () => {
  const route: AskInput["route"] = (request, deps) => runAnswerRoute(request, {
    ...deps,
    applyAnswerCheck: async ({ answer }) => ({
      status: "clean" as const,
      text: `${answer}\nThe check added [citation not verified] beside the sitting. [SO 1]`,
    }),
    claimSupportVerifier: () => ({ ok: true, claims: 1 }),
  });
  const result = await askRoute({
    draft: answerDraft([["Bottom line:", [`Under SO 99 ${HOUSE} [SO 1]`]]]),
    question: "May the House suspend the sitting?",
    route,
  });
  const done = String(result.done.answerText);
  assert.equal(result.done.abstained, false);
  assert.equal(done.includes("The check added [citation not verified] beside the sitting."), true);
  assert.equal(done.includes("[SO 1]"), true);
  assert.equal(done.includes("a provision [citation not verified]"), false);
});

test("a bold SCOPE or SWEEP line is recognised at the line start and inline", () => {
  assert.equal(stripServedDraftLabels(`**SCOPE SR 1**: ${SENTENCE}`), SENTENCE);
  assert.equal(
    stripServedDraftLabels(`The answer stands. **SWEEP SO 50**: LIMBS none | ${HOUSE} [SO 1]`),
    `The answer stands. ${HOUSE} [SO 1]`,
  );
  assert.equal(stripServedDraftLabels(`The answer stands. **SWEEP SO 50**: LIMBS none | ${HOUSE} [SO 1]`).includes("|"), false);
});

test("a pipe inside one filled slot stays, and empty slot labels are not counted", () => {
  assert.equal(
    stripServedDraftLabels("ACTION The Speaker may suspend | the sitting in an emergency"),
    "The Speaker may suspend | the sitting in an emergency",
  );
  assert.equal(
    stripServedDraftLabels("QUESTION-ACT ACTOR ACTION OBJECT PROCEEDING The Speaker may suspend the sitting in an emergency. [SO 50]"),
    "The Speaker may suspend the sitting in an emergency. [SO 50]",
  );
  assert.equal(stripServedDraftLabels("ACTOR the Speaker ACTION suspend"), "");
  assert.equal(stripServedDraftLabels("QUESTION-ACT ACTOR the Speaker ACTION suspend OBJECT the sitting PROCEEDING debate"), "");
  assert.equal(
    stripServedDraftLabels(`The Speaker may suspend the sitting in an emergency. SCOPE SR 1: ACTION taken by the Speaker stands. [SO 50]`),
    "The Speaker may suspend the sitting in an emergency. taken by the Speaker stands. [SO 50]",
  );
});

test("a SWEEP ACTS act record is residue and ordinary prose after ACTS stays", () => {
  assert.equal(stripServedDraftLabels("SWEEP SO 50: ACTS same act [SO 50]").includes("same act"), false);
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: ACTS 1 ACTOR the Speaker ACTION suspend OBJECT the sitting PROCEEDING debate same act"),
    "",
  );
  assert.equal(stripServedDraftLabels("ACTS The House ACTION is recorded."), "The House ACTION is recorded.");
  assert.equal(stripServedDraftLabels("SWEEP SO 50: ACTS The House ACTION is recorded."), "The House ACTION is recorded.");
});

test("a citation after an inline SCOPE verdict stays with the preceding prose", () => {
  assert.equal(
    stripServedDraftLabels("The Speaker may suspend the sitting in an emergency. SCOPE SR 1: same act [SO 50]"),
    "The Speaker may suspend the sitting in an emergency. [SO 50]",
  );
});

test("an abbreviation after an opening parenthesis is not a sentence cut", () => {
  const bracket = "[citation not verified]";
  const line = `The Speaker may suspend the sitting (e.g. in an emergency) ${bracket}. The House may sit. [SO 1]`;
  const at = line.indexOf(bracket);
  const served = stripServedDraftLabels(line, [{ start: at, end: at + bracket.length }]);
  assert.equal(served, "The House may sit. [SO 1]");
  assert.equal(served.includes("(e."), false);
  const quoted = `The Speaker may suspend the sitting ("i.e. at once") ${bracket}. The House may sit. [SO 1]`;
  const quotedAt = quoted.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(quoted, [{ start: quotedAt, end: quotedAt + bracket.length }]),
    "The House may sit. [SO 1]",
  );
});

test("empty quotes stay unless the removed placeholder stood between them", () => {
  const spoken = "The House said 'the Speakers'' and sat";
  assert.equal(stripServedDraftLabels(spoken), spoken);
  const bracket = "[citation not verified]";
  const beside = `${spoken} ${bracket}. [SO 1]`;
  const at = beside.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(beside, [{ start: at, end: at + bracket.length }]),
    `${spoken}. [SO 1]`,
  );
  const wrapped = `The House said "${bracket}" and sat. [SO 1]`;
  const wrappedAt = wrapped.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(wrapped, [{ start: wrappedAt, end: wrappedAt + bracket.length }]),
    "The House said and sat. [SO 1]",
  );
});

test("a residue field ends before the citation that follows it", () => {
  const sentence = "The Speaker may suspend the sitting in an emergency.";
  assert.equal(
    stripServedDraftLabels(`${sentence} SWEEP SO 50: LIMBS none [SO 50]`),
    `${sentence} [SO 50]`,
  );
  assert.equal(stripServedDraftLabels("ACTOR the Speaker ACTION suspend [SO 50]"), "[SO 50]");
  assert.equal(
    stripServedDraftLabels(`ACTOR ${sentence} ACTION OBJECT PROCEEDING [SO 50]`),
    `${sentence} [SO 50]`,
  );
  assert.equal(
    stripServedDraftLabels(`SWEEP SO 50: LIMBS a | BEARING b | ACTS ${sentence} [SO 50]`),
    `${sentence} [SO 50]`,
  );
});

test("checked prose after a pipe that follows a residue field stays", () => {
  const sentence = "The Speaker may suspend the sitting in an emergency. [SO 50]";
  assert.equal(
    stripServedDraftLabels(`SCOPE SR 1: same act | condition the ruling attaches: none | ${sentence}`),
    sentence,
  );
  assert.equal(
    stripServedDraftLabels(`SWEEP SO 50: LIMBS the clock is 10 a.m. | ${sentence}`),
    sentence,
  );
  assert.equal(
    stripServedDraftLabels(`ACTOR the Speaker | ACTION suspend | ${sentence}`),
    sentence,
  );
  assert.equal(
    stripServedDraftLabels("ACTION The Speaker may suspend | the sitting in an emergency"),
    "The Speaker may suspend | the sitting in an emergency",
  );
});

test("a SCOPE verdict is only same act or different act, and a citation after it stays", () => {
  const sentence = "The Speaker may suspend the sitting in an emergency.";
  assert.equal(stripServedDraftLabels(`${sentence} SCOPE SR 1: same act SO 50`), `${sentence} SO 50`);
  assert.equal(
    stripServedDraftLabels(`${sentence} SCOPE SR 1: same act Standing Order 50`),
    `${sentence} Standing Order 50`,
  );
  assert.equal(stripServedDraftLabels(`${sentence} SCOPE SR 1: same act (SO 50)`), `${sentence} (SO 50)`);
  assert.equal(stripServedDraftLabels(`${sentence} SCOPE SR 1: different act SR 4/8`), `${sentence} SR 4/8`);
  assert.equal(
    stripServedDraftLabels(`${sentence} **SCOPE SR 1**: same act [SO 50]`),
    `${sentence} [SO 50]`,
  );
  assert.equal(
    stripServedDraftLabels(`${sentence} SCOPE SR 1: condition the ruling attaches: none [SO 50]`),
    `${sentence} [SO 50]`,
  );
  assert.equal(
    stripServedDraftLabels(`${sentence} SCOPE SR 1: same act The House may sit. [SO 50]`),
    `${sentence} The House may sit. [SO 50]`,
  );
});

test("checklist ACTS limb labels are act records and ordinary prose after ACTS stays", () => {
  for (const limb of ["1=(1)", "whole", "(1)(a)", "50(1)", "[SO 50(1)]", "(1)"]) {
    const line = `SWEEP SO 50: ACTS ${limb} ACTOR the Speaker ACTION suspend OBJECT the sitting PROCEEDING debate same act [SO 50]`;
    const served = stripServedDraftLabels(line);
    assert.equal(served.includes("the Speaker"), false, limb);
    assert.equal(served.includes("same act"), false, limb);
    assert.equal(served.includes(limb), false, limb);
  }
  assert.equal(stripServedDraftLabels("ACTS The House ACTION is recorded."), "The House ACTION is recorded.");
});

test("straight quotes stay unless they enclose the removed placeholder", () => {
  const bracket = "[citation not verified]";
  const paired = `He said "yes" ${bracket} "no" and sat. [SO 50]`;
  const pairedAt = paired.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(paired, [{ start: pairedAt, end: pairedAt + bracket.length }]),
    `He said "yes" "no" and sat. [SO 50]`,
  );
  const single = `He said 'yes' ${bracket} 'no' and sat. [SO 50]`;
  const singleAt = single.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(single, [{ start: singleAt, end: singleAt + bracket.length }]),
    `He said 'yes' 'no' and sat. [SO 50]`,
  );
  const enclosed = `The House said "${bracket}" and sat. [SO 1]`;
  const enclosedAt = enclosed.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(enclosed, [{ start: enclosedAt, end: enclosedAt + bracket.length }]),
    "The House said and sat. [SO 1]",
  );
});

test("a SCOPE source label runs through its colon on the route, and an act record is not served", async () => {
  const leaked = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} SCOPE Appendix a procedure 3: source ACTOR the Speaker | ACTION suspend [SO 1]`]],
  ]));
  assert.equal(leaked.includes(QUOTE), true);
  assert.equal(leaked.includes("[SO 1]"), true);
  assert.equal(leaked.includes("procedure 3"), false);
  assert.equal(leaked.includes("ACTOR"), false);
  assert.equal(leaked.includes("a provision"), false);
  const record = await served(answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["What this means:", ["SWEEP SO 50: ACTS (1) ACTOR the Speaker ACTION suspend OBJECT the sitting PROCEEDING debate same act [SO 1]"]],
  ]));
  assert.equal(record.includes(QUOTE), true);
  assert.equal(record.includes("PROCEEDING debate"), false);
  assert.equal(record.includes("same act"), false);
  assert.equal(record.includes("(1) ACTOR"), false);
  await withSelector("1", async () => {
    const text = await served(answerDraft([
      ["Bottom line:", [SENTENCE]],
      ["What this means:", [`${QUOTE} **SWEEP SO 50**: BEARING the clock applies. | ${QUOTE} [SO 1]`]],
    ]));
    assert.equal(text.includes(QUOTE), true);
    assert.equal(text.includes("[SO 1]"), true);
    assert.equal(text.includes("BEARING"), false);
    assert.equal(text.includes("|"), false);
  });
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
