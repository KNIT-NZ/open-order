// A permission claim over a provision that only prohibits that act is withheld.
// Synthetic units and labels only. Search and models are not called.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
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

function punctuated(size: number): { answer: string; units: Unit[] } {
  const units: Unit[] = [];
  let block = "";
  for (let index = 0; index < 40; index += 1) {
    const label = `SO ${800 + index}`;
    units.push(ban(`A member must not interrupt a synthetic speaker in note ${index}.`, label));
    block += `The note records a neutral observation about procedure [${label}]. `;
  }
  units.push(ban(provision("must not"), LABEL));
  const tail = `A member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  const answer = block.repeat(Math.ceil(size / block.length)) + tail;
  return { answer, units };
}

/**
 * Characters walked by indexOf, lastIndexOf, slice and substring during run.
 * It counts only those four. It does not count charCodeAt, indexing, startsWith or regex.
 * A scan that restarts, or slices the same text inside a loop, charges a quadratic total.
 * A single pass stays within a linear ceiling.
 * The counter patches String.prototype, so these tests must run sequentially.
 */
function scanSteps(run: () => void): number {
  const proto = String.prototype;
  const indexOf = proto.indexOf;
  const lastIndexOf = proto.lastIndexOf;
  const slice = proto.slice;
  const substring = proto.substring;
  let steps = 0;
  const charge = (count: number) => {
    steps += Math.max(0, count);
  };
  proto.indexOf = function (this: string, search: string, from?: number): number {
    const start = from ?? 0;
    const found = indexOf.call(this, search, start);
    charge(found < 0 ? this.length - start : found - start);
    return found;
  } as typeof proto.indexOf;
  proto.lastIndexOf = function (this: string, search: string, from?: number): number {
    const end = from ?? this.length - 1;
    const found = lastIndexOf.call(this, search, end);
    charge(found < 0 ? end + 1 : end - found);
    return found;
  } as typeof proto.lastIndexOf;
  proto.slice = function (this: string, start?: number, end?: number): string {
    const piece = slice.call(this, start, end);
    charge(piece.length);
    return piece;
  } as typeof proto.slice;
  proto.substring = function (this: string, start: number, end?: number): string {
    const piece = substring.call(this, start, end);
    charge(piece.length);
    return piece;
  } as typeof proto.substring;
  try {
    run();
    return steps;
  } finally {
    proto.indexOf = indexOf;
    proto.lastIndexOf = lastIndexOf;
    proto.slice = slice;
    proto.substring = substring;
  }
}

function assertLinear(label: string, length: number, steps: number): void {
  const ceiling = length * 48 + 8_000;
  assert.ok(steps <= ceiling, `${label}: ${steps} steps on ${length} characters exceeds ${ceiling}`);
}

const SCALE_SIZES = [16_000, 64_000, 256_000] as const;

function scaleShape(label: string, build: (size: number) => { answer: string; units: Unit[] }, expected: boolean): void {
  for (const size of SCALE_SIZES) {
    const sample = build(size);
    assert.ok(sample.answer.length >= size, `${label} ${size}`);
    assert.equal(grants(sample.answer, sample.units), expected, `${label} ${size}`);
    const steps = scanSteps(() => {
      answerGrantsProhibitedAct!(sample.answer, sample.units);
    });
    assertLinear(`${label} ${size}`, sample.answer.length, steps);
  }
}

function sizedClaim(size: number, head: string, piece: string, tail: string): string {
  return claim(head + piece.repeat(Math.ceil(size / piece.length)) + tail);
}

test("a long answer is read through to its last sentence", { timeout: 60_000 }, () => {
  assert.equal(typeof answerGrantsProhibitedAct, "function");
  for (const size of SCALE_SIZES) {
    const sample = punctuated(size);
    assert.ok(sample.answer.length >= size, String(size));
    assert.ok(sample.answer.split(".").length > 100, String(size));
    assert.equal(answerGrantsProhibitedAct!(sample.answer, sample.units), true, String(size));
    assert.equal(answerGrantsProhibitedAct!(sample.answer, sample.units.slice(0, 40)), false, String(size));
    const steps = scanSteps(() => {
      answerGrantsProhibitedAct!(sample.answer, sample.units);
    });
    assertLinear(`punctuated ${size}`, sample.answer.length, steps);
  }
});

test("a sentence with no stop scales", { timeout: 60_000 }, () => {
  const banUnit = [ban("A member must not refer to a synthetic matter unless the Speaker agrees.")];
  scaleShape("inReportOrWhether", (size) => ({
    answer: sizedClaim(size, "", "is permitted to ", `refer to a synthetic matter [${LABEL}]`),
    units: [ban(provision("must not"))],
  }), true);
  scaleShape("polarityAct", (size) => ({
    answer: sizedClaim(size, "A member may", ", then", ` refer to a synthetic matter [${LABEL}]`),
    units: [ban(provision("must not"))],
  }), true);
  scaleShape("claimCarriesException", (size) => ({
    answer: sizedClaim(size, "A member may refer ", "if then ", `[${LABEL}]`),
    units: banUnit,
  }), true);
});

test("a long run of repeated may in one sentence scales", { timeout: 60_000 }, () => {
  scaleShape("repeated may", (size) => ({
    answer: sizedClaim(size, "", "may ", `refer to a synthetic matter [${LABEL}]`),
    units: [ban(provision("must not"))],
  }), true);
});

test("a lettered list under one ban stays within a linear bound", { timeout: 60_000 }, () => {
  const piece = "(a) during oral questions: (b) during a sitting except by leave of the committee: ";
  for (const size of SCALE_SIZES) {
    const body = `A select committee must not meet- ${piece.repeat(Math.ceil(size / piece.length))}`;
    const units = [ban(body)];
    const answer = claim(`A select committee may meet during a sitting of the House [${LABEL}].`);
    assert.equal(grants(answer, units), true, String(size));
    const steps = scanSteps(() => {
      answerGrantsProhibitedAct!(answer, units);
    });
    assertLinear(`lettered list ${size}`, body.length + answer.length, steps);
  }
});

test("repeated permissions and prohibitions stay within a linear bound", { timeout: 180_000 }, () => {
  for (const size of SCALE_SIZES) {
    const body = "may speak ".repeat(size) + "must not refer ".repeat(size);
    const units = [ban(body)];
    const answer = claim(`A member may speak [${LABEL}].`);
    assert.equal(grants(answer, units), false, String(size));
    const steps = scanSteps(() => {
      answerGrantsProhibitedAct!(answer, units);
    });
    assertLinear(`repeated marks ${size}`, body.length + answer.length, steps);
  }
});

test("a negator clause, a bracket skip and an exception scan stay within a linear bound", { timeout: 60_000 }, () => {
  const repeat = (size: number, piece: string) => piece.repeat(Math.ceil(size / piece.length));
  scaleShape("negator clause", (size) => ({
    answer: sizedClaim(size, "no ", repeat(size, "may "), `refer [${LABEL}]`),
    units: [ban("No member may refer to a synthetic matter.")],
  }), false);
  scaleShape("bracket skip", (size) => ({
    answer: sizedClaim(size, "", repeat(size, "may ["), ` [${LABEL}]`),
    units: [ban(provision("must not"))],
  }), false);
  scaleShape("exception scan", (size) => ({
    answer: sizedClaim(size, "", repeat(size, "may refer "), `if the Speaker agrees [${LABEL}].`),
    units: [ban("A member must not refer to a synthetic matter unless the Speaker agrees.")],
  }), false);
  scaleShape("bare leave", (size) => ({
    answer: sizedClaim(size, "A member may refer to a synthetic matter ", repeat(size, "note "), `with leave [${LABEL}] [${PERMIT_LABEL}].`),
    units: [
      ban("A member may refer to a synthetic matter.", PERMIT_LABEL),
      ban("A member must not refer to a synthetic matter without leave.", LABEL),
    ],
  }), false);
  scaleShape("conditional ban", (size) => ({
    answer: sizedClaim(size, "A member may interrupt a speaker ", repeat(size, "if the sitting continues "), `[${LABEL}] [${PERMIT_LABEL}].`),
    units: [
      ban("A member may interrupt a speaker.", PERMIT_LABEL),
      ban("If the House is in committee, no member may interrupt a speaker.", LABEL),
    ],
  }), true);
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

// A grant no longer excuses an exception arm. A timing or scope ban stays excused unless the claim
// states unlimited time. "may refer" is withheld against "must not refer unless the Speaker agrees"
// when a grant of refer is also cited.
test("a cited grant does not excuse a timing ban when the claim says at any time", () => {
  const unit = ban("(1) A Minister may move urgency. (2) Urgency must not be moved after a set time.");
  assert.equal(grants(claim(`A Minister may move urgency at any time [${LABEL}].`), [unit]), true);
  const grant = ban("(1) A Minister may move urgency.", PERMIT_LABEL);
  const limit = ban("Urgency must not be moved after a set time.", LABEL);
  const line = `A Minister may move urgency at any time [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, limit]), true);
});

