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

const SIT_AREA = "May a member debate the question on a motion and sit in area?";
const DECIDE_AREA = "May a member debate the question on a motion and decide in area?";
const NOUN_PASSIVE = "May the business and the interruption in interruption be interrupted by the Speaker in the interruption?";
const NOUN_ACTIVE = "May the Speaker interrupt the business and the debate in interruption in the interruption?";

const friday = (tail: string) => "May a select committee meet on a Friday in " + tail + "?";
const SEARCH_AFTER = friday("searching after the bill");
const STRIVE_AFTER = friday("striving after the bill");
const COME_WITHIN = friday("coming within the order");
const LIE_WITHIN = friday("lying within the order");
const KEEP_WITHIN = friday("keeping within the order");
const DISPENSE_WITHOUT = friday("dispensing without the bill");
const COMPLY_LEAVE = friday("complying with leave");
const DEAL_LEAVE = friday("dealing with leave");
const AGREE_LEAVE = friday("agreeing with leave");
const ON_BILL = "May a select committee meet on the bill in considering on the bill?";
const VOTE_ON_BILL = "May a select committee meet on a Friday and vote on the bill in considering on the bill?";

const ON_FRIDAY = friday("considering on Friday");
const DURING = friday("considering during the debate");
const AFTER = friday("considering after the debate");
const WITH_LEAVE = friday("considering with leave");
const BEFORE = friday("considering before the debate");
const UNTIL = friday("considering until the debate");
const WITHOUT_NOTICE = friday("considering without notice");
const WITHIN_WEEK = friday("considering within the week");
const AFTER_IT = friday("considering after it");
const AT_FORM = "May the Speaker call a member and interrupt the business at the interruption?";

const CALL_FIRST = "May the Speaker call a member and interrupt the business in the interruption?";
const INTERRUPT_FIRST = "May the Speaker interrupt the business and in the interruption call a member?";
const BOTH_INTERRUPT = "May the Speaker interrupt the business in the interruption and interrupt the debate in the debate?";

const questions = [
  SIT_AREA, DECIDE_AREA, NOUN_PASSIVE, NOUN_ACTIVE,
  SEARCH_AFTER, STRIVE_AFTER, COME_WITHIN, LIE_WITHIN, KEEP_WITHIN, DISPENSE_WITHOUT,
  COMPLY_LEAVE, DEAL_LEAVE, AGREE_LEAVE, ON_BILL, VOTE_ON_BILL,
  ON_FRIDAY, DURING, AFTER, WITH_LEAVE, BEFORE, UNTIL, WITHOUT_NOTICE, WITHIN_WEEK, AFTER_IT, AT_FORM,
  CALL_FIRST, INTERRUPT_FIRST, BOTH_INTERRUPT,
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

test("a coordinated place stays limiting, and a gerund keeps its own inner object", () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const parser = process.env[PARSER_ENV];
  const debate = labelBy("pa-125", "are open for debate");
  const interrupt = labelBy("pa-27", "interrupt business up to five minutes");
  const called = labelBy("pa-119", "is entitled to speak");
  const calledAlso = labelBy("pa-119", "Members seeking to ask supplementary questions");
  const interruptedDebate = labelBy("pa-45", "A debate cannot be interrupted for the purpose of moving for urgency");
  const interruptedAlso = labelBy("pa-45", "may be interrupted");
  const fridayMeet = labelBy("pa-432", "may not meet on a Friday");
  const purpose = labelBy("pa-502", "primary purpose in considering");
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v13-"));
  writeFileSync(join(dir, "questions.json"), JSON.stringify({ questions: parsedQuestions() }));
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = join(dir, "questions.json");
    const units = (question: string) => structuredGoverning(question);
    for (const question of [SIT_AREA, DECIDE_AREA]) {
      assert.equal(units(question).includes(debate), false, question);
    }
    for (const question of [NOUN_PASSIVE, NOUN_ACTIVE]) {
      assert.equal(units(question).includes(interrupt), false, question);
    }
    for (const question of [SEARCH_AFTER, STRIVE_AFTER, COME_WITHIN, LIE_WITHIN, KEEP_WITHIN, DISPENSE_WITHOUT, COMPLY_LEAVE, DEAL_LEAVE, AGREE_LEAVE, ON_BILL, VOTE_ON_BILL]) {
      const governed = units(question);
      assert.equal(governed.includes(fridayMeet), false, question);
      assert.equal(governed.includes(purpose), false, question);
    }
    for (const question of [ON_FRIDAY, DURING, AFTER, WITH_LEAVE, BEFORE, UNTIL, WITHOUT_NOTICE, WITHIN_WEEK, AFTER_IT]) {
      assert.ok(units(question).includes(fridayMeet), question);
    }
    const callFirst = units(CALL_FIRST);
    for (const label of [called, interrupt, calledAlso]) assert.ok(callFirst.includes(label), CALL_FIRST);
    const atForm = units(AT_FORM);
    for (const label of [called, interrupt, calledAlso]) assert.ok(atForm.includes(label), AT_FORM);
    const interruptFirst = units(INTERRUPT_FIRST);
    for (const label of [interrupt, calledAlso]) assert.ok(interruptFirst.includes(label), INTERRUPT_FIRST);
    const both = units(BOTH_INTERRUPT);
    for (const label of [interrupt, interruptedDebate, interruptedAlso]) assert.ok(both.includes(label), BOTH_INTERRUPT);
  } finally {
    if (recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = recovery;
    if (extra === undefined) delete process.env[EXTRA_ENV];
    else process.env[EXTRA_ENV] = extra;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
