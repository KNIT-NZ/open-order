// Actor check on the answer route: a unit that gives the asked act to a different actor is not served for a
// question about the asked actor, whatever the question shape. Synthetic units and labels only (SO 990+).
// Mocked provider calls; no provider, database or network call is made.
import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { AiProviderError } from "../lib/ai/errors";
import { DIFFERENT_ACTOR_CODE, actAttributions, dropDifferentActorUnits, sameAct, unitGivesActToOtherActor } from "../lib/ai/act-actor";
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
  act?: { action: string; verb: string; object: string };
  lines?: string[];
  observe?: (terminal: { actorAttribution?: { code: string; dropped: number } }) => void;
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
      const act = s.plannerAct === false ? { action: "" } : (s.act ?? { action: "suspend the sitting", verb: "suspend", object: "sitting" });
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
    return answerDraft([["Bottom line", s.lines ?? s.units.map((u) => `${s.claim} [${u.citationLabel}].`)]]);
  };
  const deps: Record<string, unknown> = {
    generateJson, streamText, loadEditionFacts: async () => EF_OK, loadHeadings: async () => [],
    searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
      query: "q", corpus: null, limit: 10, offset: 0, total: s.units.length, hasMore: false, results: s.units }),
  };
  if (s.observe) deps.observeTerminal = s.observe;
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
  return { events, done, served, answerState: done?.answerState, shown, routingReason, text: String(done?.answerText ?? "") };
}

const ROUTE_REASON: Record<RouteName, string> = {
  procedure: "planner_procedure", explain_rule: "planner_explain_rule", kind_absent: "kind_absent",
  incident: "incident_corroborated", outage: "incident_corroborated",
};
const ALL_ROUTES: RouteName[] = ["procedure", "explain_rule", "kind_absent", "incident", "outage"];

// Unit-level pins: the act a text gives to an actor.

test("attribution: agent phrases after a participle, a passive, a gerund and act nouns", () => {
  const read = (text: string) => actAttributions(text).map((item) => item.actor + ":" + item.act);
  assert.deepEqual(read("A member suspended by the House must withdraw from the Chamber."), ["house:suspended"]);
  assert.deepEqual(read("A member having been named by the House must withdraw from the Chamber."), ["house:named"]);
  assert.deepEqual(read("A member must withdraw from the Chamber when directed by the House."), ["member:withdraw", "house:directed"]);
  assert.deepEqual(read("A member must withdraw from the Chamber on being ordered by the House."), ["member:withdraw", "house:ordered"]);
  assert.deepEqual(read("A member who is suspended by the Speaker must withdraw."), ["speaker:suspended"]);
  assert.deepEqual(read("Upon the suspension of a member by the House, the member must withdraw."), ["house:suspension", "member:withdraw"]);
  assert.deepEqual(read("Upon the appointment of a member by the House, the member must take the oath."), ["house:appointment", "member:take"]);
  assert.deepEqual(read("Upon the direction of a member by the House, the member must withdraw."), ["house:direction", "member:withdraw"]);
  assert.deepEqual(read("Upon the nomination of a member by the House, the member must accept."), ["house:nomination", "member:accept"]);
});

test("attribution: subjects, possessives, negation, offices and coordination", () => {
  const read = (text: string) => actAttributions(text).map((item) => item.actor + ":" + item.act);
  assert.deepEqual(read("What happens when the Speaker suspends a member?"), ["speaker:suspends"]);
  assert.deepEqual(read("How does the Speaker name a member?"), ["speaker:name"]);
  assert.deepEqual(read("During the sitting the Speaker ordered a member. Must the member withdraw?"), ["speaker:ordered", "member:withdraw"]);
  assert.deepEqual(read("On the House ordering a member to withdraw, the member must withdraw."), ["house:ordering", "member:withdraw"]);
  assert.deepEqual(read("What happens if the Speaker does not suspend a member?"), ["speaker:suspend"]);
  assert.deepEqual(read("What happens after the Speaker\u2019s suspension of a member?"), ["speaker:suspension"]);
  assert.deepEqual(read("The Deputy Speaker may suspend the sitting."), ["deputy speaker:suspend"]);
  assert.deepEqual(read("A member suspended by the Speaker or the House must withdraw."), ["speaker:suspended", "house:suspended"]);
});

