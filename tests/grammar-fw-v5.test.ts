import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";
import { normalizeAnswerCitationLabels } from "../lib/procedural-reasoning";

// FW head v5: N-1 (a list member with its own year keeps it) and the list and count rule (2) list binding
// through label normalisation. All inputs are CONSTRUCTED; none is row text.

const so = (n: string, body = "Text.") => ({ citationLabel: `SO ${n}`, sectionContent: `${n} Heading\n${body}` });
const SR = { citationLabel: "2/3", sectionContent: "Ruling 2/3. A member must be heard." };
const WITHHELD = "withheld_invalid_citations";
const TWO = [so("1"), so("2")];

function viaLabels(text: string, authorities: Array<{ citationLabel: string; sectionContent: string }>) {
  const normalized = normalizeAnswerCitationLabels({ answerText: text, authorities });
  return { normalized, graded: assessCitations(normalized, authorities) };
}

test("N-1 CONSTRUCTED: a list member carrying its own current year stays grounded, in a bracket", () => {
  const graded = assessCitations("Noted [SO 1 (2026), and SO 2 (2023)].", TWO);
  assert.deepEqual(graded.groundedCpk, ["SO 1"]);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded", "grounded-qualifier", "ungrounded-edition"]);
  const semi = assessCitations("Noted [SO 1 (2026); SO 2 (2023)].", TWO);
  assert.deepEqual(semi.groundedCpk, ["SO 1"]);
});

test("N-1 CONSTRUCTED: a list member carrying its own current year stays grounded, in prose", () => {
  const graded = assessCitations("Under SO 1 (2026), and SO 2 (2023), the House sits.", TWO);
  assert.equal(graded.reasonCode, "rewritten");
  assert.deepEqual(graded.groundedCpk, ["SO 1"]);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded", "grounded-qualifier", "ungrounded-edition"]);
});

test("N-1 CONSTRUCTED: a trailing non-current year after the whole list still withholds every member", () => {
  for (const text of ["Noted [SO 1, and SO 2 (2023)].", "Noted [SO 1 and 2 (2023)]."]) {
    const graded = assessCitations(text, TWO);
    assert.equal(graded.reasonCode, WITHHELD, text);
    assert.deepEqual(graded.groundedCpk, [], text);
    assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-edition", "ungrounded-edition"], text);
  }
  const prose = assessCitations("Under SO 1, 2, and 3 (2023), the House sits.", [...TWO, so("3")]);
  assert.deepEqual(prose.groundedCpk, []);
  assert.deepEqual(prose.ruleCodes.parts, ["ungrounded-edition", "ungrounded-edition", "ungrounded-edition"]);
});

test("List and count rule (2) CONSTRUCTED: a mixed list bound by a year is not split into brackets that ground a member", () => {
  const cases: Array<[string, Array<{ citationLabel: string; sectionContent: string }>, number]> = [
    ["Noted [SO 1, and SR 2/3 (2023)].", [so("1"), SR], 2],
    ["Noted [SO 1 and 2, and SR 2/3 (2023)].", [so("1"), so("2"), SR], 3],
    ["Noted [SR 2/3, and SO 1 (2026)].", [SR, so("1")], 2],
    ["Noted [SO 1, SR 2/3 (2023)].", [so("1"), SR], 2],
  ];
  for (const [text, authorities, members] of cases) {
    const { normalized, graded } = viaLabels(text, authorities);
    assert.equal(normalized, text, text);
    assert.equal(graded.reasonCode, WITHHELD, text);
    assert.deepEqual(graded.groundedCpk, [], text);
    assert.deepEqual(graded.ruleCodes.parts, Array(members).fill("ungrounded-edition"), text);
  }
});

test("List and count rule (2) CONSTRUCTED: in prose, a mixed list with a non-current year withholds SO 1", () => {
  const { graded } = viaLabels("Under SO 1, and SR 2/3 (2023) the Speaker decides.", [so("1"), SR]);
  assert.deepEqual(graded.groundedCpk, []);
  assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-edition", "ungrounded-edition"]);
});

test("List and count rule (2) CONSTRUCTED: N-1 holds in a mixed bracket, and an unbound mixed list still splits", () => {
  const own = viaLabels("Noted [SO 1 (2026), and SR 2/3 (2023)].", [so("1"), SR]).graded;
  assert.deepEqual(own.groundedCpk, ["SO 1"]);
  const free = viaLabels("Noted [SO 1, SR 2/3].", [so("1"), SR]);
  assert.equal(free.normalized, "Noted [SO 1] [SR 2/3].");
  assert.equal(free.graded.reasonCode, "served");
  assert.deepEqual(free.graded.groundedCpk, ["R 2/3", "SO 1"]);
});
