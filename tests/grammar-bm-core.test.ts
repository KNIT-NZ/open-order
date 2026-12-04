import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations, countClaimFailure, isCountOnlyBracket, segmentSectionText } from "../lib/citations/grammar";

// B-match: the shared prose and gloss count check. All inputs are CONSTRUCTED; none is row text.

const so = (n: string, body: string) => ({ citationLabel: `SO ${n}`, sectionContent: body });
const S1 = so("1", "(1) A committee must report within 40 working days.\n\n(2) The House may appoint up to three members to the panel.");
const check = (claim: string, authorities = [S1]) => countClaimFailure(claim, authorities);

test("B-match CONSTRUCTED: a true count with the same bound serves, in digits or words (same-bound and by-value rules)", () => {
  assert.equal(check("A committee must report within 40 working days [SO 1]."), null);
  assert.equal(check("A committee must report within forty working days [SO 1]."), null);
  assert.equal(check("Under SO 1, the House may appoint up to 3 members."), null);
  assert.equal(check("A committee reports promptly [SO 1]."), null);
});

test("B-match CONSTRUCTED: a wrong value, unit or label withholds", () => {
  assert.equal(check("A committee must report within 30 working days [SO 1]."), "no_match");
  assert.equal(check("A committee must report within 40 sitting days [SO 1]."), "no_match");
  assert.equal(check("A committee must report within 40 working days [SO 2].", [S1, so("2", "Other text.")]), "no_match");
});

test("B-match CONSTRUCTED: same-bound rule, a missing, different, extra or synonym bound withholds", () => {
  for (const claim of ["A committee must report in 40 working days [SO 1].", "A committee must report after 40 working days [SO 1].", "A committee must report within at most 40 working days [SO 1].", "A committee must report no later than 40 working days [SO 1].", "The House may appoint at least three members [SO 1].", "The House may appoint three members [SO 1]."]) {
    assert.notEqual(check(claim), null, claim);
  }
  assert.equal(check("The House may appoint three members [SO 3].", [so("3", "Notice is given 3 days before. The House may appoint up to three members.")]), "bounded");
});

test("B-match CONSTRUCTED: the negation list withholds on either side, formerly, previously and no longer included", () => {
  for (const word of ["not", "unless the House decides otherwise", "except for local bills", "formerly", "previously", "no longer", "other than urgent bills"]) {
    assert.equal(check(`A committee ${word} must report within 40 working days [SO 1].`), "negated", word);
  }
  for (const body of ["A committee must not report within 40 working days.", "A committee formerly had to report within 40 working days.", "A committee no longer reports within 40 working days.", "A committee previously reported within 40 working days."]) {
    assert.equal(check("A committee must report within 40 working days [SO 4].", [so("4", body)]), "negated", body);
  }
  assert.equal(check("A committee must report within 40 working days [SO 4].", [so("4", "(1) A committee must report within 40 working days.\nIt has no other duty.")]), null);
});

test("B-match CONSTRUCTED: count rule 1, a source sentence opening Subject to or saying if not dealt with is withheld", () => {
  const s = so("5", "(4) Subject to paragraph (5), a report lapses if not dealt with within 15 sitting days.");
  assert.notEqual(check("A report lapses within 15 sitting days [SO 5].", [s]), null);
  assert.equal(check("A report lapses within 15 sitting days [SO 5].", [so("5", "Subject to the Speaker, a report lapses within 15 sitting days.")]), "negated");
  assert.equal(check("A report lapses within 15 sitting days [SO 5].", [so("5", "A report lapses if not dealt with within 15 sitting days.")]), "negated");
});

test("B-match CONSTRUCTED: count rule 2, another number in the source sentence withholds, cross-references and years included", () => {
  for (const body of ["Under paragraph (1), debates total at least seven hours.", "Under section 114 of the Act 2019, debates total at least seven hours.", "Debates total at least seven hours and begin at 2 pm."]) {
    assert.equal(check("Debates total at least seven hours [SO 6].", [so("6", body)]), "other_number", body);
  }
  // The year here is a period scope, not another number. Under count rule (b) the claim must keep it.
  assert.equal(check("Debates total at least seven hours in each year [SO 6].", [so("6", "(2) Debates total at least seven hours in each year.")]), null);
  assert.equal(check("Debates total at least seven hours [SO 6].", [so("6", "(2) Debates total at least seven hours in each year.")]), "qualification");
});

