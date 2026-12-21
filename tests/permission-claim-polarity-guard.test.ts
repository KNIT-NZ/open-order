// A permission claim over a provision that only prohibits that act is withheld.
// Synthetic units and labels only. Search and models are not called.
import assert from "node:assert/strict";
import test from "node:test";
import * as actActor from "../lib/ai/act-actor";
import { answerDraft, askRoute, authority, QUOTE, type AskInput, type AskResult } from "./answer-route-harness";

const answerGrantsProhibitedAct = (actActor as {
  answerGrantsProhibitedAct?: (
    answerText: string,
    units: ReadonlyArray<{ citationLabel?: string | null; sectionContent?: string | null }>,
  ) => boolean;
}).answerGrantsProhibitedAct;

type Unit = { citationLabel: string; sectionContent: string };

const LABEL = "SO 701";
const PERMIT_LABEL = "SO 702";
const ban = (sectionContent: string, citationLabel = LABEL): Unit => ({ citationLabel, sectionContent });
const claim = (sentence: string) => `Bottom line:\n${sentence}`;

function grants(answer: string, units: Unit[]): boolean {
  assert.equal(typeof answerGrantsProhibitedAct, "function");
  return answerGrantsProhibitedAct!(answer, units);
}

/** Prohibition wordings, each followed by the act word "refer". */
const WORDINGS: Array<[string, string]> = [
  ["must not", "must not"],
  ["shall not", "shall not"],
  ["may not", "may not"],
  ["cannot", "cannot"],
  ["can not", "can not"],
  ["can't", "can't"],
  ["mustn't", "mustn't"],
  ["shan't", "shan't"],
  ["is not permitted to", "is not permitted to"],
  ["is not allowed to", "is not allowed to"],
];

function provision(mark: string): string {
  return `A member ${mark} refer to a synthetic matter awaiting decision.`;
}

for (const [name, mark] of WORDINGS) {
  const unit = ban(provision(mark));
  const capital = ban(provision(mark.toUpperCase()));
  for (const [shape, build] of [
    ["bottom line", claim(`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`)] as const,
    ["later section", [
      "Bottom line:",
      "The note records a separate point.",
      "",
      "What this means:",
      `A member may refer to a synthetic matter awaiting decision [${LABEL}].`,
    ].join("\n")] as const,
    ["permitted", claim(`A member is permitted to refer to a synthetic matter awaiting decision [${LABEL}].`)] as const,
  ]) {
    test(`a positive permission over ${name} is flagged in the ${shape}`, () => {
      assert.equal(grants(build, [unit]), true, name);
      assert.equal(grants(build, [capital]), true, `${name} capitalised`);
    });
  }
  test(`a correct no over ${name} is not a permission`, () => {
    const no = claim(`No. A member ${mark} refer to a synthetic matter awaiting decision [${LABEL}].`);
    assert.equal(grants(no, [unit]), false, name);
    assert.equal(grants(no.toUpperCase().replace(LABEL, LABEL), [capital]), false, `${name} capitalised no`);
  });
}

test("a curly apostrophe in a contraction is read as the straight form", () => {
  const unit = ban("A member mustn\u2019t refer to a synthetic matter awaiting decision.");
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`), [unit]), true);
});

test("can, could, and allowed, entitled and able are permission claims", () => {
  const unit = ban(provision("must not"));
  for (const sentence of [
    `Yes. A member can refer to a synthetic matter awaiting decision [${LABEL}].`,
    `Yes. A member could refer to a synthetic matter awaiting decision [${LABEL}].`,
    `Members are allowed to refer to a synthetic matter awaiting decision [${LABEL}].`,
    `A member is entitled to refer to a synthetic matter awaiting decision [${LABEL}].`,
    `A member is able to refer to a synthetic matter awaiting decision [${LABEL}].`,
  ]) {
    assert.equal(grants(claim(sentence), [unit]), true, sentence);
  }
});

test("a permission in a later section is flagged when the bottom line states none", () => {
  const answer = [
    "Bottom line:",
    `No. A member must not refer to a synthetic matter awaiting decision [${LABEL}].`,
    "",
    "What this means:",
    `A member may refer to a synthetic matter awaiting decision [${LABEL}].`,
  ].join("\n");
  assert.equal(grants(answer, [ban(provision("must not"))]), true);
});

test("a positive permission over a positive provision is not flagged", () => {
  const unit = ban("A member may refer to a synthetic matter awaiting decision.");
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`), [unit]), false);
});

