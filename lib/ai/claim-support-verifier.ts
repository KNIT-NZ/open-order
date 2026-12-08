/**
 * Claim-support verifier. Pure and synchronous: no I/O, no environment read, no model call.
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

export type VerifierUnit = {
  sectionId: string;
  citationLabel: string;
  documentCorpus: string;
  heading: string | null;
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
  /** Paragraph span only: each descendant item with its own lead-in chain inside the paragraph, markers removed. */
  items?: string[];
  /** Sentence span only: the lead-in chain above it (ancestor paragraph texts), credited toward coverage only. */
  leadIn?: string;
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
      const items = children.map((child) => {
        const from = child.ancestors.indexOf(leaf.text);
        const chain = from >= 0 ? child.ancestors.slice(from) : [leaf.text];
        return [...chain, child.text].map(stripMarker).join(" ");
      });
      spans.push({ unit, citation, text, scope: [...leaf.ancestors, text].join(" "), kind: "paragraph",
        listItems: direct.map((child) => stripMarker(child.text)), items });
    }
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
  let value = String(word ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
  if (value.length < 3) return value;
  if (/(?:er|or)s$/.test(value) && value.length > 5) value = value.slice(0, -1);
  if (value.endsWith("tions") && value.length > 7) value = value.slice(0, -1);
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
  return normaliseQuoteStrict(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/'s\b/g, "").split(/[^a-z0-9]+/).filter(Boolean);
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

function propositionOf(text: string): { proposition: string; polarity: "yes" | "no" | null } {
  let value = normaliseQuoteStrict(text.replace(/\[[^\]]*\]/g, " "));
  let polarity: "yes" | "no" | null = null;
  const answer = value.match(/^(yes|no)(?:\s*[,.;:!]|\s+-|\s*\u2014|\s*$)\s*/i);
  if (answer) {
    polarity = answer[1].toLowerCase() === "yes" ? "yes" : "no";
    value = value.slice(answer[0].length);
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

function clauseMatchesVerb(clause: GranteeClause, verbLemmas: Set<string>): boolean {
  return verbLemmas.has(lemma(clause.verb)) || verbLemmas.has(lemma(clause.verbStem));
}

function sameRead(left: HolderRead, right: HolderRead): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind !== "named" || right.kind !== "named") return true;
  if (left.joint !== right.joint) return false;
  return left.actors.every((actor) => right.actors.some((other) => sameActor(actor, other))) &&
    right.actors.every((actor) => left.actors.some((other) => sameActor(actor, other)));
}

// Fronted phrases that precede the grammatical subject: a prepositional or adverbial opener closed by a comma.
const FRONTED_OPENER = /^(?:(?:to|for|on|at|in|after|before|during|under|with|without|from|upon|following|then|however|also|thereafter|subject\s+to|despite|notwithstanding|if|when|where|whenever|unless|once|while)\b[^,]*,\s*)+/i;
const SUBJECT_LEADS = new Set(["the", "a", "an", "each", "every", "any", "another"]);

/**
 * Grammatical subject of a sentence with no modal clause: the actor that opens the clause after any fronted phrase.
 * No actor anywhere is holder-neutral ("none"); actors present but none in subject position is unparsed. Never the
 * first actor mention.
 */
export function subjectHolder(text: string): HolderRead {
  const all = actorMentions(text);
  if (all.length === 0) return { kind: "none" };
  const value = normaliseQuoteStrict(text).replace(/^(?:and|but|or|so)\b[\s,]*/i, "").replace(FRONTED_OPENER, "");
  const list = granteeWords(value);
  let index = 0;
  while (index < list.length && SUBJECT_LEADS.has(list[index])) index++;
  const actors: GranteeHead[] = [];
  let joint = false;
  for (;;) {
    let headAt = -1;
    for (let probe = index; probe < Math.min(list.length, index + 4); probe++) {
      if (GRANTEE_ACTOR_HEADS.has(granteeFold(list[probe]))) { headAt = probe; break; }
      if (CLOSED_CLASS.has(list[probe])) break;
    }
    if (headAt < 0) break;
    while (headAt + 1 < list.length && GRANTEE_ACTOR_HEADS.has(granteeFold(list[headAt + 1]))) headAt++;
    actors.push({ head: granteeFold(list[headAt]), pre: list.slice(index, headAt).map(granteeFold) });
    const next = list[headAt + 1];
    if (next !== "and" && next !== "or") break;
    if (next === "and") joint = true;
    index = headAt + 2;
    while (index < list.length && SUBJECT_LEADS.has(list[index])) index++;
  }
  if (actors.length === 0) return { kind: "unparsed" };
  return { kind: "named", actors, joint: joint && actors.length > 1 };
}

/** Holder of a text for the claim verb: every clause with that verb must name the same holder, else unparsed. */
function holderForVerb(text: string, verbs: Set<string>): { read: HolderRead; clause: GranteeClause | null } {
  const clauses = modalClauses(text);
  if (clauses.length === 0) return { read: subjectHolder(text), clause: null };
  const matching = clauses.filter((clause) => clauseMatchesVerb(clause, verbs));
  if (matching.length === 0) return { read: { kind: "unparsed" }, clause: null };
  const reads = matching.map(readClauseHolder);
  if (reads.some((read) => !sameRead(read, reads[0]))) return { read: { kind: "unparsed" }, clause: null };
  return { read: reads[0], clause: matching[0] };
}

function claimHolder(proposition: string): { read: HolderRead; verbs: Set<string>; clause: GranteeClause | null } {
  const clauses = modalClauses(proposition);
  if (clauses.length > 0) {
    const clause = clauses[0];
    return { read: readClauseHolder(clause), verbs: new Set([lemma(clause.verb), lemma(clause.verbStem)]), clause };
  }
  return { read: subjectHolder(proposition), verbs: contentLemmas(proposition), clause: null };
}

/** Content lemmas of the claim without its actor words: what an item must carry to be the covering item. */
function claimContentWithoutActors(proposition: string): Set<string> {
  const need = contentLemmas(coverageText(proposition));
  for (const mention of actorMentions(proposition)) {
    for (const word of [...mention.pre, mention.head]) need.delete(lemma(word));
  }
  return need;
}

function spanHolder(span: WitnessSpan, verbs: Set<string>, proposition: string): { read: HolderRead; clause: GranteeClause | null } {
  if (span.kind === "paragraph" && span.items && span.items.length > 0) {
    const need = claimContentWithoutActors(proposition);
    const covering = need.size === 0 ? [] : span.items.filter((item) => {
      const have = contentLemmas(item);
      for (const word of need) if (!have.has(word)) return false;
      return true;
    });
    if (covering.length === 1) return holderForVerb(covering[0], verbs);
  }
  return holderForVerb(span.text, verbs);
}

const BODY_JOINERS = new Set(["and", "of", "for"]);

/**
 * Multiword body names whose words are joined by "and", "of", "for" or a comma before a capitalised actor head (the
 * Finance and Expenditure Committee; the Foreign Affairs, Defence and Trade Committee) are read as ONE named body: the
 * name words are fused into a single modifier ("FinanceAndExpenditure Committee") so the joiner is not read as two
 * conjoined actors or a clause break. Only capitalised non-actor name words are fused; a run containing an actor head
 * (the Speaker and Clerk) or a closed-class word is left as written, and a name with no joiner is unchanged.
 */
export function collapseNamedBodies(text: string): string {
  const value = String(text ?? "");
  const tokens = [...value.matchAll(/[\p{L}][\p{L}\p{M}\u2019\u0027-]*|,/gu)].map((match) => ({ text: match[0], start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }));
  type Token = (typeof tokens)[number];
  const capital = (token: Token) => /^\p{Lu}/u.test(token.text);
  const actorHead = (token: Token) => GRANTEE_ACTOR_HEADS.has(granteeFold(token.text.toLowerCase()));
  const nameWord = (token: Token) => capital(token) && !actorHead(token) && !CLOSED_CLASS.has(token.text.toLowerCase());
  const adjacent = (left: Token, right: Token) => /^\s*$/.test(value.slice(left.end, right.start));
  const edits: Array<{ from: number; to: number; text: string }> = [];
  for (let index = 1; index < tokens.length; index++) {
    if (!capital(tokens[index]) || !actorHead(tokens[index])) continue;
    let start = index;
    let names = 0;
    let joined = false;
    for (let back = index - 1; back >= 0 && adjacent(tokens[back], tokens[back + 1]); back--) {
      const token = tokens[back];
      if (nameWord(token)) { names++; start = back; continue; }
      if ((BODY_JOINERS.has(token.text) || token.text === ",") && names > 0 && back > 0 && nameWord(tokens[back - 1]) && adjacent(tokens[back - 1], token)) {
        joined = true;
        continue;
      }
      break;
    }
    if (!joined || names < 2) continue;
    const fused = tokens.slice(start, index).map((token) => (token.text === "," ? "" : `${token.text.charAt(0).toUpperCase()}${token.text.slice(1).replace(/[\u2019\u0027-]/g, "")}`)).join("");
    edits.push({ from: tokens[start].start, to: tokens[index - 1].end, text: fused });
  }
  let out = value;
  for (const edit of edits.reverse()) out = `${out.slice(0, edit.from)}${edit.text}${out.slice(edit.to)}`;
  return out;
}

/** The claim words (at least six) occur as one run, in order, inside the span words. */
export function verbatimInSpan(claim: string, span: string): boolean {
  const wordsOf = (text: string) => normaliseQuoteStrict(text).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const need = wordsOf(claim);
  if (need.length < 6) return false;
  return ` ${wordsOf(span).join(" ")} `.includes(` ${need.join(" ")} `);
}

/** The claim holder is the span grantee; the asked actor, when the question names one, must be the holder. */
export function checkHolder(claim: Pick<ClaimSegment, "proposition" | "isFirstBottomLine">, span: WitnessSpan, question: string): VerifyCode | null {
  return checkHolderRead(
    { proposition: collapseNamedBodies(claim.proposition), isFirstBottomLine: claim.isFirstBottomLine },
    { ...span, text: collapseNamedBodies(span.text), ...(span.items ? { items: span.items.map(collapseNamedBodies) } : {}) },
    collapseNamedBodies(question),
  );
}

function checkHolderRead(claim: Pick<ClaimSegment, "proposition" | "isFirstBottomLine">, span: WitnessSpan, question: string): VerifyCode | null {
  const fromClaim = claimHolder(claim.proposition);
  const fromSpan = spanHolder(span, fromClaim.verbs, claim.proposition);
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
    // QC1-LOOSENING:agentless_verbatim: a claim whose words run verbatim inside an agentless span names no holder the
    // span lacks (its actor words are the span own words), so the agentless refusal does not apply; the asked-holder
    // check below still runs. A claim that drops an agent from a named span is not covered here.
    if (!(fromSpan.read.kind === "agentless" && verbatimInSpan(claim.proposition, span.text))) {
      return fromSpan.read.kind === "agentless" ? "verify_holder_agentless" : "verify_holder_null_parse";
    }
  }
  if (asked) {
    const askedHead = { head: asked.head, pre: asked.pre };
    const aboutAsked = claimActors.some((actor) => sameActor(actor, askedHead));
    if (claim.isFirstBottomLine || aboutAsked) {
      if (fromSpan.read.kind !== "named" || !fromSpan.read.actors.some((actor) => sameActor(actor, askedHead))) return "verify_holder_asked";
      const clause = fromSpan.clause;
      if (clause && clause.modal === "may" && !clause.negative && granteeHolder(span.text, question, "") !== "holder") return "verify_holder_asked";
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
    if (/^(?:yes|no)[.!,]?$/i.test(out[index]) && index + 1 < out.length) {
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
    if (!/[A-Za-z0-9]/.test(tail)) { pieces.push(match[1] + tail); rest = ""; break; }
    pieces.push(match[1]);
    rest = tail.trim();
  }
  if (rest.trim()) pieces.push(rest.trim());
  return pieces;
}

/** Claim segments of an answer. Route-written lines and sentences in the exact set are not segments. */
export function claimSegments(answerText: string, routeAuthored: ReadonlySet<string>): { segments: ClaimSegment[]; uncited: string[] } {
  const segments: ClaimSegment[] = [];
  const uncited: string[] = [];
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
        if (!/[A-Za-z0-9]/.test(proposition) && citations.length === 0) continue;
        if (citations.length === 0) { uncited.push(piece); continue; }
        const isBottomLine = section === "Bottom line:";
        const isFirst = isBottomLine && !firstBottomLineSeen;
        if (isBottomLine) firstBottomLineSeen = true;
        segments.push({ text: piece, proposition, citations, section, isBottomLine, isFirstBottomLine: isFirst,
          answerPolarity: polarity, quotes: quotesIn(proposition) });
      }
    }
  }
  return { segments, uncited };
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
  if (segment.quotes.length > 0 && !segment.quotes.every((quote) => normaliseQuoteStrict(span.text).includes(normaliseQuoteStrict(stripMarker(normaliseQuoteStrict(quote))).replace(/[.,;:]$/, "")))) {
    return "verify_no_witness";
  }
  const holder = checkHolder(segment, span, input.question);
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

