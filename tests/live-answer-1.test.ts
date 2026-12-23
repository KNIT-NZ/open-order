// CONSTRUCTED regression fixture for a live answer defect report (LIVE-ANSWER-1).
// The question is the owner's own test question. The source bodies, quotations, draft and
// selector figures below are constructed to reproduce the reported shape; they are not the
// corpus text and not a recorded provider response. Providers, search and the database are mocked.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { applyStructuredHedge, assessCitations } from "../lib/citations/grammar";
import { formatAiDebugSnapshot } from "../lib/open-order/format";
import { EMPTY_AI_DIAGNOSTICS, type AiSelectorSummary } from "../lib/open-order/types";
import { deriveAnswerOutcome, deriveDegraded, deriveDegradedReasons } from "../lib/procedural-mechanisms";
import { attachClaimQualifications } from "../lib/procedural-reasoning";
import { EF_OK } from "./answer-route-harness";

// The route module constructs the corpus pool on import. The stubs below never open a connection.
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

const ACT = "has not been confirmed to govern the specific act asked about.";
const QUESTION = "Can any backbench MP move a motion to suspend Standing Orders without notice whenever at least 60 MPs are present?";
const SO4_BODY = "A motion to suspend one or more Standing Orders may be moved without notice. "
  + "Such a motion is agreed to only if more than half of all members of the House vote for it.";
const SO4_QUOTE = "A motion to suspend one or more Standing Orders may be moved without notice.";
const SO5_BODY = "A suspension of Standing Orders has effect only for the purpose stated in the motion.";
const SO5_QUOTE = SO5_BODY;
const LIVE_DRAFT = [
  "Bottom line:",
  "No. A motion to suspend one or more Standing Orders may be moved without notice, but such a motion is agreed to only if more than half of all members of the House vote for it [SO 4].",
  "",
  "What this means:",
  "A motion to suspend one or more Standing Orders may be moved without notice [SO 4].",
  "Such a motion is agreed to only if more than half of all members of the House vote for it [SO 4].",
  "A suspension of Standing Orders has effect only for the purpose stated in the motion [SO 5].",
  "An uncited aside should leave the draft.",
  "A second uncited aside should leave the draft.",
  "",
  "Risks or constraints:",
  "Such a motion is agreed to only if more than half of all members of the House vote for it [SO 4].",
  "",
  "Your options:",
  "A motion to suspend one or more Standing Orders may be moved without notice [SO 4].",
  "",
  "Settlement: supported",
].join("\n");

function authority(label: string, sectionId: string, sectionContent: string): ProceduralSearchResult {
  return {
    sectionId, sectionKey: sectionId, citationLabel: label, heading: "Suspension of Standing Orders",
    path: ["Chapter 1", "General provisions"], pathText: "General provisions",
    documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null,
    clusterSupportCount: 1, sectionContent,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

function claimsIn(prompt: string): Array<{ id: string; text: string }> {
  return [...prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)].map((match) => ({ id: match[1], text: match[2] }));
}

type Events = Array<{ event: string; data: Record<string, unknown> }>;

async function askLiveAnswer1(codeAdmitted = false): Promise<Events> {
  const pack = [authority("SO 4", "s4", SO4_BODY), authority("SO 5", "s5", SO5_BODY)];
  const model = "mock-model";
  const ok = (request: { onProviderAttempt?: (attempt: { model: string; outcome: "ok" }) => void }) =>
    request.onProviderAttempt?.({ model, outcome: "ok" });
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.(model);
    let value: unknown;
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      value = {
        selected: [
          { citationLabel: "SO 4", role: "governing", exactQuote: SO4_QUOTE, actorMatches: true, settingMatches: true,
            actionMatches: true, stageMatches: true, rationale: "governs suspension" },
          { citationLabel: "SO 5", role: "qualification", exactQuote: SO5_QUOTE, actorMatches: true, settingMatches: true,
            actionMatches: true, stageMatches: true, rationale: "limits suspension" },
        ],
        remainingUncertainties: [],
        explanation: "quoted",
      };
    } else if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      value = {
        intent: "admissibility", preferredCorpus: null, searchQueries: ["suspension of Standing Orders"],
        salientTerms: ["suspension"], notes: "constructed",
        situation: {
          kind: "incident", actor: "backbench member", setting: "House",
          action: "move a motion to suspend Standing Orders without notice", affectedPerson: "",
          proceduralMoment: "sitting", decisionQuestion: "May a backbench member move it without notice?",
          materialFacts: ["at least 60 members are present"],
          verb: "move", object: "motion to suspend Standing Orders",
        },
      };
    } else if (request.systemInstruction.includes("repair a missing Bottom line")) {
      value = { bottomLine: `${SO4_QUOTE} [SO 4]` };
    } else {
      value = {
        claims: claimsIn(request.prompt).map((claim) => ({ id: claim.id, supported: true, reason: "checked" })),
        responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
      };
    }
    request.validate?.(value);
    ok(request);
    return value as T;
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.(model);
    ok(request);
    return LIVE_DRAFT;
  };
  const search = async (): Promise<ProceduralSearchResponse> => ({
    query: "suspension", corpus: null, limit: 10, offset: 0, total: pack.length, hasMore: false, results: pack,
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("network disabled in this test"); }) as typeof fetch;
  try {
    const { runAnswerRoute } = await import("../lib/open-order/answer-route");
    const response = await runAnswerRoute(
      new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: QUESTION }) }),
      {
        generateJson, streamText, searchProceduralAuthorities: search, loadHeadings: async () => [],
        // Harness fixture: edition facts come from the shared harness, never from a database.
        loadEditionFacts: async () => EF_OK,
        // The lexical selector chose nothing, as in the report: coverage 0 and an empty pre-pruning set.
        selectV517ProductionAuthorities: async () => ({
          // A1/A2 (review finding (a)): codeAdmitted gives the code a pack; the report shape keeps it empty.
          finalAuthorities: codeAdmitted ? pack : [], prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
          minObligationCoverage: 0, allObligationsComplete: false, obligationDetails: [{ coverage: 0, complete: false }],
          candidateCount: pack.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
        }),
      },
    );
    const text = await response.text();
    const events: Events = [];
    for (const block of text.split("\n\n")) {
      let event = "";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      if (event && data.length > 0) events.push({ event, data: JSON.parse(data.join("\n")) as Record<string, unknown> });
    }
    return events;
  } finally {
    globalThis.fetch = realFetch;
  }
}

function caveatCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const match of text.matchAll(/\[([^\[\]]+)\] has not been confirmed to govern the specific act asked about\./g)) {
    counts.set(match[1], (counts.get(match[1]) ?? 0) + 1);
  }
  return counts;
}

/** Mirrors the client hook: diagnostics then done become the snapshot input. */
function snapshotOf(events: Events): string {
  const diagnostics = (events.find((item) => item.event === "diagnostics")?.data ?? {}) as { selectorSummary?: AiSelectorSummary };
  const done = events.find((item) => item.event === "done")?.data ?? {};
  return formatAiDebugSnapshot({
    ...EMPTY_AI_DIAGNOSTICS,
    question: QUESTION,
    authorities: (done.authorities ?? []) as never[],
    selectorSummary: diagnostics.selectorSummary ?? null,
    terminalValidation: {
      degraded: done.degraded === true,
      fallbackReason: (done.fallbackReason as string | null | undefined)
        ?? (typeof done.fallbackCode === "string" && done.fallbackCode !== "none" ? done.fallbackCode : null),
      degradedReasons: Array.isArray(done.degradedReasons) ? done.degradedReasons as string[] : [],
      rewriteNote: (done.rewriteNote as string | null | undefined) ?? null,
      pruneNote: (done.pruneNote as string | null | undefined) ?? null,
      claimValidationNote: (done.claimValidationNote as string | null | undefined) ?? null,
      invalidCitations: (done.invalidCitations as string[] | undefined) ?? [],
    },
  });
}

function lineOf(snapshot: string, prefix: string): string {
  const line = snapshot.split("\n").find((item) => item.startsWith(prefix));
  assert.ok(line, `snapshot has a "${prefix}" line`);
  return line;
}

