// Synthetic questions only. A committed tree is not added here.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { structuredAskedActs, structuredGoverning } from "../lib/ai/structured-authority";

const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";
const committed = "May a member accept a closure motion?";
const adjournActive = "May a member adjourn the sitting?";
const adjournedBy = "May the sitting be adjourned by a member?";
const moved = "Can a closure motion be moved?";
const permitted = "Is a member permitted to accept a closure motion?";
const allowed = "Is a member allowed to accept a closure motion?";
const able = "Is a member able to accept a closure motion?";
const absent = "May a zebra adjourn the sitting tomorrow?";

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

const closureMoved: Token[] = [
  { i: 0, text: "Can", lemma: "can", pos: "AUX", tag: "MD", dep: "aux", head: 5, morph: "VerbForm=Fin" },
  { i: 1, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 3, morph: "Definite=Ind|PronType=Art" },
  { i: 2, text: "closure", lemma: "closure", pos: "ADJ", tag: "JJ", dep: "amod", head: 3, morph: "Degree=Pos" },
  { i: 3, text: "motion", lemma: "motion", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 5, morph: "Number=Sing" },
  { i: 4, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 5, morph: "VerbForm=Inf" },
  { i: 5, text: "moved", lemma: "move", pos: "VERB", tag: "VBN", dep: "ROOT", head: 5, morph: "Aspect=Perf|Tense=Past|VerbForm=Part" },
  { i: 6, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 5, morph: "PunctType=Peri" },
];

