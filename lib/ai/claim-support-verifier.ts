/**
 * Claim-support verifier. Pure and synchronous: no I/O and no model call. The governing-check
 * flags are read, and only to decide whether an already-enabled check may re-read an attestation.
 * OPEN_ORDER_SITE3_UNGUARDED_SPAN is read the same way, and only when it is exactly "1" and v2 is active.
 *
 * It reads the exact answer text about to be served and returns either "supported" or a list of reason codes.
 * It never edits, drops or adds text: the only outcomes are "serve the text unchanged" or "withhold through the
 * existing withhold render". The route runs it only when a caller injects it; the default is off.
 *
 * A served claim sentence, and every Bottom line sentence, must be supported by one contiguous verbatim span of
 * one unit that the sentence cites, inside the cited pinpoint. On that span the verifier checks, in code:
 * - quotes: verbatim after whitespace, quote-glyph, dash and invisible-character normalisation only (no case fold,
 *   no ellipsis, no bracket insertion, inside one lowest-level provision item);
 * - coverage: every content word of the claim (lemma) and every number is in the span; no synonyms;
 * - holder: the claim holder is the span grantee under the exact-office rule; an agentless passive, a clause
 *   whose grantee cannot be read and a unit that does not name the asked actor as holder all fail;
 * - qualification: every closed-list qualifier in the span sentence and its paragraph lead-in is carried; a named
 *   cross-reference must be cited and its own qualifiers carried (one hop); an open cross-reference fails;
 * - negation: the kinds of negation (prohibition, no duty, plain negative) must be the same;
 * - modality: permission, duty, prohibition, no duty, practice and plain statement must match; a permission
 *   never supports a duty claim or a duty question;
 * - Bottom line: it must exist; a yes or no Bottom line needs one span that confers the asked act on the asked
 *   actor with no condition or exception left open;
 * - corpus: a Standing Orders cite needs the stored edition checksum to equal the pinned one;
 * - text view: every producer of the text saw the full unit text.
 *
 * Accepted residual gaps (not checked here):
 * - the denylists named in the scoping record are not in the repository, so no denylist is applied;
 * - defined terms are not followed to the definitions unit;
 * - Speakers' Rulings have no pinned version in the repository, so the corpus check covers Standing Orders only;
 * - the label-keyed unit rule in the grantee parse is never used (the unit label is always passed as empty), so a
 *   unit that rule would serve may be withheld here.
 */
import { createHash } from "node:crypto";
import { CLOSED_CLASS } from "@/lib/closed-class.js";
import {
  citationTokenMatchesLabel,
  citationTokensInBrackets,
  GRANTEE_ACTOR_HEADS,
  granteeAskedActor,
  granteeClauseGrantees,
  granteeClauses,
  granteeFold,
  granteeGuard,
  granteeHeadMatches,
  granteeHolder,
  granteeWords,
  quoteAttestsActAndObject,
  suffixStem,
  type GranteeClause,
  type GranteeHead,
} from "@/lib/procedural-mechanisms.js";
import { citedSubitemText } from "@/lib/ai/claim-appeal";
import { parseQuestionAct } from "@/lib/ai/question-act";
import { attestedNamedMayClaimHonoured, governingCheckClearsHolder, governingCheckV2Enabled, governingCheckEnabled, site3UnguardedSpanEnabled, spanWithinAttestedGrant, unguardedNamedMaySourceClause, unguardedNamedMaySourceSpanClears, verifyV1AttestationForUnit, type GranteeAttestationBundle } from "@/lib/ai/governing-check";

export type VerifierUnit = {
  sectionId: string;
  citationLabel: string;
  documentCorpus: string;
  heading: string | null;
  path?: string[];
  sectionContent: string;
};
export type TextFingerprint = { length: number; sha256: string };
export type ProducerView = ReadonlyMap<string, TextFingerprint>;
export type VerifierInput = {
  question: string;
  /** The exact text about to be served. */
  answerText: string;
  /** The final code-admitted pack. */
  authorities: readonly VerifierUnit[];
  askedAct: { action?: string | null; verb?: string | null; object?: string | null } | null;
  /** editionOk is true only when the stored edition checksum equals the pinned checksum. */
  corpus: { editionOk: boolean };
  /** What each producer of the text saw, by unit: the drafter, and any accepted repair or rebuild. */
  producerViews: readonly ProducerView[];
  /** Exact lines or sentences the route itself wrote. Anything else is checked. */
  routeAuthoredLines: ReadonlySet<string>;
  /** Labels the route marked as not confirmed for the act or the forum. */
  unconfirmedLabels?: readonly string[];
  /** Explicit opt-in. Absent or false leaves the holder check unchanged. */
  governingCheck?: boolean;
  granteeAttestations?: ReadonlyMap<string, GranteeAttestationBundle>;
  forumSetting?: string;
};
export type VerifyCode =
  | "verify_uncited_sentence" | "verify_cite_unresolved" | "verify_cite_pin" | "verify_no_witness"
  | "verify_quote_not_verbatim" | "verify_quote_ellipsis" | "verify_quote_span" | "verify_quote_insert"
  | "verify_holder_other" | "verify_holder_null_parse" | "verify_holder_agentless" | "verify_holder_asked"
  | "verify_qual_dropped" | "verify_xref_unchecked" | "verify_negation" | "verify_modality"
  | "verify_modality_question" | "verify_bottom_line_missing" | "verify_bottom_line_composite"
  | "verify_bottom_line_open_condition" | "verify_regulating_only" | "verify_corpus_version"
  | "verify_text_view" | "verify_unparsed" | "verify_unverified_serve";
export type VerifierResult =
  | { ok: true; claims: number }
  | { ok: false; claims: number; failedClaims: number; codes: VerifyCode[] };
export type Modality = "permission" | "duty" | "prohibition" | "no_duty" | "declarative" | "practice" | "unknown";
export type ClaimSegment = {
  text: string;
  proposition: string;
  citations: string[];
  section: string | null;
  isBottomLine: boolean;
  isFirstBottomLine: boolean;
  answerPolarity: "yes" | "no" | null;
  quotes: string[];
};
export type WitnessSpan = {
  unit: VerifierUnit;
  citation: string;
  /** The contiguous span text. */
  text: string;
  /** The span text with the paragraph lead-ins above it: the scope read for qualifiers, negation and modality. */
  scope: string;
  kind: "sentence" | "item" | "paragraph";
  /** Items of a list paragraph span; every one must be carried. */
  listItems: string[];
};

// ---------------------------------------------------------------------------------------------------------------
// Normalisation and quotes

