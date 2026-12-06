// The payloads behind the debug copy and the trace panel carry no unit label for a withheld answer: every
// event the server sends is scanned, then folded into the client diagnostics the way the hook does, then
// formatted as the debug snapshot. Synthetic labels; mocks only.
import assert from "node:assert/strict";
import test from "node:test";
import { buildCanonicalCitationHref, formatAiDebugSnapshot } from "../lib/open-order/format";
import { EMPTY_AI_DIAGNOSTICS, type AiAuthority, type AiDiagnostics, type AiDiagnosticsPayload, type AiPipelineTrace } from "../lib/open-order/types";
import { answerDraft, askRoute, authority, eventPayloads, QUOTE, type AskInput } from "./answer-route-harness";
import type { ProceduralSearchResult } from "../lib/procedural-search";

const SO = authority("SO 990", "s990");
const SR = authority("SR 990/1", "r990", "speakers_rulings");
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [SR 990/1]`]],
]);
const PAST_CAP: ProceduralSearchResult[] = [
  { ...authority("SO 990", "s990"), sectionContent: `${QUOTE} subject to SO 1040.` },
  ...Array.from({ length: 31 }, (_, index) => ({ ...authority(`SO ${index + 991}`, `s${index + 991}`), sectionContent: "The Clerk keeps the journal." })),
  authority("SO 1040", "s1040"),
];
const labelsOf = (pack: readonly ProceduralSearchResult[]) => pack.flatMap((item) => [item.citationLabel, item.sectionId]);

const CASES: Array<{ name: string; input: AskInput; labels: string[] }> = [
  { name: "rejected draft", input: { draft: DRAFT, authorities: [SO, SR], reject: ["claim-1", "claim-2"] }, labels: labelsOf([SO, SR]) },
  { name: "claim check unavailable", input: { draft: DRAFT, authorities: [SO, SR], validator: "throw" }, labels: labelsOf([SO, SR]) },
  { name: "drafting failure", input: { draft: DRAFT, authorities: [SO, SR], drafter: "throw" }, labels: labelsOf([SO, SR]) },
  {
    name: "adjudication and claim check outage", input: { draft: DRAFT, authorities: [SO, SR], incident: true, adjudicator: "throw", validator: "throw" },
    labels: labelsOf([SO, SR]),
  },
  {
    name: "recovered unit then withheld", input: { draft: DRAFT, incident: true, authorities: PAST_CAP, adjudicatorSelects: ["SO 990", "SO 1040"], validator: "throw" },
    labels: ["SO 990", "SO 1040", "s990", "s1040"],
  },
];

/** The client diagnostics the hook builds from the stream (useOpenOrderAssistant.ts, diagnostics, authorities and done events). */
function clientDiagnostics(text: string): AiDiagnostics {
  const diagnostics = (eventPayloads(text, "diagnostics")[0] ?? {}) as Partial<AiDiagnosticsPayload> & Record<string, unknown>;
  const done = eventPayloads(text, "done")[0] as Record<string, unknown>;
  const authorities = ((done.authorities ?? []) as AiAuthority[]).map((item) => ({
    ...item,
    canonicalHref: buildCanonicalCitationHref(item.citationLabel, item.documentCorpus, item.sectionKey),
  }));
  return {
    ...EMPTY_AI_DIAGNOSTICS,
    effectiveCorpus: (diagnostics.effectiveCorpus as string | null | undefined) ?? null,
    inferredConcepts: diagnostics.inferredConcepts ?? [],
    expandedQueries: diagnostics.expandedQueries ?? [],
    blueprintSlots: diagnostics.blueprintSlots ?? [],
    requiredSlots: diagnostics.requiredSlots ?? [],
    optionalSlots: diagnostics.optionalSlots ?? [],
    satisfiedSlots: diagnostics.satisfiedSlots ?? [],
    missingRequiredSlots: diagnostics.missingRequiredSlots ?? [],
    selectedSlotMatches: diagnostics.selectedSlotMatches ?? [],
    retrievals: diagnostics.retrievals ?? [],
    finalAuthoritySelection: diagnostics.finalAuthoritySelection ?? [],
    selectorSummary: diagnostics.selectorSummary ?? null,
    authorities,
    answerText: String(done.answerText ?? ""),
    pipelineTrace: (done.trace ?? null) as AiPipelineTrace | null,
    terminalValidation: {
      degraded: done.degraded === true,
      fallbackReason: (done.fallbackReason ?? null) as string | null,
      rewriteNote: (done.rewriteNote ?? null) as string | null,
      pruneNote: (done.pruneNote ?? null) as string | null,
      claimValidationNote: (done.claimValidationNote ?? null) as string | null,
      invalidCitations: (done.invalidCitations ?? []) as string[],
    },
  };
}

for (const item of CASES) {
  test(`withheld ${item.name}: no event, debug copy or trace payload carries a unit label`, async () => {
    const result = await askRoute(item.input);
    assert.equal(result.done.abstained !== false || result.done.answerState === "not_answered", true, "withheld");
    assert.ok(result.serverDiagnostics, "the server built full diagnostics");
    assert.equal(JSON.stringify(result.serverDiagnostics).includes(item.labels[0]), true, "the server copy still names the units");
    for (const label of item.labels) assert.equal(result.text.includes(label), false, `stream: ${label}`);
    const diagnostics = clientDiagnostics(result.text);
    const snapshot = formatAiDebugSnapshot(diagnostics);
    for (const label of item.labels) {
      assert.equal(snapshot.includes(label), false, `debug copy: ${label}`);
      assert.equal(JSON.stringify(diagnostics.pipelineTrace).includes(label), false, `trace: ${label}`);
    }
  });
}
