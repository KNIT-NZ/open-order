import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseOperationalEvent } from "../lib/open-order/operational-event";
import { OUTAGE_DRAFT_MARKER, OUTAGE_NOTICE_SECTION } from "../lib/open-order/status-line";
import { demoteOutageDraft, leadWithOutageNotice, outageOptionLeadText } from "../lib/procedural-reasoning";
import { answerDraft, askRoute, authority, QUOTE, type AskInput } from "./answer-route-harness";

// Outage heading forms through the route: sections after the options section, emphasis forms, the
// claim check where the draft has no plain Bottom line, the forum hedge and the repair path. Mocks only.
const FIXED_LINE =
  "Options are not shown because Open Order could not check them. Check the official Standing Orders and Speakers’ Rulings, or ask the Office of the Clerk.";
const count = (text: string, part: string) => text.split(part).length - 1;
const exactLines = (text: string, line: string) => text.split("\n").filter((item) => item === line).length;
const lineCount = (text: string, part: string) => text.split("\n").filter((line) => line.includes(part)).length;
const PACK = [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("SO 3", "s3"), authority("SO 4", "s4")];
const OPTION = `- ${QUOTE} [SO 2]`;
const RISK = `- ${QUOTE} [SO 3]`;
const LATER = `${QUOTE} [SO 4]`;
const outage = (input: Omit<AskInput, "incident" | "adjudicator">) =>
  askRoute({ authorities: PACK, ...input, incident: true, adjudicator: "throw" });
const outageAnswer = async (draft: string) => String((await outage({ draft })).done.answerText);
const stageCount = (done: Record<string, unknown>) =>
  (done.trace as { stageTimeline: unknown[] }).stageTimeline.length;

function assertServedOutage(answer: string, label: string): void {
  assert.equal(answer.startsWith(`${OUTAGE_NOTICE_SECTION}\n\n${OUTAGE_DRAFT_MARKER}\n\n`), true, label);
  assert.equal(lineCount(answer, "[SO 2]"), 0, `${label}: an option line is shown`);
  assert.equal(exactLines(answer, FIXED_LINE), 1, `${label}: the fixed line is not shown once`);
}

// A section heading directly after the options section ends it, whatever form it is written in.
// The served authorities section lists no draft lines, so only its heading is checked.
const MEANS_HEADINGS = [
  "What this means:", "**What this means:**", "**What this means**", "*What this means*", "_What this means_",
  "WHAT THIS MEANS:", "What this means -", "What this means \u2014", "## What this means",
];
const AUTHORITY_HEADINGS = [
  "Best authorities to inspect or cite:", "**Best authorities to inspect or cite:**", "*Best authorities to inspect or cite*",
  "BEST AUTHORITIES TO INSPECT OR CITE:", "Best authorities to inspect or cite -", "## Best authorities to inspect or cite",
  "Best authorities to inspect:", "**Best authorities to inspect:**", "**Best authorities to inspect**",
  "*Best authorities to inspect*", "BEST AUTHORITIES TO INSPECT:", "Best authorities to inspect -",
];
for (const optionHeading of ["Your options:", "**Your options:**"]) {
  for (const heading of MEANS_HEADINGS) {
    test(`outage headings: route, ${JSON.stringify(heading)} after ${JSON.stringify(optionHeading)}: shown after the fixed line`, async () => {
      const answer = await outageAnswer(answerDraft([
        ["Bottom line:", [`${QUOTE} [SO 1]`]],
        [optionHeading, [OPTION]],
        [heading, [LATER]],
        ["Risks or constraints:", [RISK]],
      ]));
      assertServedOutage(answer, heading);
      assert.equal(exactLines(answer, "What this means:"), 1, `${heading}: the heading is not plain`);
      assert.equal(exactLines(answer, LATER), 1, `${heading}: the section line is missing`);
      assert.ok(answer.indexOf(FIXED_LINE) < answer.indexOf("What this means:"), heading);
      assert.ok(answer.indexOf("What this means:") < answer.indexOf(LATER), heading);
      assert.equal(exactLines(answer, RISK), 1, heading);
    });
  }
  for (const heading of AUTHORITY_HEADINGS) {
    test(`outage headings: route, ${JSON.stringify(heading)} after ${JSON.stringify(optionHeading)}: shown after the fixed line`, async () => {
      const answer = await outageAnswer(answerDraft([
        ["Bottom line:", [`${QUOTE} [SO 1]`]],
        ["What this means:", [`${QUOTE} [SO 1]`]],
        [optionHeading, [OPTION]],
        [heading, [`- ${LATER}`]],
      ]));
      assertServedOutage(answer, heading);
      assert.equal(exactLines(answer, "Best authorities to inspect or cite:"), 1, `${heading}: the heading is not plain`);
      assert.ok(answer.indexOf(FIXED_LINE) < answer.indexOf("Best authorities to inspect or cite:"), heading);
      assert.ok(answer.indexOf("What this means:") < answer.indexOf(FIXED_LINE), heading);
    });
  }
}

