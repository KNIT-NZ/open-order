import { extractPart3Answer, isThreePartDraft, stripPartScratchpad } from "@/lib/p807cq/q04-prompt";
import { isStructuralHeading, normalizeAnswerFormatting } from "@/lib/procedural-reasoning";

/**
 * Off unless the variable is exactly "1". A three-part draft whose Part 3 has
 * body content then meets the Bottom line presence check. Claim checks are
 * unchanged. Any other draft still needs a Bottom line heading.
 */
export const THREE_PART_BOTTOM_LINE_ENV = "OPEN_ORDER_THREE_PART_BOTTOM_LINE";

/** The route drops this trailer before the presence check. It is not Part 3 body content. */
const SETTLEMENT_LINE = /^Settlement:\s*(?:supported|partial|not_answered|settled|partly_settled|insufficient)\s*$/i;

/** Drop bracket citations and collapse spaces so both sides of the presence check use one form. */
function withoutBracketCitations(text: string): string {
  return text.replace(/\s*\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
}

export function threePartBottomLineEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[THREE_PART_BOTTOM_LINE_ENV] === "1";
}

/** Sentences in Part 3 that can stand in for a Bottom line. Empty when the selector is off, the draft is not three-part, or Part 3 has no body. */
export function part3BottomLinePresence(draft: string, env: NodeJS.ProcessEnv = process.env): string[] {
  if (!threePartBottomLineEnabled(env)) return [];
  if (!isThreePartDraft(draft)) return [];
  const body = stripPartScratchpad(extractPart3Answer(draft) ?? "");
  const probes: string[] = [];
  for (const line of normalizeAnswerFormatting(body).split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || isStructuralHeading(trimmed) || SETTLEMENT_LINE.test(trimmed)) continue;
    const probe = withoutBracketCitations(trimmed);
    if (probe && !probes.includes(probe)) probes.push(probe);
  }
  return probes;
}

/** True when the text still carries a Part 3 body sentence. An empty probe list never matches. */
export function part3BodySatisfiesBottomLine(text: string, probes: readonly string[]): boolean {
  if (probes.length === 0) return false;
  const hay = withoutBracketCitations(text);
  return probes.some((probe) => hay.includes(probe));
}
