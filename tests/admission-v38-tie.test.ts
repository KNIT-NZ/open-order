// Admission head: v38 exclusion-first (C1), the v38 tie Step A (2A) and the
// default-off 2B same-operative-rule tie. All units are CONSTRUCTED or quote
// public Standing Orders text from tests/fixtures/so-pack.json.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { deriveObligations, selectorAdmissionForTest as T } from "../lib/v5-17-semantic-selector.js";

const pack = JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ citation_label: string; content: string; heading: string; path: string[] }>;
};
const byLabel = new Map(pack.sections.map((section) => [section.citation_label, section]));
function paragraph(label: string, number: string): string {
  const whole = byLabel.get(label)!.content;
  return whole.split(/\n\s*(?=\(\d+[A-Za-z]*\)\s)/).find((part) => part.trim().startsWith(`(${number})`))!.trim();
}

let seq = 0;
type Unit = { result: { sectionId: string; citationLabel: string; heading: string; path: string[]; documentCorpus: string; rank: number; sectionContent: string }; maxRank: number; sources: never[] };
function unit(label: string, heading: string, body: string, options: { corpus?: string; path?: string[] } = {}): Unit {
  return {
    result: {
      sectionId: `constructed-${++seq}`, citationLabel: label, heading, path: options.path ?? ["CONSTRUCTED chapter"],
      documentCorpus: options.corpus ?? "standing_orders", rank: 0.5, sectionContent: body,
    },
    maxRank: 0.5, sources: [],
  };
}
function real(label: string, number?: string): Unit {
  const section = byLabel.get(label)!;
  return unit(number ? `${label}(${number})` : label, section.heading, number ? paragraph(label, number) : section.content, { path: section.path });
}
const labels = (selection: Array<{ candidate: Unit }>) => selection.map((item) => item.candidate.result.citationLabel);

// CONSTRUCTED. The asking actor carries the restriction, so the member unit passes C7.
const Q = "Can a member who has given a notice of motion withdraw the notice of motion before the motion is called?";
const Q_PLAIN = "Can a member withdraw a notice of motion before the motion is called?";
const H = "Withdrawal of notice of motion";
const MEM = "A member who has given a notice of motion may withdraw the notice of motion before the motion is called.";
const BIZ = "The Business Committee, on the request of a member, may withdraw a notice of motion before the motion is called.";

function cases(): Array<[string, string, Unit[]]> {
  return [
    ["1 member + different body (comma clause)", Q, [unit("SO 940", H, MEM), unit("SO 941", H, BIZ)]],
    ["1b C7: plain member question", Q_PLAIN, [unit("SO 940", H, MEM), unit("SO 941", H, BIZ)]],
    ["2 both member, unlinked, same text", Q, [unit("SO 942", H, MEM), unit("SO 943", H, MEM)]],
    ["3 both different body", Q, [unit("SO 944", H, BIZ), unit("SO 945", H, BIZ.replace("Business Committee", "Clerk"))]],
    ["4 linked family, all equal", Q, [unit("SO 950", H, MEM), unit("SO 950(2)", H, MEM)]],
    ["5 same key, modal differs", Q, [unit("SO 951(1)", H, MEM), unit("SO 951(1)", H, MEM.replace("may withdraw", "must withdraw"))]],
    ["6 same key, polarity differs", Q, [unit("SO 952(1)", H, MEM), unit("SO 952(1)", H, `No ${MEM.slice(2)}`)]],
    ["7 same key, numbers differ", Q, [unit("SO 953(1)", H, MEM.replace("before the motion is called", "within 2 days")), unit("SO 953(1)", H, MEM.replace("before the motion is called", "within 3 days"))]],
    ["8 same key, object differs", Q, [unit("SO 954(1)", H, MEM), unit("SO 954(1)", H, MEM.replace("withdraw the notice of motion", "withdraw an amendment"))]],
    ["9 same key, condition differs", Q, [unit("SO 955(1)", H, MEM), unit("SO 955(1)", H, MEM.replace("before the motion", "unless the motion"))]],
    ["10 second grantee unparseable", Q, [unit("SO 956", H, MEM), unit("SO 957", H, "Withdrawal of a notice of motion by the member who gave it may occur at any time before the motion is called.")]],
    ["11 different-body unit is the only witness", Q, [unit("SO 958", H, BIZ)]],
  ];
}
function run(options?: { sameRuleTie: boolean }) {
  return cases().map(([name, question, candidates]) => {
    const obligations = deriveObligations(question, ["permission"]);
    const out = options ? T.v38EvidenceAdmission(question, candidates, obligations, [], options) : T.v38EvidenceAdmission(question, candidates, obligations, []);
    return [name, out.reason, labels(out.selected), out.tieResolution];
  });
}
// Pinned: the outputs with the 2B branch absent (main + grantee fix + exclusion-first + Step A).
const OFF_TABLE = [
  ["1 member + different body (comma clause)", "direct_source_recovered", ["SO 940"], null],
  ["1b C7: plain member question", "no_direct_witness", [], null],
  ["2 both member, unlinked, same text", "ambiguous_direct_witness", [], null],
  ["3 both different body", "no_direct_witness", [], null],
  ["4 linked family, all equal", "ambiguous_direct_witness", [], null],
  ["5 same key, modal differs", "ambiguous_direct_witness", [], null],
  ["6 same key, polarity differs", "ambiguous_direct_witness", [], null],
  ["7 same key, numbers differ", "ambiguous_direct_witness", [], null],
  ["8 same key, object differs", "ambiguous_direct_witness", [], null],
  ["9 same key, condition differs", "ambiguous_direct_witness", [], null],
  ["10 second grantee unparseable", "direct_source_recovered", ["SO 956"], null],
  ["11 different-body unit is the only witness", "no_direct_witness", [], null],
];

