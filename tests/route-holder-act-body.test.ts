// Holder, planner-only act and empty body checks on the answer route. Synthetic units and labels only
// (SO 990+, SR 990+). Mocked provider calls; no provider, database or network call is made.
import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { AiProviderError } from "../lib/ai/errors";
import { granteeHolder, mayClauseLacksAct } from "../lib/procedural-mechanisms";
import { searchPlanSchema } from "../lib/ai/search-plan-schema";
import { EF_OK, answerDraft } from "./answer-route-harness";

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

function unit(label: string, id: string, body: string | null, corpus: "standing_orders" | "speakers_rulings" = "standing_orders"): ProceduralSearchResult {
  return {
    sectionId: id, sectionKey: id, citationLabel: label, heading: "Sittings",
    path: ["Order in debate"], pathText: "Order in debate",
    documentSlug: corpus === "speakers_rulings" ? "speakers-rulings" : "standing-orders",
    documentTitle: corpus === "speakers_rulings" ? "Speakers' Rulings" : "Standing Orders",
    documentCorpus: corpus, sourceUrl: null, sourceAnchor: null,
    rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1,
    sectionContent: body as string,
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}

type RouteName = "procedure" | "explain_rule" | "kind_absent" | "incident" | "outage";
type Scenario = {
  route: RouteName;
  question: string;
  units: ProceduralSearchResult[];
  /** The selector is stubbed to return the units; the real selector runs when false. */
  stubSelector: boolean;
  claim: string;
  actor?: string;
  /** False sends a situation that names no act. */
  plannerAct?: boolean;
  /** The pack the stubbed selector returns; the retrieved units when absent. */
  selected?: ProceduralSearchResult[];
};

async function run(s: Scenario) {
  const kind = s.route === "procedure" || s.route === "explain_rule" ? "procedure" : s.route === "kind_absent" ? null : "incident";
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("mock");
    const ok = (value: unknown): T => { request.validate?.(value); request.onProviderAttempt?.({ model: "mock", outcome: "ok" }); return value as T; };
    const sys = request.systemInstruction;
    if (sys.includes("fresh bounded review")) return ok({ selected: [], remainingUncertainties: [], explanation: "synthetic" });
    if (sys.includes("PROCEDURAL SOURCE adjudicator")) {
      if (s.route === "outage") {
        throw new AiProviderError({ message: "synthetic adjudicator outage", kind: "unknown", statusCode: 401, retryable: false, provider: "gemini" });
      }
      return ok({ selected: s.units.filter((u) => u.sectionContent).map((u) => ({
        citationLabel: u.citationLabel, role: "governing", exactQuote: String(u.sectionContent).replace(/\.$/, ""),
        actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "synthetic" })),
      remainingUncertainties: [], explanation: "synthetic" });
    }
    if (sys.includes("ONLY planning targeted retrieval")) {
      const act = s.plannerAct === false ? { action: "" } : { action: "suspend the sitting", verb: "suspend", object: "sitting" };
      const situation = kind === null ? undefined : { kind, actor: s.actor ?? "Speaker", setting: "Chamber", ...act,
        affectedPerson: "", proceduralMoment: "debate", decisionQuestion: s.question,
        materialFacts: kind === "incident" ? ["an occurrence was recorded"] : [] };
      return ok({ intent: s.route === "explain_rule" ? "explain_rule" : "admissibility", preferredCorpus: null,
        searchQueries: ["suspend the sitting"], salientTerms: ["sitting"], notes: "synthetic", ...(situation ? { situation } : {}) });
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({ claims: found.map((m) => ({ id: m[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] } });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("mock"); request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
    return answerDraft([["Bottom line", s.units.map((u) => `${s.claim} [${u.citationLabel}].`)]]);
  };
  const deps: Record<string, unknown> = {
    generateJson, streamText, loadEditionFacts: async () => EF_OK, loadHeadings: async () => [],
    searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
      query: "q", corpus: null, limit: 10, offset: 0, total: s.units.length, hasMore: false, results: s.units }),
  };
  if (s.stubSelector) {
    const pack = s.selected ?? s.units;
    deps.selectV517ProductionAuthorities = async () => ({
      finalAuthorities: pack, prePruneLabels: [], selectedLabels: pack.map((u) => u.citationLabel), prunedRedundant: [],
      minObligationCoverage: 1, allObligationsComplete: true, obligationDetails: [{ coverage: 1, complete: true }],
      candidateCount: pack.length, evidenceAdmission: "synthetic", rejectedAuthorities: [] });
  }
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const response = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", {
    method: "POST", body: JSON.stringify({ question: s.question }),
  }), deps as never);
  const text = await response.text();
  const events: string[] = [];
  let done: Record<string, unknown> | null = null;
  let routingReason: unknown = null;
  for (const block of text.split("\n\n")) {
    let ev = ""; const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) ev = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (ev) events.push(ev);
    if (ev === "done" && data.length) done = JSON.parse(data.join("\n"));
    if (ev === "diagnostics" && data.length) routingReason = (JSON.parse(data.join("\n")) as { routingReason?: unknown }).routingReason;
  }
  const served = done !== null && done.abstained === false && done.answerState !== "not_answered";
  const shown = ((done?.authorities ?? []) as Array<{ citationLabel: string }>).map((a) => a.citationLabel);
  return { events, done, served, answerState: done?.answerState, shown, routingReason };
}

