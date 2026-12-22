// The plan-parse fallback asks the act the question names: the fixed plan carries the act, its object and the
// actor read from the question text alone, so the explain_rule act check runs on that act. Retrieval and
// selection still see no situation, and no model call is added. Synthetic labels (SO 990 to SO 997) and
// constructed questions only; mocked providers, no database or network call.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import { deterministicSearchPlan } from "../lib/ai/search-plan-schema";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import type { CiteTargetMonitor } from "../lib/ai/cite-target";
import { answerDraft, authority, EF_OK } from "./answer-route-harness";

function unit(label: string, content: string): ProceduralSearchResult {
  return { ...authority(label, `syn-${label}`), heading: "Synthetic", sectionContent: content };
}

/** The question as asked, then the salient phrases read from it (each searched on its own). */
const PHRASES: Record<string, string[]> = {
  "May the Speaker name a member?": ["speaker name"],
  "Who may suspend the sitting?": ["suspend", "sitting"],
  "What does the cited provision provide?": ["cited provision provide"],
  "How long may a member speak?": ["member speak"],
  "May the House be adjourned?": ["adjourned"],
  x: [],
};
const FIXED = (question: string) => ({
  intent: "explain_rule", preferredCorpus: null, searchQueries: [question, ...(PHRASES[question] ?? [])], salientTerms: [], notes: "",
});
const SITUATION = { affectedPerson: "", decisionQuestion: "", evidenceQueries: [], kind: "procedure", materialFacts: [], proceduralMoment: "", setting: "" };

test("fixed plan: a whether question carries its act, object and the actor it names", () => {
  assert.deepEqual(deterministicSearchPlan("May the Speaker name a member?"), {
    ...FIXED("May the Speaker name a member?"),
    situation: { ...SITUATION, actor: "the speaker", action: "name a member", verb: "name", object: "a member" },
  });
});

test("fixed plan: a who question carries its act with an empty (unknown) actor, never the House", () => {
  const plan = deterministicSearchPlan("Who may suspend the sitting?");
  assert.deepEqual(plan, {
    ...FIXED("Who may suspend the sitting?"),
    situation: { ...SITUATION, actor: "", action: "suspend the sitting", verb: "suspend", object: "the sitting" },
  });
  assert.equal(deterministicSearchPlan("Which committee may suspend the sitting?").situation?.actor, "");
  assert.equal(deterministicSearchPlan("May the House suspend the sitting?").situation?.actor, "the house");
});

test("fixed plan: a question with no parseable act has no situation, as before", () => {
  for (const question of ["What does the cited provision provide?", "How long may a member speak?", "May the House be adjourned?", "x"]) {
    assert.deepEqual(deterministicSearchPlan(question), FIXED(question), question);
  }
});

test("fixed plan: an act longer than the plan contract takes is not carried, never cut", () => {
  const long = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
  const object = long(20);
  assert.ok(object.length > 120);
  assert.equal(deterministicSearchPlan(`May the House suspend ${object}?`).situation, undefined);
  const fits = long(10);
  assert.ok(fits.length <= 120);
  assert.equal(deterministicSearchPlan(`May the House suspend ${fits}?`).situation?.object, fits);
  const actor = `${long(40)} member`;
  assert.ok(actor.length > 180);
  assert.equal(deterministicSearchPlan(`May ${actor} suspend the sitting?`).situation, undefined);
});

type Run = {
  done: Record<string, unknown>;
  calls: Record<string, number>;
  searched: string[];
  selector: { situation?: unknown; plannerRelations?: string[] } | null;
  citeTarget: CiteTargetMonitor | null;
  uncertainty: Array<{ class: string; facet: string }>;
};

