// Row gate shape pins: a plain negative Bottom line opens the exception check, only verified qualifications carry an
// exception leaf (a verified partial does not), a confidentiality clause with no modal still counts in the overlap
// check, a speech limiter scopes a forum cite, the overlap check reads one clause at a time, and the singular
// proceeding is an object lemma. Synthetic units with invented text; drafts are invented labels only.
import assert from "node:assert/strict";
import test from "node:test";
import type { VerifierUnit } from "../lib/ai/claim-support-verifier";
import type { Qc1Draft, Qc1Item, VerifiedDraft } from "../lib/ai/qc1-drafter";
import { loadXunitTable, parseXunitTable, xunitGate, XUNIT_HEADER, XUNIT_QUAL_DROPPED, XUNIT_SCOPE_OVERREACH, type XunitTable } from "../lib/ai/qc1-xunit";

type Unit = VerifierUnit & { path?: string[] };
const unit = (key: string, content: string, part?: string): Unit => ({
  sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content,
  ...(part ? { path: ["Chapter 9", "Invented chapter", part, key.toUpperCase(), "Invented heading"] } : {}),
});
const it = (unitId: string, leaf: string, claim = "Invented plain claim."): Qc1Item => ({ claim, unit_id: unitId, leaf_id: leaf, evidence_span: "invented span words for this fixture here", second: null });
const draft = (bottom: string, claims: Qc1Item[], qualifications: Qc1Item[] = [], partials: Qc1Item[] = []): Qc1Draft => ({ bottom_line: bottom, claims, qualifications, partials });
const verified = (d: Qc1Draft): VerifiedDraft => ({
  items: [
    ...d.claims.map((_, index) => ({ kind: "claim" as const, index })),
    ...d.qualifications.map((_, index) => ({ kind: "qualification" as const, index })),
    ...d.partials.map((_, index) => ({ kind: "partial" as const, index })),
  ].map((entry) => ({ ...entry, ok: true, code: null, stage: null, spans: [] })),
  bottomLine: { ok: true, code: null, via: 0 },
});
const TABLE = loadXunitTable();
const gate = (d: Qc1Draft, pack: Unit[], options: { question?: string; table?: XunitTable } = {}) =>
  xunitGate(d, verified(d), pack, options.question ?? "Invented question about the rule?", options.table ?? TABLE);

const ROWS = parseXunitTable(`${XUNIT_HEADER.join("\t")}\n${["so-950", "*", "so-951", "(2)", "(2)(a),(2)(b)", "lexical", "rules_of_debate"].join("\t")}\n`);
const EXC_TABLE: XunitTable = { sha256: TABLE.sha256, rows: ROWS };
const EXC_GOV = unit("so-951", "(1) Invented.\n\n(2) Invented rule (a) one (b) two.");
const NEG = "A member may not do the invented act.";

test("exceptions: a plain negative Bottom line with no prohibition or confidential word opens the exception check", () => {
  const plain = "The invented sitting is not open to visitors.";
  assert.equal(gate(draft(plain, [it("so-951", "(2)")]), [EXC_GOV], { table: EXC_TABLE }).code, XUNIT_QUAL_DROPPED);
  assert.equal(gate(draft(plain, [it("so-951", "(2)")], [it("so-951", "(2)(a)"), it("so-951", "(2)(b)")]), [EXC_GOV], { table: EXC_TABLE }).code, null, "control: both carried");
  assert.equal(gate(draft("The invented sitting is open to visitors.", [it("so-951", "(2)")]), [EXC_GOV], { table: EXC_TABLE }).code, null, "control: affirmative");
});

test("exceptions: a verified partial at an exception leaf carries nothing; only qualifications carry", () => {
  const partials = [it("so-951", "(2)(a)"), it("so-951", "(2)(b)")];
  assert.equal(gate(draft(NEG, [it("so-951", "(2)")], [], partials), [EXC_GOV], { table: EXC_TABLE }).code, XUNIT_QUAL_DROPPED);
  assert.equal(gate(draft(NEG, [it("so-951", "(2)")], partials), [EXC_GOV], { table: EXC_TABLE }).code, null, "control: as qualifications");
});

