/**
 * One question through choice, drafting and checking. The answer route and the offline runner both call
 * runPipeline. Nothing here logs or stores a question, an answer or a prompt.
 */
import { makeAdapter } from "./adapter.mjs";
import * as hooks from "./hooks.mjs";
import { runEngine, usableRelation } from "./engine";
import { passageIn, passageOf, pickRequest, quotePlan, quotedAnswer, readPick } from "./quote-only";
import { unitRules, unitRulesOn, type UnitRules, type UnitRulesOption } from "./unit-rules";
import { CHOICE_MODE, FALLBACK_DECISIONS, MAX_CANDIDATE_CHARS, MAX_CANDIDATES, MAX_DRAFTS, REDRAFT_MODE, REPLAY_CANDIDATE_CHARS, ROUTE_LIMITS, pipelineConfig, type PipelineConfig, type PipelineLimits } from "./config";
import { Coverage } from "./coverage";
import { estimateDecisionTokens } from "./decision";
import { retryableDecision, retryableDraft } from "./retry";
import type { Candidate, ChoiceInfo, ChoiceMode, CorpusUnit, Decide, DecisionBackend, DecisionReply, Draft, EngineIo, EngineResult, EngineRun, EngineUnit, FailureKind, LastResortMode, PipelineFailure, PipelineOutcome, RedraftMode } from "./types";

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
  /** Called before the full list is scored after a first stage that did not settle the choice. */
  onFallback?: () => void;
  /** In-process only. Receives the full outcome. */
  observe?: (outcome: PipelineOutcome) => void;
  /**
   * Set only by the answer route. The pipeline then owns one retry of each decision and draft after HTTP 500,
   * 502, 503 or 504. Each attempt keeps its own time limit, and a retry starts only inside the limits for the question.
   * A caller that retries by itself, such as the offline runner, leaves this out.
   */
  retry?: PipelineRetry;
  /** For replaying older recordings only: turns off the excluded and quote-only lists and keeps the earlier limit on candidate text. The answer route never sets it. */
  unitRules?: UnitRulesOption;
};

export type PipelineRetry = {
  decisionDelayMs: number;
  draftDelayMs: number;
  /** Least time that must remain after the delay for a retry to start. */
  minLeftMs: number;
  /** Extra time allowed around one decision attempt for admission, which may wait. */
  admissionMs: number;
  onRetry?: () => void;
};

export type PipelineInput = {
  question: string;
  candidates: readonly Candidate[];
  unit: (label: string) => CorpusUnit | EngineUnit | undefined;
};

type Stage = PipelineFailure["stage"];
type Marked = { halt?: unknown; fatal?: unknown; pending?: unknown; kind?: unknown; statusCode?: unknown; status?: unknown };

/** A stop raised by the offline runner. It passes through untouched. */
export const isHalt = (e: unknown): boolean => !!e && typeof e === "object" && !!((e as Marked).halt || (e as Marked).fatal || (e as Marked).pending);

export function emptyResult(stage: string, reason: string, cls = "INTEGRATION"): EngineResult {
  return { served: false, state: "withheld", stage, reason, cls, chosen: null, relation: null, p: null, answer: "", calls: 0, bad: 0, decisions: 0, tokens: 0, decisionFailed: false, redrafted: 0, repaired: 0, dropped: 0, sentences: 0, codes: [], responds: null, trace: [], style: null };
}

export function failedOutcome(kind: FailureKind, stage: Stage = "setup"): PipelineOutcome {
  return { result: emptyResult(stage, kind), candidates: [], choice: null, usage: { drafts: 0, decisions: 0, decisionTokens: 0, draftChars: 0, elapsedMs: 0 }, failure: { kind, stage, status: null } };
}

const chars = (s: string, max: number) => (s.length <= max ? s.length : Array.from(s).length);

