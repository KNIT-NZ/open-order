/** The decision pipeline as the answer route runs it. Loaded only when the switch is on. */
import { bundledCorpusEnabled } from "@/lib/corpus/selector";
import { getAiCandidates } from "@/lib/ai/routes";
import type { AiGenerateJsonRequest, AiTask, ProviderAttempt } from "@/lib/ai/types";
import { AI_UNAVAILABLE_NOTICE, FALLBACK_NOTICE } from "@/lib/open-order/status-line";
import type { ProceduralSearchResult } from "@/lib/procedural-search";
import { sourceRequest } from "./adapter.mjs";
import { DECISION_ADMISSION, decisionAdmissionAvailable, defaultDecisionAdmissionStore, questionAdmission, type DecisionAdmissionStore } from "./admission";
import { buildIndex, findCandidates, type CandidateIndex } from "./candidates";
import { CHOICE_MODE, DRAFT_PROVIDER, ROUTE_LAST_RESORT, ROUTE_LIMITS, pipelineConfig, routeDecisions, type PipelineConfig, type PipelineLimits } from "./config";
import { corpusDigest, readCorpus, type CorpusRow, type LoadedCorpus } from "./corpus";
import { selectedBackend } from "./backend";
import { admissionCharge, estimateDecisionTokens, openBackend } from "./decision";
import { CORPUS_PIN, loadDescriptions } from "./descriptions";
import { pipelineDiagnostics, type PipelineDiagnostics } from "./diagnostics";
import { engineCandidates, failedOutcome, runPipeline, type PipelineStage } from "./pipeline";
import { ROUTE_RETRY } from "./retry";
import { answerCheckWithhold, citationAttached, quoteCheckWithhold } from "./serve-checks";
import { passageIn } from "./quote-only";
import { checkUnitRulesCover, unitRules, unitRulesOn, type UnitRulesOption } from "./unit-rules";
import { decisionPipelineEnabled } from "./switch";
import type { Candidate, CorpusUnit, DecisionBackend, DecisionBackendSpec, Descriptions, DraftRequest, EngineResult, EngineRun, PipelineOutcome } from "./types";

export type Ranker<I = unknown> = {
  buildIndex(units: CorpusUnit[], descriptions: Descriptions): I;
  findCandidates(index: I, question: string, rules?: UnitRulesOption): Candidate[];
};

export type PreparedCorpus = { corpus: LoadedCorpus; units: Map<string, CorpusUnit>; find: (question: string) => Candidate[] };

/**
 * 'rules' is for replaying older recordings only. The unit lists must cover the corpus whenever the installed
 * ranker is used or the corpus is the pinned one.
 */
export function prepareCorpus<I>(corpus: LoadedCorpus, descriptions: Descriptions, ranker: Ranker<I>, rules?: UnitRulesOption): PreparedCorpus {
  const index = ranker.buildIndex(corpus.units, descriptions);
  const units = new Map(corpus.units.map((u) => [u.label, u]));
  if (!unitRulesOn(rules)) return { corpus, units, find: (q) => ranker.findCandidates(index, q, rules) };
  const held = unitRules();
  if ((ranker as unknown) === installedRanker || corpusDigest(corpus.units) === CORPUS_PIN) checkUnitRulesCover(held, corpus.units);
  return { corpus, units, find: (q) => {
    const found = ranker.findCandidates(index, q);
    // The ranker leaves excluded units out; this keeps them out should another ranker not.
    return Array.isArray(found) ? found.filter((c) => !held.excluded.has(c?.label)) : found;
  } };
}

const filled = (v: unknown) => typeof v === "string" && v.trim() !== "";

/**
 * The ranker degrades silently when data is missing, so refuse an incomplete index: any skipped unit,
 * any live unit without a description, any description without a unit, or units lacking the order and
 * metadata the ranker relies on.
 */
