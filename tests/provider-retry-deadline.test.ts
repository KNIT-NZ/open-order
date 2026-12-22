// Stage retry deadline and call bound. Constructed inputs, fake clock, mocks only: no provider or network call.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import { runGeminiChain } from "../lib/ai/gemini";
import { generateJson as groqGenerateJson, resetGroqForTests, setGroqSleepForTests, type FetchLike } from "../lib/ai/groq";
import {
  AiOperationFailure,
  runClaimValidationWithRetry,
  STAGE_RETRY_DELAY_MAX_MS,
  STAGE_RETRY_DELAY_MIN_MS,
  STAGE_RETRY_RESERVE_MS,
} from "../lib/ai/provider-resilience";
import { ANSWER_STREAM_DEADLINE_MS } from "../lib/open-order/answer-stream";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse } from "../lib/procedural-search";
import { answerDraft, authority, EF_OK, QUOTE } from "./answer-route-harness";

const START = 1_000_000;
const DEADLINE = START + ANSWER_STREAM_DEADLINE_MS;
/** A runaway mutant stops here instead of looping forever. */
const RUNAWAY = 20;

function providerError(statusCode: number): AiProviderError {
  return new AiProviderError({ message: "synthetic", kind: "unknown", statusCode, retryable: false, provider: "gemini" });
}

/** An untyped upstream error carrying only an HTTP status, classified by the production same-model layer. */
function upstreamStatus(status: number): Error {
  return Object.assign(new Error("synthetic upstream failure"), { status });
}

async function withEnv<T>(name: string, value: string | undefined, run: () => Promise<T>): Promise<T> {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name]; else process.env[name] = value;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env[name]; else process.env[name] = previous;
  }
}

/** Calls the wrapper with a constant fake clock and a failing invoke; returns invoke count and outcome. */
async function wrapped(input: { at: number; failures: number; status?: number; failWith?: () => unknown }) {
  let calls = 0;
  const sleeps: number[] = [];
  let outcome: unknown;
  try {
    outcome = await runClaimValidationWithRetry({
      requestStartedAt: START,
      deadlineAt: DEADLINE,
      now: () => input.at,
      sleep: async (ms) => { sleeps.push(ms); },
      invoke: async () => {
        calls += 1;
        if (calls > RUNAWAY) throw new Error("runaway retry");
        if (calls <= input.failures) throw input.failWith ? input.failWith() : providerError(input.status ?? 503);
        return "ok";
      },
    });
  } catch (error) {
    outcome = error;
  }
  return { calls, sleeps, outcome };
}

function assertDelay(ms: number): void {
  assert.ok(ms >= STAGE_RETRY_DELAY_MIN_MS && ms <= STAGE_RETRY_DELAY_MAX_MS, String(ms));
}

test("stage retry: a transient 503 more than 30s into the request is retried once", async () => {
  const result = await wrapped({ at: START + 45_000, failures: 1 });
  assert.equal(result.calls, 2);
  assert.equal(result.sleeps.length, 1);
  assertDelay(result.sleeps[0]);
  assert.deepEqual(result.outcome, { value: "ok", attempts: 2 });
});

test("stage retry: no retry once the retry would enter the reserve before the deadline", async () => {
  const inside = await wrapped({ at: DEADLINE - STAGE_RETRY_RESERVE_MS - STAGE_RETRY_DELAY_MAX_MS, failures: 1 });
  assert.equal(inside.calls, 1);
  assert.ok(inside.outcome instanceof AiOperationFailure);
  assert.equal(inside.outcome.diagnostic.retryable, true);
  assert.equal(inside.outcome.diagnostic.attempts, 1);
  const justOutside = await wrapped({ at: DEADLINE - STAGE_RETRY_RESERVE_MS - STAGE_RETRY_DELAY_MAX_MS - 1, failures: 1 });
  assert.equal(justOutside.calls, 2);
});

