// Shared mocked answer-route harness. No provider, database or network call is made.
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { AiProviderError } from "../lib/ai/errors";
import type { EditionFacts } from "../lib/edition-facts";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { classifyCiteTarget, parseActorPowerQuestion, type CiteTargetMonitor, type CiteTargetUnit } from "../lib/ai/cite-target";
import { isRegistryId } from "../lib/open-order/withheld-payload";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

export type RunAnswerRoute = typeof import("../lib/open-order/answer-route").runAnswerRoute;
let runAnswerRoute: RunAnswerRoute | undefined;
async function loadAnswerRoute(): Promise<RunAnswerRoute> {
  runAnswerRoute ??= (await import("../lib/open-order/answer-route")).runAnswerRoute;
  return runAnswerRoute;
}

export const QUOTE = "The House may suspend the sitting when the Speaker so decides.";
/** The post-generation check rewrote the answer. */
export const EDITED_STATUS = "g1v28_edited" as const;
/** The default question; the default authority body confers the act it asks about. */
export const DEFAULT_QUESTION = "May the House suspend the sitting?";
/** A question that is not actor-power (2.1), for packs with a served unit in which questionFor finds no grant it can phrase as a who-question. */
export const NEUTRAL_QUESTION = "What does the cited provision provide?";

/**
 * Test-only re-point (C8, R1-R2): a test that sends no question of its own gets one that every served unit
 * confers, so the literal cite-target rule (2.3(4)) does not withhold or trim a pack for an act the test never
 * asked about. The default question is kept when the served units confer it. Otherwise each grant sentence
 * (... may <act>) in a served unit is tried as a who-question, and the first one that every served unit
 * confers, read by the rule own classifier, is used. When a served unit holds no grant sentence that reads as an
 * actor-power question (2.1), no actor-power question can be conferred by every served unit, so a question that
 * is not actor-power is used and the rule does not run. When every served unit holds a grant sentence but none is
 * conferred by all of them, the default is kept and the rule withholds or trims for a stated reason.
 */
export function questionFor(units: readonly CiteTargetUnit[]): string {
  const confers = (question: string) => {
    const act = parseActorPowerQuestion(question);
    return act !== null && units.length > 0 && units.every((unit) => classifyCiteTarget(unit, act).class === "conferring");
  };
  if (units.length === 0 || confers(DEFAULT_QUESTION)) return DEFAULT_QUESTION;
  let unitsWithoutGrant = 0;
  for (const unit of units) {
    let grantSentences = 0;
    for (const sentence of String(unit.sectionContent ?? "").split(/(?<=[.;:])\s+|\n+/)) {
      for (const match of sentence.matchAll(/\bmay\s+(?!not\b)(?:also\s+|only\s+)?([a-z][a-z-]*\b[^.;:]*)/gi)) {
        const question = `Who may ${match[1].trim().replace(/[,\s]+$/, "")}?`;
        if (parseActorPowerQuestion(question) === null) continue;
        grantSentences += 1;
        if (confers(question)) return question;
      }
    }
    if (grantSentences === 0) unitsWithoutGrant += 1;
  }
  return unitsWithoutGrant > 0 ? NEUTRAL_QUESTION : DEFAULT_QUESTION;
}