test("attribution: no actor is read where the text names none", () => {
  assert.deepEqual(actAttributions("What does SO 990 say?"), []);
  assert.deepEqual(actAttributions("What is the rule on withdrawing from the Chamber?"), []);
  assert.deepEqual(actAttributions("A member who is suspended must withdraw from the Chamber."), []);
  // A reduced passive with no agent gives the act to no one, not to the member acted on.
  assert.deepEqual(actAttributions("A member suspended under this order must withdraw."), []);
  assert.deepEqual(actAttributions("Who may suspend a member?"), []);
  // A word before an agent phrase that is not a participle is not a subject act either.
  assert.deepEqual(actAttributions("A member speaking by leave of the House must be brief."), []);
});

test("same act: inflections and act nouns share one act, other acts do not", () => {
  for (const [left, right] of [["suspend", "suspended"], ["suspends", "suspension"], ["names", "named"], ["naming", "name"],
    ["directs", "direction"], ["ordered", "ordering"], ["appoint", "appointment"], ["nominates", "nomination"]]) {
    assert.equal(sameAct(left, right), true, left + " ~ " + right);
  }
  for (const [left, right] of [["suspend", "name"], ["order", "direct"], ["withdraw", "suspended"], ["appoint", "nominate"]]) {
    assert.equal(sameAct(left, right), false, left + " !~ " + right);
  }
});

const PART = {
  suspended: { unit: (x: string) => "A member suspended by the " + x + " must withdraw from the Chamber.", verb: "suspend", verbs: "suspends", part: "suspended" },
  named: { unit: (x: string) => "A member having been named by the " + x + " must withdraw from the Chamber.", verb: "name", verbs: "names", part: "named" },
  directed: { unit: (x: string) => "A member must withdraw from the Chamber when directed by the " + x + ".", verb: "direct", verbs: "directs", part: "directed" },
  ordered: { unit: (x: string) => "A member must withdraw from the Chamber on being ordered by the " + x + ".", verb: "order", verbs: "orders", part: "ordered" },
};
type Part = (typeof PART)[keyof typeof PART];
const SHAPE: Record<string, (v: Part) => string> = {
  whatHappens: (v) => "What happens when the Speaker " + v.verbs + " a member?",
  howDoes: (v) => "How does the Speaker " + v.verb + " a member?",
  incident: (v) => "During the sitting the Speaker " + v.part + " a member. Must the member withdraw?",
  whoMustWhen: (v) => "Who must withdraw when " + v.part + " by the Speaker?",
  mayX: (v) => "May the Speaker " + v.verb + " a member?",
};
const FA_SHAPES = ["whatHappens", "howDoes", "incident"] as const;

test("unit check: every named-actor shape drops a different-actor unit and keeps a same-actor unit", () => {
  for (const [name, v] of Object.entries(PART)) for (const [shape, q] of Object.entries(SHAPE)) {
    assert.equal(unitGivesActToOtherActor(q(v), v.unit("House")), true, name + " " + shape + " House");
    assert.equal(unitGivesActToOtherActor(q(v), v.unit("Speaker")), false, name + " " + shape + " Speaker");
  }
});

