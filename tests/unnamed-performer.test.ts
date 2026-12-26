// Synthetic questions only. A committed tree is not added here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { structuredAskedActs, structuredGoverning } from "../lib/ai/structured-authority";

const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";
const RECOVERY_ENV = "OPEN_ORDER_AUTHORITY_RECOVERY";
const EXTRA_ENV = "OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA";

type Token = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

function token(i: number, text: string, lemma: string, pos: string, tag: string, dep: string, head: number, morph = ""): Token {
  return { i, text, lemma, pos, tag, dep, head, morph };
}

const speaker = [
  token(0, "Does", "do", "AUX", "VBZ", "aux", 3, "Mood=Ind|Number=Sing|Person=3|Tense=Pres|VerbForm=Fin"),
  token(1, "the", "the", "DET", "DT", "det", 2, "Definite=Def|PronType=Art"),
  token(2, "Speaker", "Speaker", "PROPN", "NNP", "nsubj", 3, "Number=Sing"),
  token(3, "adjourn", "adjourn", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
  token(4, "the", "the", "DET", "DT", "det", 5, "Definite=Def|PronType=Art"),
  token(5, "House", "House", "PROPN", "NNP", "dobj", 3, "Number=Sing"),
  token(6, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
];

function renamed(dep: string, lemma: string): Token[] {
  return speaker.map((item) => item.i === 2 ? { ...item, text: lemma, lemma, dep, pos: "NOUN", tag: "NN" } : item);
}

const NAMED = "Synthetic does the Speaker adjourn the House?";
const UNNAMED = "Synthetic does adjourn the House?";
const OTHER = "Synthetic does the minister adjourn the House?";
const COMPOUND_NAMED = "Synthetic compound Speaker adjourn the House?";
const COMPOUND_OTHER = "Synthetic compound minister adjourn the House?";
const COMMITTED = "Does the Speaker adjourn the House?";
const UNSUPPLIED = "Synthetic does adjourn the House tomorrow night?";

const questions = [
  { question: NAMED, tokens: speaker },
  { question: UNNAMED, tokens: speaker.filter((item) => item.i !== 1 && item.i !== 2) },
  { question: OTHER, tokens: renamed("nsubj", "minister") },
  { question: COMPOUND_NAMED, tokens: speaker.map((item) => item.i === 2 ? { ...item, dep: "compound" } : item) },
  { question: COMPOUND_OTHER, tokens: renamed("compound", "minister") },
  { question: COMMITTED, tokens: renamed("nsubj", "minister") },
];

function parserReady(command: string): boolean {
  const probe = spawnSync(command, ["-c", "import spacy\nnlp = spacy.load('en_core_web_sm')\nok = spacy.__version__ == '3.8.21' and nlp.meta.get('version') == '3.8.0'\nraise SystemExit(0 if ok else 1)"], { encoding: "utf8" });
  return probe.status === 0;
}

function read(question: string): { acts: string[]; units: string[] } {
  return { acts: structuredAskedActs(question), units: structuredGoverning(question) };
}

test("an active reading with no performer keeps the asked act, and a named mismatch still withholds", () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const parser = process.env[PARSER_ENV];
  const dir = mkdtempSync(join(tmpdir(), "unnamed-performer-"));
  const path = join(dir, "extra.json");
  writeFileSync(path, JSON.stringify({ questions }));
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[EXTRA_ENV] = path;
    const modes = parserReady(parser || "python3") ? [undefined, "false"] : ["false"];
    for (const mode of modes) {
      if (mode === undefined) delete process.env[PARSER_ENV];
      else process.env[PARSER_ENV] = mode;
      const label = mode ?? "parser";
      const named = read(NAMED);
      assert.deepEqual(named.acts, ["pa-01"], label);
      assert.deepEqual(named.units, ["SO 50"], label);
      assert.deepEqual(read(COMPOUND_NAMED), named, label);

      const unnamed = read(UNNAMED);
      assert.deepEqual(unnamed.acts, ["pa-01"], label);
      assert.deepEqual(unnamed.units, ["SO 49"], label);

      assert.deepEqual(read(OTHER).units, [], label);
      assert.deepEqual(read(COMPOUND_OTHER).units, [], label);
      assert.deepEqual(read(COMMITTED), { acts: ["pa-01"], units: [] }, label);
    }
    process.env[PARSER_ENV] = "false";
    delete process.env[EXTRA_ENV];
    assert.deepEqual(read(UNSUPPLIED), { acts: [], units: [] });
  } finally {
    if (recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = recovery;
    if (extra === undefined) delete process.env[EXTRA_ENV];
    else process.env[EXTRA_ENV] = extra;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
