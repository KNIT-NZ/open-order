// Doctrine: act_attestation_unconfirmed stays unserved. An in-pack governing witness whose quote
// does not attest the asked act is withheld. Mocked, CONSTRUCTED inputs only; no provider, database or network.
import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { admitJudgedOverlooked, applyCodeAdmission, type V402Disposition, type V40Review } from "../lib/ai/scenario-adjudication";
import { EF_OK, answerDraft } from "./answer-route-harness";

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

const BODY_A = "The Speaker may order a member whose conduct is grossly disorderly to withdraw immediately from the House for the remainder of the sitting.";
const BODY_B = "A member who is named by the Speaker is suspended from the service of the House and may not enter the Chamber during the suspension period.";
const BODY_E = "A member directed by the Speaker to withdraw must leave the Chamber at once and may not return that day.";
const QA = "may order a member whose conduct is grossly disorderly to withdraw";
const QB = "is suspended from the service of the House";
const QE = "member directed by the Speaker to withdraw";

function unit(label: string, id: string, body: string): ProceduralSearchResult {
  return {
    sectionId: id, sectionKey: id, citationLabel: label, heading: "Disorderly conduct",
    path: ["Order in debate"], pathText: "Order in debate", documentSlug: "standing-orders",
    documentTitle: "Standing Orders", documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null,
    rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1,
    sectionContent: body,
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}
const A = unit("SO 90", "sA", BODY_A);
const B = unit("SO 91", "sB", BODY_B);
const E = unit("SO 94", "sE", BODY_E);

type Pick = { label: string; role: string; quote: string; actor?: boolean };
type Scenario = {
  results: ProceduralSearchResult[];
  codePack: ProceduralSearchResult[];
  adjudicator: Pick[] | "throw";
  recovery?: Pick[];
  elapseMs?: number;
  draftLabel?: string;
  action?: string;
  rejectClaims?: boolean;
  answers?: boolean;
};

const realNow = Date.now.bind(Date);
let offset = 0;
Date.now = () => realNow() + offset;

async function run(s: Scenario) {
  offset = 0;
  const calls: string[] = [];
  const recoveryPrompts: string[] = [];
  const proposal = (picks: Pick[]) => ({
    selected: picks.map((p) => ({ citationLabel: p.label, role: p.role, exactQuote: p.quote,
      actorMatches: p.actor ?? true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "constructed" })),
    remainingUncertainties: [], explanation: "constructed",
  });
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("mock");
    const ok = (value: unknown): T => {
      request.validate?.(value); request.onProviderAttempt?.({ model: "mock", outcome: "ok" }); return value as T;
    };
    const sys = request.systemInstruction;
    if (sys.includes("fresh bounded review")) { calls.push("recovery"); recoveryPrompts.push(request.prompt); return ok(proposal(s.recovery ?? [])); }
    if (sys.includes("PROCEDURAL SOURCE adjudicator")) {
      calls.push("adjudication");
      if (s.adjudicator === "throw") throw new Error("constructed outage");
      offset += s.elapseMs ?? 0;
      return ok(proposal(s.adjudicator));
    }
    if (sys.includes("ONLY planning targeted retrieval")) {
      calls.push("plan");
      return ok({ intent: "explain_rule", preferredCorpus: null, searchQueries: ["disorderly member withdraw"],
        salientTerms: ["withdraw"], notes: "constructed",
        situation: { kind: "incident", actor: "member", setting: "Chamber", action: s.action ?? "withdraw", affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: "Can the member be ordered out?",
          materialFacts: ["a member was ordered to withdraw"], verb: "withdraw", object: "member" } });
    }
    calls.push("check");
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({ claims: found.map((m) => ({ id: m[1], supported: !s.rejectClaims, reason: "checked" })),
      responsiveness: { answersUserQuestion: s.answers ?? true, reason: "fits", unaddressedParts: [] as string[] } });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("mock"); request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
    calls.push("draft");
    const label = s.draftLabel ?? s.codePack[0]?.citationLabel ?? "SO 1";
    return answerDraft([["Bottom line", [`The Speaker may order a grossly disorderly member to withdraw [${label}].`]]]);
  };
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const response = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", {
    method: "POST", body: JSON.stringify({ question: "A member was disorderly. Can the Speaker order them out?" }),
  }), {
    generateJson, streamText, loadEditionFacts: async () => EF_OK, loadHeadings: async () => [],
    searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
      query: "q", corpus: null, limit: 10, offset: 0, total: s.results.length, hasMore: false, results: s.results }),
    selectV517ProductionAuthorities: async () => ({
      finalAuthorities: s.codePack, prePruneLabels: [], selectedLabels: s.codePack.map((a) => a.citationLabel),
      prunedRedundant: [], minObligationCoverage: 1, allObligationsComplete: true,
      obligationDetails: [{ coverage: 1, complete: true }], candidateCount: s.results.length,
      evidenceAdmission: "constructed", rejectedAuthorities: [] }) as never,
  });
  const text = await response.text();
  offset = 0;
  let done: Record<string, any> = {};
  let diag: Record<string, any> = {};
  for (const block of text.split("\n\n")) {
    let ev = ""; const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) ev = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (ev === "done" && data.length) done = JSON.parse(data.join("\n"));
    if (ev === "diagnostics" && data.length) diag = JSON.parse(data.join("\n"));
  }
  const authorities = ((done.authorities ?? []) as Array<{ citationLabel: string | null; unconfirmed?: boolean }>)
    .map((a) => ({ label: a.citationLabel, unconfirmed: a.unconfirmed === true }));
  for (const a of authorities) {
    // A withheld answer keeps its entries with null labels; a null label serves nothing.
    if (a.label === null) {
      assert.ok(done.abstained !== false || done.answerState === "not_answered", "a null label only on a withheld answer");
      continue;
    }
    assert.ok(s.codePack.some((u) => u.citationLabel === a.label), `served ${a.label} outside the code pack`);
  }
  return {
    fallbackCode: done.fallbackCode as string, abstained: done.abstained as boolean,
    answerText: String(done.answerText ?? ""), statusLine: done.statusLine as { text: string; status: string; unansweredPart?: boolean },
    answerState: done.answerState, partial: (done.partial ?? []) as string[], authorities,
    shown: authorities.map((a) => a.label),
    status: diag?.selectorSummary?.scenarioAdjudication?.status as string, calls, recoveryPrompts,
    recoveryStatus: diag?.selectorSummary?.scenarioAdjudication?.recovery?.status as string,
    outcomes: (done.trace?.adjudication?.dossierOutcomes ?? []) as string[],
  };
}


