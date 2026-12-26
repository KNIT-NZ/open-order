// Claim extraction for every draft shape the answer route emits.
// Synthetic sentences only. No provider, database or network call.
import assert from "node:assert/strict";
import test from "node:test";
import { extractAnswerClaims } from "../lib/procedural-reasoning";
import {
  ROUTE_DRAFT_LAYOUTS,
  canonicalizeMarkedHeadings,
  liftAnswerPart3,
  partHeadingAt,
  prepareLayoutDraft,
} from "../lib/ai/draft-layouts";
import { OUTAGE_DRAFT_MARKER, OUTAGE_NOTICE_SECTION, OUTAGE_OPTIONS_LINE } from "../lib/open-order/status-line";
import { EDITED_STATUS, QUOTE, answerDraft, askRoute } from "./answer-route-harness";
import { THREE_PART_BOTTOM_LINE_ENV } from "../lib/ai/three-part-bottom-line";

const SENTENCE = `${QUOTE} [SO 1]`;
const BAD_QUOTE = `The House may suspend the sitting "on a violet Tuesday". [SO 1]`;

const ORDINARY = answerDraft([["Bottom line:", [SENTENCE]], ["What this means:", [SENTENCE]]]);
const REPAIR = ["Bottom line:", SENTENCE, "", "What this means:", SENTENCE].join("\n");
const RECONSTRUCTION = [`Bottom line:`, SENTENCE, "", "What this means:", SENTENCE].join("\n");
const THREE_PART = [
  "Part 1, CONDITIONS.",
  "CONDITION 1: a violet lantern vote on the motion | matching sources: [SO 1]",
  "",
  "Part 2, PLACEMENT.",
  "PLACEMENT question_conditions: a violet lantern vote | source_conditions: the Speaker decides [SO 1]",
  "",
  "Part 3, ANSWER.",
  SENTENCE,
].join("\n");
const BROAD_PART = [
  "Part 1",
  "CONDITION 1: a violet lantern vote on the motion",
  "",
  "Part 3",
  SENTENCE,
].join("\n");
const MARKED = ["**Bottom line:**", SENTENCE, "", "## What this means", SENTENCE].join("\n");
const OUTAGE = [OUTAGE_NOTICE_SECTION, "", OUTAGE_DRAFT_MARKER, "", SENTENCE, "", OUTAGE_OPTIONS_LINE].join("\n");

test("the route layouts are ordinary, three-part, repair, reconstruction and outage", () => {
  assert.deepEqual([...ROUTE_DRAFT_LAYOUTS], ["ordinary", "three_part", "repair", "reconstruction", "outage"]);
});

test("claim extraction reads each route layout when layouts are on, and only a Bottom line without them", () => {
  const samples: Array<[string, string, boolean]> = [
    ["ordinary", ORDINARY, true],
    ["repair", REPAIR, true],
    ["reconstruction", RECONSTRUCTION, true],
    ["three_part", THREE_PART, false],
    ["three_part_broad", BROAD_PART, false],
    ["marked_heading", MARKED, false],
    ["outage", OUTAGE, false],
  ];
  for (const [name, text, recognisedWithoutLayouts] of samples) {
    const plain = extractAnswerClaims(text);
    const laid = extractAnswerClaims(text, { layouts: true });
    assert.equal(plain.length > 0, recognisedWithoutLayouts, name);
    assert.equal(laid.some((claim) => claim.text.includes(QUOTE)), true, name);
    assert.equal(laid.some((claim) => claim.text.includes("violet lantern")), false, name);
  }
  const bare = "A note outside the answer sections. [SO 1]";
  assert.equal(extractAnswerClaims(bare).length, 0);
  assert.equal(extractAnswerClaims(bare, { layouts: true }).some((claim) => claim.text.includes("[SO 1]")), true);
  assert.equal(partHeadingAt("Part 3 of the Standing Orders explains the sitting. [SO 1]"), null);
  assert.equal(prepareLayoutDraft(BARE_PART_PROSE()).layout, "answer");
  assert.equal(prepareLayoutDraft("The sitting ends at the time the Speaker names.").layout, "unrecognised");
});

