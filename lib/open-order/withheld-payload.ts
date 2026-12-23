import type { CiteTargetMonitor } from "@/lib/ai/cite-target";
import { OUTAGE_DRAFT_MARKER, splitLeadNotices } from "@/lib/open-order/status-line";
import { clientCheckNote } from "@/lib/open-order/client-check-note";
import { CONCEPT_REGISTRY } from "@/lib/concept-registry";

/**
 * Fail-closed answer gate, the same test the answer card uses: an answer is served only when the
 * route did not abstain and gave an answer. Everything else is withheld.
 */
export function isServedAnswer(outcome: { abstained: unknown; answerState: unknown }): boolean {
  return outcome.abstained === false && outcome.answerState !== "not_answered";
}

/**
 * The answer text a withheld answer sends: its lead notices only, with no answer body and no cite list.
 * The unchecked-draft marker is dropped, because no draft is shown on a withheld card.
 */
export function withheldAnswerText(answerText: string): string {
  return splitLeadNotices(answerText)
    .notices.filter((notice) => notice !== OUTAGE_DRAFT_MARKER)
    .join("\n\n");
}

/** Label counts as sent to the browser: the server map, or its entries in order once a label is nulled. */
export type BrowserLabelCounts = Record<string, number> | Array<[string | null, number]>;

/**
 * The cite-target monitor as sent to the browser. On a served answer, labels of units that were not served are
 * null; on a withheld or failed answer, every label list is empty and its count goes with it.
 */
export type BrowserCiteTargetMonitor = Omit<CiteTargetMonitor, "demoted" | "changed" | "added" | "mon5"> & {
  demoted: BrowserLabelCounts;
  changed: {
    before: Array<string | null>;
    after: Array<string | null>;
    paragraph: string | null;
    /** Withheld or failed answer only: the number of entries the empty list replaces. */
    beforeCount?: number;
    afterCount?: number;
  } | null;
  added: Array<string | null>;
  mon5: Partial<Record<keyof CiteTargetMonitor["mon5"], BrowserLabelCounts>>;
  /** Withheld or failed answer only: the number of entries each empty list replaces. */
  demotedCount?: number;
  addedCount?: number;
  mon5Counts?: Partial<Record<keyof CiteTargetMonitor["mon5"], number>>;
};

/**
 * The cite-target monitor as sent to the browser. Unit labels are kept only for units that were served; the
 * label of a trimmed unit is replaced by null in place, so every entry keeps its count and order. A
 * label-keyed count map with a nulled label is sent as its entries, in order. On a withheld or failed answer
 * no unit was served: every label list is empty and its own count says how many entries it had. Codes and
 * counts stay. The server monitor is not changed.
 */
export function browserCiteTargetMonitor(monitor: CiteTargetMonitor, served: boolean): BrowserCiteTargetMonitor {
  if (!served) {
    const mon5: BrowserCiteTargetMonitor["mon5"] = {};
    const mon5Counts: NonNullable<BrowserCiteTargetMonitor["mon5Counts"]> = {};
    for (const [reason, map] of Object.entries(monitor.mon5) as Array<[keyof CiteTargetMonitor["mon5"], Record<string, number>]>) {
      mon5[reason] = [];
      mon5Counts[reason] = Object.keys(map).length;
    }
    return structuredClone({
      ...monitor,
      demoted: [],
      changed: monitor.changed
        ? { before: [], after: [], paragraph: null, beforeCount: monitor.changed.before.length, afterCount: monitor.changed.after.length }
        : null,
      added: [],
      mon5,
      demotedCount: Object.keys(monitor.demoted).length,
      addedCount: monitor.added.length,
      mon5Counts,
    });
  }
  const shown = new Set(served ? [...(monitor.changed?.after ?? []), ...monitor.added] : []);
  const label = (value: string) => (shown.has(value) ? value : null);
  const counts = (map: Record<string, number>): BrowserLabelCounts => {
    const entries = Object.entries(map);
    return entries.every(([key]) => shown.has(key)) ? { ...map } : entries.map(([key, value]): [string | null, number] => [label(key), value]);
  };
  const mon5: BrowserCiteTargetMonitor["mon5"] = {};
  for (const [reason, map] of Object.entries(monitor.mon5) as Array<[keyof CiteTargetMonitor["mon5"], Record<string, number>]>) {
    mon5[reason] = counts(map);
  }
  const paragraph = monitor.changed?.paragraph ?? null;
  return structuredClone({
    ...monitor,
    demoted: counts(monitor.demoted),
    changed: monitor.changed
      ? {
        before: monitor.changed.before.map(label),
        after: monitor.changed.after.map(label),
        paragraph: served && paragraph !== null ? label(paragraph) : null,
      }
      : null,
    added: monitor.added.map(label),
    mon5,
  });
}