const ROUTE_REASON: Record<RouteName, string> = {
  procedure: "planner_procedure", explain_rule: "planner_explain_rule", kind_absent: "kind_absent",
  incident: "incident_corroborated", outage: "incident_corroborated",
};
const ALL_ROUTES: RouteName[] = ["procedure", "explain_rule", "kind_absent", "incident", "outage"];

// Holder: the asked actor must be the holder the unit names, office included.

const SPEAKER_Q = "May the Speaker suspend the sitting?";
const CHAIR_Q = "May the Chairperson suspend the sitting?";

test("holder: the asked office must be exactly the office that holds the power", () => {
  assert.equal(granteeHolder("The Speaker may suspend the sitting.", SPEAKER_Q), "holder");
  assert.equal(granteeHolder("The Deputy Speaker may suspend the sitting.", SPEAKER_Q), "other-holder");
  assert.equal(granteeHolder("An Assistant Speaker may suspend the sitting.", SPEAKER_Q), "other-holder");
  assert.equal(granteeHolder("The Speaker may suspend the sitting.", "May the Deputy Speaker suspend the sitting?"), "other-holder");
  assert.equal(granteeHolder("The Deputy Speaker may suspend the sitting.", "May the Deputy Speaker suspend the sitting?"), "holder");
  assert.equal(granteeHolder("The Chairperson may suspend the sitting.", CHAIR_Q), "holder");
  assert.equal(granteeHolder("The Deputy Chairperson may suspend the sitting.", CHAIR_Q), "other-holder");
  assert.equal(granteeHolder("The Speaker or the Deputy Speaker may suspend the sitting.", SPEAKER_Q), "holder");
});

test("holder: another body is not the asked actor, and a Subject to companion is not a grant", () => {
  assert.equal(granteeHolder("The House may suspend the sitting.", SPEAKER_Q), "other-holder");
  assert.equal(granteeHolder("Subject to Standing Orders 990 and 991, the Speaker may suspend the sitting.", SPEAKER_Q), "companion");
  assert.equal(granteeHolder("The House may suspend the sitting.", "Who may suspend the sitting?"), "no-asked-actor");
  // A passive grant that names no holder is not another holder.
  assert.equal(granteeHolder("The sitting may be suspended.", SPEAKER_Q), "none");
});

for (const [name, body, question, served] of [
  ["Speaker asked, Deputy Speaker text", "The Deputy Speaker may suspend the sitting.", SPEAKER_Q, false],
  ["Speaker asked, Assistant Speaker text", "An Assistant Speaker may suspend the sitting.", SPEAKER_Q, false],
  ["Chairperson asked, Deputy Chairperson text", "The Deputy Chairperson may suspend the sitting.", CHAIR_Q, false],
  ["Speaker asked, Speaker text", "The Speaker may suspend the sitting.", SPEAKER_Q, true],
  ["Chairperson asked, Chairperson text", "The Chairperson may suspend the sitting.", CHAIR_Q, true],
] as const) {
  test(`holder, adjudicated incident route: ${name} ${served ? "serves" : "is withheld"}`, async () => {
    const r = await run({ route: "incident", question, units: [unit("SO 990", "s990", body)], stubSelector: true,
      claim: "The sitting may be suspended", actor: question.includes("Chairperson") ? "Chairperson" : "Speaker" });
    assert.equal(r.routingReason, "incident_corroborated");
    assert.equal(r.served, served);
    assert.deepEqual(r.shown, served ? ["SO 990"] : []);
    if (served) assert.equal(r.answerState, "supported");
    else assert.equal(r.answerState, "not_answered");
  });
}