test("answer headings and an inline bottom line are read as claims", () => {
  const samples = [
    `Answer:\n${SENTENCE}`,
    `Section 3, ANSWER.\n${SENTENCE}`,
    `Part 3 (Answer)\n${SENTENCE}`,
    `3. ANSWER\n${SENTENCE}`,
    `Bottom line: ${SENTENCE}`,
    `**Bottom line:** ${SENTENCE}`,
    `**Bottom line: ${SENTENCE}**`,
    SENTENCE,
  ];
  for (const sample of samples) {
    const claims = extractAnswerClaims(sample, { layouts: true });
    assert.equal(claims.some((claim) => claim.text.includes(QUOTE)), true, sample);
    assert.equal(extractAnswerClaims(sample).length, 0, sample);
  }
  assert.equal(extractAnswerClaims(`Bottom line:\n${SENTENCE}`).some((claim) => claim.text.includes(QUOTE)), true);
});

function BARE_PART_PROSE(): string {
  return "Part 3 of the Standing Orders explains the sitting. [SO 1]";
}

test("a marked heading becomes the plain heading and a broad Part 3 keeps only its body", () => {
  assert.equal(canonicalizeMarkedHeadings(MARKED).split("\n")[0], "Bottom line:");
  const lifted = liftAnswerPart3(BROAD_PART);
  assert.equal(lifted?.includes(SENTENCE), true);
  assert.equal(lifted?.includes("violet lantern"), false);
  assert.equal(lifted?.includes("Part 3"), false);
  assert.equal(prepareLayoutDraft(THREE_PART).layout, "three_part");
  assert.equal(prepareLayoutDraft(OUTAGE).layout, "outage");
  assert.equal(prepareLayoutDraft(REPAIR).layout, "ordinary");
  assert.equal(prepareLayoutDraft(RECONSTRUCTION).layout, "ordinary");
});

async function withSelector(value: string | undefined, run: () => Promise<void>): Promise<void> {
  const previous = process.env[THREE_PART_BOTTOM_LINE_ENV];
  if (value === undefined) delete process.env[THREE_PART_BOTTOM_LINE_ENV];
  else process.env[THREE_PART_BOTTOM_LINE_ENV] = value;
  try {
    await run();
  } finally {
    if (previous === undefined) delete process.env[THREE_PART_BOTTOM_LINE_ENV];
    else process.env[THREE_PART_BOTTOM_LINE_ENV] = previous;
  }
}

test("a broad part draft and a marked heading are checked only when the three-part selector is on", async () => {
  await withSelector(undefined, async () => {
    const broad = await askRoute({ draft: BROAD_PART, question: "May the House suspend the sitting?" });
    assert.equal(broad.done.fallbackCode, "no_grounded_claims");
    assert.equal(broad.validatorCalls, 0);
    const marked = await askRoute({ draft: MARKED, question: "May the House suspend the sitting?" });
    assert.equal(marked.done.fallbackCode, "no_grounded_claims");
    assert.equal(marked.validatorCalls, 0);
  });
  await withSelector("1", async () => {
    const broad = await askRoute({ draft: BROAD_PART, question: "May the House suspend the sitting?" });
    assert.equal(broad.validatorCalls > 0, true);
    assert.equal(broad.done.answerState === "not_answered", false);
    const served = String(broad.done.answerText);
    assert.equal(served.includes(QUOTE), true);
    assert.equal(served.includes("violet lantern"), false);
    assert.equal(served.includes("Part 1"), false);
    const marked = await askRoute({ draft: MARKED, question: "May the House suspend the sitting?" });
    assert.equal(marked.validatorCalls > 0, true);
    assert.equal(String(marked.done.answerText).includes("Bottom line:"), true);
    assert.equal(String(marked.done.answerText).includes(QUOTE), true);
    assert.equal(String(marked.done.answerText).includes("**Bottom line:**"), false);
  });
});

test("an uncited answer heading stops at the unrecognised layout when the selector is on", async () => {
  for (const draft of ["Answer:\nThe sitting ends at the time the Speaker names.", "Section 3, ANSWER.\nThe sitting ends.", "3. ANSWER\nThe sitting ends."]) {
    assert.equal(prepareLayoutDraft(draft).layout, "unrecognised", draft);
    await withSelector("1", async () => {
      const result = await askRoute({ draft, question: "May the House suspend the sitting?" });
      assert.equal(result.done.fallbackCode, "unrecognised_layout", draft);
      assert.equal(result.validatorCalls, 0, draft);
    });
  }
});