/** One candidate span and the code it reached; null when it passed. Codes only, never text. */
export type SpanTrace = { citation: string; kind: WitnessSpan["kind"]; code: VerifyCode | null };
/** Per-segment trace: the verdict code, the code reported for the cited leaf, and every per-span code. */
export type SegmentTrace = { index: number; code: VerifyCode | null; traceCode: VerifyCode | null; spans: SpanTrace[] };

function segmentDetail(segment: ClaimSegment, input: VerifierInput, answerCitations: string[]): { code: VerifyCode | null; spans: SpanTrace[] } {
  const traces: SpanTrace[] = [];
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
    if (!ok) return { code, spans: traces };
  }
  let best: VerifyCode = "verify_no_witness";
  const supportBy = { standing: false, ruling: false };
  let bottomLineFailure: VerifyCode | null = null;
  for (const token of segment.citations) {
    const unit = resolveUnit(token, input.authorities);
    if (!unit) return { code: "verify_cite_unresolved", spans: traces };
    const spans = witnessCandidates(unit, token);
    if (spans === null) return { code: "verify_cite_pin", spans: traces };
    for (const span of spans) {
      const code = spanChecks(segment, span, input, answerCitations);
      if (code === null) {
        if (segment.isFirstBottomLine) {
          const bottom = bottomLineChecks(segment, span, input);
          if (bottom) { traces.push({ citation: token, kind: span.kind, code: bottom }); bottomLineFailure ??= bottom; continue; }
        }
        traces.push({ citation: token, kind: span.kind, code: null });
        if (unit.documentCorpus === "speakers_rulings") supportBy.ruling = true;
        else supportBy.standing = true;
        continue;
      }
      traces.push({ citation: token, kind: span.kind, code });
      if (STAGE_ORDER.indexOf(code) > STAGE_ORDER.indexOf(best)) best = code;
    }
  }
  if (supportBy.standing) return { code: null, spans: traces };
  if (supportBy.ruling) {
    const modality = claimModality(segment.proposition);
    if (["permission", "duty", "prohibition", "no_duty"].includes(modality)) return { code: "verify_regulating_only", spans: traces };
    return { code: null, spans: traces };
  }
  return { code: bottomLineFailure ?? best, spans: traces };
}

