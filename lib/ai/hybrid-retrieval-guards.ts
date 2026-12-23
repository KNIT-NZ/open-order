import { granteeGuard, powerGrantedToDifferentBody } from "@/lib/procedural-mechanisms";
import type { ProceduralSearchResult } from "@/lib/procedural-search";
import { v40SourceScopeMismatch } from "@/lib/ai/scenario-adjudication";
import { granteePrecisionFromEnv, refineGranteeDecision } from "@/lib/ai/grantee-precision";
import { governingCheckEnabled, verifyV1AttestationForUnit, type GranteeAttestationBundle } from "@/lib/ai/governing-check";
import { selectorAdmissionGuards } from "@/lib/v5-17-semantic-selector";

export type HybridGuardFn = (source: ProceduralSearchResult, bundle?: GranteeAttestationBundle | null) => string | null;

/** Existing deterministic admission checks, in their established order. A string rejects the source. */
export function createHybridAdmissionGuards(
  question: string,
  options?: { setting?: string; actor?: string; granteePrecision?: boolean; governingCheck?: boolean },
): HybridGuardFn {
  const actor = options?.actor?.trim() ?? "";
  const setting = options?.setting;
  const governing = options?.governingCheck ?? governingCheckEnabled();
  const precision = governing ? false : (options?.granteePrecision ?? granteePrecisionFromEnv());
  return (source, bundle) => {
    const body = String(source.sectionContent ?? "");
    const label = String(source.citationLabel ?? "");
    if (!precision) {
      const granteeFires = granteeGuard("", body, { question, label }).fires;
      if (granteeFires || (actor && powerGrantedToDifferentBody(actor, body, { question, label }))) {
        const cleared = governing && verifyV1AttestationForUnit(bundle, source, question, setting ?? "");
        if (!cleared) {
          if (granteeFires) return "grantee_guard";
          return "power_granted_to_different_body";
        }
      }
    } else {
      if (refineGranteeDecision({ question, source: body, label, askedBody: "" }).fires) return "grantee_guard";
      if (actor && refineGranteeDecision({ question, source: body, label, askedBody: actor }).fires) return "power_granted_to_different_body";
    }
    const officeText = `${source.heading ?? ""} ${(source.path ?? []).join(" ")} ${body}`;
    if (selectorAdmissionGuards.presidingOfficeMismatch(question, officeText)) return "presiding_office";
    const scope = v40SourceScopeMismatch(question, source, setting);
    if (scope) return `scope:${scope}`;
    return null;
  };
}