const HOUSE = "The House may suspend the sitting.";
const COMPANION = "Subject to Standing Orders 990 and 991, the Speaker may suspend the sitting.";

for (const route of ALL_ROUTES) {
  test(`holder, ${route}: a House grant asked about the Speaker is withheld`, async () => {
    const r = await run({ route, question: SPEAKER_Q, units: [unit("SO 990", "s990", HOUSE)], stubSelector: true, claim: "The Speaker may suspend the sitting" });
    assert.equal(r.routingReason, ROUTE_REASON[route]);
    assert.equal(r.served, false);
    assert.equal(r.answerState, "not_answered");
    assert.deepEqual(r.shown, []);
  });
  test(`holder, ${route}: a Subject to companion ruling does not make the House grant supported`, async () => {
    const r = await run({ route, question: SPEAKER_Q, stubSelector: true, claim: "The Speaker may suspend the sitting",
      units: [unit("SO 990", "s990", HOUSE), unit("SR 990/1", "r990", COMPANION, "speakers_rulings")] });
    assert.notEqual(r.answerState, "supported");
    assert.equal(r.served, false);
  });
  test(`holder, ${route}: a Speaker grant asked about the Speaker still serves`, async () => {
    const r = await run({ route, question: SPEAKER_Q, units: [unit("SO 992", "s992", "The Speaker may suspend the sitting.")], stubSelector: true,
      claim: "The Speaker may suspend the sitting" });
    assert.equal(r.served, true);
    assert.deepEqual(r.shown, ["SO 992"]);
  });
}

test("holder, real selector: a Subject to companion ruling alone is not served on any route", async () => {
  for (const route of ALL_ROUTES) {
    const r = await run({ route, question: SPEAKER_Q, stubSelector: false, claim: "The Speaker may suspend the sitting",
      units: [unit("SO 990", "s990", HOUSE), unit("SR 990/1", "r990", COMPANION, "speakers_rulings")] });
    assert.equal(r.served, false, route);
  }
});

// Planner-only act: the question names no act; the planner reads one the unit does not contain.

const NO_ACT_Q = "Is that allowed during the sitting of the House?";
const LACKS_ACT = "The House may adjourn the sitting at any time on a motion moved without notice.";
const HAS_ACT = "The Speaker may suspend the sitting of the House for a period the Speaker decides.";

// On the procedure route a unit that grants a power (a positive may-clause) must contain the planner act, as on the
// outage route. Units that grant no power keep their earlier behaviour on the procedure route.
for (const route of ["procedure", "outage"] as const) {
  for (const stubSelector of [false, true]) {
    test(`planner-only act, ${route}, ${stubSelector ? "stubbed" : "real"} selector: a unit without the act is withheld`, async () => {
      const r = await run({ route, question: NO_ACT_Q, units: [unit("SO 993", "s993", LACKS_ACT)], stubSelector, claim: "The House may adjourn the sitting" });
      assert.equal(r.routingReason, ROUTE_REASON[route]);
      // The outage path has no adjudicator. With the selector on, adjourn governs suspend.
      const otherWords = process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1" && route === "outage";
      assert.equal(r.served, otherWords);
      assert.deepEqual(r.shown, otherWords ? ["SO 993"] : []);
    });
    test(`planner-only act, ${route}, ${stubSelector ? "stubbed" : "real"} selector: a unit with the act still serves`, async () => {
      const r = await run({ route, question: NO_ACT_Q, units: [unit("SO 994", "s994", HAS_ACT)], stubSelector, claim: "The Speaker may suspend the sitting" });
      assert.equal(r.routingReason, ROUTE_REASON[route]);
      assert.equal(r.served, true);
      assert.deepEqual(r.shown, ["SO 994"]);
    });
  }
}

const NO_GRANT = "The sitting of the House is adjourned at the time the Business Committee sets.";
const NEGATIVE_GRANT = "No member may adjourn the sitting while a division is being held.";
const DENIAL = "The House may not adjourn the sitting while a division is being held.";

