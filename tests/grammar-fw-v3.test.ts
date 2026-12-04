import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations, rewriteByGrammar } from "../lib/citations/grammar";

// List and count rule (FW head v3): list years, mixed lists and counts checked against the cited text.
// All inputs are CONSTRUCTED; none is row text.

const so = (n: number, body: string) => ({ citationLabel: `SO ${n}`, sectionContent: `${n} Heading\n${body}` });
const SO1 = so(1, "The quorum of the House is 20 members.");
const SO2 = so(2, "The House sits for 3 days. Notice is given 3 working days before.");
const SO3 = so(3, "A motion is decided by a vote.");
const SR = { citationLabel: "2/3", sectionContent: "Ruling 2/3. A member must be heard." };
const ALL = [SO1, SO2, SO3, SR];
const WITHHELD = "withheld_invalid_citations";

function assess(text: string, authorities = ALL) {
  return assessCitations(text, authorities);
}

test("List and count rule (1) CONSTRUCTED: a mixed standing-order and ruling list followed by a year is withheld, current or not", () => {
  for (const bracket of ["[SO 1 and SR 2/3 (2023)]", "[SR 2/3 and SO 1 (2023)]", "[SO 1 and SR 2/3 (2026)]", "[SO 1, SR 2/3 (2026)]"]) {
    const graded = assess(`Noted ${bracket}.`);
    assert.equal(graded.reasonCode, WITHHELD, bracket);
    assert.deepEqual(graded.groundedCpk, [], bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-edition", "ungrounded-edition"], bracket);
  }
  const apart = assess("SO 1 applies. SR 2/3 (2023) also applies.");
  assert.equal(apart.reasonCode, "served");
  assert.deepEqual(apart.groundedCpk, ["R 2/3", "SO 1"]);
  const control = assess("Noted [SO 1 and SR 2/3].");
  assert.equal(control.reasonCode, "served");
  assert.deepEqual(control.groundedCpk, ["R 2/3", "SO 1"]);
});

test("List and count rule (2) CONSTRUCTED: a prose list with a non-current year withholds every label, with the existing placeholder only", () => {
  const text = "Under SO 1 and 2 (2023) the House may sit.";
  const graded = assess(text);
  assert.equal(graded.reasonCode, "rewritten");
  assert.deepEqual(graded.groundedCpk, []);
  assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-edition", "ungrounded-edition"]);
  assert.equal(rewriteByGrammar(text, graded).text, "Under a provision [citation not verified] and a provision [citation not verified] the House may sit.");
  const separate = assess("Under SO 1 [SO 1] and 2 (2023) the House may sit.");
  assert.deepEqual(separate.groundedCpk, ["SO 1"]);
  assert.deepEqual(separate.ruleCodes.parts, ["ungrounded-edition", "grounded", "ungrounded-edition"]);
});

test("List and count rule (3) CONSTRUCTED: a prose list with the current year keeps the qualifier, with no text change", () => {
  const graded = assess("Under SO 1 and 2 (2026) the House may sit.");
  assert.equal(graded.reasonCode, "served");
  assert.deepEqual(graded.groundedCpk, ["SO 1", "SO 2"]);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded", "grounded", "grounded-qualifier"]);
});

test("List and count rule (4) CONSTRUCTED: an in-force date after a list grounds no label beyond main's set", () => {
  for (const text of ["Noted [SO 1 and 2 (as at 2 October 2026)].", "Under SO 1 and 2 (as at 2 October 2026) the House may sit."]) {
    const graded = assess(text);
    assert.equal(graded.reasonCode, "served", text);
    assert.deepEqual(graded.groundedCpk, ["SO 1", "SO 2"], text);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "grounded", "grounded-qualifier"], text);
  }
});

test("List and count rule (5) CONSTRUCTED: an old year after a list withholds every label; an Act year keeps main's behaviour", () => {
  for (const text of ["Noted [SO 1 and 2 (1985)].", "Under SO 1 and 2 (1985) the House may sit."]) {
    const graded = assess(text);
    assert.deepEqual(graded.groundedCpk, [], text);
    assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-edition", "ungrounded-edition"], text);
  }
  const act = assess("Under SO 1 and the Electoral Act (1993) the House may sit.");
  // The Act year is still not read as an edition of SO 1; the named Act itself is an authority Open Order does
  // not hold, so its mention is withheld by the placeholder rewrite.
  assert.equal(act.reasonCode, "rewritten");
  assert.deepEqual(act.groundedCpk, ["SO 1"]);
  assert.deepEqual(act.ruleCodes.parts, ["grounded", "ungrounded-not-held"]);
  const bracket = assess("Noted [Electoral Act 1993].");
  assert.equal(bracket.reasonCode, WITHHELD);
  assert.deepEqual(bracket.ruleCodes.parts, ["ungrounded-not-held"]);
});

