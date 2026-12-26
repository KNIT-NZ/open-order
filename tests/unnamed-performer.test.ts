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
const LIGHT = "Synthetic does one be when adjourn the House?";
const TWO = "Synthetic does the minister adjourn the House and adjourn the House?";
const COMPOUND_TODAY = "Synthetic compound today adjourn the House?";
const COMPOUND_CHAMBER = "Synthetic compound chamber adjourn the House?";
const COMPOUND_SITTING = "Synthetic compound sitting adjourn the House?";
const COMPOUND_ORDER = "Synthetic compound order adjourn the House?";
const COMPOUND_GENERAL = "Synthetic compound general adjourn the House?";
const COMPOUND_OFFICE = "Synthetic compound attorney general adjourn the House?";
const COMPOUND_HYPHEN = "Synthetic compound attorney-general adjourn the House?";
const AMEND = "Synthetic may amend a motion?";
const FRONT_BILL = "Synthetic fronted bill amend a motion?";
const FRONT_AMENDMENT = "Synthetic fronted amendment amend a motion?";
const FRONT_PROXY = "Synthetic fronted proxy amend a motion?";
const FRONT_BILL_SUBJECT = "Synthetic subject bill amend a motion?";
const INTERRUPT = "Synthetic does one interrupt a debate?";
const GIVE_ANSWER = "Synthetic does one give an answer?";
const REPORT = "Synthetic does one report a bill to the House?";
const ACKNOWLEDGE = "Synthetic must one acknowledge the Chair?";
const ANSWER_FOR = "Synthetic does one answer for a decision of the House?";
const ADOPT = "Synthetic does one adopt a select committee report?";
const SHELL = "Synthetic does one move a motion and adjourn the House?";
const BARE_OFFICE = "Synthetic compound office adjourn the House?";
const OFFICER = "Synthetic compound officer adjourn the House?";
const MEMBER_PAPER = "Synthetic compound member paper adjourn the House?";
const REVERSED_OFFICE = "Synthetic compound general attorney adjourn the House?";
const CONTROLLER = "Synthetic compound controller and auditor general adjourn the House?";
const CLERK_OFFICE = "Synthetic compound clerk office adjourn the House?";
const PROMOTER_AGENT = "Synthetic compound promoter agent adjourn the House?";
const AGENCIES = "Synthetic compound agencies and officers of parliament committee adjourn the House?";
const TWO_ACTORS = "Synthetic compound member and minister adjourn the House?";
const BILL_MEMBER = "Synthetic member bill amend a motion?";
const AMENDMENT_NOMINAL = "Synthetic amendment amend a motion?";
const SUSPEND_MEMBER = "Synthetic does one suspend the member from the service of the House?";
const BARE_USE = "Synthetic does use a visual aid?";
const BARE_OFFICIATE = "Synthetic does officiate in a debate?";
const GERUND_TABLE = "Synthetic does table a document?";
const GERUND_ENSURE = "Synthetic does ensure a financial veto complies?";
const FRONT_COPIED = "Synthetic amendment is amended a motion?";
const CONTENT_ORDER = "Synthetic does order strangers to withdraw?";
const HOUSE_PAPER = "Synthetic house paper adjourn the House?";
const EXERCISE_PROXY = "Synthetic does exercise a proxy?";
const RELATIVE_SITTING = "Synthetic does participate a sitting?";
const RELATIVE_REFER = "Synthetic does refer a bill for consideration in detail?";
const RELATIVE_DEPOSIT = "May a copy of a bill be deposited?";
const MACE_BY = "Is the Mace laid by the Controller and Auditor-General?";
const MACE_PERMITTED = "Is the Controller and Auditor-General permitted to lay the Mace?";

