import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { OUTAGE_DRAFT_MARKER, OUTAGE_NOTICE_SECTION, OUTAGE_OPTIONS_LINE } from "../lib/open-order/status-line";
import { canonicalOutageDraftHeadings, demoteOutageDraft, leadWithOutageNotice } from "../lib/procedural-reasoning";
import { answerDraft, askRoute, authority, QUOTE } from "./answer-route-harness";

// After an adjudication outage a served draft shows no "Your options" lines. The approved fixed
// line stands once in their place, and the "Risks or constraints" lines stay. Mocks only.
const FIXED_LINE =
  "Options are not shown because Open Order could not check them. Check the official Standing Orders and Speakers’ Rulings, or ask the Office of the Clerk.";
const count = (text: string, part: string) => text.split(part).length - 1;
const exactLines = (text: string, line: string) => text.split("\n").filter((item) => item === line).length;
const PACK = [authority("SO 990", "s990"), authority("SO 991", "s991"), authority("SO 992", "s992")];
const SELECT_ALL = ["SO 990", "SO 991", "SO 992"];
const OPTION = `- ${QUOTE} [SO 991]`;
const RISK = `- ${QUOTE} [SO 992]`;
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [SO 990]`]],
  ["Your options:", [OPTION, OPTION]],
  ["Risks or constraints:", [RISK]],
]);

test("outage options line: the constant is byte-exact to the approved wording", () => {
  const bytes = Buffer.from(OUTAGE_OPTIONS_LINE, "utf8");
  assert.equal(bytes.toString("utf8"), FIXED_LINE);
  assert.equal(bytes.length, 154);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "643b965a7bb22d092861a4cec6543b36434e15a9946ac9023b85d17ff4382ace",
  );
});

test("outage options line: an outage draft shows no option lines and the fixed line once", async () => {
  const { done } = await askRoute({ draft: DRAFT, authorities: PACK, incident: true, adjudicator: "throw" });
  const answer = String(done.answerText);
  assert.equal(answer.startsWith(`${OUTAGE_NOTICE_SECTION}\n\n${OUTAGE_DRAFT_MARKER}\n\n`), true);
  assert.equal(/^Your options/im.test(answer), false);
  assert.equal(count(answer, "[SO 991]"), 0);
  assert.equal(exactLines(answer, OPTION), 0);
  assert.equal(answer.includes("Your options"), false);
  assert.equal(count(answer, FIXED_LINE), 1);
  assert.equal(exactLines(answer, FIXED_LINE), 1);
  assert.equal(exactLines(answer, OUTAGE_OPTIONS_LINE), 1);
  assert.equal(exactLines(answer, "Risks or constraints:"), 1);
  assert.equal(exactLines(answer, RISK), 1);
  assert.ok(answer.indexOf(FIXED_LINE) < answer.indexOf("Risks or constraints:"));
  assert.ok(answer.indexOf("What this means:") < answer.indexOf(FIXED_LINE));
  assert.equal(done.fallbackCode, "none");
});

test("outage options line: without an outage the options are shown and the fixed line is not", async () => {
  const { done } = await askRoute({ draft: DRAFT, authorities: PACK, adjudicatorSelects: SELECT_ALL });
  const answer = String(done.answerText);
  assert.equal(exactLines(answer, "Your options:"), 1);
  assert.equal(exactLines(answer, OPTION), 2);
  assert.equal(count(answer, FIXED_LINE), 0);
  assert.equal(exactLines(answer, RISK), 1);
  assert.equal(count(answer, OUTAGE_DRAFT_MARKER), 0);
});

test("demoteOutageDraft: every options section goes, the fixed line stands once where the first was", () => {
  const text = leadWithOutageNotice([
    "Bottom line:", "The answer [SO 990].", "",
    "**Your options:**", "- First step [SO 991].", "", "- Second step [SO 991].", "",
    "Risks or constraints:", "- A limit [SO 992].", "",
    "Your options", "- Third step [SO 991].", "",
    "Best authorities to inspect or cite:", "- [SO 990] governs the sitting.",
  ].join("\n"));
  const once = demoteOutageDraft(text);
  assert.equal(once, [
    OUTAGE_NOTICE_SECTION, "", OUTAGE_DRAFT_MARKER, "",
    "The answer [SO 990].", "",
    FIXED_LINE, "",
    "Risks or constraints:", "- A limit [SO 992].", "",
    "Best authorities to inspect or cite:", "- [SO 990] governs the sitting.",
  ].join("\n"));
  assert.equal(demoteOutageDraft(once), once);
});

test("demoteOutageDraft: options go even without a Bottom line; no options means no fixed line", () => {
  const bare = "What this means:\nMore [SO 990].\n\nYour options:\n- A step [SO 991].\n\nRisks or constraints:\n- A limit [SO 992].";
  assert.equal(demoteOutageDraft(bare), `What this means:\nMore [SO 990].\n\n${FIXED_LINE}\n\nRisks or constraints:\n- A limit [SO 992].`);
  const plain = leadWithOutageNotice("Bottom line:\nThe answer [SO 990].\n\nRisks or constraints:\n- A limit [SO 992].");
  assert.equal(count(demoteOutageDraft(plain), FIXED_LINE), 0);
});

// Heading forms. In an outage the raw draft headings are made plain before any prune, so a
// draft that writes its options or risks heading in another form is handled like a plain one.
const OPTION_HEADINGS = [
  "Your options:", "Your Options:", "YOUR OPTIONS:", "Your options", "  Your options:",
  "**Your options:**", "**Your options**:", "**Your options**", "*Your options:*", "__Your options:__",
  "## Your options", "### Your options:", "## **Your options:**", "Options:", "Your options include:",
  "Your options are:", "Your options -", "Your options \u2014", "Your next steps:", "Next steps:",
  "What you can do:", "Your option:", "Your procedural options:",
];
const RISK_HEADINGS = [
  "Risks or constraints:", "**Risks or constraints:**", "Risks and constraints:", "## Risks or constraints",
  "Risks:", "Constraints:", "Risks or constraints", "RISKS OR CONSTRAINTS:", "Risks or Constraints:",
];
// Forms the pipeline already reads as the plain options heading outside an outage.
const PLAIN_OPTION_HEADINGS = new Set(["Your options:", "Your Options:", "YOUR OPTIONS:", "Your options", "  Your options:"]);
const variantDraft = (optionHeading: string, riskHeading: string) => answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [SO 990]`]],
  [optionHeading, [OPTION, OPTION]],
  [riskHeading, [RISK]],
]);
const outageAnswer = async (draft: string) =>
  String((await askRoute({ draft, authorities: PACK, incident: true, adjudicator: "throw" })).done.answerText);
