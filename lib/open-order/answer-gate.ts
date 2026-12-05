import { FALLBACK_NOTICE, splitLeadNotices } from "./status-line";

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

/** The notices a withheld answer shows: its own lead notices, or the fallback notice when it has none. */
export function withheldNotices(answerText: string): string[] {
  const { notices } = splitLeadNotices(answerText);
  return notices.length > 0 ? notices : [FALLBACK_NOTICE];
}
