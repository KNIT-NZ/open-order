// Internal draft labels stay out of the served answer. Synthetic drafts only.
import assert from "node:assert/strict";
import test from "node:test";
import { THREE_PART_BOTTOM_LINE_ENV } from "../lib/ai/three-part-bottom-line";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { snapshotScaffoldText, stripServedDraftLabels } from "../lib/p807cq/q04-prompt";
import { QUOTE, answerDraft, askRoute, authority, eventPayloads, type AskInput } from "./answer-route-harness";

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

test("a citation inside a residue value is removed with that value", async () => {
  assert.equal(
    stripServedDraftLabels("ACTOR the Speaker under SO 50 of the House ACTION suspend [SO 50]"),
    "[SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: LIMBS the clock under SO 50 is 10 a.m. [SO 50]"),
    "[SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: ACTS 1 ACTOR the Speaker under SO 50 of the House ACTION suspend same act [SO 50]"),
    "[SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: condition the ruling attaches: the ruling under SO 50 of the House [SO 50]"),
    "[SO 50]",
  );
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS none [SO 50]"), "[SO 50]");
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS none (1)(a) [SO 50]"), "(1)(a) [SO 50]");
  const afterPipe = stripServedDraftLabels(
    "The Speaker may suspend the sitting in an emergency. SWEEP SO 50: LIMBS none [SO 50] | The clerk records the minute.",
  );
  assert.equal(afterPipe.includes("[SO 50]"), true);
  assert.equal(afterPipe.includes("The clerk records the minute."), true);
  assert.equal(afterPipe.includes("|"), false);
  const bracket = "[citation not verified]";
  const rewritten = `ACTOR the Speaker under a provision ${bracket} of the House ACTION suspend [SO 50]`;
  const at = rewritten.indexOf(bracket);
  const direct = stripServedDraftLabels(rewritten, [{ start: at, end: at + bracket.length }]);
  assert.equal(direct.includes("of the House"), false);
  assert.equal(direct.includes("ACTION suspend"), false);
  assert.equal(direct.includes("a provision"), false);
  assert.equal(direct.includes("[SO 50]"), true);
  const routed = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} SWEEP SO 1: LIMBS the clock under Appendix a of the House [SO 1]`]],
  ]));
  assert.equal(routed.includes(QUOTE), true);
  assert.equal(routed.includes("[SO 1]"), true);
  assert.equal(routed.includes("of the House"), false);
  assert.equal(routed.includes("ACTION suspend"), false);
  assert.equal(routed.includes("a provision"), false);
  const condition = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} SCOPE SR 1: condition the ruling attaches: the ruling under Appendix a of the House [SO 1]`]],
  ]));
  assert.equal(condition.includes(QUOTE), true);
  assert.equal(condition.includes("[SO 1]"), true);
  assert.equal(condition.includes("of the House"), false);
  assert.equal(condition.includes("a provision"), false);
  assert.equal(condition.includes("condition the ruling attaches"), false);
});

test("the tail after a pipe is parsed as scaffold", () => {
  const later = stripServedDraftLabels(
    "SWEEP SO 50: ACTS 1 ACTOR the Speaker ACTION suspend same act | 2 ACTOR the Clerk ACTION record different act [SO 50]",
  );
  assert.equal(later.includes("the Clerk"), false);
  assert.equal(later.includes("different act"), false);
  assert.equal(later.includes("[SO 50]"), true);
  const tail = stripServedDraftLabels(
    "SWEEP SO 50: LIMBS the clock is 10 a.m. | The Speaker may suspend the sitting in an emergency. BEARING applies [SO 50]",
  );
  assert.equal(tail.includes("The Speaker may suspend the sitting in an emergency."), true);
  assert.equal(tail.includes("[SO 50]"), true);
  assert.equal(tail.includes("BEARING"), false);
  assert.equal(
    stripServedDraftLabels("ACTION The Speaker may suspend | the sitting in an emergency"),
    "The Speaker may suspend | the sitting in an emergency",
  );
});

test("a slot after the SCOPE verdict is still a slot", () => {
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act ACTOR the Speaker ACTION suspend [SO 50]"),
    "[SO 50]",
  );
  const one = stripServedDraftLabels("SCOPE SR 1: same act ACTOR the Speaker [SO 50]");
  assert.equal(one.includes("ACTOR"), false);
  assert.equal(one.includes("[SO 50]"), true);
  const continued = stripServedDraftLabels(
    "SCOPE SR 1: same act because both suspend the sitting | condition the ruling attaches: none",
  );
  assert.equal(continued.includes("because both suspend the sitting"), false);
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act The House may sit. [SO 50]"),
    "The House may sit. [SO 50]",
  );
  assert.equal(stripServedDraftLabels("SCOPE SR 1: same act. [SO 50]"), "[SO 50]");
  assert.equal(stripServedDraftLabels("The sitting ends. SCOPE SR 1: same act. [SO 50]").includes(".."), false);
});

