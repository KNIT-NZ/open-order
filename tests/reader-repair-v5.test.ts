// Synthetic questions and stored rows only. A committed tree is not added here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clauseRelation } from "../lib/ai/clause-relation";
import { structuredGoverning, structuredSubjectHead } from "../lib/ai/structured-authority";
import { applyExtraStoredRows } from "./extra-stored-rows";

const RECOVERY_ENV = "OPEN_ORDER_AUTHORITY_RECOVERY";
const EXTRA_ENV = "OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA";
const ROWS_ENV = "OPEN_ORDER_STORED_ROWS_EXTRA";
const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";

type Token = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

function token(i: number, text: string, lemma: string, pos: string, tag: string, dep: string, head: number, morph = ""): Token {
  return { i, text, lemma, pos, tag, dep, head, morph };
}

const CHAIR = "May a member take the Chair?";
const OFFICER = "While the House is in committee, may the presiding officer suspend the proceedings should the vote be tomorrow?";
const MEMBERS = "While a personal vote is able to run, where may members vote?";
const IN_QUESTION = "May a member debate the question in question?";
const ORDER = "May a member order a stranger to withdraw?";
const NESTED = "The member may move that a stranger who remains be ordered to withdraw";
const NESTED_SPAN = "that a stranger who remains be ordered to withdraw";
const CONTENT = "may move, without notice, that strangers be ordered to withdraw";
const CONTENT_SPAN = "that strangers be ordered to withdraw";

test("the repair limits rows, parses, clauses, subjects, forums and the conjunction", () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const rowsEnv = process.env[ROWS_ENV];
  const parser = process.env[PARSER_ENV];
  const home = process.env.PYTHONHOME;
  const authority = JSON.parse(readFileSync(new URL("../lib/ai/structured-authority.json", import.meta.url), "utf8")) as { stored: Record<string, unknown>[] };
  const chair = structuredClone(authority.stored.find((row) => row.id === "SO 22#0")) as { id: string; label: string };
  chair.id = "Extra chair";
  chair.label = "Extra chair";
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v5-"));
  const rowsPath = join(dir, "rows.json");
  const questionsPath = join(dir, "questions.json");
  const wrapper = join(dir, "parser");
  const python = new URL("../vendor/cpython-3.13/bin/python3.13", import.meta.url).pathname;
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
  writeFileSync(wrapper, `#!/bin/sh\nunset PYTHONHOME\nexec ${python} "$@"\n`);
  chmodSync(wrapper, 0o755);
  const child = join(dir, "ordinary.ts");
  writeFileSync(child, `import { structuredGoverning } from ${JSON.stringify(join(process.cwd(), "lib/ai/structured-authority.ts"))};\nconsole.log(structuredGoverning(process.argv[2] || "").join("|"));\n`);
  try {
    process.env.PYTHONHOME = "/nonexistent";
    process.env[PARSER_ENV] = "false";
    process.env[RECOVERY_ENV] = "1";
    assert.equal(clauseRelation(CONTENT, CONTENT_SPAN), null);
    process.env[PARSER_ENV] = wrapper;
    assert.equal(clauseRelation(CONTENT, CONTENT_SPAN), "ccomp");
    assert.equal(clauseRelation(NESTED, NESTED_SPAN), "ccomp");
    delete process.env.PYTHONHOME;
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = questionsPath;
    process.env[ROWS_ENV] = rowsPath;
    applyExtraStoredRows();
    const units = (question: string) => structuredGoverning(question);
    assert.ok(units(CHAIR).includes("Extra chair"));
    assert.equal(units(IN_QUESTION).includes("SO 127"), false);
    assert.equal(structuredSubjectHead(OFFICER), "officer");
    assert.equal(structuredSubjectHead(MEMBERS), "member");
    assert.ok(units(ORDER).includes("SO 42"));
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    env[RECOVERY_ENV] = "1";
    env[PARSER_ENV] = "false";
    env[ROWS_ENV] = rowsPath;
    delete env[EXTRA_ENV];
    const ordinary = spawnSync(process.execPath, ["--import", "tsx", child, CHAIR], { cwd: process.cwd(), env, encoding: "utf8" });
    assert.equal(ordinary.status, 0, ordinary.stderr);
    assert.equal(ordinary.stdout.includes("Extra chair"), false);
    const source = readFileSync(new URL("../lib/ai/structured-authority.ts", import.meta.url), "utf8");
    const guard = source.slice(source.indexOf("function spanClear"), source.indexOf("function actorSubject"));
    assert.match(guard, /OPEN_ORDER_AUTHORITY_RECOVERY === "1" && word === "and"/);
  } finally {
    if (home === undefined) delete process.env.PYTHONHOME;
    else process.env.PYTHONHOME = home;
    if (recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = recovery;
    if (extra === undefined) delete process.env[EXTRA_ENV];
    else process.env[EXTRA_ENV] = extra;
    if (rowsEnv === undefined) delete process.env[ROWS_ENV];
    else process.env[ROWS_ENV] = rowsEnv;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
