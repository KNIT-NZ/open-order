// Synthetic provisions only. Evaluation case identifiers are not stored here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { renameSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkFidelityStructure, FIDELITY_STRUCTURE_ENV } from "../lib/ai/fidelity-structure";

const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";

function check(answer: string, content: string, label = "SO 1") {
  return checkFidelityStructure({
    answerText: `Bottom line:\n${answer} [${label}].`,
    authorities: [{ citationLabel: label, sectionContent: content, documentCorpus: "standing_orders" }],
  });
}

test("the selector is off unless it is exactly 1, and off does not start the parser", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[PARSER_ENV] = "false";
    for (const value of [undefined, "", "0", "true", "yes"]) {
      if (value === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
      else process.env[FIDELITY_STRUCTURE_ENV] = value;
      const result = check("The Speaker must suspend the sitting", "The Speaker must suspend the sitting if grave disorder arises.");
      assert.deepEqual(result, { ok: true, claims: 0, codes: [] });
    }
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("an unready configured interpreter still withholds when, where, and other than", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    const when = "When several bills are committed together, the Government takes them in the order it chooses.";
    assert.equal(check("The Government takes them in the order it chooses", when).ok, false);
    assert.equal(check(when.slice(0, -1), when).ok, true);
    const where = "The committee sits where the Speaker allows the sitting.";
    assert.equal(check("The committee sits", where).ok, false);
    const other = "The proceedings other than during a hearing are not open.";
    assert.equal(check("The proceedings are not open", other).ok, false);
    const plain = check("The bells ring at noon", "The bells ring at noon.");
    assert.equal(plain.ok, true);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("the structure check keeps a faithful claim and withholds each named structural drop", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    // A ready OPEN_ORDER_DEPENDENCY_PARSER is the interpreter these checks use.
    // When it is unset, the bundled lookup runs. A kept faithful claim shows that a parser ran.

    const condition = "The Speaker must suspend the sitting if grave disorder arises in the House.";
    assert.equal(check("The Speaker must suspend the sitting", condition).ok, false);
    assert.equal(check("The Speaker must suspend the sitting if grave disorder arises in the House", condition).ok, true);
    assert.equal(check("The Speaker suspends the sitting if grave disorder arises in the House", condition).codes[0], "fidelity_duty");

    const neighbour = "If grave disorder arises.\n\nThe Speaker must suspend the sitting.";
    assert.equal(check("The Speaker must suspend the sitting", neighbour).ok, false);
    assert.equal(check("If grave disorder arises, the Speaker must suspend the sitting", neighbour).ok, true);

    const joined = "If the House is adjourned and an emergency has occurred and it is necessary for arrangements to be made, the Speaker may postpone the sitting.";
    assert.equal(check("If the House is adjourned and an emergency has occurred, the Speaker may postpone the sitting", joined).ok, false);
    assert.equal(check("If the House is adjourned and an emergency has occurred and it is necessary for arrangements to be made, the Speaker may postpone the sitting", joined).ok, true);

    const only = "A motion may be moved only if notice of it appears on the Order Paper.";
    assert.equal(check("A motion may be moved if notice of it appears on the Order Paper", only).ok, false);
    const except = "The Speaker must suspend the sitting except when the House is in committee.";
    assert.equal(check("The Speaker must suspend the sitting when the House is in committee", except).ok, false);

    const provided = "The Speaker may postpone the sitting, provided that a sitting is not postponed for more than seven days.";
    assert.equal(check("The Speaker may postpone the sitting", provided).ok, false);
    const long = "A member may cast a proxy vote, as long as the member has been given authority to do so.";
    assert.equal(check("A member may cast a proxy vote", long).ok, false);
    assert.equal(check("A member may cast a proxy vote, as long as the member has been given authority to do so", long).ok, true);

    const unaligned = "If the House does not agree to the motion, a nomination does not require written notice.";
    assert.equal(check("The permission of the Speaker.", unaligned).ok, false);

    const delivered = "Following the speech, written notice of the instruction must be delivered to the Clerk.";
    assert.equal(check("Following the speech, written notice of the instruction is delivered to the Clerk", delivered).codes[0], "fidelity_duty");
    const scheduled = "The matter is to be included in a local bill rather than a finance bill.";
    assert.equal(check("The matter may be included in a local bill rather than a finance bill", scheduled).codes[0], "fidelity_duty");

    const earlier = "The proceedings other than during the hearing of evidence are not open to the public and remain strictly confidential until the committee reports.";
    assert.equal(check("The proceedings remain strictly confidential until the committee reports", earlier).ok, false);

    const lead = "If an instruction relates only to the time for report,—\n\n(a) the member must, on moving the motion, inform the House.";
    assert.equal(check("The member must, on moving the motion, inform the House", lead, "SO 9").ok, false);
    assert.equal(check("If an instruction relates only to the time for report, the member must, on moving the motion, inform the House", lead, "SO 9").ok, true);

    const bare = "The Speaker must suspend the sitting provided grave disorder arises.";
    assert.equal(check("The Speaker must suspend the sitting", bare).ok, false);
    assert.equal(check("The Speaker must suspend the sitting provided grave disorder arises", bare).ok, true);
    const participle = "The information provided is confidential.";
    assert.equal(check("The information is confidential", participle).ok, true);

    const nonfinite = "The Speaker must suspend the sitting if grave disorder and unrest arise.";
    assert.equal(check("The Speaker must suspend the sitting if grave disorder arises", nonfinite).ok, false);
    assert.equal(check("The Speaker must suspend the sitting if grave disorder and unrest arise", nonfinite).ok, true);

    const movedSource = "The Speaker must suspend the sitting and the member must rise except during a division.";
    const moved = "The Speaker must suspend the sitting except during a division and the member must rise.";
    assert.equal(check(moved, movedSource).ok, false);
    assert.equal(check(movedSource.slice(0, -1), movedSource).ok, true);

    const commaProvided = "The Speaker must suspend the sitting, provided grave disorder arises.";
    assert.equal(check("The Speaker must suspend the sitting", commaProvided).ok, false);
    assert.equal(check("The Speaker must suspend the sitting, provided grave disorder arises", commaProvided).ok, true);
    const existential = "The Speaker must suspend the sitting provided there is grave disorder.";
    assert.equal(check("The Speaker must suspend the sitting", existential).ok, false);
    assert.equal(check("The Speaker must suspend the sitting provided there is grave disorder", existential).ok, true);

    const nested = "The Speaker must suspend the sitting except during a division, a prayer and a count.";
    assert.equal(check("The Speaker must suspend the sitting except during a division and a prayer", nested).ok, false);
    assert.equal(check("The Speaker must suspend the sitting except during a division, a prayer and a count", nested).ok, true);

    const whenever = "The Speaker is responsible for ruling whenever any question arises as to the interpretation of a Standing Order.";
    assert.equal(check(whenever.slice(0, -1), whenever).ok, true);
    const where = "If the Government intends for the treaty to be implemented through a bill, the committee must draw this to the attention of the House.";
    assert.equal(check("The committee must draw this to the attention of the House in cases where the Government plans to implement the treaty by a bill", where).ok, true);
  } finally {
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});

test("a parse withholds the claim when no interpreter can parse", () => {
  const selector = process.env[FIDELITY_STRUCTURE_ENV];
  const parser = process.env[PARSER_ENV];
  const pythonPath = process.env.PYTHONPATH;
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const trees = ["cpython-3.13", "spacy-3.8.21"].map((name) => ({
    from: path.join(root, "vendor", name),
    aside: path.join(root, "vendor", `${name}.aside`),
  }));
  const moved: { from: string; aside: string }[] = [];
  try {
    process.env[FIDELITY_STRUCTURE_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    delete process.env.PYTHONPATH;
    for (const tree of trees) {
      renameSync(tree.from, tree.aside);
      moved.push(tree);
    }
    const dropped = check("The Speaker must suspend the sitting", "The Speaker must suspend the sitting if grave disorder arises.");
    assert.equal(dropped.ok, false);
    assert.deepEqual(dropped.codes, ["fidelity_unparsed"]);
    const plain = check("The bells ring at noon", "The bells ring at noon.");
    assert.equal(plain.ok, false);
    assert.deepEqual(plain.codes, ["fidelity_unparsed"]);
    const system = spawnSync("python3", ["-c", "import spacy"], { encoding: "utf8", env: { ...process.env, PYTHONPATH: "" } });
    assert.notEqual(system.status, 0);
  } finally {
    for (const tree of moved.reverse()) renameSync(tree.aside, tree.from);
    if (pythonPath === undefined) delete process.env.PYTHONPATH;
    else process.env.PYTHONPATH = pythonPath;
    if (selector === undefined) delete process.env[FIDELITY_STRUCTURE_ENV];
    else process.env[FIDELITY_STRUCTURE_ENV] = selector;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
