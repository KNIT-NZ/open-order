import { HIERARCHY_FALLBACK_SENTENCE } from "@/lib/guard/fallback";
import type { BasisTag } from "@/lib/guard/types";

/**
 * Provenance for the guard. Not user-visible wording.
 * R-2 is interim until the held-out relation family is owned.
 * A carried [SO 2] supports only the fallback's first clause.
 */
export const GUARD_PROVENANCE = {
  interim: {
    "R-2": "interim-until-noncore-relations",
  },
  fallback: {
    sentence: HIERARCHY_FALLBACK_SENTENCE,
    clauses: [
      {
        text: "Speakers' rulings interpret and apply the Standing Orders",
        basis: "near-text-inference" as BasisTag,
        authority: "SO 2",
      },
      {
        text: "they do not override them",
        basis: "inference" as BasisTag,
      },
    ],
    carriedSo2Supports: "first-clause-only" as const,
    /**
     * C11: the [SO 2] suffix stays after the whole fallback sentence for R1.
     * It supports clause 1 only. A citation move is not built.
     */
    carriedSo2Position: "after-sentence" as const,
  },
};
