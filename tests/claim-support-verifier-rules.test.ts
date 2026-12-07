// Claim-support verifier: one withhold vector per rule branch, each with a passing control where one exists.
// Synthetic units written here; no corpus text and no model call.
import assert from "node:assert/strict";
import test from "node:test";
import { producerView, verifyClaimSupport, type VerifierInput, type VerifierUnit } from "../lib/ai/claim-support-verifier";

const unit = (label: string, id: string, body: string): VerifierUnit => ({
  sectionId: id, citationLabel: label, documentCorpus: "standing_orders", heading: "Order", sectionContent: body,
});
const QUESTION = "What does the provision say?";
const ACT = { action: "speak", verb: "speak", object: "" };
const BL = (text: string) => `Bottom line:\n${text}`;
function codes(units: VerifierUnit[], text: string, extra: Partial<VerifierInput> = {}): string[] {
  const result = verifyClaimSupport({
    question: QUESTION, answerText: BL(text), authorities: units, askedAct: ACT, corpus: { editionOk: true },
    producerViews: [producerView(units)], routeAuthoredLines: new Set<string>(), ...extra,
  });
  return result.ok ? [] : result.codes;
}

const TWO = unit("SO 41", "a41", "(1) The Speaker must suspend the sitting in a grave disorder. The Speaker may suspend the sitting in grave disorder.");
const RULES = unit("SO 42", "a42", [
  "(1) The Speaker may suspend the sitting if grave disorder arises in the House.",
  "(2) The Speaker may suspend the sitting and must record the suspension.",
  "(3) A member may speak within 10 minutes.",
].join("\n"));
const HOLDERS = unit("SO 43", "a43", [
  "(1) No one may suspend the sitting.",
  "(2) The sitting may not be suspended.",
  "(3) The Deputy Speaker may sign the record.",
  "(4) The Speaker must sign the record.",
  "(5) The sitting may be continued after midnight.",
  "(6) The Business Committee may report to the House.",
].join("\n"));

test("a quoted phrase must sit in the supporting sentence, not elsewhere in the item", () => {
  assert.deepEqual(codes([TWO], "The Speaker may suspend the sitting \"in a grave disorder\" [SO 41(1)]."), ["verify_modality"]);
  assert.deepEqual(codes([TWO], "The Speaker may suspend the sitting in grave disorder [SO 41(1)]."), []);
});

test("a permission does not support a plain statement, and a mixed-modality sentence is withheld", () => {
  assert.deepEqual(codes([RULES], "The Speaker suspends the sitting if grave disorder arises in the House [SO 42(1)]."), ["verify_modality"]);
  assert.deepEqual(codes([RULES], "The Speaker may suspend the sitting and must record the suspension [SO 42(2)]."), ["verify_modality"]);
});

test("a condition needs its marker, every arm word and every arm number", () => {
  assert.deepEqual(codes([RULES], "The Speaker may suspend the sitting if grave disorder arises in the House [SO 42(1)]."), []);
  assert.deepEqual(codes([RULES], "The Speaker may suspend the sitting if disorder arises [SO 42(1)]."), ["verify_qual_dropped"]);
  assert.deepEqual(codes([RULES], "The Speaker may suspend the sitting, grave disorder arising in the House [SO 42(1)]."), ["verify_qual_dropped"]);
  assert.deepEqual(codes([RULES], "A member may speak within 10 minutes [SO 42(3)]."), []);
  assert.deepEqual(codes([RULES], "A member may speak within minutes [SO 42(3)]."), ["verify_qual_dropped"]);
});

test("a cross-reference is followed one hop only", () => {
  const first = unit("SO 30", "s30", "(1) Subject to SO 31, a member may speak twice.");
  const second = unit("SO 31", "s31", "(1) A member may speak as provided in SO 32.");
  const third = unit("SO 32", "s32", "(1) A member may speak.");
  const tail = "A member may speak as provided in SO 32 [SO 31(1)].\nA member may speak [SO 32(1)].";
  assert.deepEqual(codes([second, third], tail), []);
  assert.deepEqual(codes([first, second, third], `Subject to SO 31, a member may speak twice [SO 30(1)].\n${tail}`), ["verify_xref_unchecked"]);
});

test("an unreadable grantee fails closed on either side", () => {
  assert.deepEqual(codes([HOLDERS], "The sitting may not be suspended [SO 43(1)]."), ["verify_holder_null_parse"]);
  assert.deepEqual(codes([HOLDERS], "The sitting may be continued after midnight [SO 43(5)]."), []);
  assert.deepEqual(codes([HOLDERS], "This may continue after midnight [SO 43(5)]."), ["verify_holder_null_parse"]);
});

test("an office matches only the same office, in both directions", () => {
  assert.deepEqual(codes([HOLDERS], "The Deputy Speaker may sign the record [SO 43(3)]."), []);
  assert.deepEqual(codes([HOLDERS], "The Speaker may sign the record [SO 43(3)]."), ["verify_holder_other"]);
  assert.deepEqual(codes([HOLDERS], "The Business Committee may report to the House [SO 43(6)]."), []);
  assert.deepEqual(codes([HOLDERS], "The committee may report to the House [SO 43(6)]."), ["verify_holder_other"]);
});

test("the asked actor must be the holder for a duty too", () => {
  const act = { action: "sign the record", verb: "sign", object: "the record" };
  assert.deepEqual(codes([HOLDERS], "Yes. The Speaker must sign the record [SO 43(4)].", { question: "Must the Speaker sign the record?", askedAct: act }), []);
  assert.deepEqual(codes([HOLDERS], "Yes. The Speaker must sign the record [SO 43(4)].", { question: "Must the Clerk sign the record?", askedAct: act }), ["verify_holder_asked"]);
});

test("a route-written sentence is skipped only at the end of a line", () => {
  const routeAuthoredLines = new Set(["[SO 9] is outside the corpus."]);
  const lead = "The Speaker may suspend the sitting if grave disorder arises in the House [SO 42(1)].";
  const other = "A member may speak within 10 minutes [SO 42(3)].";
  assert.deepEqual(codes([RULES], `${lead} ${other} [SO 9] is outside the corpus.`, { routeAuthoredLines }), []);
  assert.deepEqual(codes([RULES], `${lead} [SO 9] is outside the corpus. ${other}`, { routeAuthoredLines }), ["verify_uncited_sentence", "verify_cite_unresolved"]);
});

test("a label held by two units resolves to neither", () => {
  assert.deepEqual(codes([RULES], "A member may speak within 10 minutes [SO 42(3)]."), []);
  assert.deepEqual(codes([RULES, unit("SO 42", "b42", "(1) The Clerk may sign the record.")], "A member may speak within 10 minutes [SO 42(3)]."), ["verify_cite_unresolved"]);
});

test("a condition in a lead-in line binds each of its items", () => {
  const lead = unit("SO 44", "a44", "(1) If grave disorder arises\u2014\n(a) the Speaker may suspend the sitting; or\n(b) the Speaker may adjourn the House.");
  assert.deepEqual(codes([lead], "If grave disorder arises, the Speaker may suspend the sitting [SO 44(1)(a)]."), []);
  assert.deepEqual(codes([lead], "The Speaker may suspend the sitting [SO 44(1)(a)]."), ["verify_qual_dropped"]);
});