test("List and count rule (6) CONSTRUCTED: a non-current year after a range covers the whole range", () => {
  for (const text of ["Noted [SO 1 to 3 (2023)].", "Noted [SO 1-3 (2023)].", "Under SO 1 to 3 (2023) the House may sit."]) {
    const graded = assess(text);
    assert.notEqual(graded.reasonCode, "served", text);
    assert.deepEqual(graded.groundedCpk, [], text);
    assert.ok(graded.ruleCodes.parts.every((code: string) => code === "ungrounded-edition"), text);
  }
});

test("List and count rule (7) CONSTRUCTED: a count that the cited text contradicts is withheld, digits or words", () => {
  for (const bracket of ["[SO 1 (5 members)]", "[SO 1 (five members)]", "[SO 1, 5 members]"]) {
    const graded = assess(`Noted ${bracket}.`);
    assert.equal(graded.reasonCode, WITHHELD, bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], bracket);
  }
  for (const bracket of ["[SO 1 (20 members)]", "[SO 1, 20 members]"]) {
    const graded = assess(`Noted ${bracket}.`);
    assert.equal(graded.reasonCode, "served", bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "quantity"], bracket);
  }
  // By-value rule (reverses v3's exact-form rule): digits and words are equal by value, either way round.
  assert.equal(assess("Noted [SO 1 (twenty members)].").reasonCode, "served");
  const words = [so(2, "The House sits with twenty members.")];
  assert.equal(assess("Noted [SO 2 (twenty members)].", words).reasonCode, "served");
  assert.equal(assess("Noted [SO 2 (20 members)].", words).reasonCode, "served");
  assert.equal(assess("Noted [SO 2 (21 members)].", words).reasonCode, WITHHELD);
  const none = assess("Noted [SO 1 (20 members)].", [{ citationLabel: "SO 1", sectionContent: "" }]);
  assert.equal(none.reasonCode, WITHHELD);
});

test("List and count rule (8) CONSTRUCTED: a time count needs the same number and the full unit phrase in the cited text", () => {
  assert.equal(assess("Noted [SO 2 (3 days)].").reasonCode, "served");
  // Strict anchor rule: the source says "3 working days before", so a gloss that drops "before" is withheld.
  assert.equal(assess("Noted [SO 2 (3 working days)].").reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 2 (3 working days before)].").reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (3 days)].").reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 3 (3 working days)].", [so(3, "The House sits for 3 days.")]).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 3 (3 days)].", [so(3, "Notice is given 3 working days before.")]).reasonCode, WITHHELD);
});

test("List and count rule (9) CONSTRUCTED: a leading zero or an implausible count is withheld even when the text has it", () => {
  assert.equal(assess("Noted [SO 1 (05 members)].", [so(1, "The quorum is 5 members.")]).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (2023 members)].", [so(1, "A list of 2023 members.")]).reasonCode, WITHHELD);
});

test("List and count rule (10) CONSTRUCTED: ordinals and percentages in a gloss are withheld", () => {
  for (const [bracket, body] of [["[SO 1 (5th member)]", "The 5th member."], ["[SO 1 (fifth member)]", "The fifth member."], ["[SO 1 (5 per cent)]", "A vote of 5 per cent."], ["[SO 1 (five per cent)]", "A vote of five per cent."]]) {
    const graded = assess(`Noted ${bracket}.`, [so(1, body)]);
    assert.equal(graded.reasonCode, WITHHELD, bracket);
  }
});

test("List and count rule (b) CONSTRUCTED: a count with a comparator is withheld, even when the section has the phrase verbatim", () => {
  const phrases = ["fewer than 20 members", "up to 20 members", "at least 20 members", "20 or more members", "not less than 20 members", "within 3 days", "no later than 3 days", "more than 20 members", "not more than 20 members", "about 20 members", "beyond 3 days", "20 members or fewer"];
  const source = [so(1, phrases.map((phrase) => `The rule covers ${phrase}.`).join(" "))];
  for (const phrase of phrases) {
    const graded = assess(`Noted [SO 1 (${phrase})].`, source);
    assert.equal(graded.reasonCode, WITHHELD, phrase);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], phrase);
  }
  assert.equal(assess("Noted [SO 1, at least 20 members].", source).reasonCode, WITHHELD);
  // The section only bounds the count, so the bare count is not in it either.
  assert.equal(assess("Noted [SO 1 (20 members)].", source).reasonCode, WITHHELD);
});

