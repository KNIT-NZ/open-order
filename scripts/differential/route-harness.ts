import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "@/lib/ai/types";
import { EF_OK, answerDraft } from "@/tests/answer-route-harness";
import type { RouteScenario } from "./corpora/types";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

function makeUnit(label: string, id: string, body: string) {
  return {
    sectionId: id,
    sectionKey: id,
    citationLabel: label,
    heading: "Sittings",
    path: ["Sittings"],
    pathText: "Sittings",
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
    sectionContent: body,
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

/** Reads the answer route's SSE `done` payload. A missing event is a harness failure, not a withhold. */
export function readAnswerDoneEvent(text: string, id = ""): Record<string, unknown> {
  let done: Record<string, unknown> | undefined;
  for (const block of text.split("\n\n")) {
    let ev = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) ev = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (ev === "done" && data.length) {
      const parsed = JSON.parse(data.join("\n")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) done = parsed as Record<string, unknown>;
    }
  }
  if (!done) {
    throw new Error("Harness error: answer route produced no SSE done event" + (id ? " for " + id : ""));
  }
  return done;
}

export async function runRouteScenario(s: RouteScenario): Promise<{
  id: string;
  served: boolean;
  withheld: boolean;
  fallbackCode: string | null;
  answerState: string | null;
}> {
  const L = s.label ?? "SO 901";
  const U = makeUnit(L, "s901", s.body);

  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("mock");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
      return value as T;
    };
    const sys = request.systemInstruction;
    if (sys.includes("fresh bounded review")) {
      return ok({ selected: [], remainingUncertainties: [], explanation: "c" });
    }
    if (sys.includes("PROCEDURAL SOURCE adjudicator")) {
      if (s.throwAdj) throw new Error("constructed outage");
      return ok({
        selected: [
          {
            citationLabel: L,
            role: "governing",
            exactQuote: s.quote,
            actorMatches: true,
            settingMatches: true,
            actionMatches: true,
            stageMatches: true,
            rationale: "constructed",
          },
        ],
        remainingUncertainties: [],
        explanation: "constructed",
      });
    }
    if (sys.includes("ONLY planning targeted")) {
      return ok({
        intent: "explain_rule",
        preferredCorpus: null,
        searchQueries: ["suspend sitting"],
        salientTerms: ["suspend"],
        notes: "constructed",
        situation: {
          kind: "incident",
          actor: "Speaker",
          setting: "Chamber",
          action: s.action,
          affectedPerson: "",
          proceduralMoment: "debate",
          decisionQuestion: s.question,
          materialFacts: ["a sitting is under way"],
          verb: s.verb,
          object: s.object,
        },
      });
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((m) => ({ id: m[1], supported: !s.rejectClaims, reason: "checked (stub)" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    });
  };

  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("mock");
    request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
    return answerDraft([["Bottom line", [s.bottom]], ...(s.extraSections ?? [])]);
  };

  const deps: Record<string, unknown> = {
    generateJson,
    streamText,
    loadEditionFacts: async () => EF_OK,
    loadHeadings: async () => [],
    searchProceduralAuthorities: async () => ({
      query: "q",
      corpus: null,
      limit: 10,
      offset: 0,
      total: 1,
      hasMore: false,
      results: [U],
    }),
    selectV517ProductionAuthorities: async () => ({
      finalAuthorities: [U],
      prePruneLabels: [],
      selectedLabels: [L],
      prunedRedundant: [],
      minObligationCoverage: 1,
      allObligationsComplete: true,
      obligationDetails: [{ coverage: 1, complete: true }],
      candidateCount: 1,
      evidenceAdmission: "constructed",
      rejectedAuthorities: [],
    }),
  };

  if (s.check) {
    deps.applyAnswerCheck = async () => {
      if (s.check === "edited") {
        return { status: "g1v28_edited", text: "Bottom line:\n" + (s.editedBottom ?? s.bottom) };
      }
      return { status: "residual", text: "" };
    };
  }

  const { runAnswerRoute } = await import("@/lib/open-order/answer-route");
  const response = await runAnswerRoute(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: s.question }),
    }),
    deps as Parameters<typeof runAnswerRoute>[1],
  );
  const text = await response.text();
  const done = readAnswerDoneEvent(text, s.id);
  const served = done.abstained === false && done.answerState !== "not_answered";
  return {
    id: s.id,
    served,
    withheld: !served,
    fallbackCode: (done.fallbackCode as string | null) ?? null,
    answerState: (done.answerState as string | null) ?? null,
  };
}