test("the outage options line stays where the route put it when the selector is on", async () => {
  const draft = answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["Your options:", ["- Ask the Speaker. [SO 1]"]],
    ["What this means:", [SENTENCE]],
  ]);
  const ask = () => askRoute({
    draft,
    question: "May the House suspend the sitting?",
    incident: true,
    adjudicator: "throw",
  });
  const off = await ask();
  await withSelector("1", async () => {
    const on = await ask();
    const served = String(on.done.answerText);
    assert.equal(served.includes(OUTAGE_OPTIONS_LINE), true);
    assert.equal(served.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(served.includes(OUTAGE_DRAFT_MARKER), true);
    assert.equal(served.includes("Ask the Speaker"), false);
    const offText = String(off.done.answerText);
    const at = (text: string) => text.indexOf(OUTAGE_OPTIONS_LINE);
    assert.equal(at(served) > served.indexOf(OUTAGE_DRAFT_MARKER), true);
    assert.equal(at(served) < served.indexOf("What this means:"), at(offText) < offText.indexOf("What this means:"));
  });
});

test("a replaced outage draft keeps the options line in the same place when the selector is on", async () => {
  const draft = answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["Your options:", ["- Ask the Speaker. [SO 1]"]],
    ["What this means:", [SENTENCE]],
  ]);
  const ask = (replace: boolean) => askRoute({
    draft,
    question: "May the House suspend the sitting?",
    incident: true,
    adjudicator: "throw",
    applyAnswerCheck: async (input) => replace
      ? { status: EDITED_STATUS, text: input.answer.replace(QUOTE, `${QUOTE} today`) }
      : { status: "clean", text: input.answer },
  });
  const lineAt = (text: string, needle: string) => text.split("\n").findIndex((line) => line.trim() === needle);
  await withSelector("1", async () => {
    const kept = String((await ask(false)).done.answerText);
    const replaced = String((await ask(true)).done.answerText);
    assert.equal(kept.split(OUTAGE_OPTIONS_LINE).length, 2);
    assert.equal(replaced.split(OUTAGE_OPTIONS_LINE).length, 2);
    assert.equal(replaced.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(replaced.includes(OUTAGE_DRAFT_MARKER), true);
    assert.equal(replaced.includes("Ask the Speaker"), false);
    assert.equal(lineAt(replaced, OUTAGE_OPTIONS_LINE), lineAt(kept, OUTAGE_OPTIONS_LINE));
    assert.equal(lineAt(replaced, OUTAGE_OPTIONS_LINE) > lineAt(replaced, OUTAGE_DRAFT_MARKER), true);
  });
  const off = String((await ask(true)).done.answerText);
  assert.equal(off.includes(OUTAGE_OPTIONS_LINE), false);
});

function optionsShape(text: string): { copies: number; blanksBefore: number; blanksAfter: number; heading: string | null } {
  const lines = text.split("\n");
  const copies = lines.filter((line) => line.trim() === OUTAGE_OPTIONS_LINE).length;
  const at = lines.findIndex((line) => line.trim() === OUTAGE_OPTIONS_LINE);
  if (at < 0) return { copies, blanksBefore: 0, blanksAfter: 0, heading: null };
  let blanksBefore = 0;
  for (let index = at - 1; index >= 0 && lines[index].trim() === ""; index -= 1) blanksBefore += 1;
  let blanksAfter = 0;
  let heading: string | null = null;
  for (let index = at + 1; index < lines.length; index += 1) {
    if (lines[index].trim() === "") {
      blanksAfter += 1;
      continue;
    }
    heading = lines[index].trim();
    break;
  }
  return { copies, blanksBefore, blanksAfter, heading };
}

function anchoredOutageDraft(): string {
  return answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["Your options:", ["- Ask the Speaker. [SO 1]"]],
    ["What this means:", [SENTENCE]],
  ]);
}

