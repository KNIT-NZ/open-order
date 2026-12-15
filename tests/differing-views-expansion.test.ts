// A question about a select committee report that records members' disagreement uses everyday wording
// ("minority report", "dissent"); the standing order carries the heading "Differing views". Search ANDs
// every term, so the query plan must also name the corpus-native heading. DB-free; the questions are
// constructed paraphrases and the heading is read from the public Standing Orders fixture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { deterministicSearchPlan } from "../lib/ai/search-plan-schema";
import { buildProceduralQueryPlan } from "../lib/procedural-reasoning";

const MINORITY_QUESTION =
  "Our select committee is split and can't agree on the report \u2014 can the members who disagree put a minority report in?";
const DISSENT_QUESTION =
  "One member of a select committee dissents from the majority; must that dissent appear when the report is presented?";

type Section = { heading: string | null; path: string[] };
const sections = (
  JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as { sections: Section[] }
).sections;
const differingViews = sections.find(
  (s) => s.heading === "Differing views" && s.path.includes("Select Committees"),
);

/** The plan the route builds when the planner reply cannot be used: the offline fixed plan fed in as the route feeds it. */
function offlinePlan(question: string) {
  const fallback = deterministicSearchPlan(question);
  return buildProceduralQueryPlan({
    question,
    plannerQueries: [...fallback.searchQueries],
    salientTerms: fallback.salientTerms,
    effectiveCorpus: null,
  });
}

// A question with none of the wording, so the planner-term cases below isolate the planner-term path.
const NEUTRAL_QUESTION = "How many readings does a bill need before it is passed?";

function plan(plannerQueries: string[], salientTerms: string[] = [], question = NEUTRAL_QUESTION) {
  return buildProceduralQueryPlan({ question, plannerQueries, salientTerms, effectiveCorpus: null });
}

test("fixture holds the select committee section headed Differing views", () => {
  assert.ok(differingViews, "Differing views section present in the fixture");
});

test("offline plan for a minority report question names the corpus-native heading", () => {
  const dimensions = offlinePlan(MINORITY_QUESTION);
  const queries = dimensions.map((d) => d.query.toLowerCase());
  assert.ok(queries.includes("differing views"), queries.join(" | "));
  assert.equal(dimensions.find((d) => d.query === "differing views")?.provenance, "registry_expansion");
  assert.equal(queries[0], MINORITY_QUESTION.toLowerCase(), "the question is still searched as asked");
  assert.ok(dimensions.length <= 8);
});

test("offline plan for a dissent question names the corpus-native heading", () => {
  const queries = offlinePlan(DISSENT_QUESTION).map((d) => d.query.toLowerCase());
  assert.ok(queries.includes("differing views"), queries.join(" | "));
});

test("the offline planned heading query matches the section heading exactly", () => {
  assert.ok(differingViews);
  const heading = (differingViews.heading ?? "").toLowerCase();
  for (const question of [MINORITY_QUESTION, DISSENT_QUESTION]) {
    const queries = offlinePlan(question).map((d) => d.query.toLowerCase());
    assert.ok(queries.includes(heading), question);
  }
});

test("a planner query carrying the wording plans the heading", () => {
  const dimensions = plan(["select committee report minority report", "select committee cannot agree report"]);
  const queries = dimensions.map((d) => d.query.toLowerCase());
  assert.ok(queries.includes("differing views"), queries.join(" | "));
  assert.ok(dimensions.length <= 8);
});

test("a user term carrying the wording also plans the heading", () => {
  const queries = plan(["select committee report"], ["minority report"]).map((d) => d.query);
  assert.ok(queries.includes("differing views"));
});

test("minority view, dissent and their plain inflections plan the heading", () => {
  for (const wording of [
    "minority view",
    "minority views on a report",
    "minority reports",
    "dissent",
    "dissenting members",
    "a member dissented",
  ]) {
    const queries = plan([wording]).map((d) => d.query);
    assert.ok(queries.includes("differing views"), wording);
  }
});

test("unrelated wording, and the wording only inside a longer word, does not plan the heading", () => {
  for (const wording of [
    "minority party",
    "select committee report",
    "dissection",
    "closure motion",
    "nondissenting",
    "antidissent",
    "dissentient",
    "minority reporter",
    "antiminority view",
  ]) {
    const queries = plan([wording]).map((d) => d.query);
    assert.ok(!queries.includes("differing views"), wording);
  }
});

test("a plan without the wording is unchanged", () => {
  const queries = plan(["select committee report"]).map((d) => d.query);
  assert.deepEqual(queries, ["select committee report"]);
});

test("the question text alone plans the heading when planner queries and terms are empty", () => {
  for (const question of [MINORITY_QUESTION, DISSENT_QUESTION]) {
    const dimensions = plan([], [], question);
    assert.deepEqual(
      dimensions.map((d) => d.query),
      ["differing views"],
      question,
    );
    assert.equal(dimensions[0]?.provenance, "registry_expansion");
  }
});

test("planner terms and question wording together plan the heading once", () => {
  const dimensions = plan(["select committee report minority report"], ["dissent"], MINORITY_QUESTION);
  assert.equal(dimensions.filter((d) => d.query.toLowerCase() === "differing views").length, 1);
  const again = plan(["differing views"], [], MINORITY_QUESTION);
  assert.equal(again.filter((d) => d.query.toLowerCase() === "differing views").length, 1);
});

test("the question scan keeps the same word boundaries as the planner-term path", () => {
  for (const wording of [
    "minority party",
    "dissection",
    "nondissenting",
    "antidissent",
    "dissentient",
    "minority reporter",
    "antiminority view",
  ]) {
    const queries = plan([], [], "May a member of a select committee raise " + wording + " in the House?").map((d) => d.query);
    assert.ok(!queries.includes("differing views"), wording);
  }
  assert.deepEqual(plan([], [], NEUTRAL_QUESTION), []);
});

test("the heading survives the eight-dimension cap in the empty-planner case", () => {
  const dimensions = plan([], [], MINORITY_QUESTION);
  assert.equal(dimensions.length, 1);
  assert.equal(dimensions[0]?.query, "differing views");
  // With seven unrelated planner queries it is still the eighth dimension kept.
  const seven = Array.from({ length: 7 }, (_, i) => "unrelated query " + String(i + 1));
  const withSeven = plan(seven, [], MINORITY_QUESTION).map((d) => d.query);
  assert.equal(withSeven.length, 8);
  assert.equal(withSeven[7], "differing views");
});
