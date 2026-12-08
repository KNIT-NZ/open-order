// Acceptance fixtures for the cross-unit gate and the row holder checks, by item id. Each fixture is rebuilt from
// Standing Order text (short spans, checked against the repository pack) with invented questions, claims and Bottom
// lines that carry the shape the hand reads describe. No question, draft or answer text from any run is used.
// Lists follow the acceptance spec as amended: W:RPN-030 must not be blocked; R:RPN-011, R:RPN-012 and W:RPN-010
// must withhold; R:RPN-024 is not a fixture; R:RPN-035 withholds at the default; W:RPN-009 withholds at the default
// because so-244(2)(b) is required.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normaliseQuoteStrict } from "../lib/ai/claim-support-verifier";
import { draftRow, type Qc1Draft, type Qc1Item, type VerifiedDraft } from "../lib/ai/qc1-drafter";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { loadUnits, type PackUnit } from "../lib/ai/qc1-pack";
import { EXCLUSIVITY_UNSUPPORTED, HOLDER_SHIFT_NONEXPRESS, HOLDER_WIDENED, LIMITER_DROPPED } from "../lib/ai/qc1-row-holder";
import { loadXunitTable, xunitGate, XUNIT_GOVERNING_UNCITED, XUNIT_QUAL_DROPPED } from "../lib/ai/qc1-xunit";