test("planner-only act, function: a may-clause without the planner act is caught; one with the act is not", () => {
  assert.equal(mayClauseLacksAct(LACKS_ACT, "suspend the sitting", "suspend", "sitting"), true);
  assert.equal(mayClauseLacksAct("The sitting may be adjourned by the House at any time.", "suspend the sitting", "suspend", "sitting"), true);
  assert.equal(mayClauseLacksAct(HAS_ACT, "suspend the sitting", "suspend", "sitting"), false);
  assert.equal(mayClauseLacksAct("The sitting may be suspended by the Speaker.", "suspend the sitting", "suspend", "sitting"), false);
});

test("planner-only act, function: a unit that grants no power is never caught", () => {
  for (const body of [NO_GRANT, NEGATIVE_GRANT, DENIAL, "", null]) {
    assert.equal(mayClauseLacksAct(body, "suspend the sitting", "suspend", "sitting"), false, String(body));
  }
});

test("planner-only act, procedure, stubbed selector: a may-clause without the act beside one with it serves only the one with it, capped to partial", async () => {
  const r = await run({ route: "procedure", question: NO_ACT_Q, stubSelector: true, claim: "The Speaker may suspend the sitting",
    units: [unit("SO 993", "s993", LACKS_ACT), unit("SO 994", "s994", HAS_ACT)] });
  assert.equal(r.routingReason, "planner_procedure");
  assert.equal(r.served, true);
  assert.deepEqual(r.shown, ["SO 994"]);
  assert.equal(r.answerState, "partial");
});

test("planner-only act, procedure, real selector: when the selector keeps only the may-clause without the act, the item is withheld", async () => {
  const r = await run({ route: "procedure", question: NO_ACT_Q, stubSelector: false, claim: "The Speaker may suspend the sitting",
    units: [unit("SO 993", "s993", LACKS_ACT), unit("SO 994", "s994", HAS_ACT)] });
  assert.equal(r.routingReason, "planner_procedure");
  assert.equal(r.served, false);
  assert.equal(r.answerState, "not_answered");
  assert.equal(r.shown.includes("SO 993"), false);
});

for (const stubSelector of [false, true]) {
  const sel = stubSelector ? "stubbed" : "real";
  test(`planner-only act, procedure, ${sel} selector: a unit whose may-clause denies a power is unchanged by the act check`, async () => {
    const r = await run({ route: "procedure", question: NO_ACT_Q, stubSelector, claim: "The House may not adjourn the sitting during a division",
      units: [unit("SO 997", "s997", DENIAL)] });
    assert.equal(r.routingReason, "planner_procedure");
    assert.equal(r.served, true);
    assert.equal(r.answerState, "supported");
    assert.deepEqual(r.shown, ["SO 997"]);
  });
  test(`planner-only act, procedure, ${sel} selector: with no planner act the may-clause unit is unchanged`, async () => {
    const r = await run({ route: "procedure", question: NO_ACT_Q, stubSelector, plannerAct: false, claim: "The House may adjourn the sitting",
      units: [unit("SO 993", "s993", LACKS_ACT)] });
    assert.equal(r.routingReason, "planner_procedure");
    assert.equal(r.served, true);
    assert.deepEqual(r.shown, ["SO 993"]);
  });
}

test("planner-only act, procedure, stubbed selector: a unit with no may-clause is unchanged by the act check", async () => {
  const r = await run({ route: "procedure", question: NO_ACT_Q, stubSelector: true, claim: "The sitting is adjourned at the set time",
    units: [unit("SO 998", "s998", NO_GRANT)] });
  assert.equal(r.routingReason, "planner_procedure");
  assert.equal(r.served, true);
  assert.equal(r.answerState, "supported");
  assert.deepEqual(r.shown, ["SO 998"]);
});

test("planner-only act: kind_absent carries no planner act, because a situation without a kind is dropped", () => {
  const plan = searchPlanSchema.parse({ intent: "admissibility", preferredCorpus: null, searchQueries: ["q"],
    situation: { actor: "Speaker", setting: "Chamber", action: "suspend the sitting", proceduralMoment: "debate",
      decisionQuestion: "q", materialFacts: [], verb: "suspend", object: "sitting" } });
  assert.equal(plan.situation, undefined);
});

// Empty body: a selected unit with no section content never ends the stream without a done event.