/** Join a candidate list to its units. Null when the list breaks the contract. */
export function engineCandidates(candidates: readonly Candidate[], unit: PipelineInput["unit"], rules?: UnitRulesOption): EngineUnit[] | null {
  const max = unitRulesOn(rules) ? MAX_CANDIDATE_CHARS : REPLAY_CANDIDATE_CHARS;
  if (!Array.isArray(candidates) || candidates.length > MAX_CANDIDATES) return null;
  const out: EngineUnit[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (!c || typeof c.label !== "string" || typeof c.text !== "string" || chars(c.text, max) > max || seen.has(c.label)) return null;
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

/** Ends the engine's run once a quote-only unit is chosen. */
class Divert extends Error { readonly halt = "quote_only"; constructor() { super("quote_only"); } }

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

type Taped = { kind: string; sig: string; before: NonNullable<PipelineOutcome["lastResortUsage"]>; value?: unknown; threw?: boolean; error?: unknown };
const copy = <T,>(v: T): T => (v === undefined ? v : structuredClone(v));
function signature(kind: string, a: unknown[]): string {
  const x = (a[0] ?? {}) as { question?: unknown; candidates?: EngineUnit[]; unit?: EngineUnit; claims?: Array<{ text?: unknown }>; answer?: unknown; prompt?: unknown; systemInstruction?: unknown };
  if (kind === "choose") return JSON.stringify([x.question, Array.isArray(x.candidates) ? x.candidates.map((c) => c?.label) : null]);
  if (kind === "check" || kind === "diagnose") return JSON.stringify([x.question, x.unit?.label, Array.isArray(x.claims) ? x.claims.map((c) => c?.text) : null, x.answer]);
  if (kind === "draft") return JSON.stringify([x.systemInstruction, x.prompt]);
  return JSON.stringify(a);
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
  let rules: UnitRules | null;
  try { config = deps.config ?? pipelineConfig(backend.calibration); rules = unitRulesOn(deps.unitRules) ? unitRules() : null; } catch { return early("data_invalid"); }
  const estimateOf = backend.estimateTokens ?? estimateDecisionTokens;
  const choiceMode = deps.choiceMode ?? CHOICE_MODE;
  const redraftMode = deps.redraftMode ?? REDRAFT_MODE;
  const lastResort = deps.lastResort ?? "off";
  if ((choiceMode !== "full" && choiceMode !== "staged") || !config.engine.redraftModes.includes(redraftMode) || !config.engine.lastResort.includes(lastResort)) return early("not_configured");
  if (typeof input.question !== "string" || !input.question.trim() || input.question.length > limits.maxQuestionChars) return early("invalid_question");
  const joined = engineCandidates(input.candidates, input.unit, deps.unitRules);
  if (!joined) return early("data_invalid");
  const excluded = (l: unknown) => !!rules && typeof l === "string" && rules.excluded.has(l);
  const quoteOnly = (l: unknown) => !!rules && typeof l === "string" && rules.quoteOnly.has(l);
  const candidates = rules ? joined.filter((c, i) => !excluded(c.label) && !excluded(input.candidates[i].label)) : joined;
  const labels = candidates.map((c) => c.label);

  let stage: Stage = "choice";
  let bound: Bound | null = null;
  let halted: unknown = null;
  let lastDecisionError: { error: string; status: number | null } | null = null;
  let draftError: { kind: FailureKind; status: number | null } | null = null;
  let choice: ChoiceInfo | null = null;
  let fellBack = false;
  let shown: PipelineStage | null = null;
  let calls = 0;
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

  const retry = deps.retry;
  const roomToRetry = (delay: number) => !!retry && !deps.signal?.aborted && limits.totalMs - (now() - started) >= delay + retry.minLeftMs;
  const delay = async (ms: number) => {
    await bounded(() => new Promise<void>((resolve) => { setTimeout(resolve, Math.max(0, ms)); }), Infinity);
    guard();
  };
  const attemptDecision = async (text: string, questions: Parameters<Decide>[1], tag: string): Promise<DecisionReply> => {
    try { return await bounded(() => backend.decide(text, questions, tag), limits.decisionTimeoutMs + retry!.admissionMs); }
    catch (e) {
      if (isHalt(e)) { if (!(e instanceof Bound)) halted = e; throw e; }
      return { ok: false, error: "unavailable", requests: 1, tokens: 0 };
    }
  };
  const decideRetrying = async (text: string, questions: Parameters<Decide>[1], tag: string, estimate: number): Promise<DecisionReply> => {
    const first = await attemptDecision(text, questions, tag);
    if (!retryableDecision(first)) return first;
    // The failed attempt is charged its estimate, so that both attempts fit the limits.
    const spent = Math.max(estimate, Number.isFinite(first.tokens) ? first.tokens! : 0);
    if (usage.decisions + 1 >= limits.maxDecisions || usage.decisionTokens + spent + estimate > limits.maxDecisionTokens || !roomToRetry(retry!.decisionDelayMs)) return first;
    await delay(retry!.decisionDelayMs);
    retry!.onRetry?.();
    const second = await attemptDecision(text, questions, tag);
    const sent = Number.isInteger(second?.requests) ? second.requests! : 1;
    return { ...second, ok: second?.ok === true, requests: 1 + sent, tokens: spent + (Number.isFinite(second?.tokens) ? second.tokens! : 0) };
  };

  const decide: Decide = async (text, questions, tag) => {
    guard();
    if (usage.decisions >= limits.maxDecisions) stop("budget");
    const estimate = estimateOf({ input: text, questions });
    if (!(estimate >= 0) || estimate > limits.maxDecisionRequestTokens || usage.decisionTokens + estimate > limits.maxDecisionTokens) stop("budget");
    let reply: DecisionReply;
    if (retry) reply = await decideRetrying(text, questions, tag, estimate);
    else
    try { reply = await bounded(() => backend.decide(text, questions, tag), limits.decisionTimeoutMs); }
    catch (e) {
      if (isHalt(e)) { if (!(e instanceof Bound)) halted = e; throw e; }
      reply = { ok: false, error: "unavailable", requests: 1, tokens: 0 };
    }
    calls++;
    usage.decisions += Number.isInteger(reply?.requests) ? reply.requests! : 1;
    usage.decisionTokens += Number.isFinite(reply?.tokens) ? reply.tokens! : 0;
    if (!reply?.ok) lastDecisionError = { error: String(reply?.error ?? "unavailable"), status: reply?.status || null };
    return reply;
  };

  const attemptDraft = (req: Parameters<Draft>[0]) => bounded(() => deps.draft(req), limits.draftTimeoutMs);
  const draftRetrying = async (req: Parameters<Draft>[0], size: number): Promise<unknown> => {
    try { return await attemptDraft(req); }
    catch (e) {
      if (isHalt(e) || !retryableDraft(e) || usage.draftChars + size > limits.maxDraftChars || !roomToRetry(retry!.draftDelayMs)) throw e;
    }
    await delay(retry!.draftDelayMs);
    usage.draftChars += size;
    retry!.onRetry?.();
    return attemptDraft(req);
  };

  const draft: Draft = async (req) => {
    guard();
    if (usage.drafts >= Math.min(limits.maxDrafts, MAX_DRAFTS)) stop("budget");
    const size = String(req?.systemInstruction ?? "").length + String(req?.prompt ?? "").length;
    if (usage.draftChars + size > limits.maxDraftChars) stop("budget");
    usage.drafts++; usage.draftChars += size; calls++;
    stage = "draft"; show("answering");
    try { return await (retry ? draftRetrying(req, size) : attemptDraft(req)); }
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
    onFallback: () => {
      if (fellBack) return;
      fellBack = true;
      limits.maxDecisions += FALLBACK_DECISIONS;
      deps.onFallback?.();
    },
  });
  const coverage = new Coverage(input.question, candidates.map((c) => ({ ...c })));
  const checking = (f: EngineIo["check"]): EngineIo["check"] => (arg) => { guard(); stage = "check"; show("validating"); return f(arg); };
  const choose: EngineIo["choose"] = async (arg) => { const v = await adapter.choose(arg); coverage.choice(arg, v); return v; };
  const check: EngineIo["check"] = checking(async (arg) => {
    const seen = { ...arg, claims: Array.isArray(arg?.claims) ? arg.claims.map((c: { text?: unknown }) => ({ text: c?.text })) : arg?.claims };
    const v = await adapter.check(arg);
    coverage.check(seen, v);
    return v;
  });

  // With a last resort in play, remember each step so the plain path can be told apart from it.
  const tape: Taped[] = [];
  const taped = <A extends unknown[], R>(kind: string, f: (...a: A) => Promise<R>) => {
    if (lastResort === "off") return f;
    return async (...a: A): Promise<R> => {
      const t: Taped = { kind, sig: signature(kind, a), before: { drafts: usage.drafts, decisions: usage.decisions, decisionTokens: usage.decisionTokens, draftChars: usage.draftChars, callsBefore: calls } };
      tape.push(t);
      try { const v = await f(...a); t.value = copy(v); return v; }
      catch (e) { t.threw = true; t.error = e; throw e; }
    };
  };
  // With a quote-only unit on offer, the engine does nothing before the choice and nothing after such a choice.
  const held = candidates.some((c) => quoteOnly(c.label));
  let chose = false;
  let diverted: { unit: EngineUnit; reply: Record<string, unknown>; stop: Divert } | null = null;
  const chooseHeld: EngineIo["choose"] = async (arg) => {
    if (diverted) throw diverted.stop;
    const v = await choose(arg);
    chose = true;
    if (v && !v.failed && quoteOnly(v.label)) {
      const unit = candidates.find((c) => c.label === v.label);
      if (!unit) return stop("internal");
      diverted = { unit: copy(unit), reply: copy(v), stop: new Divert() };
      throw diverted.stop;
    }
    return v;
  };
  const after = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => !held ? f : async (...a: A): Promise<R> => {
    if (diverted) throw diverted.stop;
    if (!chose) stop("internal");
    return f(...a);
  };
  const io: EngineIo = {
    choose: taped("choose", held ? chooseHeld : choose),
    check: taped("check", after(check)),
    ...(adapter.diagnose ? { diagnose: taped("diagnose", after(checking(adapter.diagnose))) } : {}),
    decide: taped("decide", after(decide)),
    draft: taped("draft", after(draft)),
    policy: { ...adapter.policy, redraftMode, lastResort },
  };
  const engine = deps.engine ?? runEngine;

  /**
   * Where the plain path ended: the engine again with the last resort off, answered from the steps already
   * taken. Null when that run does not follow the same steps or does not end withheld.
   */
  const plainPath = async (): Promise<{ result: EngineResult; at: number } | null> => {
    if (lastResort === "off" || !config.engine.lastResort.includes("off") || usage.drafts === 0 || diverted) return null;
    let at = 0, off = false;
    const again = (kind: string) => async (...a: unknown[]) => {
      const t = tape[at];
      if (off || !t || t.kind !== kind || t.sig !== signature(kind, a)) { off = true; throw new Bound("internal"); }
      at++;
      if (t.threw) throw t.error;
      return copy(t.value);
    };
    try {
      const r = await engine({ question: input.question, candidates: copy(candidates) }, {
        choose: again("choose"), check: again("check"), ...(adapter.diagnose ? { diagnose: again("diagnose") } : {}),
        decide: again("decide"), draft: again("draft"), policy: { ...adapter.policy, redraftMode, lastResort: "off" },
      } as EngineIo);
      return !off && r && typeof r === "object" && r.served === false && !r.decisionFailed ? { result: r, at } : null;
    } catch { return null; }
  };
  const spentAfter = (at: number): NonNullable<PipelineOutcome["lastResortUsage"]> => {
    const b = tape[at]?.before ?? { ...usage, callsBefore: calls };
    return { drafts: usage.drafts - b.drafts, decisions: usage.decisions - b.decisions, decisionTokens: usage.decisionTokens - b.decisionTokens, draftChars: usage.draftChars - b.draftChars, callsBefore: b.callsBefore };
  };

  const fail = async (kind: FailureKind, status: number | null, base?: EngineResult): Promise<PipelineOutcome> => {
    const failure = { kind, stage, status };
    const plain = await plainPath();
    if (plain && (plain.at < tape.length || base?.lastResort?.tried)) {
      const spent = spentAfter(plain.at);
      const lastResortInfo = { tried: true, passed: false, reason: kind, answer: "", calls: spent.drafts, decisions: spent.decisions, tokens: spent.decisionTokens, after: plain.result.reason, failure };
      // A failure inside a shadow last resort leaves the plain outcome as it was.
      if (lastResort === "shadow") return finish({ result: { ...plain.result, answer: "", style: null, lastResort: lastResortInfo }, candidates: labels, choice, usage, failure: null, lastResortUsage: spent });
      return finish({ result: { ...plain.result, served: false, state: "withheld", answer: "", style: null, lastResort: lastResortInfo }, candidates: labels, choice, usage, failure, lastResortUsage: spent });
    }
    const result = { ...(base ?? { ...emptyResult(stage, kind), chosen: coverage.chosen }), served: false, state: "withheld", answer: "", style: null };
    delete result.lastResort;
    return finish({ result, candidates: labels, choice, usage, failure });
  };

  /** The whole of what follows the choice of a quote-only unit. */
  const quote = async ({ unit, reply }: { unit: EngineUnit; reply: Record<string, unknown> }): Promise<EngineResult> => {
    const res: EngineResult = { ...emptyResult("choice", ""), p: Number.isFinite(reply.p) ? reply.p as number : null };
    if (reply.modelRelation) res.modelRelation = reply.modelRelation;
    if (reply.contest && typeof reply.contest === "object") res.contest = reply.contest;
    if (lastResort !== "off") res.lastResort = { tried: false, passed: false, reason: "not_eligible", answer: "", calls: 0 };
    const end = (o: Partial<EngineResult>) => Object.assign(res, { calls: usage.drafts, decisions: usage.decisions, tokens: usage.decisionTokens }, o);
    const noDecision = (at: string, why: unknown) => end({ stage: at, reason: "decision_" + String(why), cls: "INTEGRATION", decisionFailed: true });
    if (coverage.chosen !== unit.label) return stop("internal");
    if (!usableRelation(reply.relation)) return noDecision("choice", "unknown_relation");
    res.chosen = unit.label; res.relation = reply.relation;

    const plan = quotePlan(unit);
    if (!plan) return end({ stage: "draft", reason: "fragment", cls: "INTEGRATION" });
    let ids: string[] = [];
    if ("entries" in plan) {
      let raw: unknown;
      try { raw = await draft(pickRequest(input.question, unit, plan)); }
      catch (e) { if ((e as Marked | null)?.kind !== "parse") throw e; }
      const pick = readPick(raw, plan);
      if ("reason" in pick) return end(pick.reason === "empty_draft" ? { stage: "draft", reason: pick.reason, cls: "ANSWER" } : { stage: "draft", reason: pick.reason, cls: "MODEL", bad: 1 });
      ids = pick.ids;
    }
    const passage = passageOf(plan, ids);
    if (!passage) return stop("internal");
    res.sentences = Math.max(1, ids.length);
    const v = await check({ question: input.question, unit: copy(unit), relation: reply.relation, claims: [], answer: passage });
    if (v.failed) return noDecision("check", v.failed);
    const verdict = v.responds as { p?: unknown; ok?: unknown } | undefined;
    if (!verdict || typeof verdict.ok !== "boolean" || !Array.isArray(v.claims) || v.claims.length) return noDecision("check", "missing");
    res.responds = typeof verdict.p === "number" ? verdict.p : null;
    if (!verdict.ok) return end({ stage: "check", reason: "not_responsive", cls: "ANSWER" });
    delete res.cls;
    if (res.lastResort) res.lastResort.reason = "not_needed";
    return end({ served: true, state: "served", stage: "done", reason: "served", answer: quotedAnswer(passage, unit.label), style: "quote" });
  };
  const own = new Map(candidates.map((c) => [c.label, { label: c.label, text: c.text }]));

  let result: EngineResult;
  try {
    guard();
    if (candidates.length) show("selecting");
    try {
      result = await engine({ question: input.question, candidates: lastResort === "off" ? candidates : copy(candidates) }, io);
    } catch (e) {
      if (!diverted || (isHalt(e) && !(e instanceof Divert))) throw e;
      result = emptyResult("choice", "");
    }
    if (diverted) {
      if (halted) throw halted;
      guard();
      result = await quote(diverted);
    }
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
  const inner = result.lastResort?.tried && !result.lastResort.passed ? /^decision_(.*)$/.exec(String(result.lastResort.reason ?? "")) : null;
  if (result.decisionFailed || de || inner) {
    const why = de?.error ?? inner?.[1] ?? String(result.reason ?? "").replace(/^decision_/, "");
    return fail(decisionFailureKind(why), de?.status ?? null, { ...result, decisionFailed: true });
  }
  // Whatever produced the text: no excluded unit, and for a quote-only unit only an allowed passage.
  const named = [result.chosen, coverage.chosen];
  if (named.some(excluded)) return fail("internal", null);
  const quoting = named.some(quoteOnly);
  if (quoting || result.style === "quote") {
    if (result.lastResort?.tried || result.lastResort?.answer) return fail("internal", null, result);
    if (result.served) {
      const u = typeof result.chosen === "string" ? own.get(result.chosen) : undefined;
      const passage = u && quoteOnly(u.label) ? passageIn(result.answer, u) : null;
      if (!diverted || result.style !== "quote" || result.state !== "served" || passage === null || !coverage.responded(result.chosen, passage)) return fail("internal", null, result);
      return finish({ result, candidates: labels, choice, usage, failure: null });
    }
  }
  if (result.served) {
    const close = result.style === "close";
    if (typeof result.answer !== "string" || !result.answer.trim() || !result.chosen || !labels.includes(result.chosen)
      || usage.drafts === 0 || (close && lastResort !== "on") || !coverage.covers(result.chosen, result.answer)) return fail("internal", null, result);
  }
  const out: EngineResult = { ...result, style: result.served ? (result.style ?? "plain") : null };
  if (!out.served) out.answer = "";
  if (lastResort === "off") delete out.lastResort;
  if (out.lastResort?.tried) {
    const lr = out.lastResort;
    if (lr.passed && !coverage.covers(out.chosen, lr.answer)) return fail("internal", null, result);
    const plain = await plainPath();
    if (plain) {
      const spent = spentAfter(plain.at);
      out.lastResort = { ...lr, calls: spent.drafts, decisions: spent.decisions, tokens: spent.decisionTokens, after: plain.result.reason };
      return finish({ result: out, candidates: labels, choice, usage, failure: null, lastResortUsage: spent });
    }
  }
  return finish({ result: out, candidates: labels, choice, usage, failure: null });
}
