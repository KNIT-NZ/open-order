// F1 (recovery budget) and F2 (governing witness after code admission). Mocked, CONSTRUCTED inputs only.
// No provider, database or network call is made.
import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import {
  RECOVERY_CALL_RESERVE_MS, RECOVERY_DRAFTING_RESERVE_MS, applyCodeAdmission, recoveryWithinBudget,
  type V402Disposition, type V40Review,
} from "../lib/ai/scenario-adjudication";
import { groqRequestTimeoutMs } from "../lib/ai/groq";
import { ANSWER_STREAM_DEADLINE_MS } from "../lib/open-order/answer-stream.js";
import { EF_OK, answerDraft } from "./answer-route-harness";

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

const BODY_A = "The Speaker may order a member whose conduct is grossly disorderly to withdraw immediately from the House for the remainder of the sitting.";
const BODY_B = "A member who is named by the Speaker is suspended from the service of the House and may not enter the Chamber during the suspension period.";
const BODY_C = "The Speaker may name a member who has disregarded the authority of the Chair and a motion for suspension may then be moved without notice.";
const QA = "may order a member whose conduct is grossly disorderly to withdraw";
const QB = "is suspended from the service of the House";
const QC = "may name a member who has disregarded the authority of the Chair";
const BODY_E = "A member directed by the Speaker to withdraw must leave the Chamber at once and may not return that day.";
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
const C = unit("SO 92", "sC", BODY_C);
const E = unit("SO 94", "sE", BODY_E);

