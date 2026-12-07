// Edge cases of the question act parser and the planner format repair. Synthetic questions and plans.
import assert from "node:assert/strict";
import test from "node:test";
import { parseQuestionAct } from "../lib/ai/question-act";
import { repairSearchPlanReply } from "../lib/ai/search-plan-schema";

test("question act: a question ending in a full stop reads the same act and object", () => {
  assert.deepEqual(parseQuestionAct("May the House suspend the sitting."), { act: "suspend the sitting", object: "the sitting", actor: "the house" });
  assert.deepEqual(parseQuestionAct("Who may suspend the sitting."), { act: "suspend the sitting", object: "the sitting", actor: null });
});

test("planner repair: a reply that meets the contract is returned as it is, even with blank-looking entries", () => {
  // A one-space query or term meets the contract (a non-empty string), so nothing is repaired or reported.
  const reply = { intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension", " "], salientTerms: [" "], notes: "" };
  const repaired = repairSearchPlanReply(reply);
  assert.equal(repaired.value, reply, "the same reply object");
  assert.deepEqual(repaired.repairs, []);
  assert.deepEqual(reply.searchQueries, ["suspension", " "], "the reply is not changed");
});