// Single underscore emphasis is read like the other emphasis forms.
for (const [optionHeading, riskHeading] of [
  ["_Your options:_", "Risks or constraints:"], ["_Options_", "_Risks:_"], ["Your options:", "_Constraints_"],
  ["_Next steps:_", "_Risks or constraints_"],
]) {
  test(`outage headings: route, ${JSON.stringify(optionHeading)} then ${JSON.stringify(riskHeading)}: options replaced, risks kept`, async () => {
    const answer = await outageAnswer(answerDraft([
      ["Bottom line:", [`${QUOTE} [SO 1]`]],
      ["What this means:", [`${QUOTE} [SO 1]`]],
      [optionHeading, [OPTION, OPTION]],
      [riskHeading, [RISK]],
    ]));
    assertServedOutage(answer, optionHeading);
    assert.equal(exactLines(answer, "Risks or constraints:"), 1, riskHeading);
    assert.equal(exactLines(answer, RISK), 1, riskHeading);
    assert.ok(answer.indexOf(FIXED_LINE) < answer.indexOf("Risks or constraints:"));
  });
}

// A star bullet is a list item, not a heading: inside the options section it is dropped with the
// options, and inside the risks section it does not open an options section.
test("outage headings: route, a star bullet reading Constraints inside the options is not a heading", async () => {
  const answer = await outageAnswer(answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 1]`]],
    ["What this means:", [`${QUOTE} [SO 1]`]],
    ["Your options:", [OPTION, "* Constraints", OPTION, "* Risks", `* ${QUOTE} [SO 2]`]],
    ["Risks or constraints:", [RISK]],
  ]));
  assertServedOutage(answer, "star bullet in options");
  assert.equal(exactLines(answer, "Risks or constraints:"), 1);
  assert.equal(exactLines(answer, RISK), 1);
});

test("outage headings: route, a star bullet reading Options inside the risks keeps the risks lines", async () => {
  const answer = await outageAnswer(answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 1]`]],
    ["What this means:", [`${QUOTE} [SO 1]`]],
    ["Your options:", [OPTION]],
    ["Risks or constraints:", [RISK, "* Options", `* ${LATER}`]],
  ]));
  assertServedOutage(answer, "star bullet in risks");
  assert.equal(exactLines(answer, RISK), 1);
  assert.equal(exactLines(answer, `- ${LATER}`), 1);
  assert.equal(exactLines(answer, FIXED_LINE), 1);
});

// A draft without a plain Bottom line keeps the base behaviour: the same text, fallback, claim check
// calls and stage count, whether the claim check answers, rejects or hits a provider error.
const UNCONFIRMED = PACK.map((item) =>
  `- [${item.citationLabel}] has not been confirmed to govern the specific act asked about. Check that it applies before relying on it.`);
