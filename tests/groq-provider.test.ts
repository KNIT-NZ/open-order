import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AiProviderError } from "../lib/ai/errors";
import { generateJson as routeGenerateJson } from "../lib/ai";
import { AiOperationFailure, classifyAiError, runClaimValidationWithRetry } from "../lib/ai/provider-resilience";
import { getAiCandidates } from "../lib/ai/routes";
import type { AiTask } from "../lib/ai/types";
import { clientCheckNote } from "../lib/open-order/client-check-note";
import {
  generateJson,
  GROQ_MAX_OUTPUT_TOKENS,
  GROQ_MODEL_CANDIDATES,
  GROQ_QUESTION_REQUEST_CAP,
  GROQ_RETRY_AFTER_CAP_MS,
  createGroqQuestionBudget,
  groqArmedTimeoutMs,
  groqEnabled,
  groqRequestTimeoutMs,
  isGroqConfigured,
  resetGroqForTests,
  setGroqLoggerForTests,
  setGroqRequestTimeoutForTests,
  setGroqSleepForTests,
  streamText,
  type FetchLike,
  type GroqLogRecord,
} from "../lib/ai/groq";

const KEY = "gsk_test_key_not_real";
const MODEL = "openai/gpt-oss-20b";
const PROMPT = "May the House sit on Tuesday? UNIQUE_PROMPT_DO_NOT_LOG";
const SYSTEM = "Reply with JSON. UNIQUE_SYSTEM_DO_NOT_LOG";
const ANSWER = "UNIQUE_ANSWER_DO_NOT_LOG";
const SECRET = "UNIQUE_PROVIDER_BODY_DO_NOT_LOG";
const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

const ENV_KEYS = [
  "OPEN_ORDER_GROQ_ENABLED",
  "GROQ_API_KEY",
  "GROQ_MODEL",
  "AI_ROUTE_OVERRIDE",
  "OPEN_ORDER_ALLOW_NON_GEMINI",
  "OPEN_ORDER_INFERENCE_MODE",
  "GEMINI_MODEL",
  "GEMINI_API_KEY",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
] as const;

