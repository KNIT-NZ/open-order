// Selector rules from the testing approval: narrative terms, caller introductions, and diacritics.
// Constructed inputs only. No provider, database or network call.
import assert from "node:assert/strict";
import test from "node:test";
import { deriveObligations, selectorTextFunctionsForTest } from "../lib/v5-17-semantic-selector.js";
import { powerGrantedToDifferentBody } from "../lib/procedural-mechanisms.js";

const { normalize, termInCorpus, lexicalGateView, v4EvidenceProfile } = selectorTextFunctionsForTest;

test("reading ordinals stay, and a word absent from the corpus is left out of the gate denominator", () => {
  assert.equal(termInCorpus("bill"), true);
  assert.equal(termInCorpus("read"), true);
  assert.equal(termInCorpus("zzqxv"), false);
  assert.equal(termInCorpus("journalist"), false);
  const question = "What is the procedure for the first reading, the second reading and the third reading of a bill zzqxv?";
  const [obligation] = deriveObligations(question, ["procedure"]);
  for (const ordinal of ["first", "second", "third"]) {
    assert.equal(obligation.referentTerms.includes(ordinal), true, ordinal);
  }
  assert.equal(obligation.referentTerms.includes("zzqxv"), true);
  const view = lexicalGateView(obligation);
  assert.equal(view.omittedOutOfCorpus, true);
  assert.equal(view.referentTerms.includes("zzqxv"), false);
  assert.equal(view.referentTerms.includes("first"), true);
  assert.equal(view.referentTerms.includes("read") || view.referentTerms.includes("reading"), true);
  const corpusOnly = lexicalGateView(deriveObligations("What is the procedure for the first reading of a bill?", ["procedure"])[0]);
  assert.equal(corpusOnly.omittedOutOfCorpus, false);
});

test("an out-of-corpus term lets three lexical gates pass, and corpus-only terms still require all five", () => {
  const source = {
    result: {
      sectionId: "s1", citationLabel: "SO 1", documentCorpus: "standing_orders",
      heading: "Reading a bill", path: ["Bills"],
      sectionContent: "The House may read a bill at a sitting.",
    },
    sources: [{ kind: "retrieval", provenance: "planner", position: 1, query: "read bill sitting" }],
  };
  const base = {
    local: "read a bill",
    contextual: "read a bill",
    referentTerms: ["bill"],
    subjectTerms: ["committee"],
    actorTerms: [] as string[],
    actorQualifiers: [] as string[],
    stateTerms: ["sitting"],
    stateRelationTerms: [] as string[],
    contextIdentity: null,
    relations: ["permission"],
    predicateEvents: [] as string[],
    predicateObjects: [] as string[],
    semanticFrame: null,
  };
  const without = v4EvidenceProfile(base, base.local, source);
  const withOutside = v4EvidenceProfile({ ...base, referentTerms: ["bill", "zzqxv"] }, base.local, source);
  assert.equal(lexicalGateView(base).omittedOutOfCorpus, false);
  assert.equal(lexicalGateView({ referentTerms: ["bill", "zzqxv"] }).omittedOutOfCorpus, true);
  assert.equal(without.eligible, false);
  assert.equal(withOutside.eligible, true);
  assert.equal(without.referentFit, withOutside.referentFit);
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
