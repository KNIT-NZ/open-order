import assert from "node:assert/strict";
import test from "node:test";
import { AiProviderError } from "../lib/ai/errors";
import { runClaimValidationWithRetry } from "../lib/ai/provider-resilience";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import {
  GROQ_QUESTION_REQUEST_CAP,
  createGroqQuestionBudget,
  generateJson,
  resetGroqForTests,
  setGroqSleepForTests,
  streamText,
  type FetchLike,
} from "../lib/ai/groq";
import { AI_UNAVAILABLE_NOTICE } from "../lib/open-order/status-line";
import { QUOTE, answerDraft, askRoute } from "./answer-route-harness";

// HTTP 503 from Groq: a bounded retry with backoff inside the one-question request budget.
// Mocks only: a scripted fetch, a recorded sleep and no real wait.
const ENV_KEYS = ["OPEN_ORDER_GROQ_ENABLED", "GROQ_API_KEY", "GROQ_MODEL", "OPEN_ORDER_INFERENCE_MODE"] as const;
const DRAFT = answerDraft([["Bottom line:", [`${QUOTE} [SO 1]`]], ["What this means:", [`${QUOTE} [SO 1]`]]]);
const UNAVAILABLE = "The AI provider is temporarily unavailable.";
const BUDGET_MESSAGE = "The AI provider returned HTTP 400.";

type Harness = { sleeps: number[]; restore: () => void };

function setUp(): Harness {
  const saved = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.OPEN_ORDER_GROQ_ENABLED = "true";
  process.env.GROQ_API_KEY = "gsk_test_key_not_real";
  process.env.GROQ_MODEL = "openai/gpt-oss-20b";
  const sleeps: number[] = [];
  setGroqSleepForTests(async (ms) => { sleeps.push(ms); });
  return {
    sleeps,
    restore: () => {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetGroqForTests();
    },
  };
}

