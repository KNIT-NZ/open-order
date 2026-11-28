import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { detectProcedureQuestion, gatherProcedureRun, type ProcedureSection } from "../lib/open-order/procedure-run";

const pack = JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")) as {
  sections: ProcedureSection[];
};

function labels(question: string) {
  return gatherProcedureRun({ question, sections: pack.sections, enabled: true });
}

test("a how-is question is a chapter run and a permission question is not", () => {
  assert.equal(detectProcedureQuestion("How is a Speaker elected?").run, true);
  assert.equal(detectProcedureQuestion("How does a member's bill progress?").shape, "stages");
  assert.equal(detectProcedureQuestion("May the Speaker refuse a nomination?").run, false);
});

test("electing a Speaker gathers SO 16 to SO 22 in order from the local corpus", () => {
  const run = labels("How is a Speaker elected?");
  assert.ok(run);
  const steps = run.steps.filter((step) => step.role === "step").map((step) => step.citationLabel);
  assert.deepEqual(steps.slice(0, 7), ["SO 16", "SO 17", "SO 18", "SO 19", "SO 20", "SO 21", "SO 22"]);
  assert.equal(run.anchor, "SO 22");
  assert.equal(run.steps.some((step) => step.role === "sequel" && step.citationLabel === "SO 23"), true);
});

test("a member's bill gathers the introduction run and the later stages", () => {
  const run = labels("How does a member's bill progress?");
  assert.ok(run);
  const found = run.steps.map((step) => step.citationLabel);
  for (const label of ["SO 285", "SO 286", "SO 289", "SO 293", "SO 299", "SO 305", "SO 309", "SO 320"]) {
    assert.equal(found.includes(label), true, label);
  }
  const order = found.map((label) => pack.sections.find((section) => section.citation_label === label)?.ordinal ?? 0);
  assert.deepEqual(order, [...order].sort((left, right) => left - right));
});

test("moving a closure gathers the three closure orders", () => {
  const run = labels("How is a closure moved?");
  assert.ok(run);
  assert.deepEqual(run.steps.map((step) => step.citationLabel), ["SO 137", "SO 138", "SO 139"]);
});

test("introducing a bill does not gather the opening standing orders", () => {
  const run = labels("How is a bill introduced?");
  assert.ok(run);
  const found = run.steps.map((step) => step.citationLabel);
  for (const label of ["SO 1", "SO 2", "SO 3", "SO 4", "SO 5", "SO 6", "SO 7"]) {
    assert.equal(found.includes(label), false, label);
  }
  assert.equal(found.includes("SO 284") || found.includes("SO 285"), true);
});

test("a select committee inquiry does not turn the whole chapter into sequels", () => {
  const run = labels("How is a select committee inquiry conducted?");
  assert.ok(run);
  const sequels = run.steps.filter((step) => step.role === "sequel");
  assert.equal(sequels.length < 5, true, run.steps.map((step) => step.citationLabel).join(","));
  assert.equal(run.steps.some((step) => step.citationLabel === "SO 207"), false);
  assert.equal(run.steps.some((step) => step.citationLabel === "SO 218"), false);
});

test("a supplied ruling with the same heading is attached, and production stays off", () => {
  const run = gatherProcedureRun({
    question: "How is a closure moved?",
    sections: pack.sections,
    rulings: [{ citation_label: "48/2", heading: "Closure motion", path: ["Debate"], ordinal: 1, content: "The Chair accepts a closure only when the question has been debated.", section_type: "ruling" }],
    enabled: true,
  });
  assert.equal(run?.steps.some((step) => step.role === "ruling" && step.citationLabel === "48/2"), true);
  assert.equal(gatherProcedureRun({ question: "How is a Speaker elected?", sections: pack.sections, enabled: false }), null);
  const env = process.env as Record<string, string | undefined>;
  const saved = env.NODE_ENV;
  env.NODE_ENV = "production";
  try {
    assert.equal(gatherProcedureRun({ question: "How is a Speaker elected?", sections: pack.sections, enabled: true }), null);
  } finally {
    env.NODE_ENV = saved;
  }
});