function compoundBefore(lemma: string, pos = "NOUN", leading: { lemma: string; dep: string }[] = []): Token[] {
  const noun = 1 + leading.length;
  const root = noun + 1;
  const tokens = [token(0, "Does", "do", "AUX", "VBZ", "aux", root, "VerbForm=Fin")];
  leading.forEach((part, index) => {
    const own = index + 1;
    const head = part.dep === "pobj" ? own - 1 : part.dep === "conj" ? own + 1 : noun;
    const posName = part.dep === "prep" ? "ADP" : "NOUN";
    const tag = part.dep === "prep" ? "IN" : "NN";
    tokens.push(token(own, part.lemma, part.lemma, posName, tag, part.dep, head, "Number=Sing"));
  });
  tokens.push(token(noun, lemma, lemma, pos, pos === "PROPN" ? "NNP" : "NN", "compound", root, "Number=Sing"));
  tokens.push(token(root, "adjourn", "adjourn", "VERB", "VB", "ROOT", root, "VerbForm=Inf"));
  tokens.push(token(root + 1, "the", "the", "DET", "DT", "det", root + 2, "Definite=Def|PronType=Art"));
  tokens.push(token(root + 2, "House", "House", "PROPN", "NNP", "dobj", root, "Number=Sing"));
  tokens.push(token(root + 3, "?", "?", "PUNCT", ".", "punct", root, "PunctType=Peri"));
  return tokens;
}

const light = [
  token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "Mood=Ind|VerbForm=Fin"),
  token(1, "be", "be", "AUX", "VB", "ROOT", 1, "VerbForm=Fin"),
  token(2, "when", "when", "SCONJ", "WRB", "mark", 3),
  token(3, "adjourn", "adjourn", "VERB", "VB", "advcl", 1, "VerbForm=Inf"),
  token(4, "the", "the", "DET", "DT", "det", 5, "Definite=Def|PronType=Art"),
  token(5, "House", "House", "PROPN", "NNP", "dobj", 3, "Number=Sing"),
  token(6, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
];

const two = [
  token(0, "Does", "do", "AUX", "VBZ", "aux", 2, "Mood=Ind|VerbForm=Fin"),
  token(1, "minister", "minister", "NOUN", "NN", "nsubj", 2, "Number=Sing"),
  token(2, "adjourn", "adjourn", "VERB", "VB", "ROOT", 2, "VerbForm=Inf"),
  token(3, "the", "the", "DET", "DT", "det", 4, "Definite=Def|PronType=Art"),
  token(4, "House", "House", "PROPN", "NNP", "dobj", 2, "Number=Sing"),
  token(5, "and", "and", "CCONJ", "CC", "cc", 6),
  token(6, "adjourn", "adjourn", "VERB", "VB", "conj", 2, "VerbForm=Inf"),
  token(7, "the", "the", "DET", "DT", "det", 8, "Definite=Def|PronType=Art"),
  token(8, "House", "House", "PROPN", "NNP", "dobj", 6, "Number=Sing"),
  token(9, "?", "?", "PUNCT", ".", "punct", 2, "PunctType=Peri"),
];

function amendMotion(front: string | null, dep = "compound"): Token[] {
  const root = front ? 2 : 1;
  const tokens = [token(0, "May", "may", "AUX", "MD", "aux", root, "VerbForm=Fin")];
  if (front) tokens.push(token(1, front, front, "NOUN", "NN", dep, root, "Number=Sing"));
  tokens.push(token(root, "amend", "amend", "VERB", "VB", "ROOT", root, "VerbForm=Inf"));
  tokens.push(token(root + 1, "a", "a", "DET", "DT", "det", root + 2, "Definite=Ind|PronType=Art"));
  tokens.push(token(root + 2, "motion", "motion", "NOUN", "NN", "dobj", root, "Number=Sing"));
  tokens.push(token(root + 3, "?", "?", "PUNCT", ".", "punct", root, "PunctType=Peri"));
  return tokens;
}

function office(hyphen: boolean): Token[] {
  if (hyphen) {
    return [
      token(0, "Does", "do", "AUX", "VBZ", "aux", 2, "VerbForm=Fin"),
      token(1, "attorney-general", "attorney-general", "NOUN", "NN", "compound", 2, "Number=Sing"),
      token(2, "adjourn", "adjourn", "VERB", "VB", "ROOT", 2, "VerbForm=Inf"),
      token(3, "the", "the", "DET", "DT", "det", 4, "Definite=Def|PronType=Art"),
      token(4, "House", "House", "PROPN", "NNP", "dobj", 2, "Number=Sing"),
      token(5, "?", "?", "PUNCT", ".", "punct", 2, "PunctType=Peri"),
    ];
  }
  return [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 3, "VerbForm=Fin"),
    token(1, "attorney", "attorney", "NOUN", "NN", "compound", 2, "Number=Sing"),
    token(2, "general", "general", "NOUN", "NN", "compound", 3, "Number=Sing"),
    token(3, "adjourn", "adjourn", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "the", "the", "DET", "DT", "det", 5, "Definite=Def|PronType=Art"),
    token(5, "House", "House", "PROPN", "NNP", "dobj", 3, "Number=Sing"),
    token(6, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ];
}

