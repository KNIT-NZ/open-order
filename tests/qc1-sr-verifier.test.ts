// The verifier matches a ruling span against the whole ruling text (one unit per ruling). Invented ruling text only.
import assert from "node:assert/strict";
import test from "node:test";
import { locateEvidence, verifyEvidenceClaim, type VerifierUnit } from "../lib/ai/claim-support-verifier";

const RULING: VerifierUnit = {
  sectionId: "sr-9-1", citationLabel: "SR 9/1", documentCorpus: "speakers_rulings", heading: "Invented heading",
  sectionContent: "The chair rules on every invented objection raised during the reading of the invented report.\n1999, Vol. 1, p. 1. Invented precedent note about the reading.\nSee also an invented cross note.",
};
const SO: VerifierUnit = {
  sectionId: "so-50", citationLabel: "SO 50", documentCorpus: "standing_orders", heading: "Invented",
  sectionContent: "(1) The Speaker may suspend the sitting of the House for a stated period.\n(2) The Speaker decides when the sitting resumes.",
};
const ref = (unit_id: string, leaf_id: string, evidence_span: string) => ({ unit_id, leaf_id, evidence_span });
const located = (span: string, leaf = "") => locateEvidence(ref("sr-9-1", leaf, span), [RULING, SO]);

test("a span in the ruling body or in any note matches, with or without a leaf pin", () => {
  for (const leaf of ["", "(1)", "0", "2"]) {
    const body = located("rules on every invented objection raised during the reading", leaf);
    assert.equal(body.ok, true, `body, leaf ${JSON.stringify(leaf)}`);
    if (body.ok) assert.equal(body.located.citation, "SR 9/1", "the citation is the whole ruling");
    assert.equal(located("Invented precedent note about the reading", leaf).ok, true, `note, leaf ${JSON.stringify(leaf)}`);
  }
});

test("a span running from the body into a note matches against the whole ruling", () => {
  const result = located("reading of the invented report. 1999, Vol. 1, p. 1");
  assert.equal(result.ok, true);
});

test("a span not in the ruling is a mismatch, never a wrong leaf or a pin failure", () => {
  assert.deepEqual(located("rules on every invented objection raised at any time"), { ok: false, code: "verify_span_mismatch" });
  assert.deepEqual(located("rules on every invented objection raised at any time", "(3)"), { ok: false, code: "verify_span_mismatch" });
});

test("Standing Orders units keep leaf-scoped matching", () => {
  assert.deepEqual(locateEvidence(ref("so-50", "(1)", "The Speaker decides when the sitting resumes"), [RULING, SO]), { ok: false, code: "verify_span_wrong_leaf" });
  assert.deepEqual(locateEvidence(ref("so-50", "(9)", "The Speaker decides when the sitting resumes"), [RULING, SO]), { ok: false, code: "verify_cite_pin" });
});

test("a modal claim resting on a ruling alone still withholds as regulating-only, even with a leaf pin", () => {
  const unit: VerifierUnit = { ...RULING, sectionId: "sr-9-2", citationLabel: "SR 9/2",
    sectionContent: "The Speaker may decline to accept an invented objection that the chair has already ruled on.\n1999, Vol. 1, p. 1." };
  for (const leaf of ["", "(1)"]) {
    const verdict = verifyEvidenceClaim({ question: "May the Speaker decline an invented objection?", claim: "The Speaker may decline to accept an invented objection that the chair has already ruled on.",
      primary: ref("sr-9-2", leaf, "The Speaker may decline to accept an invented objection that the chair has already ruled on"), authorities: [unit] });
    assert.equal(verdict.ok, false);
    if (!verdict.ok) assert.equal(verdict.code, "verify_regulating_only", leaf);
  }
});