// A1/A2 (review finding (a)): qualification placement is checked on a code-admitted pack; output stays within it.
test("LIVE-ANSWER-1: the act qualification appears at most twice per rule (Bottom line and first body line) and is not dropped", async () => {
  const events = await askLiveAnswer1(true);
  const done = events.find((item) => item.event === "done")?.data;
  assert.ok(done, "the route sent a done event");
  const text = String(done.answerText);
  const so4Lines = text.split("\n").filter((line) => /\[SO 4\]/.test(line.replace(/\[SO 4\] has not been confirmed[^.]*\./g, "")));
  assert.ok(so4Lines.length >= 2, "the fixture still cites SO 4 on several lines");
  const counts = caveatCounts(text);
  for (const [label, count] of counts) assert.ok(count <= 2, `${label} qualification repeated ${count} times`);
  const facets = (done.uncertainty ?? []) as Array<{ facet?: string }>;
  const qualified = facets.some((item) => item.facet === "act_attestation_unconfirmed");
  // A qualified admission keeps one copy on the Bottom line (which cites SO 4 here) and one on
  // the first body line citing SO 4. A confirmed one carries none.
  assert.equal(counts.get("SO 4") ?? 0, qualified ? 2 : 0);
  if (qualified) {
    const lines = text.split("\n");
    const bottomAt = lines.findIndex((line) => line.trim() === "Bottom line:");
    assert.match(lines[bottomAt + 1], /\[SO 4\] has not been confirmed to govern/);
  }
  const listed = (done.authorities ?? []) as Array<{ citationLabel?: string; unconfirmed?: boolean }>;
  assert.equal(listed.find((item) => item.citationLabel === "SO 4")?.unconfirmed, qualified);
  assert.equal(done.answerState === "supported", false, "a qualified or pruned answer is never supported");
  assert.ok(listed.every((item) => ["SO 4", "SO 5"].includes(String(item.citationLabel))));
});

// A1 (review finding (a)): with the selector off the empty pack withholds via no_authority_selected.
// With the selector on, SO 4 is a passive grant of the asked act, so the empty selector is filled from retrieval.
test("LIVE-ANSWER-1: outcome label, fallback reason, degradation reasons and coverage agree", async () => {
  const events = await askLiveAnswer1();
  const done = events.find((item) => item.event === "done")?.data ?? {};
  if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1") {
    assert.equal(done.fallbackCode, "none");
    assert.equal(done.abstained, false);
    assert.deepEqual(
      ((done.authorities ?? []) as Array<{ citationLabel?: string }>).map((item) => item.citationLabel),
      ["SO 4"],
    );
  } else {
    assert.equal(done.fallbackCode, "no_authority_selected");
    assert.equal(done.abstained, true);
    assert.deepEqual(done.authorities ?? [], []);
    const reasons = (done.degradedReasons ?? []) as string[];
    assert.equal(done.degraded, true);
    assert.ok(Array.isArray(done.degradedReasons) && reasons.length > 0, "a degraded answer names why");
    const snapshot = snapshotOf(events);
    const outcome = lineOf(snapshot, "Outcome: ");
    const fallback = lineOf(snapshot, "Fallback reason: ");
    const why = lineOf(snapshot, "Degradation reasons: ");
    if (/Degraded\/fallback/.test(outcome)) assert.notEqual(fallback, "Fallback reason: None", "a fallback label names its fallback reason");
    if (/Degraded/.test(outcome)) {
      assert.notEqual(why, "Degradation reasons: None");
      assert.notEqual(why, "Degradation reasons: Not reported");
    }
    // The answer is withheld and replaced, so it is labelled a fallback and names its reason.
    // The done event sends no fallback reason; the snapshot names it from fallbackCode, as the client does.
    assert.equal(done.fallbackReason, undefined);
    assert.equal(fallback, "Fallback reason: no_authority_selected");
    assert.equal(/Degraded\/fallback/.test(outcome), true);

    const selected = lineOf(snapshot, "Final authorities selected: ").slice("Final authorities selected: ".length);
    const selectedCount = selected === "None" ? 0 : selected.split(", ").length;
    assert.equal(selectedCount, 0);
    const prePrune = Number(lineOf(snapshot, "Selection before redundancy pruning: ").match(/: (\d+)/)?.[1]);
    assert.ok(prePrune >= selectedCount, `pre-pruning count ${prePrune} is at least the ${selectedCount} selected`);
    const coverage = lineOf(snapshot, "Minimum obligation coverage: ");
    const bare = coverage.match(/^Minimum obligation coverage: (\d+\.\d{3})$/);
    if (bare && Number(bare[1]) === 0) assert.equal(selectedCount, 0, "a bare 0.000 coverage cannot describe a selected pack");
  }

  // N2 (review note N2): the served-degraded case, restored on a code-admitted pack.
  const servedEvents = await askLiveAnswer1(true);
  const served = servedEvents.find((item) => item.event === "done")?.data ?? {};
  assert.match(String(served.pruneNote ?? ""), /pruned_lines=2/);
  const servedReasons = (served.degradedReasons ?? []) as string[];
  assert.equal(served.degraded, true);
  assert.ok(Array.isArray(served.degradedReasons) && servedReasons.length > 0, "a degraded answer names why");
  const servedSnapshot = snapshotOf(servedEvents);
  const servedOutcome = lineOf(servedSnapshot, "Outcome: ");
  const servedWhy = lineOf(servedSnapshot, "Degradation reasons: ");
  assert.equal(/Degraded/.test(servedOutcome), true);
  assert.notEqual(servedWhy, "Degradation reasons: None");
  assert.notEqual(servedWhy, "Degradation reasons: Not reported");
  // This answer was served, not replaced, so it is not labelled a fallback.
  assert.equal(served.fallbackReason, null);
  assert.equal(/Degraded\/fallback/.test(servedOutcome), false);
  const servedSelected = lineOf(servedSnapshot, "Final authorities selected: ").slice("Final authorities selected: ".length);
  const servedCount = servedSelected === "None" ? 0 : servedSelected.split(", ").length;
  assert.ok(servedCount >= 1);
  const servedPrePrune = Number(lineOf(servedSnapshot, "Selection before redundancy pruning: ").match(/: (\d+)/)?.[1]);
  assert.ok(servedPrePrune >= servedCount, `pre-pruning count ${servedPrePrune} is at least the ${servedCount} selected`);
  const servedCoverage = lineOf(servedSnapshot, "Minimum obligation coverage: ").match(/^Minimum obligation coverage: (\d+\.\d{3})$/);
  if (servedCoverage && Number(servedCoverage[1]) === 0) assert.equal(servedCount, 0, "a bare 0.000 coverage cannot describe a selected pack");
  const servedListed = (served.authorities ?? []) as Array<{ citationLabel?: string }>;
  assert.ok(servedListed.every((item) => ["SO 4", "SO 5"].includes(String(item.citationLabel))), "A2: within the code-admitted pack");
});

