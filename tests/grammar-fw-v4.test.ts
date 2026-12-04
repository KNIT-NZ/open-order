import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";

// FW head v4: boundary, comparator, list-joiner, subsection and clock-time fixes (B-1 to B-5, L-1).
// All inputs are CONSTRUCTED; none is row text.

const so = (n: string, body: string) => ({ citationLabel: `SO ${n}`, sectionContent: `${n} Heading\n${body}` });
const WITHHELD = "withheld_invalid_citations";
const assess = (text: string, authorities: Array<{ citationLabel: string; sectionContent: string }>) => assessCitations(text, authorities);
const LIST = [so("1", "Text one."), so("2", "Text two."), so("3", "Text three.")];

test("B-1 CONSTRUCTED: a phrase match needs a clean boundary at both ends", () => {
  assert.equal(assess("Noted [SO 1 (20 members present)].", [so("1", "A quorum is 120 members present.")]).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 members present)].", [so("1", "A quorum is 20 members presently.")]).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 members present)].", [so("1", "A quorum is x20 members present.")]).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 members present)].", [so("1", "A quorum is 1,20 members present.")]).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 members present)].", [so("1", "A quorum is 20 members present.")]).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (20 members present)].", [so("1", "(20 members present)")]).reasonCode, "served");
});

test("B-1 CONSTRUCTED: a bare count never matches the tail of a longer number", () => {
  for (const body of ["A quorum is 1,200 members.", "A quorum is 1.200 members.", "On average 2.5 members attend.", "Between 1-5 members attend.", "A ratio of 3/5 members.", "At 10:5 members."]) {
    const count = /(\d+)\s+members/.exec(body)?.[1] ?? "";
    const graded = assess(`Noted [SO 1 (${count} members)].`, [so("1", body)]);
    assert.equal(graded.reasonCode, WITHHELD, body);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], body);
  }
  assert.equal(assess("Noted [SO 1 (200 members)].", [so("1", "A quorum is 200 members.")]).reasonCode, "served");
});

test("B-2 CONSTRUCTED: the section-side comparator check runs on a phrase match too", () => {
  for (const body of ["If fewer than 20 members present, the House adjourns.", "Up to 20 members present may vote.", "With 20 members present or more, it sits."]) {
    assert.equal(assess("Noted [SO 1 (20 members present)].", [so("1", body)]).reasonCode, WITHHELD, body);
  }
  // B-match: two sentences holding the count withhold; one clean sentence serves.
  assert.equal(assess("Noted [SO 1 (20 members present)].", [so("1", "If fewer than 20 members present, it adjourns. With 20 members present, it sits.")]).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 members present)].", [so("1", "With 20 members present, it sits.")]).reasonCode, "served");
});

test("B-3 CONSTRUCTED: excess, trailing or-comparators and long look-backs bound a count", () => {
  const bodies: Array<[string, string]> = [
    ["20 members", "A vote in excess of 20 members is needed."],
    ["20 members", "A vote greater than or equal to 20 members is needed."],
    ["20 members", "A vote of 20 members or above."],
    ["20 members", "A vote of 20 members or greater."],
    ["3 days", "A delay of 3 days or longer."],
    ["3 days", "Notice given 3 days or later."],
    ["3 days", "Notice given 3 days or earlier."],
  ];
  for (const [gloss, body] of bodies) {
    const graded = assess(`Noted [SO 1 (${gloss})].`, [so("1", body)]);
    assert.equal(graded.reasonCode, WITHHELD, body);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], body);
  }
  // Same-bound rule: the same bound, word for word, serves; another bound withholds.
  assert.equal(assess("Noted [SO 1 (in excess of 20 members)].", [so("1", "A vote in excess of 20 members.")]).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (more than 20 members)].", [so("1", "A vote in excess of 20 members.")]).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 members)].", [so("1", "A vote of 20 members is needed.")]).reasonCode, "served");
});

