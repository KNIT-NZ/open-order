// Doctrine: an explain_rule plan takes the act and object check on every served unit. Where the base route
// adjudicates, adjudication stays and the check only withholds from its result, so nothing withheld before is served.
// Mocked, CONSTRUCTED inputs only; no provider, database or network.
import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { adjudicationRouting } from "../lib/ai/scenario-adjudication";
import { EF_OK, answerDraft } from "./answer-route-harness";

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

const BODY_A = "The Speaker may order a member whose conduct is grossly disorderly to withdraw immediately from the House for the remainder of the sitting.";
const BODY_B = "A member who is named by the Speaker is suspended from the service of the House and may not enter the Chamber during the suspension period.";
const QA = "may order a member whose conduct is grossly disorderly to withdraw";
const QB = "is suspended from the service of the House";

function unit(label: string, id: string, body: string): ProceduralSearchResult {
  return {
    sectionId: id, sectionKey: id, citationLabel: label, heading: "Constructed rule",
    path: ["Order in debate"], pathText: "Order in debate", documentSlug: "standing-orders",
    documentTitle: "Standing Orders", documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null,
    rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1,
    sectionContent: body,
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}
const A = unit("SO 990", "sA", BODY_A);
const B = unit("SO 991", "sB", BODY_B);

type Scenario = {
  intent: string;
  kind?: "incident" | "procedure";
  codePack: ProceduralSearchResult[];
  action: string;
  verb?: string;
  object?: string;
  facts?: string[];
  draftLabels: string[];
  claim?: string;
  adjudicatorQuote?: { label: string; quote: string };
};

async function run(s: Scenario) {
  const calls: string[] = [];
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("mock");
    const ok = (value: unknown): T => {
      request.validate?.(value); request.onProviderAttempt?.({ model: "mock", outcome: "ok" }); return value as T;
    };
    const sys = request.systemInstruction;
    if (sys.includes("fresh bounded review")) { calls.push("recovery"); return ok({ selected: [], remainingUncertainties: [], explanation: "constructed" }); }
    if (sys.includes("PROCEDURAL SOURCE adjudicator")) {
      calls.push("adjudication");
      const pick = s.adjudicatorQuote ?? { label: s.codePack[0]?.citationLabel ?? "SO 992", quote: QA };
      return ok({ selected: [{ citationLabel: pick.label, role: "governing", exactQuote: pick.quote, actorMatches: true,
        settingMatches: true, actionMatches: true, stageMatches: true, rationale: "constructed" }],
      remainingUncertainties: [], explanation: "constructed" });
    }
    if (sys.includes("ONLY planning targeted retrieval")) {
      calls.push("plan");
      return ok({ intent: s.intent, preferredCorpus: null, searchQueries: ["constructed rule"], salientTerms: ["rule"], notes: "constructed",
        situation: { kind: s.kind ?? "incident", actor: "member", setting: "Chamber", action: s.action, affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: "What does the rule say?",
          materialFacts: s.facts ?? ["a member was in the Chamber"],
          ...(s.verb ? { verb: s.verb } : {}), ...(s.object ? { object: s.object } : {}) } });
    }
    // The claim check approves every claim: these pins measure the deterministic protection only.
    calls.push("check");
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({ claims: found.map((m) => ({ id: m[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] } });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("mock"); request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
    calls.push("draft");
    const claim = s.claim ?? "The Speaker may order a grossly disorderly member to withdraw";
    return answerDraft([["Bottom line", s.draftLabels.map((label) => `${claim} [${label}].`)]]);
  };
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const response = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", {
    method: "POST", body: JSON.stringify({ question: "A member was disorderly. What does the rule say?" }),
  }), {
    generateJson, streamText, loadEditionFacts: async () => EF_OK, loadHeadings: async () => [],
    searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
      query: "q", corpus: null, limit: 10, offset: 0, total: s.codePack.length, hasMore: false, results: s.codePack }),
    selectV517ProductionAuthorities: async () => ({
      finalAuthorities: s.codePack, prePruneLabels: [], selectedLabels: s.codePack.map((a) => a.citationLabel),
      prunedRedundant: [], minObligationCoverage: 1, allObligationsComplete: true,
      obligationDetails: [{ coverage: 1, complete: true }], candidateCount: s.codePack.length,
      evidenceAdmission: "constructed", rejectedAuthorities: [] }) as never,
  });
  const text = await response.text();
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
  const shown = ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((a) => a.citationLabel);
  return {
    fallbackCode: done.fallbackCode as string, abstained: done.abstained as boolean, shown,
    answerText: String(done.answerText ?? ""), answerState: done.answerState as string,
    routingReason: diag.routingReason as string, calls,
    facets: ((done.uncertainty ?? []) as Array<{ facet?: string }>).map((item) => String(item.facet ?? "")),
    uncertaintyCount: Number(done.uncertaintyCount ?? 0),
  };
}

