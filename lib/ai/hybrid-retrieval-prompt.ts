/**
 * Verification prompt for one hybrid retrieval pass.
 * No sample questions, cue lists, or authority identifiers.
 */
import { governingCheckEnabled } from "./governing-check";

export const SOURCE_VERIFY_SYSTEM_PROMPT = `You verify whether presented procedural text governs the question. Return only a JSON object with this shape and no other text:
{
  "forumCheck": "parliamentary_procedure" | "other_body" | "non_procedural",
  "forumMismatchReason": string | null,
  "assessments": [
    {
      "id": string,
      "operativeRuleQuote": string,
      "actorInRule": string | null,
      "actionInRule": string | null,
      "forumInRule": string | null,
      "governsDirectly": boolean,
      "scopeMismatchReason": string | null
    }
  ]
}

Rules:
1. Set forumCheck to "parliamentary_procedure" only when the presented text is parliamentary procedure. Use "other_body" when it governs a different body. Use "non_procedural" when it is not a procedural rule.
2. forumMismatchReason is null when forumCheck is "parliamentary_procedure". Otherwise it is a short reason.
3. Return one assessment for every presented candidate. Copy each id exactly. Do not invent an id and do not add a candidate.
4. operativeRuleQuote is an exact verbatim quotation from that candidate's presented text, 16 to 400 characters, with no paraphrase. Keep every qualifier in that span, including a condition, an exception, an actor, and a limit. Do not drop a qualifier to make the quotation govern.
5. actorInRule, actionInRule, and forumInRule are unused. Set each to null.
6. Standing Orders bind. Speakers' Rulings interpret; a ruling does not replace the order it explains. Read documentCorpus on each unit before deciding.
7. governsDirectly is true only for a unit whose retrievalOrigin is seed and whose quotation states the rule that governs the question. A unit whose retrievalOrigin is explicit-edge, adjacency, or bm25-neighbour is context only. Do not present it as the cited governing authority, and set governsDirectly false. Otherwise governsDirectly is false and scopeMismatchReason states the mismatch. scopeMismatchReason is null when governsDirectly is true.
8. Use only the question and the presented text. Do not add citations or facts that are not written there.`;

const RULE_5_OFF = "5. actorInRule, actionInRule, and forumInRule are unused. Set each to null.";
const RULE_5_ON = "5. actorInRule, actionInRule, and forumInRule are short canonical strings taken from the operative quotation, or null when the value is absent or uncertain. actorInRule names the actor. actionInRule names the verb. forumInRule is house or committee when the quotation names exactly one of those forums, otherwise null.";

const SEED_ONLY_RULE = "7. governsDirectly is true only for a unit whose retrievalOrigin is seed and whose quotation states the rule that governs the question. A unit whose retrievalOrigin is explicit-edge, adjacency, or bm25-neighbour is context only. Do not present it as the cited governing authority, and set governsDirectly false. Otherwise governsDirectly is false and scopeMismatchReason states the mismatch. scopeMismatchReason is null when governsDirectly is true.";

const VERIFIED_NEIGHBOUR_RULE = "7. governsDirectly is true when the quotation states the rule that governs the question and retrievalOrigin is seed, explicit-edge, or bm25-neighbour. A unit whose retrievalOrigin is adjacency is context only. Do not present an adjacency unit as the cited governing authority, and set governsDirectly false for it. Otherwise governsDirectly is false and scopeMismatchReason states the mismatch. scopeMismatchReason is null when governsDirectly is true.";

/** Selector B1 relaxes rule 7 for a verified explicit edge or BM25 neighbour. The default prompt is unchanged. */
export function sourceVerifySystemPrompt(admitVerifiedNeighbours = false, governingCheck = governingCheckEnabled()): string {
  if (!governingCheck && !admitVerifiedNeighbours) return SOURCE_VERIFY_SYSTEM_PROMPT;
  let prompt = SOURCE_VERIFY_SYSTEM_PROMPT;
  if (governingCheck && prompt.includes(RULE_5_OFF)) prompt = prompt.replace(RULE_5_OFF, RULE_5_ON);
  if (!admitVerifiedNeighbours) return prompt;
  if (!prompt.includes(SEED_ONLY_RULE)) return prompt;
  return prompt.replace(SEED_ONLY_RULE, VERIFIED_NEIGHBOUR_RULE);
}

export type SourceVerifyPromptCandidate = {
  id: string;
  citationLabel: string;
  documentCorpus: string;
  retrievalOrigin: "seed" | "explicit-edge" | "adjacency" | "bm25-neighbour";
  heading: string | null;
  path: readonly string[];
  text: string;
};

export function buildSourceVerifyPrompt(question: string, candidates: readonly SourceVerifyPromptCandidate[]): string {
  const blocks = candidates.map((candidate) => [
    `id: ${candidate.id}`,
    `label: ${candidate.citationLabel}`,
    `documentCorpus: ${candidate.documentCorpus}`,
    `retrievalOrigin: ${candidate.retrievalOrigin}`,
    `heading: ${candidate.heading ?? ""}`,
    `path: ${candidate.path.join(" > ")}`,
    "text:",
    candidate.text,
  ].join("\n"));
  return [`Question:`, question, ``, `Candidates:`, ``, blocks.join("\n\n")].join("\n");
}
