// Shared mocked answer-route harness. No provider, database or network call is made.
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import type { EditionFacts } from "../lib/edition-facts";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

type RunAnswerRoute = typeof import("../lib/open-order/answer-route").runAnswerRoute;
let runAnswerRoute: RunAnswerRoute | undefined;
async function loadAnswerRoute(): Promise<RunAnswerRoute> {
  runAnswerRoute ??= (await import("../lib/open-order/answer-route")).runAnswerRoute;
  return runAnswerRoute;
}

export const QUOTE = "The House may suspend the sitting when the Speaker so decides.";
export const EF_OK: EditionFacts = { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" };

export function authority(
  label: string,
  sectionId = label,
  documentCorpus: "standing_orders" | "speakers_rulings" = "standing_orders",
): ProceduralSearchResult {
  return {
    sectionId, sectionKey: sectionId, citationLabel: label, heading: "Suspension",
    path: ["Debate"], pathText: "Debate",
    documentSlug: documentCorpus === "speakers_rulings" ? "speakers-rulings" : "standing-orders",
    documentTitle: documentCorpus === "speakers_rulings" ? "Speakers' Rulings" : "Standing Orders",
    documentCorpus, sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: QUOTE,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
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

function outage(message: string, statusCode: number): AiProviderError {
  return new AiProviderError({ message, kind: "unknown", statusCode, retryable: false, provider: "gemini" });
}

export type AskInput = {
  draft: string;
  incident?: boolean;
  authorities?: ProceduralSearchResult[];
  facts?: EditionFacts;
  adjudicator?: "throw" | "ok";
  adjudicatorSelects?: string[];
  validator?: "throw" | "ok";
  drafter?: "throw" | "ok";
  /** Claim ids the claim check rejects. */
  reject?: string[];
  /** The Bottom line rebuild call fails with a provider error. */
  recoveryThrow?: boolean;
  /** Text the incident repair call returns; the draft when absent. */
  repair?: string;
  /** Line the Bottom line rebuild call returns; the quote and first label when absent. */
  bottomLine?: string;
  /** Provider calls used in place of the mocks above, such as a provider adapter behind a scripted fetch. */
  providers?: {
    generateJson: <T>(request: AiGenerateJsonRequest) => Promise<T>;
    streamText: (request: AiStreamTextRequest) => Promise<string>;
  };
  /** Clock for the stage retry wait. */
  retryClock?: { now?: () => number; sleep?: (ms: number) => Promise<void> };
};

export type AskResult = { done: Record<string, unknown>; validatorCalls: number };

export async function askRoute(input: AskInput): Promise<AskResult> {
  const pack = input.authorities ?? [authority("SO 1", "s1")];
  let validatorCalls = 0;
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    };
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      if (input.adjudicator === "throw") throw outage("synthetic adjudicator outage", 401);
      const labels = input.adjudicatorSelects ?? [pack[0].citationLabel];
      return ok({
        selected: labels.map((citationLabel) => ({
          citationLabel, role: "governing", exactQuote: QUOTE,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs the sitting",
        })),
        remainingUncertainties: [], explanation: "quoted",
      });
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      return ok(plan(input.incident ? "incident" : "procedure"));
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) {
      if (input.recoveryThrow) throw outage("synthetic rebuild outage", 503);
      return ok({ bottomLine: input.bottomLine ?? `${QUOTE} [${pack[0].citationLabel}]` });
    }
    if (request.systemInstruction.includes("strict evidence-entailment validator")) {
      validatorCalls += 1;
      if (input.validator === "throw") throw outage("synthetic validator outage", 500);
    }
    const rejected = new Set(input.reject ?? []);
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((match) => ({ id: match[1], supported: !rejected.has(match[1]), reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (input.drafter === "throw" && !request.systemInstruction.includes("repair")) {
      throw outage("synthetic draft failure", 500);
    }
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    if (input.repair !== undefined && request.systemInstruction.includes("repair")) return input.repair;
    return input.draft;
  };
  const response = await (await loadAnswerRoute())(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: "May the House suspend the sitting?" }),
    }),
    {
      generateJson: input.providers?.generateJson ?? generateJson,
      streamText: input.providers?.streamText ?? streamText,
      retryClock: input.retryClock,
      loadEditionFacts: async () => input.facts ?? EF_OK,
      searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
        query: "suspension", corpus: null, limit: 10, offset: 0, total: pack.length, hasMore: false, results: pack,
      }),
      loadHeadings: async () => [],
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: pack, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
        minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: pack.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const text = await response.text();
  let done: Record<string, unknown> | undefined;
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event === "done" && data.length > 0) done = JSON.parse(data.join("\n")) as Record<string, unknown>;
  }
  assert.ok(done, "the route sent a done event");
  return { done, validatorCalls };
}

export function answerDraft(sections: Array<[string, string[]]>, settlement = "supported"): string {
  const lines: string[] = [];
  for (const [heading, body] of sections) lines.push(heading, ...body, "");
  lines.push(`Settlement: ${settlement}`);
  return lines.join("\n");
}