const status = (code: number) => new Response(JSON.stringify({ error: { message: "busy" } }), {
  status: code, headers: { "Content-Type": "application/json" },
});
const completion = (content: string) => new Response(JSON.stringify({
  choices: [{ finish_reason: "stop", message: { role: "assistant", content } }],
}), { status: 200, headers: { "Content-Type": "application/json" } });
const sse = (content: string) => new Response(
  `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
  { status: 200 },
);

function scripted(responses: Array<() => Response>): { fetch: FetchLike; calls: () => number } {
  let calls = 0;
  return {
    fetch: async () => {
      calls += 1;
      const next = responses.shift();
      if (!next) throw new Error("unexpected extra fetch");
      return next();
    },
    calls: () => calls,
  };
}

const jsonRequest = (task: AiGenerateJsonRequest["task"] = "query.plan") => ({
  task, systemInstruction: "Reply with JSON.", prompt: "May the House sit?", temperature: 0,
});

test("groq 503: one 503 then a 200 is served, and each request takes one unit of the question budget", async () => {
  const h = setUp();
  try {
    const budget = createGroqQuestionBudget();
    const script = scripted([() => status(503), () => completion("{\"ok\":true}")]);
    const events: string[] = [];
    const value = await generateJson<{ ok: boolean }>({
      ...jsonRequest(),
      groqQuestionBudget: budget,
      onProviderAttempt: (attempt) => events.push(attempt.outcome),
      onProviderRetry: () => events.push("retry"),
    }, script.fetch);
    assert.equal(value.ok, true);
    assert.equal(script.calls(), 2);
    assert.equal(budget.remaining, GROQ_QUESTION_REQUEST_CAP - 2);
    assert.deepEqual(events, ["5xx", "retry", "ok"]);
    assert.equal(h.sleeps.length, 1);
    assert.ok(h.sleeps[0] >= 700 && h.sleeps[0] < 950, String(h.sleeps[0]));

    for (const withChunk of [false, true]) {
      const draftBudget = createGroqQuestionBudget();
      const draft = scripted([() => status(503), () => (withChunk ? sse("kept") : completion("kept"))]);
      const text = await streamText({
        task: "answer.generate", systemInstruction: "Draft.", prompt: "May the House sit?",
        groqQuestionBudget: draftBudget,
        onChunk: withChunk ? () => undefined : undefined,
      }, draft.fetch);
      assert.equal(text, "kept");
      assert.equal(draft.calls(), 2);
      assert.equal(draftBudget.remaining, GROQ_QUESTION_REQUEST_CAP - 2);
    }
  } finally {
    h.restore();
  }
});

test("groq 503: every attempt a 503 fails closed after two retries with the existing error", async () => {
  const h = setUp();
  try {
    const budget = createGroqQuestionBudget();
    const script = scripted([() => status(503), () => status(503), () => status(503), () => completion("{\"ok\":true}")]);
    const error = await generateJson({ ...jsonRequest(), groqQuestionBudget: budget }, script.fetch)
      .catch((caught: unknown) => caught);
    assert.ok(error instanceof AiProviderError);
    assert.equal(error.statusCode, 503);
    assert.equal(error.kind, "unavailable");
    assert.equal(error.message, UNAVAILABLE);
    assert.equal(error.rawMessage, "groq_http_503");
    assert.equal(script.calls(), 3);
    assert.equal(budget.remaining, GROQ_QUESTION_REQUEST_CAP - 3);
    assert.equal(h.sleeps.length, 2);
    assert.ok(h.sleeps[0] >= 700 && h.sleeps[0] < 950, String(h.sleeps[0]));
    assert.ok(h.sleeps[1] >= 1400 && h.sleeps[1] < 1650, String(h.sleeps[1]));
  } finally {
    h.restore();
  }
});

test("groq 503: with one request left a 503 is not retried and the budget failure is thrown with no wait", async () => {
  const h = setUp();
  try {
    const budget = { remaining: 1 };
    const script = scripted([() => status(503), () => completion("{\"ok\":true}")]);
    const events: string[] = [];
    const error = await generateJson({
      ...jsonRequest(),
      groqQuestionBudget: budget,
      onProviderAttempt: (attempt) => events.push(attempt.outcome),
      onProviderRetry: () => events.push("retry"),
    }, script.fetch).catch((caught: unknown) => caught);
    assert.ok(error instanceof AiProviderError);
    assert.equal(error.retryable, false);
    assert.equal(error.statusCode, 400);
    assert.equal(error.message, BUDGET_MESSAGE);
    assert.equal(error.rawMessage, "groq_budget");
    assert.equal(script.calls(), 1);
    assert.equal(budget.remaining, 0);
    assert.deepEqual(events, ["5xx"]);
    assert.deepEqual(h.sleeps, []);

    const two = { remaining: 2 };
    const twice = scripted([() => status(503), () => status(503), () => completion("{\"ok\":true}")]);
    const second = await generateJson({ ...jsonRequest(), groqQuestionBudget: two }, twice.fetch)
      .catch((caught: unknown) => caught);
    assert.ok(second instanceof AiProviderError);
    assert.equal(second.message, BUDGET_MESSAGE);
    assert.equal(twice.calls(), 2);
    assert.equal(two.remaining, 0);
    assert.equal(h.sleeps.length, 1);

    const streamBudget = { remaining: 1 };
    const draft = scripted([() => status(503), () => completion("kept")]);
    const blocked = await streamText({
      task: "answer.generate", systemInstruction: "Draft.", prompt: "May the House sit?", groqQuestionBudget: streamBudget,
    }, draft.fetch).catch((caught: unknown) => caught);
    assert.ok(blocked instanceof AiProviderError);
    assert.equal(blocked.message, BUDGET_MESSAGE);
    assert.equal(draft.calls(), 1);
    assert.equal(h.sleeps.length, 1);

    const wrappedBudget = { remaining: 1 };
    const wrapped = scripted([() => status(503), () => completion("{\"ok\":true}")]);
    await runClaimValidationWithRetry({
      requestStartedAt: Date.now(),
      sleep: async () => undefined,
      invoke: () => generateJson({ ...jsonRequest("answer.validate"), groqQuestionBudget: wrappedBudget, groqWrappedRetry: true }, wrapped.fetch),
    }).catch(() => undefined);
    assert.equal(wrapped.calls(), 1);
    assert.equal(wrappedBudget.remaining, 0);
  } finally {
    h.restore();
  }
});

test("groq 503: other statuses keep their retry and their budget edge as before", async () => {
  const h = setUp();
  try {
    for (const code of [429, 500, 502, 504]) {
      h.sleeps.length = 0;
      const budget = createGroqQuestionBudget();
      const all = scripted([() => status(code), () => status(code), () => status(code)]);
      const error = await generateJson({ ...jsonRequest(), groqQuestionBudget: budget }, all.fetch)
        .catch((caught: unknown) => caught);
      assert.ok(error instanceof AiProviderError, String(code));
      assert.equal(error.statusCode, code);
      assert.equal(error.retryable, true);
      assert.equal(all.calls(), 3, String(code));
      assert.equal(h.sleeps.length, 2, String(code));

      h.sleeps.length = 0;
      const edge = { remaining: 1 };
      const once = scripted([() => status(code), () => completion("{\"ok\":true}")]);
      const events: string[] = [];
      const edgeError = await generateJson({
        ...jsonRequest(),
        groqQuestionBudget: edge,
        onProviderAttempt: (attempt) => events.push(attempt.outcome),
        onProviderRetry: () => events.push("retry"),
      }, once.fetch).catch((caught: unknown) => caught);
      assert.ok(edgeError instanceof AiProviderError, String(code));
      assert.equal(edgeError.message, BUDGET_MESSAGE);
      assert.equal(once.calls(), 1, String(code));
      assert.equal(h.sleeps.length, 1, String(code));
      assert.deepEqual(events, [code === 429 ? "429" : "5xx", "retry", "other"], String(code));
    }
    for (const code of [400, 401, 404, 501]) {
      h.sleeps.length = 0;
      const budget = createGroqQuestionBudget();
      const one = scripted([() => status(code), () => completion("{\"ok\":true}")]);
      const error = await generateJson({ ...jsonRequest(), groqQuestionBudget: budget }, one.fetch)
        .catch((caught: unknown) => caught);
      assert.ok(error instanceof AiProviderError, String(code));
      assert.equal(error.statusCode, code);
      assert.equal(error.retryable, false);
      assert.equal(one.calls(), 1, String(code));
      assert.equal(budget.remaining, GROQ_QUESTION_REQUEST_CAP - 1);
      assert.deepEqual(h.sleeps, []);
    }
  } finally {
    h.restore();
  }
});

test("groq 503: planner and draft calls together never pass the question cap", async () => {
  const h = setUp();
  try {
    const budget = createGroqQuestionBudget();
    let calls = 0;
    const always503: FetchLike = async () => { calls += 1; return status(503); };
    for (let round = 0; round < 6; round += 1) {
      await runClaimValidationWithRetry({
        phase: "planning",
        requestStartedAt: Date.now(),
        sleep: async () => undefined,
        invoke: () => generateJson({ ...jsonRequest("query.plan"), groqQuestionBudget: budget, groqWrappedRetry: true }, always503),
      }).catch(() => undefined);
      await streamText({
        task: "answer.generate", systemInstruction: "Draft.", prompt: "May the House sit?", groqQuestionBudget: budget,
      }, always503).catch(() => undefined);
      assert.ok(calls <= GROQ_QUESTION_REQUEST_CAP, String(calls));
    }
    assert.equal(calls, GROQ_QUESTION_REQUEST_CAP);
    assert.equal(budget.remaining, 0);
  } finally {
    h.restore();
  }
});

// The answer route with the real Groq adapter behind a scripted fetch. Each request is answered by
// its kind: planner, source adjudicator, Bottom line rebuild, claim check or draft.
type Kind = "plan" | "adjudicate" | "rebuild" | "check" | "draft";
function kindOf(body: { stream?: boolean; messages?: Array<{ content?: string }> }): Kind {
  const system = String(body.messages?.[0]?.content ?? "");
  if (system.includes("ONLY planning targeted retrieval")) return "plan";
  if (system.includes("PROCEDURAL SOURCE adjudicator")) return "adjudicate";
  if (system.includes("repair a missing Bottom line")) return "rebuild";
  if (system.includes("strict evidence-entailment validator")) return "check";
  return "draft";
}

async function routeWithGroq(fails: (kind: Kind, index: number) => boolean): Promise<{ done: Record<string, unknown>; calls: Kind[] }> {
  const calls: Kind[] = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { stream?: boolean; messages?: Array<{ content?: string }> };
    const kind = kindOf(body);
    calls.push(kind);
    if (fails(kind, calls.length)) return status(503);
    if (kind === "plan") {
      return completion(JSON.stringify({
        intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension of the sitting"], salientTerms: ["suspension"], notes: "synthetic",
        situation: { kind: "procedure", actor: "member", setting: "Chamber", action: "suspend the sitting", affectedPerson: "", proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?", materialFacts: [], verb: "suspend", object: "sitting" },
      }));
    }
    if (kind === "adjudicate") {
      return completion(JSON.stringify({
        selected: [{ citationLabel: "SO 1", role: "governing", exactQuote: QUOTE, actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs" }],
        remainingUncertainties: [], explanation: "quoted",
      }));
    }
    if (kind === "rebuild") return completion(JSON.stringify({ bottomLine: `${QUOTE} [SO 1]` }));
    if (kind === "check") {
      const prompt = String(body.messages?.[1]?.content ?? "");
      const found = [...prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
      return completion(JSON.stringify({
        claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
        responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] },
      }));
    }
    return body.stream ? sse(DRAFT) : completion(DRAFT);
  };
  const { done } = await askRoute({
    draft: DRAFT,
    providers: {
      generateJson: <T,>(request: AiGenerateJsonRequest) => generateJson<T>(request, fetchImpl),
      streamText: (request: AiStreamTextRequest) => streamText(request, fetchImpl),
    },
    retryClock: { sleep: async () => undefined },
  });
  return { done, calls };
}

test("groq 503 route: a draft 503 then a 200 is served, with two draft requests", async () => {
  const h = setUp();
  try {
    let draftSeen = 0;
    const { done, calls } = await routeWithGroq((kind) => kind === "draft" && (draftSeen += 1) === 1);
    assert.equal(done.fallbackCode, "none");
    assert.ok(String(done.answerText).includes(QUOTE));
    assert.equal(calls.filter((kind) => kind === "draft").length, 2);
    assert.ok(calls.length <= GROQ_QUESTION_REQUEST_CAP, String(calls.length));
  } finally {
    h.restore();
  }
});

test("groq 503 route: a draft that is always 503 fails closed with no answer", async () => {
  const h = setUp();
  try {
    const { done, calls } = await routeWithGroq((kind) => kind === "draft");
    assert.equal(done.fallbackCode, "drafting_unavailable");
    assert.equal(done.abstained, true);
    assert.equal(String(done.answerText).includes(QUOTE), false);
    assert.equal(calls.filter((kind) => kind === "draft").length, 3);
    assert.ok(calls.length <= GROQ_QUESTION_REQUEST_CAP, String(calls.length));
  } finally {
    h.restore();
  }
});

test("groq 503 route: a planner that is always 503 fails closed with the existing notice", async () => {
  const h = setUp();
  try {
    const { done, calls } = await routeWithGroq(() => true);
    assert.equal(done.fallbackCode, "planning_unavailable");
    assert.equal(done.answerText, AI_UNAVAILABLE_NOTICE);
    assert.deepEqual(calls, ["plan", "plan"]);
  } finally {
    h.restore();
  }
});

test("groq 503 route: no pattern of 503s takes the route past the question cap", async () => {
  const h = setUp();
  try {
    for (let mask = 0; mask < 64; mask += 1) {
      const { done, calls } = await routeWithGroq((_kind, index) => index > 6 || ((mask >> (index - 1)) & 1) === 1);
      assert.ok(calls.length <= GROQ_QUESTION_REQUEST_CAP, `mask ${mask}: ${calls.length}`);
      assert.ok(typeof done.fallbackCode === "string", `mask ${mask}`);
      if (done.fallbackCode !== "none") assert.equal(String(done.answerText).includes(QUOTE), false, `mask ${mask}`);
    }
  } finally {
    h.restore();
  }
});
