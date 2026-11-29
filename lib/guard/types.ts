export type InterventionKind = "replace-sentence" | "drop-clause" | "drop-followup" | "uncertain";

export type MeaningFlag = "meaning-preserved" | "content-affecting";

/** In-memory only. Offsets and citation ids, never answer text. */
export type InterventionRecord = {
  kind: InterventionKind;
  meaning: MeaningFlag;
  start: number;
  end: number;
  citationsKept: string[];
  citationsDropped: string[];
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
