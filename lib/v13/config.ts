import variant from "./config/variant.json";
import manifest from "./config/engine.json";
import { validate, validateStaged, withVariant, type ResolvedConfig, type StagedPolicy } from "./adapter.mjs";
import type { AiProviderId } from "@/lib/ai/types";
import type { ChoiceMode, DecisionCalibration, EngineManifest, LastResortMode, RedraftMode } from "./types";

/** How candidates are scored. Change this one constant to score the whole list at once. */
export const CHOICE_MODE: ChoiceMode = "staged";
export const REDRAFT_MODE: RedraftMode = "current";
/** The route never serves or tries a last-resort draft. */
export const ROUTE_LAST_RESORT: LastResortMode = "off";

/** The provider drafting was measured on. No other provider may draft. */
export const DRAFT_PROVIDER: AiProviderId = "gemini";

export const MAX_CANDIDATES = 40;
export const MAX_CANDIDATE_CHARS = 1350;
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

/** Standalone candidate lists: governs for every candidate, then the relation for the best few. */
export function buildPipelineConfig(calibration: DecisionCalibration, input: { variant?: unknown; engine?: unknown } = {}): PipelineConfig {
  if (!calibration || !calibration.decision || !calibration.staged) throw new Error("decision backend: no calibration");
  const shared = structuredClone(input.variant ?? variant) as Record<string, unknown>;
  const merged = calibration.variant ? { ...shared, ...structuredClone(calibration.variant) } : shared;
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
