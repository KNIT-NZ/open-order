import { statusEntries } from "@/lib/authority-instrument";
import { runGuard } from "@/lib/guard/core";
import { HIERARCHY_FALLBACK_SENTENCE } from "@/lib/guard/fallback";
import { LEXICON_PIN, lexiconDigest } from "@/lib/guard/lexicon";
import { HierarchyGuardClosed, type GuardAuthority, type GuardResult } from "@/lib/guard/types";

export { HIERARCHY_FALLBACK_SENTENCE } from "@/lib/guard/fallback";
export { assembleDraft, runGuard, scopeScreen, tokenize } from "@/lib/guard/core";
export { citationUnits, reanchorSpan, outermostBrackets, pureCitationBytes } from "@/lib/guard/citations";
export { LEXICON, LEXICON_PIN, lexiconDigest } from "@/lib/guard/lexicon";
export { GUARD_PROVENANCE } from "@/lib/guard/provenance";
export { ACTIVE_BIND_AS_BOUND_BY, COMPARATIVE_AUTHORITY_WORDS, COMPARATIVE_NEAR_MISS, COMPARATIVE_RULE_ENABLED, FAIL_CLOSED_UNCLASSIFIED, RANK_VERBS, comparativeDirection, isRankVerb, readComparative } from "@/lib/guard/rank-verbs";
export { HierarchyGuardClosed } from "@/lib/guard/types";
export type { GuardAuthority, GuardResult, InterventionKind, InterventionRecord, MeaningFlag } from "@/lib/guard/types";

export type GuardOptions = {
  authorities?: readonly GuardAuthority[];
  /** Test seam. Production omits it and the pinned lexicon digest is required. */
  lexiconPin?: string;
};

export function applyHierarchyGuard(text: string, options: GuardOptions = {}): GuardResult {
  const pin = options.lexiconPin ?? LEXICON_PIN;
  if (pin !== lexiconDigest() || HIERARCHY_FALLBACK_SENTENCE !== "Speakers' rulings interpret and apply the Standing Orders; they do not override them.") {
    throw new HierarchyGuardClosed("pin");
  }
  if (typeof statusEntries() !== "object") throw new HierarchyGuardClosed("reference");
  try {
    if (typeof text !== "string") throw new HierarchyGuardClosed("input");
    return runGuard(text, options.authorities ?? []);
  } catch (error) {
    if (error instanceof HierarchyGuardClosed) throw error;
    throw new HierarchyGuardClosed("pipeline");
  }
}
