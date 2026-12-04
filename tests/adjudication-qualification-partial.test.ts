// F3 (held): a verified in-pack qualification witness with no governing witness is
// served as an honest partial. Mocked, CONSTRUCTED inputs only; no provider, database or network.
import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { verifiedQualificationUnits, type V402Disposition } from "../lib/ai/scenario-adjudication";
import { ANSWER_STREAM_DEADLINE_MS } from "../lib/open-order/answer-stream.js";
import { FALLBACK_NOTICE, UNANSWERED_PART_NOTICE } from "../lib/open-order/status-line";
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
    if (sys.includes("fresh bounded review")) { calls.push("recovery"); return ok(proposal(s.recovery ?? [])); }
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
  const authorities = ((done.authorities ?? []) as Array<{ citationLabel: string; unconfirmed?: boolean }>)
    .map((a) => ({ label: a.citationLabel, unconfirmed: a.unconfirmed === true }));
  for (const a of authorities) {
    assert.ok(s.codePack.some((u) => u.citationLabel === a.label), `served ${a.label} outside the code pack`);
  }
  return {
    fallbackCode: done.fallbackCode as string, abstained: done.abstained as boolean,
    answerText: String(done.answerText ?? ""), statusLine: done.statusLine as { text: string; status: string; unansweredPart?: boolean },
    answerState: done.answerState, partial: (done.partial ?? []) as string[], authorities,
    shown: authorities.map((a) => a.label),
    status: diag?.selectorSummary?.scenarioAdjudication?.status as string, calls,
  };
}

const qualificationOnly: Scenario = {
  results: [A, B], codePack: [A], recovery: [],
  adjudicator: [{ label: "SO 90", role: "qualification", quote: QA }],
};

function assertHonestPartial(r: Awaited<ReturnType<typeof run>>, label: string) {
  assert.equal(r.fallbackCode, "none");
  assert.equal(r.abstained, false);
  assert.deepEqual(r.authorities, [{ label, unconfirmed: true }]);
  assert.equal(r.statusLine.status, "partial");
  assert.equal(r.statusLine.unansweredPart, true);
  assert.ok(r.partial.includes("partial"));
  assert.ok(r.answerText.includes(`[${label}]`));
  assert.ok(!r.answerText.includes(FALLBACK_NOTICE));
  assert.equal(r.status, "v40_no_governing_witness");
}

test("F3 served partial: verified in-pack qualification, no governing witness -> partial, unconfirmed, notice flag", async () => {
  const r = await run(qualificationOnly);
  assertHonestPartial(r, "SO 90");
  assert.ok(UNANSWERED_PART_NOTICE.length > 0);
});

test("F3 R2b-type: governing outside the pack plus in-pack qualification -> partial, not fully served", async () => {
  const r = await run({ results: [A, B], codePack: [A], recovery: [],
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }, { label: "SO 90", role: "qualification", quote: QA }] });
  assertHonestPartial(r, "SO 90");
  assert.notEqual(r.statusLine.status, "supported");
});

test("F3 recovery-verified qualification counts too (first review nominated nothing in the pack)", async () => {
  const r = await run({ results: [A, B], codePack: [A],
    adjudicator: [{ label: "SO 91", role: "governing", quote: QB }],
    recovery: [{ label: "SO 90", role: "qualification", quote: QA }] });
  assertHonestPartial(r, "SO 90");
});

test("F3 budget exhausted before recovery: the first-review qualification is served as a partial", async () => {
  const r = await run({ ...qualificationOnly, elapseMs: ANSWER_STREAM_DEADLINE_MS - 100_000 });
  assert.ok(!r.calls.includes("recovery"));
  assertHonestPartial(r, "SO 90");
});