const baseFallback = (bottom: string, risk: string) => [
  "No answer to quote. Open Order could not check whether the listed sources apply to your question.", "",
  "Bottom line:", bottom, "",
  "What this means:", "A narrower search or additional authority is needed before giving procedural advice.", "",
  "Risks or constraints:", `- A substantive answer was withheld because ${risk}.`, "",
  "Best authorities to inspect or cite:", "- Sources were retrieved, but none was confirmed to govern the act asked about.", "",
  "Possibly relevant, not confirmed to apply:", ...UNCONFIRMED,
].join("\n");
const BASE_NO_GROUNDED = baseFallback(
  "Sources were retrieved, but none was confirmed to govern the act asked about.",
  "the drafted answer could not be grounded in the retrieved sources",
);
const BASE_CHECK_FAILED = baseFallback("The claim check did not complete.", "the claim check did not complete");
const CHECK_MODES: Array<[string, Partial<AskInput>]> = [
  ["answers", {}], ["rejects", { reject: ["claim-1", "claim-2", "claim-3", "claim-4"] }], ["provider error", { validator: "throw" }],
];
const NO_PLAIN_BOTTOM: Array<[string, string]> = [
  ["every heading bold", answerDraft([["**Bottom line:**", [`${QUOTE} [SO 1]`]], ["**What this means:**", [`${QUOTE} [SO 1]`]], ["**Your options:**", [OPTION]], ["**Risks or constraints:**", [RISK]]])],
  ["bold Bottom line, markdown sections", answerDraft([["**Bottom line:**", [`${QUOTE} [SO 1]`]], ["## What this means", [`${QUOTE} [SO 1]`]], ["## Options", [OPTION]], ["## Risks", [RISK]]])],
  ["markdown Bottom line", answerDraft([["## Bottom line", [`${QUOTE} [SO 1]`]], ["**Your options:**", [OPTION]], ["**Risks:**", [RISK]]])],
  ["no Bottom line", answerDraft([["**What this means:**", [`${QUOTE} [SO 1]`]], ["**Your options:**", [OPTION]], ["Risks:", [RISK]]])],
];
for (const [label, draft] of NO_PLAIN_BOTTOM) {
  for (const [mode, extra] of CHECK_MODES) {
    test(`outage headings: route, ${label}, claim check ${mode}: as the base serves it`, async () => {
      const { done, validatorCalls } = await outage({ draft, ...extra });
      assert.equal(String(done.answerText), BASE_NO_GROUNDED);
      assert.equal(done.fallbackCode, "no_grounded_claims");
      assert.equal(done.fallbackReason, "no_grounded_claims");
      assert.deepEqual(done.degradedReasons, ["fallback:no_grounded_claims", "abstained", "evidence_gap", "partial", "adjudication_outage"]);
      assert.equal(validatorCalls, 0);
      assert.equal(stageCount(done), 8);
    });
  }
}

// With a plain Bottom line the claim check runs as in the base: the same calls, stage count and
// fallback; only the options are replaced when the answer is served.
const PLAIN_BOTTOM = answerDraft([["Bottom line:", [`${QUOTE} [SO 1]`]], ["**What this means:**", [`${QUOTE} [SO 1]`]], ["**Your options:**", [OPTION]], ["**Risks:**", [RISK]]]);
const PLAIN_EXPECTED: Record<string, { code: string; calls: number; stages: number; text?: string }> = {
  answers: { code: "none", calls: 1, stages: 7 },
  rejects: { code: "bottom_line_lost", calls: 1, stages: 9, text: BASE_NO_GROUNDED },
  "provider error": { code: "validation_unavailable", calls: 2, stages: 9, text: BASE_CHECK_FAILED },
};
for (const [mode, extra] of CHECK_MODES) {
  test(`outage headings: route, plain Bottom line, claim check ${mode}: calls, stages and fallback as the base`, async () => {
    const { done, validatorCalls } = await outage({ draft: PLAIN_BOTTOM, ...extra });
    const expected = PLAIN_EXPECTED[mode];
    assert.equal(done.fallbackCode, expected.code);
    assert.equal(validatorCalls, expected.calls);
    assert.equal(stageCount(done), expected.stages);
    const answer = String(done.answerText);
    if (expected.text !== undefined) assert.equal(answer, expected.text);
    else {
      assertServedOutage(answer, mode);
      assert.equal(exactLines(answer, "What this means:"), 1);
      assert.equal(exactLines(answer, "Risks or constraints:"), 1);
      assert.equal(exactLines(answer, RISK), 1);
    }
  });
}