test("a cited grant does not excuse an unless, without, or except ban", () => {
  const unit = ban("(1) A member may refer to a synthetic matter. (2) A member must not refer to a synthetic matter unless the Speaker agrees.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter [${LABEL}].`), [unit]), true);
  const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
  const unless = ban("A member must not refer to a synthetic matter unless the Speaker agrees.", LABEL);
  const line = `A member may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, unless]), true);
  const without = ban("A member must not refer to a synthetic matter without leave of the House.", LABEL);
  assert.equal(grants(claim(line), [grant, without]), true);
  const excepted = ban("A member must not refer to a synthetic matter except with leave.", LABEL);
  assert.equal(grants(claim(line), [grant, excepted]), true);
});

test("a plain restatement of a grant stays served against a timing limit", () => {
  const together = ban("(1) A Minister may move, without notice, a motion to accord urgency. (2) The motion must not be moved after a set time.");
  const line = `A Minister may move, without notice, a motion to accord urgency [${LABEL}].`;
  assert.equal(grants(claim(line), [together]), false);
  const grant = ban("A Minister may move, without notice, a motion to accord urgency.", PERMIT_LABEL);
  const limit = ban("The motion must not be moved after a set time.", LABEL);
  const both = `A Minister may move, without notice, a motion to accord urgency [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(both), [grant, limit]), false);
});

test("a cited grant still excuses a plain ban when the claim says at any time", () => {
  const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
  const plain = ban("A member must not refer to a synthetic matter.", LABEL);
  const line = `A member may refer to a synthetic matter at any time [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, plain]), false);
});

test("a claim that carries the exception stays served beside a cited grant", () => {
  const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
  const unless = ban("A member must not refer to a synthetic matter unless the Speaker agrees.", LABEL);
  const line = `A member may refer to a synthetic matter if the Speaker agrees [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, unless]), false);
  assert.equal(grants(claim(`A member may refer to a synthetic matter at any time if the Speaker agrees [${LABEL}].`), [unless]), false);
});

for (const word of TRIGGER_SCOPE) {
  test(`a cited grant still excuses a ban limited only by ${word}`, () => {
    const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
    const limit = ban(`A member must not refer to a synthetic matter ${word} the sitting ends.`, LABEL);
    const line = `A member may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(line), [grant, limit]), false, word);
  });
  test(`unlimited time keeps a ban limited only by ${word}`, () => {
    const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
    const limit = ban(`A member must not refer to a synthetic matter ${word} the sitting ends.`, LABEL);
    const line = `A member may refer to a synthetic matter at any time [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(line), [grant, limit]), true, word);
  });
}

for (const marker of ["any time", "whenever", "always", "without restriction", "without limit"]) {
  test(`a claim that says ${marker} keeps a timing ban`, () => {
    const unit = ban("(1) A Minister may move urgency. (2) Urgency must not be moved after a set time.");
    assert.equal(grants(claim(`A Minister may move urgency ${marker} [${LABEL}].`), [unit]), true, marker);
  });
}

for (const [name, body] of [
  ["subject to", "A member must not refer to a synthetic matter subject to the leave of the Chair."],
  ["only with", "A member must not refer to a synthetic matter only with the leave of the Chair."],
] as const) {
  test(`a cited grant does not excuse a ban with ${name}`, () => {
    const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
    const limit = ban(body, LABEL);
    const line = `A member may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(line), [grant, limit]), true, name);
  });
}

test("a member other than a minister must not is excused by a cited grant", () => {
  const grant = ban("A Minister may refer to a synthetic matter.", PERMIT_LABEL);
  const excluded = ban("A member other than a Minister must not refer to a synthetic matter.", LABEL);
  const line = `A Minister may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, excluded]), false);
});

test("no member other than the speaker may is still a permission", () => {
  const unit = ban("No member other than the Speaker may refer to a synthetic matter awaiting decision.");
  assert.equal(grants(claim(`A member may refer to a synthetic matter awaiting decision [${LABEL}].`), [unit]), false);
});

const SO57 = [
  "(1) A Minister may move, without notice, a motion to accord urgency to certain business.",
  "(2) A motion for urgency may not be moved until after the completion of general business.",
].join("\n\n");

test("standing order urgency: the grant is served and unlimited time is withheld", () => {
  const unit = ban(SO57, "SO 57");
  const restatement = "A Minister may move, without notice, a motion to accord urgency to certain business [SO 57].";
  assert.equal(grants(claim(restatement), [unit]), false);
  const afterBusiness = "A Minister may move urgency after general business is completed [SO 57].";
  assert.equal(grants(claim(afterBusiness), [unit]), false);
  assert.equal(grants(claim("A Minister may move urgency at any time [SO 57]."), [unit]), true);
});

test("a joining word before no member may does not hide the prohibition", () => {
  const unit = ban("And no member may refer to a synthetic matter awaiting decision.");
  assert.equal(grants(claim(`Yes. A member may refer to a synthetic matter awaiting decision [${LABEL}].`), [unit]), true);
});

test("a negated report without that is still a permission", () => {
  const unit = ban(provision("must not"));
  const line = `The provisions do not establish a member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  assert.equal(grants(claim(line), [unit]), true);
});

test("a semicolon ends the act read before a later comma", () => {
  const unit = ban(provision("must not"));
  const line = `Yes. A member may, with leave;the Chair, refer to a synthetic matter awaiting decision [${LABEL}].`;
  assert.equal(grants(claim(line), [unit]), false);
});

test("an if arm ends at the comma", () => {
  const unit = ban("A member must not refer to a synthetic matter unless the Chair agrees.");
  const line = `A member may refer if the House sits, and the Chair agrees [${LABEL}].`;
  assert.equal(grants(claim(line), [unit]), true);
});

test("a bare without-leave arm is met by leave stated on the same act", () => {
  const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
  const bare = ban("A member must not refer to a synthetic matter without leave.", LABEL);
  const line = `A member may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, bare]), true);
  const statesBan = `A member may refer to a synthetic matter without leave [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(statesBan), [grant, bare]), true);
  const withLeave = `A member may refer to a synthetic matter with the leave of the House [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(withLeave), [grant, bare]), false);
  const byLeave = `A member may refer to a synthetic matter by leave [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(byLeave), [grant, bare]), false);
  const onlyWith = `A member may refer to a synthetic matter only with leave [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(onlyWith), [grant, bare]), false);
  const stated = ban("A member must not refer to a synthetic matter without leave of the House.", LABEL);
  const carried = `A member may refer to a synthetic matter with leave of the House [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(carried), [grant, stated]), false);
  const droppedHouse = `A member may refer to a synthetic matter by leave [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(droppedHouse), [grant, stated]), true);
  const emptyUnless = ban("A member must not refer to a synthetic matter unless.", LABEL);
  assert.equal(grants(claim(`A member may refer to a synthetic matter if the Chair agrees [${LABEL}] [${PERMIT_LABEL}].`), [grant, emptyUnless]), true);
});

async function loadMutant(name: string, from: string, to: string): Promise<typeof import("../lib/ai/act-actor")> {
  const sourcePath = path.join(process.cwd(), "lib/ai/act-actor.ts");
  const source = fs.readFileSync(sourcePath, "utf8");
  assert.equal(source.includes(from), true, name);
  const mechanisms = pathToFileURL(path.join(process.cwd(), "lib/procedural-mechanisms.js")).href;
  const rewritten = source.replace(from, to).replace(
    'from "../procedural-mechanisms.js"',
    `from ${JSON.stringify(mechanisms)}`,
  );
  const file = path.join(os.tmpdir(), `act-actor-mutant-${name}-${process.pid}.ts`);
  fs.writeFileSync(file, rewritten);
  try {
    return await import(pathToFileURL(file).href);
  } finally {
    fs.unlinkSync(file);
  }
}

