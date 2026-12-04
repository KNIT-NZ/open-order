import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";

// FW-2 (narrowed): a plain integer count in a gloss, such as 5 members, is a quantity, as its
// number-word form is (FC-5b, row o1b-03). Fractions, ratios, decimals, percentages, times and every
// other digit in a gloss stay residue, so the bracket is withheld. Inputs are CONSTRUCTED.

const TREE: Record<string, string[]> = { "SO 3": [], "SO 4": [] };
const AUTHORITIES = Object.keys(TREE).map((citationLabel) => ({ citationLabel, sectionContent: "" }));

function assess(bracket: string) {
  return assessCitations(`Noted ${bracket}.`, AUTHORITIES, { provisionTree: TREE });
}

test("FW-2 CONSTRUCTED: a plain integer count in a gloss is a quantity, served like its number-word form when the cited text has it (list and count rule)", () => {
  const cited = AUTHORITIES.map((authority) => ({ ...authority, sectionContent: authority.citationLabel === "SO 3" ? "3 Quorum\nThe quorum is 5 members. A member may speak for 10 minutes." : "" }));
  for (const bracket of ["[SO 3 (5 members)]", "[SO 3 (five members)]", "[SO 3 (10 minutes)]"]) {
    const graded = assessCitations(`Noted ${bracket}.`, cited, { provisionTree: TREE });
    assert.equal(graded.reasonCode, "served", bracket);
    assert.deepEqual(graded.groundedCpk, ["SO 3"], bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "quantity"], bracket);
  }
  // B-match by-value rule: "5 members (five members)" holds the same count twice in one sentence, so it is withheld.
  const twice = AUTHORITIES.map((authority) => ({ ...authority, sectionContent: authority.citationLabel === "SO 3" ? "3 Quorum\nThe quorum is 5 members (five members)." : "" }));
  assert.equal(assessCitations("Noted [SO 3 (5 members)].", twice, { provisionTree: TREE }).reasonCode, "withheld_invalid_citations");
});

test("FW-2 CONSTRUCTED: a fraction or ratio quantity stays withheld, in both forms", () => {
  for (const bracket of ["[SO 3 (2/3 majority)]", "[SO 3 (two-thirds majority)]"]) {
    const graded = assess(bracket);
    assert.equal(graded.reasonCode, "withheld_invalid_citations", bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], bracket);
  }
});

test("FW-2 CONSTRUCTED: a digit form that is not a plain integer count stays withheld", () => {
  for (const bracket of ["[SO 3 (1.5 hours)]", "[SO 3 (5%)]", "[SO 3 (5 per cent)]", "[SO 3 (10:30 am)]", "[SO 3 (5 pm)]", "[SO 3 (5:1)]"]) {
    const graded = assess(bracket);
    assert.equal(graded.reasonCode, "withheld_invalid_citations", bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], bracket);
  }
});

test("FW-2 guards CONSTRUCTED: a digit that is not a quantity, or anything after the quantity, is still residue", () => {
  for (const bracket of ["[SO 3 (para 5)]", "[SO 3 (note 99)]", "[SO 3 (members 5)]", "[SO 3 (5 members, SO 4)]", "[SO 3 (5 members and 6)]", "[SO 3 (5 members) (para 2)]"]) {
    const graded = assess(bracket);
    assert.equal(graded.reasonCode, "withheld_invalid_citations", bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], bracket);
  }
});
