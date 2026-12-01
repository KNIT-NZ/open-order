import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";

function grade(input: string, labels: string[]) {
  return assessCitations(input, labels.map((citationLabel) => ({ citationLabel, sectionContent: "" })));
}

test("a prose numeric date is one residue and does not ground a ruling or an SO", () => {
  const dotted = grade("SO 2.10.2026 applies [SO 39].", ["SO 2", "SO 39"]);
  assert.equal(dotted.groundedCpk.includes("SO 2"), false);
  assert.equal(dotted.groundedCpk.includes("SO 39"), true);
  assert.equal(dotted.mentions.some((item) => item.code === "ungrounded-residue"), true);

  const dashed = grade("SO 2-10-2026 applies [SO 39].", ["SO 2", "SO 39"]);
  assert.equal(dashed.groundedCpk.includes("SO 2"), false);
  assert.equal(dashed.mentions.some((item) => item.code === "ungrounded-residue"), true);

  const afterPin = grade("Under SO 39(1), 2.10.26 applies [SO 39].", ["SO 39", "SO 2"]);
  assert.equal(afterPin.groundedCpk.includes("SO 2"), false);
  assert.equal(afterPin.groundedCpk.filter((item) => item.startsWith("SO 39")).length > 0, true);
  assert.equal(afterPin.mentions.some((item) => item.code === "ungrounded-residue"), true);

  const iso = grade("The House sat on 2026-10-02 [SO 39].", ["SO 39", "2/10"]);
  assert.equal(iso.groundedCpk.includes("R 2/10"), false);
  assert.equal(iso.mentions.some((item) => item.code === "ungrounded-residue"), true);
});

test("a day and month with no year stays a ruling mention", () => {
  const ruling = grade("The House sat on 2/10 [SO 39].", ["SO 39", "2/10"]);
  assert.equal(ruling.groundedCpk.includes("R 2/10"), true);
  assert.equal(ruling.mentions.some((item) => item.cpk === "R 2/10" && item.code === "ungrounded-residue"), false);
});