export function checkedIndex(units: CorpusUnit[], descriptions: Descriptions): CandidateIndex {
  const index = buildIndex(units, descriptions);
  const s = index.stats;
  if (s.skipped !== 0 || s.units !== units.length || s.live <= 0) throw new Error("candidates_units_skipped");
  if (s.undescribed !== 0 || s.described < s.live || s.orphanDescriptions !== 0) throw new Error("candidates_descriptions_mismatch");
  if (units.some((u) => typeof u.ordinal !== "number" || !Number.isFinite(u.ordinal))) throw new Error("candidates_ordinal_missing");
  const rulings = units.filter((u) => u.corpus === "speakers_rulings");
  const orders = units.filter((u) => u.corpus === "standing_orders");
  if (rulings.some((u) => !filled(u.metadata?.sectionHeading) || !filled(u.metadata?.chapterTitle))
    || (orders.length > 0 && !orders.some((u) => filled(u.metadata?.partHeading) || filled(u.metadata?.appendix)))) throw new Error("candidates_metadata_missing");
  return index;
}

/** checkedIndex, and only over the exact corpus the descriptions were built on. */
export function pinnedIndex(units: CorpusUnit[], descriptions: Descriptions, pin: string = CORPUS_PIN): CandidateIndex {
  if (!/^[0-9a-f]{64}$/.test(pin) || corpusDigest(units) !== pin) throw new Error("corpus_digest_mismatch");
  return checkedIndex(units, descriptions);
}

export const installedRanker: Ranker<CandidateIndex> = { buildIndex: (units, descriptions) => pinnedIndex(units, descriptions), findCandidates: (index, question, rules) => findCandidates(index, question, rules) };

/** Seams for tests and in-process observers. The app entry passes none. */
export type DecisionPipelineDeps = {
  fetch?: typeof fetch;
  loadCorpus?: () => Promise<LoadedCorpus>;
  loadDescriptions?: () => Descriptions;
  ranker?: Ranker;
  backend?: DecisionBackendSpec;
  config?: PipelineConfig;
  engine?: EngineRun;
  limits?: Partial<PipelineLimits>;
  retryDelayMs?: number;
  /** Replaces decision admission. */
  admit?: (tokens?: number) => Promise<void>;
  /** Replaces the store behind decision admission. */
  admissionStore?: DecisionAdmissionStore;
  observe?: (outcome: PipelineOutcome) => void;
  /** Replaces CHOICE_MODE, for comparing the two ways of scoring. */
  choiceMode?: "full" | "staged";
};

/** How long a corpus that does not match is remembered before it is read again. */
export const MISMATCH_HOLD_MS = 10 * 60_000;
let cache: { source: string; ready: Promise<PreparedCorpus>; until?: number } | null = null;
export function resetDecisionPipelineCacheForTest(): void { cache = null; }

class Setup extends Error { constructor(readonly kind: "corpus_unavailable" | "data_invalid") { super(kind); } }

async function build(deps: DecisionPipelineDeps): Promise<PreparedCorpus> {
  let corpus: LoadedCorpus;
  try { corpus = await (deps.loadCorpus ?? readCorpus)(); if (!corpus?.units?.length) throw new Error("empty"); }
  catch { throw new Setup("corpus_unavailable"); }
  if (!deps.ranker && corpus.dropped !== 0) throw new Setup("data_invalid");
  try { return prepareCorpus(corpus, (deps.loadDescriptions ?? loadDescriptions)(), deps.ranker ?? installedRanker); }
  catch { throw new Setup("data_invalid"); }
}

/** The checks the route makes before its first question. Null when they pass, else a fixed code. */
export async function startupCheck(deps: Pick<DecisionPipelineDeps, "loadCorpus" | "loadDescriptions" | "ranker" | "config"> = {}): Promise<"corpus_unavailable" | "data_invalid" | "not_configured" | null> {
  let config: PipelineConfig;
  try { config = deps.config ?? pipelineConfig(selectedBackend().calibration); unitRules(); } catch { return "data_invalid"; }
  if (routeDecisions(config.engine) === null) return "not_configured";
  try { await build(deps); return null; }
  catch (e) { return e instanceof Setup ? e.kind : "corpus_unavailable"; }
}

