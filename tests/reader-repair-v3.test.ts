// Synthetic questions only. A committed tree is not added here.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { structuredAskedActs, structuredGoverning } from "../lib/ai/structured-authority";

const RECOVERY_ENV = "OPEN_ORDER_AUTHORITY_RECOVERY";
const EXTRA_ENV = "OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA";
const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";

type Token = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

function token(i: number, text: string, lemma: string, pos: string, tag: string, dep: string, head: number, morph = ""): Token {
  return { i, text, lemma, pos, tag, dep, head, morph };
}

const MINISTER_REPLY = "Must a Minister reply to a written question?";
const MEMBER_REPLY = "May a member reply to a written question?";
const MEMBER_ANSWER = "May a member give an answer?";
const MINISTER_ANSWER = "Must a Minister give an answer?";
const MEMBER_REPORT = "May a member report to the House?";
const ALLOCATE = "May a member allocate a paper to a select committee?";
const MEMBER_ABSTAIN = "May a member record an abstention?";
const MINISTER_ABSTAIN = "May a Minister record an abstention?";
const REVIEW_MUST = "Must a member question a Minister in an annual review?";
const REVIEW_MAY = "May a member question the Minister in an annual review?";
const REVIEW_BY = "May a Minister be questioned in an annual review by a member?";
const CONTENT = "Synthetic does determine that members may be heard?";
const RELATIVE = "Synthetic is a notice that is given?";

