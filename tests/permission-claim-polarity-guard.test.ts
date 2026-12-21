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
  const units: Unit[] = [];
  let block = "";
  for (let index = 0; index < 40; index += 1) {
    const label = `SO ${800 + index}`;
    units.push(ban(`A member must not interrupt a synthetic speaker in note ${index}.`, label));
    block += `The note records a neutral observation about procedure [${label}]. `;
  }
  units.push(ban(provision("must not"), LABEL));
  const answer = block.repeat(Math.ceil(200000 / block.length)) + `A member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  assert.ok(answer.length >= 200000);
  assert.ok(answer.split(".").length > 100);
  const started = Date.now();
  assert.equal(answerGrantsProhibitedAct!(answer, units), true);
  assert.equal(answerGrantsProhibitedAct!(answer, units.slice(0, 40)), false);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1000, `elapsed ${elapsed}`);
});

const TRIGGER_SCOPE = ["if", "when", "while", "where", "within", "until", "during", "after", "before"];
for (const word of TRIGGER_SCOPE) {
  test(`a permission that repeats ${word} over a ban is flagged`, () => {
    const unit = ban(`A member must not refer to a synthetic matter ${word} the Chair agrees.`);
    const line = `A member may refer to a synthetic matter ${word} the Chair agrees [${LABEL}].`;
    assert.equal(grants(claim(line), [unit]), true, word);
  });
}

test("a permission that repeats only if over a ban is flagged", () => {
  const unit = ban("A member cannot refer to a synthetic matter only if the Chair agrees.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter only if the Chair agrees [${LABEL}].`), [unit]), true);
});

test("a flipped unless does not state the exception", () => {
  const unit = ban("A member must not refer to a synthetic matter unless the Chair agrees.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter unless the Chair agrees [${LABEL}].`), [unit]), true);
});

test("a bare unless word does not state the exception", () => {
  const unit = ban("A member must not refer to a synthetic matter unless the Chair agrees.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter unless [${LABEL}].`), [unit]), true);
});

test("an empty exception arm does not state the exception", () => {
  const unit = ban("A member must not refer to a synthetic matter unless.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter if the Chair agrees [${LABEL}].`), [unit]), true);
});

test("leave stated as the condition of the permission is not flagged", () => {
  const unit = ban("A member must not refer to a synthetic matter without leave of the House.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter with leave of the House [${LABEL}].`), [unit]), false);
  const speaker = ban("A member must not refer to a synthetic matter unless the Speaker gives leave.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter if the Speaker gives leave [${LABEL}].`), [speaker]), false);
});

test("naming the house without the leave is flagged", () => {
  const unit = ban("A member may not refer to a synthetic matter without leave of the House.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter in the House [${LABEL}].`), [unit]), true);
});

test("the speaker as the subject does not carry an unless arm", () => {
  const unit = ban("A member must not refer to a synthetic matter unless the Speaker agrees.");
  assert.equal(grants(claim(`The Speaker may refer to a synthetic matter [${LABEL}].`), [unit]), true);
});

// A cited grant of an act excuses every ban on that act: a timing limit and an exception arm
// (unless, without, except). "may refer" stays unflagged against "must not refer unless the Speaker agrees"
// when a grant of refer is also cited.
test("known gap: a cited grant excuses every ban on the act, including a timing limit", () => {
  const unit = ban("(1) A Minister may move urgency. (2) Urgency must not be moved after a set time.");
  assert.equal(grants(claim(`A Minister may move urgency at any time [${LABEL}].`), [unit]), false);
  const grant = ban("(1) A Minister may move urgency.", PERMIT_LABEL);
  const limit = ban("Urgency must not be moved after a set time.", LABEL);
  const line = `A Minister may move urgency at any time [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, limit]), false);
});

test("known gap: a cited grant excuses an unless ban on the same act", () => {
  const unit = ban("(1) A member may refer to a synthetic matter. (2) A member must not refer to a synthetic matter unless the Speaker agrees.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter [${LABEL}].`), [unit]), false);
  const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
  const unless = ban("A member must not refer to a synthetic matter unless the Speaker agrees.", LABEL);
  const line = `A member may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, unless]), false);
  const without = ban("A member must not refer to a synthetic matter without leave of the House.", LABEL);
  assert.equal(grants(claim(line), [grant, without]), false);
  const excepted = ban("A member must not refer to a synthetic matter except with leave.", LABEL);
  assert.equal(grants(claim(line), [grant, excepted]), false);
});

const EXTRA_BANS: Array<[string, string]> = [
  ["no member may", "No member may refer to a synthetic matter awaiting decision."],
  ["no member shall", "No member shall refer to a synthetic matter awaiting decision."],
  ["may never", "A member may never refer to a synthetic matter awaiting decision."],
  ["must never", "A member must never refer to a synthetic matter awaiting decision."],
  ["shall never", "A member shall never refer to a synthetic matter awaiting decision."],
  ["is prohibited from", "A member is prohibited from referring to a synthetic matter awaiting decision."],
  ["are prohibited from", "Members are prohibited from referring to a synthetic matter awaiting decision."],
  ["is not entitled to", "A member is not entitled to refer to a synthetic matter awaiting decision."],
  ["are not entitled to", "Members are not entitled to refer to a synthetic matter awaiting decision."],
  ["is not to", "A member is not to refer to a synthetic matter awaiting decision."],
  ["are not to", "Members are not to refer to a synthetic matter awaiting decision."],
];
for (const [name, body] of EXTRA_BANS) {
  test(`a positive permission over ${name} is flagged`, () => {
    assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`), [ban(body)]), true, name);
  });
}

