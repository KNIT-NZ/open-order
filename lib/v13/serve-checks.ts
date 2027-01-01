/** Checks on the text about to be served. They can only withhold. */
import { assessCitations, type GrammarMention } from "@/lib/citations/grammar";
import { unverifiedQuotedClaimIds } from "@/lib/procedural-reasoning";
import { authoritiesReferencedByAnswer, granteeClauses } from "@/lib/procedural-mechanisms";
import { PROHIBITED_ACT_CODE, QUAL_DROPPED_CODE, answerGrantsProhibitedAct, bottomLineGrantsProhibitedAct, limiterDropped } from "@/lib/ai/act-actor";
import { OCCASION_SCOPE_CODE, checkOccasionScope, exclusionUnstated } from "@/lib/ai/occasion-scope";
import { CONDITION_DROPPED_CODE, conditionalItemDropped } from "@/lib/ai/conditional-item";
import { splitLeadNotices } from "@/lib/open-order/status-line";
import { passageIn } from "./quote-only";
import { unitRules } from "./unit-rules";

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

const OUTSIDE = new Map<string, string>([["ungrounded-not-held", "not_held"], ["ungrounded-revoked", "revoked"], ["ungrounded-superseded", "superseded"], ["ungrounded-edition", "edition"]]);
const fold = (s: unknown) => String(s ?? "").toLowerCase().replace(/[‘’]/g, "'").replace(/^(?:the|a|an|this|that|any)\s+/, "").replace(/\s+/g, " ").replace(/s\b/g, "").trim();
const refId = (m: GrammarMention) => m.code + "|" + (m.cpk ?? fold(m.ref));
const outsideRefs = (text: string, pack: Array<{ citationLabel: string; sectionContent: string; heading?: string }>) => assessCitations(text, pack).mentions.filter((m) => OUTSIDE.has(m.code));

export type AnswerChecks = { outside: string[]; outsideIgnored: number; quote: boolean };

/**
 * Two checks of the earlier route, read as the offline runner records them. 'outside': authorities that are
 * not held, revoked, superseded or of another edition, leaving out references the unit makes itself.
 * 'quote': a quotation the unit does not contain, one claim a sentence. Throws when a check cannot run.
 */
export function answerChecks(answer: string, u: { label: string; heading?: string | null; text: string }): AnswerChecks {
  return checks(answer, u, true);
}

function checks(answer: string, u: { label: string; heading?: string | null; text: string }, quotes: boolean): AnswerChecks {
  const pack = [{ citationLabel: u.label, sectionContent: u.text, heading: u.heading ?? "" }];
  const cite = (/^\d+\/\d+$/.test(u.label) ? "SR " : "") + u.label;
  const body = answer.endsWith(" [" + cite + "]") ? answer.slice(0, -(cite.length + 3)) : answer;
  const out: AnswerChecks = { outside: [], outsideIgnored: 0, quote: false };
  const found = outsideRefs(answer, pack);
  if (found.length) {
    const text = [u.heading ?? "", u.text].join("\n");
    // Read without the unit as authority, so that its own outside names show.
    const own = outsideRefs(text, [{ citationLabel: u.label, sectionContent: "" }]);
    const ids = new Set(own.map(refId)), cpks = new Set(own.map((m) => m.cpk).filter(Boolean)), folded = fold(text);
    const codes = new Set<string>();
    for (const m of found) {
      const code = OUTSIDE.get(m.code)!;
      if (ids.has(refId(m)) || (m.cpk && cpks.has(m.cpk)) || (code === "not_held" && folded.includes(fold(m.ref)))) out.outsideIgnored++;
      else codes.add(code);
    }
    out.outside = [...codes].sort();
  }
  if (!quotes) return out;
  const claims = body.split(/(?<=[.!?])\s+(?=[A-Z])/).map((s, i) => ({ id: "c" + i, text: s.replace(/[.!?]$/, "") + " [" + cite + "].", citations: [cite] }));
  out.quote = unverifiedQuotedClaimIds({ claims, authorities: pack }).length > 0;
  return out;
}

/** The existing codes under which an answer failing those checks is withheld, or null. A check that fails to run withholds. */
export function answerCheckWithhold(answer: string, u: { label: string; heading?: string | null; text: string }): { fallback: string; code: "ungrounded_mentions" | "unverified_quote" | "validation_rejected" } | null {
  let c: AnswerChecks;
  try { c = answerChecks(answer, u); } catch { return { fallback: "validation_rejected", code: "validation_rejected" }; }
  if (c.outside.length) return { fallback: "ungrounded_mentions", code: "ungrounded_mentions" };
  if (c.quote) return { fallback: "validation_rejected", code: "unverified_quote" };
  return null;
}

/**
 * The same for a quotation of a quote-only unit. The outside-authority check applies unchanged. The quote
 * check cannot follow a passage joined from separate entries, so exact equality with a passage the unit
 * allows, inside quotation marks and before its citation, stands in for it here. Any other unit is refused.
 */
export function quoteCheckWithhold(answer: string, u: { label: string; heading?: string | null; text: string }): ReturnType<typeof answerCheckWithhold> {
  let c: AnswerChecks;
  try {
    if (!unitRules().quoteOnly.has(u.label)) return { fallback: "validation_rejected", code: "validation_rejected" };
    if (passageIn(answer, u) === null) return { fallback: "validation_rejected", code: "unverified_quote" };
    c = checks(answer, u, false);
  } catch { return { fallback: "validation_rejected", code: "validation_rejected" }; }
  return c.outside.length ? { fallback: "ungrounded_mentions", code: "ungrounded_mentions" } : null;
}