test("List and count rule (b) CONSTRUCTED: a bare count the section only states with a comparator is withheld", () => {
  const bounded = ["If fewer than 20 members are present the House adjourns.", "The report is due not more than 60 working days after.", "The House may appoint up to three members.", "A party with at least six members of Parliament.", "Sittings for a total of about 84 days.", "No postponement beyond one month.", "A quorum is 20 members or more."];
  const glosses = ["20 members", "60 working days", "three members", "six members", "84 days", "one month", "20 members"];
  bounded.forEach((body, index) => {
    const graded = assess(`Noted [SO 1 (${glosses[index]})].`, [so(1, body)]);
    assert.equal(graded.reasonCode, WITHHELD, glosses[index]);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], glosses[index]);
  });
  // B-match: the count must be in exactly one sentence of the section, so two sentences with it withhold.
  const both = [so(1, "If fewer than 20 members are present the House adjourns. The quorum is 20 members.")];
  assert.equal(assess("Noted [SO 1 (20 members)].", both).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 members)].", [so(1, "The quorum is 20 members.")]).reasonCode, "served");
});

test("List and count rule (10) CONSTRUCTED: an ordinal with a unit in a gloss is withheld, even when the section has it", () => {
  const source = [so(1, "The report is due on the third working day. The second day follows.")];
  for (const bracket of ["[SO 1 (third working day)]", "[SO 1 (second day)]", "[SO 1 (3rd working day)]"]) {
    const graded = assess(`Noted ${bracket}.`, source);
    assert.equal(graded.reasonCode, WITHHELD, bracket);
    assert.deepEqual(graded.ruleCodes.parts, ["grounded", "ungrounded-residue"], bracket);
  }
});

test("List and count rule (b) CONSTRUCTED: a count written with other words is served only when the whole phrase is in the section", () => {
  const source = [so(1, "The quorum is 20 members present.")];
  assert.equal(assess("Noted [SO 1 (20 members present)].", source).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (20 members absent)].", source).reasonCode, WITHHELD);
});

test("List and count rule (b) CONSTRUCTED: letter case and form do not matter, but unit and comparators still do", () => {
  // By-value rule: form no longer matters; B-match: the count is in one sentence only.
  const source = [so(1, "The quorum is 20 Members present.")];
  assert.equal(assess("Noted [SO 1 (20 members present)].", source).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (20 MEMBERS PRESENT)].", source).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (20 members)].", source).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (twenty members)].", source).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (Twenty Members)].", source).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (twenty members present)].", source).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (20 MPs present)].", source).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 members)].", [so(1, "The quorum is 20 Members present. Twenty Members may sit.")]).reasonCode, WITHHELD);
  // Same-bound rule: an identical bound serves; the bound missing from the gloss withholds.
  const bounded = [so(1, "Up To 20 Members may sit.")];
  assert.equal(assess("Noted [SO 1 (up to 20 members)].", bounded).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (up to twenty members)].", bounded).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (at most 20 members)].", bounded).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 members)].", bounded).reasonCode, WITHHELD);
});

test("List and count rule (b) CONSTRUCTED: a fraction or majority after a label is withheld, like a percentage", () => {
  const source = [so(1, "A 2/3 majority is needed. A two-thirds majority is needed. A majority of 5 members is needed.")];
  for (const bracket of ["[SO 1 (2/3 majority)]", "[SO 1, 2/3 majority]", "[SO 1 (two-thirds majority)]", "[SO 1 (majority of 5 members)]"]) {
    const graded = assess(`Noted ${bracket}.`, source);
    assert.equal(graded.reasonCode, WITHHELD, bracket);
    assert.equal(graded.ruleCodes.parts.at(-1), "ungrounded-residue", bracket);
  }
});

