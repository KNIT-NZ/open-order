// The fixed fallback plan (used when the planner reply cannot be used) searches short salient phrases
// read from the question, each as a query of its own, because search ANDs every word of a query and a
// whole sentence rarely matches any unit. DB-free; every question here is a constructed paraphrase and
// the unit text is read from the public Standing Orders fixture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  FALLBACK_PHRASE_LIMIT,
  FALLBACK_PHRASE_WORDS,
  FALLBACK_SINGLE_WORD_LETTERS,
  fallbackSearchPhrases,
} from "../lib/ai/fallback-phrases";
import { deterministicSearchPlan } from "../lib/ai/search-plan-schema";
import { buildProceduralQueryPlan, inferConcepts } from "../lib/procedural-reasoning";

type Section = { heading: string | null; content: string };
const sections = (
  JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as { sections: Section[] }
).sections;
const unitText = sections.map((s) => ((s.heading ?? "") + " " + s.content).toLowerCase().replace(/\s+/g, " "));

/** The plan the route builds on the planner fallback: the fixed plan fed in as the route feeds it (no situation). */
function offlinePlan(question: string) {
  const fallback = deterministicSearchPlan(question);
  return buildProceduralQueryPlan({
    question,
    plannerQueries: [...fallback.searchQueries],
    salientTerms: fallback.salientTerms,
    effectiveCorpus: null,
  });
}

/** Searched words in a phrase: linking words ("of", "of the") do not count. */
const searchedWords = (phrase: string) => phrase.replace(/ of (?:the |a |an )?/g, " ").split(" ");

const FULL_SENTENCES: Array<{ topic: string; question: string; expected: string[] }> = [
  {
    topic: "select committee report-back",
    question: "How long does a select committee have to report back on a bill after it has been referred to it?",
    expected: ["select committee", "report back"],
  },
  {
    topic: "points of order",
    question: "When can a member raise a point of order while another member is speaking in a debate?",
    expected: ["point of order"],
  },
  {
    topic: "urgency",
    question: "What does it mean when the Government asks the House to accord urgency to a bill?",
    expected: ["accord urgency"],
  },
  {
    topic: "question time",
    question: "How many supplementary questions can be asked after an oral question to a Minister at question time?",
    expected: ["supplementary questions", "oral question", "question time"],
  },
  {
    topic: "petitions",
    question: "How is a petition presented to the House, and which committee considers it?",
    expected: ["petition presented", "committee considers"],
  },
  {
    topic: "privilege",
    question: "How does a member raise a matter of privilege with the Speaker, and how quickly must it be raised?",
    expected: ["matter of privilege"],
  },
  {
    topic: "personal explanation",
    question: "Is a member allowed to make a personal explanation after being misrepresented during a debate?",
    expected: ["personal explanation", "misrepresented"],
  },
];

for (const item of FULL_SENTENCES) {
  test("fallback plan for a full-sentence question (" + item.topic + ") searches its salient phrases", () => {
    const dimensions = offlinePlan(item.question);
    const queries = dimensions.map((d) => d.query);
    assert.equal(queries[0], item.question, "the question is still searched as asked");
    for (const phrase of item.expected) assert.ok(queries.includes(phrase), phrase + " in " + queries.join(" | "));
    assert.ok(dimensions.length >= 2 && dimensions.length <= 8, String(dimensions.length));
    // The whole sentence matches no unit as one query; at least one phrase is unit text.
    assert.ok(!unitText.some((text) => text.includes(item.question.toLowerCase())));
    assert.ok(queries.slice(1).some((query) => unitText.some((text) => text.includes(query))), queries.join(" | "));
  });
}

test("fallback plan: phrases come after the question as planner queries, then salient terms, within the contract", () => {
  const question = FULL_SENTENCES[3].question;
  const plan = deterministicSearchPlan(question);
  const phrases = fallbackSearchPhrases(question);
  assert.deepEqual(plan.searchQueries, [question, ...phrases.slice(0, 2)]);
  assert.deepEqual(plan.salientTerms, phrases.slice(2));
  assert.ok(plan.searchQueries.length <= 3 && plan.salientTerms.length <= 4);
  const provenance = offlinePlan(question).map((d) => d.provenance);
  assert.deepEqual(provenance.slice(0, 3), ["planner", "planner", "planner"]);
  assert.ok(provenance.slice(3, 3 + plan.salientTerms.length).every((p) => p === "user_term"));
});