/** The route with a planner whose reply is unreadable ("junk") or a given plan. */
async function route(input: {
  question: string; planner: "junk" | Record<string, unknown>; retrieved: ProceduralSearchResult[];
  selected?: ProceduralSearchResult[]; cite: string;
}): Promise<Run> {
  const calls: Record<string, number> = {};
  const searched: string[] = [];
  let selector: Run["selector"] = null;
  let citeTarget: CiteTargetMonitor | null = null;
  let uncertainty: Run["uncertainty"] = [];
  const draft = answerDraft([["Bottom line", [`${String(input.retrieved[0]?.sectionContent ?? "").replace(/\.$/, "")} [${input.cite}].`]]]);
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    calls[request.task] = (calls[request.task] ?? 0) + 1;
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    };
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      if (input.planner === "junk") throw new AiProviderError({ message: "bad json", kind: "parse", retryable: false, provider: "gemini" });
      return ok(input.planner);
    }
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      const candidate = input.retrieved[input.retrieved.length - 1];
      return ok({
        selected: [{ citationLabel: candidate.citationLabel, role: "governing", exactQuote: candidate.sectionContent,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "synthetic" }],
        remainingUncertainties: [], explanation: "synthetic",
      });
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) return ok({ bottomLine: `${input.retrieved[0].sectionContent} [${input.cite}]` });
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    calls[request.task] = (calls[request.task] ?? 0) + 1;
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return draft;
  };
  const pack = input.selected ?? input.retrieved;
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const response = await runAnswerRoute(
    new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: input.question }) }),
    {
      generateJson, streamText,
      retryClock: { now: () => Date.now(), sleep: async () => undefined },
      loadEditionFacts: async () => EF_OK,
      loadHeadings: async () => [],
      observeTerminal: (seen) => { citeTarget = seen.citeTarget; uncertainty = seen.uncertainty; },
      searchProceduralAuthorities: async (request: { q: string }): Promise<ProceduralSearchResponse> => {
        searched.push(request.q);
        return { query: request.q, corpus: null, limit: 10, offset: 0, total: input.retrieved.length, hasMore: false, results: input.retrieved };
      },
      selectV517ProductionAuthorities: async (request) => {
        selector = { situation: request.situation, plannerRelations: request.plannerRelations };
        return {
          finalAuthorities: pack, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
          minObligationCoverage: 1, allObligationsComplete: true,
          obligationDetails: [{ coverage: 1, complete: true }],
          candidateCount: pack.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
        };
      },
    },
  );
  const text = await response.text();
  let done: Record<string, unknown> | undefined;
  for (const block of text.split("\n\n")) {
    const event = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    if (event === "done" && data) done = JSON.parse(data) as Record<string, unknown>;
  }
  assert.ok(done, "the route sent a done event");
  return { done, calls, searched, selector, citeTarget, uncertainty };
}

const labels = (done: Record<string, unknown>) => ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel);
const hasActFacet = (run: Run) => run.uncertainty.some((item) => item.facet === "act_attestation_unconfirmed");

test("fallback, control: a unit that attests the asked act is served", async () => {
  const run = await route({ question: "May the House suspend the sitting?", planner: "junk", retrieved: [unit("SO 990", "The House may suspend the sitting.")], cite: "SO 990" });
  assert.equal((run.done.trace as Record<string, unknown>).plannerFallback, true);
  assert.equal(run.done.abstained, false);
  assert.deepEqual(labels(run.done), ["SO 990"]);
  assert.equal(hasActFacet(run), false);
});

test("fallback: the act check runs on the act the question names and withholds a unit that does not attest it", async () => {
  // The cite-target rule reads permission as leave and keeps the unit; the act check on the asked act does not.
  const so997 = unit("SO 997", "A convener may grant a delegate permission to be away from the Assembly.");
  const run = await route({ question: "May a convener grant leave?", planner: "junk", retrieved: [so997], cite: "SO 997" });
  assert.equal((run.done.trace as Record<string, unknown>).plannerFallback, true);
  assert.equal(run.done.abstained, true);
  assert.equal(run.done.fallbackCode, "no_authority_selected");
  assert.deepEqual(labels(run.done), []);
  assert.equal(hasActFacet(run), true, "the act facet is recorded");
});

test("fallback: a who question is served on a unit that attests the act; the unknown actor withholds nothing here", async () => {
  const so990 = unit("SO 990", "The House may suspend the sitting.");
  const so991 = unit("SO 991", "The Speaker may suspend the sitting until the bell is rung.");
  const run = await route({ question: "Who may suspend the sitting?", planner: "junk", retrieved: [so990, so991], cite: "SO 990" });
  assert.equal(run.done.abstained, false);
  assert.ok(labels(run.done).includes("SO 990"), "the cited unit is served");
  assert.equal(hasActFacet(run), false, "both units attest the act, so none is withheld for the act");
});

