import type { CiteTargetMonitor } from "@/lib/ai/cite-target";
import { OUTAGE_DRAFT_MARKER, splitLeadNotices } from "@/lib/open-order/status-line";
import { clientCheckNote } from "@/lib/open-order/client-check-note";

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

/** The cite-target monitor as sent to the browser. Labels of units that were not served are null. */
export type BrowserCiteTargetMonitor = Omit<CiteTargetMonitor, "demoted" | "changed" | "added" | "mon5"> & {
  demoted: BrowserLabelCounts;
  changed: { before: Array<string | null>; after: Array<string | null>; paragraph: string | null } | null;
  added: Array<string | null>;
  mon5: Partial<Record<keyof CiteTargetMonitor["mon5"], BrowserLabelCounts>>;
};

/**
 * The cite-target monitor as sent to the browser. Unit labels are kept only for units that were served; the
 * label of a withheld or trimmed unit is replaced by null in place, so every entry keeps its count and order.
 * A label-keyed count map with a nulled label is sent as its entries, in order. On a withheld answer no unit
 * was served. The server monitor is not changed.
 */
export function browserCiteTargetMonitor(monitor: CiteTargetMonitor, served: boolean): BrowserCiteTargetMonitor {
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

/** Authority fields that are closed codes, counts or flags. Every other field of a withheld authority is null. */
const AUTHORITY_CODE_KEYS = new Set(["documentSlug", "documentCorpus", "rank", "unconfirmed"]);

/**
 * An authority entry as a withheld answer sends it: the same keys in the same order, with every label and
 * text field null (a path keeps its length, each part null). Closed codes stay.
 */
export function withheldAuthority(authority: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(authority).map(([key, value]) => [
    key,
    AUTHORITY_CODE_KEYS.has(key) ? value : Array.isArray(value) ? value.map(() => null) : null,
  ]));
}

/** Recovered unit labels as a withheld answer sends them: one null per entry, in order. */
export function withheldLabels(labels: readonly unknown[]): null[] {
  return labels.map(() => null);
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

/**
 * The diagnostics event a withheld answer sends: closed codes, counts and flags only. No selected labels,
 * no retrieval labels, headings, query text, slots, concepts or authority rows. The full diagnostics stay
 * in server memory.
 */
export function withheldDiagnostics(diagnostics: unknown): Record<string, unknown> {
  const full = record(diagnostics) ?? {};
  const summary = record(full.selectorSummary);
  const planner = record(full.planner);
  return JSON.parse(JSON.stringify({
    effectiveCorpus: code(full.effectiveCorpus) ?? null,
    selectorSummary: summary ? {
      candidateCount: count(summary.candidateCount),
      minObligationCoverage: count(summary.minObligationCoverage),
      allObligationsComplete: flag(summary.allObligationsComplete),
      obligationDetails: list(summary.obligationDetails).map((item) => ({
        coverage: count(record(item)?.coverage),
        complete: flag(record(item)?.complete),
      })),
      prePruneCount: count(summary.prePruneCount),
      finalAuthoritySource: code(summary.finalAuthoritySource),
      adjudicatedAdmissionCount: count(summary.adjudicatedAdmissionCount),
      legacySelectedCount: count(summary.legacySelectedCount),
      // The selected labels are removed; their number stays.
      selectedCount: list(summary.selectedLabels).length,
      // Kept as built: a closed admission code.
      evidenceAdmission: summary.evidenceAdmission,
      legacyEvidenceAdmission: code(summary.legacyEvidenceAdmission),
      // Already counts and reason codes (publicScenarioAdjudication); labels never reach it.
      scenarioAdjudication: record(summary.scenarioAdjudication) ?? undefined,
      forumCodes: clientCheckNote(list(summary.forumCodes).map(String))?.split(";") ?? [],
    } : undefined,
    planner: planner ? {
      hasMaterialFacts: flag(planner.hasMaterialFacts),
      hasAffectedPerson: flag(planner.hasAffectedPerson),
    } : undefined,
    // Kept as built: a closed routing reason.
    routingReason: full.routingReason,
    expandedQueries: [],
    expandedQueryCount: count(full.expandedQueryCount),
    blueprintSatisfied: flag(full.blueprintSatisfied),
    retrievals: list(full.retrievals).map((item) => {
      const retrieval = record(item) ?? {};
      return {
        query: "",
        corpus: code(retrieval.corpus) ?? null,
        provenance: code(retrieval.provenance),
        resultCount: count(retrieval.resultCount) ?? 0,
        matchedRow: flag(retrieval.matchedRow),
        // The top results are removed; their number stays.
        topResultCount: list(retrieval.topResults).length,
        topResults: [],
      };
    }),
  }));
}
