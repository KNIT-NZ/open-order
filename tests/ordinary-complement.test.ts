// An ordinary complement of the asked act does not by itself withhold the stored unit.
// Narrower kinds, limiting occasions, exceptions, identifying citations, exclusive
// offices or classes, and a circumstance the question states in conflict still withhold.
// Synthetic questions only. A committed tree is not added here.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unitGovernsAskedAct } from "../lib/ai/authority-recovery";
import { structuredAskedActs } from "../lib/ai/structured-authority";

const PARSER_ENV = "OPEN_ORDER_DEPENDENCY_PARSER";

type Tok = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };
type Expectation = { question: string; label: string; governs: boolean; tokens: Tok[] };

const noPlanner = { action: null, verb: null, object: null };
const token = (i: number, text: string, lemma: string, pos: string, tag: string, dep: string, head: number, morph = ""): Tok =>
  ({ i, text, lemma, pos, tag, dep, head, morph });

const laid: Tok[] = [
  token(0, "Is", "be", "AUX", "VBZ", "auxpass", 3, "Mood=Ind|Number=Sing|Person=3|Tense=Pres|VerbForm=Fin"),
  token(1, "the", "the", "DET", "DT", "det", 2, "Definite=Def|PronType=Art"),
  token(2, "Mace", "mace", "PROPN", "NNP", "nsubjpass", 3, "Number=Sing"),
  token(3, "laid", "lay", "VERB", "VBN", "ROOT", 3, "Tense=Past|VerbForm=Part"),
  token(4, "?", "?", "PUNCT", ".", "punct", 3, "PunctType=Peri"),
];

const dais: Tok[] = [
  token(0, "The", "the", "DET", "DT", "det", 1),
  token(1, "Mace", "mace", "PROPN", "NNP", "nsubjpass", 3),
  token(2, "is", "be", "AUX", "VBZ", "auxpass", 3),
  token(3, "laid", "lay", "VERB", "VBN", "ROOT", 3, "Tense=Past|VerbForm=Part"),
  token(4, "upon", "upon", "ADP", "IN", "prep", 3),
  token(5, "the", "the", "DET", "DT", "det", 6),
  token(6, "dais", "dais", "NOUN", "NN", "pobj", 4),
  token(7, ".", ".", "PUNCT", ".", "punct", 3),
];

const debate: Tok[] = [
  token(0, "Must", "must", "AUX", "MD", "aux", 4),
  token(1, "a", "a", "DET", "DT", "det", 2),
  token(2, "debate", "debate", "NOUN", "NN", "nsubjpass", 4),
  token(3, "be", "be", "AUX", "VB", "auxpass", 4),
  token(4, "completed", "complete", "VERB", "VBN", "ROOT", 4, "Tense=Past|VerbForm=Part"),
  token(5, "?", "?", "PUNCT", ".", "punct", 4),
];

const ayes: Tok[] = [
  token(0, "Does", "do", "AUX", "VBZ", "aux", 3),
  token(1, "the", "the", "DET", "DT", "det", 2),
  token(2, "Speaker", "speaker", "PROPN", "NNP", "nsubj", 3),
  token(3, "direct", "direct", "VERB", "VB", "ROOT", 3),
  token(4, "the", "the", "DET", "DT", "det", 5),
  token(5, "ayes", "aye", "NOUN", "NNS", "dobj", 3),
  token(6, "?", "?", "PUNCT", ".", "punct", 3),
];

const transcript: Tok[] = [
  token(0, "May", "may", "AUX", "MD", "aux", 6),
  token(1, "a", "a", "DET", "DT", "det", 2),
  token(2, "transcript", "transcript", "NOUN", "NN", "nsubjpass", 6),
  token(3, "of", "of", "ADP", "IN", "prep", 2),
  token(4, "evidence", "evidence", "NOUN", "NN", "pobj", 3),
  token(5, "be", "be", "AUX", "VB", "auxpass", 6),
  token(6, "tabled", "table", "VERB", "VBN", "ROOT", 6, "Tense=Past|VerbForm=Part"),
  token(7, "?", "?", "PUNCT", ".", "punct", 6),
];

