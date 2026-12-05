import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import { generateJson as routeGenerateJson, streamText as routeStreamText } from "../lib/ai";
import { classifyAiError } from "../lib/ai/provider-resilience";
import { getAiCandidates } from "../lib/ai/routes";
import type { AiTask } from "../lib/ai/types";
import {
  createGroqQuestionBudget,
  groqArmedTimeoutMs,
  groqRequestTimeoutMs,
  resetGroqForTests,
  setGroqLoggerForTests,
  setGroqRequestTimeoutForTests,
  setGroqSleepForTests,
  type GroqLogRecord,
} from "../lib/ai/groq";
import type { ProceduralSearchResult } from "../lib/procedural-search";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

const PROMPT = "May the House sit on Tuesday? UNIQUE_PROMPT_DO_NOT_LOG";
const SYSTEM = "Reply with JSON. UNIQUE_SYSTEM_DO_NOT_LOG";
const ANSWER = "UNIQUE_ANSWER_DO_NOT_LOG";
const SECRET = "UNIQUE_PROVIDER_BODY_DO_NOT_LOG";
const TASKS = [
  "query.plan",
  "scenario.adjudication",
  "source.recovery",
  "answer.generate",
  "answer.validate",
  "answer.repair",
] as const satisfies readonly AiTask[];

