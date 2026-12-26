import type { ProceduralSearchResult } from "./procedural-search";

export type V517QueryProvenance =
  | "planner"
  | "user_term"
  | "registry_expansion"
  | "corpus_bridge"
  | "recovery"
  | "structural"
  | string;

export type V517SearchExecution = {
  query: string;
  corpus: string | null;
  provenance?: V517QueryProvenance;
  results: ProceduralSearchResult[];
};

export type V517SearchResponse = {
  results: ProceduralSearchResult[];
  total: number | string;
};

export type V517SearchFunction = (input: {
  q: string;
  corpus: string | null;
  limit: number;
  offset: number;
  includeDebug: boolean;
}) => Promise<V517SearchResponse>;

export type V517ObligationDetail = {
  coverage: number;
  complete: boolean;
};

export type V517PrunedAuthority = {
  citationLabel: string;
  evidenceLoss: number;
};

export type V517SelectionResult = {
  finalAuthorities: ProceduralSearchResult[];
  prePruneLabels: string[];
  selectedLabels: string[];
  prunedRedundant: V517PrunedAuthority[];
  minObligationCoverage: number;
  allObligationsComplete: boolean;
  obligationDetails: V517ObligationDetail[];
  candidateCount: number;
  evidenceAdmission: string;
  officeFiltered?: string[];
  rejectedAuthorities?: Array<{
    sectionId: string;
    citationLabel: string;
    documentCorpus: string;
    reason: string;
  }>;
  /** Present only when the debug switch is on. Ids, labels and codes only. */
  admissionDebug?: {
    packSource: "matrix" | "v38" | "v39" | "empty";
    directAdmission: string;
    operativeAdmission: string;
    tieResolution: "step_a" | "step_b" | null;
    silentIneligible: Array<{ sectionId: string; citationLabel: string; documentCorpus: string; reason: string }>;
    servedAs: Array<{ citationLabel: string; role: "qualified" | "limit"; carry: string[] }>;
  };
  /**
   * Grantee-scope and exclusion-first marks. Present when recordSilentIneligible
   * was set. Ids, labels and codes only.
   */
  silentIneligible?: Array<{ sectionId: string; citationLabel: string; documentCorpus: string; reason: string }>;
};

export function deriveObligations(question: string, plannerRelations: string[] | undefined, parts?: string[]): Array<{ relations: string[] }>;
export function selectV517AuthorityPack(input: {
  question: string;
  searches: V517SearchExecution[];
  searchProceduralAuthorities: V517SearchFunction;
  maxAuthorities?: number;
  plannerRelations?: string[];
  situation?: {
    kind?: string;
    actor?: string;
    setting?: string;
    action?: string;
    decisionQuestion?: string;
    materialFacts?: string[];
    subQuestions?: string[];
  };
  /** When true, return grantee-scope marks even if the smoke switch is off. */
  recordSilentIneligible?: boolean;
}): Promise<V517SelectionResult>;

export const selectorTextFunctionsForTest: Readonly<{
  normalize: (text: unknown) => string;
  canonicalToken: (token: unknown) => string;
}>;

export const selectorAdmissionForTest: Readonly<{
  v38EvidenceAdmission: (...args: any[]) => any;
  v39EvidenceAdmission: (...args: any[]) => any;
  v38SameOperativeRule: (...args: any[]) => boolean;
  v38RuleKey: (result: any) => { corpus: string; rule: string; path: string[] } | null;
  v38OperativeClause: (result: any, question: string) => any;
  v38ExclusionReason: (...args: any[]) => string | null;
  v391ContextualTieWitness: (...args: any[]) => any;
  v38StepA: (...args: any[]) => any;
  v38NumberFacts: (text: string) => Set<string>;
  v38ConditionMarkers: (text: string) => Set<string>;
  sameRuleTieDefault: boolean;
}>;

export const selectorAdmissionGuards: Readonly<{
  presidingOfficeMismatch: (question: string, authorityText: string) => boolean;
}>;
