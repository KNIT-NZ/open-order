/**
 * The one switch for the decision pipeline. Default off. Only exactly "1" turns it on;
 * any other value leaves the answer route as it was.
 */
type Env = { readonly [key: string]: string | undefined };

export const DECISION_PIPELINE_ENV = "OPEN_ORDER_DECISION_PIPELINE";

export function decisionPipelineEnabled(env: Env = process.env): boolean {
  return env[DECISION_PIPELINE_ENV] === "1";
}

/** Decisions are metered only in the zero-billed tester lane, so a decision client opens only there. */
export function testerModeEnabled(env: Env = process.env): boolean {
  return env.OPEN_ORDER_INFERENCE_MODE?.trim() === "zero-billed-test";
}
