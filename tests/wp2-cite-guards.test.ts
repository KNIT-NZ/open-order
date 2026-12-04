import assert from "node:assert/strict";
import test from "node:test";
import { A4_QUALIFIERS, ACT_QUALIFICATION, applyStructuredHedge, assessCitations, emissionLabel } from "../lib/citations/grammar";
import {
  IMPLIED_BAR_WORDS,
  checkWitnessRendering,
  srEmitLabel,
  witnessTypeOf,
  type WitnessRendering,
} from "../lib/citations/witness-guards";
import { extractRulingNumberAndRest } from "../lib/speakers-rulings-html";
import { fixtureCorpus } from "./wp2-cite-runner";

const corpus = fixtureCorpus([]);
const guardsOf = (input: WitnessRendering) => checkWitnessRendering(input, corpus).guards;

const SO388_ITEMS = [
  { cite: "SO 388(a)", text: "public affairs with which the Minister is officially connected" },
  { cite: "SO 388(b)", text: "proceedings in the House or any matter of administration for which the Minister is responsible" },
];
const SO388_LIST = "Questions may be put to a Minister relating to (a) public affairs with which the Minister is officially connected [SO 388(a)], or (b) proceedings in the House or any matter of administration for which the Minister is responsible [SO 388(b)].";
const so388 = (text: string): WitnessRendering => ({
  text, form: "WF-PP-B-LIM", status: "supported", witnessType: "permission", unit: "SO 388",
  witnessQuote: "Questions may be put to a Minister relating to", listItems: SO388_ITEMS,
  leadIn: "Questions may be put to a Minister relating to", noActor: true,
});

test("WP2 qualifiers: A4_QUALIFIERS is exported next to the qualifier logic and carries 'only' and 'without leave'", () => {
  assert.deepEqual([...A4_QUALIFIERS], ["only", "without leave"]);
  assert.equal(Object.isFrozen(A4_QUALIFIERS), true);
});

test("WP2 qualifiers: a dropped or moved A4 qualifier fails G-COND-CARRY even with no listed condition", () => {
  const base: WitnessRendering = {
    text: "", form: "WF-GOV-MODAL", status: "supported", witnessType: "permission", unit: "SO 6",
    witnessQuote: "A Standing Order may be amended or revoked only by motion with notice",
  };
  assert.deepEqual(guardsOf({ ...base, text: "A Standing Order may be amended or revoked only by motion with notice [SO 6]." }), []);
  assert.deepEqual(guardsOf({ ...base, text: "A Standing Order may be amended or revoked by motion with notice [SO 6]." }), ["G-COND-CARRY"]);
  assert.deepEqual(guardsOf({ ...base, text: "A Standing Order may only be amended or revoked by motion with notice [SO 6]." }), ["G-COND-CARRY"]);
  const leave: WitnessRendering = {
    text: "", form: "WF-LIM-DECL", status: "supported", witnessType: "limitation", unit: "SO 104",
    witnessQuote: "the motion cannot be withdrawn without leave", negations: ["cannot be withdrawn"],
  };
  assert.deepEqual(guardsOf({ ...leave, text: "After the Speaker has proposed the question on the motion, the motion cannot be withdrawn without leave [SO 104(2)]." }), []);
  assert.deepEqual(guardsOf({ ...leave, text: "After the Speaker has proposed the question on the motion, the motion cannot be withdrawn [SO 104(2)]." }), ["G-COND-CARRY"]);
});

test("WP2 conditions: a carried condition never suppresses ACT_QUALIFICATION", () => {
  const input = "Bottom line:\nWhen a motion has been moved, the Speaker proposes the question, \"That the motion be agreed to\" [SO 104(1)].";
  const assessed = assessCitations(input, [{ citationLabel: "SO 104", sectionContent: null }], { provisionTree: {} });
  const hedged = applyStructuredHedge(input, assessed, { actLabels: ["SO 104"] });
  const claim = hedged.split("\n").find((line) => line.startsWith("When a motion has been moved")) ?? "";
  assert.equal(claim.includes(`[SO 104] ${ACT_QUALIFICATION}`), true, hedged);
  const rendering: WitnessRendering = {
    text: "When a motion has been moved, the Speaker proposes the question, \"That the motion be agreed to\" [SO 104(1)].",
    form: "WF-GOV-DECL", status: "supported", witnessType: "duty", unit: "SO 104",
    witnessQuote: "the Speaker proposes the question", conditions: ["When a motion has been moved"], actQualification: ["SO 104(1)"],
  };
  assert.deepEqual(guardsOf(rendering), ["G-ACTQ-KEPT"]);
  assert.deepEqual(guardsOf({ ...rendering, text: `${rendering.text}\n[SO 104(1)] ${ACT_QUALIFICATION}` }), []);
});