function permission(wrapper: string, lemma: string, pos: string, tag: string, dep: string): Token[] {
  return [
    { i: 0, text: "Is", lemma: "be", pos: "AUX", tag: "VBZ", dep: "ROOT", head: 0, morph: "Mood=Ind|Number=Sing|Person=3|Tense=Pres|VerbForm=Fin" },
    { i: 1, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Ind|PronType=Art" },
    { i: 2, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "nsubj", head: 0, morph: "Number=Sing" },
    { i: 3, text: wrapper, lemma, pos, tag, dep, head: 2, morph: pos === "ADJ" ? "Degree=Pos" : "Aspect=Perf|Tense=Past|VerbForm=Part" },
    { i: 4, text: "to", lemma: "to", pos: "PART", tag: "TO", dep: "aux", head: 5, morph: "" },
    { i: 5, text: "accept", lemma: "accept", pos: "VERB", tag: "VB", dep: "xcomp", head: 3, morph: "VerbForm=Inf" },
    { i: 6, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 8, morph: "Definite=Ind|PronType=Art" },
    { i: 7, text: "closure", lemma: "closure", pos: "ADJ", tag: "JJ", dep: "compound", head: 8, morph: "Degree=Pos" },
    { i: 8, text: "motion", lemma: "motion", pos: "NOUN", tag: "NN", dep: "dobj", head: 5, morph: "Number=Sing" },
    { i: 9, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 0, morph: "PunctType=Peri" },
  ];
}

function recovery(question: string): { acts: string[]; units: string[] } {
  return { acts: structuredAskedActs(question), units: structuredGoverning(question) };
}

test("role normalization is read from an extra tree and does not need the parser", () => {
  const recoveryEnv = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  const parser = process.env[PARSER_ENV];
  const extra = process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
  try {
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    const prepBy = adjournedByMember.map((token) => token.dep === "agent" ? { ...token, dep: "prep" } : token);
    const unknownAgent = adjournedByMember.map((token) => token.lemma === "member" ? { ...token, text: "proxy", lemma: "proxy" } : token);
    const prefixAgent = adjournedByMember.map((token) => token.lemma === "member" ? { ...token, text: "membez", lemma: "membez" } : token);
    const counsel = adjournedByMember.map((token) => token.lemma === "member" ? { ...token, text: "counsel", lemma: "counsel" } : token);
    const attorney: Token[] = [
      { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 4, morph: "VerbForm=Fin" },
      { i: 1, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Def|PronType=Art" },
      { i: 2, text: "sitting", lemma: "sitting", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 4, morph: "Number=Sing" },
      { i: 3, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 4, morph: "VerbForm=Inf" },
      { i: 4, text: "adjourned", lemma: "adjourn", pos: "VERB", tag: "VBN", dep: "ROOT", head: 4, morph: "Aspect=Perf|Tense=Past|VerbForm=Part" },
      { i: 5, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 4, morph: "" },
      { i: 6, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 9, morph: "Definite=Def|PronType=Art" },
      { i: 7, text: "Attorney", lemma: "Attorney", pos: "PROPN", tag: "NNP", dep: "compound", head: 9, morph: "Number=Sing" },
      { i: 8, text: "-", lemma: "-", pos: "PUNCT", tag: "HYPH", dep: "punct", head: 9, morph: "" },
      { i: 9, text: "General", lemma: "General", pos: "PROPN", tag: "NNP", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 10, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const bare = (lemma: string) => adjournedByMember.map((token) => token.lemma === "member" ? { ...token, text: lemma, lemma } : token);
    const callGiven: Token[] = [
      { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 4, morph: "VerbForm=Fin" },
      { i: 1, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Def|PronType=Art" },
      { i: 2, text: "call", lemma: "call", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 4, morph: "Number=Sing" },
      { i: 3, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 4, morph: "VerbForm=Inf" },
      { i: 4, text: "given", lemma: "give", pos: "VERB", tag: "VBN", dep: "ROOT", head: 4, morph: "Aspect=Perf|Tense=Past|VerbForm=Part" },
      { i: 5, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 4, morph: "" },
      { i: 6, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 7, morph: "Definite=Ind|PronType=Art" },
      { i: 7, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 8, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const nested: Token[] = [
      { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 4, morph: "VerbForm=Fin" },
      { i: 1, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Ind|PronType=Art" },
      { i: 2, text: "statement", lemma: "statement", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 4, morph: "Number=Sing" },
      { i: 3, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 4, morph: "VerbForm=Inf" },
      { i: 4, text: "authenticated", lemma: "authenticate", pos: "VERB", tag: "VBN", dep: "ROOT", head: 4, morph: "Aspect=Perf|Tense=Past|VerbForm=Part" },
      { i: 5, text: "in", lemma: "in", pos: "ADP", tag: "IN", dep: "prep", head: 4, morph: "" },
      { i: 6, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 7, morph: "Definite=Ind|PronType=Art" },
      { i: 7, text: "question", lemma: "question", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 8, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 7, morph: "" },
      { i: 9, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 10, morph: "Definite=Ind|PronType=Art" },
      { i: 10, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 8, morph: "Number=Sing" },
      { i: 11, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const afterMotion: Token[] = [
      { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 4, morph: "VerbForm=Fin" },
      { i: 1, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Def|PronType=Art" },
      { i: 2, text: "sitting", lemma: "sitting", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 4, morph: "Number=Sing" },
      { i: 3, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 4, morph: "VerbForm=Inf" },
      { i: 4, text: "adjourned", lemma: "adjourn", pos: "VERB", tag: "VBN", dep: "ROOT", head: 4, morph: "Aspect=Perf|Tense=Past|VerbForm=Part" },
      { i: 5, text: "after", lemma: "after", pos: "SCONJ", tag: "IN", dep: "mark", head: 8, morph: "" },
      { i: 6, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 7, morph: "Definite=Ind|PronType=Art" },
      { i: 7, text: "motion", lemma: "motion", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 8, morph: "Number=Sing" },
      { i: 8, text: "is", lemma: "be", pos: "AUX", tag: "VBZ", dep: "auxpass", head: 8, morph: "VerbForm=Fin" },
      { i: 9, text: "moved", lemma: "move", pos: "VERB", tag: "VBN", dep: "advcl", head: 4, morph: "Aspect=Perf|Tense=Past|VerbForm=Part" },
      { i: 10, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 9, morph: "" },
      { i: 11, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 12, morph: "Definite=Ind|PronType=Art" },
      { i: 12, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 10, morph: "Number=Sing" },
      { i: 13, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const agencies: Token[] = [
      ...adjournedByMember.slice(0, 6),
      { i: 6, text: "Agencies", lemma: "agencies", pos: "PROPN", tag: "NNPS", dep: "pobj", head: 5, morph: "Number=Plur" },
      { i: 7, text: "and", lemma: "and", pos: "CCONJ", tag: "CC", dep: "cc", head: 8, morph: "" },
      { i: 8, text: "Officers", lemma: "officers", pos: "PROPN", tag: "NNPS", dep: "conj", head: 6, morph: "Number=Plur" },
      { i: 9, text: "of", lemma: "of", pos: "ADP", tag: "IN", dep: "prep", head: 6, morph: "" },
      { i: 10, text: "Parliament", lemma: "parliament", pos: "PROPN", tag: "NNP", dep: "compound", head: 11, morph: "Number=Sing" },
      { i: 11, text: "Committee", lemma: "committee", pos: "PROPN", tag: "NNP", dep: "pobj", head: 9, morph: "Number=Sing" },
      { i: 12, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const controller: Token[] = [
      ...adjournedByMember.slice(0, 6),
      { i: 6, text: "Controller", lemma: "controller", pos: "PROPN", tag: "NNP", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 7, text: "and", lemma: "and", pos: "CCONJ", tag: "CC", dep: "cc", head: 9, morph: "" },
      { i: 8, text: "Auditor", lemma: "auditor", pos: "PROPN", tag: "NNP", dep: "compound", head: 9, morph: "Number=Sing" },
      { i: 9, text: "General", lemma: "general", pos: "PROPN", tag: "NNP", dep: "conj", head: 6, morph: "Number=Sing" },
      { i: 10, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const generalHead: Token[] = [
      ...adjournedByMember.slice(0, 6),
      { i: 6, text: "Controller", lemma: "controller", pos: "PROPN", tag: "NNP", dep: "conj", head: 8, morph: "Number=Sing" },
      { i: 7, text: "Auditor", lemma: "auditor", pos: "PROPN", tag: "NNP", dep: "compound", head: 8, morph: "Number=Sing" },
      { i: 8, text: "General", lemma: "general", pos: "PROPN", tag: "NNP", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 9, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const reversed: Token[] = [
      ...adjournedByMember.slice(0, 6),
      { i: 6, text: "general", lemma: "general", pos: "ADJ", tag: "JJ", dep: "amod", head: 7, morph: "Degree=Pos" },
      { i: 7, text: "attorney", lemma: "attorney", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 8, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const pluralOffice = adjournedByMember.map((token) => token.lemma === "member" ? { ...token, text: "Attorneys-General", lemma: "attorneys-general" } : token);
    const paper = [
      ...adjournedByMember.slice(0, 6),
      { i: 6, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 8, morph: "Definite=Def|PronType=Art" },
      { i: 7, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "poss", head: 8, morph: "Number=Sing" },
      { i: 8, text: "paper", lemma: "paper", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 9, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const friday: Token[] = [
      ...adjournedByMember.slice(0, 5),
      { i: 5, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "prep", head: 4, morph: "" },
      { i: 6, text: "Friday", lemma: "friday", pos: "PROPN", tag: "NNP", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 7, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 4, morph: "" },
      { i: 8, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 9, morph: "Definite=Ind|PronType=Art" },
      { i: 9, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 7, morph: "Number=Sing" },
      { i: 10, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const asked: Token[] = [
      { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 4, morph: "VerbForm=Fin" },
      { i: 1, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Ind|PronType=Art" },
      { i: 2, text: "question", lemma: "question", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 4, morph: "Number=Sing" },
      { i: 3, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 4, morph: "VerbForm=Inf" },
      { i: 4, text: "asked", lemma: "ask", pos: "VERB", tag: "VBN", dep: "ROOT", head: 4, morph: "Aspect=Perf|Tense=Past|VerbForm=Part" },
      { i: 5, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 4, morph: "" },
      { i: 6, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 7, morph: "Definite=Ind|PronType=Art" },
      { i: 7, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 8, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const annual: Token[] = [
      { i: 0, text: "Must", lemma: "must", pos: "AUX", tag: "MD", dep: "aux", head: 3, morph: "VerbForm=Fin" },
      { i: 1, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Ind|PronType=Art" },
      { i: 2, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "nsubj", head: 3, morph: "Number=Sing" },
      { i: 3, text: "make", lemma: "make", pos: "VERB", tag: "VB", dep: "ROOT", head: 3, morph: "VerbForm=Inf" },
      { i: 4, text: "an", lemma: "an", pos: "DET", tag: "DT", dep: "det", head: 6, morph: "Definite=Ind|PronType=Art" },
      { i: 5, text: "annual", lemma: "annual", pos: "ADJ", tag: "JJ", dep: "amod", head: 6, morph: "Degree=Pos" },
      { i: 6, text: "return", lemma: "return", pos: "NOUN", tag: "NN", dep: "dobj", head: 3, morph: "Number=Sing" },
      { i: 7, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 3, morph: "PunctType=Peri" },
    ];
    const ordered: Token[] = [
      { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 4, morph: "VerbForm=Fin" },
      { i: 1, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Ind|PronType=Art" },
      { i: 2, text: "bill", lemma: "bill", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 4, morph: "Number=Sing" },
      { i: 3, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 4, morph: "VerbForm=Inf" },
      { i: 4, text: "ordered", lemma: "order", pos: "VERB", tag: "VBN", dep: "ROOT", head: 4, morph: "Aspect=Perf|Tense=Past|VerbForm=Part" },
      { i: 5, text: "to", lemma: "to", pos: "PART", tag: "TO", dep: "aux", head: 7, morph: "" },
      { i: 6, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 7, morph: "VerbForm=Inf" },
      { i: 7, text: "read", lemma: "read", pos: "VERB", tag: "VB", dep: "xcomp", head: 4, morph: "VerbForm=Inf" },
      { i: 8, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 7, morph: "" },
      { i: 9, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 10, morph: "Definite=Ind|PronType=Art" },
      { i: 10, text: "proxy", lemma: "proxy", pos: "NOUN", tag: "NN", dep: "pobj", head: 8, morph: "Number=Sing" },
      { i: 11, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const inQuestion: Token[] = [
      ...adjournedByMember.slice(0, 5),
      { i: 5, text: "in", lemma: "in", pos: "ADP", tag: "IN", dep: "prep", head: 4, morph: "" },
      { i: 6, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 7, morph: "Definite=Ind|PronType=Art" },
      { i: 7, text: "question", lemma: "question", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 8, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 7, morph: "" },
      { i: 9, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 10, morph: "Definite=Ind|PronType=Art" },
      { i: 10, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 8, morph: "Number=Sing" },
      { i: 11, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const afterMotionBy: Token[] = [
      ...adjournedByMember.slice(0, 5),
      { i: 5, text: "after", lemma: "after", pos: "ADP", tag: "IN", dep: "prep", head: 4, morph: "" },
      { i: 6, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 7, morph: "Definite=Ind|PronType=Art" },
      { i: 7, text: "motion", lemma: "motion", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 8, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 7, morph: "" },
      { i: 9, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 10, morph: "Definite=Ind|PronType=Art" },
      { i: 10, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 8, morph: "Number=Sing" },
      { i: 11, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const forAmendments: Token[] = [
      ...adjournedByMember.slice(0, 5),
      { i: 5, text: "for", lemma: "for", pos: "ADP", tag: "IN", dep: "prep", head: 4, morph: "" },
      { i: 6, text: "amendments", lemma: "amendment", pos: "NOUN", tag: "NNS", dep: "pobj", head: 5, morph: "Number=Plur" },
      { i: 7, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 6, morph: "" },
      { i: 8, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 9, morph: "Definite=Ind|PronType=Art" },
      { i: 9, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 7, morph: "Number=Sing" },
      { i: 10, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const byLeave: Token[] = [
      ...adjournedByMember.slice(0, 5),
      { i: 5, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "prep", head: 4, morph: "" },
      { i: 6, text: "leave", lemma: "leave", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 7, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 6, morph: "" },
      { i: 8, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 9, morph: "Definite=Def|PronType=Art" },
      { i: 9, text: "Speaker", lemma: "speaker", pos: "PROPN", tag: "NNP", dep: "pobj", head: 7, morph: "Number=Sing" },
      { i: 10, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const attorneyPaper: Token[] = [
      ...adjournedByMember.slice(0, 6),
      { i: 6, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 9, morph: "Definite=Def|PronType=Art" },
      { i: 7, text: "Attorney", lemma: "attorney", pos: "PROPN", tag: "NNP", dep: "compound", head: 8, morph: "Number=Sing" },
      { i: 8, text: "General", lemma: "general", pos: "PROPN", tag: "NNP", dep: "poss", head: 9, morph: "Number=Sing" },
      { i: 9, text: "paper", lemma: "paper", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 10, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const attorneyAnd: Token[] = [
      ...adjournedByMember.slice(0, 6),
      { i: 6, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 7, morph: "Definite=Def|PronType=Art" },
      { i: 7, text: "attorney", lemma: "attorney", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 8, text: "and", lemma: "and", pos: "CCONJ", tag: "CC", dep: "cc", head: 10, morph: "" },
      { i: 9, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 10, morph: "Definite=Def|PronType=Art" },
      { i: 10, text: "general", lemma: "general", pos: "NOUN", tag: "NN", dep: "conj", head: 7, morph: "Number=Sing" },
      { i: 11, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const rootBy: Token[] = [
      { i: 0, text: "Is", lemma: "be", pos: "AUX", tag: "VBZ", dep: "ROOT", head: 0, morph: "Mood=Ind|Number=Sing|Person=3|Tense=Pres|VerbForm=Fin" },
      { i: 1, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Def|PronType=Art" },
      { i: 2, text: "sitting", lemma: "sitting", pos: "NOUN", tag: "NN", dep: "nsubj", head: 0, morph: "Number=Sing" },
      { i: 3, text: "to", lemma: "to", pos: "PART", tag: "TO", dep: "aux", head: 5, morph: "" },
      { i: 4, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 5, morph: "VerbForm=Inf" },
      { i: 5, text: "adjourned", lemma: "adjourn", pos: "VERB", tag: "VBN", dep: "xcomp", head: 0, morph: "Aspect=Perf|Tense=Past|VerbForm=Part" },
      { i: 6, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 0, morph: "" },
      { i: 7, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 8, morph: "Definite=Ind|PronType=Art" },
      { i: 8, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 6, morph: "Number=Sing" },
      { i: 9, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 0, morph: "PunctType=Peri" },
    ];
    const activeNested: Token[] = [
      { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 2, morph: "VerbForm=Fin" },
      { i: 1, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Ind|PronType=Art" },
      { i: 2, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "nsubj", head: 3, morph: "Number=Sing" },
      { i: 3, text: "authenticate", lemma: "authenticate", pos: "VERB", tag: "VB", dep: "ROOT", head: 3, morph: "VerbForm=Inf" },
      { i: 4, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 5, morph: "Definite=Ind|PronType=Art" },
      { i: 5, text: "statement", lemma: "statement", pos: "NOUN", tag: "NN", dep: "dobj", head: 3, morph: "Number=Sing" },
      { i: 6, text: "in", lemma: "in", pos: "ADP", tag: "IN", dep: "prep", head: 3, morph: "" },
      { i: 7, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 8, morph: "Definite=Ind|PronType=Art" },
      { i: 8, text: "question", lemma: "question", pos: "NOUN", tag: "NN", dep: "pobj", head: 6, morph: "Number=Sing" },
      { i: 9, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 3, morph: "PunctType=Peri" },
    ];
    const laterBy = (surface: string, lemma: string): Token[] => [
      ...adjournedByMember.slice(0, 5),
      { i: 5, text: surface, lemma, pos: "ADP", tag: "IN", dep: "prep", head: 4, morph: "" },
      { i: 6, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 7, morph: "Definite=Ind|PronType=Art" },
      { i: 7, text: "request", lemma: "request", pos: "NOUN", tag: "NN", dep: "pobj", head: 5, morph: "Number=Sing" },
      { i: 8, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 7, morph: "" },
      { i: 9, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 10, morph: "Definite=Ind|PronType=Art" },
      { i: 10, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 8, morph: "Number=Sing" },
      { i: 11, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const whenNested: Token[] = [
      { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 3, morph: "VerbForm=Fin" },
      { i: 1, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Ind|PronType=Art" },
      { i: 2, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "nsubj", head: 3, morph: "Number=Sing" },
      { i: 3, text: "speak", lemma: "speak", pos: "VERB", tag: "VB", dep: "ROOT", head: 3, morph: "VerbForm=Inf" },
      { i: 4, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 3, morph: "" },
      { i: 5, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 6, morph: "Definite=Def|PronType=Art" },
      { i: 6, text: "Speaker", lemma: "speaker", pos: "PROPN", tag: "NNP", dep: "pobj", head: 4, morph: "Number=Sing" },
      { i: 7, text: "when", lemma: "when", pos: "SCONJ", tag: "WRB", dep: "mark", head: 11, morph: "" },
      { i: 8, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 9, morph: "Definite=Def|PronType=Art" },
      { i: 9, text: "sitting", lemma: "sitting", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 11, morph: "Number=Sing" },
      { i: 10, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 11, morph: "VerbForm=Inf" },
      { i: 11, text: "adjourned", lemma: "adjourn", pos: "VERB", tag: "VBN", dep: "advcl", head: 3, morph: "VerbForm=Part" },
      { i: 12, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 3, morph: "PunctType=Peri" },
    ];
    const recordedPresent: Token[] = [
      { i: 0, text: "May", lemma: "may", pos: "AUX", tag: "MD", dep: "aux", head: 4, morph: "VerbForm=Fin" },
      { i: 1, text: "the", lemma: "the", pos: "DET", tag: "DT", dep: "det", head: 2, morph: "Definite=Def|PronType=Art" },
      { i: 2, text: "roll", lemma: "roll", pos: "NOUN", tag: "NN", dep: "nsubjpass", head: 4, morph: "Number=Sing" },
      { i: 3, text: "be", lemma: "be", pos: "AUX", tag: "VB", dep: "auxpass", head: 4, morph: "VerbForm=Inf" },
      { i: 4, text: "recorded", lemma: "record", pos: "VERB", tag: "VBN", dep: "ROOT", head: 4, morph: "VerbForm=Part" },
      { i: 5, text: "present", lemma: "present", pos: "ADJ", tag: "JJ", dep: "oprd", head: 4, morph: "Degree=Pos" },
      { i: 6, text: "by", lemma: "by", pos: "ADP", tag: "IN", dep: "agent", head: 4, morph: "" },
      { i: 7, text: "a", lemma: "a", pos: "DET", tag: "DT", dep: "det", head: 8, morph: "Definite=Ind|PronType=Art" },
      { i: 8, text: "member", lemma: "member", pos: "NOUN", tag: "NN", dep: "pobj", head: 6, morph: "Number=Sing" },
      { i: 9, text: "?", lemma: "?", pos: "PUNCT", tag: ".", dep: "punct", head: 4, morph: "PunctType=Peri" },
    ];
    const dir = mkdtempSync(join(tmpdir(), "role-extra-"));
    const path = join(dir, "extra.json");
    writeFileSync(path, JSON.stringify({
      questions: [
        { question: adjournActive, tokens: adjournedByMember },
        { question: adjournedBy, tokens: adjournedByMember },
        { question: "May the sitting be adjourned by a prep?", tokens: prepBy },
        { question: "May the sitting be adjourned by a proxy?", tokens: unknownAgent },
        { question: "May the sitting be adjourned by a membez?", tokens: prefixAgent },
        { question: "May the sitting be adjourned by counsel?", tokens: counsel },
        { question: "May the sitting be adjourned by the Attorney-General?", tokens: attorney },
        { question: "May the sitting be adjourned by the General?", tokens: bare("general") },
        { question: "May the sitting be adjourned by the authority?", tokens: bare("authority") },
        { question: "May the sitting be adjourned by the office?", tokens: bare("office") },
        { question: "May the sitting be adjourned by the agent?", tokens: bare("agent") },
        { question: "May the call be given by a member?", tokens: callGiven },
        { question: "May a statement be authenticated in a question by a member?", tokens: nested },
        { question: "May the sitting be adjourned in a question by a member?", tokens: inQuestion },
        { question: "May a statement be authenticated in a question by a proxy?", tokens: nested.map((token) => token.lemma === "member" ? { ...token, text: "proxy", lemma: "proxy" } : token) },
        { question: "May a member authenticate a statement in a question?", tokens: activeNested },
        { question: "May the sitting be adjourned after a motion by a member?", tokens: afterMotionBy },
        { question: "May the sitting be adjourned for amendments by a member?", tokens: forAmendments },
        { question: "May the sitting be adjourned by leave by the Speaker?", tokens: byLeave },
        { question: "May the sitting be adjourned by the Attorney-General's paper?", tokens: attorneyPaper },
        { question: "May the sitting be adjourned by the attorney and the general?", tokens: attorneyAnd },
        { question: "Is the sitting to be adjourned by a member?", tokens: rootBy },
        { question: "Is the sitting to be adjourned by a proxy?", tokens: rootBy.map((token) => token.lemma === "member" ? { ...token, text: "proxy", lemma: "proxy" } : token) },
        { question: "May the sitting be adjourned after a motion is moved by a member?", tokens: afterMotion },
        { question: "May the sitting be adjourned by Agencies and Officers of Parliament Committee?", tokens: agencies },
        { question: "May the sitting be adjourned by the Controller and Auditor-General?", tokens: controller },
        { question: "May the sitting be adjourned by Controller Auditor General?", tokens: generalHead },
        { question: "May the sitting be adjourned by the general attorney?", tokens: reversed },
        { question: "May the sitting be adjourned by Attorneys-General?", tokens: pluralOffice },
        { question: "May the sitting be adjourned by the member's paper?", tokens: paper },
        { question: "May the sitting be adjourned by Friday by a member?", tokens: friday },
        { question: "May a question be asked by a member?", tokens: asked },
        { question: "Must a member make an annual return?", tokens: annual },
        { question: "May a bill be ordered to be read by a proxy?", tokens: ordered },
        { question: moved, tokens: closureMoved },
        { question: permitted, tokens: permission("permitted", "permit", "VERB", "VBN", "acl") },
        { question: allowed, tokens: permission("allowed", "allow", "VERB", "VBN", "acl") },
        { question: able, tokens: permission("able", "able", "ADJ", "JJ", "amod") },
        { question: "May the sitting be adjourned following a request by a member?", tokens: laterBy("following", "follow") },
        { question: "May the sitting be adjourned upon a motion by a member?", tokens: laterBy("upon", "upon") },
        { question: "May the sitting be adjourned since a motion by a member?", tokens: laterBy("since", "since") },
        { question: "May the sitting be adjourned pending a vote by a member?", tokens: laterBy("pending", "pende") },
        { question: "May the sitting be adjourned till the vote by a member?", tokens: laterBy("till", "till") },
        { question: "May a member speak by the Speaker when the sitting is permitted to be adjourned?", tokens: whenNested },
        { question: "May the roll be recorded present by a member today?", tokens: recordedPresent },
      ],
    }));
    process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = path;

    const accept = recovery(committed);
    assert.deepEqual(accept.acts, ["pa-258"]);
    assert.deepEqual(accept.units, ["68/1"]);
    assert.deepEqual(recovery(adjournActive), { acts: ["pa-01"], units: ["SO 49"] });
    const performed = recovery(adjournedBy);
    assert.deepEqual(performed, { acts: ["pa-01"], units: [] });
    assert.deepEqual(recovery("May the sitting be adjourned by a prep?"), performed);
    assert.deepEqual(recovery("May the sitting be adjourned by counsel?"), performed);
    assert.deepEqual(recovery("May the sitting be adjourned by the Attorney-General?"), performed);
    const unnamed = recovery("May the sitting be adjourned by a proxy?");
    assert.notDeepEqual(unnamed, performed);
    assert.deepEqual(recovery("May the sitting be adjourned by a membez?"), unnamed);
    assert.deepEqual(recovery("May the sitting be adjourned by the General?"), unnamed);
    assert.deepEqual(recovery("May the sitting be adjourned by the authority?"), unnamed);
    assert.deepEqual(recovery("May the sitting be adjourned by the office?"), unnamed);
    assert.deepEqual(recovery("May the sitting be adjourned by the agent?"), unnamed);
    assert.deepEqual(recovery("May the call be given by a member?").acts, ["pa-34"]);
    assert.equal(recovery("May the call be given by a member?").units.includes("31/3"), false);
    assert.deepEqual(recovery("May the sitting be adjourned in a question by a member?"), performed);
    const nestedMember = recovery("May a statement be authenticated in a question by a member?");
    assert.deepEqual(nestedMember.acts, recovery("May a member authenticate a statement in a question?").acts);
    assert.equal(nestedMember.units.includes("SO 49"), false);
    assert.deepEqual(recovery("May the sitting be adjourned after a motion by a member?"), unnamed);
    assert.deepEqual(recovery("May the sitting be adjourned for amendments by a member?"), performed);
    assert.deepEqual(recovery("May the sitting be adjourned by leave by the Speaker?"), performed);
    assert.deepEqual(recovery("May the sitting be adjourned by the Attorney-General's paper?"), unnamed);
    assert.deepEqual(recovery("May the sitting be adjourned by the attorney and the general?"), unnamed);
    const rootMember = recovery("Is the sitting to be adjourned by a member?");
    assert.equal(rootMember.units.includes("SO 49"), false);
    assert.notDeepEqual(rootMember, recovery("Is the sitting to be adjourned by a proxy?"));
    assert.notDeepEqual(recovery("May the sitting be adjourned after a motion is moved by a member?"), performed);
    assert.deepEqual(recovery("May the sitting be adjourned by Agencies and Officers of Parliament Committee?"), performed);
    assert.deepEqual(recovery("May the sitting be adjourned by the Controller and Auditor-General?"), performed);
    assert.deepEqual(recovery("May the sitting be adjourned by Controller Auditor General?"), performed);
    assert.deepEqual(recovery("May the sitting be adjourned by the general attorney?"), unnamed);
    assert.deepEqual(recovery("May the sitting be adjourned by Attorneys-General?"), performed);
    assert.deepEqual(recovery("May the sitting be adjourned by the member's paper?"), unnamed);
    assert.deepEqual(recovery("May the sitting be adjourned by Friday by a member?"), performed);
    assert.equal(recovery("May a question be asked by a member?").units.includes("SO 389"), false);
    const annualReturn = recovery("Must a member make an annual return?");
    assert.equal(annualReturn.units.includes("Appendix B cl 5"), true);
    assert.equal(annualReturn.units.includes("Appendix B cl 23"), false);
    assert.equal(recovery("May a bill be ordered to be read by a proxy?").units.includes("SO 49"), false);
    assert.deepEqual(recovery(moved), recovery("May a member move a closure motion?"));
    assert.deepEqual(recovery(permitted), accept);
    assert.deepEqual(recovery(allowed), accept);
    assert.deepEqual(recovery(able), accept);
    for (const question of [
      "May the sitting be adjourned following a request by a member?",
      "May the sitting be adjourned upon a motion by a member?",
      "May the sitting be adjourned since a motion by a member?",
      "May the sitting be adjourned pending a vote by a member?",
      "May the sitting be adjourned till the vote by a member?",
    ]) assert.deepEqual(recovery(question), unnamed);
    assert.equal(recovery("May a member speak by the Speaker when the sitting is permitted to be adjourned?").units.includes("SO 49"), false);
    assert.equal(recovery("May the roll be recorded present by a member today?").units.includes("SO 38"), false);

    process.env[PARSER_ENV] = "false";
    assert.deepEqual(structuredAskedActs(absent), []);
    assert.deepEqual(structuredGoverning(absent), []);
  } finally {
    if (recoveryEnv === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = recoveryEnv;
    if (parser === undefined) process.env[PARSER_ENV] = "";
    else process.env[PARSER_ENV] = parser;
    if (extra === undefined) delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    else process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = extra;
  }
});
