// Row gate pins: table field count, forum limiter words, heading resolution, object lemmas, T3 clause tests,
// known-row exclusion, proposal order, exception reach and carriage, and fail-closed lookups.
// Synthetic units with invented text under real unit keys; drafts are invented labels, never question or answer text.
import assert from "node:assert/strict";
import test from "node:test";
import type { VerifierUnit } from "../lib/ai/claim-support-verifier";
import type { Qc1Draft, Qc1Item, Qc1ItemKind, VerifiedDraft } from "../lib/ai/qc1-drafter";
import { loadXunitTable, parseXunitTable, xunitGate, XunitTableError, XUNIT_GOVERNING_UNCITED, XUNIT_HEADER, XUNIT_QUAL_DROPPED, XUNIT_SCOPE_OVERREACH, XUNIT_UNPARSED, type XunitTable } from "../lib/ai/qc1-xunit";

type Unit = VerifierUnit & { path?: string[] };
const unit = (key: string, content: string, part?: string, path?: string[]): Unit => ({
  sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content,
  ...(path ? { path } : part ? { path: ["Chapter 9", "Invented chapter", part, key.toUpperCase(), "Invented heading"] } : {}),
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
const gate = (d: Qc1Draft, pack: Unit[], options: { question?: string; table?: XunitTable } = {}) =>
  xunitGate(d, verified(d), pack, options.question ?? "Invented question about the rule?", options.table ?? TABLE);

const NEG = "A member may not do the invented act.";
const GOV = unit("so-243", "(1) Invented general rule.\n\n(2) Invented exceptions (a) one (b) two.\n\n(3) Invented disclosures (a) one (b) two.\n\n(3A) Invented release.");
const GOV2 = unit("so-244", "(1) Invented general rule.\n\n(2) Invented exceptions (a) one (b) two.");
const FORUM = unit("so-116", "Invented rule on confidential proceedings of a committee.", "RULES OF DEBATE");
const OTHER = unit("so-900", "Invented text: committee proceedings stay confidential.", "INFORMATION ON PROCEEDINGS");

test("table rows: a row with more fields than the header is refused", () => {
  const header = XUNIT_HEADER.join("\t");
  const row = ["so-1", "*", "so-2", "(1)", "(2)(a)", "lexical", "rules_of_debate"].join("\t");
  assert.equal(parseXunitTable(`${header}\n${row}\n`).length, 1);
  assert.throws(() => parseXunitTable(`${header}\n${row}\textra\n`), (error) => error instanceof XunitTableError && /fields/.test(error.reason));
});

test("T2: a during-a-debate limiter scopes the forum cite", () => {
  assert.equal(gate(draft("During a debate, a member may not do the invented act.", [it("so-116", "")]), [FORUM, OTHER]).code, null);
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [FORUM, OTHER]).code, XUNIT_SCOPE_OVERREACH, "control: no limiter");
});

test("T2: an uncited unit with no heading path is never another part", () => {
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [FORUM, { ...OTHER, path: undefined }]).code, null);
});

test("T2: confidential counts as an object lemma", () => {
  const forum = unit("so-116", "Invented rule on confidential proceedings.", "RULES OF DEBATE");
  const other = unit("so-900", "Invented text: such proceedings stay confidential.", "INFORMATION ON PROCEEDINGS");
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [forum, other]).code, XUNIT_SCOPE_OVERREACH);
});

test("T2: a unit key step before the part heading is not the part", () => {
  const forum = unit("so-116", FORUM.sectionContent, undefined, ["SO 116", "RULES OF DEBATE", "Invented heading"]);
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [forum, OTHER]).code, XUNIT_SCOPE_OVERREACH);
});

test("T2: a cited unit missing from the pack fails closed even when a later check would withhold otherwise", () => {
  const cited = draft("The clerk may not share the invented report.", [it("so-115", "")], [it("so-243", "(1)")]);
  assert.equal(gate(cited, [GOV]).code, XUNIT_UNPARSED);
});

const T3_FORUM = unit("so-117", "Invented text with no listed nouns.", "QUESTIONS TO MINISTERS AND MEMBERS");
const T3_PLAIN = unit("so-118", "Invented text with no listed nouns.", "GENERAL");
const T3_OTHER = unit("so-902", "(1) Invented: a member must not disclose the report.", "INFORMATION ON PROCEEDINGS");
const T3_BOTTOM = "A member may not mention the invented report.";

