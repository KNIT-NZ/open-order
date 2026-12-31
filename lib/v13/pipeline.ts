/**
 * One question through choice, drafting and checking. The answer route and the offline runner both call
 * runPipeline. Nothing here logs or stores a question, an answer or a prompt.
 */
import { makeAdapter } from "./adapter.mjs";
import * as hooks from "./hooks.mjs";
import { runEngine } from "./engine";
import { CHOICE_MODE, MAX_CANDIDATE_CHARS, MAX_CANDIDATES, MAX_DRAFTS, REDRAFT_MODE, ROUTE_LIMITS, pipelineConfig, type PipelineConfig, type PipelineLimits } from "./config";
import { estimateDecisionTokens } from "./decision";
import type { Candidate, ChoiceInfo, ChoiceMode, CorpusUnit, Decide, DecisionBackend, DecisionReply, Draft, EngineResult, EngineRun, EngineUnit, FailureKind, LastResortMode, PipelineOutcome, RedraftMode } from "./types";

export type PipelineStage = "retrieving" | "selecting" | "answering" | "validating";

export type PipelineDeps = {
  /** The decision model with its own calibration. */
  backend: DecisionBackend;
  draft: Draft;
  /** Replaces the config built from the backend's calibration. */
  config?: PipelineConfig;
  engine?: EngineRun;
  choiceMode?: ChoiceMode;
  redraftMode?: RedraftMode;
  lastResort?: LastResortMode;
  limits?: Partial<PipelineLimits>;
  signal?: AbortSignal;
  now?: () => number;
  onStage?: (stage: PipelineStage) => void;
  /** In-process only. Receives the full outcome. */
  observe?: (outcome: PipelineOutcome) => void;
};

export type PipelineInput = {
  question: string;
  candidates: readonly Candidate[];
  unit: (label: string) => CorpusUnit | EngineUnit | undefined;
};

type Stage = NonNullable<PipelineOutcome["failure"]>["stage"];
type Marked = { halt?: unknown; fatal?: unknown; pending?: unknown; kind?: unknown; statusCode?: unknown; status?: unknown };

/** A stop raised by the offline runner. It passes through untouched. */
export const isHalt = (e: unknown): boolean => !!e && typeof e === "object" && !!((e as Marked).halt || (e as Marked).fatal || (e as Marked).pending);

export function emptyResult(stage: string, reason: string, cls = "INTEGRATION"): EngineResult {
  return { served: false, state: "withheld", stage, reason, cls, chosen: null, relation: null, p: null, answer: "", calls: 0, bad: 0, decisions: 0, tokens: 0, decisionFailed: false, redrafted: 0, repaired: 0, dropped: 0, sentences: 0, codes: [], responds: null, trace: [], style: null };
}

export function failedOutcome(kind: FailureKind, stage: Stage = "setup"): PipelineOutcome {
  return { result: emptyResult(stage, kind), candidates: [], choice: null, usage: { drafts: 0, decisions: 0, decisionTokens: 0, draftChars: 0, elapsedMs: 0 }, failure: { kind, stage, status: null } };
}

const chars = (s: string) => (s.length <= MAX_CANDIDATE_CHARS ? s.length : Array.from(s).length);

/** Join a candidate list to its units. Null when the list breaks the contract. */
export function engineCandidates(candidates: readonly Candidate[], unit: PipelineInput["unit"]): EngineUnit[] | null {
  if (!Array.isArray(candidates) || candidates.length > MAX_CANDIDATES) return null;
  const out: EngineUnit[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (!c || typeof c.label !== "string" || typeof c.text !== "string" || chars(c.text) > MAX_CANDIDATE_CHARS || seen.has(c.label)) return null;
    seen.add(c.label);
    const u = unit(c.label);
    if (!u || typeof u.text !== "string") return null;
    const e: EngineUnit = { label: u.label, heading: u.heading ?? "", path: u.path ?? [], corpus: u.corpus, text: u.text };
    if (c.text && u.text.includes(c.text)) e.excerpt = c.text;
    out.push(e);
  }
  return out;
}

class Bound extends Error {
  readonly halt = "bound";
  constructor(readonly kind: FailureKind) { super(kind); }
}