async function withheldByMutant(name: string, from: string, to: string, answer: string, units: Unit[]): Promise<boolean> {
  const loaded = await loadMutant(name, from, to);
  return loaded.answerGrantsProhibitedAct(answer, units);
}

const shapeLeave = (actActor as {
  shapeProhibitionLeaveLead?: (answer: string, question: string, units: Unit[]) => string;
}).shapeProhibitionLeaveLead;

const LEAVE_BAN = "The Speaker must not suspend a sitting of the House without leave.";
const EXPLAIN = "Explain the rule on suspending a sitting.";
const YES_NO = "Can the Speaker suspend a sitting of the House?";

test("a bare yes over a leave exception is dropped for an explanation and qualified for a yes or no", async () => {
  assert.equal(typeof shapeLeave, "function");
  const unit = ban(LEAVE_BAN, "SO 901");
  const withLeave = "Bottom line:\nYes, the Speaker may suspend a sitting of the House with leave [SO 901].";
  const onlyLeave = "Bottom line:\nYes, the Speaker may suspend a sitting of the House only with leave [SO 901].";
  assert.equal(shapeLeave!(withLeave, EXPLAIN, [unit]), "Bottom line:\nThe Speaker may suspend a sitting of the House with leave [SO 901].");
  assert.equal(shapeLeave!(onlyLeave, EXPLAIN, [unit]), "Bottom line:\nThe Speaker may suspend a sitting of the House only with leave [SO 901].");
  assert.equal(shapeLeave!(withLeave, YES_NO, [unit]), "Bottom line:\nWith leave: the Speaker may suspend a sitting of the House with leave [SO 901].");
  assert.equal(shapeLeave!(onlyLeave, YES_NO, [unit]), "Bottom line:\nOnly with leave: the Speaker may suspend a sitting of the House only with leave [SO 901].");
  assert.equal(shapeLeave!(withLeave, YES_NO, [unit]).includes("only"), false);
  const noQualifier = "Bottom line:\nYes, the Speaker may suspend a sitting of the House [SO 901].";
  assert.equal(shapeLeave!(noQualifier, YES_NO, [unit]), "Bottom line:\nThe Speaker may suspend a sitting of the House [SO 901].");
  for (const shaped of [shapeLeave!(withLeave, EXPLAIN, [unit]), shapeLeave!(onlyLeave, YES_NO, [unit])]) {
    assert.equal(answerGrantsProhibitedAct!(shaped, [unit]), false);
  }
  const gerund = ban("The Speaker is prohibited from suspending a sitting of the House without leave.", "SO 901");
  assert.equal(shapeLeave!(withLeave, EXPLAIN, [gerund]), "Bottom line:\nThe Speaker may suspend a sitting of the House with leave [SO 901].");
  const exceptLeave = ban("The Speaker may not suspend a sitting of the House except with leave.", "SO 901");
  assert.equal(shapeLeave!(onlyLeave, EXPLAIN, [exceptLeave]), "Bottom line:\nThe Speaker may suspend a sitting of the House only with leave [SO 901].");
  const grant = ban("The Speaker may suspend a sitting of the House.", "SO 901");
  assert.equal(shapeLeave!(withLeave, EXPLAIN, [grant]), withLeave);
  const mutant = await loadMutant(
    "yes-lead",
    "if (lead === 0) return answer;",
    "if (lead === 0 || lead >= 0) return answer;",
  );
  assert.equal(mutant.shapeProhibitionLeaveLead(withLeave, EXPLAIN, [unit]), withLeave);
  assert.equal(mutant.shapeProhibitionLeaveLead(onlyLeave, YES_NO, [unit]), onlyLeave);
});

test("a rewritten bottom line starts with an uppercase letter", async () => {
  const unit = ban(LEAVE_BAN, "SO 901");
  const withLeave = "Bottom line:\nYes, the Speaker may suspend a sitting of the House with leave [SO 901].";
  const onlyLeave = "Bottom line:\nYes, the Speaker may suspend a sitting of the House only with leave [SO 901].";
  const withRest = "the Speaker may suspend a sitting of the House with leave [SO 901].";
  const onlyRest = "the Speaker may suspend a sitting of the House only with leave [SO 901].";
  const none = "Bottom line:\nYes, the text does not establish that the Speaker may suspend a sitting [SO 901].";
  assert.equal(shapeLeave!(withLeave, EXPLAIN, [unit]), "Bottom line:\nT" + withRest.slice(1));
  assert.equal(shapeLeave!(onlyLeave, EXPLAIN, [unit]), "Bottom line:\nT" + onlyRest.slice(1));
  assert.equal(shapeLeave!(withLeave, YES_NO, [unit]), "Bottom line:\nWith leave: " + withRest);
  assert.equal(shapeLeave!(onlyLeave, YES_NO, [unit]), "Bottom line:\nOnly with leave: " + onlyRest);
  assert.equal(shapeLeave!(none, YES_NO, [unit]), "Bottom line:\nThe text does not establish that the Speaker may suspend a sitting [SO 901].");
  const mutant = await loadMutant(
    "lead-case",
    "return line[0].toUpperCase() + line.slice(1);",
    "return line;",
  );
  assert.equal(mutant.shapeProhibitionLeaveLead(withLeave, EXPLAIN, [unit]), "Bottom line:\n" + withRest);
  assert.equal(mutant.shapeProhibitionLeaveLead(onlyLeave, EXPLAIN, [unit]), "Bottom line:\n" + onlyRest);
  assert.equal(mutant.shapeProhibitionLeaveLead(withLeave, YES_NO, [unit]), "Bottom line:\nwith leave: " + withRest);
  assert.equal(mutant.shapeProhibitionLeaveLead(onlyLeave, YES_NO, [unit]), "Bottom line:\nonly with leave: " + onlyRest);
  assert.equal(mutant.shapeProhibitionLeaveLead(none, YES_NO, [unit]), "Bottom line:\nthe text does not establish that the Speaker may suspend a sitting [SO 901].");
});

test("except before leave does not state the leave", async () => {
  const unit = ban(sourceSection("so-193"), "SO 193");
  const reversed = "except by leave of the committee, a select committee may meet on a Friday in a week in which there has been a sitting of the House [SO 193].";
  assert.equal(grants(claim(reversed), [unit]), true);
  const stated = "a select committee may meet on a Friday in a week in which there has been a sitting of the House by leave of the committee [SO 193].";
  assert.equal(grants(claim(stated), [unit]), false);
  const mutant = await withheldByMutant(
    "except",
    '["not", "no", "never", "nor", "neither", "without", "except", "excepting", "save", "unless"]',
    '["not", "no", "never", "nor", "neither", "without", "excepting", "save", "unless"]',
    claim(reversed),
    [unit],
  );
  assert.equal(mutant, false);
});