function prepared(deps: DecisionPipelineDeps): Promise<PreparedCorpus> {
  if (deps.loadCorpus || deps.loadDescriptions || deps.ranker) return build(deps);
  const source = bundledCorpusEnabled() ? "bundle" : "database";
  if (cache?.source === source && (cache.until === undefined || Date.now() < cache.until)) return cache.ready;
  const entry: NonNullable<typeof cache> = { source, ready: build(deps) };
  cache = entry;
  entry.ready.catch((e) => {
    if (cache !== entry) return;
    if (e instanceof Setup && e.kind === "data_invalid") entry.until = Date.now() + MISMATCH_HOLD_MS;
    else cache = null;
  });
  return entry.ready;
}

/** The request the measured pipeline sent. The caller owns retries. */
export function draftCall(req: DraftRequest): AiGenerateJsonRequest {
  return { task: req.task as AiTask, systemInstruction: req.systemInstruction, prompt: req.prompt, temperature: req.temperature ?? 0, retryOwned: true };
}

/**
 * Size of the whole choice step when it can take more than one request. The first stage of staged choice is
 * one request, so only it is held at first; the full choice after it is sized again.
 */
function choiceSize(config: PipelineConfig, question: string, candidates: Candidate[], units: Map<string, CorpusUnit>, estimate: typeof estimateDecisionTokens, firstStage = 0): { requests: number; tokens: number } {
  const list = engineCandidates(candidates, (l) => units.get(l)) ?? [];
  const c = config.decision.choice;
  const parts: Array<typeof list> = [];
  if (firstStage > 0 && list.length > firstStage) return { requests: 1, tokens: 0 };
  if (c.chunk && list.length > c.chunk) {
    const per = Math.ceil(list.length / Math.ceil(list.length / c.chunk));
    for (let i = 0; i < list.length; i += per) parts.push(list.slice(i, i + per));
  }
  const sent = parts.filter((p) => p.length > 0);
  if (sent.length < 2) return { requests: 1, tokens: 0 };
  return { requests: sent.length, tokens: sent.reduce((n, p) => n + estimate(sourceRequest(config.decision, question, p, { governs: true, relation: !((c.relation_top_k ?? 0) > 0) })), 0) };
}

