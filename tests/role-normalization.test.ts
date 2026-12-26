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
        { question: moved, tokens: closureMoved },
        { question: permitted, tokens: permission("permitted", "permit", "VERB", "VBN", "acl") },
        { question: allowed, tokens: permission("allowed", "allow", "VERB", "VBN", "acl") },
        { question: able, tokens: permission("able", "able", "ADJ", "JJ", "amod") },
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
    assert.deepEqual(recovery(moved), recovery("May a member move a closure motion?"));
    assert.deepEqual(recovery(permitted), accept);
    assert.deepEqual(recovery(allowed), accept);
    assert.deepEqual(recovery(able), accept);

    process.env[PARSER_ENV] = "false";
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