const ENV_KEYS = [
  "OPEN_ORDER_GROQ_ENABLED",
  "OPEN_ORDER_ALLOW_NON_GEMINI",
  "OPEN_ORDER_INFERENCE_MODE",
  "AI_ROUTE_OVERRIDE",
  "GROQ_API_KEY",
  "GROQ_MODEL",
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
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

function flagOn(): void {
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.OPEN_ORDER_GROQ_ENABLED = "true";
  process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
  process.env.AI_ROUTE_OVERRIDE = "groq";
  process.env.GROQ_API_KEY = "configured-not-a-real-key";
  process.env.GROQ_MODEL = "openai/gpt-oss-20b";
}

function request() {
  return {
    task: "answer.generate" as const,
    systemInstruction: SYSTEM,
    prompt: PROMPT,
  };
}

type Outcome =
  | { kind: "candidates"; value: readonly string[] }
  | { kind: "error"; message: string };

function intended(input: {
  override: string | undefined;
  allow: boolean;
  modelAllowlisted: boolean;
  cloudflare: boolean;
}): Outcome {
  const trimmed = input.override?.trim() ?? "";
  if (input.override === "groq" && input.allow && input.modelAllowlisted) {
    return { kind: "candidates", value: ["groq"] };
  }
  if (trimmed) {
    if (trimmed !== "gemini" && trimmed !== "openai-compatible" && trimmed !== "cloudflare") {
      return {
        kind: "error",
        message: `Invalid AI_ROUTE_OVERRIDE "${trimmed}". Expected gemini, openai-compatible, or cloudflare.`,
      };
    }
    if (trimmed !== "gemini" && !input.allow) {
      return {
        kind: "error",
        message: "Non-Gemini providers are disabled unless OPEN_ORDER_ALLOW_NON_GEMINI=1.",
      };
    }
    return { kind: "candidates", value: [trimmed] };
  }
  if (input.allow) {
    return {
      kind: "candidates",
      value: input.cloudflare
        ? ["gemini", "cloudflare", "openai-compatible"]
        : ["gemini", "openai-compatible"],
    };
  }
  return { kind: "candidates", value: ["gemini"] };
}

function actual(task: AiTask): Outcome {
  try {
    return { kind: "candidates", value: getAiCandidates(task) };
  } catch (error) {
    assert.ok(error instanceof Error);
    return { kind: "error", message: error.message };
  }
}

test("flag-on provider selection matches the route for 576 combinations", () => {
  const saved = snapshot();
  try {
    const overrides: Array<string | undefined> = [
      undefined,
      "groq",
      " groq",
      "gemini",
      "cloudflare",
      "openai-compatible",
    ];
    const allows = [false, true];
    const models = [false, true];
    const cloudflares = [false, true];
    const keys = [false, true];
    let seen = 0;
    for (const task of TASKS) {
      for (const override of overrides) {
        for (const allow of allows) {
          for (const modelAllowlisted of models) {
            for (const cloudflare of cloudflares) {
              for (const key of keys) {
                flagOn();
                if (override === undefined) delete process.env.AI_ROUTE_OVERRIDE;
                else process.env.AI_ROUTE_OVERRIDE = override;
                if (allow) process.env.OPEN_ORDER_ALLOW_NON_GEMINI = "1";
                else delete process.env.OPEN_ORDER_ALLOW_NON_GEMINI;
                if (modelAllowlisted) process.env.GROQ_MODEL = "openai/gpt-oss-20b";
                else delete process.env.GROQ_MODEL;
                if (cloudflare) {
                  process.env.CLOUDFLARE_API_TOKEN = "preview-token";
                  process.env.CLOUDFLARE_ACCOUNT_ID = "a".repeat(32);
                }
                if (key) process.env.GROQ_API_KEY = "configured-not-a-real-key";
                else delete process.env.GROQ_API_KEY;
                assert.deepEqual(actual(task), intended({ override, allow, modelAllowlisted, cloudflare }));
                seen += 1;
              }
            }
          }
        }
      }
    }
    assert.equal(seen, 576);
  } finally {
    restore(saved);
  }
});

test("flag-on Groq failures stay on Groq and do not log the question", async () => {
  const saved = snapshot();
  const originalFetch = globalThis.fetch;
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  };
  const consoleLines: string[] = [];
  const logs: GroqLogRecord[] = [];
  const spy = (...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); };
  try {
    flagOn();
    delete process.env.GEMINI_API_KEY;
    assert.deepEqual(getAiCandidates("answer.generate"), ["groq"]);
    assert.equal(groqRequestTimeoutMs("answer.generate"), 75_000);
    assert.equal(groqRequestTimeoutMs("answer.validate"), 30_000);
    assert.equal(groqArmedTimeoutMs("answer.generate", false, 1_000, 3_000), 1_000);
    setGroqLoggerForTests((record) => logs.push(record));
    setGroqSleepForTests(async () => undefined);
    setGroqRequestTimeoutForTests(20);
    console.log = spy;
    console.info = spy;
    console.warn = spy;
    console.error = spy;
    console.debug = spy;

    const plan = {
      intent: "explain_rule",
      preferredCorpus: null,
      searchQueries: ["sitting"],
      salientTerms: ["house"],
      notes: "synthetic",
      situation: {
        kind: "procedure",
        actor: "member",
        setting: "the House",
        action: "sit",
        affectedPerson: "",
        proceduralMoment: "debate",
        decisionQuestion: "May the House sit?",
        materialFacts: [],
        verb: "sit",
        object: "House",
      },
    };
    const partial = "PARTIAL_DRAFT_MUST_NOT_APPEAR";
    const authority: ProceduralSearchResult = {
      sectionId: "s1",
      sectionKey: "SO 1",
      citationLabel: "SO 1",
      heading: "Sittings",
      path: ["Chapter"],
      pathText: "Chapter",
      documentSlug: "standing-orders",
      documentTitle: "Standing Orders",
      documentCorpus: "standing_orders",
      sourceUrl: null,
      sourceAnchor: null,
      rank: 1,
      sectionRank: 1,
      pathRank: 0,
      bodyRank: 0,
      chunkRank: null,
      clusterSupportCount: 1,
      sectionContent: "The House sits at the time appointed.",
      matchSignals: {
        exactSectionKeyMatch: false,
        exactCitationMatch: false,
        exactHeadingMatch: false,
        headingPhraseMatch: false,
        bodyPhraseMatch: false,
        pathPhraseMatch: false,
      },
    };
    let mode = "429";
    let fetches = 0;
    const hosts: string[] = [];
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      fetches += 1;
      hosts.push(String(_url));
      const raw = typeof init?.body === "string" ? init.body : "";
      const planning = raw.includes("ONLY planning targeted retrieval");
      if (planning) {
        return Response.json({
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(plan) } }],
        });
      }
      if (mode === "timeout") {
        return await new Promise<Response>((_resolve, reject) => {
          const abort = () => reject(new DOMException("timed out", "AbortError"));
          if (init?.signal?.aborted) {
            abort();
            return;
          }
          init?.signal?.addEventListener("abort", abort, { once: true });
        });
      }
      if (mode === "429") return Response.json({ error: { message: SECRET } }, { status: 429 });
      if (mode === "500") return Response.json({ error: { message: SECRET } }, { status: 500 });
      return Response.json({ leaked: partial, error: { message: SECRET } }, { status: 200 });
    }) as typeof fetch;

    const budget = createGroqQuestionBudget();
    mode = "timeout";
    const timedOut = await routeGenerateJson({ ...request(), groqQuestionBudget: budget }).then(
      () => "returned" as const,
      (error: unknown) => error,
    );
    assert.ok(timedOut instanceof AiProviderError);
    assert.equal(timedOut.provider, "groq");
    assert.equal(classifyAiError(timedOut, "drafting").code, "DEADLINE_EXCEEDED");
    assert.equal(budget.remaining, 6);

    const { runAnswerRoute } = await import("../lib/open-order/answer-route");
    let safeFallbacks = 0;
    let serverAnswerText: string | null = null;
    for (const next of ["429", "500", "timeout", "malformed"] as const) {
      mode = next;
      const before = fetches;
      const response = await runAnswerRoute(
        new NextRequest("http://localhost/api/ai/answer", {
          method: "POST",
          body: JSON.stringify({ question: "May the House sit?" }),
        }),
        {
          generateJson: routeGenerateJson,
          streamText: routeStreamText,
          observeTerminal: (seen) => { serverAnswerText = seen.answerText; },
          loadHeadings: async () => [],
          loadEditionFacts: async () => ({ ok: false, reason: "query_failed" }),
          searchProceduralAuthorities: async () => ({
            query: "sitting",
            corpus: null,
            limit: 10,
            offset: 0,
            total: 1,
            hasMore: false,
            results: [authority],
          }),
          selectV517ProductionAuthorities: async () => ({
            finalAuthorities: [authority],
            prePruneLabels: [],
            selectedLabels: ["SO 1"],
            prunedRedundant: [],
            minObligationCoverage: 1,
            allObligationsComplete: true,
            obligationDetails: [{ coverage: 1, complete: true }],
            candidateCount: 1,
            evidenceAdmission: "synthetic",
            rejectedAuthorities: [],
          }),
        },
      );
      assert.equal(response.status, 200);
      const text = await response.text();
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
      const done = events.find((item) => item.event === "done");
      assert.ok(done, next);
      const answer = String(done.data.answerText ?? "");
      const deltas = events.filter((item) => item.event === "answer_delta").map((item) => String(item.data.text ?? ""));
      assert.equal(done.data.fallbackCode, "drafting_unavailable", next);
      // A withheld answer sends its lead notice only; the fallback the route built names the failed step.
      assert.match(String(serverAnswerText), /Answer generation did not complete/, next);
      assert.equal(String(serverAnswerText).includes(SECRET), false, next);
      assert.equal(deltas.length, 0, next);
      assert.equal(answer.includes(partial), false, next);
      assert.equal(answer.includes(SECRET), false, next);
      assert.equal(deltas.some((delta) => delta.includes(partial) || delta.includes(SECRET)), false, next);
      assert.equal(text.includes(SECRET), false, next);
      assert.equal(text.includes(partial), false, next);
      assert.equal(String(done.data.claimValidationNote ?? "").includes("provider=groq"), true, next);
      assert.equal(String(done.data.claimValidationNote ?? "").includes("provider=gemini"), false, next);
      safeFallbacks += 1;
      const spent: number = fetches - before;
      assert.ok(spent >= 2, next);
    }
    assert.equal(safeFallbacks, 4);
    assert.equal(hosts.every((host) => host === "https://api.groq.com/openai/v1/chat/completions"), true);
    assert.deepEqual(getAiCandidates("answer.generate"), ["groq"]);

    const hash = createHash("sha256").update(PROMPT).digest("hex");
    const rendered = JSON.stringify({ consoleLines, logs });
    for (const token of [PROMPT, SYSTEM, ANSWER, SECRET, hash, "configured-not-a-real-key"]) {
      assert.equal(rendered.includes(token), false, token);
    }
  } finally {
    console.log = original.log;
    console.info = original.info;
    console.warn = original.warn;
    console.error = original.error;
    console.debug = original.debug;
    globalThis.fetch = originalFetch;
    restore(saved);
  }
});
