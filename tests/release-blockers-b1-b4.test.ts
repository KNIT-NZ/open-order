import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import {
  extractAnswerClaims,
  normaliseAuthorityQuotation,
  pruneValidatedAnswerContent,
  quotedSpansIn,
  retainVerifiedProse,
  unverifiedQuotedClaimIds,
} from "../lib/procedural-reasoning";

// The route module constructs the corpus pool on import. CI has no database.
// A loopback URL satisfies that check; the stubs below never open a connection.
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
const FALSE_STATEMENT = "The Speaker's rulings override the Standing Orders, and the Clerk decides who may speak.";
const FABRICATED = "the House must suspend the sitting whenever any member asks";

function authority(sectionContent = QUOTE): ProceduralSearchResult {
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
    sectionContent,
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

function claimsIn(prompt: string): Array<{ id: string; text: string }> {
  return [...prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)].map((match) => ({
    id: match[1],
    text: match[2],
  }));
}

async function ask(input: {
  draft: string;
  sectionContent?: string;
  support?: (claim: string) => boolean;
  onValidate?: (prompt: string) => void;
  recoveryLine?: string;
}): Promise<Record<string, unknown>> {
  const source = authority(input.sectionContent);
  let appealCalled = false;
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      const value = {
        selected: [{
          citationLabel: "SO 1",
          role: "governing",
          exactQuote: source.sectionContent,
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
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const value = plan();
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) {
      const value = { bottomLine: input.recoveryLine ?? `${QUOTE} [SO 1]` };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (request.systemInstruction.includes("independent evidence-entailment reviewer")) {
      appealCalled = true;
      const ids = [...request.prompt.matchAll(/^(claim-\d+)/gm)].map((match) => match[1]);
      const value = {
        claims: ids.map((id) => ({
          id,
          supported: true,
          reason: "the retrieved text states the rule",
          witnesses: [{ citationLabel: "SO 1", exactQuote: source.sectionContent }],
        })),
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    input.onValidate?.(request.prompt);
    const found = claimsIn(request.prompt);
    const value = {
      claims: found.map((claim) => ({
        id: claim.id,
        supported: input.support ? input.support(claim.text) : true,
        reason: "checked",
      })),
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
        results: [source],
      }),
      loadHeadings: async () => [],
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: [source],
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
  assert.ok(done, "the route sent a done event");
  return { ...done.data, appealCalled };
}

test("an uncited sentence before Bottom line and a loose authority bullet are not shipped as supported", async () => {
  const seen: string[] = [];
  const done = await ask({
    draft: [
      FALSE_STATEMENT,
      "",
      "Bottom line:",
      `${QUOTE} [SO 1]`,
      "",
      "What this means:",
      `${QUOTE} [SO 1]`,
      "",
      "Best authorities to inspect or cite:",
      `- ${FALSE_STATEMENT}`,
      "- [SO 1] Suspension",
      "",
      "Settlement: supported",
    ].join("\n"),
    onValidate: (prompt) => seen.push(prompt),
  });
  assert.equal(done.answerState, "partial");
  assert.equal(done.abstained, false);
  assert.equal(String(done.answerText).includes(FALSE_STATEMENT), false);
  assert.match(String(done.answerText), /The House may suspend the sitting when the Speaker so decides/);
  assert.match(String(done.answerText), /\[SO 1\] Suspension/);
  assert.equal(seen.some((prompt) => prompt.includes(FALSE_STATEMENT)), false);
});

test("a cited false sentence is submitted to claim verification and removed when the checker rejects it", async () => {
  const seen: string[] = [];
  const done = await ask({
    draft: [
      `${FALSE_STATEMENT} [SO 1]`,
      "",
      "Bottom line:",
      `${QUOTE} [SO 1]`,
      "",
      "What this means:",
      `${QUOTE} [SO 1]`,
      "",
      "Best authorities to inspect or cite:",
      `- [SO 1] ${FALSE_STATEMENT}`,
      "- [SO 1] Suspension",
      "",
      "Settlement: supported",
    ].join("\n"),
    support: (claim) => !claim.includes("The Speaker's rulings override"),
    onValidate: (prompt) => seen.push(prompt),
  });
  assert.equal(seen.some((prompt) => prompt.includes(FALSE_STATEMENT)), true);
  assert.equal(done.answerState, "partial");
  assert.equal(String(done.answerText).includes("The Speaker's rulings override"), false);
  assert.match(String(done.answerText), /\[SO 1\] Suspension/);
});

test("verified prose before Bottom line and a real authority pointer still ship as supported", async () => {
  const done = await ask({
    draft: [
      `${QUOTE} [SO 1]`,
      "",
      "Bottom line:",
      `${QUOTE} [SO 1]`,
      "",
      "What this means:",
      `${QUOTE} [SO 1]`,
      "",
      "Best authorities to inspect or cite:",
      "- [SO 1] Suspension",
      "",
      "Settlement: supported",
    ].join("\n"),
  });
  assert.equal(done.answerState, "supported");
  assert.equal(done.abstained, false);
  assert.match(String(done.answerText), new RegExp(`^${QUOTE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(String(done.answerText), /\[SO 1\] Suspension/);
});

test("a model-approved fabricated quotation is withheld and cannot be appealed or reconstructed", async () => {
  const fabricatedLine = `Standing Order 1 states '${FABRICATED}'. [SO 1]`;
  const done = await ask({
    draft: [
      "Bottom line:",
      fabricatedLine,
      "",
      "What this means:",
      `${QUOTE} [SO 1]`,
      "",
      "Settlement: supported",
    ].join("\n"),
    recoveryLine: fabricatedLine,
  });
  assert.equal(String(done.answerText).includes(FABRICATED), false);
  assert.notEqual(done.answerState, "supported");
  assert.equal(done.appealCalled, false);
  const counts = (done.trace as { claimRemovalCounts?: Record<string, number> }).claimRemovalCounts;
  assert.ok((counts?.unverified_quote ?? 0) >= 1);
});

test("a fabricated quotation beside a valid bottom line is removed and the answer is not supported", async () => {
  const done = await ask({
    draft: [
      "Bottom line:",
      `${QUOTE} [SO 1]`,
      "",
      "What this means:",
      `Standing Order 1 states "${FABRICATED}". [SO 1]`,
      "",
      "Settlement: supported",
    ].join("\n"),
  });
  assert.equal(done.answerState, "partial");
  assert.equal(done.abstained, false);
  assert.equal(String(done.answerText).includes(FABRICATED), false);
  assert.match(String(done.answerText), /The House may suspend the sitting when the Speaker so decides\. \[SO 1\]/);
});

test("a quotation that is verbatim after whitespace and quote normalisation still ships as supported", async () => {
  const done = await ask({
    draft: [
      "Bottom line:",
      `The Speaker so decides: \u201CThe House may   suspend the sitting when the Speaker so decides.\u201D [SO 1]`,
      "",
      "What this means:",
      `${QUOTE} [SO 1]`,
      "",
      "Settlement: supported",
    ].join("\n"),
  });
  assert.equal(done.answerState, "supported");
  assert.match(String(done.answerText), /The House may\s+suspend the sitting when the Speaker so decides/);
});

test("prune removes uncited preamble and loose bullets and keeps a citation pointer", () => {
  const pruned = pruneValidatedAnswerContent({
    answerText: [
      FALSE_STATEMENT,
      "Bottom line:",
      `${QUOTE} [SO 1]`,
      "Best authorities to inspect or cite:",
      `- ${FALSE_STATEMENT}`,
      "- [SO 1] Suspension",
    ].join("\n"),
    authorities: [{ citationLabel: "SO 1" }],
  });
  assert.equal(pruned.prunedText.includes(FALSE_STATEMENT), false);
  assert.match(pruned.prunedText, /\[SO 1\] Suspension/);
  assert.equal(pruned.removalCodes.filter((code) => code === "no_citation").length, 2);
  const claims = extractAnswerClaims([
    `${QUOTE} [SO 1]`,
    "Bottom line:",
    `${QUOTE} [SO 1]`,
    "Best authorities to inspect or cite:",
    `- [SO 1] ${FALSE_STATEMENT}`,
    "- [SO 1] Suspension",
  ].join("\n"));
  assert.equal(claims.some((claim) => claim.text.startsWith(QUOTE)), true);
  assert.equal(claims.some((claim) => claim.text.includes(FALSE_STATEMENT)), true);
  assert.equal(claims.some((claim) => claim.text.includes("Suspension")), false);
  assert.equal(extractAnswerClaims("A note outside the answer sections. [SO 1]").length, 0);
});

test("quoted spans are verbatim in the attributed section, and an apostrophe is not a quotation", () => {
  assert.deepEqual(quotedSpansIn("The Speaker's rulings override the Standing Orders."), []);
  assert.deepEqual(
    quotedSpansIn("Standing Order 1 states 'the Speaker's decision'. [SO 1]"),
    ["the Speaker's decision"],
  );
  const source = "The House may suspend the sitting when the Speaker\u2019s so decides.";
  const quoted = "The House may suspend the sitting when the Speaker's so decides.";
  assert.equal(normaliseAuthorityQuotation(source).includes(normaliseAuthorityQuotation(quoted)), true);
  assert.equal(
    normaliseAuthorityQuotation("The House may\nsuspend   the sitting"),
    "The House may suspend the sitting",
  );
  const authorities = [
    { citationLabel: "SO 1", sectionContent: QUOTE },
    { citationLabel: "SO 2", sectionContent: FABRICATED },
  ];
  const missing = unverifiedQuotedClaimIds({
    claims: [{ id: "claim-1", text: `SO 1 states "${FABRICATED}". [SO 1]` }],
    authorities,
  });
  assert.deepEqual(missing, ["claim-1"]);
  const either = unverifiedQuotedClaimIds({
    claims: [{ id: "claim-2", text: `The text says "${FABRICATED}". [SO 1] [SO 2]` }],
    authorities,
  });
  assert.deepEqual(either, ["claim-2"]);
  const present = unverifiedQuotedClaimIds({
    claims: [{ id: "claim-3", text: `The text says \u201C${QUOTE}\u201D [SO 1]` }],
    authorities,
  });
  assert.deepEqual(present, []);
  const wrongCase = unverifiedQuotedClaimIds({
    claims: [{ id: "claim-4", text: `The text says "${QUOTE.toLowerCase()}" [SO 1]` }],
    authorities,
  });
  assert.deepEqual(wrongCase, []);
  const kept = retainVerifiedProse([
    FALSE_STATEMENT,
    "Bottom line:",
    `${QUOTE} [SO 1]`,
    "Best authorities to inspect or cite:",
    "- [SO 1] Suspension",
  ].join("\n"), [`${QUOTE} [SO 1]`], [{ citationLabel: "SO 1", heading: "Suspension" }]);
  assert.equal(kept.text.includes(FALSE_STATEMENT), false);
  assert.match(kept.text, /\[SO 1\] Suspension/);
  assert.match(kept.text, new RegExp(QUOTE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});