test("F3 out-of-pack qualification -> withheld", async () => {
  const r = await run({ results: [A, B], codePack: [A], recovery: [],
    adjudicator: [{ label: "SO 91", role: "qualification", quote: QB }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.deepEqual(r.shown, []);
});

test("F3 unverified qualification quote -> withheld", async () => {
  const r = await run({ results: [A, B], codePack: [A], recovery: [],
    adjudicator: [{ label: "SO 90", role: "qualification", quote: "a quotation that the source text does not contain" }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.deepEqual(r.shown, []);
});

test("F3 scope-rejected qualification -> withheld", async () => {
  const r = await run({ results: [A, B], codePack: [A], recovery: [],
    adjudicator: [{ label: "SO 90", role: "qualification", quote: QA, actor: false }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
});

test("F3 a qualification that recovery rejects is not served", async () => {
  const r = await run({ results: [A, B], codePack: [A],
    adjudicator: [{ label: "SO 90", role: "qualification", quote: QA }],
    recovery: [{ label: "SO 90", role: "qualification", quote: QA, actor: false }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.deepEqual(r.shown, []);
});

test("F3 implementation role alone is not served", async () => {
  const r = await run({ results: [A, B], codePack: [A], recovery: [],
    adjudicator: [{ label: "SO 90", role: "implementation", quote: QA }] });
  assert.equal(r.fallbackCode, "no_authority_selected");
});

test("F3 strict path: a claim the check rejects withholds the qualification-only draft", async () => {
  const r = await run({ ...qualificationOnly, rejectClaims: true });
  assert.equal(r.abstained, true);
  assert.notEqual(r.fallbackCode, "none");
  assert.ok(r.answerText.includes(FALLBACK_NOTICE));
});

test("F3 strict path: a draft the validator calls non-responsive is withheld", async () => {
  const r = await run({ ...qualificationOnly, answers: false });
  assert.equal(r.fallbackCode, "not_responsive");
  assert.equal(r.abstained, true);
});

test("F3 governing-present path unchanged: no partial flag, nothing marked unconfirmed by F3", async () => {
  const r = await run({ results: [E, B], codePack: [E], action: "withdraw member", draftLabel: "SO 94",
    adjudicator: [{ label: "SO 94", role: "governing", quote: QE }] });
  assert.equal(r.fallbackCode, "none");
  assert.equal(r.status, "v40_quoted_source_adjudication");
  assert.deepEqual(r.authorities, [{ label: "SO 94", unconfirmed: false }]);
  assert.notEqual(r.statusLine.unansweredPart, true);
});

test("F3 governing plus qualification in the pack: served as before, qualification not marked by F3", async () => {
  const r = await run({ results: [E, A], codePack: [E, A], action: "withdraw member", draftLabel: "SO 94",
    adjudicator: [{ label: "SO 94", role: "governing", quote: QE }, { label: "SO 90", role: "qualification", quote: QA }] });
  assert.equal(r.fallbackCode, "none");
  assert.equal(r.status, "v40_quoted_source_adjudication");
  assert.ok(r.authorities.every((a) => a.unconfirmed === false));
});

test("F3 recovery that finds a governing witness wins over the qualification partial", async () => {
  const r = await run({ results: [A, E], codePack: [A, E], action: "withdraw member", draftLabel: "SO 94",
    adjudicator: [{ label: "SO 90", role: "qualification", quote: QA }],
    recovery: [{ label: "SO 94", role: "governing", quote: QE }] });
  assert.equal(r.status, "v402_recheck_governing_recovery");
  assert.deepEqual(r.authorities, [{ label: "SO 94", unconfirmed: false }]);
});

test("F3 adjudication outage path unchanged", async () => {
  const r = await run({ results: [A, B], codePack: [A], adjudicator: "throw" });
  assert.ok(String(r.status).startsWith("adjudication_unavailable"));
});

test("F3 second pass stable: the same inputs give the same served output", async () => {
  const first = await run(qualificationOnly);
  const second = await run(qualificationOnly);
  assert.equal(second.answerText, first.answerText);
  assert.deepEqual(second.authorities, first.authorities);
  assert.deepEqual(second.statusLine, first.statusLine);
  assert.deepEqual(second.partial, first.partial);
});

// ---------- verifiedQualificationUnits unit ----------
const row = (u: ProceduralSearchResult, status: V402Disposition["status"], role: V402Disposition["role"],
  reason = status === "withheld_no_primary" ? "missing-primary-governing-witness" : "verified_source_witness"): V402Disposition =>
  ({ citationLabel: u.citationLabel, corpus: u.documentCorpus, status, reason, role });

test("verifiedQualificationUnits: keeps a withheld verified qualification in the pack", () => {
  const out = verifiedQualificationUnits({ dispositions: [row(A, "withheld_no_primary", "qualification")], candidates: [A, B], admittedIds: new Set(["sA"]) });
  assert.deepEqual(out.map((u) => u.citationLabel), ["SO 90"]);
});
test("verifiedQualificationUnits: out of the pack, other roles, other statuses and other reasons are dropped", () => {
  assert.deepEqual(verifiedQualificationUnits({ dispositions: [row(B, "withheld_no_primary", "qualification")], candidates: [A, B], admittedIds: new Set(["sA"]) }), []);
  assert.deepEqual(verifiedQualificationUnits({ dispositions: [row(A, "withheld_no_primary", "implementation")], candidates: [A], admittedIds: new Set(["sA"]) }), []);
  assert.deepEqual(verifiedQualificationUnits({ dispositions: [row(A, "withheld_no_primary", "governing")], candidates: [A], admittedIds: new Set(["sA"]) }), []);
  assert.deepEqual(verifiedQualificationUnits({ dispositions: [row(A, "not_nominated", "qualification")], candidates: [A], admittedIds: new Set(["sA"]) }), []);
  assert.deepEqual(verifiedQualificationUnits({ dispositions: [row(A, "not_nominated", "qualification", "missing-primary-governing-witness")], candidates: [A], admittedIds: new Set(["sA"]) }), []);
  assert.deepEqual(verifiedQualificationUnits({ dispositions: [row(A, "withheld_no_primary", "qualification", "other")], candidates: [A], admittedIds: new Set(["sA"]) }), []);
});
test("verifiedQualificationUnits: a rejection in any review vetoes the unit", () => {
  const out = verifiedQualificationUnits({ dispositions: [row(A, "withheld_no_primary", "qualification"), row(A, "rejected", "qualification", "unverified-verbatim-witness")], candidates: [A], admittedIds: new Set(["sA"]) });
  assert.deepEqual(out, []);
});
test("verifiedQualificationUnits: same label in another corpus does not verify the unit", () => {
  const other: V402Disposition = { ...row(A, "withheld_no_primary", "qualification"), corpus: "speakers_rulings" };
  assert.deepEqual(verifiedQualificationUnits({ dispositions: [other], candidates: [A], admittedIds: new Set(["sA"]) }), []);
});
test("verifiedQualificationUnits: duplicates removed and at most four kept", () => {
  const units = [1, 2, 3, 4, 5].map((n) => unit(`SO ${n}`, `s${n}`, BODY_A));
  const out = verifiedQualificationUnits({ dispositions: units.map((u) => row(u, "withheld_no_primary", "qualification")),
    candidates: [...units, units[0]], admittedIds: new Set(units.map((u) => u.sectionId)) });
  assert.deepEqual(out.map((u) => u.citationLabel), ["SO 1", "SO 2", "SO 3", "SO 4"]);
});
test("verifiedQualificationUnits: a unit listed twice is served once", () => {
  const out = verifiedQualificationUnits({ dispositions: [row(A, "withheld_no_primary", "qualification")], candidates: [A, A], admittedIds: new Set(["sA"]) });
  assert.deepEqual(out.map((u) => u.citationLabel), ["SO 90"]);
});
