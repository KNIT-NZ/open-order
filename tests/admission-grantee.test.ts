// Admission head, Change 1 (grantee parse) and Changes 3/5 (debug-only fields).
// All units and questions are CONSTRUCTED. Search and models are not called.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { collectRejectionKeys, powerGrantedToDifferentBody, selectOverlookedCandidates } from "../lib/procedural-mechanisms.js";
import { selectV517AuthorityPack } from "../lib/v5-17-semantic-selector.js";

function result(sectionId: string, citationLabel: string, heading: string, sectionContent: string, rank = 0.9) {
  return {
    sectionId, sectionKey: sectionId, citationLabel, heading, path: ["CONSTRUCTED chapter"], pathText: "CONSTRUCTED chapter",
    documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, rank, sectionRank: rank, pathRank: 0, bodyRank: 0, chunkRank: null,
    clusterSupportCount: 1, sectionContent,
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}
function setEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
async function pack(question: string, rows: ReturnType<typeof result>[]) {
  return selectV517AuthorityPack({
    question,
    plannerRelations: ["permission"],
    searches: [{ query: question, corpus: "standing_orders", provenance: "planner", results: [] }],
    searchProceduralAuthorities: async () => ({ results: rows, total: rows.length }),
  });
}
async function withSmoke<T>(on: boolean, run: () => Promise<T>): Promise<T> {
  const saved = [process.env.OPEN_ORDER_SMOKE, process.env.NODE_ENV, process.env.VERCEL_ENV];
  setEnv("OPEN_ORDER_SMOKE", on ? "1" : undefined);
  setEnv("NODE_ENV", "test");
  setEnv("VERCEL_ENV", undefined);
  try { return await run(); } finally {
    setEnv("OPEN_ORDER_SMOKE", saved[0]); setEnv("NODE_ENV", saved[1]); setEnv("VERCEL_ENV", saved[2]);
  }
}

const QUESTION = "Can a member withdraw a notice of motion before the motion is called?";
const FA_N4 = result("sec-fa-n4", "SO 941", "Withdrawal of notice of motion",
  "The Business Committee, on the request of a member, may withdraw a notice of motion before the motion is called.");

test("FA-N4: a different body named before a comma clause is not served as a member power", async () => {
  assert.equal(powerGrantedToDifferentBody("member", FA_N4.sectionContent, { question: QUESTION }), true);
  const selection = await pack(QUESTION, [FA_N4]);
  assert.deepEqual(selection.finalAuthorities.map((item) => item.citationLabel), []);
});

test("grantee-scope does not enter rejection keys (non-blocking for recovery)", async () => {
  const selection = await withSmoke(true, () => pack(QUESTION, [FA_N4]));
  assert.deepEqual(selection.admissionDebug?.silentIneligible.map((item) => [item.citationLabel, item.reason]), [["SO 941", "grantee-scope"]]);
  assert.equal((selection.rejectedAuthorities ?? []).some((item) => item.sectionId === FA_N4.sectionId), false);
  const rejectedKeys = collectRejectionKeys({ selectorRejections: selection.rejectedAuthorities ?? [] });
  const pool = selectOverlookedCandidates({ pool: [FA_N4], rejectedKeys, admittedIds: [] });
  assert.deepEqual(pool.map((item: { sectionId: string }) => item.sectionId), [FA_N4.sectionId]);
});

test("debug fields are absent with the switch off, and served output is identical either way (AP-30, AP-55)", async () => {
  const rows = [FA_N4, result("sec-member", "SO 940", "Withdrawal of notice of motion",
    "A member who has given a notice of motion may withdraw the notice of motion before the motion is called.")];
  const off = await withSmoke(false, () => pack(QUESTION, rows));
  const on = await withSmoke(true, () => pack(QUESTION, rows));
  assert.equal("admissionDebug" in off, false);
  assert.ok(on.admissionDebug);
  const served = (value: Record<string, unknown>) => {
    const copy = { ...value };
    delete copy.admissionDebug;
    delete copy.officeFiltered;
    return copy;
  };
  assert.deepEqual(served(on as never), served(off as never));
  const text = JSON.stringify(on.admissionDebug);
  for (const row of rows) assert.equal(text.includes(row.sectionContent.slice(0, 30)), false, "no body text in debug fields");
  assert.equal(text.includes(QUESTION.slice(0, 30)), false, "no question text in debug fields");
  assert.equal(JSON.stringify(off).includes("grantee-scope"), false, "no internal code in served output");
});

test("Change 3: packSource and the unmasked reasons; evidenceAdmission keeps its masking", async () => {
  const empty = await withSmoke(true, () => pack(QUESTION, [FA_N4]));
  assert.equal(empty.admissionDebug?.packSource, "empty");
  assert.equal(empty.evidenceAdmission, empty.admissionDebug?.directAdmission);
  assert.equal(typeof empty.admissionDebug?.operativeAdmission, "string");
});

test("AP-31: the route reads the new fields only into the smoke-gated debug object", () => {
  const route = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  assert.equal(route.match(/v517Selection\.admissionDebug/g)?.length, 6);
  assert.equal(route.match(/v517Selection\.evidenceAdmission/g)?.length, 2);
  assert.equal(/operativeAdmission\s*===|packSource\s*===|directAdmission\s*===/.test(route), false);
  assert.match(route, /admissionDebugTrace = smokeDiagnosticsEnabled\(\) && v517Selection\.admissionDebug/);
  const traceBlock = route.slice(route.indexOf("const trace = {"), route.indexOf("const trace = {") + 1200);
  assert.equal(traceBlock.includes("admissionDebug"), false, "never in the trace object");
});

// CONSTRUCTED sweep re-measured in the build (fix proposal section 1, addendum section 3).
const ACTORS = ["member", "minister", "chairperson", "committee"];
const OBJECTS = ["a notice of motion", "the amendment", "a question", "the report", "a petition"];
const VERBS = ["withdraw", "lodge", "present", "amend"];
const OTHERS: Record<string, string> = { member: "Business Committee", minister: "Speaker", chairperson: "Clerk", committee: "Minister" };
function tally(make: (a: string, v: string, o: string) => [string, string] | null) {
  let fires = 0;
  let total = 0;
  for (const a of ACTORS) for (const v of VERBS) for (const o of OBJECTS) {
    const pair = make(a, v, o);
    if (!pair) continue;
    total++;
    if (powerGrantedToDifferentBody(a, pair[1], { question: pair[0] })) fires++;
  }
  return [fires, total];
}
test("sweep: same actor never ruled out unless the asking actor lacks the restriction (C7); different bodies always caught", () => {
  const plain = (a: string, v: string, o: string) => `Can a ${a} ${v} ${o}?`;
  assert.deepEqual(tally((a, v, o) => [plain(a, v, o), `A ${a} may ${v} ${o}.`]), [0, 80]);
  assert.deepEqual(tally((a, v, o) => [plain(a, v, o), `With the leave of the House, ${o} may be ${v}ed by the ${a}.`]), [0, 80]);
  assert.deepEqual(tally((a, v, o) => [plain(a, v, o), `A ${a} who has given ${o} may ${v} it.`]), [80, 80]);
  assert.deepEqual(tally((a, v, o) => [`Can a ${a} who has given ${o} ${v} it?`, `A ${a} who has given ${o} may ${v} it.`]), [0, 80]);
  assert.deepEqual(tally((a, v, o) => [`Can the ${a} in charge of ${o} ${v} it?`, `Any ${a} in charge of ${o} may ${v} it at any time before the question is put.`]), [0, 80]);
  assert.deepEqual(tally((a, v, o) => [plain(a, v, o), `Any ${a} in charge of ${o} may ${v} it at any time before the question is put.`]), [80, 80]);
  const different = [
    (a: string, v: string, o: string) => `The ${OTHERS[a]} may ${v} ${o}.`,
    (a: string, v: string, o: string) => `The ${OTHERS[a]}, on the request of a ${a}, may ${v} ${o}.`,
    (a: string, v: string, o: string) => `${o[0].toUpperCase()}${o.slice(1)} may be ${v}ed by the ${OTHERS[a]}.`,
    (a: string, v: string, o: string) => `Another ${a} may ${v} ${o}.`,
    (a: string, v: string, o: string) => `The ${OTHERS[a]} who receives ${o} may ${v} it.`,
  ];
  for (const form of different) assert.deepEqual(tally((a, v, o) => [plain(a, v, o), form(a, v, o)]), [80, 80]);
});

// CONSTRUCTED guard edge cases, one per parse rule (C5, C7, C8, C10).
const fires = (actor: string, source: string, question: string) => powerGrantedToDifferentBody(actor, source, { question });
test("C5: by leave of is not a by-actor, so an only-by-leave passive stays a limiting passive", () => {
  assert.equal(fires("member", "A notice of motion may be withdrawn only by leave of the House.", "Can a member withdraw a notice of motion?"), false);
});
test("C10: by + gerund is a qualifier, not a by-actor", () => {
  assert.equal(fires("clerk", "A paper may be presented to the House by a Minister by notifying the Clerk.", "Can the Clerk present a paper to the House?"), true);
});
test("C10: a participle + by phrase (approved by) is a qualifier, not a by-actor", () => {
  assert.equal(fires("committee", "A report may be presented to the House by a Minister when approved by the committee.", "Can a committee present a report to the House?"), true);
});
test("C8: an embedded as-may clause is not a main modal", () => {
  assert.equal(fires("member", "A member may speak on such matters as may be determined by the Business Committee.", "Can a member raise a matter?"), false);
});
test("C7: a restriction is met only by the asking actor phrase, every noun and in charge of included", () => {
  const source = "The member in charge of a bill may move that the committee report progress and sit again presently.";
  assert.equal(fires("member", source, "Can a member speaking on a bill move that the committee report progress and sit again presently?"), true);
  assert.equal(fires("member", source, "When the member in charge of a bill is absent, can another member move that the committee report progress and sit again presently?"), true);
  assert.equal(fires("member", source, "Can the member in charge of a bill move that the committee report progress and sit again presently?"), false);
});
test("C11: the presiding officer is not matched to a named office (SO 178(1) withheld)", async () => {
  const pack = JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as { sections: Array<{ citation_label: string; content: string }> };
  const so178 = pack.sections.find((section) => section.citation_label === "SO 178")!.content.split(/\n\s*(?=\(\d+\)\s)/)[0];
  assert.equal(fires("officer", so178, "During the committee, may the presiding officer suspend the proceedings?"), true);
  assert.equal(fires("chairperson", so178, "During the committee, may the chairperson temporarily suspend the proceedings?"), false);
});

// F-43 (CONSTRUCTED pools). When C11 excludes a bare-office unit for a qualified
// office question, the remaining unit is admitted only on a positive pass of its own.
test("F-43: Deputy Speaker question over {bare-Speaker unit, SO 43} abstains", async () => {
  const question = "Can the Deputy Speaker order a member to withdraw from the House?";
  const bare = result("sec-90", "SO 90", "Disorderly conduct", "The Speaker may order any member whose conduct is highly disorderly to withdraw immediately from the House.", 0.99);
  const so43 = result("sec-43", "SO 43", "Strangers withdraw", "If the House resolves that strangers be ordered to withdraw, all strangers must leave the galleries.", 0.5);
  const selection = await pack(question, [bare, so43]);
  assert.deepEqual(selection.finalAuthorities.map((item) => item.citationLabel), []);
  const debug = await withSmoke(true, () => pack(question, [bare, so43]));
  assert.ok(debug.admissionDebug?.silentIneligible.some((item) => item.citationLabel === "SO 43" && item.reason === "office-partner"));
});
test("F-43 control: a partner that grants the asked office is still admitted", async () => {
  const question = "Can the Deputy Speaker order a member to withdraw from the House?";
  const bare = result("sec-90", "SO 90", "Disorderly conduct", "The Speaker may order any member whose conduct is highly disorderly to withdraw immediately from the House.", 0.99);
  const deputy = result("sec-990", "SO 990", "Deputy Speaker and disorderly conduct", "The Deputy Speaker may order any member whose conduct is highly disorderly to withdraw immediately from the House.", 0.5);
  const selection = await pack(question, [bare, deputy]);
  assert.deepEqual(selection.finalAuthorities.map((item) => item.citationLabel), ["SO 990"]);
});

// SO 116 check: a prohibition-only unit is not served on an unmatched verb.
test("SO 116 is not served for an interrupted-speech or speak-twice question, and still governs a reference question", async () => {
  const pack116 = JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as { sections: Array<{ citation_label: string; heading: string; content: string }> };
  const so116 = pack116.sections.find((section) => section.citation_label === "SO 116")!;
  assert.equal(fires("member", so116.content, "In the debate, may a member speak twice?"), true);
  assert.equal(fires("member", so116.content, "May a member whose speech was interrupted speak first when the debate resumes?"), true);
  assert.equal(fires("member", so116.content, "Can a member refer in a debate to a matter awaiting adjudication in a court?"), false);
  const row = result("sec-116", "SO 116", so116.heading, so116.content, 0.9);
  const selection = await pack("In the debate, may a member speak twice?", [row]);
  assert.deepEqual(selection.finalAuthorities.map((item) => item.citationLabel), []);
});

// C1 on the v39 path (CONSTRUCTED): a different-body unit with an operative witness is
// excluded before the v39 admit, with no qualified office in the question (so F-43 does not apply).
test("v39 exclusion-first: a member question does not take a Speaker power", async () => {
  const questions = [
    "Can a member order any member whose conduct is highly disorderly to withdraw immediately from the House?",
    "Can a member name any member whose conduct is grossly disorderly and call on the House to judge the conduct?",
  ];
  const rows = [
    result("sec-90", "SO 90", "Disorderly conduct", "The Speaker may order any member whose conduct is highly disorderly to withdraw immediately from the House.", 0.99),
    result("sec-91", "SO 91", "Naming of member", "The Speaker may name any member whose conduct is grossly disorderly and call on the House to judge the conduct of the member.", 0.99),
  ];
  for (const [index, question] of questions.entries()) {
    const selection = await pack(question, [rows[index]]);
    assert.deepEqual(selection.finalAuthorities.map((item) => item.citationLabel), [], question);
  }
});