test("stage retry: persistent HTTP 500, 502, 503 and 504 stop after exactly 2 invokes", async () => {
  for (const status of [500, 502, 503, 504]) {
    const result = await wrapped({ at: START + 1_000, failures: Infinity, status });
    assert.equal(result.calls, 2, `status ${status}`);
    assert.ok(result.outcome instanceof AiOperationFailure, `status ${status}`);
    assert.equal(result.outcome.diagnostic.kind, "provider_transient");
    assert.equal(result.outcome.diagnostic.attempts, 2);
  }
});

test("stage retry: 429 and non-5xx statuses are not retried", async () => {
  for (const status of [429, 408, 501, 520, 529]) {
    const result = await wrapped({ at: START + 1_000, failures: Infinity, status });
    assert.equal(result.calls, 1, `status ${status}`);
    assert.equal(result.sleeps.length, 0, `status ${status}`);
  }
});

test("stage retry: non-transient failures are never retried", async () => {
  for (const status of [400, 401, 501]) {
    const result = await wrapped({ at: START + 1_000, failures: Infinity, status });
    assert.equal(result.calls, 1, `status ${status}`);
    assert.ok(result.outcome instanceof AiOperationFailure);
    assert.equal(result.outcome.diagnostic.retryable, false);
  }
  const parse = await wrapped({
    at: START + 1_000, failures: Infinity,
    failWith: () => new AiProviderError({ message: "bad json", kind: "parse", retryable: false, provider: "gemini" }),
  });
  assert.equal(parse.calls, 1);
});

test("stage retry: the zero-billed tester lane retries only answer validation", async () => {
  const result = await withEnv("OPEN_ORDER_INFERENCE_MODE", "zero-billed-test", async () => {
    const blocked = await wrapped({ at: START + 1_000, failures: Infinity });
    let calls = 0;
    const recovered = await runClaimValidationWithRetry({
      phase: "claim_validation",
      answerValidation: true,
      requestStartedAt: START,
      deadlineAt: DEADLINE,
      now: () => START + 1_000,
      sleep: async () => undefined,
      invoke: async () => {
        calls += 1;
        if (calls === 1) throw providerError(503);
        return "ok";
      },
    });
    return { blocked, calls, recovered };
  });
  assert.equal(result.blocked.calls, 1);
  assert.ok(result.blocked.outcome instanceof AiOperationFailure);
  assert.equal(result.blocked.outcome.diagnostic.retryable, true);
  assert.equal(result.calls, 2);
  assert.deepEqual(result.recovered, { value: "ok", attempts: 2 });
});

test("stage retry: wrapper over the same-model layer makes exactly 2 provider calls", async () => {
  await withEnv("GEMINI_FREE_TIER_MODELS", undefined, () => withEnv("GEMINI_MODEL", undefined, async () => {
    let providerCalls = 0;
    const failure = await runClaimValidationWithRetry({
      requestStartedAt: START, deadlineAt: DEADLINE, now: () => START + 1_000, sleep: async () => undefined,
      invoke: () => runGeminiChain(async () => {
        providerCalls += 1;
        if (providerCalls > RUNAWAY) throw new Error("runaway retry");
        throw upstreamStatus(503);
      }, { sleep: async () => undefined }),
    }).catch((error: unknown) => error);
    assert.ok(failure instanceof AiOperationFailure);
    assert.equal(providerCalls, 2);
  }));
});

// Route level: the fake generateJson runs the real same-model layer around a counting provider.

type Fault = { task: string; status: number | "parse" };

function plan(kind: "incident" | "procedure") {
  return {
    intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension of the sitting"],
    salientTerms: ["suspension"], notes: "synthetic",
    situation: {
      kind, actor: "member", setting: "Chamber", action: "suspend the sitting", affectedPerson: "",
      proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
      materialFacts: kind === "incident" ? ["an occurrence was recorded"] : [],
      verb: "suspend", object: "sitting",
    },
  };
}

