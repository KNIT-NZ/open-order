import { assessCitations } from "@/lib/citations/grammar";

/**
 * Citation locations for the hierarchy guard.
 * Spans come from assessCitations start/end and bracket spans, then re-anchored
 * to original bytes. Parser labels are never read and never written back.
 */

const ABSORBED = /[\t\n\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\u200b\u200c\u200d\u2060-\u2064\ufeff\u00ad]/u;

export type CitationUnit = {
  start: number;
  end: number;
  /** Original bytes of the re-anchored span. Not a parser label. */
  id: string;
  inQuote: boolean;
};

export type BracketShell = { start: number; end: number };

export function reanchorSpan(text: string, start: number, end: number): { start: number; end: number } {
  let s = Math.max(0, Math.min(start, text.length));
  let e = Math.max(s, Math.min(end, text.length));
  while (e > s && ABSORBED.test(text[e - 1] ?? "")) e -= 1;
  while (s < e && ABSORBED.test(text[s] ?? "")) s += 1;
  if (text[s] === "[") {
    const close = matchingBracket(text, s, e);
    if (close !== null) return { start: s, end: close };
  }
  return { start: s, end: e };
}

function matchingBracket(text: string, open: number, limit: number): number | null {
  let depth = 0;
  const stop = Math.min(text.length, Math.max(limit, open + 1));
  for (let i = open; i < stop; i += 1) {
    if (text[i] === "[") depth += 1;
    else if (text[i] === "]") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  const wider = matchingBracketUnbounded(text, open);
  if (wider !== null && wider <= limit) return wider;
  return null;
}

function matchingBracketUnbounded(text: string, open: number): number | null {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "[") depth += 1;
    else if (text[i] === "]") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return null;
}

export function outermostBrackets(text: string): BracketShell[] {
  const found: BracketShell[] = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== "[") continue;
    const end = matchingBracketUnbounded(text, i);
    if (end === null) continue;
    found.push({ start: i, end });
    i = end - 1;
  }
  return found;
}

export function quoteSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  const closers: Record<string, string> = { '"': '"', "“": "”", "«": "»" };
  for (let i = 0; i < text.length; i += 1) {
    const closer = closers[text[i] ?? ""];
    if (!closer) continue;
    const end = text.indexOf(closer, i + 1);
    if (end <= i) continue;
    spans.push({ start: i, end: end + closer.length });
    i = end + closer.length - 1;
  }
  return spans;
}

function inside(spans: Array<{ start: number; end: number }>, start: number, end: number): boolean {
  return spans.some((span) => start >= span.start && end <= span.end);
}

/** A bracket whose own bytes are only a citation, not a hedge stuffed into brackets. */
export function pureCitationBytes(slice: string): boolean {
  const body = slice.trim();
  if (/^\[\s*SO\s+\d+[A-Z]?(?:\([^)\]]*\))*\s*\]$/i.test(body)) return true;
  if (/^\[\s*\d{1,4}\s*\/\s*\d{1,4}\s*\]$/.test(body)) return true;
  if (/^\[\s*SR\s+\d{1,4}\s*\/\s*\d{1,4}(?:\s*\(\s*\d{4}\s*\))?\s*\]$/i.test(body)) return true;
  if (/^\[\s*SR\s+\d{4}\s+\d{1,4}\s*\/\s*\d{1,4}\s*\]$/i.test(body)) return true;
  if (/^\(\s*SO\s+\d+[A-Z]?(?:\([^)]*\))?\)\s*$/i.test(body)) return true;
  return false;
}

function proseCitationBytes(slice: string): boolean {
  return /^(?:SO|S\.O\.)\s*\d+[A-Z]?(?:\(\d+\))?$/i.test(slice.trim())
    || /^SR\s+\d{1,4}\s*\/\s*\d{1,4}(?:\s*\(\s*\d{4}\s*\))?$/i.test(slice.trim());
}

