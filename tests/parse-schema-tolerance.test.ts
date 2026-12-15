// Stage output caps, prose trimming, balanced JSON extraction and the planner
// fallback. Constructed inputs and counting mocks only: no provider or network call.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import { extractLikelyJson, runGeminiChain } from "../lib/ai/gemini";
import { deterministicSearchPlan, searchPlanSchema } from "../lib/ai/search-plan-schema";
import { validateV40Proposal } from "../lib/ai/scenario-adjudication";
import {
  bottomLineRecoverySchema,
  claimAppealSchema,
  claimValidationSchema,
  v40SourceAdjudicationSchema,
} from "../lib/open-order/answer-route";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse } from "../lib/procedural-search";
import { answerDraft, authority, EF_OK, QUOTE } from "./answer-route-harness";

const RUNAWAY = 20;

function sentence(length: number, seed = "The Speaker may direct that the sitting be suspended. "): string {
  let text = "";
  while (text.length < length) text += seed;
  return text.slice(0, length);
}

function proposal(item: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    selected: [{
      citationLabel: "SO 1", role: "governing", exactQuote: QUOTE,
      actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true,
      rationale: "governs", ...item,
    }],
    remainingUncertainties: [], explanation: "quoted", ...extra,
  };
}

// Item 5: caps.

test("adjudication accepts citation labels up to 48 characters and fails longer ones untrimmed", () => {
  const appendix = "Appendix A table 2 row 10";
  assert.equal(appendix.length, 25);
  const parsed = v40SourceAdjudicationSchema.parse(proposal({ citationLabel: appendix }));
  assert.equal(parsed.selected[0].citationLabel, appendix);
  const at48 = "L".repeat(48);
  assert.equal(v40SourceAdjudicationSchema.parse(proposal({ citationLabel: at48 })).selected[0].citationLabel, at48);
  assert.equal(v40SourceAdjudicationSchema.safeParse(proposal({ citationLabel: "L".repeat(49) })).success, false);
  // End to end: a 25-character stored label selected by the model is admitted on its verbatim witness.
  const source = {
    sectionId: "app-a-2-10", citationLabel: appendix, documentCorpus: "standing_orders",
    heading: "Suspension", path: ["Debate"], sectionContent: QUOTE,
  };
  const review = validateV40Proposal({
    question: "May the House suspend the sitting?", candidates: [source], proposal: parsed,
  });
  assert.deepEqual(review.accepted, [appendix]);
});

test("adjudication accepts quotes up to 1350 characters and fails longer ones untrimmed", () => {
  const at1350 = sentence(1350);
  const parsed = v40SourceAdjudicationSchema.parse(proposal({ exactQuote: at1350 }));
  assert.equal(parsed.selected[0].exactQuote, at1350);
  assert.equal(v40SourceAdjudicationSchema.safeParse(proposal({ exactQuote: sentence(901) })).success, true);
  assert.equal(v40SourceAdjudicationSchema.safeParse(proposal({ exactQuote: sentence(1351) })).success, false);
});

test("a long quote is still verified verbatim: present in the source admits, altered rejects", () => {
  const body = sentence(1300, "A member may address the presiding officer in any official language. ");
  const source = {
    sectionId: "a", citationLabel: "A", documentCorpus: "standing_orders",
    heading: "Languages", path: ["Debate"], sectionContent: body,
  };
  const question = "A member speaks in an official language. Another member objects.";
  const review = (exactQuote: string) => validateV40Proposal({
    question, candidates: [source],
    proposal: v40SourceAdjudicationSchema.parse(proposal({ citationLabel: "A", exactQuote })),
  });
  assert.deepEqual(review(body).accepted, ["A"]);
  const altered = `${body.slice(0, 1000)} not ${body.slice(1000, 1200)}`;
  assert.ok(altered.length > 900);
  const rejected = review(altered);
  assert.deepEqual(rejected.accepted, []);
  assert.ok(rejected.rejected.includes("A:unverified-verbatim-witness"));
});

// Item 5: trimming.

test("adjudication prose and uncertainty lists are trimmed instead of failing", () => {
  const parsed = v40SourceAdjudicationSchema.parse(proposal(
    { rationale: sentence(450) },
    { explanation: sentence(600), remainingUncertainties: Array.from({ length: 7 }, (_, index) => `${index} ${sentence(300)}`) },
  ));
  assert.equal(parsed.selected[0].rationale, sentence(400));
  assert.equal(parsed.explanation, sentence(500));
  assert.equal(parsed.remainingUncertainties.length, 5);
  assert.deepEqual(parsed.remainingUncertainties.map((item) => item.length), [280, 280, 280, 280, 280]);
  assert.ok(parsed.remainingUncertainties[4].startsWith("4 "));
  // A trim never leaves half of a surrogate pair.
  const emoji = `${"x".repeat(399)}\u{1F600}`;
  assert.equal(v40SourceAdjudicationSchema.parse(proposal({ rationale: emoji })).selected[0].rationale, "x".repeat(399));
});

