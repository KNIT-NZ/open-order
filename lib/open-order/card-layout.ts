// Card layout for an outside reader. Off unless OPEN_ORDER_CARD_LAYOUT is exactly "1".
// New sentences here are collected in docs/offline-card-wording.md and are not approved for live serving.
import { OUTAGE_OPTIONS_LINE, TRACE_PANEL_HINT } from "@/lib/open-order/status-line";

export const CARD_LAYOUT_ENV = "OPEN_ORDER_CARD_LAYOUT";

/** The withheld card's next step: the existing options-line sentence, not a new one. */
export const CARD_WITHHELD_NEXT_STEP = OUTAGE_OPTIONS_LINE.slice(
  OUTAGE_OPTIONS_LINE.indexOf("Check the official Standing Orders"),
);

export const CARD_CHECKS_DID_NOT_RUN = "Checks did not run.";
export const CARD_CHECKS_DID_NOT_FINISH = "Checks did not finish.";
export const CARD_CHECKS_DID_NOT_PASS = "Checks did not pass.";
export const CARD_OUTSIDE_CORPUS = "The asked-for source is outside what Open Order holds.";
export const CARD_DIAGNOSTICS_NOT_AUTHORITIES = "Diagnostics, not authorities.";
/** A withheld card has no answer, so the diagnostics title reuses the existing hint. */
export const CARD_WITHHELD_DIAGNOSTICS_TITLE = TRACE_PANEL_HINT;

const CHECKS_DID_NOT_FINISH = new Set([
  "drafting_unavailable",
  "validation_unavailable",
  "answer_check_unavailable",
]);

const CHECKS_DID_NOT_PASS = new Set([
  "prune_emptied_draft",
  "invalid_citations",
  "ungrounded_mentions",
  "no_grounded_claims",
  "unrecognised_layout",
  "not_responsive",
  "validation_rejected",
  "bottom_line_lost",
]);

/** Sources named in the question that Open Order does not hold. */
const OUTSIDE_HELD_CORPUS = [
  /\bcabinet\s+manual\b/i,
  /\bhansard\b/i,
  /\bnzpd\b/i,
  /\bparliamentary\s+debates\b/i,
  /\bmcgee\b/i,
  /\bsessional\s+orders?\b/i,
  /\bselect\s+committee\s+practice\b/i,
];

const LIST_MARKER = /(?<=^|[\s:])\((\d+)\)(?=\s)/g;

export type CheckOutcome = "did_not_run" | "did_not_finish" | "did_not_pass";

export function cardLayoutEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[CARD_LAYOUT_ENV] === "1";
}

/** Which of the three withheld check outcomes the fallback code names. A missing code did not run. */
export function checkOutcome(fallbackCode: string | null | undefined): CheckOutcome {
  const code = String(fallbackCode ?? "").trim();
  if (CHECKS_DID_NOT_FINISH.has(code)) return "did_not_finish";
  if (CHECKS_DID_NOT_PASS.has(code)) return "did_not_pass";
  return "did_not_run";
}

export function checkOutcomeSentence(outcome: CheckOutcome): string {
  if (outcome === "did_not_finish") return CARD_CHECKS_DID_NOT_FINISH;
  if (outcome === "did_not_pass") return CARD_CHECKS_DID_NOT_PASS;
  return CARD_CHECKS_DID_NOT_RUN;
}

/** True when the question asks for a source Open Order does not hold. */
export function askedSourceOutsideHeldCorpus(question: string): boolean {
  return OUTSIDE_HELD_CORPUS.some((pattern) => pattern.test(question));
}

/**
 * Drop a lone "(1)" list marker when the body has one item.
 * A body with more than one numbered item keeps every marker.
 * A provision number such as "SO 89(1)" is not a list marker.
 */
export function dropLoneListMarker(text: string): string {
  const numbers = new Set<string>();
  for (const match of text.matchAll(LIST_MARKER)) numbers.add(match[1] ?? "");
  if (numbers.size !== 1 || !numbers.has("1")) return text;
  return text.replace(/(?<=^|[\s:])\(1\)\s+/g, "");
}