const UNATTESTED = "withdraw";
const ATTESTED = "withdraw member";

test("withheld: an act-unconfirmed in-pack governing witness alone is not served", async () => {
  const r = await run({ results: [A, B], codePack: [A], recovery: [], action: UNATTESTED,
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.equal(r.abstained, true);
  assert.deepEqual(r.authorities, []);
  assert.equal(r.status, "v40_no_governing_witness");
  assert.ok(r.outcomes.includes("rejected:act_attestation_unconfirmed"));
  assert.ok(!r.outcomes.some((row) => row.startsWith("admitted:")));
  assert.ok(!r.answerText.includes("[SO 90]"));
});

test("control: the same witness with an attested act is served as before", async () => {
  const r = await run({ results: [A, B], codePack: [A], recovery: [], action: ATTESTED,
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }] });
  assert.equal(r.fallbackCode, "none");
  assert.equal(r.status, "v40_quoted_source_adjudication");
  assert.deepEqual(r.authorities, [{ label: "SO 90", unconfirmed: false }]);
  assert.equal(r.statusLine.status, "supported");
  assert.ok(r.outcomes.includes("admitted:verified_source_witness"));
});

test("control: no planner action means no act check; served as before", async () => {
  const r = await run({ results: [E, B], codePack: [E], recovery: [], action: "", draftLabel: "SO 94",
    adjudicator: [{ label: "SO 94", role: "governing", quote: QE }] });
  assert.equal(r.fallbackCode, "none");
  assert.deepEqual(r.authorities, [{ label: "SO 94", unconfirmed: false }]);
});

