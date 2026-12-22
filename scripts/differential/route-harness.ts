import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "@/lib/ai/types";
import { EF_OK, answerDraft } from "@/tests/answer-route-harness";
import type { RouteScenario } from "./corpora/types";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

function makeUnit(
  label: string,
  id: string,
  body: string,
  corpus: "standing_orders" | "speakers_rulings" = "standing_orders",
) {
  const ruling = corpus === "speakers_rulings";
  return {
    sectionId: id,
    sectionKey: id,
    citationLabel: label,
    heading: "Sittings",
    path: ["Sittings"],
    pathText: "Sittings",
    documentSlug: ruling ? "speakers-rulings" : "standing-orders",
    documentTitle: ruling ? "Speakers' Rulings" : "Standing Orders",
    documentCorpus: corpus,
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
  const L = s.label ?? s.units?.[0]?.citationLabel ?? "SO 901";
  const built = s.units && s.units.length > 0
    ? s.units.map((unit, index) => makeUnit(
      unit.citationLabel,
      unit.sectionId ?? `u${index}`,
      unit.body,
      unit.documentCorpus ?? "standing_orders",
    ))
    : [makeUnit(L, "s901", s.body)];
  const packed = s.units && s.units.length > 0
    ? built.filter((_, index) => s.units?.[index]?.inPack !== false)
    : built;

  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("mock");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
      return value as T;
    };
    const sys = request.systemInstruction;
    if (request.task === "source.verify") {
      if (s.verification?.mode === "failed") {
        const error = new Error("synthetic verify failure");
        throw Object.assign(error, { statusCode: 503, kind: "unavailable", retryable: true, provider: "gemini", name: "AiProviderError" });
      }
      const direct = s.verifyDirect === true;
      return ok({
        forumCheck: "parliamentary_procedure",
        forumMismatchReason: null,
        assessments: packed.map((unit) => ({
          id: unit.sectionId,
          operativeRuleQuote: s.quote,
          governsDirectly: direct,
          scopeMismatchReason: null,
        })),
      });
    }
    if (sys.includes("fresh bounded review")) {
      return ok({ selected: [], remainingUncertainties: [], explanation: "c" });
    }
    if (sys.includes("PROCEDURAL SOURCE adjudicator")) {
      if (s.throwAdj) throw new Error("constructed outage");
      const unadjudicated = s.adjudicationRoute === "planner_procedure" || s.adjudicationRoute === "planner_explain_rule";
      if (unadjudicated) {
        const quoted = s.overlookedQuote
          ? (s.units ?? []).find((unit) => unit.body.includes(s.overlookedQuote ?? ""))
          : undefined;
        return ok({
          selected: quoted ? [{
            citationLabel: quoted.citationLabel,
            role: "governing",
            exactQuote: s.overlookedQuote,
            actorMatches: true,
            settingMatches: true,
            actionMatches: true,
            stageMatches: true,
            rationale: "constructed",
          }] : [],
          remainingUncertainties: [],
          explanation: "constructed",
        });
      }
      if (!s.units) {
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
      return ok({
        selected: packed.map((unit) => ({
          citationLabel: unit.citationLabel,
          role: "governing" as const,
          exactQuote: unit.sectionContent.length >= 24 ? unit.sectionContent.slice(0, 240) : s.quote,
          actorMatches: true,
          settingMatches: true,
          actionMatches: true,
          stageMatches: true,
          rationale: "constructed",
        })),
        remainingUncertainties: [],
        explanation: "constructed",
      });
    }
    if (sys.includes("ONLY planning targeted")) {
      const procedure = s.adjudicationRoute === "planner_procedure";
      const explain = s.adjudicationRoute === "planner_explain_rule";
      return ok({
        intent: procedure ? "admissibility" : "explain_rule",
        preferredCorpus: null,
        searchQueries: ["suspend sitting"],
        salientTerms: ["suspend"],
        notes: "constructed",
        situation: {
          kind: procedure || explain ? "procedure" : "incident",
          actor: "Speaker",
          setting: "Chamber",
          action: s.action,
          affectedPerson: "",
          proceduralMoment: "debate",
          decisionQuestion: s.question,
          materialFacts: procedure || explain ? [] : ["a sitting is under way"],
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
      total: built.length,
      hasMore: false,
      results: built,
    }),
    selectV517ProductionAuthorities: async () => ({
      finalAuthorities: packed,
      prePruneLabels: [],
      selectedLabels: packed.map((unit) => unit.citationLabel),
      prunedRedundant: [],
      minObligationCoverage: 1,
      allObligationsComplete: true,
      obligationDetails: [{ coverage: 1, complete: true }],
      candidateCount: packed.length,
      evidenceAdmission: "constructed",
      rejectedAuthorities: [],
    }),
  };

  const verification = s.verification ?? (typeof s.verifyDirect === "boolean"
    ? { mode: "completed" as const, admittedLabels: [] as string[], skippedReason: null }
    : undefined);
  if (verification?.mode === "failed") {
    deps.retryClock = { sleep: async () => undefined };
  }
  if (verification && verification.mode !== "unavailable") {
    deps.runHybridRetrieval = async (input: {
      baseline: typeof built;
      callModel: (request: { task: "source.verify"; systemInstruction: string; prompt: string; temperature: number; timeoutMs: number }) => Promise<unknown>;
    }) => {
      const labels = verification.admittedLabels ?? [];
      const failedReport = {
        authorities: input.baseline.slice(),
        newAdmissions: [],
        report: {
          clearedFloor: true,
          queryCount: 1,
          hybridCount: packed.length,
          citationCount: 0,
          candidateCount: packed.length,
          verifyCalls: 1,
          admittedCount: 0,
          skippedReason: null,
          verifyStatus: "failed" as const,
          candidateLabels: packed.map((unit) => unit.citationLabel),
          admittedLabels: [] as string[],
          outcomes: [],
        },
      };
      if (verification.mode === "skipped") {
        return {
          authorities: input.baseline.slice(),
          newAdmissions: [],
          report: {
            ...failedReport.report,
            verifyCalls: 0,
            skippedReason: verification.skippedReason ?? "no_candidates",
            verifyStatus: "skipped" as const,
          },
        };
      }
      try {
        await input.callModel({
          task: "source.verify",
          systemInstruction: "source verify",
          prompt: "verify",
          temperature: 0,
          timeoutMs: 1000,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") throw error;
        return failedReport;
      }
      return {
        authorities: input.baseline.slice(),
        newAdmissions: [],
        report: {
          ...failedReport.report,
          admittedCount: labels.length,
          skippedReason: null,
          verifyStatus: "completed" as const,
          admittedLabels: labels,
        },
      };
    };
  }

  if (s.check === "clean") {
    deps.applyAnswerCheck = async (input: { answer: string }) => ({ status: "clean", text: input.answer });
  } else if (s.check) {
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
