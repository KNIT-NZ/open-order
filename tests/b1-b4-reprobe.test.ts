import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { citationTokenMatchesLabel, rulingLabelBody } from "../lib/procedural-mechanisms";
import { pruneValidatedAnswerContent, quotedSpansIn, rewriteBestAuthorityBullet, unverifiedQuotedClaimIds } from "../lib/procedural-reasoning";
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

const RULING = {
  ...authority("40/7", QUOTE, "Suspension of sitting"),
  documentCorpus: "speakers_rulings",
  documentSlug: "speakers-rulings",
  documentTitle: "Speakers' Rulings",
};

function rulingAnswer(bullet: string): string {
  return [
    "Bottom line:",
    "The House may suspend the sitting [SO 1] [40/7].",
    "",
    "What this means:",
    `${QUOTE} [SO 1]`,
    "",
    "Best authorities to inspect or cite:",
    bullet,
    "",
    "Settlement: supported",
  ].join("\n");
}

test("OO-DEF-187 a Speakers' ruling bullet is rewritten to its heading", async () => {
  const forms = [
    "- [Speakers' ruling 40/7] Rulings prevail",
    "- [Speakers’ ruling 40/7] Rulings prevail",
    "- [Ruling 40/7] Rulings prevail",
    "- [SR 40/7] Rulings prevail",
  ];
  for (const bullet of forms) {
    const rewritten = rewriteBestAuthorityBullet(bullet, [RULING]);
    assert.ok(rewritten, bullet);
    assert.match(rewritten.lines.join("\n"), /- \[40\/7\] Suspension of sitting/, bullet);
    assert.equal(rewritten.lines.join("\n").includes("Rulings prevail"), false, bullet);
    const done = await ask(rulingAnswer(bullet), undefined, [PACK[0], RULING]);
    assert.equal(done.answerState, "supported", bullet);
    assert.match(String(done.answerText), /Suspension of sitting/, bullet);
    assert.equal(String(done.answerText).includes("Rulings prevail"), false, bullet);
    const counts = (done.trace as { claimRemovalCounts?: Record<string, number> }).claimRemovalCounts;
    assert.equal(counts?.gloss_replaced, 1, bullet);
  }
  const missed = pruneValidatedAnswerContent({
    answerText: "Best authorities to inspect or cite:\n- [Speakers' ruling 99/9] Rulings prevail\n\nBottom line:\nThe House may suspend the sitting [SO 1].",
    authorities: [PACK[0], RULING],
  });
  assert.equal(missed.prunedText.includes("Rulings prevail"), false);
  assert.equal(missed.removalCodes.includes("citation_not_admitted"), true);
  const source = readFileSync(new URL("../lib/procedural-reasoning.ts", import.meta.url), "utf8");
  const prune = source.slice(source.indexOf("export function pruneValidatedAnswerContent"), source.indexOf("export function retainVerifiedProse"));
  const retain = source.slice(source.indexOf("export function retainVerifiedProse"), source.indexOf("function ellipsisInverts"));
  assert.equal(prune.includes("isBestAuthorityPointer"), false);
  assert.equal(retain.includes("isBestAuthorityPointer"), false);
});