test("claim check prose and unaddressed parts are trimmed and the responsiveness gate still sees them", () => {
  const parsed = claimValidationSchema.parse({
    claims: [{ id: "claim-1", supported: false, reason: "partly", unsupportedSpan: sentence(700) }],
    responsiveness: {
      answersUserQuestion: true, reason: sentence(650),
      unaddressedParts: Array.from({ length: 7 }, () => sentence(200)),
    },
  });
  assert.equal(parsed.claims[0].unsupportedSpan, sentence(500));
  assert.equal(parsed.responsiveness?.reason, sentence(500));
  assert.equal(parsed.responsiveness?.unaddressedParts.length, 5);
  assert.ok(parsed.responsiveness?.unaddressedParts.every((part) => part === sentence(180)));
  assert.ok((parsed.responsiveness?.unaddressedParts.length ?? 0) > 0);
  assert.equal(claimValidationSchema.safeParse({ claims: [], responsiveness: { answersUserQuestion: "yes", reason: "", unaddressedParts: [] } }).success, false);
});

test("appeal witnesses keep at most 8 and every kept label and quote is byte-identical", () => {
  const witnesses = Array.from({ length: 10 }, (_, index) => ({
    citationLabel: `Appendix B table ${index} row ${index} column ${index} long label form`,
    exactQuote: `${index} ${sentence(1500)}`,
  }));
  const parsed = claimAppealSchema.parse({ claims: [{ id: "claim-1", supported: true, reason: "quoted", witnesses }] });
  assert.equal(parsed.claims[0].witnesses.length, 8);
  assert.deepEqual(parsed.claims[0].witnesses, witnesses.slice(0, 8));
});

// Item 4: balanced JSON extraction.

test("extractor takes the first balanced value after fences, preamble and trailing prose", () => {
  const plan = { intent: "explain_rule", searchQueries: ["suspension"] };
  const json = JSON.stringify(plan);
  for (const reply of [
    `\`\`\`json\n${json}\n\`\`\``,
    `Here is the plan:\n\`\`\`json\n${json}\n\`\`\`\nThat is all.`,
    `${json}\nNote: braces like {this} and [that] are not part of it.`,
    `Plan [draft] below: ${json} trailing }`,
  ]) {
    assert.deepEqual(JSON.parse(extractLikelyJson(reply)), plan, reply);
  }
});

test("extractor ignores brackets inside strings and keeps nested values whole", () => {
  const value = {
    notes: "a } b { c ] d [ \"quoted }\" end",
    situation: { kind: "procedure", nested: { deeper: [1, { x: "}" }] } },
  };
  const json = JSON.stringify(value);
  assert.deepEqual(JSON.parse(extractLikelyJson(`${json} and then {"second": true}`)), value);
  assert.deepEqual(JSON.parse(extractLikelyJson(`[1, [2, {"a": "]"}]] tail`)), [1, [2, { a: "]" }]]);
});

test("a truncated or mismatched reply is never repaired and still fails to parse", () => {
  for (const reply of [
    "{\"intent\": \"explain_rule\", \"situation\": {\"kind\": \"procedure\"}",
    "```json\n{\"a\": {\"b\": 1}, \"c\": [1, 2\n```",
    "{\"notes\": \"unterminated } string",
    "{\"a\": [1}, \"b\": {\"c\": 2}}",
  ]) {
    assert.throws(() => JSON.parse(extractLikelyJson(reply)), SyntaxError, reply);
  }
});

// Item 4: planner schema and fixed plan.

test("planner keeps the first 4 salient terms instead of failing, and notes may be absent", () => {
  const parsed = searchPlanSchema.parse({
    intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension"],
    salientTerms: ["one", "two", "three", "four", "five"],
  });
  assert.deepEqual(parsed.salientTerms, ["one", "two", "three", "four"]);
  assert.equal(parsed.notes, "");
  // The fixed plan carries the act this question names (read from the question text alone), as a procedure situation.
  assert.deepEqual(deterministicSearchPlan("May the House suspend the sitting?"), {
    intent: "explain_rule", preferredCorpus: null,
    // The question as asked, then its salient phrases, each searched on its own (fallbackSearchPhrases).
    searchQueries: ["May the House suspend the sitting?", "house suspend", "sitting"],
    salientTerms: [], notes: "",
    situation: {
      kind: "procedure", actor: "the house", setting: "", action: "suspend the sitting", affectedPerson: "",
      proceduralMoment: "", decisionQuestion: "", materialFacts: [], verb: "suspend", object: "the sitting",
      evidenceQueries: [],
    },
  });
});

