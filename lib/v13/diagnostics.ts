/** Public diagnostics for the decision pipeline: counts and fixed codes only. */
import type { FailureKind, PipelineOutcome } from "./types";

/**
 * Reason codes an engine manifest may add. Review each one when an engine is installed and list it here;
 * a manifest reason that is not listed shows as "other".
 */
export const REVIEWED_ENGINE_REASONS: readonly string[] = Object.freeze(["limit_unplaced", "unchanged"]);

const REASONS = new Set([
  "served", "no_candidates", "none_chosen", "relation_refused", "bad_malformed", "bad_too_many_sentences", "empty_draft",
  "not_responsive", "claim_redraft", "claim_reject", "reclaim_redraft", "reclaim_reject", "redraft_bad", "redraft_omitted",
  "limit_lost", "dependency", "repeat", "empty", "invalid_citation",
  "unknown_limb", "not_prose", "fragment", "number", "pointer",
  ...REVIEWED_ENGINE_REASONS,
]);
/** Existing route codes for an answer withheld after the engine served it. */
export type WithholdCode = "invalid_citation" | "ungrounded_mentions" | "unverified_quote" | "validation_rejected";
const WITHHELD = new Set<string>(["invalid_citation", "ungrounded_mentions", "unverified_quote", "validation_rejected"]);
const FAILURES = new Set<string>(["disabled", "not_configured", "corpus_unavailable", "data_invalid", "invalid_question", "rate_limited", "unavailable", "timeout", "budget", "internal"]);
const STAGES = new Set(["setup", "search", "choice", "draft", "check", "diagnose", "redraft", "recheck", "last_resort", "done"]);

export type PipelineDiagnostics = {
  outcome: "served" | "withheld" | "unavailable";
  stage: string;
  code: string;
  mode: "full" | "staged" | "none";
  stoppedEarly: boolean;
  candidates: number;
  scored: number;
  reached: number;
  decisions: number;
  decisionTokens: number;
  drafts: number;
  sentences: number;
  redrafted: number;
  repaired: number;
  dropped: number;
  elapsedMs: number;
};

const count = (v: unknown, max = 999) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(max, Math.floor(v)) : 0);
const fixed = (v: unknown, set: Set<string>) => (typeof v === "string" && set.has(v) ? v : "other");

export function pipelineDiagnostics(o: PipelineOutcome, override?: { code: WithholdCode }): PipelineDiagnostics {
  const r = o.result;
  const contest = r.contest as { reached?: unknown } | undefined;
  const failure: FailureKind | undefined = o.failure?.kind;
  return {
    outcome: failure ? "unavailable" : r.served && !override ? "served" : "withheld",
    stage: fixed(failure ? o.failure!.stage : r.stage, STAGES),
    code: failure ? fixed(failure, FAILURES) : (override ? fixed(override.code, WITHHELD) : fixed(r.reason, REASONS)),
    mode: o.choice?.mode === "full" || o.choice?.mode === "staged" ? o.choice.mode : "none",
    stoppedEarly: o.choice?.stoppedEarly === true,
    candidates: count(o.candidates.length),
    scored: count(o.choice?.scores.length),
    reached: count(contest?.reached),
    decisions: count(o.usage.decisions),
    decisionTokens: count(o.usage.decisionTokens, 999_999),
    drafts: count(o.usage.drafts),
    sentences: count(r.sentences),
    redrafted: count(r.redrafted),
    repaired: count(r.repaired),
    dropped: count(r.dropped),
    elapsedMs: count(o.usage.elapsedMs, 999_999),
  };
}