test("B-match CONSTRUCTED: count rule 3, a list item is its own sentence and carries its lead-in", () => {
  const body = "(1) When a paper is referred,\u2014\n\n(a) it is printed:\n\n(b) the Minister must respond within 60 working days:\n\n(c) it is tabled.";
  const sentences = segmentSectionText(body).map((entry) => entry.sentence);
  assert.ok(sentences.includes("When a paper is referred,\u2014 the Minister must respond within 60 working days:"));
  assert.equal(check("When a paper is referred, the Minister must respond within 60 working days [SO 7].", [so("7", body)]), null);
  assert.equal(check("The Minister must respond within 60 working days [SO 7].", [so("7", body)]), "qualification");
  const negated = "(3) The House proceeds at once, unless\u2014\n(a) the Minister objects:\n(b) notice is given at least 24 hours before.";
  assert.equal(check("Notice is given at least 24 hours before [SO 7].", [so("7", negated)]), "negated");
  const numbered = "If a member is suspended under Standing Order 92, the period is\u2014\n(a) the day, and\n(b) the following days:\n(i) first, the next day, or\n(ii) second, 6 days, or\n(iii) third, 27 days.";
  assert.equal(check("A member is suspended for 27 days [SO 8].", [so("8", numbered)]), "other_number");
  assert.equal(check("A member is suspended for 27 days [SO 8].", [so("8", "The period is\u2014\n(a) first, 6 days, or\n(b) third, 27 days.")]), null);
});

test("B-match CONSTRUCTED: count rule 4, half is a fraction and withholds, as N/M does (FA-N3 side)", () => {
  const s = so("9", "The quorum is half of the membership.");
  assert.equal(check("Under SO 9, the quorum is half of the membership.", [s]), "fraction");
  assert.equal(check("Under SO 9, 1/3 of members form a quorum.", [s]), "fraction");
  assert.equal(check("A 1/3 share of members is needed under SO 9.", [s, { citationLabel: "1/3", sectionContent: "" }]), "fraction");
  assert.equal(check("Speakers' ruling 1/3 deals with leave.", [{ citationLabel: "1/3", sectionContent: "" }]), null);
});

test("B-match CONSTRUCTED: count rule 5, a bounded number with no unit is withheld", () => {
  assert.equal(check("Under SO 1, the House may appoint up to five Assistant Speakers."), "unitless");
  assert.equal(check("Under SO 1, the House may appoint up to three Assistant Speakers."), "unitless");
});

test("B-match CONSTRUCTED: count rule 6, a claim that drops a qualifying tail is withheld", () => {
  const s = so("10", "A committee must report within six months of referral or by such other time as fixed by the House.");
  assert.equal(check("A committee must report within six months of referral [SO 10].", [s]), "tail");
  assert.equal(check("A committee must report within six months of referral or by such other time as fixed by the House [SO 10].", [s]), null);
});

test("B-match CONSTRUCTED: count rule 7, a bracket gloss count passes the same sentence and negation rules", () => {
  const graded = (body: string, gloss: string) => assessCitations(`Noted [SO 11 (${gloss})].`, [so("11", body)]).reasonCode;
  assert.equal(graded("A member may speak for 10 minutes.", "ten minutes"), "served");
  assert.equal(graded("A member may not speak for 10 minutes.", "10 minutes"), "withheld_invalid_citations");
  assert.equal(graded("Under Standing Order 92, a member may speak for 10 minutes.", "10 minutes"), "withheld_invalid_citations");
  assert.equal(graded("A member may speak for 10 minutes. A reply is for 10 minutes.", "10 minutes"), "withheld_invalid_citations");
  assert.equal(graded("A member may speak for up to 10 minutes.", "up to 10 minutes"), "served");
  assert.equal(graded("A member may speak for up to 10 minutes.", "10 minutes"), "withheld_invalid_citations");
  assert.equal(graded("A member speaks for 10 minutes or such longer time as allowed.", "10 minutes"), "withheld_invalid_citations");
});

test("B-match CONSTRUCTED: L-15 two values of one unit in a claim sentence withhold, even when each is true", () => {
  const s = so("12", "A member may speak for 10 minutes.");
  assert.equal(check("A member may speak for 20 minutes [SO 12 (10 minutes)].", [s]), "two_values");
  assert.equal(check("A member may speak for 10 minutes [SO 12 (10 minutes)].", [s]), null);
  assert.equal(check("The panel has up to three members [SO 1]; if two members are nominated a vote is held [SO 13].", [S1, so("13", "If two members are nominated a vote is held.")]), "two_values");
});