test("excepting, save and unless do not state leave", async () => {
  const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
  const bare = ban("A member must not refer to a synthetic matter without leave.", LABEL);
  const full = '["not", "no", "never", "nor", "neither", "without", "except", "excepting", "save", "unless"]';
  const forms: Array<[string, string, string]> = [
    ["excepting", "excepting by leave", '["not", "no", "never", "nor", "neither", "without", "except", "save", "unless"]'],
    ["save", "save by leave", '["not", "no", "never", "nor", "neither", "without", "except", "excepting", "unless"]'],
    ["unless", "unless by leave", '["not", "no", "never", "nor", "neither", "without", "except", "excepting", "save"]'],
  ];
  const stated = `A member may refer to a synthetic matter except that by leave [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(stated), [grant, bare]), true, "except that");
  assert.equal(grants(claim(`A member may refer to a synthetic matter except that by leave of the Speaker [${LABEL}] [${PERMIT_LABEL}].`), [grant, bare]), true, "except that speaker");
  for (const [name, phrase, without] of forms) {
    const sentence = `A member may refer to a synthetic matter ${phrase} [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(sentence), [grant, bare]), true, name);
    const speaker = `A member may refer to a synthetic matter ${phrase} of the Speaker [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(speaker), [grant, bare]), true, name + " speaker");
    const mutant = await withheldByMutant(name, full, without, claim(sentence), [grant, bare]);
    assert.equal(mutant, false, name);
  }
  const speaker = `A member may refer to a synthetic matter unless by leave of the Speaker [${LABEL}] [${PERMIT_LABEL}].`;
  const speakerMutant = await withheldByMutant(
    "unless-speaker",
    full,
    '["not", "no", "never", "nor", "neither", "without", "except", "excepting", "save"]',
    claim(speaker),
    [grant, bare],
  );
  assert.equal(speakerMutant, true);
  assert.equal(grants(claim(`A member may refer to a synthetic matter by leave [${LABEL}] [${PERMIT_LABEL}].`), [grant, bare]), false);
});

test("bare leave is not leave of another actor", async () => {
  const unit = ban("A member must not refer to matters without leave. A member may refer to published reports.", "SO 99");
  const speaker = "A member may refer to matters awaiting judicial decision with the leave of the Speaker [SO 99].";
  assert.equal(grants(claim(speaker), [unit]), true);
  const house = "A member may refer to matters awaiting judicial decision with the leave of the House [SO 99].";
  assert.equal(grants(claim(house), [unit]), false);
  const mutant = await withheldByMutant(
    "actor",
    "&& !nonHouseActorFollows(claim, found + form.length, to)",
    "",
    claim(speaker),
    [unit],
  );
  assert.equal(mutant, false);
});

test("leave stated before the permission meets a bare without-leave arm", () => {
  const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
  const bare = ban("A member must not refer to a synthetic matter without leave.", LABEL);
  const fronted = `With leave, a member may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(fronted), [grant, bare]), false);
  const laterAct = `With leave, the Chair may speak and a member may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(laterAct), [grant, bare]), true);
});

test("a leave phrase on a different act does not meet a bare without-leave arm", () => {
  const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
  const bare = ban("A member must not refer to a synthetic matter without leave.", LABEL);
  const later = `A member may refer to a synthetic matter and the Chair may speak with leave [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(later), [grant, bare]), true);
  const earlier = `The Chair may speak with leave and a member may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(earlier), [grant, bare]), true);
});

test("a negated leave does not meet a bare without-leave arm", () => {
  const grant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
  const bare = ban("A member must not refer to a synthetic matter without leave.", LABEL);
  const notWith = `A member may refer to a synthetic matter not with leave [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(notWith), [grant, bare]), true);
  const notBy = `A member may refer to a synthetic matter not by leave [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(notBy), [grant, bare]), true);
  const neverWith = `A member may refer to a synthetic matter never with leave [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(neverWith), [grant, bare]), true);
  const notOnly = `A member may refer to a synthetic matter not only with leave [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(notOnly), [grant, bare]), true);
});

for (const [name, sentence] of [
  ["with leave", "The Speaker may suspend a sitting of the House with leave [SO 901]."],
  ["yes with leave", "Yes, the Speaker may suspend a sitting of the House with leave [SO 901]."],
  ["only with leave", "The Speaker may suspend a sitting of the House only with leave [SO 901]."],
  ["yes only with leave", "Yes, the Speaker may suspend a sitting of the House only with leave [SO 901]."],
] as const) {
  test(`a sitting suspended ${name} states the without-leave exception`, () => {
    const unit = ban("The Speaker must not suspend a sitting of the House without leave.", "SO 901");
    assert.equal(grants(claim(sentence), [unit]), false, name);
    const dropped = "The Speaker may suspend a sitting of the House [SO 901].";
    assert.equal(grants(claim(dropped), [unit]), true, name);
  });
}

test("a tabled paper with leave states a bare without-leave arm", () => {
  const bare = ban("A member must not table the paper without leave.", "SO 901");
  assert.equal(grants(claim("A member may table the paper with leave [SO 901]."), [bare]), false);
  assert.equal(grants(claim("A member may table the paper with the leave of the House [SO 901]."), [bare]), false);
  assert.equal(grants(claim("A member may table the paper without leave [SO 901]."), [bare]), true);
  assert.equal(grants(claim("A member may table the paper [SO 901]."), [bare]), true);
});

test("an unpunctuated negator subject is not read as a permission", () => {
  const exact = "The member may not return to the question and no other member may ask a question on that member's behalf.";
  assert.equal(grants(claim(`A member may ask a question on that member's behalf [${LABEL}].`), [ban(exact)]), true);
  const quoted = `The member may not return to the question and no other member may ask a question on that member's behalf [${LABEL}].`;
  assert.equal(grants(claim(quoted), [ban("No member may ask a question on that member's behalf.")]), false);
  const comma = "The member may not return to the question, and no other member may ask a question.";
  assert.equal(grants(claim(`A member may ask a question [${LABEL}].`), [ban(comma)]), true);
  const open = "No member may ask a question. The Chair may speak and another member may ask a question.";
  assert.equal(grants(claim(`A member may ask a question [${LABEL}].`), [ban(open)]), false);
  const longer = "No member may ask a question. The Chair may speak and no longer a member may ask a question.";
  assert.equal(grants(claim(`A member may ask a question [${LABEL}].`), [ban(longer)]), false);
  const direct = "No member may ask a question. The Chair may speak and no longer may ask a question.";
  assert.equal(grants(claim(`A member may ask a question [${LABEL}].`), [ban(direct)]), true);
  const laterThan = "No member may ask a question. The Chair may speak and no later than the vote a member may ask a question.";
  assert.equal(grants(claim(`A member may ask a question [${LABEL}].`), [ban(laterThan)]), false);
  const fewer = "No member may ask a question. The Chair may speak and no fewer than 5 members may ask a question.";
  assert.equal(grants(claim(`A member may ask a question [${LABEL}].`), [ban(fewer)]), false);
  const earlier = "No member may ask a question. The Chair may speak and no earlier than noon a member may ask a question.";
  assert.equal(grants(claim(`A member may ask a question [${LABEL}].`), [ban(earlier)]), false);
});

for (const [name, sentence] of [
  ["nobody", "The Chair may speak and nobody may ask a question."],
  ["no-one", "The Chair may speak and no-one may ask a question."],
  ["no one", "The Chair may speak and no one may ask a question."],
  ["never", "The Chair may speak and never may ask a question."],
] as const) {
  test(`a coordinator before ${name} does not grant the act`, () => {
    const unit = ban(`No member may ask a question. ${sentence}`);
    assert.equal(grants(claim(`A member may ask a question [${LABEL}].`), [unit]), true, name);
  });
}

for (const [name, sentence] of [
  ["no longer may", `The Chair may speak and no longer may ask a question [${LABEL}].`],
  ["no later may", `The Chair may speak and no later may ask a question [${LABEL}].`],
  ["no sooner may", `The Chair may speak and no sooner may ask a question [${LABEL}].`],
  ["no more may", `The Chair may speak and no more may ask a question [${LABEL}].`],
  ["no less may", `The Chair may speak and no less may ask a question [${LABEL}].`],
  ["nobody", `The Chair may speak and nobody may ask a question [${LABEL}].`],
  ["no-one", `The Chair may speak and no-one may ask a question [${LABEL}].`],
  ["no one", `The Chair may speak and no one may ask a question [${LABEL}].`],
  ["never", `The Chair may speak and never may ask a question [${LABEL}].`],
] as const) {
  test(`a claim that states the ban with ${name} is not a grant`, () => {
    assert.equal(grants(claim(sentence), [ban("No member may ask a question.")]), false, name);
  });
}

test("a subordinate word keeps a later modal from being negated", () => {
  const unit = ban("No member may ask a question. The Chair may speak and no member who objects may ask a question.");
  assert.equal(grants(claim(`A member may ask a question [${LABEL}].`), [unit]), false);
});

for (const [name, sentence] of [
  ["or no member", "The Chair may speak or no member may ask a question."],
  ["and neither", "The Chair may speak and neither may ask a question."],
  ["and nor", "The Chair may speak and nor may ask a question."],
  ["or no other member", "The Chair may speak or no other member may ask a question."],
] as const) {
  test(`a coordinator before ${name} does not grant the act`, () => {
    const unit = ban(`No member may ask a question. ${sentence}`);
    assert.equal(grants(claim(`A member may ask a question [${LABEL}].`), [unit]), true, name);
  });
}

