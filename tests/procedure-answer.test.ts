import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PLACEHOLDER_BRACKET } from "../lib/citations/placeholder";
import {
  checkProcedureSteps,
  composeProcedureAnswer,
  estimateProcedurePromptSize,
  procedureBottomLine,
} from "../lib/open-order/procedure-answer";
import {
  CAP,
  PROCEDURE_RUN_MAX_PROMPT_SECTIONS,
  PROCEDURE_RUN_MAX_RULINGS,
  PROCEDURE_RUN_MAX_SECTION_CHARS,
  gatherProcedureRun,
  type ProcedureSection,
} from "../lib/open-order/procedure-run";

const pack = JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")) as {
  sections: ProcedureSection[];
};

function runFor(question: string) {
  const run = gatherProcedureRun({ question, sections: pack.sections, enabled: true });
  assert.ok(run);
  return run;
}

test("Speaker, member's bill, and closure steps stay in order with their own citations", () => {
  for (const question of ["How is a Speaker elected?", "How does a member's bill progress?", "How is a closure moved?"]) {
    const run = runFor(question);
    const answer = composeProcedureAnswer({ run, sections: pack.sections });
    assert.ok(answer);
    assert.equal(answer.steps.length <= PROCEDURE_RUN_MAX_PROMPT_SECTIONS, true, question);
    const labels = answer.steps.map((step) => step.citationLabel);
    const order = new Map(pack.sections.map((section) => [section.citation_label, section.ordinal]));
    const sorted = [...labels].sort((left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0));
    assert.deepEqual(labels, sorted, question);
    assert.equal(answer.bottomLine.includes(" to "), false, question);
  }
});

test("an ungrounded step uses the placeholder and an unsupported step stays partial", async () => {
  const run = runFor("How is a Speaker elected?");
  const withheld = pack.sections.filter((section) => section.citation_label !== "SO 19");
  const answer = composeProcedureAnswer({ run, sections: withheld });
  assert.ok(answer);
  const missing = answer.steps.find((step) => step.citationLabel === "SO 19");
  assert.equal(missing?.citation, PLACEHOLDER_BRACKET);
  assert.equal(missing?.status, "not verified");
  const checked = await checkProcedureSteps({
    question: "How is a Speaker elected?",
    answer,
    sections: withheld,
    check: async (input) => ({
      claims: input.claims.map((claim) => ({ id: claim.id, supported: claim.citations[0] !== "SO 20" })),
    }),
  });
  assert.equal(checked.steps.find((step) => step.citationLabel === "SO 20")?.status, "partial");
  assert.equal(checked.bottomLine.includes(" to "), false);
  assert.match(procedureBottomLine(["SO 16", "SO 22"], ["supported", "supported"]), /SO 16 to SO 22/);
});

test("more than six grounded steps are checked in serial batches of five", async () => {
  const run = runFor("How does a member's bill progress?");
  const answer = composeProcedureAnswer({ run, sections: pack.sections });
  assert.ok(answer);
  const grounded = answer.steps.filter((step) => step.grounded).length;
  assert.equal(grounded > 6, true);
  const sizes: number[] = [];
  let questions = 0;
  const checked = await checkProcedureSteps({
    question: "How does a member's bill progress?",
    answer,
    sections: pack.sections,
    check: async (input) => {
      sizes.push(input.claims.length);
      if (input.prompt.includes("How does a member's bill progress?")) questions += 1;
      if (input.batch === 1) throw new Error("second batch failed");
      return { claims: input.claims.map((claim) => ({ id: claim.id, supported: true })) };
    },
  });
  assert.deepEqual(sizes, [5, grounded - 5]);
  assert.equal(questions, 1);
  const second = checked.steps.filter((step) => step.grounded).slice(5);
  assert.equal(second.every((step) => step.status === "not verified"), true);
  assert.equal(checked.steps.filter((step) => step.grounded)[0]?.status, "supported");
});

test("a long run truncates and the estimator stays inside the budgets", () => {
  const run = runFor("How does a member's bill progress?");
  const answer = composeProcedureAnswer({ run, sections: pack.sections });
  assert.ok(answer);
  const primary = run.steps.filter((step) => step.role === "step" || step.role === "stage").length;
  if (primary > PROCEDURE_RUN_MAX_PROMPT_SECTIONS) {
    assert.equal(answer.truncated, true);
    assert.deepEqual(answer.partial, ["procedure_run_truncated"]);
    assert.match(answer.text, /Further steps:/);
  }
  const estimate = estimateProcedurePromptSize({
    question: "How does a member's bill progress?",
    run,
    sections: pack.sections,
  });
  assert.equal(estimate.modelSteps <= PROCEDURE_RUN_MAX_PROMPT_SECTIONS, true);
  assert.equal(estimate.rulings <= PROCEDURE_RUN_MAX_RULINGS, true);
  assert.equal(CAP, 16);
  assert.equal(PROCEDURE_RUN_MAX_SECTION_CHARS, 3000);
  assert.equal(estimate.estimatedTokens, Math.ceil(estimate.characters / 4));
});