function verifySegment(segment: ClaimSegment, input: VerifierInput, answerCitations: string[]): VerifyCode | null {
  return segmentDetail(segment, input, answerCitations).code;
}

/** The code reported for the cited leaf: always the verdict code itself (no relabelling). */
function traceCodeOf(detail: { code: VerifyCode | null; spans: SpanTrace[] }): VerifyCode | null {
  return detail.code;
}

/** Withhold-only claim-support check of the exact text about to be served. */
export function verifyClaimSupport(input: VerifierInput): VerifierResult {
  try {
    return verifyUnsafe(input);
  } catch {
    return { ok: false, claims: 0, failedClaims: 0, codes: ["verify_unparsed"] };
  }
}

/** The same verdict as verifyClaimSupport, plus per-segment and per-span codes. Codes only, never text. */
export function verifyClaimSupportTraced(input: VerifierInput): { result: VerifierResult; segments: SegmentTrace[] } {
  const segments: SegmentTrace[] = [];
  try {
    return { result: verifyUnsafe(input, segments), segments };
  } catch {
    return { result: { ok: false, claims: 0, failedClaims: 0, codes: ["verify_unparsed"] }, segments: [] };
  }
}

function verifyUnsafe(input: VerifierInput, sink?: SegmentTrace[]): VerifierResult {
  const codes: VerifyCode[] = [];
  const add = (code: VerifyCode) => { if (!codes.includes(code)) codes.push(code); };
  const { segments, uncited } = claimSegments(input.answerText, input.routeAuthoredLines);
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
  segments.forEach((segment, index) => {
    const detail = sink ? segmentDetail(segment, input, answerCitations) : { code: verifySegment(segment, input, answerCitations), spans: [] };
    if (sink) sink.push({ index, code: detail.code, traceCode: traceCodeOf(detail), spans: detail.spans });
    if (detail.code) { failedClaims += 1; add(detail.code); }
  });
  if (codes.length === 0) return { ok: true, claims: segments.length };
  return { ok: false, claims: segments.length, failedClaims, codes };
}

