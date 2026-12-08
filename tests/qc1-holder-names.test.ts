// Multiword body names joined by and, of, for or a comma (Finance and Expenditure Committee) are one holder. Before
// the fix a true SO 338AB(1) claim withheld with verify_holder_null_parse. Synthetic units (public Standing Orders
// wording) and claims written here; zero calls.
import assert from "node:assert/strict";
import test from "node:test";
import { collapseNamedBodies, producerView, verifyClaimSupport, verifyEvidenceClaim, type VerifierUnit } from "../lib/ai/claim-support-verifier";

const unit = (label: string, id: string, body: string): VerifierUnit => ({ sectionId: id, citationLabel: label, documentCorpus: "standing_orders", heading: null, sectionContent: body });
const FEC = unit("SO 338AB", "so-338ab", "(1) The Finance and Expenditure Committee has all the functions of a subject select committee.\n\n(2) The committee also\u2014\n\n(a) oversees financial scrutiny procedures:\n\n(b) examines economic and fiscal reports.");
const GAC = unit("SO 901", "so-901", "(1) The Alpha and Administration Committee may examine the annual report.");
const FADT = unit("SO 902", "so-902", "(1) The Foreign Affairs, Defence and Trade Committee may examine the treaty.");
const Q = "What does the provision provide?";
function codes(units: VerifierUnit[], text: string, question = Q): string[] {
  const result = verifyClaimSupport({ question, answerText: `Bottom line:\n${text}`, authorities: units, askedAct: null, corpus: { editionOk: true },
    producerViews: [producerView(units)], routeAuthoredLines: new Set<string>(), unconfirmedLabels: [] });
  return result.ok ? [] : result.codes;
}
const S1 = "The Finance and Expenditure Committee has all the functions of a subject select committee";
const judge = (claim: string, question = Q) => {
  const result = verifyEvidenceClaim({ question, claim, primary: { unit_id: "so-338ab", leaf_id: "(1)", evidence_span: S1 }, second: null, authorities: [FEC] });
  return result.ok ? "PASS" : result.code;
};

test("a true SO 338AB(1) claim serves (was verify_holder_null_parse)", () => {
  assert.deepEqual(codes([FEC], "The Finance and Expenditure Committee has all the functions of a subject select committee [SO 338AB(1)]."), []);
  assert.equal(judge("The Finance and Expenditure Committee has all the functions of a subject select committee."), "PASS");
  assert.equal(judge("The Finance and Expenditure Committee has all the functions of a subject select committee.", "What functions does the Finance and Expenditure Committee have?"), "PASS");
});

test("a wrong or partial holder still withholds", () => {
  // A committee whose name words are absent fails the coverage floor first; one whose words are present fails the holder.
  assert.deepEqual(codes([FEC], "The Justice Committee has all the functions of a subject select committee [SO 338AB(1)]."), ["verify_no_witness"]);
  assert.deepEqual(codes([FEC], "The Finance Committee has all the functions of a subject select committee [SO 338AB(1)]."), ["verify_holder_other"]);
  assert.equal(judge("The Finance Committee has all the functions of a subject select committee."), "verify_holder_other");
  assert.equal(judge("The Expenditure Committee has all the functions of a subject select committee."), "verify_holder_other");
  assert.notEqual(judge("The Finance Committee and the Expenditure Committee have all the functions of a subject select committee."), "PASS");
  assert.notEqual(judge("The Speaker has all the functions of a subject select committee."), "PASS");
});

test("modal clauses: and-joined and comma-joined committee names are one holder; another committee withholds", () => {
  assert.deepEqual(codes([GAC], "The Alpha and Administration Committee may examine the annual report [SO 901(1)]."), []);
  assert.deepEqual(codes([GAC], "The Privileges Committee may examine the annual report [SO 901(1)]."), ["verify_no_witness"]);
  assert.deepEqual(codes([GAC], "The Administration Committee may examine the annual report [SO 901(1)]."), ["verify_holder_other"]);
  assert.deepEqual(codes([FADT], "The Foreign Affairs, Defence and Trade Committee may examine the treaty [SO 902(1)]."), []);
  assert.deepEqual(codes([FADT], "The Defence Committee may examine the treaty [SO 902(1)]."), ["verify_holder_other"]);
});

test("the name reading: fused only for capitalised non-actor words joined before an actor head", () => {
  assert.equal(collapseNamedBodies("The Finance and Expenditure Committee has"), "The FinanceAndExpenditure Committee has");
  assert.equal(collapseNamedBodies("the Foreign Affairs, Defence and Trade Committee may"), "the ForeignAffairsDefenceAndTrade Committee may");
  for (const same of [
    "The Speaker and the Clerk may sign the record.", "The Speaker and Clerk may sign the record.", "The Officers of Parliament Committee may meet.",
    "The Regulations Review Committee may meet.", "If Finance and Expenditure matters arise, the committee may meet.", "the finance and expenditure committee",
  ]) assert.equal(collapseNamedBodies(same), same, same);
});