test("fallback plan for a minority view question keeps the differing views expansion", () => {
  const question = "Our select committee can't reach agreement on its report; can the members who disagree put in a minority view?";
  const dimensions = offlinePlan(question);
  const queries = dimensions.map((d) => d.query);
  assert.ok(queries.includes("differing views"), queries.join(" | "));
  assert.equal(dimensions.find((d) => d.query === "differing views")?.provenance, "registry_expansion");
  assert.ok(queries.includes("select committee") && queries.includes("minority view"), queries.join(" | "));
  assert.ok(dimensions.length <= 8);
});

test("fallback plan for a long dissent question keeps differing views within the 8-dimension cap", () => {
  const question =
    "During the select committee hearing on the bill, the chairperson ruled on evidence, the deputy chairperson " +
    "objected, submitters complained about timing, the officials gave advice and the clerk circulated papers; " +
    "one member dissents from the final report, so will that dissent appear when the report is tabled?";
  const dimensions = offlinePlan(question);
  assert.equal(fallbackSearchPhrases(question).length, FALLBACK_PHRASE_LIMIT);
  assert.ok(dimensions.map((d) => d.query).includes("differing views"));
  assert.ok(dimensions.length <= 8, String(dimensions.length));
});

test("the 8-dimension cap cuts registry expansions but keeps differing views", () => {
  const question =
    "Can a closure motion be moved in the committee of the whole, while members write a minority report, debate personal explanations and seek leave?";
  const plan = deterministicSearchPlan(question);
  const concepts = inferConcepts(question, plan.searchQueries).map((c) => c.id);
  assert.ok(concepts.includes("closure_motion") && concepts.includes("committee_of_whole"), concepts.join(","));
  const queries = offlinePlan(question).map((d) => d.query);
  assert.equal(queries.length, 8, queries.join(" | "));
  assert.ok(queries.includes("differing views"), queries.join(" | "));
  // The committee concept names "chairperson" and both concepts add "point of order"; the cap cuts them.
  assert.ok(!queries.includes("chairperson") && !queries.includes("point of order"), queries.join(" | "));
});

test("phrases keep letters with macrons, in the corpus's composed form, lower-cased", () => {
  const phrases = fallbackSearchPhrases("May members speak in Te Reo M\u0101ori during debates?");
  assert.ok(phrases.includes("te reo m\u0101ori"), phrases.join(" | "));
  // A macron letter counts as one letter toward the single-word minimum.
  assert.deepEqual(fallbackSearchPhrases("Is it in M\u0101ori?"), ["m\u0101ori"]);
  const decomposed = fallbackSearchPhrases("May members speak in Te Reo Ma\u0304ori during debates?");
  assert.deepEqual(decomposed, phrases);
  assert.deepEqual(fallbackSearchPhrases("Is a hui on the marae a M\u0101ori matter?"), ["m\u0101ori matter", "marae"]);
});

test("an all-ASCII question gives the same phrases as before", () => {
  assert.deepEqual(
    fallbackSearchPhrases("Who chairs a select committee meeting on a local bill?"),
    ["select committee meeting", "local bill", "chairs"],
  );
});

test("fallback plan for a what-happens-when-X-and-Y-during-Z question splits each part", () => {
  const question = "What happens when a member is named by the Speaker and refuses to leave the Chamber during question time?";
  const phrases = fallbackSearchPhrases(question);
  for (const phrase of ["question time", "named", "refuses", "leave"]) assert.ok(phrases.includes(phrase), phrases.join(" | "));
  assert.ok(!phrases.some((phrase) => /\b(?:what|happens|when|and|during)\b/.test(phrase)), phrases.join(" | "));
  assert.ok(offlinePlan(question).length >= 4);
});