test("B-4 CONSTRUCTED: a comma with a word joiner keeps a list together, so a year is never bound onto SO 1 alone", () => {
  const brackets = ["[SO 1, and SO 2 (2020)]", "[SO 1, or SO 2 (2020)]", "[SO 1 & SO 2 (2020)]", "[SOs 1, 2, or 3 (2020)]", "[SOs 1, 2, and 3 (2020)]", "[SO 1, 2, and 3 (2020)]", "[SO 1 & 2 (2020)]", "[SO 1, 2 & 3 (2020)]"];
  for (const bracket of brackets) {
    const graded = assess(`Noted ${bracket}.`, LIST);
    assert.equal(graded.reasonCode, WITHHELD, bracket);
    assert.deepEqual(graded.groundedCpk, [], bracket);
    assert.ok(graded.ruleCodes.parts.every((code) => code === "ungrounded-edition"), bracket);
  }
  const prose = ["Under SO 1 & SO 2 (2020) the House may sit.", "Under SO 1, and SO 2 (2020) the House may sit.", "Under SO 1, or SO 2 (2020) the House may sit.", "Under SOs 1, 2, or 3 (2020) the House may sit.", "Under SO 1, 2, and 3 (2020) the House may sit."];
  for (const text of prose) {
    const graded = assess(text, LIST);
    assert.equal(graded.reasonCode, "rewritten", text);
    assert.deepEqual(graded.groundedCpk, [], text);
  }
  const current = assess("Noted [SO 1, and SO 2 (2026)].", LIST);
  assert.equal(current.reasonCode, "served");
  assert.deepEqual(current.groundedCpk, ["SO 1", "SO 2"]);
});

test("B-5 CONSTRUCTED: a count after a label that pins a subsection is withheld", () => {
  const source = [so("1", "(1) A quorum is 20 members.\n(2) A member may speak for 10 minutes.")];
  for (const bracket of ["[SO 1(1) (20 members)]", "[SO 1(2) (10 minutes)]", "[SO 1(1), 20 members]"]) {
    const graded = assess(`Noted ${bracket}.`, source);
    assert.equal(graded.reasonCode, WITHHELD, bracket);
    assert.equal(graded.ruleCodes.parts.at(-1), "ungrounded-residue", bracket);
  }
  assert.equal(assess("Noted [SO 1 (20 members)].", source).reasonCode, "served");
  assert.equal(assess("Noted [SO 1(1)].", source).reasonCode, "served");
});

test("L-1 CONSTRUCTED: any clock time in a labelled bracket is withheld, digits or words", () => {
  const glosses = ["(five pm)", "(12 noon)", "(10.30 am)", "(half past two)", "(2 pm)", "(2.30 p.m.)", "(two o\u2019clock)", "(2 o'clock)", "(midnight)", "(quarter to three)", "(10:30)", "(eleven thirty am)"];
  for (const gloss of glosses) {
    const graded = assess(`Noted [SO 1 ${gloss}].`, [so("1", `The House sits at ${gloss.slice(1, -1)}.`)]);
    assert.equal(graded.reasonCode, WITHHELD, gloss);
    assert.ok(graded.ruleCodes.parts.includes("ungrounded-residue"), gloss);
    assert.deepEqual(graded.groundedCpk, ["SO 1"], gloss);
  }
  assert.equal(assess("Noted [SO 1, 2 pm].", [so("1", "The House sits at 2 pm.")]).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1].", [so("1", "The House sits at 2 pm.")]).reasonCode, "served");
});

// Review repros R-B1 to R-L1 and R-PB2 to R-PB6 (CONSTRUCTED): each is served at the v3 head and withheld here.
const SR23 = { citationLabel: "2/3", sectionContent: "Ruling 2/3. A member must be heard." };
const MIXED = [...LIST, SR23];

test("R-B1 CONSTRUCTED: a phrase does not match inside a longer number", () => {
  const graded = assess("Noted [SO 1 (20 members present)].", [so("1", "A quorum is 120 members present.")]);
  assert.equal(graded.reasonCode, WITHHELD);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"]);
});

test("R-B2 CONSTRUCTED: a phrase the section bounds with a comparator is withheld", () => {
  const graded = assess("Noted [SO 1 (20 members present)].", [so("1", "A quorum is at least 20 members present.")]);
  assert.equal(graded.reasonCode, WITHHELD);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"]);
});

test("R-B3 CONSTRUCTED: excess, or-above, or-greater, greater-than-or-equal and or-longer bound the count", () => {
  for (const body of ["A vote in excess of 20 members is needed.", "A vote of 20 members or above is needed.", "A vote of 20 members or greater is needed.", "A vote greater than or equal to 20 members is needed."]) {
    assert.equal(assess("Noted [SO 1 (20 members)].", [so("1", body)]).reasonCode, WITHHELD, body);
  }
  assert.equal(assess("Noted [SO 1 (3 days)].", [so("1", "A delay of 3 days or longer.")]).reasonCode, WITHHELD);
});

