import assert from "node:assert/strict";
import test from "node:test";
import { ACT_QUALIFICATION, applyStructuredHedge, assessCitations, emissionLabel } from "../lib/citations/grammar";
import { EMISSION_RULINGS, checkWitnessCite, citeParentLabels } from "../lib/citations/witness-guards";
import { attachClaimQualifications, rewriteBestAuthorityBullet } from "../lib/procedural-reasoning";
import { fixtureCorpus } from "./wp2-cite-runner";

test("WP2 A2: the six visible-shape rulings are on (OQ-1, OQ-2, OQ-4, OQ-5, OQ-6, OQ-11)", () => {
  assert.deepEqual({ ...EMISSION_RULINGS }, { srCue: true, paragraphPin: true, perItemList: true, noYear: true, noAmpersand: true, clauseLevelAppendix: true });
  const corpus = fixtureCorpus([]);
  assert.equal(checkWitnessCite("[48/2]", corpus).guards.includes("G-SR-CUE"), true);
  assert.deepEqual(checkWitnessCite("[SO 27 (2026)]", corpus).guards, ["G-NO-YEAR-EMIT"]);
  assert.deepEqual(checkWitnessCite("[SO 39A(1) & (2)]", corpus).guards, ["G-NO-AMP"]);
  assert.deepEqual(checkWitnessCite("[Appendix D]", corpus).guards, ["G-APP-WHOLE"]);
});

test("WP2 E-7: emission labels carry the SR cue and never show a CPK", () => {
  assert.equal(emissionLabel("48/2"), "SR 48/2");
  assert.equal(emissionLabel("R 48/2"), "SR 48/2");
  assert.equal(emissionLabel("SR 48/2"), "SR 48/2");
  assert.equal(emissionLabel("Speakers' ruling 48/2"), "SR 48/2");
  assert.equal(emissionLabel("Speaker's ruling 48/2"), "SR 48/2");
  assert.equal(emissionLabel("APP D cl 1"), "Appendix D cl 1");
  assert.equal(emissionLabel("APP A note"), "Appendix A note");
  assert.equal(emissionLabel("SO 104"), "SO 104");
  assert.equal(emissionLabel("Appendix D cl 1"), "Appendix D cl 1");
});

test("WP2 E-7: the qualification sentence cites a ruling as [SR n/m]", () => {
  const input = "Bottom line:\nAny Minister may delegate answering a question [48/2].";
  const assessed = assessCitations(input, [{ citationLabel: "48/2", sectionContent: null }], { provisionTree: {} });
  const hedged = applyStructuredHedge(input, assessed, { actLabels: ["48/2"] });
  assert.equal(hedged.includes(`[SR 48/2] ${ACT_QUALIFICATION}`), true, hedged);
  assert.equal(hedged.includes(`[48/2] ${ACT_QUALIFICATION}`), false, hedged);
  assert.equal(hedged.includes(`[R 48/2] ${ACT_QUALIFICATION}`), false, hedged);
  assert.equal(applyStructuredHedge(hedged, assessCitations(hedged, [{ citationLabel: "48/2", sectionContent: null }], { provisionTree: {} }), { actLabels: ["48/2"] }), hedged, "re-running adds nothing");
  const unplaced = "Bottom line:\nThe House may sit [SO 1].";
  const qualified = applyStructuredHedge(unplaced, assessCitations(unplaced, [{ citationLabel: "SO 1", sectionContent: null }], { provisionTree: {} }), { actLabels: ["48/2"] });
  assert.equal(qualified.includes(`Qualification:\n[SR 48/2] ${ACT_QUALIFICATION}`), true, qualified);
});

test("WP2 A2 OQ-11 v2: stored row forms for Appendices A and E only; no table or part cite without its row", () => {
  const corpus = fixtureCorpus([]);
  assert.deepEqual(checkWitnessCite("[Appendix A table 1 row 1]", corpus).guards, []);
  assert.deepEqual(checkWitnessCite("[Appendix E part 1 row 1]", corpus).guards, []);
  assert.deepEqual(checkWitnessCite("[Appendix A table 1]", corpus).guards, ["G-APP-WHOLE"]);
  assert.deepEqual(checkWitnessCite("[Appendix E part 1]", corpus).guards, ["G-APP-WHOLE"]);
  assert.deepEqual(checkWitnessCite("[Appendix A part 1 row 1]", corpus).guards, ["G-APP-WHOLE"]);
  assert.deepEqual(checkWitnessCite("[Appendix E table 1 row 1]", corpus).guards, ["G-APP-WHOLE"]);
  for (const letter of ["B", "C", "D", "F"]) {
    assert.deepEqual(checkWitnessCite(`[Appendix ${letter} table 1 row 1]`, corpus).guards, ["G-APP-WHOLE"], letter);
    assert.deepEqual(checkWitnessCite(`[Appendix ${letter} part 1 row 1]`, corpus).guards, ["G-APP-WHOLE"], letter);
  }
  assert.deepEqual(checkWitnessCite("[Appendix A table 1 row 999]", corpus).guards, ["G-UNIT-EXIST"]);
  assert.deepEqual(checkWitnessCite("[Appendix D cl 1(1)]", corpus).guards, []);
});

test("WP2 A2 (ruling 8): the appeal lookup normalises the long form and the internal R n/m", () => {
  for (const cite of ["R 48/2", "Speakers' ruling 48/2", "Speaker's ruling 48/2", "Speakers\u2019 ruling 48/2", "SR 48/2", "48/2"]) {
    assert.deepEqual(citeParentLabels(cite), ["48/2", "SR 48/2"], cite);
  }
});

test("WP2 A2 (ruling 5): gloss lines and attached qualifications cite a ruling as [SR n/m]", () => {
  const draft = "Bottom line:\nAny Minister may delegate answering a question [48/2].";
  const out = attachClaimQualifications(draft, { actLabels: ["48/2"], forumLabels: ["48/2"] });
  assert.equal(out.includes("[SR 48/2] has not been confirmed to govern the specific act asked about."), true, out);
  assert.equal(out.includes("[SR 48/2] has not been confirmed to be the body the question is about."), true, out);
  assert.equal(/\[48\/2\] has not been confirmed/.test(out), false, out);
  assert.equal(attachClaimQualifications(out, { actLabels: ["48/2"], forumLabels: ["48/2"] }), out, "re-running adds nothing");
  const sources = [
    { citationLabel: "48/2", heading: "Delegation of answers", path: ["Speakers' Rulings", "48/2"] },
    { citationLabel: "SO 104", heading: "Withdrawal of motion", path: ["SO 104"] },
  ] as never;
  assert.deepEqual(rewriteBestAuthorityBullet("- [48/2] a model gloss", sources)?.lines, ["- [SR 48/2] Delegation of answers"]);
  assert.deepEqual(rewriteBestAuthorityBullet("- [SO 104] a model gloss", sources)?.lines, ["- [SO 104] Withdrawal of motion"]);
});
