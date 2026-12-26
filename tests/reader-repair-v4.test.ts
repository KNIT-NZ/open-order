// Synthetic questions and stored rows only. A committed tree is not added here.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { structuredGoverning } from "../lib/ai/structured-authority";
import { applyExtraStoredRows } from "./extra-stored-rows";

const RECOVERY_ENV = "OPEN_ORDER_AUTHORITY_RECOVERY";
const EXTRA_ENV = "OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA";
const ROWS_ENV = "OPEN_ORDER_STORED_ROWS_EXTRA";
const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";

type Token = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

function token(i: number, text: string, lemma: string, pos: string, tag: string, dep: string, head: number, morph = ""): Token {
  return { i, text, lemma, pos, tag, dep, head, morph };
}

const MACE_BY = "Is the Mace laid by the Controller and Auditor-General?";
const MACE_PERMITTED = "Is the Controller and Auditor-General permitted to lay the Mace?";
const AMENDMENT = "May a member debate the question in amendment?";
const OPEN = "May a member debate the question in open?";
const DEBATE = "May a member speak once to a question in a debate?";
const ASSISTANT = "Can the Assistant Speaker name a member whose conduct is grossly disorderly?";
const MEMBER_NAME = "May a member name a member?";
const SPEAKER_NAME = "May the Speaker name a member?";
const SPEAKER_DISORDERLY = "May the Speaker name a member whose conduct is grossly disorderly?";
const SPEAKER_CAN = "Can the Speaker name a member?";
const FORMULATE = "May a member formulate an allegation of breach of privilege?";
const ORDER = "May a member order a stranger to withdraw?";
const CHAIR = "Synthetic take the Chair?";

const questions = [
  { question: MACE_BY, tokens: [
    token(0, "Is", "be", "AUX", "VBZ", "ROOT", 0),
    token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "Mace", "mace", "PROPN", "NNP", "nsubj", 0),
    token(3, "laid", "lay", "VERB", "VBN", "acl", 2),
    token(4, "by", "by", "ADP", "IN", "agent", 3),
    token(5, "the", "the", "DET", "DT", "det", 6),
    token(6, "Controller", "controller", "PROPN", "NNP", "pobj", 4),
    token(7, "and", "and", "CCONJ", "CC", "cc", 6),
    token(8, "Auditor", "auditor", "PROPN", "NNP", "compound", 10),
    token(9, "-", "-", "PUNCT", "HYPH", "punct", 10),
    token(10, "General", "general", "PROPN", "NNP", "conj", 6),
    token(11, "?", "?", "PUNCT", ".", "punct", 0),
  ] },
  { question: MACE_PERMITTED, tokens: [
    token(0, "Is", "be", "AUX", "VBZ", "ROOT", 0),
    token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "Controller", "controller", "PROPN", "NNP", "nsubj", 0),
    token(3, "and", "and", "CCONJ", "CC", "cc", 2),
    token(4, "Auditor", "auditor", "PROPN", "NNP", "compound", 6),
    token(5, "-", "-", "PUNCT", "HYPH", "punct", 6),
    token(6, "General", "general", "PROPN", "NNP", "conj", 2),
    token(7, "permitted", "permit", "VERB", "VBD", "acomp", 0),
    token(8, "to", "to", "PART", "TO", "aux", 9),
    token(9, "lay", "lay", "VERB", "VB", "xcomp", 7),
    token(10, "the", "the", "DET", "DT", "det", 11),
    token(11, "Mace", "mace", "PROPN", "NNP", "dobj", 9),
    token(12, "?", "?", "PUNCT", ".", "punct", 0),
  ] },
  { question: AMENDMENT, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3),
    token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3),
    token(3, "debate", "debate", "VERB", "VB", "ROOT", 3),
    token(4, "the", "the", "DET", "DT", "det", 5),
    token(5, "question", "question", "NOUN", "NN", "dobj", 3),
    token(6, "in", "in", "ADP", "IN", "prep", 3),
    token(7, "amendment", "amendment", "NOUN", "NN", "pobj", 6),
    token(8, "?", "?", "PUNCT", ".", "punct", 3),
  ] },
  { question: OPEN, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3),
    token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3),
    token(3, "debate", "debate", "VERB", "VB", "ROOT", 3),
    token(4, "the", "the", "DET", "DT", "det", 5),
    token(5, "question", "question", "NOUN", "NN", "dobj", 3),
    token(6, "in", "in", "ADP", "IN", "prep", 3),
    token(7, "open", "open", "NOUN", "NN", "pobj", 6),
    token(8, "?", "?", "PUNCT", ".", "punct", 3),
  ] },
  { question: DEBATE, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3),
    token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3),
    token(3, "speak", "speak", "VERB", "VB", "ROOT", 3),
    token(4, "once", "once", "ADV", "RB", "advmod", 3),
    token(5, "to", "to", "ADP", "IN", "prep", 3),
    token(6, "a", "a", "DET", "DT", "det", 7),
    token(7, "question", "question", "NOUN", "NN", "pobj", 5),
    token(8, "in", "in", "ADP", "IN", "prep", 3),
    token(9, "a", "a", "DET", "DT", "det", 10),
    token(10, "debate", "debate", "NOUN", "NN", "pobj", 8),
    token(11, "?", "?", "PUNCT", ".", "punct", 3),
  ] },
  { question: CHAIR, tokens: [
    token(0, "take", "take", "VERB", "VB", "ROOT", 0),
    token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "Chair", "chair", "NOUN", "NN", "dobj", 0),
    token(3, "?", "?", "PUNCT", ".", "punct", 0),
  ] },
];

