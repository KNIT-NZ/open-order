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
  /** ordinary covers repair and reconstruction, which use the same headings. */
  layout: "ordinary" | "three_part" | "outage" | "unrecognised";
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

/**
 * The text claim extraction should read.
 * A part draft contributes Part 3 only. A demoted outage draft keeps its body
 * sentences. A marked heading is read as the plain heading. Anything else is
 * unchanged, so a cited sentence with no answer heading is still not a claim.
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
  const marked = canonicalizeMarkedHeadings(text);
  const ordinary = marked.split("\n").some((line) => line.trim() === "Bottom line:");
  return { text: marked, part3: false, layout: ordinary ? "ordinary" : "unrecognised" };
}