test("R-B4 CONSTRUCTED: a year after a mixed list joined by a comma and a word joiner leaves no label grounded", () => {
  for (const text of ["Noted [SO 1, and SR 2/3 (2023)].", "Noted [SO 1 and 2, and SR 2/3 (2023)].", "Under SO 1, and SR 2/3 (2023) the House may sit.", "Noted [SO 1 & SR 2/3 (2023)].", "Under SO 1 & SR 2/3 (2023) the House may sit.", "Noted [SO 1, or SR 2/3 (2023)]."]) {
    const graded = assess(text, MIXED);
    assert.notEqual(graded.reasonCode, "served", text);
    assert.deepEqual(graded.groundedCpk, [], text);
    assert.ok(graded.ruleCodes.parts.every((code) => code === "ungrounded-edition"), text);
  }
  // A non-current year after a single-family list covers every label (list and count rule (2), as r22f ly-04 and ly-05).
  const list = assess("Under SO 1, 2, and 3 (2023) the House may sit.", MIXED);
  assert.equal(list.reasonCode, "rewritten");
  assert.deepEqual(list.groundedCpk, []);
});

test("R-B5 CONSTRUCTED: a count after a pinned subsection is withheld, even when another subsection has it", () => {
  const graded = assess("Noted [SO 1(1) (20 members)].", [so("1", "(1) A quorum is 10 members.\n(2) A sitting needs 20 members.")]);
  assert.equal(graded.reasonCode, WITHHELD);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded-pinpoint", "ungrounded-residue"]);
});

test("R-L1 CONSTRUCTED: a spelled clock time in a gloss is withheld", () => {
  const graded = assess("Noted [SO 1 (five pm)].", [so("1", "The House rises at five pm.")]);
  assert.equal(graded.reasonCode, WITHHELD);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"]);
});

test("R-PB CONSTRUCTED: phrase-path left boundaries", () => {
  // Withheld already at the v3 head (comparator in the gloss); kept as a control.
  assert.equal(assess("Noted [SO 1 (within 7 days)].", [so("1", "A report is due within 27 days.")]).reasonCode, WITHHELD);
  for (const [gloss, body] of [["7 days notice", "Give 17 days notice."], ["7 days notice", "Give 2.7 days notice."], ["7 days notice", "Give 1,7 days notice."], ["5 members present", "With 25 members present."], ["5 members present", "With x5 members present."]]) {
    const graded = assess(`Noted [SO 1 (${gloss})].`, [so("1", body)]);
    assert.equal(graded.reasonCode, WITHHELD, body);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], body);
  }
  assert.equal(assess("Noted [SO 1 (7 days notice)].", [so("1", "Give 7 days notice.")]).reasonCode, "served");
});

test("List and count rule (b) CONSTRUCTED: a count is checked against its own label's section, not another label's", () => {
  // By-value rule made "twenty" equal "20", so the two sections now hold different values.
  const two = [so("1", "The quorum is 20 members."), so("2", "The House sits with thirty members.")];
  const graded = assess("Noted [SO 1 (thirty members)].", two);
  assert.equal(graded.reasonCode, WITHHELD);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"]);
  assert.equal(assess("Noted [SO 2 (thirty members)].", two).reasonCode, "served");
  assert.equal(assess("Noted [SO 2 (30 members)].", two).reasonCode, "served");
});

test("R-B5 CONSTRUCTED: a count after any subsection pin, lettered or roman, is withheld", () => {
  const s94 = so("94", "(a) A bill is read.\n(b) A report is made:\n(i) first, and\n(ii) second, and\n(iii) within the period of 6 days.");
  const s1 = so("1", "(a) A quorum is 20 members.\n(b) Other.");
  for (const [text, source] of [["Noted [SO 94(b)(iii) (6 days)].", s94], ["Noted [SO 94(b) (6 days)].", s94], ["Noted [SO 1(a) (20 members)].", s1], ["Noted [SO 1(a), 20 members].", s1]] as const) {
    const graded = assess(text, [source]);
    assert.equal(graded.reasonCode, WITHHELD, text);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded-pinpoint", "ungrounded-residue"], text);
  }
  assert.equal(assess("Noted [SO 1(a)].", [s1]).reasonCode, "served");
});

test("R-B4 CONSTRUCTED: with the current SO edition the comma-and list stays grounded", () => {
  for (const text of ["Under SO 1, 2, and 3 (2026) the House may sit.", "Noted [SO 1, 2, and 3 (2026)]."]) {
    const graded = assess(text, LIST);
    assert.equal(graded.reasonCode, "served", text);
    assert.deepEqual(graded.groundedCpk, ["SO 1", "SO 2", "SO 3"], text);
  }
});