function snapshot(): Map<string, string | undefined> {
  return new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restore(saved: Map<string, string | undefined>): void {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetGroqForTests();
}

function isolate(): void {
  for (const key of ENV_KEYS) delete process.env[key];
}

function enable(model = MODEL): void {
  process.env.OPEN_ORDER_GROQ_ENABLED = "true";
  process.env.GROQ_API_KEY = KEY;
  process.env.GROQ_MODEL = model;
}

function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function successBody(content: string): unknown {
  return { choices: [{ message: { role: "assistant", content } }] };
}

/** An HTTP-date at least 1.8s ahead. Second resolution cannot represent a short delta reliably. */
function httpDateAhead(): string {
  const target = new Date(Date.now() + 2_000);
  target.setUTCMilliseconds(0);
  if (target.getTime() - Date.now() < 1_800) target.setUTCSeconds(target.getUTCSeconds() + 1);
  return target.toUTCString();
}

type Call = { url: string; init: RequestInit | undefined };

function scriptedFetch(responses: Array<() => Response>, calls: Call[], flight: { current: number; max: number }): FetchLike {
  return async (url, init) => {
    flight.current += 1;
    flight.max = Math.max(flight.max, flight.current);
    calls.push({ url, init });
    try {
      const next = responses.shift();
      if (!next) throw new Error("unexpected extra fetch");
      return next();
    } finally {
      flight.current -= 1;
    }
  };
}

function request(task: AiTask = "query.plan") {
  return {
    task,
    systemInstruction: SYSTEM,
    prompt: PROMPT,
    temperature: 0,
  };
}

function assertClean(error: unknown, logs: GroqLogRecord[], consoleLines: string[]): void {
  const hash = createHash("sha256").update(PROMPT).digest("hex");
  const sensitive = [KEY, PROMPT, SYSTEM, ANSWER, SECRET, hash];
  const rendered = JSON.stringify({
    logs,
    consoleLines,
    error: error instanceof AiProviderError
      ? { message: error.message, rawMessage: error.rawMessage, cause: error.cause }
      : error,
  });
  for (const token of sensitive) assert.equal(rendered.includes(token), false, token);
  for (const line of logs) {
    assert.equal(line.provider, "groq");
    assert.equal(Object.keys(line).sort().join(","), "provider,retryAfterMs,statusClass");
  }
}

test("groq stays off the chain and is never called unless the flag is exactly true", async () => {
  const saved = snapshot();
  const calls: Call[] = [];
  const flight = { current: 0, max: 0 };
  const fetchImpl = scriptedFetch([], calls, flight);
  try {
    isolate();
    delete process.env.OPEN_ORDER_GROQ_ENABLED;
    delete process.env.AI_ROUTE_OVERRIDE;
    delete process.env.OPEN_ORDER_ALLOW_NON_GEMINI;
    enable();
    delete process.env.OPEN_ORDER_GROQ_ENABLED;
    assert.equal(groqEnabled(), false);
    assert.equal(isGroqConfigured(), false);
    assert.deepEqual(getAiCandidates("answer.generate"), ["gemini"]);
    for (const flag of ["", "TRUE", "True", "1", " true", "true ", "yes"]) {
      process.env.OPEN_ORDER_GROQ_ENABLED = flag;
      assert.equal(groqEnabled(), false, flag);
      await assert.rejects(generateJson(request(), fetchImpl), (error: unknown) => {
        assert.ok(error instanceof AiProviderError);
        assert.equal(error.kind, "configuration");
        return true;
      });
    }
    process.env.AI_ROUTE_OVERRIDE = "groq";
    process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
    assert.throws(
      () => getAiCandidates("query.plan"),
      (error: unknown) => {
        assert.ok(error instanceof AiProviderError);
        assert.equal(
          error.message,
          'Invalid AI_ROUTE_OVERRIDE "groq". Expected gemini, openai-compatible, or cloudflare.',
        );
        return true;
      },
    );
    delete process.env.AI_ROUTE_OVERRIDE;
    delete process.env.OPEN_ORDER_ALLOW_NON_GEMINI;
    assert.deepEqual(getAiCandidates("answer.generate"), ["gemini"]);
    assert.equal(calls.length, 0);
  } finally {
    restore(saved);
  }
});

test("flag on with no key or no allowlisted model fails closed without a provider call", async () => {
  const saved = snapshot();
  const calls: Call[] = [];
  const logs: GroqLogRecord[] = [];
  const fetchImpl = scriptedFetch([], calls, { current: 0, max: 0 });
  try {
    isolate();
    setGroqLoggerForTests((record) => logs.push(record));
    enable();
    delete process.env.GROQ_API_KEY;
    assert.equal(isGroqConfigured(), false);
    const missingKey = await generateJson(request(), fetchImpl).catch((error: unknown) => error);
    assert.ok(missingKey instanceof AiProviderError);
    assert.equal(missingKey.kind, "configuration");
    assert.equal(missingKey.provider, "groq");
    assert.equal(missingKey.rawMessage, "groq_unconfigured");
    assert.equal(missingKey.message, "AI model configuration is missing on the server.");

    process.env.GROQ_API_KEY = "   ";
    const blankKey = await generateJson(request(), fetchImpl).catch((error: unknown) => error);
    assert.ok(blankKey instanceof AiProviderError);
    assert.equal(blankKey.kind, "configuration");

    process.env.GROQ_API_KEY = KEY;
    delete process.env.GROQ_MODEL;
    const missingModel = await streamText(request(), fetchImpl).catch((error: unknown) => error);
    assert.ok(missingModel instanceof AiProviderError);
    assert.equal(missingModel.kind, "configuration");

    process.env.GROQ_MODEL = "openai/gpt-4o-mini";
    const foreignModel = await generateJson(request(), fetchImpl).catch((error: unknown) => error);
    assert.ok(foreignModel instanceof AiProviderError);
    assert.equal(foreignModel.rawMessage, "groq_unconfigured");
    assert.equal(`${foreignModel.message} ${foreignModel.rawMessage ?? ""}`.includes("gpt-4o-mini"), false);

    process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
    process.env.AI_ROUTE_OVERRIDE = "groq";
    delete process.env.GROQ_API_KEY;
    process.env.GROQ_MODEL = MODEL;
    assert.deepEqual(getAiCandidates("answer.generate"), ["groq"]);
    const routed = await routeGenerateJson(request()).catch((error: unknown) => error);
    assert.ok(routed instanceof AiProviderError);
    assert.equal(routed.kind, "configuration");
    assert.equal(routed.provider, "router");
    assert.equal(routed.message, "AI model configuration is missing on the server.");
    assert.equal(calls.length, 0);
    assert.deepEqual(logs, []);
  } finally {
    restore(saved);
  }
});

test("groq does not join the default chain when enabled", () => {
  const saved = snapshot();
  try {
    isolate();
    enable();
    delete process.env.AI_ROUTE_OVERRIDE;
    delete process.env.OPEN_ORDER_ALLOW_NON_GEMINI;
    assert.equal(isGroqConfigured(), true);
    assert.deepEqual(getAiCandidates("answer.generate"), ["gemini"]);
    assert.deepEqual(getAiCandidates("query.plan"), ["gemini"]);
    process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
    process.env.CLOUDFLARE_API_TOKEN = "token";
    process.env.CLOUDFLARE_ACCOUNT_ID = "a".repeat(32);
    assert.deepEqual(getAiCandidates("answer.validate"), ["gemini", "cloudflare", "openai-compatible"]);
    process.env.AI_ROUTE_OVERRIDE = "groq";
    assert.deepEqual(getAiCandidates("answer.generate"), ["groq"]);
    delete process.env.CLOUDFLARE_API_TOKEN;
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    process.env.OPEN_ORDER_INFERENCE_MODE = "zero-billed-test";
    process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
    process.env.GEMINI_API_KEY = "test-key";
    delete process.env.AI_ROUTE_OVERRIDE;
    assert.throws(() => getAiCandidates("source.recovery"), /GROQ_API_KEY/);
    delete process.env.OPEN_ORDER_GROQ_ENABLED;
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_MODEL;
    delete process.env.OPEN_ORDER_ALLOW_NON_GEMINI;
    assert.deepEqual(getAiCandidates("source.recovery"), ["gemini"]);
    process.env.AI_ROUTE_OVERRIDE = "groq";
    assert.throws(() => getAiCandidates("answer.repair"), /non-Gemini/);
  } finally {
    restore(saved);
  }
});

test("the chat completion request and response follow the OpenAI-compatible shape", async () => {
  const saved = snapshot();
  const calls: Call[] = [];
  const logs: GroqLogRecord[] = [];
  const consoleLines: string[] = [];
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  };
  const flight = { current: 0, max: 0 };
  try {
    isolate();
    enable("openai/gpt-oss-120b");
    setGroqLoggerForTests((record) => logs.push(record));
    setGroqSleepForTests(async () => undefined);
    console.log = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
    console.info = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
    console.warn = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
    console.error = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
    console.debug = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
    const fetchImpl = scriptedFetch([
      () => jsonResponse(200, successBody(`\`\`\`json\n{"bottomLine":"${ANSWER}"}\n\`\`\``)),
      () => jsonResponse(200, successBody(ANSWER)),
      () => new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content: ANSWER } }] })}\n\ndata: [DONE]\n\n`,
        { status: 200 },
      ),
    ], calls, flight);
    const parsed = await generateJson<{ bottomLine: string }>({ ...request("answer.generate"), temperature: 0 }, fetchImpl);
    assert.equal(parsed.bottomLine, ANSWER);
    const text = await streamText(request("answer.repair"), fetchImpl);
    assert.equal(text, ANSWER);
    const chunks: string[] = [];
    const streamed = await streamText({
      ...request("answer.generate"),
      onChunk: (chunk) => chunks.push(chunk),
    }, fetchImpl);
    assert.equal(streamed, ANSWER);
    assert.deepEqual(chunks, [ANSWER]);
    assert.equal(calls.length, 3);
    assert.equal(flight.max, 1);
    for (const [index, call] of calls.entries()) {
      assert.equal(call.url, ENDPOINT);
      assert.equal(call.init?.method, "POST");
      const headers = call.init?.headers as Record<string, string>;
      assert.equal(headers["Content-Type"], "application/json");
      assert.equal(headers.Authorization, `Bearer ${KEY}`);
      const body = JSON.parse(String(call.init?.body)) as {
        model: string;
        temperature: number;
        stream: boolean;
        max_tokens: number;
        messages: Array<{ role: string; content: string }>;
      };
      assert.equal(body.model, "openai/gpt-oss-120b");
      assert.equal(body.temperature, 0);
      assert.equal(body.max_tokens, 1024);
      assert.equal("response_format" in body, false);
      assert.equal(body.stream, index === 2);
      assert.deepEqual(body.messages, [
        { role: "system", content: SYSTEM },
        { role: "user", content: PROMPT },
      ]);
    }
    assert.deepEqual(logs, []);
    assert.deepEqual(consoleLines, []);
  } finally {
    console.log = original.log;
    console.info = original.info;
    console.warn = original.warn;
    console.error = original.error;
    console.debug = original.debug;
    restore(saved);
  }
});

test("429 and 5xx retries stay sequential, bounded, and content-free", async () => {
  const saved = snapshot();
  const logs: GroqLogRecord[] = [];
  const consoleLines: string[] = [];
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  };
  try {
    isolate();
    enable("openai/gpt-oss-120b");
    setGroqLoggerForTests((record) => logs.push(record));
    const sleeps: number[] = [];
    const events: string[] = [];
    setGroqSleepForTests(async (ms) => {
      events.push("sleep");
      sleeps.push(ms);
    });
    console.log = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
    console.info = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
    console.warn = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
    console.error = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
    console.debug = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
    const calls: Call[] = [];
    const flight = { current: 0, max: 0 };
    const limited = scriptedFetch([
      () => jsonResponse(429, { error: { message: SECRET } }, { "retry-after": "1" }),
      () => jsonResponse(200, successBody(`{"bottomLine":"${ANSWER}"}`)),
    ], calls, flight);
    const wrapped: FetchLike = async (url, init) => {
      events.push("fetch");
      return limited(url, init);
    };
    const attempts: string[] = [];
    const parsed = await generateJson<{ bottomLine: string }>({
      ...request(),
      onProviderAttempt: (attempt) => attempts.push(attempt.outcome),
      onProviderRetry: () => attempts.push("retry"),
    }, wrapped);
    assert.equal(parsed.bottomLine, ANSWER);
    assert.deepEqual(events, ["fetch", "sleep", "fetch"]);
    assert.deepEqual(sleeps, [1000]);
    assert.deepEqual(attempts, ["429", "retry", "ok"]);
    assert.equal(flight.max, 1);
    assert.deepEqual(logs, [{ provider: "groq", statusClass: "429", retryAfterMs: 1000 }]);
    assertClean(undefined, logs, consoleLines);

    logs.length = 0;
    sleeps.length = 0;
    events.length = 0;
    const cappedCalls: Call[] = [];
    const cappedFlight = { current: 0, max: 0 };
    const capped = scriptedFetch([
      () => jsonResponse(429, { error: { message: SECRET } }, { "retry-after": "11" }),
      () => jsonResponse(200, successBody("should-not-run")),
    ], cappedCalls, cappedFlight);
    const cappedError = await generateJson(request(), async (url, init) => {
      events.push("fetch");
      return capped(url, init);
    }).catch((error: unknown) => error);
    assert.ok(cappedError instanceof AiProviderError);
    assert.equal(cappedError.kind, "rate_limited");
    assert.equal(cappedError.statusCode, 429);
    assert.equal(cappedError.retryable, false);
    assert.equal(cappedError.rawMessage, "groq_retry_after_cap");
    assert.equal(cappedCalls.length, 1);
    assert.deepEqual(events, ["fetch"]);
    assert.deepEqual(sleeps, []);
    assert.equal(cappedFlight.max, 1);
    assertClean(cappedError, logs, consoleLines);
    const diagnostic = classifyAiError(cappedError, "drafting");
    assert.equal(diagnostic.provider, "groq");
    assert.equal(diagnostic.httpStatus, 429);
    assert.equal(diagnostic.kind, "provider_nonretryable");
    assert.equal(diagnostic.retryable, false);
    assert.equal(JSON.stringify(diagnostic).includes(SECRET), false);
    assert.equal(clientCheckNote([`provider=${diagnostic.provider ?? "none"}`]), "provider=groq");

    logs.length = 0;
    sleeps.length = 0;
    const serverCalls: Call[] = [];
    const serverFlight = { current: 0, max: 0 };
    const server = scriptedFetch([
      () => jsonResponse(503, { error: { message: SECRET } }),
      () => jsonResponse(500, { error: { message: SECRET } }),
      () => jsonResponse(504, { error: { message: SECRET } }),
    ], serverCalls, serverFlight);
    const unavailable = await streamText(request("answer.generate"), server).catch((error: unknown) => error);
    assert.ok(unavailable instanceof AiProviderError);
    assert.equal(unavailable.statusCode, 504);
    assert.equal(unavailable.rawMessage, "groq_http_504");
    assert.equal(unavailable.retryable, true);
    assert.equal(serverCalls.length, 3);
    assert.equal(sleeps.length, 2);
    assert.ok(sleeps.every((ms) => ms >= 700 && ms <= 2500));
    assert.equal(serverFlight.max, 1);
    assert.deepEqual(logs.map((line) => line.statusClass), ["5xx", "5xx", "5xx"]);
    assert.ok(logs.every((line) => line.retryAfterMs === null));
    assertClean(unavailable, logs, consoleLines);

    const once: Call[] = [];
    const rejected = await generateJson(request(), scriptedFetch([
      () => jsonResponse(400, { error: { message: SECRET } }),
      () => jsonResponse(200, successBody("should-not-run")),
    ], once, { current: 0, max: 0 })).catch((error: unknown) => error);
    assert.ok(rejected instanceof AiProviderError);
    assert.equal(rejected.statusCode, 400);
    assert.equal(rejected.retryable, false);
    assert.equal(once.length, 1);
    assert.equal(rejected.rawMessage, "groq_http_400");
    assertClean(rejected, logs, consoleLines);
    assert.deepEqual(consoleLines, []);
  } finally {
    console.log = original.log;
    console.info = original.info;
    console.warn = original.warn;
    console.error = original.error;
    console.debug = original.debug;
    restore(saved);
  }
});

test("timeouts follow the fetch provider defaults and stay bounded", async () => {
  const saved = snapshot();
  const logs: GroqLogRecord[] = [];
  try {
    isolate();
    assert.equal(groqRequestTimeoutMs("answer.generate"), 75_000);
    assert.equal(groqRequestTimeoutMs("answer.repair"), 75_000);
    assert.equal(groqRequestTimeoutMs("answer.validate"), 30_000);
    assert.equal(groqRequestTimeoutMs("query.plan"), 30_000);
    assert.equal(groqRequestTimeoutMs("query.plan", true), 75_000);
    assert.equal(groqArmedTimeoutMs("answer.repair", true, 1_000, 3_000), 1_000);
    assert.equal(groqArmedTimeoutMs("answer.validate", false, 1_000, Number.NaN), 30_000);

    enable();
    setGroqLoggerForTests((record) => logs.push(record));
    setGroqRequestTimeoutForTests(20);
    const sleeps: number[] = [];
    setGroqSleepForTests(async (ms) => { sleeps.push(ms); });
    let inFlight = 0;
    let maxInFlight = 0;
    let calls = 0;
    const fetchImpl: FetchLike = (_url, init) => {
      calls += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise((_resolve, reject) => {
        const abort = () => {
          inFlight -= 1;
          reject(new DOMException("timed out", "AbortError"));
        };
        if (init?.signal?.aborted) {
          abort();
          return;
        }
        init?.signal?.addEventListener("abort", abort, { once: true });
      });
    };
    const timedOut = await generateJson(request("answer.validate"), fetchImpl).catch((error: unknown) => error);
    assert.ok(timedOut instanceof AiProviderError);
    assert.equal(timedOut.rawMessage, "groq_timeout");
    assert.equal(timedOut.kind, "unavailable");
    const timeoutDiagnostic = classifyAiError(timedOut, "claim_validation");
    assert.equal(timeoutDiagnostic.code, "DEADLINE_EXCEEDED");
    assert.equal(timeoutDiagnostic.kind, "provider_transient");
    assert.equal(timeoutDiagnostic.retryable, true);
    let validationCalls = 0;
    // A Groq timeout is DEADLINE_EXCEEDED, not an HTTP 5xx, so the single retry layer does not repeat it.
    const notRetried = await runClaimValidationWithRetry({
      requestStartedAt: Date.now(),
      sleep: async () => undefined,
      invoke: async () => {
        validationCalls += 1;
        if (validationCalls === 1) throw timedOut;
        return "ok";
      },
    }).catch((error: unknown) => error);
    assert.ok(notRetried instanceof AiOperationFailure);
    assert.equal(notRetried.diagnostic.code, "DEADLINE_EXCEEDED");
    assert.equal(notRetried.diagnostic.httpStatus, null);
    assert.equal(validationCalls, 1);
    assert.equal(calls, 3);
    assert.equal(sleeps.length, 2);
    assert.ok(sleeps.every((ms) => ms <= 2500));
    assert.equal(maxInFlight, 1);
    assert.deepEqual(logs.map((line) => line.statusClass), ["timeout", "timeout", "timeout"]);
    assertClean(timedOut, logs, []);

    calls = 0;
    const stopped = new AbortController();
    stopped.abort();
    const aborted = await generateJson({ ...request(), signal: stopped.signal }, fetchImpl).catch((error: unknown) => error);
    assert.ok(aborted instanceof DOMException);
    assert.equal(aborted.name, "AbortError");
    assert.equal(calls, 0);
  } finally {
    restore(saved);
  }
});

test("a transport failure and an unreadable body do not keep provider content", async () => {
  const saved = snapshot();
  const logs: GroqLogRecord[] = [];
  try {
    isolate();
    enable();
    setGroqLoggerForTests((record) => logs.push(record));
    setGroqSleepForTests(async () => undefined);
    let calls = 0;
    const transport = await generateJson(request(), async () => {
      calls += 1;
      throw new Error(`connect failed ${SECRET}`);
    }).catch((error: unknown) => error);
    assert.ok(transport instanceof AiProviderError);
    assert.equal(transport.rawMessage, "groq_transport");
    assert.equal(transport.retryable, true);
    const transportDiagnostic = classifyAiError(transport, "claim_validation");
    assert.equal(transportDiagnostic.code, "ECONNRESET");
    assert.equal(transportDiagnostic.kind, "provider_transient");
    assert.equal(transportDiagnostic.retryable, true);
    assert.equal(calls, 3);
    assert.deepEqual(logs.map((line) => line.statusClass), ["transport", "transport", "transport"]);
    assertClean(transport, logs, []);

    logs.length = 0;
    calls = 0;
    const unread = await generateJson(request(), async () => {
      calls += 1;
      return jsonResponse(200, { choices: [{ message: { content: SECRET } }] });
    }).catch((error: unknown) => error);
    assert.ok(unread instanceof AiProviderError);
    assert.equal(unread.kind, "parse");
    assert.equal(unread.retryable, false);
    assert.equal(unread.rawMessage, "groq_parse");
    assert.equal(calls, 1);
    assert.deepEqual(logs, [{ provider: "groq", statusClass: "parse", retryAfterMs: null }]);
    assertClean(unread, logs, []);

    const validated = await generateJson({
      ...request(),
      validate: () => { throw new Error(SECRET); },
    }, async () => jsonResponse(200, successBody('{"bottomLine":"Yes"}'))).catch((error: unknown) => error);
    assert.ok(validated instanceof AiProviderError);
    assert.equal(validated.kind, "parse");
    assertClean(validated, logs, []);
  } finally {
    restore(saved);
  }
});

test("the router calls groq only through the explicit override", async () => {
  const saved = snapshot();
  const original = globalThis.fetch;
  const calls: Call[] = [];
  try {
    isolate();
    enable();
    process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
    process.env.AI_ROUTE_OVERRIDE = "groq";
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(200, successBody('{"bottomLine":"Routed"}'));
    }) as typeof fetch;
    const parsed = await routeGenerateJson<{ bottomLine: string }>(request());
    assert.equal(parsed.bottomLine, "Routed");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, ENDPOINT);
    delete process.env.OPEN_ORDER_GROQ_ENABLED;
    calls.length = 0;
    globalThis.fetch = (async () => {
      calls.push({ url: "unexpected", init: undefined });
      throw new Error("groq fetch while disabled");
    }) as typeof fetch;
    assert.throws(() => getAiCandidates("answer.generate"), /Invalid AI_ROUTE_OVERRIDE "groq"/);
    delete process.env.AI_ROUTE_OVERRIDE;
    delete process.env.OPEN_ORDER_ALLOW_NON_GEMINI;
    assert.deepEqual(getAiCandidates("query.plan"), ["gemini"]);
    assert.equal(calls.length, 0);
  } finally {
    globalThis.fetch = original;
    restore(saved);
  }
});

test("groq route needs the non-Gemini gate, the exact flag, and the exact override", () => {
  const saved = snapshot();
  try {
    isolate();
    enable();
    process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
    process.env.AI_ROUTE_OVERRIDE = "groq";
    assert.deepEqual(getAiCandidates("answer.generate"), ["groq"]);

    process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "true";
    assert.throws(() => getAiCandidates("answer.generate"), /Invalid AI_ROUTE_OVERRIDE "groq"/);
    process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
    process.env.OPEN_ORDER_GROQ_ENABLED = "TRUE";
    assert.throws(() => getAiCandidates("answer.validate"), /Invalid AI_ROUTE_OVERRIDE "groq"/);
    process.env.OPEN_ORDER_GROQ_ENABLED = "true";
    process.env.AI_ROUTE_OVERRIDE = "Groq";
    assert.throws(
      () => getAiCandidates("answer.repair"),
      (error: unknown) => {
        assert.ok(error instanceof AiProviderError);
        assert.equal(
          error.message,
          'Invalid AI_ROUTE_OVERRIDE "Groq". Expected gemini, openai-compatible, or cloudflare.',
        );
        return true;
      },
    );
    process.env.AI_ROUTE_OVERRIDE = "GROQ";
    assert.throws(() => getAiCandidates("query.plan"), /Invalid AI_ROUTE_OVERRIDE "GROQ"/);
    process.env.CLOUDFLARE_API_TOKEN = "token";
    process.env.CLOUDFLARE_ACCOUNT_ID = "a".repeat(32);
    process.env.AI_ROUTE_OVERRIDE = "groq";
    process.env.OPEN_ORDER_GROQ_ENABLED = "1";
    assert.throws(() => getAiCandidates("source.recovery"), /Invalid AI_ROUTE_OVERRIDE "groq"/);
  } finally {
    restore(saved);
  }
});

test("retry-after is defensive and a value above 10s does not retry", async () => {
  const saved = snapshot();
  try {
    isolate();
    enable();
    assert.equal(GROQ_RETRY_AFTER_CAP_MS, 10_000);
    const sleeps: number[] = [];
    setGroqSleepForTests(async (ms) => { sleeps.push(ms); });
    const withinCap = await generateJson<{ bottomLine: string }>(request(), scriptedFetch([
      () => jsonResponse(429, { error: { message: SECRET } }, { "retry-after": "10" }),
      () => jsonResponse(200, successBody(`{"bottomLine":"${ANSWER}"}`)),
    ], [], { current: 0, max: 0 }));
    assert.equal(withinCap.bottomLine, ANSWER);
    assert.deepEqual(sleeps, [10_000]);

    sleeps.length = 0;
    let calls = 0;
    const below = await generateJson<{ ok: boolean }>(request(), async () => {
      calls += 1;
      if (calls === 1) return jsonResponse(429, { error: { message: SECRET } }, { "retry-after": "0" });
      if (calls === 2) return jsonResponse(429, { error: { message: SECRET } }, { "retry-after": "-5" });
      return jsonResponse(200, successBody('{"ok":true}'));
    });
    assert.equal(below.ok, true);
    assert.equal(calls, 3);
    assert.equal(sleeps.length, 2);
    assert.ok(sleeps.every((ms) => ms >= 700 && ms <= 949));

    calls = 0;
    sleeps.length = 0;
    const messy = await generateJson<{ ok: boolean }>(request(), async () => {
      calls += 1;
      if (calls < 3) return jsonResponse(429, { error: { message: SECRET } }, { "retry-after": `soon ${SECRET}` });
      return jsonResponse(200, successBody('{"ok":true}'));
    });
    assert.equal(messy.ok, true);
    assert.equal(sleeps.length, 2);
    assert.ok(sleeps.every((ms) => ms >= 700 && ms <= 949));
    assert.equal(JSON.stringify(sleeps).includes(SECRET), false);

    calls = 0;
    const dated = await generateJson<{ ok: boolean }>(request(), async () => {
      calls += 1;
      if (calls === 1) return jsonResponse(429, { error: { message: SECRET } }, { "retry-after": httpDateAhead() });
      return jsonResponse(200, successBody('{"ok":true}'));
    });
    assert.equal(dated.ok, true);
    assert.equal(calls, 2);
    assert.ok((sleeps.at(-1) ?? 0) >= 1_800 && (sleeps.at(-1) ?? 0) <= 10_000);

    calls = 0;
    const farHeader = new Date(Date.now() + 30_000).toUTCString();
    const stopped = await generateJson(request(), async () => {
      calls += 1;
      return jsonResponse(429, { error: { message: SECRET } }, { "retry-after": farHeader });
    }).catch((error: unknown) => error);
    assert.ok(stopped instanceof AiProviderError);
    assert.equal(stopped.retryable, false);
    assert.equal(calls, 1);
    assert.equal(classifyAiError(stopped, "drafting").retryable, false);
    const noted = clientCheckNote([
      "provider=gemini",
      `provider=${stopped.provider}`,
    ]);
    assert.equal(noted, "provider=gemini;provider=groq");
  } finally {
    restore(saved);
  }
});

test("the model allowlist is exact and case-sensitive", async () => {
  const saved = snapshot();
  const calls: Call[] = [];
  try {
    isolate();
    assert.deepEqual(GROQ_MODEL_CANDIDATES, ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);
    const fetchImpl = scriptedFetch([
      () => jsonResponse(200, successBody('{"ok":true}')),
      () => jsonResponse(200, successBody('{"ok":true}')),
    ], calls, { current: 0, max: 0 });
    for (const model of GROQ_MODEL_CANDIDATES) {
      enable(model);
      const parsed = await generateJson<{ ok: boolean }>(request(), fetchImpl);
      assert.equal(parsed.ok, true);
      const body = JSON.parse(String(calls.at(-1)?.init?.body)) as { model: string };
      assert.equal(body.model, model);
    }
    for (const model of ["qwen/qwen3.8-27b", "openai/GPT-oss-20b", "OpenAI/gpt-oss-120b"]) {
      enable();
      process.env.GROQ_MODEL = model;
      const rejected = await generateJson(request(), fetchImpl).catch((error: unknown) => error);
      assert.ok(rejected instanceof AiProviderError);
      assert.equal(rejected.kind, "configuration");
      assert.equal(`${rejected.message} ${rejected.rawMessage ?? ""}`.includes(model.trim()), false);
    }
    assert.equal(calls.length, 2);
  } finally {
    restore(saved);
  }
});

test("strict structured output stays behind its own gate", () => {
  const source = readFileSync(new URL("../lib/ai/groq.ts", import.meta.url), "utf8");
  assert.match(source, /Strict mode needs its own gate check/);
  assert.equal(source.includes("response_format"), false);
  assert.equal(GROQ_MAX_OUTPUT_TOKENS, 1024);
});

test("override groq fails closed when any selection condition is missing", () => {
  const saved = snapshot();
  const invalid = /Invalid AI_ROUTE_OVERRIDE "groq"/;
  try {
    isolate();
    enable();
    process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
    process.env.AI_ROUTE_OVERRIDE = "groq";
    assert.deepEqual(getAiCandidates("answer.generate"), ["groq"]);

    delete process.env.OPEN_ORDER_GROQ_ENABLED;
    assert.throws(() => getAiCandidates("query.plan"), invalid);
    process.env.OPEN_ORDER_GROQ_ENABLED = "true";
    delete process.env.OPEN_ORDER_ALLOW_NON_GEMINI;
    assert.throws(() => getAiCandidates("answer.validate"), invalid);
    process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
    delete process.env.GROQ_MODEL;
    assert.throws(() => getAiCandidates("answer.repair"), invalid);
    process.env.GROQ_MODEL = "qwen/qwen3.8-27b";
    assert.throws(() => getAiCandidates("source.recovery"), invalid);
    process.env.GROQ_MODEL = "openai/GPT-oss-20b";
    assert.throws(() => getAiCandidates("scenario.adjudication"), invalid);
  } finally {
    restore(saved);
  }
});

test("only the exact override groq selects Groq", () => {
  const saved = snapshot();
  try {
    isolate();
    enable();
    process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
    for (const override of ["groq,gemini", " groq", "GROQ-x", "GROQ", "groq ", "gemini,groq"]) {
      process.env.AI_ROUTE_OVERRIDE = override;
      assert.throws(
        () => getAiCandidates("answer.generate"),
        (error: unknown) => {
          assert.ok(error instanceof AiProviderError);
          assert.equal(error.kind, "configuration");
          assert.equal(error.message.includes("groq\n"), false);
          return true;
        },
        override,
      );
      let selected: readonly string[] = [];
      try {
        selected = getAiCandidates("query.plan");
      } catch {
        selected = [];
      }
      assert.equal(selected.includes("groq"), false, override);
    }
    process.env.AI_ROUTE_OVERRIDE = "groq";
    assert.deepEqual(getAiCandidates("answer.generate"), ["groq"]);
  } finally {
    restore(saved);
  }
});

test("one question caps Groq 429s at nine and does not nest the validation retry", async () => {
  const saved = snapshot();
  try {
    isolate();
    enable();
    setGroqSleepForTests(async () => undefined);
    assert.equal(GROQ_QUESTION_REQUEST_CAP, 9);
    const rateLimited = () => jsonResponse(429, { error: { message: SECRET } }, { "retry-after": "1" });
    const route = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
    assert.equal(route.includes("createGroqQuestionBudget()"), true);
    assert.equal(route.split("groqWrappedRetry: true").length - 1, 4);

    let single = 0;
    const singleBudget = createGroqQuestionBudget();
    const singleError = await generateJson({
      ...request("query.plan"),
      groqQuestionBudget: singleBudget,
    }, async () => {
      single += 1;
      return rateLimited();
    }).catch((error: unknown) => error);
    assert.ok(singleError instanceof AiProviderError);
    assert.equal(singleError.statusCode, 429);
    assert.equal(singleError.retryable, true);
    assert.equal(singleError.rawMessage, "groq_http_429");
    assert.equal(single, 3);

    let wrapped = 0;
    const wrappedBudget = createGroqQuestionBudget();
    const fetchWrapped: FetchLike = async () => {
      wrapped += 1;
      return rateLimited();
    };
    await runClaimValidationWithRetry({
      requestStartedAt: Date.now(),
      sleep: async () => undefined,
      invoke: () => generateJson({
        ...request("scenario.adjudication"),
        groqQuestionBudget: wrappedBudget,
        groqWrappedRetry: true,
      }, fetchWrapped),
    }).catch((error: unknown) => error);
    // HTTP 429 is not retried, and the wrapped adapter does not add its own attempts.
    assert.equal(wrapped, 1);
    await runClaimValidationWithRetry({
      requestStartedAt: Date.now(),
      sleep: async () => undefined,
      invoke: () => generateJson({
        ...request("answer.validate"),
        groqQuestionBudget: wrappedBudget,
        groqWrappedRetry: true,
      }, fetchWrapped),
    }).catch((error: unknown) => error);
    assert.equal(wrapped, 2);
    assert.ok(wrapped <= 9);

    let flood = 0;
    const floodBudget = createGroqQuestionBudget();
    const fetchFlood: FetchLike = async () => {
      flood += 1;
      return rateLimited();
    };
    for (const task of ["query.plan", "answer.generate", "answer.repair", "source.recovery", "answer.validate"] as const) {
      await generateJson({ ...request(task), groqQuestionBudget: floodBudget }, fetchFlood).catch(() => undefined);
    }
    assert.equal(flood, 9);
    const exhausted = await generateJson({
      ...request("answer.generate"),
      groqQuestionBudget: floodBudget,
    }, fetchFlood).catch((error: unknown) => error);
    assert.ok(exhausted instanceof AiProviderError);
    assert.equal(exhausted.retryable, false);
    assert.equal(exhausted.statusCode, 400);
    assert.equal(exhausted.message, "The AI provider returned HTTP 400.");
    assert.equal(flood, 9);

    const plain = () => jsonResponse(200, {
      choices: [{ finish_reason: "stop", message: { role: "assistant", content: "kept" } }],
    });
    const sse = () => new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: "kept" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      { status: 200 },
    );
    let streamed = 0;
    const streamBudget = { remaining: 2 };
    const text = await streamText({
      ...request("answer.generate"),
      groqQuestionBudget: streamBudget,
    }, async () => {
      streamed += 1;
      return plain();
    });
    assert.equal(text, "kept");
    assert.equal(streamed, 1);
    assert.equal(streamBudget.remaining, 1);
    const chunks: string[] = [];
    const streamedText = await streamText({
      ...request("answer.generate"),
      groqQuestionBudget: streamBudget,
      onChunk: (chunk) => chunks.push(chunk),
    }, async () => {
      streamed += 1;
      return sse();
    });
    assert.equal(streamedText, "kept");
    assert.deepEqual(chunks, ["kept"]);
    assert.equal(streamed, 2);
    assert.equal(streamBudget.remaining, 0);
    const blocked = await streamText({
      ...request("answer.generate"),
      groqQuestionBudget: streamBudget,
    }, async () => {
      streamed += 1;
      return plain();
    }).catch((error: unknown) => error);
    assert.ok(blocked instanceof AiProviderError);
    assert.equal(blocked.retryable, false);
    assert.equal(streamed, 2);

    for (const withChunk of [false, true]) {
      let attempts = 0;
      const tight = { remaining: 1 };
      const limited = await streamText({
        ...request("answer.repair"),
        groqQuestionBudget: tight,
        onChunk: withChunk ? () => undefined : undefined,
      }, async () => {
        attempts += 1;
        return rateLimited();
      }).catch((error: unknown) => error);
      assert.equal(attempts, 1, withChunk ? "onChunk" : "no onChunk");
      assert.equal(tight.remaining, 0);
      assert.ok(limited instanceof AiProviderError);
      assert.equal(limited.retryable, false);
    }
  } finally {
    restore(saved);
  }
});

test("non-retryable 4xx statuses stay one request", async () => {
  const saved = snapshot();
  try {
    isolate();
    enable();
    for (const status of [400, 401, 403, 404, 413, 422]) {
      let calls = 0;
      const error = await generateJson(request(), async () => {
        calls += 1;
        return jsonResponse(status, { error: { message: SECRET } });
      }).catch((caught: unknown) => caught);
      assert.equal(calls, 1, String(status));
      assert.ok(error instanceof AiProviderError);
      assert.equal(error.statusCode, status);
      assert.equal(error.retryable, false);
      assert.equal(error.rawMessage, `groq_http_${status}`);
      assert.equal(
        error.message,
        status === 401 || status === 403
          ? "AI model configuration is missing on the server."
          : `The AI provider returned HTTP ${status}.`,
      );
      assert.equal(`${error.message} ${error.rawMessage ?? ""}`.includes(SECRET), false);
    }
  } finally {
    restore(saved);
  }
});

test("a length finish is a failed stage and is not returned as a draft", async () => {
  const saved = snapshot();
  try {
    isolate();
    enable();
    const draft = `Bottom line: ${ANSWER}`;
    let calls = 0;
    const truncated = await generateJson(request("answer.generate"), async () => {
      calls += 1;
      return jsonResponse(200, {
        choices: [{ finish_reason: "length", message: { role: "assistant", content: draft } }],
      });
    }).catch((error: unknown) => error);
    assert.equal(calls, 1);
    assert.ok(truncated instanceof AiProviderError);
    assert.equal(truncated.kind, "parse");
    assert.equal(truncated.retryable, false);
    assert.equal(truncated.message, "The AI provider response was truncated.");
    assert.equal(`${truncated.message} ${truncated.rawMessage ?? ""}`.includes(ANSWER), false);
    const streamed = await streamText(request("answer.generate"), async () => jsonResponse(200, {
      choices: [{ finish_reason: "length", message: { content: draft } }],
    })).catch((error: unknown) => error);
    assert.ok(streamed instanceof AiProviderError);
    assert.equal(streamed.message, "The AI provider response was truncated.");
    assert.notEqual(streamed, draft);
    const kept = await streamText(request("answer.repair"), async () => jsonResponse(200, {
      choices: [{ finish_reason: "stop", message: { content: "kept" } }],
    }));
    assert.equal(kept, "kept");
    const chunks: string[] = [];
    const streamedLength = await streamText({
      ...request("answer.generate"),
      onChunk: (chunk) => chunks.push(chunk),
    }, async () => new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: draft }, finish_reason: "length" }] })}\n\ndata: [DONE]\n\n`,
      { status: 200 },
    )).catch((error: unknown) => error);
    assert.ok(streamedLength instanceof AiProviderError);
    assert.equal(streamedLength.message, "The AI provider response was truncated.");
    assert.equal(streamedLength.retryable, false);
    assert.deepEqual(chunks, []);
    assert.notEqual(streamedLength, draft);
  } finally {
    restore(saved);
  }
});