for (const route of ["incident", "outage"] as const) {
  test(`empty body, ${route}: a unit with null content ends with a withheld done event`, async () => {
    const r = await run({ route, question: SPEAKER_Q, units: [unit("SO 995", "s995", null)], stubSelector: true, claim: "The Speaker may suspend the sitting" });
    assert.ok(r.done, "the route sent a done event");
    assert.equal(r.events.includes("error"), false);
    assert.equal(r.served, false);
    assert.equal(r.answerState, "not_answered");
    assert.deepEqual(r.shown, []);
  });
  test(`empty body, ${route}: a pack that selects a unit with null content beside a unit with a body is withheld`, async () => {
    const r = await run({ route, question: SPEAKER_Q, stubSelector: true, claim: "The Speaker may suspend the sitting",
      units: [unit("SO 995", "s995", null), unit("SO 996", "s996", "The Speaker may suspend the sitting.")] });
    assert.ok(r.done, "the route sent a done event");
    assert.equal(r.events.includes("error"), false);
    assert.equal(r.served, false);
    assert.deepEqual(r.shown, []);
  });
  test(`empty body, ${route}: with no asked act, a pack that selects a unit with null content is still withheld`, async () => {
    const r = await run({ route, question: "What does the cited provision provide?", stubSelector: true, plannerAct: false,
      claim: "The Speaker may suspend the sitting",
      units: [unit("SO 995", "s995", null), unit("SO 996", "s996", "The Speaker may suspend the sitting.")] });
    assert.ok(r.done, "the route sent a done event");
    assert.equal(r.events.includes("error"), false);
    assert.equal(r.served, false);
    assert.deepEqual(r.shown, []);
  });
  test(`empty body, ${route}: a retrieved but unselected unit with null content ends with a withheld done event`, async () => {
    const bodied = unit("SO 996", "s996", "The Speaker may suspend the sitting.");
    const r = await run({ route, question: SPEAKER_Q, stubSelector: true, claim: "The Speaker may suspend the sitting",
      units: [unit("SO 995", "s995", null), bodied], selected: [bodied] });
    assert.ok(r.done, "the route sent a done event");
    assert.equal(r.events.includes("error"), false);
    assert.equal(r.served, false);
    assert.deepEqual(r.shown, []);
  });
}

test("empty body, procedure: an empty pack with a retrieved null-content unit ends with a withheld done event", async () => {
  const r = await run({ route: "procedure", question: SPEAKER_Q, stubSelector: true, claim: "The Speaker may suspend the sitting",
    units: [unit("SO 995", "s995", null)], selected: [] });
  assert.ok(r.done, "the route sent a done event");
  assert.equal(r.events.includes("error"), false);
  assert.equal(r.served, false);
});

// Object half of the act check: a may-clause with the planner verb but another object does not attest the act.
const VERB_ONLY = "The Speaker may suspend a member for the rest of the day.";
const VERB_AND_OBJECT = "The Speaker may suspend the sitting for the rest of the day.";

test("planner-only act, function: a may-clause with the planner verb but not its object is caught", () => {
  assert.equal(mayClauseLacksAct(VERB_ONLY, "suspend the sitting", "suspend", "sitting"), true);
});

test("planner-only act, function: a may-clause with the planner verb and its object is not caught", () => {
  assert.equal(mayClauseLacksAct(VERB_AND_OBJECT, "suspend the sitting", "suspend", "sitting"), false);
});

test("planner-only act, procedure, stubbed selector: a verb-only may-clause is withheld and one with the object is served", async () => {
  const withheld = await run({ route: "procedure", question: NO_ACT_Q, stubSelector: true, claim: "The Speaker may suspend a member",
    units: [unit("SO 990", "s990", VERB_ONLY)] });
  assert.equal(withheld.routingReason, "planner_procedure");
  assert.equal(withheld.served, false);
  assert.equal(withheld.answerState, "not_answered");
  assert.deepEqual(withheld.shown, []);
  const served = await run({ route: "procedure", question: NO_ACT_Q, stubSelector: true, claim: "The Speaker may suspend the sitting",
    units: [unit("SO 991", "s991", VERB_AND_OBJECT)] });
  assert.equal(served.routingReason, "planner_procedure");
  assert.equal(served.served, true);
  assert.deepEqual(served.shown, ["SO 991"]);
});