// ---------------------------------------------------------------------------------------------------------------
// Evidence-span path: a plain-language claim with one hidden verbatim span

/** Where a claim says its evidence is. The span is internal: it is never rendered. */
export type EvidenceRef = { unit_id: string; leaf_id: string; evidence_span: string };
export type EvidenceCode =
  | "verify_span_missing" | "verify_span_mismatch" | "verify_span_wrong_leaf" | "verify_span_truncated_qualifier"
  | "verify_xref_uninvoked" | "verify_broadening";
/** A located span: offsets into the normalised leaf text and the sha256 of the normalised span, computed here. */
export type LocatedEvidence = {
  unit: VerifierUnit;
  citation: string;
  start: number;
  end: number;
  sha256: string;
  witness: WitnessSpan;
};
export type EvidenceClaimInput = {
  question: string;
  /** The plain-language claim (or qualification, partial or Bottom line text). */
  claim: string;
  primary: EvidenceRef;
  /** Allowed only for a qualifier or cross-reference that the primary span invokes. */
  second?: EvidenceRef | null;
  authorities: readonly VerifierUnit[];
  bottomLine?: boolean;
  askedAct?: VerifierInput["askedAct"];
  unconfirmedLabels?: readonly string[];
};
export type EvidenceVerdict =
  | { ok: true; located: LocatedEvidence[]; holderCode: null }
  | { ok: false; code: VerifyCode | EvidenceCode; stage: "span" | "coverage" | "checks"; holderCode: VerifyCode | null };