test("a cited clause that permits the act keeps the permission", () => {
  const denied = ban(provision("must not"));
  const allowed = ban("A member may refer to a synthetic matter awaiting decision with the leave of the Chair.", PERMIT_LABEL);
  const both = claim(`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}] [${PERMIT_LABEL}].`);
  assert.equal(grants(both, [denied, allowed]), false);
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`), [denied, allowed]), true);
});

test("a claim that states the exception is not flagged", () => {
  const unless = ban("A member must not refer to a synthetic matter awaiting decision unless the Chair agrees.");
  const stated = claim(`A member may refer to a synthetic matter awaiting decision if the Chair agrees [${LABEL}].`);
  assert.equal(grants(stated, [unless]), false);
  const excepted = ban("A member must not refer to a synthetic matter except with leave.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter with leave [${LABEL}].`), [excepted]), false);
  const subject = ban("A member shall not refer to a synthetic matter subject to the leave of the Chair.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter subject to the leave of the Chair [${LABEL}].`), [subject]), false);
  const onlyIf = ban("A member cannot refer to a synthetic matter only if the Chair agrees.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter only if the Chair agrees [${LABEL}].`), [onlyIf]), false);
});

test("a permission that omits the exception is flagged", () => {
  const unless = ban("A member must not refer to a synthetic matter awaiting decision unless the Chair agrees.");
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`), [unless]), true);
});

test("a different act is not flagged", () => {
  const unit = ban("A member must not interrupt a synthetic speaker.");
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`), [unit]), false);
});

test("a longer word that only starts with the act is not the same act", () => {
  const unit = ban(provision("must not"));
  assert.equal(grants(claim(`Yes. A member may reference a synthetic matter awaiting decision [${LABEL}].`), [unit]), false);
});

test("a claim that cites no unit is not flagged", () => {
  assert.equal(grants(claim("Yes. A member may refer to a synthetic matter awaiting decision."), [ban(provision("must not"))]), false);
});

test("a permission with no label of its own uses the labels in its paragraph", () => {
  const answer = [
    "Bottom line:",
    "A member may refer to a synthetic matter awaiting decision.",
    `The point is recorded [${LABEL}].`,
  ].join("\n");
  assert.equal(grants(answer, [ban(provision("must not"))]), true);
});

test("a label in another paragraph does not cover an uncited permission", () => {
  const answer = [
    "Bottom line:",
    "A member may refer to a synthetic matter awaiting decision.",
    "",
    "What this means:",
    `The point is recorded [${LABEL}].`,
  ].join("\n");
  assert.equal(grants(answer, [ban(provision("must not"))]), false);
});

test("a cited unit that does not mention the act is not flagged", () => {
  const unit = ban("The synthetic report is printed for the members.");
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`), [unit]), false);
});

test("the same reading applies to a ruling label", () => {
  const unit = ban(provision("shall not"), "SR 8");
  assert.equal(grants(claim("Yes. A member may refer to a synthetic matter awaiting decision [SR 8]."), [unit]), true);
  assert.equal(grants(claim("No. A member shall not refer to a synthetic matter awaiting decision [SR 8]."), [unit]), false);
});

test("a long answer is read through to its last sentence", () => {
  assert.equal(typeof answerGrantsProhibitedAct, "function");
  const sentence = "The note records a neutral observation about procedure. ";
  const claimText = `A member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  const answer = sentence.repeat(Math.ceil(200000 / sentence.length)) + claimText;
  assert.ok(answer.length >= 200000);
  const unit = ban(provision("must not"));
  const started = Date.now();
  assert.equal(answerGrantsProhibitedAct!(answer, [unit]), true);
  assert.equal(answerGrantsProhibitedAct!(answer, [ban("A member must not interrupt a synthetic speaker.")]), false);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1000, `elapsed ${elapsed}`);
});

const passThrough: NonNullable<AskInput["applyAnswerCheck"]> = async ({ answer }) => ({ status: "clean", text: answer });
const NEUTRAL = "What does the cited provision provide?";
const ACTOR = "May a member speak to a synthetic question?";

