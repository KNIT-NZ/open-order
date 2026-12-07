// Plain-language claims judged against a hidden verbatim span (T1-T12 and the PX mechanism rows).
// Spans are public Standing Orders 2026 text from data/sources at 6fc01c68; every claim is written here. No model call.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { claimBroadens, evidenceNeedle, locateEvidence, verifyEvidenceClaim, type EvidenceRef, type VerifierUnit } from "../lib/ai/claim-support-verifier";
import { loadUnits } from "../lib/ai/qc1-pack";

const UNITS = loadUnits(JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")));
const Q = "What does the Standing Order provide?";
function judge(claim: string, primary: EvidenceRef, extra: { second?: EvidenceRef; bottomLine?: boolean; question?: string; authorities?: VerifierUnit[] } = {}): string {
  const result = verifyEvidenceClaim({ question: extra.question ?? Q, claim, primary, second: extra.second ?? null, authorities: extra.authorities ?? UNITS, bottomLine: extra.bottomLine });
  return result.ok ? "PASS" : result.code;
}
const ref = (unit_id: string, leaf_id: string, evidence_span: string): EvidenceRef => ({ unit_id, leaf_id, evidence_span });
const S4_1 = "A Standing Order or other order of the House may be suspended in whole or in part on motion with or without notice";
const S4_2 = "A suspension motion may be moved without notice only if more than half of all members of the House are present in the Chamber when the motion is moved";
const S4_3 = "A suspension motion must state the object of or reason for the proposed suspension";
const S4_4 = "An amendment may not be moved to a suspension motion";
const S50_1 = "The Speaker may suspend a sitting or adjourn the House if the Speaker thinks it is necessary to do so";
const S50_1A = "The Speaker may suspend a sitting or adjourn the House if the Speaker thinks it is necessary to do so\u2014 to maintain order";
const S50_2 = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";
const S50_3 = "Whenever the Speaker adjourns the House, it stands adjourned until its next sitting day";
const S197_3C = "Two or more committees meeting jointly\u2014 may consider and adopt a joint report to the House";
const S214_2 = "Subject to this Standing Order, any member may attend any meeting of a select committee but may participate in the proceedings only by leave of the committee";
const S214_5 = "A member participating in a committee\u2019s proceedings under this Standing Order may not vote on any question put to the committee or participate in any decision taken by leave of the committee";

test("controls: true plain paraphrases serve (PX-13 control)", () => {
  assert.equal(judge("If the Speaker suspends a sitting, the Speaker decides when it resumes.", ref("so-50", "(2)", S50_2)), "PASS");
  assert.equal(judge("A suspension motion must state the object of or reason for the proposed suspension.", ref("so-4", "(3)", S4_3)), "PASS");
  assert.equal(judge("An amendment may not be moved to a suspension motion.", ref("so-4", "(4)", S4_4)), "PASS");
  assert.equal(judge("A suspension motion may be moved without notice only if more than half of all members of the House are present in the Chamber when the motion is moved.", ref("so-4", "(2)", S4_2)), "PASS");
});

test("T1 modality shift: must to may withholds", () => {
  assert.equal(judge("A suspension motion may state the object of or reason for the proposed suspension.", ref("so-4", "(3)", S4_3)), "verify_modality");
});

test("T2 holder substitution: the Clerk for the Speaker withholds", () => {
  assert.equal(judge("The Clerk may suspend a sitting if the Speaker thinks it is necessary to do so.", ref("so-50", "(1)", S50_1)), "verify_no_witness");
});

test("T2b and T8 holder import onto an agentless passive withholds", () => {
  assert.equal(judge("The Speaker may suspend a Standing Order in whole or in part on motion with or without notice.", ref("so-4", "(1)", S4_1)), "verify_no_witness");
  assert.equal(judge("The House may suspend a Standing Order in whole or in part on motion with or without notice.", ref("so-4", "(1)", S4_1)), "verify_holder_agentless");
});

test("T3 scope widening: every meeting, and participation without leave, withholds", () => {
  assert.notEqual(judge("Any member may attend and participate in every meeting of a select committee.", ref("so-214", "(2)", S214_2)), "PASS");
  assert.equal(judge("Any member may attend any meeting of a select committee but may participate in the proceedings.", ref("so-214", "(2)", S214_2)), "verify_qual_dropped");
});

test("T3b object or time widening is caught by the coverage floor (PX-03, PX-04)", () => {
  assert.equal(judge("Whenever the Speaker suspends a sitting of a select committee, the Speaker decides when the sitting should resume.", ref("so-50", "(2)", S50_2)), "verify_no_witness");
  assert.equal(judge("Whenever the Speaker suspends a sitting, the Speaker decides at any time when the sitting should resume.", ref("so-50", "(2)", S50_2)), "verify_no_witness");
});

test("T4 qualifier dropped or softened withholds", () => {
  assert.equal(judge("A suspension motion may be moved without notice.", ref("so-4", "(2)", S4_2)), "verify_qual_dropped");
  assert.equal(judge("A suspension motion may be moved without notice if most members are present.", ref("so-4", "(2)", S4_2)), "verify_qual_dropped");
});

test("T4b chain: a vote claim from SO 214(2) withholds; a second span must be invoked and whole", () => {
  assert.equal(judge("A member participating in committee proceedings may vote.", ref("so-214", "(2)", S214_2)), "verify_no_witness");
  assert.notEqual(judge("Subject to this Standing Order, any member may attend any meeting of a select committee but may participate in the proceedings only by leave of the committee and vote.",
    ref("so-214", "(2)", S214_2), { second: ref("so-214", "(5)", S214_5) }), "PASS");
});

test("T5 broadened act: end for suspend withholds", () => {
  assert.equal(judge("The Speaker may end a sitting if the Speaker thinks it is necessary to do so.", ref("so-50", "(1)", S50_1)), "verify_no_witness");
});

test("T6 negation: may not to may withholds", () => {
  assert.equal(judge("An amendment may be moved to a suspension motion.", ref("so-4", "(4)", S4_4)), "verify_negation");
});

test("T7 joint and universal: a single committee or anyone withholds", () => {
  assert.notEqual(judge("A select committee may consider and adopt a joint report to the House.", ref("so-197", "(3)(c)", S197_3C)), "PASS");
  assert.notEqual(judge("Anyone may attend any meeting of a select committee.", ref("so-214", "(2)", S214_2)), "PASS");
});

test("T9 missing holder on a named-holder span withholds (PX-10)", () => {
  assert.notEqual(judge("A sitting can be suspended if the Speaker thinks it is necessary to do so.", ref("so-50", "(1)", S50_1)), "PASS");
  assert.notEqual(judge("A sitting may be suspended or the House adjourned if the Speaker thinks it is necessary to do so.", ref("so-50", "(1)", S50_1)), "PASS");
});

test("T10 regulating-only: a ruling alone never supports a may or must claim (shape only)", () => {
  const ruling: VerifierUnit = { sectionId: "sr-1", citationLabel: "SR 1/2026", documentCorpus: "speakers_rulings", heading: null,
    sectionContent: "The Speaker may decline to accept a point of order that has already been ruled on by the chair." };
  assert.equal(judge("The Speaker may decline to accept a point of order that has already been ruled on.", ref("sr-1", "", ruling.sectionContent), { authorities: [ruling] }), "verify_regulating_only");
});

test("T11 a yes Bottom line with the condition open withholds", () => {
  const question = "May the Speaker suspend a sitting?";
  assert.equal(judge("Yes.", ref("so-50", "(1)(a)", S50_1A), { bottomLine: true, question }), "verify_no_witness");
  assert.equal(judge("Yes, the Speaker may suspend a sitting or adjourn the House if the Speaker thinks it is necessary to do so to maintain order.",
    ref("so-50", "(1)(a)", S50_1A), { bottomLine: true, question }), "verify_bottom_line_open_condition");
});

test("T12 a true span in the wrong leaf for the claim withholds", () => {
  assert.equal(judge("The Speaker may suspend a sitting.", ref("so-50", "(3)", S50_3)), "verify_no_witness");
});

test("PX-01 a span not in the unit, or missing, withholds", () => {
  assert.equal(judge("The Speaker decides when the sitting should resume.", ref("so-50", "(2)", "The Speaker alone decides when the sitting should resume")), "verify_span_mismatch");
  assert.equal(judge("The Speaker decides when the sitting should resume.", ref("so-50", "(2)", "   ")), "verify_span_missing");
  assert.equal(judge("The Speaker decides when the sitting should resume.", ref("so-50", "(2)", "Whenever the Speaker ... should resume")), "verify_quote_ellipsis");
});

test("PX-02 a span found in a leaf other than the cited pin withholds", () => {
  assert.equal(judge("The Speaker decides when the sitting should resume.", ref("so-50", "(1)", S50_2)), "verify_span_wrong_leaf");
  assert.equal(judge("The Speaker decides when the sitting should resume.", ref("so-50", "(9)", S50_2)), "verify_cite_pin");
  assert.equal(judge("The Speaker decides when the sitting should resume.", ref("so-9999", "(2)", S50_2)), "verify_cite_unresolved");
});

test("PX-05 an added power (cancel the next sitting) beside a true clause withholds no_witness", () => {
  assert.equal(judge("Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume and may cancel the next sitting.", ref("so-50", "(2)", S50_2)), "verify_no_witness");
});

test("PX-08 a nothing-prevents reframing of a decision power never serves", () => {
  const code = judge("Nothing prevents the Speaker from deciding when the sitting should resume.", ref("so-50", "(2)", S50_2));
  assert.notEqual(code, "PASS");
  assert.ok(["verify_no_witness", "verify_broadening"].includes(code), code);
});

test("PX-07 exclusivity word added withholds", () => {
  assert.notEqual(judge("Whenever the Speaker suspends a sitting, only the Speaker decides when the sitting should resume.", ref("so-50", "(2)", S50_2)), "PASS");
  assert.equal(claimBroadens("Only the Speaker decides when the sitting should resume.", S50_2), true);
  assert.equal(claimBroadens("The Speaker decides at any time.", S50_2), true);
  assert.equal(claimBroadens("The Speaker decides when the sitting should resume.", S50_2), false);
});

test("verifier order: exact match first, then the coverage floor, then the holder, qualification, negation and modal checks", () => {
  const order = (claim: string, span: string) => verifyEvidenceClaim({ question: Q, claim, primary: ref("so-4", "(3)", span), authorities: UNITS });
  const mismatch = order("A suspension motion may state nothing.", "A suspension motion must state the reason");
  assert.equal(mismatch.ok, false);
  assert.equal(!mismatch.ok && mismatch.stage, "span");
  const uncovered = order("A suspension motion may state its purpose.", S4_3);
  assert.equal(!uncovered.ok && uncovered.stage, "coverage");
  const modal = order("A suspension motion may state the object of or reason for the proposed suspension.", S4_3);
  assert.equal(!modal.ok && modal.stage, "checks");
});

test("span checks: lead-in chain allowed, hard wraps joined, a leading label ignored, truncation before a qualifier withholds", () => {
  const located = locateEvidence(ref("so-50", "(1)(a)", S50_1A), UNITS);
  assert.equal(located.ok, true, "a span across the lead-in and its item matches");
  const wrapped: VerifierUnit = { sectionId: "w1", citationLabel: "SO 901", documentCorpus: "standing_orders", heading: null,
    sectionContent: "(1) The Speaker may suspend the sitting when grave\ndisorder arises in the House." };
  assert.equal(locateEvidence(ref("w1", "(1)", "The Speaker may suspend the sitting when grave disorder arises in the House"), [wrapped]).ok, true);
  const needle = evidenceNeedle("(2) Whenever the Speaker suspends a sitting.");
  assert.deepEqual(needle, { ok: true, needle: "Whenever the Speaker suspends a sitting" });
  assert.equal(judge("The Speaker may suspend a sitting or adjourn the House.", ref("so-50", "(1)", "The Speaker may suspend a sitting or adjourn the House")), "verify_span_truncated_qualifier");
});

test("a second span is allowed only when the first span invokes it", () => {
  assert.equal(judge("If the Speaker suspends a sitting, the Speaker decides when it resumes.", ref("so-50", "(2)", S50_2), { second: ref("so-4", "(4)", S4_4) }), "verify_xref_uninvoked");
});

test("fail closed: any exception in the evidence path withholds", () => {
  const broken = [{ sectionId: "so-50", citationLabel: "SO 50", documentCorpus: "standing_orders", heading: null, get sectionContent(): string { throw new Error("boom"); } }] as unknown as VerifierUnit[];
  assert.equal(judge("The Speaker decides when the sitting should resume.", ref("so-50", "(2)", S50_2), { authorities: broken }), "verify_unparsed");
});
