// Approved wording. Change wording here only; no other file may contain these strings.
import provenance from "@/data/sources/standing-orders-2026.provenance.json";

export const STATUS_LINE_TEMPLATE =
  "Standing Orders {edition}, in force {inForce} · as at {asAt} · corpus {corpusId} · does not cover later amendments or sessional orders{srSegment} · Status: {status}";
export const STATUS_LINE_EDITION_UNVERIFIED = "Standing Orders edition not verified · Status: not verified";
export const STATUS_LINE_CHECKSUM_MISMATCH =
  "Standing Orders {edition} · corpus {corpusId} does not match the reviewed pack · Status: not verified";
export const STATUS_LINE_CLIENT_FALLBACK = "Status: not verified";
/** The edition caveat, byte-identical to its text in STATUS_LINE_TEMPLATE. Kept on every status line, whatever the edition check found. */
export const EDITION_CAVEAT = "does not cover later amendments or sessional orders";
export const STATUS_WORDS = { supported: "supported", partial: "partial", not_verified: "not verified" } as const;
export const STATUS_TOOLTIPS = {
  supported: "Every substantive line passed the source check.",
  partial: "Some lines were removed, rewritten or not fully checked.",
  not_verified: "The source check did not complete. Treat the listed authorities as starting points only.",
} as const;
export const STATUS_EXPLANATIONS = {
  supported: "Every substantive line passed Open Order's checks against its selected sources; not a ruling.",
  partial: "Some lines were removed, rewritten or not fully checked; read the cited sources yourself.",
  not_verified: "Checks did not run, did not finish or did not pass; treat listed sources as starting points only.",
} as const;
/** R4b: shown with the partial status when the claim check flagged an unanswered facet. */
export const UNANSWERED_PART_NOTICE = "Part of your question was not answered.";
/** Outage notice: leads every answer after an adjudication outage, fallback or served draft. */
export const OUTAGE_NOTICE_SECTION =
  "No answer to quote. Open Order could not check whether the listed sources apply to your question.";
/** Draft marker: marks a served draft after an adjudication outage. */
export const OUTAGE_DRAFT_MARKER = "Unchecked draft: do not quote";
/** Outage options line: stands in place of the "Your options" section of a served draft after an adjudication outage. */
export const OUTAGE_OPTIONS_LINE =
  "Options are not shown because Open Order could not check them. Check the official Standing Orders and Speakers’ Rulings, or ask the Office of the Clerk.";
/** Fallback notice: leads every fallback that is not an adjudication outage. */
export const FALLBACK_NOTICE = "No checked answer. Treat the listed sources as starting points only.";
/** Withheld card notice: stands in place of the fallback notice on a withheld answer card, where no sources are listed. */
export const WITHHELD_CARD_NOTICE = "No checked answer. The draft did not pass the checks, so no answer or sources are shown.";
/** Withheld card status explanation: the not-verified explanation without its source-list clause, because the card lists no sources. */
export const WITHHELD_NOT_VERIFIED_EXPLANATION = "Checks did not run, did not finish or did not pass.";
/** Withheld card outage notice: the outage notice without its source-list clause, because the card lists no sources. */
export const WITHHELD_OUTAGE_NOTICE = "No answer to quote. Open Order could not check.";
/** B-1: the card marker for an unconfirmed authority, visible word plus hidden text. */
export const UNCONFIRMED_CARD_MARKER = "Unconfirmed";
export const UNCONFIRMED_CARD_HIDDEN = " source: not confirmed to apply to your question";
/** Unconfirmed pill: the visible pill state, shown after the pill label ("SO 12 · unconfirmed"). */
export const UNCONFIRMED_PILL_SUFFIX = " · unconfirmed";
/** Unconfirmed pill name: the pill's accessible name and tooltip. */
export const UNCONFIRMED_PILL_NAME =
  "{corpusName} {label}, unconfirmed: not confirmed to apply to your question. Check it before relying on it.";
