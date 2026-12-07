// Holder-span fixes (HL-01..09), per-span trace codes and the known matching defects.
// Synthetic units invented here, shaped after the rows table; no corpus row, question or answer; no model call.
import assert from "node:assert/strict";
import test from "node:test";
import {
  checkHolder, contentLemmas, covers, lemma, producerView, subjectHolder, verifyClaimSupport, verifyClaimSupportTraced,
  witnessCandidates, type VerifierUnit,
} from "../lib/ai/claim-support-verifier";

const unit = (label: string, id: string, body: string): VerifierUnit => ({
  sectionId: id, citationLabel: label, documentCorpus: "standing_orders", heading: null, sectionContent: body,
});
const Q = "What does the provision provide?";
function input(units: VerifierUnit[], text: string, question: string) {
  return { question, answerText: `Bottom line:\n${text}`, authorities: units, askedAct: null, corpus: { editionOk: true },
    producerViews: [producerView(units)], routeAuthoredLines: new Set<string>(), unconfirmedLabels: [] };
}
function codes(units: VerifierUnit[], text: string, question = Q): string[] {
  const result = verifyClaimSupport(input(units, text, question));
  return result.ok ? [] : result.codes;
}

const U1 = unit("SO 60", "u60", "(1) The Speaker may suspend the sitting.\n(2) The Clerk may sign the record.");
const U3 = unit("SO 61", "u61", "(1) The sitting may be suspended.\n(2) The Clerk may sign the record.");
const U4 = unit("SO 62", "u62", "(1) The Speaker may\u2014\n(a) suspend the sitting; or\n(b) adjourn the House.");
const U5 = unit("SO 63", "u63", "(1) During grave disorder in the House\u2014\n(a) the Clerk may suspend the reading; and\n(b) the Speaker may suspend the sitting.");
const U7 = unit("SO 65", "u65", "(1) To the member, the Clerk then gives a copy of the notice.");
const U9 = unit("SO 66", "u66", "(1) The Speaker may adjourn the House. The Clerk may suspend the sitting after the Speaker leaves.");

test("HL-01: the cited leaf grants to the asked actor: PASS", () => {
  assert.deepEqual(codes([U1], "The Speaker may suspend the sitting [SO 60(1)].", "May the Speaker suspend the sitting?"), []);
});

test("HL-02: a sibling leaf names another holder; the cited leaf holder matches: PASS, no holder_other", () => {
  assert.deepEqual(codes([U1], "The Speaker may suspend the sitting [SO 60].", "May the Speaker suspend the sitting?"), []);
  assert.deepEqual(codes([U1], "The Speaker may suspend the sitting [SO 60(1)]."), []);
});

test("HL-03: an agentless cited leaf never imports a sibling holder", () => {
  assert.deepEqual(codes([U3], "The Speaker may suspend the sitting [SO 61(1)].", "May the Speaker suspend the sitting?"), ["verify_no_witness"]);
  assert.deepEqual(codes([U3], "The sitting may be suspended [SO 61].", "May the Speaker suspend the sitting?"), ["verify_holder_asked"]);
});

test("HL-04: a lead-in holder governs its own item; unpinned cites still meet the list rule", () => {
  assert.deepEqual(codes([U4], "The Speaker may suspend the sitting [SO 62(1)(a)]."), []);
  assert.deepEqual(codes([U4], "The Speaker may suspend the sitting [SO 62(1)]."), ["verify_qual_dropped"]);
  assert.deepEqual(codes([U4], "The Speaker may suspend the sitting [SO 62]."), ["verify_qual_dropped"]);
});

test("HL-05: the covering item, not the first same-verb clause, gives the paragraph holder", () => {
  const claim = { proposition: "During grave disorder in the House, the Speaker may suspend the sitting.", isFirstBottomLine: false };
  const paragraph = (witnessCandidates(U5, "SO 63(1)") ?? []).find((span) => span.kind === "paragraph");
  assert.ok(paragraph);
  assert.equal(checkHolder(claim, paragraph, Q), null, "was verify_holder_other at 6fc01c68 (first-wins clause)");
  // The verdict at (1) is the list rule, not the holder; pinned to the item it serves.
  assert.deepEqual(codes([U5], "During grave disorder in the House, the Speaker may suspend the sitting [SO 63(1)]."), ["verify_qual_dropped"]);
  assert.deepEqual(codes([U5], "During grave disorder in the House, the Speaker may suspend the sitting [SO 63(1)(b)]."), []);
});