type Pick = { label: string; role: string; quote: string; actor?: boolean };
type Scenario = {
  results: ProceduralSearchResult[];
  codePack: ProceduralSearchResult[];
  adjudicator: Pick[] | "throw";
  recovery?: Pick[];
  /** Added to the clock when the adjudication call returns. */
  elapseMs?: number;
  draftLabel?: string;
  /** Planner action. Empty by default (no act check). A one-word action leaves every governing witness act-unconfirmed. */
  action?: string;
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
    if (sys.includes("fresh bounded review")) {
      calls.push("recovery"); recoveryPrompts.push(request.prompt); return ok(proposal(s.recovery ?? []));
    }
    if (sys.includes("PROCEDURAL SOURCE adjudicator")) {
      calls.push("adjudication");
      if (s.adjudicator === "throw") throw new Error("constructed outage");
      offset += s.elapseMs ?? 0;
      return ok(proposal(s.adjudicator));
    }
    if (sys.includes("ONLY planning targeted retrieval")) {
      calls.push("plan");
      return ok({ intent: "admissibility", preferredCorpus: null, searchQueries: ["disorderly member withdraw"],
        salientTerms: ["withdraw"], notes: "constructed",
        situation: { kind: "incident", actor: "member", setting: "Chamber", action: s.action ?? "", affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: "Can the member be ordered out?",
          materialFacts: ["a member was ordered to withdraw"], verb: "withdraw", object: "member" } });
    }
    calls.push("check");
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({ claims: found.map((m) => ({ id: m[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] } });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("mock"); request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
    calls.push("draft");
    const label = s.draftLabel ?? s.codePack[0]?.citationLabel ?? "SO 1";
    return answerDraft([["Bottom line", [`The Speaker may order the member to withdraw [${label}].`]]]);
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
  const sa = diag?.selectorSummary?.scenarioAdjudication ?? {};
  const shown = ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((a) => a.citationLabel);
  const unconfirmed = ((done.authorities ?? []) as Array<{ citationLabel: string; unconfirmed?: boolean }>)
    .filter((a) => a.unconfirmed === true).map((a) => a.citationLabel);
  return {
    fallbackCode: done.fallbackCode as string, abstained: done.abstained as boolean, shown, unconfirmed,
    displayStatus: done.statusLine?.status as string, unansweredPart: done.statusLine?.unansweredPart === true,
    status: sa.status as string, recoveryStatus: sa.recovery?.status as string,
    outcomes: (done.trace?.adjudication?.dossierOutcomes ?? []) as string[], calls, recoveryPrompts,
  };
}

const packLabels = (s: Scenario) => new Set(s.codePack.map((a) => a.citationLabel));
async function runInPack(s: Scenario) {
  const r = await run(s);
  // (d) Nothing outside the code pack is ever served, on any path.
  for (const label of r.shown) assert.ok(packLabels(s).has(label), `served ${label} outside the code pack`);
  return r;
}

// ---------- (c) budget arithmetic ----------
test("F1 reserves are the provider JSON and draft timeouts", () => {
  assert.equal(RECOVERY_CALL_RESERVE_MS, groqRequestTimeoutMs("source.recovery"));
  assert.equal(RECOVERY_DRAFTING_RESERVE_MS, groqRequestTimeoutMs("answer.generate") + groqRequestTimeoutMs("answer.validate"));
  assert.ok(RECOVERY_CALL_RESERVE_MS + RECOVERY_DRAFTING_RESERVE_MS < ANSWER_STREAM_DEADLINE_MS);
});

test("F1 recoveryWithinBudget: boundary, near deadline, past deadline, non-finite", () => {
  const need = RECOVERY_CALL_RESERVE_MS + RECOVERY_DRAFTING_RESERVE_MS;
  const deadline = 1_000_000 + ANSWER_STREAM_DEADLINE_MS;
  assert.equal(recoveryWithinBudget(1_000_000, deadline), true);
  assert.equal(recoveryWithinBudget(1_000_000 + 21_000, deadline), true);
  assert.equal(recoveryWithinBudget(deadline - need, deadline), true);
  assert.equal(recoveryWithinBudget(deadline - need + 1, deadline), false);
  assert.equal(recoveryWithinBudget(deadline - 1_000, deadline), false);
  assert.equal(recoveryWithinBudget(deadline, deadline), false);
  assert.equal(recoveryWithinBudget(deadline + 5_000, deadline), false);
  assert.equal(recoveryWithinBudget(1_000_000, Number.NaN), false);
  assert.equal(recoveryWithinBudget(1_000_000, Number.POSITIVE_INFINITY), false);
  assert.equal(recoveryWithinBudget(Number.NaN, deadline), false);
});

const recoverable: Scenario = {
  results: [A, B], codePack: [A, B], adjudicator: [{ label: "SO 90", role: "qualification", quote: QA }],
  recovery: [{ label: "SO 91", role: "governing", quote: QB }], draftLabel: "SO 91",
};

test("F1 route: the old 21 s case now recovers and serves the in-pack governing witness", async () => {
  const r = await runInPack({ ...recoverable, elapseMs: 21_000 });
  assert.equal(r.recoveryStatus, "accepted_source_witness");
  assert.equal(r.status, "v402_recheck_governing_recovery");
  assert.equal(r.fallbackCode, "none");
  assert.deepEqual(r.shown, ["SO 91"]);
});

test("F1 route: recovery runs when exactly the reserve is left", async () => {
  const atEdge = ANSWER_STREAM_DEADLINE_MS - RECOVERY_CALL_RESERVE_MS - RECOVERY_DRAFTING_RESERVE_MS - 2_000;
  const r = await runInPack({ ...recoverable, elapseMs: atEdge });
  assert.ok(r.calls.includes("recovery"));
  assert.equal(r.fallbackCode, "none");
});

test("F1 route: reserve exhausted near the deadline -> recovery skipped; F3 serves the first-review qualification as a partial", async () => {
  const pastEdge = ANSWER_STREAM_DEADLINE_MS - RECOVERY_CALL_RESERVE_MS - RECOVERY_DRAFTING_RESERVE_MS + 1_000;
  const r = await runInPack({ ...recoverable, draftLabel: "SO 90", elapseMs: pastEdge });
  assert.ok(!r.calls.includes("recovery"));
  assert.equal(r.recoveryStatus, "time_budget_exhausted");
  assert.equal(r.fallbackCode, "none");
  assert.deepEqual(r.shown, ["SO 90"]);
  assert.deepEqual(r.unconfirmed, ["SO 90"]);
  assert.equal(r.displayStatus, "partial");
  assert.equal(r.unansweredPart, true);
});

// ---------- (a) R2b ----------
test("F2 (a) R2b: governing witness outside the pack plus an in-pack qualification -> not fully served (F3: honest partial)", async () => {
  const r = await runInPack({ results: [A, B], codePack: [A], recovery: [],
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }, { label: "SO 90", role: "qualification", quote: QA }] });
  assert.equal(r.fallbackCode, "none");
  assert.deepEqual(r.shown, ["SO 90"]);
  assert.deepEqual(r.unconfirmed, ["SO 90"]);
  assert.equal(r.displayStatus, "partial");
  assert.equal(r.unansweredPart, true);
  assert.equal(r.status, "v40_no_governing_witness");
  assert.ok(r.outcomes.every((row) => !row.startsWith("admitted:")));
  assert.ok(r.outcomes.includes("withheld_no_primary:missing-primary-governing-witness"));
});