// The served payload on the plain Bottom line path: because the headings are made plain before the
// prune, no heading line is pruned, so nothing is withheld after checking. These pin the values the
// route sends today: no partial entry in degradedReasons or partial, and a null pruneNote.
const PLAIN_BOTTOM_HASH = answerDraft([["Bottom line:", [`${QUOTE} [SO 1]`]], ["## What this means", [`${QUOTE} [SO 1]`]], ["## Options", [OPTION]], ["## Risks", [RISK]]]);
for (const [form, draft] of [["bold headings", PLAIN_BOTTOM], ["hash headings", PLAIN_BOTTOM_HASH]] as const) {
  test(`outage headings: route, plain Bottom line with ${form}, claim check answers: served payload degradedReasons has no partial`, async () => {
    const { done } = await outage({ draft });
    assert.equal(done.fallbackCode, "none");
    assert.deepEqual(done.degradedReasons, ["evidence_gap", "adjudication_outage"]);
  });
  test(`outage headings: route, plain Bottom line with ${form}, claim check answers: served payload partial is evidence_gap only`, async () => {
    const { done } = await outage({ draft });
    assert.equal(done.fallbackCode, "none");
    assert.deepEqual(done.partial, ["evidence_gap"]);
  });
  test(`outage headings: route, plain Bottom line with ${form}, claim check answers: served payload pruneNote is null`, async () => {
    const { done } = await outage({ draft });
    assert.equal(done.fallbackCode, "none");
    assert.equal(done.pruneNote, null);
  });
  test(`outage headings: route, plain Bottom line with ${form}, claim check provider error: served payload degradedReasons has no partial`, async () => {
    const { done } = await outage({ draft, validator: "throw" });
    assert.equal(done.fallbackCode, "validation_unavailable");
    assert.deepEqual(done.degradedReasons, ["fallback:validation_unavailable", "abstained", "evidence_gap", "adjudication_outage"]);
  });
  test(`outage headings: route, plain Bottom line with ${form}, claim check provider error: served payload partial is evidence_gap only`, async () => {
    const { done } = await outage({ draft, validator: "throw" });
    assert.equal(done.fallbackCode, "validation_unavailable");
    assert.deepEqual(done.partial, ["evidence_gap"]);
  });
}

// The fallback reason is sent to the client in the done payload only. The route writes no log line,
// and the operational record is a closed set of fields that refuses any other.
test("outage headings: the fallback reason is not logged or kept by the operational record", async () => {
  const route = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  assert.equal(/\bconsole\s*\./.test(route), false);
  assert.equal(/\blogger\b/i.test(route), false);
  const event = {
    schemaVersion: 1, requestId: "0f8fad5b-d9cb-469f-a165-70867728950e", route: "ai_answer", outcome: "completed",
    elapsedMs: 10, resultCount: null, stageCount: 8, lastStage: "validating", releaseSha: null,
  };
  assert.ok(parseOperationalEvent(event));
  for (const key of ["fallbackReason", "fallbackCode", "degradedReasons"]) {
    assert.equal(parseOperationalEvent({ ...event, [key]: "no_grounded_claims" }), null, key);
  }
  const { done } = await outage({ draft: NO_PLAIN_BOTTOM[0][1] });
  assert.equal(done.fallbackReason, "no_grounded_claims");
});

// A forum qualification that sat on a dropped option moves to the next claim citing that source.
test("outage headings: route, a forum qualification on a dropped option moves to the next claim citing it", async () => {
  const qualification = "[SO 2] has not been confirmed to be the body the question is about.";
  const forumPack = [authority("SO 1", "s1"), { ...authority("SO 2", "s2"), path: ["Widget Oversight Committee"] }, authority("SO 3", "s3")];
  const { done } = await outage({
    authorities: forumPack,
    draft: answerDraft([
      ["Bottom line:", [`${QUOTE} [SO 1]`]],
      ["What this means:", [`${QUOTE} [SO 1]`]],
      ["**Your options:**", [OPTION]],
      ["Risks or constraints:", [`- ${QUOTE} [SO 2]`, RISK]],
    ]),
  });
  const answer = String(done.answerText);
  assert.equal(exactLines(answer, FIXED_LINE), 1);
  assert.equal(count(answer, qualification), 1);
  assert.equal(exactLines(answer, `- ${QUOTE} [SO 2] ${qualification}`), 1);
  assert.ok(answer.indexOf("Risks or constraints:") < answer.indexOf(qualification));
  assert.equal(exactLines(answer, RISK), 1);
  assert.equal(done.fallbackCode, "none");
});

// An act qualification is placed the same way. In an outage the route has no act labels (they come
// only from a completed adjudication), so this is checked on the demotion itself.
test("demoteOutageDraft: an act qualification on a dropped option moves to the next claim citing it", () => {
  const authorities = ["SO 1", "SO 2", "SO 3"].map((citationLabel) => ({ citationLabel, sectionContent: QUOTE }));
  const qualification = "[SO 2] has not been confirmed to govern the specific act asked about.";
  const text = leadWithOutageNotice([
    "Bottom line:", `${QUOTE} [SO 1]`, "",
    "Your options:", `- ${QUOTE} [SO 2] ${qualification}`, "",
    "Risks or constraints:", `- ${QUOTE} [SO 2]`, RISK,
  ].join("\n"));
  assert.equal(count(demoteOutageDraft(text), qualification), 0);
  const hedged = demoteOutageDraft(text, { authorities, actLabels: ["SO 2"] });
  assert.equal(count(hedged, qualification), 1);
  assert.equal(exactLines(hedged, `- ${QUOTE} [SO 2] ${qualification}`), 1);
  assert.equal(exactLines(hedged, FIXED_LINE), 1);
});

