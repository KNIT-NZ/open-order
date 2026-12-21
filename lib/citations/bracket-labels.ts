/**
 * A bracket in citation position that names no unit, such as [Standing Orders],
 * [Speakers’ Rulings], [general practice] or [convention], is a label, not a
 * citation. Citation position means words come before it on the line and only
 * punctuation, another bracket or the line end comes after it. The bracket and
 * the label inside it are removed with the spaces before it; every other word
 * stays as written.
 *
 * Only a bracket whose words are all label words (LABEL_WORD, with see, cf,
 * and, or, the joining them) is removed, so an editorial bracket such as
 * [the remark] stays for the validator. A bracket is kept as written when it
 * holds a digit (every Standing Order, ruling and pin form has one), the word
 * Appendix, the placeholder, an ellipsis, a one-letter alteration, sic or an
 * emphasis note; when it sits inside a quotation; or when it is not in
 * citation position.
 *
 * A doubt note the model wrote ([unverified], [citation needed], [disputed])
 * is never removed, and no bracket on a line that carries one is removed, so
 * the line reaches the validator as written and is withheld there.
 * Pure, safe in the browser, and idempotent.
 */

const IDENTIFIER = /\d|\bappendix\b/i;
const PLACEHOLDER = /citation\s+not\s+verified/i;
const CITATION_POSITION = /^[ \t]*(?:$|[.,;:!?)\]…*—–]|\[)/;
const EDITORIAL = /^(?:\.{3}|…+|\.\s+\.\s+\.|[A-Za-z]|sic|emphasis(?:\s+(?:added|in\s+original))?|original\s+emphasis)$/i;
const PLACEHOLDER_ONLY = /^\s*citation\s+not\s+verified\s*$/i;
const DOUBT = /\?|\bun(?:verified|confirmed|certain|clear|sure)\b|\bnot\s+(?:yet\s+)?(?:verified|confirmed|certain|sure)\b|\bneeded\b|\b(?:citation|source|reference)\s+required\b|\bto\s+be\s+(?:confirmed|verified)\b|\btbc\b|\b(?:disputed|contested|doubtful)\b/i;
const LABEL_WORD = /(?<![a-z])(?:standing\s+orders?|speakers?\u0027?s?\u0027?\s+rulings?|rulings?|(?:general|parliamentary|usual|established)\s+practice|practice|conventions?|s\.?\s?o\.?s?|s\.?\s?r\.?s?)(?![a-z])/g;
const JOINER = /(?<![a-z])(?:see|also|cf|and|or|the)(?![a-z])|[.,;:&\/]/g;

/** A bracket the model wrote to doubt a claim. The route placeholder is not one. */
export function isDoubtMarker(inner: string): boolean {
  const text = String(inner ?? "");
  if (PLACEHOLDER_ONLY.test(text)) return false;
  return DOUBT.test(text);
}

export type HorizontalBracket = { match: string; inner: string; offset: number };

/** Brackets with the spaces and tabs directly before them. Same matches as `/[ \t]*\[([^[\]\n]*)\]/g`. */
export function horizontalBrackets(text: string): HorizontalBracket[] {
  const found: HorizontalBracket[] = [];
  const source = String(text ?? "");
  let index = 0;
  while (index < source.length) {
    const open = source.indexOf("[", index);
    if (open < 0) break;
    let start = open;
    while (start > index) {
      const code = source.charCodeAt(start - 1);
      if (code !== 0x20 && code !== 0x09) break;
      start -= 1;
    }
    let end = open + 1;
    while (end < source.length) {
      const code = source.charCodeAt(end);
      if (code === 0x5d || code === 0x0a || code === 0x5b) break;
      end += 1;
    }
    if (end < source.length && source.charCodeAt(end) === 0x5d) {
      found.push({ match: source.slice(start, end + 1), inner: source.slice(open + 1, end), offset: start });
      index = end + 1;
    } else {
      index = open + 1;
    }
  }
  return found;
}

/** True when any bracket on the text, nested or not, is a doubt marker. */
export function hasDoubtMarker(text: string): boolean {
  for (const bracket of horizontalBrackets(text)) {
    if (isDoubtMarker(bracket.inner)) return true;
  }
  return false;
}

function isLabelOnly(text: string): boolean {
  const folded = text.toLowerCase().replace(/[\u2018\u2019\u02bc]/g, "\u0027");
  const residue = folded.replace(LABEL_WORD, " ");
  const named = residue !== folded;
  const rest = residue.replace(JOINER, " ").trim();
  if (rest !== "") return false;
  return named || /^(?:see(?:\s+also)?|cf\.?)?$/.test(folded.trim());
}

export function isNonIdentifierBracketLabel(inner: string): boolean {
  const text = String(inner ?? "").trim();
  if (IDENTIFIER.test(text)) return false;
  if (PLACEHOLDER.test(text)) return false;
  if (EDITORIAL.test(text)) return false;
  return isLabelOnly(text);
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
  if (hasDoubtMarker(line)) return line;
  const quoted = quoteRanges(line);
  const brackets = horizontalBrackets(line);
  if (brackets.length === 0) return line;
  let out = "";
  let cursor = 0;
  for (const bracket of brackets) {
    const open = bracket.offset + bracket.match.indexOf("[");
    const close = bracket.offset + bracket.match.length;
    out += line.slice(cursor, bracket.offset);
    const keep = !isNonIdentifierBracketLabel(bracket.inner)
      || line.slice(0, open).trim() === ""
      || !CITATION_POSITION.test(line.slice(close))
      || quoted.some((range) => open > range.start && open < range.end);
    if (keep) out += bracket.match;
    cursor = close;
  }
  return out + line.slice(cursor);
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
