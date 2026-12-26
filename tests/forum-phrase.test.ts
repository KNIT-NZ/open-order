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

function onNoun(tokens: Token[], hostLemma: string, noun: string, lemma: string, pos: string, relation = "in"): Token[] {
  const kept = tokens.filter((item) => item.lemma !== "?");
  const host = [...kept].reverse().find((item) => item.lemma === hostLemma) ?? kept[0];
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  let i = Math.max(...kept.map((item) => item.i)) + 1;
  const prep = i;
  const next = [token(i, relation, relation, "ADP", "IN", "prep", host.i)];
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
const SPEAK_OBJECT_COMMITTEE = "May a member speak once to the question in committee?";
const SPEAK_OBJECT_CHAMBER = "May a member speak once to a question in the Chamber?";
const DEBATE_DETAIL = "May a member debate the question on a motion in detail?";
const DEBATE_GALLERY = "May a member debate the question on a motion in the gallery?";
const DEBATE_SELECT = "May a member debate the question in a select committee on a motion?";
const SPEAK_COMPOUND = "May a member speak once to a committee question?";
const SPEAK_SUBJECT_HOUSE = "May a member in the House speak once to a question?";
const SPEAK_SUBJECT_COMMITTEE = "May a member in committee speak once to a question?";
const SPEAK_PARLIAMENT = "May a member speak once to a question in Parliament?";
const ATTEND = "May a member attend a select committee this week?";
const ATTEND_NEXT = "May a member attend a select committee in the next?";
const ATTEND_PARLIAMENT = "May a member attend a select committee in Parliament?";
const ATTEND_AOTEAROA = "May a member attend a select committee in Aotearoa?";
const ATTEND_ZEALAND = "May a member attend a select committee in Zealand?";
const ATTEND_NEW = "May a member attend a select committee in New?";
const ATTEND_REPRESENTATIVES = "May a member attend a select committee in Representatives?";
const ATTEND_WHARE = "May a member attend a select committee in Whare?";
const SPEAK_AT = "May a member speak once to a question at committee?";
const SPEAK_WHERE = "May a member speak once to a question where committee?";
const SPEAK_OF = "May a member speak once to a question of committee?";
const SPEAK_WHERE_CLAUSE = "May a member speak once to a question where the committee sits?";
const REFER_OFFICER = "May a member refer the report of an Officer of Parliament?";
const DEBATE_MOTION_SELECT = "May a member debate the question on a motion in a select committee?";
const SELECT_ORDER = "May a member amend a select standing order in a select committee?";
const ATTEND_NEW_ZEALAND = "May a member attend a select committee in New Zealand?";
const WITNESS = "Can a member put questions to a witness at a select committee hearing?";
const SPEAK_SUBJECT_COMPOUND = "May a committee member speak once to a question?";
const SPEAK_SUBJECT_OF = "May a member of the committee speak once to a question?";
const PERSONAL = "May a member cast a personal vote in the House?";
const ARRANGE = "May a member arrange private and local orders of the day?";
const ARRANGE_IN = "May a member arrange private and local orders of the day in committee?";
const SUSPEND_WHOLE = "May the presiding officer suspend the proceedings in committee today?";
const SUSPEND_SELECT = "May the presiding officer suspend the proceedings in a select committee today?";
const BUSINESS = "May the chairperson suspend the proceedings of the Business Committee?";
const FINANCE = "May the chairperson suspend the proceedings of the committee of finance?";
const DEBATE_AREA = "May a member debate the question on a motion in area?";
const DEBATE_JOURNAL = "May a member debate the question on a motion in journal?";
const DEBATE_WRITING = "May a member debate the question on a motion in writing?";
const DEBATE_NOON = "May a member debate the question on a motion at noon?";
const DEBATE_AREA_OBJECT = "May a member debate the question in area on a motion?";
const DEBATE_AREA_SUBJECT = "May a member in area debate the question on a motion?";
const DEBATE_WHERE_JOURNAL = "May a member debate the question on a motion where the journal lies?";
const DEBATE_COURT = "May a member debate the question on a motion in the court?";
const DEBATE_TABLE = "May a member debate the question on a motion in the table?";
const PUT_WHERE = "May the Speaker put the question where no Minister appears?";
const SPEAK_WHERE_SPEAKER = "May a member speak once to a question where the Speaker sits in committee?";
const INTERVENE = "May a member intervene where a motion is an abuse in committee?";
const GALLERY_WHERE = "May a member debate the question on a motion where the member sits in the gallery?";
const SPEAK_COMMITTEE_WHERE_HOUSE = "May a member speak once in committee to a question where the House sits?";
const DEBATE_ACL = "May a member debate the question on a motion sitting in area?";
const DEBATE_XCOMP = "May a member debate the question on a motion to sit in area?";
const DEBATE_CCOMP = "May a member debate the question on a motion that one sit in area?";
const DEBATE_CONJ = "May a member debate the question on a motion and sit in area?";

function onNounSelect(tokens: Token[], hostLemma: string): Token[] {
  const kept = tokens.filter((item) => item.lemma !== "?");
  const host = [...kept].reverse().find((item) => item.lemma === hostLemma) ?? kept[0];
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  let i = Math.max(...kept.map((item) => item.i)) + 1;
  const prep = i;
  const committee = i + 3;
  const next = [
    token(i, "in", "in", "ADP", "IN", "prep", host.i),
    token(i + 1, "a", "a", "DET", "DT", "det", committee, "Definite=Ind|PronType=Art"),
    token(i + 2, "select", "select", "ADJ", "JJ", "amod", committee, "Degree=Pos"),
    token(committee, "committee", "committee", "NOUN", "NN", "pobj", prep, "Number=Sing"),
    token(committee + 1, "?", "?", "PUNCT", ".", "punct", root.i, "PunctType=Peri"),
  ];
  return [...kept, ...next];
}

function compoundOn(tokens: Token[], hostLemma: string, lemma: string): Token[] {
  const kept = tokens.filter((item) => item.lemma !== "?");
  const host = [...kept].reverse().find((item) => item.lemma === hostLemma) ?? kept[0];
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  const i = Math.max(...kept.map((item) => item.i)) + 1;
  return [
    ...kept,
    token(i, lemma, lemma, "NOUN", "NN", "compound", host.i, "Number=Sing"),
    token(i + 1, "?", "?", "PUNCT", ".", "punct", root.i, "PunctType=Peri"),
  ];
}

const attend = [
  token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
  token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
  token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
  token(3, "attend", "attend", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
  token(4, "a", "a", "DET", "DT", "det", 6, "Definite=Ind|PronType=Art"),
  token(5, "select", "select", "ADJ", "JJ", "amod", 6, "Degree=Pos"),
  token(6, "committee", "committee", "NOUN", "NN", "dobj", 3, "Number=Sing"),
];

const suspend = [
  token(0, "May", "may", "AUX", "MD", "aux", 4, "VerbForm=Fin"),
  token(1, "the", "the", "DET", "DT", "det", 3, "Definite=Def|PronType=Art"),
  token(2, "presiding", "preside", "VERB", "VBG", "amod", 3, "VerbForm=Part"),
  token(3, "officer", "officer", "NOUN", "NN", "nsubj", 4, "Number=Sing"),
  token(4, "suspend", "suspend", "VERB", "VB", "ROOT", 4, "VerbForm=Inf"),
  token(5, "the", "the", "DET", "DT", "det", 6, "Definite=Def|PronType=Art"),
  token(6, "proceedings", "proceeding", "NOUN", "NNS", "dobj", 4, "Number=Plur"),
];

function personalVote(): Token[] {
  return [
    token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
    token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
    token(3, "cast", "cast", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "a", "a", "DET", "DT", "det", 6, "Definite=Ind|PronType=Art"),
    token(5, "personal", "personal", "ADJ", "JJ", "amod", 6, "Degree=Pos"),
    token(6, "vote", "vote", "NOUN", "NN", "dobj", 3, "Number=Sing"),
    token(7, "in", "in", "ADP", "IN", "prep", 6),
    token(8, "the", "the", "DET", "DT", "det", 9, "Definite=Def|PronType=Art"),
    token(9, "House", "house", "PROPN", "NNP", "pobj", 7, "Number=Sing"),
    token(10, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ];
}

function orders(inCommittee: boolean): Token[] {
  const tokens = [
    token(0, "May", "may", "AUX", "MD", "aux", 1, "VerbForm=Fin"),
    token(1, "arrange", "arrange", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "private", "private", "ADJ", "JJ", "amod", 5, "Degree=Pos"),
    token(3, "and", "and", "CCONJ", "CC", "cc", 4),
    token(4, "local", "local", "ADJ", "JJ", "amod", 5, "Degree=Pos"),
    token(5, "orders", "order", "NOUN", "NNS", "dobj", 1, "Number=Plur"),
    token(6, "of", "of", "ADP", "IN", "prep", 5),
    token(7, "the", "the", "DET", "DT", "det", 8, "Definite=Def|PronType=Art"),
    token(8, "day", "day", "NOUN", "NN", "pobj", 6, "Number=Sing"),
  ];
  if (inCommittee) {
    tokens.push(token(9, "in", "in", "ADP", "IN", "prep", 5));
    tokens.push(token(10, "committee", "committee", "NOUN", "NN", "pobj", 9, "Number=Sing"));
    tokens.push(token(11, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"));
  } else {
    tokens.push(token(9, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"));
  }
  return tokens;
}

function whereClause(): Token[] {
  return [
    token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
    token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
    token(3, "speak", "speak", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "once", "once", "ADV", "RB", "advmod", 3, "NumType=Mult"),
    token(5, "to", "to", "ADP", "IN", "prep", 3),
    token(6, "a", "a", "DET", "DT", "det", 7, "Definite=Ind|PronType=Art"),
    token(7, "question", "question", "NOUN", "NN", "pobj", 5, "Number=Sing"),
    token(8, "where", "where", "ADV", "WRB", "advmod", 11),
    token(9, "the", "the", "DET", "DT", "det", 10, "Definite=Def|PronType=Art"),
    token(10, "committee", "committee", "NOUN", "NN", "nsubj", 11, "Number=Sing"),
    token(11, "sits", "sit", "VERB", "VBZ", "relcl", 7, "VerbForm=Fin"),
    token(12, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ];
}

function referOfficer(): Token[] {
  return [
    token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
    token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
    token(3, "refer", "refer", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "the", "the", "DET", "DT", "det", 5, "Definite=Def|PronType=Art"),
    token(5, "report", "report", "NOUN", "NN", "dobj", 3, "Number=Sing"),
    token(6, "of", "of", "ADP", "IN", "prep", 5),
    token(7, "an", "an", "DET", "DT", "det", 8, "Definite=Ind|PronType=Art"),
    token(8, "Officer", "officer", "NOUN", "NN", "pobj", 6, "Number=Sing"),
    token(9, "of", "of", "ADP", "IN", "prep", 8),
    token(10, "Parliament", "parliament", "PROPN", "NNP", "pobj", 9, "Number=Sing"),
    token(11, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ];
}

function motionSelect(): Token[] {
  return [
    token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
    token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
    token(3, "debate", "debate", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "the", "the", "DET", "DT", "det", 5, "Definite=Def|PronType=Art"),
    token(5, "question", "question", "NOUN", "NN", "dobj", 3, "Number=Sing"),
    token(6, "on", "on", "ADP", "IN", "prep", 5),
    token(7, "a", "a", "DET", "DT", "det", 8, "Definite=Ind|PronType=Art"),
    token(8, "motion", "motion", "NOUN", "NN", "pobj", 6, "Number=Sing"),
    token(9, "in", "in", "ADP", "IN", "prep", 8),
    token(10, "a", "a", "DET", "DT", "det", 12, "Definite=Ind|PronType=Art"),
    token(11, "select", "select", "ADJ", "JJ", "amod", 12, "Degree=Pos"),
    token(12, "committee", "committee", "NOUN", "NN", "pobj", 9, "Number=Sing"),
    token(13, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ];
}

function selectOrder(): Token[] {
  return [
    token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
    token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
    token(3, "amend", "amend", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "a", "a", "DET", "DT", "det", 7, "Definite=Ind|PronType=Art"),
    token(5, "select", "select", "ADJ", "JJ", "amod", 7, "Degree=Pos"),
    token(6, "standing", "standing", "ADJ", "JJ", "amod", 7, "Degree=Pos"),
    token(7, "order", "order", "NOUN", "NN", "dobj", 3, "Number=Sing"),
    token(8, "in", "in", "ADP", "IN", "prep", 7),
    token(9, "a", "a", "DET", "DT", "det", 11, "Definite=Ind|PronType=Art"),
    token(10, "select", "select", "ADJ", "JJ", "amod", 11, "Degree=Pos"),
    token(11, "committee", "committee", "NOUN", "NN", "pobj", 8, "Number=Sing"),
    token(12, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ];
}

function plainRelation(tokens: Token[], lemma: string, relation: string): Token[] {
  const kept = tokens.filter((item) => item.lemma !== "?");
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  const i = Math.max(...kept.map((item) => item.i)) + 1;
  return [
    ...kept,
    token(i, relation, relation, "ADP", "IN", "prep", root.i),
    token(i + 1, lemma, lemma, "NOUN", "NN", "pobj", i, "Number=Sing"),
    token(i + 2, "?", "?", "PUNCT", ".", "punct", root.i, "PunctType=Peri"),
  ];
}

function whereJournal(): Token[] {
  const kept = debate.filter((item) => item.lemma !== "?");
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  const i = Math.max(...kept.map((item) => item.i)) + 1;
  return [
    ...kept,
    token(i, "where", "where", "ADV", "WRB", "advmod", i + 3),
    token(i + 1, "the", "the", "DET", "DT", "det", i + 2, "Definite=Def|PronType=Art"),
    token(i + 2, "journal", "journal", "NOUN", "NN", "nsubj", i + 3, "Number=Sing"),
    token(i + 3, "lies", "lie", "VERB", "VBZ", "advcl", root.i, "VerbForm=Fin"),
    token(i + 4, "?", "?", "PUNCT", ".", "punct", root.i, "PunctType=Peri"),
  ];
}

function putWhere(): Token[] {
  return [
    token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
    token(1, "the", "the", "DET", "DT", "det", 2, "Definite=Def|PronType=Art"),
    token(2, "Speaker", "speaker", "PROPN", "NNP", "nsubj", 3, "Number=Sing"),
    token(3, "put", "put", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "the", "the", "DET", "DT", "det", 5, "Definite=Def|PronType=Art"),
    token(5, "question", "question", "NOUN", "NN", "dobj", 3, "Number=Sing"),
    token(6, "where", "where", "ADV", "WRB", "advmod", 9),
    token(7, "no", "no", "DET", "DT", "det", 8, "PronType=Neg"),
    token(8, "Minister", "minister", "PROPN", "NNP", "nsubj", 9, "Number=Sing"),
    token(9, "appears", "appear", "VERB", "VBZ", "advcl", 3, "VerbForm=Fin"),
    token(10, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ];
}

function whereSpeaker(): Token[] {
  return [
    token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
    token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
    token(3, "speak", "speak", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "once", "once", "ADV", "RB", "advmod", 3, "NumType=Mult"),
    token(5, "to", "to", "ADP", "IN", "prep", 3),
    token(6, "a", "a", "DET", "DT", "det", 7, "Definite=Ind|PronType=Art"),
    token(7, "question", "question", "NOUN", "NN", "pobj", 5, "Number=Sing"),
    token(8, "where", "where", "ADV", "WRB", "advmod", 11),
    token(9, "the", "the", "DET", "DT", "det", 10, "Definite=Def|PronType=Art"),
    token(10, "Speaker", "speaker", "PROPN", "NNP", "nsubj", 11, "Number=Sing"),
    token(11, "sits", "sit", "VERB", "VBZ", "advcl", 7, "VerbForm=Fin"),
    token(12, "in", "in", "ADP", "IN", "prep", 11),
    token(13, "committee", "committee", "NOUN", "NN", "pobj", 12, "Number=Sing"),
    token(14, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ];
}

function intervene(): Token[] {
  return [
    token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
    token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
    token(3, "intervene", "intervene", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "where", "where", "ADV", "WRB", "advmod", 7),
    token(5, "a", "a", "DET", "DT", "det", 6, "Definite=Ind|PronType=Art"),
    token(6, "motion", "motion", "NOUN", "NN", "nsubj", 7, "Number=Sing"),
    token(7, "is", "be", "AUX", "VBZ", "advcl", 3, "VerbForm=Fin"),
    token(8, "an", "an", "DET", "DT", "det", 9, "Definite=Ind|PronType=Art"),
    token(9, "abuse", "abuse", "NOUN", "NN", "attr", 7, "Number=Sing"),
    token(10, "in", "in", "ADP", "IN", "prep", 9),
    token(11, "committee", "committee", "NOUN", "NN", "pobj", 10, "Number=Sing"),
    token(12, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ];
}

function clauseArea(dep: string, host: number): Token[] {
  const kept = debate.filter((item) => item.lemma !== "?");
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  const i = Math.max(...kept.map((item) => item.i)) + 1;
  return [
    ...kept,
    token(i, "sitting", "sit", "VERB", "VBG", dep, host, "VerbForm=Part"),
    token(i + 1, "in", "in", "ADP", "IN", "prep", i),
    token(i + 2, "area", "area", "NOUN", "NN", "pobj", i + 1, "Number=Sing"),
    token(i + 3, "?", "?", "PUNCT", ".", "punct", root.i, "PunctType=Peri"),
  ];
}

function galleryWhere(): Token[] {
  const kept = debate.filter((item) => item.lemma !== "?");
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  const i = Math.max(...kept.map((item) => item.i)) + 1;
  return [
    ...kept,
    token(i, "where", "where", "ADV", "WRB", "advmod", i + 3),
    token(i + 1, "the", "the", "DET", "DT", "det", i + 2, "Definite=Def|PronType=Art"),
    token(i + 2, "member", "member", "NOUN", "NN", "nsubj", i + 3, "Number=Sing"),
    token(i + 3, "sits", "sit", "VERB", "VBZ", "advcl", root.i, "VerbForm=Fin"),
    token(i + 4, "in", "in", "ADP", "IN", "prep", i + 3),
    token(i + 5, "the", "the", "DET", "DT", "det", i + 6, "Definite=Def|PronType=Art"),
    token(i + 6, "gallery", "gallery", "NOUN", "NN", "pobj", i + 4, "Number=Sing"),
    token(i + 7, "?", "?", "PUNCT", ".", "punct", root.i, "PunctType=Peri"),
  ];
}

function committeeWhereHouse(): Token[] {
  return [
    token(0, "May", "may", "AUX", "MD", "aux", 3, "VerbForm=Fin"),
    token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
    token(3, "speak", "speak", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "once", "once", "ADV", "RB", "advmod", 3, "NumType=Mult"),
    token(5, "in", "in", "ADP", "IN", "prep", 3),
    token(6, "committee", "committee", "NOUN", "NN", "pobj", 5, "Number=Sing"),
    token(7, "to", "to", "ADP", "IN", "prep", 3),
    token(8, "a", "a", "DET", "DT", "det", 9, "Definite=Ind|PronType=Art"),
    token(9, "question", "question", "NOUN", "NN", "pobj", 7, "Number=Sing"),
    token(10, "where", "where", "ADV", "WRB", "advmod", 13),
    token(11, "the", "the", "DET", "DT", "det", 12, "Definite=Def|PronType=Art"),
    token(12, "House", "house", "PROPN", "NNP", "nsubj", 13, "Number=Sing"),
    token(13, "sits", "sit", "VERB", "VBZ", "advcl", 3, "VerbForm=Fin"),
    token(14, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ];
}

function newZealand(base: Token[]): Token[] {
  const kept = base.filter((item) => item.lemma !== "?");
  const root = kept.find((item) => item.dep === "ROOT") ?? kept[0];
  const prep = Math.max(...kept.map((item) => item.i)) + 1;
  return [
    ...kept,
    token(prep, "in", "in", "ADP", "IN", "prep", root.i),
    token(prep + 1, "New", "new", "PROPN", "NNP", "compound", prep + 2, "Number=Sing"),
    token(prep + 2, "Zealand", "zealand", "PROPN", "NNP", "pobj", prep, "Number=Sing"),
    token(prep + 3, "?", "?", "PUNCT", ".", "punct", root.i, "PunctType=Peri"),
  ];
}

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
  { question: DEBATE_GALLERY, tokens: withPlace(debate, "gallery", "gallery", "NOUN") },
  { question: DEBATE_SELECT, tokens: onNounSelect(debate, "question") },
  { question: SPEAK_COMPOUND, tokens: compoundOn(speak, "question", "committee") },
  { question: SPEAK_SUBJECT_HOUSE, tokens: onNoun(speak, "member", "House", "house", "PROPN") },
  { question: SPEAK_SUBJECT_COMMITTEE, tokens: onNoun(speak, "member", "committee", "committee", "NOUN") },
  { question: SPEAK_PARLIAMENT, tokens: withPlace(speak, "Parliament", "Parliament", "PROPN") },
  { question: ATTEND, tokens: [...attend, token(7, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri")] },
  { question: ATTEND_NEXT, tokens: withPlace(attend, "next", "next", "NOUN") },
  { question: ATTEND_PARLIAMENT, tokens: withPlace(attend, "Parliament", "Parliament", "PROPN") },
  { question: ATTEND_AOTEAROA, tokens: withPlace(attend, "Aotearoa", "Aotearoa", "PROPN") },
  { question: ATTEND_ZEALAND, tokens: withPlace(attend, "Zealand", "Zealand", "PROPN") },
  { question: ATTEND_NEW, tokens: withPlace(attend, "New", "New", "PROPN") },
  { question: ATTEND_REPRESENTATIVES, tokens: withPlace(attend, "Representatives", "representatives", "PROPN") },
  { question: ATTEND_WHARE, tokens: withPlace(attend, "Whare", "whare", "PROPN") },
  { question: SPEAK_AT, tokens: onNoun(speak, "question", "committee", "committee", "NOUN", "at") },
  { question: SPEAK_WHERE, tokens: onNoun(speak, "question", "committee", "committee", "NOUN", "where") },
  { question: SPEAK_OF, tokens: onNoun(speak, "question", "committee", "committee", "NOUN", "of") },
  { question: SPEAK_SUBJECT_COMPOUND, tokens: compoundOn(speak, "member", "committee") },
  { question: SPEAK_SUBJECT_OF, tokens: onNoun(speak, "member", "committee", "committee", "NOUN", "of") },
  { question: PERSONAL, tokens: personalVote() },
  { question: ARRANGE, tokens: orders(false) },
  { question: ARRANGE_IN, tokens: orders(true) },
  { question: SPEAK_WHERE_CLAUSE, tokens: whereClause() },
  { question: REFER_OFFICER, tokens: referOfficer() },
  { question: DEBATE_MOTION_SELECT, tokens: motionSelect() },
  { question: SELECT_ORDER, tokens: selectOrder() },
  { question: ATTEND_NEW_ZEALAND, tokens: newZealand(attend) },
  { question: SUSPEND_WHOLE, tokens: onNoun(suspend, "proceeding", "committee", "committee", "NOUN") },
  { question: SUSPEND_SELECT, tokens: onNounSelect(suspend, "proceeding") },
  { question: DEBATE_AREA, tokens: plainIn(debate, "area") },
  { question: DEBATE_JOURNAL, tokens: plainIn(debate, "journal") },
  { question: DEBATE_WRITING, tokens: plainIn(debate, "writing") },
  { question: DEBATE_NOON, tokens: plainRelation(debate, "noon", "at") },
  { question: DEBATE_AREA_OBJECT, tokens: onNoun(debate, "question", "area", "area", "NOUN") },
  { question: DEBATE_AREA_SUBJECT, tokens: onNoun(debate, "member", "area", "area", "NOUN") },
  { question: DEBATE_WHERE_JOURNAL, tokens: whereJournal() },
  { question: DEBATE_COURT, tokens: withPlace(debate, "court", "court", "NOUN") },
  { question: DEBATE_TABLE, tokens: withPlace(debate, "table", "table", "NOUN") },
  { question: PUT_WHERE, tokens: putWhere() },
  { question: SPEAK_WHERE_SPEAKER, tokens: whereSpeaker() },
  { question: INTERVENE, tokens: intervene() },
  { question: GALLERY_WHERE, tokens: galleryWhere() },
  { question: SPEAK_COMMITTEE_WHERE_HOUSE, tokens: committeeWhereHouse() },
  { question: DEBATE_ACL, tokens: clauseArea("acl", 8) },
  { question: DEBATE_XCOMP, tokens: clauseArea("xcomp", 3) },
  { question: DEBATE_CCOMP, tokens: clauseArea("ccomp", 3) },
  { question: DEBATE_CONJ, tokens: clauseArea("conj", 3) },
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
      if (mode === undefined) {
        if (parser === undefined) delete process.env[PARSER_ENV];
        else process.env[PARSER_ENV] = parser;
      } else process.env[PARSER_ENV] = mode;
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
      assert.deepEqual(read(DEBATE_GALLERY), plain, mode ?? "parser");
      assert.deepEqual(read(DEBATE_SELECT), plain, mode ?? "parser");
      assert.deepEqual(read(SPEAK_COMPOUND), spoken, mode ?? "parser");
      assert.deepEqual(read(SPEAK_SUBJECT_HOUSE), spoken, mode ?? "parser");
      const subjectCommittee = read(SPEAK_SUBJECT_COMMITTEE);
      assert.deepEqual(subjectCommittee.acts, ["pa-05"], mode ?? "parser");
      assert.deepEqual(subjectCommittee.units, [], mode ?? "parser");
      assert.deepEqual(read(SPEAK_PARLIAMENT), spoken, mode ?? "parser");
      const attended = read(ATTEND);
      assert.deepEqual(attended.acts, ["pa-443"], mode ?? "parser");
      assert.ok(attended.units.includes("SO 214"), mode ?? "parser");
      assert.deepEqual(read(ATTEND_NEXT), attended, mode ?? "parser");
      assert.equal(read(ATTEND_PARLIAMENT).units.includes("SO 214"), false, mode ?? "parser");
      assert.equal(read(ATTEND_AOTEAROA).units.includes("SO 214"), false, mode ?? "parser");
      for (const question of [ATTEND_ZEALAND, ATTEND_NEW, ATTEND_REPRESENTATIVES, ATTEND_WHARE]) {
        const fragment = read(question);
        assert.deepEqual(fragment.acts, ["pa-443"], mode ?? "parser");
        assert.equal(fragment.units.includes("SO 214"), false, mode ?? "parser");
      }
      assert.deepEqual(read(SPEAK_AT).units, [], mode ?? "parser");
      assert.deepEqual(read(SPEAK_WHERE).units, [], mode ?? "parser");
      assert.deepEqual(read(SPEAK_OF), spoken, mode ?? "parser");
      assert.deepEqual(read(SPEAK_SUBJECT_COMPOUND), spoken, mode ?? "parser");
      assert.deepEqual(read(SPEAK_SUBJECT_OF), spoken, mode ?? "parser");
      assert.equal(read(PERSONAL).units.includes("SO 148"), false, mode ?? "parser");
      const arranged = read(ARRANGE);
      assert.ok(arranged.units.includes("SO 70"), mode ?? "parser");
      assert.deepEqual(read(ARRANGE_IN), arranged, mode ?? "parser");
      assert.deepEqual(read(SPEAK_WHERE_CLAUSE).units, [], mode ?? "parser");
      assert.ok(read(REFER_OFFICER).units.includes("SO 404"), mode ?? "parser");
      assert.deepEqual(read(DEBATE_MOTION_SELECT), plain, mode ?? "parser");
      assert.equal(read(SELECT_ORDER).units.includes("SO 6"), false, mode ?? "parser");
      assert.equal(read(ATTEND_NEW_ZEALAND).units.includes("SO 214"), false, mode ?? "parser");
      assert.equal(read(WITNESS).units.includes("185/2"), false, mode ?? "parser");
      const whole = read(SUSPEND_WHOLE);
      assert.deepEqual(whole.acts, ["pa-705"], mode ?? "parser");
      assert.ok(whole.units.includes("SO 178"), mode ?? "parser");
      assert.equal(read(SUSPEND_SELECT).units.includes("SO 178"), false, mode ?? "parser");
      assert.deepEqual(read(BUSINESS), { acts: [], units: [] }, mode ?? "parser");
      assert.deepEqual(read(FINANCE), { acts: [], units: [] }, mode ?? "parser");
      for (const question of [DEBATE_AREA, DEBATE_JOURNAL, DEBATE_WRITING, DEBATE_NOON, DEBATE_AREA_OBJECT, DEBATE_AREA_SUBJECT, DEBATE_WHERE_JOURNAL]) {
        const limited = read(question);
        assert.deepEqual(limited.acts, ["pa-125"], mode ?? "parser");
        assert.deepEqual(limited.units, [], mode ?? "parser");
      }
      assert.deepEqual(read(DEBATE_COURT), plain, mode ?? "parser");
      assert.deepEqual(read(DEBATE_TABLE), plain, mode ?? "parser");
      const putWhereActs = read(PUT_WHERE);
      assert.deepEqual(putWhereActs.acts, ["pa-18"], mode ?? "parser");
      assert.equal(putWhereActs.units.includes("SO 388"), false, mode ?? "parser");
      const speakerWhere = read(SPEAK_WHERE_SPEAKER);
      assert.deepEqual(speakerWhere.acts, ["pa-05"], mode ?? "parser");
      assert.deepEqual(speakerWhere.units, [], mode ?? "parser");
      assert.deepEqual(read(INTERVENE).acts, ["pa-239"], mode ?? "parser");
      assert.deepEqual(read(GALLERY_WHERE), plain, mode ?? "parser");
      assert.deepEqual(read(SPEAK_COMMITTEE_WHERE_HOUSE).units, [], mode ?? "parser");
      for (const question of [DEBATE_ACL, DEBATE_XCOMP, DEBATE_CCOMP, DEBATE_CONJ]) {
        const limited = read(question);
        assert.deepEqual(limited.acts, ["pa-125"], mode ?? "parser");
        assert.deepEqual(limited.units, [], mode ?? "parser");
      }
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
