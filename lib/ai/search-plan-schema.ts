/**
 * V40.1 query-planner contract. The situation is advisory context, never a
 * source of procedural authority; malformed optional fields must not prevent
 * retrieval with a valid core plan. Zod 4 output normalises absent people.
 */
import { z } from "zod";

export const searchPlanSchema = z.object({
  intent: z.enum([
    "explain_rule", "explain_statement", "options", "admissibility",
    "tactic", "compare_authorities", "clarification",
  ]),
  preferredCorpus: z.enum(["standing_orders", "speakers_rulings"]).nullable(),
  searchQueries: z.array(z.string().min(1)).min(1)
    .transform((queries) => queries.slice(0, 3)),
  // Extra terms are dropped rather than failing the plan.
  salientTerms: z.array(z.string().min(1)).default([])
    .transform((terms) => terms.slice(0, 4)),
  notes: z.string().default(""),
  situation: z.object({
    kind: z.enum(["incident", "procedure"]),
    actor: z.string().max(180),
    setting: z.string().max(180),
    action: z.string().max(240),
    affectedPerson: z.string().max(180).nullish()
      .transform((value) => value ?? ""),
    proceduralMoment: z.string().max(180),
    decisionQuestion: z.string().max(260),
    materialFacts: z.array(z.string().max(240)).max(5),
    subQuestions: z.array(z.string().max(240)).max(4).optional().catch(undefined),
    verb: z.string().max(80).optional().catch(undefined),
    object: z.string().max(120).optional().catch(undefined),
    relations: z.array(z.enum([
      "stage_reopening",
      "proceeding_consequence",
      "error_correction",
      "presiding_appeal",
      "regulated_act",
    ])).max(4).optional().catch(undefined),
    evidenceQueries: z.array(z.string().min(2).max(90)).max(2).nullish()
      .transform((value) => value ?? []),
  }).nullish().catch(undefined).transform((value) => value ?? undefined),
});

export type SearchPlan = z.infer<typeof searchPlanSchema>;

/**
 * Fixed plan used when the planner reply cannot be parsed or does not match
 * the contract. It searches the question as asked, names no corpus and no
 * situation, and needs no model call. Every later gate still runs.
 */
export function deterministicSearchPlan(question: string): SearchPlan {
  return searchPlanSchema.parse({
    intent: "explain_rule",
    preferredCorpus: null,
    searchQueries: [question],
    salientTerms: [],
    notes: "",
  });
}
