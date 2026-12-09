// Verifier pins: verbatim runs match whole words only and read punctuation inside a word as a word break, and the
// lead-in credit for coverage takes every level of the lead-in chain above a three-level pin, not only the nearest.
// Synthetic units with invented text; invented claims only.
import assert from "node:assert/strict";
import test from "node:test";
import { verbatimInSpan, verifyEvidenceClaim, type VerifierUnit } from "../lib/ai/claim-support-verifier";

test("verbatim runs: a run never starts or ends inside a span word", () => {
  const span = "Each invented paper is read when the clerk opens the sitting nowhere else";
  assert.equal(verbatimInSpan("he clerk opens the sitting now", span), false, "starts inside a word");
  assert.equal(verbatimInSpan("the clerk opens the sitting now", span), false, "ends inside a word");
  assert.equal(verbatimInSpan("the clerk opens the sitting nowhere", span), true, "control: whole words");
});

test("verbatim runs: punctuation inside a span word reads as a word break", () => {
  const span = "Each invented paper is read when the clerk opens the self-governing sitting";
  assert.equal(verbatimInSpan("the clerk opens the self governing sitting", span), true);
  assert.equal(verbatimInSpan("the clerk opens the selfgoverning sitting", span), false, "control: the joined word is not in the span");
});

const unit = (key: string, content: string): VerifierUnit => ({ sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content });
const PACK = [unit("so-975", "(1) For each invented ledger, the Clerk must,\n(a) at every sitting,\n(i) record the invented totals.")];
const judge = (claim: string) => verifyEvidenceClaim({ question: "What does the rule provide?", claim, primary: { unit_id: "so-975", leaf_id: "(1)(a)(i)", evidence_span: "record the invented totals" }, second: null, authorities: PACK });

test("lead-in credit: every level above a three-level pin counts toward coverage", () => {
  const top = judge("The invented totals for each ledger are recorded.");
  assert.ok(top.ok || top.stage !== "coverage", JSON.stringify(top));
  const middle = judge("The invented totals are recorded at every sitting.");
  assert.ok(middle.ok || middle.stage !== "coverage", JSON.stringify(middle));
  const neither = judge("The invented totals for each register are recorded.");
  assert.equal(neither.ok ? null : neither.stage, "coverage", "control: a word in no level");
});