test("unit check: a question naming no actor, or a unit naming the asked actor too, is never dropped", () => {
  for (const v of Object.values(PART)) {
    assert.equal(unitGivesActToOtherActor("What does SO 990 say?", v.unit("House")), false);
    assert.equal(unitGivesActToOtherActor("What is the rule on withdrawing from the Chamber?", v.unit("House")), false);
    assert.equal(unitGivesActToOtherActor(SHAPE.whatHappens(v), v.unit("House") + " " + v.unit("Speaker")), false);
  }
  assert.equal(unitGivesActToOtherActor(SHAPE.whatHappens(PART.suspended), "A member suspended by the Speaker or the House must withdraw."), false);
  assert.equal(unitGivesActToOtherActor(SHAPE.whatHappens(PART.suspended), "A member who is suspended must withdraw from the Chamber."), false);
  // An office is exact: a Deputy Speaker is not the Speaker.
  assert.equal(unitGivesActToOtherActor(SHAPE.whatHappens(PART.suspended), PART.suspended.unit("Deputy Speaker")), true);
  // Another act given to another actor is not the asked act.
  assert.equal(unitGivesActToOtherActor(SHAPE.whatHappens(PART.suspended), PART.named.unit("House")), false);
});

test("unit check: act nouns, gerunds, a possessive and negation in the question", () => {
  const house = PART.suspended.unit("House");
  const speaker = PART.suspended.unit("Speaker");
  for (const question of [
    "What follows the suspension of a member by the Speaker?",
    "What happens after the Speaker\u2019s suspension of a member?",
    "What happens on the Speaker suspending a member?",
    "What happens if the Speaker does not suspend a member?",
  ]) {
    assert.equal(unitGivesActToOtherActor(question, house), true, question);
    assert.equal(unitGivesActToOtherActor(question, speaker), false, question);
  }
  assert.equal(unitGivesActToOtherActor("What happens when the Speaker suspends a member?", "Upon the suspension of a member by the House, the member must withdraw."), true);
  assert.equal(unitGivesActToOtherActor("What happens when a member is named by the Speaker?", PART.named.unit("House")), true);
});

test("drop: only removes, and keeps the order of the units left", () => {
  const units = [{ id: 1, sectionContent: PART.suspended.unit("Speaker") }, { id: 2, sectionContent: PART.suspended.unit("House") },
    { id: 3, sectionContent: null }, { id: 4, sectionContent: "A member who is suspended must withdraw from the Chamber." }];
  const result = dropDifferentActorUnits(SHAPE.whatHappens(PART.suspended), units);
  assert.deepEqual(result.kept.map((item) => item.id), [1, 3, 4]);
  assert.equal(result.dropped, 1);
  assert.deepEqual(dropDifferentActorUnits("What does SO 990 say?", units).kept.map((item) => item.id), [1, 2, 3, 4]);
});

// Route pins. The asked actor is the Speaker; the House unit gives the act to a different actor.

async function routeCase(route: RouteName, question: string, text: string, lines: string[], v: Part, stubSelector = true) {
  const seen: Array<{ code: string; dropped: number } | undefined> = [];
  const r = await run({ route, question, units: [unit("SO 990", "s990", text)], stubSelector, claim: "", lines,
    act: { action: v.verb + " a member", verb: v.verb, object: "member" }, observe: (terminal) => { seen.push(terminal.actorAttribution); } });
  return { ...r, actorAttribution: seen[seen.length - 1] };
}
const unitLine = (text: string) => text.slice(0, -1) + " [SO 990].";
const transferLine = (v: Part) => "When the Speaker " + v.verbs + " a member, the member must withdraw from the Chamber [SO 990].";
/** Routes on which main serves the Speaker unit for each participle (the act check does not read "having been named" on two). */
const SERVING_ROUTES: Record<keyof typeof PART, RouteName[]> = {
  suspended: ALL_ROUTES, directed: ALL_ROUTES, ordered: ALL_ROUTES, named: ["procedure", "kind_absent", "incident"],
};

