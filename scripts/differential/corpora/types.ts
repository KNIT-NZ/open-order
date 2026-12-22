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
  check?: "edited" | "residual";
  editedBottom?: string;
  noQuote?: boolean;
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