const servedAnswer = async (draft: string) =>
  String((await askRoute({ draft, authorities: PACK, adjudicatorSelects: SELECT_ALL })).done.answerText);
const lineCount = (text: string, part: string) => text.split("\n").filter((line) => line.includes(part)).length;

function assertOutageOptionsReplaced(answer: string, label: string): void {
  assert.equal(answer.startsWith(`${OUTAGE_NOTICE_SECTION}\n\n${OUTAGE_DRAFT_MARKER}\n\n`), true, label);
  assert.equal(lineCount(answer, "[SO 991]"), 0, `${label}: an option line is shown`);
  assert.equal(exactLines(answer, FIXED_LINE), 1, `${label}: the fixed line is not shown once`);
  assert.equal(exactLines(answer, "Risks or constraints:"), 1, `${label}: the risks heading is missing`);
  assert.equal(exactLines(answer, RISK), 1, `${label}: the risks line is missing`);
  assert.ok(answer.indexOf("What this means:") < answer.indexOf(FIXED_LINE), label);
  assert.ok(answer.indexOf(FIXED_LINE) < answer.indexOf("Risks or constraints:"), label);
}

for (const heading of OPTION_HEADINGS) {
  test(`outage options line: route, options heading ${JSON.stringify(heading)}: no option lines, the fixed line once, risks kept`, async () => {
    assertOutageOptionsReplaced(await outageAnswer(variantDraft(heading, "Risks or constraints:")), heading);
  });
}

for (const heading of RISK_HEADINGS) {
  for (const optionHeading of ["Your options:", "**Your options:**", "## Your options"]) {
    test(`outage options line: route, risks heading ${JSON.stringify(heading)} after ${JSON.stringify(optionHeading)}: the risks lines stay`, async () => {
      assertOutageOptionsReplaced(await outageAnswer(variantDraft(optionHeading, heading)), `${optionHeading} / ${heading}`);
    });
  }
}

