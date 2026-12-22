import type { ProceduralSearchResult } from "@/lib/procedural-search";

/**
 * Offline comparison switches for three retrieval-recall prototypes.
 * Each one defaults off. Production leaves the environment unset.
 */
export type RecallSelectorName = "off" | "b1" | "b2" | "b3";

export type RecallSelection = {
  b1: boolean;
  b2: boolean;
  b3: boolean;
};

export const RECALL_OFF: RecallSelection = Object.freeze({
  b1: false,
  b2: false,
  b3: false,
});

/** Wider verify window used only when selector B3 is on. The shipped param stays 12. */
export const B3_MAX_VERIFY_CANDIDATES = 18;

export const RECALL_SELECTOR_ENV = {
  b1: "OPEN_ORDER_RECALL_B1",
  b2: "OPEN_ORDER_RECALL_B2",
  b3: "OPEN_ORDER_RECALL_B3",
} as const;

export function recallSelectionFromEnv(env: NodeJS.ProcessEnv = process.env): RecallSelection {
  return {
    b1: env[RECALL_SELECTOR_ENV.b1] === "1",
    b2: env[RECALL_SELECTOR_ENV.b2] === "1",
    b3: env[RECALL_SELECTOR_ENV.b3] === "1",
  };
}

export function recallSelectionFor(name: RecallSelectorName): RecallSelection {
  if (name === "off") return RECALL_OFF;
  return {
    b1: name === "b1",
    b2: name === "b2",
    b3: name === "b3",
  };
}

/**
 * Model calls a selector adds on top of an already-running hybrid verify.
 * B1 is the one source.verify call (including when the baseline is empty).
 * B2 and B3 add none: they still share that single verify, and they never start a second one.
 */
export function extraModelCallsPerQuestion(selection: RecallSelection): number {
  return selection.b1 ? 1 : 0;
}

type AdmissionPack = {
  finalAuthorities: ProceduralSearchResult[];
  selectedLabels: string[];
  candidateCount: number;
};

/** Copy verified hybrid admissions into the selector pack. The base object is left untouched. */
export function mergeRecallAdmissions<T extends AdmissionPack>(
  selection: T,
  admissions: readonly ProceduralSearchResult[],
): T {
  const seen = new Set(selection.finalAuthorities.map((authority) => authority.sectionId));
  const added = admissions.filter((authority) => authority.sectionId && !seen.has(authority.sectionId));
  if (added.length === 0) return selection;
  return {
    ...selection,
    finalAuthorities: [...selection.finalAuthorities, ...added],
    selectedLabels: [...selection.selectedLabels, ...added.map((authority) => authority.citationLabel)],
    candidateCount: selection.candidateCount + added.length,
  };
}
