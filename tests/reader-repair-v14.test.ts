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

const friday = (tail: string) => "May a select committee meet on a Friday in " + tail + "?";
const REACH_AFTER = friday("reaching after the debate");
const YEARN_AFTER = friday("yearning after the debate");
const COPE_WITHOUT = friday("coping without notice");
const YEARN_BEFORE = friday("yearning before the debate");
const COPE_AFTER = friday("coping after the debate");
const MANAGE_WITHOUT = friday("managing without notice");
const STAND_BEFORE = friday("standing before the debate");

const AFTER = friday("considering after the debate");
const BEFORE = friday("considering before the debate");
const WITHOUT_NOTICE = friday("considering without notice");
const DURING = friday("considering during the debate");
const UNTIL = friday("considering until the debate");
const WITHIN_WEEK = friday("considering within the week");
const AFTER_IT = friday("considering after it");
const WITH_LEAVE = friday("considering with leave");
const DEBATE_AFTER = friday("debating after the debate");
const YEARN_WEEK = friday("yearning after the week");
const COPE_WEEK = friday("coping before the week");

const questions = [
  REACH_AFTER, YEARN_AFTER, COPE_WITHOUT, YEARN_BEFORE, COPE_AFTER, MANAGE_WITHOUT, STAND_BEFORE,
  AFTER, BEFORE, WITHOUT_NOTICE, DURING, UNTIL, WITHIN_WEEK, AFTER_IT, WITH_LEAVE, DEBATE_AFTER, YEARN_WEEK, COPE_WEEK,
];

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

test("an after, before or without phrase on an event or absence head needs evidence that the gerund leaves it open", () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const parser = process.env[PARSER_ENV];
  const fridayMeet = labelBy("pa-432", "may not meet on a Friday");
  const purpose = labelBy("pa-502", "primary purpose in considering");
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v14-"));
  writeFileSync(join(dir, "questions.json"), JSON.stringify({ questions: parsedQuestions() }));
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = join(dir, "questions.json");
    const units = (question: string) => structuredGoverning(question);
    for (const question of [REACH_AFTER, YEARN_AFTER, COPE_WITHOUT, YEARN_BEFORE, COPE_AFTER, MANAGE_WITHOUT, STAND_BEFORE]) {
      const governed = units(question);
      assert.equal(governed.includes(fridayMeet), false, question);
      assert.equal(governed.includes(purpose), false, question);
    }
    for (const question of [AFTER, BEFORE, WITHOUT_NOTICE, DURING, UNTIL, WITHIN_WEEK, AFTER_IT, WITH_LEAVE, DEBATE_AFTER, YEARN_WEEK, COPE_WEEK]) {
      assert.ok(units(question).includes(fridayMeet), question);
    }
  } finally {
    if (recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = recovery;
    if (extra === undefined) delete process.env[EXTRA_ENV];
    else process.env[EXTRA_ENV] = extra;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