export function unconfirmedPillName(corpusName: string, label: string): string {
  return fill(UNCONFIRMED_PILL_NAME, { corpusName, label });
}
/** A-2: source-link titles by corpus. Any other corpus gets the copy hint alone. */
export const SOURCE_LINK_HINT = "Alt/Option-click to copy the link.";
export const SO_SOURCE_LINK_TITLE = "Open this Standing Order on Parliament’s website. Alt/Option-click to copy the link.";
export const SR_SOURCE_LINK_TITLE =
  "Open this ruling’s Speakers’ Rulings extract on Parliament’s website. Not itself an authoritative source: the ruling is in Hansard or the committee report. Alt/Option-click to copy the link.";
export function sourceLinkTitle(documentCorpus: string): string {
  if (documentCorpus === "standing_orders") return SO_SOURCE_LINK_TITLE;
  if (documentCorpus === "speakers_rulings") return SR_SOURCE_LINK_TITLE;
  return SOURCE_LINK_HINT;
}
/** B-2b: the withheld-answer Bottom line, followed by the citations and a full stop. */
export const WITHHELD_BODY_LEAD = "Relevant sources were found, but the draft answer did not pass the checks, so no answer is given";
export const SR_SEGMENT_EMPTY = "";
/** A-1: shown whenever a Speakers' Rulings source is cited, including when the edition check fails (Q4). */
export const SR_SEGMENT = " · Speakers’ Rulings 2023 (rulings to the end of the 53rd Parliament; predates the current Standing Orders; may have been superseded; not itself an authoritative source)";
export const FORBIDDEN_STATUS_WORDS = [/\bconfirmed\b/i, /\bofficial\b/i, /(?<!not )\bverified\b/i];
/** Visible text item 6: the AI-unavailable message, moved here from answer-route.ts; shown in the item 3 box. */
export const AI_UNAVAILABLE_NOTICE =
  "The AI provider is temporarily unavailable. Search still works, and you can retry in a moment.";
/** Visible text items 3 and 6: notices that lead a non-answer, shown in the warning box at the top of the card. */
export const LEAD_NOTICES = [FALLBACK_NOTICE, OUTAGE_NOTICE_SECTION, OUTAGE_DRAFT_MARKER, AI_UNAVAILABLE_NOTICE] as const;
/** Visible text item 4: the card heading when the status is not verified. */
export const SOURCES_ONLY_HEADING = "Sources only";
/** Visible text item 9: plain progress messages. The detailed stage labels stay in the debug copy. */
export const PROGRESS_MESSAGES = {
  reading: "Reading your question…",
  finding: "Finding the rules…",
  choosing: "Choosing the rules that apply…",
  drafting: "Drafting the answer…",
  checking: "Checking the answer against the rules…",
  done: "Done",
} as const;
/** Visible text item 9: retries use the item 7 message, the same words as the retry stage in answer-route.ts. */
export const RETRY_PROGRESS_MESSAGE = "The AI service was busy, trying again…";
/** Visible text item 9: the ask button while a request runs. */
export const WORKING_BUTTON_LABEL = "Working…";
/** Visible text item 10: shown when an answer request fails or its stream ends early. */
export const ANSWER_ERROR_MESSAGE = "Couldn't get an answer. Please try again, or search the texts directly.";
/** Visible text item 11: the collapsed panel and its hint. */
export const TRACE_PANEL_SUMMARY = "How this answer was built";
export const TRACE_PANEL_HINT = "plan and diagnostics";
/** Visible text item 13: visible beside a ruling Source link (reused from SR_SOURCE_LINK_TITLE). */
export const SR_SOURCE_CAVEAT = "Not itself an authoritative source";
/** Visible text item 14: the search panel heading. */
export const SOURCE_TEXT_HEADING = "Source text";

