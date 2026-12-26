import { stripPartScratchpad } from "@/lib/p807cq/q04-prompt";
import { OUTAGE_DRAFT_MARKER, OUTAGE_NOTICE_SECTION, OUTAGE_OPTIONS_LINE } from "@/lib/open-order/status-line";

/**
 * Draft shapes the answer route emits.
 * Repair text uses the ordinary headings. A reconstruction is those headings
 * with a new Bottom line sentence written in front. Outage text is the demoted
 * draft: the notice and marker lead, and the Bottom line heading is gone.
 */
export const ROUTE_DRAFT_LAYOUTS = ["ordinary", "three_part", "repair", "reconstruction", "outage"] as const;
export type RouteDraftLayout = (typeof ROUTE_DRAFT_LAYOUTS)[number];

export type PreparedDraft = {
  text: string;
  /** Cited sentences are claims even without a Bottom line heading. */
  part3: boolean;
  /**
   * ordinary covers repair and reconstruction.
   * answer is a bare cited sentence or one of the answer headings.
   * cited is any other text that still has a citation, so the checks run,
   * without standing in for a Bottom line.
   * unrecognised has no cited sentence to check.
   */
  layout: "ordinary" | "three_part" | "outage" | "answer" | "cited" | "unrecognised";
};

const STRUCTURAL = new Set([
  "Bottom line:",
  "What this means:",
  "Your options:",
  "Risks or constraints:",
  "Best authorities to inspect or cite:",
]);

const MARKED_HEADINGS: ReadonlyArray<readonly [string, string]> = [
  ["bottom line", "Bottom line:"],
  ["what this means", "What this means:"],
  ["your options", "Your options:"],
  ["risks or constraints", "Risks or constraints:"],
  ["risks and constraints", "Risks or constraints:"],
  ["best authorities to inspect or cite", "Best authorities to inspect or cite:"],
];

const SETTLEMENT_LINE = /^Settlement:\s*(?:supported|partial|not_answered|settled|partly_settled|insufficient)\s*$/i;
const PART_WORD = /^(?:answer|answers|conditions|condition|placement|placements)$/i;

export type PartHeading = { part: 1 | 2 | 3; inline: string };

