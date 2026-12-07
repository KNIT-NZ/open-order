// Planner format repair. A deterministic pass brings common off-contract planner replies onto the search plan
// contract before it is checked; a reply no repair can fix takes the fixed-plan fallback, as before. Every
// input below is synthetic and the provider is a counting stub: no model, database or network call is made.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import { extractLikelyJson, runGeminiChain } from "../lib/ai/gemini";
import { repairSearchPlanReply, searchPlanSchema, type PlannerRepair } from "../lib/ai/search-plan-schema";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse } from "../lib/procedural-search";
import { answerDraft, authority, EF_OK, QUOTE } from "./answer-route-harness";

const SYN_QUERY = "synthetic pause procedure 990";
const SYN_TERM = "pause990";
const SYN_INTENT = "compare_authorities";
const SYN_LABEL = "SO 990";

/** A fresh reply that meets the contract as written. */
function basePlan(): Record<string, unknown> {
  return {
    intent: SYN_INTENT,
    preferredCorpus: null,
    searchQueries: [SYN_QUERY],
    salientTerms: [SYN_TERM],
    notes: "fabricated planner remark 990",
  };
}
const withFields = (fields: Record<string, unknown>) => ({ ...basePlan(), ...fields });
const withoutField = (key: string) => Object.fromEntries(Object.entries(basePlan()).filter(([name]) => name !== key));

type Repairable = { id: string; what: string; reply: () => unknown; codes: PlannerRepair[] };
type Unrepairable = { id: string; what: string; reply: () => unknown };

/** Off-contract replies the repair brings onto the contract, with the codes it must report, in order. */
const REPAIRABLE: Repairable[] = [
  { id: "R01", what: "a plan nested under a single key", reply: () => ({ result990: basePlan() }), codes: ["unwrapped_object"] },
  { id: "R02", what: "an intent in title case with a space", reply: () => withFields({ intent: "Compare Authorities" }), codes: ["intent_spelling"] },
  { id: "R03", what: "an intent joined by a hyphen", reply: () => withFields({ intent: "compare-authorities" }), codes: ["intent_spelling"] },
  { id: "R04", what: "a reply with the corpus key absent", reply: () => withoutField("preferredCorpus"), codes: ["corpus_missing"] },
  { id: "R05", what: "a corpus of whitespace only", reply: () => withFields({ preferredCorpus: " " }), codes: ["corpus_missing"] },
  { id: "R06", what: "a corpus word meaning none, upper case", reply: () => withFields({ preferredCorpus: "NONE" }), codes: ["corpus_missing"] },
  { id: "R07", what: "a corpus written as the word null", reply: () => withFields({ preferredCorpus: "Null" }), codes: ["corpus_missing"] },
  { id: "R08", what: "a listed corpus spelled with a space", reply: () => withFields({ preferredCorpus: "Speakers Rulings" }), codes: ["corpus_spelling"] },
  { id: "R09", what: "a single query given as a bare string", reply: () => withFields({ searchQueries: SYN_QUERY }), codes: ["queries_not_list"] },
  { id: "R10", what: "queries mixed with blank and non-string entries", reply: () => withFields({ searchQueries: ["   ", SYN_QUERY, false, 12] }), codes: ["queries_blank_dropped"] },
  { id: "R11", what: "salient terms set to null", reply: () => withFields({ salientTerms: null }), codes: ["terms_not_list"] },
  { id: "R12", what: "a single salient term given as a bare string", reply: () => withFields({ salientTerms: SYN_TERM }), codes: ["terms_not_list"] },
  { id: "R13", what: "salient terms mixed with blank and non-string entries", reply: () => withFields({ salientTerms: [false, SYN_TERM, "\t"] }), codes: ["terms_blank_dropped"] },
  { id: "R14", what: "notes set to null", reply: () => withFields({ notes: null }), codes: ["notes_null"] },
  {
    id: "R15",
    what: "a nested reply with six format faults at once",
    reply: () => ({ draft990: { intent: "COMPARE AUTHORITIES", searchQueries: SYN_QUERY, salientTerms: null, notes: null } }),
    codes: ["unwrapped_object", "intent_spelling", "corpus_missing", "queries_not_list", "terms_not_list", "notes_null"],
  },
  // Additions beyond the earlier coverage: exactly one bad entry in a list is still dropped.
  { id: "R16", what: "queries with exactly one blank entry", reply: () => withFields({ searchQueries: [SYN_QUERY, ""] }), codes: ["queries_blank_dropped"] },
  { id: "R17", what: "salient terms with exactly one non-string entry", reply: () => withFields({ salientTerms: [SYN_TERM, 5] }), codes: ["terms_blank_dropped"] },
];