for (const opener of ["if", "when", "where"]) {
  const titled = opener[0].toUpperCase() + opener.slice(1);
  const limit = `${titled} the House is in committee, no member may interrupt a speaker.`;
  test(`a cited grant does not excuse ${opener} a condition then no member may`, () => {
    const grant = ban("A member may interrupt a speaker.", PERMIT_LABEL);
    const line = `A member may interrupt a speaker [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(line), [grant, ban(limit)]), true, opener);
    const met = `A member may interrupt a speaker ${opener} the House is in committee [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(met), [grant, ban(limit)]), true, opener);
    const unless = `A member may interrupt a speaker unless the House is in committee [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(unless), [grant, ban(limit)]), false, opener);
  });
  test(`a claim that ${opener} the condition is not met lets the grant stand`, () => {
    const grant = ban("A member may interrupt a speaker.", PERMIT_LABEL);
    const line = `A member may interrupt a speaker ${opener} the House is not in committee [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(line), [grant, ban(limit)]), false, opener);
  });
}

for (const opener of ["if", "when", "where", "while"]) {
  test(`a fronted ${opener} before must not is a conditional ban`, () => {
    const grant = ban("A member may interrupt a speaker.", PERMIT_LABEL);
    const titled = opener[0].toUpperCase() + opener.slice(1);
    const withComma = ban(`${titled} the House is in committee, a member must not interrupt a speaker.`, LABEL);
    const bare = `A member may interrupt a speaker [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(bare), [grant, withComma]), true, opener);
    const withoutComma = ban(`${titled} the House is in committee a member must not interrupt a speaker.`, LABEL);
    assert.equal(grants(claim(bare), [grant, withoutComma]), true, `${opener} without comma`);
  });
}

for (const mark of ["may not", "shall not", "cannot", "can not"]) {
  test(`a fronted if before ${mark} is a conditional ban`, () => {
    const grant = ban("A member may interrupt a speaker.", PERMIT_LABEL);
    const limit = ban(`If the House is in committee, a member ${mark} interrupt a speaker.`, LABEL);
    const line = `A member may interrupt a speaker [${LABEL}] [${PERMIT_LABEL}].`;
    assert.equal(grants(claim(line), [grant, limit]), true, mark);
  });
}

test("an unless opener is an exception arm, not a fronted conditional", () => {
  const grant = ban("A member may interrupt a speaker.", PERMIT_LABEL);
  const limit = ban("Unless the House is in committee, no member may interrupt a speaker.", LABEL);
  const line = `A member may interrupt a speaker [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, limit]), true);
});

test("outside is not a fronted conditional opener", () => {
  const grant = ban("A member may interrupt a speaker.", PERMIT_LABEL);
  const limit = ban("Outside a sitting a member must not interrupt a speaker.", LABEL);
  const line = `A member may interrupt a speaker [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, limit]), false);
  const anytime = `A member may interrupt a speaker at any time [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(anytime), [grant, limit]), true);
});

test("a negated unless arm does not state that the condition is unmet", () => {
  const grant = ban("A member may interrupt a speaker.", PERMIT_LABEL);
  const limit = ban("If the House is in committee, no member may interrupt a speaker.", LABEL);
  const line = `A member may interrupt a speaker unless the House is not in committee [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, limit]), true);
});

test("a bare if so is not a fronted conditional", () => {
  const grant = ban("A member may interrupt a speaker.", PERMIT_LABEL);
  const limit = ban("If so, no member may interrupt a speaker.", LABEL);
  const line = `A member may interrupt a speaker [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, limit]), false);
  const mustNot = ban("If so, a member must not interrupt a speaker.", LABEL);
  assert.equal(grants(claim(line), [grant, mustNot]), false);
});

test("a negator later in the arm does not govern earlier condition words", () => {
  const grant = ban("A member may interrupt a speaker.", PERMIT_LABEL);
  const limit = ban("If the debate is underway, no member may interrupt a speaker.", LABEL);
  const line = `A member may interrupt a speaker if the debate is underway and not adjourned [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [grant, limit]), true);
});

test("a negator must govern every condition word", () => {
  const grant = ban("A member may interrupt a speaker.", PERMIT_LABEL);
  const limit = ban("If the debate is underway, no member may interrupt a speaker.", LABEL);
  const partial = `A member may interrupt a speaker if the debate is not adjourned [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(partial), [grant, limit]), true);
  const both = `A member may interrupt a speaker if the debate is not underway [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(both), [grant, limit]), false);
  const one = `A member may interrupt a speaker if the motion is not underway [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(one), [grant, limit]), true);
});

let sourcePack: { sections: Array<{ section_key?: string; content?: string }> } | null = null;

function sourceSection(key: string): string {
  if (!sourcePack) {
    const packPath = path.join(process.cwd(), "data/sources/standing-orders-2026-old-pack-sections.json");
    sourcePack = JSON.parse(fs.readFileSync(packPath, "utf8")) as { sections: Array<{ section_key?: string; content?: string }> };
  }
  const section = sourcePack.sections.find((item) => item.section_key === key);
  const content = section?.content;
  if (typeof content !== "string") throw new Error(key);
  return content;
}

test("standing order 196 withholds a meeting during oral questions", () => {
  const body = sourceSection("so-196");
  assert.match(body, /When meeting within the Wellington area, a select committee may not meet—/);
  assert.match(body, /\(a\) during oral questions:/);
  assert.match(body, /Despite paragraph \(1\)\(b\), the following committees may meet during a sitting of the House:/);
  const unit = ban(body, "SO 196");
  assert.equal(grants(claim("A select committee may meet during oral questions [SO 196]."), [unit]), true);
  assert.equal(grants(claim("A select committee may meet during a sitting of the House [SO 196]."), [unit]), true);
});

test("standing order 196 serves a listed committee sitting and a sitting by leave of the committee", () => {
  const unit = ban(sourceSection("so-196"), "SO 196");
  assert.equal(grants(claim("The Petitions Committee may meet during a sitting of the House [SO 196]."), [unit]), false);
  assert.equal(grants(claim("A select committee may meet during a sitting of the House by leave of the committee [SO 196]."), [unit]), false);
  assert.equal(grants(claim("The Agencies and Officers of Parliament Committee may meet during a sitting of the House [SO 196]."), [unit]), false);
  assert.equal(grants(claim("The Privileges Committee may meet during a sitting of the House [SO 196]."), [unit]), false);
  assert.equal(grants(claim("The Regulations Review Committee may meet during a sitting of the House [SO 196]."), [unit]), false);
  assert.equal(grants(claim("The Standing Orders Committee may meet during a sitting of the House [SO 196]."), [unit]), false);
  assert.equal(grants(claim("A select committee may meet during a sitting of the House [SO 196]."), [unit]), true);
  assert.equal(grants(claim("A select committee may meet during a sitting of the House by leave [SO 196]."), [unit]), true);
  assert.equal(grants(claim("A select committee may meet during oral questions by leave of the committee [SO 196]."), [unit]), true);
  assert.equal(grants(claim("The Petitions Committee may meet during oral questions [SO 196]."), [unit]), true);
  assert.equal(grants(claim("The Petitions Committee may meet [SO 196]."), [unit]), true);
  assert.equal(grants(claim("The Officers of Parliament Committee may meet during a sitting of the House [SO 196]."), [unit]), true);
  assert.equal(grants(claim("The Finance and Expenditure Committee may meet during a sitting of the House [SO 196]."), [unit]), true);
});

test("a withdrawal that states leave is served and one that drops leave is withheld", () => {
  const motion = ban(sourceSection("so-104"), "SO 104");
  const servedMotion = "after the Speaker has proposed the question on the motion, the motion may be withdrawn with leave [SO 104].";
  assert.equal(grants(claim(servedMotion), [motion]), false);
  const droppedMotion = "after the Speaker has proposed the question on the motion, the motion may be withdrawn [SO 104].";
  assert.equal(grants(claim(droppedMotion), [motion]), true);
  const amendment = ban(sourceSection("so-126"), "SO 126");
  const servedAmendment = "after the Speaker has proposed the question on an amendment, the amendment may be withdrawn with leave [SO 126].";
  assert.equal(grants(claim(servedAmendment), [amendment]), false);
  const droppedAmendment = "after the Speaker has proposed the question on an amendment, the amendment may be withdrawn [SO 126].";
  assert.equal(grants(claim(droppedAmendment), [amendment]), true);
});

