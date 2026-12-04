import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";

// FC-5 (NOTE-O1-r21). Every input below is CONSTRUCTED to the shape of an exported row
// (fc-rows-r21c-for-headB, sha 96e78ad4); the row id is in each test name. No row text is copied.

const TREE: Record<string, string[]> = {
  "SO 12": ["SO 12(e)", "SO 12(f)", "SO 12(g)"],
  "SO 133": ["SO 133(1)", "SO 133(2)", "SO 133(2)(b)", "SO 133(2)(b)(i)", "SO 133(2)(b)(ii)", "SO 133(2)(b)(iii)"],
  "SO 3": [],
};
const AUTHORITIES = Object.keys(TREE).map((citationLabel) => ({ citationLabel, sectionContent: "" }));

function assess(bracket: string) {
  return assessCitations(`Noted ${bracket}.`, AUTHORITIES, { provisionTree: TREE });
}

test("FC-5a o1p-01 CONSTRUCTED: a letter pin after plus is an orphan pin, withheld", () => {
  const graded = assess("[SO 12(e) plus (f)]");
  assert.equal(graded.reasonCode, "withheld_invalid_citations");
  assert.deepEqual(graded.groundedCpk, ["SO 12(e)"]);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded-pinpoint", "ungrounded-residue"]);
});

test("FC-5a o1p-03 CONSTRUCTED: a 2-letter roman-shaped pin after plus is an orphan pin, withheld", () => {
  const graded = assess("[SO 133(2)(b)(i) plus (ii)]");
  assert.equal(graded.reasonCode, "withheld_invalid_citations");
  assert.deepEqual(graded.groundedCpk, ["SO 133(2)(b)(i)"]);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded-pinpoint", "ungrounded-residue"]);
});

test("FC-5a controls o1p-02, o1p-04 CONSTRUCTED: a numeric orphan stays residue; a pin after a real joiner still continues", () => {
  const numeric = assess("[SO 12(e) plus (3)]");
  assert.equal(numeric.reasonCode, "withheld_invalid_citations");
  assert.deepEqual(numeric.ruleCodes.parts, ["grounded-pinpoint", "ungrounded-residue"]);
  for (const [bracket, second] of [["[SO 12(e) and (f)]", "SO 12(f)"], ["[SO 12(e), (f)]", "SO 12(f)"], ["[SO 12(e) or (g)]", "SO 12(g)"]]) {
    const graded = assess(bracket);
    assert.equal(graded.reasonCode, "served", bracket);
    assert.deepEqual(graded.groundedCpk, ["SO 12(e)", second], bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded-pinpoint", "grounded-pinpoint"], bracket);
  }
});

test("FC-5b o1b-01, o1b-02, o1b-04 CONSTRUCTED: a number word in a gloss with no join is residue, withheld", () => {
  for (const bracket of ["[SO 3 (memo forty-two)]", "[SO 3 (three exceptions)]", "[SO 3 (para five)]"]) {
    const graded = assess(bracket);
    assert.equal(graded.reasonCode, "withheld_invalid_citations", bracket);
    assert.deepEqual(graded.groundedCpk, ["SO 3"], bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], bracket);
  }
});

test("FC-5b o1b-05 CONSTRUCTED: a space-introduced gloss with a number word is residue, withheld", () => {
  const graded = assess("[SO 3 para five]");
  assert.equal(graded.reasonCode, "withheld_invalid_citations");
  assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"]);
});

test("FC-5b control o1b-03 CONSTRUCTED: a number word that opens a quantity stays a quantity, served when the cited text has it (list and count rule)", () => {
  const cited = AUTHORITIES.map((authority) => ({ ...authority, sectionContent: authority.citationLabel === "SO 3" ? "3 Quorum\nThe quorum is five members." : "" }));
  for (const bracket of ["[SO 3 (five members)]", "[SO 3 five members]"]) {
    const graded = assessCitations(`Noted ${bracket}.`, cited, { provisionTree: TREE });
    assert.equal(graded.reasonCode, "served", bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "quantity"], bracket);
  }
});

test("FC-5b controls CONSTRUCTED: a number word inside another word, or a gloss with none, is not residue", () => {
  for (const bracket of ["[SO 3 (none)]", "[SO 3 (someone)]", "[SO 3 (as amended)]", "[SO 3 (see note)]"]) {
    const graded = assess(bracket);
    assert.equal(graded.reasonCode, "served", bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded"], bracket);
  }
});
