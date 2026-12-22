// Abort during a route retry backoff. Synthetic providers only. No model or network call.
import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse } from "../lib/procedural-search";
import { authority, EF_OK, questionFor, QUOTE, type RunAnswerRoute } from "./answer-route-harness";

let runAnswerRoute: RunAnswerRoute | undefined;
async function loadAnswerRoute(): Promise<RunAnswerRoute> {
  runAnswerRoute ??= (await import("../lib/open-order/answer-route")).runAnswerRoute;
  return runAnswerRoute;
}

type Site = "planning" | "adjudication" | "validate" | "repair";

const cited = `${QUOTE} [SO 1]`;
const supported = `Bottom line:\n${cited}\n\nWhat this means:\n${cited}\n\nSettlement: supported`;
const missingBottom = `What this means:\n${cited}\n\nSettlement: supported`;

function busy(): AiProviderError {
  return new AiProviderError({
    message: "synthetic",
    kind: "unavailable",
    statusCode: 503,
    retryable: true,
    provider: "gemini",
  });
}

function plan(kind: "incident" | "procedure") {
  return {
    intent: "admissibility", preferredCorpus: null, searchQueries: ["suspension of the sitting"],
    salientTerms: ["suspension"], notes: "synthetic",
    situation: {
      kind, actor: "member", setting: "Chamber", action: "suspend the sitting", affectedPerson: "",
      proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
      materialFacts: kind === "incident" ? ["an occurrence was recorded"] : [],
      verb: "suspend", object: "sitting",
    },
  };
}

function whenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const stop = () => {
      const reason = signal.reason;
      reject(reason instanceof DOMException && reason.name === "AbortError"
        ? reason
        : new DOMException("The answer deadline elapsed.", "AbortError"));
    };
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
}

/**
 * Each site is one runClaimValidationWithRetry call. Dropping signal at that call
 * leaves the backoff without the request signal, so cancelling the response does
 * not stop the second attempt.
 */
async function abortDuring(site: Site): Promise<void> {
  const previous = process.env.OPEN_ORDER_INFERENCE_MODE;
  delete process.env.OPEN_ORDER_INFERENCE_MODE;
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const pack = [authority("SO 1", "s1")];
  const incident = site === "adjudication" || site === "repair";
  let failures = 0;
  let releaseEntered: (signal: AbortSignal | undefined) => void = () => {};
  const entered = new Promise<AbortSignal | undefined>((resolve) => { releaseEntered = resolve; });
  let markFinished: () => void = () => {};
  const finished = new Promise<void>((resolve) => { markFinished = resolve; });
  const sleep = (_ms: number, signal?: AbortSignal) => {
    releaseEntered(signal);
    if (!signal) return Promise.resolve();
    return whenAborted(signal);
  };
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    const system = request.systemInstruction;
    const rejectSite = (matches: boolean): void => {
      if (!matches) return;
      failures += 1;
      throw busy();
    };
    rejectSite(site === "planning" && system.includes("ONLY planning targeted retrieval"));
    rejectSite(site === "adjudication" && system.includes("PROCEDURAL SOURCE adjudicator"));
    rejectSite((site === "validate" || (site === "repair" && request.prompt.includes("Bottom line:")))
      && system.includes("strict evidence-entailment validator"));
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    };
    if (system.includes("PROCEDURAL SOURCE adjudicator")) {
      return ok({
        selected: [{
          citationLabel: "SO 1", role: "governing", exactQuote: QUOTE,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs the sitting",
        }],
        remainingUncertainties: [], explanation: "quoted",
      });
    }
    if (system.includes("ONLY planning targeted retrieval")) return ok(plan(incident ? "incident" : "procedure"));
    if (system.includes("repair a missing Bottom line")) return ok({ bottomLine: cited });
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    const responsive = site === "repair" && !request.prompt.includes("Bottom line:")
      ? { answersUserQuestion: false, reason: "withheld", unaddressedParts: ["decision"] }
      : { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] };
    return ok({
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: responsive,
    });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    if (request.systemInstruction.includes("repairing an incomplete")) return supported;
    return site === "repair" ? missingBottom : supported;
  };
  try {
    const response = await (await loadAnswerRoute())(
      new NextRequest("http://localhost/api/ai/answer", {
        method: "POST",
        body: JSON.stringify({ question: questionFor(pack) }),
      }),
      {
        generateJson,
        streamText,
        retryClock: { now: () => Date.now(), sleep },
        applyAnswerCheck: async ({ answer }) => ({ status: "clean", text: answer }),
        observeTerminal: () => { markFinished(); },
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
    const signal = await entered;
    assert.ok(signal, `${site} did not pass the request signal into retry backoff`);
    await response.body?.cancel();
    assert.equal(signal.aborted, true, `${site} backoff signal is not the request signal`);
    await finished;
    assert.equal(failures, 1, `${site} made a second provider attempt after abort`);
  } finally {
    mock.timers.reset();
    if (previous === undefined) delete process.env.OPEN_ORDER_INFERENCE_MODE;
    else process.env.OPEN_ORDER_INFERENCE_MODE = previous;
  }
}

describe("answer route retry abort", { concurrency: 1 }, () => {
  for (const site of ["planning", "adjudication", "validate", "repair"] as const) {
    test(`abort during ${site} backoff stops the retry`, async () => {
      await abortDuring(site);
    });
  }
});
