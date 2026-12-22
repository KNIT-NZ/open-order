// Order-claim stems are read once per claim. Synthetic units only. No model or network call.
import assert from "node:assert/strict";
import test from "node:test";
import { answerGrantsProhibitedAct, claimStemReads } from "../lib/ai/act-actor";

type Unit = { citationLabel: string; sectionContent: string };

const speaker: Unit = {
  citationLabel: "SO 178",
  sectionContent: "Where a proceeding has been suspended temporarily under paragraph (1)(c) for an emergency, the Speaker may decide that the sitting is adjourned.",
};

const clerk: Unit = {
  citationLabel: "SO 200",
  sectionContent: "If the river remains high under paragraph (2)(b) after heavy rainfall, the clerk may postpone the next sitting.",
};

const speakerCarried = [
  "Bottom line:",
  "The temporary suspension of a proceeding follows an emergency [SO 178].",
  "",
  "The Speaker may decide that the sitting is adjourned [SO 178].",
  "The Speaker may decide that the sitting is adjourned once more [SO 178].",
  "The Speaker may decide that the sitting is adjourned a third time [SO 178].",
  "The Speaker may decide that the sitting is adjourned a fourth time [SO 178].",
].join("\n");

const speakerDropped = [
  "Bottom line:",
  "The Speaker may decide that the sitting is adjourned [SO 178].",
  "The Speaker may decide that the sitting is adjourned once more [SO 178].",
].join("\n");

const bothCarried = [
  "The river remains high after heavy rainfall [SO 200].",
  "",
  "The clerk may postpone the next sitting [SO 200].",
  "The clerk may postpone the next sitting again [SO 200].",
  "",
  "The temporary suspension of a proceeding follows an emergency [SO 178].",
  "",
  "The Speaker may decide that the sitting is adjourned [SO 178].",
  "The Speaker may decide that the sitting is adjourned once more [SO 178].",
].join("\n");

const bothDroppedSpeaker = bothCarried.replace(
  "The temporary suspension of a proceeding follows an emergency [SO 178].\n\n",
  "",
);

function check(answer: string, units: readonly Unit[]): { withheld: boolean; stems: number } {
  let stems = 0;
  claimStemReads.notify = () => { stems += 1; };
  try {
    return { withheld: answerGrantsProhibitedAct(answer, units), stems };
  } finally {
    claimStemReads.notify = undefined;
  }
}

test("order-claim stem reads keep the served and withheld results", () => {
  // Served is false. Withheld is true. These are the results for this input.
  const carried = check(speakerCarried, [speaker]);
  assert.equal(carried.withheld, false);
  const dropped = check(speakerDropped, [speaker]);
  assert.equal(dropped.withheld, true);
  const faithful = check(
    "Bottom line:\nWhere a proceeding has been suspended temporarily for an emergency, the Speaker may decide that the sitting is adjourned [SO 178].",
    [speaker],
  );
  assert.equal(faithful.withheld, false);
  const cited = check(
    "Bottom line:\nUnder paragraph (1)(c), the Speaker may decide that the sitting is adjourned [SO 178].",
    [speaker],
  );
  assert.equal(cited.withheld, false);
  const both = check(bothCarried, [speaker, clerk]);
  assert.equal(both.withheld, false);
  const oneDropped = check(bothDroppedSpeaker, [speaker, clerk]);
  assert.equal(oneDropped.withheld, true);
});

test("claimStems runs once per order claim across repeated sentences", () => {
  const carried = check(speakerCarried, [speaker]);
  const speakerPasses = speakerCarried.split("may decide").length - 1;
  assert.ok(speakerPasses > 1);
  assert.equal(carried.stems, 1);
  assert.equal(carried.withheld, false);

  const both = check(bothCarried, [speaker, clerk]);
  const passes = (bothCarried.split("may decide").length - 1) + (bothCarried.split("may postpone").length - 1);
  assert.ok(passes > 2);
  assert.equal(both.stems, 2);
  assert.equal(both.withheld, false);
});