test("ACTS limb labels use the checklist forms", () => {
  for (const limb of ["1=whole", "1=(1)(a)", "(1A)", "(1)(a)(i)"]) {
    const servedLine = stripServedDraftLabels(`ACTS ${limb} ACTOR the Speaker ACTION suspend`);
    assert.equal(servedLine.includes("the Speaker"), false, limb);
    assert.equal(servedLine.includes(limb), false, limb);
  }
  assert.equal(
    stripServedDraftLabels("ACTS whole ACTION is recorded. [SO 50]"),
    "whole ACTION is recorded. [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("ACTS [the House] ACTION is recorded. [SO 50]"),
    "[the House] ACTION is recorded. [SO 50]",
  );
  assert.equal(stripServedDraftLabels("ACTS The House ACTION is recorded."), "The House ACTION is recorded.");
});

test("enclosing quotes must touch the placeholder and match", () => {
  const bracket = "[citation not verified]";
  const spaced = `He said "yes ${bracket} "no" and sat. [SO 50]`;
  const spacedAt = spaced.indexOf(bracket);
  const spacedOut = stripServedDraftLabels(spaced, [{ start: spacedAt, end: spacedAt + bracket.length }]);
  assert.equal(spacedOut.includes(`"no"`), true);
  const touched = `He said "yes and "${bracket}" sat. [SO 50]`;
  const touchedAt = touched.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(touched, [{ start: touchedAt, end: touchedAt + bracket.length }]),
    `He said "yes and sat. [SO 50]`,
  );
  const possessive = `The House said ‘${bracket}’s ruling stands. [SO 50]`;
  const possessiveAt = possessive.indexOf(bracket);
  const possessiveOut = stripServedDraftLabels(possessive, [{ start: possessiveAt, end: possessiveAt + bracket.length }]);
  assert.equal(possessiveOut.includes("‘"), true);
  assert.equal(possessiveOut.includes("’s"), true);
  const mismatched = `He said "${bracket}' and sat. [SO 50]`;
  const mismatchedAt = mismatched.indexOf(bracket);
  const mismatchedOut = stripServedDraftLabels(mismatched, [{ start: mismatchedAt, end: mismatchedAt + bracket.length }]);
  assert.equal(mismatchedOut.includes(`"'`), true);
  const kept = `He said "yes" ${bracket} "no" and sat. [SO 50]`;
  const keptAt = kept.indexOf(bracket);
  assert.equal(
    stripServedDraftLabels(kept, [{ start: keptAt, end: keptAt + bracket.length }]),
    `He said "yes" "no" and sat. [SO 50]`,
  );
});

test("a SCOPE or SWEEP colon ends a source label only when scaffold material follows it", () => {
  const wide = "SCOPE of the debate is wide: The Speaker may suspend the sitting in an emergency. [SO 50]";
  assert.equal(stripServedDraftLabels(wide), wide);
  assert.equal(stripServedDraftLabels("SCOPE applies from 10:00 a.m. [SO 50]").includes("10:00 a.m."), true);
  const inline = "The answer stands. SWEEP of the point is made: The House may sit. [SO 50]";
  assert.equal(stripServedDraftLabels(inline), inline);
  const bold = "**SCOPE of the debate is wide**: The Speaker may suspend the sitting in an emergency. [SO 50]";
  assert.equal(stripServedDraftLabels(bold), bold);
  assert.equal(
    stripServedDraftLabels("SCOPE Appendix a procedure 3: source ACTOR the Speaker | ACTION suspend [SO 50]"),
    "[SO 50]",
  );
});

test("the residue value none is removed when any citation follows it", async () => {
  const sentence = "The Speaker may suspend the sitting in an emergency.";
  for (const citation of ["SO 50", "SO 50(1)(a)", "Standing Order 50", "SR 1/2"]) {
    assert.equal(
      stripServedDraftLabels(`${sentence} SWEEP SO 50: LIMBS none ${citation}`),
      `${sentence} ${citation}`,
      citation,
    );
    assert.equal(
      stripServedDraftLabels(`${sentence} SWEEP SO 50: BEARING none ${citation}`),
      `${sentence} ${citation}`,
      citation,
    );
  }
  const quoted = "SWEEP SO 50: LIMBS none \"[citation not verified]\" [SO 50]";
  assert.equal(stripServedDraftLabels(quoted).includes("none"), false);
  assert.equal(stripServedDraftLabels(quoted).includes("[SO 50]"), true);
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS none [SO 50]"), "[SO 50]");
  const rewritten = `${sentence} SWEEP SO 50: LIMBS none a provision [citation not verified] [SO 50]`;
  const direct = stripServedDraftLabels(rewritten);
  assert.equal(direct.includes("none"), false);
  assert.equal(direct.includes("[SO 50]"), true);
  const routed = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} SWEEP SO 1: LIMBS none Appendix a [SO 1]`]],
  ]));
  assert.equal(routed.includes(QUOTE), true);
  assert.equal(routed.includes("[SO 1]"), true);
  assert.equal(routed.includes("none"), false);
});

test("a bare subparagraph after a filled residue field is kept", async () => {
  const sentence = "The Speaker may suspend the sitting in an emergency.";
  assert.equal(
    stripServedDraftLabels(`${sentence} SWEEP SO 50: LIMBS the clock is 10 a.m. (1)(a) [SO 50]`),
    `${sentence} (1)(a) [SO 50]`,
  );
  assert.equal(
    stripServedDraftLabels(`${sentence} SWEEP SO 50: BEARING the clock is 10 a.m. (1)(a) [SO 50]`),
    `${sentence} (1)(a) [SO 50]`,
  );
  assert.equal(
    stripServedDraftLabels("ACTOR the Speaker ACTION suspend the sitting (1)(a) [SO 50]"),
    "(1)(a) [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels(`${sentence} SCOPE SR 1: condition the ruling attaches: the ruling stands (1)(a) [SO 50]`),
    `${sentence} (1)(a) [SO 50]`,
  );
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS none (1)(a) [SO 50]"), "(1)(a) [SO 50]");
  assert.equal(
    stripServedDraftLabels(`${sentence} SWEEP SO 50: LIMBS the clock is 10 a.m. (1)(a)`),
    sentence,
  );
  const routed = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} SWEEP SO 1: LIMBS the member rises. (1)(a) [SO 1]`]],
  ]));
  assert.equal(routed.includes(QUOTE), true);
  assert.equal(routed.includes("(1)(a)"), true);
  assert.equal(routed.includes("[SO 1]"), true);
  assert.equal(routed.includes("member rises"), false);
});