test("the structured hedge places a rule's qualification on the Bottom line and the first citing body claim", () => {
  const text = [
    "Bottom line:", "Rule text one [SO 4].", "", "What this means:", "Rule text two [SO 4].", "Rule text three [SO 4] and [SO 5].",
  ].join("\n");
  const out = applyStructuredHedge(text, assessCitations(text, []), { actLabels: ["SO 4"], forumLabels: ["SO 5"] });
  assert.equal(caveatCounts(out).get("SO 4"), 2);
  assert.match(out.split("\n")[1], new RegExp(`\\[SO 4\\] ${ACT.replace(/\./g, "\\.")}`));
  assert.match(out.split("\n")[4], new RegExp(`\\[SO 4\\] ${ACT.replace(/\./g, "\\.")}`));
  assert.equal(out.split("has not been confirmed to be the body").length - 1, 1);
  const again = applyStructuredHedge(out, assessCitations(out, []), { actLabels: ["SO 4"], forumLabels: ["SO 5"] });
  assert.equal(caveatCounts(again).get("SO 4"), 2, "re-applying does not add a third qualification");
  const uncited = applyStructuredHedge("Bottom line:\nNo rule cited here.", assessCitations("Bottom line:\nNo rule cited here.", []), { actLabels: ["SO 4"] });
  assert.match(uncited, /Qualification:\n\[SO 4\] has not been confirmed/);
});

test("the claim qualifier also places the Bottom line copy and the first body copy", () => {
  const text = ["Bottom line:", "One [SO 4].", "", "What this means:", "Two [SO 4].", "Three [SO 4]."].join("\n");
  assert.equal(caveatCounts(attachClaimQualifications(text, { actLabels: ["SO 4"] })).get("SO 4"), 2);
});

test("degradation reasons are exactly the conditions that make an outcome degraded", () => {
  const cases: Array<Record<string, unknown>> = [
    {}, { partial: ["partial"] }, { partial: ["evidence_gap"] }, { fallbackReason: "empty_draft" },
    { abstained: true, fallbackReason: "no_authority_selected" }, { partial: ["obligation:1:coverage=0"] },
  ];
  for (const state of cases) {
    const outcome = deriveAnswerOutcome(state);
    assert.equal(deriveDegradedReasons(outcome).length > 0, deriveDegraded(outcome), JSON.stringify(state));
  }
  assert.deepEqual(deriveDegradedReasons(deriveAnswerOutcome({ partial: ["partial"] })), ["partial"]);
});

