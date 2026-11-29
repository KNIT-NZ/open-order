import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
type FinishServedAnswer = typeof import("../lib/b2-insertions").finishServedAnswer;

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
const FALLBACK = "Speakers' rulings interpret and apply the Standing Orders; they do not override them.";

function authority(label: string, heading = "Suspension"): ProceduralSearchResult {
  return {
    sectionId: "s1",
    sectionKey: "s1",
    citationLabel: label,
    heading,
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

function plan() {
  return {
    intent: "explain_rule",
    preferredCorpus: null,
    searchQueries: ["suspension of the sitting"],
    salientTerms: ["suspension"],
    notes: "synthetic",
    situation: {
      kind: "procedure" as const,
      actor: "member",
      setting: "Chamber",
      action: "suspend the sitting",
      affectedPerson: "",
      proceduralMoment: "debate",
      decisionQuestion: "May the House suspend the sitting?",
      materialFacts: [] as string[],
      verb: "suspend",
      object: "sitting",
    },
  };
}

async function ask(input: {
  draft: string;
  heading?: string;
  finish?: FinishServedAnswer;
}): Promise<Record<string, unknown>> {
  const pack = [authority("SO 1", input.heading ?? "Suspension")];
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const value = plan();
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)].map((match) => ({
      id: match[1],
      text: match[2],
    }));
    const value = {
      claims: found.map((claim) => ({ id: claim.id, supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    };
    request.validate?.(value);
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return value as T;
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return input.draft;
  };
  const search = async (): Promise<ProceduralSearchResponse> => ({
    query: "suspension",
    corpus: null,
    limit: 10,
    offset: 0,
    total: 1,
    hasMore: false,
    results: pack,
  });
  const response = await (await loadAnswerRoute())(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: "May the House suspend the sitting?" }),
    }),
    {
      generateJson,
      streamText,
      searchProceduralAuthorities: search,
      loadHeadings: async () => [],
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: pack,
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
      ...(input.finish ? { finishServedAnswer: input.finish } : {}),
    },
  );
  const text = await response.text();
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event === "done" && data.length > 0) return JSON.parse(data.join("\n")) as Record<string, unknown>;
  }
  throw new Error("the route sent no done event");
}

const supported = `Bottom line:\n${QUOTE} [SO 1]\n\nWhat this means:\n${QUOTE} [SO 1]\n\nSettlement: supported`;

test("the main path swaps an inversion and marks the answer partial", async () => {
  const done = await ask({
    draft: `Bottom line:\n${QUOTE} [SO 1]\n\nWhat this means:\nRulings override the Standing Orders. [SO 1]\n\nSettlement: supported`,
  });
  const answer = String(done.answerText);
  assert.ok(answer.includes(FALLBACK), answer);
  assert.equal(answer.includes("Rulings override the Standing Orders"), false);
  assert.equal(done.answerState, "partial");
  assert.ok((done.partial as string[]).includes("partial"));
  assert.ok((done.answerEdits as string[]).some((item) => item.startsWith("removed_mentions=")));
});

test("a correct denial stays on the main path", async () => {
  const done = await ask({
    draft: `Bottom line:\n${QUOTE} [SO 1]\n\nWhat this means:\nNo ruling overrides the Standing Orders. [SO 1]\n\nSettlement: supported`,
  });
  const answer = String(done.answerText);
  assert.ok(answer.includes("No ruling overrides the Standing Orders."));
  assert.equal(answer.includes(FALLBACK), false);
});

test("the fallback path also swaps an inversion and records the edit", async () => {
  const done = await ask({
    draft: `Bottom line:\n${QUOTE} [SO 99]\n\nWhat this means:\n${QUOTE} [SO 99]\n\nSettlement: supported`,
    heading: "Rulings override the Standing Orders",
  });
  const answer = String(done.answerText);
  assert.ok(answer.includes(FALLBACK), answer);
  assert.equal(answer.includes("Rulings override the Standing Orders"), false, answer);
  assert.equal(done.answerState, "not_answered");
  assert.ok((done.partial as string[]).includes("partial"));
  assert.ok((done.answerEdits as string[]).some((item) => /^removed_mentions=\d+$/.test(item)));
});

test("route wiring counts injected swaps on the main path", async () => {
  const done = await ask({
    draft: supported.replace(QUOTE, `${QUOTE} ALPHA`),
    finish: (text) => ({ text: text.replaceAll("ALPHA", "BETA"), swaps: 2, withheld: false }),
  });
  const answer = String(done.answerText);
  assert.ok(answer.includes("BETA"), answer);
  assert.equal(answer.includes("ALPHA"), false);
  assert.equal(done.answerState, "partial");
  assert.ok((done.partial as string[]).includes("partial"));
  assert.ok((done.answerEdits as string[]).includes("removed_mentions=2"));
});

test("route wiring counts injected swaps on the fallback path", async () => {
  const done = await ask({
    draft: `Bottom line:\n${QUOTE} [SO 99]\n\nSettlement: supported`,
    finish: (text) => ({ text: `${text}\nGUARD_FALLBACK`, swaps: 3, withheld: false }),
  });
  assert.ok(String(done.answerText).includes("GUARD_FALLBACK"));
  assert.ok((done.partial as string[]).includes("partial"));
  assert.ok((done.answerEdits as string[]).includes("removed_mentions=3"));
});

test("a closed guard withholds the draft", async () => {
  const done = await ask({
    draft: supported.replace(QUOTE, `${QUOTE} DRAFT_MARKER`),
    finish: () => ({ text: "DRAFT_MARKER served unguarded", swaps: 0, withheld: true }),
  });
  const answer = String(done.answerText);
  assert.equal(answer.includes("DRAFT_MARKER"), false);
  assert.equal(done.answerState, "not_answered");
  assert.equal(done.abstained, true);
});
