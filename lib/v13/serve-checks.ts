/** Checks on the text about to be served. They can only withhold. */
import { assessCitations } from "@/lib/citations/grammar";
import { authoritiesReferencedByAnswer, granteeClauses } from "@/lib/procedural-mechanisms";
import { PROHIBITED_ACT_CODE, QUAL_DROPPED_CODE, answerGrantsProhibitedAct, bottomLineGrantsProhibitedAct, limiterDropped } from "@/lib/ai/act-actor";
import { OCCASION_SCOPE_CODE, checkOccasionScope, exclusionUnstated } from "@/lib/ai/occasion-scope";
import { CONDITION_DROPPED_CODE, conditionalItemDropped } from "@/lib/ai/conditional-item";
import { splitLeadNotices } from "@/lib/open-order/status-line";

type Pack = Array<{ citationLabel: string; sectionContent: string }>;

export const citationSuffix = (label: string) => " [" + (/^\d+\/\d+$/.test(label) ? "SR " : "") + label + "]";

/** The answer ends with the chosen unit's citation, and every bracket in it is grounded in that unit. */
export function citationAttached(answer: string, label: string, text: string): boolean {
  const pack: Pack = [{ citationLabel: label, sectionContent: text }];
  if (!answer.endsWith(citationSuffix(label)) || answer.length <= citationSuffix(label).length) return false;
  if (splitLeadNotices(answer).notices.length > 0) return false;
  const assessed = assessCitations(answer, pack);
  if (assessed.brackets.some((b) => b.class === "ungrounded" || b.class === "partial")) return false;
  if (!assessed.brackets.some((b) => b.class === "grounded")) return false;
  return authoritiesReferencedByAnswer(answer, pack).length === 1;
}

/** The answer route's own backstops, in its order. The route applies them itself; this lets a runner report them. */
export function routeBackstop(answer: string, label: string, text: string): string | null {
  const pack: Pack = [{ citationLabel: label, sectionContent: text }];
  if (bottomLineGrantsProhibitedAct(answer, pack, (t) => granteeClauses(t)
    .map((c) => ({ verb: c.verb + " " + c.verbStem, negative: c.negative, modal: c.modal })))
    || answerGrantsProhibitedAct(answer, pack)) return PROHIBITED_ACT_CODE;
  if (checkOccasionScope(answer, pack).ungrounded) return OCCASION_SCOPE_CODE;
  if (exclusionUnstated(answer, pack)) return OCCASION_SCOPE_CODE;
  if (limiterDropped(answer, pack)) return QUAL_DROPPED_CODE;
  if (conditionalItemDropped(answer, pack)) return CONDITION_DROPPED_CODE;
  return null;
}
