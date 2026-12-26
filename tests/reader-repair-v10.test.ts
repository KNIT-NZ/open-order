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

const SPEAKER_COMMA = "Is the Speaker, in interruption, allowed to interrupt the business in the interruption?";
const SPEAKER_BARE = "Is the Speaker in interruption allowed to interrupt the business in the interruption?";
const SPEAKER_AT = "Is the Speaker, at interruption, allowed to interrupt the business in the interruption?";
const MEMBER_BILL = "Is a member, in bill, allowed to introduce the bill in the bill?";
const MEET_DEBATE = "May a select committee meet on a Friday and meet the test for an urgent debate in the debate?";
const LODGE_BOTH = "May a member lodge an amendment and lodge a question for a legal opinion in the amendment?";
const AND_REPEAT = "May the Speaker interrupt the business in the interruption and interruption?";
const OR_REPEAT = "May the Speaker interrupt the business in the interruption or interruption?";
const ADDRESS = "May a member address the Speaker in English, Māori, or New Zealand Sign Language in the english?";
const CONSIDERING_BILL = "May a select committee meet on a Friday in considering the bill?";
const HEARING = "May a select committee meet on a Friday in hearing evidence?";
const MOVING = "May a select committee meet on a Friday in moving the motion?";
const INTERRUPTING = "May the Speaker interrupt the business in interrupting the business?";
const WRITING = "Must an amendment be delivered in writing?";
const MOVER = "Must the mover deliver an amendment in writing?";
const INTERRUPT = "May the Speaker interrupt the business in the interruption?";
const HOUSE = "May the Speaker interrupt the business of the House in the interruption?";

const questions = [SPEAKER_COMMA, SPEAKER_BARE, SPEAKER_AT, MEMBER_BILL, MEET_DEBATE, LODGE_BOTH, AND_REPEAT, OR_REPEAT, ADDRESS, CONSIDERING_BILL, HEARING, MOVING, INTERRUPTING, WRITING, MOVER, INTERRUPT, HOUSE];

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
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1", PYTHONNOUSERSITE: "1" },
  });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.split("\n").filter((line) => line);
  return questions.map((question, index) => ({ question, tokens: (JSON.parse(lines[index] || "{}") as { tokens: unknown[] }).tokens }));
}

test("a shared or repeated occurrence stays unlisted, and a gerund with a noun object does too", () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const parser = process.env[PARSER_ENV];
  const interrupt = labelBy("pa-27", "interrupt business up to five minutes");
  const friday = labelBy("pa-432", "may not meet on a Friday");
  const introduced = labelBy("pa-50", "introduction is announced");
  const purpose = labelBy("pa-502", "primary purpose in considering");
  const writing = labelBy("pa-401", "put into writing");
  const address = labelBy("pa-392", "address the Speaker in English");
  const disallowed = labelBy("pa-162", "subsequently disallowed");
  const opinion = labelBy("pa-666", "legal interpretation are not permitted");
  const asking = labelBy("pa-79", "asking questions");
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v10-"));
  const questionsPath = join(dir, "questions.json");
  writeFileSync(questionsPath, JSON.stringify({ questions: parsedQuestions() }));
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = questionsPath;
    const units = (question: string) => structuredGoverning(question);
    for (const question of [SPEAKER_COMMA, SPEAKER_BARE, SPEAKER_AT, AND_REPEAT, OR_REPEAT, INTERRUPTING]) {
      assert.equal(units(question).includes(interrupt), false, question);
    }
    assert.equal(units(MEMBER_BILL).includes(introduced), false);
    assert.ok(units(MEET_DEBATE).includes(friday));
    const lodged = units(LODGE_BOTH);
    assert.ok(lodged.includes(disallowed));
    assert.ok(lodged.includes(opinion));
    assert.ok(lodged.includes(asking));
    assert.ok(units(ADDRESS).includes(address));
    const considered = units(CONSIDERING_BILL);
    assert.equal(considered.includes(friday), false);
    assert.equal(considered.includes(purpose), false);
    assert.equal(units(HEARING).includes(friday), false);
    assert.equal(units(MOVING).includes(friday), false);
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