const FACTS = { materialFacts: ["a member was in the Chamber"] };

test("routing: explain_rule with kind incident and recorded facts keeps adjudication (it may only withhold)", () => {
  assert.deepEqual(adjudicationRouting("q", "incident", true, FACTS, "explain_rule"), { adjudicate: true, reason: "incident_corroborated" });
  assert.deepEqual(adjudicationRouting("q", undefined, true, FACTS, "explain_rule"), { adjudicate: true, reason: "narrative_corroborated" });
});

test("routing: explain_rule without a base adjudication route takes planner_explain_rule", () => {
  assert.deepEqual(adjudicationRouting("q", "procedure", true, FACTS, "explain_rule"), { adjudicate: false, reason: "planner_explain_rule" });
  assert.deepEqual(adjudicationRouting("q", "incident", true, { materialFacts: [] }, "explain_rule"), { adjudicate: false, reason: "planner_explain_rule" });
  assert.deepEqual(adjudicationRouting("q", undefined, true, {}, "explain_rule"), { adjudicate: false, reason: "planner_explain_rule" });
});

test("routing: every other intent is unchanged", () => {
  for (const intent of ["admissibility", "options", "tactic", "explain_statement", "compare_authorities", "clarification", undefined, null]) {
    assert.deepEqual(adjudicationRouting("q", "incident", true, FACTS, intent), { adjudicate: true, reason: "incident_corroborated" }, String(intent));
    assert.deepEqual(adjudicationRouting("q", "procedure", true, FACTS, intent), { adjudicate: false, reason: "planner_procedure" }, String(intent));
    assert.deepEqual(adjudicationRouting("q", "incident", true, {}, intent), { adjudicate: false, reason: "incident_uncorroborated" }, String(intent));
    assert.deepEqual(adjudicationRouting("q", undefined, true, FACTS, intent), { adjudicate: true, reason: "narrative_corroborated" }, String(intent));
    assert.deepEqual(adjudicationRouting("q", undefined, true, {}, intent), { adjudicate: false, reason: "kind_absent" }, String(intent));
  }
});

test("routing: an empty code pack stays no_legacy_pack for explain_rule", () => {
  assert.deepEqual(adjudicationRouting("q", "incident", false, FACTS, "explain_rule"), { adjudicate: false, reason: "no_legacy_pack" });
  assert.deepEqual(adjudicationRouting("q", "procedure", false, FACTS, "explain_rule"), { adjudicate: false, reason: "no_legacy_pack" });
});

test("incident, served: explain_rule with recorded facts and an attested witness is adjudicated and served", async () => {
  const r = await run({ intent: "explain_rule", codePack: [A], action: "withdraw member", verb: "withdraw", object: "member", draftLabels: ["SO 990"] });
  assert.equal(r.routingReason, "incident_corroborated");
  assert.ok(r.calls.includes("adjudication"));
  assert.equal(r.abstained, false);
  assert.deepEqual(r.shown, ["SO 990"]);
  assert.ok(!r.facets.includes("act_attestation_unconfirmed"));
});

test("incident, withheld: explain_rule with an off-act unit is withheld even when the claim check approves", async () => {
  const r = await run({ intent: "explain_rule", codePack: [B], action: "withdraw member", verb: "withdraw", object: "member", draftLabels: ["SO 991"],
    adjudicatorQuote: { label: "SO 991", quote: QB } });
  assert.ok(r.calls.includes("adjudication"));
  assert.equal(r.abstained, true);
  assert.deepEqual(r.shown, []);
  assert.ok(!r.answerText.includes("[SO 991]"));
});

