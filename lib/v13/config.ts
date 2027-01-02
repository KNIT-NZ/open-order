import variant from "./config/variant.json";
import manifest from "./config/engine.json";
import { validate, validateStaged, withVariant, type ResolvedConfig, type StagedPolicy } from "./adapter.mjs";
import type { AiProviderId } from "@/lib/ai/types";
import type { ChoiceMode, DecisionCalibration, EngineManifest, LastResortMode, RedraftMode } from "./types";

/**
 * How candidates are scored. "staged" scores the first few alone and takes a clear winner; otherwise it drops
 * those scores and runs the full choice. Change this one constant to "full" to score the whole list at once.
 */
export const CHOICE_MODE: ChoiceMode = "staged";
export const REDRAFT_MODE: RedraftMode = "v13";
/** The route never serves or tries a last-resort draft. */
export const ROUTE_LAST_RESORT: LastResortMode = "off";

/** The provider drafting was measured on. No other provider may draft. */
export const DRAFT_PROVIDER: AiProviderId = "gemini";

export const MAX_CANDIDATES = 40;
export const MAX_CANDIDATE_CHARS = 2700;
/** The limit before long units were shown with more text. The replay opt-out keeps it. */
export const REPLAY_CANDIDATE_CHARS = 1350;
/** Contract limit on draft calls for one question. */
export const MAX_DRAFTS = 3;

export type PipelineLimits = {
  maxQuestionChars: number;
  maxDrafts: number;
  maxDecisions: number;
  /** Decision input tokens for one question, counting the estimate of the request about to be sent. */
  maxDecisionTokens: number;
  maxDecisionRequestTokens: number;
  /** Characters of system text and prompt over all drafts of one question. */
  maxDraftChars: number;
  decisionTimeoutMs: number;
  draftTimeoutMs: number;
  totalMs: number;
};

export const ROUTE_LIMITS: PipelineLimits = {
  maxQuestionChars: 2000,
  maxDrafts: MAX_DRAFTS,
  maxDecisions: 12,
  maxDecisionTokens: 60_000,
  maxDecisionRequestTokens: 30_000,
  maxDraftChars: 240_000,
  decisionTimeoutMs: 20_000,
  draftTimeoutMs: 60_000,
  totalMs: 150_000,
};

/**
 * Hard ceiling on decision requests for one question in the route. An engine manifest cannot raise it:
 * an engine that may need more is not run there.
 */
export const ROUTE_DECISION_CEILING = 12;

/**
 * Decision requests added to one question's limit when staged choice falls back to the full list, so that
 * what follows the choice keeps the room it has in full choice.
 */
export const FALLBACK_DECISIONS = 1;

/** Decision requests the route allows one question. Null when the engine may need more than the ceiling. */
export function routeDecisions(engine: EngineManifest, asked?: number): number | null {
  if (asked !== undefined) return Math.min(asked, ROUTE_DECISION_CEILING);
  if (engine.worstCase.decisions > ROUTE_DECISION_CEILING) return null;
  return Math.min(ROUTE_DECISION_CEILING, Math.max(ROUTE_LIMITS.maxDecisions, engine.worstCase.decisions));
}

export type PipelineConfig = { decision: ResolvedConfig; staged: StagedPolicy; engine: EngineManifest };

const MODES = ["current", "v13"];
const RESORTS = ["off", "shadow", "on"];