test("List and count rule (b) CONSTRUCTED: a count in a nested bracket is withheld", () => {
  const two = [SO1, so(2, "The House sits with 5 members.")];
  for (const bracket of ["[SO 1 (see SO 2 (5 members))]", "[SO 2 (quorum (5 members))]", "[SO 2 ((5 members))]", "[SO 2 [5 members]]", "[SO 1 [2/3 majority]]"]) {
    const graded = assess(`Noted ${bracket}.`, two);
    assert.equal(graded.reasonCode, WITHHELD, bracket);
    assert.ok(graded.ruleCodes.parts.includes("ungrounded-residue"), bracket);
  }
  assert.equal(assess("Noted [SO 2 (5 members)].", two).reasonCode, "served");
  // Two brackets side by side are not nested.
  assert.equal(assess("Noted [SO 2] [5 members].", two).reasonCode, "served");
});

test("List and count rule (b) CONSTRUCTED: MPs and members are different units", () => {
  const members = [so(1, "The quorum is 20 members.")];
  const mps = [so(1, "The quorum is 20 MPs.")];
  assert.equal(assess("Noted [SO 1 (20 MPs)].", members).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 members)].", mps).reasonCode, WITHHELD);
  assert.equal(assess("Noted [SO 1 (20 MPs)].", mps).reasonCode, "served");
  assert.equal(assess("Noted [SO 1 (20 members)].", members).reasonCode, "served");
});

test("List and count rule (b) CONSTRUCTED: a count is checked against the section of the label it follows only", () => {
  const two = [SO1, so(2, "The House sits with twenty members.")];
  const own = assess("Noted [SO 2 and SO 1 (twenty members)].", two);
  assert.equal(own.reasonCode, WITHHELD);
  assert.deepEqual(own.ruleCodes.parts, ["grounded", "grounded", "ungrounded-residue"]);
  const before = assess("Noted [20 members, SO 1].");
  assert.equal(before.reasonCode, WITHHELD);
  assert.deepEqual(before.ruleCodes.parts, ["ungrounded-residue", "grounded"]);
  assert.equal(assess("Under SO 1, 5 members form a quorum.").reasonCode, "served");
});

test("List and count rule (2) CONSTRUCTED: a non-current year after a list of rulings or separately prefixed labels binds every label", () => {
  const rulings = [{ citationLabel: "2/3", sectionContent: "Ruling 2/3." }, { citationLabel: "4/5", sectionContent: "Ruling 4/5." }];
  for (const text of ["Noted [SR 2/3 and 4/5 (2019)].", "Under SR 2/3 and 4/5 (2019) the House may sit."]) {
    const graded = assess(text, rulings);
    assert.deepEqual(graded.groundedCpk, [], text);
    assert.deepEqual(graded.ruleCodes.parts, ["ungrounded-edition", "ungrounded-edition"], text);
  }
  const current = assess("Noted [SR 2/3 and 4/5 (2023)].", rulings);
  assert.equal(current.reasonCode, "served");
  assert.deepEqual(current.ruleCodes.parts, ["grounded", "grounded", "grounded-qualifier"]);
  // Separately prefixed labels: the year covers every label too.
  const prefixed = assess("Noted [SO 1 and SO 2 (2019)].");
  assert.deepEqual(prefixed.groundedCpk, []);
  assert.deepEqual(prefixed.ruleCodes.parts, ["ungrounded-edition", "ungrounded-edition"]);
  assert.deepEqual(assess("Noted [SO 1 and SO 2 (2026)].").ruleCodes.parts, ["grounded", "grounded", "grounded-qualifier"]);
});

test("List and count controls CONSTRUCTED: a current year after a grouped range keeps the main grading (v1.x)", () => {
  const range = [4, 5, 6, 7, 8].map((n) => so(n, "Text."));
  const graded = assess("Noted [SO 4-8 (2026)].", range);
  assert.equal(graded.reasonCode, WITHHELD);
  assert.deepEqual(graded.ruleCodes.parts, ["grounded", "grounded", "grounded-qualifier", "ungrounded-residue"]);
});

test("List and count controls CONSTRUCTED: q22-04 shape and a fraction comma form are withheld, a bare count bracket keeps main's grading", () => {
  assert.equal(assess("Noted [SO 1 (2 or more members)].", [so(1, "2 or more members.")]).reasonCode, WITHHELD);
  // A bracketed count with no citation label keeps main's grading (deferred to v1.x).
  assert.equal(assess("A quorum is [5 members].").reasonCode, "served_no_authority");
  assert.equal(assess("Noted [SO 1, 2/3 majority].").reasonCode, WITHHELD);

});