test("the pipe after a citation that ended a residue field is removed for every citation form", async () => {
  const kept = "The Speaker may suspend the sitting in an emergency.";
  for (const citation of ["SO 50", "(SO 50)", "Standing Order 50", "[SO 50]"]) {
    const servedLine = stripServedDraftLabels(`SWEEP SO 50: LIMBS the clock is 10 a.m. ${citation} | ${kept}`);
    assert.equal(servedLine.includes(citation), true, citation);
    assert.equal(servedLine.includes(kept), true, citation);
    assert.equal(servedLine.includes("|"), false, citation);
    assert.equal(servedLine.includes("10 a.m."), false, citation);
  }
  assert.equal(
    stripServedDraftLabels("ACTION The Speaker may suspend | the sitting in an emergency"),
    "The Speaker may suspend | the sitting in an emergency",
  );
  const routed = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} SWEEP SO 1: LIMBS the member rises. Standing Order 50 | The House may sit. [SO 1]`]],
  ]));
  assert.equal(routed.includes(QUOTE), true);
  assert.equal(routed.includes("The House may sit."), true);
  assert.equal(routed.includes("[SO 1]"), true);
  assert.equal(routed.includes("|"), false);
  assert.equal(routed.includes("member rises"), false);
});

test("punctuation after a citation does not put that citation back inside the residue field", async () => {
  const sentence = "The Speaker may suspend the sitting in an emergency.";
  const marks = [",", ";", ":", " — ", " \"", " **", " ("];
  for (const mark of marks) {
    const servedLine = stripServedDraftLabels(`${sentence} SWEEP SO 50: LIMBS the clock is 10 a.m. [SO 50]${mark}${sentence}`);
    assert.equal(servedLine.includes(`[SO 50]${mark.trimEnd()}`), true, mark);
    assert.equal(servedLine.includes(sentence), true, mark);
    assert.equal(servedLine.includes("10 a.m."), false, mark);
  }
  assert.equal(
    stripServedDraftLabels("ACTOR the Speaker under SO 50 of the House ACTION suspend [SO 50]"),
    "[SO 50]",
  );
  const routed = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} SWEEP SO 1: LIMBS the member rises. [SO 1], The House may sit.`]],
  ]));
  assert.equal(routed.includes(QUOTE), true);
  assert.equal(routed.includes("[SO 1], The House may sit."), true);
  assert.equal(routed.includes("member rises"), false);
});

test("a verdict continuation stops at the end of its clause", async () => {
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because both suspend the sitting. The House may sit. [SO 50]"),
    "The House may sit. [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: condition the ruling attaches: none because both suspend the sitting. The House may sit. [SO 50]"),
    "The House may sit. [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because both suspend the sitting | condition the ruling attaches: none").includes("because both suspend the sitting"),
    false,
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act The House may sit. [SO 50]"),
    "The House may sit. [SO 50]",
  );
  assert.equal(stripServedDraftLabels("The sitting ends. SCOPE SR 1: same act. [SO 50]").includes(".."), false);
  const routed = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} SCOPE SR 1: same act because both suspend the sitting. The House may sit. [SO 1]`]],
  ]));
  assert.equal(routed.includes(QUOTE), true);
  assert.equal(routed.includes("The House may sit."), true);
  assert.equal(routed.includes("[SO 1]"), true);
  assert.equal(routed.includes("because both suspend the sitting"), false);
});

test("bold markers that wrap a removed SCOPE or SWEEP line are removed with it", async () => {
  assert.equal(stripServedDraftLabels("**SCOPE SR 1: same act** [SO 50]"), "[SO 50]");
  assert.equal(stripServedDraftLabels("**SCOPE SR 1: same act**").includes("**"), false);
  assert.equal(stripServedDraftLabels("**SWEEP SO 50: LIMBS none** [SO 50]"), "[SO 50]");
  const prose = "**The House may sit.** [SO 50]";
  assert.equal(stripServedDraftLabels(prose), prose);
  const wide = "**SCOPE of the debate is wide**: The Speaker may suspend the sitting in an emergency. [SO 50]";
  assert.equal(stripServedDraftLabels(wide), wide);
  const routed = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} **SCOPE SR 1: same act** [SO 1]`]],
  ]));
  assert.equal(routed.includes(QUOTE), true);
  assert.equal(routed.includes("[SO 1]"), true);
  assert.equal(routed.includes("**"), false);
});

