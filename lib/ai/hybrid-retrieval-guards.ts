import { granteeGuard, powerGrantedToDifferentBody } from "@/lib/procedural-mechanisms";
import type { ProceduralSearchResult } from "@/lib/procedural-search";
import { v40SourceScopeMismatch } from "@/lib/ai/scenario-adjudication";
import { selectorAdmissionGuards } from "@/lib/v5-17-semantic-selector";

export type HybridGuardFn = (source: ProceduralSearchResult) => string | null;

/** Existing deterministic admission checks, in their established order. A string rejects the source. */
export function createHybridAdmissionGuards(
  question: string,
  options?: { setting?: string; actor?: string },
): HybridGuardFn {
  const actor = options?.actor?.trim() ?? "";
  const setting = options?.setting;
  return (source) => {
    const body = String(source.sectionContent ?? "");
    const label = String(source.citationLabel ?? "");
    if (granteeGuard("", body, { question, label }).fires) return "grantee_guard";
    if (actor && powerGrantedToDifferentBody(actor, body, { question, label })) return "power_granted_to_different_body";
    const officeText = `${source.heading ?? ""} ${(source.path ?? []).join(" ")} ${body}`;
    if (selectorAdmissionGuards.presidingOfficeMismatch(question, officeText)) return "presiding_office";
    const scope = v40SourceScopeMismatch(question, source, setting);
    if (scope) return `scope:${scope}`;
    return null;
  };
}