// Item 4: route-level planner fallback with a counting provider.

const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 1]`]],
]);
const QUESTION = "May the House suspend the sitting?";
const PLANNED = "suspension of the sitting";
/** The query builder may normalise case and punctuation; the question words must be searched. */
const searchedQuestion = (queries: string[]) => queries.some((query) => /suspend the sitting/i.test(query));

type Shape = "wrapped" | "pair";

async function route(planner: "ok" | "junk" | "off-contract", options: { incident?: boolean; shape?: Record<string, Shape> } = {}) {
  const pack = [authority("SO 1", "s1")];
  const calls: Record<string, number> = {};
  const searched: string[] = [];
  const situation = {
    kind: "incident", actor: "member", setting: "Chamber", action: "suspend the sitting", affectedPerson: "",
    proceduralMoment: "debate", decisionQuestion: QUESTION,
    materialFacts: ["an occurrence was recorded"], verb: "suspend", object: "sitting",
  };
  const respond = (request: AiGenerateJsonRequest): unknown => {
    if (request.task === "query.plan") {
      if (planner === "off-contract") return { intent: "invented", searchQueries: [] };
      return {
        intent: "explain_rule", preferredCorpus: null, searchQueries: [PLANNED], salientTerms: ["suspension"], notes: "synthetic",
        ...(options.incident ? { situation } : {}),
      };
    }
    if (request.task === "scenario.adjudication") {
      return {
        selected: [{
          citationLabel: "SO 1", role: "governing", exactQuote: QUOTE,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs",
        }],
        remainingUncertainties: [], explanation: "quoted",
      };
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return {
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    };
  };
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> =>
    runGeminiChain(async () => {
      calls[request.task] = (calls[request.task] ?? 0) + 1;
      if (calls[request.task] > RUNAWAY) throw new Error("runaway retry");
      if (request.task === "query.plan" && planner === "junk") {
        // As the provider adapter reports an unparseable reply.
        throw new AiProviderError({ message: "bad json", kind: "parse", retryable: false, provider: "gemini" });
      }
      const reply = respond(request);
      const shape = options.shape?.[request.task];
      // The reply text goes through the production extractor, as the provider adapter reads it.
      const text = JSON.stringify(shape === "wrapped" ? [reply] : shape === "pair" ? [reply, reply] : reply);
      let value: unknown;
      try {
        value = JSON.parse(extractLikelyJson(text));
      } catch (error) {
        throw new AiProviderError({ message: "bad json", kind: "parse", retryable: false, provider: "gemini", cause: error });
      }
      try {
        request.validate?.(value);
      } catch (error) {
        throw new AiProviderError({ message: "structure", kind: "parse", retryable: false, provider: "gemini", cause: error });
      }
      return value as T;
    }, { sleep: async () => undefined });
  const streamText = async (_request: AiStreamTextRequest): Promise<string> => { void _request; return DRAFT; };
  const run = (async () => {
    const { runAnswerRoute } = await import("../lib/open-order/answer-route");
    const response = await runAnswerRoute(
      new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: QUESTION }) }),
      {
        generateJson, streamText,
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
    return response.text();
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const text = await Promise.race([
    run,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("route did not terminate")), 15_000); }),
  ]).finally(() => clearTimeout(timer));
  const events: Array<{ event: string; data: Record<string, unknown> }> = [];
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event && data.length > 0) events.push({ event, data: JSON.parse(data.join("\n")) as Record<string, unknown> });
  }
  const terminal = events.filter((item) => item.event === "done" || item.event === "error");
  assert.equal(terminal.length, 1, "exactly one terminal event");
  return { calls, searched, terminal: terminal[0] };
}

test("planner fallback: an unparseable plan searches the question with exactly 1 planner call", async () => {
  const result = await route("junk");
  assert.equal(result.calls["query.plan"], 1);
  assert.equal(result.terminal.event, "done");
  assert.ok(searchedQuestion(result.searched), "the fixed plan searches the question as asked");
  assert.equal(result.searched.includes(PLANNED), false);
  assert.equal((result.terminal.data.trace as Record<string, unknown>).plannerFallback, true);
});

test("planner fallback: an off-contract plan falls back with exactly 1 planner call; a valid plan does not", async () => {
  const offContract = await route("off-contract");
  assert.equal(offContract.calls["query.plan"], 1);
  assert.equal(offContract.terminal.event, "done");
  assert.ok(searchedQuestion(offContract.searched));
  assert.equal(offContract.searched.includes(PLANNED), false);
  assert.equal((offContract.terminal.data.trace as Record<string, unknown>).plannerFallback, true);
  const ok = await route("ok");
  assert.equal(ok.calls["query.plan"], 1);
  assert.equal(ok.terminal.event, "done");
  assert.ok(ok.searched.includes(PLANNED));
  assert.equal("plannerFallback" in (ok.terminal.data.trace as Record<string, unknown>), false);
});

// Single-object array unwrap.

test("extractor unwraps an array whose only element is an object and leaves every other array as is", () => {
  const plan = { intent: "explain_rule", searchQueries: ["suspension"], nested: [{ a: 1 }] };
  for (const reply of [
    JSON.stringify([plan]),
    `\`\`\`json\n[ ${JSON.stringify(plan)} ]\n\`\`\``,
    `Here it is: [${JSON.stringify(plan)}] done.`,
  ]) {
    assert.deepEqual(JSON.parse(extractLikelyJson(reply)), plan, reply);
  }
  for (const value of [[plan, plan], [], [1], ["text"], [null], [[plan]]]) {
    assert.deepEqual(JSON.parse(extractLikelyJson(JSON.stringify(value))), value, JSON.stringify(value));
  }
  // A cut-off wrapped reply is still never repaired.
  assert.throws(() => JSON.parse(extractLikelyJson(`[${JSON.stringify(plan)}`)), SyntaxError);
});

