import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import { withCorpusCommitteeNames } from "../lib/committee-names-context";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { formatAiDebugSnapshot } from "../lib/open-order/format";
import { EMPTY_AI_DIAGNOSTICS } from "../lib/open-order/types";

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
const PRUNED_LABEL = "SO 404";
const LEGACY_LABEL = "SO 77";

type Scenario =
  | "supported"
  | "prune"
  | "semantic_prune"
  | "rewrite"
  | "repair"
  | "answer_edits"
  | "failed_adjudication"
  | "no_bodies"
  | "reconstruction"
  | "fallback"
  | "qualified_act"
  | "wrong_object"
  | "qualified_fallback"
  | "overlooked_soft"
  | "trunc_drop"
  | "codepack_append" | "codepack_append_mixed" | "codepack_append_withheld"
  | "forum_codes"
  | "forum_same"
  | "forum_reject"
  | "forum_generic"
  | "forum_ambiguous"
  | "forum_longer"
  | "forum_subclass"
  | "forum_own"
  | "forum_own_incident"
  | "forum_debate"
  | "forum_debate_incident"
  | "forum_stage"
  | "forum_stage_incident"
  | "forum_motion"
  | "forum_motion_incident"
  | "planner_leak"
  | "planner_leak_incident";

const forumCase: Partial<Record<Scenario, { setting: string; path: string | string[]; kind?: "incident" | "procedure" }>> = {
  forum_same: { setting: "Widget Committee", path: "Widget Committee" },
  forum_reject: { setting: "Gadget Review Committee", path: "Widget Committee" },
  forum_generic: { setting: "select committee", path: "Widget Oversight Committee" },
  forum_longer: { setting: "Tarn Widget Committee", path: "Widget Committee" },
  forum_subclass: { setting: "the Tarn Subcommittee", path: "Widget Oversight Committee" },
  forum_ambiguous: { setting: "Widget Committee", path: "Widget Trade Committee" },
  forum_own: {
    setting: "Widget Oversight Committee",
    path: ["Chapter 2", "Sittings of the House", "Financial procedures", "Functions of the Widget Oversight Committee"],
  },
  forum_own_incident: {
    setting: "Widget Oversight Committee",
    path: ["Chapter 2", "Sittings of the House", "Financial procedures", "Functions of the Widget Oversight Committee"],
    kind: "incident",
  },
  forum_debate: { setting: "the Tarn debate", path: ["Chapter 2", "Sittings of the House", "Marrow debate"] },
  forum_debate_incident: { setting: "the Tarn debate", path: ["Chapter 2", "Sittings of the House", "Marrow debate"], kind: "incident" },
  forum_stage: { setting: "the Tarn stage", path: ["Part 4", "Marrow stage"] },
  forum_stage_incident: { setting: "the Tarn stage", path: ["Part 4", "Marrow stage"], kind: "incident" },
  forum_motion: { setting: "urgency motion", path: ["Chapter 3", "Motion for adjournment"] },
  forum_motion_incident: { setting: "urgency motion", path: ["Chapter 3", "Motion for adjournment"], kind: "incident" },
};

const DEVICE = "Carrying a device is permitted when it does not disrupt the forum.";
const WRONG_OBJECT = "The House may suspend business of a committee when its chair so decides.";

