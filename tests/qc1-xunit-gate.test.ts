// Cross-unit row gate: T1 table edge, T2 forum scope, T3 communicate-class overlap, governing exceptions, fail closed.
// Synthetic units with invented text under real unit keys; drafts are invented labels, never question or answer text.
import assert from "node:assert/strict";
import test from "node:test";
import type { VerifierUnit } from "../lib/ai/claim-support-verifier";
import { draftRow, WITHHELD_TEXT, type Qc1Draft, type Qc1Item, type Qc1ItemKind, type VerifiedDraft } from "../lib/ai/qc1-drafter";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { loadXunitTable, xunitGate, XunitTableError, XUNIT_GOVERNING_UNCITED, XUNIT_QUAL_DROPPED, XUNIT_SCOPE_OVERREACH, XUNIT_UNPARSED } from "../lib/ai/qc1-xunit";

type Unit = VerifierUnit & { path?: string[] };
const unit = (key: string, content: string, part?: string): Unit => ({
  sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content,
  ...(part ? { path: ["Chapter 9", "Invented chapter", part, key.toUpperCase(), "Invented heading"] } : {}),
});
const it = (unitId: string, leaf: string, claim = "Invented plain claim."): Qc1Item => ({ claim, unit_id: unitId, leaf_id: leaf, evidence_span: "invented span words for this fixture here", second: null });
const draft = (bottom: string, claims: Qc1Item[], qualifications: Qc1Item[] = []): Qc1Draft => ({ bottom_line: bottom, claims, qualifications, partials: [] });
const verified = (d: Qc1Draft, fail: Array<[Qc1ItemKind, number]> = [], via = 0): VerifiedDraft => ({
  items: [
    ...d.claims.map((_, index) => ({ kind: "claim" as const, index })),
    ...d.qualifications.map((_, index) => ({ kind: "qualification" as const, index })),
  ].map((entry) => {
    const bad = fail.some(([kind, index]) => kind === entry.kind && index === entry.index);
    return { ...entry, ok: !bad, code: bad ? "verify_no_witness" : null, stage: bad ? ("checks" as const) : null, spans: [] };
  }),
  bottomLine: { ok: true, code: null, via },
});
const TABLE = loadXunitTable();
const gate = (d: Qc1Draft, pack: Unit[], options: { fail?: Array<[Qc1ItemKind, number]>; question?: string; via?: number } = {}) =>
  xunitGate(d, verified(d, options.fail, options.via), pack, options.question ?? "Invented question about the rule?", TABLE);

const SRC = unit("so-115", "Invented forum rule text about members.");
const GOV = unit("so-243", "(1) Invented general rule.\n\n(2) Invented exceptions (a) one (b) two.\n\n(3) Invented disclosures (a) one (b) two.\n\n(3A) Invented release.");
const GOV2 = unit("so-244", "(1) Invented general rule.\n\n(2) Invented exceptions (a) one (b) two.");
const NEG = "A member may not do the invented act.";
const ALL_243 = [it("so-243", "(2)"), it("so-243", "(3)"), it("so-243", "(3A)")];

test("T1: a served src cite with gov packed and gov_leaf uncited withholds; unverified items never count", () => {
  assert.deepEqual(gate(draft(NEG, [it("so-115", "")]), [SRC, GOV]), { code: XUNIT_GOVERNING_UNCITED, proposed: [] });
  assert.equal(gate(draft(NEG, [it("so-115", "")]), [SRC]).code, null, "gov not packed: no edge");
  const cited = draft(NEG, [it("so-115", "")], [it("so-243", "(1)"), ...ALL_243]);
  assert.equal(gate(cited, [SRC, GOV]).code, null, "gov_leaf and every exception carried");
  assert.equal(gate(cited, [SRC, GOV], { fail: [["qualification", 0]] }).code, XUNIT_GOVERNING_UNCITED, "an unverified gov cite does not count");
  assert.equal(gate(draft(NEG, [it("so-115", "")], [it("so-243", "")]), [SRC, GOV]).code, XUNIT_QUAL_DROPPED, "a whole-unit gov cite clears T1 but carries no exception");
  // src_leaf pins: so-390(4) is a src, so-390(2) is not.
  const q = unit("so-390", "(2) Invented. (4) Invented.");
  assert.equal(gate(draft(NEG, [it("so-390", "(4)")]), [q, GOV]).code, XUNIT_GOVERNING_UNCITED);
  assert.equal(gate(draft(NEG, [it("so-390", "(2)")]), [q, GOV]).code, null);
});

