// Drafter union pins: one claim that carries each sentence but not the whole Bottom line never carries it through
// either union, the compound split looks at most four words ahead for the second verb, a throw while the gate call is
// being set up withholds the row, and qualification spans are never read for the Bottom line when the qualification
// union cannot apply (no verified claim, or a one-sentence Bottom line). Synthetic units with invented text.
import assert from "node:assert/strict";
import test from "node:test";
import { verifyEvidenceClaim, type VerifierUnit } from "../lib/ai/claim-support-verifier";
import { compoundParts, draftRow, verifyDraft, WITHHELD_TEXT, type Qc1Draft, type Qc1Item } from "../lib/ai/qc1-drafter";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";

const reads = new Map<string, number>();
const unit = (key: string, content: string): VerifierUnit => {
  const out = { sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading" } as VerifierUnit;
  Object.defineProperty(out, "sectionContent", { enumerable: true, get: () => { reads.set(key, (reads.get(key) ?? 0) + 1); return content; } });
  return out;
};
const item = (claim: string, key: string, span: string): Qc1Item => ({ claim, unit_id: key, leaf_id: "(1)", evidence_span: span, second: null });
const draft = (bottom: string, claims: Qc1Item[], qualifications: Qc1Item[] = []): Qc1Draft => ({ bottom_line: bottom, claims, qualifications, partials: [] });

const TWO = "The Clerk must keep the invented journal and the Speaker must sign the invented warrant";
const PACK = [
  unit("so-970", `(1) ${TWO}.`),
  unit("so-971", "(1) The Clerk must file the invented returns each week."),
  unit("so-960", "(1) The Clerk must keep the invented journal of the House."),
  unit("so-961", "(1) The Clerk must print the invented order paper each day."),
  unit("so-962", "(1) The Clerk must file the invented weekly returns."),
];
const QUESTION = "What happens to the invented papers?";
const BOTH = item("The Clerk must keep the invented journal.", "so-970", TWO);
const RETURNS = item("The Clerk must file the invented returns each week.", "so-971", "The Clerk must file the invented returns each week");
const SPLIT = "The Clerk keeps the invented journal. The Speaker signs the invented warrant.";

test("claim union: one claim that carries each sentence but not the whole Bottom line never carries it", () => {
  const verified = verifyDraft(draft(SPLIT, [BOTH, RETURNS]), PACK, QUESTION);
  assert.deepEqual(verified.items.map((entry) => entry.ok), [true, true]);
  assert.equal(verified.bottomLine.ok, false);
  assert.equal(verified.bottomLine.support, undefined);
  for (const part of ["The Clerk keeps the invented journal.", "The Speaker signs the invented warrant."]) {
    assert.equal(verifyEvidenceClaim({ question: QUESTION, claim: part, primary: { unit_id: "so-970", leaf_id: "(1)", evidence_span: TWO }, second: null, authorities: PACK, bottomLine: true }).ok, true, `control: the one span carries ${part}`);
  }
});

test("qual union: one claim that carries each sentence, with a verified qualification carrying none, never carries it", () => {
  const verified = verifyDraft(draft(SPLIT, [BOTH], [RETURNS]), PACK, QUESTION);
  assert.deepEqual(verified.items.map((entry) => entry.ok), [true, true]);
  assert.equal(verified.bottomLine.ok, false);
  assert.equal(verified.bottomLine.qualSupport, undefined);
});

test("compound split: the second clause verb must come within four words of the join", () => {
  const far = ["The Speaker decides the invented matter, and the invented senior deputy record clerk must record it."];
  assert.deepEqual(compoundParts(far), far);
  const near = ["The Speaker decides the invented matter, and the record clerk must record it."];
  assert.deepEqual(compoundParts(near), ["The Speaker decides the invented matter.", "The record clerk must record it."], "control: two words ahead");
});

const RULE = "A member may not mention the invented report in the hall";
const ROW_PACK = [unit("so-118", `(1) ${RULE}.`)];
const ROW_QUESTION = "May a member mention the invented report in the hall?";
const replyWith = (body: unknown): DraftCaller => async () => ({ text: JSON.stringify(body), finishReason: "STOP" });
const CLAIM = { k: "c", t: `${RULE}.`, u: "so-118", l: "(1)", s: RULE, u2: "", l2: "", s2: "" };

test("draftRow: a throw while the gate call is being set up withholds the row as verify_unparsed", async () => {
  const served = await draftRow({ question: ROW_QUESTION, pack: ROW_PACK, caller: replyWith({ bl: `${RULE}.`, items: [CLAIM] }), budgetDeadlineAt: Date.now() + 600_000 });
  assert.equal(served.status, "served", "control: the same row is served");
  let questionReads = 0;
  const options = {
    pack: ROW_PACK, caller: replyWith({ bl: `${RULE}.`, items: [CLAIM] }), budgetDeadlineAt: Date.now() + 600_000,
    // Read 1 builds the prompt, read 2 verifies the draft, read 3 is the gate call; only that read fails.
    get question(): string { questionReads += 1; if (questionReads === 3) throw new Error("invented failure"); return ROW_QUESTION; },
  };
  const outcome = await draftRow(options);
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.code, "verify_unparsed");
  assert.equal(outcome.answerText, WITHHELD_TEXT);
});

const PAPER = item("The Clerk must print the invented order paper each day.", "so-961", "The Clerk must print the invented order paper each day");
const WEEKLY = item("The Clerk must file the invented weekly returns.", "so-962", "The Clerk must file the invented weekly returns");
const JOURNAL = item("The Clerk must keep the invented journal of the House.", "so-960", "The Clerk must keep the invented journal of the House");
const readsOf = (key: string, run: () => unknown): number => { reads.clear(); run(); return reads.get(key) ?? 0; };
const ownCheck = (entry: Qc1Item, question: string) => readsOf(entry.unit_id, () => verifyEvidenceClaim({ question, claim: entry.claim, primary: { unit_id: entry.unit_id, leaf_id: entry.leaf_id, evidence_span: entry.evidence_span }, second: null, authorities: PACK }));

test("qual union: with no verified claim, qualification spans are read only for their own checks", () => {
  const question = "What must the Clerk do?";
  const bottom = "The Clerk must print the invented order paper each day. The Clerk must file the invented weekly returns.";
  const d = draft(bottom, [], [PAPER, WEEKLY]);
  assert.equal(verifyDraft(d, PACK, question).bottomLine.ok, false);
  assert.ok(ownCheck(PAPER, question) > 0);
  assert.equal(readsOf("so-961", () => verifyDraft(d, PACK, question)), ownCheck(PAPER, question));
  assert.equal(readsOf("so-962", () => verifyDraft(d, PACK, question)), ownCheck(WEEKLY, question));
});

test("qual union: a one-sentence Bottom line never reads a qualification span", () => {
  const question = "What must the Clerk do?";
  const d = draft("The Clerk must print the invented order paper each day.", [JOURNAL], [PAPER]);
  const verified = verifyDraft(d, PACK, question);
  assert.deepEqual(verified.items.map((entry) => entry.ok), [true, true]);
  assert.equal(verified.bottomLine.ok, false);
  assert.ok(ownCheck(PAPER, question) > 0);
  assert.equal(readsOf("so-961", () => verifyDraft(d, PACK, question)), ownCheck(PAPER, question));
  const two = draft("The Clerk must keep the invented journal of the House. The Clerk must print the invented order paper each day.", [JOURNAL], [PAPER]);
  assert.ok(readsOf("so-961", () => verifyDraft(two, PACK, question)) > ownCheck(PAPER, question), "control: a two-sentence Bottom line reads it");
});