test("attested and unattested governing witnesses: only the attested one is served", async () => {
  const r = await run({ results: [A, B], codePack: [A, B], recovery: [], action: ATTESTED, draftLabel: "SO 90",
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }, { label: "SO 91", role: "governing", quote: QB }] });
  assert.equal(r.fallbackCode, "none");
  assert.equal(r.status, "v40_quoted_source_adjudication");
  assert.deepEqual(r.shown, ["SO 90"]);
  assert.ok(r.outcomes.includes("rejected:act_attestation_unconfirmed"));
});

test("an answer drafted on the withheld unit is not served even beside an attested witness", async () => {
  const r = await run({ results: [A, B], codePack: [A, B], recovery: [], action: ATTESTED, draftLabel: "SO 91",
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }, { label: "SO 91", role: "governing", quote: QB }] });
  assert.ok(!r.shown.includes("SO 91"));
  assert.ok(!r.answerText.includes("[SO 91]"));
});

// ---------- interaction with F3 ----------
test("F3: unattested in-pack governing plus verified in-pack qualification -> honest partial on the qualification only", async () => {
  const r = await run({ results: [A, E], codePack: [A, E], recovery: [], action: UNATTESTED, draftLabel: "SO 94",
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }, { label: "SO 94", role: "qualification", quote: QE }] });
  assert.equal(r.fallbackCode, "none");
  assert.deepEqual(r.authorities, [{ label: "SO 94", unconfirmed: true }]);
  assert.equal(r.statusLine.status, "partial");
  assert.equal(r.statusLine.unansweredPart, true);
  assert.ok(!r.shown.includes("SO 90"));
});

test("F3: a draft that cites the withheld unit is not served on the qualification path", async () => {
  const r = await run({ results: [A, E], codePack: [A, E], recovery: [], action: UNATTESTED, draftLabel: "SO 90",
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }, { label: "SO 94", role: "qualification", quote: QE }] });
  assert.notEqual(r.fallbackCode, "none");
  assert.deepEqual(r.authorities, []);
});

test("F3: a unit verified as qualification but unattested as governing in recovery is never served", async () => {
  const r = await run({ results: [A, B], codePack: [A], action: UNATTESTED,
    adjudicator: [{ label: "SO 90", role: "qualification", quote: QA }], recovery: [{ label: "SO 90", role: "governing", quote: QA }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.deepEqual(r.authorities, []);
});

test("out of the pack: an unattested governing witness outside the pack is never served (F3 serves only the in-pack qualification)", async () => {
  const r = await run({ results: [A, B], codePack: [A], recovery: [], action: UNATTESTED,
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }, { label: "SO 90", role: "qualification", quote: QA }] });
  assert.ok(!r.shown.includes("SO 91"));
  assert.deepEqual(r.authorities, [{ label: "SO 90", unconfirmed: true }]);
});

// ---------- interaction with F2 recovery ----------
test("F2: the withheld review runs recovery over the other in-pack units; the unattested unit is not offered again", async () => {
  const r = await run({ results: [A, E], codePack: [A, E], recovery: [], action: UNATTESTED,
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }] });
  assert.equal(r.recoveryPrompts.length, 1);
  assert.ok(r.recoveryPrompts[0].includes("SO 94") && !r.recoveryPrompts[0].includes("SO 90"));
  assert.equal(r.fallbackCode, "no_authority_selected");
});

test("F2: unattested first review -> recovery (prompt excludes it) serves an attested in-pack governing witness", async () => {
  const r = await run({ results: [B, E], codePack: [B, E], action: ATTESTED, draftLabel: "SO 94",
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }],
    recovery: [{ label: "SO 94", role: "governing", quote: QE }] });
  assert.equal(r.recoveryPrompts.length, 1);
  assert.ok(r.recoveryPrompts[0].includes("SO 94") && !r.recoveryPrompts[0].includes("SO 91"));
  assert.equal(r.status, "v402_recheck_governing_recovery");
  assert.deepEqual(r.authorities, [{ label: "SO 94", unconfirmed: false }]);
});

