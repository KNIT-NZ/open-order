import { FALLBACK_NOTICE, WITHHELD_CARD_NOTICE, splitLeadNotices } from "./status-line";

/**
 * What the answer card may show for the current request.
 * pending: no terminal done event yet, so nothing from the answer stream is shown.
 * served: the answer body and its citations are shown as before.
 * withheld: only the lead notice is shown, with no answer body and no citations.
 */
export type AnswerGate = "pending" | "served" | "withheld";

/**
 * The gate for a terminal done event. Fails closed: an answer is served only when the
 * route says it did not abstain and gave an answer.
 */
export function answerGateFromDone(data: unknown): AnswerGate {
  if (!data || typeof data !== "object") return "withheld";
  const record = data as { abstained?: unknown; answerState?: unknown };
  if (record.abstained !== false) return "withheld";
  if (record.answerState === "not_answered") return "withheld";
  return "served";
}

/**
 * The notices a withheld answer card shows: its own lead notices, with the fallback notice replaced by the
 * withheld card notice because the card lists no sources; the withheld card notice alone when it has none.
 * Served answers never pass through here, so their notices are unchanged.
 */
export function withheldNotices(answerText: string): string[] {
  const { notices } = splitLeadNotices(answerText);
  if (notices.length === 0) return [WITHHELD_CARD_NOTICE];
  return notices.map((notice) => (notice === FALLBACK_NOTICE ? WITHHELD_CARD_NOTICE : notice));
}