const committee: Tok[] = [
  token(0, "Does", "do", "AUX", "VBZ", "aux", 3),
  token(1, "the", "the", "DET", "DT", "det", 2),
  token(2, "Speaker", "speaker", "PROPN", "NNP", "nsubj", 3),
  token(3, "convene", "convene", "VERB", "VB", "ROOT", 3),
  token(4, "a", "a", "DET", "DT", "det", 6),
  token(5, "Business", "business", "PROPN", "NNP", "compound", 6),
  token(6, "Committee", "committee", "NOUN", "NN", "dobj", 3),
  token(7, "?", "?", "PUNCT", ".", "punct", 3),
];

const bells: Tok[] = [
  token(0, "Do", "do", "AUX", "VBP", "aux", 3),
  token(1, "the", "the", "DET", "DT", "det", 2),
  token(2, "bells", "bell", "NOUN", "NNS", "nsubj", 3),
  token(3, "ring", "ring", "VERB", "VB", "ROOT", 3),
  token(4, "?", "?", "PUNCT", ".", "punct", 3),
];

const introduced: Tok[] = [
  token(0, "May", "may", "AUX", "MD", "aux", 3),
  token(1, "a", "a", "DET", "DT", "det", 2),
  token(2, "bill", "bill", "NOUN", "NN", "nsubjpass", 3),
  token(3, "introduced", "introduce", "VERB", "VBN", "ROOT", 3, "Tense=Past|VerbForm=Part"),
  token(4, "be", "be", "AUX", "VB", "auxpass", 3),
  token(5, "?", "?", "PUNCT", ".", "punct", 3),
];

const amendment: Tok[] = [
  token(0, "Must", "must", "AUX", "MD", "aux", 4),
  token(1, "an", "a", "DET", "DT", "det", 2),
  token(2, "amendment", "amendment", "NOUN", "NN", "nsubjpass", 4),
  token(3, "be", "be", "AUX", "VB", "auxpass", 4),
  token(4, "delivered", "deliver", "VERB", "VBN", "ROOT", 4, "Tense=Past|VerbForm=Part"),
  token(5, "in", "in", "ADP", "IN", "prep", 4),
  token(6, "writing", "writing", "NOUN", "NN", "pobj", 5),
  token(7, "?", "?", "PUNCT", ".", "punct", 4),
];

const mover: Tok[] = [
  token(0, "Must", "must", "AUX", "MD", "aux", 3),
  token(1, "the", "the", "DET", "DT", "det", 2),
  token(2, "mover", "mover", "NOUN", "NN", "nsubj", 3),
  token(3, "deliver", "deliver", "VERB", "VB", "ROOT", 3),
  token(4, "an", "a", "DET", "DT", "det", 5),
  token(5, "amendment", "amendment", "NOUN", "NN", "dobj", 3),
  token(6, "in", "in", "ADP", "IN", "prep", 3),
  token(7, "writing", "writing", "NOUN", "NN", "pobj", 6),
  token(8, "?", "?", "PUNCT", ".", "punct", 3),
];

const error: Tok[] = [
  token(0, "May", "may", "AUX", "MD", "aux", 8),
  token(1, "a", "a", "DET", "DT", "det", 3),
  token(2, "verbal", "verbal", "ADJ", "JJ", "amod", 3),
  token(3, "error", "error", "NOUN", "NN", "nsubjpass", 8),
  token(4, "in", "in", "ADP", "IN", "prep", 3),
  token(5, "a", "a", "DET", "DT", "det", 6),
  token(6, "bill", "bill", "NOUN", "NN", "pobj", 4),
  token(7, "be", "be", "AUX", "VB", "auxpass", 8),
  token(8, "corrected", "correct", "VERB", "VBN", "ROOT", 8, "Tense=Past|VerbForm=Part"),
  token(9, "?", "?", "PUNCT", ".", "punct", 8),
];

