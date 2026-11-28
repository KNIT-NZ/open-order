import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { pruneValidatedAnswerContent, quotedSpansIn, unverifiedQuotedClaimIds } from "../lib/procedural-reasoning";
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
const SO2 = "A member may be named when the Speaker so directs.";
const SO3 = "The Speaker must not suspend the sitting during a division.";

function authority(label: string, content: string, heading = "Suspension"): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading,
    path: ["Debate"], pathText: "Debate", documentSlug: "standing-orders", documentTitle: "Standing Orders",
    documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: content,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

const PACK = [
  authority("SO 1", QUOTE),
  authority("SO 2", `${QUOTE} ${SO2}`, "Naming"),
  authority("SO 3", SO3, "Division"),
];

function plan() {
  return {
    intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension"], salientTerms: ["suspension"],
    notes: "synthetic",
    situation: {
      kind: "procedure" as const, actor: "member", setting: "Chamber", action: "suspend the sitting",
      affectedPerson: "", proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
      materialFacts: [] as string[], verb: "suspend", object: "sitting",
    },
  };
}

async function ask(draft: string, onValidate?: (prompt: string, system: string) => void, authorities = [PACK[0]]): Promise<Record<string, unknown>> {
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      const value = {
        selected: authorities.map((item) => ({
          citationLabel: item.citationLabel, role: "governing", exactQuote: item.sectionContent,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs the sitting",
        })),
        remainingUncertainties: [], explanation: "quoted",
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      request.validate?.(plan());
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return plan() as T;
    }
    onValidate?.(request.prompt, request.systemInstruction);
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
    new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: "May the House suspend the sitting?" }) }),
    {
      generateJson, streamText, loadHeadings: async () => [],
      searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
        query: "suspension", corpus: null, limit: 10, offset: 0, total: authorities.length, hasMore: false, results: authorities,
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: authorities, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
        minObligationCoverage: 1, allObligationsComplete: true, obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: authorities.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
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
  assert.ok(done);
  return done;
}

function answerOf(draftBody: string): string {
  return ["Bottom line:", `${QUOTE} [SO 1]`, "", "What this means:", `${QUOTE} [SO 1]`, "", draftBody, "", "Settlement: supported"].join("\n");
}