for (const [name, v] of Object.entries(PART) as Array<[keyof typeof PART, Part]>) for (const shape of FA_SHAPES) for (const route of ALL_ROUTES) {
  test("route " + route + ", " + shape + ", " + name + ": the House unit is withheld for both drafts", async () => {
    const text = v.unit("House");
    for (const lines of [[unitLine(text)], [transferLine(v)]]) {
      const r = await routeCase(route, SHAPE[shape](v), text, lines, v);
      assert.equal(r.routingReason, ROUTE_REASON[route]);
      assert.equal(r.served, false);
      assert.equal(r.answerState, "not_answered");
      assert.deepEqual(r.shown, []);
    }
  });
  test("route " + route + ", " + shape + ", " + name + ": the same-actor Speaker unit is unchanged", async () => {
    const text = v.unit("Speaker");
    const serves = SERVING_ROUTES[name].includes(route);
    for (const lines of [[unitLine(text)], [transferLine(v)]]) {
      const r = await routeCase(route, SHAPE[shape](v), text, lines, v);
      assert.equal(r.served, serves);
      assert.deepEqual(r.shown, serves ? ["SO 990"] : []);
      if (serves) assert.equal(r.answerState, route === "outage" ? "partial" : "supported");
      assert.equal(r.actorAttribution, undefined);
    }
  });
}

test("route: the withhold records the internal code on every route and with the real selector", async () => {
  const v = PART.suspended;
  for (const route of ALL_ROUTES) for (const stub of [true, false]) {
    const r = await routeCase(route, SHAPE.whatHappens(v), v.unit("House"), [unitLine(v.unit("House"))], v, stub);
    assert.equal(r.served, false, route + " " + stub);
    assert.deepEqual(r.actorAttribution, { code: DIFFERENT_ACTOR_CODE, dropped: 1 }, route + " " + stub);
  }
});

for (const route of ALL_ROUTES) {
  test("route " + route + ": a neutral question with the unit-sentence draft still serves the House unit", async () => {
    for (const [name, v] of Object.entries(PART) as Array<[keyof typeof PART, Part]>) {
      const serves = SERVING_ROUTES[name].includes(route);
      for (const question of ["What does SO 990 say?", "What is the rule on withdrawing from the Chamber?"]) {
        const text = v.unit("House");
        const r = await routeCase(route, question, text, [unitLine(text)], v);
        assert.equal(r.served, serves, name + " " + question);
        assert.deepEqual(r.shown, serves ? ["SO 990"] : []);
        if (serves) assert.equal(r.answerState, route === "outage" ? "partial" : "supported");
        assert.equal(r.actorAttribution, undefined);
      }
    }
  });
  test("route " + route + ": who-must-when and may-X stay as they were for the same-actor unit and withheld for the House unit", async () => {
    for (const v of Object.values(PART)) for (const shape of ["whoMustWhen", "mayX"]) for (const actor of ["Speaker", "House"]) {
      const text = v.unit(actor);
      const r = await routeCase(route, SHAPE[shape](v), text, [unitLine(text)], v);
      assert.equal(r.served, false, shape + " " + actor);
    }
  });
  test("route " + route + ": a mixed pack drops only the House unit and is capped to partial", async () => {
    const v = PART.suspended;
    for (const stubSelector of [true, false]) {
      const seen: Array<{ code: string; dropped: number } | undefined> = [];
      const r = await run({ route, question: SHAPE.whatHappens(v), stubSelector, claim: "",
        units: [unit("SO 990", "s990", v.unit("House")), unit("SO 991", "s991", v.unit("Speaker"))],
        lines: [unitLine(v.unit("House")), unitLine(v.unit("Speaker")).replace("SO 990", "SO 991")],
        act: { action: "suspend a member", verb: "suspend", object: "member" },
        observe: (terminal) => { seen.push(terminal.actorAttribution); } });
      assert.equal(r.served, true, String(stubSelector));
      assert.deepEqual(r.shown, ["SO 991"], String(stubSelector));
      assert.equal(r.answerState, "partial", String(stubSelector));
      // The real selector already leaves the House unit out of this pack; with the stub the actor check drops it.
      if (stubSelector) assert.deepEqual(seen[seen.length - 1], { code: DIFFERENT_ACTOR_CODE, dropped: 1 });
    }
  });
  test("route " + route + ": a dropped unit the draft did not cite leaves the same-actor answer as it was", async () => {
    const v = PART.suspended;
    const seen: Array<{ code: string; dropped: number } | undefined> = [];
    const r = await run({ route, question: SHAPE.whatHappens(v), stubSelector: true, claim: "",
      units: [unit("SO 990", "s990", v.unit("House")), unit("SO 991", "s991", v.unit("Speaker"))],
      lines: [unitLine(v.unit("Speaker")).replace("SO 990", "SO 991")],
      act: { action: "suspend a member", verb: "suspend", object: "member" },
      observe: (terminal) => { seen.push(terminal.actorAttribution); } });
    assert.equal(r.served, true);
    assert.deepEqual(r.shown, ["SO 991"]);
    assert.equal(r.answerState, route === "outage" ? "partial" : "supported");
    assert.deepEqual(seen[seen.length - 1], { code: DIFFERENT_ACTOR_CODE, dropped: 1 });
  });
}