for (const heading of ["Your options:", "**Your options:**", "Options:", "Next steps -"]) {
  test(`outage options line: route, options text on the heading line ${JSON.stringify(heading)} is not shown`, async () => {
    const draft = answerDraft([
      ["Bottom line:", [`${QUOTE} [SO 990]`]],
      ["What this means:", [`${QUOTE} [SO 990]`]],
      [`${heading} ${QUOTE} [SO 991]`, [OPTION]],
      ["Risks or constraints:", [RISK]],
    ]);
    assertOutageOptionsReplaced(await outageAnswer(draft), heading);
  });
}

test("outage options line: route, risks text on the heading line stays under the risks heading", async () => {
  const draft = answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 990]`]],
    ["What this means:", [`${QUOTE} [SO 990]`]],
    ["**Your options:**", [OPTION]],
    [`Risks: ${QUOTE} [SO 992]`, []],
  ]);
  const answer = await outageAnswer(draft);
  assert.equal(lineCount(answer, "[SO 991]"), 0);
  assert.equal(exactLines(answer, FIXED_LINE), 1);
  const risks = answer.indexOf("Risks or constraints:");
  assert.ok(risks > answer.indexOf(FIXED_LINE));
  assert.equal(lineCount(answer.slice(risks), "[SO 992]"), 1);
});

test("outage options line: route, every heading in markdown form: options replaced, risks and authorities kept", async () => {
  const draft = answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 990]`]],
    ["## What this means", [`${QUOTE} [SO 990]`]],
    ["## Your options", [OPTION]],
    ["## Risks", [RISK]],
    ["## Best authorities to inspect or cite", ["- [SO 992] governs the sitting."]],
  ]);
  const answer = await outageAnswer(draft);
  assertOutageOptionsReplaced(answer, "markdown headings");
  assert.equal(exactLines(answer, "Best authorities to inspect or cite:"), 1);
  assert.ok(answer.indexOf("Best authorities to inspect or cite:") > answer.indexOf(RISK));
});