const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 1]`]],
]);

async function route(input: { fault?: Fault; incident?: boolean; offsetMs?: number; lane?: "default" | "groq" }) {
  const pack = [authority("SO 1", "s1")];
  const calls: Record<string, number> = {};
  let streamCalls = 0;
  const respond = (request: AiGenerateJsonRequest): unknown => {
    if (request.task === "query.plan") return plan(input.incident ? "incident" : "procedure");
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
  // Opt-in Groq lane: the production Groq adapter runs over a counting fetch.
  let active: AiGenerateJsonRequest | null = null;
  const groqFetch: FetchLike = async () => {
    const request = active as AiGenerateJsonRequest;
    calls[request.task] = (calls[request.task] ?? 0) + 1;
    if (calls[request.task] > RUNAWAY) throw new Error("runaway retry");
    if (input.fault?.task === request.task && typeof input.fault.status === "number") {
      return new Response(JSON.stringify({ error: { message: "synthetic" } }), {
        status: input.fault.status, headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(respond(request)) } }] }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  };
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => input.lane === "groq"
    ? (active = request, groqGenerateJson<T>(request, groqFetch))
    : runGeminiChain(async () => {
      calls[request.task] = (calls[request.task] ?? 0) + 1;
      if (calls[request.task] > RUNAWAY) throw new Error("runaway retry");
      if (input.fault?.task === request.task) {
        if (input.fault.status === "parse") {
          throw new AiProviderError({ message: "bad json", kind: "parse", retryable: false, provider: "gemini" });
        }
        throw upstreamStatus(input.fault.status);
      }
      const value = respond(request);
      request.validate?.(value);
      return value as T;
    }, { sleep: async () => undefined });
  const streamText = async (_request: AiStreamTextRequest): Promise<string> => {
    void _request;
    streamCalls += 1;
    return DRAFT;
  };
  const sleeps: number[] = [];
  const offset = input.offsetMs ?? 0;
  const run = (async () => {
    const { runAnswerRoute } = await import("../lib/open-order/answer-route");
    const response = await runAnswerRoute(
      new NextRequest("http://localhost/api/ai/answer", {
        method: "POST", body: JSON.stringify({ question: "May the House suspend the sitting?" }),
      }),
      {
        generateJson, streamText,
        retryClock: { now: () => Date.now() + offset, sleep: async (ms) => { sleeps.push(ms); } },
        loadEditionFacts: async () => EF_OK,
        loadHeadings: async () => [],
        searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
          query: "suspension", corpus: null, limit: 10, offset: 0, total: pack.length, hasMore: false, results: pack,
        }),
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
  return { calls, streamCalls, sleeps, events, terminal: terminal[0] };
}

test("planner: persistent 503 makes exactly 2 provider calls and ends with a retry-later done event", async () => {
  const result = await route({ fault: { task: "query.plan", status: 503 } });
  assert.equal(result.calls["query.plan"], 2);
  assert.deepEqual(Object.keys(result.calls), ["query.plan"]);
  assert.equal(result.streamCalls, 0);
  assert.equal(result.terminal.event, "done");
  assert.equal(result.terminal.data.fallbackCode, "planning_unavailable");
  assert.equal(result.terminal.data.retryable, true);
  assert.equal(result.terminal.data.degraded, true);
  assert.match(String(result.terminal.data.answerText), /temporarily unavailable.*retry in a moment/);
  assert.deepEqual(result.terminal.data.authorities, []);
  assert.equal(result.sleeps.length, 1);
  assertDelay(result.sleeps[0]);
});

test("planner: success makes exactly 1 planner call", async () => {
  const result = await route({});
  assert.equal(result.calls["query.plan"], 1);
  assert.equal(result.terminal.event, "done");
  assert.notEqual(result.terminal.data.fallbackCode, "planning_unavailable");
});

test("planner: a non-transient failure makes exactly 1 call and is never retried", async () => {
  const http = await route({ fault: { task: "query.plan", status: 400 } });
  assert.equal(http.calls["query.plan"], 1);
  assert.equal(http.terminal.event, "error");
  assert.equal(http.sleeps.length, 0);
  // An unparseable plan continues on the fixed plan instead of the error event.
  const parse = await route({ fault: { task: "query.plan", status: "parse" } });
  assert.equal(parse.calls["query.plan"], 1);
  assert.equal(parse.terminal.event, "done");
  assert.equal(parse.sleeps.length, 0);
});

test("wrapped stages: persistent 503 makes exactly 2 calls per stage and still ends with a done event", async () => {
  const validation = await route({ fault: { task: "answer.validate", status: 503 } });
  assert.equal(validation.calls["answer.validate"], 2);
  assert.equal(validation.terminal.event, "done");
  assert.equal(validation.terminal.data.fallbackCode, "validation_unavailable");
  assert.match(String(validation.terminal.data.claimValidationNote), /retryable=true/);
  const adjudication = await route({ incident: true, fault: { task: "scenario.adjudication", status: 503 } });
  assert.equal(adjudication.calls["scenario.adjudication"], 2);
  assert.equal(adjudication.terminal.event, "done");
  assert.equal(adjudication.terminal.data.degraded, true);
});

test("wrapped stages: inside the reserve near the request deadline there is no stage retry", async () => {
  const late = ANSWER_STREAM_DEADLINE_MS - STAGE_RETRY_RESERVE_MS;
  const result = await route({ offsetMs: late, fault: { task: "answer.validate", status: 503 } });
  assert.equal(result.calls["answer.validate"], 1);
  assert.equal(result.sleeps.length, 0);
  assert.equal(result.terminal.event, "done");
});

test("planner: the retry stage label is the exact busy notice ending in a single ellipsis codepoint", async () => {
  const expected = "The AI service was busy, trying again\u2026";
  const result = await route({ fault: { task: "query.plan", status: 503 } });
  const labels = result.events
    .filter((item) => item.event === "stage" && item.data.key === "planning")
    .map((item) => String(item.data.label))
    .filter((label) => label !== "Planning retrieval");
  assert.deepEqual(labels, [expected]);
  const label = labels[0];
  assert.equal(label.codePointAt(label.length - 1), 0x2026);
  assert.equal(label.includes("..."), false);
  assert.equal([...label].length, 38);
});

test("stage retry: literal deadline boundary with the 270s request budget and 2.5s max backoff", async () => {
  // Deadline 270_000 ms after the request start. A retry needs up to 2_500 ms plus the 60_000 ms reserve.
  const at = async (elapsed: number) => {
    let calls = 0;
    await runClaimValidationWithRetry({
      requestStartedAt: START,
      now: () => START + elapsed,
      sleep: async () => undefined,
      invoke: async () => {
        calls += 1;
        if (calls === 1) throw providerError(503);
        return "ok";
      },
    }).catch(() => undefined);
    return calls;
  };
  assert.equal(await at(207_499), 2);
  assert.equal(await at(207_500), 1);
});

test("planner: in the Groq lane persistent 503 makes exactly 2 provider calls", async () => {
  const keys = ["OPEN_ORDER_GROQ_ENABLED", "GROQ_API_KEY", "GROQ_MODEL", "OPEN_ORDER_INFERENCE_MODE"] as const;
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  try {
    delete process.env.OPEN_ORDER_INFERENCE_MODE;
    process.env.OPEN_ORDER_GROQ_ENABLED = "true";
    process.env.GROQ_API_KEY = "test_key_not_real";
    process.env.GROQ_MODEL = "openai/gpt-oss-20b";
    setGroqSleepForTests(async () => undefined);
    const groq = await route({ lane: "groq", fault: { task: "query.plan", status: 503 } });
    assert.ok(groq.calls["query.plan"] <= 2);
    // Wrapped like the other stages: the adapter makes no inner retry, so 2 wrapper attempts = 2 calls.
    assert.equal(groq.calls["query.plan"], 2);
    assert.deepEqual(Object.keys(groq.calls), ["query.plan"]);
    assert.equal(groq.terminal.event, "done");
    assert.equal(groq.terminal.data.fallbackCode, "planning_unavailable");
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    resetGroqForTests();
  }
});
