import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";
import { labelBareRulings } from "../lib/procedural-mechanisms";

// FA-N3 (the fraction rule, as limited for this head): N/M followed by "majority", "of" or a unit word is a fraction
// quantity, never a bare Speakers' ruling. A ruling cue still reads a ruling. All inputs are CONSTRUCTED.

const AUTH = [
  { citationLabel: "SO 1", sectionContent: "1 Quorum\nA quorum is 20 members." },
  { citationLabel: "2/3", sectionContent: "Ruling 2/3. A member must be heard." },
];
const rulings = (text: string) => assessCitations(text, AUTH).mentions.filter((item) => item.kind === "speakers_ruling");

test("FA-N3 CONSTRUCTED: [2/3 of members] is a fraction, not a grounded SR 2/3", () => {
  const graded = assessCitations("A vote needs [2/3 of members].", AUTH);
  assert.equal(rulings("A vote needs [2/3 of members].").length, 0);
  assert.deepEqual(graded.groundedCpk, []);
  assert.equal(graded.reasonCode, "served_no_authority");
});

test("FA-N3 CONSTRUCTED: prose 2/3 of members and 2/3 members are fractions", () => {
  for (const text of ["A vote needs 2/3 of members [SO 1].", "A vote needs 2/3 members [SO 1].", "A vote needs 2/3 of the votes cast [SO 1].", "A quorum is 2/3 members present [SO 1]."]) {
    assert.equal(rulings(text).length, 0, text);
    assert.deepEqual(assessCitations(text, AUTH).groundedCpk, ["SO 1"], text);
  }
});

test("FA-N3 CONSTRUCTED: a ruling cue, or a bare N/M with no fraction word, still reads a ruling", () => {
  for (const text of ["A vote needs [SR 2/3].", "A vote needs [ruling 2/3].", "A vote needs [2/3].", "Under ruling 2/3 of members are heard [SO 1]."]) {
    assert.equal(rulings(text).length, 1, text);
  }
});

test("FA-N3 CONSTRUCTED: a fraction after a standing-order list member is a quantity, after a ruling list it is not split off", () => {
  const so = assessCitations("See [SO 1 and 2/3 of members].", AUTH);
  assert.deepEqual(so.mentions.map((item) => item.kind), ["standing_order", "quantity"]);
  assert.equal(rulings("See [SO 1 and 2/3].").length, 1);
});

test("FA-N3 CONSTRUCTED: labelBareRulings never labels a fraction or a bracketed N/M", () => {
  const sr = [{ citationLabel: "2/3", documentCorpus: "speakers_rulings" }];
  for (const text of ["A vote needs 2/3 of members [SO 1].", "A vote needs 2/3 majority [SO 1].", "A vote needs 2/3 members [SO 1].", "A vote needs [2/3 majority].", "A vote needs [2/3 of members]."]) {
    assert.equal(labelBareRulings(text, sr), text, text);
  }
  assert.equal(labelBareRulings("A vote needs 2/3 [SO 1].", sr), "A vote needs Speakers' ruling 2/3 [SO 1].");
});

test("FA-N3 CONSTRUCTED: N/M before vote is outside the limited fix and keeps the golden-corpus reading", () => {
  assert.equal(rulings("A 2/3 vote of the House is needed [SO 1].").length, 1);
});