/** A heading line the route's drafter or its post-check can emit. A sentence that merely mentions a part is not one. */
export function partHeadingAt(line: string): PartHeading | null {
  const match = /^(?:#{1,6}[ \t]+)?(?:\*\*|__)?[ \t]*part[ \t]*([123])\b(.*)$/i.exec(line.trim());
  if (!match) return null;
  let rest = (match[2] ?? "").replace(/^(?:\*\*|__)[ \t]*/, "").trim();
  const part = Number(match[1]) as 1 | 2 | 3;
  if (rest === "" || rest === ".") return { part, inline: "" };
  const headed = /^[,:\u2013\u2014-][ \t]*(?:\*\*|__)?[ \t]*([A-Za-z]+)(?:\*\*|__)?\.?[ \t]*(.*)$/.exec(rest);
  if (!headed || !PART_WORD.test(headed[1] ?? "")) return null;
  return { part, inline: (headed[2] ?? "").replace(/^(?:\*\*|__)[ \t]*/, "").trim() };
}

/** Part 3 body, or "" when a part heading is present but Part 3 has no body. Null when this is not a part draft. */
export function liftAnswerPart3(draft: string): string | null {
  const lines = String(draft ?? "").replace(/\r\n/g, "\n").split("\n");
  const marks = lines.map((line) => partHeadingAt(line));
  if (!marks.some((mark) => mark)) return null;
  if (!marks.some((mark) => mark?.part === 3)) return "";
  const body: string[] = [];
  let inPart3 = false;
  for (let index = 0; index < lines.length; index += 1) {
    const mark = marks[index];
    if (mark) {
      inPart3 = mark.part === 3;
      if (mark.part === 3 && mark.inline) body.push(mark.inline);
      continue;
    }
    if (inPart3) body.push(lines[index] ?? "");
  }
  return stripPartScratchpad(body.join("\n"));
}

/** A marked or hashed structural heading becomes the plain heading. Any other line is unchanged. */
export function canonicalizeMarkedHeadings(text: string): string {
  return String(text ?? "").split("\n").map((line) => markedHeading(line) ?? line).join("\n");
}

function markedHeading(line: string): string | null {
  let bare = line.trim();
  if (!bare || STRUCTURAL.has(bare)) return null;
  let marked = false;
  for (let step = 0; step < 4; step += 1) {
    const hashed = /^(#{1,6})[ \t]+(.+)$/.exec(bare);
    if (hashed) {
      marked = true;
      bare = hashed[2].trim();
      continue;
    }
    const wrapped = /^(\*\*|__)(.+?)\1[ \t]*$/.exec(bare);
    if (wrapped) {
      marked = true;
      bare = wrapped[2].trim();
      continue;
    }
    break;
  }
  if (!marked) return null;
  const key = bare.replace(/[:\s]+$/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const found = MARKED_HEADINGS.find(([name]) => name === key);
  return found ? found[1] : null;
}

function hasPlainBottomLine(text: string): boolean {
  return canonicalizeMarkedHeadings(text).split("\n").some((line) => line.trim() === "Bottom line:");
}

/** The demoted outage draft: its notice or marker is present and the Bottom line heading is gone. */
export function isDemotedOutage(text: string): boolean {
  const value = String(text ?? "");
  return (value.includes(OUTAGE_NOTICE_SECTION) || value.includes(OUTAGE_DRAFT_MARKER)) && !hasPlainBottomLine(value);
}

function stripOutageChrome(text: string): string {
  return text.split("\n").filter((line) => {
    const trimmed = line.trim();
    return trimmed !== OUTAGE_NOTICE_SECTION && trimmed !== OUTAGE_DRAFT_MARKER && trimmed !== OUTAGE_OPTIONS_LINE;
  }).join("\n");
}

/** Sentences that can stand in for a Bottom line. Empty unless this is a part draft with a Part 3 body. */
export function broadBottomLineProbes(draft: string): string[] {
  const lifted = liftAnswerPart3(draft);
  if (lifted === null || !lifted.trim()) return [];
  return sentenceProbes(lifted);
}

/** Body sentences, without bracket citations, skipping headings and the settlement trailer. */
export function sentenceProbes(body: string): string[] {
  const probes: string[] = [];
  for (const line of String(body ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || STRUCTURAL.has(trimmed) || SETTLEMENT_LINE.test(trimmed) || partHeadingAt(trimmed)) continue;
    const probe = trimmed.replace(/\s*\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
    if (probe && !probes.includes(probe)) probes.push(probe);
  }
  return probes;
}

const INLINE_HEADING = /^(bottom line|what this means|your options|risks or constraints|best authorities to inspect or cite)$/i;

function plainHeading(words: string): string | null {
  const found = MARKED_HEADINGS.find(([name]) => name === words.toLowerCase().replace(/\s+/g, " ").trim());
  return found ? found[1] : null;
}

/** "Bottom line: sentence" and "**Bottom line:** sentence" become a heading line plus the sentence. */
function splitInlineHeadings(text: string): string {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    const wrapped = /^\*\*([^*]+):\s*(.+)\*\*$/.exec(trimmed);
    const wrappedHeading = wrapped ? plainHeading(wrapped[1] ?? "") : null;
    if (wrapped && wrappedHeading && (wrapped[2] ?? "").trim()) {
      out.push(wrappedHeading, (wrapped[2] ?? "").trim());
      continue;
    }
    const inline = /^(?:\*\*|__)?\s*([^:*]+?)\s*:\s*(?:\*\*|__)?\s*(.+)$/.exec(trimmed);
    const inlineHeading = inline ? plainHeading(inline[1] ?? "") : null;
    if (inline && inlineHeading && (inline[2] ?? "").trim() && INLINE_HEADING.test((inline[1] ?? "").trim())) {
      out.push(inlineHeading, (inline[2] ?? "").replace(/^(?:\*\*|__)\s*/, "").replace(/\s*(?:\*\*|__)$/, "").trim());
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

/** Answer headings that are not the strict Part 3 line. The body after the heading is the answer. */
function answerHeading(line: string): { inline: string } | null {
  const trimmed = line.trim();
  const patterns = [
    /^answer\s*:\s*(.*)$/i,
    /^section\s+3\s*,\s*answer\.?\s*(.*)$/i,
    /^part\s+3\s*\(\s*answer\s*\)\.?\s*(.*)$/i,
    /^3\.\s*answer\.?\s*(.*)$/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(trimmed);
    if (match) return { inline: (match[1] ?? "").trim() };
  }
  return null;
}

function liftAnswerHeading(text: string): string | null {
  const lines = text.split("\n");
  if (!lines.some((line) => answerHeading(line))) return null;
  const body: string[] = [];
  let started = false;
  for (const line of lines) {
    const mark = answerHeading(line);
    if (mark) {
      started = true;
      if (mark.inline) body.push(mark.inline);
      continue;
    }
    if (started) body.push(line);
  }
  return body.join("\n").trim();
}

function hasCitation(text: string): boolean {
  return /\[[^\]\n]+\]/.test(text);
}

/** Cited lines and no section heading. "What this means:" plus a sentence is not this. */
function isBareCited(text: string): boolean {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0 || lines.some((line) => STRUCTURAL.has(line) || answerHeading(line) !== null || partHeadingAt(line) !== null)) return false;
  return lines.some((line) => hasCitation(line));
}

/**
 * The text claim extraction should read.
 * A part draft contributes Part 3 only. A demoted outage draft keeps its body
 * sentences. A marked heading, an inline heading, and the other answer headings
 * are read as the answer. A cited sentence with no heading is still a claim.
 * Text with no cited sentence stays unrecognised.
 */
export function prepareLayoutDraft(answerText: string): PreparedDraft {
  const text = String(answerText ?? "").replace(/\r\n/g, "\n");
  const lifted = liftAnswerPart3(text);
  if (lifted !== null) {
    return { text: canonicalizeMarkedHeadings(lifted), part3: true, layout: "three_part" };
  }
  if (isDemotedOutage(text)) {
    return { text: canonicalizeMarkedHeadings(stripOutageChrome(text)), part3: true, layout: "outage" };
  }
  const marked = canonicalizeMarkedHeadings(splitInlineHeadings(text));
  if (marked.split("\n").some((line) => line.trim() === "Bottom line:")) {
    return { text: marked, part3: false, layout: "ordinary" };
  }
  const answer = liftAnswerHeading(marked);
  if (answer !== null) {
    if (!hasCitation(answer)) return { text: marked, part3: false, layout: "unrecognised" };
    return { text: answer, part3: true, layout: "answer" };
  }
  if (isBareCited(marked)) return { text: marked, part3: true, layout: "answer" };
  if (hasCitation(marked)) return { text: marked, part3: true, layout: "cited" };
  return { text: marked, part3: false, layout: "unrecognised" };
}