const LEAD_IN_END = /[-\u2014\u2013:,]\s*$/;
const TERMINAL_END = /[.;:?!\u2014\u2013,-]\s*$/;

/** Exact-match needle: strict normalisation, no ellipsis, no inserts, trailing punctuation and a leading label removed. */
export function evidenceNeedle(span: string): { ok: true; needle: string } | { ok: false; code: VerifyCode | EvidenceCode } {
  const raw = normaliseQuoteStrict(span);
  if (!raw) return { ok: false, code: "verify_span_missing" };
  if (/\.\.\.|\u2026|\[\s*\.+\s*\]/.test(raw)) return { ok: false, code: "verify_quote_ellipsis" };
  if (/\[[^\]]*\]/.test(raw)) return { ok: false, code: "verify_quote_insert" };
  const needle = stripMarker(raw).replace(/[.,;:]$/, "").trim();
  if (!needle) return { ok: false, code: "verify_span_missing" };
  return { ok: true, needle };
}

type EvidenceText = { text: string; ancestors: string[]; leaf: Leaf; children: Leaf[] };

/** Texts a span may lie in for one leaf: the leaf joined with hard-wrapped continuation lines, and lead-in + item. */
function evidenceTexts(all: Leaf[], leaf: Leaf): EvidenceText[] {
  let text = stripMarker(leaf.text);
  for (let next = leaf.index + 1; next < all.length; next++) {
    const line = all[next];
    if (MARKER.test(line.text) || TERMINAL_END.test(text) || !/^[a-z]/.test(line.text)) break;
    text = `${text} ${line.text}`;
  }
  const children = all.filter((other) => other.index > leaf.index && other.ancestors.includes(leaf.text));
  const out: EvidenceText[] = [{ text: normaliseQuoteStrict(text), ancestors: leaf.ancestors, leaf, children }];
  const lead = leaf.ancestors[leaf.ancestors.length - 1];
  if (lead && LEAD_IN_END.test(lead)) {
    out.push({ text: normaliseQuoteStrict(`${stripMarker(lead)} ${text}`), ancestors: leaf.ancestors.slice(0, -1), leaf, children });
  }
  return out;
}