test("standing order 90 restatement is not read as a grant of asking", () => {
  const body = sourceSection("so-90");
  const line = "(1) The Speaker may order any member whose conduct is highly disorderly to withdraw immediately from the House during the period (up to the remainder of that day’s sitting) that the Speaker decides, except that a member ordered to withdraw before or during oral questions may not return to the Chamber to ask or answer a question and no other member may ask a question on that member’s behalf [SO 90].";
  assert.equal(body.includes(line.slice(0, line.indexOf(" [SO 90]"))), true);
  assert.equal(grants(claim(line), [ban(body, "SO 90")]), false);
});

test("standing order 55 grant restatements stay served", () => {
  const body = sourceSection("so-55");
  const unit = ban(body, "SO 55");
  const speaker = "(4) The Speaker, on being informed under paragraph (3), may postpone the next sitting of the House and notify members accordingly [SO 55].";
  assert.equal(grants(claim(speaker), [unit]), false);
});

// The claim drops the necessity condition and the seven-day proviso on the same postponement.
test("an adjourned house postponement that drops the standing order 55 limits is withheld", () => {
  const unit = ban(sourceSection("so-55"), "SO 55");
  const line = "No, if the House is adjourned and an emergency has occurred, the Speaker may postpone the next sitting of the House [SO 55].";
  assert.equal(grants(claim(line), [unit]), true);
});

test("a full restatement of the emergency postponement stays served", () => {
  const body = sourceSection("so-55");
  const start = body.indexOf("(6) If the House is adjourned");
  const end = body.indexOf("The House sits at the time", start);
  const sentence = body.slice(start, end).trim();
  assert.ok(sentence.includes("provided that"));
  assert.ok(sentence.includes("seven days"));
  assert.equal(grants(claim(`${sentence} [SO 55].`), [ban(body, "SO 55")]), false);
});

test("a cited grant does not excuse a ban on matters awaiting adjudication", () => {
  const body = sourceSection("so-116");
  assert.match(body, /Matters awaiting or under adjudication in, or suppressed by an order of, any New Zealand court may not be referred to/);
  const grant = ban("A member may refer to a matter in any motion, debate, or question.", PERMIT_LABEL);
  const line = `A member may refer to a matter awaiting or under adjudication [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [ban(body, LABEL), grant]), true);
});

test("a claim whose object does not match the ban subject stays served", () => {
  const body = sourceSection("so-116");
  const grant = ban("A member may refer to a matter in any motion, debate, or question.", PERMIT_LABEL);
  const line = `A member may refer to the budget [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [ban(body, LABEL), grant]), false);
  const bare = `A member may refer to a matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(bare), [ban(body, LABEL), grant]), false);
});

test("a subject match never turns a withheld claim into a served one", () => {
  const matchingGrant = ban("A matter awaiting or under adjudication may be referred to in debate.", PERMIT_LABEL);
  const unlessBan = ban("A member must not refer to a synthetic matter unless the Chair agrees.", LABEL);
  const matchingClaim = `A member may refer to a matter awaiting or under adjudication [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(matchingClaim), [unlessBan, matchingGrant]), true);
  const plainBan = ban("A member must not refer to a synthetic matter unless the Chair agrees.", LABEL);
  const plainGrant = ban("A member may refer to a synthetic matter.", PERMIT_LABEL);
  const plainClaim = `A member may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(plainClaim), [plainBan, plainGrant]), true);
  const mismatchedBan = ban("Matters awaiting or under adjudication may not be referred to unless the Chair agrees.", LABEL);
  const mismatchedGrant = ban("A member may refer to a matter.", PERMIT_LABEL);
  const mismatchedClaim = `A member may refer to the budget [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(mismatchedClaim), [mismatchedBan, mismatchedGrant]), true);
  const unmatchedWithoutGrant = `A member may refer to the budget [${LABEL}].`;
  assert.equal(grants(claim(unmatchedWithoutGrant), [ban(sourceSection("so-116"), LABEL)]), true);
});

test("a claim that drops a provided that limit on the same act is withheld", () => {
  const unit = ban("The Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than seven days.");
  assert.equal(grants(claim(`The Speaker may postpone the next sitting [${LABEL}].`), [unit]), true);
  const carried = "The Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than seven days.";
  assert.equal(grants(claim(`${carried} [${LABEL}].`), [unit]), false);
});

test("a claim that drops a later ban worded without provided that is withheld", () => {
  const unit = ban("The Speaker may postpone the next sitting, but a sitting may not be postponed for more than seven days.");
  assert.equal(grants(claim(`The Speaker may postpone the next sitting [${LABEL}].`), [unit]), true);
  const carried = "The Speaker may postpone the next sitting, but a sitting may not be postponed for more than seven days.";
  assert.equal(grants(claim(`${carried} [${LABEL}].`), [unit]), false);
});

test("a claim that drops a necessity condition on the same act is withheld", () => {
  const unit = ban("If it is necessary for alternative arrangements to be made, the Speaker may postpone the next sitting.");
  assert.equal(grants(claim(`The Speaker may postpone the next sitting [${LABEL}].`), [unit]), true);
  const carried = "If it is necessary for alternative arrangements to be made, the Speaker may postpone the next sitting.";
  assert.equal(grants(claim(`${carried} [${LABEL}].`), [unit]), false);
});

test("a lettered list does not fold sibling items into the fronted condition", () => {
  const unit = ban("If the river is high (a) the clerk records the level and (b) the whip notifies members (c) the speaker may postpone the next sitting.");
  const faithful = `If the river is high, the speaker may postpone the next sitting [${LABEL}].`;
  assert.equal(grants(claim(faithful), [unit]), false);
  const dropped = `The speaker may postpone the next sitting [${LABEL}].`;
  assert.equal(grants(claim(dropped), [unit]), true);
});

test("standing order 178 restatements of the cross reference are served", () => {
  const unit = ban(sourceSection("so-178"), "SO 178");
  const cited = "Under Standing Order 178(1)(c), the Speaker may decide that the sitting is adjourned [SO 178].";
  assert.equal(grants(claim(cited), [unit]), false);
  const words = "Where a proceeding has been suspending temporarily in an emergency, the Speaker may decide that the sitting is adjourned [SO 178].";
  assert.equal(grants(claim(words), [unit]), false);
  const dropped = "The Speaker may decide that the sitting is adjourned [SO 178].";
  assert.equal(grants(claim(dropped), [unit]), true);
});

test("a noun form restatement that cites only the parent order is served", () => {
  const unit = ban(sourceSection("so-178"), "SO 178");
  const noun = "Where the temporary suspension of proceedings follows an emergency, the Speaker may decide that the sitting is adjourned [SO 178].";
  assert.equal(grants(claim(noun), [unit]), false);
  const dropped = "The Speaker may decide that the sitting is adjourned [SO 178].";
  assert.equal(grants(claim(dropped), [unit]), true);
});

test("a base verb matches the participle in the condition", () => {
  const unit = ban(sourceSection("so-178"), "SO 178");
  const line = "Where proceedings temporarily suspend in an emergency, the Speaker may decide that the sitting is adjourned [SO 178].";
  assert.equal(grants(claim(line), [unit]), false);
});

test("a noun phrase spread over two paragraphs still carries the condition", () => {
  const unit = ban(sourceSection("so-178"), "SO 178");
  const answer = [
    "Bottom line:",
    "The temporary suspension follows an emergency [SO 178].",
    "",
    "Under Standing Order 178(3), committee proceedings lead the Speaker to decide that the sitting is adjourned, and the Speaker may decide that [SO 178].",
  ].join("\n");
  assert.equal(grants(answer, [unit]), false);
});

test("a three letter stem does not carry a longer condition word", () => {
  const unit = ban("If the section stands, the speaker may postpone the next sitting.");
  assert.equal(grants(claim(`If the sec remains, the speaker may postpone the next sitting [${LABEL}].`), [unit]), true);
});

