// Row-level holder widening, holder shift, dropped limiters and exclusivity. Short Standing Order spans and invented
// Bottom lines and claims (synthetic labels); no question, draft or answer text from any run.
import assert from "node:assert/strict";
import test from "node:test";
import type { VerifierUnit } from "../lib/ai/claim-support-verifier";
import type { Qc1Draft, Qc1Item, VerifiedDraft } from "../lib/ai/qc1-drafter";
import { affirmativeHolders, askedHolderAct, EXCLUSIVITY_UNSUPPORTED, HOLDER_SHIFT_NONEXPRESS, HOLDER_WIDENED, LIMITER_DROPPED, namedHolders, rowHolderCode, verbStem } from "../lib/ai/qc1-row-holder";

const unit = (key: string, content: string): VerifierUnit => ({ sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: null, sectionContent: content });
const it = (unitId: string, leaf: string, claim: string, span: string): Qc1Item => ({ claim, unit_id: unitId, leaf_id: leaf, evidence_span: span, second: null });
const ok = (d: Qc1Draft): VerifiedDraft => ({
  items: [...d.claims.map((_, index) => ({ kind: "claim" as const, index })), ...d.qualifications.map((_, index) => ({ kind: "qualification" as const, index }))]
    .map((entry) => ({ ...entry, ok: true, code: null, stage: null, spans: [] })),
  bottomLine: { ok: true, code: null, via: 0 },
});
const code = (bottom: string, claims: Qc1Item[], pack: VerifierUnit[], question = "What does the rule provide?", qualifications: Qc1Item[] = []) => {
  const d: Qc1Draft = { bottom_line: bottom, claims, qualifications, partials: [] };
  return rowHolderCode(d, ok(d), pack, question);
};

const S243_2A = "the disclosure, by the committee or by a member of the committee, of proceedings to a member of Parliament or to the Clerk";
const SO243 = unit("so-243", "(1) Invented.\n\n(2) Paragraph (1) does not prevent\u2014\n\n(a) " + S243_2A + ".");
const S204_2 = "The chairperson and the deputy chairperson may be removed from office by the committee only at a meeting of which at least seven days notice is given";
const SO204 = unit("so-204", "(2) " + S204_2 + ".");
const S91 = "The Speaker may name any member whose conduct is grossly disorderly";
const SO91 = unit("so-91", S91 + ".");
const S186_2 = "The Business Committee may determine the size of each committee";
const SO186 = unit("so-186", "(2) " + S186_2 + ".");

test("phrase reader: holders, agents, negation, asked holder and act", () => {
  assert.deepEqual(namedHolders(S243_2A).map((holder) => [holder.head, holder.mods.join(" ")]), [["committee", ""], ["member", "committee"]], "by-agents only; the recipient is not a holder");
  assert.deepEqual(affirmativeHolders("The chairperson cannot remove the chairperson; only the committee may remove the chairperson.").map((holder) => holder.head), ["committee"]);
  assert.deepEqual(affirmativeHolders("A member may table a document by leave of the House.").map((holder) => holder.head), ["member"], "a by-leave grantor is not a holder");
  assert.deepEqual(askedHolderAct("May the committee of the whole House grant leave?"), { holder: { head: "committee", mods: ["house", "whole"] }, act: "grant" });
  assert.deepEqual(askedHolderAct("Can a member name another member?"), { holder: { head: "member", mods: [] }, act: "name" });
  assert.deepEqual(askedHolderAct("Who may name a member?"), { holder: null, act: null });
  assert.deepEqual(askedHolderAct("Can the chairperson be removed?"), { holder: null, act: null }, "a passive question asks about no holder");
  assert.deepEqual(["remove", "removed", "removing"].map(verbStem), ["remov", "remov", "remov"]);
  assert.equal(verbStem("referred"), verbStem("refer"));
});

test("holder widened: a served holder outside the span holder or agent set withholds; negated holders are not judged", () => {
  const span = it("so-243", "(2)(a)", "A member of the committee may disclose proceedings to a member of Parliament.", S243_2A);
  assert.equal(code("A member of the committee may disclose proceedings to a member of Parliament.", [span], [SO243]), null);
  assert.equal(code("Any member of Parliament may disclose the proceedings.", [span], [SO243]), HOLDER_WIDENED, "Bottom line widened to any member of Parliament");
  assert.equal(code("A member of the committee may disclose proceedings.", [{ ...span, claim: "Any member may disclose the proceedings." }], [SO243]), HOLDER_WIDENED, "claim widened");
  const agentless = it("so-50", "", "Any member may do the invented act.", "The invented act is done at the next sitting of the House");
  assert.equal(code("Any member may do the invented act.", [agentless], [unit("so-50", "Invented.")]), null, "an agentless span is left to the existing path");
});

test("holder shift: another holder serves only with the act conferred on it and an express answer for the asked holder", () => {
  const span = it("so-91", "", "The Speaker may name a member whose conduct is grossly disorderly.", S91);
  const question = "Can a member name another member?";
  assert.equal(code("No. The Speaker may name a member.", [span], [SO91], question), HOLDER_SHIFT_NONEXPRESS, "a leading No is not express");
  const express = code("A member may not name another member, and the Speaker may name a member.", [span], [SO91], question);
  assert.notEqual(express, HOLDER_SHIFT_NONEXPRESS, "express answer for the asked holder and the act conferred on the Speaker");
  assert.equal(express, EXCLUSIVITY_UNSUPPORTED, "but allocation alone, with no express term in the span, withholds");
  assert.equal(code("The Speaker may name a member.", [span], [SO91], "Can the Speaker name a member?"), null, "no shift");
});

test("limiter dropped: a listed span limiter must appear in some served text of the row", () => {
  const span = it("so-204", "(2)", "The committee may remove its chairperson only at a meeting with seven days notice.", S204_2);
  assert.equal(code("The committee may remove its chairperson at a meeting with seven days notice.", [span], [SO204]), null, "carried by the claim (row level)");
  assert.equal(code("The committee may remove its chairperson.", [{ ...span, claim: "The committee may remove its chairperson at a meeting." }], [SO204]), LIMITER_DROPPED);
});

test("exclusivity: an allocation needs an express term in the same span clause as the holder or the act verb", () => {
  const span = it("so-186", "(2)", "The Business Committee may determine the size of each committee.", S186_2);
  assert.equal(code("Only the Business Committee may determine the size of each committee.", [span], [SO186]), EXCLUSIVITY_UNSUPPORTED);
  assert.equal(code("The Business Committee may determine the size of each committee.", [span], [SO186]), null, "no allocation claimed");
  const move = it("so-182", "(2)", "The member in charge of a bill may move to report progress.", "The member in charge of a bill may move that the committee report progress and sit again presently");
  assert.equal(code("Only the member in charge of a bill may move to report progress and sit again.", [move], [unit("so-182", "(2) Invented.")]), EXCLUSIVITY_UNSUPPORTED, "a long only-holder phrase is still read");
  const removal = it("so-204", "(2)", "The committee may remove the chairperson only at a meeting with seven days notice.", S204_2);
  assert.equal(code("The chairperson cannot remove the chairperson; only the committee may remove the chairperson, at a meeting with seven days notice.", [removal], [SO204], "Can the chairperson remove the chairperson?"), null,
    "only in the same clause as the committee: clause-level match");
});