const questions: { question: string; tokens: Token[] }[] = [
  {
    question: REVIEW_MUST,
    tokens: [
      token(0, "Must", "must", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
      token(1, "a", "a", "DET", "DT", "det", 3),
      token(2, "member", "member", "NOUN", "NN", "compound", 3),
      token(3, "question", "question", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
      token(4, "a", "a", "DET", "DT", "det", 5),
      token(5, "Minister", "minister", "PROPN", "NNP", "appos", 3),
      token(6, "in", "in", "ADP", "IN", "prep", 3),
      token(7, "an", "an", "DET", "DT", "det", 9),
      token(8, "annual", "annual", "ADJ", "JJ", "amod", 9),
      token(9, "review", "review", "NOUN", "NN", "pobj", 6),
      token(10, "?", "?", "PUNCT", ".", "punct", 3),
    ],
  },
  {
    question: REVIEW_MAY,
    tokens: [
      token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
      token(1, "a", "a", "DET", "DT", "det", 2),
      token(2, "member", "member", "NOUN", "NN", "compound", 3),
      token(3, "question", "question", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
      token(4, "the", "the", "DET", "DT", "det", 5),
      token(5, "Minister", "minister", "PROPN", "NNP", "dobj", 3),
      token(6, "in", "in", "ADP", "IN", "prep", 3),
      token(7, "an", "an", "DET", "DT", "det", 9),
      token(8, "annual", "annual", "ADJ", "JJ", "amod", 9),
      token(9, "review", "review", "NOUN", "NN", "pobj", 6),
      token(10, "?", "?", "PUNCT", ".", "punct", 3),
    ],
  },
  {
    question: REVIEW_BY,
    tokens: [
      token(0, "May", "may", "AUX", "MD", "dep", 4, "VerbForm=Fin"),
      token(1, "a", "a", "DET", "DT", "det", 2),
      token(2, "Minister", "minister", "PROPN", "NNP", "nsubjpass", 4),
      token(3, "be", "be", "AUX", "VB", "auxpass", 4),
      token(4, "questioned", "question", "VERB", "VBN", "ROOT", 4, "VerbForm=Part"),
      token(5, "in", "in", "ADP", "IN", "prep", 4),
      token(6, "an", "an", "DET", "DT", "det", 8),
      token(7, "annual", "annual", "ADJ", "JJ", "amod", 8),
      token(8, "review", "review", "NOUN", "NN", "pobj", 5),
      token(9, "by", "by", "ADP", "IN", "prep", 8),
      token(10, "a", "a", "DET", "DT", "det", 11),
      token(11, "member", "member", "NOUN", "NN", "pobj", 9),
      token(12, "?", "?", "PUNCT", ".", "punct", 4),
    ],
  },
  {
    question: CONTENT,
    tokens: [
      token(0, "Is", "be", "AUX", "VBZ", "ROOT", 0, "VerbForm=Fin"),
      token(1, "it", "it", "PRON", "PRP", "nsubj", 0),
      token(2, "that", "that", "SCONJ", "IN", "mark", 5),
      token(3, "members", "member", "NOUN", "NNS", "nsubj", 5),
      token(4, "may", "may", "AUX", "MD", "aux", 5),
      token(5, "participate", "participate", "VERB", "VB", "ccomp", 0, "VerbForm=Inf"),
      token(6, "a", "a", "DET", "DT", "det", 7),
      token(7, "sitting", "sitting", "NOUN", "NN", "dobj", 5),
      token(8, "?", "?", "PUNCT", ".", "punct", 0),
    ],
  },
  {
    question: RELATIVE,
    tokens: [
      token(0, "Is", "be", "AUX", "VBZ", "ROOT", 0, "VerbForm=Fin"),
      token(1, "a", "a", "DET", "DT", "det", 2),
      token(2, "notice", "notice", "NOUN", "NN", "nsubj", 0),
      token(3, "that", "that", "PRON", "WDT", "nsubj", 5),
      token(4, "is", "be", "AUX", "VBZ", "auxpass", 5),
      token(5, "given", "give", "VERB", "VBN", "relcl", 2, "VerbForm=Part"),
      token(6, "?", "?", "PUNCT", ".", "punct", 0),
    ],
  },
];

test("the narrow repairs withhold the false rows and keep a content clause", () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const parser = process.env[PARSER_ENV];
  const committed = JSON.parse(readFileSync(new URL("../lib/ai/question-dependencies.json", import.meta.url), "utf8")) as { questions: { question: string; tokens: Token[] }[] };
  const source = committed.questions.find((item) => item.question === MEMBER_ABSTAIN);
  const abstain = source ? {
    question: MINISTER_ABSTAIN,
    tokens: source.tokens.map((item) => item.lemma === "member" ? { ...item, text: "Minister", lemma: "minister" } : item),
  } : null;
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v3-"));
  const path = join(dir, "extra.json");
  writeFileSync(path, JSON.stringify({ questions: [...questions, ...(abstain ? [abstain] : [])] }));
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = path;
    const units = (question: string) => structuredGoverning(question);
    assert.equal(units(MEMBER_ANSWER).includes("200/5"), false);
    assert.equal(units(MINISTER_ANSWER).includes("200/5"), true);
    assert.equal(units(MEMBER_REPORT).includes("87/4"), false);
    assert.equal(units(MINISTER_REPLY).includes("209/5"), false);
    assert.equal(units(MEMBER_REPLY).includes("209/5"), true);
    if (abstain) assert.equal(units(MINISTER_ABSTAIN).includes("71/1"), false);
    assert.equal(units(MEMBER_ABSTAIN).includes("71/1"), true);
    assert.equal(units(ALLOCATE).includes("Appendix E part 2 row 11"), false);
    for (const question of [REVIEW_MUST, REVIEW_MAY, REVIEW_BY]) {
      assert.ok(structuredAskedActs(question).includes("pa-301"), question);
      assert.equal(units(question).includes("147/4"), false, question);
    }
    assert.ok(structuredAskedActs(CONTENT).includes("pa-354"));
    assert.equal(structuredAskedActs(RELATIVE).includes("pa-182"), false);
  } finally {
    if (recovery === undefined) delete process.env[RECOVERY_ENV];
    else process.env[RECOVERY_ENV] = recovery;
    if (extra === undefined) delete process.env[EXTRA_ENV];
    else process.env[EXTRA_ENV] = extra;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
  }
});