// Outside an outage nothing changes: the heading forms behave as before (options shown, no fixed line).
for (const heading of OPTION_HEADINGS) {
  test(`outage options line: no outage, options heading ${JSON.stringify(heading)}: options shown as before, no fixed line`, async () => {
    const answer = await servedAnswer(variantDraft(heading, "Risks or constraints:"));
    assert.equal(lineCount(answer, "[SO 991]"), 2);
    assert.equal(count(answer, FIXED_LINE), 0);
    assert.equal(exactLines(answer, RISK), 1);
    assert.equal(count(answer, OUTAGE_DRAFT_MARKER), 0);
    assert.equal(exactLines(answer, "Your options:"), PLAIN_OPTION_HEADINGS.has(heading) ? 1 : 0);
  });
}
for (const heading of RISK_HEADINGS) {
  test(`outage options line: no outage, risks heading ${JSON.stringify(heading)}: options and risks shown as before`, async () => {
    const answer = await servedAnswer(variantDraft("Your options:", heading));
    assert.equal(lineCount(answer, "[SO 991]"), 2);
    assert.equal(exactLines(answer, RISK), 1);
    assert.equal(count(answer, FIXED_LINE), 0);
  });
}
test("outage options line: no outage, options and risks text on heading lines is left as written", async () => {
  const draft = answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 990]`]],
    [`**Your options:** ${QUOTE} [SO 991]`, []],
    [`Risks: ${QUOTE} [SO 992]`, []],
  ]);
  const answer = await servedAnswer(draft);
  assert.equal(exactLines(answer, `**Your options:** ${QUOTE} [SO 991]`), 1);
  assert.equal(exactLines(answer, `Risks: ${QUOTE} [SO 992]`), 1);
});

test("canonicalOutageDraftHeadings: heading forms become plain headings; other lines are unchanged", () => {
  const cases: Array<[string, string]> = [
    ["**Your options:**", "Your options:"], ["## Your options", "Your options:"], ["Options:", "Your options:"],
    ["Your options \u2014", "Your options:"], ["__What you can do:__", "Your options:"], ["### Next steps", "Your options:"],
    ["**Risks**:", "Risks or constraints:"], ["Constraints", "Risks or constraints:"], ["## Risks and constraints", "Risks or constraints:"],
    ["*What this means*", "What this means:"], ["**Best authorities to inspect or cite:**", "Best authorities to inspect or cite:"],
    ["_Your options:_", "Your options:"], ["_Risks_", "Risks or constraints:"], ["## _What this means_", "What this means:"],
    ["***Your options***", "Your options:"], ["**_Constraints_**", "Risks or constraints:"],
  ];
  const bottom = "Bottom line:\nThe answer [SO 990].\n";
  for (const [input, expected] of cases) {
    assert.equal(canonicalOutageDraftHeadings(`${bottom}${input}`), `${bottom}${expected}`, input);
  }
  assert.equal(canonicalOutageDraftHeadings(`${bottom}**Your options:** Seek leave [SO 991].`), `${bottom}Your options:\nSeek leave [SO 991].`);
  assert.equal(canonicalOutageDraftHeadings(`${bottom}Risks - the Speaker decides [SO 992].`), `${bottom}Risks or constraints:\nthe Speaker decides [SO 992].`);
  const unchanged = [
    "**Bottom line:**", "Bottom line:", "- Options: seek leave [SO 991].", "The options are limited [SO 991].",
    "What this means for the member is unclear [SO 990].", "Settlement: supported", "* Constraints", "* Options",
    "*Your options", "_Risks", "* Risks or constraints:", "",
  ].join("\n");
  assert.equal(canonicalOutageDraftHeadings(unchanged), unchanged);
});

// Only a draft with a Bottom line heading the pipeline already reads is changed; any other draft is
// returned as it is, so its pruning, claim check and fallback stay as they were.
test("canonicalOutageDraftHeadings: a draft without a plain Bottom line is returned unchanged", () => {
  for (const bottom of ["**Bottom line:**", "## Bottom line", "*Bottom line*", "Bottom line - the answer [SO 990].", ""]) {
    const draft = [bottom, "The answer [SO 990].", "", "**Your options:**", "- A step [SO 991].", "", "## Risks", "- A limit [SO 992]."].join("\n");
    assert.equal(canonicalOutageDraftHeadings(draft), draft, bottom);
  }
  for (const bottom of ["Bottom line:", "Bottom line", "BOTTOM LINE:", "bottom line :"]) {
    const draft = [bottom, "The answer [SO 990].", "", "**Your options:**", "- A step [SO 991]."].join("\n");
    assert.equal(canonicalOutageDraftHeadings(draft), [bottom, "The answer [SO 990].", "", "Your options:", "- A step [SO 991]."].join("\n"), bottom);
  }
});

// A qualification that sat on a dropped option line moves to the first remaining claim citing that source.
test("demoteOutageDraft: with a hedge, a forum qualification on a dropped option moves to the next claim citing it", () => {
  const authorities = ["SO 990", "SO 991", "SO 992"].map((citationLabel) => ({ citationLabel, sectionContent: QUOTE }));
  const qualification = "[SO 991] has not been confirmed to be the body the question is about.";
  const text = leadWithOutageNotice([
    "Bottom line:", `${QUOTE} [SO 990]`, "",
    "What this means:", `${QUOTE} [SO 990]`, "",
    "Your options:", `- ${QUOTE} [SO 991] ${qualification}`, "",
    "Risks or constraints:", `- ${QUOTE} [SO 991]`, "",
    "Best authorities to inspect or cite:", "- [SO 991] the rule.",
  ].join("\n"));
  assert.equal(count(demoteOutageDraft(text), qualification), 0);
  const hedged = demoteOutageDraft(text, { authorities, forumLabels: ["SO 991"] });
  assert.equal(exactLines(hedged, `- ${QUOTE} [SO 991] ${qualification}`), 1);
  assert.equal(count(hedged, qualification), 1);
  assert.equal(exactLines(hedged, FIXED_LINE), 1);
  assert.equal(demoteOutageDraft(hedged, { authorities, forumLabels: ["SO 991"] }), hedged);
  const actHedged = demoteOutageDraft(text, { authorities, actLabels: ["SO 990"], forumLabels: ["SO 991"] });
  assert.equal(exactLines(actHedged, FIXED_LINE), 1);
  assert.equal(demoteOutageDraft(text, { authorities }), demoteOutageDraft(text));
});