test("phrases break at punctuation, stopwords, modal verbs and contractions, and keep 'of' links", () => {
  assert.deepEqual(fallbackSearchPhrases("Could the Speaker's ruling, on a point of order, stand?"), ["speaker ruling", "point of order", "stand"]);
  assert.deepEqual(fallbackSearchPhrases("Committee of the whole House"), ["committee of the whole house"]);
  assert.deepEqual(fallbackSearchPhrases("Members can't vote; they must abstain"), ["abstain"]);
  assert.deepEqual(fallbackSearchPhrases("Is it allowed?"), []);
});

test("phrases that only name the corpus are not searched on their own", () => {
  assert.deepEqual(fallbackSearchPhrases("Under the Standing Orders, how is urgency granted?"), ["urgency granted"]);
});

test("phrases hold at most three searched words, split evenly, and single words need five letters", () => {
  assert.deepEqual(fallbackSearchPhrases("financial review debate timing"), ["financial review", "debate timing"]);
  for (const phrase of fallbackSearchPhrases("annual financial review select committee debate timing schedule")) {
    assert.ok(searchedWords(phrase).length <= FALLBACK_PHRASE_WORDS, phrase);
  }
  assert.equal(FALLBACK_SINGLE_WORD_LETTERS, 5);
  assert.deepEqual(fallbackSearchPhrases("Can a vote be on time?"), []);
  assert.deepEqual(fallbackSearchPhrases("Is a quorum ever needed?"), ["quorum", "needed"]);
});

test("phrases are deduplicated, a single word inside a kept phrase is dropped, and the order is fixed", () => {
  assert.deepEqual(fallbackSearchPhrases("Is the urgency motion debatable; is urgency?"), ["urgency motion debatable"]);
  const question = "Urgency for the bill: is urgency on a bill's third reading different from urgency at third reading?";
  const phrases = fallbackSearchPhrases(question);
  assert.equal(new Set(phrases).size, phrases.length);
  assert.ok(phrases.includes("third reading"));
  assert.ok(!phrases.includes("third") && !phrases.includes("reading"));
  assert.deepEqual(fallbackSearchPhrases(question), phrases);
  // Multi-word phrases first, then single words, each in question order.
  const firstSingle = phrases.findIndex((phrase) => !phrase.includes(" "));
  assert.ok(firstSingle === -1 || phrases.slice(firstSingle).every((phrase) => !phrase.includes(" ")));
});

test("negatives: empty, blank, stopword-only and very short questions give a small plan and never throw", () => {
  for (const question of ["", "   ", "What is it and how is it?", "Why?", "Is it so?", "a"]) {
    assert.deepEqual(fallbackSearchPhrases(question), [], JSON.stringify(question));
    const plan = deterministicSearchPlan(question);
    assert.equal(plan.searchQueries.length, 1);
    assert.deepEqual(plan.salientTerms, []);
    const dimensions = offlinePlan(question);
    assert.ok(dimensions.length <= 1, JSON.stringify(question) + " " + dimensions.length);
  }
  assert.deepEqual(offlinePlan(""), []);
});

test("negatives: a very long question is capped at the phrase limit and the plan at 8 dimensions", () => {
  const topics = [
    "closure motion", "question time", "select committee", "third reading", "personal explanation",
    "matter of privilege", "financial veto", "urgency motion", "petition hearing", "estimates debate",
    "general debate", "sitting hours", "private member ballot", "local bill", "appropriation bill",
  ];
  const question = "Explain " + topics.join(", then ") + ", and then everything else, again and again.".repeat(20);
  const phrases = fallbackSearchPhrases(question);
  assert.equal(FALLBACK_PHRASE_LIMIT, 5);
  assert.equal(phrases.length, 5);
  assert.deepEqual(phrases, topics.slice(0, FALLBACK_PHRASE_LIMIT));
  const plan = deterministicSearchPlan(question);
  assert.ok(plan.searchQueries.length <= 3 && plan.salientTerms.length <= 4);
  const dimensions = offlinePlan(question);
  assert.ok(dimensions.length <= 8, String(dimensions.length));
  assert.deepEqual(offlinePlan(question), dimensions, "deterministic");
});
