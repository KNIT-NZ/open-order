import { bottomLineText } from "./act-actor";

/**
 * Occasion scope: a served answer that limits itself to a named debate ("In the Budget debate, ...") must have that
 * occasion named, as one whole phrase, in the body text of a unit it cites: in the cited subclause or a subclause
 * before it in the same unit.
 *
 * A word inside a longer occasion phrase never grounds the scope: "the debate on the Budget policy statement" names
 * the policy statement debate, not the Budget debate. Headings, paths, note lines and if-clauses are never read, and a
 * phrase split across two clauses is not one span. Comparison is after one normalisation only (Unicode NFC, whitespace,
 * quote and dash variants, case). Withhold only: the check reads the answer and the cited unit bodies, and never adds,
 * restores or rewrites anything.
 */

/** Internal code recorded when no cited unit body names the asserted occasion as a whole phrase. */
export const OCCASION_SCOPE_CODE = "verify_key_term_absent";
/** Internal codes recorded when the cited unit body names another occasion instead. */
export const OCCASION_OTHER_CODES = ["verify_broadening", "scope_other"] as const;

/** A capitalised name word, for the "For the <Name>," scope that carries no "debate". */
const CAP_WORD = "[A-Z][A-Za-z\u2019\u0027-]*";
/** "For the <Name>," opening a clause: a scope on a named occasion with no "debate" word. */
const BARE_SCOPE = new RegExp(`(?:^|[.;:]\\s+|\\n\\s*)For the (${CAP_WORD}(?: ${CAP_WORD}){0,5}),`, "g");
/** Prepositions that put an answer in an occasion: in, during, for, at or on the <name> debate. */
const SCOPE_PREPOSITIONS = new Set(["in", "during", "for", "at", "on"]);
/** Function words that end an occasion noun phrase. Any other word continues it. */
const PHRASE_END = new Set([
  "is", "are", "was", "were", "be", "been", "has", "have", "had", "may", "must", "shall", "will", "can", "should",
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "for", "by", "with", "from", "that", "which", "who",
  "whose", "if", "when", "where", "unless", "until", "after", "before", "during", "as", "than", "not", "no", "under",
  "upon", "into", "it", "its", "this", "these", "those",
]);
/** Words that never start or continue an occasion name before "debate": the phrase-end words and generic modifiers. */
const NOT_NAME = new Set([...PHRASE_END, "same", "relevant", "current", "next", "previous", "such", "other", "said", "whole",
  "entire", "ensuing", "subsequent", "any", "each", "every", "all", "that", "his", "her", "their", "our", "my", "your"]);
const NAME_WORD = /^\p{L}[\p{L}\p{M}\u2019\u0027-]*$/u;

