// Display of a served Part 3 answer. Pure: the route and a local re-render of a stored
// done payload both call these functions. No question or answer text is logged.
import {
  FALLBACK_NOTICE,
  OUTAGE_NOTICE_SECTION,
  STATUS_TOOLTIPS,
  STATUS_WORDS,
  type StatusLine,
} from "@/lib/open-order/status-line";

/** Bracketed markers that are not a checked citation. The route placeholder is the first. */
const UNVERIFIED_CITATION = /\[(?:[^\]\n]*\b(?:citation\s+not\s+verified|citation\s+needed|citation\s+unverified|citation\s+required|unverified\s+citation)\b[^\]\n]*|unverified|not\s+verified)\]/i;

/** A real citation label, as opposed to a placeholder bracket. */
const CITED_LABEL = /\[[^\]\n]*\d[^\]\n]*\]/;

export function sentenceCarriesUnverifiedCitation(sentence: string): boolean {
  return UNVERIFIED_CITATION.test(sentence);
}

/** Exception, condition or limit. Generic English, not wording from a particular question. */
const QUALIFIER = /\b(?:do not apply|does not apply|unless|except|only if|provided that|subject to)\b|\bif\b[^.]{0,120}\bapplies\b|\bnot\b[^.]{0,80}\bif\b/i;
const PROVISION = /\b(?:standing\s+orders?|so)\s+(\d+)/gi;

function claimWords(text: string): string {
  return text.replace(/\[[^\]\n]*\]/g, " ").replace(/[^A-Za-z]+/g, " ").trim();
}

function provisionNumbers(text: string): Set<string> {
  const found = new Set<string>();
  for (const match of text.matchAll(new RegExp(PROVISION.source, PROVISION.flags))) {
    if (match[1]) found.add(match[1]);
  }
  return found;
}

/**
 * A removed claim qualifies a kept claim when it limits the same Standing Order
 * (a subsection counts as that order). Qualifier language with no tie to a kept
 * order does not. A tie that is not clearly a different order falls back.
 */
function qualifiesKeptClaim(removed: string, kept: string[]): boolean {
  if (!QUALIFIER.test(removed)) return false;
  const removedNumbers = provisionNumbers(removed);
  const keptNumbers = new Set<string>();
  for (const claim of kept) {
    for (const number of provisionNumbers(claim)) keptNumbers.add(number);
  }
  if (removedNumbers.size === 0) return false;
  for (const number of removedNumbers) {
    if (keptNumbers.has(number)) return true;
  }
  if (keptNumbers.size === 0) return true;
  return false;
}

/**
 * Drops every sentence that carries an unverified citation marker.
 * A leftover that is only a citation label stays with the sentence it follows.
 * When a removed sentence qualifies a kept claim on the same order, nothing is served.
 */
export function dropUnverifiedCitationClaims(answerText: string): { text: string; removed: number; grounded: boolean } {
  const text = String(answerText ?? "");
  const parts = text.split(/(?<=[.?!])\s+/).map((part) => part.trim()).filter(Boolean);
  const claims: string[] = [];
  for (const part of parts) {
    const previous = claims[claims.length - 1];
    if (previous && !claimWords(part)) {
      claims[claims.length - 1] = `${previous} ${part}`.trim();
      continue;
    }
    claims.push(part);
  }
  const kept: string[] = [];
  const removed: string[] = [];
  for (const claim of claims) {
    if (sentenceCarriesUnverifiedCitation(claim)) removed.push(claim);
    else kept.push(claim);
  }
  if (removed.some((claim) => qualifiesKeptClaim(claim, kept))) {
    return { text: "", removed: removed.length, grounded: false };
  }
  const body = kept.join(" ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  const words = claimWords(body);
  return { text: words ? body : "", removed: removed.length, grounded: words.length > 0 };
}

function retargetVerifiedStatus(line: StatusLine, answerState: "supported" | "partial"): StatusLine {
  if (line.status !== "not_verified") return line;
  return {
    ...line,
    status: answerState,
    tooltip: STATUS_TOOLTIPS[answerState],
    text: line.text.replace(/Status:\s*not verified\s*$/i, `Status: ${STATUS_WORDS[answerState]}`),
  };
}

/**
 * For a served, cited Part 3 whose state is supported or partial, drop the
 * "No answer to quote…" notice and a not-verified status. Every other answer
 * is returned as given.
 */
export function suppressCitedServedNotices(input: {
  answerText: string;
  answerState: string;
  authorityCount: number;
  statusLine: StatusLine | null;
}): { answerText: string; statusLine: StatusLine | null } {
  const served = input.answerState === "supported" || input.answerState === "partial";
  const cited = input.authorityCount > 0 && CITED_LABEL.test(input.answerText);
  if (!served || !cited) return { answerText: input.answerText, statusLine: input.statusLine };
  const answerText = input.answerText.split(OUTAGE_NOTICE_SECTION).join("").replace(/^\s+/, "").trim();
  const state = input.answerState === "partial" ? "partial" : "supported";
  const statusLine = input.statusLine
    ? retargetVerifiedStatus(input.statusLine, state)
    : input.statusLine;
  return { answerText, statusLine };
}

/**
 * One pass for a stored or live Part 3 payload. A placeholder sentence is removed.
 * When nothing grounded remains, or a removed sentence qualifies a kept claim
 * on the same order, the frozen fallback notice is the answer text and the state
 * is not answered.
 * Notices are suppressed only while the answer stays served.
 */
export function presentCitedPart3Answer(input: {
  answerText: string;
  answerState: string;
  authorityCount: number;
  statusLine: StatusLine | null;
}): {
  answerText: string;
  answerState: string;
  statusLine: StatusLine | null;
  abstained: boolean;
  fallback: boolean;
} {
  const dropped = dropUnverifiedCitationClaims(input.answerText);
  if (!dropped.grounded) {
    return {
      answerText: FALLBACK_NOTICE,
      answerState: "not_answered",
      statusLine: input.statusLine,
      abstained: true,
      fallback: true,
    };
  }
  const presented = suppressCitedServedNotices({
    answerText: dropped.text,
    answerState: input.answerState,
    authorityCount: input.authorityCount,
    statusLine: input.statusLine,
  });
  return { ...presented, answerState: input.answerState, abstained: false, fallback: false };
}