test("T3: a forum cite with a forum limiter is not withheld", () => {
  assert.deepEqual(gate(draft("In a debate, a member may not mention the invented report.", [it("so-117", "")]), [T3_FORUM, T3_OTHER]), { code: null, proposed: [] });
});

test("T3: an uncited clause needs a modal and a shared object lemma", () => {
  const noModal = unit("so-902", "(1) Invented: the clerk will publish the report.", "INFORMATION ON PROCEEDINGS");
  assert.deepEqual(gate(draft(T3_BOTTOM, [it("so-118", "")]), [T3_PLAIN, noModal]), { code: null, proposed: [] }, "no modal");
  const noObject = unit("so-902", "(1) Invented: a member must not mention the minutes.", "INFORMATION ON PROCEEDINGS");
  assert.deepEqual(gate(draft(T3_BOTTOM, [it("so-118", "")]), [T3_PLAIN, noObject]), { code: null, proposed: [] }, "no shared object");
});

test("T3: a pair already in the table is never proposed", () => {
  const src = unit("so-390", "(2) Invented. (4) Invented.");
  const gov = unit("so-243", "(1) Invented: a member must not disclose the report.");
  assert.deepEqual(gate(draft(T3_BOTTOM, [it("so-390", "(2)")]), [src, gov]), { code: null, proposed: [] });
});

test("T3: proposals are sorted by key", () => {
  const second = unit("so-903", "(1) Invented: a member must not disclose the report.", "INFORMATION ON PROCEEDINGS");
  assert.deepEqual(gate(draft(T3_BOTTOM, [it("so-118", "")]), [T3_PLAIN, second, T3_OTHER]), {
    code: null, proposed: [{ src_unit: "so-118", gov_unit: "so-902" }, { src_unit: "so-118", gov_unit: "so-903" }],
  });
});

test("T3: a communicate verb in the question alone opens the overlap check", () => {
  const out = gate(draft("A member may not do this with the invented report.", [it("so-118", "")]), [T3_PLAIN, T3_OTHER], { question: "May a member mention the invented report?" });
  assert.deepEqual(out, { code: null, proposed: [{ src_unit: "so-118", gov_unit: "so-902" }] });
});

test("exceptions: a structural row is reached only through its governing leaf", () => {
  assert.deepEqual(gate(draft(NEG, [it("so-243", "(4)")]), [GOV]), { code: null, proposed: [] });
});

test("exceptions: support at the governing leaf asserts no exception even when an exception sits under it", () => {
  const header = XUNIT_HEADER.join("\t");
  const rows = parseXunitTable(`${header}\n${["so-950", "*", "so-951", "(2)", "(2)(a),(2)(b)", "lexical", "rules_of_debate"].join("\t")}\n`);
  const table: XunitTable = { sha256: TABLE.sha256, rows };
  const gov = unit("so-951", "(1) Invented.\n\n(2) Invented rule (a) one (b) two.");
  assert.equal(gate(draft(NEG, [it("so-951", "(2)(a)")]), [gov], { table }).code, XUNIT_QUAL_DROPPED);
  assert.equal(gate(draft(NEG, [it("so-951", "(2)(a)")], [it("so-951", "(2)(a)"), it("so-951", "(2)(b)")]), [gov], { table }).code, null, "control: both carried");
});

test("exceptions: a verified claim at an exception leaf carries nothing; only qualifications carry", () => {
  const rule = draft("An invented draft stays strictly confidential within the panel.", [it("so-244", "(1)"), it("so-244", "(2)(a)"), it("so-244", "(2)(b)")]);
  assert.equal(gate(rule, [GOV2]).code, XUNIT_QUAL_DROPPED);
});

test("served items: a verdict pointing at a missing item fails closed before T1", () => {
  const d = draft(NEG, [it("so-115", "")]);
  const v = verified(d);
  const broken: VerifiedDraft = { ...v, items: [...v.items, { kind: "claim", index: 5, ok: true, code: null, stage: null, spans: [] }] };
  assert.equal(xunitGate(d, broken, [unit("so-115", "Invented."), GOV], "Invented question?", TABLE).code, XUNIT_UNPARSED);
  assert.equal(xunitGate(d, v, [unit("so-115", "Invented."), GOV], "Invented question?", TABLE).code, XUNIT_GOVERNING_UNCITED, "control");
});
