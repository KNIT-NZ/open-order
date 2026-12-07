import assert from "node:assert/strict";
import test from "node:test";
import { clientCheckNote } from "../lib/open-order/client-check-note";
import { FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { withheldDiagnostics } from "../lib/open-order/withheld-payload";
import { answerDraft, askRoute, assertWithheldPayload, authority, eventPayloads, QUOTE } from "./answer-route-harness";
import type { ProceduralSearchResult } from "../lib/procedural-search";

// A withheld answer sends diagnostics as codes and counts only, after the served or withheld decision, and
// names no recovered unit. Served diagnostics are sent as they were built. Synthetic labels; mocks only.
const SO = authority("SO 990", "s990");
const SR = authority("SR 990/1", "r990", "speakers_rulings");
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [SO 990]`]],
]);
const LABELS = ["SO 990", "SR 990/1"];

function noLabel(value: unknown, labels: readonly string[], where: string): void {
  const text = JSON.stringify(value);
  for (const label of labels) assert.equal(text.includes(label), false, `${where}: ${label}`);
}

test("withheld diagnostics: closed codes, counts and flags only", () => {
  const full = {
    effectiveCorpus: "standing_orders",
    selectorSummary: {
      candidateCount: 2, minObligationCoverage: 1, allObligationsComplete: true,
      obligationDetails: [{ coverage: 1, complete: true }], prePruneCount: 0,
      finalAuthoritySource: "semantic_selector", legacySelectedCount: 1,
      selectedLabels: ["SO 990", "SR 990/1"],
      evidenceAdmission: "v39_unique_operative_source", legacyEvidenceAdmission: "Suspension SO 990",
      scenarioAdjudication: { status: "not_invoked", candidateCount: 0, selected: [], rejected: [] },
      forumCodes: ["selector_forum=forum-identity:1", "SO 990"],
    },
    planner: { hasMaterialFacts: true, hasAffectedPerson: false },
    routingReason: "planner_procedure",
    inferredConcepts: ["suspension"], activeConcepts: ["suspension"],
    blueprintSlots: ["slot"], requiredSlots: ["slot"], satisfiedSlots: ["slot"], missingRequiredSlots: [],
    expandedQueries: ["suspend the sitting SO 990"], expandedQueryCount: 1, blueprintSatisfied: true,
    recoveryAttempts: [{ query: "suspend SO 990" }], evidenceGaps: ["SR 990/1"],
    retrievals: [{
      query: "suspend the sitting under SO 990", corpus: "standing_orders", provenance: "user_term", resultCount: 2, matchedRow: true,
      discovery: { conceptId: "suspension", heading: "Suspension of SO 990", query: "" },
      topResults: [{ citationLabel: "SO 990", heading: "Suspension", rank: 1 }, { citationLabel: "SR 990/1", heading: "Ruling", rank: 1 }],
    }],
    finalAuthoritySelection: [{ citationLabel: "SO 990", heading: "Suspension", path: ["Debate"] }],
    selectedSlotMatches: [{ slotKey: "slot", citationLabel: "SR 990/1", heading: "Ruling" }],
  };
  const shown = withheldDiagnostics(full);
  noLabel(shown, [...LABELS, "Suspension", "Ruling", "Debate", "suspend"], "withheld diagnostics");
  assert.deepEqual(shown, {
    effectiveCorpus: "standing_orders",
    selectorSummary: {
      candidateCount: 2, minObligationCoverage: 1, allObligationsComplete: true,
      obligationDetails: [{ coverage: 1, complete: true }], prePruneCount: 0,
      finalAuthoritySource: "semantic_selector", legacySelectedCount: 1, selectedLabels: [], selectedCount: 2,
      evidenceAdmission: "v39_unique_operative_source", legacyEvidenceAdmission: "other",
      scenarioAdjudication: {
        status: "not_invoked", candidateCount: 0, selected: [], rejected: [], gaps: [], dossier: [], retrievedOutsideDossier: [], dispositions: [],
      },
      forumCodes: ["selector_forum=forum-identity:1"],
    },
    planner: { hasMaterialFacts: true, hasAffectedPerson: false },
    routingReason: "planner_procedure",
    expandedQueries: [], expandedQueryCount: 1, blueprintSatisfied: true,
    recoveryAttempts: [], recoveryAttemptCount: 1, evidenceGaps: [], evidenceGapCount: 1,
    retrievals: [{
      query: "", corpus: "standing_orders", provenance: "user_term", discovery: null, discoveryPresent: true,
      resultCount: 2, matchedRow: true, topResultCount: 2, topResults: [],
    }],
    finalAuthoritySelection: [], finalAuthoritySelectionCount: 1,
    selectedSlotMatches: [], selectedSlotMatchCount: 1,
  });
  assert.equal(full.selectorSummary.selectedLabels.length, 2, "the server copy is not changed");
});

test("route: a withheld answer sends codes and counts only in its diagnostics", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO, SR], reject: ["claim-1", "claim-2"] });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  const full = result.serverDiagnostics;
  assert.ok(full, "the route built full diagnostics in memory");
  const summary = full.selectorSummary as { selectedLabels: string[] };
  assert.equal(summary.selectedLabels.includes("SO 990"), true, "the server copy keeps the selected labels");
  const sent = eventPayloads(result.text, "diagnostics");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], withheldDiagnostics(full));
  noLabel(sent[0], LABELS, "diagnostics event");
  assert.deepEqual((sent[0] as { selectorSummary: { selectedLabels: unknown } }).selectorSummary.selectedLabels, [], "the selected labels list is empty");
  // Kept present and as built.
  const shown = sent[0] as { routingReason: unknown; selectorSummary: { evidenceAdmission: unknown; scenarioAdjudication?: { status: unknown } } };
  const built = full as { routingReason: unknown; selectorSummary: { evidenceAdmission: unknown; scenarioAdjudication?: { status: unknown } } };
  assert.ok("routingReason" in shown && "evidenceAdmission" in shown.selectorSummary);
  assert.equal(shown.routingReason, built.routingReason);
  assert.equal(shown.selectorSummary.evidenceAdmission, built.selectorSummary.evidenceAdmission);
  assert.equal(shown.selectorSummary.scenarioAdjudication?.status, built.selectorSummary.scenarioAdjudication?.status);
  assert.equal(result.done.abstained, true);
  assert.equal(result.done.answerState, "not_answered");
  // The removed lists keep their counts.
  const sentSummary = (sent[0] as { selectorSummary: { selectedCount: number } }).selectorSummary;
  assert.equal(sentSummary.selectedCount, summary.selectedLabels.length);
  const builtRetrievals = (full.retrievals ?? []) as Array<{ topResults: unknown[] }>;
  const sentRetrievals = (sent[0] as { retrievals: Array<{ topResultCount: number; topResults: unknown[] }> }).retrievals;
  assert.equal(sentRetrievals.length, builtRetrievals.length);
  sentRetrievals.forEach((item, index) => {
    assert.equal(item.topResultCount, builtRetrievals[index].topResults.length);
    assert.deepEqual(item.topResults, []);
  });
  assert.ok(sentRetrievals.some((item) => item.topResultCount > 0), "a removed list had entries");
  for (const label of LABELS) assert.equal(result.text.includes(label), false, `stream: ${label}`);
});

test("route: diagnostics wait for the decision on a withheld answer", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO, SR], reject: ["claim-1", "claim-2"] });
  assert.deepEqual(result.events.slice(-2), ["diagnostics", "done"]);
  assert.equal(result.events.includes("authorities"), false, "no authorities event");
  assert.equal(result.events.lastIndexOf("stage") < result.events.indexOf("diagnostics"), true);
});

test("route: a served answer sends its diagnostics as built, once the answer is served", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO, SR] });
  assert.equal(result.done.abstained, false);
  const sent = eventPayloads(result.text, "diagnostics");
  assert.equal(sent.length, 1);
  assert.equal(JSON.stringify(sent[0]), JSON.stringify(result.serverDiagnostics));
  assert.equal((sent[0] as { selectorSummary: { selectedLabels: string[] } }).selectorSummary.selectedLabels.includes("SO 990"), true);
  assert.deepEqual(result.events.slice(-4), ["diagnostics", "answer_delta", "authorities", "done"]);
  assert.equal(result.events.lastIndexOf("stage") < result.events.indexOf("diagnostics"), true);
});

test("route: the claim validation note of a withheld answer is closed codes only", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO, SR], reject: ["claim-1", "claim-2"] });
  const note = result.done.claimValidationNote;
  assert.equal(typeof note, "string");
  assert.equal(clientCheckNote([String(note)]), note, "every token is an allowed code");
  noLabel(note, LABELS, "claim validation note");
  assert.equal(String(note).includes(QUOTE), false);
  assert.equal(typeof result.done.fallbackReason, "undefined", "a withheld answer sends no fallback reason");
  assert.equal(result.done.fallbackCode, "bottom_line_lost", "the closed-code fallback code stays");
});

// SO 990 cross-references SO 1040, which sits past the 32-entry dossier cap, so the overlooked judge admits
// and appends it. The claim check is unavailable, so the answer is withheld.
function packPastCap(): ProceduralSearchResult[] {
  return [
    { ...authority("SO 990", "s990"), sectionContent: `${QUOTE} subject to SO 1040.` },
    ...Array.from({ length: 31 }, (_, index) => ({
      ...authority(`SO ${index + 991}`, `s${index + 991}`), sectionContent: "The Clerk keeps the journal.",
    })),
    authority("SO 1040", "s1040"),
  ];
}

test("route: a served answer with an appended unit names it as recovered", async () => {
  const result = await askRoute({
    draft: DRAFT, incident: true, authorities: packPastCap(), adjudicatorSelects: ["SO 990", "SO 1040"],
  });
  assert.equal(result.done.abstained, false);
  assert.deepEqual(result.done.recoveredAuthorities, ["SO 1040"]);
});

test("route: a withheld answer names no recovered unit", async () => {
  const result = await askRoute({
    draft: DRAFT, incident: true, authorities: packPastCap(), adjudicatorSelects: ["SO 990", "SO 1040"], validator: "throw",
  });
  assert.equal(result.done.evidenceRecovery, true, "a unit was appended on the server");
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.deepEqual(result.done.recoveredAuthorities, [], "no recovered label is sent");
  assert.equal(result.done.recoveredAuthorityCount, 1, "its count is");
  assert.equal(result.text.includes("SO 1040"), false);
  assert.equal(result.done.fallbackReason, undefined, "a withheld answer sends no fallback reason");
  assert.equal(result.done.fallbackCode, "validation_unavailable", "the closed-code fallback code stays");
  assert.equal((result.done.operationFailure as { phase?: string }).phase, "claim_validation", "the closed-code failure stays");
});

test("seam: the authority count is reported in server memory only and never reaches the stream", async () => {
  const withheld = await askRoute({ draft: DRAFT, authorities: [SO, SR], validator: "throw" });
  const served = await askRoute({ draft: DRAFT, authorities: [SO, SR] });
  for (const result of [withheld, served]) {
    assert.equal(typeof result.serverAuthoritiesLength, "number");
    const sentCount = result === withheld ? result.done.withheldAuthorityCount : (result.done.authorities as unknown[]).length;
    assert.equal(result.serverAuthoritiesLength, sentCount);
    assert.equal(result.text.includes("authoritiesLength"), false, "no stream field");
  }
  assert.ok((withheld.serverAuthoritiesLength ?? 0) > 0, "the withheld answer listed entries");
  assert.deepEqual(withheld.done.authorities, []);
  assert.equal("withheldAuthorityCount" in served.done, false, "a served answer carries no withheld count");
});
