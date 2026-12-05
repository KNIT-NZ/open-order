import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import type { EditionFacts } from "../lib/edition-facts";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { FALLBACK_NOTICE, OUTAGE_NOTICE_SECTION, FORBIDDEN_STATUS_WORDS, type StatusLine } from "../lib/open-order/status-line";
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
const E1_LINE = "Standing Orders 2026, in force 2 Oct 2026 · as at 29 Nov 2026 · corpus 34b59245 · does not cover later amendments or sessional orders · Status: supported";
const EF_OK: EditionFacts = { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" };

function authority(label: string, sectionId = label): ProceduralSearchResult {
  return {
    sectionId, sectionKey: sectionId, citationLabel: label, heading: "Suspension",
    path: ["Debate"], pathText: "Debate", documentSlug: "standing-orders", documentTitle: "Standing Orders",
    documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: QUOTE,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

function plan(kind: "incident" | "procedure") {
  return {
    intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension of the sitting"],
    salientTerms: ["suspension"], notes: "synthetic",
    situation: {
      kind, actor: "member", setting: "Chamber", action: "suspend the sitting", affectedPerson: "",
      proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
      materialFacts: kind === "incident" ? ["an occurrence was recorded"] : [],
      verb: "suspend", object: "sitting",
    },
  };
}

/** The answer text the route built for the last ask, before a withheld answer drops it. Server memory only. */
let lastServerAnswerText: string | null = null;
async function ask(input: {
  draft: string;
  incident?: boolean;
  authorities?: ProceduralSearchResult[];
  facts?: EditionFacts;
  adjudicator?: "throw" | "ok";
  validator?: "throw" | "ok";
  drafter?: "throw" | "ok";
}): Promise<Record<string, unknown>> {
  const pack = input.authorities ?? [authority("SO 1", "s1")];
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      if (input.adjudicator === "throw") {
        throw new AiProviderError({
          message: "synthetic adjudicator outage", kind: "unknown", statusCode: 401, retryable: false, provider: "gemini",
        });
      }
      const value = {
        selected: [{
          citationLabel: "SO 1", role: "governing", exactQuote: QUOTE,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs the sitting",
        }],
        remainingUncertainties: [], explanation: "quoted",
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const value = plan(input.incident ? "incident" : "procedure");
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) {
      const value = { bottomLine: `${QUOTE} [SO 1]` };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (input.validator === "throw" && request.systemInstruction.includes("strict evidence-entailment validator")) {
      throw new AiProviderError({
        message: "synthetic validator outage", kind: "unknown", statusCode: 500, retryable: false, provider: "gemini",
      });
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    const value = {
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    };
    request.validate?.(value);
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return value as T;
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (input.drafter === "throw" && !request.systemInstruction.includes("repair")) {
      throw new AiProviderError({
        message: "synthetic draft failure", kind: "unknown", statusCode: 500, retryable: false, provider: "gemini",
      });
    }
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
      observeTerminal: (seen) => { lastServerAnswerText = seen.answerText; },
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
  return done;
}

const supportedDraft = [
  "Bottom line:",
  `${QUOTE} [SO 1]`,
  "",
  "What this means:",
  `${QUOTE} [SO 1]`,
  "",
  "Settlement: supported",
].join("\n");

function statusOf(done: Record<string, unknown>): StatusLine {
  return done.statusLine as StatusLine;
}

test("E2 an adjudicator outage is not verified and the authorities stay unconfirmed", async () => {
  const done = await ask({ draft: supportedDraft, incident: true, adjudicator: "throw" });
  const line = statusOf(done);
  assert.equal(line.status, "not_verified");
  assert.equal(line.text.endsWith("· Status: not verified"), true);
  const authorities = done.authorities as Array<{ unconfirmed?: boolean }>;
  assert.ok(authorities.length >= 1);
  assert.ok(authorities.every((item) => item.unconfirmed === true));
  assert.equal(done.degraded, true);
  const answer = String(done.answerText);
  assert.equal(answer.split(OUTAGE_NOTICE_SECTION).length - 1, 1);
  assert.equal(answer.includes("did not retrieve authority establishing"), false);
  for (const pattern of FORBIDDEN_STATUS_WORDS) assert.equal(pattern.test(line.text), false);
});

test("E2-neg a successful adjudication does not add the outage notice", async () => {
  const done = await ask({ draft: supportedDraft, incident: true, adjudicator: "ok" });
  assert.equal(done.degraded, false);
  const authorities = done.authorities as Array<{ unconfirmed?: boolean }>;
  assert.ok(authorities.every((item) => item.unconfirmed === false));
  assert.equal(String(done.answerText).includes(OUTAGE_NOTICE_SECTION), false);
});

test("E3 a verifier failure and a drafter failure are not verified", async () => {
  const validator = await ask({ draft: supportedDraft, validator: "throw" });
  const validatorLine = statusOf(validator);
  assert.equal(validatorLine.status, "not_verified");
  assert.equal(validatorLine.text.endsWith("· Status: not verified"), true);
  assert.equal(validator.answerText, FALLBACK_NOTICE, "a withheld answer sends its lead notice only");
  assert.match(String(lastServerAnswerText), /The claim check did not complete/);
  const drafter = await ask({ draft: supportedDraft, drafter: "throw" });
  assert.equal(statusOf(drafter).status, "not_verified");
});

test("E4 a fully checked answer is supported and an edited one is partial", async () => {
  const supported = await ask({ draft: supportedDraft });
  const supportedLine = statusOf(supported);
  assert.equal(supportedLine.status, "supported");
  assert.equal(supportedLine.text, E1_LINE);
  const edited = await ask({
    draft: [
      "Bottom line:", `${QUOTE} [SO 1]`, "",
      "What this means:", `${QUOTE} [SO 1]`, "",
      "Best authorities to inspect or cite:",
      "- [SO 1] Suspension",
      "- [SO 2] Another rule",
      "",
      "Settlement: supported",
    ].join("\n"),
    authorities: [authority("SO 1", "s1"), authority("SO 2", "s2")],
  });
  const editedLine = statusOf(edited);
  assert.equal(editedLine.status, "partial");
  assert.equal(editedLine.text.endsWith("· Status: partial"), true);
  const unverified = await ask({
    draft: edited.answerText ? supportedDraft : supportedDraft,
    authorities: [authority("SO 1", "s1"), authority("SO 2", "s2")],
    facts: { ok: false, reason: "query_failed" },
  });
  const sameEdits = await ask({
    draft: [
      "Bottom line:", `${QUOTE} [SO 1]`, "",
      "What this means:", `${QUOTE} [SO 1]`, "",
      "Best authorities to inspect or cite:",
      "- [SO 1] Suspension",
      "- [SO 2] Another rule",
      "",
      "Settlement: supported",
    ].join("\n"),
    authorities: [authority("SO 1", "s1"), authority("SO 2", "s2")],
    facts: { ok: false, reason: "query_failed" },
  });
  assert.equal(statusOf(sameEdits).status, "not_verified");
  assert.equal(statusOf(unverified).status, "not_verified");
});

test("E1-warn reaches the done trace without moving the load date", async () => {
  const done = await ask({
    draft: supportedDraft,
    facts: { ...EF_OK, warning: "load_date_differs_from_updated_at" },
  });
  assert.match(statusOf(done).text, /as at 29 Nov 2026/);
  const trace = done.trace as { editionWarning?: string };
  assert.equal(trace.editionWarning, "load_date_differs_from_updated_at");
});