test("switch off equals no 2B", () => {
  assert.equal(T.sameRuleTieDefault, false);
  assert.deepEqual(run(), OFF_TABLE);
  assert.deepEqual(run({ sameRuleTie: false }), OFF_TABLE);
});

test("switch on: only case 4 changes, and one unit (the deepest paragraph) is admitted", () => {
  const on = run({ sameRuleTie: true });
  const expected = OFF_TABLE.map((row) => row[0] === "4 linked family, all equal"
    ? ["4 linked family, all equal", "direct_source_recovered", ["SO 950(2)"], "step_b"] : row);
  assert.deepEqual(on, expected);
});

test("C1 exclusion-first drops a different-body witness before any tie test", () => {
  const [, question, candidates] = cases()[0];
  const obligations = deriveObligations(question, ["permission"]);
  assert.deepEqual(candidates.map((item) => T.v38ExclusionReason(question, item, obligations)), [null, "grantee-scope"]);
});

test("AP-01 and AP-52: a lone different-body witness is never recovered by v38", () => {
  for (const [question, candidate] of [
    ["Can a select committee appoint members to serve on itself?", real("SO 186", "3")],
    ["Can the House meet during oral questions?", real("SO 196", "1")],
  ] as const) {
    const obligations = deriveObligations(question, ["permission"]);
    assert.equal(T.v38ExclusionReason(question, candidate, obligations), "grantee-scope", question);
    const out = T.v38EvidenceAdmission(question, [candidate], obligations, []);
    assert.deepEqual(labels(out.selected), [], question);
  }
});

test("AP-24: a universal negative is not grantee-checked (stays on the prohibitive path)", () => {
  const question = "Can a member move an amendment to a suspension motion?";
  const obligations = deriveObligations(question, ["permission"]);
  assert.equal(T.v38ExclusionReason(question, real("SO 4", "4"), obligations), null);
});

test("v39: exclusion-first runs before the v39 admit", () => {
  const question = "Can a member appoint members to serve on each select committee and fill a vacancy in the membership?";
  const obligations = deriveObligations(question, ["permission"]);
  const candidate = real("SO 186", "3");
  assert.equal(T.v38ExclusionReason(question, candidate, obligations), "grantee-scope");
  const out = T.v39EvidenceAdmission(question, [candidate], obligations, [], 4);
  assert.deepEqual(labels(out.selected), []);
});

test("Step A resolves a v38 tie only on a question-named heading term", () => {
  const question = "Can a member who has given a notice of motion withdraw the notice of motion before the urgency motion is called?";
  const obligations = deriveObligations(question, ["permission"]);
  // Same heading (so the v38 scores tie); the context term sits in the path only.
  const tied = [unit("SO 970", H, MEM, { path: ["CONSTRUCTED chapter", "Urgency"] }), unit("SO 971", H, MEM, { path: ["CONSTRUCTED chapter", "Estimates"] })];
  const out = T.v38EvidenceAdmission(question, tied, obligations, []);
  assert.deepEqual([out.reason, labels(out.selected), out.tieResolution], ["direct_source_recovered", ["SO 970"], "step_a"]);
});

test("AP-49 / M25: Step A never prefers SO 212A(1) over the SO 338C(2) exception", () => {
  const question = "Can members use remote participation in select committee proceedings?";
  const tied = [real("SO 212A", "1"), real("SO 338C", "2")].map((candidate) => ({ candidate, witness: { score: 0.6, headings: 1, witness: 4 } }));
  const raw = T.v391ContextualTieWitness(question, tied);
  assert.equal(raw?.candidate.result.citationLabel, "SO 212A(1)", "the bare tie-breaker would pick the general rule");
  assert.equal(T.v38StepA(question, tied), null);
});