test("WP2 F-2 and R-3: witness typing", () => {
  assert.equal(witnessTypeOf("WF-LIM-DECL", "the motion cannot be withdrawn without leave"), "limitation");
  assert.equal(witnessTypeOf("WF-LIM-DECL", "No response under this Standing Order is required"), "limitation");
  assert.equal(witnessTypeOf("WF-LIM-MODAL", "A member may not use offensive words"), "limitation");
  assert.equal(witnessTypeOf("WF-GOV-MODAL", "a select committee must proceed to the election of a chairperson"), "duty");
  assert.equal(witnessTypeOf("WF-GOV-DECL", "The House appoints a member to be Deputy Speaker"), "duty");
  assert.equal(witnessTypeOf("WF-PP-B-LIM", "Questions may be put to a Minister relating to"), "permission");
  assert.equal(witnessTypeOf("WF-PP-B-LIM", "A member speaking may be interrupted"), "permission");
  assert.equal(witnessTypeOf("WF-SR-QP", "Any Minister has an absolute right to delegate"), "practice");
});

test("WP2 must-forms: no 'must' the source does not say", () => {
  const so27: WitnessRendering = { text: "", form: "WF-GOV-DECL", status: "supported", witnessType: "duty", unit: "SO 27", witnessQuote: "The House appoints a member to be Deputy Speaker" };
  assert.deepEqual(guardsOf({ ...so27, text: "The House appoints a member to be Deputy Speaker [SO 27]." }), []);
  assert.deepEqual(guardsOf({ ...so27, text: "The House must appoint a member to be Deputy Speaker [SO 27]." }), ["G-DECL-NO-MUST"]);
  assert.deepEqual(guardsOf({ ...so27, text: "The House has to appoint a member to be Deputy Speaker [SO 27]." }), ["G-DECL-NO-MUST"]);
  const so125: WitnessRendering = { text: "An amendment must be put into writing, signed by the mover, and delivered to the Clerk at the Table [SO 125].", form: "WF-GOV-MODAL", status: "supported", witnessType: "duty", unit: "SO 125", witnessQuote: "An amendment must be put into writing, signed by the mover, and delivered to the Clerk at the Table" };
  assert.deepEqual(guardsOf(so125), []);
});

test("WP2 F-7: a heading is reported by G-HEADING, body text overlapping it is a witness", () => {
  const heading: WitnessRendering = { text: "Amendment to be in writing [SO 125].", form: "WF-GOV-MODAL", status: "supported", witnessType: null, unit: "SO 125", witnessQuote: "Amendment to be in writing" };
  assert.deepEqual(guardsOf(heading), ["G-HEADING"]);
  assert.deepEqual(guardsOf({ ...heading, text: "The Clerk notes proceedings for Journals [SO 9].", unit: "SO 9", witnessQuote: "Clerk notes proceedings for Journals", witnessType: "duty" }), ["G-HEADING"]);
  assert.deepEqual(guardsOf({ ...heading, text: "The Clerk keeps the Journals [SO 9].", unit: "SO 9", witnessQuote: "The Clerk keeps the Journals", witnessType: "duty" }), ["G-BODY-QUOTE"]);
});

test("WP2 F-8: G-NO-ACTOR tests who acts, not whether an actor word appears", () => {
  assert.deepEqual(guardsOf(so388(SO388_LIST)), []);
  assert.deepEqual(guardsOf(so388(`${SO388_LIST} The Minister may put such questions.`)), ["G-NO-ACTOR"]);
  assert.deepEqual(guardsOf(so388(SO388_LIST.replace(/\.$/, "; a member may put them."))), ["G-NO-ACTOR"]);
  assert.deepEqual(guardsOf(so388(`${SO388_LIST} Such questions are answered by the Minister.`)), []);
});

