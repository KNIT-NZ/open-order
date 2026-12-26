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

const WHILE = "While sitting in interruption, may the Speaker interrupt the business in the interruption?";
const WHO = "May the Speaker who is in the interruption interrupt the business in interruption?";
const ALLOWED = "May the Speaker, in interruption, be allowed to interrupt the business in the interruption?";
const INTERRUPT = "May the Speaker interrupt the business in the interruption?";
const HOUSE = "May the Speaker interrupt the business of the House in the interruption?";
const CONSIDERING = "May a select committee meet on a Friday in considering?";
const CONSIDERING_IT = "May a select committee meet on a Friday in considering it?";
const PRIVATE = "Does hear evidence in private happen in the private?";
const WEEK = "May a select committee meet on a Friday in a week?";
const DEBATE = "Must a Minister give an answer in the Estimates debate in the debate?";
const TIMED = "May a member give the call in a time-limited debate in the debate?";
const SITTING = "May the House transact business at each sitting at the sitting?";

const questions = [WHILE, WHO, ALLOWED, INTERRUPT, HOUSE, CONSIDERING, CONSIDERING_IT, PRIVATE, WEEK, DEBATE, TIMED, SITTING];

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

test("an unmarked setting does not excuse an unlisted phrase, and each occurrence keeps its own token", async () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const parser = process.env[PARSER_ENV];
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v9-"));
  const questionsPath = join(dir, "questions.json");
  writeFileSync(questionsPath, JSON.stringify({ questions: parsedQuestions() }));
  const authority = JSON.parse(readFileSync(new URL("../lib/ai/structured-authority.json", import.meta.url), "utf8")) as {
    stored: { id: string; label: string; decides?: { reading?: { text?: string } }; setting?: { reading?: { forum?: string | null; circumstances?: { forum?: string | null }[] } } }[];
  };
  const copy = (id: string, label: string, note: string) => {
    const source = authority.stored.find((row) => row.id === id);
    assert.ok(source, id);
    const row = structuredClone(source);
    row.id = label;
    row.label = label;
    const decided = row.decides?.reading;
    if (decided) decided.text = `${decided.text || ""} ${note}`;
    const setting = row.setting?.reading;
    if (setting) setting.forum = null;
    for (const item of setting?.circumstances ?? []) item.forum = null;
    return row;
  };
  const fixture = await loadStoredRowFixture([
    copy("SO 193#0", "Week meeting", "week"),
    copy("143/5#0", "Debate answer", "debate"),
    copy("54/4#0", "Timed call", "debate"),
    copy("SO 63#0", "Sitting order", "sitting"),
  ]);
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = questionsPath;
    const units = (question: string) => structuredGoverning(question);
    assert.equal(units(WHILE).includes("SO 53"), false);
    assert.equal(units(WHO).includes("SO 53"), false);
    assert.equal(units(ALLOWED).includes("SO 53"), false);
    assert.ok(units(INTERRUPT).includes("SO 53"));
    assert.ok(units(HOUSE).includes("SO 53"));
    assert.equal(units(CONSIDERING).includes("SO 193"), false);
    assert.equal(units(CONSIDERING_IT).includes("SO 193"), false);
    assert.ok(units(PRIVATE).includes("SO 222"));
    assert.ok(units(PRIVATE).includes("SO 238"));
    assert.equal(fixture.structuredGoverning(WEEK).includes("Week meeting"), false);
    assert.equal(fixture.structuredGoverning(DEBATE).includes("Debate answer"), false);
    assert.equal(fixture.structuredGoverning(TIMED).includes("Timed call"), false);
    assert.equal(fixture.structuredGoverning(SITTING).includes("Sitting order"), false);
  } finally {
    if (recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = recovery;
    if (extra === undefined) delete process.env[EXTRA_ENV];
    else process.env[EXTRA_ENV] = extra;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