const T3_FORUM = unit("so-117", "Invented text with no listed nouns.", "QUESTIONS TO MINISTERS AND MEMBERS");
const T3_PLAIN = unit("so-118", "Invented text with no listed nouns.", "GENERAL");
const T3_OTHER = unit("so-902", "(1) Invented: a member must not disclose the report.", "INFORMATION ON PROCEEDINGS");
const T3_BOTTOM = "A member may not mention the invented report.";

test("T3: a confidentiality clause with no modal word still counts in the overlap check", () => {
  const sealed = unit("so-902", "(1) Invented: any report disclosed to the clerk stays confidential.", "INFORMATION ON PROCEEDINGS");
  assert.equal(gate(draft(T3_BOTTOM, [it("so-117", "")]), [T3_FORUM, sealed]).code, XUNIT_SCOPE_OVERREACH);
  assert.deepEqual(gate(draft(T3_BOTTOM, [it("so-118", "")]), [T3_PLAIN, sealed]), { code: null, proposed: [{ src_unit: "so-118", gov_unit: "so-902" }] });
  const open = unit("so-902", "(1) Invented: any report disclosed to the clerk stays on file.", "INFORMATION ON PROCEEDINGS");
  assert.deepEqual(gate(draft(T3_BOTTOM, [it("so-117", "")]), [T3_FORUM, open]), { code: null, proposed: [] }, "control: no modal and no confidential word");
});

test("T2 and T3: an in-a-speech limiter scopes the forum cite", () => {
  assert.deepEqual(gate(draft("In a speech, a member may not mention the invented report.", [it("so-117", "")]), [T3_FORUM, T3_OTHER]), { code: null, proposed: [] });
  assert.deepEqual(gate(draft("During their speeches, members may not mention the invented report.", [it("so-117", "")]), [T3_FORUM, T3_OTHER]), { code: null, proposed: [] });
  assert.equal(gate(draft(T3_BOTTOM, [it("so-117", "")]), [T3_FORUM, T3_OTHER]).code, XUNIT_SCOPE_OVERREACH, "control: no limiter");
});

test("T3: the overlap check reads each clause on its own, never the whole unit text", () => {
  const split = unit("so-902", "(1) Invented: the clerk will publish the minutes.\n(2) A member must sign the invented roll.\n(3) The report is kept on file.", "INFORMATION ON PROCEEDINGS");
  assert.deepEqual(gate(draft(T3_BOTTOM, [it("so-118", "")]), [T3_PLAIN, split]), { code: null, proposed: [] });
  assert.equal(gate(draft(T3_BOTTOM, [it("so-117", "")]), [T3_FORUM, split]).code, null);
  const sentences = unit("so-902", "(1) Invented: the clerk will publish the minutes. A member must sign the invented roll. The report is kept on file.", "INFORMATION ON PROCEEDINGS");
  assert.deepEqual(gate(draft(T3_BOTTOM, [it("so-118", "")]), [T3_PLAIN, sentences]), { code: null, proposed: [] }, "sentence breaks split clauses too");
  const joined = unit("so-902", "(1) Invented: the clerk will publish the minutes and a member must not disclose the report.", "INFORMATION ON PROCEEDINGS");
  assert.deepEqual(gate(draft(T3_BOTTOM, [it("so-118", "")]), [T3_PLAIN, joined]), { code: null, proposed: [{ src_unit: "so-118", gov_unit: "so-902" }] }, "control: one clause");
});

test("T2: the singular proceeding counts as an object lemma", () => {
  const forum = unit("so-116", "Invented rule on a committee proceeding.", "RULES OF DEBATE");
  const other = unit("so-900", "Invented text: each committee proceeding is noted.", "INFORMATION ON PROCEEDINGS");
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [forum, other]).code, XUNIT_SCOPE_OVERREACH);
  const plain = unit("so-900", "Invented text: each committee sitting is noted.", "INFORMATION ON PROCEEDINGS");
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [forum, plain]).code, null, "control: one shared lemma");
});
