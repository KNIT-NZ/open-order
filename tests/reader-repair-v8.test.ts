// Synthetic questions only. A committed tree is not added here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { structuredGoverning } from "../lib/ai/structured-authority";
import { loadStoredRowFixture } from "./stored-row-fixture";

const RECOVERY_ENV = "OPEN_ORDER_AUTHORITY_RECOVERY";
const EXTRA_ENV = "OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA";
const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";

const MEET_DEBATE = "May a select committee meet on a Friday in the debate?";
const LODGE_AMENDMENT = "May a member lodge a question for a legal opinion in the amendment?";
const IN_THE_QUESTION = "May a member debate the question in the question?";
const IN_QUESTION = "May a member debate the question in question?";
const INTERRUPT = "May the Speaker interrupt the business in interruption in the interruption?";
const MEET_THE_MEETING = "May a select committee meet on a Friday in the meeting?";
const MEET_MEETING = "May a select committee meet on a Friday in meeting?";
const PETITION = "May a member present a petition in the english?";
const PETITION_FULL = "May a member present a petition in English or Māori in the english?";
const ADDRESS = "May a member address the Speaker in English, Māori, or New Zealand Sign Language in the english?";
const ORDER = "May a member consider a bill in the prescribed order in the order?";
const DETAIL = "May a member consider a bill in detail in the detail?";
const AUTHENTICATE = "May a statement be authenticated in a question by a member?";
const HEAR_CAN = "Can a member hear evidence in public?";
const HEAR_MAY = "May a member hear evidence in public?";
const SWEAR = "May a member swear a member in a member?";
const WEEK = "May a select committee meet on a Friday in a week?";
const WRITING = "Must an amendment be delivered in writing?";
const BILL = "May the Clerk correct a verbal error in a bill?";
const INTRODUCE = "May a member introduce the bill in the bill?";
const EFFECT = "May a member lodge a question for a legal opinion in the effect?";

const questions = [MEET_DEBATE, LODGE_AMENDMENT, IN_THE_QUESTION, IN_QUESTION, INTERRUPT, MEET_THE_MEETING, MEET_MEETING, PETITION, PETITION_FULL, ADDRESS, ORDER, DETAIL, AUTHENTICATE, HEAR_CAN, HEAR_MAY, SWEAR, WEEK, WRITING, BILL, INTRODUCE, EFFECT];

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

test("forum classification is decided for each candidate act", async () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const parser = process.env[PARSER_ENV];
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v8-"));
  const questionsPath = join(dir, "questions.json");
  writeFileSync(questionsPath, JSON.stringify({ questions: parsedQuestions() }));
  const authority = JSON.parse(readFileSync(new URL("../lib/ai/structured-authority.json", import.meta.url), "utf8")) as { stored: { id: string; label: string; decides?: { reading?: { text?: string } } }[] };
  const source = authority.stored.find((row) => row.id === "SO 193#0");
  assert.ok(source);
  const weekRow = structuredClone(source);
  weekRow.id = "Week meeting";
  weekRow.label = "Week meeting";
  const text = weekRow.decides?.reading?.text || "";
  if (weekRow.decides?.reading) weekRow.decides.reading.text = `${text} week`;
  const fixture = await loadStoredRowFixture([weekRow]);
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = questionsPath;
    const units = (question: string) => structuredGoverning(question);
    assert.equal(units(MEET_DEBATE).includes("SO 193"), false);
    for (const label of ["SO 390", "186/6", "192/6"]) assert.equal(units(LODGE_AMENDMENT).includes(label), false, label);
    assert.equal(units(IN_THE_QUESTION).includes("SO 127"), false);
    assert.equal(units(IN_QUESTION).includes("SO 127"), false);
    assert.equal(units(INTERRUPT).includes("SO 53"), false);
    assert.equal(units(MEET_THE_MEETING).includes("SO 193"), false);
    assert.equal(units(MEET_MEETING).includes("SO 193"), false);
    assert.equal(units(PETITION).includes("SO 377"), false);
    assert.equal(units(PETITION_FULL).includes("SO 377"), false);
    assert.equal(units(ADDRESS).includes("SO 108"), false);
    assert.equal(units(ORDER).includes("SO 299"), false);
    assert.equal(units(DETAIL).includes("SO 299"), false);
    assert.ok(units(AUTHENTICATE).includes("203/6"));
    assert.ok(units(HEAR_CAN).includes("SO 226"));
    assert.ok(units(HEAR_MAY).includes("SO 226"));
    assert.equal(units(SWEAR).includes("SO 14A"), false);
    assert.ok(units(WRITING).includes("SO 125"));
    assert.ok(units(BILL).includes("SO 324"));
    assert.ok(units(INTRODUCE).includes("SO 285"));
    assert.equal(units(EFFECT).includes("186/6"), false);
    assert.equal(fixture.structuredGoverning(WEEK).includes("Week meeting"), false);
  } finally {
    if (recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = recovery;
    if (extra === undefined) delete process.env[EXTRA_ENV];
    else process.env[EXTRA_ENV] = extra;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