test("F2: recovery that returns only an unattested governing witness is not served", async () => {
  const r = await run({ results: [A, B], codePack: [A, B], action: UNATTESTED, draftLabel: "SO 91",
    adjudicator: [{ label: "SO 90", role: "qualification", quote: QA }], recovery: [{ label: "SO 91", role: "governing", quote: QB }] });
  assert.equal(r.recoveryStatus, "v40_no_governing_witness");
  assert.ok(!r.shown.includes("SO 91"));
});

test("F2: same recovery case drafted on the verified qualification -> F3 partial on SO 90 only", async () => {
  const r = await run({ results: [A, B], codePack: [A, B], action: UNATTESTED, draftLabel: "SO 90",
    adjudicator: [{ label: "SO 90", role: "qualification", quote: QA }], recovery: [{ label: "SO 91", role: "governing", quote: QB }] });
  assert.deepEqual(r.authorities, [{ label: "SO 90", unconfirmed: true }]);
  assert.equal(r.statusLine.status, "partial");
});

test("second pass stable: the withheld case gives the same output twice", async () => {
  const s: Scenario = { results: [A, B], codePack: [A], recovery: [], action: UNATTESTED,
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }] };
  const first = await run(s);
  const second = await run(s);
  assert.equal(second.answerText, first.answerText);
  assert.deepEqual(second.outcomes, first.outcomes);
});

// ---------- units ----------
function review(rows: Array<[ProceduralSearchResult, V402Disposition["status"], string, string]>,
  reason = "v40_quoted_source_adjudication"): V40Review<ProceduralSearchResult> {
  const admitted = rows.filter(([, status]) => status === "admitted").map(([u]) => u);
  return {
    authorities: reason === "v40_quoted_source_adjudication" ? admitted : [],
    accepted: admitted.map((u) => u.citationLabel), rejected: [], gaps: [], reason,
    dispositions: rows.map(([u, status, role, why]) => ({ citationLabel: u.citationLabel, corpus: u.documentCorpus, status,
      reason: why, role: role as never })),
    unavailableNominations: 0, qualifications: [], rejectedGoverning: [],
  };
}
const ACT = "act_attestation_unconfirmed";
const OK = "verified_source_witness";

test("applyCodeAdmission: an unattested governing row is rejected with its reason kept, and the review has no governing witness", () => {
  const out = applyCodeAdmission(review([[A, "admitted", "governing", ACT], [E, "admitted", "qualification", OK]]), new Set(["sA", "sE"]));
  assert.equal(out.reason, "v40_no_governing_witness");
  assert.deepEqual(out.authorities, []);
  assert.deepEqual(out.dispositions.map((row) => `${row.status}:${row.reason}`),
    ["rejected:act_attestation_unconfirmed", "withheld_no_primary:missing-primary-governing-witness"]);
});
test("applyCodeAdmission: an attested governing witness keeps the review; the unattested one is dropped", () => {
  const out = applyCodeAdmission(review([[A, "admitted", "governing", OK], [B, "admitted", "governing", ACT]]), new Set(["sA", "sB"]));
  assert.equal(out.reason, "v40_quoted_source_adjudication");
  assert.deepEqual(out.authorities.map((u) => u.citationLabel), ["SO 90"]);
  assert.deepEqual(out.dispositions.map((row) => row.status), ["admitted", "rejected"]);
});
test("applyCodeAdmission: the act rule matches on label and corpus", () => {
  const other = { ...B, citationLabel: "SO 90", sectionId: "sX", documentCorpus: "speakers_rulings" };
  const out = applyCodeAdmission(review([[A, "admitted", "governing", OK], [other, "admitted", "governing", ACT]]), new Set(["sA", "sX"]));
  assert.deepEqual(out.authorities.map((u) => u.sectionId), ["sA"]);
});
test("applyCodeAdmission: reviews that are not quoted-source reviews pass through", () => {
  const input = review([[A, "withheld_no_primary", "governing", ACT]], "v40_no_governing_witness");
  assert.equal(applyCodeAdmission(input, new Set(["sA"])), input);
});

