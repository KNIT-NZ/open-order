// Claim-support verifier: three withhold vectors, one per rule branch an outside mutation run found unpinned.
// Synthetic units written here; no corpus text and no model call.
import assert from "node:assert/strict";
import test from "node:test";
import { producerView, verifyClaimSupport, type ProducerView, type VerifierInput, type VerifierUnit } from "../lib/ai/claim-support-verifier";

const unit = (label: string, id: string, body: string): VerifierUnit => ({
  sectionId: id, citationLabel: label, documentCorpus: "standing_orders", heading: null, sectionContent: body,
});
function codes(units: VerifierUnit[], answerText: string, question: string, views?: ProducerView[]): string[] {
  const input: VerifierInput = {
    question, answerText, authorities: units, askedAct: null, corpus: { editionOk: true },
    producerViews: views ?? [producerView(units)], routeAuthoredLines: new Set<string>(), unconfirmedLabels: [],
  };
  const result = verifyClaimSupport(input);
  return result.ok ? [] : result.codes;
}

test("a producer view of the same length but a different checksum is withheld", () => {
  const cited = unit("SO 5", "s5", "The Speaker may suspend the sitting.");
  const sameLength: ProducerView = new Map([["s5", { length: cited.sectionContent.length, sha256: "0".repeat(64) }]]);
  assert.deepEqual(codes([cited], "Bottom line:\nThe Speaker may suspend the sitting [SO 5].", "What does the cited provision provide?", [sameLength]),
    ["verify_text_view"]);
});

test("a yes answer from a span with an open exception is withheld", () => {
  const cited = unit("SO 3", "s3", "The Speaker may suspend the sitting unless the House otherwise orders.");
  assert.deepEqual(codes([cited], "Bottom line:\nYes. The Speaker may suspend the sitting unless the House otherwise orders [SO 3].", "May the Speaker suspend the sitting?"),
    ["verify_bottom_line_open_condition"]);
});

test("a span whose only modal clause has another verb than the claim is an unreadable grantee", () => {
  const cited = unit("SO 8", "s8", "The sitting stands suspended and the Clerk must record it.");
  assert.deepEqual(codes([cited], "Bottom line:\nThe sitting stands suspended [SO 8].", "What does the cited provision provide?"),
    ["verify_holder_null_parse"]);
});
