import assert from "node:assert/strict";
import test from "node:test";
import {
  claimRemovalCode,
  extractAnswerClaims,
  finalCountGate,
  pruneUnverifiedCountSentences,
  pruneValidatedAnswerContent,
  unverifiedCountClaimIds,
} from "../lib/procedural-reasoning";

// B-match in the reasoning layer. All inputs are CONSTRUCTED; none is row text.

const AUTHORITIES = [
  { citationLabel: "SO 1", sectionContent: "(1) A committee must report within 40 working days.\n\n(2) The report is then published." },
  { citationLabel: "SO 2", sectionContent: "A petition is discharged from the committee." },
];

test("unverifiedCountClaimIds vetoes a claim whose count the cited section does not state", () => {
  const text = "Bottom line:\nA committee must report within 30 working days [SO 1].\n\nWhat this means:\nA committee must report within 40 working days [SO 1].\nA petition is discharged from the committee [SO 2].";
  const claims = extractAnswerClaims(text);
  assert.deepEqual(unverifiedCountClaimIds({ claims, authorities: AUTHORITIES }), [claims[0].id]);
});

test("Count-only bracket rule: claimRemovalCode names a line dropped only for count brackets with no label", () => {
  const allowed = new Set(["SO 1"]);
  assert.equal(claimRemovalCode("A committee reports [40 working days].", allowed), "unverified_count");
  assert.equal(claimRemovalCode("A bill passes by a [2/3 majority].", allowed), "unverified_count");
  assert.equal(claimRemovalCode("A committee reports [SO 99].", allowed), "citation_not_admitted");
  assert.equal(claimRemovalCode("A committee reports [SO 99] [40 working days].", allowed), "citation_not_admitted");
  const pruned = pruneValidatedAnswerContent({ answerText: "Bottom line:\nA committee reports [40 working days].", authorities: AUTHORITIES });
  assert.deepEqual(pruned.removalCodes, ["unverified_count"]);
});

test("L-14 the sentence prune drops only the failing sentence when a cited sentence still serves", () => {
  const lead = "Bottom line:\nA committee must report within 30 working days. A petition is discharged from the committee [SO 2].";
  const out = pruneUnverifiedCountSentences({ answerText: lead, authorities: AUTHORITIES });
  assert.equal(out.prunedText, "Bottom line:\nA petition is discharged from the committee [SO 2].");
  assert.equal(out.removedSentences.length, 1);
  const both = "Bottom line:\nA committee must report within 30 working days [SO 1]. A petition is discharged from the committee [SO 2].";
  assert.equal(pruneUnverifiedCountSentences({ answerText: both, authorities: AUTHORITIES }).prunedText, "Bottom line:\nA petition is discharged from the committee [SO 2].");
  const all = "Bottom line:\nA committee must report within 30 working days [SO 1].";
  assert.equal(pruneUnverifiedCountSentences({ answerText: all, authorities: AUTHORITIES }).prunedText, all);
  const noCite = "Bottom line:\nA committee must report within 30 working days [SO 1]. It is published.";
  assert.equal(pruneUnverifiedCountSentences({ answerText: noCite, authorities: AUTHORITIES }).prunedText, noCite);
});

test("Fail-closed rule: the final gate removes every failing claim and reports a failing line it could not remove", () => {
  const text = "Bottom line:\nA petition is discharged from the committee [SO 2].\n\nWhat this means:\nA committee must report within 30 working days [SO 1].\nA committee must report within 40 working days [SO 1].";
  const gated = finalCountGate({ answerText: text, authorities: AUTHORITIES });
  assert.equal(gated.removedClaimIds.length, 1);
  assert.equal(gated.text.includes("30 working days"), false);
  assert.equal(gated.text.includes("40 working days"), true);
  assert.equal(gated.failing, false);
  const clean = finalCountGate({ answerText: "Bottom line:\nA committee must report within 40 working days [SO 1].", authorities: AUTHORITIES });
  assert.deepEqual(clean.removedClaimIds, []);
  assert.equal(clean.failing, false);
  const stuck = finalCountGate({ answerText: "Bottom line:\nA committee must report within 30 working days.", authorities: AUTHORITIES });
  assert.equal(stuck.failing, true, "an uncited count line is never served");
  const emptied = finalCountGate({ answerText: "Bottom line:\nA committee must report within 30 working days [SO 1].", authorities: AUTHORITIES });
  assert.equal(emptied.text.includes("30 working days"), false);
});