test("a rewritten subparagraph source label is removed on the direct strip", async () => {
  const sentence = "The Speaker may suspend the sitting in an emergency. [SO 50]";
  for (const label of [
    "SCOPE SO 99(1)(a) [citation not verified]:",
    "SWEEP a provision(a) [citation not verified]:",
    "SCOPE a provision [citation not verified](1):",
  ]) {
    assert.equal(stripServedDraftLabels(`${label} ${sentence}`), sentence, label);
  }
  assert.equal(
    stripServedDraftLabels("SCOPE a provision [citation not verified](1): ACTOR the Speaker ACTION suspend").includes("a provision"),
    false,
  );
  const wide = "SCOPE of the debate is wide: The Speaker may suspend the sitting in an emergency. [SO 50]";
  assert.equal(stripServedDraftLabels(wide), wide);
  assert.equal(
    stripServedDraftLabels("SCOPE Appendix a procedure 3: source ACTOR the Speaker | ACTION suspend [SO 50]"),
    "[SO 50]",
  );
  const routed = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} SCOPE SO 99(1)(a): The Speaker may suspend the sitting in an emergency. [SO 1]`]],
  ]));
  assert.equal(routed.includes(QUOTE), true);
  assert.equal(routed.includes("The Speaker may suspend the sitting in an emergency."), true);
  assert.equal(routed.includes("[SO 1]"), true);
  assert.equal(routed.includes("SO 99"), false);
  assert.equal(routed.includes("a provision"), false);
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

test("a sentence-ending mark after a citation ends the residue field", () => {
  const sentence = "The Speaker may suspend the sitting in an emergency.";
  const following = "The House may sit.";
  for (const mark of [".", "!", "?"]) {
    const servedLine = stripServedDraftLabels(`${sentence} SWEEP SO 50: LIMBS the clock is 10 a.m. [SO 50]${mark} ${following}`);
    assert.equal(servedLine.includes(`[SO 50]${mark}`), true, mark);
    assert.equal(servedLine.includes(following), true, mark);
    assert.equal(servedLine.includes("10 a.m."), false, mark);
  }
});

test("none ends at a bare subparagraph and at a parenthesised citation", () => {
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS none (1)(a)"), "(1)(a)");
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS none (SO 50(1))"), "(SO 50(1))");
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS none (1)(a) [SO 50]"), "(1)(a) [SO 50]");
});

test("a pipe inside the one kept slot stays and a pipe after a residue citation is removed", async () => {
  assert.equal(
    stripServedDraftLabels("ACTION The Speaker may suspend | the sitting in an emergency"),
    "The Speaker may suspend | the sitting in an emergency",
  );
  assert.equal(
    stripServedDraftLabels("ACTION The Speaker may suspend the sitting under SO 50 | in an emergency"),
    "The Speaker may suspend the sitting under SO 50 | in an emergency",
  );
  const direct = stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is 10 a.m. SO 50 | The House may sit.");
  assert.equal(direct.includes("SO 50"), true);
  assert.equal(direct.includes("The House may sit."), true);
  assert.equal(direct.includes("|"), false);
  for (const citation of ["SO 50", "Standing Order 50"]) {
    const routed = await served(answerDraft([
      ["Bottom line:", [`${QUOTE} SWEEP SO 1: LIMBS the member rises. ${citation} | The House may sit. [SO 1]`]],
    ]));
    assert.equal(routed.includes(QUOTE), true, citation);
    assert.equal(routed.includes("The House may sit."), true, citation);
    assert.equal(routed.includes("[SO 1]"), true, citation);
    assert.equal(routed.includes("|"), false, citation);
    assert.equal(routed.includes("member rises"), false, citation);
  }
});

test("a parenthesised citation runs through its balanced close", () => {
  assert.equal(
    stripServedDraftLabels("The Speaker may suspend the sitting in an emergency. SWEEP SO 50: LIMBS none (SO 50(1))"),
    "The Speaker may suspend the sitting in an emergency. (SO 50(1))",
  );
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is 10 a.m. (SO 50(1)) [SO 50]").includes("(SO 50(1))"), true);
});

test("a capital parenthesis is not a subparagraph", () => {
  for (const mark of ["(A)", "(IV)", "(SO)"]) {
    const servedLine = stripServedDraftLabels(`SWEEP SO 50: LIMBS the clock is 10 a.m. ${mark} [SO 50]`);
    assert.equal(servedLine.includes(mark), false, mark);
    assert.equal(servedLine.includes("[SO 50]"), true, mark);
  }
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is 10 a.m. (1)(a) [SO 50]"),
    "(1)(a) [SO 50]",
  );
});

test("bold around a citation and bold checked prose stay", () => {
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is 10 a.m. **[SO 50]** The House may sit."),
    "**[SO 50]** The House may sit.",
  );
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is 10 a.m. **The House may sit.** [SO 50]"),
    "**The House may sit.** [SO 50]",
  );
});

test("a verdict continuation ends when a quotation mark or bold marker follows the stop", () => {
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because both suspend the sitting.\" The House may sit. [SO 50]"),
    "\" The House may sit. [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because both suspend the sitting.** The House may sit. [SO 50]"),
    "** The House may sit. [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because both suspend the sitting. The House may sit. [SO 50]"),
    "The House may sit. [SO 50]",
  );
});

test("a closing bold marker is removed when punctuation follows it", () => {
  for (const mark of [".", ",", ":", "!", "?"]) {
    const servedLine = stripServedDraftLabels(`**SCOPE SR 1: same act**${mark} [SO 50]`);
    assert.equal(servedLine.includes("**"), false, mark);
    assert.equal(servedLine.includes("[SO 50]"), true, mark);
  }
  assert.equal(stripServedDraftLabels("**SWEEP SO 50: LIMBS none**. [SO 50]").includes("**"), false);
});

test("a sentence mark after a citation does not hide the next slot", async () => {
  assert.equal(stripServedDraftLabels("ACTOR the Speaker under SO 50. ACTION suspend [SO 50]"), "[SO 50]");
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is 10 a.m. SO 50. BEARING applies [SO 50]"),
    "[SO 50]",
  );
  for (const mark of ["!", "?"]) {
    assert.equal(stripServedDraftLabels(`ACTOR the Speaker under SO 50${mark} ACTION suspend [SO 50]`), "[SO 50]", mark);
  }
  assert.equal(stripServedDraftLabels("ACTOR the Speaker under [SO 50]. ACTION suspend [SO 50]"), "[SO 50]");
  assert.equal(stripServedDraftLabels("ACTOR the Speaker under (SO 50). OBJECT the sitting [SO 50]"), "[SO 50]");
  const kept = "The Speaker may suspend the sitting in an emergency.";
  assert.equal(
    stripServedDraftLabels(`${kept} SWEEP SO 50: LIMBS the clock is 10 a.m. [SO 50]. ${kept}`),
    `${kept} [SO 50]. ${kept}`,
  );
  const routed = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} ACTOR the Speaker under Appendix a. ACTION suspend [SO 1]`]],
  ]));
  assert.equal(routed.includes(QUOTE), true);
  assert.equal(routed.includes("[SO 1]"), true);
  assert.equal(routed.includes("ACTION"), false);
});

