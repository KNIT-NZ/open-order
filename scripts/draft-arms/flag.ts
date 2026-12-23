/**
 * Selector for the harness draft arms.
 * Only this reader may read OPEN_ORDER_DRAFT_ARM.
 * Unset, an empty string, and the exact value off select the baseline exchange.
 */

export type DraftArmName = "baseline" | "code_closing" | "separate_closing" | "structured_holdings";

export type FlagRead =
  | { readonly ok: true; readonly arm: DraftArmName }
  | { readonly ok: false; readonly reason: "flag_invalid" };

export function readDraftArm(env: Readonly<Record<string, string | undefined>>): FlagRead {
  const value = env.OPEN_ORDER_DRAFT_ARM;
  if (value === undefined || value === "" || value === "off") return { ok: true, arm: "baseline" };
  if (value === "code_closing" || value === "separate_closing" || value === "structured_holdings") {
    return { ok: true, arm: value };
  }
  return { ok: false, reason: "flag_invalid" };
}