/**
 * Lists in a withheld done event that can carry unit labels, ids, claim text or draft text, each with its count
 * field. A withheld answer sends every one of them as an empty list, always present, with its count.
 * uncertainty holds facets parsed from the Unresolved trailer the drafting model wrote, so on a withheld
 * answer it is sent as a count only. The route keeps the full list in memory for the status line.
 */
export const WITHHELD_DONE_LISTS = [
  ["recoveredAuthorities", "recoveredAuthorityCount"],
  ["answerEdits", "answerEditCount"],
  ["invalidCitations", "invalidCitationCount"],
  ["recoveryAttempts", "recoveryAttemptCount"],
  ["evidenceGaps", "evidenceGapCount"],
  ["uncertainty", "uncertaintyCount"],
] as const;

/** Concept ids and slot keys defined in the concept registry. A derived id (built from a unit heading) is not one. */
const REGISTRY_IDS: ReadonlySet<string> = new Set([
  ...CONCEPT_REGISTRY.map((concept) => concept.id),
  ...CONCEPT_REGISTRY.flatMap((concept) => concept.slots.map((slot) => slot.key)),
]);

/** True for a concept id or slot key from the concept registry. */
export function isRegistryId(value: unknown): boolean {
  return typeof value === "string" && REGISTRY_IDS.has(value);
}

/**
 * The done event a withheld answer sends. The authority list is always present and empty; its count says how
 * many entries the route listed. Every other label list is empty, with its own count. Slot ids keep only
 * registry ids; a derived id carries a unit heading, so it is dropped and counted. No first-draft debug
 * record is sent, and the smoke and admission debug label lists are empty with their counts. The admission
 * debug record is rebuilt from known fields only, so a field this code does not know is not sent. The
 * uncertainty facets are sent as a count only, because the draft wrote them. The answer text is reduced by
 * the caller before this runs.
 */
export function withheldDonePayload(done: Record<string, unknown>, withheldAuthorityCount: number): Record<string, unknown> {
  const out: Record<string, unknown> = { ...done, authorities: [], withheldAuthorityCount };
  // The first-draft debug record (local debug only, never in production) holds draft answer text and its
  // cite list, so a withheld answer never sends it.
  delete out.firstDraft;
  // A withheld answer sends no fallback reason: the route builds it from internal reason text and codes, and no
  // screen shows it. fallbackCode stays, because the client derives the answer state from it.
  delete out.fallbackReason;
  // The smoke and admission debug records (local smoke runs only, never in production) list unit labels.
  // A withheld answer sends each of those lists empty, with its count; their codes and counts stay.
  const smoke = done.smoke && typeof done.smoke === "object" && !Array.isArray(done.smoke) ? done.smoke as Record<string, unknown> : null;
  if (smoke) {
    out.smoke = {
      ...smoke,
      selectedLabels: [],
      selectedLabelCount: Array.isArray(smoke.selectedLabels) ? smoke.selectedLabels.length : 0,
      officeFiltered: [],
      officeFilteredCount: Array.isArray(smoke.officeFiltered) ? smoke.officeFiltered.length : 0,
    };
  }
  const admission = done.admissionDebug && typeof done.admissionDebug === "object" && !Array.isArray(done.admissionDebug)
    ? done.admissionDebug as Record<string, unknown>
    : null;
  if (admission) out.admissionDebug = withheldAdmissionDebug(admission);
  for (const [key, countKey] of WITHHELD_DONE_LISTS) {
    out[countKey] = Array.isArray(done[key]) ? (done[key] as unknown[]).length : 0;
    out[key] = [];
  }
  let derivedIdDroppedCount = 0;
  if (Array.isArray(done.missingRequiredSlots)) {
    const kept = done.missingRequiredSlots.filter(isRegistryId);
    derivedIdDroppedCount = done.missingRequiredSlots.length - kept.length;
    out.missingRequiredSlots = kept;
  }
  out.derivedIdDroppedCount = derivedIdDroppedCount;
  return out;
}

