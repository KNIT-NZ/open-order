import assert from "node:assert/strict";
import test from "node:test";
import { buildAnswerClaimAppealPrompt } from "../lib/ai/prompts";
import { citeParentLabels } from "../lib/citations/witness-guards";

// E-6 (part of A1, DL ruling P-178): the claim-appeal source lookup.
test("WP2 E-6: the claim-appeal lookup parents every EG-valid cite", () => {
  assert.deepEqual(citeParentLabels("SR 198/2"), ["198/2", "SR 198/2"]);
  assert.deepEqual(citeParentLabels("198/2"), ["198/2", "SR 198/2"]);
  assert.deepEqual(citeParentLabels("SO 388(a)"), ["SO 388"]);
  assert.deepEqual(citeParentLabels("SO 388(a) and (b)"), ["SO 388"]);
  assert.deepEqual(citeParentLabels("SO 39A(1) and (2)"), ["SO 39A"]);
  assert.deepEqual(citeParentLabels("SO 35(2)(c)(ii)"), ["SO 35"]);
  assert.deepEqual(citeParentLabels("SO 306(1)"), ["SO 306"]);
  assert.deepEqual(citeParentLabels("SO 39A(1)(b)"), ["SO 39A"]);
  assert.deepEqual(citeParentLabels("Appendix D cl 1(2)(e)"), ["Appendix D cl 1"]);
  assert.deepEqual(citeParentLabels("SO 104–106"), ["SO 104–106"]);
  const authorities = [
    { citationLabel: "198/2", sectionContent: "Any Minister has an absolute right to delegate responsibility for answering a question to any other Minister." },
    { citationLabel: "SO 388", sectionContent: "Questions may be put to a Minister relating to— (a) ... (b) ..." },
    { citationLabel: "SO 35", sectionContent: "(1) ... (2) ..." },
  ] as never;
  for (const cite of ["SR 198/2", "SO 388(a) and (b)", "SO 35(2)(c)(ii)"]) {
    const prompt = buildAnswerClaimAppealPrompt({ claims: [{ id: "claim-1", text: "x", citations: [cite], originalReason: "r" }], authorities });
    assert.equal(prompt.includes("Exact cited sources:\nNONE"), false, cite);
  }
  const none = buildAnswerClaimAppealPrompt({ claims: [{ id: "claim-1", text: "x", citations: ["SO 999"], originalReason: "r" }], authorities });
  assert.equal(none.includes("Exact cited sources:\nNONE"), true);
});