function searchResult(row: CorpusRow, rank: number): ProceduralSearchResult {
  const path = Array.isArray(row.path) ? row.path.map(String) : [];
  return {
    sectionId: row.section_id, sectionKey: row.section_key, citationLabel: row.citation_label ?? "", heading: row.heading,
    path, pathText: path.join(" > "), documentSlug: row.document_slug, documentTitle: row.document_title, documentCorpus: row.document_corpus,
    sourceUrl: row.source_url, sourceAnchor: row.source_anchor, rank, sectionRank: 0, pathRank: 0, bodyRank: 0, chunkRank: null,
    clusterSupportCount: 0, sectionContent: row.content ?? "",
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}

export type RouteAnswer = {
  served: boolean;
  partial: boolean;
  retryable: boolean;
  answerText: string;
  fallbackCode: string;
  authorities: ProceduralSearchResult[];
  diagnostics: PipelineDiagnostics;
};

function fallbackFor(o: PipelineOutcome): { code: string; unavailable: boolean } {
  const f = o.failure;
  if (f) {
    if (f.kind === "invalid_question") return { code: "no_authority_selected", unavailable: false };
    if (f.kind === "budget" && f.stage !== "choice") return { code: "validation_rejected", unavailable: false };
    if (f.kind === "budget") return { code: "no_authority_selected", unavailable: false };
    return { code: f.stage === "draft" ? "drafting_unavailable" : f.stage === "check" ? "validation_unavailable" : "planning_unavailable", unavailable: true };
  }
  const { stage, reason } = o.result;
  if (stage === "search" || stage === "choice") return { code: "no_authority_selected", unavailable: false };
  if (reason === "empty_draft") return { code: "empty_draft", unavailable: false };
  if (reason === "not_responsive") return { code: "not_responsive", unavailable: false };
  return { code: "validation_rejected", unavailable: false };
}

export type RouteContext = {
  question: string;
  signal?: AbortSignal;
  deadlineAt: number;
  generate: (request: AiGenerateJsonRequest) => Promise<unknown>;
  onStage: (stage: PipelineStage) => void;
  onAttempt?: (attempt: ProviderAttempt) => void;
  onRetry?: () => void;
};

type Refusal = { code: NonNullable<Parameters<typeof pipelineDiagnostics>[1]>["code"]; fallback: string } | "style";

/** The route's own checks on a served result, independent of the pipeline. Null when it may be served. */
export function serveRefusal(r: Pick<EngineResult, "style" | "state" | "chosen" | "answer">, row: CorpusRow | undefined, unit: CorpusUnit | undefined): Refusal | null {
  const rules = unitRules();
  const refused: Refusal = { code: "validation_rejected", fallback: "validation_rejected" };
  if (r.style !== "plain" && r.style !== "quote") return "style";
  if (r.chosen && rules.excluded.has(r.chosen)) return refused;
  const quoting = !!r.chosen && rules.quoteOnly.has(r.chosen);
  if (quoting !== (r.style === "quote")) return refused;
  if (quoting && (!unit || !row || r.state !== "served" || passageIn(r.answer, { label: r.chosen!, text: row.content ?? "" }) === null)) return refused;
  if (!row || !r.chosen || !citationAttached(r.answer, r.chosen, row.content ?? "")) return { code: "invalid_citation", fallback: "invalid_citations" };
  if (!unit) return refused;
  return quoting ? quoteCheckWithhold(r.answer, unit) : answerCheckWithhold(r.answer, unit);
}

export async function answerWithDecisionPipeline(ctx: RouteContext, deps: DecisionPipelineDeps = {}): Promise<RouteAnswer> {
  const started = Date.now();
  const withheld = (o: PipelineOutcome, diagnostics = pipelineDiagnostics(o), code?: string): RouteAnswer => {
    const f = code ? { code, unavailable: false } : fallbackFor(o);
    return { served: false, partial: false, retryable: f.unavailable, answerText: f.unavailable ? AI_UNAVAILABLE_NOTICE : FALLBACK_NOTICE, fallbackCode: f.code, authorities: [], diagnostics };
  };
  const early = (kind: Parameters<typeof failedOutcome>[0]) => { const o = failedOutcome(kind); deps.observe?.(o); return withheld(o); };

  if (!decisionPipelineEnabled()) return early("disabled");
  const limits: PipelineLimits = { ...ROUTE_LIMITS, ...deps.limits };
  limits.totalMs = Math.max(0, Math.min(limits.totalMs, ctx.deadlineAt - started - 5000));
  if (!ctx.question.trim() || ctx.question.length > limits.maxQuestionChars) return early("invalid_question");

  let config: PipelineConfig;
  let spec: DecisionBackendSpec;
  try { spec = deps.backend ?? selectedBackend(); config = deps.config ?? pipelineConfig(spec.calibration); } catch { return early("data_invalid"); }
  const perQuestion = routeDecisions(config.engine, deps.limits?.maxDecisions);
  if (perQuestion === null) return early("not_configured");

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (ctx.signal?.aborted) abort();
  ctx.signal?.addEventListener("abort", abort, { once: true });
  let choice: (() => { requests: number; tokens: number }) | undefined;
  const choiceMode = deps.choiceMode ?? CHOICE_MODE;
  let fellBack = false, reopen = false;
  try {
    let backend: DecisionBackend;
    try {
      const chain = getAiCandidates("answer.generate");
      if (chain.length !== 1 || chain[0] !== DRAFT_PROVIDER) return early("not_configured");
      // Decisions have their own counter, which exists only with the bundled corpus on.
      if (!decisionAdmissionAvailable()) return early("not_configured");
      const model = spec.model;
      const injected = deps.admit;
      const admit = injected ? () => injected() : questionAdmission({
        store: deps.admissionStore ?? defaultDecisionAdmissionStore(),
        deadlineAt: started + limits.totalMs,
        signal: controller.signal,
        choice: () => choice?.() ?? { requests: 1, tokens: 0 },
        ...(choiceMode === "staged" ? { reopen: () => { const r = reopen; reopen = false; return r; } } : {}),
      });
      backend = openBackend(spec, {
        fetchImpl: deps.fetch,
        timeoutMs: limits.decisionTimeoutMs,
        maxRequestTokens: limits.maxDecisionRequestTokens,
        signal: controller.signal,
        admit,
        retryOwned: true,
        onAttempt: (outcome) => ctx.onAttempt?.({ model, outcome }),
      }, config);
    } catch { return early("not_configured"); }

    ctx.onStage("retrieving");
    let ready: PreparedCorpus;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      ready = await Promise.race([prepared(deps), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Setup("corpus_unavailable")), limits.totalMs); })]);
    } catch (e) { return early(e instanceof Setup ? e.kind : "corpus_unavailable"); }
    finally { clearTimeout(timer); }

    let candidates: Candidate[];
    try {
      candidates = ready.find(ctx.question);
      if (!Array.isArray(candidates)) return early("data_invalid");
    } catch { return early("data_invalid"); }
    const estimateOf = spec.estimateTokens ?? estimateDecisionTokens;
    choice = () => choiceSize(config, ctx.question, candidates, ready.units, (body) => admissionCharge(spec, estimateOf(body)), choiceMode === "staged" && !fellBack ? config.staged.first_n : 0);

    const outcome = await runPipeline({ question: ctx.question, candidates, unit: (l) => ready.units.get(l) }, {
      backend,
      draft: (req) => ctx.generate({ ...draftCall(req), signal: controller.signal }),
      retry: {
        decisionDelayMs: deps.retryDelayMs ?? ROUTE_RETRY.decisionDelayMs,
        draftDelayMs: deps.retryDelayMs ?? ROUTE_RETRY.draftDelayMs,
        minLeftMs: Math.min(ROUTE_RETRY.minLeftMs, limits.totalMs / 10),
        admissionMs: DECISION_ADMISSION.maxWaitMs + 3 * DECISION_ADMISSION.storeTimeoutMs,
        onRetry: ctx.onRetry,
      },
      config, engine: deps.engine, lastResort: ROUTE_LAST_RESORT, choiceMode,
      onFallback: () => { fellBack = true; reopen = true; },
      limits: { ...limits, maxDecisions: perQuestion, totalMs: Math.max(0, limits.totalMs - (Date.now() - started)) },
      signal: controller.signal, onStage: ctx.onStage, observe: deps.observe,
    });
    const r = outcome.result;
    if (outcome.failure || !r.served) return withheld(outcome);
    const row = r.chosen ? ready.corpus.rows.get(r.chosen) : undefined;
    const stop = serveRefusal(r, row, r.chosen ? ready.units.get(r.chosen) : undefined);
    if (stop === "style") return withheld(outcome);
    if (stop || !row) return withheld(outcome, pipelineDiagnostics(outcome, { code: stop?.code ?? "invalid_citation" }), stop?.fallback ?? "invalid_citations");
    return { served: true, partial: r.state !== "served", retryable: false, answerText: r.answer, fallbackCode: "none", authorities: [searchResult(row, r.p ?? 0)], diagnostics: pipelineDiagnostics(outcome) };
  } finally {
    controller.abort();
    ctx.signal?.removeEventListener("abort", abort);
  }
}