test("OO-DEF-187 one space after a semicolon starts a trailing clause", () => {
  const cases = [
    `${QUOTE} [SO 1]; the Clerk may overrule the Speaker.`,
    `${QUOTE} [SO 1], which the Clerk may overrule today.`,
    `${QUOTE} [SO 1], although the Clerk may overrule it.`,
    `${QUOTE} [SO 1], or the Clerk may overrule it.`,
    `${QUOTE} [SO 1], unless the Clerk may overrule it.`,
    `${QUOTE} [SO 1] — the Clerk may overrule the Speaker.`,
    `${QUOTE} [SO 1]: the Clerk may overrule the Speaker.`,
    `${QUOTE} [SO 1]. the Clerk may overrule the Speaker.`,
    `${QUOTE} [SO 1]. 2 members may overrule the Speaker.`,
  ];
  for (const line of cases) {
    const pruned = pruneValidatedAnswerContent({
      answerText: `Bottom line:\n${line}`,
      authorities: [PACK[0]],
    });
    assert.equal(pruned.prunedText.includes("overrule"), false, line);
    assert.match(pruned.prunedText, /\[SO 1\]/, line);
  }
  const short = pruneValidatedAnswerContent({
    answerText: `Bottom line:\n${QUOTE} [SO 1], but rarely.`,
    authorities: [PACK[0]],
  });
  assert.match(short.prunedText, /but rarely/);
  const subject = pruneValidatedAnswerContent({
    answerText: "Bottom line:\nThe House may suspend the sitting [SO 1], subject to the Speaker's decision [SO 1].",
    authorities: [PACK[0]],
  });
  assert.match(subject.prunedText, /subject to the Speaker's decision/);
});

test("OO-DEF-190 joined and reversed fragments do not invert source text", () => {
  const inversion = "The Speaker must not suspend the sitting during a division.";
  const so3 = [authority("SO 3", inversion, "Division")];
  const joins = [". . .", "(…)", " and ", " — "];
  for (const join of joins) {
    const veto = unverifiedQuotedClaimIds({
      claims: [{ id: "claim-1", text: `“The Speaker must”${join}“suspend the sitting during a division” [SO 3]` }],
      authorities: so3,
    });
    assert.deepEqual(veto, ["claim-1"], join);
  }
  const reverse = unverifiedQuotedClaimIds({
    claims: [{ id: "claim-1", text: "“The House may” … “adjourn the House” [SO 4]" }],
    authorities: [authority("SO 4", "The Speaker may adjourn the House. The House may not adjourn itself.", "Adjournment")],
  });
  assert.deepEqual(reverse, ["claim-1"]);
  const benign = unverifiedQuotedClaimIds({
    claims: [{ id: "claim-1", text: "“The House may suspend the sitting” … “when the Speaker so decides” [SO 1]" }],
    authorities: [PACK[0]],
  });
  assert.deepEqual(benign, []);
  const bracketed = "“The House must suspend the sitting whenever any member asks […]” [SO 1]";
  const edited = "“The House must suspend the sitting whenever any member [t]he asks” [SO 1]";
  for (const line of [bracketed, edited]) {
    const pruned = pruneValidatedAnswerContent({
      answerText: `Bottom line:\n${line}`,
      authorities: [PACK[0]],
    });
    assert.equal(pruned.removalCodes.includes("citation_not_admitted"), false, line);
    assert.deepEqual(unverifiedQuotedClaimIds({
      claims: [{ id: "claim-1", text: line }],
      authorities: [PACK[0]],
    }), ["claim-1"], line);
  }
});

test("OO-DEF-190 rare quote glyphs and a ruling label in the answer body are checked", () => {
  const fabricated = "the House must always sit in silence";
  const pairs: Array<[string, string, string]> = [
    ["says'", "'", `The member says'${fabricated}' [SO 1]`],
    ["says’", "’", `The member says’${fabricated}’ [SO 1]`],
    ["‴", "‴", `The member says ‴${fabricated}‴ [SO 1]`],
    ["＇", "＇", `The member says ＇${fabricated}＇ [SO 1]`],
    ["ʻ", "ʼ", `The member says ʻ${fabricated}ʼ [SO 1]`],
    ["ʺ", "ʺ", `The member says ʺ${fabricated}ʺ [SO 1]`],
    ["˝", "˝", `The member says ˝${fabricated}˝ [SO 1]`],
    ["❝", "❞", `The member says ❝${fabricated}❞ [SO 1]`],
    ["❛", "❜", `The member says ❛${fabricated}❜ [SO 1]`],
    ["״", "״", `The member says ״${fabricated}״ [SO 1]`],
    ["〃", "〃", `The member says 〃${fabricated}〃 [SO 1]`],
  ];
  for (const [open, close, line] of pairs) {
    assert.ok(quotedSpansIn(line).length >= 1, `${open} ${close}`);
    assert.deepEqual(unverifiedQuotedClaimIds({
      claims: [{ id: "claim-1", text: line }],
      authorities: [PACK[0]],
    }), ["claim-1"], line);
  }
  assert.equal(quotedSpansIn("The Speaker's rulings bind the House [SO 1]").length, 0);
  assert.equal(quotedSpansIn("the Speaker's decision [SO 1]").length, 0);
  const gluedClose = "The member says 'the House may sit at any time'the Speaker knows [SO 1]";
  assert.ok(quotedSpansIn(gluedClose).some((span) => span.includes("at any time")), gluedClose);
  assert.deepEqual(unverifiedQuotedClaimIds({
    claims: [{ id: "claim-1", text: gluedClose }],
    authorities: [PACK[0]],
  }), ["claim-1"], gluedClose);
  assert.equal(quotedSpansIn("SO 98's sitting [SO 1]").length, 0);
  assert.equal(quotedSpansIn("don't suspend the sitting [SO 1]").length, 0);
  assert.equal(quotedSpansIn("Speakers' rulings guide the Chair [SO 1]").length, 0);
  assert.ok(quotedSpansIn("SO 7's sitting is suspended today' [SO 1]").some((span) => span.includes("sitting")));
  assert.ok(quotedSpansIn("[SO 7]'s sitting is suspended today' [SO 1]").some((span) => span.includes("sitting")));
  assert.equal(quotedSpansIn("SO 7's [SO 1]").length, 0);
  assert.equal(quotedSpansIn("[SO 7]'s [SO 1]").length, 0);
  const glued = [
    "Under [SO 7]'the House must sit now'",
    "Under [SO 7]’the House must sit now’",
    "Read SO 7'the House must sit now' before the vote",
    "See 7'the House must sit tonight' in the margin",
  ];
  for (const line of glued) {
    assert.equal(quotedSpansIn(`${line} [SO 1]`).length, 1, line);
    assert.deepEqual(unverifiedQuotedClaimIds({
      claims: [{ id: "claim-1", text: `${line} [SO 1]` }],
      authorities: [PACK[0]],
    }), ["claim-1"], line);
  }
  const labels = ["40/7", "SR 40/7"];
  const tokens = [
    "40/7",
    "SR 40/7",
    "S.R. 40/7",
    "Speakers' ruling 40/7",
    "Speakers’ ruling 40/7",
    "Speakersʼ ruling 40/7",
    "Speaker's ruling 40/7",
    "Ruling 40/7",
    "Rulings 40/7",
    "SR Speakers' ruling 40/7",
  ];
  for (const label of labels) {
    for (const token of tokens) {
      assert.equal(citationTokenMatchesLabel(token, label), true, `${token} -> ${label}`);
      assert.equal(rulingLabelBody(token)?.startsWith("40/7"), true, token);
    }
  }
  assert.equal(rulingLabelBody("SO 2/9"), null);
  assert.equal(citationTokenMatchesLabel("SO 2/9", "2/9"), false);
  assert.equal(citationTokenMatchesLabel("Standing Order 2/9", "2/9"), false);
  assert.equal(citationTokenMatchesLabel("2/3 majority", "2/3"), false);
  const forms = [
    "[Speakers’ ruling 40/7]",
    "[Speaker's ruling 40/7]",
    "[S.R. 40/7]",
    "[SR 40/7]",
    "[Ruling 40/7]",
    "[40/7]",
    "[SO 1, 40/7]",
  ];
  for (const bracket of forms) {
    const body = pruneValidatedAnswerContent({
      answerText: `Bottom line:\nThe House may suspend the sitting ${bracket}.`,
      authorities: [PACK[0], RULING],
    });
    assert.equal(body.removalCodes.includes("citation_not_admitted"), false, bracket);
    assert.match(body.prunedText, /suspend the sitting/, bracket);
  }
  const slash = pruneValidatedAnswerContent({
    answerText: "Bottom line:\nThe House may suspend the sitting [SO 2/9].",
    authorities: [RULING, { citationLabel: "SO 2", heading: "Order" }],
  });
  assert.equal(slash.removalCodes.includes("citation_not_admitted"), true);
  const unmixed = pruneValidatedAnswerContent({
    answerText: "Bottom line:\nThe House may suspend the sitting [SO 1, 99/9].",
    authorities: [PACK[0], RULING],
  });
  assert.equal(unmixed.prunedText.includes("99/9"), false);
});