/**
 * The request trace a withheld or failed answer sends: the office rejection labels are replaced by an empty
 * list with its count. Everything else in the trace is codes and counts, and stays as built.
 */
export function withheldTrace<T extends { officeRejections: string[] }>(trace: T): T & { officeRejectionCount: number } {
  return { ...trace, officeRejections: [], officeRejectionCount: trace.officeRejections.length };
}

const CODE = /^[a-z0-9_.:-]{1,64}$/;
const code = (value: unknown): string | null | undefined =>
  value === null || value === undefined ? value : typeof value === "string" && CODE.test(value) ? value : "other";
const count = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const flag = (value: unknown): boolean | undefined => (typeof value === "boolean" ? value : undefined);
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
// The debug snapshot formats these with toFixed, so a withheld row always sends a finite number.
const finite = (value: unknown): number => count(value) ?? 0;

/** Admission debug fields a withheld answer keeps: closed codes only. */
const WITHHELD_ADMISSION_CODES = ["packSource", "directAdmission", "operativeAdmission", "tieResolution"] as const;
/** Admission debug lists that carry unit labels, each with its count field. */
const WITHHELD_ADMISSION_LISTS = [["silentIneligible", "silentIneligibleCount"]] as const;

/**
 * The admission debug record a withheld answer sends, built from known fields only: closed codes, the
 * recovery timing and flag, and each label list empty with its count. Any other field is dropped, so a
 * field added to the server record later is not sent until it is listed here. The server record is not
 * changed.
 */
export function withheldAdmissionDebug(admission: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of WITHHELD_ADMISSION_CODES) {
    if (key in admission) out[key] = code(admission[key]);
  }
  if ("recoveryGateElapsedMs" in admission) out.recoveryGateElapsedMs = count(admission.recoveryGateElapsedMs) ?? null;
  if ("recoveryRan" in admission) out.recoveryRan = flag(admission.recoveryRan) ?? false;
  for (const [key, countKey] of WITHHELD_ADMISSION_LISTS) {
    out[key] = [];
    out[countKey] = list(admission[key]).length;
  }
  return out;
}

/** Scenario adjudication on a withheld row: every list empty; the existing counts and codes stay. */
function withheldScenarioAdjudication(value: unknown): Record<string, unknown> | undefined {
  const adjudication = record(value);
  if (!adjudication) return undefined;
  const recovery = record(adjudication.recovery);
  return {
    ...adjudication,
    selected: [],
    rejected: [],
    gaps: [],
    dossier: [],
    retrievedOutsideDossier: [],
    dispositions: [],
    ...(recovery ? { recovery: { ...recovery, candidates: [], dispositions: [], selected: [], rejected: [] } } : {}),
  };
}

const PLANNER_ACT_MAX = 240;
const PLANNER_VERB_MAX = 80;
const PLANNER_OBJECT_MAX = 120;

/** A planner situation field. Empty, over-long, or multi-line text is not a situation field. */
function plannerSituationField(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length === 0 || text.length > max || /[\r\n]/.test(text)) return null;
  return text;
}