test("a cross reference marker is not a list cut", () => {
  const unit = ban("If alpha beta under paragraph (1)(c) for a gamma delta emergency, (a) the clerk notes the fact and (b) the whip calls members (c) the speaker may postpone the next sitting.");
  const line = `If there is a gamma delta emergency, the speaker may postpone the next sitting [${LABEL}].`;
  assert.equal(grants(claim(line), [unit]), false);
});

test("a mismatched object stays served", () => {
  const grant = ban("A member may refer to a matter.", PERMIT_LABEL);
  const actor = ban("A member awaiting adjudication may not be referred to.");
  const actorClaim = `A member may refer to a member awaiting adjudication [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(actorClaim), [actor, grant]), false);
  const bareSubject = ban("The motion must not be moved after a set time.");
  const bareSubjectClaim = `A minister may move a motion [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(bareSubjectClaim), [bareSubject, ban("A minister may move a motion.", PERMIT_LABEL)]), false);
  const named = ban("Matters awaiting adjudication may not be referred to.");
  const bareObject = `A member may refer to a matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(bareObject), [named, grant]), false);
  const otherHead = `A member may refer to the budget [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(otherHead), [named, grant]), false);
  const missingLead = `A member may refer to a matter of adjudication [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(missingLead), [named, grant]), false);
});

test("a claim object with the same modifiers and a different head stays served", () => {
  const named = ban("Matters awaiting adjudication may not be referred to.");
  const grant = ban("A member may refer to a matter.", PERMIT_LABEL);
  const otherHead = `A member may refer to a budget awaiting adjudication [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(otherHead), [named, grant]), false);
});

test("a short prefix does not carry department, treatment, apartment or consideration", () => {
  const pairs: Array<[string, string]> = [
    ["department", "deposit"],
    ["treatment", "treaty"],
    ["apartment", "apathy"],
    ["consideration", "consent"],
  ];
  for (const [condition, other] of pairs) {
    const unit = ban(`If ${condition}, the speaker may postpone the next sitting.`);
    const line = `If ${other}, the speaker may postpone the next sitting [${LABEL}].`;
    assert.equal(grants(claim(line), [unit]), true, `${condition} against ${other}`);
  }
});

test("a participle carries an ing condition word", () => {
  const unit = ban("If considering, the speaker may postpone the next sitting.");
  assert.equal(grants(claim(`If considered, the speaker may postpone the next sitting [${LABEL}].`), [unit]), false);
  assert.equal(grants(claim(`The speaker may postpone the next sitting [${LABEL}].`), [unit]), true);
});

test("a plural carries an ation condition word", () => {
  const unit = ban("If quotation, the speaker may postpone the next sitting.");
  assert.equal(grants(claim(`If quotes, the speaker may postpone the next sitting [${LABEL}].`), [unit]), false);
  assert.equal(grants(claim(`The speaker may postpone the next sitting [${LABEL}].`), [unit]), true);
});

test("a participle carries a tion condition word", () => {
  const unit = ban("If reduction, the speaker may postpone the next sitting.");
  assert.equal(grants(claim(`If reduced, the speaker may postpone the next sitting [${LABEL}].`), [unit]), false);
  assert.equal(grants(claim(`The speaker may postpone the next sitting [${LABEL}].`), [unit]), true);
});

test("a participle carries a ment condition word", () => {
  const unit = ban("If department, the speaker may postpone the next sitting.");
  assert.equal(grants(claim(`If departed, the speaker may postpone the next sitting [${LABEL}].`), [unit]), false);
  assert.equal(grants(claim(`The speaker may postpone the next sitting [${LABEL}].`), [unit]), true);
});

test("a condition in a paragraph that does not cite the order is withheld", () => {
  const unit = ban("Where the river is high under paragraph (1)(c), the speaker may postpone the next sitting.");
  const withheld = [
    "Bottom line:",
    "The river is high.",
    "",
    `The speaker may postpone the next sitting [${LABEL}].`,
  ].join("\n");
  assert.equal(grants(withheld, [unit]), true);
  const served = [
    "Bottom line:",
    `The river is high [${LABEL}].`,
    "",
    `The speaker may postpone the next sitting [${LABEL}].`,
  ].join("\n");
  assert.equal(grants(served, [unit]), false);
});

test("a condition in another citing paragraph is withheld without a same-order cross reference", () => {
  const unit = ban("If the river is high, the speaker may postpone the next sitting.");
  const distant = [
    "Bottom line:",
    `The river is high [${LABEL}].`,
    "",
    `The speaker may postpone the next sitting [${LABEL}].`,
  ].join("\n");
  assert.equal(grants(distant, [unit]), true);
  const beside = `If the river is high, the speaker may postpone the next sitting [${LABEL}].`;
  assert.equal(grants(claim(beside), [unit]), false);
});

test("a bare standing order 178 does not cite standing order 178A", () => {
  const plain = ban(provision("must not"), "SO 178");
  const lettered = ban(provision("must not"), "SO 178A");
  const permission = (label: string) => claim(`Yes. A member may refer to a synthetic matter awaiting decision [${label}].`);
  assert.equal(grants(permission("SO 178A"), [plain]), false);
  assert.equal(grants(permission("SO 178"), [lettered]), false);
  assert.equal(grants(permission("SO 178"), [plain]), true);
  assert.equal(grants(permission("SO 178A"), [lettered]), true);
});

test("government does not match govern and statement does not match state", () => {
  const government = ban("If the government consents, the speaker may postpone the next sitting.");
  assert.equal(grants(claim(`If they govern, the speaker may postpone the next sitting [${LABEL}].`), [government]), true);
  const statement = ban("If the statement arrives, the speaker may postpone the next sitting.");
  assert.equal(grants(claim(`If the state changes, the speaker may postpone the next sitting [${LABEL}].`), [statement]), true);
});

test("known gap: a citation of 178(1)(c) that denies the condition is served", () => {
  const unit = ban(sourceSection("so-178"), "SO 178");
  const line = "Under SO 178(1)(c), the Speaker may decide that the sitting is adjourned even without an emergency [SO 178].";
  assert.equal(grants(claim(line), [unit]), false);
});

test("known gap: a bare paragraph (1)(c) citation carries another order's condition", () => {
  const unit = ban("Where the river is high under paragraph (1)(c), the clerk may postpone the next sitting.", "SO 200");
  const line = "Under paragraph (1)(c) of SO 99, the clerk may postpone the next sitting [SO 200].";
  assert.equal(grants(claim(line), [unit]), false);
});

test("known gap: a negated noun phrase still carries the condition", () => {
  const consent = ban("If the speaker gives consent, a member may postpone the next sitting.");
  assert.equal(grants(claim(`Without the Speaker's consent, a member may postpone the next sitting [${LABEL}].`), [consent]), false);
  const notice = ban("If notice is given, a member may postpone the next sitting.");
  assert.equal(grants(claim(`In the absence of notice, a member may postpone the next sitting [${LABEL}].`), [notice]), false);
});