async function keptOutageShape(draft: string): Promise<{ copies: number; blanksBefore: number; blanksAfter: number; heading: string | null }> {
  const kept = String((await askRoute({
    draft,
    question: "May the House suspend the sitting?",
    incident: true,
    adjudicator: "throw",
    applyAnswerCheck: async (input) => ({ status: "clean", text: input.answer }),
  })).done.answerText);
  const shape = optionsShape(kept);
  assert.equal(shape.heading, "What this means:");
  assert.equal(shape.copies, 1);
  assert.equal(shape.blanksBefore > 0, true);
  assert.equal(shape.blanksAfter > 0, true);
  return shape;
}

test("a replacement that prepends a cited sentence keeps the options line before its section", async () => {
  const draft = anchoredOutageDraft();
  const extra = `A further cited sentence. [SO 1]`;
  await withSelector("1", async () => {
    const keptShape = await keptOutageShape(draft);
    const prepended = String((await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      incident: true,
      adjudicator: "throw",
      applyAnswerCheck: async (input) => ({
        status: EDITED_STATUS,
        text: ["An unchecked sentence sits before the options line.", extra, input.answer].join("\n"),
      }),
    })).done.answerText);
    assert.deepEqual(optionsShape(prepended), keptShape);
    assert.equal(prepended.includes(extra), true);
    assert.equal(prepended.includes("before the options line"), false);
    assert.equal(prepended.indexOf(extra) < prepended.indexOf(OUTAGE_OPTIONS_LINE), true);
    assert.equal(prepended.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(prepended.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

test("a replacement that drops a leading line keeps the options line before its section", async () => {
  const draft = anchoredOutageDraft();
  await withSelector("1", async () => {
    const keptShape = await keptOutageShape(draft);
    const dropped = String((await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      incident: true,
      adjudicator: "throw",
      applyAnswerCheck: async (input) => {
        const lines = input.answer.split("\n");
        const first = lines.findIndex((line) => line.trim());
        if (first >= 0) lines.splice(first, 1);
        return { status: EDITED_STATUS, text: lines.join("\n") };
      },
    })).done.answerText);
    assert.deepEqual(optionsShape(dropped), keptShape);
    assert.equal(dropped.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(dropped.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

test("a replacement that already contains the options line keeps one copy at its section", async () => {
  const draft = anchoredOutageDraft();
  await withSelector("1", async () => {
    const keptShape = await keptOutageShape(draft);
    const misplaced = String((await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      incident: true,
      adjudicator: "throw",
      applyAnswerCheck: async (input) => ({ status: EDITED_STATUS, text: `${OUTAGE_OPTIONS_LINE}\n${input.answer}` }),
    })).done.answerText);
    assert.deepEqual(optionsShape(misplaced), keptShape);
    assert.equal(misplaced.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(misplaced.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

test("an options line that was last stays last when the replacement appends a sentence", async () => {
  const draft = answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["What this means:", [SENTENCE]],
    ["Your options:", ["- Ask the Speaker. [SO 1]"]],
  ]);
  const extra = `A further cited sentence. [SO 1]`;
  const ask = (replace: boolean) => askRoute({
    draft,
    question: "May the House suspend the sitting?",
    incident: true,
    adjudicator: "throw",
    applyAnswerCheck: async (input) => replace
      ? { status: EDITED_STATUS, text: `${input.answer}\n${extra}` }
      : { status: "clean", text: input.answer },
  });
  await withSelector("1", async () => {
    const kept = String((await ask(false)).done.answerText);
    const replaced = String((await ask(true)).done.answerText);
    const keptShape = optionsShape(kept);
    const replacedShape = optionsShape(replaced);
    assert.equal(keptShape.heading, null);
    assert.equal(keptShape.copies, 1);
    assert.deepEqual(replacedShape, keptShape);
    assert.equal(replaced.includes(extra), true);
    assert.equal(replaced.indexOf(extra) < replaced.indexOf(OUTAGE_OPTIONS_LINE), true);
    const last = replaced.split("\n").filter((line) => line.trim()).at(-1);
    assert.equal(last, OUTAGE_OPTIONS_LINE);
    assert.equal(replaced.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(replaced.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

const MEANING = `The sitting resumes when the Speaker so decides. [SO 1]`;

function blanksBeforeHeading(text: string, heading: string): number {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => line.trim() === heading);
  if (at < 0) return -1;
  let blanks = 0;
  for (let index = at - 1; index >= 0 && lines[index].trim() === ""; index -= 1) blanks += 1;
  return blanks;
}

test("a replacement that returns the following heading in bold keeps the options line before it", async () => {
  const draft = anchoredOutageDraft();
  await withSelector("1", async () => {
    const keptShape = await keptOutageShape(draft);
    const bold = String((await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      incident: true,
      adjudicator: "throw",
      applyAnswerCheck: async (input) => ({
        status: EDITED_STATUS,
        text: input.answer.replace(/^What this means:$/m, "**What this means:**"),
      }),
    })).done.answerText);
    assert.deepEqual(optionsShape(bold), keptShape);
    assert.equal(bold.includes("**What this means:**"), false);
    assert.equal(bold.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(bold.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

test("a replacement that returns the following heading without its colon keeps the options line before it", async () => {
  const draft = anchoredOutageDraft();
  await withSelector("1", async () => {
    const keptShape = await keptOutageShape(draft);
    const bare = String((await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      incident: true,
      adjudicator: "throw",
      applyAnswerCheck: async (input) => ({
        status: EDITED_STATUS,
        text: input.answer.replace(/^What this means:$/m, "What this means"),
      }),
    })).done.answerText);
    const shape = optionsShape(bare);
    assert.equal(shape.copies, 1);
    assert.equal(shape.blanksBefore, keptShape.blanksBefore);
    assert.equal(shape.blanksAfter, keptShape.blanksAfter);
    assert.equal(shape.heading, "What this means");
    assert.equal(bare.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(bare.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

test("a replacement that removes the following heading keeps the options line before that section", async () => {
  const draft = answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["Your options:", ["- Ask the Speaker. [SO 1]"]],
    ["What this means:", [MEANING]],
  ]);
  await withSelector("1", async () => {
    const removed = String((await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      incident: true,
      adjudicator: "throw",
      applyAnswerCheck: async (input) => {
        const lines = input.answer.split("\n");
        const at = lines.findIndex((line) => line.trim() === "What this means:");
        if (at >= 0) lines.splice(at, 1);
        return { status: EDITED_STATUS, text: lines.join("\n") };
      },
    })).done.answerText);
    const shape = optionsShape(removed);
    assert.equal(shape.copies, 1);
    assert.equal(shape.heading, MEANING);
    assert.equal(removed.includes("What this means"), false);
    assert.equal(removed.indexOf(SENTENCE) < removed.indexOf(OUTAGE_OPTIONS_LINE), true);
    assert.equal(removed.indexOf(OUTAGE_OPTIONS_LINE) < removed.indexOf(MEANING), true);
    assert.equal(removed.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(removed.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

test("a later prune of uncited prose keeps the blank lines between other sections", async () => {
  const draft = answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["What this means:", [SENTENCE]],
    ["Risks or constraints:", [SENTENCE]],
    ["Your options:", ["- Ask the Speaker. [SO 1]"]],
  ]);
  const ask = (replace: boolean) => askRoute({
    draft,
    question: "May the House suspend the sitting?",
    incident: true,
    adjudicator: "throw",
    applyAnswerCheck: async (input) => replace
      ? { status: EDITED_STATUS, text: `An unchecked sentence sits before the sections.\n${input.answer}` }
      : { status: "clean", text: input.answer },
  });
  await withSelector("1", async () => {
    const kept = String((await ask(false)).done.answerText);
    const pruned = String((await ask(true)).done.answerText);
    assert.equal(blanksBeforeHeading(kept, "What this means:") > 0, true);
    assert.equal(blanksBeforeHeading(kept, "Risks or constraints:") > 0, true);
    assert.equal(blanksBeforeHeading(pruned, "What this means:"), blanksBeforeHeading(kept, "What this means:"));
    assert.equal(blanksBeforeHeading(pruned, "Risks or constraints:"), blanksBeforeHeading(kept, "Risks or constraints:"));
    assert.deepEqual(optionsShape(pruned), optionsShape(kept));
    assert.equal(pruned.includes("before the sections"), false);
    assert.equal(pruned.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(pruned.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

const REWORDED = `The sitting resumes afterwards when the Speaker so decides. [SO 1]`;

test("a replacement that removes the following heading and rewords that section keeps the options line before the new content", async () => {
  const draft = answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["Your options:", ["- Ask the Speaker. [SO 1]"]],
    ["What this means:", [MEANING]],
  ]);
  const extra = `A further cited sentence. [SO 1]`;
  await withSelector("1", async () => {
    const reworded = String((await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      incident: true,
      adjudicator: "throw",
      applyAnswerCheck: async (input) => {
        const lines = input.answer.split("\n");
        const at = lines.findIndex((line) => line.trim() === "What this means:");
        if (at >= 0) lines.splice(at, 1);
        return { status: EDITED_STATUS, text: [extra, lines.join("\n").replace(MEANING, REWORDED)].join("\n") };
      },
    })).done.answerText);
    assert.equal(reworded.split(OUTAGE_OPTIONS_LINE).length, 2);
    assert.equal(reworded.includes(REWORDED), true);
    assert.equal(reworded.includes(MEANING), false);
    assert.equal(reworded.includes("What this means"), false);
    assert.equal(reworded.indexOf(extra) < reworded.indexOf(OUTAGE_OPTIONS_LINE), true);
    assert.equal(reworded.indexOf(SENTENCE) < reworded.indexOf(OUTAGE_OPTIONS_LINE), true);
    assert.equal(reworded.indexOf(OUTAGE_OPTIONS_LINE) < reworded.indexOf(REWORDED), true);
    assert.equal(reworded.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(reworded.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

test("a later prune keeps the blank between the opening quote and What this means when the options line was last", async () => {
  const draft = answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["What this means:", [SENTENCE]],
    ["Your options:", ["- Ask the Speaker. [SO 1]"]],
  ]);
  await withSelector("1", async () => {
    const pruned = String((await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      incident: true,
      adjudicator: "throw",
      applyAnswerCheck: async (input) => ({
        status: EDITED_STATUS,
        text: input.answer.replace(
          `${SENTENCE}\n\nWhat this means:`,
          `${SENTENCE}\nAn unchecked sentence sits between the sections.\nWhat this means:`,
        ),
      }),
    })).done.answerText);
    const last = pruned.split("\n").filter((line) => line.trim()).at(-1);
    assert.equal(last, OUTAGE_OPTIONS_LINE);
    assert.equal(blanksBeforeHeading(pruned, "What this means:"), 1);
    assert.equal(pruned.includes(QUOTE), true);
    assert.equal(pruned.indexOf(QUOTE) < pruned.indexOf("What this means:"), true);
    assert.equal(pruned.includes("between the sections"), false);
    assert.equal(pruned.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(pruned.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

test("a later prune of uncited prose between two sections leaves one blank line", async () => {
  const draft = answerDraft([
    ["Bottom line:", [SENTENCE]],
    ["What this means:", [SENTENCE]],
    ["Your options:", ["- Ask the Speaker. [SO 1]"]],
  ]);
  await withSelector("1", async () => {
    const pruned = String((await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      incident: true,
      adjudicator: "throw",
      applyAnswerCheck: async (input) => ({
        status: EDITED_STATUS,
        text: input.answer.replace(
          `${SENTENCE}\n\nWhat this means:`,
          `${SENTENCE}\n\nAn unchecked sentence sits between the sections.\n\nWhat this means:`,
        ),
      }),
    })).done.answerText);
    assert.equal(blanksBeforeHeading(pruned, "What this means:"), 1);
    assert.equal(pruned.includes("between the sections"), false);
    assert.equal(pruned.includes(OUTAGE_OPTIONS_LINE), true);
    assert.equal(pruned.includes(OUTAGE_NOTICE_SECTION), true);
    assert.equal(pruned.includes(OUTAGE_DRAFT_MARKER), true);
  });
});

test("uncited prose added after the check is removed only when the selector is on", async () => {
  const draft = answerDraft([["Bottom line:", [SENTENCE]]]);
  const edited = [
    "An unchecked sentence sits before the heading.",
    "Bottom line:",
    SENTENCE,
    "An unchecked sentence sits under the section.",
  ].join("\n");
  const ask = () => askRoute({
    draft,
    question: "May the House suspend the sitting?",
    applyAnswerCheck: async () => ({ status: EDITED_STATUS, text: edited }),
  });
  await withSelector(undefined, async () => {
    const off = await ask();
    const served = String(off.done.answerText);
    assert.equal(served.includes("before the heading"), true);
    assert.equal(served.includes("under the section"), true);
  });
  await withSelector("1", async () => {
    const on = await ask();
    const served = String(on.done.answerText);
    assert.equal(served.includes(QUOTE), true);
    assert.equal(served.includes("before the heading"), false);
    assert.equal(served.includes("under the section"), false);
    assert.equal(on.done.answerState === "not_answered", false);
  });
  const part3 = [
    "Part 1, CONDITIONS.",
    "CONDITION 1: a violet lantern vote | matching sources: [SO 1]",
    "",
    "Part 3, ANSWER.",
    SENTENCE,
  ].join("\n");
  await withSelector("1", async () => {
    const on = await askRoute({
      draft: part3,
      question: "May the House suspend the sitting?",
      applyAnswerCheck: async () => ({ status: EDITED_STATUS, text: `${SENTENCE}\nAn unchecked sentence sits in the part 3 body.` }),
    });
    const served = String(on.done.answerText);
    assert.equal(served.includes(QUOTE), true);
    assert.equal(served.includes("part 3 body"), false);
    assert.equal(served.includes("Bottom line:"), false);
  });
});

test("a draft with no cited sentence stops at the unrecognised layout when the selector is on", async () => {
  const draft = "The sitting ends at the time the Speaker names.";
  await withSelector(undefined, async () => {
    const off = await askRoute({ draft, question: "May the House suspend the sitting?" });
    assert.equal(off.done.fallbackCode, "prune_emptied_draft");
  });
  await withSelector("1", async () => {
    const on = await askRoute({ draft, question: "May the House suspend the sitting?" });
    assert.equal(on.done.fallbackCode, "unrecognised_layout");
    assert.equal(on.validatorCalls, 0);
  });
});

test("a quote introduced after the claim check is checked again only when the selector is on", async () => {
  const draft = answerDraft([["Bottom line:", [SENTENCE]]]);
  const edited = async () => askRoute({
    draft,
    question: "May the House suspend the sitting?",
    applyAnswerCheck: async () => ({ status: EDITED_STATUS, text: `Bottom line:\n${BAD_QUOTE}` }),
  });
  await withSelector(undefined, async () => {
    const off = await edited();
    assert.equal(off.validatorCalls, 1);
    assert.equal(String(off.done.answerText).includes("violet Tuesday"), true);
  });
  await withSelector("1", async () => {
    const on = await edited();
    assert.equal(String(on.done.answerText).includes("violet Tuesday"), false);
    assert.equal(String(on.serverAnswerText).includes("violet Tuesday"), false);
    assert.equal(on.done.fallbackCode === "bottom_line_lost" || on.done.fallbackCode === "validation_rejected", true);
  });
});

test("wording changed after the claim check is validated again when the selector is on", async () => {
  const draft = answerDraft([["Bottom line:", [SENTENCE]]]);
  const edited = "The House may suspend the sitting when the Speaker so decides, and the sitting then resumes. [SO 1]";
  await withSelector("1", async () => {
    const result = await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      applyAnswerCheck: async () => ({ status: EDITED_STATUS, text: `Bottom line:\n${edited}` }),
    });
    assert.equal(result.validatorCalls >= 2, true);
    assert.equal(String(result.done.answerText).includes("the sitting then resumes"), true);
    assert.equal(result.done.answerState === "not_answered", false);
  });
  await withSelector(undefined, async () => {
    const result = await askRoute({
      draft,
      question: "May the House suspend the sitting?",
      applyAnswerCheck: async () => ({ status: EDITED_STATUS, text: `Bottom line:\n${edited}` }),
    });
    assert.equal(result.validatorCalls, 1);
    assert.equal(String(result.done.answerText).includes("the sitting then resumes"), true);
  });
});