const clerk: Tok[] = [
  token(0, "May", "may", "AUX", "MD", "aux", 3),
  token(1, "the", "the", "DET", "DT", "det", 2),
  token(2, "Clerk", "clerk", "PROPN", "NNP", "nsubj", 3),
  token(3, "correct", "correct", "VERB", "VB", "ROOT", 3),
  token(4, "a", "a", "DET", "DT", "det", 6),
  token(5, "verbal", "verbal", "ADJ", "JJ", "amod", 6),
  token(6, "error", "error", "NOUN", "NN", "dobj", 3),
  token(7, "in", "in", "ADP", "IN", "prep", 6),
  token(8, "a", "a", "DET", "DT", "det", 9),
  token(9, "bill", "bill", "NOUN", "NN", "pobj", 7),
  token(10, "?", "?", "PUNCT", ".", "punct", 3),
];

const election: Tok[] = [
  token(0, "If", "if", "SCONJ", "IN", "mark", 4),
  token(1, "two", "two", "NUM", "CD", "nummod", 2),
  token(2, "members", "member", "NOUN", "NNS", "nsubjpass", 4),
  token(3, "are", "be", "AUX", "VBP", "auxpass", 4),
  token(4, "nominated", "nominate", "VERB", "VBN", "advcl", 12, "Tense=Past|VerbForm=Part"),
  token(5, "for", "for", "ADP", "IN", "prep", 4),
  token(6, "election", "election", "NOUN", "NN", "pobj", 5),
  token(7, "as", "as", "ADP", "IN", "prep", 4),
  token(8, "Speaker", "speaker", "PROPN", "NNP", "pobj", 7),
  token(9, "is", "be", "AUX", "VBZ", "auxpass", 12),
  token(10, "the", "the", "DET", "DT", "det", 11),
  token(11, "election", "election", "NOUN", "NN", "nsubjpass", 12),
  token(12, "decided", "decide", "VERB", "VBN", "ROOT", 12, "Tense=Past|VerbForm=Part"),
  token(13, "?", "?", "PUNCT", ".", "punct", 12),
];

const personal: Tok[] = [
  token(0, "If", "if", "SCONJ", "IN", "mark", 4),
  token(1, "two", "two", "NUM", "CD", "nummod", 2),
  token(2, "members", "member", "NOUN", "NNS", "nsubjpass", 4),
  token(3, "are", "be", "AUX", "VBP", "auxpass", 4),
  token(4, "nominated", "nominate", "VERB", "VBN", "advcl", 12, "Tense=Past|VerbForm=Part"),
  token(5, "for", "for", "ADP", "IN", "prep", 4),
  token(6, "election", "election", "NOUN", "NN", "pobj", 5),
  token(7, "as", "as", "ADP", "IN", "prep", 4),
  token(8, "Speaker", "speaker", "PROPN", "NNP", "pobj", 7),
  token(9, "is", "be", "AUX", "VBZ", "auxpass", 12),
  token(10, "the", "the", "DET", "DT", "det", 11),
  token(11, "election", "election", "NOUN", "NN", "nsubjpass", 12),
  token(12, "decided", "decide", "VERB", "VBN", "ROOT", 12, "Tense=Past|VerbForm=Part"),
  token(13, "by", "by", "ADP", "IN", "prep", 12),
  token(14, "a", "a", "DET", "DT", "det", 16),
  token(15, "personal", "personal", "ADJ", "JJ", "amod", 16),
  token(16, "vote", "vote", "NOUN", "NN", "pobj", 13),
  token(17, "?", "?", "PUNCT", ".", "punct", 12),
];

const register: Tok[] = [
  token(0, "Must", "must", "AUX", "MD", "aux", 7),
  token(1, "the", "the", "DET", "DT", "det", 2),
  token(2, "register", "register", "NOUN", "NN", "nsubjpass", 7),
  token(3, "of", "of", "ADP", "IN", "prep", 2),
  token(4, "pecuniary", "pecuniary", "ADJ", "JJ", "amod", 5),
  token(5, "interests", "interest", "NOUN", "NNS", "pobj", 3),
  token(6, "be", "be", "AUX", "VB", "auxpass", 7),
  token(7, "maintained", "maintain", "VERB", "VBN", "ROOT", 7, "Tense=Past|VerbForm=Part"),
  token(8, "?", "?", "PUNCT", ".", "punct", 7),
];