const INVISIBLE = /[\u00AD\u200B\u200C\u200D\u2060\uFEFF]/g;
const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F\u00AB\u00BB\u2033\uFF02]/g;
const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032\uFF07\u02BC]/g;
const DASHES = /[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g;

/** Strict normalisation: NFC, invisible characters removed, quote and dash glyphs folded, whitespace runs to one space. No case fold. */
export function normaliseQuoteStrict(text: string): string {
  return String(text ?? "")
    .normalize("NFC")
    .replace(INVISIBLE, "")
    .replace(DOUBLE_QUOTES, "\"")
    .replace(SINGLE_QUOTES, "'")
    .replace(DASHES, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** A quote must sit verbatim inside one lowest-level item of the region. */
export function quoteOccursStrict(region: string, quote: string): { ok: true } | { ok: false; code: VerifyCode } {
  const raw = normaliseQuoteStrict(quote);
  if (/\.\.\.|\u2026|\[\s*\.+\s*\]/.test(raw)) return { ok: false, code: "verify_quote_ellipsis" };
  if (/\[[^\]]*\]/.test(raw)) return { ok: false, code: "verify_quote_insert" };
  const needle = raw.replace(/[.,;:]$/, "");
  if (!needle) return { ok: false, code: "verify_quote_not_verbatim" };
  const leaves = provisionLeaves(region).map((leaf) => normaliseQuoteStrict(leaf.text));
  if (leaves.some((leaf) => leaf.includes(needle))) return { ok: true };
  if (normaliseQuoteStrict(region).includes(needle)) return { ok: false, code: "verify_quote_span" };
  return { ok: false, code: "verify_quote_not_verbatim" };
}

// ---------------------------------------------------------------------------------------------------------------
// Provision structure

type Leaf = { text: string; level: number; ancestors: string[]; index: number };
const MARKER = /^\(([0-9]+[A-Z]*|[a-z]{1,2}|[ivxl]+)\)\s*/;

/** Lowest-level items of a provision text, in order, each with the lead-in lines above it. */
export function provisionLeaves(text: string): Leaf[] {
  const lines = String(text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const leaves: Leaf[] = [];
  const stack: Array<{ level: number; text: string }> = [];
  let lastLetter = "";
  let previousLevel = 0;
  lines.forEach((line, index) => {
    const marker = line.match(MARKER)?.[1] ?? null;
    let level: number;
    if (marker === null) level = previousLevel;
    else if (/^[0-9]/.test(marker)) level = 1;
    else if (/^[ivxl]{2,}$/.test(marker)) level = 3;
    else if (marker === "i" && lastLetter !== "h") level = 3;
    else if (marker === "v" && lastLetter !== "u") level = 3;
    else if (marker === "x" && lastLetter !== "w") level = 3;
    else if (marker === "l" && lastLetter !== "k") level = 3;
    else level = 2;
    if (marker !== null && level === 2) lastLetter = marker;
    if (marker !== null && level === 1) lastLetter = "";
    while (stack.length > 0 && stack[stack.length - 1].level >= level && marker !== null) stack.pop();
    if (marker === null && stack.length > 0 && stack[stack.length - 1].level === level) stack.pop();
    leaves.push({ text: line, level, ancestors: stack.map((item) => item.text), index });
    stack.push({ level, text: line });
    previousLevel = level;
  });
  return leaves;
}

/** Sentences of one item; a sentence ends at . ; ? or ! followed by a space and a capital, bracket or quote. */
export function itemSentences(text: string): string[] {
  return String(text ?? "").split(/(?<=[.;?!])\s+(?=[A-Z(\["'\u201C\u2018])/).map((part) => part.trim()).filter(Boolean);
}

function stripMarker(text: string): string {
  return text.replace(MARKER, "");
}

/** Candidate spans of a cited region of a unit, in text order. Headings are never candidates. */
export function witnessCandidates(unit: VerifierUnit, citation: string): WitnessSpan[] | null {
  const content = String(unit.sectionContent ?? "");
  const region = citedSubitemText(content, citation);
  if (region === null) return null;
  const all = provisionLeaves(content);
  const regionLines = new Set(region.split("\n").map((line) => line.trim()).filter(Boolean));
  const inRegion = all.filter((leaf) => regionLines.has(leaf.text));
  const pinnedSingle = region.trim() !== content.trim() && inRegion.length === 1;
  const spans: WitnessSpan[] = [];
  const heading = normaliseQuoteStrict(unit.heading ?? "");
  for (const leaf of inRegion) {
    const children = all.filter((other) => other.index > leaf.index && other.ancestors.includes(leaf.text));
    for (const sentence of itemSentences(stripMarker(leaf.text))) {
      if (heading && normaliseQuoteStrict(sentence) === heading) continue;
      spans.push({ unit, citation, text: sentence, scope: [...leaf.ancestors, sentence].join(" "), kind: "sentence", listItems: [] });
    }
    const lead = leaf.ancestors[leaf.ancestors.length - 1];
    if (pinnedSingle && lead && /[-\u2014\u2013:,]\s*$/.test(lead)) {
      const text = `${stripMarker(lead)} ${stripMarker(leaf.text)}`;
      spans.push({ unit, citation, text, scope: [...leaf.ancestors.slice(0, -1), text].join(" "), kind: "item", listItems: [] });
    }
    if (children.length > 0) {
      const direct = children.filter((child) => child.ancestors[child.ancestors.length - 1] === leaf.text);
      const text = [stripMarker(leaf.text), ...children.map((child) => stripMarker(child.text))].join(" ");
      spans.push({ unit, citation, text, scope: [...leaf.ancestors, text].join(" "), kind: "paragraph",
        listItems: direct.map((child) => stripMarker(child.text)) });
    }
  }
  return spans;
}

function mayLeadLine(text: string): boolean {
  const body = stripMarker(text).trim();
  if (/\bmay\s*[—–-]\s*$/i.test(body)) return true;
  return /\bmay\s*,[^,—–-]+,\s*[—–-]\s*$/i.test(body);
}

function listItemBody(text: string): string {
  return stripMarker(text).trim().replace(/[;,]?\s+(?:or|and)$/i, "").replace(/[;,]+$/g, "").trim();
}

/** Chapeau above a may-lead, together with that lead and one chosen item. Offered only when the claim honours the chapeau. */
function chapeauLeadWitnesses(unit: VerifierUnit, citation: string, claim: string, question: string, active: boolean): WitnessSpan[] {
  if (!active) return [];
  const leaves = provisionLeaves(unit.sectionContent);
  const spans: WitnessSpan[] = [];
  const seen = new Set<string>();
  for (const leaf of leaves) {
    const lead = leaf.ancestors[leaf.ancestors.length - 1];
    if (!lead || !mayLeadLine(lead)) continue;
    const leadLeaf = leaves.find((item) => item.text === lead);
    if (!leadLeaf) continue;
    const chapeau = [...leaves].reverse().find((item) => item.index < leadLeaf.index && item.level === 1 && item.ancestors.length === 0);
    if (!chapeau || mayLeadLine(chapeau.text)) continue;
    const itemBody = listItemBody(leaf.text);
    if (!itemBody || !normaliseQuoteStrict(claim).toLowerCase().includes(itemBody.toLowerCase())) continue;
    const text = `${stripMarker(chapeau.text).trim()} ${stripMarker(lead).trim()} ${itemBody}`.replace(/\s+/g, " ").trim();
    if (seen.has(text)) continue;
    const clears = unguardedNamedMaySourceSpanClears({
      content: unit.sectionContent,
      question,
      label: unit.citationLabel,
      path: unit.path,
      heading: unit.heading,
      spanText: text,
      servedClaim: claim,
    });
    if (clears !== true) continue;
    seen.add(text);
    spans.push({ unit, citation, text, scope: text, kind: "sentence", listItems: [] });
  }
  return spans;
}

// ---------------------------------------------------------------------------------------------------------------
// Words

const NUMBER_WORDS = new Set([
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty", "thirty", "forty",
  "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand", "first", "second", "third", "fourth",
  "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "half", "quarter", "once", "twice", "both", "all",
  "majority", "none", "single",
]);
const CONSONANT = /[bcdfghjkmnpqrtvwx]/;

/** Lemma of one word: the suffix stem with a closed set of derivational and spelling folds. Exact equality only. */
export function lemma(word: string): string {
  let value = String(word ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (value.length < 3) return value;
  if (/(?:er|or)s$/.test(value) && value.length > 5) value = value.slice(0, -1);
  const original = value;
  let stem = suffixStem(value);
  if (original.endsWith("tion") && !original.endsWith("ation") && original.length > 6 && stem === original.slice(0, -4)) {
    stem = original.slice(0, -3);
  }
  if (stem.length > 4 && stem.endsWith("e")) stem = stem.slice(0, -1);
  if (stem.length > 5 && stem.endsWith("at") && (original.endsWith("ate") || original.endsWith("ated") || original.endsWith("ation") || original.endsWith("ates") || original.endsWith("ating"))) {
    stem = stem.slice(0, -2);
  }
  if (stem.length > 3 && stem.at(-1) === stem.at(-2) && CONSONANT.test(stem.at(-1) ?? "")) stem = stem.slice(0, -1);
  if (stem.length > 3 && stem.endsWith("i")) stem = `${stem.slice(0, -1)}y`;
  return stem;
}

function words(text: string): string[] {
  return normaliseQuoteStrict(text).toLowerCase().replace(/'s\b/g, "").split(/[^a-z0-9]+/).filter(Boolean);
}

function isNumberToken(token: string): boolean {
  return /^[0-9]+[a-z]?$/.test(token) || NUMBER_WORDS.has(token);
}

/** Content lemmas of a text: closed-class words and numbers removed. */
export function contentLemmas(text: string): Set<string> {
  const out = new Set<string>();
  for (const token of words(text)) {
    if (isNumberToken(token) || CLOSED_CLASS.has(token)) continue;
    const value = lemma(token);
    if (value.length < 2 || CLOSED_CLASS.has(value)) continue;
    out.add(value);
  }
  return out;
}

function numberTokens(text: string): Set<string> {
  return new Set(words(text).filter(isNumberToken));
}

// Modal phrases that only state modality; modality is checked on its own, so these are not content.
const MODAL_PHRASES: readonly RegExp[] = [
  /\b(?:is|are|be|was|were)\s+(?:not\s+)?(?:entitled|permitted|allowed|required|obliged|bound|free|able)\s+to\b/gi,
  /\b(?:has|have|had)\s+(?:the\s+)?(?:power|right|discretion)\s+to\b/gi,
  /\bneed\s+not\b/gi,
  /\b(?:does|do|did)\s+not\s+(?:have|need)\s+to\b/gi,
  /\b(?:has|have)\s+to\b/gi,
  /\bcannot\b/gi,
];
// Opening frames that name the cited source in prose. The cited label itself is in the bracket.
const FRAME_OPENERS: readonly RegExp[] = [
  /^(?:under|according\s+to|per)\s+(?:standing\s+orders?|so|speakers['\u2019]?\s+rulings?|sr)\s+[0-9][0-9A-Za-z()/.]*\s*,\s*/i,
  /^(?:standing\s+orders?|so|speakers['\u2019]?\s+rulings?|sr)\s+[0-9][0-9A-Za-z()/.]*\s+(?:provides|states|says)\s+that\s+/i,
];

const ANSWER_POLARITY = /^(yes|no)(?:\s*[,.;:!]|\s+-|\s*\u2014|\s*$)\s*/i;
/** Latin small capitals and other single characters that stand for one Latin letter. */
const ONE_LETTER_LOOKALIKE: Readonly<Record<string, string>> = {
  "\u1D00": "a", "\u0299": "b", "\u1D04": "c", "\u1D05": "d", "\u1D07": "e", "\uA730": "f",
  "\u0262": "g", "\u029C": "h", "\u026A": "i", "\u1D0A": "j", "\u1D0B": "k", "\u029F": "l",
  "\u1D0D": "m", "\u0274": "n", "\u1D0F": "o", "\u1D18": "p", "\uA7AF": "q", "\u0280": "r",
  "\uA731": "s", "\u1D1B": "t", "\u1D1C": "u", "\u1D20": "v", "\u1D21": "w", "\u028F": "y",
  "\u1D22": "z",
  "\u0391": "a", "\u03B1": "a", "\u0392": "b", "\u0395": "e", "\u03B5": "e", "\u0396": "z",
  "\u0397": "h", "\u03B7": "n", "\u0399": "i", "\u03B9": "i", "\u039A": "k", "\u03BA": "k",
  "\u039C": "m", "\u039D": "n", "\u039F": "o", "\u03BF": "o", "\u03A1": "p", "\u03C1": "p",
  "\u03A4": "t", "\u03C4": "t", "\u03A5": "y", "\u03C5": "u", "\u03A7": "x", "\u03C7": "x",
  "\u0410": "a", "\u0430": "a", "\u0412": "b", "\u0432": "b", "\u0415": "e", "\u0435": "e",
  "\u041A": "k", "\u043A": "k", "\u041C": "m", "\u043C": "m", "\u041D": "h", "\u043D": "h",
  "\u041E": "o", "\u043E": "o", "\u0420": "p", "\u0440": "p", "\u0421": "c", "\u0441": "c",
  "\u0422": "t", "\u0442": "t", "\u0423": "y", "\u0443": "y", "\u0425": "x", "\u0445": "x",
  "\u0405": "s", "\u0455": "s", "\u0406": "i", "\u0456": "i", "\u0408": "j", "\u0458": "j",
  "\u04BB": "h", "\u04CF": "i", "\u0454": "e",
  "\u2C80": "a", "\u2C81": "a", "\u2C82": "b", "\u2C88": "e", "\u2C89": "e", "\u2C8C": "z",
  "\u2C8E": "h", "\u2C92": "i", "\u2C93": "i", "\u2C94": "k", "\u2C95": "k", "\u2C98": "m",
  "\u2C9A": "n", "\u2C9B": "n", "\u2C9E": "o", "\u2C9F": "o", "\u2CA2": "p", "\u2CA3": "p",
  "\u2CA4": "c", "\u2CA5": "c", "\u2CA6": "t", "\u2CA7": "t", "\u2CA8": "y", "\u2CA9": "u",
  "\u2CAC": "x", "\u2CAD": "x",
  "\uA4D0": "b", "\uA4D5": "t", "\uA4D8": "k", "\uA4E0": "n", "\uA4E7": "y", "\uA4F3": "o",
  "\u0555": "o", "\u0585": "o",
};

function polarityFoldActive(): boolean {
  return governingCheckEnabled() && governingCheckV2Enabled() && site3UnguardedSpanEnabled();
}

/** One source character, folded to the single Latin letter it stands for. */
function foldAnswerChar(char: string): string | null {
  const cp = char.codePointAt(0) ?? 0;
  if (cp >= 0x1F1E6 && cp <= 0x1F1FF) return String.fromCharCode(0x61 + cp - 0x1F1E6);
  if (cp >= 0x249C && cp <= 0x24B5) return String.fromCharCode(0x61 + cp - 0x249C);
  if (cp >= 0x1F110 && cp <= 0x1F129) return String.fromCharCode(0x61 + cp - 0x1F110);
  if (cp >= 0x1F150 && cp <= 0x1F169) return String.fromCharCode(0x61 + cp - 0x1F150);
  if (cp >= 0x1F170 && cp <= 0x1F189) return String.fromCharCode(0x61 + cp - 0x1F170);
  return ONE_LETTER_LOOKALIKE[char] ?? null;
}

/**
 * Compatibility forms, enclosed letters, small capitals, one-letter lookalikes,
 * and emphasis marks around the answer word. Used only while the unguarded-span selector is on.
 */
function foldAnswerPolarity(text: string): string {
  let out = "";
  for (const char of text.normalize("NFC")) {
    if (char === "_" || char === "*") continue;
    const mapped = foldAnswerChar(char);
    if (mapped !== null) { out += mapped; continue; }
    const compat = char.normalize("NFKC");
    if (compat === char) { out += char; continue; }
    for (const piece of compat) out += foldAnswerChar(piece) ?? piece;
  }
  return out;
}

/** Drop the prefix of value whose polarity fold equals the polarity match. */
function stripFoldedPrefix(value: string, foldedPrefix: string): string {
  let consumed = "";
  for (const char of value) {
    consumed += char;
    if (foldAnswerPolarity(consumed) === foldedPrefix) return value.slice(consumed.length);
  }
  return value.slice(foldedPrefix.length);
}

function propositionOf(text: string): { proposition: string; polarity: "yes" | "no" | null } {
  let value = normaliseQuoteStrict(text.replace(/\[[^\]]*\]/g, " "));
  let polarity: "yes" | "no" | null = null;
  const fold = polarityFoldActive();
  const source = fold ? foldAnswerPolarity(value) : value;
  const answer = source.match(ANSWER_POLARITY);
  if (answer) {
    polarity = answer[1].toLowerCase() === "yes" ? "yes" : "no";
    value = fold ? stripFoldedPrefix(value, answer[0]) : value.slice(answer[0].length);
  }
  value = value.replace(/^(?:and|but|or|so)\b[\s,]*/i, "");
  for (const frame of FRAME_OPENERS) value = value.replace(frame, "");
  value = value.replace(/^-\s+/, "").replace(/\s+([.,;:])/g, "$1").trim();
  return { proposition: value, polarity };
}

// Negation frames: the negation they add is checked by the negation check, so their words are not content.
const NEGATION_FRAMES: readonly RegExp[] = [/\bit\s+is\s+not\s+(?:the\s+case|true)\s+that\b/gi];

function coverageText(proposition: string): string {
  let value = proposition.replace(/"/g, " ");
  for (const frame of NEGATION_FRAMES) value = value.replace(frame, " not ");
  for (const phrase of MODAL_PHRASES) value = value.replace(phrase, " ");
  return value;
}

/** Every content lemma and number of the claim is in the span. */
export function covers(claim: Pick<ClaimSegment, "proposition">, span: Pick<WitnessSpan, "text">): boolean {
  const have = contentLemmas(span.text);
  const need = contentLemmas(coverageText(claim.proposition));
  if (need.size === 0) return false;
  for (const item of need) if (!have.has(item)) return false;
  const haveNumbers = numberTokens(span.text);
  for (const item of numberTokens(claim.proposition)) if (!haveNumbers.has(item)) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Negation and modality

const NEGATION_MASKS: readonly RegExp[] = [
  /\b(?:not|no)\s+(?:later|earlier|less|more|fewer|sooner)\s+than\b/gi,
  /\bwhether\s+or\s+not\b/gi,
];
const NO_DUTY = /\bneed\s+not\b|\bneedn't\b|\b(?:is|are|be|was|were)\s+not\s+(?:required|obliged|bound)\s+to\b|\b(?:does|do|did)\s+not\s+(?:have|need)\s+to\b|\bnot\s+required\b/gi;
const PROHIBITION = /\b(?:may|must|shall|can|could|should|will)\s+not\b|\bcannot\b|\bcan't\b|\bmustn't\b|\bshan't\b|\b(?:is|are|be|was|were)\s+not\s+(?:permitted|allowed|entitled|able)\b|\bprohibited\b|\bforbidden\b|\b(?:no|neither)\s+(?:[a-z]+\s+){0,3}(?:may|shall|must|can)\b/gi;
const PLAIN_NEGATIVE = /\bnot\b|n't\b|\bnever\b|\bnothing\b|\bnone\b|\bneither\b|\bnor\b|\bno\b/i;

/** The kinds of negation a text holds: prohibition, no_duty and negative. Empty for a positive text. */
export function polarityKinds(text: string): Set<"prohibition" | "no_duty" | "negative"> {
  let value = normaliseQuoteStrict(text).toLowerCase();
  for (const mask of NEGATION_MASKS) value = value.replace(mask, " ");
  const kinds = new Set<"prohibition" | "no_duty" | "negative">();
  if (NO_DUTY.test(value)) kinds.add("no_duty");
  value = value.replace(NO_DUTY, " ");
  if (PROHIBITION.test(value)) kinds.add("prohibition");
  value = value.replace(PROHIBITION, " ");
  if (PLAIN_NEGATIVE.test(value)) kinds.add("negative");
  NO_DUTY.lastIndex = 0;
  PROHIBITION.lastIndex = 0;
  return kinds;
}

const PRACTICE = /\b(?:has|have|had)\s+ruled\b|\bruled\s+that\b|\bheld\s+that\b|\bpractice\b|\bconvention\b/i;
const DUTY = /\b(?:must|shall)\b|\b(?:is|are|be)\s+(?:required|obliged|bound)\s+to\b|\b(?:has|have)\s+to\b|\b(?:is|are)\s+to\s+be\b/i;
const PERMISSION = /\b(?:may|can|could)\b|\b(?:is|are|be)\s+(?:entitled|permitted|allowed|free|able)\s+to\b|\b(?:has|have)\s+(?:the\s+)?(?:power|right|discretion)\s+to\b|\bat\s+(?:the|its|their|his|her)\s+discretion\b|\bthinks?\s+fit\b/i;

/** Modality of a claim or a span scope. Mixed duty and permission is unknown. */
export function claimModality(text: string): Modality {
  const kinds = polarityKinds(text);
  if (kinds.has("no_duty") && kinds.has("prohibition")) return "unknown";
  if (kinds.has("no_duty")) return "no_duty";
  if (kinds.has("prohibition")) return "prohibition";
  let value = normaliseQuoteStrict(text);
  for (const mask of NEGATION_MASKS) value = value.replace(mask, " ");
  if (PRACTICE.test(value)) return "practice";
  const duty = DUTY.test(value);
  const permission = PERMISSION.test(value);
  if (duty && permission) return "unknown";
  if (duty) return "duty";
  if (permission) return "permission";
  return "declarative";
}

/** Modality the question asks about. */
export function questionModality(question: string): "duty" | "permission" | "other" {
  const value = normaliseQuoteStrict(question).toLowerCase();
  if (/^(?:must|shall)\b/.test(value) || /^(?:is|are|was|were)\b[^?]*\b(?:required|obliged|bound)\s+to\b/.test(value) ||
      /^(?:do|does|did)\b[^?]*\b(?:have|need)\s+to\b/.test(value)) return "duty";
  if (/^(?:may|can|could)\b/.test(value) || /^(?:is|are|was|were)\b[^?]*\b(?:allowed|permitted|entitled|able)\s+to\b/.test(value) ||
      /^who\s+(?:may|can|could)\b/.test(value)) return "permission";
  return "other";
}

function modalityCompatible(claim: Modality, witness: Modality): boolean {
  if (claim === "unknown" || witness === "unknown") return false;
  if (claim === witness) return true;
  return claim === "declarative" && witness === "duty";
}

/** Same negation kinds in the claim and the span scope. */
export function checkPolarity(claim: Pick<ClaimSegment, "proposition">, span: Pick<WitnessSpan, "scope">): VerifyCode | null {
  const left = polarityKinds(claim.proposition);
  const right = polarityKinds(span.scope);
  if (left.size !== right.size) return "verify_negation";
  for (const kind of left) if (!right.has(kind)) return "verify_negation";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Qualification

type MarkerClass = { name: string; members: string[] };
const QUALIFIER_CLASSES: readonly MarkerClass[] = [
  { name: "only_if", members: ["only if"] },
  { name: "condition", members: ["in the event that", "provided that", "whenever", "if", "where", "when"] },
  { name: "exception", members: ["except as", "except", "unless", "other than"] },
  { name: "only", members: ["only", "solely", "exclusively"] },
  { name: "without_leave", members: ["without leave"] },
  { name: "consent", members: ["with the leave of", "by leave", "with the agreement of", "with the consent of", "with the concurrence of", "with the approval of", "at the request of", "on the motion of", "on the recommendation of"] },
  { name: "not_later_than", members: ["not later than", "no later than"] },
  { name: "as_soon_as", members: ["as soon as"] },
  { name: "before", members: ["before"] },
  { name: "after", members: ["after"] },
  { name: "until", members: ["until"] },
  { name: "within", members: ["within"] },
  { name: "while", members: ["while"] },
  { name: "at_least", members: ["at least"] },
  { name: "not_less_than", members: ["not less than"] },
  { name: "not_more_than", members: ["not more than", "no more than"] },
  { name: "subject_to", members: ["subject to"] },
  { name: "despite", members: ["despite"] },
  { name: "notwithstanding", members: ["notwithstanding"] },
  { name: "joint", members: ["jointly", "together with"] },
  { name: "on_behalf_of", members: ["on behalf of"] },
  { name: "in_the_absence_of", members: ["in the absence of"] },
];
const ALL_MARKERS = QUALIFIER_CLASSES
  .flatMap((group) => group.members.map((member) => ({ member, group: group.name })))
  .sort((a, b) => b.member.length - a.member.length);
const MARKER_PATTERN = new RegExp(`\\b(?:${ALL_MARKERS.map((item) => item.member.replace(/ /g, "\\s+")).join("|")})\\b`, "gi");

/** Qualifier markers in a text, longest first, with the arm that follows each. */
export function qualifierMarkers(text: string): Array<{ group: string; member: string; arm: string }> {
  const value = normaliseQuoteStrict(text);
  const found: Array<{ group: string; member: string; arm: string; index: number; end: number }> = [];
  for (const match of value.matchAll(MARKER_PATTERN)) {
    const member = match[0].toLowerCase().replace(/\s+/g, " ");
    const group = ALL_MARKERS.find((item) => item.member === member)?.group ?? "";
    found.push({ group, member, arm: "", index: match.index ?? 0, end: (match.index ?? 0) + match[0].length });
  }
  found.forEach((item, position) => {
    const next = found[position + 1]?.index ?? value.length;
    const tail = value.slice(item.end, next);
    item.arm = tail.split(/[,;.:]|\s-\s|-$/)[0].trim();
  });
  return found.map(({ group, member, arm }) => ({ group, member, arm }));
}

function claimHasGroup(claimText: string, group: string): boolean {
  return qualifierMarkers(claimText).some((item) => item.group === group);
}

const NAMED_XREF = /\b(?:Standing\s+Orders?|SO)\s+([0-9]+[A-Z]?)((?:\([0-9A-Za-z]+\))*)|\bAppendix\s+([A-Z])\b|\bparagraph\s+\(([0-9A-Za-z]+)\)/g;
const OPEN_XREF = /\b(?:as\s+otherwise\s+provided|except\s+as\s+(?:otherwise\s+)?provided|as\s+provided\s+(?:in|by|under)\s+these\s+Standing\s+Orders|in\s+accordance\s+with\s+these\s+Standing\s+Orders|under\s+these\s+Standing\s+Orders|other\s+provisions?\s+of\s+these\s+Standing\s+Orders|any\s+other\s+Standing\s+Order)\b(?!\s+(?:in|by|under)?\s*(?:Standing\s+Order\s+[0-9]|SO\s+[0-9]|paragraph\s+\(|Appendix\s+[A-Z]))/i;

type QualContext = { answerCitations: readonly string[]; authorities: readonly VerifierUnit[]; hop: number };

function carried(claimText: string, marker: { group: string; arm: string }): boolean {
  if (!claimHasGroup(claimText, marker.group)) return false;
  const claimLemmas = contentLemmas(claimText);
  for (const item of contentLemmas(marker.arm)) if (!claimLemmas.has(item)) return false;
  const claimNumbers = numberTokens(claimText);
  for (const item of numberTokens(marker.arm)) if (!claimNumbers.has(item)) return false;
  return true;
}

function referencedRegion(match: RegExpMatchArray, span: WitnessSpan, context: QualContext): { unit: VerifierUnit; citation: string } | null {
  if (match[4] !== undefined) {
    const citation = `${span.unit.citationLabel}(${match[4]})`;
    const cited = context.answerCitations.some((token) => citationTokenMatchesLabel(token, span.unit.citationLabel) &&
      (token.replace(/\s+/g, "") === span.unit.citationLabel.replace(/\s+/g, "") || token.replace(/\s+/g, "").startsWith(citation.replace(/\s+/g, ""))));
    return cited ? { unit: span.unit, citation } : null;
  }
  const label = match[3] !== undefined ? `Appendix ${match[3]}` : `SO ${match[1]}`;
  const unit = context.authorities.find((item) => citationTokenMatchesLabel(label, item.citationLabel));
  if (!unit) return null;
  const cited = context.answerCitations.some((token) => citationTokenMatchesLabel(token, unit.citationLabel));
  if (!cited) return null;
  return { unit, citation: `${label}${match[2] ?? ""}` };
}

/** Every qualifier in the span scope is carried by the claim; named cross-references are checked one hop. */
export function checkQualifications(claim: Pick<ClaimSegment, "proposition">, span: WitnessSpan, context: QualContext): VerifyCode | null {
  const claimText = claim.proposition;
  if (OPEN_XREF.test(span.scope)) return "verify_xref_unchecked";
  for (const marker of qualifierMarkers(span.scope)) {
    if (!carried(claimText, marker)) return "verify_qual_dropped";
  }
  for (const item of span.listItems) {
    const claimLemmas = contentLemmas(claimText);
    for (const word of contentLemmas(item)) if (!claimLemmas.has(word)) return "verify_qual_dropped";
  }
  for (const match of span.scope.matchAll(NAMED_XREF)) {
    if (context.hop > 0) return "verify_xref_unchecked";
    const target = referencedRegion(match, span, context);
    if (!target) return "verify_xref_unchecked";
    const spans = witnessCandidates(target.unit, target.citation);
    if (!spans || spans.length === 0) return "verify_xref_unchecked";
    const need = contentLemmas(claimText);
    let best: WitnessSpan | null = null;
    let bestOverlap = -1;
    for (const candidate of spans.filter((item) => item.kind === "sentence")) {
      const have = contentLemmas(candidate.text);
      const overlap = [...need].filter((word) => have.has(word)).length;
      if (overlap > bestOverlap) { best = candidate; bestOverlap = overlap; }
    }
    if (!best) return "verify_xref_unchecked";
    const nested = checkQualifications(claim, best, { ...context, hop: context.hop + 1 });
    if (nested) return nested === "verify_qual_dropped" ? "verify_qual_dropped" : "verify_xref_unchecked";
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Holder

function actorMentions(text: string): GranteeHead[] {
  const list = granteeWords(text);
  const out: GranteeHead[] = [];
  list.forEach((word, index) => {
    const head = granteeFold(word);
    if (!GRANTEE_ACTOR_HEADS.has(head)) return;
    if (index + 1 < list.length && GRANTEE_ACTOR_HEADS.has(granteeFold(list[index + 1]))) return;
    const pre: string[] = [];
    for (let back = index - 1; back >= 0 && pre.length < 3; back--) {
      const value = list[back];
      if (CLOSED_CLASS.has(value) || ["no", "neither", "another", "other", "each", "every", "any"].includes(value)) break;
      pre.unshift(granteeFold(value));
    }
    out.push({ head, pre });
  });
  return out;
}

function sameActor(left: GranteeHead, right: GranteeHead): boolean {
  return granteeHeadMatches(left, right) && granteeHeadMatches(right, left);
}

type HolderRead = { kind: "named"; actors: GranteeHead[]; joint: boolean } | { kind: "agentless" } | { kind: "unparsed" } | { kind: "none" };

function modalClauses(text: string): GranteeClause[] {
  return granteeClauses(text).filter((clause) => !clause.copula && clause.verbStem);
}

function regionBeforeModal(clause: GranteeClause): string {
  const at = clause.sentence.indexOf(clause.after);
  const before = at >= 0 ? clause.sentence.slice(0, at) : clause.sentence;
  return before.replace(/\b(?:may|must|shall)\s*(?:not|never)?\s*$/i, "");
}

function readClauseHolder(clause: GranteeClause): HolderRead {
  if (clause.passive) {
    if (clause.byActors.length === 0) return { kind: "agentless" };
    return { kind: "named", actors: clause.byActors.flatMap((conjunct) => conjunct.heads), joint: false };
  }
  if (clause.universal) {
    const actors = actorMentions(regionBeforeModal(clause));
    return actors.length > 0 ? { kind: "named", actors: actors.slice(-1), joint: false } : { kind: "unparsed" };
  }
  const grantees = granteeClauseGrantees(clause);
  if (!grantees || grantees.length === 0) return { kind: "unparsed" };
  const subjectText = regionBeforeModal(clause).toLowerCase();
  const joint = grantees.length > 1 && /\band\b/.test(subjectText) && !/\bor\b/.test(subjectText);
  return { kind: "named", actors: grantees.flatMap((conjunct) => conjunct.heads), joint };
}

function clauseForVerb(clauses: GranteeClause[], verbLemmas: Set<string>): GranteeClause | null {
  return clauses.find((clause) => verbLemmas.has(lemma(clause.verb)) || verbLemmas.has(lemma(clause.verbStem))) ?? null;
}

function claimHolder(proposition: string): { read: HolderRead; verbs: Set<string>; clause: GranteeClause | null } {
  const clauses = modalClauses(proposition);
  if (clauses.length > 0) {
    const clause = clauses[0];
    return { read: readClauseHolder(clause), verbs: new Set([lemma(clause.verb), lemma(clause.verbStem)]), clause };
  }
  const actors = actorMentions(proposition);
  return { read: actors.length > 0 ? { kind: "named", actors: actors.slice(0, 1), joint: false } : { kind: "none" }, verbs: contentLemmas(proposition), clause: null };
}

function spanHolder(span: WitnessSpan, verbs: Set<string>): { read: HolderRead; clause: GranteeClause | null } {
  const clauses = modalClauses(span.text);
  if (clauses.length > 0) {
    const clause = clauseForVerb(clauses, verbs);
    if (!clause) return { read: { kind: "unparsed" }, clause: null };
    return { read: readClauseHolder(clause), clause };
  }
  const actors = actorMentions(span.text);
  return { read: actors.length > 0 ? { kind: "named", actors: actors.slice(0, 1), joint: false } : { kind: "none" }, clause: null };
}

type HolderClearance = {
  governingCheck?: boolean;
  /** Test override. Absent reads OPEN_ORDER_GOVERNING_CHECK_V2, and only when governingCheck is set. */
  governingCheckV2?: boolean;
  attestations?: ReadonlyMap<string, GranteeAttestationBundle>;
  setting?: string;
  servedClaim?: string;
};

const V2_DEFERRED_HOLDER_FORMS: ReadonlySet<string> = new Set([
  "NAMED_ACTOR_DUTY",
  "TIMING_DEFERRAL",
  "PASSIVE_MAY",
  "SUBJECTLESS_PROHIBITION",
]);

function v2HolderActive(clearance?: HolderClearance): boolean {
  if (clearance?.governingCheck !== true) return false;
  if (clearance.governingCheckV2 === false) return false;
  if (clearance.governingCheckV2 === true) return true;
  return governingCheckV2Enabled() && governingCheckEnabled();
}

/** Outside-span rejection for an unguarded named-may unit. Off unless v2 is active and the selector is exactly "1". */
function unguardedSpanActive(clearance?: HolderClearance): boolean {
  return v2HolderActive(clearance) && site3UnguardedSpanEnabled();
}

function deferredHolderBundle(
  span: WitnessSpan,
  clearance?: HolderClearance,
): GranteeAttestationBundle | null {
  if (!v2HolderActive(clearance)) return null;
  const bundle = clearance?.attestations?.get(span.unit.sectionId);
  if (!bundle || !V2_DEFERRED_HOLDER_FORMS.has(bundle.attestation.formEnum)) return null;
  return bundle;
}

function deferredHolderClears(
  claim: Pick<ClaimSegment, "proposition" | "isFirstBottomLine" | "text">,
  span: WitnessSpan,
  question: string,
  clearance: HolderClearance | undefined,
  bundle: GranteeAttestationBundle | null | undefined,
): boolean {
  return governingCheckClearsHolder({
    governingCheck: clearance?.governingCheck === true,
    bundle,
    unit: span.unit,
    question,
    setting: clearance?.setting ?? "",
    spanText: span.text,
    servedClaim: clearance?.servedClaim ?? claim.text ?? claim.proposition,
  });
}

/** The unit-level grantee guard, the same call Site 1 makes before an attestation can clear it. */
function baseGranteeGuardWithholds(span: WitnessSpan, question: string): boolean {
  return granteeGuard("", span.unit.sectionContent, {
    question,
    label: span.unit.citationLabel,
  }).fires;
}

/** The claim holder is the span grantee; the asked actor, when the question names one, must be the holder. */
export function checkHolder(
  claim: Pick<ClaimSegment, "proposition" | "isFirstBottomLine" | "text">,
  span: WitnessSpan,
  question: string,
  clearance?: HolderClearance,
): VerifyCode | null {
  const fromClaim = claimHolder(claim.proposition);
  const fromSpan = spanHolder(span, fromClaim.verbs);
  const asked = granteeAskedActor(question);
  const claimActors = fromClaim.read.kind === "named" ? fromClaim.read.actors : [];
  if (fromSpan.read.kind === "unparsed") return "verify_holder_null_parse";
  if (fromClaim.read.kind === "unparsed") return "verify_holder_null_parse";
  if (fromSpan.read.kind === "named") {
    if (claimActors.length === 0) return fromClaim.read.kind === "agentless" ? "verify_holder_agentless" : "verify_holder_other";
    const spanActors = fromSpan.read.actors;
    for (const actor of claimActors) if (!spanActors.some((other) => sameActor(actor, other))) return "verify_holder_other";
    if (fromSpan.read.joint) {
      for (const actor of spanActors) if (!claimActors.some((other) => sameActor(actor, other))) return "verify_holder_other";
    }
  } else if (claimActors.length > 0) {
    return fromSpan.read.kind === "agentless" ? "verify_holder_agentless" : "verify_holder_null_parse";
  }
  if (asked) {
    const askedHead = { head: asked.head, pre: asked.pre };
    const aboutAsked = claimActors.some((actor) => sameActor(actor, askedHead));
    if (claim.isFirstBottomLine || aboutAsked) {
      if (fromSpan.read.kind !== "named" || !fromSpan.read.actors.some((actor) => sameActor(actor, askedHead))) {
        const bundle = deferredHolderBundle(span, clearance);
        const form = bundle?.attestation.formEnum;
        if (bundle && (form === "TIMING_DEFERRAL" || form === "SUBJECTLESS_PROHIBITION")) {
          if (!deferredHolderClears(claim, span, question, clearance, bundle)) return "verify_holder_asked";
        } else {
          return "verify_holder_asked";
        }
      }
      const clause = fromSpan.clause;
      if (clause && clause.modal === "may" && !clause.negative && granteeHolder(span.text, question, "") !== "holder") {
        const cleared = governingCheckClearsHolder({
          governingCheck: clearance?.governingCheck === true,
          bundle: clearance?.attestations?.get(span.unit.sectionId),
          unit: span.unit,
          question,
          setting: clearance?.setting ?? "",
          spanText: span.text,
          servedClaim: clearance?.servedClaim ?? claim.text ?? claim.proposition,
        });
        if (!cleared) return "verify_holder_asked";
      } else if (
        v2HolderActive(clearance)
        && clause
        && clause.modal === "may"
        && !clause.negative
        && granteeHolder(span.text, question, "") === "holder"
        && baseGranteeGuardWithholds(span, question)
      ) {
        const bundle = clearance?.attestations?.get(span.unit.sectionId);
        if (!deferredHolderClears(claim, span, question, clearance, bundle)) return "verify_holder_asked";
      }
    }
  }
  const deferred = deferredHolderBundle(span, clearance);
  if (deferred && !deferredHolderClears(claim, span, question, clearance, deferred)) return "verify_holder_asked";
  // A unit admitted only because the guard was cleared still has to be rechecked on every span.
  // An earlier rejection is left as it is.
  if (v2HolderActive(clearance) && baseGranteeGuardWithholds(span, question)) {
    const bundle = clearance?.attestations?.get(span.unit.sectionId);
    if (!deferredHolderClears(claim, span, question, clearance, bundle)) return "verify_holder_asked";
  }
  // The recheck above does not run for an unguarded named-may unit. Close that acceptance here.
  if (unguardedSpanActive(clearance) && !baseGranteeGuardWithholds(span, question)) {
    const bundle = clearance?.attestations?.get(span.unit.sectionId);
    const servedClaim = clearance?.servedClaim ?? claim.text ?? claim.proposition;
    if (bundle?.attestation.formEnum === "NAMED_ACTOR_MAY") {
      const verified = verifyV1AttestationForUnit(bundle, span.unit, question, clearance?.setting ?? "");
      const within = verified && spanWithinAttestedGrant({
        content: span.unit.sectionContent,
        question,
        path: span.unit.path,
        heading: span.unit.heading,
        clauseText: bundle.clauseText,
        spanText: span.text,
        bundle,
      });
      const honoured = within && attestedNamedMayClaimHonoured({
        content: span.unit.sectionContent,
        question,
        path: span.unit.path,
        heading: span.unit.heading,
        clauseText: bundle.clauseText,
        servedClaim,
      });
      if (!verified || !within || !honoured) return "verify_holder_asked";
    } else if (bundle) {
      const derived = unguardedNamedMaySourceClause(span.unit.sectionContent, question, span.unit.citationLabel, span.unit.path, span.unit.heading);
      if (derived.status !== "not-named-may") return "verify_holder_asked";
    } else {
      const clears = unguardedNamedMaySourceSpanClears({
        content: span.unit.sectionContent,
        question,
        label: span.unit.citationLabel,
        path: span.unit.path,
        heading: span.unit.heading,
        spanText: span.text,
        servedClaim,
      });
      if (clears === false) return "verify_holder_asked";
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Segments

const SUBSTANTIVE = new Set(["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"]);
const AUTHORITY_SECTIONS = new Set(["Best authorities to inspect or cite:", "Possibly relevant, not confirmed to apply:"]);
const OTHER_HEADINGS = new Set(["Evidence gap:"]);

function quotesIn(text: string): string[] {
  return [...normaliseQuoteStrict(text).matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

/** Sentences of a line; a bracket group right after a full stop belongs to the sentence before it. */
function splitOutsideQuotes(line: string): string[] {
  const parts: string[] = [];
  let inQuote = false;
  let start = 0;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === "\"") inQuote = !inQuote;
    else if (char === "\u201C") inQuote = true;
    else if (char === "\u201D") inQuote = false;
    else if (!inQuote && /[.!?]/.test(char) && /\s/.test(line[index + 1] ?? "") && /\S/.test(line.slice(index + 1))) {
      parts.push(line.slice(start, index + 1));
      start = index + 1;
    }
  }
  parts.push(line.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

function lineSentences(line: string): string[] {
  const raw = splitOutsideQuotes(line);
  const out: string[] = [];
  for (const part of raw) {
    const lead = part.match(/^((?:\[[^\]]*\]\s*)+)(.*)$/);
    if (lead && out.length > 0) {
      out[out.length - 1] = `${out[out.length - 1]} ${lead[1].trim()}`;
      if (lead[2].trim()) out.push(lead[2].trim());
      continue;
    }
    out.push(part);
  }
  const merged: string[] = [];
  for (let index = 0; index < out.length; index++) {
    const answerWord = polarityFoldActive() ? foldAnswerPolarity(out[index]) : out[index];
    if (/^(?:yes|no)[.!,]?$/i.test(answerWord) && index + 1 < out.length) {
      merged.push(`${out[index]} ${out[index + 1]}`);
      index++;
    } else {
      merged.push(out[index]);
    }
  }
  return merged;
}

/** Pieces of a sentence, split after each bracket group that is followed by more words. */
function sentencePieces(sentence: string): string[] {
  const pieces: string[] = [];
  let rest = sentence;
  for (;;) {
    const match = rest.match(/^(.*?\[[^\]]*\](?:\s*\[[^\]]*\])*)(.*)$/);
    if (!match) break;
    const tail = match[2];
    const tailHasWord = polarityFoldActive() ? /[A-Za-z0-9]/.test(foldAnswerPolarity(tail)) : /[A-Za-z0-9]/.test(tail);
    if (!tailHasWord) { pieces.push(match[1] + tail); rest = ""; break; }
    pieces.push(match[1]);
    rest = tail.trim();
  }
  if (rest.trim()) pieces.push(rest.trim());
  return pieces;
}

/** Claim segments of an answer. Route-written lines and sentences in the exact set are not segments. */
export function claimSegments(answerText: string, routeAuthored: ReadonlySet<string>): { segments: ClaimSegment[]; uncited: string[]; ordered: Array<{ uncited?: string; segment?: ClaimSegment; section?: string | null }> } {
  const segments: ClaimSegment[] = [];
  const uncited: string[] = [];
  const ordered: Array<{ uncited?: string; segment?: ClaimSegment; section?: string | null }> = [];
  let section: string | null = null;
  let firstBottomLineSeen = false;
  const sentencesAuthored = [...routeAuthored].filter((item) => item.startsWith("["));
  for (const rawLine of String(answerText ?? "").split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (SUBSTANTIVE.has(trimmed) || AUTHORITY_SECTIONS.has(trimmed) || OTHER_HEADINGS.has(trimmed)) { section = trimmed; continue; }
    if (routeAuthored.has(trimmed)) continue;
    let line = trimmed;
    for (const sentence of sentencesAuthored) {
      if (line.endsWith(` ${sentence}`)) line = line.slice(0, -sentence.length - 1).trim();
    }
    if (!line) continue;
    const body = line.replace(/^[-*\u2022]\s+/, "");
    for (const sentence of lineSentences(body)) {
      for (const piece of sentencePieces(sentence)) {
        const citations = citationTokensInBrackets(piece);
        const { proposition, polarity } = propositionOf(piece);
        if (!/[A-Za-z0-9]/.test(proposition) && citations.length === 0) {
          if (polarity === "no" && governingCheckEnabled() && governingCheckV2Enabled() && site3UnguardedSpanEnabled()) {
            const denied = {
              text: piece,
              proposition: piece,
              citations,
              section,
              isBottomLine: section === "Bottom line:",
              isFirstBottomLine: false,
              answerPolarity: polarity,
              quotes: [],
            };
            segments.push(denied);
            ordered.push({ segment: denied, section });
          }
          continue;
        }
        if (citations.length === 0) {
          uncited.push(piece);
          ordered.push({ uncited: piece, section });
          continue;
        }
        const isBottomLine = section === "Bottom line:";
        const isFirst = isBottomLine && !firstBottomLineSeen;
        if (isBottomLine) firstBottomLineSeen = true;
        const segment = { text: piece, proposition, citations, section, isBottomLine, isFirstBottomLine: isFirst,
          answerPolarity: polarity, quotes: quotesIn(proposition) };
        segments.push(segment);
        ordered.push({ segment });
      }
    }
  }
  return { segments, uncited, ordered };
}

// ---------------------------------------------------------------------------------------------------------------
// Fingerprints and the route-written set

export function textFingerprint(text: string): TextFingerprint {
  const value = String(text ?? "");
  return { length: value.length, sha256: createHash("sha256").update(value, "utf8").digest("hex") };
}

/** What a producer saw: the first `limit` units, each cut to `slice` characters when given. */
export function producerView(units: ReadonlyArray<{ sectionId: string; sectionContent?: string | null }>, options: { limit?: number; slice?: number } = {}): ProducerView {
  const view = new Map<string, TextFingerprint>();
  const picked = options.limit === undefined ? units : units.slice(0, options.limit);
  for (const unit of picked) {
    const text = String(unit.sectionContent ?? "");
    view.set(unit.sectionId, textFingerprint(options.slice === undefined ? text : text.slice(0, options.slice)));
  }
  return view;
}

/** The backstop: a served text must be byte-identical to the text the verifier passed. */
export function servedTextVerified(verified: string | null | undefined, served: string): boolean {
  return typeof verified === "string" && verified === served;
}

// ---------------------------------------------------------------------------------------------------------------
// Main entry

const STAGE_ORDER: readonly VerifyCode[] = [
  "verify_no_witness", "verify_holder_null_parse", "verify_holder_agentless", "verify_holder_other", "verify_holder_asked",
  "verify_qual_dropped", "verify_xref_unchecked", "verify_negation", "verify_modality",
];

function resolveUnit(token: string, authorities: readonly VerifierUnit[]): VerifierUnit | null {
  const matches = authorities.filter((unit) => citationTokenMatchesLabel(token, unit.citationLabel));
  return matches.length === 1 ? matches[0] : null;
}

function spanChecks(segment: ClaimSegment, span: WitnessSpan, input: VerifierInput, answerCitations: string[]): VerifyCode | null {
  if (!covers(segment, span)) return "verify_no_witness";
  if (segment.quotes.length > 0 && !segment.quotes.every((quote) => normaliseQuoteStrict(span.text).includes(normaliseQuoteStrict(quote).replace(/[.,;:]$/, "")))) {
    return "verify_no_witness";
  }
  const holder = checkHolder(segment, span, input.question, {
    governingCheck: input.governingCheck === true,
    attestations: input.granteeAttestations,
    setting: input.forumSetting ?? "",
    servedClaim: segment.text,
  });
  if (holder) return holder;
  const qualification = checkQualifications(segment, span, { answerCitations, authorities: input.authorities, hop: 0 });
  if (qualification) return qualification;
  const polarity = checkPolarity(segment, span);
  if (polarity) return polarity;
  if (!modalityCompatible(claimModality(segment.proposition), claimModality(span.scope))) return "verify_modality";
  return null;
}

function bottomLineChecks(segment: ClaimSegment, span: WitnessSpan, input: VerifierInput): VerifyCode | null {
  if (segment.answerPolarity === null) return null;
  const unconfirmed = new Set(input.unconfirmedLabels ?? []);
  if (unconfirmed.has(span.unit.citationLabel)) return "verify_holder_asked";
  const askedModality = questionModality(input.question);
  const witnessModality = claimModality(span.scope);
  if (askedModality === "duty" && witnessModality !== "duty" && witnessModality !== "no_duty" && witnessModality !== "prohibition") {
    return "verify_modality_question";
  }
  if (askedModality === "permission" && witnessModality === "duty") return "verify_modality_question";
  let action = String(input.askedAct?.action ?? "").trim();
  let verb = String(input.askedAct?.verb ?? "").trim();
  let object = String(input.askedAct?.object ?? "").trim();
  if (!action && !verb && !object) {
    const parsed = parseQuestionAct(input.question);
    action = parsed.act;
    object = parsed.object;
    verb = parsed.act.split(/\s+/)[0] ?? "";
  }
  if (!action && !verb && !object) return "verify_unparsed";
  if (!quoteAttestsActAndObject(span.text, action || undefined, verb || undefined, object || undefined)) return "verify_bottom_line_composite";
  const kinds = polarityKinds(span.scope);
  if (segment.answerPolarity === "no" && !kinds.has("prohibition") && !kinds.has("no_duty")) return "verify_negation";
  if (qualifierMarkers(span.scope).some((marker) => ["only_if", "condition", "exception"].includes(marker.group))) {
    return "verify_bottom_line_open_condition";
  }
  return null;
}

function verifySegment(segment: ClaimSegment, input: VerifierInput, answerCitations: string[]): VerifyCode | null {
  for (const quote of segment.quotes) {
    let ok = false;
    let code: VerifyCode = "verify_quote_not_verbatim";
    for (const token of segment.citations) {
      const unit = resolveUnit(token, input.authorities);
      if (!unit) continue;
      const region = citedSubitemText(unit.sectionContent, token);
      if (region === null) continue;
      const result = quoteOccursStrict(region, quote);
      if (result.ok) { ok = true; break; }
      code = result.code;
    }
    if (!ok) return code;
  }
  let best: VerifyCode = "verify_no_witness";
  const supportBy = { standing: false, ruling: false };
  let bottomLineFailure: VerifyCode | null = null;
  for (const token of segment.citations) {
    const unit = resolveUnit(token, input.authorities);
    if (!unit) return "verify_cite_unresolved";
    const spans = witnessCandidates(unit, token);
    if (spans === null) return "verify_cite_pin";
    const spanActive = input.governingCheck === true && governingCheckEnabled() && governingCheckV2Enabled() && site3UnguardedSpanEnabled();
    const offered = [...spans, ...chapeauLeadWitnesses(unit, token, segment.text, input.question, spanActive)];
    for (const span of offered) {
      const code = spanChecks(segment, span, input, answerCitations);
      if (code === null) {
        if (segment.isFirstBottomLine) {
          const bottom = bottomLineChecks(segment, span, input);
          if (bottom) { bottomLineFailure ??= bottom; continue; }
        } else if (spanActive && segment.answerPolarity === "no") {
          const kinds = polarityKinds(span.scope);
          if (!kinds.has("prohibition") && !kinds.has("no_duty")) {
            bottomLineFailure ??= "verify_negation";
            continue;
          }
        }
        if (unit.documentCorpus === "speakers_rulings") supportBy.ruling = true;
        else supportBy.standing = true;
        continue;
      }
      if (STAGE_ORDER.indexOf(code) > STAGE_ORDER.indexOf(best)) best = code;
    }
  }
  if (supportBy.standing) return null;
  if (supportBy.ruling) {
    const modality = claimModality(segment.proposition);
    if (["permission", "duty", "prohibition", "no_duty"].includes(modality)) return "verify_regulating_only";
    return null;
  }
  return bottomLineFailure ?? best;
}

/** Withhold-only claim-support check of the exact text about to be served. */
export function verifyClaimSupport(input: VerifierInput): VerifierResult {
  try {
    return verifyUnsafe(input);
  } catch {
    return { ok: false, claims: 0, failedClaims: 0, codes: ["verify_unparsed"] };
  }
}

function joinChapeauLeadClaim(
  ordered: Array<{ uncited?: string; segment?: ClaimSegment; section?: string | null }>,
  input: VerifierInput,
): { segments: ClaimSegment[]; uncited: string[] } | null {
  const kept: Array<{ uncited?: string; segment?: ClaimSegment }> = [];
  let changed = false;
  for (let index = 0; index < ordered.length; index += 1) {
    const current = ordered[index];
    const next = ordered[index + 1]?.segment;
    const head = current?.uncited ?? current?.segment?.proposition ?? "";
    const currentSection = current?.segment?.section ?? current?.section ?? null;
    if (next && head && currentSection === next.section) {
      const raw = `${head} ${next.proposition}`.replace(/\s+/g, " ").trim();
      const parsed = propositionOf(raw);
      const citation = next.citations[0] ?? "";
      const unit = citation ? resolveUnit(citation, input.authorities) : null;
      if (unit && chapeauLeadWitnesses(unit, citation, parsed.proposition, input.question, true).length > 0) {
        const headPolarity = current?.segment?.answerPolarity ?? propositionOf(current?.uncited ?? "").polarity;
        const denied = headPolarity === "no" || next.answerPolarity === "no";
        kept.push({
          segment: {
            ...next,
            text: `${head} ${next.text}`.replace(/\s+/g, " ").trim(),
            proposition: parsed.proposition,
            answerPolarity: denied ? "no" : (parsed.polarity ?? next.answerPolarity),
            quotes: quotesIn(parsed.proposition),
          },
        });
        index += 1;
        changed = true;
        continue;
      }
    }
    if (current) kept.push(current);
  }
  if (!changed) return null;
  const segments: ClaimSegment[] = [];
  const uncited: string[] = [];
  for (const item of kept) {
    if (item.segment) segments.push(item.segment);
    else if (item.uncited) uncited.push(item.uncited);
  }
  return { segments, uncited };
}

function verifyUnsafe(input: VerifierInput): VerifierResult {
  const codes: VerifyCode[] = [];
  const add = (code: VerifyCode) => { if (!codes.includes(code)) codes.push(code); };
  const parsed = claimSegments(input.answerText, input.routeAuthoredLines);
  const spanActive = input.governingCheck === true && governingCheckEnabled() && governingCheckV2Enabled() && site3UnguardedSpanEnabled();
  const joined = spanActive ? joinChapeauLeadClaim(parsed.ordered, input) : null;
  const segments = joined?.segments ?? parsed.segments;
  const uncited = joined?.uncited ?? parsed.uncited;
  let failedClaims = uncited.length;
  if (uncited.length > 0) add("verify_uncited_sentence");
  if (!segments.some((segment) => segment.isBottomLine)) add("verify_bottom_line_missing");
  const answerCitations = segments.flatMap((segment) => segment.citations);
  const citedUnits = new Map<string, VerifierUnit>();
  for (const token of answerCitations) {
    const unit = resolveUnit(token, input.authorities);
    if (unit) citedUnits.set(unit.sectionId, unit);
  }
  if ([...citedUnits.values()].some((unit) => unit.documentCorpus === "standing_orders") && input.corpus?.editionOk !== true) {
    add("verify_corpus_version");
  }
  if (input.producerViews.length === 0 && citedUnits.size > 0) add("verify_text_view");
  for (const unit of citedUnits.values()) {
    const want = textFingerprint(unit.sectionContent);
    for (const view of input.producerViews) {
      const seen = view.get(unit.sectionId);
      if (!seen || seen.length !== want.length || seen.sha256 !== want.sha256) add("verify_text_view");
    }
  }
  for (const segment of segments) {
    const code = verifySegment(segment, input, answerCitations);
    if (code) { failedClaims += 1; add(code); }
  }
  if (codes.length === 0) return { ok: true, claims: segments.length };
  return { ok: false, claims: segments.length, failedClaims, codes };
}