test("a pipe inside the one kept slot stays after a sentence mark and after an earlier residue field", () => {
  assert.equal(
    stripServedDraftLabels("ACTION The Speaker may suspend under SO 50. | the sitting in an emergency."),
    "The Speaker may suspend under SO 50. | the sitting in an emergency.",
  );
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is 10 a.m. ACTOR the Speaker under SO 50 | the deputy [SO 50]"),
    "the Speaker under SO 50 | the deputy [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is 10 a.m. SO 50 | The House may sit. [SO 50]").includes("|"),
    false,
  );
});

test("a bold pair inside a residue value stays in that value when the value continues", () => {
  assert.equal(stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is **Noon.** today [SO 50]"), "[SO 50]");
  assert.equal(
    stripServedDraftLabels("ACTOR the Speaker **The House may sit.** ACTION suspend [SO 50]"),
    "[SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SWEEP SO 50: LIMBS the clock is 10 a.m. **The House may sit.** [SO 50]"),
    "**The House may sit.** [SO 50]",
  );
});

test("a paired marker after a verdict belongs to the verdict only when the pair opened inside it", () => {
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because \"both suspend the sitting.\" The House may sit. [SO 50]"),
    "The House may sit. [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because both suspend the sitting. \"the House may sit.\" [SO 50]"),
    "\"the House may sit.\" [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because **both suspend the sitting.** The House may sit. [SO 50]"),
    "The House may sit. [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because both suspend the sitting. **the House may sit.** [SO 50]"),
    "**the House may sit.** [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because both suspend the sitting. \"The House may sit.\" [SO 50]"),
    "\"The House may sit.\" [SO 50]",
  );
});

