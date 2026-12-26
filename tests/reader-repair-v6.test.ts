// Synthetic questions and stored rows only. A committed tree is not added here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { structuredGoverning } from "../lib/ai/structured-authority";
import { applyExtraStoredRows } from "./extra-stored-rows";

const RECOVERY_ENV = "OPEN_ORDER_AUTHORITY_RECOVERY";
const ROWS_ENV = "OPEN_ORDER_STORED_ROWS_EXTRA";
const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";
const CHAIR = "May a member take the Chair?";
const RETROSPECTIVE = "Does consider a retrospective amendment happen?";
const ANSWER = "Does answer for a decision of the House happen?";
const IN_QUESTION = "May a member debate the question in question?";

type Token = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

function token(i: number, text: string, lemma: string, pos: string, tag: string, dep: string, head: number, morph = ""): Token {
  return { i, text, lemma, pos, tag, dep, head, morph };
}

test("extra rows, a failed parse and forum classification stay in their limits", () => {
  const recovery = process.env[RECOVERY_ENV];
  const rowsEnv = process.env[ROWS_ENV];
  const parser = process.env[PARSER_ENV];
  const home = process.env.PYTHONHOME;
  const authority = JSON.parse(readFileSync(new URL("../lib/ai/structured-authority.json", import.meta.url), "utf8")) as { stored: { id?: string; label?: string }[] };
  const chair = structuredClone(authority.stored.find((row) => row.id === "SO 22#0")) as { id: string; label: string };
  chair.id = "Extra chair";
  chair.label = "Extra chair";
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v6-"));
  const rowsPath = join(dir, "rows.json");
  const questionsPath = join(dir, "questions.json");
  writeFileSync(rowsPath, JSON.stringify([chair]));
  writeFileSync(questionsPath, JSON.stringify({ questions: [{
    question: IN_QUESTION,
    tokens: [
      token(0, "May", "may", "AUX", "MD", "aux", 3),
      token(1, "a", "a", "DET", "DT", "det", 2),
      token(2, "member", "member", "NOUN", "NN", "nsubj", 3),
      token(3, "debate", "debate", "VERB", "VB", "ROOT", 3),
      token(4, "the", "the", "DET", "DT", "det", 5),
      token(5, "question", "question", "NOUN", "NN", "dobj", 3),
      token(6, "in", "in", "ADP", "IN", "prep", 3),
      token(7, "question", "question", "NOUN", "NN", "pobj", 6),
      token(8, "?", "?", "PUNCT", ".", "punct", 3),
    ],
  }] }));
  const child = join(dir, "ordinary.ts");
  writeFileSync(child, `import { structuredGoverning } from ${JSON.stringify(join(process.cwd(), "lib/ai/structured-authority.ts"))};\nconst asked = (process.argv[2] || "").split("\\n");\nfor (const question of asked) console.log(structuredGoverning(question).join("|"));\n`);
  const run = (env: NodeJS.ProcessEnv, questions: string[]) => {
    const result = spawnSync(process.execPath, ["--import", "tsx", child, questions.join("\n")], { cwd: process.cwd(), env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.split("\n");
  };
  try {
    const ordinary: NodeJS.ProcessEnv = { ...process.env, [RECOVERY_ENV]: "1", [PARSER_ENV]: "false", [ROWS_ENV]: rowsPath };
    delete ordinary.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    const produced = run({ ...ordinary, NODE_TEST_CONTEXT: "child-v8", NODE_ENV: "production" }, [CHAIR]);
    assert.equal(produced[0]?.includes("Extra chair"), false);
    const { NODE_ENV: _nodeEnv, ...withoutNodeEnv } = ordinary;
    const unset = { ...withoutNodeEnv, NODE_TEST_CONTEXT: "1" } as unknown as NodeJS.ProcessEnv;
    void _nodeEnv;
    const open = run(unset, [CHAIR]);
    assert.equal(open[0]?.includes("Extra chair"), false);
    const failed: NodeJS.ProcessEnv = { ...process.env, [RECOVERY_ENV]: "1", [PARSER_ENV]: "false", PYTHONHOME: "/nonexistent" };
    delete failed[ROWS_ENV];
    delete failed.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    const cold = run(failed, [ANSWER, RETROSPECTIVE]);
    assert.equal(cold[0]?.includes("206/2"), false);
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = questionsPath;
    delete process.env.PYTHONHOME;
    assert.ok(structuredGoverning(RETROSPECTIVE).includes("119/1"));
    assert.equal(structuredGoverning(IN_QUESTION).includes("SO 127"), false);
    process.env[ROWS_ENV] = rowsPath;
    applyExtraStoredRows();
    assert.ok(structuredGoverning(CHAIR).includes("Extra chair"));
  } finally {
    if (home === undefined) delete process.env.PYTHONHOME;
    else process.env.PYTHONHOME = home;
    if (recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = recovery;
    if (rowsEnv === undefined) delete process.env[ROWS_ENV];
    else process.env[ROWS_ENV] = rowsEnv;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    applyExtraStoredRows();
  }
});
