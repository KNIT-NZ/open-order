// Synthetic questions only. A committed tree is not added here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { structuredGoverning } from "../lib/ai/structured-authority";

const RECOVERY_ENV = "OPEN_ORDER_AUTHORITY_RECOVERY";
const EXTRA_ENV = "OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA";
const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";

const ON_FRIDAY = "May a select committee meet on a Friday in considering on Friday?";
const DURING = "May a select committee meet on a Friday in considering during the debate?";
const AFTER = "May a select committee meet on a Friday in considering after the debate?";
const WITH_LEAVE = "May a select committee meet on a Friday in considering with leave?";
const OF_IT = "May a select committee meet on a Friday in considering of it?";
const ABOUT_IT = "May a select committee meet on a Friday in considering about it?";
const COMPLY = "May a select committee meet on a Friday in complying with the order?";
const ABIDE = "May a select committee meet on a Friday in abiding by the ruling?";
const LOOK_AFTER = "May a select committee meet on a Friday in looking after the bill?";
const WITH_BILL = "May a select committee meet on a Friday in considering with the bill?";
const OF_BILL = "May a select committee meet on a Friday in considering of the bill?";
const WRITING = "Must an amendment be delivered in writing?";
const CALL_FIRST = "May the Speaker call a member and interrupt the business in the interruption?";
const CALL_MEMBER = "May the Speaker interrupt the business in the interruption and call a member?";
const SPEAKER_COMMA = "Is the Speaker, in interruption, allowed to interrupt the business in the interruption?";

const questions = [ON_FRIDAY, DURING, AFTER, WITH_LEAVE, OF_IT, ABOUT_IT, COMPLY, ABIDE, LOOK_AFTER, WITH_BILL, OF_BILL, WRITING, CALL_FIRST, CALL_MEMBER, SPEAKER_COMMA];

type StoredRow = { act_id?: string; label?: string; decides?: { reading?: { text?: string } } };

function labelBy(actId: string, fragment: string): string {
  const stored = JSON.parse(readFileSync(new URL("../lib/ai/structured-authority.json", import.meta.url), "utf8")) as { stored: StoredRow[] };
  const labels = [...new Set(stored.stored.filter((row) => row.act_id === actId && (row.decides?.reading?.text || "").includes(fragment)).map((row) => row.label || ""))];
  assert.equal(labels.length, 1, fragment);
  return labels[0] || "";
}

function parsedQuestions(): { question: string; tokens: unknown[] }[] {
  const python = join(process.cwd(), "vendor", "cpython-3.13", "bin", "python3.13");
  const script = join(process.cwd(), "lib", "ai", "dependency_parser.py");
  const input = questions.map((question) => JSON.stringify({ question })).join("\n") + "\n";
  const result = spawnSync(python, [script], {
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1", PYTHONNOUSERSITE: "1" },
  });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.split("\n").filter((line) => line);
  return questions.map((question, index) => ({ question, tokens: (JSON.parse(lines[index] || "{}") as { tokens: unknown[] }).tokens }));
}

test("a gerund adjunct is not its inner object, and a coordinated clause keeps its own occurrence", () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const parser = process.env[PARSER_ENV];
  const interrupt = labelBy("pa-27", "interrupt business up to five minutes");
  const called = labelBy("pa-119", "is entitled to speak");
  const friday = labelBy("pa-432", "may not meet on a Friday");
  const purpose = labelBy("pa-502", "primary purpose in considering");
  const writing = labelBy("pa-401", "put into writing");
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v12-"));
  writeFileSync(join(dir, "questions.json"), JSON.stringify({ questions: parsedQuestions() }));
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = join(dir, "questions.json");
    const units = (question: string) => structuredGoverning(question);
    for (const question of [ON_FRIDAY, DURING, AFTER, WITH_LEAVE]) {
      assert.ok(units(question).includes(friday), question);
    }
    for (const question of [OF_IT, ABOUT_IT, COMPLY, ABIDE, LOOK_AFTER, WITH_BILL, OF_BILL]) {
      const governed = units(question);
      assert.equal(governed.includes(friday), false, question);
      assert.equal(governed.includes(purpose), false, question);
    }
    assert.ok(units(WRITING).includes(writing));
    const callFirst = units(CALL_FIRST);
    assert.ok(callFirst.includes(called), CALL_FIRST);
    assert.ok(callFirst.includes(interrupt), CALL_FIRST);
    const calledUnits = units(CALL_MEMBER);
    assert.ok(calledUnits.includes(interrupt), CALL_MEMBER);
    assert.ok(calledUnits.includes(called), CALL_MEMBER);
    assert.equal(units(SPEAKER_COMMA).includes(interrupt), false, SPEAKER_COMMA);
  } finally {
    if (recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = recovery;
    if (extra === undefined) delete process.env[EXTRA_ENV];
    else process.env[EXTRA_ENV] = extra;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
