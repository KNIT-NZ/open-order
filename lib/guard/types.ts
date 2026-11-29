export type InterventionKind = "replace-sentence" | "drop-clause" | "drop-followup" | "uncertain";

export type MeaningFlag = "meaning-preserved" | "content-affecting";

export type BasisTag = "text" | "near-text-inference" | "inference";

/** In-memory only. Offsets and citation ids, never answer text. */
export type InterventionRecord = {
  kind: InterventionKind;
  meaning: MeaningFlag;
  start: number;
  end: number;
  citationsKept: string[];
  citationsDropped: string[];
  /** Set when a swap would drop true content and is held for review (interim R-2). */
  review?: boolean;
  /** Set only when a span was left in place. A hold is not served, so this stays unset. */
  served?: boolean;
};

export type GuardAuthority = { citationLabel: string };

export type GuardResult = {
  text: string;
  interventions: InterventionRecord[];
};

export class HierarchyGuardClosed extends Error {
  readonly code = "hierarchy_guard_closed";

  constructor(reason: string) {
    super(reason);
    this.name = "HierarchyGuardClosed";
  }
}
