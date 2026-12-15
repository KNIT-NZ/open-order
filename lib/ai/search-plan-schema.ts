/**
 * V40.1 query-planner contract. The situation is advisory context, never a
 * source of procedural authority; malformed optional fields must not prevent
 * retrieval with a valid core plan. Zod 4 output normalises absent people.
 */
import { z } from "zod";
import { fallbackSearchPhrases } from "@/lib/ai/fallback-phrases";
import { parseQuestionAct } from "@/lib/ai/question-act";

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

/** One code per planner format failure that repairSearchPlanReply repairs. Codes only, never reply text. */
export type PlannerRepair =
  | "unwrapped_object"
  | "intent_spelling"
  | "corpus_missing"
  | "corpus_spelling"
  | "queries_not_list"
  | "queries_blank_dropped"
  | "terms_not_list"
  | "terms_blank_dropped"
  | "notes_null";

const INTENTS: readonly string[] = searchPlanSchema.shape.intent.options;
const CORPORA: readonly string[] = searchPlanSchema.shape.preferredCorpus.unwrap().options;
const NO_CORPUS = new Set(["", "none", "null"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** Case, spaces and hyphens aside: "Explain Rule" and "explain-rule" read as explain_rule. */
const listedSpelling = (value: string) => value.trim().toLowerCase().replace(/[\s-]+/g, "_");
const nonBlankStrings = (items: unknown[]) =>
  items.filter((item): item is string => typeof item === "string" && item.trim().length > 0);

/**
 * Deterministic repair of common planner format failures, before the plan contract is checked. No model
 * call and no retry. A reply that already meets the contract is returned as it is. Otherwise only these
 * shapes are repaired, and only when the repaired reply then meets the contract; any other reply is
 * returned as it is, so it still fails the contract and takes the fixed-plan fallback:
 * - a plan wrapped in an object with one key and no intent of its own ({"plan": {...}}) is unwrapped;
 * - an intent or corpus written with other case, spaces or hyphens is read as the listed value;
 * - a missing corpus, or an empty one ("", "none", "null"), is null: no corpus;
 * - one query or salient term given as a string is a list of that string; null salient terms are none;
 * - empty or non-string entries are dropped from those lists (a query must remain);
 * - null notes are empty notes.
 * An unknown intent, an unknown corpus, no query, a list of plans or any other off-contract field is not
 * repaired. The codes name the repairs made; they carry no reply text.
 */
export function repairSearchPlanReply(value: unknown): { value: unknown; repairs: PlannerRepair[] } {
  if (searchPlanSchema.safeParse(value).success) return { value, repairs: [] };
  const repairs: PlannerRepair[] = [];
  let reply: unknown = value;
  if (isRecord(reply) && !("intent" in reply)) {
    const keys = Object.keys(reply);
    const inner = keys.length === 1 ? reply[keys[0]] : undefined;
    if (isRecord(inner) && "intent" in inner) {
      reply = inner;
      repairs.push("unwrapped_object");
    }
  }
  if (!isRecord(reply)) return { value, repairs: [] };
  const plan: Record<string, unknown> = { ...reply };
  if (typeof plan.intent === "string" && !INTENTS.includes(plan.intent)) {
    const read = listedSpelling(plan.intent);
    if (INTENTS.includes(read)) {
      plan.intent = read;
      repairs.push("intent_spelling");
    }
  }
  if (plan.preferredCorpus === undefined) {
    plan.preferredCorpus = null;
    repairs.push("corpus_missing");
  } else if (typeof plan.preferredCorpus === "string" && !CORPORA.includes(plan.preferredCorpus)) {
    const read = listedSpelling(plan.preferredCorpus);
    if (NO_CORPUS.has(read)) {
      plan.preferredCorpus = null;
      repairs.push("corpus_missing");
    } else if (CORPORA.includes(read)) {
      plan.preferredCorpus = read;
      repairs.push("corpus_spelling");
    }
  }
  if (typeof plan.searchQueries === "string") {
    if (plan.searchQueries.trim().length > 0) {
      plan.searchQueries = [plan.searchQueries];
      repairs.push("queries_not_list");
    }
  } else if (Array.isArray(plan.searchQueries)) {
    const kept = nonBlankStrings(plan.searchQueries);
    if (kept.length > 0 && kept.length < plan.searchQueries.length) {
      plan.searchQueries = kept;
      repairs.push("queries_blank_dropped");
    }
  }
  if (plan.salientTerms === null || typeof plan.salientTerms === "string") {
    plan.salientTerms = typeof plan.salientTerms === "string" && plan.salientTerms.trim().length > 0 ? [plan.salientTerms] : [];
    repairs.push("terms_not_list");
  } else if (Array.isArray(plan.salientTerms)) {
    const kept = nonBlankStrings(plan.salientTerms);
    if (kept.length < plan.salientTerms.length) {
      plan.salientTerms = kept;
      repairs.push("terms_blank_dropped");
    }
  }
  if (plan.notes === null) {
    plan.notes = "";
    repairs.push("notes_null");
  }
  return repairs.length > 0 && searchPlanSchema.safeParse(plan).success ? { value: plan, repairs } : { value, repairs: [] };
}

/** The longest act, verb, object and actor the plan contract takes (searchPlanSchema situation). */
const FALLBACK_ACT_LIMITS = { action: 240, verb: 80, object: 120, actor: 180 } as const;

/**
 * Fixed plan used when the planner reply cannot be parsed or does not match
 * the contract. It searches the question as asked and, because search ANDs every
 * word of a query, each salient phrase of the question (fallbackSearchPhrases) as a
 * query of its own: the first two after the question, the rest as salient terms.
 * It names no corpus and needs no model call. Every later gate still runs.
 * When the question asks an act (parseQuestionAct, read from the question text
 * alone), the plan carries that act as a procedure situation: the action, its
 * verb and object, and the actor the question names, or an empty actor when it
 * names none (unknown, never the House by default). Every other situation field
 * is empty. The act checks then run on that act. A question with no parseable
 * act, or an act longer than the contract takes, gives no situation, as before.
 */
export function deterministicSearchPlan(question: string): SearchPlan {
  const asked = parseQuestionAct(question);
  const phrases = fallbackSearchPhrases(question);
  const verb = asked.act.split(" ")[0] ?? "";
  const actor = asked.actor ?? "";
  const carried = asked.act.length > 0
    && asked.act.length <= FALLBACK_ACT_LIMITS.action
    && verb.length <= FALLBACK_ACT_LIMITS.verb
    && asked.object.length <= FALLBACK_ACT_LIMITS.object
    && actor.length <= FALLBACK_ACT_LIMITS.actor;
  return searchPlanSchema.parse({
    intent: "explain_rule",
    preferredCorpus: null,
    // A blank question keeps one blank query, which the query plan drops (cleanQuery), instead of failing.
    searchQueries: [question.length > 0 ? question : " ", ...phrases.slice(0, 2)],
    salientTerms: phrases.slice(2),
    notes: "",
    ...(carried ? {
      situation: {
        kind: "procedure", actor, setting: "", action: asked.act, affectedPerson: "",
        proceduralMoment: "", decisionQuestion: "", materialFacts: [], verb, object: asked.object,
      },
    } : {}),
  });
}