type Word = { raw: string; bare: string; lower: string; stop: boolean };
/** The words of a text, each with its trailing punctuation noted: punctuation ends any phrase at that word. */
function wordsOf(text: string): Word[] {
  return String(text ?? "").normalize("NFC").split(/\s+/).filter((raw) => raw.length > 0).map((raw) => {
    const bare = raw.replace(/^[("\u201C\u2018\u0027[]+/, "").replace(/[^\p{L}\p{M}\p{N}\u2019\u0027-]+$/u, "");
    return { raw, bare, lower: bare.toLowerCase(), stop: /[^\p{L}\p{M}\p{N}\u2019\u0027-]$/u.test(raw) };
  });
}

type Found = { name: string; start: number };
/**
 * The occasions a run of words names as whole phrases: "<name> debate", with the longest run of name words before
 * "debate" and a phrase end after it; and "debate on [the] <noun phrase>", up to the first phrase-end word. The same
 * rule reads an answer and a unit body; start is the index of the first word of the phrase, for the scope lead.
 */
function occasionsInWords(words: Word[]): Found[] {
  const found: Found[] = [];
  for (let index = 0; index < words.length; index += 1) {
    if (words[index].lower !== "debate") continue;
    let start = index;
    while (start - 1 >= 0 && !words[start - 1].stop && NAME_WORD.test(words[start - 1].bare) && !NOT_NAME.has(words[start - 1].lower)) start -= 1;
    const next = words[index + 1];
    const ends = words[index].stop || !next || PHRASE_END.has(next.lower);
    if (start < index && ends) found.push({ name: normaliseSpan(words.slice(start, index).map((word) => word.bare).join(" ")), start });
    if (!words[index].stop && next?.lower === "on") {
      let at = index + 2;
      if (words[at]?.lower === "the" && !words[index + 1].stop) at += 1;
      const name: string[] = [];
      for (; at < words.length; at += 1) {
        if (PHRASE_END.has(words[at].lower) || !NAME_WORD.test(words[at].bare)) break;
        name.push(words[at].bare);
        if (words[at].stop) break;
      }
      if (name.length > 0) found.push({ name: normaliseSpan(name.join(" ")), start: index });
    }
  }
  return found;
}

/** True when the words before start put the text in the occasion: a scope preposition, with or without "the". */
function scopeLead(words: Word[], start: number): boolean {
  const before = words[start - 1];
  if (before && !before.stop && SCOPE_PREPOSITIONS.has(before.lower)) return true;
  const earlier = words[start - 2];
  return Boolean(before && before.lower === "the" && !before.stop && earlier && !earlier.stop && SCOPE_PREPOSITIONS.has(earlier.lower));
}

type Asserted = { name: string; bare: boolean };
/** The scopes an answer asserts: "<prep> [the] <name> debate", "<prep> [the] debate on <name>", and "For the <Name>,". */
function assertedScopes(answerText: string): Asserted[] {
  const text = String(answerText ?? "");
  const found: Asserted[] = [];
  const add = (item: Asserted) => { if (item.name && !found.some((other) => other.name === item.name)) found.push(item); };
  for (const line of text.split("\n")) {
    const words = wordsOf(line);
    for (const item of occasionsInWords(words)) if (scopeLead(words, item.start)) add({ name: item.name, bare: false });
  }
  for (const match of text.matchAll(BARE_SCOPE)) add({ name: normaliseSpan(match[1]), bare: true });
  return found;
}

/** The one normalisation allowed: NFC, whitespace runs to one space, quote and dash variants unified, case folded. */
export function normaliseSpan(text: string): string {
  return String(text ?? "").normalize("NFC")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "\u0027").replace(/[\u201C\u201D\u201E\u201F]/g, "\u0022")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

/** The occasion names an answer asserts, without repeats. */
export function assertedOccasions(answerText: string): string[] {
  return assertedScopes(answerText).map((item) => item.name);
}

/**
 * The clauses of a body that can carry an occasion: one line, cut at list markers and sentence ends. Note lines are
 * dropped, and so is the text of an if- or unless-clause (up to the comma that closes it).
 */
function clauses(body: string): string[] {
  const out: string[] = [];
  for (const line of String(body ?? "").split("\n")) {
    if (/^\s*notes?\b/i.test(line)) continue;
    for (const piece of line.split(/\(\d+[A-Z]?\)|\([a-z]{1,4}\)|(?<=[.;:])\s+/)) {
      let text = piece.replace(/\s+/g, " ").trim();
      text = text.replace(/\b(?:[Ii]f|[Uu]nless|[Ww]hen|[Ww]henever|[Ww]here|[Ww]herever)\b[^,]*(?:,|$)/g, " | ");
      if (text.length > 0) out.push(text);
    }
  }
  return out;
}

/** The occasions one clause names as whole phrases, by the same rule the answer is read with. */
function clauseOccasions(clause: string): string[] {
  return occasionsInWords(wordsOf(clause)).map((item) => item.name);
}

/** True when the clause names the name as a whole phrase: no name word joined before it, a phrase end after it. */
function clauseNamesWhole(clause: string, name: string): boolean {
  const words = wordsOf(clause);
  const wanted = normaliseSpan(name).split(" ");
  for (let index = 0; index + wanted.length <= words.length; index += 1) {
    if (!wanted.every((word, offset) => normaliseSpan(words[index + offset].bare) === word)) continue;
    if (wanted.slice(0, -1).some((_, offset) => words[index + offset].stop)) continue;
    const before = words[index - 1];
    if (before && !before.stop && NAME_WORD.test(before.bare) && !NOT_NAME.has(before.lower)) continue;
    const last = words[index + wanted.length - 1];
    const after = words[index + wanted.length];
    if (last.stop || !after || PHRASE_END.has(after.lower)) return true;
  }
  return false;
}

/** True when the body names the occasion as one whole phrase in a clause it can be read from. */
export function bodyNamesOccasion(body: string | null | undefined, occasion: string, bare = false): boolean {
  const wanted = normaliseSpan(occasion);
  return clauses(String(body ?? "")).some((clause) => clauseOccasions(clause).includes(wanted) || (bare && clauseNamesWhole(clause, wanted)));
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A subclause marker opening a line or following a sentence end: "(2)" or "(2A)". */
const SUBCLAUSE = /(?:^|\n|(?<=[.;:])[ \t]+)[ \t]*\((\d+[A-Z]?)\)/g;

/**
 * The body text a citation can draw scope from: up to the end of the highest cited subclause, whether the subclauses
 * sit on their own lines or run inline. A citation of the whole unit reads the whole body; a cited subclause the body
 * does not mark reads nothing, so it grounds no scope.
 */
function citedText(body: string, label: string, answerText: string): string {
  const cited = [...answerText.matchAll(new RegExp(`${escape(label)}\\((\\d+[A-Z]?)\\)`, "g"))].map((match) => match[1]);
  if (cited.length === 0) return body;
  const markers = [...body.matchAll(SUBCLAUSE)].map((match) => ({ number: match[1], at: (match.index ?? 0) + match[0].indexOf("(") }));
  let last = -1;
  for (const number of cited) {
    const at = markers.findIndex((marker) => marker.number === number);
    if (at < 0) return "";
    last = Math.max(last, at);
  }
  const end = markers[last + 1]?.at ?? body.length;
  return body.slice(0, end);
}

export type OccasionScopeResult = { ungrounded: false } | { ungrounded: true; otherOccasion: boolean };

/**
 * The answer asserts a debate occasion that no cited unit names as a whole phrase in the text the citation reaches.
 * Units are the final pack; a unit is cited when its label appears in the answer. An answer that asserts no occasion is
 * never caught. otherOccasion is true when a cited unit names a different occasion in that text.
 */
export function checkOccasionScope(
  answerText: string,
  units: ReadonlyArray<{ citationLabel?: string | null; sectionContent?: string | null }>,
): OccasionScopeResult {
  const scopes = assertedScopes(answerText);
  if (scopes.length === 0) return { ungrounded: false };
  const occasions = scopes.map((item) => item.name);
  const cited = citedBodies(answerText, units);
  const missing = scopes.filter((item) => !cited.some((body) => bodyNamesOccasion(body, item.name, item.bare)));
  if (missing.length === 0) return { ungrounded: false };
  const named = cited.flatMap((body) => clauses(body).flatMap(clauseOccasions));
  return { ungrounded: true, otherOccasion: named.some((name) => !occasions.includes(name)) };
}

/** The text each unit the answer cites can be read from (see citedText). */
function citedBodies(answerText: string, units: ReadonlyArray<{ citationLabel?: string | null; sectionContent?: string | null }>): string[] {
  return units.flatMap((unit) => {
    const label = String(unit.citationLabel ?? "").trim();
    if (label.length === 0 || !new RegExp(`${escape(label)}(?![0-9])`).test(answerText)) return [];
    return [citedText(String(unit.sectionContent ?? ""), label, answerText)];
  });
}

/** True when checkOccasionScope finds the asserted occasion ungrounded. */
export function occasionScopeUngrounded(
  answerText: string,
  units: ReadonlyArray<{ citationLabel?: string | null; sectionContent?: string | null }>,
): boolean {
  return checkOccasionScope(answerText, units).ungrounded;
}

/** Express no-duty terms: a bottom line that uses one rests on an exclusion. */
const EXCLUSION_TERM = /\b(?:need not|needs not|not required|not necessary|does not require|do not require|is not obliged|no requirement)\b/i;

/** The text of a body without its note lines. */
const withoutNotes = (body: string) => body.split("\n").filter((line) => !/^\s*notes?\b/i.test(line)).join("\n");

/**
 * True when the answer bottom line states an express no-duty term and no unit it cites states one in the text the
 * citation reaches (see citedText), note lines aside. Read on every serve path.
 */
export function exclusionUnstated(
  answerText: string,
  units: ReadonlyArray<{ citationLabel?: string | null; sectionContent?: string | null }>,
): boolean {
  if (!EXCLUSION_TERM.test(bottomLineText(answerText))) return false;
  return !citedBodies(String(answerText ?? ""), units).some((body) => EXCLUSION_TERM.test(normaliseSpan(withoutNotes(body))));
}

/**
 * True when the answer bottom line rests on a scope or an exclusion that the cited units do not state themselves: it
 * asserts a debate occasion that no cited unit names whole (as checkOccasionScope reads it), or it states an express
 * no-duty term that no cited unit states (as exclusionUnstated reads it). The bottom line is the whole bottom-line
 * paragraph (see bottomLineText).
 */
export function scopeOrExclusionResolved(
  answerText: string,
  units: ReadonlyArray<{ citationLabel?: string | null; sectionContent?: string | null }>,
): boolean {
  const text = String(answerText ?? "");
  if (assertedOccasions(bottomLineText(text)).length > 0 && checkOccasionScope(text, units).ungrounded) return true;
  return exclusionUnstated(text, units);
}
