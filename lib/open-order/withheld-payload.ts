import type { CiteTargetMonitor } from "@/lib/ai/cite-target";
import { OUTAGE_DRAFT_MARKER, splitLeadNotices } from "@/lib/open-order/status-line";

/**
 * Fail-closed answer gate, the same test the answer card uses: an answer is served only when the
 * route did not abstain and gave an answer. Everything else is withheld.
 */
export function isServedAnswer(outcome: { abstained: unknown; answerState: unknown }): boolean {
  return outcome.abstained === false && outcome.answerState !== "not_answered";
}

/**
 * The answer text a withheld answer sends: its lead notices only, with no answer body and no cite list.
 * The unchecked-draft marker is dropped, because no draft is shown on a withheld card.
 */
export function withheldAnswerText(answerText: string): string {
  return splitLeadNotices(answerText)
    .notices.filter((notice) => notice !== OUTAGE_DRAFT_MARKER)
    .join("\n\n");
}

/**
 * The cite-target monitor as sent to the browser. Unit labels are kept only for units that were served;
 * labels of withheld and trimmed units stay on the server. On a withheld answer no unit was served.
 */
export function browserCiteTargetMonitor(monitor: CiteTargetMonitor, served: boolean): CiteTargetMonitor {
  const shown = new Set(served ? [...(monitor.changed?.after ?? []), ...monitor.added] : []);
  const keep = (labels: readonly string[]) => labels.filter((label) => shown.has(label));
  const keepCounts = (counts: Record<string, number>) =>
    Object.fromEntries(Object.entries(counts).filter(([label]) => shown.has(label)));
  const mon5: CiteTargetMonitor["mon5"] = {};
  for (const [reason, counts] of Object.entries(monitor.mon5) as Array<[keyof CiteTargetMonitor["mon5"], Record<string, number>]>) {
    const kept = keepCounts(counts);
    if (Object.keys(kept).length > 0) mon5[reason] = kept;
  }
  return structuredClone({
    ...monitor,
    demoted: keepCounts(monitor.demoted),
    changed: monitor.changed
      ? { before: keep(monitor.changed.before), after: keep(monitor.changed.after), paragraph: served ? monitor.changed.paragraph : null }
      : null,
    added: keep(monitor.added),
    mon5,
  });
}
