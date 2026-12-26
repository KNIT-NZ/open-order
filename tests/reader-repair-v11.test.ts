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

const LODGE_FIRST = "May a member lodge an amendment in the amendment and lodge a question for a legal opinion?";
const CALL_MEMBER = "May the Speaker interrupt the business in the interruption and call a member?";
const SPEAKER_COMMA = "Is the Speaker, in interruption, allowed to interrupt the business in the interruption?";
const SPEAKER_BARE = "Is the Speaker in interruption allowed to interrupt the business in the interruption?";
const SPEAKER_AT = "Is the Speaker, at interruption, allowed to interrupt the business in the interruption?";
const MEMBER_BILL = "Is a member, in bill, allowed to introduce the bill in the bill?";
const SPEAKER_ONLY = "Is the Speaker, in interruption, allowed to interrupt the business?";
const MEET_DEBATE = "May a select committee meet on a Friday and meet the test for an urgent debate in the debate?";
const LODGE_SECOND = "May a member lodge an amendment and lodge a question for a legal opinion in the amendment?";
const CONSIDERING_BILL = "May a select committee meet on a Friday in considering the bill?";
const AND_PREP = "May the Speaker interrupt the business in the interruption and in interruption?";
const OR_PREP = "May the Speaker interrupt the business in the interruption or in interruption?";
const COMMA_REPEAT = "May the Speaker interrupt the business in the interruption, interruption?";
const AND_THE = "May the Speaker interrupt the business in the interruption and the interruption?";
const OF_BILL = "May a select committee meet on a Friday in considering of the bill?";
const ABOUT_BILL = "May a select committee meet on a Friday in considering about the bill?";
const ON_BILL = "May a select committee meet on a Friday in considering on the bill?";
const FROM_EVIDENCE = "May a select committee meet on a Friday in hearing from evidence?";
const FIVE = "May a select committee meet on a Friday in considering five?";
const CONSIDERING_IT = "May a select committee meet on a Friday in considering it?";
const WRITING = "Must an amendment be delivered in writing?";
const MOVER = "Must the mover deliver an amendment in writing?";
const INTERRUPT = "May the Speaker interrupt the business in the interruption?";
const HOUSE = "May the Speaker interrupt the business of the House in the interruption?";

const questions = [LODGE_FIRST, CALL_MEMBER, SPEAKER_COMMA, SPEAKER_BARE, SPEAKER_AT, MEMBER_BILL, SPEAKER_ONLY, MEET_DEBATE, LODGE_SECOND, CONSIDERING_BILL, AND_PREP, OR_PREP, COMMA_REPEAT, AND_THE, OF_BILL, ABOUT_BILL, ON_BILL, FROM_EVIDENCE, FIVE, CONSIDERING_IT, WRITING, MOVER, INTERRUPT, HOUSE];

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

test("an occurrence stays with its own predicate, and a repeated or gerund object stays unlisted", () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const parser = process.env[PARSER_ENV];
  const interrupt = labelBy("pa-27", "interrupt business up to five minutes");
  const called = labelBy("pa-119", "is entitled to speak");
  const friday = labelBy("pa-432", "may not meet on a Friday");
  const introduced = labelBy("pa-50", "introduction is announced");
  const purpose = labelBy("pa-502", "primary purpose in considering");
  const writing = labelBy("pa-401", "put into writing");
  const disallowed = labelBy("pa-162", "subsequently disallowed");
  const opinion = labelBy("pa-666", "legal interpretation are not permitted");
  const asking = labelBy("pa-79", "asking questions");
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v11-"));
  writeFileSync(join(dir, "questions.json"), JSON.stringify({ questions: parsedQuestions() }));
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = join(dir, "questions.json");
    const units = (question: string) => structuredGoverning(question);
    const lodged = units(LODGE_FIRST);
    assert.ok(lodged.includes(disallowed), LODGE_FIRST);
    assert.ok(lodged.includes(opinion), LODGE_FIRST);
    const calledUnits = units(CALL_MEMBER);
    assert.ok(calledUnits.includes(interrupt), CALL_MEMBER);
    assert.ok(calledUnits.includes(called), CALL_MEMBER);
    for (const question of [SPEAKER_COMMA, SPEAKER_BARE, SPEAKER_AT, SPEAKER_ONLY, AND_PREP, OR_PREP, COMMA_REPEAT]) {
      assert.equal(units(question).includes(interrupt), false, question);
    }
    assert.equal(units(MEMBER_BILL).includes(introduced), false);
    assert.ok(units(MEET_DEBATE).includes(friday));
    const second = units(LODGE_SECOND);
    assert.ok(second.includes(disallowed));
    assert.ok(second.includes(opinion));
    assert.ok(second.includes(asking));
    const considered = units(CONSIDERING_BILL);
    assert.equal(considered.includes(friday), false);
    assert.equal(considered.includes(purpose), false);
    assert.ok(units(AND_THE).includes(interrupt));
    for (const question of [OF_BILL, ABOUT_BILL, ON_BILL]) {
      const governed = units(question);
      assert.equal(governed.includes(friday), false, question);
      assert.equal(governed.includes(purpose), false, question);
    }
    assert.equal(units(FROM_EVIDENCE).includes(friday), false);
    assert.equal(units(FIVE).includes(friday), false);
    assert.equal(units(CONSIDERING_IT).includes(friday), false);
    assert.ok(units(WRITING).includes(writing));
    assert.ok(units(MOVER).includes(writing));
    assert.ok(units(INTERRUPT).includes(interrupt));
    assert.ok(units(HOUSE).includes(interrupt));
  } finally {
    if (recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = recovery;
    if (extra === undefined) delete process.env[EXTRA_ENV];
    else process.env[EXTRA_ENV] = extra;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