/** Off-contract replies the repair must leave alone: each still fails the contract and takes the fixed plan. */
const UNREPAIRABLE: Unrepairable[] = [
  { id: "U01", what: "an intent that is not listed", reply: () => withFields({ intent: "fabricated_goal_990" }) },
  { id: "U02", what: "an unlisted intent close to a listed spelling", reply: () => withFields({ intent: "Compare Authority" }) },
  { id: "U03", what: "an empty query list", reply: () => withFields({ searchQueries: [] }) },
  { id: "U04", what: "a query list with only blank and non-string entries", reply: () => withFields({ searchQueries: ["\n", 0] }) },
  { id: "U05", what: "a query given as a whitespace string", reply: () => withFields({ searchQueries: "\t " }) },
  { id: "U06", what: "a corpus that is not listed", reply: () => withFields({ preferredCorpus: "order_paper_990" }) },
  { id: "U07", what: "a wrapper object with two keys", reply: () => ({ first990: basePlan(), second990: basePlan() }) },
  { id: "U08", what: "a single-key wrapper whose inner object has no intent", reply: () => ({ result990: { searchQueries: [SYN_QUERY] } }) },
  { id: "U09", what: "an array holding two plans", reply: () => [basePlan(), basePlan()] },
  { id: "U10", what: "a minimal reply with an unlisted intent and no queries", reply: () => ({ intent: "fabricated_goal_991", searchQueries: [] }) },
  { id: "U11", what: "a bare string", reply: () => "clarification" },
  { id: "U12", what: "a null reply", reply: () => null },
];

const pick = (value: unknown, key: string): unknown => (value as Record<string, unknown>)[key];

// Unit level: repairSearchPlanReply on its own.

test("repair unit: an on-contract reply comes back as the same object with no codes", () => {
  const reply = basePlan();
  const out = repairSearchPlanReply(reply);
  assert.equal(out.value, reply);
  assert.deepEqual(out.repairs, []);
  const listedCorpus = withFields({ preferredCorpus: "standing_orders" });
  const again = repairSearchPlanReply(listedCorpus);
  assert.equal(again.value, listedCorpus);
  assert.deepEqual(again.repairs, []);
});

for (const item of REPAIRABLE) {
  test(`repair unit ${item.id}: ${item.what} is brought onto the contract`, () => {
    const reply = item.reply();
    assert.equal(searchPlanSchema.safeParse(reply).success, false, "precondition: the reply is off-contract as sent");
    const out = repairSearchPlanReply(reply);
    assert.deepEqual(out.repairs, item.codes);
    const plan = searchPlanSchema.parse(out.value);
    assert.equal(plan.intent, SYN_INTENT);
    assert.deepEqual(plan.searchQueries, [SYN_QUERY]);
  });
}

