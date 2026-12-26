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

const CHECKS_DID_NOT_RUN = new Set([
  "",
  "none",
  "no_authority_selected",
  "planning_unavailable",
  "sources_insufficient",
  "empty_draft",
]);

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
const LIST_ITEM = /^(?:\(\d+\)|\([A-Za-z]\)|\d+[.)]|[A-Za-z][.)]|[-*+•])\s+\S/;
const PAREN_ROMAN = /^\(([ivxlcdm]{2,})\)\s+\S/i;
const ROMAN_NUMERAL = /^(?:m{0,4})(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i;
const UNFINISHED_FALLBACK = /unavailable|timeout|deadline|abort|interrupted|rate_limited|upstream/;

export type CheckOutcome = "did_not_run" | "did_not_finish" | "did_not_pass";

export function cardLayoutEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[CARD_LAYOUT_ENV] === "1";
}

/**
 * Which of the three withheld check outcomes the fallback code names.
 * A missing code, or a stop before a check, did not run.
 * An unknown code is not reported as "did not run": an unfinished check did not finish,
 * and any other named fallback is a check that finished and did not pass.
 */
export function checkOutcome(fallbackCode: string | null | undefined): CheckOutcome {
  const code = String(fallbackCode ?? "").trim();
  if (CHECKS_DID_NOT_RUN.has(code)) return "did_not_run";
  if (CHECKS_DID_NOT_FINISH.has(code) || UNFINISHED_FALLBACK.test(code)) return "did_not_finish";
  if (CHECKS_DID_NOT_PASS.has(code)) return "did_not_pass";
  return "did_not_pass";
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

function isListItem(line: string): boolean {
  const trimmed = line.trim();
  if (LIST_ITEM.test(trimmed)) return true;
  const roman = PAREN_ROMAN.exec(trimmed);
  return roman !== null && ROMAN_NUMERAL.test(roman[1] ?? "");
}

/** Numbered markers, lettered markers, parenthesised roman markers, bullets, and other list items, including one written after a heading on the same line. */
function listItemCount(text: string): number {
  let count = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (isListItem(line)) {
      count += 1;
      continue;
    }
    const inline = /^[^:]{1,80}:\s+(\S.*)$/.exec(line);
    if (inline && isListItem(inline[1] ?? "")) count += 1;
  }
  return count;
}

/**
 * Drop a lone "(1)" list marker when the body has one item.
 * Numbered items, lettered items such as "(a)", parenthesised roman items such as "(ii)", and bullets count.
 * More than one item keeps every marker. A provision number such as "SO 89(1)" is not a list item.
 */
export function dropLoneListMarker(text: string): string {
  if (listItemCount(text) !== 1) return text;
  const numbers = new Set<string>();
  for (const match of text.matchAll(LIST_MARKER)) numbers.add(match[1] ?? "");
  if (numbers.size !== 1 || !numbers.has("1")) return text;
  return text.replace(/(?<=^|[\s:])\(1\)\s+/g, "");
}