test("fallback: a unit the act check keeps beside one it withholds is withheld when nothing nominated a governing witness", async () => {
  const so998 = unit("SO 998", "A convener may grant leave.");
  const so997 = unit("SO 997", "A convener may grant a delegate permission to be away from the Assembly.");
  const run = await route({ question: "May a convener grant leave?", planner: "junk", retrieved: [so998, so997], cite: "SO 998" });
  assert.equal(run.done.abstained, true);
  assert.equal(run.done.fallbackCode, "no_authority_selected");
  assert.deepEqual(labels(run.done), []);
  assert.equal(hasActFacet(run), true, "the withheld unit records the act facet");
  assert.equal(run.done.answerState, "not_answered");
});

test("fallback: a question with no parseable act keeps the pack, as before", async () => {
  const run = await route({ question: "What does the rule on breaks provide?", planner: "junk", retrieved: [unit("SO 990", "The House may adjourn the debate.")], cite: "SO 990" });
  assert.equal((run.done.trace as Record<string, unknown>).plannerFallback, true);
  assert.equal(run.done.abstained, false);
  assert.deepEqual(labels(run.done), ["SO 990"]);
  assert.equal(hasActFacet(run), false);
});

test("fallback: retrieval and selection see no situation; the act is not searched on its own", async () => {
  const so990 = unit("SO 990", "The Speaker may permit a member to speak.");
  const run = await route({ question: "May the Speaker permit a member to speak?", planner: "junk", retrieved: [so990], cite: "SO 990" });
  assert.equal(deterministicSearchPlan("May the Speaker permit a member to speak?").situation?.action, "permit a member to speak");
  assert.equal(run.searched.some((query) => query.toLowerCase() === "permit a member to speak"), false, "no authorising-rule query from the act");
  assert.equal(run.selector?.situation, undefined, "the selector sees no situation");
  assert.deepEqual(run.selector?.plannerRelations, ["rule"]);
  // Control: a planned plan with the same act does add the authorising-rule query and passes its situation on.
  const planned = await route({
    question: "May the Speaker permit a member to speak?", retrieved: [so990], cite: "SO 990",
    planner: { ...FIXED("speaking permission"), situation: { ...SITUATION, actor: "the speaker", action: "permit a member to speak", verb: "permit", object: "a member to speak" } },
  });
  assert.equal(planned.searched.some((query) => query.toLowerCase() === "permit a member to speak"), true);
  assert.notEqual(planned.selector?.situation, undefined);
});

test("fallback: no model call is added; overlooked recovery stays off although an act is asked", async () => {
  // SO 990 refers to SO 991, which was retrieved but not selected: a planned act would send it to the overlooked judge.
  const so990 = unit("SO 990", "The House may suspend the sitting subject to SO 991.");
  const so991 = unit("SO 991", "The House may suspend the sitting after the bell.");
  const fallback = await route({ question: "May the House suspend the sitting?", planner: "junk", retrieved: [so990, so991], selected: [so990], cite: "SO 990" });
  assert.equal(fallback.calls["scenario.adjudication"] ?? 0, 0, "no adjudication call on the fallback");
  assert.equal(fallback.calls["query.plan"], 1);
  assert.equal(fallback.done.abstained, false);
  assert.deepEqual(labels(fallback.done), ["SO 990"]);
  const planned = await route({
    question: "May the House suspend the sitting?", retrieved: [so990, so991], selected: [so990], cite: "SO 990",
    planner: { ...FIXED("suspension"), situation: { ...SITUATION, actor: "the house", action: "suspend the sitting", verb: "suspend", object: "the sitting" } },
  });
  assert.ok((planned.calls["scenario.adjudication"] ?? 0) >= 1, "control: a planned act does reach the overlooked judge");
});

// Trace: an honest record of the fallback, codes only. fallbackCode stays none: no existing code names a
// plan-parse fallback that still answers, and a code other than none would make every such answer not_answered.

