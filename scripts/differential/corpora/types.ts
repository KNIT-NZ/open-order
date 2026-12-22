export type AuthorityUnit = {
  citationLabel: string;
  sectionContent: string;
  sourceKey?: string;
  sectionKey?: string;
};

export type DirectCase = {
  id: string;
  claim: string;
  units: AuthorityUnit[];
  note?: string;
};

export type RouteUnit = {
  citationLabel: string;
  body: string;
  documentCorpus?: "standing_orders" | "speakers_rulings";
  sectionId?: string;
  /** Retrieved, but not part of the code-admitted pack. */
  inPack?: boolean;
};

export type RouteScenario = {
  id: string;
  label?: string;
  body: string;
  quote: string;
  action: string;
  verb: string;
  object: string;
  question: string;
  bottom: string;
  extraSections?: Array<[string, string[]]>;
  throwAdj?: boolean;
  rejectClaims?: boolean;
  check?: "edited" | "residual" | "clean";
  editedBottom?: string;
  noQuote?: boolean;
  /** When set, replaces the single default unit. */
  units?: RouteUnit[];
  /** Default keeps the harness's adjudicated planner. */
  adjudicationRoute?: "planner_procedure" | "planner_explain_rule" | "adjudicated";
  /**
   * When set, a mocked source.verify call runs. False means the call returned
   * no direct governing assessment. Prefer `verification` for the report shape.
   */
  verifyDirect?: boolean;
  /** Mocked hybrid report. `unavailable` leaves the report null. */
  verification?: {
    mode: "completed" | "skipped" | "failed" | "unavailable";
    admittedLabels?: string[];
    skippedReason?: string | null;
  };
  /** Verbatim quote the overlooked adjudicator returns for the unit that contains it. */
  overlookedQuote?: string;
};

export type CaseOutcome = {
  id: string;
  withheld: boolean;
  claim: string;
  note?: string;
};

export type SideCorpusOutput = {
  name: string;
  elapsedMs: number;
  cases: CaseOutcome[];
};

export type SideRunOutput = {
  sideDir: string;
  seed: number;
  gridN: number;
  totalElapsedMs: number;
  corpora: SideCorpusOutput[];
};