test("B-match CONSTRUCTED: the label comes from the count's clause, then its sentence; two candidates withhold", () => {
  const s13 = so("13", "If two members are nominated a vote is held.");
  assert.equal(check("A committee must report within 40 working days [SO 1]; a vote is held [SO 13].", [S1, s13]), null);
  assert.equal(check("A committee must report within 40 working days [SO 1, SO 13].", [S1, s13]), "no_label");
  assert.equal(check("Under SO 1 and SO 13, a committee must report within 40 working days.", [S1, s13]), "no_label");
  assert.equal(check("SO 13 applies, and under SO 1 a committee must report within 40 working days [SO 13].", [S1, s13]), "no_label");
});

test("B-match CONSTRUCTED: a count in an uncited sentence, after a ruling label or a pinned label withholds (ruling-label rule, B-5)", () => {
  assert.equal(check("A committee must report within 40 working days. It is a duty [SO 1]."), "uncited");
  assert.equal(check("A member may speak for 10 minutes [SR 12/3].", [{ citationLabel: "12/3", sectionContent: "A member may speak for 10 minutes." }]), "sr");
  assert.equal(check("A committee must report within 40 working days [SO 1(1)]."), "pinned");
  assert.equal(check("Under SO 1(1), a committee must report within 40 working days."), "pinned");
  assert.equal(check("A committee must report within 40 working days [SO 1].", [so("1", "")]), "no_source");
});

test("B-match CONSTRUCTED: strict anchor rule, a claim keeps the anchor after the count and every procedural condition", () => {
  const anchor = so("14", "A report is due within three months of the reference having been made.");
  assert.equal(check("A report is due within three months of the reference [SO 14].", [anchor]), "qualification");
  assert.equal(check("A report is due within 3 months of the reference having been made [SO 14].", [anchor]), null);
  const condition = so("15", "If two members are nominated for election, a vote is held.");
  assert.equal(check("If two members are nominated, a vote is held [SO 15].", [condition]), "qualification");
  assert.equal(check("Under SO 15, if two members are nominated for election, a vote is held.", [condition]), null);
  const inline = so("16", "The Clerk may, after consultation with the Archivist, dispose of records more than three years old.");
  assert.equal(check("The Clerk may dispose of records more than three years old [SO 16].", [inline]), "qualification");
  assert.equal(check("The Clerk may, after consultation with the Archivist, dispose of records more than three years old [SO 16].", [inline]), null);
  assert.equal(assessCitations("Noted [SO 15 (two members)].", [condition]).reasonCode, "withheld_invalid_citations");
  assert.equal(check("The House may appoint up to three members [SO 1]."), null);
});

test("B-match CONSTRUCTED: clock-time rule, a prose clock time withholds, digits or words", () => {
  for (const claim of ["The House sits at 2 pm [SO 1].", "The House sits at two o'clock [SO 1].", "The House rises at 7:30 [SO 1].", "The House sits at noon [SO 1]."]) {
    assert.equal(check(claim), "clock", claim);
  }
});

test("B-match CONSTRUCTED: N/M alone in its own bracket is a ruling label, not a fraction", () => {
  const ruling = { citationLabel: "2/9", sectionContent: "", documentCorpus: "speakers_rulings" };
  assert.equal(check("Speakers' ruling 2/9 [2/9] lets the House sit.", [ruling]), null);
  assert.equal(check("A 2/9 share [2/9] lets the House sit.", [ruling]), "fraction");
});

test("Count-only bracket rule CONSTRUCTED: a count-only bracket is one with a count or fraction and no label", () => {
  for (const content of ["40 working days", "within forty working days", "2/3 majority", "half of the members"]) assert.equal(isCountOnlyBracket(content), true, content);
  for (const content of ["SO 1", "SO 1 (40 working days)", "2/9", "SR 2/3", "see above"]) assert.equal(isCountOnlyBracket(content), false, content);
});

test("B-match CONSTRUCTED: a ruling list is labels, not a fraction; a prose fraction still withholds", () => {
  const sr = [
    { citationLabel: "2/3", sectionContent: "", documentCorpus: "speakers_rulings" },
    { citationLabel: "2/4", sectionContent: "", documentCorpus: "speakers_rulings" },
    { citationLabel: "3/1", sectionContent: "", documentCorpus: "speakers_rulings" },
  ];
  assert.equal(countClaimFailure("Under SR 2/3 and 2/4 (2023) the House may sit.", sr), null);
  assert.equal(countClaimFailure("Noted [SR 2/3 and 2/4 (2023)].", sr), null);
  assert.equal(countClaimFailure("Noted [SR 2/3, 2/4 and 3/1 (2023)].", sr), null);
  assert.equal(countClaimFailure("Speakers' rulings 2/3 and 2/4 apply.", sr), null);
  assert.equal(countClaimFailure("Under SR 2/3, 2/4 of the members may sit.", sr), "fraction");
  assert.equal(countClaimFailure("A motion needs 2/3 support [SO 1].", [{ citationLabel: "SO 1", sectionContent: "A quorum is 20 members." }]), "fraction");
});