// The incident repair text is made plain the same way as the draft.
test("outage headings: route, the incident repair text has its options replaced and its risks kept", async () => {
  const repair = answerDraft([["Bottom line:", [`${QUOTE} [SO 1]`]], ["**Your options:**", [OPTION]], ["**Risks:**", [RISK]]]);
  const { done } = await outage({ draft: answerDraft([["Bottom line:", []], ["What this means:", [`${QUOTE} [SO 1]`]]]), repair });
  const answer = String(done.answerText);
  assert.equal(done.repairAttempted, true);
  assert.equal(done.repairAccepted, true);
  assertServedOutage(answer, "repair");
  assert.equal(exactLines(answer, "Risks or constraints:"), 1);
  assert.equal(exactLines(answer, RISK), 1);
  assert.ok(answer.indexOf(FIXED_LINE) < answer.indexOf("Risks or constraints:"));
});

// Known gap, kept as a todo: a risks heading with an unpaired mark directly after the options section
// is not read as a heading yet, so its lines are dropped with the options. The pin states the wanted outcome.
test(
  "outage headings: route, an unpaired mark risks heading (Risks**) directly after the options keeps its risks lines",
  { todo: "a risks heading with an unpaired mark is not read as a heading yet" },
  async () => {
    const answer = await outageAnswer(answerDraft([
      ["Bottom line:", [`${QUOTE} [SO 1]`]],
      ["Your options:", [OPTION]],
      ["Risks**", [RISK]],
    ]));
    assertServedOutage(answer, "Risks**");
    assert.equal(exactLines(answer, RISK), 1, "Risks**: the risks line is dropped with the options");
    assert.ok(answer.indexOf(FIXED_LINE) < answer.indexOf(RISK), "Risks**: the risks line is not after the fixed line");
  },
);

// The options section is the option list items and their continuation lines. A cited paragraph after
// the list, with or without a blank line, or between the options and the risks, is shown once.
const PARAGRAPH = `In short, ${QUOTE} [SO 4]`;
const SECTION_FORMS: Array<[string, (heading: string) => string]> = [["plain", (h) => h], ["bold", (h) => `**${h}**`]];
const PARAGRAPH_SHAPES: Array<[string, (h: (heading: string) => string) => string[]]> = [
  ["directly after the last option item", (h) => [h("Your options:"), OPTION, PARAGRAPH]],
  ["after a blank line after the options", (h) => [h("Your options:"), OPTION, "", PARAGRAPH]],
  ["between the options and the risks", (h) => [h("Your options:"), OPTION, "", PARAGRAPH, "", h("Risks or constraints:"), RISK]],
];
for (const [shape, body] of PARAGRAPH_SHAPES) {
  for (const [form, h] of SECTION_FORMS) {
    test(`outage options section: route, a cited paragraph ${shape} (${form} headings) is shown once`, async () => {
      const { done } = await outage({
        draft: ["Bottom line:", `${QUOTE} [SO 1]`, "", h("What this means:"), `${QUOTE} [SO 1]`, "", ...body(h), "", "Settlement: supported"].join("\n"),
      });
      const answer = String(done.answerText);
      const label = `${shape} / ${form}`;
      assertServedOutage(answer, label);
      assert.equal(exactLines(answer, PARAGRAPH), 1, `${label}: the paragraph is not shown once`);
      assert.equal(lineCount(answer, "[SO 4]"), 1, label);
      assert.ok(answer.indexOf(FIXED_LINE) < answer.indexOf(PARAGRAPH), label);
      if (body(h).includes(RISK)) {
        assert.equal(exactLines(answer, "Risks or constraints:"), 1, label);
        assert.equal(exactLines(answer, RISK), 1, label);
        assert.ok(answer.indexOf(PARAGRAPH) < answer.indexOf("Risks or constraints:"), label);
      }
      assert.equal(done.fallbackCode, "none", label);
    });
  }
}

