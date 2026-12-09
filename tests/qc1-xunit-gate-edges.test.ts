// Cross-unit gate edges: the T2 lemma threshold, second evidence refs, the communicate class, the order of governing
// exceptions before row holder checks, and the gate wiring in draftRow. Synthetic units with invented text under real
// unit keys; invented labels only.
import assert from "node:assert/strict";
import test from "node:test";
import type { VerifierUnit } from "../lib/ai/claim-support-verifier";
import { draftRow, WITHHELD_TEXT, type Qc1Draft, type Qc1Item, type VerifiedDraft } from "../lib/ai/qc1-drafter";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { LIMITER_DROPPED } from "../lib/ai/qc1-row-holder";
import { loadXunitTable, xunitGate, XUNIT_GOVERNING_UNCITED, XUNIT_QUAL_DROPPED, XUNIT_SCOPE_OVERREACH } from "../lib/ai/qc1-xunit";

type Unit = VerifierUnit & { path?: string[] };
const unit = (key: string, content: string, part?: string): Unit => ({
  sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content,
  ...(part ? { path: ["Chapter 9", "Invented chapter", part, key.toUpperCase(), "Invented heading"] } : {}),
});
const it = (unitId: string, leaf: string, span = "invented span words for this fixture here"): Qc1Item => ({ claim: "Invented plain claim.", unit_id: unitId, leaf_id: leaf, evidence_span: span, second: null });
const draft = (bottom: string, claims: Qc1Item[], qualifications: Qc1Item[] = []): Qc1Draft => ({ bottom_line: bottom, claims, qualifications, partials: [] });
const verified = (d: Qc1Draft): VerifiedDraft => ({
  items: [...d.claims.map((_, index) => ({ kind: "claim" as const, index })), ...d.qualifications.map((_, index) => ({ kind: "qualification" as const, index }))]
    .map((entry) => ({ ...entry, ok: true, code: null, stage: null, spans: [] })),
  bottomLine: { ok: true, code: null, via: 0 },
});
const TABLE = loadXunitTable();
const gate = (d: Qc1Draft, pack: Unit[], question = "Invented question about the rule?") => xunitGate(d, verified(d), pack, question, TABLE);
const NEG = "A member may not do the invented act.";

test("T2: exactly two shared object lemmas are enough to withhold", () => {
  const forum = unit("so-116", "Invented rule on confidential proceedings of a committee.", "RULES OF DEBATE");
  const two = unit("so-900", "Invented text: committee proceedings are open.", "INFORMATION ON PROCEEDINGS");
  assert.equal(gate(draft(NEG, [it("so-116", "")]), [forum, two]).code, XUNIT_SCOPE_OVERREACH);
});

test("T1: a verified second evidence ref at the governing leaf counts as a governing cite", () => {
  const src = unit("so-115", "Invented forum rule text about members.");
  const gov = unit("so-243", "(1) Invented general rule.\n\n(2) Invented exceptions (a) one (b) two.\n\n(3) Invented disclosures (a) one (b) two.\n\n(3A) Invented release.");
  const quals = [it("so-243", "(2)"), it("so-243", "(3)"), it("so-243", "(3A)")];
  const withSecond: Qc1Item = { ...it("so-115", ""), second: { unit_id: "so-243", leaf_id: "(1)", evidence_span: "invented second span words here" } };
  assert.equal(gate(draft(NEG, [withSecond], quals), [src, gov]).code, null);
  assert.equal(gate(draft(NEG, [it("so-115", "")], quals), [src, gov]).code, XUNIT_GOVERNING_UNCITED, "without the second ref the edge fires");
});

test("T3: refer is a communicate-class verb", () => {
  const plain = unit("so-118", "Invented text with no listed nouns.", "GENERAL");
  const other = unit("so-902", "(1) Invented: each member must never refer to the invented report. (2) Invented: the report is tabled.", "INFORMATION ON PROCEEDINGS");
  assert.deepEqual(gate(draft("A member may not refer to the invented report.", [it("so-118", "")]), [plain, other]), { code: null, proposed: [{ src_unit: "so-118", gov_unit: "so-902" }] });
});

test("order: governing exceptions are judged before the row holder checks", () => {
  const gov = unit("so-244", "(1) Invented general rule.\n\n(2) Invented exceptions (a) one (b) two.");
  const claim = it("so-244", "(1)", "invented words that run until the end");
  const bottom = "A draft report is strictly confidential to the committee.";
  assert.equal(gate(draft(bottom, [claim], [it("so-244", "(2)(a)")]), [gov]).code, XUNIT_QUAL_DROPPED);
  assert.equal(gate(draft(bottom, [claim], [it("so-244", "(2)(a)"), it("so-244", "(2)(b)")]), [gov]).code, LIMITER_DROPPED, "exceptions carried: the limiter fires");
});

test("draftRow: a row every item check serves is withheld when the gate withholds it", async () => {
  const text = "A member may not mention confidential proceedings of a committee in the invented hall";
  const forum = unit("so-116", `(1) ${text}.`, "RULES OF DEBATE");
  const other = unit("so-900", "(1) Invented text: committee proceedings stay confidential.", "INFORMATION ON PROCEEDINGS");
  const wire = { bl: `${text}.`, items: [{ k: "c", t: `${text}.`, u: "so-116", l: "(1)", s: text, u2: "", l2: "", s2: "" }] };
  const caller: DraftCaller & { calls: number } = Object.assign(async () => { caller.calls += 1; return { text: JSON.stringify(wire), finishReason: "STOP" }; }, { calls: 0 });
  const question = "What does the rule provide on this matter?";
  const served = await draftRow({ question, pack: [forum], caller, budgetDeadlineAt: Date.now() + 600_000 });
  assert.equal(served.status, "served", "control: the row is served without the other part");
  const outcome = await draftRow({ question, pack: [forum, other], caller, budgetDeadlineAt: Date.now() + 600_000 });
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.code, XUNIT_SCOPE_OVERREACH);
  assert.equal(outcome.answerText, WITHHELD_TEXT);
});
