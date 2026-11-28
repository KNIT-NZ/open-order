import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import type { AiGenerateJsonRequest, AiStreamTextRequest, AiTask } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { ANSWER_STREAM_DEADLINE_MS } from "../lib/open-order/answer-stream";
import { VALIDATION_RETRY_BACKOFF_MS } from "../lib/ai/provider-resilience";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

type RunAnswerRoute = typeof import("../lib/open-order/answer-route").runAnswerRoute;
let runAnswerRoute: RunAnswerRoute | undefined;
async function loadAnswerRoute(): Promise<RunAnswerRoute> {
  runAnswerRoute ??= (await import("../lib/open-order/answer-route")).runAnswerRoute;
  return runAnswerRoute;
}

const QUOTE = "The House may suspend the sitting when the Speaker so decides.";

function authority(): ProceduralSearchResult {
  return {
    sectionId: "s1",
    sectionKey: "s1",
    citationLabel: "SO 1",
    heading: "Suspension",
    path: ["Debate"],
    pathText: "Debate",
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
    sectionContent: QUOTE,
    matchSignals: {
      exactSectionKeyMatch: false,
      exactCitationMatch: false,
      exactHeadingMatch: false,
      headingPhraseMatch: false,
      bodyPhraseMatch: false,
      pathPhraseMatch: false,
    },
  };
}

function plan(kind: "incident" | "procedure") {
  return {
    intent: "explain_rule",
    preferredCorpus: null,
    searchQueries: ["suspension of the sitting"],
    salientTerms: ["suspension"],
    notes: "synthetic",
    situation: {
      kind,
      actor: "member",
      setting: "Chamber",
      action: "suspend the sitting",
      affectedPerson: "",
      proceduralMoment: "debate",
      decisionQuestion: "May the House suspend the sitting?",
      materialFacts: kind === "incident" ? ["an occurrence was recorded"] : [],
      verb: "suspend",
      object: "sitting",
    },
  };
}

function transient(): AiProviderError {
  return new AiProviderError({
    message: "The AI provider is temporarily unavailable.",
    kind: "unavailable",
    statusCode: 503,
    retryable: true,
    provider: "gemini",
  });
}

function validationValue(request: AiGenerateJsonRequest) {
  const claims = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)].map((match) => ({
    id: match[1],
    supported: true,
    reason: "checked",
  }));
  return {
    claims,
    responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
  };
}

type Site = "adjudication" | "validation" | "repair";

async function ask(site: Site, mode: "abort" | "deadline" | "retry"): Promise<{ counts: Record<AiTask, number>; failures: number }> {
  const counts: Record<AiTask, number> = {
    "query.plan": 0,
    "scenario.adjudication": 0,
    "source.recovery": 0,
    "answer.generate": 0,
    "answer.validate": 0,
    "answer.repair": 0,
  };
  let failures = 0;
  const realNow = Date.now;
  let shifted = false;
  if (mode === "deadline") {
    Date.now = () => realNow() + (shifted ? 269_500 : 0);
  }
  if (mode === "abort") mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const incident = site !== "validation";
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    counts[request.task] += 1;
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (request.task === "query.plan") {
      shifted = true;
      const value = plan(incident ? "incident" : "procedure");
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    const failHere = (site === "adjudication" && request.task === "scenario.adjudication")
      || (site === "validation" && request.task === "answer.validate")
      || (site === "repair" && request.task === "answer.validate" && counts["answer.validate"] > 1);
    if (failHere) {
      failures += 1;
      if (mode === "abort") mock.timers.tick(ANSWER_STREAM_DEADLINE_MS);
      throw transient();
    }
    if (request.task === "scenario.adjudication") {
      const value = {
        selected: [{
          citationLabel: "SO 1",
          role: "governing",
          exactQuote: QUOTE,
          actorMatches: true,
          settingMatches: true,
          actionMatches: true,
          stageMatches: true,
          rationale: "governs the sitting",
        }],
        remainingUncertainties: [],
        explanation: "quoted",
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    const value = validationValue(request);
    request.validate?.(value);
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return value as T;
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    counts[request.task] += 1;
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    if (request.task === "answer.repair") {
      return `Bottom line:\n${QUOTE} [SO 1]\n\nWhat this means:\n${QUOTE} [SO 1]\n\nSettlement: supported`;
    }
    if (site === "repair") return `What this means:\n${QUOTE} [SO 1]\n\nSettlement: supported`;
    return `Bottom line:\n${QUOTE} [SO 1]\n\nWhat this means:\n${QUOTE} [SO 1]\n\nSettlement: supported`;
  };
  try {
    const response = await (await loadAnswerRoute())(
      new NextRequest("http://localhost/api/ai/answer", {
        method: "POST",
        body: JSON.stringify({ question: "May the House suspend the sitting?" }),
      }),
      {
        generateJson,
        streamText,
        searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
          query: "suspension",
          corpus: null,
          limit: 10,
          offset: 0,
          total: 1,
          hasMore: false,
          results: [authority()],
        }),
        loadHeadings: async () => [],
        selectV517ProductionAuthorities: async () => ({
          finalAuthorities: [authority()],
          prePruneLabels: [],
          selectedLabels: [],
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
    await response.text();
    // The deadline closes the stream while a dropped signal would still be in the backoff sleep.
    if (mode === "abort") mock.timers.tick(VALIDATION_RETRY_BACKOFF_MS);
  } finally {
    Date.now = realNow;
    if (mode === "abort") mock.timers.reset();
  }
  return { counts, failures };
}

test.describe("claim-validation retry wiring", { concurrency: 1 }, () => {
  for (const site of ["adjudication", "validation", "repair"] as const) {
    test(`an abort during ${site} makes exactly one validation call`, async () => {
      const result = await ask(site, "abort");
      assert.equal(result.failures, 1);
      const calls = site === "adjudication" ? result.counts["scenario.adjudication"] : result.counts["answer.validate"];
      assert.equal(calls, site === "repair" ? 2 : 1);
    });

    test(`a near-deadline failure during ${site} is not retried`, async () => {
      const result = await ask(site, "deadline");
      assert.equal(result.failures, 1);
    });
  }

  test("a fast retryable validation failure is retried once when time remains", async () => {
    const result = await ask("validation", "retry");
    assert.equal(result.failures, 2);
    assert.equal(result.counts["answer.validate"], 2);
  });
});
