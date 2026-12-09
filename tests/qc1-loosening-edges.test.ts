// Loosening edges: the qualification union needs a claim anchor and verified qualifications; the compound split is
// for one sentence whose clauses each have a verb; the agentless verbatim pass does not lift a holder-neutral span.
// Synthetic units with invented text; invented labels only.
import assert from "node:assert/strict";
import test from "node:test";
import { checkHolder, type VerifierUnit, type WitnessSpan } from "../lib/ai/claim-support-verifier";
import { compoundParts, verifyDraft, type Qc1Draft, type Qc1Item } from "../lib/ai/qc1-drafter";

const unit = (key: string, content: string): VerifierUnit => ({ sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content });
const PACK = [
  unit("so-960", "(1) The Clerk must keep the invented journal of the House."),
  unit("so-961", "(1) The Clerk must print the invented order paper each day."),
  unit("so-962", "(1) The Clerk must file the invented returns each week."),
];
const QUESTION = "What must the Clerk do?";
const item = (claim: string, key: string, span: string): Qc1Item => ({ claim, unit_id: key, leaf_id: "(1)", evidence_span: span, second: null });
const JOURNAL = item("The Clerk must keep the invented journal of the House.", "so-960", "The Clerk must keep the invented journal of the House");
const PAPER = item("The Clerk must print the invented order paper each day.", "so-961", "The Clerk must print the invented order paper each day");
const RETURNS = item("The Clerk must file the invented returns each week.", "so-962", "The Clerk must file the invented returns each week");
const draft = (bottom: string, claims: Qc1Item[], qualifications: Qc1Item[]): Qc1Draft => ({ bottom_line: bottom, claims, qualifications, partials: [] });

test("qual union: verified qualifications that carry every sentence still need a sentence carried by a verified claim", () => {
  const bottom = "The Clerk must print the invented order paper each day. The Clerk must file the invented returns each week.";
  const verified = verifyDraft(draft(bottom, [JOURNAL], [PAPER, RETURNS]), PACK, QUESTION);
  assert.deepEqual(verified.items.map((entry) => entry.ok), [true, true, true]);
  assert.equal(verified.bottomLine.ok, false);
});

test("qual union: a qualification whose own check failed never carries a sentence", () => {
  const bottom = "The Clerk must keep the invented journal of the House. The Clerk must print the invented order paper each day.";
  const ok = verifyDraft(draft(bottom, [JOURNAL], [PAPER]), PACK, QUESTION);
  assert.equal(ok.bottomLine.ok, true, "control: a verified qualification joins the union");
  const failed = verifyDraft(draft(bottom, [JOURNAL], [{ ...PAPER, claim: "The Clerk must sweep the invented floor." }]), PACK, QUESTION);
  assert.equal(failed.items[1].ok, false);
  assert.equal(failed.bottomLine.ok, false);
});

test("compound split: a Bottom line of several sentences is never split", () => {
  const parts = ["The Speaker decides the invented matter, and the Clerk must record it.", "A second invented sentence."];
  assert.deepEqual(compoundParts(parts), parts);
});

test("compound split: every clause needs its own verb", () => {
  assert.deepEqual(compoundParts(["The invented matter at noon, and the Clerk must record it."]), ["The invented matter at noon, and the Clerk must record it."]);
});

test("agentless verbatim: a verbatim claim against a holder-neutral span is still refused", () => {
  const su = unit("so-963", "Invented.");
  const text = "The Clerk keeps the invented journal of each sitting day";
  const span = { unit: su, citation: "SO-963", text, scope: text, kind: "paragraph", listItems: [], items: ["keeps the invented journal of each sitting day"] } as unknown as WitnessSpan;
  assert.equal(checkHolder({ proposition: text, isFirstBottomLine: false }, span, "What does the rule provide?"), "verify_holder_null_parse");
});