// A heading the draft writes in its own words after the options ends the options section, so the
// claims under it are shown.
for (const heading of ["Timing:", "In summary:", "Evidence gap:"]) {
  for (const [form, h] of SECTION_FORMS) {
    test(`outage options section: route, ${JSON.stringify(h(heading))} after the options: its claim is shown once`, async () => {
      const { done } = await outage({
        draft: ["Bottom line:", `${QUOTE} [SO 1]`, "", h("Your options:"), OPTION, "", h(heading), LATER, "", "Settlement: supported"].join("\n"),
      });
      const answer = String(done.answerText);
      assertServedOutage(answer, heading);
      assert.equal(exactLines(answer, LATER), 1, `${heading}: the claim is not shown once`);
      assert.equal(lineCount(answer, "[SO 4]"), 1, heading);
      assert.ok(answer.indexOf(FIXED_LINE) < answer.indexOf(LATER), heading);
      assert.equal(done.fallbackCode, "none", heading);
    });
  }
}

// Known gap, kept as a todo: when the prune removes a heading after the options, list item claims under
// it sit next to the option list and are dropped with it. The prune still sets partial and pruneNote.
test(
  "outage options section: route, a list item claim under a pruned heading (Timing:) after the options is shown",
  { todo: "list items under a heading the prune removes are read as option items" },
  async () => {
    const { done } = await outage({
      draft: ["Bottom line:", `${QUOTE} [SO 1]`, "", "Your options:", OPTION, "", "Timing:", `- ${LATER}`, "", "Settlement: supported"].join("\n"),
    });
    const answer = String(done.answerText);
    assertServedOutage(answer, "Timing list");
    assert.deepEqual(done.partial, ["evidence_gap", "partial"]);
    assert.equal(exactLines(answer, `- ${LATER}`), 1, "Timing list: the list item claim is dropped with the options");
  },
);

// Text directly under the options heading is option text only when it introduces the option list, as
// when the claim check has removed the option items and a paragraph is left under the heading.
test("demoteOutageDraft: text under the options heading goes with a following option list and stays without one", () => {
  const listed = leadWithOutageNotice(["Bottom line:", "The answer [SO 1].", "", "Your options:", "Seek leave [SO 2].", "- A step [SO 2].", "", "Risks or constraints:", "- A limit [SO 3]."].join("\n"));
  const listedOut = demoteOutageDraft(listed);
  assert.equal(lineCount(listedOut, "[SO 2]"), 0);
  assert.equal(exactLines(listedOut, FIXED_LINE), 1);
  assert.equal(exactLines(listedOut, "- A limit [SO 3]."), 1);
  const alone = leadWithOutageNotice(["Bottom line:", "The answer [SO 1].", "", "Your options:", PARAGRAPH, "", "Risks or constraints:", "- A limit [SO 3]."].join("\n"));
  const aloneOut = demoteOutageDraft(alone);
  assert.equal(exactLines(aloneOut, PARAGRAPH), 1);
  assert.equal(exactLines(aloneOut, FIXED_LINE), 1);
  assert.ok(aloneOut.indexOf(FIXED_LINE) < aloneOut.indexOf(PARAGRAPH));
  assert.equal(exactLines(aloneOut, "- A limit [SO 3]."), 1);
  // Read from the draft before the prune, the same paragraph is text the draft wrote under the heading.
  const fromDraft = demoteOutageDraft(alone, { authorities: [], optionLeads: outageOptionLeadText(alone) });
  assert.equal(lineCount(fromDraft, "[SO 4]"), 0);
  assert.equal(exactLines(fromDraft, FIXED_LINE), 1);
  assert.equal(outageOptionLeadText(listed).length, 1);
  assert.deepEqual(outageOptionLeadText(leadWithOutageNotice(["Your options:", "- A step [SO 2].", PARAGRAPH].join("\n"))), []);
});

// Options text on the heading line with no option list after it is still not shown.
for (const heading of ["Your options:", "**Your options:**", "Next steps:"]) {
  test(`outage options section: route, options text on the heading line ${JSON.stringify(heading)} with no list after it is not shown`, async () => {
    const { done } = await outage({
      draft: ["Bottom line:", `${QUOTE} [SO 1]`, "", "What this means:", `${QUOTE} [SO 1]`, `${heading} ${QUOTE} [SO 2]`, `Risks: ${QUOTE} [SO 3]`, "", "Settlement: supported"].join("\n"),
    });
    const answer = String(done.answerText);
    assertServedOutage(answer, heading);
    assert.equal(lineCount(answer, "[SO 3]"), 1, heading);
    assert.equal(done.fallbackCode, "none", heading);
  });
}
