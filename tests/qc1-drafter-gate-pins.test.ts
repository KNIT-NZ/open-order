// Drafter, verifier and registry pins: the row gate runs only on a row with no gap and its proposals reach the trace,
// a throw inside the gate withholds, the qualification union needs a verified claim and every sentence carried with
// the Bottom line checks, the compound split caps and joins, verbatim runs keep word order, the lead-in excludes the
// sentence, and the loosening registry is pinned. Synthetic units with invented text; invented labels only.
import assert from "node:assert/strict";
import test from "node:test";
import { verbatimInSpan, type VerifierUnit } from "../lib/ai/claim-support-verifier";
import { compoundParts, draftRow, verifyDraft, WITHHELD_TEXT, type Qc1Draft, type Qc1Item } from "../lib/ai/qc1-drafter";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { QC1_LOOSENING_IDS, QC1_LOOSENINGS } from "../lib/ai/qc1-loosenings";
import type { XunitTable } from "../lib/ai/qc1-xunit";

type Unit = VerifierUnit & { path?: string[] };
const unit = (key: string, content: string, part?: string): Unit => ({
  sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content,
  ...(part ? { path: ["Chapter 9", "Invented chapter", part, key.toUpperCase(), "Invented heading"] } : {}),
});
const replyWith = (body: unknown): DraftCaller & { calls: number } => {
  const fn = Object.assign(async () => { fn.calls += 1; return { text: JSON.stringify(body), finishReason: "STOP" }; }, { calls: 0 });
  return fn;
};
const FAR = () => Date.now() + 600_000;

const RULE = "A member may not mention the invented report in the hall";
const ROW_PACK = [unit("so-118", `(1) ${RULE}.`, "GENERAL"), unit("so-902", "(1) Invented: each member must never refer to the invented report.", "INFORMATION ON PROCEEDINGS")];
const ROW_QUESTION = "May a member mention the invented report in the hall?";
const CLAIM = { k: "c", t: `${RULE}.`, u: "so-118", l: "(1)", s: RULE, u2: "", l2: "", s2: "" };

test("draftRow: a served row carries the gate proposals in its trace", async () => {
  const outcome = await draftRow({ question: ROW_QUESTION, pack: ROW_PACK, caller: replyWith({ bl: `${RULE}.`, items: [CLAIM] }), budgetDeadlineAt: FAR() });
  assert.equal(outcome.status, "served", JSON.stringify(outcome.trace));
  assert.deepEqual(outcome.trace.xunit, { proposed: [{ src_unit: "so-118", gov_unit: "so-902" }] });
});

test("draftRow: a row already withheld by an earlier check never runs the gate", async () => {
  const bad = { ...CLAIM, k: "q", t: "Each member must sweep the invented floor." };
  const outcome = await draftRow({ question: ROW_QUESTION, pack: ROW_PACK, caller: replyWith({ bl: `${RULE}.`, items: [CLAIM, bad] }), budgetDeadlineAt: FAR() });
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.code, "draft_qualification_unverified");
  assert.equal(outcome.trace.xunit, undefined);
});

test("draftRow: a throw inside the gate withholds the row as verify_unparsed", async () => {
  const table = { sha256: "invented", get rows(): never { throw new Error("invented failure"); } } as unknown as XunitTable;
  const outcome = await draftRow({ question: ROW_QUESTION, pack: ROW_PACK, caller: replyWith({ bl: `${RULE}.`, items: [CLAIM] }), budgetDeadlineAt: FAR(), xunitTable: () => table });
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.code, "verify_unparsed");
  assert.equal(outcome.answerText, WITHHELD_TEXT);
});

const PACK = [
  unit("so-960", "(1) The Clerk must keep the invented journal of the House."),
  unit("so-961", "(1) The Clerk must print the invented order paper each day."),
  unit("so-962", "(1) The Clerk must file the invented returns each week."),
  unit("so-964", "(1) The Speaker must sign the invented warrant each day."),
];
const QUESTION = "What must the Clerk do?";
const item = (claim: string, key: string, span: string): Qc1Item => ({ claim, unit_id: key, leaf_id: "(1)", evidence_span: span, second: null });
const JOURNAL = item("The Clerk must keep the invented journal of the House.", "so-960", "The Clerk must keep the invented journal of the House");
const PAPER = item("The Clerk must print the invented order paper each day.", "so-961", "The Clerk must print the invented order paper each day");
const RETURNS = item("The Clerk must file the invented returns each week.", "so-962", "The Clerk must file the invented returns each week");
const WARRANT = item("The Speaker must sign the invented warrant each day.", "so-964", "The Speaker must sign the invented warrant each day");
const draft = (bottom: string, claims: Qc1Item[], qualifications: Qc1Item[]): Qc1Draft => ({ bottom_line: bottom, claims, qualifications, partials: [] });

test("qual union: with no verified claim, verified qualifications never carry the Bottom line", () => {
  const bottom = "The Clerk must print the invented order paper each day. The Clerk must file the invented returns each week.";
  const verified = verifyDraft(draft(bottom, [], [PAPER, RETURNS]), PACK, QUESTION);
  assert.deepEqual(verified.items.map((entry) => entry.ok), [true, true]);
  assert.equal(verified.bottomLine.ok, false);
});

test("qual union: one uncarried sentence fails the union", () => {
  const bottom = "The Clerk must keep the invented journal of the House. The Clerk must print the invented order paper each day. The Clerk must sweep the invented floor.";
  assert.equal(verifyDraft(draft(bottom, [JOURNAL], [PAPER]), PACK, QUESTION).bottomLine.ok, false);
});

test("qual union: each sentence keeps the Bottom line checks", () => {
  const bottom = "The Clerk must keep the invented journal of the House. The Speaker must sign the invented warrant each day.";
  const verified = verifyDraft(draft(bottom, [JOURNAL], [WARRANT]), PACK, QUESTION);
  assert.deepEqual(verified.items.map((entry) => entry.ok), [true, true]);
  assert.equal(verified.bottomLine.ok, false);
});

test("compound split: four clauses are never split; but joins two clauses", () => {
  const four = ["The Speaker may decide it, and the Clerk must record it, and the House may note it, and a member may ask about it."];
  assert.deepEqual(compoundParts(four), four);
  assert.deepEqual(compoundParts(["The Speaker decides the invented matter, but the Clerk must record it."]), ["The Speaker decides the invented matter.", "The Clerk must record it."]);
});

test("verbatim runs: the words must appear in order", () => {
  assert.equal(verbatimInSpan("when the clerk opens the sitting", "Each invented paper is read aloud when the clerk opens the sitting"), true, "control: in order");
  assert.equal(verbatimInSpan("sitting the opens clerk the when", "Each invented paper is read aloud when the clerk opens the sitting"), false);
});

test("lead-in: the words of the span sentence outside the needle give no coverage", () => {
  const pack = [unit("so-965", "(1) The Clerk must keep the invented journal of the House and must print it weekly.")];
  const claim = item("The Clerk must keep the invented journal of the House and must print it weekly.", "so-965", "The Clerk must keep the invented journal of the House");
  assert.equal(verifyDraft(draft(claim.claim, [claim], []), pack, QUESTION).items[0].ok, false);
});

test("registry: the loosening ids and their landing order are pinned", () => {
  assert.deepEqual([...QC1_LOOSENING_IDS], ["lead_in_credit", "qual_union", "compound_split", "agentless_verbatim"]);
  assert.deepEqual([...QC1_LOOSENINGS], ["lead_in_credit", "qual_union", "compound_split", "agentless_verbatim"]);
});