export function validateManifest(value: unknown): EngineManifest {
  const m = value as EngineManifest | null;
  const list = (v: unknown, allowed: string[]) => Array.isArray(v) && v.length > 0 && v.every((x) => allowed.includes(x));
  if (!m || typeof m.name !== "string" || !list(m.redraftModes, MODES) || !list(m.lastResort, RESORTS)
    || !Number.isInteger(m.worstCase?.drafts) || m.worstCase.drafts < 1 || m.worstCase.drafts > MAX_DRAFTS
    || (m.reasons !== undefined && !(Array.isArray(m.reasons) && m.reasons.every((r) => typeof r === "string" && /^[a-z0-9_]{1,40}$/.test(r))))
    || !Number.isInteger(m.worstCase?.decisions) || m.worstCase.decisions < 1 || m.worstCase.decisions > 40) {
    throw new Error("engine manifest: bad value");
  }
  return m;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => v !== null && typeof v === "object" && !Array.isArray(v);
const fitted = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const unfit = (why: string) => new Error("decision backend: " + why);

/** Names of a block of model-fitted thresholds in config/variant.json. */
export const FITTED_BLOCK = /threshold|calibrat|fitted/i;

/** Fill every slot of a declared block from the backend's own values. */
function fill(slot: unknown, value: unknown): unknown {
  if (isRec(slot)) {
    if (!isRec(value)) throw unfit("missing fitted thresholds");
    return Object.fromEntries(Object.entries(slot).map(([k, s]) => [k, fill(s, Object.hasOwn(value, k) ? value[k] : undefined)]));
  }
  if (!fitted(value)) throw unfit("missing fitted threshold");
  return value;
}

/**
 * Lay one backend's fitted thresholds over the shared engine switches. The shared file may only name them:
 * in a top-level block whose name contains "threshold", and as diagnosis aspects without a value.
 */
export function calibrate(shared: Rec, thresholds: unknown): Rec {
  if (!isRec(thresholds)) throw unfit("no fitted thresholds");
  const out = structuredClone(shared);
  if (out.alone40_threshold != null) throw unfit("fitted threshold in shared config");
  if (thresholds.alone40_threshold != null) out.alone40_threshold = thresholds.alone40_threshold;
  for (const [k, block] of Object.entries(out)) {
    if (k === "alone40_threshold" || !FITTED_BLOCK.test(k)) continue;
    if (k === "thresholds") {
      if (!isRec(block)) throw unfit("bad thresholds block");
      const { diagnose: _diagnose, ...rest } = block;
      void _diagnose;
      if (Object.keys(rest).length) out[k] = fill(rest, thresholds); else delete out[k];
    } else out[k] = fill(block, thresholds[k]);
  }
  if (out.diagnose != null) {
    const aspects = isRec(out.diagnose) ? out.diagnose.aspects : null;
    const own = thresholds.diagnose;
    if (!isRec(aspects) || !Object.keys(aspects).length || !isRec(own)) throw unfit("no fitted diagnosis thresholds");
    for (const [name, a] of Object.entries(aspects)) {
      if (!isRec(a) || a.at_least != null) throw unfit("fitted threshold in shared config");
      const t = Object.hasOwn(own, name) ? own[name] : undefined;
      if (!fitted(t) || t < 0 || t > 1) throw unfit("missing fitted diagnosis threshold");
      a.at_least = t;
    }
  }
  return out;
}

/** Standalone candidate lists: governs for every candidate, then the relation for the best few. */
export function buildPipelineConfig(calibration: DecisionCalibration, input: { variant?: unknown; engine?: unknown } = {}): PipelineConfig {
  if (!calibration || !calibration.decision || !calibration.staged) throw new Error("decision backend: no calibration");
  const merged = calibrate((input.variant ?? variant) as Rec, calibration.thresholds);
  const resolved = withVariant(validate(structuredClone(calibration.decision)), merged, { lists: "alone40" });
  if (resolved.hooks !== undefined && resolved.hooks !== "hooks.mjs") throw new Error("decision config: unknown hooks");
  const policy = validateStaged(structuredClone(calibration.staged));
  if (policy.final_threshold !== resolved.choice.choose_if_governs_at_least) throw new Error("staged policy: threshold differs from the choice threshold");
  return { decision: resolved, staged: policy, engine: validateManifest(structuredClone(input.engine ?? manifest)) };
}

const cached = new WeakMap<DecisionCalibration, PipelineConfig>();
export function pipelineConfig(calibration: DecisionCalibration): PipelineConfig {
  let config = cached.get(calibration);
  if (!config) { config = buildPipelineConfig(calibration); cached.set(calibration, config); }
  return config;
}