test("repair unit: each repaired field takes its listed value and the rest of the reply is untouched", () => {
  assert.equal(pick(repairSearchPlanReply(withFields({ preferredCorpus: "Standing-Orders" })).value, "preferredCorpus"), "standing_orders");
  assert.equal(pick(repairSearchPlanReply(withFields({ preferredCorpus: "SPEAKERS RULINGS" })).value, "preferredCorpus"), "speakers_rulings");
  assert.equal(pick(repairSearchPlanReply(withFields({ preferredCorpus: " " })).value, "preferredCorpus"), null);
  assert.deepEqual(pick(repairSearchPlanReply(withFields({ salientTerms: null })).value, "salientTerms"), []);
  assert.deepEqual(pick(repairSearchPlanReply(withFields({ salientTerms: SYN_TERM })).value, "salientTerms"), [SYN_TERM]);
  assert.deepEqual(pick(repairSearchPlanReply(withFields({ salientTerms: [false, SYN_TERM, "\t"] })).value, "salientTerms"), [SYN_TERM]);
  assert.equal(pick(repairSearchPlanReply(withFields({ notes: null })).value, "notes"), "");
  const sent = withFields({ intent: "Compare-Authorities", extra990: { marker: "synthetic" } });
  const snapshot = structuredClone(sent);
  const repaired = repairSearchPlanReply(sent).value as Record<string, unknown>;
  assert.notEqual(repaired, sent, "the repair works on a copy");
  assert.deepEqual(sent, snapshot, "the reply as sent is not modified");
  assert.deepEqual(repaired, { ...snapshot, intent: SYN_INTENT });
});

for (const item of UNREPAIRABLE) {
  test(`repair unit ${item.id}: ${item.what} is left alone and still fails the contract`, () => {
    const reply = item.reply();
    const out = repairSearchPlanReply(reply);
    assert.equal(out.value, reply);
    assert.deepEqual(out.repairs, []);
    assert.equal(searchPlanSchema.safeParse(out.value).success, false);
  });
}

// Route level: the planner reply passes through the production JSON extractor and, unless a case says
// otherwise, the request validate hook, as a provider adapter would apply them. Provider calls are counted.