test("the draft route drops a pipe after a residue citation when the value ends in an abbreviation period", async () => {
  const text = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} SWEEP SO 50: LIMBS the clock is 10 a.m. SO 50 | The House may sit. [SO 1]`]],
    ["What this means:", ["SWEEP SO 50: LIMBS the clock is 10 a.m. Standing Order 50 | The House may sit. [SO 1]"]],
  ]));
  assert.equal(text.includes("The House may sit."), true);
  assert.equal(text.includes("[SO 1]"), true);
  assert.equal(text.includes("|"), false);
  assert.equal(text.includes("10 a.m."), false);
});

test("a quoted recorded placeholder directly after a provision belongs to the source label", () => {
  const sentence = "The Speaker may suspend the sitting in an emergency. [SO 50]";
  assert.equal(
    stripServedDraftLabels(`SCOPE a provision "[citation not verified]": ${sentence}`),
    sentence,
  );
  assert.equal(
    stripServedDraftLabels(`SCOPE a provision"[citation not verified]": ${sentence}`),
    sentence,
  );
});

test("a slot word after a sentence mark stays when the line has no scaffold", () => {
  assert.equal(
    stripServedDraftLabels("The House may sit. OBJECT of the motion [SO 50]"),
    "The House may sit. OBJECT of the motion [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("May the House sit? OBJECT of the motion [SO 50]"),
    "May the House sit? OBJECT of the motion [SO 50]",
  );
});

test("a bold checked sentence followed by a separator stays", () => {
  const field = "SWEEP SO 50: LIMBS the clock is 10 a.m. ";
  assert.equal(stripServedDraftLabels(`${field}**The House may sit.** | [SO 50]`), "**The House may sit.** [SO 50]");
  assert.equal(stripServedDraftLabels(`${field}**The House may sit.**, [SO 50]`), "**The House may sit.**, [SO 50]");
  assert.equal(stripServedDraftLabels(`${field}**The House may sit.**; [SO 50]`), "**The House may sit.**; [SO 50]");
  assert.equal(
    stripServedDraftLabels("ACTION The Speaker may suspend **The House may sit.** | in an emergency."),
    "The Speaker may suspend **The House may sit.** | in an emergency.",
  );
});

test("a verdict marker pair inside the verdict stays with the verdict and an unclosed marker does not hold the next sentence", () => {
  assert.equal(
    stripServedDraftLabels('SCOPE SR 1: same act because both "suspend" The sitting. The House may sit. [SO 50]'),
    "The House may sit. [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels('SCOPE SR 1: same act because "both suspend the sitting. The House may sit. [SO 50]'),
    "The House may sit. [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("SCOPE SR 1: same act because **both suspend the sitting. The House may sit. [SO 50]"),
    "The House may sit. [SO 50]",
  );
});

test("checked prose after a residue pipe stays", () => {
  const speaker = "The Speaker may suspend the sitting in an emergency.";
  assert.equal(
    stripServedDraftLabels(`${speaker} SWEEP SO 50: BEARING applies | The House may sit. [SO 50]`),
    `${speaker} The House may sit. [SO 50]`,
  );
});

test("the carried span list removes a later residue slot from a shortened line", () => {
  const original = "SWEEP SO 50: LIMBS the clock is 10 a.m. SO 50. BEARING applies [SO 50]";
  const carry = snapshotScaffoldText(original);
  assert.equal(stripServedDraftLabels("SO 50. BEARING applies [SO 50]", [], carry), "[SO 50]");
  const tail = "SWEEP SO 50: LIMBS the clock is 10 a.m. | The Speaker may suspend the sitting in an emergency. BEARING applies [SO 50]";
  assert.equal(stripServedDraftLabels("BEARING applies [SO 50]", [], snapshotScaffoldText(tail)), "[SO 50]");
});

test("the carried span list removes a label after a list marker and a rewritten source label", () => {
  const speaker = "The Speaker may suspend the sitting in an emergency.";
  const listed = `- SCOPE SR 1: ${speaker} [SO 50]`;
  assert.equal(stripServedDraftLabels(listed, [], snapshotScaffoldText(listed)), `- ${speaker} [SO 50]`);
  const bracket = `${speaker} SCOPE [Speaker ruling 1/2]: same act [SO 50]`;
  assert.equal(
    stripServedDraftLabels(`${speaker} SCOPE [SR 1/2]: same act [SO 50]`, [], snapshotScaffoldText(bracket)),
    `${speaker} [SO 50]`,
  );
  const rewritten = "SCOPE SO 99(1)(a): source ACTOR the Speaker | ACTION suspend [SO 50]";
  assert.equal(
    stripServedDraftLabels("SCOPE a provision [citation not verified]: source ACTOR the Speaker | ACTION suspend [SO 50]", [], snapshotScaffoldText(rewritten)),
    "[SO 50]",
  );
  const kept = `${speaker} SWEEP SO 50: LIMBS none SO 99 [SO 50]`;
  assert.equal(
    stripServedDraftLabels(`${speaker} a provision [SO 50]`, [], snapshotScaffoldText(kept)),
    `${speaker} a provision [SO 50]`,
  );
});

test("one request's carried spans do not change another request", () => {
  const kept = "ACTION The Speaker may suspend under SO 50 | the deputy [SO 50]";
  const residue = "SWEEP SO 50: LIMBS the clock is 10 a.m. SO 50 | The House may sit. [SO 50]";
  const keptCarry = snapshotScaffoldText(kept);
  const residueCarry = snapshotScaffoldText(residue);
  assert.equal(stripServedDraftLabels("SO 50 | The House may sit. [SO 50]", [], residueCarry), "SO 50 The House may sit. [SO 50]");
  assert.equal(
    stripServedDraftLabels("The Speaker may suspend under SO 50 | the deputy [SO 50]", [], keptCarry),
    "The Speaker may suspend under SO 50 | the deputy [SO 50]",
  );
  assert.equal(
    stripServedDraftLabels("The Speaker may suspend under SO 50 | the deputy [SO 50]"),
    "The Speaker may suspend under SO 50 | the deputy [SO 50]",
  );
});

test("the draft route drops a later residue slot after a citation", async () => {
  const text = await served(answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 1]`]],
    ["What this means:", ["SWEEP SO 1: LIMBS the clock is 10 a.m. SO 1. BEARING applies [SO 1]"]],
  ]));
  assert.equal(text.includes("BEARING"), false);
  assert.equal(text.includes("applies"), false);
  assert.equal(text.includes("SO 1."), false);
  assert.equal(text.includes("[SO 1]"), true);
});

