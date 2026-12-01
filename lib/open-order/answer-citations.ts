import { citationTokenMatchesLabel } from "@/lib/procedural-mechanisms";

export type AnswerCiteAuthority = {
  citationLabel: string;
  documentCorpus: string;
  sectionKey: string;
  sectionId: string;
};

export type AnswerCiteSegment =
  | { kind: "text"; text: string }
  | {
      kind: "pill";
      /** Exact source slice, so plain-text export can rebuild the bracket text. */
      original: string;
      /** Visible pinpoint, with surrounding whitespace removed. */
      label: string;
      authority: AnswerCiteAuthority;
    };

const DRAWER_CORPORA = new Set(["standing_orders", "speakers_rulings"]);

function isDrawerAuthority(authority: AnswerCiteAuthority): boolean {
  return Boolean(
    authority.citationLabel.trim()
    && authority.sectionKey.trim()
    && authority.sectionId.trim()
    && DRAWER_CORPORA.has(authority.documentCorpus),
  );
}

/**
 * Longest matching authority wins. "SO 4(2)" selects a section labelled
 * "SO 4(2)" when one is in the answer's authorities, otherwise the parent
 * "SO 4". The search drawer focuses that section card; it has no subclause target.
 */
export function resolveAnswerCite(
  token: string,
  authorities: readonly AnswerCiteAuthority[],
): AnswerCiteAuthority | null {
  const cited = token.trim();
  if (!cited) return null;
  let best: AnswerCiteAuthority | null = null;
  for (const authority of authorities) {
    if (!isDrawerAuthority(authority)) continue;
    if (!citationTokenMatchesLabel(cited, authority.citationLabel)) continue;
    if (!best || authority.citationLabel.length > best.citationLabel.length) best = authority;
  }
  return best;
}

function splitBracketInner(inner: string): Array<{ kind: "token" | "sep"; value: string }> {
  const pieces: Array<{ kind: "token" | "sep"; value: string }> = [];
  const splitter = /(\s*[,;]\s*|\s+\band\b\s+)/gi;
  let last = 0;
  for (const match of inner.matchAll(splitter)) {
    const index = match.index ?? 0;
    if (index > last) pieces.push({ kind: "token", value: inner.slice(last, index) });
    pieces.push({ kind: "sep", value: match[0] });
    last = index + match[0].length;
  }
  if (last < inner.length) pieces.push({ kind: "token", value: inner.slice(last) });
  return pieces;
}

export function segmentAnswerCitations(
  text: string,
  authorities: readonly AnswerCiteAuthority[],
): AnswerCiteSegment[] {
  if (!text || authorities.length === 0) return [{ kind: "text", text }];
  const segments: AnswerCiteSegment[] = [];
  const brackets = /\[([^[\]]+)\]/g;
  let cursor = 0;
  for (const match of text.matchAll(brackets)) {
    const start = match.index ?? 0;
    const inner = match[1] ?? "";
    const pieces = splitBracketInner(inner);
    const tokens = pieces.filter((piece) => piece.kind === "token");
    if (tokens.length === 0 || tokens.every((piece) => !resolveAnswerCite(piece.value, authorities))) {
      continue;
    }
    if (start > cursor) segments.push({ kind: "text", text: text.slice(cursor, start) });
    segments.push({ kind: "text", text: "[" });
    for (const piece of pieces) {
      if (piece.kind === "sep") {
        segments.push({ kind: "text", text: piece.value });
        continue;
      }
      const authority = resolveAnswerCite(piece.value, authorities);
      const label = piece.value.trim();
      if (!authority || !label) {
        segments.push({ kind: "text", text: piece.value });
        continue;
      }
      segments.push({ kind: "pill", original: piece.value, label, authority });
    }
    segments.push({ kind: "text", text: "]" });
    cursor = start + match[0].length;
  }
  if (cursor < text.length) segments.push({ kind: "text", text: text.slice(cursor) });
  if (segments.length === 0) return [{ kind: "text", text }];
  return segments;
}

/** Plain-text export of a cited answer. Bracket text is unchanged. */
export function answerCitePlainText(
  text: string,
  authorities: readonly AnswerCiteAuthority[] = [],
): string {
  return segmentAnswerCitations(text, authorities)
    .map((segment) => (segment.kind === "text" ? segment.text : segment.original))
    .join("");
}