test("HL-06: giving the sibling item act to the asked actor withholds holder_other", () => {
  assert.deepEqual(codes([U5], "During grave disorder in the House, the Speaker may suspend the reading [SO 63(1)]."), ["verify_holder_other"]);
  const swapped = unit("SO 64", "u64", "(1) During grave disorder in the House\u2014\n(a) the Speaker may suspend the sitting; and\n(b) the Clerk may suspend the reading.");
  assert.deepEqual(codes([swapped], "During grave disorder in the House, the Speaker may suspend the reading [SO 64(1)]."), ["verify_holder_other"],
    "order-independent: at 6fc01c68 this order passed the holder check");
});

test("HL-07: a no-modal sentence with a fronted recipient reads the grammatical subject: PASS", () => {
  assert.deepEqual(codes([U7], "The Clerk gives the member a copy of the notice [SO 65(1)]."), []);
});

test("HL-08: roles reversed on a no-modal sentence withholds holder_other", () => {
  assert.deepEqual(codes([U7], "The member gives the Clerk a copy of the notice [SO 65(1)]."), ["verify_holder_other"]);
});

test("HL-09: the trace code is the verdict code, holder_other", () => {
  const traced = verifyClaimSupportTraced(input([U9], "The Speaker may suspend the sitting [SO 66(1)].", Q));
  assert.equal(traced.result.ok, false);
  assert.deepEqual(traced.result.ok ? [] : traced.result.codes, ["verify_holder_other"]);
  assert.equal(traced.segments.length, 1);
  assert.equal(traced.segments[0].traceCode, "verify_holder_other");
  assert.deepEqual(traced.segments[0].spans.map((span) => span.code), ["verify_no_witness", "verify_holder_other"]);
});

test("HL-09 two-leaf variant: the Clerk act in a sibling leaf, cited to the whole order: holder_other in verdict and trace", () => {
  const U9B = unit("SO 69", "u69", "(1) The Speaker may adjourn the House.\n(2) The Clerk may suspend the sitting after the Speaker leaves.");
  const traced = verifyClaimSupportTraced(input([U9B], "The Speaker may suspend the sitting [SO 69].", Q));
  assert.deepEqual(traced.result.ok ? [] : traced.result.codes, ["verify_holder_other"]);
  assert.equal(traced.segments.length, 1);
  assert.equal(traced.segments[0].code, "verify_holder_other");
  assert.equal(traced.segments[0].traceCode, "verify_holder_other");
  assert.deepEqual(traced.segments[0].spans.map((span) => span.code), ["verify_no_witness", "verify_holder_other"]);
});

test("per-span codes are reported for every claim, codes only (PX-12)", () => {
  const traced = verifyClaimSupportTraced(input([U5], "During grave disorder in the House, the Speaker may suspend the reading [SO 63(1)].", Q));
  const segment = traced.segments[0];
  assert.ok(segment.spans.length >= 4);
  assert.ok(segment.spans.some((span) => span.kind === "paragraph" && span.code === "verify_holder_other"));
  assert.equal(segment.traceCode, "verify_holder_other");
  for (const span of segment.spans) assert.deepEqual(Object.keys(span).sort(), ["citation", "code", "kind"]);
  const plain = verifyClaimSupport(input([U5], "During grave disorder in the House, the Speaker may suspend the reading [SO 63(1)].", Q));
  assert.deepEqual(traced.result, plain, "the traced verdict equals the untraced verdict");
});

test("two clauses with the same verb and different holders in one span are unparsed, never first-wins", () => {
  const both = unit("SO 67", "u67", "(1) The Clerk may suspend the reading and the Speaker may suspend the sitting.");
  assert.deepEqual(codes([both], "The Speaker may suspend the reading and the sitting [SO 67(1)]."), ["verify_holder_null_parse"]);
});

test("the no-modal subject read: fronted phrases skipped, a non-actor subject is unparsed, no actor is neutral", () => {
  assert.deepEqual(subjectHolder("To the member, the Clerk then gives a copy."), { kind: "named", actors: [{ head: "clerk", pre: [] }], joint: false });
  assert.deepEqual(subjectHolder("The notice is given to the member by the Clerk."), { kind: "unparsed" });
  assert.deepEqual(subjectHolder("The sitting stands suspended."), { kind: "none" });
  const joint = subjectHolder("The Speaker and the Clerk sign the record.");
  assert.equal(joint.kind, "named");
  assert.equal(joint.kind === "named" && joint.joint, true);
});

test("known matching defects fixed: plural -tion stem and macrons", () => {
  assert.equal(lemma("questions"), lemma("question"));
  assert.equal(lemma("nominations"), lemma("nomination"));
  assert.equal(covers({ proposition: "A M\u0101ori member may speak." }, { text: "A Maori member may speak." }), true);
  assert.ok(contentLemmas("M\u0101ori").has(lemma("maori")));
});