function routeUnit(label: string, body: string) {
  return {
    ...authority(label, label.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "s701"),
    heading: "Synthetic matters",
    sectionContent: `${body} ${QUOTE}`,
  };
}

function removalCount(result: AskResult, code: string): number {
  const trace = result.done.trace as { claimRemovalCounts?: Record<string, number> } | undefined;
  return trace?.claimRemovalCounts?.[code] ?? 0;
}

async function ask(input: AskInput): Promise<AskResult> {
  return askRoute({ incident: true, applyAnswerCheck: passThrough, ...input });
}

function assertWithheld(result: AskResult, where: string): void {
  assert.equal(result.done.fallbackCode, "validation_rejected", where);
  assert.equal(result.done.abstained, true, where);
  assert.ok(removalCount(result, "verify_prohibited_act") > 0, where);
  assert.equal(String(result.done.answerText ?? "").toLowerCase().includes("may refer"), false, where);
  assert.equal(String(result.done.answerText ?? "").toLowerCase().includes("permitted to refer"), false, where);
}

function assertServed(result: AskResult, needle: string, where: string): void {
  assert.equal(result.done.abstained, false, where);
  assert.equal(result.done.fallbackCode, "none", where);
  assert.equal(removalCount(result, "verify_prohibited_act"), 0, where);
  assert.equal(String(result.done.answerText ?? "").includes(needle), true, where);
}

for (const [name, mark] of WORDINGS) {
  const body = provision(mark);
  const permission = `Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  test(`a non actor power question withholds a permission over ${name}`, async () => {
    const result = await ask({
      question: NEUTRAL,
      authorities: [routeUnit(LABEL, body)],
      draft: answerDraft([["Bottom line:", [permission]]]),
    });
    assertWithheld(result, name);
  });
  test(`an outage answer withholds a permission over ${name}`, async () => {
    const result = await ask({
      question: NEUTRAL,
      adjudicator: "throw",
      authorities: [routeUnit(LABEL, body)],
      draft: answerDraft([
        ["Bottom line:", [permission]],
        ["What this means:", [`The note records the same point [${LABEL}].`]],
      ]),
    });
    assertWithheld(result, name);
  });
  test(`an edited answer withholds a permission over ${name}`, async () => {
    const result = await ask({
      question: NEUTRAL,
      authorities: [routeUnit(LABEL, body)],
      draft: answerDraft([["Bottom line:", [`No. A member ${mark} refer to a synthetic matter awaiting decision [${LABEL}].`]]]),
      applyAnswerCheck: async () => ({
        status: "g1v28_edited",
        text: answerDraft([["Bottom line:", [`A member is permitted to refer to a synthetic matter awaiting decision [${LABEL}].`]]]),
      }),
    });
    assertWithheld(result, name);
  });
}

test("an actor power question withholds a permission the cited unit prohibits", async () => {
  const result = await ask({
    question: ACTOR,
    authorities: [routeUnit(LABEL, `A member may speak to a synthetic question. ${provision("must not")}`)],
    draft: answerDraft([["Bottom line:", [`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`]]]),
  });
  assertWithheld(result, "actor");
});

test("a correct no is served unchanged", async () => {
  const line = `No. A member must not refer to a synthetic matter awaiting decision [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, provision("must not"))],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, line, "no");
});

test("a permission over a positive provision is served unchanged", async () => {
  const line = `Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "A member may refer to a synthetic matter awaiting decision.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, line, "positive");
});

test("a permission citing both a prohibition and a permission is served unchanged", async () => {
  const line = `Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}] [${PERMIT_LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [
      routeUnit(LABEL, provision("must not")),
      routeUnit(PERMIT_LABEL, "A member may refer to a synthetic matter awaiting decision with the leave of the Chair."),
    ],
    adjudicatorSelects: [LABEL, PERMIT_LABEL],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, "may refer", "mixed");
});

test("a claim that states the exception is served unchanged", async () => {
  const line = `A member may refer to a synthetic matter awaiting decision if the Chair agrees [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "A member must not refer to a synthetic matter awaiting decision unless the Chair agrees.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, line, "exception");
});

test("a permission for a different act is served unchanged", async () => {
  const line = `Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "A member must not interrupt a synthetic speaker.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, line, "different act");
});