test("AP-50 / M26: a path or heading word absent from the question never resolves a tie", () => {
  const question = "Can a member question a witness?";
  const tied = [real("SO 228", "2"), unit("SO 975(2)", "General rule", paragraph("SO 228", "2"), { path: ["Chapter 3", "General"] })]
    .map((candidate) => ({ candidate, witness: { score: 0.6, headings: 1, witness: 4 } }));
  assert.equal(T.v391ContextualTieWitness(question, tied), null);
});

// 2B predicate. Every case is a forced pair; the predicate is reached through the test export only.
const same = (a: Unit, b: Unit, question = Q, context = {}) => T.v38SameOperativeRule({ candidate: a }, { candidate: b }, question, context);

test("2B positive control: identical ancestor and descendant text", () => {
  assert.equal(same(unit("SO 950", H, MEM), unit("SO 950(2)", H, MEM)), true);
});

test("2B rule key: siblings, other corpus, 1 vs 1A, definitions, revoked stubs and different rules never link", () => {
  assert.equal(same(unit("SO 960(1)", H, MEM), unit("SO 960(2)", H, MEM)), false, "siblings");
  assert.equal(same(unit("SO 961", H, MEM), unit("SR 961", H, MEM, { corpus: "speakers_rulings" })), false, "corpus");
  assert.equal(same(unit("SO 961", H, MEM, { corpus: "speakers_rulings" }), unit("SO 961(1)", H, MEM)), false, "same label, other corpus");
  assert.equal(same(unit("SO 962(1)", H, MEM), unit("SO 962(1A)", H, MEM)), false, "1 vs 1A");
  assert.equal(same(unit("SO 3", "Definitions", MEM), unit("SO 3(1)", "Definitions", MEM)), false, "definition");
  const stub = "(4) [Revoked \u2013 see Standing Order 300(1A)(a)]";
  assert.equal(same(unit("SO 963(4)", H, stub), unit("SO 963(4)", H, stub)), false, "revoked stub");
  assert.equal(same(unit("SO 964", H, MEM), unit("SO 965", H, MEM)), false, "different rules, same text");
});

test("2B conjuncts: verb, grantee, modal, polarity, numbers, rejections", () => {
  const pair = (other: string) => same(unit("SO 966(1)", H, MEM), unit("SO 966(1)", H, other));
  assert.equal(pair(MEM.replace("may withdraw the notice", "may cancel the notice")), false, "verb");
  const both = "Can a member who has given a notice of motion withdraw or cancel the notice of motion before the motion is called?";
  assert.equal(same(unit("SO 966(1)", H, MEM), unit("SO 966(1)", H, MEM.replace("may withdraw the notice", "may cancel the notice")), both), false, "verb, both verbs asked");
  assert.equal(pair(MEM.replace("A member who has given", "A Minister who has given")), false, "grantee");
  assert.equal(pair(MEM.replace("may withdraw", "must withdraw")), false, "modal");
  assert.equal(pair(`No ${MEM.slice(2)}`), false, "polarity");
  assert.equal(pair(MEM.replace("may withdraw", "may not withdraw")), false, "polarity, definite subject");
  const days = (n: number) => MEM.replace("before the motion is called", `within ${n} days`);
  assert.equal(same(unit("SO 966(1)", H, days(2)), unit("SO 966(1)", H, days(3))), false, "numbers");
  const a = unit("SO 966(1)", H, MEM);
  const b = unit("SO 966(1)", H, MEM);
  assert.equal(same(a, b), true);
  assert.equal(same(a, b, Q, { rejectedIds: new Set([b.result.sectionId]) }), false, "rejection");
});

test("2B DL ruling: exact object equality (case 8) and exact condition-marker equality (case 9)", () => {
  const base = unit("SO 967(1)", H, MEM);
  assert.equal(same(base, unit("SO 967(1)", H, MEM.replace("withdraw the notice of motion", "withdraw an amendment"))), false, "object");
  assert.equal(same(base, unit("SO 967(1)", H, MEM.replace("before the motion", "unless the motion"))), false, "before vs unless");
});

