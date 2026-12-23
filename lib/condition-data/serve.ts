import { extractConditionDeclaration, type Declaration, type PlanInput } from "@/lib/condition-data/declaration";
import { unitOf } from "@/lib/condition-data/keys";
import { loadConditionUnit, type LoadResult } from "@/lib/condition-data/loader";
import { verifyConditionClaim } from "@/lib/condition-data/verifier";

export type ConditionDraft = {
  text: string;
  declaration: Declaration | null;
  fault: boolean;
};

export type ServeUnit = { sectionKey: string; sectionContent: string };

const EMPTY_PLAN: PlanInput = { act_id: "", actor_id: null, fixed_conditions: [] };

/** Strip a trailing declaration. A missing or rejected block is a fault and withholds later. */
export function takeConditionDraft(text: string): ConditionDraft {
  const extracted = extractConditionDeclaration(text);
  if (!extracted.ok) return { text: extracted.text, declaration: null, fault: true };
  return { text: extracted.text, declaration: extracted.declaration, fault: false };
}

/**
 * Withhold-only. A pass returns false and leaves the existing decision alone.
 * Unsealed units, a missing declaration and any verifier failure return true.
 */
export function conditionServeWithholds(input: {
  declaration: Declaration | null;
  fault: boolean;
  units: readonly ServeUnit[];
  plan?: PlanInput;
  loadUnit?: (unitKey: string, unitText: string) => LoadResult;
  answerText?: string;
}): boolean {
  if (input.fault || !input.declaration) return true;
  if (input.units.length === 0) return true;
  const loadUnit = input.loadUnit ?? ((unitKey: string, unitText: string) => loadConditionUnit(unitKey, unitText));
  const plan = input.plan ?? EMPTY_PLAN;
  const declaration = input.declaration;
  const seen = new Set<string>();
  for (const unit of input.units) {
    seen.add(unit.sectionKey);
    const loaded = loadUnit(unit.sectionKey, unit.sectionContent);
    if (loaded.status !== "sealed") return true;
    const claims = declaration.claims.filter((claim) => unitOf(claim.cited_cpk) === unit.sectionKey || claim.cited_cpk === unit.sectionKey);
    if (claims.length === 0) {
      const checked = verifyConditionClaim({
        load: loaded,
        unitText: unit.sectionContent,
        claim: null,
        sentences: declaration.sentences,
        plan,
        answerText: input.answerText ?? "",
      });
      if (checked.outcome === "withhold") return true;
      continue;
    }
    for (const claim of claims) {
      const checked = verifyConditionClaim({
        load: loaded,
        unitText: unit.sectionContent,
        claim,
        sentences: declaration.sentences,
        plan,
      });
      if (checked.outcome === "withhold") return true;
    }
  }
  for (const claim of declaration.claims) {
    const key = unitOf(claim.cited_cpk) ?? claim.cited_cpk;
    if (seen.has(key)) continue;
    const loaded = loadUnit(key, "");
    const checked = verifyConditionClaim({
      load: loaded,
      unitText: "",
      claim,
      sentences: declaration.sentences,
      plan,
    });
    if (checked.outcome === "withhold") return true;
  }
  return false;
}