test("the remaining reader defects stay closed", () => {
  const recovery = process.env[RECOVERY_ENV];
  const extra = process.env[EXTRA_ENV];
  const rowsEnv = process.env[ROWS_ENV];
  const parser = process.env[PARSER_ENV];
  const authority = JSON.parse(readFileSync(new URL("../lib/ai/structured-authority.json", import.meta.url), "utf8")) as { stored: Record<string, unknown>[] };
  const source = authority.stored.find((row) => row.id === "SO 22#1");
  assert.ok(source);
  const subjectRow = (label: string, head: string, text: string) => {
    const row = structuredClone(source) as { id: string; label: string; act_id?: string; decides?: { reading?: { subject?: { text: string; head: string } } }; actors?: { role?: string; reading?: { subject?: { text: string; head: string; modifiers?: unknown[] } } }[] };
    row.id = label;
    row.label = label;
    if (row.decides?.reading?.subject) {
      row.decides.reading.subject.head = head;
      row.decides.reading.subject.text = text;
    }
    row.actors = [{ role: "performs", reading: { subject: { text, head, modifiers: [] } } }];
    return row;
  };
  const relative = subjectRow("Relative take", "member", "The member");
  relative.act_id = "pa-49";
  (relative as { decides: { reading: Record<string, unknown> } }).decides.reading = {
    text: "The member allows a list that the members take",
    predicate: { lemma: "allow", voice: "active", polarity: "positive", tense: "present" },
    subject: { text: "The member", head: "member", modifiers: [] },
    objects: [{
      text: "a list that the members take",
      head: "list",
      modifiers: [{
        text: "that the members take",
        lemma: "take",
        kind: "relative",
        predicate: { lemma: "take", voice: "active", polarity: "positive", tense: "present", surface: "take" },
      }],
    }],
    circumstances: [],
    forum: null,
    modality: "none",
  };
  const dir = mkdtempSync(join(tmpdir(), "reader-repair-v4-"));
  const questionsPath = join(dir, "questions.json");
  const rowsPath = join(dir, "rows.json");
  writeFileSync(questionsPath, JSON.stringify({ questions }));
  writeFileSync(rowsPath, JSON.stringify([
    subjectRow("Clerk mace", "clerk", "the Clerk"),
    subjectRow("General mace", "general", "General"),
    subjectRow("Office mace", "controller-auditor-general", "controller auditor general"),
    relative,
  ]));
  try {
    process.env[RECOVERY_ENV] = "1";
    process.env[PARSER_ENV] = "false";
    process.env[EXTRA_ENV] = questionsPath;
    process.env[ROWS_ENV] = rowsPath;
    applyExtraStoredRows();
    const units = (question: string) => structuredGoverning(question);
    for (const question of [MACE_BY, MACE_PERMITTED]) {
      const laid = units(question);
      assert.equal(laid.includes("Clerk mace"), false, question);
      assert.equal(laid.includes("General mace"), false, question);
      assert.ok(laid.includes("Office mace"), question);
      assert.ok(laid.includes("SO 22"), question);
    }
    assert.equal(units(ASSISTANT).includes("SO 91"), false);
    assert.equal(units(MEMBER_NAME).includes("SO 91"), false);
    assert.ok(units(SPEAKER_NAME).includes("SO 91"));
    assert.ok(units(SPEAKER_DISORDERLY).includes("SO 91"));
    assert.ok(units(SPEAKER_CAN).includes("SO 91"));
    assert.equal(units(FORMULATE).includes("SO 411"), false);
    assert.equal(units(AMENDMENT).includes("SO 127"), false);
    assert.equal(units(OPEN).includes("SO 127"), false);
    assert.equal(units(DEBATE).includes("138/1"), false);
    assert.ok(units(ORDER).includes("SO 42"));
    assert.equal(units(CHAIR).includes("Relative take"), false);
  } finally {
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
