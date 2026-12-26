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
type Expectation = { question: string; label: string; governs: boolean; tokens: Tok[]; treeOnly?: boolean };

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
  { question: "Must a debate be completed?", label: "SO 349", governs: false, tokens: debate },
  { question: "Does the Speaker direct the ayes?", label: "SO 148", governs: true, tokens: ayes },
  { question: "May a transcript of evidence be tabled?", label: "102/1", governs: false, tokens: transcript },
  { question: "Does the Speaker convene a Business Committee?", label: "SO 77", governs: false, tokens: committee },
  { question: "Do the bells ring?", label: "SO 149", governs: true, tokens: bells },
  { question: "May a bill be introduced?", label: "SO 292", governs: false, tokens: introduced },
  { question: "Must an amendment be delivered in writing?", label: "SO 125", governs: true, tokens: amendment },
  { question: "Must the mover deliver an amendment in writing?", label: "SO 125", governs: true, tokens: mover },
  { question: "May a verbal error in a bill be corrected?", label: "SO 324", governs: false, tokens: error },
  { question: "May the Clerk correct a verbal error in a bill?", label: "SO 324", governs: true, tokens: clerk },
  { question: "If two members are nominated for election as Speaker, is the election decided?", label: "SO 19", governs: false, tokens: election },
  { question: "If two members are nominated for election as Speaker, is the election decided by a personal vote?", label: "SO 19", governs: true, tokens: personal },
  { question: "Must the register of pecuniary interests be maintained?", label: "Appendix B cl 14", governs: true, tokens: register },
  { question: "May a Standing Order be suspended?", label: "SO 4", governs: true, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 4), token(1, "a", "a", "DET", "DT", "det", 3),
    token(2, "Standing", "standing", "ADJ", "JJ", "amod", 3), token(3, "Order", "order", "NOUN", "NN", "nsubjpass", 4),
    token(4, "suspended", "suspend", "VERB", "VBN", "ROOT", 4, "VerbForm=Part"), token(5, "be", "be", "AUX", "VB", "auxpass", 4),
  ] },
  { question: "Must a determination be circulated?", label: "SO 81", governs: true, tokens: [
    token(0, "Must", "must", "AUX", "MD", "aux", 4), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "determination", "determination", "NOUN", "NN", "nsubjpass", 4), token(3, "be", "be", "AUX", "VB", "auxpass", 4),
    token(4, "circulated", "circulate", "VERB", "VBN", "ROOT", 4, "VerbForm=Part"),
  ] },
  { question: "May a member speak again?", label: "SO 111", governs: false, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3), token(3, "speak", "speak", "VERB", "VB", "ROOT", 3),
    token(4, "again", "again", "ADV", "RB", "advmod", 3),
  ] },
  { question: "May a member speak again to explain a material part?", label: "SO 111", governs: true, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3), token(3, "speak", "speak", "VERB", "VB", "ROOT", 3),
    token(4, "again", "again", "ADV", "RB", "advmod", 3), token(5, "to", "to", "ADP", "IN", "prep", 3),
    token(6, "explain", "explain", "VERB", "VB", "pcomp", 5), token(7, "a", "a", "DET", "DT", "det", 9),
    token(8, "material", "material", "ADJ", "JJ", "amod", 9), token(9, "part", "part", "NOUN", "NN", "dobj", 6),
  ] },
  { question: "May a motion be moved?", label: "SO 347", governs: false, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "motion", "motion", "NOUN", "NN", "nsubjpass", 3), token(3, "moved", "move", "VERB", "VBN", "ROOT", 3, "VerbForm=Part"),
    token(4, "be", "be", "AUX", "VB", "auxpass", 3),
  ] },
  { question: "May a motion be moved to change a Vote?", label: "SO 347", governs: true, treeOnly: true, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "motion", "motion", "NOUN", "NN", "nsubjpass", 3), token(3, "moved", "move", "VERB", "VBN", "ROOT", 3, "VerbForm=Part"),
    token(4, "be", "be", "AUX", "VB", "auxpass", 3), token(5, "to", "to", "ADP", "IN", "prep", 3),
    token(6, "change", "change", "VERB", "VB", "pcomp", 5), token(7, "a", "a", "DET", "DT", "det", 8),
    token(8, "Vote", "vote", "NOUN", "NN", "dobj", 6),
  ] },
  { question: "May an urgent debate be allowed?", label: "217/4", governs: false, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 4), token(1, "an", "a", "DET", "DT", "det", 3),
    token(2, "urgent", "urgent", "ADJ", "JJ", "amod", 3), token(3, "debate", "debate", "NOUN", "NN", "nsubjpass", 4),
    token(4, "allowed", "allow", "VERB", "VBN", "ROOT", 4, "VerbForm=Part"), token(5, "be", "be", "AUX", "VB", "auxpass", 4),
  ] },
  { question: "Is the Hansard report edited?", label: "5/4", governs: true, tokens: [
    token(0, "Is", "be", "AUX", "VBZ", "auxpass", 4), token(1, "the", "the", "DET", "DT", "det", 3),
    token(2, "Hansard", "hansard", "PROPN", "NNP", "compound", 3), token(3, "report", "report", "NOUN", "NN", "nsubjpass", 4),
    token(4, "edited", "edit", "VERB", "VBN", "ROOT", 4, "VerbForm=Part"),
  ] },
  { question: "May a member use a visual aid?", label: "SO 113", governs: true, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3), token(3, "use", "use", "VERB", "VB", "ROOT", 3),
    token(4, "a", "a", "DET", "DT", "det", 6), token(5, "visual", "visual", "ADJ", "JJ", "amod", 6),
    token(6, "aid", "aid", "NOUN", "NN", "dobj", 3),
  ] },
  { question: "Must a member reply to a written question?", label: "209/5", governs: true, treeOnly: true, tokens: [
    token(0, "Must", "must", "AUX", "MD", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3), token(3, "reply", "reply", "VERB", "VB", "ROOT", 3),
    token(4, "to", "to", "ADP", "IN", "prep", 3), token(5, "a", "a", "DET", "DT", "det", 7),
    token(6, "written", "written", "ADJ", "JJ", "amod", 7), token(7, "question", "question", "NOUN", "NN", "pobj", 4),
  ] },
  { question: "Must a member reply to a written question before Friday?", label: "209/5", governs: false, treeOnly: true, tokens: [
    token(0, "Must", "must", "AUX", "MD", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3), token(3, "reply", "reply", "VERB", "VB", "ROOT", 3),
    token(4, "to", "to", "ADP", "IN", "prep", 3), token(5, "a", "a", "DET", "DT", "det", 7),
    token(6, "written", "written", "ADJ", "JJ", "amod", 7), token(7, "question", "question", "NOUN", "NN", "pobj", 4),
    token(8, "before", "before", "ADP", "IN", "prep", 3), token(9, "Friday", "friday", "NOUN", "NN", "pobj", 8),
  ] },
  { question: "Does a member record the members present?", label: "SO 38", governs: false, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3), token(3, "record", "record", "VERB", "VB", "ROOT", 3),
    token(4, "the", "the", "DET", "DT", "det", 5), token(5, "members", "member", "NOUN", "NNS", "dobj", 3),
    token(6, "present", "present", "ADJ", "JJ", "amod", 5),
  ] },
  { question: "Does the Clerk record the members present?", label: "SO 38", governs: true, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 3), token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "Clerk", "clerk", "PROPN", "NNP", "nsubj", 3), token(3, "record", "record", "VERB", "VB", "ROOT", 3),
    token(4, "the", "the", "DET", "DT", "det", 5), token(5, "members", "member", "NOUN", "NNS", "dobj", 3),
    token(6, "present", "present", "ADJ", "JJ", "amod", 5),
  ] },
  { question: "Does the Speaker present a bill for the Royal assent?", label: "SO 323", governs: false, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 3), token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "Speaker", "speaker", "PROPN", "NNP", "nsubj", 3), token(3, "present", "present", "VERB", "VB", "ROOT", 3),
    token(4, "a", "a", "DET", "DT", "det", 5), token(5, "bill", "bill", "NOUN", "NN", "dobj", 3),
    token(6, "for", "for", "ADP", "IN", "prep", 5), token(7, "the", "the", "DET", "DT", "det", 9),
    token(8, "Royal", "royal", "ADJ", "JJ", "amod", 9), token(9, "assent", "assent", "NOUN", "NN", "pobj", 6),
  ] },
  { question: "May a member nominate a member for election as Speaker?", label: "SO 17", governs: true, treeOnly: true, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3), token(3, "nominate", "nominate", "VERB", "VB", "ROOT", 3),
    token(4, "a", "a", "DET", "DT", "det", 5), token(5, "member", "member", "NOUN", "NN", "dobj", 3),
    token(6, "election", "election", "NOUN", "NN", "dobj", 3), token(7, "Speaker", "speaker", "NOUN", "NN", "dobj", 3),
  ] },
  { question: "Has a bill been passed?", label: "SO 322", governs: true, tokens: [
    token(0, "Has", "have", "AUX", "VBZ", "aux", 4), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "bill", "bill", "NOUN", "NN", "nsubjpass", 4), token(3, "been", "be", "AUX", "VBN", "auxpass", 4),
    token(4, "passed", "pass", "VERB", "VBN", "ROOT", 4, "VerbForm=Part"),
  ] },
  { question: "Does the committee report a bill to the House?", label: "80/2", governs: true, tokens: [
    token(0, "Does", "do", "AUX", "VBZ", "aux", 3), token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "committee", "committee", "NOUN", "NN", "nsubj", 3), token(3, "report", "report", "VERB", "VB", "ROOT", 3),
    token(4, "a", "a", "DET", "DT", "det", 5), token(5, "bill", "bill", "NOUN", "NN", "dobj", 3),
    token(6, "to", "to", "ADP", "IN", "prep", 3), token(7, "the", "the", "DET", "DT", "det", 8),
    token(8, "House", "house", "PROPN", "NNP", "pobj", 6),
  ] },
  { question: "Is the Mace laid in the lobby?", label: "SO 22", governs: false, treeOnly: true, tokens: [
    token(0, "Is", "be", "AUX", "VBZ", "auxpass", 3), token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "Mace", "mace", "PROPN", "NNP", "nsubjpass", 3), token(3, "laid", "lay", "VERB", "VBN", "ROOT", 3, "VerbForm=Part"),
    token(4, "in", "in", "ADP", "IN", "prep", 3), token(5, "the", "the", "DET", "DT", "det", 6),
    token(6, "lobby", "lobby", "NOUN", "NN", "pobj", 4),
  ] },
  { question: "Will a document be made available on request?", label: "164/2", governs: true, tokens: [
    token(0, "Will", "will", "AUX", "MD", "aux", 4), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "document", "document", "NOUN", "NN", "nsubjpass", 4), token(3, "be", "be", "AUX", "VB", "auxpass", 4),
    token(4, "made", "make", "VERB", "VBN", "ROOT", 4, "VerbForm=Part"), token(5, "available", "available", "ADJ", "JJ", "oprd", 4),
    token(6, "on", "on", "ADP", "IN", "prep", 4), token(7, "request", "request", "NOUN", "NN", "pobj", 6),
  ] },
  { question: "Is the report published?", label: "SO 253", governs: false, treeOnly: true, tokens: [
    token(0, "Is", "be", "AUX", "VBZ", "auxpass", 3), token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "report", "report", "NOUN", "NN", "nsubjpass", 3), token(3, "published", "publish", "VERB", "VBN", "ROOT", 3, "VerbForm=Part"),
  ] },
  { question: "Is a notice of motion referred?", label: "SO 330", governs: false, tokens: [
    token(0, "Is", "be", "AUX", "VBZ", "auxpass", 5), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "notice", "notice", "NOUN", "NN", "nsubjpass", 5), token(3, "of", "of", "ADP", "IN", "prep", 2),
    token(4, "motion", "motion", "NOUN", "NN", "pobj", 3), token(5, "referred", "refer", "VERB", "VBN", "ROOT", 5, "VerbForm=Part"),
  ] },
  { question: "May a member take the oath?", label: "SO 14", governs: false, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3), token(3, "take", "take", "VERB", "VB", "ROOT", 3),
    token(4, "the", "the", "DET", "DT", "det", 5), token(5, "oath", "oath", "NOUN", "NN", "dobj", 3),
  ] },
  { question: "May the Speaker put the question?", label: "SO 138", governs: false, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3), token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "Speaker", "Speaker", "PROPN", "NNP", "nsubj", 3), token(3, "put", "put", "VERB", "VBD", "ROOT", 3),
    token(4, "the", "the", "DET", "DT", "det", 5), token(5, "question", "question", "NOUN", "NN", "dobj", 3),
  ] },
  { question: "Must the committee report on the annual financial statements?", label: "SO 354", governs: false, tokens: [
    token(0, "Must", "must", "AUX", "MD", "aux", 3), token(1, "the", "the", "DET", "DT", "det", 3),
    token(2, "committee", "committee", "NOUN", "NN", "compound", 3), token(3, "report", "report", "NOUN", "NN", "ROOT", 3),
    token(4, "on", "on", "ADP", "IN", "prep", 3), token(5, "the", "the", "DET", "DT", "det", 8),
    token(6, "annual", "annual", "ADJ", "JJ", "amod", 8), token(7, "financial", "financial", "ADJ", "JJ", "amod", 8),
    token(8, "statements", "statement", "NOUN", "NNS", "pobj", 4),
  ] },
  { question: "May the Attorney-General record the members present?", label: "SO 38", governs: false, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 5), token(1, "the", "the", "DET", "DT", "det", 4),
    token(2, "Attorney", "Attorney", "PROPN", "NNP", "compound", 4), token(3, "-", "-", "PUNCT", "HYPH", "punct", 4),
    token(4, "General", "General", "PROPN", "NNP", "nsubj", 5), token(5, "record", "record", "NOUN", "NN", "ROOT", 5),
    token(6, "the", "the", "DET", "DT", "det", 7), token(7, "members", "member", "NOUN", "NNS", "nsubj", 8),
    token(8, "present", "present", "ADJ", "JJ", "ccomp", 5),
  ] },
  { question: "Is a member permitted to record the members present?", label: "SO 38", governs: false, tokens: [
    token(0, "Is", "be", "AUX", "VBZ", "ROOT", 0), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 8), token(3, "permitted", "permit", "VERB", "VBN", "acl", 2),
    token(4, "to", "to", "PART", "TO", "aux", 5), token(5, "record", "record", "VERB", "VB", "xcomp", 3),
    token(6, "the", "the", "DET", "DT", "det", 7), token(7, "members", "member", "NOUN", "NNS", "dobj", 5),
    token(8, "present", "present", "ADJ", "JJ", "acomp", 0),
  ] },
  { question: "May the members be recorded present by a member?", label: "SO 38", governs: false, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 4), token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "members", "member", "NOUN", "NNS", "nsubjpass", 4), token(3, "be", "be", "AUX", "VB", "auxpass", 4),
    token(4, "recorded", "record", "VERB", "VBN", "ROOT", 4), token(5, "present", "present", "ADJ", "JJ", "oprd", 4),
    token(6, "by", "by", "ADP", "IN", "agent", 4), token(7, "a", "a", "DET", "DT", "det", 8),
    token(8, "member", "member", "NOUN", "NN", "pobj", 6),
  ] },
  { question: "May the sitting be adjourned with the leave of the House?", label: "28/8", governs: false, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 4), token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "sitting", "sitting", "NOUN", "NN", "nsubjpass", 4), token(3, "be", "be", "AUX", "VB", "auxpass", 4),
    token(4, "adjourned", "adjourn", "VERB", "VBN", "ROOT", 4), token(5, "with", "with", "ADP", "IN", "prep", 4),
    token(6, "the", "the", "DET", "DT", "det", 7), token(7, "leave", "leave", "NOUN", "NN", "pobj", 5),
    token(8, "of", "of", "ADP", "IN", "prep", 7), token(9, "the", "the", "DET", "DT", "det", 10),
    token(10, "House", "house", "PROPN", "NNP", "pobj", 8),
  ] },
  { question: "May the sitting be adjourned to the end?", label: "SO 48", governs: false, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 4), token(1, "the", "the", "DET", "DT", "det", 2),
    token(2, "sitting", "sitting", "NOUN", "NN", "nsubjpass", 4), token(3, "be", "be", "AUX", "VB", "auxpass", 4),
    token(4, "adjourned", "adjourn", "VERB", "VBN", "ROOT", 4), token(5, "to", "to", "ADP", "IN", "prep", 4),
    token(6, "the", "the", "DET", "DT", "det", 7), token(7, "end", "end", "NOUN", "NN", "pobj", 5),
  ] },
  { question: "May a bill be read upon the third reading?", label: "SO 336", governs: false, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 4), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "bill", "bill", "NOUN", "NN", "nsubjpass", 4), token(3, "be", "be", "AUX", "VB", "auxpass", 4),
    token(4, "read", "read", "VERB", "VBN", "ROOT", 4), token(5, "upon", "upon", "ADP", "IN", "prep", 4),
    token(6, "the", "the", "DET", "DT", "det", 8), token(7, "third", "third", "ADJ", "JJ", "amod", 8),
    token(8, "reading", "reading", "NOUN", "NN", "pobj", 5),
  ] },
  { question: "May a member move a motion to change a Vote?", label: "SO 347", governs: true, tokens: [
    token(0, "May", "may", "AUX", "MD", "aux", 3), token(1, "a", "a", "DET", "DT", "det", 2),
    token(2, "member", "member", "NOUN", "NN", "nsubj", 3), token(3, "move", "move", "VERB", "VB", "ROOT", 3),
    token(4, "a", "a", "DET", "DT", "det", 5), token(5, "motion", "motion", "NOUN", "NN", "dobj", 3),
    token(6, "to", "to", "PART", "TO", "aux", 7), token(7, "change", "change", "VERB", "VB", "acl", 5),
    token(8, "a", "a", "DET", "DT", "det", 9), token(9, "Vote", "vote", "NOUN", "NN", "dobj", 7),
  ] },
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
        if (row.treeOnly || row.question.endsWith("personal vote?")) continue;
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