export const REVIEWED_SO_PACK = {
  edition: provenance.edition,
  inForce: provenance.effectiveDate,
  sha256: provenance.candidateSha256,
  loadedAt: provenance.productionLoad.loadedAt,
} as const;

export type DisplayStatus = keyof typeof STATUS_WORDS;

export type EditionFacts =
  | { ok: true; edition: string; inForce: string; asAt: string; corpusId: string; warning?: string }
  | {
      ok: false;
      reason: "query_failed" | "no_row" | "edition_missing" | "checksum_mismatch" | "load_date_missing";
      edition?: string;
      corpusId?: string;
    };

/** unansweredPart is present, and true, only on a partial line. */
export type StatusLine = { text: string; status: DisplayStatus; tooltip: string; unansweredPart?: true };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Calendar date, no timezone shift and no leading zero. */
export function formatStatusDate(iso: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${day} ${MONTHS[month - 1]} ${match[1]}`;
}

/** The SR clause goes just before the status word, on every line shape. */
function withSrSegment(line: string, srSegment: string): string {
  if (!srSegment) return line;
  const at = line.lastIndexOf(" · Status: ");
  return at < 0 ? `${line}${srSegment}` : `${line.slice(0, at)}${srSegment}${line.slice(at)}`;
}

/** The edition caveat goes before the SR clause and the status word, on every line shape. A line that has it is left as it is. */
export function withEditionCaveat(line: string): string {
  if (line.includes(EDITION_CAVEAT)) return line;
  if (line.startsWith(STATUS_CHIP_PREFIX)) return `${EDITION_CAVEAT}${SEGMENT_SEPARATOR}${line}`;
  const sr = line.indexOf(SR_SEGMENT);
  const at = sr >= 0 ? sr : line.lastIndexOf(STATUS_SUFFIX_SEPARATOR);
  const caveat = `${SEGMENT_SEPARATOR}${EDITION_CAVEAT}`;
  return at < 0 ? `${line}${caveat}` : `${line.slice(0, at)}${caveat}${line.slice(at)}`;
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? "");
}

export function assertStatusVocabulary(text: string): void {
  for (const pattern of FORBIDDEN_STATUS_WORDS) {
    if (pattern.test(text)) throw new Error("status line uses a forbidden word");
  }
}

export function buildStatusLine(input: {
  editionFacts: EditionFacts;
  displayStatus: DisplayStatus;
  srCited?: boolean;
  srSegment?: string;
  /** A route flag, never facet text: the validator left a facet of the question unanswered. */
  unansweredPart?: boolean;
}): StatusLine {
  const facts = input.editionFacts;
  const srSegment = input.srSegment ?? (input.srCited === true ? SR_SEGMENT : SR_SEGMENT_EMPTY);
  let status: DisplayStatus = input.displayStatus;
  let text: string;
  if (!facts.ok && facts.reason === "checksum_mismatch") {
    status = "not_verified";
    text = withSrSegment(withEditionCaveat(fill(STATUS_LINE_CHECKSUM_MISMATCH, {
      edition: facts.edition ?? "",
      corpusId: facts.corpusId ?? "",
    })), srSegment);
  } else if (!facts.ok) {
    status = "not_verified";
    text = withSrSegment(withEditionCaveat(STATUS_LINE_EDITION_UNVERIFIED), srSegment);
  } else {
    text = fill(STATUS_LINE_TEMPLATE, {
      edition: facts.edition,
      inForce: facts.inForce,
      asAt: facts.asAt,
      corpusId: facts.corpusId,
      srSegment,
      status: STATUS_WORDS[status],
    });
  }
  assertStatusVocabulary(text);
  assertStatusVocabulary(STATUS_TOOLTIPS[status]);
  if (status === "partial" && input.unansweredPart === true) {
    return { text, status, tooltip: STATUS_TOOLTIPS[status], unansweredPart: true };
  }
  return { text, status, tooltip: STATUS_TOOLTIPS[status] };
}

export function parseStatusLine(value: unknown): StatusLine {
  if (value && typeof value === "object") {
    const record = value as { text?: unknown; status?: unknown; tooltip?: unknown; unansweredPart?: unknown };
    const status = record.status;
    if (
      typeof record.text === "string"
      && record.text.length > 0
      && (status === "supported" || status === "partial" || status === "not_verified")
      && typeof record.tooltip === "string"
    ) {
      const text = withEditionCaveat(record.text);
      return status === "partial" && record.unansweredPart === true
        ? { text, status, tooltip: record.tooltip, unansweredPart: true }
        : { text, status, tooltip: record.tooltip };
    }
  }
  return {
    text: withEditionCaveat(STATUS_LINE_CLIENT_FALLBACK),
    status: "not_verified",
    tooltip: STATUS_TOOLTIPS.not_verified,
  };
}

/** Hook-level stream result. An error, or no done event, leaves the line unset. */
export function statusLineFromEvents(events: Array<{ event: string; data?: unknown }>): StatusLine | null {
  let line: StatusLine | null = null;
  let finished = false;
  for (const item of events) {
    if (item.event === "error") return null;
    if (item.event === "done") {
      finished = true;
      const payload = item.data as { statusLine?: unknown } | undefined;
      line = parseStatusLine(payload?.statusLine);
    }
  }
  return finished ? line : null;
}

const STATUS_CHIP_PREFIX = "Status: ";
const STATUS_SUFFIX_SEPARATOR = " · Status: ";
const SEGMENT_SEPARATOR = " · ";
const CORPUS_ID_PIECE = / · corpus [^\s·]+(?= · )/;

/**
 * Visible text item 1: the chip, the edition line and the ruling clause. The corpus code is hidden from view;
 * line.text keeps it for the debug copy, and the checksum-mismatch line keeps it on screen.
 */
export type StatusLineDisplay = { chip: string; details: string; ruling: string };
export function statusLineDisplay(line: StatusLine): StatusLineDisplay {
  const chip = `${STATUS_CHIP_PREFIX}${STATUS_WORDS[line.status]}`;
  let rest = line.text;
  const at = rest.lastIndexOf(STATUS_SUFFIX_SEPARATOR);
  if (at >= 0) rest = rest.slice(0, at);
  else if (rest.startsWith(STATUS_CHIP_PREFIX)) rest = "";
  let ruling = "";
  if (rest.includes(SR_SEGMENT)) {
    rest = rest.replace(SR_SEGMENT, "");
    ruling = SR_SEGMENT.slice(SEGMENT_SEPARATOR.length);
  }
  return { chip, details: rest.replace(CORPUS_ID_PIECE, ""), ruling };
}

/** Visible text item 9: the plain message for a stage event, or null to keep the current message. */
export function progressMessage(key: string | undefined, label: string | undefined): string | null {
  if (label !== undefined && (label === RETRY_PROGRESS_MESSAGE || /^Retrying\b/.test(label))) return RETRY_PROGRESS_MESSAGE;
  switch (key) {
    case "planning": return PROGRESS_MESSAGES.reading;
    case "retrieving": return PROGRESS_MESSAGES.finding;
    case "selecting": return PROGRESS_MESSAGES.choosing;
    case "answering": return PROGRESS_MESSAGES.drafting;
    case "validating": return PROGRESS_MESSAGES.checking;
    default: return null;
  }
}

/** Visible text items 3 and 6: the notices that lead an answer, split from its body. Other text is left as written. */
export function splitLeadNotices(answerText: string): { notices: string[]; body: string } {
  const notices: string[] = [];
  let rest = answerText.trim();
  for (;;) {
    const found = LEAD_NOTICES.find((notice) => rest === notice || rest.startsWith(`${notice}\n`));
    if (!found) break;
    notices.push(found);
    rest = rest.slice(found.length).replace(/^\s+/, "");
  }
  return notices.length === 0 ? { notices, body: answerText } : { notices, body: rest };
}