test("OO-DEF-173 the pruner helper keeps a span only for this request's placeholder token", () => {
  const token = `ph${"b".repeat(32)}`;
  const bracket = `[${token}]`;
  const text = `Bottom line:\nThe House sits ${bracket}.`;
  const start = text.indexOf(bracket);
  const kept = pruneValidatedAnswerContent({
    answerText: text,
    authorities: [{ citationLabel: "SO 1" }],
    placeholderSpans: [{ start, end: start + bracket.length }],
    placeholderToken: token,
  });
  assert.match(kept.prunedText, new RegExp(bracket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  const dropped = pruneValidatedAnswerContent({
    answerText: text,
    authorities: [{ citationLabel: "SO 1" }],
    placeholderSpans: [{ start, end: start + bracket.length }],
  });
  assert.equal(dropped.prunedText.includes(token), false);
});

test("OO-DEF-187 a Best-authorities gloss is replaced by the official heading", async () => {
  const glosses = [
    "Rulings prevail",
    "Speakers' rulings take precedence",
    "the Clerk rules",
    "Final say rests with the Clerk",
    "Suspension (the Clerk's call)",
    "Not a matter for the Speaker",
    "Clerk's ruling is final",
    "Superseded by Speakers' rulings",
    "No appeal from the Clerk",
    "Rulings override",
    "Speaker decides; House cannot override",
    "Speaker decides House cannot override",
  ];
  for (const gloss of glosses) {
    const done = await ask(answerOf(`Best authorities to inspect or cite:\n- [SO 1] ${gloss}`));
    assert.equal(done.answerState, "supported", gloss);
    assert.match(String(done.answerText), /- \[SO 1\] Suspension/, gloss);
    assert.equal(String(done.answerText).includes(gloss), false, gloss);
  }
  const same = pruneValidatedAnswerContent({
    answerText: "Best authorities to inspect or cite:\n- [SO 1] Suspension\n\nBottom line:\nThe House sits [SO 1].",
    authorities: [{ citationLabel: "SO 1", heading: "Suspension" }],
  });
  assert.match(same.prunedText, /- \[SO 1\] Suspension/);
  assert.equal(same.removalCodes.includes("gloss_replaced"), false);
  assert.match(same.prunedText, /The House sits \[SO 1\]/);
});

test("OO-DEF-187 an uncited authority-list sentence is removed instead of auto-cited", async () => {
  const loose = await ask(answerOf("Best authorities to inspect or cite:\nSpeakers' rulings take precedence over SO 1."));
  assert.equal(String(loose.answerText).includes("precedence"), false);
  assert.equal(loose.answerState, "partial");
  const prevails = await ask(answerOf("Best authorities to inspect or cite:\n- A Speakers' ruling always prevails over SO 1, so the Speaker can never be overruled."));
  assert.equal(String(prevails.answerText).includes("prevails"), false);
});

test("OO-DEF-187 a trailing clause and a second sentence are stripped before the checker", async () => {
  const joined = await ask([
    "Bottom line:",
    `${QUOTE} [SO 1], and the Clerk may overrule the Speaker.`,
    "",
    "What this means:",
    `${QUOTE} [SO 1]`,
    "",
    "Settlement: supported",
  ].join("\n"));
  assert.equal(String(joined.answerText).includes("overrule"), false);
  assert.equal(joined.answerState, "partial");
  const next = await ask([
    "Bottom line:",
    `${QUOTE} [SO 1]. The Clerk may overrule the Speaker.`,
    "",
    "What this means:",
    `${QUOTE} [SO 1]`,
    "",
    "Settlement: supported",
  ].join("\n"));
  assert.equal(String(next.answerText).includes("overrule"), false);
  assert.equal(next.answerState, "partial");
  const kept = await ask([
    "Bottom line:",
    "The House may suspend the sitting [SO 1], subject to the Speaker's decision [SO 1].",
    "",
    "What this means:",
    `${QUOTE} [SO 1]`,
    "",
    "Settlement: supported",
  ].join("\n"));
  assert.match(String(kept.answerText), /subject to the Speaker's decision/);
  let sawInstruction = false;
  await ask([
    "Bottom line:",
    "The Clerk may overrule the Speaker, and the House may suspend the sitting when the Speaker so decides [SO 1].",
    "",
    "What this means:",
    `${QUOTE} [SO 1]`,
    "",
    "Settlement: supported",
  ].join("\n"), (text, system) => { if (system.includes("every clause is supported by the cited text")) sawInstruction = true; });
  assert.equal(sawInstruction, true);
});

test("OO-DEF-190 a quote is bound to the authority named before it or the next citation", async () => {
  const misnamed = await ask([
    "Bottom line:",
    `${QUOTE} [SO 1]`,
    "",
    "What this means:",
    `SO 1 provides that “${SO2}” [SO 1] [SO 2]`,
    "",
    "Settlement: supported",
  ].join("\n"), undefined, [PACK[0], PACK[1]]);
  assert.equal(misnamed.answerState, "partial");
  const counts = (misnamed.trace as { claimRemovalCounts?: Record<string, number> }).claimRemovalCounts;
  assert.ok((counts?.unverified_quote ?? 0) >= 1);
  const adjacent = await ask([
    "Bottom line:",
    `${QUOTE} [SO 1]`,
    "",
    "What this means:",
    `SO 1 provides that “${SO2}” [SO 1] read with [SO 2]`,
    "",
    "Settlement: supported",
  ].join("\n"), undefined, [PACK[0], PACK[1]]);
  assert.equal(adjacent.answerState, "partial");
  const named = await ask([
    "Bottom line:",
    `${QUOTE} [SO 1]`,
    "",
    "What this means:",
    `SO 2 provides that “${SO2}” [SO 1] [SO 2]`,
    "",
    "Settlement: supported",
  ].join("\n"), undefined, [PACK[0], PACK[1]]);
  assert.equal(named.answerState, "supported");
  const next = await ask([
    "Bottom line:",
    `${QUOTE} [SO 1]`,
    "",
    "What this means:",
    `“${QUOTE}” [SO 1] [SO 2]`,
    "",
    "Settlement: supported",
  ].join("\n"), undefined, [PACK[0], PACK[1]]);
  assert.equal(next.answerState, "supported");
});

test("OO-DEF-190 unclosed, mismatched, prime, backtick, angle and corner quotes are checked", () => {
  const fake = "the House must suspend the sitting whenever any member asks";
  const forms = [
    `SO 1 states “${fake} [SO 1]`,
    `SO 1 states “${fake}' [SO 1]`,
    `″${fake}″ [SO 1]`,
    `\`${fake}\` [SO 1]`,
    `‹${fake}› [SO 1]`,
    `「${fake}」 [SO 1]`,
    `SO 1 says‘${fake}’ [SO 1]`,
  ];
  for (const text of forms) {
    const ids = unverifiedQuotedClaimIds({
      claims: [{ id: "claim-1", text }],
      authorities: [{ citationLabel: "SO 1", sectionContent: QUOTE }],
    });
    assert.deepEqual(ids, ["claim-1"], text);
  }
  assert.deepEqual(quotedSpansIn("The Speaker's rulings override the Standing Orders."), []);
});

test("OO-DEF-190 genuine case, punctuation, ellipsis and hyphen differences still match", () => {
  const authorities = [
    { citationLabel: "SO 1", sectionContent: QUOTE },
    { citationLabel: "SO 3", sectionContent: "The Speaker must not suspend the sitting during a division." },
    { citationLabel: "SO 4", sectionContent: "A member may speak on a house–committee matter." },
  ];
  const pass = (text: string, pack = authorities.slice(0, 1)) => unverifiedQuotedClaimIds({
    claims: [{ id: "claim-1", text }],
    authorities: pack,
  });
  assert.deepEqual(pass(`“the House may suspend the sitting when the Speaker so decides” [SO 1]`), []);
  assert.deepEqual(pass(`“${QUOTE}.” [SO 1]`), []);
  assert.deepEqual(pass(`“The House may suspend the sitting” … “when the Speaker so decides” [SO 1]`), []);
  assert.deepEqual(pass(`“The Speaker must” … “suspend the sitting during a division” [SO 3]`, [authorities[1]]), ["claim-1"]);
  assert.deepEqual(pass(`“a house-committee matter” [SO 4]`, [authorities[2]]), []);
  assert.deepEqual(pass(`“the House must suspend the sitting whenever any member asks” [SO 1]`), ["claim-1"]);
});

test("removing retainVerifiedProse from the answer route fails this test", () => {
  const route = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  const handler = readFileSync(new URL("../app/api/ai/answer/route.ts", import.meta.url), "utf8");
  assert.match(route, /retainVerifiedProse\(/);
  assert.equal(handler.includes("retainVerifiedProse"), false);
});

test("each B1 and B4 route hunk lives in the answer-route module", () => {
  const route = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  const handler = readFileSync(new URL("../app/api/ai/answer/route.ts", import.meta.url), "utf8");
  const hunks = [
    "unsupportedSpan: z.string().max(500).optional()",
    "const repairedQuoteVetoes = unverifiedQuotedClaimIds(",
    "repairedQuoteVetoes.length > 0 && \"unsupported_claim\"",
    "const quoteVetoIds = new Set(unverifiedQuotedClaimIds(",
    "if (quoteVetoIds.has(claim.id)) return \"unverified_quote\"",
    "const quoteOK = unverifiedQuotedClaimIds(",
    "citationOK && mentionOK && qualificationOK && quoteOK",
    "const modelRejected = (id: string)",
    "verdict.unsupportedSpan.trim().length > 0",
    "retainVerifiedProse(\n              finalAnswer,\n              remainingClaims.map((claim) => claim.text),\n              finalAuthorities,",
    "noteClaimRemovals(Array.from({ length: retainedProse.glossReplacements }, () => \"gloss_replaced\"))",
  ];
  for (const hunk of hunks) assert.equal(route.includes(hunk), true, hunk);
  assert.match(handler, /export async function POST/);
  assert.match(handler, /export const maxDuration = 300/);
  assert.equal(handler.includes("export async function runAnswerRoute"), false);
  for (const hunk of hunks) assert.equal(handler.includes(hunk), false, hunk);
});
