import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";

// The list-year fix: a year written straight after the last label of a list binds to that label
// only, so the list is served with its authority and the qualification kept. Inputs are CONSTRUCTED
// to the shapes of exported rows o1a-01, o1a-03, o1a-04 and o1a-06; no row text is copied.

const TREE: Record<string, string[]> = { "SO 4": [], "SO 5": [], "SO 6": [], "SO 12": ["SO 12(e)", "SO 12(f)"] };
const AUTHORITIES = Object.keys(TREE).map((citationLabel) => ({ citationLabel, sectionContent: "" }));

function assess(bracket: string) {
  return assessCitations(`Noted ${bracket}.`, AUTHORITIES, { provisionTree: TREE });
}

test("FW-1 o1a-01 and o1a-06 CONSTRUCTED: a current year after a list binds to the last label, served", () => {
  for (const bracket of ["[SO 4 and 5 (2026)]", "[Standing Orders 4 and 5 (2026)]", "[SO 4 or 5 (2026)]", "[SO 4, 5 (2026)]", "[SO 4 and 5 (2026 edition)]"]) {
    const graded = assess(bracket);
    assert.equal(graded.reasonCode, "served", bracket);
    assert.deepEqual(graded.groundedCpk, ["SO 4", "SO 5"], bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "grounded", "grounded-qualifier"], bracket);
  }
});

test("FW-1 o1a-03 CONSTRUCTED: a current year after a pin continuation binds to it, served", () => {
  const graded = assess("[SO 12(e) and (f) (2026)]");
  assert.equal(graded.reasonCode, "served");
  assert.deepEqual(graded.groundedCpk, ["SO 12(e)", "SO 12(f)"]);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded-pinpoint", "grounded-pinpoint", "grounded-qualifier"]);
});

test("List-year fix o1a-04 CONSTRUCTED: a non-current year binds every label of the list (list and count rule), withheld as ungrounded-edition", () => {
  const graded = assess("[SO 4 and 5 (2019)]");
  assert.equal(graded.reasonCode, "withheld_invalid_citations");
  assert.deepEqual(graded.groundedCpk, []);
  assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-edition", "ungrounded-edition"]);
});

test("FW-1 CONSTRUCTED: the year binds once, and a list continues after it", () => {
  const range = assess("[SO 4-6 (2026)]");
  assert.equal(range.reasonCode, "served");
  assert.deepEqual(range.ruleCodes.parts, ["grounded", "grounded", "grounded", "grounded-qualifier"]);
  const onward = assess("[SO 4 and 5 (2026) and 6]");
  assert.equal(onward.reasonCode, "served");
  assert.deepEqual(onward.groundedCpk, ["SO 4", "SO 5", "SO 6"]);
});

test("FW-1 guards CONSTRUCTED: what cannot be cited stays withheld", () => {
  // A year after a joiner still qualifies nothing (joiner-year rule), a second year is residue,
  // and an unadmitted label stays ungrounded.
  const joined = assess("[SO 4 and 5, (2026)]");
  assert.equal(joined.reasonCode, "withheld_invalid_citations");
  assert.deepEqual(joined.ruleCodes.parts, ["grounded", "grounded", "ungrounded-residue"]);
  const twice = assess("[SO 4 and 5 (2026) (2019)]");
  assert.equal(twice.reasonCode, "withheld_invalid_citations");
  assert.equal(twice.ruleCodes.parts.at(-1), "ungrounded-residue");
  const unadmitted = assess("[SO 4 and 9 (2026)]");
  assert.equal(unadmitted.reasonCode, "withheld_invalid_citations");
  assert.deepEqual(unadmitted.groundedCpk, ["SO 4"]);
});

test("FW-1 guard CONSTRUCTED: a year after a grouped range end (no single label) is not bound to it, still withheld", () => {
  const graded = assessCitations("Noted [SO 4-8 (2026)].", ["SO 4", "SO 5", "SO 6", "SO 7", "SO 8"].map((citationLabel) => ({ citationLabel, sectionContent: "" })), {
    provisionTree: { "SO 4": [], "SO 5": [], "SO 6": [], "SO 7": [], "SO 8": [] },
  });
  assert.equal(graded.reasonCode, "withheld_invalid_citations");
  assert.equal(graded.ruleCodes.parts.at(-1), "ungrounded-residue");
});
