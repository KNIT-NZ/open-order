// Synthetic provisions only. Evaluation case identifiers are not stored here.
import assert from "node:assert/strict";
import test from "node:test";
import { checkFidelityStructure, FIDELITY_STRUCTURE_ENV } from "../lib/ai/fidelity-structure";

const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";

function check(answer: string, content: string, label = "SO 1") {
  return checkFidelityStructure({
    answerText: `Bottom line:\n${answer} [${label}].`,
    authorities: [{ citationLabel: label, sectionContent: content, documentCorpus: "standing_orders" }],
  });
}

test("the selector is off unless it is exactly 1, and off does not start the parser", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[PARSER_ENV] = "false";
    for (const value of [undefined, "", "0", "true", "yes"]) {
      if (value === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
      else process.env[FIDELITY_STRUCTURE_ENV] = value;
      const result = check("The Speaker must suspend the sitting", "The Speaker must suspend the sitting if grave disorder arises.");
      assert.deepEqual(result, { ok: true, claims: 0, codes: [] });
    }
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("a when, where, or other-than source is withheld when the condition is dropped", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const when = "When several bills are committed together, the Government takes them in the order it chooses.";
    assert.equal(check("The Government takes them in the order it chooses", when).ok, false);
    assert.equal(check(when.slice(0, -1), when).ok, true);
    const where = "The committee sits where the Speaker allows the sitting.";
    assert.equal(check("The committee sits", where).ok, false);
    const other = "The proceedings other than during a hearing are not open.";
    assert.equal(check("The proceedings are not open", other).ok, false);
    const plain = check("The bells ring at noon", "The bells ring at noon.");
    assert.equal(plain.ok, true);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("the structure check keeps a faithful claim and withholds each named structural drop", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    // A ready OPEN_ORDER_DEPENDENCY_PARSER is the interpreter these checks use.
    // When it is unset, the bundled lookup runs. A kept faithful claim shows that a parser ran.

    const condition = "The Speaker must suspend the sitting if grave disorder arises in the House.";
    assert.equal(check("The Speaker must suspend the sitting", condition).ok, false);
    assert.equal(check("The Speaker must suspend the sitting if grave disorder arises in the House", condition).ok, true);
    assert.equal(check("The Speaker suspends the sitting if grave disorder arises in the House", condition).codes[0], "fidelity_duty");

    const neighbour = "If grave disorder arises.\n\nThe Speaker must suspend the sitting.";
    assert.equal(check("The Speaker must suspend the sitting", neighbour).ok, false);
    assert.equal(check("If grave disorder arises, the Speaker must suspend the sitting", neighbour).ok, true);

    const joined = "If the House is adjourned and an emergency has occurred and it is necessary for arrangements to be made, the Speaker may postpone the sitting.";
    assert.equal(check("If the House is adjourned and an emergency has occurred, the Speaker may postpone the sitting", joined).ok, false);
    assert.equal(check("If the House is adjourned and an emergency has occurred and it is necessary for arrangements to be made, the Speaker may postpone the sitting", joined).ok, true);

    const only = "A motion may be moved only if notice of it appears on the Order Paper.";
    assert.equal(check("A motion may be moved if notice of it appears on the Order Paper", only).ok, false);
    const except = "The Speaker must suspend the sitting except when the House is in committee.";
    assert.equal(check("The Speaker must suspend the sitting when the House is in committee", except).ok, false);

    const provided = "The Speaker may postpone the sitting, provided that a sitting is not postponed for more than seven days.";
    assert.equal(check("The Speaker may postpone the sitting", provided).ok, false);
    const long = "A member may cast a proxy vote, as long as the member has been given authority to do so.";
    assert.equal(check("A member may cast a proxy vote", long).ok, false);
    assert.equal(check("A member may cast a proxy vote, as long as the member has been given authority to do so", long).ok, true);

    const unaligned = "If the House does not agree to the motion, a nomination does not require written notice.";
    assert.equal(check("The permission of the Speaker.", unaligned).ok, false);

    const delivered = "Following the speech, written notice of the instruction must be delivered to the Clerk.";
    assert.equal(check("Following the speech, written notice of the instruction is delivered to the Clerk", delivered).codes[0], "fidelity_duty");
    const scheduled = "The matter is to be included in a local bill rather than a finance bill.";
    assert.equal(check("The matter may be included in a local bill rather than a finance bill", scheduled).codes[0], "fidelity_duty");

    const earlier = "The proceedings other than during the hearing of evidence are not open to the public and remain strictly confidential until the committee reports.";
    assert.equal(check("The proceedings remain strictly confidential until the committee reports", earlier).ok, false);

    const lead = "If an instruction relates only to the time for report,—\n\n(a) the member must, on moving the motion, inform the House.";
    assert.equal(check("The member must, on moving the motion, inform the House", lead, "SO 9").ok, false);
    assert.equal(check("If an instruction relates only to the time for report, the member must, on moving the motion, inform the House", lead, "SO 9").ok, true);

    const bare = "The Speaker must suspend the sitting provided grave disorder arises.";
    assert.equal(check("The Speaker must suspend the sitting", bare).ok, false);
    assert.equal(check("The Speaker must suspend the sitting provided grave disorder arises", bare).ok, true);
    const participle = "The information provided is confidential.";
    assert.equal(check("The information is confidential", participle).ok, true);

    const nonfinite = "The Speaker must suspend the sitting if grave disorder and unrest arise.";
    assert.equal(check("The Speaker must suspend the sitting if grave disorder arises", nonfinite).ok, false);
    assert.equal(check("The Speaker must suspend the sitting if grave disorder and unrest arise", nonfinite).ok, true);

    const movedSource = "The Speaker must suspend the sitting and the member must rise except during a division.";
    const moved = "The Speaker must suspend the sitting except during a division and the member must rise.";
    assert.equal(check(moved, movedSource).ok, false);
    assert.equal(check(movedSource.slice(0, -1), movedSource).ok, true);

    const commaProvided = "The Speaker must suspend the sitting, provided grave disorder arises.";
    assert.equal(check("The Speaker must suspend the sitting", commaProvided).ok, false);
    assert.equal(check("The Speaker must suspend the sitting, provided grave disorder arises", commaProvided).ok, true);
    const existential = "The Speaker must suspend the sitting provided there is grave disorder.";
    assert.equal(check("The Speaker must suspend the sitting", existential).ok, false);
    assert.equal(check("The Speaker must suspend the sitting provided there is grave disorder", existential).ok, true);

    const nested = "The Speaker must suspend the sitting except during a division, a prayer and a count.";
    assert.equal(check("The Speaker must suspend the sitting except during a division and a prayer", nested).ok, false);
    assert.equal(check("The Speaker must suspend the sitting except during a division, a prayer and a count", nested).ok, true);

    const participleIf = "The information provided is confidential if members agree.";
    assert.equal(check("The information provided is confidential if members agree", participleIf).ok, true);
    assert.equal(check("The information is confidential if members agree", participleIf).ok, true);
    assert.equal(check("The information provided is confidential", participleIf).ok, false);
    const papers = "The papers, provided by the Clerk, are confidential if members agree.";
    assert.equal(check("The papers, provided by the Clerk, are confidential if members agree", papers).ok, true);
    assert.equal(check("The papers are confidential if members agree", papers).ok, true);
    assert.equal(check("The Clerk provided the papers", "The Clerk provided the papers.").ok, true);
    assert.equal(check("The report was provided yesterday", "The report was provided yesterday.").ok, true);

    const members = "The committee may sit provided there are three members present.";
    assert.equal(check("The committee may sit", members).ok, false);
    assert.equal(check("The committee may sit provided there are three members present", members).ok, true);
    const unrest = "The Speaker must suspend the sitting provided grave disorder and unrest arise.";
    assert.equal(check("The Speaker must suspend the sitting provided grave disorder arises", unrest).ok, false);
    assert.equal(check("The Speaker must suspend the sitting provided grave disorder and unrest arise", unrest).ok, true);
    const dashed = "The Speaker must suspend the sitting — provided grave disorder arises.";
    assert.equal(check("The Speaker must suspend the sitting", dashed).ok, false);
    assert.equal(check("The Speaker must suspend the sitting — provided grave disorder arises", dashed).ok, true);
    const rung = "The Speaker must suspend the sitting — provided the bells are rung.";
    assert.equal(check("The Speaker must suspend the sitting", rung).ok, false);
    assert.equal(check("The Speaker must suspend the sitting — provided the bells are rung", rung).ok, true);
    const present = "The Speaker must suspend the sitting — provided members are present.";
    assert.equal(check("The Speaker must suspend the sitting", present).ok, false);
    assert.equal(check("The Speaker must suspend the sitting — provided members are present", present).ok, true);

    const both = "The Speaker must suspend the sitting provided the Speaker adjourns and suspends the sitting.";
    assert.equal(check("The Speaker must suspend the sitting provided the Speaker adjourns", both).ok, false);
    assert.equal(check("The Speaker must suspend the sitting provided the Speaker adjourns and suspends the sitting", both).ok, true);
    const infinitive = "The Speaker must suspend the sitting if the House votes to adjourn and to suspend.";
    assert.equal(check("The Speaker must suspend the sitting if the House votes to adjourn", infinitive).ok, false);
    assert.equal(check("The Speaker must suspend the sitting if the House votes to adjourn or to suspend", "The Speaker must suspend the sitting if the House votes to adjourn or to suspend.").ok, true);
    assert.equal(check("The Speaker must suspend the sitting if the House votes to adjourn", "The Speaker must suspend the sitting if the House votes to adjourn or to suspend.").ok, false);
    const gerund = "The Speaker must suspend the sitting if a member keeps interrupting debate and obstructing proceedings.";
    assert.equal(check("The Speaker must suspend the sitting if a member keeps interrupting debate", gerund).ok, false);
    const manner = "The Speaker must suspend the sitting if a member speaks badly and offensively.";
    assert.equal(check("The Speaker must suspend the sitting if a member speaks badly", manner).ok, false);
    assert.equal(check("The Speaker must suspend the sitting if a member speaks loudly", "The Speaker must suspend the sitting if a member speaks loudly and rudely.").ok, false);
    const prayers = "The Speaker must suspend the sitting except during a division and after prayers.";
    assert.equal(check("The Speaker must suspend the sitting except during a division", prayers).ok, false);
    assert.equal(check("The Speaker must suspend the sitting except during a division and after prayers", prayers).ok, true);

    const yesterday = "The information provided yesterday is confidential if members agree.";
    assert.equal(check("The information provided yesterday is confidential if members agree", yesterday).ok, true);
    assert.equal(check("The information is confidential if members agree", yesterday).ok, true);
    assert.equal(check("The information provided yesterday is confidential", yesterday).ok, false);
    const quiet = "The papers, provided quietly, are confidential if members agree.";
    assert.equal(check("The papers are confidential if members agree", quiet).ok, true);

    const rises = "The House rises provided the Speaker adjourns and suspends the sitting.";
    assert.equal(check("The House rises", rises).ok, false);
    assert.equal(check("The House rises provided the Speaker adjourns and suspends the sitting", rises).ok, true);
    const acts = "The Clerk must act provided the Speaker adjourns and suspends the sitting.";
    assert.equal(check("The Clerk must act", acts).ok, false);
    assert.equal(check("The Clerk provided the papers", "The Clerk provided the papers.").ok, true);

    const inverted = "The Speaker must suspend the sitting, provided arises grave disorder.";
    assert.equal(check("The Speaker must suspend the sitting", inverted).ok, false);
    assert.equal(check("The Speaker must suspend the sitting, provided arises grave disorder", inverted).ok, true);
    const being = "The Speaker must suspend the sitting, provided being necessary.";
    assert.equal(check("The Speaker must suspend the sitting", being).ok, false);
    assert.equal(check("The Speaker must suspend the sitting, provided being necessary", being).ok, true);

    const decides = "The Clerk must act provided the Speaker decides to adjourn and to suspend.";
    assert.equal(check("The Clerk must act provided the Speaker decides to adjourn", decides).ok, false);
    assert.equal(check("The Clerk must act provided the Speaker decides to adjourn and to suspend", decides).ok, true);
    const behaves = "The member must withdraw provided the member behaves badly and offensively.";
    assert.equal(check("The member must withdraw provided the member behaves badly", behaves).ok, false);

    const division = "The division continues if members request a vote and a division.";
    assert.equal(check("The division continues if members request a vote", division).ok, false);
    const report = "The Speaker must table the papers if members request a report and the papers.";
    assert.equal(check("The Speaker must table the papers if members request a report", report).ok, false);
    const disorderly = "A disorderly member must withdraw if the member is offensive and disorderly.";
    assert.equal(check("A disorderly member must withdraw if the member is offensive", disorderly).ok, false);
    const committee = "The committee sits except during prayers and a committee.";
    assert.equal(check("The committee sits except during prayers", committee).ok, false);
    const pronouns = "The Clerk must act if the Speaker asks them and us.";
    assert.equal(check("The Clerk must act if the Speaker asks them", pronouns).ok, false);
    assert.equal(check("The Clerk must act if the Speaker asks them and us", pronouns).ok, true);

    const whenever = "The Speaker is responsible for ruling whenever any question arises as to the interpretation of a Standing Order.";
    assert.equal(check(whenever.slice(0, -1), whenever).ok, true);
    const where = "If the Government intends for the treaty to be implemented through a bill, the committee must draw this to the attention of the House.";
    assert.equal(check("The committee must draw this to the attention of the House in cases where the Government plans to implement the treaty by a bill", where).ok, true);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("a leading or finite provided keeps the duties outside its own clause", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const lead = "Provided there is grave disorder, the Speaker must suspend the sitting.";
    assert.equal(check("The Speaker must suspend the sitting", lead).ok, false);
    assert.equal(check("Provided there is grave disorder, the Speaker must suspend the sitting", lead).ok, true);
    const arises = "Provided grave disorder arises, the Speaker must suspend the sitting.";
    assert.equal(check("The Speaker must suspend the sitting", arises).ok, false);
    const agrees = "Provided the House agrees, the Clerk must act.";
    assert.equal(check("The Clerk must act", agrees).ok, false);
    const that = "Provided that the House agrees, the Clerk must act.";
    assert.equal(check("The Clerk must act", that).ok, false);
    assert.equal(check("Provided that the House agrees, the Clerk must act", that).ok, true);

    const finite = "The Clerk provided the papers if members agree.";
    assert.equal(check("The Clerk provided the papers", finite).ok, false);
    assert.equal(check("The Clerk provided the papers if members agree", finite).ok, true);
    const split = "The papers provided; yesterday the Clerk tabled them if members agree.";
    assert.equal(check("The papers provided; yesterday the Clerk tabled them", split).ok, false);
    const closed = "The papers — provided yesterday — provided the Speaker agrees, are confidential.";
    assert.equal(check("The papers — provided yesterday — are confidential", closed).ok, false);
    const parenthetical = "The papers (provided yesterday) provided the Speaker agrees are confidential.";
    assert.equal(check("The papers (provided yesterday) are confidential", parenthetical).ok, false);
    const inside = "The Clerk must table what was provided yesterday if members agree.";
    assert.equal(check("The Clerk must table what was provided yesterday", inside).ok, false);

    const everything = "Everything provided yesterday is confidential if members agree.";
    assert.equal(check("Everything provided yesterday is confidential", everything).ok, false);
    assert.equal(check("Everything provided yesterday is confidential if members agree", everything).ok, true);
    const sealed = "The confidential provided yesterday is sealed if members agree.";
    assert.equal(check("The confidential provided yesterday is sealed", sealed).ok, false);

    const report = "The Clerk must act provided the Speaker agrees, and the Speaker must report.";
    assert.equal(check("The Clerk must act provided the Speaker agrees, and the Speaker may report", report).codes[0], "fidelity_duty");
    assert.equal(check("The Clerk must act provided the Speaker agrees, and the Speaker must report", report).ok, true);
    const objection = "The Clerk must act provided the Speaker agrees if members object.";
    assert.equal(check("The Clerk must act provided the Speaker agrees", objection).ok, false);
    const prayers = "The Clerk must act provided the Speaker agrees except during prayers.";
    assert.equal(check("The Clerk must act provided the Speaker agrees", prayers).ok, false);
    const unless = "The Clerk must act provided the Speaker agrees unless members object.";
    assert.equal(check("The Clerk must act provided the Speaker agrees", unless).ok, false);

    const division = "The division continues if members request a vote and a division, and the Speaker must announce the division.";
    assert.equal(check("The division continues if members request a vote, and the Speaker must announce the division", division).ok, false);
    const objects = "The Clerk must act provided them and the papers.";
    assert.equal(check("The Clerk must act provided them and the papers", objects).ok, true);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("a leading provided-clause ends before the following duty", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const bare = "Provided the House agrees the Clerk must act.";
    assert.equal(check("The Clerk must act", bare).ok, false);
    assert.equal(check("Provided the House agrees the Clerk must act", bare).ok, true);
    const comma = "Provided the House agrees, the Clerk must act.";
    assert.equal(check("Provided the House agrees the Clerk must act", comma).ok, true);

    const colon = "Provided: the House agrees, the Clerk must act.";
    assert.equal(check("The Clerk must act", colon).ok, false);
    assert.equal(check("Provided: the House agrees, the Clerk must act", colon).ok, true);
    const hyphen = "The papers - provided yesterday - provided the Speaker agrees, are confidential.";
    assert.equal(check("The papers are confidential", hyphen).ok, false);
    assert.equal(check(hyphen.slice(0, -1), hyphen).ok, true);

    const semicolon = "Provided the House agrees; the Clerk must act.";
    assert.equal(check("The Clerk must act", semicolon).ok, false);
    const colonDuty = "Provided the House agrees: the Clerk must act.";
    assert.equal(check("The Clerk must act", colonDuty).ok, false);
    const joined = "Provided the House agrees and the members consent, the Clerk must act.";
    assert.equal(check("Provided the House agrees, the Clerk must act", joined).ok, false);
    assert.equal(check(joined.slice(0, -1), joined).ok, true);
    const objection = "The Clerk must act provided the Speaker agrees if members object.";
    assert.equal(check("The Clerk must act provided the Speaker agrees", objection).ok, false);
    const prayers = "The Clerk must act provided the Speaker agrees except during prayers.";
    assert.equal(check("The Clerk must act provided the Speaker agrees", prayers).ok, false);

    const division = "The division continues if members request a vote and a division, and the Speaker must announce the division.";
    assert.equal(check("The division continues if members request a vote, and the Speaker must announce the division", division).ok, false);
    const papers = "The Clerk must act provided the papers and the reports.";
    assert.equal(check("The Clerk must act provided the papers and the reports", papers).ok, true);
    assert.equal(check("The Clerk must act provided the papers", papers).ok, false);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("a provided-clause keeps an embedded clause and leaves the later duty outside", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const present = "Provided members are present the committee may sit.";
    assert.equal(check("The committee may sit", present).ok, false);
    assert.equal(check("Provided members are present the committee may sit", present).ok, true);
    assert.equal(check("Provided members are present the committee may sit", "Provided members are present, the committee may sit.").ok, true);
    const report = "The Clerk must act provided the Speaker agrees and the Speaker must report.";
    assert.equal(check("The Clerk must act provided the Speaker agrees and the Speaker may report", report).codes[0], "fidelity_duty");
    assert.equal(check(report.slice(0, -1), report).ok, true);

    const unrest = "Provided grave disorder and unrest arise, the Speaker must suspend the sitting.";
    assert.equal(check("The Speaker must suspend the sitting", unrest).ok, false);
    assert.equal(check("The Speaker must suspend the sitting", "The Speaker must suspend the sitting, provided grave disorder and unrest arise.").ok, false);
    const papers = "The Clerk must act provided the papers and the reports.";
    assert.equal(check("The Clerk must act provided the reports", papers).ok, false);
    assert.equal(check("The Clerk must act", papers).ok, false);

    const tabled = "The Clerk must act provided the papers that members tabled are sealed.";
    assert.equal(check("The Clerk must act", tabled).ok, false);
    assert.equal(check(tabled.slice(0, -1), tabled).ok, true);
    const named = "Provided a member who the Speaker names objects the Clerk must withdraw.";
    assert.equal(check("The Clerk must withdraw", named).ok, false);
    const knows = "Provided the Speaker knows that members object the Clerk must act.";
    assert.equal(check("The Clerk must act", knows).ok, false);
    const believes = "Provided members believe the House agrees the Clerk must act.";
    assert.equal(check("The Clerk must act", believes).ok, false);
    const when = "Provided the House agrees when members object the Clerk must act.";
    assert.equal(check("The Clerk must act", when).ok, false);
    const because = "Provided the House agrees because members object the Clerk must act.";
    assert.equal(check("The Clerk must act", because).ok, false);
    const before = "Provided the House agrees before members vote the Clerk must act.";
    assert.equal(check("The Clerk must act", before).ok, false);

    const colon = "The papers provided: yesterday the Clerk tabled them if members agree.";
    assert.equal(check("The papers provided", colon).ok, false);
    assert.equal(check(colon.slice(0, -1), colon).ok, true);
    const everything = "Everything provided: yesterday the Clerk tabled it if members agree.";
    assert.equal(check("Everything provided", everything).ok, false);
    const sealed = "The papers provided: yesterday is confidential if members agree.";
    assert.equal(check("The papers provided", sealed).ok, false);

    const division = "The division continues if members request a vote and a division and the Speaker must announce the division.";
    assert.equal(check("The division continues if members request a vote and the Speaker must announce the division", division).ok, false);
    const restated = "The Clerk must act provided the Speaker agrees, and the Speaker must report.";
    assert.equal(check("The Clerk must act provided the Speaker agrees; the Speaker must report", restated).ok, true);

    const suspends = "Provided the Speaker adjourns and suspends the sitting, the Clerk must act.";
    assert.equal(check("Provided the Speaker adjourns, the Clerk must act", suspends).ok, false);
    const passive = "Provided the papers are tabled the House must sit.";
    assert.equal(check("The House must sit", passive).ok, false);
    const chain = "The Clerk must act provided the Speaker agrees and the House consents and the members vote.";
    assert.equal(check(chain.slice(0, -1), chain).ok, true);

    assert.equal(check("The Clerk must act", "The Clerk must act provided members 1-3 agree.").ok, false);
    assert.equal(check("The Clerk must act", "Provided the vote is -1 or more the Clerk must act.").ok, false);
    assert.equal(check("The Clerk must act", "Provided the House agrees on a long-standing rule the Clerk must act.").ok, false);
    const paired = "Provided the House agrees - and members consent - the Clerk must act.";
    assert.equal(check("Provided the House agrees, the Clerk must act", paired).ok, false);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("a bare object, a closed colon and an embedded if-clause keep their own parts", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const notice = "The Clerk must act provided notice.";
    assert.equal(check("The Clerk must act provided notice", notice).ok, true);
    assert.equal(check("The Clerk must act provided approval", "The Clerk must act if approval.").ok, true);
    assert.equal(check("The Clerk must act provided consent", "The Clerk must act provided consent.").ok, true);
    assert.equal(check("The Clerk must act provided leave", "The Clerk must act provided leave.").ok, true);
    assert.equal(check("The Clerk must act", notice).ok, true);
    assert.equal(check("The Clerk must act", "The Clerk must act provided consent.").ok, true);
    assert.equal(check("The Clerk may act provided notice", notice).ok, false);

    for (const colon of [
      "Yesterday provided: the Clerk tabled them if members agree.",
      "Today provided: the Clerk tabled them if members agree.",
      "There provided: the Clerk tabled them if members agree.",
    ]) {
      assert.equal(check(colon.replace(" if members agree.", ""), colon).ok, false);
      assert.equal(check(colon.slice(0, -1), colon).ok, true);
    }
    const later = "Everything provided: yesterday the Clerk tabled it provided members agree.";
    assert.equal(check("Everything provided: yesterday the Clerk tabled it", later).ok, false);
    assert.equal(check(later.slice(0, -1), later).ok, true);
    assert.equal(check("The Clerk must act", "Provided: the House agrees, the Clerk must act.").ok, false);
    assert.equal(check("The Clerk must act", "The Clerk must act provided: the Speaker agrees.").ok, false);

    const sealed = "The Clerk must act if the papers that members tabled are sealed.";
    assert.equal(check("The Clerk must act provided the papers are sealed", sealed).ok, false);
    assert.equal(check("Provided the papers are sealed, the Clerk must act.", sealed).ok, false);
    assert.equal(check("Provided the papers are sealed the Clerk must act.", sealed).ok, false);
    assert.equal(check("The Clerk must act if the papers are sealed", sealed).ok, false);
    assert.equal(check(sealed.slice(0, -1), sealed).ok, true);
    assert.equal(check("Provided the papers that members tabled are sealed the Clerk must act", sealed).ok, true);
    const unless = "The Clerk must act unless the papers that members tabled are sealed.";
    assert.equal(check("The Clerk must act unless the papers are sealed", unless).ok, false);
    assert.equal(check(unless.slice(0, -1), unless).ok, true);
    const who = "The Clerk must withdraw if a member who the Speaker names objects.";
    assert.equal(check("Provided a member objects the Clerk must withdraw", who).ok, false);
    assert.equal(check("The Clerk must withdraw", who).ok, false);
    assert.equal(check("Provided a member who the Speaker names objects the Clerk must withdraw", who).ok, true);
    const which = "The Clerk must act if the motion which the House passes is carried.";
    assert.equal(check("The Clerk must act provided the motion is carried", which).ok, false);
    assert.equal(check("The Clerk must act provided the motion which the House passes is carried", which).ok, true);
    const knows = "The Clerk must act if the Speaker knows that members object.";
    assert.equal(check("Provided the Speaker knows the Clerk must act", knows).ok, false);
    assert.equal(check("The Clerk must act if the Speaker knows", knows).ok, false);
    assert.equal(check("Provided the Speaker knows that members object the Clerk must act", knows).ok, true);
    const when = "The Clerk must act if the House agrees when members object.";
    assert.equal(check("Provided the House agrees the Clerk must act", when).ok, false);
    assert.equal(check("The Clerk must act provided the House agrees", when).ok, false);
    assert.equal(check("Provided the House agrees when members object the Clerk must act", when).ok, true);
    assert.equal(check("Provided the House agrees the Clerk must act", "The Clerk must act if the House agrees because members object.").ok, false);
    assert.equal(check("Provided the House agrees the Clerk must act", "The Clerk must act if the House agrees before members vote.").ok, false);
    const outside = "If the papers that members tabled are sealed the Clerk must act.";
    assert.equal(check("If the papers that members tabled are sealed the Clerk may act", outside).ok, false);
    assert.equal(check(outside.slice(0, -1), outside).ok, true);

    const carried = "Provided the motion which the House passes is carried the Clerk must act.";
    assert.equal(check("The Clerk must act", carried).ok, false);
    assert.equal(check("Provided the motion is carried the Clerk must act", carried).ok, false);
    assert.equal(check(carried.slice(0, -1), carried).ok, true);
    const agrees = "Provided the House agrees which members object the Clerk acts.";
    assert.equal(check("The Clerk acts", agrees).ok, false);
    assert.equal(check(agrees.slice(0, -1), agrees).ok, true);
    const names = "Provided the Speaker names who attends the Clerk withdraws.";
    assert.equal(check("The Clerk withdraws", names).ok, false);
    assert.equal(check(names.slice(0, -1), names).ok, true);
    const whom = "Provided the member whom the Speaker names objects the Clerk withdraws.";
    assert.equal(check("The Clerk withdraws", whom).ok, false);
    assert.equal(check(whom.slice(0, -1), whom).ok, true);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("an unready configured interpreter withholds the claim", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    const dropped = check("The Speaker must suspend the sitting", "The Speaker must suspend the sitting if grave disorder arises.");
    assert.equal(dropped.ok, false);
    assert.deepEqual(dropped.codes, ["fidelity_unparsed"]);
    const plain = check("The bells ring at noon", "The bells ring at noon.");
    assert.equal(plain.ok, false);
    assert.deepEqual(plain.codes, ["fidelity_unparsed"]);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("an exception clause keeps its embedded clause and a later qualifier stays separate", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const who = "The Clerk must withdraw unless a member who the Speaker names objects.";
    assert.equal(check("The Clerk must withdraw unless a member objects", who).ok, false);
    assert.equal(check(who.slice(0, -1), who).ok, true);
    assert.equal(check("The Clerk must withdraw unless a member who the Speaker has named objects", who).ok, true);
    const whom = "The Clerk must withdraw unless a member whom the Speaker names objects.";
    assert.equal(check("The Clerk must withdraw unless a member objects", whom).ok, false);
    assert.equal(check(whom.slice(0, -1), whom).ok, true);
    const negated = "The Clerk must act unless the papers that members tabled are not sealed.";
    assert.equal(check("The Clerk must act unless the papers are not sealed", negated).ok, false);
    assert.equal(check(negated.slice(0, -1), negated).ok, true);
    const lead = "Unless a member who the Speaker names objects the Clerk must withdraw.";
    assert.equal(check("Unless a member objects the Clerk must withdraw", lead).ok, false);
    assert.equal(check(lead.slice(0, -1), lead).ok, true);
    const leadComma = "Unless a member who the Speaker names objects, the Clerk must withdraw.";
    assert.equal(check("Unless a member objects, the Clerk must withdraw", leadComma).ok, false);
    assert.equal(check(leadComma.slice(0, -1), leadComma).ok, true);

    for (const opener of ["except where", "except that", "except if", "save where", "save that", "save"]) {
      const source = `The Clerk must act ${opener} the papers that members tabled are sealed.`;
      assert.equal(check(`The Clerk must act ${opener} the papers are sealed`, source).ok, false);
      assert.equal(check(source.slice(0, -1), source).ok, true);
    }
    const when = "The Clerk must act except when the House agrees when members object.";
    assert.equal(check("The Clerk must act except when the House agrees", when).ok, false);
    assert.equal(check(when.slice(0, -1), when).ok, true);
    const leadExcept = "Except where the papers that members tabled are sealed the Clerk must act.";
    assert.equal(check("Except where the papers are sealed the Clerk must act", leadExcept).ok, false);
    assert.equal(check(leadExcept.slice(0, -1), leadExcept).ok, true);
    const leadSave = "Save where the papers that members tabled are sealed the Clerk must act.";
    assert.equal(check("Save where the papers are sealed the Clerk must act", leadSave).ok, false);
    assert.equal(check(leadSave.slice(0, -1), leadSave).ok, true);

    const prepExcept = "The Clerk must table every paper except the papers that members sealed.";
    assert.equal(check(prepExcept.slice(0, -1), prepExcept).ok, true);
    const prepSave = "The Clerk must table every paper save the papers that members sealed.";
    assert.equal(check(prepSave.slice(0, -1), prepSave).ok, true);
    const verbSave = "The Clerk must save the papers that members tabled.";
    assert.equal(check(verbSave.slice(0, -1), verbSave).ok, true);
    const verbSaveWhen = "The Clerk must save the record when members agree.";
    assert.equal(check(verbSaveWhen.slice(0, -1), verbSaveWhen).ok, true);

    const laterExcept = "The Clerk must act if the papers that members tabled are sealed unless the House rises.";
    assert.equal(check("The Clerk must act if the papers that members tabled are sealed", laterExcept).ok, false);
    assert.equal(check(laterExcept.slice(0, -1), laterExcept).ok, true);
    const laterProvided = "The Clerk must act unless the papers that members tabled are sealed provided the House agrees.";
    assert.equal(check("The Clerk must act unless the papers that members tabled are sealed", laterProvided).ok, false);
    assert.equal(check(laterProvided.slice(0, -1), laterProvided).ok, true);
    const second = "The Clerk must act unless the House rises unless the papers that members tabled are sealed.";
    assert.equal(check("The Clerk must act unless the House rises unless the papers are sealed", second).ok, false);
    assert.equal(check(second.slice(0, -1), second).ok, true);
    const alternative = "If the House agrees or if the Speaker directs, the Clerk must act.";
    assert.equal(check(alternative.slice(0, -1), alternative).ok, true);

    const present = "The Speaker maintains order in the House.";
    assert.equal(check("The Speaker may maintain order in the House", present).ok, false);
    assert.equal(check(present.slice(0, -1), present).ok, true);
    const later = "In moving the motion, the member informs the House of the circumstances.";
    assert.equal(check("In moving the motion, the member may inform the House of the circumstances", later).ok, false);
    assert.equal(check(later.slice(0, -1), later).ok, true);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("a coordinated alternative stays with the leading exception", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const lead = "Except where the House rises or except where the Speaker objects, the Clerk must act.";
    assert.equal(check("Except where the House rises, the Clerk must act", lead).ok, false);
    assert.equal(check("Unless the House rises, the Clerk must act", lead).ok, false);
    assert.equal(check(lead.slice(0, -1), lead).ok, true);
    const andLead = "Except where the House rises and except where the Speaker objects, the Clerk must act.";
    assert.equal(check("Except where the House rises, the Clerk must act", andLead).ok, false);
    assert.equal(check(andLead.slice(0, -1), andLead).ok, true);
    const noComma = "Except where the House rises or except where the Speaker objects the Clerk must act.";
    assert.equal(check("Except where the House rises the Clerk must act", noComma).ok, false);
    assert.equal(check(noComma.slice(0, -1), noComma).ok, true);
    const commaJoin = "Except where the House rises, or except where the Speaker objects, the Clerk must act.";
    assert.equal(check("Except where the House rises, the Clerk must act", commaJoin).ok, false);
    assert.equal(check(commaJoin.slice(0, -1), commaJoin).ok, true);
    const unless = "Unless the House rises or unless the Speaker objects, the Clerk must act.";
    assert.equal(check("Except where the House rises or except where the Speaker objects, the Clerk must act", unless).ok, true);
    assert.equal(check("Except where the House rises or unless the Speaker objects, the Clerk must act", unless).ok, true);
    assert.equal(check("Except where the House rises, the Clerk must act", unless).ok, false);
    const unlessComma = "Unless the House rises, or unless the Speaker objects, the Clerk must act.";
    assert.equal(check("Except where the House rises, or except where the Speaker objects, the Clerk must act", unlessComma).ok, true);
    const unlessOpen = "Unless the House rises or unless the Speaker objects the Clerk must act.";
    assert.equal(check("Except where the House rises or except where the Speaker objects the Clerk must act", unlessOpen).ok, true);
    const verbal = "The Clerk must print and save the record.";
    assert.equal(check(verbal.slice(0, -1), verbal).ok, true);
    const verbalWhere = "The Clerk must keep and save where members agree.";
    assert.equal(check(verbalWhere.slice(0, -1), verbalWhere).ok, true);

    const twin = "The member must lodge copies of the motion with the Clerk.\n\nIf a motion is amended, the member must lodge copies of the amended motion with the Clerk.";
    assert.equal(check("The member must lodge copies of the amended motion with the Clerk", twin).ok, false);
    assert.equal(check("If applicable, the member must lodge copies of the amended motion with the Clerk", twin).ok, false);
    assert.equal(check("If a motion is amended, the member must lodge copies of the amended motion with the Clerk", twin).ok, true);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("a leading bare exception keeps its coordinated alternative", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const lead = "Except the House rises or except the Speaker objects, the Clerk must act.";
    assert.equal(check("Except the House rises, the Clerk must act", lead).ok, false);
    assert.equal(check(lead.slice(0, -1), lead).ok, true);
    const andLead = "Except the House rises and except the Speaker objects, the Clerk must act.";
    assert.equal(check("Except the House rises, the Clerk must act", andLead).ok, false);
    assert.equal(check(andLead.slice(0, -1), andLead).ok, true);
    const saveLead = "Save the House rises or save the Speaker objects, the Clerk must act.";
    assert.equal(check("Save the House rises, the Clerk must act", saveLead).ok, false);
    assert.equal(check(saveLead.slice(0, -1), saveLead).ok, true);
    const commaLead = "Except the House rises, or except the Speaker objects, the Clerk must act.";
    assert.equal(check("Except the House rises, the Clerk must act", commaLead).ok, false);
    assert.equal(check(commaLead.slice(0, -1), commaLead).ok, true);
    const saveComma = "Save the House rises, or save the Speaker objects, the Clerk must act.";
    assert.equal(check("Save the House rises, the Clerk must act", saveComma).ok, false);
    assert.equal(check(saveComma.slice(0, -1), saveComma).ok, true);
    const three = "Except the House rises or except the Speaker objects or except the Clerk objects, the member must act.";
    assert.equal(check("Except the House rises or except the Speaker objects, the member must act", three).ok, false);
    assert.equal(check(three.slice(0, -1), three).ok, true);
    const singleSave = "Save the House rises, the Clerk must act.";
    assert.equal(check("The Clerk must act", singleSave).ok, false);
    assert.equal(check(singleSave.slice(0, -1), singleSave).ok, true);
    const unless = "Unless the House rises or unless the Speaker objects, the Clerk must act.";
    assert.equal(check("Except the House rises or except the Speaker objects, the Clerk must act", unless).ok, true);
    assert.equal(check("Save the House rises or save the Speaker objects, the Clerk must act", unless).ok, true);
    assert.equal(check("Except the House rises, the Clerk must act", unless).ok, false);
    for (const verbal of [
      "The Clerk must print and save the record.",
      "The Clerk must keep and save where members agree.",
      "The Clerk must print or save the record.",
      "The Clerk must list and except the sealed papers.",
    ]) {
      assert.equal(check(verbal.slice(0, -1), verbal).ok, true);
    }
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("an exception twin of an unconditional duty is checked against a definite modifier", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const twin = "The member must lodge copies of the motion with the Clerk.\n\nUnless a motion is amended, the member must lodge copies of the amended motion with the Clerk.";
    assert.equal(check("The member must lodge copies of the amended motion with the Clerk", twin).ok, false);
    assert.equal(check("If applicable, the member must lodge copies of the amended motion with the Clerk", twin).ok, false);
    assert.equal(check("Unless a motion is amended, the member must lodge copies of the amended motion with the Clerk", twin).ok, true);
    assert.equal(check("The member must lodge copies of the amended motion with the Clerk unless a motion is amended", twin).ok, true);
    assert.equal(check("The member must lodge copies of the motion with the Clerk", twin).ok, true);
    assert.equal(check("The member must lodge copies of an amended motion with the Clerk", twin).ok, true);
    for (const marker of ["Except", "Save"]) {
      const paper = `The Clerk must table the paper.\n\n${marker} a paper is sealed, the Clerk must table the sealed paper.`;
      assert.equal(check("The Clerk must table the sealed paper", paper).ok, false);
      assert.equal(check(`${marker} a paper is sealed, the Clerk must table the sealed paper`, paper).ok, true);
      assert.equal(check("The Clerk must table the paper", paper).ok, true);
      assert.equal(check("The Clerk must table a sealed paper", paper).ok, true);
    }
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("a coordinated verbal except or save of a duty is kept", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const save = "The Clerk must print and save the record.";
    assert.equal(check("The Clerk must print the record", save).ok, false);
    assert.equal(check(save.slice(0, -1), save).ok, true);
    assert.equal(check("The Clerk must print the record and save it", save).ok, true);
    const orSave = "The Clerk must print or save the record.";
    assert.equal(check("The Clerk must print the record", orSave).ok, false);
    assert.equal(check(orSave.slice(0, -1), orSave).ok, true);
    const whereSave = "The Clerk must keep and save where members agree.";
    assert.equal(check("The Clerk must keep where members agree", whereSave).ok, false);
    assert.equal(check(whereSave.slice(0, -1), whereSave).ok, true);
    const except = "The Clerk must list and except the sealed papers.";
    assert.equal(check("The Clerk must list the sealed papers", except).ok, false);
    assert.equal(check(except.slice(0, -1), except).ok, true);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
