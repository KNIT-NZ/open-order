// Unit tests for C10-R pinpoints and the 2.4 sibling-form label. Synthetic labels only.
import test from "node:test";
import assert from "node:assert/strict";
import { applyCiteTargetRule, classifyCiteTarget, parseActorPowerQuestion, type CiteTargetUnit } from "../lib/ai/cite-target";

const Q = "Which member can move that the review panel pause and resume later at the same meeting?";
const u = (label: string, content: string): CiteTargetUnit => ({ sectionId: `syn-${label}`, citationLabel: label, heading: "Pause motion", sectionContent: content });
const PLAIN = "Any member may move that the review panel pause its review. If agreed, the review resumes at the next meeting.";
const SAME = "The sponsor of a measure may move that the review panel pause its review and resume it later at the same meeting.";

test("C10-R: a pinpoint to a paragraph the unit does not have is never CONFERRING", () => {
  const act = parseActorPowerQuestion(Q);
  assert.ok(act);
  const content = `(1) ${PLAIN}\n(2) ${SAME}`;
  assert.equal(classifyCiteTarget(u("SO 991B(2)", content), act).class, "conferring");
  const missing = classifyCiteTarget(u("SO 991B(3)", content), act);
  assert.equal(missing.class, "other");
  assert.equal(missing.reason, "unclean_split");
  assert.deepEqual(applyCiteTargetRule({ question: Q, served: [u("SO 991B(3)", content)], candidates: [u("SO 991B(3)", content)] }).authorities, []);
});

test("2.4: an unserved sibling form is not carried, so the answer is labelled partial", () => {
  const so990_1 = u("SO 990(1)", PLAIN);
  const so990_2 = u("SO 990(2)", SAME);
  const result = applyCiteTargetRule({ question: Q, served: [so990_2], candidates: [so990_1, so990_2] });
  assert.deepEqual(result.authorities.map((x) => x.citationLabel), ["SO 990(2)"]);
  assert.equal(result.monitor?.flags.sibling_form, 1);
  assert.equal(result.label, "partial");
});
