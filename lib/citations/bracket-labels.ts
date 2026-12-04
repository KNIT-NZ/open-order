/**
 * A bracket in citation position that names no unit, such as [Standing Orders],
 * [Speakers’ Rulings], [general practice] or [convention], is a label, not a
 * citation. Citation position means words come before it on the line and only
 * punctuation, another bracket or the line end comes after it. The bracket and
 * the label inside it are removed with the spaces before it; every other word
 * stays as written.
 *
 * A bracket is kept as written when it holds a digit (every Standing Order,
 * ruling and pin form has one), the word Appendix, the placeholder, an
 * ellipsis, a one-letter alteration, sic or an emphasis note; when it sits
 * inside a quotation; or when it is not in citation position.
 * Pure, safe in the browser, and idempotent.
 */

const BRACKET = /[ \t]*\[([^[\]\n]*)\]/g;
const IDENTIFIER = /\d|\bappendix\b/i;
const PLACEHOLDER = /citation\s+not\s+verified/i;
const CITATION_POSITION = /^[ \t]*(?:$|[.,;:!?)\]…*—–]|\[)/;
const EDITORIAL = /^(?:\.{3}|…+|\.\s+\.\s+\.|[A-Za-z]|sic|emphasis(?:\s+(?:added|in\s+original))?|original\s+emphasis)$/i;

export function isNonIdentifierBracketLabel(inner: string): boolean {
  const text = String(inner ?? "").trim();
  if (IDENTIFIER.test(text)) return false;
  if (PLACEHOLDER.test(text)) return false;
  if (EDITORIAL.test(text)) return false;
  return true;
}

export function stripNonIdentifierBracketLabels(text: string): string {
  let current = String(text ?? "");
  for (let pass = 0; pass < 8; pass += 1) {
    const next = current.split("\n").map(stripLine).join("\n");
    if (next === current) return next;
    current = next;
  }
  return current;
}

function stripLine(line: string): string {
  const quoted = quoteRanges(line);
  return line.replace(BRACKET, (match: string, inner: string, offset: number) => {
    const open = offset + match.indexOf("[");
    const close = offset + match.length;
    if (!isNonIdentifierBracketLabel(inner)) return match;
    if (line.slice(0, open).trim() === "") return match;
    if (!CITATION_POSITION.test(line.slice(close))) return match;
    if (quoted.some((range) => open > range.start && open < range.end)) return match;
    return "";
  });
}

type Range = { start: number; end: number };

function quoteRanges(text: string): Range[] {
  const ranges: Range[] = [];
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (char === "[") {
      depth += 1;
      continue;
    }
    if (char === "]" && depth > 0) {
      depth -= 1;
      continue;
    }
    if (depth > 0) continue;
    const double = isDoubleQuoteChar(char);
    const single = isSingleQuoteChar(char);
    if (!double && !single) continue;
    if (skipAsApostrophe(text, index)) continue;
    let end = -1;
    for (let cursor = index + 1; cursor < text.length; cursor += 1) {
      const next = text[cursor] ?? "";
      if (next === "[") {
        const shut = text.indexOf("]", cursor);
        if (shut < 0) break;
        cursor = shut;
        continue;
      }
      if (double && isDoubleQuoteChar(next)) {
        end = cursor;
        break;
      }
      if (single && isSingleQuoteChar(next) && !isInternalApostrophe(text, cursor)) {
        end = cursor;
        break;
      }
    }
    if (end < 0) {
      ranges.push({ start: index, end: text.length });
      break;
    }
    ranges.push({ start: index, end });
    index = end;
  }
  return ranges;
}

function isDoubleQuoteChar(char: string): boolean {
  return "\"“”«»„‟″‶＂〝〞‹›「」『』`′‵‴ʺ˝❝❞״〃".includes(char);
}

function isApostropheCandidate(char: string): boolean {
  return char === "'" || char === "\u2019";
}

function isSingleQuoteChar(char: string): boolean {
  return isApostropheCandidate(char) || "\u2018\u201A\u201B\u2032\uFF07\u02BB\u02BC\u275B\u275C".includes(char);
}

function isInternalApostrophe(text: string, index: number): boolean {
  return /[A-Za-z]/.test(text[index - 1] ?? "") && /[A-Za-z]/.test(text[index + 1] ?? "");
}

function longApostropheQuote(text: string, index: number): boolean {
  for (let cursor = index + 1; cursor < text.length; cursor += 1) {
    if (text[cursor] === "[") {
      const shut = text.indexOf("]", cursor);
      if (shut < 0) return false;
      cursor = shut;
      continue;
    }
    if ((text[cursor] === "'" || text[cursor] === "\u2019") && !isInternalApostrophe(text, cursor)) {
      return text.slice(index + 1, cursor).trim().split(/\s+/).filter(Boolean).length >= 3;
    }
  }
  return false;
}

function skipAsApostrophe(text: string, index: number): boolean {
  if (!isApostropheCandidate(text[index] ?? "")) return false;
  if (isInternalApostrophe(text, index)) return true;
  const prev = text[index - 1] ?? "";
  if (/[0-9\]]/.test(prev)) return true;
  if (/[A-Za-z]/.test(prev)) return !longApostropheQuote(text, index);
  return isInternalApostrophe(text, index);
}