const supplied: Expectation[] = [
  { question: "Is the Mace laid?", label: "SO 22", governs: true, tokens: laid },
  { question: "The Mace is laid upon the dais.", label: "SO 22", governs: false, tokens: dais },
  { question: "Must a debate be completed?", label: "SO 349", governs: true, tokens: debate },
  { question: "Does the Speaker direct the ayes?", label: "SO 148", governs: true, tokens: ayes },
  { question: "May a transcript of evidence be tabled?", label: "102/1", governs: true, tokens: transcript },
  { question: "Does the Speaker convene a Business Committee?", label: "SO 77", governs: false, tokens: committee },
  { question: "Do the bells ring?", label: "SO 149", governs: false, tokens: bells },
  { question: "May a bill be introduced?", label: "SO 292", governs: false, tokens: introduced },
  { question: "Must an amendment be delivered in writing?", label: "SO 125", governs: false, tokens: amendment },
  { question: "Must the mover deliver an amendment in writing?", label: "SO 125", governs: true, tokens: mover },
  { question: "May a verbal error in a bill be corrected?", label: "SO 324", governs: false, tokens: error },
  { question: "May the Clerk correct a verbal error in a bill?", label: "SO 324", governs: true, tokens: clerk },
  { question: "If two members are nominated for election as Speaker, is the election decided?", label: "SO 19", governs: false, tokens: election },
  { question: "If two members are nominated for election as Speaker, is the election decided by a personal vote?", label: "SO 19", governs: true, tokens: personal },
  { question: "Must the register of pecuniary interests be maintained?", label: "Appendix B cl 14", governs: true, tokens: register },
];

function parserReady(command: string): boolean {
  const probe = spawnSync(command, ["-c", "import spacy\nnlp = spacy.load('en_core_web_sm')\nok = spacy.__version__ == '3.8.21' and nlp.meta.get('version') == '3.8.0'\nraise SystemExit(0 if ok else 1)"], { encoding: "utf8" });
  return probe.status === 0;
}

function governs(label: string, question: string): boolean {
  const section = label.toLowerCase().replaceAll(" ", "-").replaceAll("/", "-");
  return unitGovernsAskedAct({ citationLabel: label, sectionId: section }, noPlanner, question);
}

test("an ordinary complement does not withhold the stored unit, and a limiting circumstance still does", () => {
  const recovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
  const parser = process.env[PARSER_ENV];
  const extra = process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
  try {
    process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    const ready = parserReady(process.env[PARSER_ENV] || "python3");
    const unseen = "May a member lay the Mace on some other day?";

    if (ready) {
      for (const row of supplied) {
        if (row.question.endsWith("personal vote?")) continue;
        assert.equal(governs(row.label, row.question), row.governs, row.question);
      }
    } else {
      assert.deepEqual(structuredAskedActs(unseen), []);
      assert.equal(governs("SO 22", unseen), false);
    }

    process.env[PARSER_ENV] = "false";
    assert.deepEqual(structuredAskedActs(unseen), []);
    assert.equal(governs("SO 22", unseen), false);

    const dir = mkdtempSync(join(tmpdir(), "ordinary-complement-"));
    const path = join(dir, "extra.json");
    writeFileSync(path, JSON.stringify({ questions: supplied.map(({ question, tokens }) => ({ question, tokens })) }));
    process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = path;
    for (const row of supplied) {
      assert.equal(structuredAskedActs(row.question).length > 0, true, row.question);
      assert.equal(governs(row.label, row.question), row.governs, row.question);
    }

    delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    assert.deepEqual(structuredAskedActs("May the Mace be laid aside?"), []);
    assert.equal(governs("SO 22", "May the Mace be laid aside?"), false);
  } finally {
    if (recovery === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = recovery;
    if (parser === undefined) delete process.env[PARSER_ENV];
    else process.env[PARSER_ENV] = parser;
    if (extra === undefined) delete process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA;
    else process.env.OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA = extra;
  }
});