// ---------- (b) A2-empty falls to in-pack recovery ----------
test("F2 (b) A2 empties the pack -> in-pack recovery serves only the in-pack governing witness", async () => {
  const r = await runInPack({ results: [A, B, C], codePack: [A, C], draftLabel: "SO 92",
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }],
    recovery: [{ label: "SO 92", role: "governing", quote: QC }] });
  assert.ok(r.calls.includes("recovery"));
  assert.equal(r.status, "v402_recheck_governing_recovery");
  assert.equal(r.fallbackCode, "none");
  assert.deepEqual(r.shown, ["SO 92"]);
  assert.equal(r.recoveryPrompts.length, 1);
  assert.ok(!r.recoveryPrompts[0].includes("SO 91"), "recovery saw an out-of-pack candidate");
  assert.ok(r.recoveryPrompts[0].includes("SO 92"));
});

test("F2 (b) A2 empties the pack, recovery nominates the out-of-pack unit -> withheld", async () => {
  const r = await runInPack({ results: [A, B, C], codePack: [A, C],
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }],
    recovery: [{ label: "SO 91", role: "governing", quote: QB }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.deepEqual(r.shown, []);
});

test("F2 (b) A2 empties the pack, recovery verifies only an in-pack qualification -> F3 partial on that unit only", async () => {
  const r = await runInPack({ results: [A, B, C], codePack: [A, C], draftLabel: "SO 92",
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }],
    recovery: [{ label: "SO 92", role: "qualification", quote: QC }] });
  assert.equal(r.fallbackCode, "none");
  assert.deepEqual(r.shown, ["SO 92"]);
  assert.deepEqual(r.unconfirmed, ["SO 92"]);
  assert.equal(r.displayStatus, "partial");
});

test("F2 recovery candidates are code-pack units only (out-of-pack not_nominated unit excluded)", async () => {
  const r = await runInPack({ results: [A, B, C], codePack: [A], recovery: [],
    adjudicator: [{ label: "SO 90", role: "qualification", quote: QA }] });
  assert.equal(r.recoveryPrompts.length, 1);
  assert.ok(r.recoveryPrompts[0].includes("SO 90"));
  assert.ok(!r.recoveryPrompts[0].includes("SO 91") && !r.recoveryPrompts[0].includes("SO 92"));
});

test("F2 A2 empties the pack and no in-pack candidate is left -> no recovery call, no_eligible_sources", async () => {
  const r = await runInPack({ results: [A, B], codePack: [A], recovery: [{ label: "SO 90", role: "governing", quote: QA }],
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }, { label: "SO 90", role: "governing", quote: "too short" }] });
  assert.ok(!r.calls.includes("recovery"));
  assert.equal(r.recoveryStatus, "no_eligible_sources");
  assert.equal(r.fallbackCode, "no_authority_selected");
});

// ---------- controls: existing served and withheld paths ----------
test("control: verified in-pack governing witness -> served unchanged", async () => {
  const r = await runInPack({ results: [A, B], codePack: [A], adjudicator: [{ label: "SO 90", role: "governing", quote: QA }] });
  assert.equal(r.fallbackCode, "none");
  assert.equal(r.status, "v40_quoted_source_adjudication");
  assert.deepEqual(r.shown, ["SO 90"]);
  assert.ok(!r.calls.includes("recovery"));
});

test("control: in-pack governing plus out-of-pack qualification -> served with the in-pack unit only", async () => {
  const r = await runInPack({ results: [A, B], codePack: [A],
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }, { label: "SO 91", role: "qualification", quote: QB }] });
  assert.equal(r.fallbackCode, "none");
  assert.equal(r.status, "v40_quoted_source_adjudication");
  assert.deepEqual(r.shown, ["SO 90"]);
});

test("in-pack qualification only, recovery finds nothing -> F3 partial (was withheld)", async () => {
  const r = await runInPack({ results: [A, B], codePack: [A], recovery: [],
    adjudicator: [{ label: "SO 90", role: "qualification", quote: QA }] });
  assert.equal(r.fallbackCode, "none");
  assert.deepEqual(r.unconfirmed, ["SO 90"]);
  assert.equal(r.displayStatus, "partial");
  assert.equal(r.status, "v40_no_governing_witness");
  assert.equal(r.recoveryStatus, "v40_no_governing_witness");
});

test("control: in-pack recovery under the old 20 s window -> served unchanged", async () => {
  const r = await runInPack({ ...recoverable });
  assert.equal(r.fallbackCode, "none");
  assert.deepEqual(r.shown, ["SO 91"]);
});