/**
 * Locate a span: it must lie wholly inside the cited leaf, or inside that leaf own lead-in chain. A span found
 * elsewhere in the unit is wrong_leaf; a span found nowhere is a mismatch. Both withhold.
 */
export function locateEvidence(ref: EvidenceRef, authorities: readonly VerifierUnit[]): { ok: true; located: LocatedEvidence } | { ok: false; code: VerifyCode | EvidenceCode } {
  const needleRead = evidenceNeedle(ref.evidence_span);
  if (!needleRead.ok) return needleRead;
  const needle = needleRead.needle;
  const matches = authorities.filter((unit) => unit.sectionId === ref.unit_id);
  const unit = matches.length === 1 ? matches[0] : null;
  if (!unit) return { ok: false, code: "verify_cite_unresolved" };
  if (unit.documentCorpus === "speakers_rulings") return locateRulingEvidence(unit, needle);
  const leafPin = String(ref.leaf_id ?? "").replace(/\s+/g, "");
  const citation = `${unit.citationLabel}${leafPin}`;
  const content = String(unit.sectionContent ?? "");
  const region = citedSubitemText(content, citation);
  if (region === null) return { ok: false, code: "verify_cite_pin" };
  const all = provisionLeaves(content);
  const regionLines = new Set(region.split("\n").map((line) => line.trim()).filter(Boolean));
  const inRegion = all.filter((leaf) => regionLines.has(leaf.text));
  const top = inRegion[0];
  const chain = top ? all.filter((leaf) => top.ancestors.includes(leaf.text) && leaf.index < top.index) : [];
  const heading = normaliseQuoteStrict(unit.heading ?? "");
  for (const leaf of [...inRegion, ...chain]) {
    for (const candidate of evidenceTexts(all, leaf)) {
      const at = candidate.text.indexOf(needle);
      if (at < 0) continue;
      if (heading && candidate.text === heading) continue;
      const sentences = itemSentences(candidate.text);
      let offset = 0;
      const covering: string[] = [];
      for (const sentence of sentences) {
        const from = candidate.text.indexOf(sentence, offset);
        const to = from + sentence.length;
        if (from < at + needle.length && to > at) covering.push(sentence);
        offset = Math.max(offset, to);
      }
      const sentenceText = covering.length > 0 ? covering.join(" ") : candidate.text;
      const spanEndsLeaf = candidate.text.slice(at + needle.length).replace(/^[.,;:\s\u2014\u2013-]*/, "") === "";
      const direct = candidate.children.filter((child) => child.ancestors[child.ancestors.length - 1] === leaf.text);
      const listItems = LEAD_IN_END.test(candidate.text) && spanEndsLeaf ? direct.map((child) => stripMarker(child.text)) : [];
      const witness: WitnessSpan = {
        unit, citation, text: needle, scope: [...candidate.ancestors, sentenceText].join(" "), kind: "sentence", listItems,
        leadIn: candidate.ancestors.join(" "),
      };
      const located: LocatedEvidence = {
        unit, citation, start: at, end: at + needle.length,
        sha256: createHash("sha256").update(needle, "utf8").digest("hex"), witness,
      };
      const truncated = droppedSentenceQualifier(sentenceText, needle);
      if (truncated) return { ok: false, code: "verify_span_truncated_qualifier" };
      return { ok: true, located };
    }
  }
  for (const leaf of all) {
    for (const candidate of evidenceTexts(all, leaf)) {
      if (candidate.text.includes(needle)) return { ok: false, code: "verify_span_wrong_leaf" };
    }
  }
  return { ok: false, code: "verify_span_mismatch" };
}