// Kill pins for three semantic edges, each with a twin on a different act word so the rule is not word-specific.

test("gerund before by: any act gerund is the act the agent does", () => {
  for (const [question, gerundUnit] of [
    ["What happens when the Speaker names a member?", "A member must withdraw following naming by the House."],
    ["What happens when the Speaker orders a member?", "A member must withdraw following ordering by the House."],
  ]) {
    assert.equal(unitGivesActToOtherActor(question, gerundUnit), true, gerundUnit);
    assert.equal(unitGivesActToOtherActor(question, gerundUnit.replace("House", "Speaker")), false, gerundUnit);
  }
  assert.deepEqual(actAttributions("A member must withdraw following naming by the House."), [{ actor: "member", act: "withdraw" }, { actor: "house", act: "naming" }]);
  // A prepositional -ing word is not an act.
  assert.deepEqual(actAttributions("Notice is given following by the House."), []);
});

test("act length bound: a longer different word that only starts with the act stem is not the act", () => {
  assert.equal(sameAct("refers", "referenced"), false);
  assert.equal(sameAct("counts", "countermanded"), false);
  assert.equal(sameAct("refers", "referred"), true);
  assert.equal(sameAct("counts", "counted"), true);
  assert.equal(unitGivesActToOtherActor("What happens when the Speaker refers a member?", "A member referenced by the House must withdraw."), false);
  assert.equal(unitGivesActToOtherActor("What happens when the Speaker counts a member?", "A member countermanded by the House must withdraw."), false);
  assert.equal(unitGivesActToOtherActor("What happens when the Speaker refers a member?", "A member referred by the House must withdraw."), true);
});

test("of-phrase: an actor inside an of-phrase is not the subject of the verb", () => {
  for (const [question, ofUnit] of [
    ["What happens when the Speaker suspends a member?", "A motion of the House may suspend a member."],
    ["What happens when the Speaker names a member?", "A resolution of the Committee may name a member."],
    ["What happens when the Speaker orders a member?", "A request of any member may order a member to withdraw."],
  ]) {
    assert.equal(unitGivesActToOtherActor(question, ofUnit), false, ofUnit);
    assert.deepEqual(actAttributions(ofUnit), [], ofUnit);
  }
  // The same actor as the subject is read.
  assert.equal(unitGivesActToOtherActor("What happens when the Speaker suspends a member?", "The House may suspend a member."), true);
  assert.equal(unitGivesActToOtherActor("What happens when the Speaker names a member?", "The Committee may name a member."), true);
});

test("act length bound: a root under four letters matches only an equal root", () => {
  assert.equal(sameAct("sets", "settled"), false);
  assert.equal(sameAct("adds", "addled"), false);
  assert.equal(sameAct("sets", "set"), true);
  assert.equal(sameAct("adds", "added"), true);
});
