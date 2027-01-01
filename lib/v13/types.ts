/** Shapes shared by the decision pipeline. */

export type CorpusName = "standing_orders" | "speakers_rulings";

export type CorpusUnit = {
  label: string;
  corpus: CorpusName;
  heading: string;
  path: string[];
  text: string;
  sectionType?: string;
  ordinal?: number;
  metadata?: Record<string, unknown>;
};

export type Descriptions = Record<string, { d: string; q: string[] }>;

/** One entry of a candidate list: a unit label and the window of its text shown for choice. */
export type Candidate = { label: string; text: string };

export type ChoiceMode = "full" | "staged";
export type RedraftMode = "current" | "v13";
export type LastResortMode = "off" | "shadow" | "on";

/** A unit as the engine and adapter see it. */
export type EngineUnit = {
  label: string;
  heading: string;
  path: string[];
  corpus: string;
  text: string;
  excerpt?: string;
};

export type DecisionQuestions = Record<string, { type: string; instructions: string; criteria?: unknown }>;

export type DecisionReply = {
  ok: boolean;
  answers?: Record<string, unknown> | null;
  tokens?: number;
  requests?: number;
  error?: string | null;
  status?: number;
  /** Set by a backend opened with retryOwned: whether the failure is a server error that may be retried. */
  transient?: boolean;
};

/** Every decision goes through this function. Each answer is { noul } or { probabilities }. */
export type Decide = (input: string, questions: DecisionQuestions, tag: string) => Promise<DecisionReply>;

/** What was calibrated for one decision model. */
export type DecisionCalibration = {
  /** Typed questions, score rules and thresholds for choice, claims and responsiveness. */
  decision: unknown;
  /** When staged choice may stop after the first candidates. */
  staged: unknown;
  /**
   * Every other threshold fitted to this model, filling each slot that config/variant.json declares in a
   * block named for thresholds. "diagnose" holds one value for each diagnosis aspect.
   */
  thresholds: Record<string, unknown>;
};

type BackendBase = {
  model: string;
  calibration: DecisionCalibration;
  estimateTokens?: (body: { input: string; questions: DecisionQuestions }) => number;
  /**
   * Factor on the token estimate for the admission charge only, above 0 and at most 1. Absent means 1.
   * The limits for one request and one question use the estimate unscaled.
   */
  admissionScale?: number;
};

/** A decision model ready to use, with the calibration that belongs to it. */
export type DecisionBackend = BackendBase & { decide: Decide };

export type DecisionOpenOptions = {
  /** Absent: the backend reads its own credential. */
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRequestTokens?: number;
  signal?: AbortSignal;
  /** Runs before every send. A rejection sends nothing. openBackend requires it and calls it before every decision. */
  admit?: (tokens?: number) => Promise<void>;
  /** One retry after a transient failure, this many milliseconds later. */
  retryDelayMs?: number;
  /**
   * The caller owns the single retry. The backend makes one attempt, marks a passing failure with 'transient',
   * and openBackend passes each request's token estimate to admit. Only the answer route sets this.
   */
  retryOwned?: boolean;
  onAttempt?: (outcome: "ok" | "429" | "5xx" | "timeout" | "other") => void;
  onRetry?: () => void;
};

/** A decision model before it is opened. open throws when it cannot be used. */
export type DecisionBackendSpec = BackendBase & { open: (options: DecisionOpenOptions) => Decide };

export type DraftRequest = { task: string; systemInstruction: string; prompt: string; temperature?: number };
/** Rejects with { kind: "parse" } for an unreadable reply. Any other rejection ends the question. */
export type Draft = (request: DraftRequest) => Promise<unknown>;

export type ChoiceInfo = { mode: ChoiceMode; stoppedEarly: boolean; scores: Array<{ label: string; p: number }> };

export type PipelineFailure = { kind: FailureKind; stage: "setup" | "choice" | "draft" | "check"; status: number | null };

/** calls, decisions, tokens and after are measured by the pipeline. failure is set when a shadow last resort failed. */
export type LastResort = { tried: boolean; passed: boolean; reason: string; answer: string; calls: number; decisions?: number; tokens?: number; after?: string; failure?: PipelineFailure };

export type EngineResult = {
  served: boolean;
  state: string;
  stage: string;
  reason: string;
  cls?: string;
  chosen: string | null;
  relation: string | null;
  p: number | null;
  answer: string;
  calls: number;
  bad: number;
  decisions: number;
  tokens: number;
  decisionFailed: boolean;
  redrafted: number;
  repaired: number;
  dropped: number;
  sentences: number;
  codes: string[];
  responds: number | null;
  trace: Array<Record<string, unknown>>;
  repairs?: Record<string, { tried: number; repaired: number; served: number }>;
  /** "quote" is set only by the pipeline, for a verbatim passage of a quote-only unit. */
  style?: "plain" | "close" | "quote" | null;
  lastResort?: LastResort;
  [key: string]: unknown;
};

export type EnginePolicy = {
  redraftMode?: RedraftMode;
  lastResort?: LastResortMode;
  [key: string]: unknown;
};

type Step = (arg: Record<string, unknown>) => Promise<Record<string, unknown>>;

export type EngineIo = {
  choose: Step;
  check: Step;
  diagnose?: Step;
  decide?: Decide;
  draft: Draft;
  policy?: EnginePolicy;
};

export type EngineRun = (input: { question: string; candidates: EngineUnit[] }, io: EngineIo) => Promise<EngineResult>;

export type EngineManifest = {
  name: string;
  redraftModes: RedraftMode[];
  lastResort: LastResortMode[];
  /** Most draft calls and decision requests one question can make. The route never goes past ROUTE_DECISION_CEILING. */
  worstCase: { drafts: number; decisions: number };
  /** Further reason codes. One appears in diagnostics only once it is listed as reviewed in diagnostics.ts. */
  reasons?: string[];
};

/** What one question produced. Only the in-process observer and the offline runner see all of it. */
export type PipelineOutcome = {
  result: EngineResult;
  /** Labels offered for choice, best first. */
  candidates: string[];
  choice: ChoiceInfo | null;
  /** Counted at the boundary, whatever the engine reports. */
  usage: { drafts: number; decisions: number; decisionTokens: number; draftChars: number; elapsedMs: number };
  /** Set when a provider failure or a bound ended the question outside the engine. */
  failure: PipelineFailure | null;
  /** The part of usage spent in the last resort. Present only when the last resort ran. */
  lastResortUsage?: { drafts: number; decisions: number; decisionTokens: number; draftChars: number; callsBefore: number };
};

export type FailureKind =
  | "disabled" | "not_configured" | "corpus_unavailable" | "data_invalid" | "invalid_question"
  | "rate_limited" | "unavailable" | "timeout" | "budget" | "internal";