test("a missing or invalid Groq budget cannot raise the nine-request cap", async () => {
  const saved = snapshot();
  try {
    isolate();
    enable();
    setGroqSleepForTests(async () => undefined);
    const rateLimited = () => jsonResponse(429, { error: { message: SECRET } }, { "retry-after": "1" });

    let missing = 0;
    const reused = request("query.plan");
    const fetchMissing: FetchLike = async () => {
      missing += 1;
      return rateLimited();
    };
    for (let stage = 0; stage < 5; stage += 1) {
      await generateJson(reused, fetchMissing).catch(() => undefined);
    }
    assert.equal(missing, 9);
    const afterMissing = await streamText(reused, fetchMissing).catch((error: unknown) => error);
    assert.ok(afterMissing instanceof AiProviderError);
    assert.equal(afterMissing.retryable, false);
    assert.equal(afterMissing.message, "The AI provider returned HTTP 400.");
    assert.equal(missing, 9);

    let secondQuestion = 0;
    const other = request("answer.generate");
    const second = await generateJson<{ ok: boolean }>(other, async () => {
      secondQuestion += 1;
      return jsonResponse(200, successBody('{"ok":true}'));
    });
    assert.equal(second.ok, true);
    assert.equal(secondQuestion, 1);

    const enlarged = { remaining: 100 };
    let enlargedCalls = 0;
    const fetchEnlarged: FetchLike = async () => {
      enlargedCalls += 1;
      return rateLimited();
    };
    for (const task of ["query.plan", "answer.generate", "answer.repair", "source.recovery"] as const) {
      await generateJson({ ...request(task), groqQuestionBudget: enlarged }, fetchEnlarged).catch(() => undefined);
    }
    assert.equal(enlarged.remaining, 0);
    assert.equal(enlargedCalls, 9);

    for (const remaining of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -9, 1.5]) {
      let calls = 0;
      const budget = { remaining };
      const error = await generateJson({
        ...request("answer.validate"),
        groqQuestionBudget: budget,
      }, async () => {
        calls += 1;
        return jsonResponse(200, successBody('{"ok":true}'));
      }).catch((caught: unknown) => caught);
      assert.equal(calls, 0, String(remaining));
      assert.ok(error instanceof AiProviderError);
      assert.equal(error.retryable, false);
      assert.equal(error.message, "The AI provider returned HTTP 400.");
      assert.equal(budget.remaining, 0);
    }
  } finally {
    restore(saved);
  }
});