type RouteResult = Awaited<ReturnType<typeof route>>;
function served(result: RouteResult) {
  const data = result.terminal.data;
  return {
    event: result.terminal.event,
    degraded: data.degraded,
    fallbackReason: data.fallbackReason ?? null,
    answerText: data.answerText,
    authorities: (data.authorities as Array<{ citationLabel?: string }> | undefined)?.map((item) => item.citationLabel) ?? [],
    plannerFallback: (data.trace as Record<string, unknown>).plannerFallback ?? false,
  };
}

test("planner: a plan wrapped in a single-element array is used as the plan, with no fallback", async () => {
  const plain = await route("ok");
  const wrapped = await route("ok", { shape: { "query.plan": "wrapped" } });
  assert.equal(wrapped.calls["query.plan"], 1);
  assert.ok(wrapped.searched.includes(PLANNED));
  assert.deepEqual(wrapped.searched, plain.searched);
  assert.deepEqual(served(wrapped), served(plain));
  assert.equal(served(wrapped).plannerFallback, false);
});

test("claim check: a verdict wrapped in a single-element array gives the same checked answer", async () => {
  const plain = await route("ok");
  const wrapped = await route("ok", { shape: { "answer.validate": "wrapped" } });
  assert.ok((wrapped.calls["answer.validate"] ?? 0) >= 1);
  assert.equal(served(plain).event, "done");
  assert.notEqual(served(plain).degraded, true);
  assert.equal(served(plain).fallbackReason, null);
  assert.deepEqual(served(wrapped), served(plain));
});

test("adjudication: a proposal wrapped in a single-element array gives the same checked answer", async () => {
  const plain = await route("ok", { incident: true });
  const wrapped = await route("ok", { incident: true, shape: { "scenario.adjudication": "wrapped" } });
  assert.ok((plain.calls["scenario.adjudication"] ?? 0) >= 1, "the incident adjudication stage ran");
  assert.equal(wrapped.calls["scenario.adjudication"], plain.calls["scenario.adjudication"]);
  assert.equal(served(plain).event, "done");
  assert.notEqual(served(plain).degraded, true);
  assert.deepEqual(served(plain).authorities, ["SO 1"]);
  assert.deepEqual(served(wrapped), served(plain));
});

test("planner: a two-element array is not unwrapped and reaches the as-asked fallback with exactly 1 call", async () => {
  const result = await route("ok", { shape: { "query.plan": "pair" } });
  assert.equal(result.calls["query.plan"], 1);
  assert.equal(result.terminal.event, "done");
  assert.ok(searchedQuestion(result.searched));
  assert.equal(result.searched.includes(PLANNED), false);
  assert.equal(served(result).plannerFallback, true);
});

test("bottom line recovery stays strict at 900: 900 is kept whole and 901 is rejected, not cut", () => {
  const at900 = sentence(900);
  assert.equal(bottomLineRecoverySchema.parse({ bottomLine: at900 }).bottomLine, at900);
  assert.equal(bottomLineRecoverySchema.safeParse({ bottomLine: sentence(901) }).success, false);
});