test("trace: a fallback that asks the question act says so, with fallbackCode none on a served answer", async () => {
  const run = await route({ question: "May the House suspend the sitting?", planner: "junk", retrieved: [unit("SO 990", "The House may suspend the sitting.")], cite: "SO 990" });
  const trace = run.done.trace as Record<string, unknown>;
  assert.equal(trace.plannerFallback, true);
  assert.equal(trace.plannerFallbackAct, "question");
  assert.equal("plannerRepair" in trace, false);
  assert.equal(run.done.abstained, false);
  assert.equal(run.done.fallbackCode, "none");
  assert.equal(run.done.fallbackReason, null);
});

test("trace: a fallback with no parseable act says none", async () => {
  const run = await route({ question: "What does the rule on breaks provide?", planner: "junk", retrieved: [unit("SO 990", "The House may adjourn the debate.")], cite: "SO 990" });
  const trace = run.done.trace as Record<string, unknown>;
  assert.equal(trace.plannerFallback, true);
  assert.equal(trace.plannerFallbackAct, "none");
  assert.equal(run.done.fallbackCode, "none");
});

test("trace: a withheld fallback keeps its fallback codes; the later withhold code is the existing one", async () => {
  const run = await route({ question: "May a convener grant leave?", planner: "junk", retrieved: [unit("SO 997", "A convener may grant a delegate permission to be away from the Assembly.")], cite: "SO 997" });
  const trace = run.done.trace as Record<string, unknown>;
  assert.equal(trace.plannerFallback, true);
  assert.equal(trace.plannerFallbackAct, "question");
  assert.equal(run.done.fallbackCode, "no_authority_selected");
});

test("trace: a planned plan has no fallback fields", async () => {
  const run = await route({
    question: "May the House suspend the sitting?", retrieved: [unit("SO 990", "The House may suspend the sitting.")], cite: "SO 990",
    planner: { ...FIXED("suspension"), situation: { ...SITUATION, actor: "the house", action: "suspend the sitting", verb: "suspend", object: "the sitting" } },
  });
  const trace = run.done.trace as Record<string, unknown>;
  assert.equal("plannerFallback" in trace, false);
  assert.equal("plannerFallbackAct" in trace, false);
  assert.equal("plannerRepair" in trace, false);
});

test("trace: no question text and no act text in the trace or the diagnostics codes of a fallback", async () => {
  for (const [question, served] of [["May the House suspend the sitting?", "The House may suspend the sitting."], ["May a convener grant leave?", "A convener may grant a delegate permission to be away from the Assembly."]]) {
    const run = await route({ question, planner: "junk", retrieved: [unit("SO 990", served)], cite: "SO 990" });
    const trace = JSON.stringify(run.done.trace).toLowerCase();
    for (const words of [question.toLowerCase(), "suspend the sitting", "grant leave", "the house", "a convener"]) {
      assert.equal(trace.includes(words), false, words);
    }
  }
});

// Monitor: when the rule-explanation act check removes every unit the cite-target rule kept, and the pre-change
// set has no unit that attests the act either, the item is withheld by that guard. The monitor records
// stop4_guard_withhold and drops its proposal, on the planned path as on the fallback. Trace only.
const browserStop = (run: Run) => ((run.done.trace as { citeTarget?: { stop?: unknown } }).citeTarget ?? {}).stop;

test("monitor: the act check that empties the cite-target set records stop4_guard_withhold (fallback)", async () => {
  const so997 = unit("SO 997", "A convener may grant a delegate permission to be away from the Assembly.");
  const run = await route({ question: "May a convener grant leave?", planner: "junk", retrieved: [so997], cite: "SO 997" });
  assert.equal(run.done.abstained, true);
  assert.equal(run.citeTarget?.stop, "stop4_guard_withhold");
  assert.deepEqual(run.citeTarget?.changed?.after ?? [], [], "the withdrawn proposal is cleared");
  assert.equal(run.citeTarget?.servedConferring, 0);
  assert.equal(browserStop(run), "stop4_guard_withhold");
});