test("control: unverified quote -> withheld unchanged", async () => {
  const r = await runInPack({ results: [A, B], codePack: [A], recovery: [],
    adjudicator: [{ label: "SO 90", role: "governing", quote: "a quotation that is not in the source text at all" }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.ok(r.outcomes.includes("rejected:unverified-verbatim-witness"));
});

test("control: no source bodies -> withheld with no adjudication call, unchanged", async () => {
  const blank = { ...A, sectionContent: "" };
  const r = await runInPack({ results: [blank], codePack: [blank], adjudicator: [{ label: "SO 90", role: "governing", quote: QA }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.equal(r.status, "no_retrieved_source_bodies");
  assert.ok(!r.calls.includes("adjudication"));
});

test("control: adjudication outage keeps the scope-compatible code pack, unchanged", async () => {
  const r = await runInPack({ results: [A, B], codePack: [A], adjudicator: "throw" });
  assert.ok(String(r.status).startsWith("adjudication_unavailable"));
  assert.ok(!r.calls.includes("recovery"));
});

// ---------- applyCodeAdmission unit ----------
function review(rows: Array<[ProceduralSearchResult, V402Disposition["status"], string | null]>,
  reason = "v40_quoted_source_adjudication"): V40Review<ProceduralSearchResult> {
  const admitted = rows.filter(([, status]) => status === "admitted").map(([u]) => u);
  return {
    authorities: reason === "v40_quoted_source_adjudication" ? admitted : [],
    accepted: admitted.map((u) => u.citationLabel), rejected: [], gaps: [], reason,
    dispositions: rows.map(([u, status, role]) => ({ citationLabel: u.citationLabel, corpus: u.documentCorpus, status,
      reason: status === "admitted" ? "verified_source_witness" : "model_did_not_nominate", role: role as never })),
    unavailableNominations: 0, qualifications: [], rejectedGoverning: [],
  };
}

test("applyCodeAdmission: in-pack governing keeps the review and filters to the pack", () => {
  const out = applyCodeAdmission(review([[A, "admitted", "governing"], [B, "admitted", "qualification"]]), new Set(["sA"]));
  assert.equal(out.reason, "v40_quoted_source_adjudication");
  assert.deepEqual(out.authorities.map((u) => u.citationLabel), ["SO 90"]);
  assert.equal(out.dispositions[0].status, "admitted");
});

test("applyCodeAdmission: governing outside the pack -> no-governing review, admitted rows withheld", () => {
  const out = applyCodeAdmission(review([[A, "admitted", "qualification"], [B, "admitted", "governing"]]), new Set(["sA"]));
  assert.equal(out.reason, "v40_no_governing_witness");
  assert.deepEqual(out.authorities, []);
  assert.deepEqual(out.accepted, []);
  assert.ok(out.rejected.includes("missing-primary-governing-witness"));
  assert.ok(out.dispositions.every((row) => row.status === "withheld_no_primary" && row.reason === "missing-primary-governing-witness"));
});

test("applyCodeAdmission: a governing role on a non-admitted row does not count", () => {
  const rows = review([[A, "admitted", "qualification"]]);
  rows.dispositions.push({ citationLabel: "SO 90", corpus: "standing_orders", status: "rejected", reason: "invalid-source-role", role: "governing" });
  const out = applyCodeAdmission(rows, new Set(["sA"]));
  assert.equal(out.reason, "v40_no_governing_witness");
});

test("applyCodeAdmission: same label in another corpus does not count as the governing row", () => {
  const rows = review([[A, "admitted", "qualification"]]);
  rows.dispositions.push({ citationLabel: "SO 90", corpus: "speakers_rulings", status: "admitted", reason: "verified_source_witness", role: "governing" });
  const out = applyCodeAdmission(rows, new Set(["sA"]));
  assert.equal(out.reason, "v40_no_governing_witness");
});

test("applyCodeAdmission: other reasons pass through unchanged", () => {
  const input = review([[A, "withheld_no_primary", "qualification"]], "v40_no_governing_witness");
  assert.equal(applyCodeAdmission(input, new Set(["sA"])), input);
});

// ---------- run-2 signatures (CONSTRUCTED; codes only) ----------
// A real-shaped clock: an epoch start, as the route sees in production.
test("F1 unit, real-shaped clock: 25 s elapsed with budget left -> recovery allowed; reserve gone -> refused", () => {
  const started = 1_796_349_154_000;
  const deadline = started + ANSWER_STREAM_DEADLINE_MS;
  assert.equal(recoveryWithinBudget(started + 25_000, deadline), true);
  assert.equal(recoveryWithinBudget(started + 31_000, deadline), true);
  assert.equal(recoveryWithinBudget(started + 46_000, deadline), true);
  assert.equal(recoveryWithinBudget(started + ANSWER_STREAM_DEADLINE_MS - 134_000, deadline), false);
});

test("F1 route: 25 s elapsed, budget left -> recovery runs and serves the in-pack governing witness", async () => {
  const r = await runInPack({ ...recoverable, elapseMs: 25_000 });
  assert.ok(r.calls.includes("recovery"));
  assert.equal(r.recoveryStatus, "accepted_source_witness");
  assert.deepEqual(r.shown, ["SO 91"]);
});

test("F1 route: budget exhausted -> the existing time_budget_exhausted status stays", async () => {
  const r = await runInPack({ ...recoverable, elapseMs: ANSWER_STREAM_DEADLINE_MS - 100_000 });
  assert.ok(!r.calls.includes("recovery"));
  assert.equal(r.status, "v40_no_governing_witness");
  assert.equal(r.recoveryStatus, "time_budget_exhausted");
  // F3: the draft cites SO 91, which was never verified; it is not served.
  assert.ok(!r.shown.includes("SO 91"));
  assert.ok(r.shown.every((label) => r.unconfirmed.includes(label)));
});

test("run-2 shape (one admission): act-unconfirmed admission outside the pack is never served; in-pack recovery serves only the in-pack unit", async () => {
  const r = await runInPack({ results: [E, B, C], codePack: [E], action: "withdraw member", draftLabel: "SO 94", elapseMs: 24_000,
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }],
    recovery: [{ label: "SO 94", role: "governing", quote: QE }] });
  assert.ok(r.recoveryPrompts.length === 1 && !r.recoveryPrompts[0].includes("SO 91") && r.recoveryPrompts[0].includes("SO 94"));
  assert.equal(r.status, "v402_recheck_governing_recovery");
  assert.deepEqual(r.shown, ["SO 94"]);
  assert.ok(!r.shown.includes("SO 91"));
});

test("run-2 shape (three admissions): act-unconfirmed admissions outside the pack, recovery finds nothing -> withheld", async () => {
  const r = await runInPack({ results: [E, A, B, C], codePack: [E], action: "withdraw", elapseMs: 38_000, recovery: [],
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }, { label: "SO 91", role: "governing", quote: QB },
      { label: "SO 92", role: "governing", quote: QC }] });
  assert.ok(r.calls.includes("recovery"));
  assert.equal(r.status, "v40_no_governing_witness");
  assert.equal(r.recoveryStatus, "v40_no_governing_witness");
  assert.ok(!r.outcomes.some((row) => row.startsWith("admitted:")));
  assert.equal(r.outcomes.filter((row) => row === "rejected:act_attestation_unconfirmed").length, 3);
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.deepEqual(r.shown, []);
});

test("run-2 shape (verified witness): verified governing witness outside the pack -> dropped, in-pack recovery serves only the in-pack unit", async () => {
  const r = await runInPack({ results: [E, A], codePack: [E], action: "withdraw member", draftLabel: "SO 94", elapseMs: 46_000,
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }],
    recovery: [{ label: "SO 94", role: "governing", quote: QE }] });
  assert.ok(r.calls.includes("recovery"));
  assert.deepEqual(r.shown, ["SO 94"]);
});

test("run-2 shape (verified witness): no verifiable in-pack governing witness -> withheld, the out-of-pack one is never served", async () => {
  const r = await runInPack({ results: [E, A], codePack: [E], action: "withdraw member", elapseMs: 46_000,
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA }],
    recovery: [{ label: "SO 90", role: "governing", quote: QA }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.deepEqual(r.shown, []);
});

test("run-2 shape (scope rejection, 31 s): no governing witness; recovery now runs under a real clock and finds nothing -> withheld", async () => {
  const r = await runInPack({ results: [E, A], codePack: [E], elapseMs: 31_000, recovery: [],
    adjudicator: [{ label: "SO 90", role: "governing", quote: QA, actor: false }] });
  assert.ok(r.outcomes.includes("rejected:scope-not-established:actor"));
  assert.ok(r.calls.includes("recovery"));
  assert.equal(r.recoveryStatus, "v40_no_governing_witness");
  assert.equal(r.fallbackCode, "no_authority_selected");
});