test("the draft route keeps checked prose after a residue pipe", async () => {
  const speaker = "The Speaker may suspend the sitting in an emergency.";
  const result = await askRoute({
    draft: answerDraft([
      ["Bottom line:", [`${QUOTE} [SO 50]`]],
      ["What this means:", [`${speaker} SWEEP SO 50: BEARING applies | The House may sit. [SO 50]`]],
    ]),
    question: "May the Speaker suspend the sitting in an emergency?",
    authorities: [{ ...authority("SO 50", "so-50"), sectionContent: `${QUOTE} ${speaker}` }],
    applyAnswerCheck: async (x: any) => ({ status: "clean", text: x.answer }),
  } as AskInput);
  const text = String(result.done.answerText);
  assert.equal(text.includes(`${speaker} The House may sit. [SO 50]`), true);
  assert.equal(text.includes("|"), false);
});

test("the draft route removes a source label after a list marker", async () => {
  const speaker = "The Speaker may suspend the sitting in an emergency.";
  const result = await askRoute({
    draft: answerDraft([
      ["Bottom line:", [`${QUOTE} [SO 50]`]],
      ["What this means:", [`- SCOPE SR 1: ${speaker} [SO 50]`]],
    ]),
    question: "May the Speaker suspend the sitting in an emergency?",
    authorities: [{ ...authority("SO 50", "so-50"), sectionContent: `${QUOTE} ${speaker}` }],
    applyAnswerCheck: async (x: any) => ({ status: "clean", text: x.answer }),
  } as AskInput);
  const text = String(result.done.answerText);
  assert.equal(text.includes(`- ${speaker} [SO 50]`), true);
  assert.equal(text.includes("SCOPE"), false);
});

test("a long answer is aligned with the carried spans as a short answer is", () => {
  const speaker = "The Speaker may suspend the sitting in an emergency.";
  const field = "SWEEP SO 50: LIMBS the clock is 10 a.m. ";
  const filler = Array.from({ length: 40 }, () => `${speaker} [SO 50]`).join("\n");
  const original = `${filler}\n${field}SO 50. BEARING applies [SO 50]\n${filler}`;
  const short = original.split(field).join("");
  assert.equal(original.length * short.length > 6_000_000, true);
  const served = stripServedDraftLabels(short, [], snapshotScaffoldText(original));
  assert.equal(served.split("\n")[40], "[SO 50]");

  const residue = "SWEEP SO 50: LIMBS " + "the clock is 10 a.m. and the member rises. ".repeat(12);
  const cited = `${filler}\n${residue}SO 50. BEARING applies [SO 50]\n${filler}`;
  const citedShort = `${filler}\nSO 50. BEARING applies [SO 50]\n${filler}`;
  assert.equal(stripServedDraftLabels(citedShort, [], snapshotScaffoldText(cited)).split("\n")[40], "[SO 50]");

  const piped = `${filler}\n${residue}SO 50 | ${speaker} [SO 50]\n${filler}`;
  const pipedShort = `${filler}\nSO 50 | ${speaker} [SO 50]\n${filler}`;
  assert.equal(stripServedDraftLabels(pipedShort, [], snapshotScaffoldText(piped)).split("\n")[40], `SO 50 ${speaker} [SO 50]`);
});

test("a list marker before a SWEEP residue line keeps the checked sentence", async () => {
  const speaker = "The Speaker may suspend the sitting in an emergency.";
  for (const marker of ["- ", "* ", "1. ", "(1) "]) {
    const line = `${marker}SWEEP SO 50: LIMBS the clock is 10 a.m. ${speaker} [SO 50]`;
    assert.equal(stripServedDraftLabels(line), `${marker}${speaker} [SO 50]`, marker);
    assert.equal(stripServedDraftLabels(`${speaker} [SO 50]`, [], snapshotScaffoldText(line)), `${speaker} [SO 50]`, marker);
  }
  const listed = `- SCOPE SR 1: ${speaker} [SO 50]`;
  assert.equal(stripServedDraftLabels(listed, [], snapshotScaffoldText(listed)), `- ${speaker} [SO 50]`);
  const result = await askRoute({
    draft: answerDraft([
      ["Bottom line:", [`${QUOTE} [SO 50]`]],
      ["What this means:", [`- SWEEP SO 50: LIMBS the clock is 10 a.m. ${speaker} [SO 50]`]],
    ]),
    question: "May the Speaker suspend the sitting in an emergency?",
    authorities: [{ ...authority("SO 50", "so-50"), sectionContent: `${QUOTE} ${speaker}` }],
    applyAnswerCheck: async (x: any) => ({ status: "clean", text: x.answer }),
  } as AskInput);
  assert.equal(String(result.done.answerText).includes(`${speaker} [SO 50]`), true);
});