export const EF_OK: EditionFacts = { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" };

export function authority(
  label: string,
  sectionId = label,
  documentCorpus: "standing_orders" | "speakers_rulings" = "standing_orders",
): ProceduralSearchResult {
  return {
    sectionId, sectionKey: sectionId, citationLabel: label, heading: "Suspension",
    path: ["Debate"], pathText: "Debate",
    documentSlug: documentCorpus === "speakers_rulings" ? "speakers-rulings" : "standing-orders",
    documentTitle: documentCorpus === "speakers_rulings" ? "Speakers' Rulings" : "Standing Orders",
    documentCorpus, sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: QUOTE,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

function plan(kind: "incident" | "procedure") {
  return {
    intent: "admissibility", preferredCorpus: null, searchQueries: ["suspension of the sitting"],
    salientTerms: ["suspension"], notes: "synthetic",
    situation: {
      kind, actor: "member", setting: "Chamber", action: "suspend the sitting", affectedPerson: "",
      proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
      materialFacts: kind === "incident" ? ["an occurrence was recorded"] : [],
      verb: "suspend", object: "sitting",
    },
  };
}

function outage(message: string, statusCode: number): AiProviderError {
  return new AiProviderError({ message, kind: "unknown", statusCode, retryable: false, provider: "gemini" });
}

export type AskInput = {
  draft: string;
  /** The question sent to the route; when absent, one that the served units confer (see questionFor). */
  question?: string;
  incident?: boolean;
  authorities?: ProceduralSearchResult[];
  /** The code-admitted pack the selector returns; the retrieved authorities when absent. */
  selected?: ProceduralSearchResult[];
  facts?: EditionFacts;
  adjudicator?: "throw" | "ok";
  adjudicatorSelects?: string[];
  validator?: "throw" | "ok";
  drafter?: "throw" | "ok";
  /** Claim ids the claim check rejects. */
  reject?: string[];
  /** The Bottom line rebuild call fails with a provider error. */
  recoveryThrow?: boolean;
  /** Text the incident repair call returns; the draft when absent. */
  repair?: string;
  /** Line the Bottom line rebuild call returns; the quote and first label when absent. */
  bottomLine?: string;
  /** Provider calls used in place of the mocks above, such as a provider adapter behind a scripted fetch. */
  providers?: {
    generateJson: <T>(request: AiGenerateJsonRequest) => Promise<T>;
    streamText: (request: AiStreamTextRequest) => Promise<string>;
  };
  /** Clock for the stage retry wait. The wait is passed the caller signal. */
  retryClock?: { now?: () => number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> };
  /** Replaces the post-generation check. Absent uses the real check. */
  applyAnswerCheck?: NonNullable<Parameters<RunAnswerRoute>[1]>["applyAnswerCheck"];
  /** Which terminal event the harness reads. The done event when absent. */
  terminal?: "done" | "error";
  /** Route under test; the module route when absent. */
  route?: RunAnswerRoute;
  /** Passes the condition-data test seam. Absent leaves the route to read the flag. */
  conditionData?: boolean;
  /** Sealed condition data for this request. Absent uses the empty production manifest. */
  conditionSource?: import("../lib/condition-data/loader").ConditionSource;
};

export type AskResult = {
  done: Record<string, unknown>;
  validatorCalls: number;
  /** The raw event stream the browser receives. */
  text: string;
  /** Event names in the order sent. */
  events: string[];
  /** The answer text the route built, before a withheld answer drops it from the browser payload. Server memory only. */
  serverAnswerText: string | null;
  /** The full cite-target monitor at the terminal event. Server memory only. */
  serverCiteTarget: CiteTargetMonitor | null;
  /** The full diagnostics event as the route built it, before a withheld answer reduces it to codes and counts. Server memory only. */
  serverDiagnostics: Record<string, unknown> | null;
  /** The authority count the route reported to the in-memory seam at done. Server memory only. */
  serverAuthoritiesLength: number | null;
};

/** The units the route serves before the cite-target rule: the selector pack, or the adjudicated labels. */
function servedFor(input: AskInput, pack: ProceduralSearchResult[]): ProceduralSearchResult[] {
  if (input.selected) return input.selected;
  if (input.adjudicator === "throw") return pack;
  const labels = new Set(input.adjudicatorSelects ?? [pack[0]?.citationLabel]);
  const adjudicated = pack.filter((item) => labels.has(item.citationLabel));
  return adjudicated.length > 0 ? adjudicated : pack;
}

export async function askRoute(input: AskInput): Promise<AskResult> {
  const pack = input.authorities ?? [authority("SO 1", "s1")];
  let validatorCalls = 0;
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    };
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      if (input.adjudicator === "throw") throw outage("synthetic adjudicator outage", 401);
      const labels = input.adjudicatorSelects ?? [pack[0].citationLabel];
      return ok({
        selected: labels.map((citationLabel) => ({
          citationLabel, role: "governing", exactQuote: QUOTE,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs the sitting",
        })),
        remainingUncertainties: [], explanation: "quoted",
      });
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      return ok(plan(input.incident ? "incident" : "procedure"));
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) {
      if (input.recoveryThrow) throw outage("synthetic rebuild outage", 503);
      return ok({ bottomLine: input.bottomLine ?? `${QUOTE} [${pack[0].citationLabel}]` });
    }
    if (request.systemInstruction.includes("strict evidence-entailment validator")) {
      validatorCalls += 1;
      if (input.validator === "throw") throw outage("synthetic validator outage", 500);
    }
    const rejected = new Set(input.reject ?? []);
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((match) => ({ id: match[1], supported: !rejected.has(match[1]), reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (input.drafter === "throw" && !request.systemInstruction.includes("repair")) {
      throw outage("synthetic draft failure", 500);
    }
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    if (input.repair !== undefined && request.systemInstruction.includes("repair")) return input.repair;
    return input.draft;
  };
  let terminal: { answerText: string | null; citeTarget: CiteTargetMonitor | null; diagnostics: unknown; authoritiesLength: number | null } = {
    answerText: null, citeTarget: null, diagnostics: null, authoritiesLength: null,
  };
  const response = await (input.route ?? await loadAnswerRoute())(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: input.question ?? questionFor(servedFor(input, pack)) }),
    }),
    {
      generateJson: input.providers?.generateJson ?? generateJson,
      streamText: input.providers?.streamText ?? streamText,
      retryClock: input.retryClock,
      applyAnswerCheck: input.applyAnswerCheck,
      conditionData: input.conditionData,
      conditionSource: input.conditionSource,
      observeTerminal: (seen) => { terminal = seen; },
      loadEditionFacts: async () => input.facts ?? EF_OK,
      searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
        query: "suspension", corpus: null, limit: 10, offset: 0, total: pack.length, hasMore: false, results: pack,
      }),
      loadHeadings: async () => [],
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: input.selected ?? pack, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
        minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: pack.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const text = await response.text();
  let done: Record<string, unknown> | undefined;
  const events: string[] = [];
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event) events.push(event);
    if (event === (input.terminal ?? "done") && data.length > 0) done = JSON.parse(data.join("\n")) as Record<string, unknown>;
  }
  assert.ok(done, input.terminal === "error" ? "the route sent an error event" : "the route sent a done event");
  return { done, validatorCalls, text, events, serverAnswerText: terminal.answerText, serverCiteTarget: terminal.citeTarget,
    serverDiagnostics: (terminal.diagnostics ?? null) as Record<string, unknown> | null,
    serverAuthoritiesLength: terminal.authoritiesLength };
}

