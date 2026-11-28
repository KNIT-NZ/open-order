import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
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

const QUOTE = "The House may suspend the sitting when the Speaker so decides.";
const REMOVED = "Speakers' rulings override Standing Orders on the suspension point [SO 1].";

function authority(): ProceduralSearchResult {
  return {
    sectionId: "SO 1", sectionKey: "SO 1", citationLabel: "SO 1", heading: "Suspension of sitting",
    path: ["Debate"], pathText: "Debate", documentSlug: "standing-orders", documentTitle: "Standing Orders",
    documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: QUOTE,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

test("OO-DEF-225 done answerEdits carries no removed model line", async () => {
  const source = authority();
  const draft = [
    "Bottom line:",
    `${QUOTE} [SO 1]`,
    "",
    "What this means:",
    REMOVED,
    "",
    "Settlement: supported",
  ].join("\n");
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      const value = {
        selected: [{
          citationLabel: "SO 1", role: "governing", exactQuote: QUOTE,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs",
        }],
        remainingUncertainties: [], explanation: "quoted",
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const value = {
        intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension"], salientTerms: ["suspension"],
        notes: "synthetic",
        situation: {
          kind: "procedure" as const, actor: "member", setting: "Chamber", action: "suspend the sitting",
          affectedPerson: "", proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
          materialFacts: [] as string[], verb: "suspend", object: "sitting",
        },
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    const value = {
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked", unsupportedSpan: "" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    };
    request.validate?.(value);
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return value as T;
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return draft;
  };
  const response = await (await loadAnswerRoute())(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: "May the House suspend the sitting?" }),
    }),
    {
      generateJson, streamText, loadHeadings: async () => [],
      searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
        query: "suspension", corpus: null, limit: 10, offset: 0, total: 1, hasMore: false, results: [source],
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: [source], prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
        minObligationCoverage: 1, allObligationsComplete: true, obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: 1, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const raw = await response.text();
  assert.equal(raw.includes(REMOVED), false);
  assert.equal(raw.includes("override Standing Orders on the suspension point"), false);
  const done = raw.split("\n\n").map((block) => {
    const data = block.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n");
    return data ? JSON.parse(data) as { answerEdits?: string[]; event?: string } : null;
  }).filter((item) => item && Array.isArray(item.answerEdits)).at(-1);
  assert.ok(done);
  assert.ok(done.answerEdits?.includes("hierarchy_inversion"));
  assert.equal(done.answerEdits?.some((item) => typeof item !== "string" || item.includes("override")), false);
});