/**
 * The diagnostics event a withheld answer sends: closed codes, counts and flags only. No selected labels,
 * no retrieval labels, headings, query text, slots, concepts or authority rows. Each label list is present
 * and empty, with its own count, and every coverage figure is a finite number. The full diagnostics stay
 * in server memory.
 * With authority recovery off, the planner object is the two booleans only. With it on, the planner
 * situation act, verb and object are copied as well, so an empty selection can be attributed. No question,
 * answer, prompt or hash is copied.
 */
export function withheldDiagnostics(diagnostics: unknown): Record<string, unknown> {
  const full = record(diagnostics) ?? {};
  const summary = record(full.selectorSummary);
  const planner = record(full.planner);
  const authorityRecovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1";
  return JSON.parse(JSON.stringify({
    effectiveCorpus: code(full.effectiveCorpus) ?? null,
    selectorSummary: summary ? {
      candidateCount: finite(summary.candidateCount),
      minObligationCoverage: finite(summary.minObligationCoverage),
      allObligationsComplete: flag(summary.allObligationsComplete) ?? false,
      obligationDetails: list(summary.obligationDetails).map((item) => ({
        coverage: finite(record(item)?.coverage),
        complete: flag(record(item)?.complete) ?? false,
      })),
      prePruneCount: count(summary.prePruneCount),
      finalAuthoritySource: code(summary.finalAuthoritySource),
      adjudicatedAdmissionCount: count(summary.adjudicatedAdmissionCount),
      legacySelectedCount: count(summary.legacySelectedCount),
      // The selected labels are removed; their number stays.
      selectedLabels: [],
      selectedCount: list(summary.selectedLabels).length,
      // Kept as built: a closed admission code.
      evidenceAdmission: summary.evidenceAdmission,
      legacyEvidenceAdmission: code(summary.legacyEvidenceAdmission),
      // Counts and codes only; every list is empty.
      scenarioAdjudication: withheldScenarioAdjudication(summary.scenarioAdjudication),
      forumCodes: clientCheckNote(list(summary.forumCodes).map(String))?.split(";") ?? [],
    } : undefined,
    planner: planner ? {
      hasMaterialFacts: flag(planner.hasMaterialFacts),
      hasAffectedPerson: flag(planner.hasAffectedPerson),
      ...(authorityRecovery ? {
        action: plannerSituationField(planner.action, PLANNER_ACT_MAX),
        verb: plannerSituationField(planner.verb, PLANNER_VERB_MAX),
        object: plannerSituationField(planner.object, PLANNER_OBJECT_MAX),
      } : {}),
    } : undefined,
    // Kept as built: a closed routing reason.
    routingReason: full.routingReason,
    expandedQueries: [],
    expandedQueryCount: count(full.expandedQueryCount),
    blueprintSatisfied: flag(full.blueprintSatisfied),
    recoveryAttempts: [],
    recoveryAttemptCount: list(full.recoveryAttempts).length,
    evidenceGaps: [],
    evidenceGapCount: list(full.evidenceGaps).length,
    retrievals: list(full.retrievals).map((item) => {
      const retrieval = record(item) ?? {};
      return {
        query: "",
        corpus: code(retrieval.corpus) ?? null,
        provenance: code(retrieval.provenance),
        // The discovery record names a heading and a source unit; only whether there was one stays.
        discovery: null,
        discoveryPresent: record(retrieval.discovery) !== null,
        resultCount: count(retrieval.resultCount) ?? 0,
        matchedRow: flag(retrieval.matchedRow),
        // The top results are removed; their number stays.
        topResultCount: list(retrieval.topResults).length,
        topResults: [],
      };
    }),
    finalAuthoritySelection: [],
    finalAuthoritySelectionCount: list(full.finalAuthoritySelection).length,
    selectedSlotMatches: [],
    selectedSlotMatchCount: list(full.selectedSlotMatches).length,
  }));
}