/**
 * A ruling is one unit, so its span is matched against the whole ruling text, whatever leaf pin is given: each line
 * (the body, then each note) is tried first, then the whole ruling with its lines joined, so a span running across
 * lines still matches. A span found nowhere is a mismatch; a ruling has no wrong leaf and no pin to miss.
 */
function locateRulingEvidence(unit: VerifierUnit, needle: string): { ok: true; located: LocatedEvidence } | { ok: false; code: VerifyCode | EvidenceCode } {
  const lines = String(unit.sectionContent ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const citation = unit.citationLabel;
  for (const raw of [...lines, lines.join(" ")]) {
    const text = normaliseQuoteStrict(raw);
    const at = text.indexOf(needle);
    if (at < 0) continue;
    let offset = 0;
    const covering: string[] = [];
    for (const sentence of itemSentences(text)) {
      const from = text.indexOf(sentence, offset);
      const to = from + sentence.length;
      if (from < at + needle.length && to > at) covering.push(sentence);
      offset = Math.max(offset, to);
    }
    const sentenceText = covering.length > 0 ? covering.join(" ") : text;
    if (droppedSentenceQualifier(sentenceText, needle)) return { ok: false, code: "verify_span_truncated_qualifier" };
    const witness: WitnessSpan = { unit, citation, text: needle, scope: sentenceText, kind: "sentence", listItems: [] };
    const sha256 = createHash("sha256").update(needle, "utf8").digest("hex");
    return { ok: true, located: { unit, citation, start: at, end: at + needle.length, sha256, witness } };
  }
  return { ok: false, code: "verify_span_mismatch" };
}

/** A span that stops short of a qualifier marker present in the same leaf sentence has dropped it. */
export function droppedSentenceQualifier(sentenceText: string, needle: string): boolean {
  const sentence = normaliseQuoteStrict(sentenceText);
  const at = sentence.indexOf(needle);
  if (at < 0) return false;
  const end = at + needle.length;
  for (const match of sentence.matchAll(MARKER_PATTERN)) {
    const from = match.index ?? 0;
    const to = from + match[0].length;
    if (from >= end || to <= at) return true;
  }
  return false;
}

// Claim words that broaden the span; each passes only when the same word or phrase is in the span scope.
const BROADENING_WORDS = ["only", "solely", "exclusively", "sole", "always", "never", "every", "all", "automatically", "including", "any"];
const BROADENING_PHRASES = [/\bat\s+any\s+time\b/i, /\bno\s+one\s+else\b/i, /\bnothing\s+prevents\b/i, /\bthere\s+is\s+no\s+rule\b/i];

/** Deterministic broadening guard: it can only withhold. */
export function claimBroadens(claim: string, scope: string): boolean {
  const claimWords = new Set(words(claim));
  const scopeWords = new Set(words(scope));
  for (const word of BROADENING_WORDS) if (claimWords.has(word) && !scopeWords.has(word)) return true;
  for (const phrase of BROADENING_PHRASES) if (phrase.test(claim) && !phrase.test(scope)) return true;
  return false;
}

function secondInvoked(first: LocatedEvidence, second: LocatedEvidence): boolean {
  const scope = first.witness.scope;
  if (second.unit.sectionId === first.unit.sectionId) {
    return /\b(?:subject\s+to|under|despite|notwithstanding)\s+this\s+Standing\s+Order\b|\bparagraph\s+\([0-9A-Za-z]+\)/i.test(scope);
  }
  for (const match of scope.matchAll(NAMED_XREF)) {
    const label = match[3] !== undefined ? `Appendix ${match[3]}` : match[1] !== undefined ? `SO ${match[1]}` : null;
    if (label && citationTokenMatchesLabel(label, second.unit.citationLabel)) return true;
  }
  return false;
}

/**
 * Judge a plain-language claim against its hidden span. Order, any failure withholds: (1) the span is exact-matched
 * inside the cited leaf or its lead-in chain; (2) content-word coverage of the claim by the span (the floor);
 * (3) holder, qualification, negation and modality on the span. Any exception withholds.
 */
export function verifyEvidenceClaim(input: EvidenceClaimInput): EvidenceVerdict {
  try {
    return verifyEvidenceUnsafe(input);
  } catch {
    return { ok: false, code: "verify_unparsed", stage: "checks", holderCode: null };
  }
}

function verifyEvidenceUnsafe(input: EvidenceClaimInput): EvidenceVerdict {
  const first = locateEvidence(input.primary, input.authorities);
  if (!first.ok) return { ok: false, code: first.code, stage: "span", holderCode: null };
  const located = [first.located];
  if (input.second) {
    const second = locateEvidence(input.second, input.authorities);
    if (!second.ok) return { ok: false, code: second.code, stage: "span", holderCode: null };
    if (!secondInvoked(first.located, second.located)) return { ok: false, code: "verify_xref_uninvoked", stage: "span", holderCode: null };
    located.push(second.located);
  }
  const { proposition, polarity } = propositionOf(input.claim);
  const segment: ClaimSegment = {
    text: input.claim, proposition, citations: located.map((item) => item.citation), section: input.bottomLine ? "Bottom line:" : null,
    isBottomLine: Boolean(input.bottomLine), isFirstBottomLine: Boolean(input.bottomLine), answerPolarity: polarity, quotes: [],
  };
  const span = first.located.witness;
  // QC1-LOOSENING:lead_in_credit: the lead-in chain of a sub-item span (e.g. "Paragraph (1) does not prevent" above
  // (2)(a)) counts toward content-word coverage. It is credited to coverage only; every other check reads the span
  // and its scope as before.
  const coverageSpan = { text: located.map((item) => [item.witness.leadIn ?? "", item.witness.text].join(" ").trim()).join(" ") };
  if (!covers(segment, coverageSpan)) return { ok: false, code: "verify_no_witness", stage: "coverage", holderCode: null };
  const holder = checkHolder(segment, span, input.question);
  if (holder) return { ok: false, code: holder, stage: "checks", holderCode: holder };
  const verifierInput: VerifierInput = {
    question: input.question, answerText: "", authorities: input.authorities, askedAct: input.askedAct ?? null,
    corpus: { editionOk: true }, producerViews: [], routeAuthoredLines: new Set<string>(), unconfirmedLabels: input.unconfirmedLabels,
  };
  const qualification = checkQualifications(segment, span, { answerCitations: segment.citations, authorities: input.authorities, hop: 0 });
  if (qualification) return { ok: false, code: qualification, stage: "checks", holderCode: null };
  const negation = checkPolarity(segment, span);
  if (negation) return { ok: false, code: negation, stage: "checks", holderCode: null };
  if (!modalityCompatible(claimModality(segment.proposition), claimModality(span.scope))) {
    return { ok: false, code: "verify_modality", stage: "checks", holderCode: null };
  }
  for (const extra of located.slice(1)) {
    const verbs = contentLemmas(extra.witness.text);
    const shared = [...contentLemmas(coverageText(proposition))].some((word) => verbs.has(word));
    if (shared && checkPolarity(segment, extra.witness)) return { ok: false, code: "verify_negation", stage: "checks", holderCode: null };
  }
  if (claimBroadens(proposition, located.map((item) => item.witness.scope).join(" "))) {
    return { ok: false, code: "verify_broadening", stage: "checks", holderCode: null };
  }
  if (located.every((item) => item.unit.documentCorpus === "speakers_rulings") &&
      ["permission", "duty", "prohibition", "no_duty"].includes(claimModality(segment.proposition))) {
    return { ok: false, code: "verify_regulating_only", stage: "checks", holderCode: null };
  }
  if (input.bottomLine) {
    const bottom = bottomLineChecks(segment, span, verifierInput);
    if (bottom) return { ok: false, code: bottom, stage: "checks", holderCode: null };
  }
  return { ok: true, located, holderCode: null };
}