test("a claim object that adds a word the subject does not name stays served", () => {
  const named = ban("Matters awaiting adjudication may not be referred to.");
  const grant = ban("A member may refer to a matter.", PERMIT_LABEL);
  const extra = `A member may refer to a matter awaiting adjudication in the budget [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(extra), [named, grant]), false);
});

test("a long gap after a lettered list keeps those items in the condition", () => {
  const unit = ban("If the river is high (a) the clerk records the water level before noon and (b) the whip notifies every member in the building about the rising water before the speaker may postpone the next sitting.");
  const onlyFront = `If the river is high, the speaker may postpone the next sitting [${LABEL}].`;
  assert.equal(grants(claim(onlyFront), [unit]), true);
});

test("known gap: a sitting of the house is read as the house and chair differs from chairperson", () => {
  const sitting = ban("The Speaker may postpone the sitting, but a sitting of the House may not be postponed for more than seven days.");
  assert.equal(grants(claim(`The Speaker may postpone the sitting [${LABEL}].`), [sitting]), false);
  const chairs = ban("The chairperson may postpone the sitting, but the chair may not postpone the sitting for more than seven days.");
  assert.equal(grants(claim(`The chairperson may postpone the sitting [${LABEL}].`), [chairs]), false);
});

test("known gap: a conjunctive if list with a short second item is not read as a condition", () => {
  const unit = ban("If (a) the river is high, and (b) the bridge is closed, the speaker may postpone the next sitting.");
  assert.equal(grants(claim(`The speaker may postpone the next sitting [${LABEL}].`), [unit]), false);
});

test("a proviso stated in the next sentence of the paragraph is served", () => {
  const unit = ban("The Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than seven days.");
  const answer = [
    "Bottom line:",
    `The Speaker may postpone the next sitting [${LABEL}].`,
    `A sitting may not be postponed for more than seven days [${LABEL}].`,
  ].join("\n");
  assert.equal(grants(answer, [unit]), false);
});

test("a claim that drops the proviso from the whole paragraph is withheld", () => {
  const unit = ban("The Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than seven days.");
  const answer = [
    "Bottom line:",
    `The Speaker may postpone the next sitting [${LABEL}].`,
    `The note records a separate point [${LABEL}].`,
  ].join("\n");
  assert.equal(grants(answer, [unit]), true);
});

test("a later ban naming a different actor is not a proviso on the grant", () => {
  const unit = ban("The Speaker may postpone the sitting, but a minister may not postpone the sitting for more than seven days.");
  assert.equal(grants(claim(`The Speaker may postpone the sitting [${LABEL}].`), [unit]), false);
  const excepted = ban("The Speaker may refer to a matter, but a minister must not refer to a matter unless the chair agrees.");
  assert.equal(grants(claim(`The Speaker may refer to a matter [${LABEL}].`), [excepted]), true);
});

test("a later ban naming the same actor or no actor remains a proviso", () => {
  const same = ban("The Speaker may postpone the sitting, but the Speaker may not postpone the sitting for more than seven days.");
  assert.equal(grants(claim(`The Speaker may postpone the sitting [${LABEL}].`), [same]), true);
  const unstated = ban("The Speaker may postpone the next sitting, but a sitting may not be postponed for more than seven days.");
  assert.equal(grants(claim(`The Speaker may postpone the next sitting [${LABEL}].`), [unstated]), true);
});

test("known gap: a faithful paraphrase of a condition or proviso using synonyms is withheld", () => {
  const proviso = ban("The Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than seven days.");
  const week = `The Speaker may postpone the next sitting, provided that a sitting may not be postponed for more than one week [${LABEL}].`;
  assert.equal(grants(claim(week), [proviso]), true);
  const condition = ban("If it is necessary for alternative arrangements to be made, the Speaker may postpone the next sitting.");
  const synonym = `If it is required for other plans to be made, the Speaker may postpone the next sitting [${LABEL}].`;
  assert.equal(grants(claim(synonym), [condition]), true);
});

test("known gap: a claim that carries subject always to the discretion of the speaker is withheld", () => {
  const body = sourceSection("so-116");
  const grant = ban("A member may refer to a matter in any motion, debate, or question.", PERMIT_LABEL);
  const line = `A member may refer to a matter awaiting or under adjudication, subject always to the discretion of the Speaker [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [ban(body, LABEL), grant]), true);
});

test("known gap: a grant whose subject matches the ban subject still withholds", () => {
  const named = ban("Matters awaiting or under adjudication may not be referred to.", LABEL);
  const grant = ban("A matter awaiting or under adjudication may be referred to in debate.", PERMIT_LABEL);
  const line = `A member may refer to a matter awaiting or under adjudication [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(line), [named, grant]), true);
});

test("carries most words at the half boundary", () => {
  const unit = ban("If alpha beta gamma delta, the speaker may postpone the next sitting.");
  const below = `If alpha, the speaker may postpone the next sitting [${LABEL}].`;
  assert.equal(grants(claim(below), [unit]), true);
  const exact = `If alpha beta, the speaker may postpone the next sitting [${LABEL}].`;
  assert.equal(grants(claim(exact), [unit]), false);
  const above = `If alpha beta gamma, the speaker may postpone the next sitting [${LABEL}].`;
  assert.equal(grants(claim(above), [unit]), false);
});

test("a ban before the permission does not take the fronted condition", () => {
  const earlier = ban("If alpha beta gamma delta, a member must not interrupt, and the speaker may postpone the next sitting.");
  assert.equal(grants(claim(`The speaker may postpone the next sitting [${LABEL}].`), [earlier]), false);
  const later = ban("If alpha beta gamma delta, the speaker may postpone the next sitting, and a member must not interrupt.");
  assert.equal(grants(claim(`The speaker may postpone the next sitting [${LABEL}].`), [later]), true);
});

test("a named subject matches only the claim object that names it", () => {
  const named = ban("Matters awaiting adjudication may not be referred to.");
  const grant = ban("A member may refer to a matter.", PERMIT_LABEL);
  const match = `A member may refer to a matter awaiting adjudication [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(match), [named, grant]), true);
  const other = `A member may refer to the budget [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(other), [named, grant]), false);
  const actorBan = ban("A member must not refer to a synthetic matter.");
  const plain = `A member may refer to a synthetic matter [${LABEL}] [${PERMIT_LABEL}].`;
  assert.equal(grants(claim(plain), [actorBan, grant]), false);
  const padding = Array.from({ length: 50 }, (_, index) => `note${index}`).join(" ");
  const distant = ban(`Matters awaiting adjudication ${padding} may not be referred to.`);
  assert.equal(grants(claim(match), [distant, grant]), false);
});

test("a later ban with a content exception stays withheld when the claim omits it", () => {
  const unit = ban("A member may refer to a synthetic matter, provided that a member may not refer to a synthetic matter unless the Chair agrees.");
  const line = `A member may refer to a synthetic matter [${LABEL}].`;
  assert.equal(grants(claim(line), [unit]), true);
});

test("known gap: whether or not earlier in the sentence is not read as a permission", () => {
  const unit = ban(provision("must not"));
  const line = `Whether or not the Chair agrees, a member may refer to a synthetic matter awaiting decision [${LABEL}].`;
  assert.equal(grants(claim(line), [unit]), false);
});

test("known gap: a plural citation is not the label", () => {
  const unit = ban(provision("must not"));
  assert.equal(grants(claim("A member may refer to a synthetic matter awaiting decision [SOs 701]."), [unit]), false);
});

test("known gap: a list citation does not cite the bare second number", () => {
  const second = ban(provision("must not"), "SO 702");
  assert.equal(grants(claim("A member may refer to a synthetic matter awaiting decision [SO 701 and 702]."), [second]), false);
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

test("a cited grant does not excuse a timing ban on the route when the claim says at any time", async () => {
  const line = `A Minister may move urgency at any time [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "(1) A Minister may move urgency. (2) Urgency must not be moved after a set time.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertWithheld(result, "timing");
});

test("a cited grant does not excuse an unless ban on the route", async () => {
  const line = `A member may refer to a synthetic matter [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "(1) A member may refer to a synthetic matter. (2) A member must not refer to a synthetic matter unless the Speaker agrees.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertWithheld(result, "unless");
});

test("standing order urgency on the route serves the grant and withholds unlimited time", async () => {
  const authorities = [routeUnit("SO 57", SO57)];
  const restatement = "A Minister may move, without notice, a motion to accord urgency to certain business [SO 57].";
  const restated = await ask({
    question: NEUTRAL,
    authorities,
    draft: answerDraft([["Bottom line:", [restatement]]]),
  });
  assertServed(restated, "without notice", "restatement");
  const afterBusiness = "A Minister may move urgency after general business is completed [SO 57].";
  const after = await ask({
    question: NEUTRAL,
    authorities,
    draft: answerDraft([["Bottom line:", [afterBusiness]]]),
  });
  assertServed(after, "after general business is completed", "after business");
  const unlimited = await ask({
    question: NEUTRAL,
    authorities,
    draft: answerDraft([["Bottom line:", ["A Minister may move urgency at any time [SO 57]." ]]]),
  });
  assertWithheld(unlimited, "at any time");
});

test("a plain restatement of a grant stays served on the route against a timing limit", async () => {
  const line = `A Minister may move, without notice, a motion to accord urgency [${LABEL}].`;
  const result = await ask({
    question: NEUTRAL,
    authorities: [routeUnit(LABEL, "(1) A Minister may move, without notice, a motion to accord urgency. (2) The motion must not be moved after a set time.")],
    draft: answerDraft([["Bottom line:", [line]]]),
  });
  assertServed(result, "without notice", "restatement");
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