export function answerDraft(sections: Array<[string, string[]]>, settlement = "supported"): string {
  const lines: string[] = [];
  for (const [heading, body] of sections) lines.push(heading, ...body, "");
  lines.push(`Settlement: ${settlement}`);
  return lines.join("\n");
}

/** Every data payload sent for an event name, in order. */
export function eventPayloads(text: string, name: string): unknown[] {
  const out: unknown[] = [];
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event === name && data.length > 0) out.push(JSON.parse(data.join("\n")));
  }
  return out;
}

const isCount = (value: unknown): boolean => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** A list a withheld row sends: present, empty, and next to its integer count. */
export function assertEmptyWithCount(holder: Record<string, unknown>, key: string, countKey: string, where: string): void {
  assert.deepEqual(holder[key], [], `${where}.${key} is present and empty`);
  assert.equal(isCount(holder[countKey]), true, `${where}.${countKey} is an integer count`);
}

/**
 * Every label list of a withheld or failed row is present and empty with its count: the done lists, the
 * request trace lists, the cite-target lists and the diagnostics lists.
 */
export function assertWithheldLists(result: AskResult): void {
  const done = result.done;
  for (const [key, countKey] of [
    ["recoveredAuthorities", "recoveredAuthorityCount"],
    ["answerEdits", "answerEditCount"],
    ["invalidCitations", "invalidCitationCount"],
    ["recoveryAttempts", "recoveryAttemptCount"],
    ["evidenceGaps", "evidenceGapCount"],
    ["uncertainty", "uncertaintyCount"],
  ]) assertEmptyWithCount(done, key, countKey, "done");
  assert.equal(isCount(done.derivedIdDroppedCount), true, "done.derivedIdDroppedCount is an integer count");
  for (const id of (done.missingRequiredSlots ?? []) as unknown[]) assert.equal(isRegistryId(id), true, `done.missingRequiredSlots: ${String(id)}`);
  const trace = done.trace as Record<string, unknown>;
  assertEmptyWithCount(trace, "officeRejections", "officeRejectionCount", "trace");
  const cite = trace.citeTarget as Record<string, unknown> | undefined;
  if (cite) {
    assertEmptyWithCount(cite, "demoted", "demotedCount", "citeTarget");
    assertEmptyWithCount(cite, "added", "addedCount", "citeTarget");
    const changed = cite.changed as Record<string, unknown> | null;
    if (changed) {
      assertEmptyWithCount(changed, "before", "beforeCount", "citeTarget.changed");
      assertEmptyWithCount(changed, "after", "afterCount", "citeTarget.changed");
      assert.equal(changed.paragraph, null);
    }
    for (const [reason, value] of Object.entries(cite.mon5 as Record<string, unknown>)) {
      assert.deepEqual(value, [], `citeTarget.mon5.${reason} is empty`);
      assert.equal(isCount((cite.mon5Counts as Record<string, unknown>)[reason]), true, `citeTarget.mon5Counts.${reason}`);
    }
  }
  for (const diagnostics of eventPayloads(result.text, "diagnostics") as Array<Record<string, unknown>>) {
    assertEmptyWithCount(diagnostics, "finalAuthoritySelection", "finalAuthoritySelectionCount", "diagnostics");
    assertEmptyWithCount(diagnostics, "selectedSlotMatches", "selectedSlotMatchCount", "diagnostics");
    assertEmptyWithCount(diagnostics, "recoveryAttempts", "recoveryAttemptCount", "diagnostics");
    assertEmptyWithCount(diagnostics, "evidenceGaps", "evidenceGapCount", "diagnostics");
    assert.deepEqual(diagnostics.expandedQueries, [], "diagnostics.expandedQueries is present and empty");
    const summary = diagnostics.selectorSummary as Record<string, unknown> | undefined;
    if (summary) {
      assertEmptyWithCount(summary, "selectedLabels", "selectedCount", "selectorSummary");
      const adjudication = summary.scenarioAdjudication as Record<string, unknown> | undefined;
      if (adjudication) {
        for (const key of ["selected", "rejected", "gaps", "dossier", "retrievedOutsideDossier", "dispositions"]) {
          assert.deepEqual(adjudication[key], [], `scenarioAdjudication.${key} is empty`);
        }
        const recovery = adjudication.recovery as Record<string, unknown> | undefined;
        for (const key of ["candidates", "dispositions", "selected", "rejected"]) {
          if (recovery) assert.deepEqual(recovery[key], [], `scenarioAdjudication.recovery.${key} is empty`);
        }
      }
    }
    for (const key of ["inferredConcepts", "activeConcepts", "blueprintSlots", "requiredSlots", "optionalSlots", "satisfiedSlots", "missingRequiredSlots"]) {
      for (const id of (diagnostics[key] ?? []) as unknown[]) assert.equal(isRegistryId(id), true, `diagnostics.${key}: ${String(id)}`);
    }
    for (const retrieval of (diagnostics.retrievals ?? []) as Array<Record<string, unknown>>) {
      assertEmptyWithCount(retrieval, "topResults", "topResultCount", "retrievals[]");
      assert.equal(retrieval.query, "", "retrievals[].query is empty");
      assert.equal(retrieval.discovery, null, "retrievals[].discovery is null");
      assert.equal(typeof retrieval.discoveryPresent, "boolean", "retrievals[].discoveryPresent is a flag");
    }
  }
}

/**
 * A withheld answer reaches the browser as its lead notices only: no answer text event, no authorities event,
 * and no answer body or cite list. The done authority list is always present and empty; withheldAuthorityCount
 * holds the number of entries the route listed before the answer was withheld.
 */
export function assertWithheldPayload(result: AskResult, notices: readonly string[], authorityCount?: number): void {
  assert.equal(result.done.abstained !== false || result.done.answerState === "not_answered", true, "the answer was withheld");
  assert.equal(result.events.includes("answer_delta"), false, "no answer text event");
  assert.equal(result.events.includes("authorities"), false, "no authorities event");
  assert.equal(result.done.answerText, notices.join("\n\n"), "lead notices only");
  assert.deepEqual(result.done.authorities, [], "authorities in done is present and empty");
  assert.equal(result.done.withheldAuthorityCount, result.serverAuthoritiesLength, "the count is the number the route listed");
  if (authorityCount !== undefined) assert.equal(result.done.withheldAuthorityCount, authorityCount, "the count of listed entries");
  assertWithheldLists(result);
}
