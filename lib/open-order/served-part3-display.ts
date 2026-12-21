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

/**
 * Drops every sentence that carries an unverified citation marker.
 * A leftover that is only a citation label is not a grounded claim.
 */
export function dropUnverifiedCitationClaims(answerText: string): { text: string; removed: number; grounded: boolean } {
  const text = String(answerText ?? "");
  const parts = text.split(/(?<=[.?!])\s+/);
  const kept: string[] = [];
  let removed = 0;
  for (const part of parts) {
    if (!part.trim()) continue;
    if (sentenceCarriesUnverifiedCitation(part)) {
      removed += 1;
      continue;
    }
    kept.push(part.trim());
  }
  const body = kept.join(" ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  const words = body.replace(/\[[^\]\n]*\]/g, " ").replace(/[^A-Za-z]+/g, " ").trim();
  return { text: words ? body : "", removed, grounded: words.length > 0 };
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
 * When nothing grounded remains, the frozen fallback notice is the answer text and
 * the state is not answered. Notices are suppressed only while the answer stays served.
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
