// Approved reader wording for the corrections page, the correction record and the copy button.
// Each value is pinned by length and sha256 in tests/corrections-wording-pins.test.ts.

export const CORRECTIONS_OPENING = "Found something wrong? Tell us. We fix Open Order and its sources. We cannot change a Speaker's ruling or any decision of the House.";
export const CORRECTIONS_PRIVACY = "Send only what you choose to. Leave out confidential, privileged or identifying details. Open Order does not keep your questions, so we cannot see what you asked. We delete correction emails once they are dealt with.";
export const EMAIL_LINK_TEXT = "Email a correction";
export const EMAIL_SUBJECT = "Open Order correction";
export const EMAIL_BODY_TEMPLATE = "What was wrong:\n\nWhat the official source says (for example SO number or Speakers' Rulings reference):\n\nPart of the answer you are querying (optional):\n\nCredit me by name in the corrections list? (yes/no)";
export const CREDIT_LINE = "Tell us if you would like to be credited. Otherwise we will not name you.";
export const ISSUE_LINK_TEXT = "Report a non-sensitive error on GitHub (public; needs a GitHub account)";
export const TRIAGE_LINE = "The Open Order maintainer at KNIT reviews each report.";
export const RESPONSE_BAND = "Best effort by a small team. We usually reply within 5 working days.";
export const RECORD_INTRO = "This is the public list of material corrections to Open Order. We do not keep questions, so we cannot send corrected answers to people who asked before. If you relied on an earlier answer, check this list. We never name people who report errors unless they ask us to.";
export const RECORD_EMPTY = "No corrections recorded yet.";
export const COPY_ANSWER_LABEL = "Copy this answer";

// The reader coverage statement, one line per paragraph.
export const COVERAGE_STATEMENT_LINES = [
  "Open Order searches two sources only: the Standing Orders 2026 (in force 2 October 2026, with all six appendices) and Speakers' Rulings 2023.",
  "It does not hold sessional orders, later amendments, leave or Business Committee decisions, select committee practice material, McGee's Parliamentary Practice in New Zealand, the Cabinet Manual, Hansard, legislation, or any Speaker's ruling made after 2023.",
  "Speakers' Rulings 2023 predates the current Standing Orders. A ruling may since have been changed or superseded, and Open Order keeps no record of that.",
  "Each answer is checked only against the sources Open Order selected for it, not against every rule that might apply, and its search can miss relevant provisions.",
  "If your question depends on anything Open Order does not hold, check the official sources or ask the Office of the Clerk. In the House, the Speaker's ruling governs.",
  "Open Order does not give its own readings of tikanga or of te reo Māori texts; where a Standing Order states the point, it quotes it without adding to it.",
] as const;

// The first sentence of the record intro links to the record.
export const RECORD_INTRO_LEAD = RECORD_INTRO.slice(0, RECORD_INTRO.indexOf(". ") + 1);
export const RECORD_INTRO_REST = RECORD_INTRO.slice(RECORD_INTRO_LEAD.length);

export const ISSUE_CHOOSER_URL = "https://github.com/KNIT-NZ/open-order/issues/new/choose";
export const CORRECTIONS_RECORD_URL = "https://github.com/KNIT-NZ/open-order/blob/main/CORRECTIONS.md";

// Fixed subject and fixed body prompt only. Nothing from the question, the answer or the page state.
export function correctionMailto(address: string): string {
  return `mailto:${address}?subject=${encodeURIComponent(EMAIL_SUBJECT)}&body=${encodeURIComponent(EMAIL_BODY_TEMPLATE)}`;
}
