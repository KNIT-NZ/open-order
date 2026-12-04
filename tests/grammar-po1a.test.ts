import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";

// Joiner-year rule: a year straight after a joiner qualifies nothing and is residue. Main already does
// this; these tests hold it (mutant M-PO1a). Inputs are CONSTRUCTED to the shape of exported row
// o1a-05 (fc-rows-r21c-for-headB, sha 96e78ad4) and its semicolon form. No row text is copied.

const AUTHORITIES = ["SO 4", "SO 5"].map((citationLabel) => ({ citationLabel, sectionContent: "" }));
const TREE: Record<string, string[]> = { "SO 4": [], "SO 5": [] };

function assess(bracket: string) {
  return assessCitations(`Noted ${bracket}.`, AUTHORITIES, { provisionTree: TREE });
}

test("Joiner-year rule o1a-05 CONSTRUCTED: a year after a comma joiner is residue, withheld", () => {
  const graded = assess("[SO 4 and SO 5, (2026)]");
  assert.equal(graded.reasonCode, "withheld_invalid_citations");
  assert.deepEqual(graded.groundedCpk, ["SO 4", "SO 5"]);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded", "grounded", "ungrounded-residue"]);
});

test("Joiner-year rule CONSTRUCTED semicolon form: a year after a semicolon joiner is residue, withheld", () => {
  const single = assess("[SO 4; (2026)]");
  assert.equal(single.reasonCode, "withheld_invalid_citations");
  assert.deepEqual(single.ruleCodes.parts, ["grounded", "ungrounded-residue"]);
  const listed = assess("[SO 4 or SO 5; (2026)]");
  assert.equal(listed.reasonCode, "withheld_invalid_citations");
  assert.deepEqual(listed.ruleCodes.parts, ["grounded", "grounded", "ungrounded-residue"]);
});

test("Joiner-year rule control CONSTRUCTED: a year straight after a label still binds to it", () => {
  const cases: Array<[string, string[]]> = [
    ["[SO 4 (2026)]", ["grounded", "grounded-qualifier"]],
    ["[SO 4, SO 5 (2026)]", ["grounded", "grounded", "grounded-qualifier"]],
  ];
  for (const [bracket, parts] of cases) {
    const graded = assess(bracket);
    assert.equal(graded.reasonCode, "served", bracket);
    assert.deepEqual(graded.ruleCodes.parts, parts, bracket);
  }
});