test("B-match CONSTRUCTED: a negation elsewhere in the source paragraph withholds (count rule 1)", () => {
  const so1 = (text: string) => [{ citationLabel: "SO 1", sectionContent: `1 Quorum\n${text}` }];
  assert.equal(countClaimFailure("A quorum is 20 members [SO 1].", so1("A quorum is 20 members. This does not apply in urgency.")), "negated");
  assert.equal(countClaimFailure("A quorum is 20 members [SO 1].", so1("A quorum is 20 members. This applies in urgency.")), null);
});

test("B-match CONSTRUCTED: an unbounded claim withholds when a comparator near the source count bounds it (B-2, B-3)", () => {
  const so1 = (text: string) => [{ citationLabel: "SO 1", sectionContent: `1 Quorum\n${text}` }];
  assert.equal(countClaimFailure("A quorum is 20 members [SO 1].", so1("The minimum quorum is 20 members.")), "bounded");
  assert.equal(countClaimFailure("A quorum is 20 members [SO 1].", so1("A quorum is, at the least, 20 members.")), "bounded");
  assert.equal(countClaimFailure("A quorum is 20 members [SO 1].", so1("A quorum is 20 members.")), null);
});

test("B-match CONSTRUCTED: count rule (b), a period scope after the count is an anchor under strict anchor rule", () => {
  const so82 = [{ citationLabel: "SO 82", sectionContent: "82 Sittings\n(3) The programme must\u2014\n(a) require the House to sit,\u2014\n(ii) for a total of about 84 days in the calendar year, and" }];
  assert.equal(countClaimFailure("The House may sit [SO 82 (about 84 days)].", so82), "qualification");
  assert.equal(countClaimFailure("The House sits for a total of about 84 days in the calendar year [SO 82].", so82), null);
  const so9 = (text: string) => [{ citationLabel: "SO 9", sectionContent: `9 Sessions\n${text}` }];
  for (const scope of ["in each session", "during the financial year", "per year", "in any parliamentary term"]) {
    assert.equal(countClaimFailure("A member may ask 12 questions [SO 9].", so9(`A member may ask 12 questions ${scope}.`)), "qualification", scope);
    assert.equal(countClaimFailure(`A member may ask 12 questions ${scope} [SO 9].`, so9(`A member may ask 12 questions ${scope}.`)), null, scope);
  }
  // Narrow: other words after the count are not period scopes.
  assert.equal(countClaimFailure("A member may ask 12 questions [SO 9].", so9("A member may ask 12 questions in the House.")), null);
});

test("B-match CONSTRUCTED: count rule (d), an added or dropped restrictive referent before the count withholds", () => {
  const row = (text: string) => [{ citationLabel: "SO 9", sectionContent: `9 Speeches\n${text}` }];
  const src = row("Member moving motion: 10 minutes\nEach other member: 5 minutes\nWhole debate: 1 hour");
  assert.equal(countClaimFailure("Each member: 5 minutes [SO 9].", src), "referent");
  assert.equal(countClaimFailure("Each other member: 5 minutes [SO 9].", src), null);
  assert.equal(countClaimFailure("Each remaining member may speak for 5 minutes [SO 9].", row("Each member may speak for 5 minutes.")), "referent");
  assert.equal(countClaimFailure("Each member may speak for 5 minutes [SO 9].", row("Each such member may speak for 5 minutes.")), "referent");
  assert.equal(countClaimFailure("Each such member may speak for 5 minutes [SO 9].", row("Each such member may speak for 5 minutes.")), null);
  assert.equal(countClaimFailure("Each member may speak for up to 5 minutes [SO 9].", row("Each other member may speak for up to 5 minutes.")), "referent");
  // Narrow: a referent word after the count, far before it, or in the lead-in, is not compared.
  assert.equal(countClaimFailure("The statement covers the next 12 months [SO 9].", row("The statement sets out other policy intentions for the next 12 months.")), null);
  assert.equal(countClaimFailure("The statement sets out policy intentions for the next 12 months [SO 9].", row("The statement sets out other policy intentions for the next 12 months.")), null);
  assert.equal(countClaimFailure("A member may speak for 5 minutes [SO 9].", row("A member may speak for 5 minutes on any other matter.")), null);
  assert.equal(countClaimFailure("Members may speak for 5 minutes [SO 9].", row("(1) For such debates,\u2014\n(a) members may speak for 5 minutes.")), null);
});
