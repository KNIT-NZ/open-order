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

function plan(plannerQueries: string[], salientTerms: string[] = []) {
  return buildProceduralQueryPlan({ question: MINORITY_QUESTION, plannerQueries, salientTerms, effectiveCorpus: null });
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