test("incident, no new serve: what adjudication withholds stays withheld for explain_rule", async () => {
  // A one-word action: the adjudication act gate withholds the witness. The rerouted R2b served it; this head must not.
  const r = await run({ intent: "explain_rule", codePack: [A], action: "withdraw", draftLabels: ["SO 990"] });
  assert.equal(r.routingReason, "incident_corroborated");
  assert.ok(r.calls.includes("adjudication"));
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.equal(r.abstained, true);
  assert.deepEqual(r.shown, []);
  assert.ok(!r.answerText.includes("[SO 990]"));
});

test("incident, withhold only: an adjudicated explain_rule witness whose unit fails the act and object check is withheld", async () => {
  // The quote attests the planner action, but the unit does not carry the planned verb, so the act check removes it.
  const r = await run({ intent: "explain_rule", codePack: [A], action: "withdraw member", verb: "expel", object: "member", draftLabels: ["SO 990"] });
  assert.ok(r.calls.includes("adjudication"));
  assert.equal(r.abstained, true);
  assert.deepEqual(r.shown, []);
});

test("incident, control: the same withhold-only case with another intent is served as before", async () => {
  const r = await run({ intent: "admissibility", codePack: [A], action: "withdraw member", verb: "expel", object: "member", draftLabels: ["SO 990"] });
  assert.ok(r.calls.includes("adjudication"));
  assert.equal(r.abstained, false);
  assert.deepEqual(r.shown, ["SO 990"]);
});

test("incident without facts, served and withheld: explain_rule takes the act check on the selector", async () => {
  const served = await run({ intent: "explain_rule", codePack: [A], facts: [], action: "withdraw member", verb: "withdraw", object: "member", draftLabels: ["SO 990"] });
  assert.equal(served.routingReason, "planner_explain_rule");
  assert.ok(!served.calls.includes("adjudication"));
  assert.deepEqual(served.shown, ["SO 990"]);
  const withheld = await run({ intent: "explain_rule", codePack: [B], facts: [], action: "withdraw member", verb: "withdraw", object: "member", draftLabels: ["SO 991"] });
  assert.equal(withheld.routingReason, "planner_explain_rule");
  assert.equal(withheld.abstained, true);
  assert.deepEqual(withheld.shown, []);
});

test("procedure, served: explain_rule with kind procedure and an act-attesting unit is served", async () => {
  const r = await run({ intent: "explain_rule", kind: "procedure", codePack: [A], action: "withdraw member", verb: "withdraw", object: "member", draftLabels: ["SO 990"] });
  assert.equal(r.routingReason, "planner_explain_rule");
  assert.ok(!r.calls.includes("adjudication"));
  assert.equal(r.abstained, false);
  assert.deepEqual(r.shown, ["SO 990"]);
  assert.ok(r.answerText.includes("[SO 990]"));
});

test("procedure, withheld (D4): explain_rule with kind procedure and an off-act unit is withheld when the claim check approves", async () => {
  const r = await run({ intent: "explain_rule", kind: "procedure", codePack: [B], action: "withdraw member", verb: "withdraw", object: "member", draftLabels: ["SO 991"] });
  assert.equal(r.routingReason, "planner_explain_rule");
  assert.ok(!r.calls.includes("adjudication"));
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.equal(r.abstained, true);
  assert.deepEqual(r.shown, []);
  assert.ok(!r.answerText.includes("[SO 991]"));
});

test("procedure, mixed: an attested unit beside an off-act unit is withheld when nothing nominated a governing witness", async () => {
  const r = await run({ intent: "explain_rule", kind: "procedure", codePack: [A, B], action: "withdraw member", verb: "withdraw", object: "member", draftLabels: ["SO 990", "SO 991"] });
  assert.equal(r.routingReason, "planner_explain_rule");
  assert.equal(r.abstained, true);
  assert.equal(r.fallbackCode, "no_authority_selected");
  assert.equal(r.answerState, "not_answered");
  assert.deepEqual(r.shown, []);
  assert.ok(!r.answerText.includes("[SO 990]"));
  assert.ok(!r.answerText.includes("[SO 991]"));
  assert.ok(r.uncertaintyCount >= 1);
});

test("procedure, control: another intent with kind procedure keeps the planner_procedure route and no act check on the pack", async () => {
  const r = await run({ intent: "admissibility", kind: "procedure", codePack: [B], action: "withdraw member", verb: "withdraw", object: "member", draftLabels: ["SO 991"] });
  assert.equal(r.routingReason, "planner_procedure");
  assert.ok(!r.calls.includes("adjudication"));
  assert.deepEqual(r.shown, ["SO 991"]);
});