test("admitJudgedOverlooked: an unattested governing witness is withheld, kept only as nominated", async () => {
  const out = await admitJudgedOverlooked({ question: "Can the Speaker order the member out?", action: UNATTESTED, candidates: [A],
    judge: async () => ({ selected: [{ citationLabel: "SO 90", role: "governing", exactQuote: QA, actorMatches: true,
      settingMatches: true, actionMatches: true, stageMatches: true, rationale: "constructed" }], remainingUncertainties: [], explanation: "" }) });
  assert.deepEqual(out.authorities, []);
  assert.deepEqual(out.nominated.map((u) => u.citationLabel), ["SO 90"]);
  assert.deepEqual(out.qualifications, [ACT]);
});
test("admitJudgedOverlooked: an attested governing witness is admitted as before", async () => {
  const out = await admitJudgedOverlooked({ question: "Can the Speaker order the member out?", action: ATTESTED, candidates: [A],
    judge: async () => ({ selected: [{ citationLabel: "SO 90", role: "governing", exactQuote: QA, actorMatches: true,
      settingMatches: true, actionMatches: true, stageMatches: true, rationale: "constructed" }], remainingUncertainties: [], explanation: "" }) });
  assert.deepEqual(out.authorities.map((u) => u.citationLabel), ["SO 90"]);
});

// ---------- backlog regression (test only): implementation witness never served alone ----------
test("backlog applyCodeAdmission: governing witness outside the pack, implementation witness in the pack -> no governing witness", () => {
  const out = applyCodeAdmission(review([[B, "admitted", "governing", OK], [A, "admitted", "implementation", OK]]), new Set(["sA"]));
  assert.equal(out.reason, "v40_no_governing_witness");
  assert.deepEqual(out.authorities, []);
  assert.deepEqual(out.dispositions.map((row) => `${row.status}:${row.role}`),
    ["withheld_no_primary:governing", "withheld_no_primary:implementation"]);
});
test("backlog route: governing witness outside the pack, implementation witness in the pack -> withheld, nothing served", async () => {
  const r = await run({ results: [A, B], codePack: [A], recovery: [], action: "",
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }, { label: "SO 90", role: "implementation", quote: QA }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.deepEqual(r.authorities, []);
  assert.equal(r.status, "v40_no_governing_witness");
});

// A withheld governing rule alongside an attested one caps the answer to partial without naming it.
test("mixed governing witnesses: partial on the attested rule, the withheld rule is never named or listed", async () => {
  const r = await run({ results: [A, B], codePack: [A, B], recovery: [], action: ATTESTED, draftLabel: "SO 90",
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }, { label: "SO 91", role: "governing", quote: QB }] });
  assert.equal(r.answerState, "partial");
  assert.equal(r.statusLine.status, "partial");
  assert.deepEqual(r.authorities, [{ label: "SO 90", unconfirmed: false }]);
  assert.ok(!r.shown.includes("SO 91"));
  assert.ok(!r.answerText.includes("SO 91"));
  assert.ok(!r.answerText.includes("has not been confirmed"));
  assert.ok(r.answerText.includes("[SO 90]"));
});

// A unit withheld by the recovery review caps the answer to partial; it is never named or listed.
test("recovery returns one attested and one withheld governing unit: partial, the withheld unit is never named", async () => {
  const r = await run({ results: [A, B, E], codePack: [A, B, E], action: ATTESTED, draftLabel: "SO 94",
    adjudicator: [{ label: "SO 90", role: "qualification", quote: QA }],
    recovery: [{ label: "SO 94", role: "governing", quote: QE }, { label: "SO 91", role: "governing", quote: QB }] });
  assert.equal(r.recoveryPrompts.length, 1);
  assert.equal(r.status, "v402_recheck_governing_recovery");
  assert.equal(r.answerState, "partial");
  assert.ok(r.shown.includes("SO 94"));
  assert.ok(!r.shown.includes("SO 91"));
  assert.ok(!r.answerText.includes("SO 91"));
  assert.ok(!r.answerText.includes("has not been confirmed"));
});