function draftFailure(e: unknown): { kind: FailureKind; status: number | null } {
  const m = (e ?? {}) as Marked;
  const raw = m.statusCode ?? m.status;
  const status = typeof raw === "number" && raw > 0 ? raw : null;
  if (m.kind === "rate_limited" || status === 429) return { kind: "rate_limited", status };
  if (m.kind === "configuration") return { kind: "not_configured", status };
  if (m.kind === "timeout" || (e as { name?: string } | null)?.name === "AbortError") return { kind: "timeout", status };
  return { kind: "unavailable", status };
}

export function decisionFailureKind(error: unknown): FailureKind {
  if (error === "rate_limited") return "rate_limited";
  if (error === "timeout") return "timeout";
  if (error === "too_large") return "budget";
  if (error === "disabled") return "disabled";
  if (error === "malformed" || error === "missing_answers" || error === "missing" || error === "bad_request") return "data_invalid";
  return "unavailable";
}

export async function runPipeline(input: PipelineInput, deps: PipelineDeps): Promise<PipelineOutcome> {
  const now = deps.now ?? Date.now;
  const started = now();
  const limits: PipelineLimits = { ...ROUTE_LIMITS, ...deps.limits };
  const usage = { drafts: 0, decisions: 0, decisionTokens: 0, draftChars: 0, elapsedMs: 0 };
  const finish = (o: PipelineOutcome) => { o.usage.elapsedMs = Math.max(0, now() - started); deps.observe?.(o); return o; };
  const early = (kind: FailureKind) => finish(failedOutcome(kind));

  let config: PipelineConfig;
  const backend = deps.backend;
  if (!backend || typeof backend.model !== "string" || !backend.model || typeof backend.decide !== "function") return early("not_configured");
  try { config = deps.config ?? pipelineConfig(backend.calibration); } catch { return early("data_invalid"); }
  const estimateOf = backend.estimateTokens ?? estimateDecisionTokens;
  const choiceMode = deps.choiceMode ?? CHOICE_MODE;
  const redraftMode = deps.redraftMode ?? REDRAFT_MODE;
  const lastResort = deps.lastResort ?? "off";
  if ((choiceMode !== "full" && choiceMode !== "staged") || !config.engine.redraftModes.includes(redraftMode) || !config.engine.lastResort.includes(lastResort)) return early("not_configured");
  if (typeof input.question !== "string" || !input.question.trim() || input.question.length > limits.maxQuestionChars) return early("invalid_question");
  const candidates = engineCandidates(input.candidates, input.unit);
  if (!candidates) return early("data_invalid");
  const labels = candidates.map((c) => c.label);

  let stage: Stage = "choice";
  let bound: Bound | null = null;
  let halted: unknown = null;
  let lastDecisionError: { error: string; status: number | null } | null = null;
  let draftError: { kind: FailureKind; status: number | null } | null = null;
  let choice: ChoiceInfo | null = null;
  let shown: PipelineStage | null = null;
  const show = (s: PipelineStage) => { if (shown !== s) { shown = s; deps.onStage?.(s); } };
  const stop = (kind: FailureKind): never => { bound ??= new Bound(kind); throw bound; };
  const guard = () => {
    if (bound) throw bound;
    if (halted) throw halted;
    if (deps.signal?.aborted || now() - started >= limits.totalMs) stop("timeout");
  };

  const bounded = async <T,>(work: () => Promise<T>, ms: number): Promise<T> => {
    const left = Math.min(ms, limits.totalMs - (now() - started));
    if (!Number.isFinite(left)) return work();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const limit = new Promise<never>((_, reject) => {
      onAbort = () => { bound ??= new Bound("timeout"); reject(bound); };
      timer = setTimeout(onAbort, Math.max(0, left));
      deps.signal?.addEventListener("abort", onAbort, { once: true });
    });
    try { return await Promise.race([work(), limit]); }
    finally { clearTimeout(timer); if (onAbort) deps.signal?.removeEventListener("abort", onAbort); }
  };

  const decide: Decide = async (text, questions, tag) => {
    guard();
    if (usage.decisions >= limits.maxDecisions) stop("budget");
    const estimate = estimateOf({ input: text, questions });
    if (!(estimate >= 0) || estimate > limits.maxDecisionRequestTokens || usage.decisionTokens + estimate > limits.maxDecisionTokens) stop("budget");
    let reply: DecisionReply;
    try { reply = await bounded(() => backend.decide(text, questions, tag), limits.decisionTimeoutMs); }
    catch (e) {
      if (isHalt(e)) { if (!(e instanceof Bound)) halted = e; throw e; }
      reply = { ok: false, error: "unavailable", requests: 1, tokens: 0 };
    }
    usage.decisions += Number.isInteger(reply?.requests) ? reply.requests! : 1;
    usage.decisionTokens += Number.isFinite(reply?.tokens) ? reply.tokens! : 0;
    if (!reply?.ok) lastDecisionError = { error: String(reply?.error ?? "unavailable"), status: reply?.status || null };
    return reply;
  };

  const draft: Draft = async (req) => {
    guard();
    if (usage.drafts >= Math.min(limits.maxDrafts, MAX_DRAFTS)) stop("budget");
    const size = String(req?.systemInstruction ?? "").length + String(req?.prompt ?? "").length;
    if (usage.draftChars + size > limits.maxDraftChars) stop("budget");
    usage.drafts++; usage.draftChars += size;
    stage = "draft"; show("answering");
    try { return await bounded(() => deps.draft(req), limits.draftTimeoutMs); }
    catch (e) {
      if (isHalt(e)) { if (!(e instanceof Bound)) halted = e; throw e; }
      const kind = (e as Marked | null)?.kind;
      if (kind !== "parse" && kind !== "cut") draftError = draftFailure(e);
      throw e;
    }
  };

  const adapter = makeAdapter(config.decision, decide, config.decision.hooks ? hooks : {}, {
    staged: choiceMode === "staged" ? config.staged : null,
    observe: (info) => { choice = info; },
  });
  const checking = (f: typeof adapter.check): typeof adapter.check => (arg) => { guard(); stage = "check"; show("validating"); return f(arg); };

  const fail = (kind: FailureKind, status: number | null, base?: EngineResult) => {
    const result = { ...(base ?? emptyResult(stage, kind)), served: false, state: "withheld", answer: "", style: null };
    delete result.lastResort;
    return finish({ result, candidates: labels, choice, usage, failure: { kind, stage, status } });
  };

  let result: EngineResult;
  try {
    guard();
    if (candidates.length) show("selecting");
    result = await (deps.engine ?? runEngine)({ question: input.question, candidates }, {
      choose: adapter.choose,
      check: checking(adapter.check),
      ...(adapter.diagnose ? { diagnose: checking(adapter.diagnose) } : {}),
      decide,
      draft,
      policy: { ...adapter.policy, redraftMode, lastResort },
    });
  } catch (e) {
    if (halted) throw halted;
    if (bound) return fail((bound as Bound).kind, null);
    if (isHalt(e)) throw e;
    const d = draftError as { kind: FailureKind; status: number | null } | null;
    return d ? fail(d.kind, d.status) : fail("internal", null);
  }
  // An engine that swallowed a stop still cannot serve.
  if (halted) throw halted;
  if (bound) return fail((bound as Bound).kind, null, result);
  const d = draftError as { kind: FailureKind; status: number | null } | null;
  if (d) return fail(d.kind, d.status, result);
  if (!result || typeof result !== "object" || typeof result.served !== "boolean") return fail("internal", null);
  if (deps.signal?.aborted) return fail("timeout", null, result);

  const de = lastDecisionError as { error: string; status: number | null } | null;
  if (result.decisionFailed || de) {
    const why = de?.error ?? String(result.reason ?? "").replace(/^decision_/, "");
    return fail(decisionFailureKind(why), de?.status ?? null, { ...result, decisionFailed: true });
  }
  if (result.served) {
    const close = result.style === "close";
    if (typeof result.answer !== "string" || !result.answer.trim() || !result.chosen || !labels.includes(result.chosen)
      || usage.drafts === 0 || (close && lastResort !== "on")) return fail("internal", null, result);
  }
  const out: EngineResult = { ...result, style: result.served ? (result.style ?? "plain") : null };
  if (!out.served) out.answer = "";
  if (lastResort === "off") delete out.lastResort;
  return finish({ result: out, candidates: labels, choice, usage, failure: null });
}