function authority(label: string, sectionId: string, sectionContent = QUOTE, path = ["Debate"]): ProceduralSearchResult {
  return {
    sectionId,
    sectionKey: sectionId,
    citationLabel: label,
    heading: "Suspension",
    path,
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

function plan(kind: "incident" | "procedure", setting = "Chamber", affectedPerson = "") {
  return {
    intent: "admissibility",
    preferredCorpus: null,
    searchQueries: ["suspension of the sitting"],
    salientTerms: ["suspension"],
    notes: "synthetic",
    situation: {
      kind,
      actor: "member",
      setting,
      action: "suspend the sitting",
      affectedPerson,
      proceduralMoment: "debate",
      decisionQuestion: "May the House suspend the sitting?",
      materialFacts: kind === "incident" ? ["an occurrence was recorded"] : [],
      verb: "suspend",
      object: "sitting",
    },
  };
}

function cited(label: string): string {
  return `${QUOTE} [${label}]`;
}

function draftFor(scenario: Scenario): string {
  const bottom = `Bottom line:\n${cited("SO 1")}`;
  const meaning = `What this means:\n${cited("SO 1")}`;
  const settlement = "Settlement: supported";
  if (scenario === "prune") {
    return `${bottom}\n\n${meaning}\nAn uncited aside should leave the draft.\n\n${settlement}`;
  }
  if (scenario === "semantic_prune") {
    return `${bottom}\n\nWhat this means:\n${cited("SO 1")}\nSECOND CLAIM about the sitting remains unsupported. [SO 1]\n\n${settlement}`;
  }
  if (scenario === "rewrite") {
    return `${bottom}\n\nWhat this means:\n${QUOTE}, unlike SO 99. [SO 1]\n\n${settlement}`;
  }
  if (scenario === "answer_edits") {
    return `${bottom}\n\n${meaning}\n\nBest authorities to inspect or cite:\n- [SO 1] Suspension\n- [SO 2] Another rule\n\n${settlement}`;
  }
  if (scenario === "reconstruction" || scenario === "repair") {
    return `${meaning}\n\n${settlement}`;
  }
  if (scenario === "fallback") {
    return `${bottom}\n\n${meaning}\n\nBest authorities to inspect or cite:\n- [SO 99] Not retrieved\n\n${settlement}`;
  }
  if (scenario === "qualified_fallback") {
    return `${bottom.replace("[SO 1]", "[SO 1 (2019)]")}\n\n${meaning}\n\n${settlement}`;
  }
  return scenario === "codepack_append_mixed" ? `${bottom}\n\n${meaning}\n${cited("SO 40")}\n\n${settlement}` : `${bottom}\n\n${meaning}\n\n${settlement}`;
}

function claimsIn(prompt: string): Array<{ id: string; text: string }> {
  return [...prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)].map((match) => ({
    id: match[1],
    text: match[2],
  }));
}

// Test-local record of the sources each adjudicator call was shown (N1 test).
const adjudicatorShown: string[][] = [];

// Edition facts for a test that reads the status line; other tests keep the default loader.
const EDITION_OK = { ok: true as const, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" };

// The uncertainty facets the route recorded at the terminal event (server memory, via the test seam). A withheld
// answer sends them as a count only.
let serverUncertainty: Array<{ class?: string; facet?: string }> = [];

async function ask(
  scenario: Scenario,
  options: { editionOk?: boolean } = {},
): Promise<Array<{ event: string; data: Record<string, unknown> }>> {
  adjudicatorShown.length = 0;
  serverUncertainty = [];
  // trunc_drop is overlooked_soft with a second cross-reference to a unit that is not in the pool.
  const overlookedCase = scenario === "overlooked_soft" || scenario === "trunc_drop"; const appendWithheld = scenario === "codepack_append_withheld"; const appendMixed = scenario === "codepack_append_mixed" || appendWithheld;
  const incident = scenario === "repair" || scenario === "failed_adjudication" || scenario === "no_bodies"
    || scenario === "planner_leak_incident"
    || scenario === "qualified_act" || scenario === "wrong_object" || scenario === "qualified_fallback"
    || scenario === "codepack_append" || scenario === "codepack_append_mixed" || scenario === "codepack_append_withheld"
    || forumCase[scenario]?.kind === "incident";
  const overlookedBody = `${QUOTE} The House may suspend business of a committee when its chair so decides.`;
  const primaryForOverlooked = authority("SO 1", "s1", scenario === "trunc_drop"
    ? `${QUOTE} subject to SO 2. subject to SO 9.`
    : `${QUOTE} subject to SO 2.`);
  // codepack_append: 33 code-pack units, so SO 40 sits past the 32-entry adjudication dossier cap.
  const codePackPastCap = [
    authority("SO 1", "s1", appendMixed ? `${QUOTE} subject to SO 40. subject to SO 41.` : `${QUOTE} subject to SO 40.`),
    ...Array.from({ length: 31 }, (_, index) => authority(`SO ${index + 2}`, `s${index + 2}`, "The Clerk keeps the journal.")),
    authority("SO 40", "s40", QUOTE), ...(appendMixed ? [authority("SO 41", "s41", overlookedBody)] : []),
  ];
  const overlookedSource = authority("SO 2", "s2", overlookedBody);
  const forumPrimary = authority("SO 1", "s1", `${QUOTE} subject to SO 2. subject to SO 3.`, ["Widget Oversight Committee"]);
  const forumMismatch = authority("SO 2", "s2", QUOTE, ["Gadget Review Committee"]);
  const forumShort = authority("SO 3", "s3", QUOTE, ["Widget Committee"]);
  const forumPath = forumCase[scenario];
  const pack = scenario === "codepack_append" || appendMixed ? codePackPastCap : scenario === "no_bodies"
    ? []
    : scenario === "answer_edits"
      ? [authority("SO 1", "s1"), authority("SO 2", "s2")]
      : scenario === "qualified_act" || scenario === "qualified_fallback"
        ? [authority("SO 1", "s1", DEVICE)]
        : scenario === "wrong_object"
          ? [authority("SO 1", "s1", WRONG_OBJECT)]
          : overlookedCase
            ? [primaryForOverlooked, overlookedSource]
            : scenario === "forum_codes"
              ? [forumPrimary, forumMismatch, forumShort]
              : forumPath
                ? [authority("SO 1", "s1", QUOTE, Array.isArray(forumPath.path) ? forumPath.path : [forumPath.path])]
                : [authority("SO 1", "s1")];
  const selectedPack = overlookedCase ? [primaryForOverlooked]
    : scenario === "forum_codes" ? [forumPrimary]
      : pack;
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      try {
        const shown = (JSON.parse(request.prompt) as { sources?: Array<{ citationLabel: string }> }).sources ?? [];
        adjudicatorShown.push(shown.map((source) => source.citationLabel));
      } catch {
        adjudicatorShown.push([]);
      }
      if (scenario === "failed_adjudication") {
        throw new AiProviderError({
          message: "synthetic adjudicator outage",
          kind: "unknown",
          statusCode: 401,
          retryable: false,
          provider: "gemini",
        });
      }
      const value = {
        selected: [{
          citationLabel: overlookedCase
            ? "SO 2"
            : (scenario === "codepack_append" || appendMixed) && adjudicatorShown[adjudicatorShown.length - 1]?.includes("SO 1") === false
              ? "SO 40"
              : "SO 1",
          role: "governing",
          exactQuote: scenario === "qualified_act" || scenario === "qualified_fallback"
            ? DEVICE
            : scenario === "wrong_object" || overlookedCase
              ? WRONG_OBJECT
              : QUOTE,
          actorMatches: true,
          settingMatches: true,
          actionMatches: true,
          stageMatches: true,
          rationale: "governs the sitting",
        }, ...(appendMixed && adjudicatorShown[adjudicatorShown.length - 1]?.includes("SO 41") ? [{ citationLabel: "SO 41", role: "governing", exactQuote: WRONG_OBJECT, actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs a committee" }] : [])].filter((pick) => !appendWithheld || pick.citationLabel !== "SO 40"),
        remainingUncertainties: [],
        explanation: "quoted",
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) {
      const value = { bottomLine: cited("SO 1") };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const planted = {
        searchQueries: ["SO 999ZZ suspension", "99/999"],
        salientTerms: ["Gloriana Ceremonial Rule"],
        notes: "SO 999ZZ; 99/999; Gloriana Ceremonial Rule",
      };
      const value = scenario === "planner_leak"
        ? { ...plan("procedure"), ...planted }
        : scenario === "planner_leak_incident"
          ? { ...plan("incident"), ...planted }
        : scenario === "forum_codes"
        ? plan("procedure", "Widget Oversight Committee", "a delegate")
        : forumPath
          ? plan(forumPath.kind ?? "procedure", forumPath.setting)
          : plan(incident ? "incident" : "procedure");
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    }
    const found = claimsIn(request.prompt);
    const responsive = scenario === "planner_leak_incident" || (scenario === "repair" && !request.prompt.includes("Bottom line:"))
      ? { answersUserQuestion: false, reason: "withheld", unaddressedParts: ["decision"] }
      : { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] };
    const value = {
      claims: found.map((claim) => ({
        id: claim.id,
        supported: !claim.text.includes("SECOND CLAIM"),
        reason: "checked",
      })),
      responsiveness: responsive,
    };
    request.validate?.(value);
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return value as T;
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    const repair = request.systemInstruction.includes("repairing an incomplete");
    const model = repair ? "gemini-repair-model" : "gemini-3.5-flash-lite";
    request.onProviderAttemptStart?.(model);
    request.onProviderAttempt?.({ model, outcome: "ok" });
    if (repair) return draftFor("supported");
    return draftFor(scenario);
  };
  const search = async (): Promise<ProceduralSearchResponse> => ({
    query: "suspension",
    corpus: null,
    limit: 10,
    offset: 0,
    total: pack.length,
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
      ...(options.editionOk ? { loadEditionFacts: async () => EDITION_OK } : {}),
      observeTerminal: (seen) => { serverUncertainty = seen.uncertainty; },
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: selectedPack,
        prePruneLabels: [PRUNED_LABEL],
        selectedLabels: [LEGACY_LABEL],
        prunedRedundant: [],
        minObligationCoverage: 1,
        allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: pack.length,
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
    if (!event || data.length === 0) continue;
    events.push({ event, data: JSON.parse(data.join("\n")) as Record<string, unknown> });
  }
  return events;
}

function doneOf(events: Array<{ event: string; data: Record<string, unknown> }>): Record<string, unknown> {
  const done = events.find((item) => item.event === "done");
  assert.ok(done, "the route sent a done event");
  return done.data;
}

test("a fully checked draft is supported", async () => {
  const events = await ask("supported");
  const done = doneOf(events);
  assert.equal(done.answerState, "supported");
  assert.equal(done.route, "semantic_selector");
  assert.equal(done.abstained, false);
  const diagnostics = events.find((item) => item.event === "diagnostics");
  const selector = diagnostics?.data.selectorSummary as {
    prePruneCount?: number;
    legacySelectedCount?: number;
    prePruneLabels?: unknown;
    legacySelectedLabels?: unknown;
  };
  assert.equal(selector.prePruneCount, 1);
  assert.equal(selector.legacySelectedCount, 1);
  assert.equal(selector.prePruneLabels, undefined);
  assert.equal(selector.legacySelectedLabels, undefined);
  assert.equal(JSON.stringify(events).includes(PRUNED_LABEL), false);
  assert.equal(JSON.stringify(events).includes(LEGACY_LABEL), false);
  assert.equal(done.mixedModels, false);
  const stages = done.stageModels as Array<{ task?: string; model?: string; outcome?: string }>;
  assert.equal(stages.find((item) => item.task === "query.plan")?.model, "gemini-3.5-flash-lite");
  assert.equal(stages.find((item) => item.task === "query.plan")?.outcome, "ok");
  assert.equal(diagnostics?.data.routingReason, "planner_procedure");
  const planner = diagnostics?.data.planner as { hasMaterialFacts?: boolean; hasAffectedPerson?: boolean };
  assert.equal(planner.hasMaterialFacts, false);
  assert.equal(planner.hasAffectedPerson, false);
  assert.equal(JSON.stringify(planner).includes("suspend"), false);
  const listed = done.authorities as Array<{ unconfirmed?: boolean }>;
  assert.ok(listed.length > 0);
  assert.ok(listed.every((item) => typeof item.unconfirmed === "boolean"));
  assert.ok(listed.every((item) => item.unconfirmed === false));
});

test("pruning an uncited line caps the done answer at partial", async () => {
  const done = doneOf(await ask("prune"));
  assert.equal(done.answerState, "partial");
  assert.match(String(done.pruneNote), /pruned_lines=1/);
});

test("pruning an unsupported claim caps the done answer at partial", async () => {
  const done = doneOf(await ask("semantic_prune"));
  assert.equal(done.answerState, "partial");
  assert.match(String(done.claimValidationNote), /pruned_unsupported_claims=1/);
});

test("rewriting an unretrieved mention caps the done answer at partial", async () => {
  const done = doneOf(await ask("rewrite"));
  assert.equal(done.answerState, "partial");
  assert.match(String(done.rewriteNote), /rewritten_mentions=1/);
  assert.ok((done.answerEdits as string[]).includes("removed_mentions=1"));
});

test("an accepted incident repair caps the done answer at partial", async () => {
  const done = doneOf(await ask("repair"));
  assert.equal(done.answerState, "partial");
  assert.equal(done.repairAccepted, true);
  assert.match(String(done.claimValidationNote), /repair=accepted/);
  assert.equal(done.servedModel, "gemini-repair-model");
});

test("dropping an unreferenced authority list entry caps the done answer at partial", async () => {
  const done = doneOf(await ask("answer_edits"));
  assert.equal(done.answerState, "partial");
  assert.deepEqual(done.answerEdits, ["SO 2"]);
});

test("a failed adjudication caps the done answer at partial", async () => {
  const done = doneOf(await ask("failed_adjudication"));
  assert.equal(done.answerState, "partial");
  assert.equal(done.abstained, false);
  assert.ok(Array.isArray(done.partial) && done.partial.includes("evidence_gap"));
  const facets = done.uncertainty as Array<{ facet?: string }>;
  assert.ok(facets.some((item) => item.facet === "adjudication unavailable"));
});

// A1 (review finding (a)): the empty pack no longer reaches adjudication; the withhold path keeps this status and facet.
test("no retrieved source bodies abstain, so the done answer is not supported", async () => {
  const events = await ask("no_bodies");
  const done = doneOf(events);
  assert.equal(done.answerState, "not_answered");
  assert.equal(done.abstained, true);
  assert.equal(done.fallbackCode, "no_authority_selected");
  assert.ok(Array.isArray(done.partial) && done.partial.includes("evidence_gap"));
  const diagnostics = events.find((item) => item.event === "diagnostics");
  const selector = diagnostics?.data.selectorSummary as { scenarioAdjudication?: { status?: string } };
  assert.equal(selector.scenarioAdjudication?.status, "no_retrieved_source_bodies");
});

test("an accepted Bottom-line reconstruction caps the done answer at partial", async () => {
  const done = doneOf(await ask("reconstruction"));
  assert.equal(done.answerState, "partial");
  assert.equal(done.repairAccepted, true);
  assert.match(String(done.claimValidationNote), /bottom_line_recovery=accepted_after_recheck/);
});

test("a lexical act miss is withheld", async () => {
  const events = await ask("qualified_act");
  const done = doneOf(events);
  assert.equal(done.answerState, "not_answered");
  assert.equal(done.abstained, true);
  assert.equal(/has not been confirmed to govern the specific act asked about/.test(String(done.answerText)), false); // Withheld: the quote does not attest the asked act (act miss); previously served as a partial.
  // Withheld: the facets are sent as a count only; the route still recorded the act miss.
  assert.deepEqual(done.uncertainty, []);
  assert.equal(done.uncertaintyCount, serverUncertainty.length);
  assert.ok(serverUncertainty.some((item) => item.class === "retrieval_uncertainty" && item.facet === "act_attestation_unconfirmed"));
  const planner = events.find((item) => item.event === "diagnostics")?.data.planner as {
    hasMaterialFacts?: boolean;
    hasAffectedPerson?: boolean;
  };
  assert.equal(planner.hasMaterialFacts, true);
  assert.equal(planner.hasAffectedPerson, false);
  assert.equal(JSON.stringify(planner).includes("occurrence"), false);
});

test("the same verb with a different object is withheld", async () => {
  const done = doneOf(await ask("wrong_object"));
  assert.equal(done.answerState, "not_answered");
  assert.notEqual(done.answerState, "supported");
  assert.equal(/has not been confirmed to govern the specific act asked about/.test(String(done.answerText)), false); // Withheld: the asked object is absent from the quote; previously served as a partial.
});

// A2 (review finding (a)): a model-judged overlooked unit outside the code pack {SO 1} is never appended.
test("an overlooked soft act miss is not appended outside the code-admitted pack", async () => {
  const events = await ask("overlooked_soft");
  const done = doneOf(events);
  assert.equal((done.recoveredAuthorities as string[] | undefined ?? []).includes("SO 2"), false);
  const listed = events.find((item) => item.event === "authorities")?.data.authorities as Array<{
    citationLabel?: string;
    unconfirmed?: boolean;
  }>;
  const labels = listed.map((item) => item.citationLabel);
  assert.ok(labels.includes("SO 1"));
  assert.ok(labels.every((label) => label === "SO 1"), "listed authorities are a subset of the code pack");
  const doneAuthorities = done.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>;
  assert.ok(doneAuthorities.every((item) => item.citationLabel === "SO 1"), "done authorities are a subset of the code pack");
});

// N1: with code pack {SO 1}, SO 2 is nominated only by the overlooked judge and the A2 filter drops it.
// The answer is downgraded to partial with the existing truncated-chain facet, and the dropped unit is never named.
test("N1: an overlooked-judge nomination dropped by A2 makes the answer partial without naming the dropped unit", async () => {
  const events = await ask("overlooked_soft", { editionOk: true });
  const done = doneOf(events);
  assert.deepEqual(adjudicatorShown, [["SO 2"]], "only the overlooked judge ran, and it was shown SO 2");
  assert.equal(done.answerState, "partial");
  assert.ok((done.partial as string[]).includes("partial"));
  const facets = (done.uncertainty as Array<{ facet?: string }>).map((item) => item.facet);
  assert.ok(facets.includes("cross-reference chain truncated"));
  assert.deepEqual((done.authorities as Array<{ citationLabel?: string }>).map((item) => item.citationLabel), ["SO 1"]);
  const listed = events.find((item) => item.event === "authorities")?.data.authorities as Array<{ citationLabel?: string }>;
  assert.deepEqual(listed.map((item) => item.citationLabel), ["SO 1"]);
  assert.deepEqual(done.recoveredAuthorities ?? [], []);
  assert.equal(String(done.answerText).includes("SO 2"), false, "the dropped unit is not named in the answer");
  const statusLine = done.statusLine as { text: string; status: string };
  assert.equal(statusLine.status, "partial");
  assert.match(statusLine.text, /Status: partial$/);
  assert.equal(statusLine.text.includes("SO 2"), false, "the dropped unit is not named in the status line");
  assert.equal(JSON.stringify(done.uncertainty).includes("SO 2"), false, "the dropped unit is not named in the facets");
});

// N1: SO 40 is in the code pack but past the 32-entry dossier cap, so it carries no disposition and no rejection key.
// SO 1 cross-references it, the overlooked judge admits it, and A2 appends it. It is code-admitted, so there is no downgrade.
test("N1: an overlooked-judge nomination inside the code pack is appended without a downgrade", async () => {
  const events = await ask("codepack_append");
  const done = doneOf(events);
  assert.equal(adjudicatorShown.length, 2, "the adjudicator ran on the dossier, then the overlooked judge ran");
  assert.equal(adjudicatorShown[0].length, 32, "the first call was shown the capped 32-entry dossier");
  assert.equal(adjudicatorShown[0].includes("SO 40"), false, "SO 40 is past the dossier cap");
  assert.deepEqual(adjudicatorShown[1], ["SO 40"], "the overlooked judge was shown SO 40 only");
  assert.deepEqual(done.recoveredAuthorities, ["SO 40"]);
  const facets = (done.uncertainty as Array<{ facet?: string }>).map((item) => item.facet);
  assert.equal(facets.includes("cross-reference chain truncated"), false);
  assert.equal((done.partial as string[]).includes("partial"), false);
  assert.equal(done.answerState, "supported");
});

// N1: a truncated chain (SO 9 is not in the pool) and an A2 drop of SO 2 both call for the truncated-chain facet.
// The facet and the partial reason are each recorded once.
test("N1: a truncated chain and an A2 drop record the truncated-chain facet once", async () => {
  const events = await ask("trunc_drop", { editionOk: true });
  const done = doneOf(events);
  assert.deepEqual(adjudicatorShown, [["SO 2"]], "only the overlooked judge ran, and it was shown SO 2");
  assert.equal(done.answerState, "partial");
  const facets = (done.uncertainty as Array<{ facet?: string }>).map((item) => item.facet);
  assert.equal(facets.filter((facet) => facet === "cross-reference chain truncated").length, 1);
  assert.equal((done.partial as string[]).filter((reason) => reason === "partial").length, 1);
  assert.deepEqual(done.recoveredAuthorities ?? [], []);
  assert.equal(String(done.answerText).includes("SO 2"), false, "the dropped unit is not named in the answer");
  const statusLine = done.statusLine as { text: string; status: string };
  assert.equal(statusLine.text.includes("SO 2"), false, "the dropped unit is not named in the status line");
  assert.equal(JSON.stringify(done.uncertainty).includes("SO 2"), false, "the dropped unit is not named in the facets");
});

test("a qualified source is not listed as an authority when the answer is withheld", async () => {
  const done = doneOf(await ask("qualified_fallback"));
  assert.equal(done.answerState, "not_answered");
  assert.equal(done.fallbackCode, "no_authority_selected");
  assert.equal(/has not been confirmed to govern the specific act asked about/.test(String(done.answerText)), false); // Withheld: an unattested act leaves no served text and no listed source; previously listed as possibly relevant.
  assert.equal(String(done.answerText).includes("Best authorities to inspect or cite:\n- [SO 1]"), false);
  assert.deepEqual(done.authorities, []);
  // Withheld: the facets are sent as a count only; the route still recorded the act miss.
  assert.deepEqual(done.uncertainty, []);
  assert.equal(done.uncertaintyCount, serverUncertainty.length);
  assert.ok(serverUncertainty.some((item) => item.facet === "act_attestation_unconfirmed"));
});

const FORUM_CODE = /^(?:selector_forum|overlooked_forum)=forum-(?:identity|ambiguous):\d+$|^selector_forum_withheld=forum-identity:\d+$/;

test("forum codes are counts and planner diagnostics are booleans", async () => {
  const events = await withCorpusCommitteeNames([
    "Widget Oversight Committee",
    "Gadget Review Committee",
    "Widget Trade Committee",
    "Widget Review Committee",
  ], () => ask("forum_codes"));
  const diagnostics = events.find((item) => item.event === "diagnostics");
  const selector = diagnostics?.data.selectorSummary as { forumCodes?: string[] };
  const codes = selector.forumCodes ?? [];
  assert.ok(codes.some((code) => code.startsWith("selector_forum=forum-identity:") && !code.endsWith(":0")));
  assert.ok(codes.some((code) => code.startsWith("selector_forum=forum-ambiguous:") && !code.endsWith(":0")));
  assert.ok(codes.some((code) => code.startsWith("overlooked_forum=forum-identity:") && !code.endsWith(":0")));
  assert.ok(codes.some((code) => code.startsWith("overlooked_forum=forum-ambiguous:") && !code.endsWith(":0")));
  const joined = codes.join(";");
  assert.ok(codes.every((code) => FORUM_CODE.test(code)));
  assert.equal(/\s/.test(joined), false);
  assert.equal(joined.includes("Widget"), false);
  assert.equal(joined.includes("Gadget"), false);
  assert.equal(joined.includes("SO"), false);
  const planner = diagnostics?.data.planner as { hasMaterialFacts?: unknown; hasAffectedPerson?: unknown };
  assert.equal(planner.hasMaterialFacts, false);
  assert.equal(planner.hasAffectedPerson, true);
  assert.equal(Object.keys(planner).length, 2);
  assert.equal(JSON.stringify(planner).includes("delegate"), false);
  const adjudication = (diagnostics?.data.selectorSummary as { scenarioAdjudication?: unknown }).scenarioAdjudication;
  assert.ok(adjudication);
});

test("an ambiguous committee parse is never a supported answer", async () => {
  const events = await withCorpusCommitteeNames([
    "Widget Trade Committee",
    "Widget Review Committee",
  ], () => ask("forum_ambiguous"));
  const done = doneOf(events);
  assert.equal(done.answerState, "partial");
  assert.notEqual(done.answerState, "supported");
  assert.match(String(done.answerText), /\[SO 1\] has not been confirmed to be the body the question is about/);
  const listed = done.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>;
  assert.equal(listed.find((item) => item.citationLabel === "SO 1")?.unconfirmed, true);
  const panel = events.find((item) => item.event === "authorities")?.data.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>;
  assert.equal(panel.find((item) => item.citationLabel === "SO 1")?.unconfirmed, true);
  const facets = done.uncertainty as Array<{ class?: string; facet?: string }>;
  assert.ok(facets.some((item) => item.class === "retrieval_uncertainty" && item.facet === "forum_identity_unconfirmed"));
  const codes = ((events.find((item) => item.event === "diagnostics")?.data.selectorSummary as { forumCodes?: string[] }).forumCodes) ?? [];
  assert.ok(codes.some((code) => code === "selector_forum=forum-ambiguous:1"));
  assert.ok(codes.every((code) => FORUM_CODE.test(code)));
  assert.equal(codes.join(";").includes("Widget"), false);
});

test("the selector route applies all four forum outcomes", async () => {
  const same = doneOf(await withCorpusCommitteeNames(["Widget Committee"], () => ask("forum_same")));
  assert.equal(same.answerState, "supported");
  assert.equal(same.route, "semantic_selector");
  const sameAuthorities = same.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>;
  assert.equal(sameAuthorities.find((item) => item.citationLabel === "SO 1")?.unconfirmed, false);

  const generic = doneOf(await withCorpusCommitteeNames(["Widget Oversight Committee"], () => ask("forum_generic")));
  assert.equal(generic.answerState, "partial");
  assert.equal((generic.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>).find((item) => item.citationLabel === "SO 1")?.unconfirmed, true);

  const rejectedEvents = await withCorpusCommitteeNames(
    ["Widget Committee", "Gadget Review Committee"],
    () => ask("forum_reject"),
  );
  const rejected = doneOf(rejectedEvents);
  assert.equal(rejected.answerState, "not_answered");
  assert.notEqual(rejected.answerState, "supported");
  assert.deepEqual(rejected.authorities, []);
  const rejectedCodes = ((rejectedEvents.find((item) => item.event === "diagnostics")?.data.selectorSummary as { forumCodes?: string[] }).forumCodes) ?? [];
  assert.ok(rejectedCodes.includes("selector_forum_withheld=forum-identity:1"));

  const longer = doneOf(await withCorpusCommitteeNames(["Widget Committee"], () => ask("forum_longer")));
  assert.equal(longer.answerState, "partial");
  assert.notEqual(longer.answerState, "supported");
  assert.match(String(longer.answerText), /has not been confirmed to be the body the question is about/);
  assert.equal((longer.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>).find((item) => item.citationLabel === "SO 1")?.unconfirmed, true);

  const subclass = doneOf(await withCorpusCommitteeNames(["Widget Oversight Committee"], () => ask("forum_subclass")));
  assert.equal(subclass.answerState, "partial");
  assert.notEqual(subclass.answerState, "supported");
  assert.equal((subclass.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>).find((item) => item.citationLabel === "SO 1")?.unconfirmed, true);
});

test("a body's own multi-segment path is admitted, and a different proceeding is qualified", async () => {
  const names = ["Widget Oversight Committee", "Gadget Review Committee"];
  for (const scenario of ["forum_own", "forum_own_incident"] as const) {
    const done = doneOf(await withCorpusCommitteeNames(names, () => ask(scenario)));
    assert.equal(done.answerState, "supported", scenario);
    assert.equal(done.route, scenario.endsWith("incident") ? "incident_adjudication" : "semantic_selector", scenario);
    const listed = done.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>;
    assert.equal(listed.find((item) => item.citationLabel === "SO 1")?.unconfirmed, false, scenario);
  }
  for (const scenario of [
    "forum_debate", "forum_debate_incident",
    "forum_stage", "forum_stage_incident",
    "forum_motion", "forum_motion_incident",
  ] as const) {
    const done = doneOf(await ask(scenario));
    assert.equal(done.answerState, "partial", scenario);
    assert.notEqual(done.answerState, "supported", scenario);
    assert.equal((done.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>).find((item) => item.citationLabel === "SO 1")?.unconfirmed, true, scenario);
  }
});

test("withholding paths leave unconfirmed sources out of the authority list", async () => {
  const cited = `Bottom line:\n${QUOTE} [SO 1]\n\nWhat this means:\n${QUOTE} [SO 1]\n\nSettlement: supported`;
  const sites = [
    { code: "no_authority_selected", draft: cited, kind: "procedure" as const, removed: true },
    { code: "empty_draft", draft: " ", kind: "procedure" as const },
    { code: "invalid_citations", draft: `Bottom line:\n${QUOTE} [SO 1 (2019)].\n\nWhat this means:\n${QUOTE} [SO 1]\n\nSettlement: supported`, kind: "procedure" as const },
    { code: "no_grounded_claims", draft: "A note outside the answer sections. [SO 1]", kind: "procedure" as const },
    { code: "not_responsive", draft: cited, kind: "incident" as const, responsive: false },
    { code: "bottom_line_lost", draft: cited, kind: "procedure" as const, support: false },
    { code: "drafting_unavailable", draft: cited, kind: "procedure" as const, throwDraft: true },
    { code: "prune_emptied_draft", draft: "What this means:\nAn uncited line only.", kind: "procedure" as const },
    {
      code: "prune_emptied_draft",
      draft: "Bottom line:\nThe House may sit [SO 1 and SO 99].\n\nWhat this means:\nThe House may sit [SO 1, SO 99].",
      kind: "procedure" as const,
    },
    {
      code: "prune_emptied_draft",
      draft: "Bottom line:\nThe House may sit [SO 1; SR 2/9].",
      kind: "incident" as const,
    },
  ];
  for (const site of sites) {
    const removed = "removed" in site && site.removed === true;
    const events = await withCorpusCommitteeNames(removed
      ? ["Widget Oversight Committee", "Gadget Review Committee"]
      : ["Widget Trade Committee", "Widget Review Committee"], async () => {
      const source = authority("SO 1", "s1", QUOTE, [removed ? "Widget Oversight Committee" : "Widget Trade Committee"]);
      const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
        request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
        if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
          const value = {
            selected: [{
              citationLabel: "SO 1", role: "governing", exactQuote: QUOTE,
              actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "synthetic",
            }],
            remainingUncertainties: [], explanation: "quoted",
          };
          request.validate?.(value);
          request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
          return value as T;
        }
        if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
          const value = plan(site.kind, removed ? "Gadget Review Committee" : "Widget Committee");
          request.validate?.(value);
          request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
          return value as T;
        }
        const found = claimsIn(request.prompt);
        const value = {
          claims: found.map((claim) => ({ id: claim.id, supported: site.support !== false, reason: "checked" })),
          responsiveness: site.responsive === false
            ? { answersUserQuestion: false, reason: "withheld", unaddressedParts: ["decision"] }
            : { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
        };
        request.validate?.(value);
        request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
        return value as T;
      };
      const streamText = async (request: AiStreamTextRequest): Promise<string> => {
        request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
        if (site.throwDraft && !request.systemInstruction.includes("repair")) {
          throw new AiProviderError({
            message: "synthetic draft failure", kind: "unknown", statusCode: 500, retryable: false, provider: "gemini",
          });
        }
        request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
        if (request.systemInstruction.includes("repair")) return " ";
        return site.draft;
      };
      const response = await (await loadAnswerRoute())(
        new NextRequest("http://localhost/api/ai/answer", {
          method: "POST",
          body: JSON.stringify({ question: "May the House suspend the sitting?" }),
        }),
        {
          generateJson, streamText,
          searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
            query: "suspension", corpus: null, limit: 10, offset: 0, total: 1, hasMore: false,
            results: [source],
          }),
          loadHeadings: async () => [],
          selectV517ProductionAuthorities: async () => ({
            finalAuthorities: [source],
            prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
            minObligationCoverage: 1, allObligationsComplete: true,
            obligationDetails: [{ coverage: 1, complete: true }],
            candidateCount: 1,
            evidenceAdmission: "synthetic", rejectedAuthorities: [],
          }),
        },
      );
      const text = await response.text();
      const parsed: Array<{ event: string; data: Record<string, unknown> }> = [];
      for (const block of text.split("\n\n")) {
        let event = "";
        const data: string[] = [];
        for (const line of block.split("\n")) {
          if (line.startsWith("event: ")) event = line.slice(7).trim();
          else if (line.startsWith("data: ")) data.push(line.slice(6));
        }
        if (event && data.length > 0) parsed.push({ event, data: JSON.parse(data.join("\n")) as Record<string, unknown> });
      }
      return parsed;
    });
    const done = doneOf(events);
    assert.equal(done.fallbackCode, site.code, `${site.kind} ${site.code}`);
    const doneAuthorities = done.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>;
    const panel = (events.find((item) => item.event === "authorities")?.data.authorities ?? []) as Array<{
      citationLabel?: string;
      unconfirmed?: boolean;
    }>;
    for (const list of [doneAuthorities, panel]) {
      assert.equal(list.some((item) => item.citationLabel === "SO 1"), false, site.code);
      assert.ok(list.every((item) => item.unconfirmed === false), site.code);
    }
  }
});

test("every client authority list is filtered before the flag is set", () => {
  const source = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  assert.equal(source.includes("withUnconfirmed("), false);
  assert.ok((source.match(/listedAuthorities\(/g) ?? []).length >= 10);
});

test("an unretrieved best-authorities bullet is removed and does not withhold the grounded lines", async () => {
  const done = doneOf(await ask("fallback"));
  assert.equal(done.answerState, "partial");
  assert.equal(done.fallbackCode, "none");
  assert.equal(String(done.answerText).includes("SO 99"), false);
  assert.equal(String(done.answerText).includes("Not retrieved"), false);
  assert.match(String(done.answerText), /\[SO 1\]/);
});

test("planner text does not appear in any streamed event or the debug snapshot", async () => {
  const markers = ["SO 999ZZ", "99/999", "Gloriana Ceremonial Rule"];
  for (const scenario of ["planner_leak", "planner_leak_incident"] as const) {
    const events = await ask(scenario);
    const blob = JSON.stringify(events);
    for (const marker of markers) assert.equal(blob.includes(marker), false, `${scenario} ${marker}`);
    assert.equal(events.some((item) => item.event === "plan"), false, scenario);
    const done = events.find((item) => item.event === "done");
    assert.equal(Object.prototype.hasOwnProperty.call(done?.data ?? {}, "plan"), false, scenario);
    if (scenario === "planner_leak_incident") assert.equal(done?.data.fallbackCode, "not_responsive");
    const diagnostics = events.find((item) => item.event === "diagnostics")?.data ?? {};
    const snapshot = formatAiDebugSnapshot({
      ...EMPTY_AI_DIAGNOSTICS,
      ...(diagnostics as object),
      retrievals: (diagnostics as { retrievals?: never[] }).retrievals ?? [],
    });
    for (const marker of markers) assert.equal(snapshot.includes(marker), false, `${scenario} snapshot ${marker}`);
  }
});


// An attested unit appended on the overlooked path is not labelled unconfirmed when another unit
// reviewed with it is withheld for an unattested act. The withheld unit is never named.
test("an attested overlooked unit is not labelled unconfirmed beside a withheld one", async () => {
  const events = await ask("codepack_append_mixed");
  const done = doneOf(events);
  assert.deepEqual(adjudicatorShown[1], ["SO 40", "SO 41"], "the overlooked judge was shown both units");
  assert.deepEqual(done.recoveredAuthorities, ["SO 40"]);
  assert.equal(done.answerState, "partial");
  const listed = done.authorities as Array<{ citationLabel?: string; unconfirmed?: boolean }>;
  assert.equal(listed.find((item) => item.citationLabel === "SO 40")?.unconfirmed, false);
  assert.equal(listed.some((item) => item.citationLabel === "SO 41"), false);
  assert.match(String(done.answerText), /\[SO 40\]/);
  assert.equal(String(done.answerText).includes("has not been confirmed"), false);
  assert.equal(String(done.answerText).includes("SO 41"), false);
  assert.equal(JSON.stringify(done.uncertainty).includes("SO 41"), false);
});

// A unit withheld on the overlooked path caps the answer to partial even when nothing is appended there.
// The withheld unit is never named or listed.
test("an overlooked-only withhold caps the answer to partial without naming the withheld unit", async () => {
  const events = await ask("codepack_append_withheld");
  const done = doneOf(events);
  assert.deepEqual(adjudicatorShown[1], ["SO 40", "SO 41"], "the overlooked judge was shown both units");
  assert.deepEqual(done.recoveredAuthorities ?? [], []);
  assert.equal(done.answerState, "partial");
  const facets = (done.uncertainty as Array<{ facet?: string }>).map((item) => item.facet);
  assert.ok(facets.includes("act_attestation_unconfirmed"));
  const listed = done.authorities as Array<{ citationLabel?: string }>;
  assert.equal(listed.some((item) => item.citationLabel === "SO 41"), false);
  assert.equal(String(done.answerText).includes("SO 41"), false);
  assert.equal(String(done.answerText).includes("has not been confirmed"), false);
});