test("2B grantee sets compare by equality, not intersection (BM-11)", () => {
  const active = "Can a member withdraw the notice of motion?";
  const twoActive = "A member or a Minister may withdraw the notice of motion.";
  const oneActive = "A member may withdraw the notice of motion.";
  assert.equal(same(unit("SO 968(2)", H, twoActive), unit("SO 968(2)", H, oneActive), active), false, "member or Minister vs member");
  const question = "Can the Speaker present a paper to the House?";
  const both = "A paper may be presented to the House by the Speaker or by a Minister.";
  const one = "A paper may be presented to the House by the Speaker.";
  assert.equal(same(unit("SO 968(1)", "Presentation of papers", both), unit("SO 968(1)", "Presentation of papers", one), question), false);
});

test("2B extended markers over the whole unit (A4, BM-03, BM-04)", () => {
  const question = "Can a member participate remotely in a committee meeting?";
  const subject = "Subject to paragraph (2), a member may participate remotely in a committee meeting.";
  const despite = "Despite paragraph (2), a member may participate remotely in a committee meeting.";
  assert.equal(same(unit("SO 969(1)", H, subject), unit("SO 969(1)", H, despite), question), false, "subject to vs despite");
  const nominate = "A member may nominate another member for election as Speaker. A nomination must be seconded.";
  const nominateQ = "Can a member nominate another member for election as Speaker?";
  assert.equal(same(unit("SO 969(2)", H, nominate), unit("SO 969(2)", H, nominate), nominateQ), true, "control");
  assert.equal(same(unit("SO 969(2)", H, nominate), unit("SO 969(2)", H, nominate.replace("seconded.", "seconded unless the House agrees otherwise.")), nominateQ), false, "second sentence");
});

test("2B null operative clauses never compare equal (A9, BM-08)", () => {
  assert.equal(same(unit("SO 977(1)", H, MEM), unit("SO 977(1)", H, MEM), "Can a member speak in the debate?"), false);
});

test("2B numbers as value, unit and anchor; paragraph references are not numbers (A7, BM-05, BM-06)", () => {
  const question = "Can the committee report within 15 sitting days?";
  const plain = "The committee may report within 15 sitting days.";
  const anchored = "The committee may report within 15 sitting days of the presentation.";
  assert.equal(same(unit("SO 976(4)", H, plain), unit("SO 976(4)", H, anchored), question), false);
  assert.deepEqual([...T.v38NumberFacts("A sitting postponed under paragraph (3) within 2 days.")], [...T.v38NumberFacts("A sitting postponed under paragraph (4) within 2 days.")]);
});

test("2B ancestor qualification outside the descendant blocks the link (A2: BP-01, 02, 06, 12, 14, 15)", () => {
  const pairs: Array<[string, string, string]> = [
    ["SO 212A", "1", "Can a member in the precincts on a sitting day join a committee remotely?"],
    ["SO 300", "5", "Can a select committee recommend a substantive amendment to an Act the bill does not amend?"],
    ["SO 55", "4", "Can the Speaker postpone the next sitting by six weeks?"],
    ["SO 17", "1", "Can a member nominate another member for election as Speaker?"],
    ["SO 196", "2", "Can the Privileges Committee meet during a sitting of the House?"],
    ["SO 381", "2", "Can the Speaker present a paper in the House?"],
  ];
  for (const [label, number, question] of pairs) {
    assert.equal(same(real(label), real(label, number), question), false, `${label} vs ${label}(${number})`);
  }
  // CONSTRUCTED BP-01 shape: other operative text in the ancestor, no condition marker.
  const first = "(1) A member who has given a notice of motion may withdraw the notice of motion.";
  const ancestor = `${first}\n(2) The Clerk must record the withdrawal in the journal.`;
  assert.equal(same(unit("SO 978", H, first), unit("SO 978(1)", H, first), Q), true, "control: no remainder");
  assert.equal(same(unit("SO 978", H, ancestor), unit("SO 978(1)", H, first), Q), false, "operative remainder");
});

test("2B: an SR unit never links to the SO it cites (BM-12)", () => {
  const ruling = "Under Standing Order 950, a member who has given a notice of motion may withdraw the notice of motion before the motion is called.";
  assert.equal(same(unit("SR 12/3", H, ruling, { corpus: "speakers_rulings" }), unit("SO 950", H, MEM)), false);
});

test("2B list items never link to their chapeau (A6, BM-09: BP-04, BP-05)", () => {
  const whole = real("SO 129");
  const item = unit("SO 129(a)", whole.result.heading, "(a) may speak a further time, but");
  assert.equal(same(whole, item, "Can a member speak again after an amendment has been moved?"), false);
  // CONSTRUCTED degenerate chapeau: the parent holds only the item, so A2 passes and A6 alone decides.
  const text = "(a) a member who has given a notice of motion may withdraw the notice of motion";
  assert.equal(same(unit("SO 979(1)", H, text), unit("SO 979(1)(a)", H, text), Q), false);
});
