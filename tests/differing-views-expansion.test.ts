// A question about a select committee report that records members' disagreement uses everyday wording
// ("minority report", "dissent"); the standing order carries the heading "Differing views". Search ANDs
// every term, so the query plan must also name the corpus-native heading. DB-free; the question is a
// constructed paraphrase and the heading is read from the public Standing Orders fixture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildProceduralQueryPlan } from "../lib/procedural-reasoning";

const QUESTION =
  "Our select committee is split and can't agree on the report \u2014 can the members who disagree put a minority report in?";

type Section = { heading: string | null; path: string[] };
const sections = (
  JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as { sections: Section[] }
).sections;
const differingViews = sections.find(
  (s) => s.heading === "Differing views" && s.path.includes("Select Committees"),
);

function plan(plannerQueries: string[], salientTerms: string[] = []) {
  return buildProceduralQueryPlan({ question: QUESTION, plannerQueries, salientTerms, effectiveCorpus: null });
}

test("fixture holds the select committee section headed Differing views", () => {
  assert.ok(differingViews, "Differing views section present in the fixture");
});

test("a minority report question plans the corpus-native heading", () => {
  const dimensions = plan(["select committee report minority report", "select committee cannot agree report"]);
  const queries = dimensions.map((d) => d.query.toLowerCase());
  assert.ok(queries.includes("differing views"), queries.join(" | "));
  const added = dimensions.find((d) => d.query === "differing views");
  assert.equal(added?.provenance, "registry_expansion");
  assert.ok(dimensions.length <= 8);
});

test("the planned heading query matches the section heading exactly", () => {
  assert.ok(differingViews);
  const heading = (differingViews.heading ?? "").toLowerCase();
  const queries = plan(["select committee report minority report"]).map((d) => d.query.toLowerCase());
  assert.ok(queries.includes(heading));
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

test("unrelated wording does not plan the heading", () => {
  for (const wording of ["minority party", "select committee report", "dissection", "closure motion"]) {
    const queries = plan([wording]).map((d) => d.query);
    assert.ok(!queries.includes("differing views"), wording);
  }
});

test("a plan without the wording is unchanged", () => {
  const queries = plan(["select committee report"]).map((d) => d.query);
  assert.deepEqual(queries, ["select committee report"]);
});
