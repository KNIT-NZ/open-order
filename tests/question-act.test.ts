// The question act parser: the act, object and actor read from the question text alone. Synthetic
// questions only; no provider, database or network call.
import assert from "node:assert/strict";
import test from "node:test";
import { citeTargetStem, parseActorPowerQuestion } from "../lib/ai/cite-target";
import { parseQuestionAct } from "../lib/ai/question-act";

test("whether form: the act, its object and the actor the question names", () => {
  assert.deepEqual(parseQuestionAct("May the House suspend the sitting?"),
    { act: "suspend the sitting", object: "the sitting", actor: "the house" });
  assert.deepEqual(parseQuestionAct("Can the Speaker name a member?"),
    { act: "name a member", object: "a member", actor: "the speaker" });
  assert.deepEqual(parseQuestionAct("Is the Speaker entitled to suspend the sitting?"),
    { act: "suspend the sitting", object: "the sitting", actor: "the speaker" });
  assert.deepEqual(parseQuestionAct("May a convener grant leave?"),
    { act: "grant leave", object: "leave", actor: "a convener" });
});

test("who form: the actor is unknown (null), never the House", () => {
  assert.deepEqual(parseQuestionAct("Who may suspend the sitting?"),
    { act: "suspend the sitting", object: "the sitting", actor: null });
  assert.deepEqual(parseQuestionAct("Which member can move that the review panel pause its review?"),
    { act: "move that the review panel pause its review", object: "that the review panel pause its review", actor: null });
  assert.deepEqual(parseQuestionAct("Who is entitled to name a member?"),
    { act: "name a member", object: "a member", actor: null });
  for (const question of ["Who may suspend the sitting?", "Which committee may suspend the sitting?", "who can suspend the sitting"]) {
    assert.equal(parseQuestionAct(question).actor, null, question);
  }
});

test("the House is the actor only when the question names it", () => {
  assert.equal(parseQuestionAct("May the House suspend the sitting?").actor, "the house");
  assert.equal(parseQuestionAct("May the Speaker suspend the sitting?").actor, "the speaker");
  assert.equal(parseQuestionAct("Who may suspend the sitting?").actor, null);
});

test("no parseable act: an empty act, an empty object and a null actor", () => {
  for (const question of [
    "What does the cited provision provide?",
    "How long may a member speak?",
    "When may the House suspend the sitting?",
    "May the House suspend the sitting again?",
    "May the House be adjourned?",
    "Who may?",
    "The House suspended the sitting.",
    "",
  ]) {
    assert.deepEqual(parseQuestionAct(question), { act: "", object: "", actor: null }, question);
  }
});

test("normalisation follows the cite-target parser: case, curly apostrophes and trailing marks", () => {
  assert.deepEqual(parseQuestionAct("  MAY THE HOUSE   SUSPEND THE SITTING?!  "),
    { act: "suspend the sitting", object: "the sitting", actor: "the house" });
  assert.deepEqual(parseQuestionAct("May the Speaker suspend the House\u2019s sitting?"),
    { act: "suspend the house sitting", object: "the house sitting", actor: "the speaker" });
});

test("pin: the question act parses exactly when the cite-target parser does, with the same verb, object and actor", () => {
  const questions = [
    "May the House suspend the sitting?",
    "Can the Speaker name a member?",
    "Is the Speaker entitled to suspend the sitting?",
    "Are members able to move an amendment?",
    "Could the chairperson leave the chair?",
    "Does the clerk record the vote?",
    "May a convener grant leave?",
    "Who may suspend the sitting?",
    "Who can move that the debate be adjourned?",
    "Which member can move that the review panel pause its review?",
    "Which select committee may hear evidence?",
    "Who is entitled to name a member?",
    "What does the cited provision provide?",
    "How long may a member speak?",
    "May the House suspend the sitting again?",
    "May the House be adjourned?",
    "Who may?",
    "",
  ];
  for (const question of questions) {
    const cite = parseActorPowerQuestion(question);
    const asked = parseQuestionAct(question);
    assert.equal(asked.act.length > 0, cite !== null, question);
    if (!cite) continue;
    const [verb, ...rest] = asked.act.split(" ");
    assert.equal(citeTargetStem(verb), cite.verbStem, question);
    assert.equal(rest.join(" "), asked.object, question);
    const head = asked.actor === null ? null : asked.actor.split(" ").at(-1) ?? null;
    assert.equal(head === null ? null : citeTargetStem(head), cite.namedActorStem, question);
  }
});

test("deterministic: the same question gives the same result, as a fresh object each time", () => {
  const first = parseQuestionAct("May the House suspend the sitting?");
  const second = parseQuestionAct("May the House suspend the sitting?");
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(parseQuestionAct("Who may?"), parseQuestionAct("Who may?"));
});
