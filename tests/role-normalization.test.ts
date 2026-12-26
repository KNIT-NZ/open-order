// Synthetic questions only. A committed tree is not added here.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { structuredAskedActs, structuredGoverning } from "../lib/ai/structured-authority";

const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";
const committed = "May a member accept a closure motion?";
const absent = "May a zebra adjourn the sitting tomorrow?";
const supplied = "May the sitting be adjourned by a member tomorrow?";

type Token = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

const adjournedByMember: Token[] = [
  { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 4, morph: "VerbForm=Fin" },
  { i: 1, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Def|PronType=Art" },
  { i: 2, text: "sitting", lemma: "sitting", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 4, morph: "Number=Sing" },
  { i: 3, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 4, morph: "VerbForm=Inf" },
  { i: 4, text: "adjourned", lemma: "adjourn", pos: "VERB", tag: "VBN", dep: "ROOT", head: 4, morph: "Aspect=Perf|Tense=Past|VerbForm=Part" },
  { i: 5, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 4, morph: "" },
  { i: 6, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 7, morph: "Definite=Ind|PronType=Art" },
  { i: 7, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
  { i: 8, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
];

function recovery(question: string): { acts: string[]; units: string[] } {
  return { acts: structuredAskedActs(question), units: structuredGoverning(question) };
}

function parserReady(command: string): boolean {
  const probe = spawnSync(command, ["-c", "import spacy\nnlp = spacy.load('en_core_web_sm')\nok = spacy.__version__ == '3.8.21' and nlp.meta.get('version') == '3.8.0'\nraise SystemExit(0 if ok else 1)"], { encoding: "utf8" });
  return probe.status === 0;
}

test("role normalization follows an unstored parse and leaves a supplied tree unchanged", () => {
  const recoveryEnv = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  const parser = process.env[PARSER_ENV];
  const extra = process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
  try {
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    if (parserReady(parser || "python3")) {
      delete process.env[PARSER_ENV];
      const adjourn = recovery("May a member adjourn the sitting?");
      assert.deepEqual(recovery("May the sitting be adjourned by a member?"), adjourn);
      const moved = recovery("May a member move a closure motion?");
      assert.deepEqual(recovery("Can a closure motion be moved?"), moved);
      const accept = recovery(committed);
      assert.deepEqual(recovery("Is a member permitted to accept a closure motion?"), accept);
      assert.deepEqual(recovery("Is a member allowed to accept a closure motion?"), accept);
      assert.deepEqual(recovery("Is a member able to accept a closure motion?"), accept);
      assert.ok(accept.acts.length > 0);
    }

    process.env[PARSER_ENV] = "false";
    assert.deepEqual(structuredAskedActs(absent), []);
    assert.deepEqual(structuredGoverning(absent), []);

    const dir = mkdtempSync(join(tmpdir(), "role-extra-"));
    const path = join(dir, "extra.json");
    writeFileSync(path, JSON.stringify({ questions: [{ question: supplied, tokens: adjournedByMember }] }));
    process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = path;
    assert.deepEqual(recovery(supplied), { acts: ["pa-01"], units: ["SO 49"] });
    assert.deepEqual(recovery(committed), { acts: ["pa-258"], units: ["68/1"] });
    assert.deepEqual(structuredAskedActs(absent), []);
    assert.deepEqual(structuredGoverning(absent), []);
  } finally {
    if (recoveryEnv === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = recoveryEnv;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    if (extra === undefined) delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    else process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = extra;
  }
});