test("a comma phrase after may does not hide the act", () => {
  const line = `Yes. A member may, with leave, refer to a synthetic matter awaiting decision [${LABEL}].`;
  assert.equal(grants(claim(line), [ban(provision("must not"))]), true);
});

test("a bracket after may does not hide the act", () => {
  const line = `Yes. A member may [${LABEL}] refer to a synthetic matter awaiting decision.`;
  assert.equal(grants(claim(line), [ban(provision("must not"))]), true);
});

test("a shorter label is not cited inside a longer one", () => {
  const shorter = ban(provision("must not"), "SO 5");
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [SO 5A].`), [shorter]), false);
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [SO 5].`), [shorter]), true);
  const longer = ban(provision("must not"), "SO 5A");
  const grant = ban("A member may refer to a synthetic matter awaiting decision.", "SO 5");
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [SO 5A].`), [longer, grant]), true);
});

test("a bare number is not cited inside a longer number", () => {
  const exact = ban(provision("must not"), "84/2");
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [184/2].`), [exact]), false);
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [84/2].`), [exact]), true);
  const inner = ban(provision("must not"), "4/2");
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [84/2].`), [inner]), false);
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [184/2].`), [inner]), false);
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [4/2].`), [inner]), true);
});

test("a modal inside whether is not a permission", () => {
  const unit = ban(provision("must not"));
  assert.equal(grants(claim(`It is unclear whether a member may refer to a synthetic matter awaiting decision [${LABEL}].`), [unit]), false);
  assert.equal(grants(claim(`The question is whether the Chair can refer to a synthetic matter awaiting decision [${LABEL}].`), [unit]), false);
});

test("a modal inside a negated report is not a permission", () => {
  const unit = ban(provision("must not"));
  const line = `The provisions do not establish that a member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  assert.equal(grants(claim(line), [unit]), false);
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

test("a permission that repeats if over a ban is withheld", async () => {
  const line = `A member may refer to a synthetic matter if the Chair agrees [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "A member must not refer to a synthetic matter if the Chair agrees.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertWithheld(result, "if");
});

test("a flipped unless is withheld", async () => {
  const line = `A member may refer to a synthetic matter unless the Chair agrees [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "A member must not refer to a synthetic matter unless the Chair agrees.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertWithheld(result, "unless");
});

test("known gap: a cited grant excuses every ban on the act on the route, including a timing limit", async () => {
  const line = `A Minister may move urgency at any time [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "(1) A Minister may move urgency. (2) Urgency must not be moved after a set time.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, line, "timing");
});

test("known gap: a cited grant excuses an unless ban on the route", async () => {
  const line = `A member may refer to a synthetic matter [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "(1) A member may refer to a synthetic matter. (2) A member must not refer to a synthetic matter unless the Speaker agrees.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, line, "unless");
});

test("known gap: a different person in the condition is served", async () => {
  const line = `A member may refer to a synthetic matter if the Clerk agrees [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "A member must not refer to a synthetic matter unless the Speaker agrees.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, line, "clerk");
});

test("a modal inside whether is served unchanged", async () => {
  const line = `It is unclear whether a member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, provision("must not"))],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, line, "whether");
});

test("a modal inside a negated report is served unchanged", async () => {
  const line = `The provisions do not establish that a member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, provision("must not"))],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, line, "report");
});
