// Loosening: a claim that runs verbatim inside an agentless span is not refused as agentless. Invented span text.
import assert from "node:assert/strict";
import test from "node:test";
import { checkHolder, verbatimInSpan, type WitnessSpan } from "../lib/ai/claim-support-verifier";

const unit = { sectionId: "so-1", citationLabel: "SO 1", documentCorpus: "standing_orders", heading: null, sectionContent: "Invented." };
const span = (text: string): WitnessSpan => ({ unit, citation: "SO 1", text, scope: text, kind: "sentence", listItems: [] });
const SPAN = "The bill may be reported back when the committee reports to the House on the bill";
const holder = (claim: string, question = "What does the rule provide?") => checkHolder({ proposition: claim, isFirstBottomLine: false }, span(SPAN), question);

test("verbatim runs: six words or more, in order, word for word", () => {
  assert.equal(verbatimInSpan("the committee reports to the House on the bill", SPAN), true);
  assert.equal(verbatimInSpan("reports to the House on", SPAN), false, "under six words");
  assert.equal(verbatimInSpan("the Speaker reports to the House on the bill", SPAN), false);
});

test("an agentless span passes a verbatim claim; a claim naming another actor is still refused", () => {
  assert.equal(holder("the committee reports to the House on the bill"), null);
  assert.equal(holder("the Speaker reports to the House on the bill"), "verify_holder_agentless");
});