const questions = [
  { question: NAMED, tokens: speaker },
  { question: UNNAMED, tokens: speaker.filter((item) => item.i !== 1 && item.i !== 2) },
  { question: OTHER, tokens: renamed("nsubj", "minister") },
  { question: COMPOUND_NAMED, tokens: speaker.map((item) => item.i === 2 ? { ...item, dep: "compound" } : item) },
  { question: COMPOUND_OTHER, tokens: renamed("compound", "minister") },
  { question: COMMITTED, tokens: renamed("nsubj", "minister") },
  { question: LIGHT, tokens: light },
  { question: TWO, tokens: two },
  { question: COMPOUND_TODAY, tokens: compoundBefore("today") },
  { question: COMPOUND_CHAMBER, tokens: compoundBefore("chamber") },
  { question: COMPOUND_SITTING, tokens: compoundBefore("sitting") },
  { question: COMPOUND_ORDER, tokens: compoundBefore("order") },
  { question: COMPOUND_GENERAL, tokens: compoundBefore("general") },
  { question: COMPOUND_OFFICE, tokens: office(false) },
  { question: COMPOUND_HYPHEN, tokens: office(true) },
  { question: AMEND, tokens: amendMotion(null) },
  { question: FRONT_BILL, tokens: amendMotion("bill") },
  { question: FRONT_AMENDMENT, tokens: amendMotion("amendment") },
  { question: FRONT_PROXY, tokens: amendMotion("proxy") },
  { question: FRONT_BILL_SUBJECT, tokens: amendMotion("bill", "nsubj") },
  { question: INTERRUPT, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "interrupt", "interrupt", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "a", "a", "DET", "DT", "det", 3, "Definite=Ind|PronType=Art"),
    token(3, "debate", "debate", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(4, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: GIVE_ANSWER, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "give", "give", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "an", "an", "DET", "DT", "det", 3, "Definite=Ind|PronType=Art"),
    token(3, "answer", "answer", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(4, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: REPORT, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "report", "report", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "a", "a", "DET", "DT", "det", 3, "Definite=Ind|PronType=Art"),
    token(3, "bill", "bill", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(4, "to", "to", "ADP", "IN", "prep", 1),
    token(5, "the", "the", "DET", "DT", "det", 6, "Definite=Def|PronType=Art"),
    token(6, "House", "House", "PROPN", "NNP", "pobj", 4, "Number=Sing"),
    token(7, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: ACKNOWLEDGE, tokens: [
    token(0, "Must", "must", "AUX", "MD", "aux", 1, "VerbForm=Fin"),
    token(1, "acknowledge", "acknowledge", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "the", "the", "DET", "DT", "det", 3, "Definite=Def|PronType=Art"),
    token(3, "Chair", "Chair", "PROPN", "NNP", "dobj", 1, "Number=Sing"),
    token(4, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: ANSWER_FOR, tokens: [
    token(0, "may", "may", "AUX", "MD", "dep", 1, "VerbForm=Fin"),
    token(1, "answer", "answer", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "for", "for", "ADP", "IN", "prep", 1),
    token(3, "a", "a", "DET", "DT", "det", 4, "Definite=Ind|PronType=Art"),
    token(4, "decision", "decision", "NOUN", "NN", "pobj", 2, "Number=Sing"),
    token(5, "of", "of", "ADP", "IN", "prep", 4),
    token(6, "the", "the", "DET", "DT", "det", 7, "Definite=Def|PronType=Art"),
    token(7, "House", "House", "PROPN", "NNP", "pobj", 5, "Number=Sing"),
    token(8, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: ADOPT, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "adopt", "adopt", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "a", "a", "DET", "DT", "det", 5, "Definite=Ind|PronType=Art"),
    token(3, "select", "select", "ADJ", "JJ", "amod", 4, "Degree=Pos"),
    token(4, "committee", "committee", "NOUN", "NN", "compound", 5, "Number=Sing"),
    token(5, "report", "report", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(6, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: BARE_OFFICE, tokens: compoundBefore("office") },
  { question: OFFICER, tokens: compoundBefore("officer") },
  { question: MEMBER_PAPER, tokens: compoundBefore("paper", "NOUN", [{ lemma: "member", dep: "compound" }]) },
  { question: REVERSED_OFFICE, tokens: compoundBefore("attorney", "NOUN", [{ lemma: "general", dep: "compound" }]) },
  { question: CONTROLLER, tokens: compoundBefore("general", "NOUN", [{ lemma: "controller", dep: "conj" }, { lemma: "auditor", dep: "compound" }]) },
  { question: CLERK_OFFICE, tokens: compoundBefore("office", "NOUN", [{ lemma: "clerk", dep: "poss" }]) },
  { question: PROMOTER_AGENT, tokens: compoundBefore("agent", "NOUN", [{ lemma: "promoter", dep: "poss" }]) },
  { question: AGENCIES, tokens: compoundBefore("committee", "NOUN", [{ lemma: "agency", dep: "conj" }, { lemma: "officer", dep: "compound" }, { lemma: "of", dep: "prep" }, { lemma: "parliament", dep: "pobj" }]) },
  { question: TWO_ACTORS, tokens: compoundBefore("minister", "NOUN", [{ lemma: "member", dep: "conj" }]) },
  { question: BILL_MEMBER, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 3, "VerbForm=Fin"),
    token(1, "member", "member", "NOUN", "NN", "compound", 2, "Number=Sing"),
    token(2, "bill", "bill", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
    token(3, "amend", "amend", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "a", "a", "DET", "DT", "det", 5, "Definite=Ind|PronType=Art"),
    token(5, "motion", "motion", "NOUN", "NN", "dobj", 3, "Number=Sing"),
    token(6, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ] },
  { question: AMENDMENT_NOMINAL, tokens: amendMotion("amendment", "nsubj") },
  { question: SUSPEND_MEMBER, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "suspend", "suspend", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "the", "the", "DET", "DT", "det", 3, "Definite=Def|PronType=Art"),
    token(3, "member", "member", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(4, "from", "from", "ADP", "IN", "prep", 1),
    token(5, "the", "the", "DET", "DT", "det", 6, "Definite=Def|PronType=Art"),
    token(6, "service", "service", "NOUN", "NN", "pobj", 4, "Number=Sing"),
    token(7, "of", "of", "ADP", "IN", "prep", 6),
    token(8, "the", "the", "DET", "DT", "det", 9, "Definite=Def|PronType=Art"),
    token(9, "House", "House", "PROPN", "NNP", "pobj", 7, "Number=Sing"),
    token(10, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: BARE_USE, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "use", "use", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "a", "a", "DET", "DT", "det", 4, "Definite=Ind|PronType=Art"),
    token(3, "visual", "visual", "ADJ", "JJ", "amod", 4, "Degree=Pos"),
    token(4, "aid", "aid", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(5, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: BARE_OFFICIATE, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "officiate", "officiate", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "in", "in", "ADP", "IN", "prep", 1),
    token(3, "a", "a", "DET", "DT", "det", 4, "Definite=Ind|PronType=Art"),
    token(4, "debate", "debate", "NOUN", "NN", "pobj", 2, "Number=Sing"),
    token(5, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: GERUND_TABLE, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "table", "table", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "a", "a", "DET", "DT", "det", 3, "Definite=Ind|PronType=Art"),
    token(3, "document", "document", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(4, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: GERUND_ENSURE, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "ensure", "ensure", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "a", "a", "DET", "DT", "det", 4, "Definite=Ind|PronType=Art"),
    token(3, "financial", "financial", "ADJ", "JJ", "amod", 4, "Degree=Pos"),
    token(4, "veto", "veto", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(5, "complies", "comply", "VERB", "VBZ", "ccomp", 1, "VerbForm=Fin"),
    token(6, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: FRONT_COPIED, tokens: [
    token(0, "Amendment", "amendment", "NOUN", "NN", "nsubjpass", 2, "Number=Sing"),
    token(1, "is", "be", "AUX", "VBZ", "auxpass", 2, "VerbForm=Fin"),
    token(2, "amended", "amend", "VERB", "VBN", "ROOT", 2, "VerbForm=Part"),
    token(3, "a", "a", "DET", "DT", "det", 4, "Definite=Ind|PronType=Art"),
    token(4, "motion", "motion", "NOUN", "NN", "dobj", 2, "Number=Sing"),
    token(5, "?", "?", "PUNCT", ".", "punct", 2, "PunctType=Peri"),
  ] },
  { question: HOUSE_PAPER, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 3, "VerbForm=Fin"),
    token(1, "House", "house", "NOUN", "NN", "compound", 2, "Number=Sing"),
    token(2, "paper", "paper", "NOUN", "NN", "nsubj", 3, "Number=Sing"),
    token(3, "adjourn", "adjourn", "VERB", "VB", "ROOT", 3, "VerbForm=Inf"),
    token(4, "the", "the", "DET", "DT", "det", 5, "Definite=Def|PronType=Art"),
    token(5, "House", "house", "PROPN", "NNP", "dobj", 3, "Number=Sing"),
    token(6, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
  ] },
  { question: EXERCISE_PROXY, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "exercise", "exercise", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "a", "a", "DET", "DT", "det", 3, "Definite=Ind|PronType=Art"),
    token(3, "proxy", "proxy", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(4, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: RELATIVE_SITTING, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "participate", "participate", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "a", "a", "DET", "DT", "det", 3, "Definite=Ind|PronType=Art"),
    token(3, "sitting", "sitting", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(4, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: RELATIVE_REFER, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "refer", "refer", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "a", "a", "DET", "DT", "det", 3, "Definite=Ind|PronType=Art"),
    token(3, "bill", "bill", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(4, "for", "for", "ADP", "IN", "prep", 1),
    token(5, "consideration", "consideration", "NOUN", "NN", "pobj", 4, "Number=Sing"),
    token(6, "in", "in", "ADP", "IN", "prep", 1),
    token(7, "detail", "detail", "NOUN", "NN", "pobj", 6, "Number=Sing"),
    token(8, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: RELATIVE_DEPOSIT, tokens: [
    token(0, "May", "may", "AUX", "MD", "dep", 7, "VerbForm=Fin"),
    token(1, "a", "a", "DET", "DT", "det", 2, "Definite=Ind|PronType=Art"),
    token(2, "copy", "copy", "NOUN", "NN", "nsubjpass", 7, "Number=Sing"),
    token(3, "of", "of", "ADP", "IN", "prep", 2),
    token(4, "a", "a", "DET", "DT", "det", 5, "Definite=Ind|PronType=Art"),
    token(5, "bill", "bill", "NOUN", "NN", "pobj", 3, "Number=Sing"),
    token(6, "be", "be", "AUX", "VB", "auxpass", 7, "VerbForm=Inf"),
    token(7, "deposited", "deposit", "VERB", "VBN", "ROOT", 7, "Aspect=Perf|Tense=Past|VerbForm=Part"),
    token(8, "?", "?", "PUNCT", ".", "punct", 7, "PunctType=Peri"),
  ] },
  { question: MACE_BY, tokens: [
    token(0, "Is", "be", "AUX", "VBZ", "ROOT", 0, "Mood=Ind|Number=Sing|Person=3|Tense=Pres|VerbForm=Fin"),
    token(1, "the", "the", "DET", "DT", "det", 2, "Definite=Def|PronType=Art"),
    token(2, "Mace", "Mace", "PROPN", "NNP", "nsubj", 0, "Number=Sing"),
    token(3, "laid", "lay", "VERB", "VBN", "acl", 2, "Aspect=Perf|Tense=Past|VerbForm=Part"),
    token(4, "by", "by", "ADP", "IN", "agent", 3),
    token(5, "the", "the", "DET", "DT", "det", 6, "Definite=Def|PronType=Art"),
    token(6, "Controller", "Controller", "PROPN", "NNP", "pobj", 4, "Number=Sing"),
    token(7, "and", "and", "CCONJ", "CC", "cc", 6, "ConjType=Cmp"),
    token(8, "Auditor", "Auditor", "PROPN", "NNP", "compound", 10, "Number=Sing"),
    token(9, "-", "-", "PUNCT", "HYPH", "punct", 10, "PunctType=Dash"),
    token(10, "General", "General", "PROPN", "NNP", "conj", 6, "Number=Sing"),
    token(11, "?", "?", "PUNCT", ".", "punct", 0, "PunctType=Peri"),
  ] },
  { question: MACE_PERMITTED, tokens: [
    token(0, "Is", "be", "AUX", "VBZ", "ROOT", 0, "Mood=Ind|Number=Sing|Person=3|Tense=Pres|VerbForm=Fin"),
    token(1, "the", "the", "DET", "DT", "det", 2, "Definite=Def|PronType=Art"),
    token(2, "Controller", "Controller", "PROPN", "NNP", "nsubj", 0, "Number=Sing"),
    token(3, "and", "and", "CCONJ", "CC", "cc", 2, "ConjType=Cmp"),
    token(4, "Auditor", "Auditor", "PROPN", "NNP", "compound", 6, "Number=Sing"),
    token(5, "-", "-", "PUNCT", "HYPH", "punct", 6, "PunctType=Dash"),
    token(6, "General", "General", "PROPN", "NNP", "conj", 2, "Number=Sing"),
    token(7, "permitted", "permit", "VERB", "VBD", "acomp", 0, "Tense=Past|VerbForm=Fin"),
    token(8, "to", "to", "PART", "TO", "aux", 9),
    token(9, "lay", "lay", "VERB", "VB", "xcomp", 7, "VerbForm=Inf"),
    token(10, "the", "the", "DET", "DT", "det", 11, "Definite=Def|PronType=Art"),
    token(11, "Mace", "Mace", "PROPN", "NNP", "dobj", 9, "Number=Sing"),
    token(12, "?", "?", "PUNCT", ".", "punct", 0, "PunctType=Peri"),
  ] },
  { question: CONTENT_ORDER, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "order", "order", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "strangers", "stranger", "NOUN", "NNS", "dobj", 1, "Number=Plur"),
    token(3, "to", "to", "PART", "TO", "aux", 4),
    token(4, "withdraw", "withdraw", "VERB", "VB", "xcomp", 1, "VerbForm=Inf"),
    token(5, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
  { question: SHELL, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 1, "VerbForm=Fin"),
    token(1, "move", "move", "VERB", "VB", "ROOT", 1, "VerbForm=Inf"),
    token(2, "a", "a", "DET", "DT", "det", 3, "Definite=Ind|PronType=Art"),
    token(3, "motion", "motion", "NOUN", "NN", "dobj", 1, "Number=Sing"),
    token(4, "and", "and", "CCONJ", "CC", "cc", 5),
    token(5, "adjourn", "adjourn", "VERB", "VB", "conj", 1, "VerbForm=Inf"),
    token(6, "the", "the", "DET", "DT", "det", 7, "Definite=Def|PronType=Art"),
    token(7, "House", "House", "PROPN", "NNP", "dobj", 5, "Number=Sing"),
    token(8, "?", "?", "PUNCT", ".", "punct", 1, "PunctType=Peri"),
  ] },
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
      if (mode === undefined) {
        if (parser === undefined) delete process.env[PARSER_ENV];
        else process.env[PARSER_ENV] = parser;
      } else process.env[PARSER_ENV] = mode;
      const label = mode ?? "parser";
      const named = read(NAMED);
      assert.deepEqual(named.acts, ["pa-01"], label);
      assert.deepEqual(named.units, ["SO 50"], label);
      assert.deepEqual(read(COMPOUND_NAMED), named, label);

      const unnamed = read(UNNAMED);
      assert.deepEqual(unnamed.acts, ["pa-01"], label);
      assert.deepEqual(unnamed.units, ["SO 49"], label);
      assert.equal(unnamed.units.includes("15/5"), false, label);

      const lightReading = read(LIGHT);
      assert.deepEqual(lightReading.acts, ["pa-01"], label);
      assert.deepEqual(lightReading.units, [], label);

      assert.deepEqual(read(TWO).acts, ["pa-01"], label);
      assert.deepEqual(read(TWO).units, [], label);
      assert.deepEqual(read(COMPOUND_TODAY), unnamed, label);
      assert.deepEqual(read(COMPOUND_CHAMBER), unnamed, label);
      assert.deepEqual(read(COMPOUND_SITTING), unnamed, label);

      assert.deepEqual(read(OTHER).units, [], label);
      assert.deepEqual(read(COMPOUND_OTHER).units, [], label);
      assert.deepEqual(read(COMMITTED), { acts: ["pa-01"], units: [] }, label);

      assert.deepEqual(read(COMPOUND_ORDER), unnamed, label);
      assert.deepEqual(read(COMPOUND_GENERAL), unnamed, label);
      assert.deepEqual(read(COMPOUND_OFFICE), { acts: ["pa-01"], units: [] }, label);
      assert.deepEqual(read(COMPOUND_HYPHEN), { acts: ["pa-01"], units: [] }, label);

      const amended = read(AMEND);
      assert.deepEqual(read(FRONT_BILL), amended, label);
      assert.deepEqual(read(FRONT_AMENDMENT), amended, label);
      assert.deepEqual(read(FRONT_PROXY), amended, label);
      assert.deepEqual(read(FRONT_BILL_SUBJECT), amended, label);

      const interrupted = read(INTERRUPT);
      assert.ok(interrupted.acts.includes("pa-45"), label);
      assert.ok(interrupted.units.includes("SO 134"), label);
      const answered = read(GIVE_ANSWER);
      assert.ok(answered.acts.includes("pa-182"), label);
      assert.ok(answered.units.includes("199/4"), label);
      assert.equal(answered.units.includes("SO 100"), false, label);
      assert.ok(read(REPORT).units.includes("80/2"), label);
      assert.ok(read(ACKNOWLEDGE).units.includes("SO 86"), label);
      const answeredFor = read(ANSWER_FOR);
      assert.ok(answeredFor.acts.includes("pa-310"), label);
      assert.equal(answeredFor.units.includes("206/2"), false, label);
      const adopted = read(ADOPT);
      assert.ok(adopted.acts.includes("pa-471"), label);
      assert.equal(adopted.units.includes("SO 251"), false, label);
      assert.ok(read(SHELL).units.includes("SO 49"), label);
      assert.deepEqual(read(BARE_OFFICE), unnamed, label);
      assert.deepEqual(read(OFFICER).units, [], label);
      assert.deepEqual(read(MEMBER_PAPER), unnamed, label);
      assert.deepEqual(read(REVERSED_OFFICE), unnamed, label);
      assert.deepEqual(read(CONTROLLER).units, [], label);
      assert.deepEqual(read(CLERK_OFFICE).units, [], label);
      assert.deepEqual(read(PROMOTER_AGENT).units, [], label);
      assert.deepEqual(read(AGENCIES).units, [], label);
      assert.deepEqual(read(TWO_ACTORS).units, [], label);
      assert.equal(read(BILL_MEMBER).acts.includes("pa-09"), false, label);
      assert.equal(read(AMENDMENT_NOMINAL).acts.includes("pa-09"), false, label);
      const suspended = read(SUSPEND_MEMBER);
      assert.ok(suspended.acts.includes("pa-386"), label);
      assert.ok(suspended.units.includes("SO 92"), label);
      assert.equal(suspended.units.includes("SO 94"), false, label);
      assert.ok(read(BARE_USE).units.includes("61/5"), label);
      assert.equal(read(BARE_OFFICIATE).units.includes("7/1"), false, label);
      assert.ok(read(GERUND_TABLE).units.includes("160/6"), label);
      assert.ok(read(GERUND_ENSURE).units.includes("139/2"), label);
      assert.equal(read(FRONT_COPIED).acts.includes("pa-09"), false, label);
      assert.ok(read(CONTENT_ORDER).units.includes("SO 42"), label);
      assert.ok(read(HOUSE_PAPER).acts.includes("pa-01"), label);
      assert.equal(read(EXERCISE_PROXY).units.includes("SO 152"), false, label);
      const participated = read(RELATIVE_SITTING);
      assert.ok(participated.acts.includes("pa-354"), label);
      assert.ok(participated.units.includes("SO 38A"), label);
      const referred = read(RELATIVE_REFER);
      assert.ok(referred.acts.includes("pa-516"), label);
      assert.equal(referred.units.includes("SO 318A"), false, label);
      const deposited = read(RELATIVE_DEPOSIT);
      assert.ok(deposited.acts.includes("pa-608"), label);
      assert.equal(deposited.units.includes("Appendix C cl 7"), false, label);
      for (const question of [MACE_BY, MACE_PERMITTED]) {
        const laid = read(question);
        assert.ok(laid.acts.includes("pa-90"), label);
        assert.ok(laid.units.includes("SO 22"), label);
        assert.ok(laid.units.every((unit) => unit === "SO 22" || unit === "SO 62"), label);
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