test("monitor: the same on the planned rule-explanation path", async () => {
  const so997 = unit("SO 997", "A convener may grant a delegate permission to be away from the Assembly.");
  const run = await route({
    question: "May a convener grant leave?",
    planner: { ...FIXED("convener leave"), situation: { ...SITUATION, actor: "a convener", action: "grant leave", verb: "grant", object: "leave" } },
    retrieved: [so997], cite: "SO 997",
  });
  assert.equal((run.done.trace as Record<string, unknown>).plannerFallback, undefined);
  assert.equal(run.done.abstained, true);
  assert.equal(run.citeTarget?.stop, "stop4_guard_withhold");
  assert.equal(browserStop(run), "stop4_guard_withhold");
});

test("monitor, controls: no stop when a unit is served, or when the check keeps one unit", async () => {
  const served = await route({ question: "May the House suspend the sitting?", planner: "junk", retrieved: [unit("SO 990", "The House may suspend the sitting.")], cite: "SO 990" });
  assert.equal(served.done.abstained, false);
  assert.equal(served.citeTarget?.stop ?? null, null);
  const so998 = unit("SO 998", "A convener may grant leave.");
  const so997 = unit("SO 997", "A convener may grant a delegate permission to be away from the Assembly.");
  const kept = await route({ question: "May a convener grant leave?", planner: "junk", retrieved: [so998, so997], cite: "SO 998" });
  // The act check keeps one unit, so it records no cite-target stop. The act facet then withholds the pack.
  assert.equal(kept.done.abstained, true);
  assert.equal(kept.done.fallbackCode, "no_authority_selected");
  assert.equal(kept.citeTarget?.stop ?? null, null);
});

// Known limit, kept as it is: when the pre-change set has a unit the act check would keep, the act check
// does not withhold the pre-change set, so stop4_guard_withhold (defined on the pre-change set) is not
// recorded, although the item is withheld. No existing stop code names this case.
test("monitor: no stop4 is recorded when the pre-change set has a unit that attests the act", async () => {
  const so996 = unit("SO 996", "A convener may not grant leave.");
  const so997 = unit("SO 997", "A convener may grant a delegate permission to be away from the Assembly.");
  const run = await route({ question: "May a convener grant leave?", planner: "junk", retrieved: [so996, so997], cite: "SO 996" });
  assert.equal(run.done.abstained, true);
  assert.deepEqual(labels(run.done), []);
  assert.equal(run.citeTarget?.stop ?? null, null);
  assert.equal(browserStop(run) ?? null, null);
});

// The plan-parse fallback signal is the trace flag plannerFallback, never fallbackCode: a fallback that still
// answers keeps fallbackCode none and is not labelled not_answered. The flag is in the trace only.
test("signal: a fallback that answers has fallbackCode none and trace.plannerFallback true", async () => {
  const run = await route({ question: "May the House suspend the sitting?", planner: "junk", retrieved: [unit("SO 990", "The House may suspend the sitting.")], cite: "SO 990" });
  assert.equal(run.done.abstained, false, "the answer is served");
  assert.deepEqual(labels(run.done), ["SO 990"]);
  assert.equal(run.done.fallbackCode, "none");
  assert.equal(run.done.fallbackReason, null);
  assert.equal(run.done.answerState, "supported");
  assert.equal((run.done.trace as Record<string, unknown>).plannerFallback, true);
});

test("signal: the same answer on the planned path has fallbackCode none and the flag reads false", async () => {
  const run = await route({
    question: "May the House suspend the sitting?",
    planner: { ...FIXED("suspend the sitting"), situation: { ...SITUATION, actor: "the house", action: "suspend the sitting", verb: "suspend", object: "the sitting" } },
    retrieved: [unit("SO 990", "The House may suspend the sitting.")], cite: "SO 990",
  });
  assert.equal(run.done.abstained, false, "the answer is served");
  assert.deepEqual(labels(run.done), ["SO 990"]);
  assert.equal(run.done.fallbackCode, "none");
  assert.equal(run.done.answerState, "supported");
  const trace = run.done.trace as Record<string, unknown>;
  // The flag is sent only when true, so on the planned path it reads false (to a reader that defaults it to false) and is absent.
  assert.equal(trace.plannerFallback ?? false, false);
  assert.equal("plannerFallback" in trace, false);
});
