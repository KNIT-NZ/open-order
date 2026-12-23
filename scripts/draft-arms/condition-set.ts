import { quoteAttestsPlannerAct } from "@/lib/ai/act-attestation";
import { unitGivesActToOtherActor } from "@/lib/ai/act-actor";
import { parseQuestionAct } from "@/lib/ai/question-act";
import { CLOSED_CLASS } from "@/lib/closed-class.js";
import { deriveScopeVerdict } from "@/lib/p807cq/scope-verdicts";
import { frozenSourceHeader } from "@/lib/p807cq/source-body";

export type ConditionBasis = "ruling_same_act" | "standing_order_attested";

export type ConditionClause = {
  readonly header: string;
  readonly clause: string;
  readonly basis: ConditionBasis;
};

export type ConditionSet = {
  readonly checkedHeaders: readonly string[];
  readonly otherHeaders: readonly string[];
  readonly clauses: readonly ConditionClause[];
};

export type ConditionAuthority = {
  readonly citationLabel?: string | null;
  readonly sectionContent?: string | null;
};

const NEGATORS = new Set(["without", "not", "no", "never", "non"]);

const CUES: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: "only if", pattern: /(?:^|[^a-z])only\s+if(?=[^a-z]|$)/i },
  { name: "subject to", pattern: /(?:^|[^a-z])subject\s+to(?=[^a-z]|$)/i },
  { name: "must first", pattern: /(?:^|[^a-z])must\s+first(?=[^a-z]|$)/i },
  { name: "leave", pattern: /(?:^|[^a-z])leave(?=[^a-z]|$)/i },
  { name: "consent", pattern: /(?:^|[^a-z])consent(?=[^a-z]|$)/i },
  { name: "permission", pattern: /(?:^|[^a-z])permission(?=[^a-z]|$)/i },
  { name: "notice", pattern: /(?:^|[^a-z])notice(?=[^a-z]|$)/i },
  { name: "provided", pattern: /(?:^|[^a-z])provided(?=[^a-z]|$)/i },
  { name: "unless", pattern: /(?:^|[^a-z])unless(?=[^a-z]|$)/i },
  { name: "requires", pattern: /(?:^|[^a-z])requires(?=[^a-z]|$)/i },
  { name: "deadline", pattern: /(?:^|[^a-z])deadline(?=[^a-z]|$)/i },
  { name: "before", pattern: /(?:^|[^a-z])before(?=[^a-z]|$)/i },
  { name: "after", pattern: /(?:^|[^a-z])after(?=[^a-z]|$)/i },
];

export function normalisedSource(content: string | null | undefined): string {
  return String(content ?? "").replace(/\r\n/g, "\n").trim();
}

export function indexSources(authorities: readonly ConditionAuthority[]): Map<string, string> {
  const sources = new Map<string, string>();
  for (const authority of authorities) {
    const header = frozenSourceHeader(authority.citationLabel);
    if (!header || sources.has(header)) continue;
    sources.set(header, normalisedSource(authority.sectionContent));
  }
  return sources;
}

function wordTokens(text: string): string[] {
  return String(text ?? "")
    .toLowerCase()
    .split(/[^a-z-]+/)
    .map((word) => word.replace(/^-+|-+$/g, ""))
    .filter(Boolean);
}

/** Content words, using the same token and closed-class split as quoteAttestsPlannerAct. */
export function contentWordCount(text: string): number {
  return wordTokens(text).filter((word) => !CLOSED_CLASS.has(word) && !NEGATORS.has(word)).length;
}

export function hasConditionCue(text: string): boolean {
  return CUES.some((cue) => cue.pattern.test(text));
}

/** True when the only matched cues are before, after, or both. */
export function beforeAfterCueOnly(text: string): boolean {
  let saw = false;
  for (const cue of CUES) {
    if (!cue.pattern.test(text)) continue;
    if (cue.name !== "before" && cue.name !== "after") return false;
    saw = true;
  }
  return saw;
}

/** Full sentences that carry a closed condition cue. The clause is the sentence, verbatim. */
export function cueSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  const push = (end: number) => {
    const sentence = text.slice(start, end).trim();
    if (sentence && hasConditionCue(sentence)) sentences.push(sentence);
  };
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character !== "." && character !== "!" && character !== "?") continue;
    push(index + 1);
    start = index + 1;
  }
  if (start < text.length) push(text.length);
  return sentences;
}

/**
 * Strict attestation. The empty-action pass inside quoteAttestsPlannerAct is not used:
 * an act with fewer than two content words fails here, before that call.
 */
export function sentenceAttestsAskedAct(question: string, sentence: string): boolean {
  const act = parseQuestionAct(question).act;
  if (contentWordCount(act) < 2) return false;
  return quoteAttestsPlannerAct(sentence, act);
}

export function buildConditionSet(question: string, authorities: readonly ConditionAuthority[]): ConditionSet {
  const checkedHeaders: string[] = [];
  const otherHeaders: string[] = [];
  const clauses: ConditionClause[] = [];
  for (const [header, text] of indexSources(authorities)) {
    if (header.startsWith("[Appendix ")) {
      otherHeaders.push(header);
      continue;
    }
    if (header.startsWith("[Speaker ruling ")) {
      if (deriveScopeVerdict(question, text) !== "same act") {
        otherHeaders.push(header);
        continue;
      }
      checkedHeaders.push(header);
      for (const clause of cueSentences(text)) {
        clauses.push({ header, clause, basis: "ruling_same_act" });
      }
      continue;
    }
    if (header.startsWith("[SO ")) {
      const admitted = unitGivesActToOtherActor(question, text)
        ? []
        : cueSentences(text).filter((sentence) => sentenceAttestsAskedAct(question, sentence));
      if (admitted.length === 0) {
        otherHeaders.push(header);
        continue;
      }
      checkedHeaders.push(header);
      for (const clause of admitted) {
        clauses.push({ header, clause, basis: "standing_order_attested" });
      }
      continue;
    }
    otherHeaders.push(header);
  }
  return { checkedHeaders, otherHeaders, clauses };
}