test("governing exceptions: every exception leaf needs a verified served qualification; so-244(2)(b) is required", () => {
  const rule = draft("A draft report is strictly confidential to the committee.", [it("so-244", "(1)")], [it("so-244", "(2)(a)")]);
  assert.equal(gate(rule, [GOV2]).code, XUNIT_QUAL_DROPPED);
  const both = draft(rule.bottom_line, rule.claims, [it("so-244", "(2)(a)"), it("so-244", "(2)(b)")]);
  assert.equal(gate(both, [GOV2]).code, null);
  assert.equal(gate(both, [GOV2], { fail: [["qualification", 1]] }).code, XUNIT_QUAL_DROPPED, "an unverified qualification carries nothing");
  const para = draft(rule.bottom_line, rule.claims, [it("so-244", "(2)")]);
  assert.equal(gate(para, [GOV2]).code, null, "a cite of the whole paragraph (2) carries (2)(a) and (2)(b)");
  // A Bottom line resting on an exception need not carry the others; a permissive Bottom line asserts no general rule.
  const exception = draft("The invented report may not be kept from another member of Parliament.", [it("so-244", "(2)(a)")]);
  assert.equal(gate(exception, [GOV2]).code, null);
  assert.equal(gate(draft("The committee may share its invented report.", [it("so-244", "(1)")]), [GOV2]).code, null);
  // so-243(4) is no exception: citing it carries nothing.
  const so243 = draft(NEG, [it("so-243", "(1)")], [it("so-243", "(2)"), it("so-243", "(3)"), it("so-243", "(4)")]);
  assert.equal(gate(so243, [GOV]).code, XUNIT_QUAL_DROPPED);
});

test("T2: a forum-scoped cite without a forum limiter withholds when another part shares two object lemmas", () => {
  const forum = unit("so-116", "Invented rule on confidential proceedings of a committee.", "RULES OF DEBATE");
  const other = unit("so-900", "Invented text: committee proceedings stay confidential.", "INFORMATION ON PROCEEDINGS");
  const thin = unit("so-901", "Invented text about a committee only.", "INFORMATION ON PROCEEDINGS");
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [forum, other]).code, XUNIT_SCOPE_OVERREACH);
  assert.equal(gate(draft("In a debate, a member may not do the invented act.", [it("so-116", "")]), [forum, other]).code, null, "forum limiter");
  assert.equal(gate(draft("A member may not do it until reported to the House.", [it("so-116", "")]), [forum, other]).code, XUNIT_SCOPE_OVERREACH, "reported to the House is no limiter");
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [forum, thin]).code, null, "one shared lemma is not enough");
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [forum, { ...other, path: forum.path }]).code, null, "same part");
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [{ ...forum, path: undefined }, other]).code, null, "no heading never withholds by heading");
});

test("T3: communicate-class overlap withholds for a forum cite and otherwise proposes table rows, unit keys only", () => {
  const forum = unit("so-117", "Invented text with no listed nouns.", "QUESTIONS TO MINISTERS AND MEMBERS");
  const plain = unit("so-118", "Invented text with no listed nouns.", "GENERAL");
  const other = unit("so-902", "(1) Invented: a member must not disclose the report. (2) Invented: the report is tabled.", "INFORMATION ON PROCEEDINGS");
  const bottom = "A member may not mention the invented report.";
  assert.equal(gate(draft(bottom, [it("so-117", "")]), [forum, other]).code, XUNIT_SCOPE_OVERREACH);
  const logged = gate(draft(bottom, [it("so-118", "")]), [plain, other]);
  assert.deepEqual(logged, { code: null, proposed: [{ src_unit: "so-118", gov_unit: "so-902" }] });
  assert.ok(Object.values(logged.proposed[0]).every((value) => /^so-\d+[a-z]{0,2}$/.test(value)), "unit keys only");
  assert.deepEqual(gate(draft("A member may ask about the invented act.", [it("so-118", "")]), [plain, other]), { code: null, proposed: [] }, "no communicate verb");
});

test("fail closed: an unreadable pin or missing cited unit text withholds as verify_unparsed", () => {
  assert.equal(gate(draft(NEG, [it("so-390", "para 4")]), [unit("so-390", "(4) Invented."), GOV]).code, XUNIT_UNPARSED);
  assert.equal(gate(draft(NEG, [it("so-50", "(1)")]), [{ ...unit("so-50", "x"), sectionContent: "" }]).code, XUNIT_UNPARSED);
  assert.equal(gate(draft(NEG, [it("so-50", "(1)")]), []).code, XUNIT_UNPARSED, "cited unit not in the pack");
  assert.deepEqual(gate(draft(NEG, [it("so-50", "(1)")]), [unit("so-50", "(1) Invented.")]), { code: null, proposed: [] }, "unit outside the table: no effect");
});

test("draftRow: a table that cannot be loaded withholds every row before any call", async () => {
  const caller: DraftCaller & { calls: number } = Object.assign(async () => { caller.calls += 1; return { text: "{}", finishReason: "STOP" }; }, { calls: 0 });
  const outcome = await draftRow({ question: "Invented question?", pack: [SRC, GOV], caller, xunitTable: () => { throw new XunitTableError("sha256_mismatch"); } });
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.code, "verify_xunit_table");
  assert.equal(outcome.answerText, WITHHELD_TEXT);
  assert.equal(caller.calls, 0);
  assert.deepEqual(outcome.trace.draft.attempts, []);
  assert.equal(outcome.trace.xunit, undefined);
});
