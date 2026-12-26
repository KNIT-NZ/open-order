// Synthetic questions only. A committed tree is not added here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as authority from "../lib/ai/structured-authority";

const RECOVERY_ENV = "OPEN_ORDER_AUTHORITY_RECOVERY";
const EXTRA_ENV = "OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA";
const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";
const ROWS_ENV = "OPEN_ORDER_STORED_ROWS_EXTRA";

type Token = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

function token(i: number, text: string, lemma: string, pos: string, tag: string, dep: string, head: number, morph = ""): Token {
  return { i, text, lemma, pos, tag, dep, head, morph };
}

const IN_BILL = "May a member introduce the bill in the bill?";
const IN_QUESTION = "May a member debate the question in question?";
const IN_DEBATE = "May a member debate the question in debate?";
const IN_MEMBER = "May a member swear a member in a member?";
const IN_AMENDMENT = "May a member debate the question in amendment?";
const IN_OPEN = "May a member debate the question in open?";
const IN_AREA = "May a member debate the question in area?";
const IN_EFFECT = "May a member lodge a question for a legal opinion in the effect?";
const ORDER = "Does order a stranger to withdraw happen?";
const RETROSPECTIVE = "Does consider a retrospective amendment happen?";
const ANSWER = "Does answer for a decision of the House happen?";

function bare(verb: string, object: string, place: string, determiner = ""): Token[] {
  const tokens: Token[] = [
    token(0, "May", "may", "AUX", "MD", "aux", 3),
    token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3),
    token(3, verb, verb, "VERB", "VB", "ROOT", 3),
    token(4, "the", "the", "DET", "DT", "det", 5),
    token(5, object, object, "NOUN", "NN", "dobj", 3),
    token(6, "in", "in", "ADP", "IN", "prep", 3),
  ];
  let objectIndex = 7;
  if (determiner) {
    tokens.push(token(7, determiner, determiner, "DET", "DT", "det", 8));
    objectIndex = 8;
  }
  tokens.push(token(objectIndex, place, place, "NOUN", "NN", "pobj", 6));
  tokens.push(token(objectIndex + 1, "?", "?", "PUNCT", ".", "punct", 3));
  return tokens;
}

test("forum phrases are classified before they are unlisted, and a cold parse uses the recorded clause", () => {
  const saved = {
    recovery: process.env[RECOVERY_ENV],
    extra: process.env[EXTRA_ENV],
    parser: process.env[PARSER_ENV],
    home: process.env.PYTHONHOME,
  };
  assert.equal(Object.prototype.hasOwnProperty.call(authority, "useExtraStoredRows"), false);
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v7-"));
  const questionsPath = join(dir, "questions.json");
  writeFileSync(questionsPath, JSON.stringify({ questions: [
    { question: IN_BILL, tokens: bare("introduce", "bill", "bill", "the") },
    { question: IN_QUESTION, tokens: bare("debate", "question", "question") },
    { question: IN_DEBATE, tokens: bare("debate", "question", "debate") },
    { question: IN_MEMBER, tokens: bare("swear", "member", "member", "a") },
    { question: IN_AMENDMENT, tokens: bare("debate", "question", "amendment") },
    { question: IN_OPEN, tokens: bare("debate", "question", "open") },
    { question: IN_AREA, tokens: bare("debate", "question", "area") },
    { question: IN_EFFECT, tokens: [
      token(0, "May", "may", "AUX", "MD", "aux", 3),
      token(1, "a", "a", "DET", "DT", "det", 2),
      token(2, "member", "member", "NOUN", "NN", "nsubj", 3),
      token(3, "lodge", "lodge", "VERB", "VB", "ROOT", 3),
      token(4, "a", "a", "DET", "DT", "det", 5),
      token(5, "question", "question", "NOUN", "NN", "dobj", 3),
      token(6, "for", "for", "ADP", "IN", "prep", 3),
      token(7, "a", "a", "DET", "DT", "det", 9),
      token(8, "legal", "legal", "ADJ", "JJ", "amod", 9),
      token(9, "opinion", "opinion", "NOUN", "NN", "pobj", 6),
      token(10, "in", "in", "ADP", "IN", "prep", 3),
      token(11, "the", "the", "DET", "DT", "det", 12),
      token(12, "effect", "effect", "NOUN", "NN", "pobj", 10),
      token(13, "?", "?", "PUNCT", ".", "punct", 3),
    ] },
  ] }));
  const child = join(dir, "ordinary.ts");
  writeFileSync(child, `import { structuredGoverning } from ${JSON.stringify(join(process.cwd(), "lib/ai/structured-authority.ts"))};\nconst asked = (process.argv[2] || "").split("\\n");\nfor (const question of asked) console.log(structuredGoverning(question).join("|"));\n`);
  const run = (env: NodeJS.ProcessEnv, questions: string[]) => {
    const result = spawnSync(process.execPath, ["--import", "tsx", child, questions.join("\n")], { cwd: process.cwd(), env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.replace(/\n$/, "").split("\n");
  };
  try {
    const base: NodeJS.ProcessEnv = { ...process.env, [RECOVERY_ENV]: "1", [PARSER_ENV]: "false", [ROWS_ENV]: join(dir, "rows.json"), [EXTRA_ENV]: questionsPath };
    writeFileSync(join(dir, "rows.json"), "[]");
    const produced = run({ ...base, NODE_TEST_CONTEXT: "child-v8", NODE_ENV: "production" }, [IN_QUESTION]);
    assert.equal(produced[0]?.includes("Extra chair"), false);
    const { NODE_ENV: _nodeEnv, ...withoutNodeEnv } = base;
    void _nodeEnv;
    const open = run({ ...withoutNodeEnv, NODE_TEST_CONTEXT: "1" } as unknown as NodeJS.ProcessEnv, [IN_QUESTION]);
    assert.equal(open[0]?.includes("Extra chair"), false);
    const failed: NodeJS.ProcessEnv = { ...process.env, [RECOVERY_ENV]: "1", [PARSER_ENV]: "false", PYTHONHOME: "/nonexistent" };
    delete failed[ROWS_ENV];
    delete failed[EXTRA_ENV];
    const cold = run(failed, [ORDER, RETROSPECTIVE, ANSWER]);
    assert.ok(cold[0]?.includes("SO 42"));
    assert.ok(cold[1]?.includes("119/1"));
    assert.equal(cold[2]?.includes("206/2"), false);
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = questionsPath;
    delete process.env.PYTHONHOME;
    const units = (question: string) => authority.structuredGoverning(question);
    assert.ok(units(IN_BILL).includes("SO 285"));
    for (const question of [IN_QUESTION, IN_DEBATE, IN_AMENDMENT, IN_OPEN, IN_AREA]) assert.equal(units(question).includes("SO 127"), false, question);
    assert.equal(units(IN_MEMBER).includes("SO 14A"), false);
    assert.equal(units(IN_EFFECT).includes("186/6"), false);
  } finally {
    if (saved.home === undefined) delete process.env.PYTHONHOME;
    else process.env.PYTHONHOME = saved.home;
    if (saved.recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = saved.recovery;
    if (saved.extra === undefined) delete process.env[EXTRA_ENV];
    else process.env[EXTRA_ENV] = saved.extra;
    if (saved.parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = saved.parser;
  }
});