test("WP2 G-XREF-SCOPE: a unit-level cite of the cross-referenced SO sits only with 'Subject to Standing Order n'", () => {
  const base: WitnessRendering = {
    text: "", form: "WF-GOV-DECL", status: "supported", witnessType: "duty", unit: "SO 52",
    witnessQuote: "the chairperson interrupts the business and leaves the Chair",
    conditions: ["Subject to Standing Order 53"], xrefCites: ["SO 53"],
  };
  const lead = "Subject to Standing Order 53, whenever the House is in committee five minutes before the time for the conclusion of a sitting, the chairperson interrupts the business and leaves the Chair [SO 52(1)] [SO 53].";
  assert.deepEqual(guardsOf({ ...base, text: lead }), []);
  assert.deepEqual(guardsOf({ ...base, text: `${lead} The Speaker or the chairperson varies the time [SO 53].` }), ["G-XREF-SCOPE"]);
  assert.deepEqual(guardsOf({ ...base, text: `${lead} The Speaker or the chairperson varies the time [SO 53(1)].` }), []);
  assert.deepEqual(guardsOf({ ...base, text: lead.replace(" [SO 53]", "") }), ["G-XREF-CITED"]);
});

test("WP2 G-NO-IMPLIED-BAR: an added bar word fails, a bar the source states is carried", () => {
  assert.deepEqual([...IMPLIED_BAR_WORDS], ["only", "no other", "nothing else", "cannot", "may not", "must not", "solely", "exclusively", "except"]);
  for (const added of [
    "Questions may be put to a Minister solely on these matters.",
    "Questions may be put to a Minister exclusively on these matters.",
    "Questions may not be put to a Minister except on these matters.",
    "Questions may be put to a Minister only on these matters.",
    "No other questions may be put to a Minister.",
    "Questions on any other matter cannot be put.",
    "Questions may be put to a Minister on these matters and nothing else.",
  ]) {
    assert.deepEqual(guardsOf(so388(`${SO388_LIST} ${added}`)), ["G-NO-IMPLIED-BAR"], added);
  }
  // An added "must not" is also an added must-form, so both guards fire.
  assert.deepEqual(guardsOf(so388(`${SO388_LIST} Questions on any other matter must not be put.`)), ["G-DECL-NO-MUST", "G-NO-IMPLIED-BAR"]);
  const so56: WitnessRendering = {
    text: "Unless the Business Committee determines otherwise, only one motion under paragraph (1)(a) may be moved in any one week, and such a motion (a) may be moved only by a Minister [SO 56(2)(a)], (b) is moved without amendment or debate on the question [SO 56(2)(b)].",
    form: "WF-GOV-MODAL", status: "supported", witnessType: "permission", unit: "SO 56",
    witnessQuote: "may be moved only by a Minister", conditions: ["Unless the Business Committee determines otherwise"],
    listItems: [{ cite: "SO 56(2)(a)", text: "may be moved only by a Minister" }, { cite: "SO 56(2)(b)", text: "is moved without amendment or debate on the question" }],
    leadIn: "such a motion",
  };
  assert.deepEqual(guardsOf(so56), []);
});

test("WP2 E-5: the stored ruling key stays n/m; the SR cue is added at emit time", () => {
  assert.deepEqual(extractRulingNumberAndRest("48/2 Members must not refer to strangers"), { rulingNumber: "48/2", rest: "Members must not refer to strangers" });
  assert.equal(srEmitLabel("48/2"), "SR 48/2");
  assert.equal(srEmitLabel("SR 48/2"), "SR 48/2");
  assert.equal(srEmitLabel("SO 48"), "SO 48");
});

test("WP2 E-5: srEmitLabel agrees with emissionLabel on every stored label form", () => {
  const stored = [
    "48/2",
    "SR 48/2",
    "SO 48",
    "SO 39A",
    "Appendix D cl 1",
    "Appendix A note",
    "Appendix A table 2 row 10",
    "Appendix E part 2 row 4",
  ];
  for (const label of stored) {
    assert.equal(srEmitLabel(label), emissionLabel(label), label);
  }
  assert.equal(srEmitLabel("48/2"), "SR 48/2");
  assert.equal(emissionLabel("48/2"), "SR 48/2");
});