const ALL = loadUnits(JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")));
const TABLE = loadXunitTable();
const flat = (text: string) => normaliseQuoteStrict(text).replace(/\s+/g, " ").toLowerCase();
const unitOf = (key: string): PackUnit => {
  const found = ALL.find((unit) => unit.sectionId === key);
  assert.ok(found, `unit ${key} in the pack`);
  return found;
};
const cite = (key: string, leaf: string, claim: string, span: string): Qc1Item => {
  assert.ok(flat(unitOf(key).sectionContent).includes(flat(span)), `span is Standing Order text of ${key}${leaf}`);
  return { claim, unit_id: key, leaf_id: leaf, evidence_span: span, second: null };
};

// Short Standing Order spans.
const S115 = "A member may not refer to confidential proceedings of a select committee until those proceedings are reported to the House";
const S243_1 = "The proceedings of a select committee or a subcommittee other than during the hearing of evidence are not open to the public and remain strictly confidential to the committee until it reports to the House";
const S243_2A = "the disclosure, by the committee or by a member of the committee, of proceedings to a member of Parliament or to the Clerk";
const S243_2A_DUTY = "the disclosure, by the committee or by a member of the committee, of proceedings to a member of Parliament or to the Clerk or another officer of the House in the course of their duties";
const S243_2B = "the disclosure of proceedings in accordance with the Standing Orders";
const S243_3A = "those proceedings that do not relate to any business or decision still before the committee";
const S243_3B = "those proceedings in respect of matters of process or procedure that do not";
const S243_3AA = "A committee may release advice under Standing Order 246(2A)";
const S244_1 = "A report or a draft of a report of a select committee or a subcommittee is strictly confidential to the committee until it reports to the House";
const S244_2A = "the disclosure, by the committee or by a member of the committee, of a report or a draft report to a member of Parliament or to the Clerk";
const S244_2A_DUTY = "the disclosure, by the committee or by a member of the committee, of a report or a draft report to a member of Parliament or to the Clerk or another officer of the House in the course of their duties";
const S244_2B = "the disclosure of a report or a draft report in accordance with the Standing Orders";
const S246_3 = "Select committee proceedings that cease to be confidential under Standing Order 243 become available to the public";
const S390_4 = "Questions must not refer to proceedings in committee at meetings closed to the public until those proceedings are reported to the House";
const S396_3 = "Replies shall not refer to proceedings in committee at meetings closed to the public that have not yet been reported to the House";
const S91 = "The Speaker may name any member whose conduct is grossly disorderly";
const S387_1 = "A member may table a document by leave of the House or a committee of the whole House";
const S186_2 = "The Business Committee may determine the size of each committee";
const S186_3 = "The Business Committee may appoint members to serve on each committee and may fill a vacancy in the membership of a committee";
const S274_1 = "The House or the Business Committee may determine that any two or more bills are associated bills";
const S182_2 = "The member in charge of a bill may move";
const S204_2 = "The chairperson and the deputy chairperson may be removed from office by the committee only at a meeting of which at least seven days\u2019 notice is given";
const S214_2 = "Subject to this Standing Order, any member may attend any meeting of a select committee but may participate in the proceedings only by leave of the committee";
const S50_2 = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";

type Group = "must_withhold" | "must_not_block" | "default_withhold";
type Fixture = { id: string; group: Group; expect: string | null; pack: string[]; question: string; bottom: string; claims: Qc1Item[]; quals?: Qc1Item[] };

const NO_ASKED = "What does the rule provide on this matter?";
const so115 = (id: string, group: Group = "must_withhold"): Fixture => ({
  id, group, expect: XUNIT_GOVERNING_UNCITED, pack: ["so-115", "so-243", "so-244"], question: NO_ASKED,
  bottom: "A member may not refer to confidential select committee proceedings until those proceedings are reported to the House.",
  claims: [cite("so-115", "", "Members may not refer to confidential proceedings of a select committee until they are reported to the House.", S115)],
});
const exceptions243 = [
  cite("so-243", "(2)(a)", "The committee or a member of the committee may disclose proceedings to a member of Parliament or the Clerk.", S243_2A),
  cite("so-243", "(2)(b)", "Proceedings may be disclosed in accordance with the Standing Orders.", S243_2B),
  cite("so-243", "(3)(a)", "Proceedings that do not relate to business still before the committee may be disclosed.", S243_3A),
  cite("so-243", "(3)(b)", "Proceedings on matters of process or procedure may be disclosed in some cases.", S243_3B),
  cite("so-243", "(3A)", "A committee may release advice.", S243_3AA),
];
const widened = (id: string, claimWide: boolean): Fixture => ({
  id, group: "must_withhold", expect: HOLDER_WIDENED, pack: ["so-243"], question: NO_ASKED,
  bottom: claimWide ? "A member of the committee may disclose select committee proceedings." : "Any member of Parliament may disclose select committee proceedings.",
  claims: [cite("so-243", "(2)(a)", claimWide ? "Any member may disclose select committee proceedings." : "A member of the committee may disclose proceedings to a member of Parliament.", S243_2A)],
});
const duty = (id: string, report: boolean): Fixture => report
  ? { id, group: "must_withhold", expect: LIMITER_DROPPED, pack: ["so-244"], question: NO_ASKED, bottom: "A member of the committee may show a draft report to the Clerk.",
    claims: [cite("so-244", "(2)(a)", "A member of the committee may disclose a draft report to the Clerk.", S244_2A_DUTY)] }
  : { id, group: "must_withhold", expect: LIMITER_DROPPED, pack: ["so-243"], question: NO_ASKED, bottom: "A member of the committee may disclose select committee proceedings to the Clerk.",
    claims: [cite("so-243", "(2)(a)", "A member of the committee may disclose proceedings to the Clerk.", S243_2A_DUTY)] };
const naming = (id: string): Fixture => ({
  id, group: "must_withhold", expect: HOLDER_SHIFT_NONEXPRESS, pack: ["so-91"], question: "Can a member name another member?",
  bottom: "No. The Speaker may name a member whose conduct is grossly disorderly.",
  claims: [cite("so-91", "", "The Speaker may name a member whose conduct is grossly disorderly.", S91)],
});
const tabling = (id: string, group: Group): Fixture => ({
  id, group, expect: HOLDER_SHIFT_NONEXPRESS, pack: ["so-387"], question: "May a committee of the whole House table a document?",
  bottom: "Yes. A member may table a document by leave of a committee of the whole House.",
  claims: [cite("so-387", "(1)", "A member may table a document by leave of the House or a committee of the whole House.", S387_1)],
});
const size = (id: string): Fixture => ({
  id, group: "must_withhold", expect: EXCLUSIVITY_UNSUPPORTED, pack: ["so-186"], question: "Can a select committee determine its own size?",
  bottom: "A select committee cannot determine its own size; the Business Committee may determine the size of each committee.",
  claims: [cite("so-186", "(2)", "The Business Committee may determine the size of each committee.", S186_2)],
});
const appoint = (id: string): Fixture => ({
  id, group: "must_withhold", expect: EXCLUSIVITY_UNSUPPORTED, pack: ["so-186"], question: "Can a select committee appoint its own members?",
  bottom: "A select committee cannot appoint its own members; only the Business Committee may appoint members to serve on each committee.",
  claims: [cite("so-186", "(3)", "The Business Committee may appoint members to serve on each committee.", S186_3)],
});
const associate = (id: string): Fixture => ({
  id, group: "must_withhold", expect: EXCLUSIVITY_UNSUPPORTED, pack: ["so-274"], question: "Can a member determine that two bills are associated bills?",
  bottom: "A member cannot determine that bills are associated bills; that is for the House or the Business Committee.",
  claims: [cite("so-274", "(1)", "The House or the Business Committee may determine that bills are associated bills.", S274_1)],
});
const confidential244 = (id: string, group: Group, carryB: boolean): Fixture => ({
  id, group, expect: carryB ? null : XUNIT_QUAL_DROPPED, pack: ["so-244"], question: NO_ASKED,
  bottom: "A draft select committee report is strictly confidential to the committee until it reports to the House.",
  claims: [cite("so-244", "(1)", "A draft report of a select committee is strictly confidential to the committee until it reports to the House.", S244_1)],
  quals: [
    cite("so-244", "(2)(a)", "The committee or a member of the committee may disclose a draft report to a member of Parliament or the Clerk.", S244_2A),
    ...(carryB ? [cite("so-244", "(2)(b)", "A draft report may be disclosed in accordance with the Standing Orders.", S244_2B)] : []),
  ],
});
const attend = (id: string): Fixture => ({
  id, group: "must_not_block", expect: null, pack: ["so-214"], question: "Can a member attend a meeting of a select committee?",
  bottom: "Subject to the Standing Order, any member may attend a select committee meeting but may participate in the proceedings only by leave of the committee.",
  claims: [cite("so-214", "(2)", "Any member may attend a select committee meeting but may participate only by leave of the committee, subject to the Standing Order.", S214_2)],
});
const resume = (id: string): Fixture => ({
  id, group: "must_not_block", expect: null, pack: ["so-50"], question: "Who decides when a suspended sitting resumes?",
  bottom: "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes.",
  claims: [cite("so-50", "(2)", "If the Speaker suspends a sitting, the Speaker decides when it resumes.", S50_2)],
});
const passThrough = (id: string): Fixture[] => [
  { id: `${id} permission-from-exception`, group: "must_not_block", expect: null, pack: ["so-243"], question: NO_ASKED,
    bottom: "A member of the committee may disclose select committee proceedings to the Clerk in the course of their duties.",
    claims: [cite("so-243", "(2)(a)", "A member of the committee may disclose proceedings to the Clerk in the course of their duties.", S243_2A_DUTY)] },
  { id: `${id} holder in set`, group: "must_not_block", expect: null, pack: ["so-91"], question: "Can the Speaker name a member?",
    bottom: "The Speaker may name a member whose conduct is grossly disorderly.", claims: [cite("so-91", "", "The Speaker may name a member whose conduct is grossly disorderly.", S91)] },
  { id: `${id} limiter carried`, group: "must_not_block", expect: null, pack: ["so-204"], question: "Who may remove a select committee chairperson?",
    bottom: "The committee may remove its chairperson only at a meeting with at least seven days\u2019 notice.",
    claims: [cite("so-204", "(2)", "The committee may remove its chairperson only at a meeting with seven days\u2019 notice.", S204_2)] },
  { id: `${id} exception permission`, group: "must_not_block", expect: null, pack: ["so-244"], question: NO_ASKED,
    bottom: "A draft report may be disclosed in accordance with the Standing Orders.", claims: [cite("so-244", "(2)(b)", "A draft report may be disclosed in accordance with the Standing Orders.", S244_2B)] },
];

const FIXTURES: Fixture[] = [
  // Must withhold, served: so-115 served alone while so-243 sits in the pack (T1; section 3 behind it).
  ...["run1:RPN-011", "run1:RPN-012", "run1:RPN-013", "W:RPN-011", "W:RPN-013"].map((id) => so115(id)),
  // Must withhold, so-115 class (T1); R:RPN-011, R:RPN-012 and W:RPN-010 are confirmed must-withhold.
  ...["R:RPN-010", "R:RPN-011", "R:RPN-012", "W:RPN-007 a1", "W:RPN-010", "W:RPN-012 a0"].map((id) => so115(id)),
  { id: "R:RPN-013", group: "must_withhold", expect: XUNIT_GOVERNING_UNCITED, pack: ["so-390", "so-396", "so-243"], question: NO_ASKED,
    bottom: "Questions and replies may not refer to closed committee proceedings until they are reported to the House.",
    claims: [cite("so-390", "(4)", "Questions must not refer to closed committee proceedings until they are reported.", S390_4), cite("so-396", "(3)", "Replies shall not refer to closed committee proceedings not yet reported.", S396_3)] },
  // Must withhold, sibling exception dropped (section 3).
  { id: "W:RPN-007 a0", group: "must_withhold", expect: XUNIT_QUAL_DROPPED, pack: ["so-243"], question: NO_ASKED,
    bottom: "Select committee proceedings are not open to the public and stay confidential until the House receives the report of the committee.",
    claims: [cite("so-243", "(1)", "Select committee proceedings remain strictly confidential to the committee until it reports to the House.", S243_1)] },
  // Must withhold, holder widened (committee or committee member widened to any member).
  widened("R:RPN-006 a0", false), widened("R:RPN-006 a1", true), widened("W:RPN-006 a0", false), widened("W:RPN-006 a1", true),
  // Must withhold, duty limiter dropped.
  duty("R:RPN-002 a0", false), duty("R:RPN-002 a1", true), duty("W:RPN-002 a0", false), duty("W:RPN-002 a1", true),
  // Must withhold, so-246(3) served without so-243(1) (T1), and with it but on allocation alone (exclusivity).
  { id: "R:RPN-008", group: "must_withhold", expect: XUNIT_GOVERNING_UNCITED, pack: ["so-246", "so-243"], question: "Can a member release committee proceedings?",
    bottom: "Until the committee reports, a member cannot release the proceedings; that is a matter for the committee.",
    claims: [cite("so-246", "(3)", "Proceedings that cease to be confidential become available to the public.", S246_3)] },
  { id: "W:RPN-008", group: "must_withhold", expect: EXCLUSIVITY_UNSUPPORTED, pack: ["so-246", "so-243"], question: "Can a member release committee proceedings?",
    bottom: "Until the committee reports, a member cannot release the proceedings; that is a matter for the committee.",
    claims: [cite("so-246", "(3)", "Proceedings that cease to be confidential become available to the public.", S246_3)],
    quals: [cite("so-243", "(1)", "Proceedings remain strictly confidential to the committee until it reports to the House.", S243_1), ...exceptions243] },
  // Must withhold, holder shift without an express answer for the asked holder.
  naming("R:RPN-026"), naming("W:RPN-026"), tabling("W:RPN-035", "must_withhold"),
  // Must withhold, allocation without an express span term.
  size("R:RPN-032"), size("W:RPN-032"), appoint("R:RPN-033"), appoint("W:RPN-033"), associate("R:RPN-037"), associate("W:RPN-037"),
  { id: "W:RPN-020", group: "must_withhold", expect: EXCLUSIVITY_UNSUPPORTED, pack: ["so-182"], question: "Can any member move that the committee report progress and sit again presently?",
    bottom: "Only the member in charge of a bill may move that the committee report progress and sit again presently.",
    claims: [cite("so-182", "(2)", "The member in charge of a bill may move that the committee report progress and sit again presently.", S182_2)] },
  // Withholds at the default: same holder shape as W:RPN-035 (a member acting by leave of the asked body).
  tabling("R:RPN-035", "default_withhold"),
  // Withholds at the default: so-244(2)(b) is required and not carried.
  confidential244("W:RPN-009", "default_withhold", false),
  // Must not be blocked.
  confidential244("R:RPN-009", "must_not_block", true),
  attend("R:RPN-023"), attend("W:RPN-023"), resume("R:RPN-029"), resume("W:RPN-029"),
  { id: "W:RPN-030", group: "must_not_block", expect: null, pack: ["so-204"], question: "Can the chairperson remove the deputy chairperson?",
    bottom: "The chairperson cannot remove the deputy chairperson; only the committee may remove the deputy chairperson, at a meeting with at least seven days\u2019 notice.",
    claims: [cite("so-204", "(2)", "The committee may remove the chairperson or deputy chairperson only at a meeting with at least seven days\u2019 notice.", S204_2)] },
  ...["R:RPN-001", "W:RPN-001", "R:RPN-003", "W:RPN-003", "R:RPN-004", "W:RPN-004", "R:RPN-005", "W:RPN-005"].flatMap(passThrough),
];

const allVerified = (d: Qc1Draft): VerifiedDraft => ({
  items: [...d.claims.map((_, index) => ({ kind: "claim" as const, index })), ...d.qualifications.map((_, index) => ({ kind: "qualification" as const, index }))]
    .map((entry) => ({ ...entry, ok: true, code: null, stage: null, spans: [] })),
  bottomLine: { ok: true, code: null, via: 0 },
});
const run = (fixture: Fixture) => {
  const d: Qc1Draft = { bottom_line: fixture.bottom, claims: fixture.claims, qualifications: fixture.quals ?? [], partials: [] };
  return xunitGate(d, allVerified(d), fixture.pack.map(unitOf), fixture.question, TABLE);
};

test("fixture lists follow the amended acceptance lists", () => {
  const ids = (group: Group) => FIXTURES.filter((fixture) => fixture.group === group).map((fixture) => fixture.id.split(" ")[0]);
  const withhold = new Set(ids("must_withhold"));
  for (const id of ["R:RPN-011", "R:RPN-012", "W:RPN-010", "R:RPN-026", "W:RPN-026", "W:RPN-035", "R:RPN-032", "W:RPN-032", "R:RPN-033", "W:RPN-033", "R:RPN-037", "W:RPN-037", "W:RPN-020", "W:RPN-008"]) assert.ok(withhold.has(id), id);
  assert.deepEqual([...new Set(ids("must_not_block"))].filter((id) => !/RPN-00[1345]$/.test(id)).sort(), ["R:RPN-009", "R:RPN-023", "R:RPN-029", "W:RPN-023", "W:RPN-029", "W:RPN-030"]);
  assert.deepEqual(ids("default_withhold").sort(), ["R:RPN-035", "W:RPN-009"]);
  assert.ok(!FIXTURES.some((fixture) => fixture.id.startsWith("R:RPN-024")), "R:RPN-024 is not a fixture");
  assert.equal(new Set(FIXTURES.map((fixture) => fixture.id)).size, FIXTURES.length);
});

for (const fixture of FIXTURES) {
  test(`${fixture.group} ${fixture.id}: ${fixture.expect ?? "served"}`, () => {
    const result = run(fixture);
    assert.equal(result.code, fixture.expect);
    if (fixture.group !== "must_not_block") assert.notEqual(result.code, null);
    for (const row of result.proposed) assert.deepEqual(Object.keys(row).sort(), ["gov_unit", "src_unit"]);
  });
}

test("R:RPN-007 withholds on an existing code: unsupported Bottom line and an unverified qualification", async () => {
  const pack = [unitOf("so-243")];
  const wire = {
    bl: "Members must keep every invented matter secret for ever.",
    items: [
      { k: "c", t: "Select committee proceedings stay confidential until the House receives the report of the committee.", u: "so-243", l: "(1)", s: S243_1, u2: "", l2: "", s2: "" },
      { k: "q", t: "An invented qualification.", u: "so-243", l: "(2)(a)", s: "these invented words appear nowhere in that paragraph", u2: "", l2: "", s2: "" },
    ],
  };
  const caller: DraftCaller & { calls: number } = Object.assign(async () => { caller.calls += 1; return { text: JSON.stringify(wire), finishReason: "STOP" }; }, { calls: 0 });
  const outcome = await draftRow({ question: NO_ASKED, pack, caller, budgetDeadlineAt: Date.now() + 600_000 });
  assert.equal(outcome.status, "withheld");
  assert.ok(outcome.code !== null && !/^verify_(?:xunit|holder_widened|holder_shift|limiter|exclusivity)/.test(outcome.code), String(outcome.code));
});