test("a covered line with an astral character removes the recorded placeholder", () => {
  const speaker = "The Speaker may suspend the sitting in an emergency.";
  const bracket = "[citation not verified]";
  const astral = "\u{1F5F3}";
  const original = `${astral} SWEEP SO 50: LIMBS the clock is 10 a.m. ${speaker} [SO 50] Under a provision ${bracket}`;
  const short = `${astral} ${speaker} [SO 50] Under a provision ${bracket}`;
  const at = short.indexOf(bracket);
  const served = stripServedDraftLabels(short, [{ start: at, end: at + bracket.length }], snapshotScaffoldText(original));
  assert.equal(served.includes(bracket), false);
  assert.equal(served, `${astral} [SO 50] Under a provision`);
});

test("the carried spans are not mapped onto a replaced notice or a restructured bare layout", async () => {
  const speaker = "The Speaker may suspend the sitting in an emergency.";
  const house = "The House may sit.";
  const residue = `SWEEP SO 50: LIMBS the clock is 10 a.m. SO 50 | ${house} [SO 50]`;
  const pack = [{ ...authority("SO 50", "so-50"), sectionContent: `${QUOTE} ${speaker}` }];
  const clean = async (x: any) => ({ status: "clean", text: x.answer });
  const withheld = await askRoute({
    draft: `${QUOTE} ${residue}`,
    question: "May the Speaker suspend the sitting in an emergency?",
    authorities: pack,
    applyAnswerCheck: clean,
  } as AskInput);
  const notice = String(withheld.serverAnswerText ?? "");
  assert.equal(notice.includes("Treat the authorities below as inspection points rather than as a synthesised answer"), true);
  assert.equal(notice.includes("in the retrieved sources"), true);

  const previousPlanner = process.env.OPEN_ORDER_PLANNER_RETRY;
  process.env.OPEN_ORDER_PLANNER_RETRY = "1";
  try {
    await withSelector("1", async () => {
      const bare = await askRoute({
        draft: `${QUOTE} ${residue}`,
        question: "May the Speaker suspend the sitting in an emergency?",
        authorities: pack,
        applyAnswerCheck: clean,
      } as AskInput);
      const text = String(bare.done.answerText);
      assert.equal(text.includes(QUOTE), true);
      assert.equal(text.includes("sittingwhen"), false);
      assert.equal(text.includes("|"), false);
      assert.equal(text.includes(`SO 50 ${house} [SO 50]`), true);

      const slot = await askRoute({
        draft: `${QUOTE} SWEEP SO 50: LIMBS the clock is 10 a.m. SO 50. BEARING applies [SO 50]`,
        question: "May the Speaker suspend the sitting in an emergency?",
        authorities: pack,
        applyAnswerCheck: clean,
      } as AskInput);
      const slotText = String(slot.done.answerText);
      assert.equal(slotText.includes(QUOTE), true);
      assert.equal(slotText.includes("sittingwhen"), false);
      assert.equal(slotText.includes("BEARING"), false);
      assert.equal(slotText.includes("applies"), false);

      const other = await askRoute({
        draft: `${speaker} ${residue}`,
        question: "May the Speaker suspend the sitting in an emergency?",
        authorities: pack,
        applyAnswerCheck: clean,
      } as AskInput);
      const otherText = String(other.done.answerText);
      assert.equal(otherText.includes(speaker), true);
      assert.equal(otherText.includes("|"), false);
    });
  } finally {
    if (previousPlanner === undefined) delete process.env.OPEN_ORDER_PLANNER_RETRY;
    else process.env.OPEN_ORDER_PLANNER_RETRY = previousPlanner;
  }
});

test("SCOPE stays when it is ordinary prose after a field boundary", async () => {
  const line = "CONDITION 1: one | SCOPE of this rule is limited. [SO 50]";
  assert.equal(stripServedDraftLabels(line).includes("SCOPE of this rule is limited."), true);
  const result = await askRoute({
    draft: answerDraft([
      ["Bottom line:", [`${QUOTE} [SO 50]`]],
      ["What this means:", [line]],
    ]),
    question: "May the House suspend the sitting?",
    authorities: [{ ...authority("SO 50", "so-50"), sectionContent: `${QUOTE} SCOPE of this rule is limited.` }],
    applyAnswerCheck: async (x: any) => ({ status: "clean", text: x.answer }),
  } as AskInput);
  assert.equal(String(result.done.answerText).includes("SCOPE of this rule is limited."), true);
});
