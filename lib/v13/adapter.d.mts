import type { ChoiceInfo, Decide, DecisionQuestions, EngineIo, EnginePolicy, EngineUnit } from "./types";

export type StagedPolicy = { first_n: number; stop_score: number; min_margin: number; max_n: number; final_threshold: number; tie_break?: string };
export type ResolvedConfig = {
  version: string;
  status: string;
  hooks?: string;
  choice: { choose_if_governs_at_least: number; max_chars: number; chunk: number; relation_top_k?: number; [key: string]: unknown };
  claim: Record<string, unknown>;
  responds: Record<string, unknown>;
  variant: Record<string, unknown>;
};
export type Adapter = { policy: EnginePolicy; choose: EngineIo["choose"]; check: EngineIo["check"]; diagnose?: EngineIo["diagnose"] };

export function validate(cfg: unknown): ResolvedConfig;
export function withVariant(cfg: unknown, variant: unknown, opts?: { lists?: "alone40" | "recorded"; redraft?: boolean }): ResolvedConfig;
export function validateStaged(policy: unknown): StagedPolicy;
export function stagedStops(scores: number[], policy: StagedPolicy): boolean;
export function sourceRequest(cfg: ResolvedConfig, question: string, cands: EngineUnit[], opts?: { governs?: boolean; relation?: boolean }): { input: string; questions: DecisionQuestions };
export function makeAdapter(cfg: ResolvedConfig, decide: Decide, hooks?: object, opts?: { staged?: StagedPolicy | null; observe?: (info: ChoiceInfo) => void; onFallback?: () => void }): Adapter;