const QUESTION = "What is set out in the synthetic provision about a short pause in proceedings?";
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [${SYN_LABEL}]`]],
  ["What this means:", [`${QUOTE} [${SYN_LABEL}]`]],
]);
const UNREADABLE = Symbol("unreadable planner reply");

type RouteRun = { calls: Record<string, number>; searched: string[]; done: Record<string, unknown>; trace: Record<string, unknown> };

async function runRoute(reply: unknown, options: { validate?: boolean } = {}): Promise<RouteRun> {
  const useValidate = options.validate ?? true;
  const pack = [authority(SYN_LABEL, "syn-990")];
  const calls: Record<string, number> = {};
  const searched: string[] = [];
  const parseFailure = (message: string, cause?: unknown) =>
    new AiProviderError({ message, kind: "parse", retryable: false, provider: "gemini", cause });
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> =>
    runGeminiChain(async () => {
      calls[request.task] = (calls[request.task] ?? 0) + 1;
      if (calls[request.task] > 25) throw new Error("stub call cap reached");
      const isPlanner = request.task === "query.plan";
      if (isPlanner && reply === UNREADABLE) throw parseFailure("synthetic unreadable reply");
      const claimIds = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)].map((match) => match[1]);
      const body = isPlanner ? reply : {
        claims: claimIds.map((id) => ({ id, supported: true, reason: "synthetic check" })),
        responsiveness: { answersUserQuestion: true, reason: "synthetic fit", unaddressedParts: [] as string[] },
      };
      let value: unknown;
      try {
        value = JSON.parse(extractLikelyJson(JSON.stringify(body)));
      } catch (error) {
        throw parseFailure("synthetic extract failure", error);
      }
      if (useValidate || !isPlanner) {
        try {
          request.validate?.(value);
        } catch (error) {
          throw parseFailure("synthetic contract failure", error);
        }
      }
      return value as T;
    }, { sleep: async () => undefined });
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    void request;
    return DRAFT;
  };
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const response = await runAnswerRoute(
    new NextRequest("http://127.0.0.1/api/ai/answer", { method: "POST", body: JSON.stringify({ question: QUESTION }) }),
    {
      generateJson,
      streamText,
      retryClock: { now: () => Date.now(), sleep: async () => undefined },
      loadEditionFacts: async () => EF_OK,
      loadHeadings: async () => [],
      searchProceduralAuthorities: async (input: { q: string }): Promise<ProceduralSearchResponse> => {
        searched.push(input.q);
        return { query: input.q, corpus: null, limit: 10, offset: 0, total: pack.length, hasMore: false, results: pack };
      },
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: pack, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
        minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: pack.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const stream = await response.text();
  let done: Record<string, unknown> | undefined;
  for (const block of stream.split("\n\n")) {
    const lines = block.split("\n");
    const event = lines.find((line) => line.startsWith("event: "))?.slice(7).trim();
    const data = lines.filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
    if (event === "done" && data) done = JSON.parse(data) as Record<string, unknown>;
  }
  assert.ok(done, "a done event was sent");
  return { calls, searched, done, trace: (done.trace ?? {}) as Record<string, unknown> };
}

const has = (holder: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(holder, key);

for (const item of REPAIRABLE) {
  test(`route ${item.id}: ${item.what} becomes the plan after one planner call, with no fallback`, async () => {
    const run = await runRoute(item.reply());
    assert.equal(run.calls["query.plan"], 1);
    assert.ok(run.searched.includes(SYN_QUERY), "the repaired plan query is searched");
    assert.equal(has(run.trace, "plannerFallback"), false);
    assert.equal(run.done.abstained, false);
  });
}

for (const item of UNREPAIRABLE) {
  test(`route ${item.id}: ${item.what} takes the fixed plan after one planner call`, async () => {
    const run = await runRoute(item.reply());
    assert.equal(run.calls["query.plan"], 1);
    assert.equal(run.searched.includes(SYN_QUERY), false, "the planner query is not searched");
    assert.equal(run.trace.plannerFallback, true);
  });
}

test("route: a reply the extractor cannot read takes the fixed plan after one planner call", async () => {
  const run = await runRoute(UNREADABLE);
  assert.equal(run.calls["query.plan"], 1);
  assert.equal(run.searched.includes(SYN_QUERY), false);
  assert.equal(run.trace.plannerFallback, true);
});

test("route: an on-contract reply is used unchanged", async () => {
  const run = await runRoute(basePlan());
  assert.equal(run.calls["query.plan"], 1);
  assert.ok(run.searched.includes(SYN_QUERY));
  assert.equal(has(run.trace, "plannerFallback"), false);
});

// Addition beyond the earlier coverage: a provider adapter that never runs the validate hook. The route
// contract check after the call must still repair what it can and send the rest to the fixed plan.

test("route without validate hook: an off-contract reply still takes the fixed plan", async () => {
  for (const item of [UNREPAIRABLE[0], UNREPAIRABLE[2], UNREPAIRABLE[6]]) {
    const run = await runRoute(item.reply(), { validate: false });
    assert.equal(run.calls["query.plan"], 1, item.id);
    assert.equal(run.searched.includes(SYN_QUERY), false, item.id);
    assert.equal(run.trace.plannerFallback, true, item.id);
    assert.equal(has(run.trace, "plannerRepair"), false, item.id);
  }
});

test("route without validate hook: a repairable reply is still repaired and traced", async () => {
  const item = REPAIRABLE[14];
  const run = await runRoute(item.reply(), { validate: false });
  assert.equal(run.calls["query.plan"], 1);
  assert.ok(run.searched.includes(SYN_QUERY));
  assert.equal(has(run.trace, "plannerFallback"), false);
  assert.deepEqual(run.trace.plannerRepair, item.codes);
});

// Trace: a repaired plan lists its repair codes; an on-contract plan and the fallback list none.

for (const item of REPAIRABLE) {
  test(`trace ${item.id}: ${item.what} lists its repair codes and no fallback`, async () => {
    const run = await runRoute(item.reply());
    assert.deepEqual(run.trace.plannerRepair, item.codes);
    assert.equal(has(run.trace, "plannerFallback"), false);
    assert.equal(has(run.trace, "plannerFallbackAct"), false);
    assert.equal(run.done.fallbackCode, "none");
  });
}

test("trace: no repair codes on an on-contract reply, an unrepairable reply or an unreadable one", async () => {
  assert.equal(has((await runRoute(basePlan())).trace, "plannerRepair"), false);
  for (const reply of [UNREPAIRABLE[0].reply(), UNREPAIRABLE[2].reply(), UNREADABLE]) {
    const run = await runRoute(reply);
    assert.equal(has(run.trace, "plannerRepair"), false);
    assert.equal(run.trace.plannerFallback, true);
  }
});