test("wrapped stages share one question budget and a new question does not", async () => {
  const saved = snapshot();
  try {
    isolate();
    enable();
    setGroqSleepForTests(async () => undefined);
    const rateLimited = () => jsonResponse(429, { error: { message: SECRET } }, { "retry-after": "1" });
    const route = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
    const runAt = route.indexOf("const groqQuestionBudget = createGroqQuestionBudget();");
    assert.ok(runAt > 0);
    const runBlock = route.slice(runAt);
    assert.equal(runBlock.split("createGroqQuestionBudget()").length - 1, 1);
    const callJson = runBlock.slice(runBlock.indexOf("const callJson"), runBlock.indexOf("const callText"));
    const callText = runBlock.slice(runBlock.indexOf("const callText"), runBlock.indexOf("try {"));
    assert.equal(callJson.includes("groqQuestionBudget,"), true);
    assert.equal(callText.includes("groqQuestionBudget,"), true);
    assert.equal(callJson.includes("createGroqQuestionBudget"), false);
    assert.equal(callText.includes("createGroqQuestionBudget"), false);

    const shared = { remaining: 4 };
    let sharedCalls = 0;
    const fetchShared: FetchLike = async () => {
      sharedCalls += 1;
      return rateLimited();
    };
    await generateJson({ ...request("query.plan"), groqQuestionBudget: shared }, fetchShared).catch(() => undefined);
    assert.equal(sharedCalls, 3);
    assert.equal(shared.remaining, 1);
    await generateJson({ ...request("answer.generate"), groqQuestionBudget: shared }, fetchShared).catch(() => undefined);
    assert.equal(sharedCalls, 4);
    assert.equal(shared.remaining, 0);

    const wrappedBudget = { remaining: 1 };
    let wrappedCalls = 0;
    const fetchWrapped: FetchLike = async () => {
      wrappedCalls += 1;
      return rateLimited();
    };
    await runClaimValidationWithRetry({
      requestStartedAt: Date.now(),
      sleep: async () => undefined,
      invoke: () => generateJson({
        ...request("answer.validate"),
        groqQuestionBudget: wrappedBudget,
        groqWrappedRetry: true,
      }, fetchWrapped),
    }).catch(() => undefined);
    assert.equal(wrappedCalls, 1);
    assert.equal(wrappedBudget.remaining, 0);

    const nextQuestion = createGroqQuestionBudget();
    let nextCalls = 0;
    const followed = await generateJson<{ ok: boolean }>({
      ...request("answer.repair"),
      groqQuestionBudget: nextQuestion,
    }, async () => {
      nextCalls += 1;
      return jsonResponse(200, successBody('{"ok":true}'));
    });
    assert.equal(followed.ok, true);
    assert.equal(nextCalls, 1);
    assert.equal(nextQuestion.remaining, 8);
  } finally {
    restore(saved);
  }
});
