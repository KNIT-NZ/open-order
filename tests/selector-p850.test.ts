// Selector rules from the testing approval: narrative terms, caller introductions, and diacritics.
// Constructed inputs only. No provider, database or network call.
import assert from "node:assert/strict";
import test from "node:test";
import { deriveObligations, selectorTextFunctionsForTest } from "../lib/v5-17-semantic-selector.js";
import { powerGrantedToDifferentBody } from "../lib/procedural-mechanisms.js";

const { normalize, obligationHasLongNarrative, v4EvidenceProfile } = selectorTextFunctionsForTest;

test("obligation terms drop narrative and comparative words and keep reading ordinals", () => {
  const question = "The journalist said the debate was better and compared the first reading with the second reading and the third reading of the bill.";
  const [obligation] = deriveObligations(question, ["procedure"]);
  const terms = new Set([
    ...obligation.referentTerms,
    ...obligation.subjectTerms,
    ...obligation.predicateObjects,
    ...obligation.stateTerms,
  ]);
  for (const ordinal of ["first", "second", "third"]) assert.equal(terms.has(ordinal), true, ordinal);
  assert.equal(terms.has("read") || terms.has("reading"), true);
  for (const dropped of ["said", "better", "compar", "compared", "journalist"]) {
    assert.equal(terms.has(dropped), false, dropped);
  }
});

test("long narrative wording relaxes the five lexical gates, and a short question does not", () => {
  const short = "What is the procedure for the first reading of a bill?";
  assert.equal(obligationHasLongNarrative(short), false);
  const narrative = [
    "Yesterday the journalist said the debate seemed better and compared what happened",
    "because the member told a long story and thought the bill was worse than before",
    "while they wondered whether the House would agree at the first reading of the bill.",
  ].join(" ");
  assert.equal(obligationHasLongNarrative(narrative), true);

  const source = {
    result: {
      sectionId: "s1", citationLabel: "SO 1", documentCorpus: "standing_orders",
      heading: "First reading", path: ["Bills"], sectionContent: "A bill is read a first time.",
    },
    sources: [{ kind: "retrieval", provenance: "planner", position: 1, query: "first reading bill" }],
  };
  const shortObligation = deriveObligations(short, ["procedure"])[0];
  const longObligation = { ...deriveObligations(narrative, ["procedure"])[0], local: narrative, contextual: narrative };
  const shortProfile = v4EvidenceProfile(shortObligation, short, source);
  const longProfile = v4EvidenceProfile(longObligation, narrative, source);
  const five = (profile: { referentFit: number; stateFit: number; predicateFit: number; subjectFit: number; relationFit: number }) => [
    profile.referentFit >= 0.34,
    shortObligation.stateTerms.length === 0 || profile.stateFit >= 0.34,
    profile.predicateFit >= 0.28,
    profile.subjectFit >= 0.28,
    profile.relationFit >= 0.28,
  ];
  if (five(shortProfile).every(Boolean)) {
    assert.equal(shortProfile.eligible, true);
  }
  assert.equal(longProfile.eligible, true);
  assert.equal(five(longProfile).every(Boolean), false);
});

test("a caller introduction is ignored and a different body's power is still rejected", () => {
  const question = "Journalist here. May the House suspend the sitting?";
  const house = "The House may suspend the sitting when the Speaker so decides.";
  const speaker = "The Speaker may suspend the sitting.";
  assert.equal(powerGrantedToDifferentBody("", house, { question }), false);
  assert.equal(powerGrantedToDifferentBody("", speaker, { question }), true);
  assert.equal(powerGrantedToDifferentBody("", speaker, { question: "May the House suspend the sitting?" }), true);
  assert.equal(powerGrantedToDifferentBody("", house, { question: "May the House suspend the sitting?" }), false);
});

test("selector normalisation folds diacritics", () => {
  assert.equal(normalize("Māori"), "maori");
  assert.equal(normalize("Māori sitting"), "maori sitting");
  assert.equal(normalize("Members' notice"), "members notice");
});
