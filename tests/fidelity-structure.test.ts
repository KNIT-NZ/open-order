// Synthetic provisions only. The parser is the one dependency_parser.py already loads.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { checkFidelityStructure, FIDELITY_STRUCTURE_ENV } from "../lib/ai/fidelity-structure";

const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";

const CONDITION = "The Speaker must suspend the sitting if grave disorder arises in the House.";
const EXCEPTION = "The Speaker must suspend the sitting except during a division.";
const NEIGHBOUR = "If grave disorder arises,—\n\n(a) the member rises.\n\n(b) the Speaker must suspend the sitting.";

function configuredParser(): string {
  return process.env[PARSER_ENV] || "python3";
}

function parserReady(command: string): boolean {
  const probe = spawnSync(command, ["-c", "import spacy\nnlp = spacy.load('en_core_web_sm')\nok = spacy.__version__ == '3.8.21' and nlp.meta.get('version') == '3.8.0'\nraise SystemExit(0 if ok else 1)"], { encoding: "utf8" });
  return probe.status === 0;
}

function check(answer: string, content: string, label = "SO 1") {
  return checkFidelityStructure({
    answerText: answer,
    authorities: [{ citationLabel: label, sectionContent: content, documentCorpus: "standing_orders" }],
  });
}

test("the selector is off unless it is exactly 1, and off does not need the parser", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[PARSER_ENV] = "false";
    for (const value of [undefined, "", "0", "true", "yes"]) {
      if (value === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
      else process.env[FIDELITY_STRUCTURE_ENV] = value;
      const result = check("Bottom line:\nThe Speaker must suspend the sitting [SO 1].", CONDITION);
      assert.deepEqual(result, { ok: true, claims: 0, codes: [] });
    }
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("a dropped condition, exception or duty is withheld, a neighbouring sentence is carried, and a faithful claim is kept", () => {
  const ready = parserReady(configuredParser());
  if (!ready) return;
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    const droppedCondition = check("Bottom line:\nThe Speaker must suspend the sitting [SO 1].", CONDITION);
    assert.equal(droppedCondition.ok, false);
    assert.deepEqual(droppedCondition.codes, ["fidelity_condition"]);

    const droppedException = check("Bottom line:\nThe Speaker must suspend the sitting [SO 2].", EXCEPTION, "SO 2");
    assert.equal(droppedException.ok, false);
    assert.deepEqual(droppedException.codes, ["fidelity_exception"]);

    const droppedDuty = check("Bottom line:\nThe Speaker suspends the sitting if grave disorder arises in the House [SO 3].", CONDITION, "SO 3");
    assert.equal(droppedDuty.ok, false);
    assert.deepEqual(droppedDuty.codes, ["fidelity_duty"]);

    const droppedNeighbour = check("Bottom line:\nThe Speaker must suspend the sitting [SO 5(b)].", NEIGHBOUR, "SO 5");
    assert.equal(droppedNeighbour.ok, false);
    assert.ok(droppedNeighbour.codes.includes("fidelity_condition"));

    const carriedNeighbour = check("Bottom line:\nIf grave disorder arises, the Speaker must suspend the sitting [SO 5(b)].", NEIGHBOUR, "SO 5");
    assert.equal(carriedNeighbour.ok, true);
    assert.deepEqual(carriedNeighbour.codes, []);

    const faithful = check("Bottom line:\nThe Speaker must suspend the sitting if grave disorder arises in the House [SO 1].", CONDITION);
    assert.equal(faithful.ok, true);
    assert.ok(faithful.claims >= 1);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
  }
});