export function citesSo2Bytes(slice: string): boolean {
  return /\[\s*SO\s*2(?!\d)\b/i.test(slice) || /\(\s*SO\s*2(?!\d)\b/i.test(slice);
}

/**
 * Locate citations by grammar span, then keep the original slice.
 * Zero-width joins are ignored. Nested brackets collapse to the outermost unit.
 */
export function citationUnits(text: string): { units: CitationUnit[]; shells: BracketShell[] } {
  const assessment = assessCitations(text, []);
  const shells = outermostBrackets(text);
  const quotes = quoteSpans(text);
  const units: CitationUnit[] = [];
  const covered = (start: number, end: number) => units.some((unit) => start >= unit.start && end <= unit.end);

  for (const shell of shells) {
    const snapped = reanchorSpan(text, shell.start, shell.end);
    if (snapped.end <= snapped.start) continue;
    const slice = text.slice(snapped.start, snapped.end);
    const grammarInside = assessment.brackets.some((bracket) =>
      bracket.start >= shell.start && bracket.end <= shell.end && bracket.class !== "not_citation");
    const mentionInside = assessment.mentions.some((mention) =>
      mention.start >= shell.start && mention.end <= shell.end && mention.start !== mention.end && mention.status !== "not_citation");
    if (!pureCitationBytes(slice) && !grammarInside && !mentionInside) continue;
    if (!pureCitationBytes(slice) && !mentionInside && !grammarInside) continue;
    if (pureCitationBytes(slice) || mentionInside || grammarInside) {
      if (pureCitationBytes(slice)) {
        units.push({
          start: snapped.start,
          end: snapped.end,
          id: slice,
          inQuote: inside(quotes, snapped.start, snapped.end),
        });
      }
    }
  }

  for (const mention of assessment.mentions) {
    if (mention.start === mention.end) continue;
    if (mention.status === "not_citation") continue;
    if (shells.some((shell) => mention.start >= shell.start && mention.end <= shell.end)) continue;
    const snapped = reanchorSpan(text, mention.start, mention.end);
    if (snapped.end <= snapped.start || covered(snapped.start, snapped.end)) continue;
    const slice = text.slice(snapped.start, snapped.end);
    if (!proseCitationBytes(slice) && !pureCitationBytes(slice)) continue;
    units.push({
      start: snapped.start,
      end: snapped.end,
      id: slice,
      inQuote: inside(quotes, snapped.start, snapped.end),
    });
  }

  for (const bracket of assessment.brackets) {
    if (bracket.class === "not_citation") continue;
    if (bracket.start === bracket.end) continue;
    const shell = shells.find((item) => bracket.start >= item.start && bracket.end <= item.end);
    const span = shell ?? { start: bracket.start, end: bracket.end };
    const snapped = reanchorSpan(text, span.start, span.end);
    if (snapped.end <= snapped.start || covered(snapped.start, snapped.end)) continue;
    const slice = text.slice(snapped.start, snapped.end);
    if (!pureCitationBytes(slice)) continue;
    units.push({
      start: snapped.start,
      end: snapped.end,
      id: slice,
      inQuote: inside(quotes, snapped.start, snapped.end),
    });
  }

  const shaped = /(?:\(\s*(?:SO|S\.O\.|SR)\s*\d+[A-Za-z]?(?:\s*\/\s*\d+)?(?:\s*\([^)]*\))?\s*\))|(?:(?:—|–)\s*(?:SO|S\.O\.|SR)\s*\d+[A-Za-z]?(?:\s*\/\s*\d+)?)/gi;
  let shapedMatch: RegExpExecArray | null;
  while ((shapedMatch = shaped.exec(text))) {
    const start = shapedMatch.index;
    const end = start + shapedMatch[0].length;
    if (covered(start, end)) continue;
    units.push({
      start,
      end,
      id: text.slice(start, end),
      inQuote: inside(quotes, start, end),
    });
  }

  const widest = units.filter((unit) => !units.some((other) => other.start <= unit.start && other.end >= unit.end && other.end - other.start > unit.end - unit.start));
  widest.sort((left, right) => left.start - right.start || left.end - right.end);
  return { units: widest, shells };
}

/** Expand a removal so it never cuts an outermost bracket in half. */
export function expandToShells(start: number, end: number, shells: BracketShell[]): { start: number; end: number } {
  let next = { start, end };
  let grew = true;
  while (grew) {
    grew = false;
    for (const shell of shells) {
      const overlaps = shell.start < next.end && shell.end > next.start;
      if (!overlaps) continue;
      const start = Math.min(next.start, shell.start);
      const end = Math.max(next.end, shell.end);
      if (start !== next.start || end !== next.end) {
        next = { start, end };
        grew = true;
      }
    }
  }
  return next;
}
