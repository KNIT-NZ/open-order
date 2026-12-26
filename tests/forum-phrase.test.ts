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

const debate = [
  token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
  token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
  token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
  token(3, "debate", "debate", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
  token(4, "the", "the", "DET", "DT", "det", 5, "Definite=Def|PronType=Art"),
  token(5, "question", "question", "NOUN", "NN", "dobj", 3, "Number=Sing"),
  token(6, "on", "on", "ADP", "IN", "prep", 5),
  token(7, "a", "a", "DET", "DT", "det", 8, "Definite=Ind|PronType=Art"),
  token(8, "motion", "motion", "NOUN", "NN", "pobj", 6, "Number=Sing"),
  token(9, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
];

const speak = [
  token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
  token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
  token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
  token(3, "speak", "speak", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
  token(4, "once", "once", "ADV", "RB", "advmod", 3, "NumType=Mult"),
  token(5, "to", "to", "ADP", "IN", "prep", 3),
  token(6, "a", "a", "DET", "DT", "det", 7, "Definite=Ind|PronType=Art"),
  token(7, "question", "question", "NOUN", "NN", "pobj", 5, "Number=Sing"),
  token(8, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
];

function onNoun(tokens: Token[], hostLemma: string, noun: string, lemma: string, pos: string): Token[] {
  const kept = tokens.filter((item) => item.lemma !== "?");
  const host = [...kept].reverse().find((item) => item.lemma === hostLemma) ?? kept[0];
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  let i = Math.max(...kept.map((item) => item.i)) + 1;
  const prep = i;
  const next = [token(i, "in", "in", "ADP", "IN", "prep", host.i)];
  i += 1;
  next.push(token(i, "the", "the", "DET", "DT", "det", i + 1, "Definite=Def|PronType=Art"));
  i += 1;
  next.push(token(i, noun, lemma, pos, pos === "PROPN" ? "NNP" : "NN", "pobj", prep, "Number=Sing"));
  i += 1;
  next.push(token(i, "?", "?", "PUNCT", ".", "punct", root.i, "PunctType=Peri"));
  return [...kept, ...next];
}

function plainIn(tokens: Token[], lemma: string): Token[] {
  const kept = tokens.filter((item) => item.lemma !== "?");
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  let i = Math.max(...kept.map((item) => item.i)) + 1;
  const prep = i;
  const next = [
    token(i, "in", "in", "ADP", "IN", "prep", root.i),
    token(i + 1, lemma, lemma, "NOUN", "NN", "pobj", prep, "Number=Sing"),
    token(i + 2, "?", "?", "PUNCT", ".", "punct", root.i, "PunctType=Peri"),
  ];
  return [...kept, ...next];
}

function withPlace(tokens: Token[], noun: string, lemma: string, pos: string): Token[] {
  const kept = tokens.filter((item) => item.lemma !== "?");
  let i = Math.max(...kept.map((item) => item.i)) + 1;
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  const prep = i;
  const next = [
    token(i, "in", "in", "ADP", "IN", "prep", root.i),
  ];
  i += 1;
  next.push(token(i, "the", "the", "DET", "DT", "det", i + 1, "Definite=Def|PronType=Art"));
  i += 1;
  next.push(token(i, noun, lemma, pos, pos === "PROPN" ? "NNP" : "NN", "pobj", prep, "Number=Sing"));
  i += 1;
  next.push(token(i, "?", "?", "PUNCT", ".", "punct", root.i, "PunctType=Peri"));
  return [...kept, ...next];
}

const DEBATE = "May a member debate the question on a motion today?";
const DEBATE_HOUSE = "May a member debate the question on a motion in the House?";
const DEBATE_COMMITTEE = "May a member debate the question on a motion in committee?";
const SPEAK = "May a member speak once to a question today?";
const SPEAK_HOUSE = "May a member speak once to a question in the House?";
const SPEAK_COMMITTEE = "May a member speak once to a question in committee?";
const COMMITTED = "May a member debate the question on a motion?";
const UNSUPPLIED = "May a member debate the question on a motion tomorrow night?";
const DEBATE_OBJECT_HOUSE = "May a member debate the question in the House on a motion?";
const SPEAK_OBJECT_COMMITTEE = "May a member speak once to a question in committee?";
const SPEAK_OBJECT_CHAMBER = "May a member speak once to a question in the Chamber?";
const DEBATE_DETAIL = "May a member debate the question on a motion in detail?";

const questions = [
  { question: DEBATE, tokens: debate },
  { question: DEBATE_HOUSE, tokens: withPlace(debate, "House", "house", "PROPN") },
  { question: DEBATE_COMMITTEE, tokens: withPlace(debate, "committee", "committee", "NOUN") },
  { question: SPEAK, tokens: speak },
  { question: SPEAK_HOUSE, tokens: withPlace(speak, "House", "house", "PROPN") },
  { question: SPEAK_COMMITTEE, tokens: withPlace(speak, "committee", "committee", "NOUN") },
  { question: COMMITTED, tokens: withPlace(debate, "House", "house", "PROPN") },
  { question: DEBATE_OBJECT_HOUSE, tokens: onNoun(debate, "question", "House", "house", "PROPN") },
  { question: SPEAK_OBJECT_COMMITTEE, tokens: onNoun(speak, "question", "committee", "committee", "NOUN") },
  { question: SPEAK_OBJECT_CHAMBER, tokens: onNoun(speak, "question", "Chamber", "chamber", "PROPN") },
  { question: DEBATE_DETAIL, tokens: plainIn(debate, "detail") },
];

function parserReady(command: string): boolean {
  const probe = spawnSync(command, ["-c", "import spacy\nnlp = spacy.load('en_core_web_sm')\nok = spacy.__version__ == '3.8.21' and nlp.meta.get('version') == '3.8.0'\nraise SystemExit(0 if ok else 1)"], { encoding: "utf8" });
  return probe.status === 0;
}

function read(question: string): { acts: string[]; units: string[] } {
  return { acts: structuredAskedActs(question), units: structuredGoverning(question) };
}

test("a forum phrase keeps the act unless its stored forum contradicts", () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const parser = process.env[PARSER_ENV];
  const dir = mkdtempSync(join(tmpdir(), "forum-phrase-"));
  const path = join(dir, "extra.json");
  writeFileSync(path, JSON.stringify({ questions }));
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[EXTRA_ENV] = path;
    const modes = parserReady(parser || "python3") ? [undefined, "false"] : ["false"];
    for (const mode of modes) {
      if (mode === undefined) delete process.env[PARSER_ENV];
      else process.env[PARSER_ENV] = mode;
      const plain = read(DEBATE);
      assert.deepEqual(plain.acts, ["pa-125"], mode ?? "parser");
      assert.deepEqual(plain.units, ["SO 127"], mode ?? "parser");
      assert.deepEqual(read(DEBATE_HOUSE), plain, mode ?? "parser");
      assert.deepEqual(read(DEBATE_COMMITTEE), plain, mode ?? "parser");

      const spoken = read(SPEAK);
      assert.deepEqual(spoken.acts, ["pa-05"], mode ?? "parser");
      assert.ok(spoken.units.includes("SO 110"), mode ?? "parser");
      assert.deepEqual(read(SPEAK_HOUSE), spoken, mode ?? "parser");
      const withheld = read(SPEAK_COMMITTEE);
      assert.deepEqual(withheld.units, [], mode ?? "parser");

      const overridden = read(COMMITTED);
      assert.deepEqual(overridden.acts, ["pa-125"], mode ?? "parser");
      assert.deepEqual(overridden.units, [], mode ?? "parser");

      assert.deepEqual(read(DEBATE_OBJECT_HOUSE), plain, mode ?? "parser");
      const nested = read(SPEAK_OBJECT_COMMITTEE);
      assert.deepEqual(nested.acts, ["pa-05"], mode ?? "parser");
      assert.deepEqual(nested.units, [], mode ?? "parser");
      assert.deepEqual(read(SPEAK_OBJECT_CHAMBER), spoken, mode ?? "parser");
      const limiting = read(DEBATE_DETAIL);
      assert.deepEqual(limiting.acts, ["pa-125"], mode ?? "parser");
      assert.deepEqual(limiting.units, [], mode ?? "parser");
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
