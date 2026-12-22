/**
 * Verification prompt for one hybrid retrieval pass.
 * No sample questions, cue lists, or authority identifiers.
 */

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
4. operativeRuleQuote is an exact verbatim quotation from that candidate's presented text, 16 to 400 characters, with no paraphrase.
5. actorInRule, actionInRule, and forumInRule name only what that quotation states. Use null when the quotation does not state that element.
6. governsDirectly is true only when the quotation states the rule that governs the question. Otherwise it is false and scopeMismatchReason states the mismatch. scopeMismatchReason is null when governsDirectly is true.
7. Use only the question and the presented text. Do not add citations or facts that are not written there.`;

export type SourceVerifyPromptCandidate = {
  id: string;
  citationLabel: string;
  heading: string | null;
  path: readonly string[];
  text: string;
};

export function buildSourceVerifyPrompt(question: string, candidates: readonly SourceVerifyPromptCandidate[]): string {
  const blocks = candidates.map((candidate) => [
    `id: ${candidate.id}`,
    `label: ${candidate.citationLabel}`,
    `heading: ${candidate.heading ?? ""}`,
    `path: ${candidate.path.join(" > ")}`,
    "text:",
    candidate.text,
  ].join("\n"));
  return [`Question:`, question, ``, `Candidates:`, ``, blocks.join("\n\n")].join("\n");
}