// r2 placement: at most two copies per rule, the Bottom line copy tracked separately from the body copy.
type Hedge = (text: string, labels: { actLabels?: string[]; forumLabels?: string[] }) => string;
const HEDGES: Array<[string, Hedge]> = [
  ["applyStructuredHedge", (text, labels) => applyStructuredHedge(text, assessCitations(text, []), labels)],
  ["attachClaimQualifications", (text, labels) => attachClaimQualifications(text, labels)],
];
const R2_BOTH = [
  "Bottom line:", "No. The rule limits it [SO 4].", "",
  "What this means:", "First body line [SO 4].", "Second body line [SO 4].", "Third body line [SO 4].", "",
  "Risks or constraints:", "Fourth body line [SO 4].", "",
  "Your options:", "Fifth body line [SO 4].",
].join("\n");
const R2_BODY_ONLY = [
  "Bottom line:", "No. Another rule decides it [SO 7].", "",
  "What this means:", "First body line [SO 4].", "Second body line [SO 4].", "Third body line [SO 4].", "",
  "Your options:", "Fourth body line [SO 4].", "Fifth body line [SO 4].",
].join("\n");
const SO4_ACT = `[SO 4] ${ACT}`;

for (const [name, hedge] of HEDGES) {
  test(`r2 ${name}: a rule on five body lines and the Bottom line gets exactly two copies`, () => {
    const out = hedge(R2_BOTH, { actLabels: ["SO 4"] });
    assert.equal(caveatCounts(out).get("SO 4"), 2);
    const lines = out.split("\n");
    assert.ok(lines[1].endsWith(SO4_ACT), "the Bottom line carries a copy");
    assert.ok(lines[4].endsWith(SO4_ACT), "the first body line carries a copy");
    for (const index of [5, 6, 9, 12]) assert.equal(lines[index].includes(SO4_ACT), false, `line ${index}`);
  });

  test(`r2 ${name}: a rule absent from the Bottom line gets exactly one copy`, () => {
    const out = hedge(R2_BODY_ONLY, { actLabels: ["SO 4"] });
    assert.equal(caveatCounts(out).get("SO 4"), 1);
    assert.ok(out.split("\n")[4].endsWith(SO4_ACT));
    assert.equal(out.split("\n")[1].includes(SO4_ACT), false);
  });

  test(`r2 ${name}: the uncited-rule Qualification block matches main`, () => {
    const text = "Bottom line:\nNo rule cited here [SO 9].\n\nWhat this means:\nStill nothing about it [SO 9].";
    // Captured from main 9e26d02c for both functions.
    const main = "Bottom line:\nNo rule cited here [SO 9].\n\nWhat this means:\nStill nothing about it [SO 9].\n\nQualification:\n"
      + "[SO 4] has not been confirmed to govern the specific act asked about.\n"
      + "[SO 5] has not been confirmed to be the body the question is about.";
    const out = hedge(text, { actLabels: ["SO 4"], forumLabels: ["SO 5"] });
    assert.equal(out, main);
    assert.equal(hedge(out, { actLabels: ["SO 4"], forumLabels: ["SO 5"] }), main, "the block is not repeated");
  });

  test(`r2 ${name}: a second hedge pass keeps the counts at two and one`, () => {
    const both = hedge(R2_BOTH, { actLabels: ["SO 4"] });
    const bodyOnly = hedge(R2_BODY_ONLY, { actLabels: ["SO 4"] });
    assert.equal(hedge(both, { actLabels: ["SO 4"] }), both);
    assert.equal(hedge(bodyOnly, { actLabels: ["SO 4"] }), bodyOnly);
    assert.equal(caveatCounts(hedge(both, { actLabels: ["SO 4"] })).get("SO 4"), 2);
    assert.equal(caveatCounts(hedge(bodyOnly, { actLabels: ["SO 4"] })).get("SO 4"), 1);
  });

  test(`r2 ${name}: a copy already on a body line still yields the Bottom line copy`, () => {
    const carried = R2_BOTH.replace("Third body line [SO 4].", `Third body line [SO 4]. ${SO4_ACT}`);
    const out = hedge(carried, { actLabels: ["SO 4"] });
    assert.ok(out.split("\n")[1].endsWith(SO4_ACT), "the Bottom line copy is still placed");
    assert.equal(caveatCounts(out).get("SO 4"), 2, "the carried body copy is not duplicated on the first body line");
    const carriedBottom = R2_BOTH.replace("No. The rule limits it [SO 4].", `No. The rule limits it [SO 4]. ${SO4_ACT}`);
    const outBottom = hedge(carriedBottom, { actLabels: ["SO 4"] });
    assert.ok(outBottom.split("\n")[4].endsWith(SO4_ACT), "a Bottom line copy does not suppress the body copy");
    assert.equal(caveatCounts(outBottom).get("SO 4"), 2);
  });
}
