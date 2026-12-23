/**
 * Citation grammar v1.3. Pure detector: no model calls, no retained draft text
 * in the reason codes. Trees come from full section text or, in tests, from
 * the corpus provision_tree.
 */
import { emissionLabel } from "@/lib/citations/emission-label";
import { PLACEHOLDER_CITATION, provisionPlaceholder, shiftPlaceholderSpans, type PlaceholderSpan } from "@/lib/citations/placeholder";

export { emissionLabel };

export const RULE_CODES = [
  "grounded",
  "grounded-pinpoint",
  "grounded-qualifier",
  "quantity",
  "neutral",
  "ungrounded-not-admitted",
  "ungrounded-nonexistent",
  "ambiguous-tree",
  "unknown-tree",
  "ungrounded-revoked",
  "ungrounded-edition",
  "ungrounded-superseded",
  "ungrounded-not-held",
  "ungrounded-misattributed",
  "ungrounded-open-range",
  "ungrounded-range",
  "ungrounded-residue",
  "deferred-ruling-index",
  "deferred-Q5",
  "deferred-quote",
  "neutral-bracket",
  "uncited",
] as const;

export type RuleCode = (typeof RULE_CODES)[number];

const ROW_PRECEDENCE: RuleCode[] = [
  "ungrounded-revoked",
  "ungrounded-misattributed",
  "ungrounded-nonexistent",
  "ambiguous-tree",
  "ungrounded-edition",
  "ungrounded-superseded",
  "ungrounded-not-held",
  "ungrounded-open-range",
  "ungrounded-range",
  "ungrounded-not-admitted",
  "ungrounded-residue",
  "unknown-tree",
  "deferred-ruling-index",
  "deferred-Q5",
  "deferred-quote",
  "grounded-pinpoint",
  "grounded",
];

const REVOKED = new Set([
  "SO 135", "SO 136", "SO 150", "SO 208", "SO 265", "SO 282", "SO 283",
  "SO 300(4)", "SO 408(3)", "APP B cl 15", "APP B cl 19",
]);

/** Parents whose repeated letters make every pinpoint under them ambiguous. */
const AMBIGUOUS_PARENTS = new Set(["SO 3(1)", "APP B cl 2(1)", "APP F cl 2"]);

export type PartStatus = "grounded" | "ungrounded" | "not_citation";
export type BracketClass = "grounded" | "partial" | "ungrounded" | "not_citation";
export type RowVerdict = "yes" | "partial" | "no";

export type GrammarAuthority = {
  citationLabel: string;
  sectionContent?: string | null;
};

export type GrammarMention = {
  where: "bracket" | "prose";
  ref: string;
  kind: string;
  status: PartStatus;
  code: RuleCode;
  cpk: string | null;
  start: number;
  end: number;
  /** Every sibling of a grounded pin range, in tree order. */
  spanMembers?: string[];
};

export type GrammarBracket = {
  text: string;
  class: BracketClass;
  code: "neutral-bracket" | null;
  start: number;
  end: number;
};

export type GrammarAssessment = {
  mentions: GrammarMention[];
  brackets: GrammarBracket[];
  verdict: RowVerdict;
  reasonCode: "served" | "rewritten" | "withheld_invalid_citations" | "served_no_authority";
  ruleCodes: { parts: RuleCode[]; brackets: Array<"neutral-bracket" | null>; row: RuleCode };
  groundedCpk: string[];
  /** Ungrounded prose spans, in original coordinates, for the rewrite step. */
  rewriteSpans: Array<{ start: number; end: number }>;
  /** Suffixes on admitted mentions that the route strips. */
  stripSpans: Array<{ start: number; end: number }>;
  /** Grounded pin-range members for the verification record. Not written into displayed text. */
  pinRangeReadback?: Array<{ start: number; end: number; text: string }>;
};

/** Loop iterations and character visits for one call. Omitted calls do not count. */
export type ScanSteps = { count: number };

export type GrammarOptions = {
  /** Test-only trees keyed by CPK. Omit to build from sectionContent. */
  provisionTree?: Record<string, string[]> | null;
  deferralTags?: string[];
  /**
   * Long embedded cross-references and the extra emitter labels.
   * Off unless the caller passes exactly true. No production caller does.
   */
  extendedCitationChecks?: boolean;
  /** Optional per-call step counter. Discarded with the call. */
  steps?: ScanSteps;
};

function tick(steps: ScanSteps | undefined, n = 1): void {
  if (steps && n > 0) steps.count += n;
}

type JoinerMemo = { text: string; to: number; from: number; at: number };

/** Per-call scan state. It is discarded when the call returns, so no input text is retained. */
type ScanState = {
  steps?: ScanSteps;
  extended: boolean;
  joiner: JoinerMemo | null;
  /** No ")" at or after this index. */
  xrefClear: number;
  /** No ")" at or after this index for a one-level group. */
  groupClear: number;
};

function scanState(steps: ScanSteps | undefined, extended: boolean): ScanState {
  return { steps, extended, joiner: null, xrefClear: Number.POSITIVE_INFINITY, groupClear: Number.POSITIVE_INFINITY };
}

type Norm = { text: string; starts: number[] };

const FORMAT = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x180e, 0xfeff, 0xad]);

function isSep(cp: number): boolean {
  return cp === 0x20 || cp === 0xa0 || cp === 0x1680 || cp === 0x2028 || cp === 0x2029 || cp === 0x202f
    || cp === 0x205f || cp === 0x3000 || (cp >= 0x2000 && cp <= 0x200a);
}

/** JavaScript whitespace, the set `\s` matches, checked per code unit. */
function isJsWhitespace(code: number): boolean {
  return code === 0x09 || code === 0x0a || code === 0x0b || code === 0x0c || code === 0x0d
    || isSep(code) || code === 0xfeff;
}

function isSlash(cp: number): boolean {
  return cp === 0x2f || cp === 0x2044 || cp === 0xff0f;
}

function isDash(cp: number): boolean {
  return cp === 0x2d || cp === 0x2010 || cp === 0x2011 || cp === 0x2012
    || cp === 0x2013 || cp === 0x2014 || cp === 0x2212;
}

function isApos(cp: number): boolean {
  return cp === 0x27 || cp === 0x2019 || cp === 0x2bc;
}

function classOf(ch: string): "digit" | "upper" | "letter" | "other" {
  if (/[0-9]/.test(ch)) return "digit";
  if (/[A-Z]/.test(ch)) return "upper";
  if (/\p{L}/u.test(ch)) return "letter";
  return "other";
}

export function normalizeGrammarText(input: string): Norm {
  return normalizeGrammarTextStable(input);
}

function normalizeGrammarTextStable(input: string, steps?: ScanSteps): Norm {
  const out: string[] = [];
  const starts: number[] = [];
  let orig = 0;
  const chars = [...input];
  const cps = chars.map((ch) => ch.codePointAt(0) ?? 0);
  // Index of the next code point that is neither a separator nor a format mark. One backward pass.
  const nextSig = new Int32Array(chars.length + 1);
  nextSig[chars.length] = -1;
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    tick(steps);
    nextSig[i] = (!FORMAT.has(cps[i]) && !isSep(cps[i])) ? i : nextSig[i + 1];
  }
  for (let i = 0; i < chars.length; i += 1) {
    tick(steps);
    const ch = chars[i];
    const cp = cps[i];
    const start = orig;
    orig += ch.length;
    if (isSep(cp)) {
      const prev = out[out.length - 1] ?? "";
      const nextAt = nextSig[i + 1];
      const nextCp = nextAt < 0 ? 0 : cps[nextAt];
      if (isSlash(nextCp) || isSlash(prev.codePointAt(0) ?? 0)) continue;
      if (prev !== " ") {
        out.push(" ");
        starts.push(start);
      }
      continue;
    }
    if (FORMAT.has(cp)) {
      const prev = out[out.length - 1] ?? "";
      const nextAt = nextSig[i + 1];
      const nextCh = nextAt < 0 ? "" : chars[nextAt];
      const prevClass = prev ? classOf(prev) : "other";
      const nextClass = nextCh ? classOf(nextCh) : "other";
      const bothLetters = (prevClass === "letter" || prevClass === "upper") && (nextClass === "letter" || nextClass === "upper");
      const bothDigits = prevClass === "digit" && nextClass === "digit";
      const digitUpper = prevClass === "digit" && nextClass === "upper";
      const letterDigit = ((prevClass === "letter" || prevClass === "upper") && nextClass === "digit")
        || (prevClass === "digit" && (nextClass === "letter" || nextClass === "upper"));
      if (bothLetters || bothDigits || digitUpper) continue;
      if (letterDigit && prev !== " ") {
        out.push(" ");
        starts.push(start);
      }
      continue;
    }
    let emitted = ch;
    if (isSlash(cp)) emitted = "/";
    else if (isDash(cp)) {
      if (out[out.length - 1] === "-") continue;
      emitted = "-";
    }
    else if (isApos(cp)) emitted = "'";
    if (emitted === "/" && out[out.length - 1] === " ") {
      out.pop();
      starts.pop();
    }
    out.push(emitted);
    starts.push(start);
  }
  if (out[0] === " ") { out.shift(); starts.shift(); }
  if (out[out.length - 1] === " ") { out.pop(); starts.pop(); }
  starts.push(input.length);
  return { text: out.join(""), starts };
}

function origSpan(norm: Norm, start: number, end: number): { start: number; end: number } {
  return { start: norm.starts[start] ?? 0, end: norm.starts[end] ?? norm.starts[norm.starts.length - 1] ?? 0 };
}

const ONES: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
  eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30, fortieth: 40, fiftieth: 50, sixtieth: 60,
  seventieth: 70, eightieth: 80, ninetieth: 90, hundredth: 100,
};

function readCardinal(text: string, index: number): { value: number; end: number } | null {
  const slice = text.slice(index);
  const hundred = /^(?:(?:a|one)\s+hundred)(?:\s+and)?/i.exec(slice);
  let value = 0;
  let end = index;
  let rest = slice;
  let body = index;
  if (hundred) {
    value = 100;
    end = index + hundred[0].length;
    const gap = /^\s+/.exec(text.slice(end));
    body = end + (gap?.[0].length ?? 0);
    rest = text.slice(body);
  }
  const teen = /^(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/i.exec(rest);
  if (teen && (value === 0 || hundred)) {
    return { value: value + TEENS[teen[1].toLowerCase()], end: body + teen[0].length };
  }
  const ten = /^(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[-\s](one|two|three|four|five|six|seven|eight|nine))?\b/i.exec(rest);
  if (ten) {
    return { value: value + TENS[ten[1].toLowerCase()] + (ten[2] ? ONES[ten[2].toLowerCase()] : 0), end: body + ten[0].length };
  }
  const one = /^(one|two|three|four|five|six|seven|eight|nine)\b/i.exec(rest);
  if (one && (value > 0 || !hundred)) {
    if (value === 0) return { value: ONES[one[1].toLowerCase()], end: index + one[0].length };
    return { value: value + ONES[one[1].toLowerCase()], end: body + one[0].length };
  }
  if (hundred && value === 100 && !ten && !one) return { value: 100, end };
  return null;
}

function readOrdinal(text: string, index: number): { value: number; end: number } | null {
  const digit = /^(\d+)(?:st|nd|rd|th)\b/i.exec(text.slice(index));
  if (digit) return { value: Number(digit[1]), end: index + digit[0].length };
  const word = /^(ninety|eighty|seventy|sixty|fifty|forty|thirty|twenty)[-\s](first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\b/i.exec(text.slice(index));
  if (word) return { value: TENS[word[1].toLowerCase()] + ONES[word[2].toLowerCase().replace(/th$/, "")], end: index + word[0].length };
  // Ordinal words are a fixed list. A longer letter run is not one of them, so the scan stops at that length.
  const limit = Math.min(text.length, index + 13);
  let end = index;
  while (end < limit) {
    const code = text.charCodeAt(end);
    if (!((code >= 65 && code <= 90) || (code >= 97 && code <= 122))) break;
    end += 1;
  }
  if (end === index) return null;
  if (end < text.length) {
    const code = text.charCodeAt(end);
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 95) return null;
  }
  const key = text.slice(index, end).toLowerCase();
  if (ORDINALS[key] === undefined) return null;
  return { value: ORDINALS[key], end };
}

type Item = {
  kind: string;
  ref: string;
  cpk: string | null;
  pins: string;
  number: number | null;
  slash: boolean;
  range: boolean;
  pinRange: boolean;
  rangeEnd: string | null;
  spanMembers: string[];
  rangeFault: "multi" | "continuation" | null;
  continuedPin: boolean;
  /** FC-1 rule 3: the letter and roman readings of an ambiguous continuation, resolved when graded. */
  cpkReadings: string[] | null;
  open: boolean;
  year: number | null;
  yearBound: boolean;
  suffixStart: number | null;
  textStart: number;
  textEnd: number;
  quantity: boolean;
  residue: boolean;
  editorial: boolean;
  title: boolean;
  superseded: boolean;
  /** A named authority Open Order does not hold (see NOT_HELD_AUTHORITIES). */
  notHeld: boolean;
  revokedHint: boolean;
};

const UNIT = /^(?:(?:members?|mps?|people|persons?|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|calendar\s+days?|working\s+days?|sitting\s+days?|weeks?|months?|years?|per\s+cent|percent|votes?|times?)\b|%)/i;
const GATED = /^(?:bills?|questions?|motions?|amendments?|readings?|speakers?|part(?:y|ies))\b/i;
const COUNT_NOUN = /^(?:members?|mps?|people|persons?|bills?|questions?|motions?|amendments?|readings?|speakers?|part(?:y|ies)|seats?|ministers?|committees?|petitions?|electorates?)\b/i;
const CLOCK = /^(?:am|pm|a\.m\.|p\.m\.|o'clock)\b/i;
// FA-N3 (the fraction rule, as limited): N/M followed by "majority", "of" or a unit word is a fraction quantity, not a
// bare ruling. A ruling cue ("SR", "ruling", "Speakers' ruling") reads through the ruling prefix instead.
const FRACTION_WORDS = String.raw`(?:majority|of|members?|mps?|people|persons?|seats?|ministers?|part(?:y|ies)|electorates?|seconds?|minutes?|hours?|days?|(?:sitting|working|calendar)\s+days?|weeks?|months?|years?)\b`;
const FRACTION_TAIL = new RegExp(String.raw`^\s*\d+\s*\/\s*\d+\s+${FRACTION_WORDS}`, "i");
const FRACTION_REST = new RegExp(String.raw`^\s*\/\s*\d+\s+${FRACTION_WORDS}`, "i");

function readBracketCount(text: string, index: number): Item | null {
  if (!boundary(text, index)) return null;
  const number = readNumberToken(text, index);
  if (!number || number.suffix) return null;
  const rest = wordAfter(text, number.end);
  const noun = COUNT_NOUN.exec(rest);
  if (!noun) return null;
  const afterNoun = rest.slice(noun[0].length);
  if (/^['’ʼ]/u.test(afterNoun)) return null;
  const end = number.end + (text.slice(number.end).length - rest.length) + noun[0].length;
  return makeItem({ kind: "quantity", ref: "QTY", quantity: true, textStart: index, textEnd: end });
}

function wordAfter(text: string, index: number): string {
  return text.slice(index).replace(/^\s+/, "");
}

function isQuantityTail(text: string, index: number, singularComma: boolean, joiner: string): boolean {
  const rest = wordAfter(text, index);
  if (/^(?:am|pm|a\.m\.|p\.m\.|o'clock|noon)\b/i.test(rest)) {
    const hour = /(\d+)\s*$/.exec(text.slice(0, index));
    if (hour && Number(hour[1]) >= 1 && Number(hour[1]) <= 12) return true;
  }
  const orMore = /^(?:or more|or fewer|or less)\s+/i.exec(rest);
  if (orMore) {
    const after = rest.slice(orMore[0].length);
    if (UNIT.test(after) || GATED.test(after)) return true;
  }
  if (UNIT.test(rest)) {
    const unit = UNIT.exec(rest);
    const after = rest.slice(unit?.[0].length ?? 0);
    if (after.startsWith("-")) return false;
    if (/^'/i.test(after) && /^(?:members?|mps?|people|persons?)\b/i.test(unit?.[0] ?? "")) return false;
    return true;
  }
  if (/^(?:speakers?|part(?:y|ies))\b/i.test(rest) && singularComma && /,/.test(joiner)) return true;
  return false;
}

function boundary(text: string, index: number): boolean {
  if (index <= 0) return true;
  return !/[A-Za-z0-9]/.test(text[index - 1] ?? "");
}

/** Depth comes from position. A numbered group is outermost, the group after it is a letter, and the group after a letter is a roman. Spelling never decides. */
function groupIsNumber(group: string): boolean {
  return /^\(\d/.test(group);
}

function pathDepths(groups: string[]): number[] {
  const depths: number[] = [];
  for (const group of groups) {
    const previous = depths[depths.length - 1];
    if (groupIsNumber(group)) depths.push(0);
    else if (previous === undefined) depths.push(1);
    else if (previous === 0) depths.push(1);
    else depths.push(2);
  }
  return depths;
}

/** The first group of a continuation. A number steps up to the numbered depth. A longer tail starts at letter depth. A single group continues the previous group, so "(c) and (e)" stays under (1). */
function continuationDepth(previous: string[], pins: string): number {
  const next = [...pins.matchAll(/\([^()]*\)/g)].map((match) => match[0]);
  const first = next[0];
  if (!first) return 2;
  if (groupIsNumber(first)) return 0;
  if (next.length > 1) return 1;
  const depths = pathDepths(previous);
  return depths[depths.length - 1] ?? 1;
}

/** "(1)(a)(i) and (7)(a)(iii)" is SO n(7)(a)(iii). "(1)(c) and (e)" is SO n(1)(e), even though "c" spells a roman. */
function continuationCpk(prevCpk: string, pins: string): string {
  const groups = [...prevCpk.matchAll(/\([^()]*\)/g)].map((match) => match[0]);
  const suffix = groups.join("");
  const rooted = suffix.length > 0 && prevCpk.endsWith(suffix);
  const kept = rooted ? [...groups] : [];
  if (pins && kept.length > 0) {
    const depth = continuationDepth(kept, pins);
    const depths = pathDepths(kept);
    while (kept.length > 0 && (depths[kept.length - 1] ?? 0) > depth) {
      kept.pop();
    }
    if (kept.length > 0) kept.pop();
  }
  const base = rooted ? prevCpk.slice(0, prevCpk.length - suffix.length) : prevCpk;
  return `${base}${kept.join("")}${pins}`;
}

/**
 * FC-1 rule 3. A single ambiguous group (i) (v) (x) (l) (c) (d) (m) after a path that ends
 * in a letter or a roman has two readings. Letter: replace the deepest letter. Roman: replace the
 * deepest roman, or append after a letter. The tree picks one when graded. Null leaves the PR #43 reading.
 */
function ambiguousReadings(prevCpk: string, pins: string): string[] | null {
  if (!/^\([ivxlcdm]\)$/i.test(pins)) return null;
  const groups = [...prevCpk.matchAll(/\([^()]*\)/g)].map((match) => match[0]);
  const suffix = groups.join("");
  if (!suffix || !prevCpk.endsWith(suffix)) return null;
  const depths = pathDepths(groups);
  const last = depths[depths.length - 1];
  if (last !== 1 && last !== 2) return null;
  const base = prevCpk.slice(0, prevCpk.length - suffix.length);
  const letterAt = depths.lastIndexOf(1);
  const romanAt = depths.lastIndexOf(2);
  const letter = `${base}${groups.slice(0, letterAt).join("")}${pins}`;
  const roman = `${base}${groups.slice(0, romanAt >= 0 ? romanAt : groups.length).join("")}${pins}`;
  return [letter, roman];
}

function continuationItem(kind: string, prevCpk: string, pins: string, textStart: number, textEnd: number): Item {
  const cpk = continuationCpk(prevCpk, pins);
  return makeItem({ kind, ref: cpk, cpk, pins, continuedPin: true, cpkReadings: ambiguousReadings(prevCpk, pins), textStart, textEnd });
}

function readPins(text: string, index: number): { pins: string; end: number } {
  let pins = "";
  let end = index;
  for (;;) {
    const pin = /^\s*(\((?:\d+[A-Z]*|[a-z]{1,2}|[ivxlcdm]+)\))/i.exec(text.slice(end));
    if (!pin) break;
    const inner = pin[1];
    const year = /^\((\d{4})\)$/.exec(inner);
    if (year && Number(year[1]) >= 1800 && Number(year[1]) <= 2099) break;
    pins += inner;
    end += pin[0].length;
  }
  return { pins, end };
}

function isValidPinGroup(body: string): boolean {
  return /^\((?:\d+[A-Z]*|[a-z]{1,2}|[ivxlcdm]+)\)$/i.test(body)
    && !/^\((?:1[8-9]\d{2}|20\d{2})\)$/.test(body);
}

/** Nested citations, cross-reference suffixes and back-references are not pin residue. */
function isStructuredGroup(body: string): boolean {
  if (!body.startsWith("(") || !body.endsWith(")")) return false;
  const inner = body.slice(1, -1).trim();
  if (/^(?:ibid\.?|op\.?\s*cit\.?|idem|supra|infra|see above|see below|see note|above|note)$/i.test(inner)) return true;
  if (/^referred to in\b/i.test(inner)) return true;
  const rest = inner.replace(/^(?:cf\.?|see also|see|also)\s+/i, "");
  return /^(?:standing\s+orders?|s\.?\s*o\.?s?|so\b|appendix\b|speakers?'?\s+rulings?|s\.?\s*r\.?|sr\b|\d+\s*\/\s*\d+)/i.test(rest);
}

function isUnreadablePinGroup(body: string): boolean {
  if (/^\((?:1[8-9]\d{2}|20\d{2})\s+(?:edition|edn|revision)\)$/i.test(body)) return false;
  if (body.startsWith("(") && (isValidPinGroup(body) || /^\((?:1[8-9]\d{2}|20\d{2})\)$/.test(body) || isStructuredGroup(body))) return false;
  return body.length > 2;
}

/**
 * A non-pin group attached to the label, plus every group after it.
 * A space before the first group is an aside, not residue. The span starts at the bracket.
 */
function unreadablePinTail(text: string, index: number): { start: number; end: number } {
  let end = index;
  let started = false;
  for (;;) {
    const slice = text.slice(end);
    const group = started
      ? /^\s*([(\uFF08][^)\uFF09]*[)\uFF09])/.exec(slice)
      : /^([(\uFF08][^)\uFF09]*[)\uFF09])/.exec(slice);
    if (!group) break;
    if (!started) {
      if (!isUnreadablePinGroup(group[1])) break;
      started = true;
    }
    end += group[0].length;
  }
  return { start: index, end };
}

function pinResidue(text: string, start: number, end: number): Item {
  return makeItem({
    kind: "residue",
    ref: text.slice(start, end).trim().slice(0, 40) || "pin",
    residue: true,
    textStart: start,
    textEnd: end,
  });
}

function readYear(text: string, index: number): { year: number; end: number; forceBound?: boolean } | null {
  const dated = readAsAtDate(text, index);
  if (dated) return dated;
  const year = /^\s*\((1[8-9]\d{2}|20\d{2})\)/.exec(text.slice(index));
  if (!year) return null;
  return { year: Number(year[1]), end: index + year[0].length };
}

/** Only the written in-force date: optional lead, day 2 or 02, October/Oct/Oct., 2026. Any other date is not this form. */
function readAsAtDate(text: string, index: number): { year: number; end: number; forceBound?: boolean } | null {
  const match = /^\s*\(\s*(?:(?:as\s+at|as\s+of|effective)\s+)?(?:02|2)(?!\d)\s+(?:October|Oct\.?)(?![A-Za-z])\s+2026\s*\)/i.exec(text.slice(index));
  if (!match) return null;
  return { year: 2026, end: index + match[0].length, forceBound: false };
}

/** A numeric date is one residue token. Its digits are never a ruling, pin, year, or quantity. */
function readNumericDate(text: string, index: number): { end: number } | null {
  const match = /^\s*(?:\(\s*)?(?:(?:as\s+at|as\s+of|effective)\s+)?(?:\d{4}-\d{2}-\d{2}|\d{1,2}\s*([\/.\-])\s*\d{1,2}\s*\1\s*(?:\d{4}|\d{2}))\s*\)?/.exec(text.slice(index));
  if (!match) return null;
  return { end: index + match[0].length };
}

function dateResidue(text: string, start: number, end: number): Item {
  return makeItem({
    kind: "residue",
    ref: text.slice(start, end).trim().slice(0, 40) || "date",
    residue: true,
    textStart: start,
    textEnd: end,
  });
}

function editionIsBound(edition: { year: number; forceBound?: boolean }, currentYear: number): boolean {
  return edition.forceBound === true || edition.year !== currentYear;
}

function readNumberToken(text: string, index: number): { value: number; raw: string; end: number; suffix: string } | null {
  const spelled = readCardinal(text, index);
  if (spelled && boundary(text, index)) return { value: spelled.value, raw: String(spelled.value), end: spelled.end, suffix: "" };
  const paren = /^\((\d+)\)/.exec(text.slice(index));
  if (paren) return { value: Number(paren[1]), raw: paren[1], end: index + paren[0].length, suffix: "" };
  const num = /^(\d+)([A-Z]{1,4}|[a-z]{1,4})?/.exec(text.slice(index));
  if (!num) return null;
  return { value: Number(num[1]), raw: num[1] + (num[2] ?? ""), end: index + num[0].length, suffix: num[2] ?? "" };
}

type Prefix = { end: number; plural: boolean; singular: boolean; family: "so" | "sr" };

function readPrefix(text: string, index: number): Prefix | null {
  if (!boundary(text, index)) return null;
  const slice = text.slice(index);
  const patterns: Array<{ re: RegExp; plural: boolean; singular: boolean; family: "so" | "sr" }> = [
    { re: /^standing\s+order\s+nos\./i, plural: true, singular: false, family: "so" },
    { re: /^standing\s+orders(?:\s+nos\.)?/i, plural: true, singular: false, family: "so" },
    { re: /^standing\s+order\s+\(so\)/i, plural: false, singular: true, family: "so" },
    { re: /^standing(?:\s+|-|)order(?:\(s\))?/i, plural: false, singular: true, family: "so" },
    { re: /^s\.?\s*o\.?\s*s\b/i, plural: true, singular: false, family: "so" },
    { re: /^sos\b/i, plural: true, singular: false, family: "so" },
    { re: /^s\.\s*o\./i, plural: false, singular: true, family: "so" },
    { re: /^s\.o\./i, plural: false, singular: true, family: "so" },
    { re: /^so(?![a-z])/i, plural: false, singular: true, family: "so" },
    { re: /^(?:speakers?|speaker)'?s?\s+rulings?\b/i, plural: false, singular: true, family: "sr" },
    { re: /^rulings?\b/i, plural: false, singular: true, family: "sr" },
    { re: /^s\.r\./i, plural: false, singular: true, family: "sr" },
    { re: /^sr(?![a-z])/i, plural: false, singular: true, family: "sr" },
  ];
  for (const pattern of patterns) {
    const match = pattern.re.exec(slice);
    if (!match) continue;
    if (pattern.family === "so" && /^so/i.test(match[0]) && /s$/i.test(match[0]) && pattern.plural === false) continue;
    return { end: index + match[0].length, plural: pattern.plural, singular: pattern.singular, family: pattern.family };
  }
  return null;
}

function skipNumberWord(text: string, index: number): number {
  const no = /^\s*(?:no\.|number\b|no\b)/i.exec(text.slice(index));
  return no ? index + no[0].length : index;
}

type Raw = Item & { where: "bracket" | "prose" };

function makeItem(partial: Partial<Item> & Pick<Item, "kind" | "ref" | "textStart" | "textEnd">): Item {
  return {
    cpk: null,
    pins: "",
    number: null,
    slash: false,
    range: false,
    pinRange: false,
    rangeEnd: null,
    spanMembers: [],
    rangeFault: null,
    continuedPin: false,
    cpkReadings: null,
    open: false,
    year: null,
    yearBound: false,
    suffixStart: null,
    quantity: false,
    residue: false,
    editorial: false,
    title: false,
    superseded: false,
    notHeld: false,
    revokedHint: false,
    ...partial,
  };
}

function soCpk(raw: string, pins: string): string {
  return `SO ${raw}${pins}`;
}

function readSoNumber(text: string, index: number, allowParen: boolean): { raw: string; value: number | null; pins: string; end: number; residueStart: number | null } | null {
  const spaced = /^\s*/.exec(text.slice(index));
  const at = index + (spaced?.[0].length ?? 0);
  const finish = (raw: string, value: number | null, pinEnd: number, pins: string) => {
    const tail = unreadablePinTail(text, pinEnd);
    return { raw, value, pins, end: tail.end, residueStart: tail.end > tail.start ? tail.start : null };
  };
  if (!allowParen && /^\(\d+\)/.test(text.slice(at)) && !/^\(\d{4}\)/.test(text.slice(at))) {
    const paren = /^\((\d+)\)/.exec(text.slice(at));
    if (!paren) return null;
    const pins = readPins(text, at + paren[0].length);
    return finish(paren[1], Number(paren[1]), pins.end, pins.pins);
  }
  // A parenthetical year is a qualifier, never an SO number, including after a semicolon.
  if (/^\((?:1[8-9]\d{2}|20\d{2})\)/.test(text.slice(at))) return null;
  const token = readNumberToken(text, at);
  if (!token) return null;
  const pins = readPins(text, token.end);
  return finish(`${token.raw}`, token.suffix ? null : token.value, pins.end, pins.pins);
}

function skipSpace(text: string, index: number): number {
  const spaced = /^\s*/.exec(text.slice(index));
  return index + (spaced?.[0].length ?? 0);
}

function isPlainGloss(chunk: string): boolean {
  const word = chunk.trim();
  if (!/^[A-Za-z][A-Za-z'’\-]*(?:\s+[A-Za-z][A-Za-z'’\-]*){0,3}$/.test(word)) return false;
  return !/\b(?:appendix|ruling|rulings|order|orders|clause|clauses|note|notes|speaker|speakers|above|infra|supra|ibid|ff)\b/i.test(word);
}

function skippedJoiner(text: string): boolean {
  return /^(?:see(?:\s+also)?|cf\.?|with)$/i.test(text.trim());
}

function rememberJoiner(state: ScanState, text: string, from: number, to: number, at: number): void {
  state.joiner = { text, to, from, at };
}

function nextJoinerFrom(text: string, from: number, to: number, state: ScanState): number {
  const memo = state.joiner;
  if (memo && text === memo.text && to === memo.to && from >= memo.from && from <= memo.at) return memo.at;
  let index = from;
  while (index < to) {
    tick(state.steps);
    if (isJsWhitespace(text.charCodeAt(index))) {
      let end = index + 1;
      while (end < to && isJsWhitespace(text.charCodeAt(end))) {
        tick(state.steps);
        end += 1;
      }
      const join = joinerAt(text, index);
      if (!join) {
        index = end;
        continue;
      }
      if (!skippedJoiner(join.text)) {
        rememberJoiner(state, text, from, to, index);
        return index;
      }
      // A skipped joiner (see, cf., with) advances past the whole joiner.
      index = Math.min(to, Math.max(join.end, end));
      continue;
    }
    const join = joinerAt(text, index);
    if (join && !skippedJoiner(join.text)) {
      rememberJoiner(state, text, from, to, index);
      return index;
    }
    index = join ? Math.min(to, join.end) : index + 1;
  }
  rememberJoiner(state, text, from, to, to);
  return to;
}

function joinerAt(text: string, index: number): { end: number; text: string } | null {
  const match = /^\s*(?:,(?:\s+(?:and|or))?|;|:|&|\+|see also\b|see\b|cf\.|cf\b|and\b|or\b|with\b)/i.exec(text.slice(index));
  if (!match) return null;
  if (/^with$/i.test(match[1] ?? match[0].trim()) && !/^\s+(?:so\b|s\.o\.|standing|appendix|sr\b|ruling)/i.test(text.slice(index + match[0].length))) {
    return null;
  }
  return { end: index + match[0].length, text: match[0] };
}

function readEditionPhrase(text: string, index: number): { year: number; end: number } | null {
  const wrapped = /^\s*\((1[8-9]\d{2}|20\d{2})\s+(?:edition|edn|revision)\)/i.exec(text.slice(index));
  if (wrapped) return { year: Number(wrapped[1]), end: index + wrapped[0].length };
  const comma = /^\s*,\s*(1[8-9]\d{2}|20\d{2})\s+(?:edition|edn|revision)\b/i.exec(text.slice(index));
  if (comma) return { year: Number(comma[1]), end: index + comma[0].length };
  return null;
}

function readSameLabelPinRange(text: string, index: number, soNumber: string): { pin: string; end: number; extra: number } | null {
  const match = new RegExp(String.raw`^\s*(?:-|to|through)\s*(?:standing\s+orders?|s\.?\s*o\.?|so)\s*${soNumber}(\((?:\d+[A-Z]*|[a-z]{1,2}|[ivxlcdm]+)\))`, "i").exec(text.slice(index));
  if (!match) return null;
  return { pin: match[1], end: index + match[0].length, extra: 0 };
}

function readPinRange(text: string, index: number): { pin: string; end: number; extra: number } | null {
  const match = /^\s*(?:-|to|through)\s*(\((?:\d+[A-Za-z]*|[a-z]{1,2}|[ivxlcdm]+)\))/i.exec(text.slice(index));
  if (!match) return null;
  if (/^\((?:1[8-9]\d{2}|20\d{2})\)$/.test(match[1])) return null;
  let end = index + match[0].length;
  let extra = 0;
  for (;;) {
    const more = /^\([^)]+\)/.exec(text.slice(end));
    if (!more) break;
    extra += 1;
    end += more[0].length;
  }
  return { pin: match[1], end, extra };
}

function readDanglingPinRange(text: string, index: number): { end: number } | null {
  if (/^\s*(?:-|to|through)\s*\(/i.test(text.slice(index))) return null;
  const match = /^\s*(?:-|to\b|through\b)/i.exec(text.slice(index));
  if (!match) return null;
  return { end: index + match[0].length };
}

function pinToken(key: string): string {
  return (/\(([^()]*)\)$/.exec(key)?.[1] ?? "").toLowerCase();
}

function siblingTokens(nodes: Set<string>, parent: string): string[] {
  const prefix = `${parent}(`;
  const tokens: string[] = [];
  for (const key of nodes) {
    if (!key.startsWith(prefix) || !key.endsWith(")")) continue;
    const inner = key.slice(prefix.length, -1);
    if (inner.includes("(")) continue;
    tokens.push(inner.toLowerCase());
  }
  return tokens;
}

function romanSeries(tokens: string[]): boolean {
  // A roman series starts at (i) and every sibling is a roman numeral.
  // The numerals need not be consecutive: (i), (ii), (iv) is roman, and the missing (iii) is a gap.
  if (tokens.length === 0 || tokens[0] !== "i") return false;
  return tokens.every((token) => romanValue(token) !== null);
}

/** An edition, or every following parenthetical, after a range endpoint. The span starts at the bracket. */
function applyRangeTail(text: string, item: Item, cursor: number, currentYear: number): { end: number; residue: Item | null } {
  const edition = readYear(text, cursor) ?? readEditionPhrase(text, cursor);
  if (edition) {
    item.year = edition.year;
    item.yearBound = editionIsBound(edition, currentYear);
    item.textEnd = edition.end;
    return { end: edition.end, residue: null };
  }
  let end = cursor;
  let residueStart = -1;
  for (;;) {
    const group = /^(\s*)([(\uFF08][^)\uFF09]*[)\uFF09])/.exec(text.slice(end));
    if (!group) break;
    if (residueStart < 0) residueStart = end + group[1].length;
    end += group[0].length;
  }
  if (residueStart < 0) return { end: cursor, residue: null };
  return { end, residue: pinResidue(text, residueStart, end) };
}

const RANGE_DASH = "--|[‐‑‒–—−-]";

function skipJsWs(text: string, index: number, limit: number, steps?: ScanSteps): number {
  let cursor = index;
  while (cursor < limit && isJsWhitespace(text.charCodeAt(cursor))) {
    tick(steps);
    cursor += 1;
  }
  return cursor;
}

function wordAtFolded(text: string, index: number, word: string): boolean {
  if (index + word.length > text.length) return false;
  for (let i = 0; i < word.length; i += 1) {
    const code = text.charCodeAt(index + i);
    const folded = code >= 65 && code <= 90 ? code + 32 : code;
    if (folded !== word.charCodeAt(i)) return false;
  }
  const after = text.charCodeAt(index + word.length);
  return !((after >= 65 && after <= 90) || (after >= 97 && after <= 122));
}

/** `\s*(?:-|to|through)\s*` then either "(" or `so\s*\d+`. No copy of the tail. */
function rangeCueAfter(text: string, index: number, kind: "paren" | "so", steps?: ScanSteps): boolean {
  const cue = skipJsWs(text, index, text.length, steps);
  let after = cue;
  if (text[cue] === "-") after = cue + 1;
  else if (wordAtFolded(text, cue, "to")) after = cue + 2;
  else if (wordAtFolded(text, cue, "through")) after = cue + 7;
  else return false;
  const rest = skipJsWs(text, after, text.length, steps);
  if (kind === "paren") return text[rest] === "(";
  if (!wordAtFolded(text, rest, "so")) return false;
  const digit = skipJsWs(text, rest + 2, text.length, steps);
  const code = text.charCodeAt(digit);
  return code >= 48 && code <= 57;
}

function hasParenRangeOpen(text: string, steps?: ScanSteps): boolean {
  let from = 0;
  while (from < text.length) {
    let open = from;
    while (open < text.length && text[open] !== "(") {
      tick(steps);
      open += 1;
    }
    if (open >= text.length) return false;
    tick(steps);
    let close = open + 1;
    while (close < text.length && text[close] !== ")") {
      tick(steps);
      close += 1;
    }
    if (close >= text.length) return false;
    tick(steps);
    if (close > open + 1 && rangeCueAfter(text, close + 1, "paren", steps)) return true;
    from = close + 1;
  }
  return false;
}

/** Any pin or section range, including a letter range and a unicode dash. */
export function isNumberRangeBracket(text: string, steps?: ScanSteps): boolean {
  const flat = text.replace(new RegExp(RANGE_DASH, "g"), "-").replace(/\s+/g, " ");
  if (hasParenRangeOpen(flat, steps)) return true;
  if (hasSoPinRange(flat, steps)) return true;
  return /\d+[A-Za-z]*(?:\s*\/\s*\d+)?\s*(?:-|to|through)\s*\d+/i.test(flat);
}

function hasSoPinRange(text: string, steps?: ScanSteps): boolean {
  const lead = /\bso\s*\d+[a-z]*/gi;
  let match: RegExpExecArray | null;
  let covered = 0;
  while ((match = lead.exec(text))) {
    tick(steps, Math.max(0, match.index + match[0].length - covered));
    const open = match.index + match[0].length;
    covered = open;
    if (text[open] !== "(") continue;
    let close = open + 1;
    while (close < text.length && text[close] !== ")") {
      tick(steps);
      close += 1;
    }
    if (close >= text.length) return false;
    tick(steps);
    if (close > open + 1 && rangeCueAfter(text, close + 1, "so", steps)) return true;
    // Continue after this parenthesis. A later opener that shares it has the same cue.
    lead.lastIndex = close + 1;
    covered = close + 1;
  }
  tick(steps, Math.max(0, text.length - covered));
  return false;
}

function rangeAt(text: string, index: number): { end: number } | null {
  const match = /^\s*(?:-|to|through)\b/i.exec(text.slice(index));
  if (!match) return null;
  if (match[0].trim() === "-" && /^\s*-?\d/.test(text.slice(index + match[0].length)) === false && !/^\s*\d/.test(text.slice(index + match[0].length))) return null;
  return { end: index + match[0].length };
}

function readXrefSuffix(text: string, index: number): { end: number; innerStart: number } | null {
  const match = /^\s*\(\s*referred to in\b/i.exec(text.slice(index));
  if (!match) return null;
  const close = text.slice(index).toLowerCase().indexOf("not retrieved)");
  if (close < 0) return null;
  return { end: index + close + "not retrieved)".length, innerStart: index + match[0].length };
}

function finishYear(text: string, item: Item): Item {
  const year = readYear(text, item.textEnd) ?? readEditionPhrase(text, item.textEnd);
  if (!year) return item;
  const current = item.kind === "speakers_ruling" ? 2023 : 2026;
  if (!editionIsBound(year, current)) {
    item.year = year.year;
    item.textEnd = year.end;
    return item;
  }
  item.year = year.year;
  item.yearBound = true;
  item.textEnd = year.end;
  return item;
}

/** List-year fix: the last item of a list that a year written straight after it can qualify. */
function listYearTarget(items: Item[]): boolean {
  const last = items[items.length - 1];
  return items.length > 1 && last.kind === "standing_order" && Boolean(last.cpk) && !last.residue && !last.quantity && !last.range && !last.open && !last.year;
}

/** List and count rule: a citation label of a list (a standing order or a ruling with a key), not a part of another kind. */
function isListLabel(item: Item): boolean {
  return (item.kind === "standing_order" || item.kind === "speakers_ruling") && Boolean(item.cpk) && !item.residue && !item.quantity;
}

/**
 * List and count rule: a year written after the last label of a list. A non-current year binds every label (list and count rule (2),
 * standing orders or rulings, one prefix or several). After a list that mixes standing orders
 * and rulings any year binds every label (list and count rule (1)), because the two have different current editions.
 * Labels are one list when only a joiner separates them.
 * The joiner is optional whitespace, an optional comma or semicolon, optional whitespace, an optional
 * and, or, or ampersand, and optional whitespace. One pass, the same strings as
 * `/^\s*[,;]?\s*(?:and|or|&)?\s*$/i`.
 */
export function isListJoiner(text: string): boolean {
  let index = 0;
  while (index < text.length && isJsWhitespace(text.charCodeAt(index))) index += 1;
  if (index < text.length && (text[index] === "," || text[index] === ";")) index += 1;
  while (index < text.length && isJsWhitespace(text.charCodeAt(index))) index += 1;
  if (index < text.length) {
    const folded = (code: number) => (code >= 65 && code <= 90 ? code + 32 : code);
    const word = (spell: string) => {
      for (let i = 0; i < spell.length; i += 1) {
        if (folded(text.charCodeAt(index + i)) !== spell.charCodeAt(i)) return false;
      }
      return true;
    };
    if (word("and")) index += 3;
    else if (word("or")) index += 2;
    else if (text[index] === "&") index += 1;
    else return false;
  }
  while (index < text.length && isJsWhitespace(text.charCodeAt(index))) index += 1;
  return index === text.length;
}

function bindListYear(text: string, items: Item[]): void {
  let start = 0;
  for (let i = 1; i <= items.length; i += 1) {
    // A joiner gap is a comma or semicolon, a word joiner (and, or, &), or both (", and", ", or").
    if (i < items.length && isListJoiner(text.slice(items[i - 1].textEnd, items[i].textStart))) continue;
    const run = items.slice(start, i).filter(isListLabel);
    const last = items[i - 1];
    const mixed = run.some((item) => item.kind === "standing_order") && run.some((item) => item.kind === "speakers_ruling");
    // N-1 (prefer partial resolution): a member that carries its own year keeps it; the others take the last label's year.
    if (run.length > 1 && isListLabel(last) && last.year !== null && (mixed || last.yearBound)) for (const member of run) if (member === last || member.year === null) member.yearBound = true;
    start = i;
  }
}

type ProvisionParse = { items: Item[]; end: number; plural: boolean; seq: ItemSeq | null };

class ItemSeq {
  private parts: Array<Item | ItemSeq> = [];
  count = 0;
  first: Item | null = null;
  last: Item | null = null;
  constructor(private steps?: ScanSteps) {}
  get length(): number { return this.count; }
  push(item: Item): void {
    this.parts.push(item);
    this.count += 1;
    tick(this.steps);
    if (!this.first) this.first = item;
    this.last = item;
  }
  pushAll(list: readonly Item[]): void {
    for (const item of list) this.push(item);
  }
  append(seq: ItemSeq): void {
    if (seq.count === 0) return;
    this.parts.push(seq);
    this.count += seq.count;
    tick(this.steps, seq.count);
    if (!this.first) this.first = seq.first;
    this.last = seq.last;
  }
  pop(): Item | undefined {
    while (this.parts.length > 0) {
      const tail = this.parts[this.parts.length - 1];
      if (tail instanceof ItemSeq) {
        const popped = tail.pop();
        if (!popped) {
          this.parts.pop();
          continue;
        }
        this.count -= 1;
        this.last = this.computeLast();
        if (this.count === 0) this.first = null;
        return popped;
      }
      this.parts.pop();
      this.count -= 1;
      this.last = this.computeLast();
      if (this.count === 0) this.first = null;
      return tail;
    }
    return undefined;
  }
  private computeLast(): Item | null {
    for (let index = this.parts.length - 1; index >= 0; index -= 1) {
      const part = this.parts[index];
      if (part instanceof ItemSeq) {
        if (part.last) return part.last;
        continue;
      }
      return part;
    }
    return null;
  }
  toArray(): Item[] {
    const out: Item[] = [];
    const stack: Array<Item | ItemSeq> = [];
    for (let index = this.parts.length - 1; index >= 0; index -= 1) stack.push(this.parts[index]);
    while (stack.length > 0) {
      const part = stack.pop();
      if (!part) continue;
      if (part instanceof ItemSeq) {
        for (let index = part.parts.length - 1; index >= 0; index -= 1) stack.push(part.parts[index]);
      } else out.push(part);
    }
    return out;
  }
}

type ProvisionFrame = {
  index: number;
  inBracket: boolean;
  singularComma: boolean;
  prefix: Prefix | null;
  items: ItemSeq;
  cursor: number;
  plural: boolean;
  started: boolean;
  applyChild: boolean;
  child: ProvisionParse | null;
  result: ProvisionParse | null;
};

function blankFrame(index: number, inBracket: boolean, singularComma: boolean, steps?: ScanSteps): ProvisionFrame {
  return {
    index, inBracket, singularComma, prefix: null, items: new ItemSeq(steps), cursor: index, plural: false,
    started: false, applyChild: false, child: null, result: null,
  };
}

function flatProvision(result: ProvisionParse | null): { items: Item[]; end: number; plural: boolean } | null {
  if (!result) return null;
  return { items: result.seq ? result.seq.toArray() : result.items, end: result.end, plural: result.plural };
}

function provisionResult(seq: ItemSeq | null, items: Item[], end: number, plural: boolean): ProvisionParse {
  return { seq, items, end, plural };
}

function finishProvision(text: string, frame: ProvisionFrame): void {
  const items = frame.items;
  const listYear = items.length > 1 && items.last !== null && items.last.year !== null;
  if (items.first && !items.first.yearBound && !listYear) finishYear(text, items.first);
  if (items.last) items.last.textEnd = Math.max(items.last.textEnd, frame.cursor);
  frame.result = provisionResult(items, [], frame.cursor, frame.plural);
}

function openProvision(text: string, frame: ProvisionFrame): boolean {
  const index = frame.index;
  const inBracket = frame.inBracket;
  const ordinal = readOrdinal(text, index);
  if (ordinal && /^\s+standing\s+order\b/i.test(text.slice(ordinal.end))) {
    const tail = /^\s+standing\s+order\b/i.exec(text.slice(ordinal.end));
    const end = ordinal.end + (tail?.[0].length ?? 0);
    frame.result = provisionResult(null, [makeItem({ kind: "standing_order", ref: `SO ${ordinal.value}`, cpk: `SO ${ordinal.value}`, number: ordinal.value, textStart: index, textEnd: end })], end, false);
    return true;
  }
  const prefix = readPrefix(text, index);
  if (!prefix) {
    const bare = readBare(text, index, inBracket);
    frame.result = bare ? provisionResult(null, bare.items, bare.end, bare.plural) : null;
    return true;
  }
  if (prefix.family === "sr") {
    const ruling = readRuling(text, index, prefix.end, inBracket);
    frame.result = ruling ? provisionResult(null, ruling.items, ruling.end, ruling.plural) : null;
    return true;
  }
  let cursor = skipNumberWord(text, prefix.end);
  const slash = readSlash(text, cursor);
  if (slash) {
    slash.textStart = index;
    frame.result = provisionResult(null, [finishYear(text, slash)], slash.textEnd, prefix.plural);
    return true;
  }
  const prefixedDate = readNumericDate(text, cursor);
  if (prefixedDate) {
    frame.result = provisionResult(null, [dateResidue(text, index, prefixedDate.end)], prefixedDate.end, false);
    return true;
  }
  const first = readSoNumber(text, cursor, true);
  if (!first) {
    if (inBracket) {
      frame.result = provisionResult(null, [makeItem({ kind: "unresolvable", ref: text.slice(index, prefix.end).trim(), residue: true, textStart: index, textEnd: prefix.end })], prefix.end, prefix.plural);
    } else {
      frame.result = null;
    }
    return true;
  }
  cursor = first.end;
  frame.items.push(makeItem({
    kind: "standing_order",
    ref: soCpk(first.raw, first.pins),
    cpk: soCpk(first.raw, first.pins),
    pins: first.pins,
    number: first.value,
    textStart: index,
    textEnd: first.residueStart ?? cursor,
  }));
  if (first.residueStart !== null) frame.items.push(pinResidue(text, first.residueStart, first.end));
  frame.cursor = cursor;
  frame.plural = prefix.plural;
  frame.prefix = prefix;
  frame.started = true;
  return false;
}

function provisionPass(text: string, frame: ProvisionFrame): "break" | "continue" | number {
  const index = frame.index;
  const inBracket = frame.inBracket;
  const prefix = frame.prefix as Prefix;
  let cursor = frame.cursor;
  const items = frame.items;
  let plural = frame.plural;
    const xref = readXrefSuffix(text, cursor);
    if (xref) {
      items.last!.suffixStart = cursor;
      items.last!.textEnd = xref.end;
      cursor = xref.end;
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    const numericDate = readNumericDate(text, cursor);
    if (numericDate && numericDate.end > cursor) {
      items.push(dateResidue(text, cursor, numericDate.end));
      cursor = numericDate.end;
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    const year = readYear(text, cursor) ?? readEditionPhrase(text, cursor);
    if (year && items.length === 1) {
      const item = items.first!;
      item.year = year.year;
      item.yearBound = editionIsBound(year, 2026);
      item.textEnd = year.end;
      cursor = year.end;
      if (item.yearBound) { frame.cursor = cursor; frame.plural = plural; return "break"; }
    } else if (year && listYearTarget(items.length > 1 ? [items.first!, items.last!] : [])) {
      // List-year fix: a current year straight after the last label of a list qualifies that label only.
      // List and count rule (a): a non-current year then binds every label of the list (bindListYear), so none is served.
      const item = items.last!;
      item.year = year.year;
      item.yearBound = editionIsBound(year, 2026);
      item.textEnd = year.end;
      cursor = year.end;
      if (item.yearBound) { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    const open = /^\s*(?:et\s+seq\.?|ff\.?|and\s+following)\b/i.exec(text.slice(cursor));
    if (open) {
      let end = cursor + open[0].length;
      if (text[end] === ".") end += 1;
      const start = items.first!?.textStart ?? cursor + (open[0].length - open[0].trimStart().length);
      items.push(makeItem({ kind: "open_range", ref: "OPEN", open: true, textStart: start, textEnd: end }));
      cursor = end;
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    const continued = items.last!;
    const soNumber = /SO\s+(\d+)/i.exec(continued?.cpk ?? "")?.[1] ?? "";
    const pinRange = continued?.pins
      ? (readPinRange(text, cursor) ?? (soNumber ? readSameLabelPinRange(text, cursor, soNumber) : null))
      : null;
    if (pinRange && continued?.cpk) {
      const parent = continued.cpk.replace(/\([^()]*\)$/, "");
      continued.pinRange = true;
      continued.rangeEnd = `${parent}${pinRange.pin}`;
      continued.textEnd = pinRange.end;
      continued.ref = `${continued.cpk}..${pinRange.pin}`;
      if (continued.continuedPin) continued.rangeFault = "continuation";
      else if (pinRange.extra > 0) continued.rangeFault = "multi";
      const tail = applyRangeTail(text, continued, pinRange.end, 2026);
      cursor = tail.end;
      if (tail.residue) items.push(tail.residue);
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    const dangling = continued?.pins ? readDanglingPinRange(text, cursor) : null;
    if (dangling && continued) {
      let end = dangling.end;
      // "SO 55(2) to SO 57" is one open range. The SO-prefixed end is not its own part.
      const soTail = readPrefix(text, skipSpace(text, end));
      if (soTail?.family === "so") {
        const num = readSoNumber(text, soTail.end, true);
        if (num) end = num.end;
      }
      continued.open = true;
      continued.textEnd = end;
      cursor = end;
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    // [SO 55(2)-(2019)] is a year where the end pin should be. The start pin is not credited.
    const yearDash = /^\s*(?:-|to|through)\s*\(((?:1[8-9]\d{2}|20\d{2}))\)/i.exec(text.slice(cursor));
    if (yearDash && continued?.pins) {
      continued.open = true;
      continued.textEnd = cursor + yearDash[0].length;
      cursor = continued.textEnd;
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    const range = rangeAt(text, cursor);
    if (range && items.last!.number !== null) {
      const next = readSoNumber(text, range.end, false);
      if (next && next.value !== null && isQuantityTail(text, next.end, false, "")) {
        const start = skipSpace(text, range.end);
        items.push(makeItem({ kind: "quantity", ref: "QTY", quantity: true, textStart: start, textEnd: endOfQuantity(text, next.end) }));
        cursor = endOfQuantity(text, next.end);
        { frame.cursor = cursor; frame.plural = plural; return "break"; }
      }
      if (next && next.value !== null && items.last!.number !== null) {
        const from = items.last!.number as number;
        const to = next.value;
        items.pop();
        if (to < from || to - from > 100) {
          items.push(makeItem({ kind: "standing_order", ref: `SO ${from}..${to}`, range: true, number: from, textStart: index, textEnd: next.end }));
        } else if (to - from <= 2) {
          for (let n = from; n <= to; n += 1) {
            items.push(makeItem({ kind: "standing_order", ref: `SO ${n}`, cpk: `SO ${n}`, number: n, textStart: index, textEnd: next.end }));
          }
        } else {
          const grouped = groupRange(from, to);
          for (const group of grouped) items.push({ ...group, textStart: index, textEnd: next.end });
        }
        cursor = next.end;
        { frame.cursor = cursor; frame.plural = plural; return "continue"; }
      }
    }
    const join = joinerAt(text, cursor);
    if (!join) { frame.cursor = cursor; frame.plural = plural; return "break"; }
    const after = join.end;
    const joinedDate = readNumericDate(text, after);
    if (joinedDate && joinedDate.end > skipSpace(text, after)) {
      const start = skipSpace(text, after);
      items.push(dateResidue(text, start, joinedDate.end));
      cursor = joinedDate.end;
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    const qtyNum = readNumberToken(text, after) ?? (readCardinal(text, after) ? { value: readCardinal(text, after)!.value, raw: "", end: readCardinal(text, after)!.end, suffix: "" } : null);
    if (qtyNum && !qtyNum.suffix && isQuantityTail(text, qtyNum.end, prefix.singular && !plural, join.text)) {
      items.push(makeItem({ kind: "quantity", ref: "QTY", quantity: true, textStart: after, textEnd: endOfQuantity(text, qtyNum.end) }));
      cursor = endOfQuantity(text, qtyNum.end);
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    const majority = (prefix.family === "so" ? FRACTION_TAIL : /^\s*\d+\s*\/\s*\d+\s+majority\b/i).exec(text.slice(after));
    if (majority) {
      const start = skipSpace(text, after);
      items.push(makeItem({ kind: "quantity", ref: "QTY", quantity: true, textStart: start, textEnd: after + majority[0].length }));
      cursor = after + majority[0].length;
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    const bareRuling = /^\s*\d+\s*\/\s*\d+(?![A-Za-z0-9/])/.exec(text.slice(after));
    if (bareRuling) {
      const lead = bareRuling[0].length - bareRuling[0].trimStart().length;
      const atRuling = after + lead;
      const ruling = readRuling(text, atRuling, atRuling, inBracket);
      if (ruling) {
        items.pushAll(ruling.items);
        cursor = ruling.end;
        { frame.cursor = cursor; frame.plural = plural; return "continue"; }
      }
    }
    const continuedSlash = /^\s*\d+(?:\([^)]+\))?\/\d+(?!\s*\/)/.exec(text.slice(after));
    if (continuedSlash) {
      const lead = continuedSlash[0].length - continuedSlash[0].trimStart().length;
      const numberAt = after + lead;
      items.push(makeItem({
        kind: "standing_order",
        ref: `SO ${continuedSlash[0].trim()}`,
        slash: true,
        textStart: numberAt,
        textEnd: after + continuedSlash[0].length,
      }));
      cursor = after + continuedSlash[0].length;
      { frame.cursor = cursor; frame.plural = plural; return "continue"; }
    }
    const pinOnly = readPins(text, after);
    if (pinOnly.pins && pinOnly.end > after && items.length > 0) {
      const prev = items.last!;
      const tail = unreadablePinTail(text, pinOnly.end);
      items.push(continuationItem("standing_order", prev.cpk ?? "", pinOnly.pins, skipSpace(text, after), pinOnly.end));
      if (tail.end > tail.start) items.push(pinResidue(text, tail.start, tail.end));
      cursor = tail.end;
      { frame.cursor = cursor; frame.plural = plural; return "continue"; }
    }
    const atPin = skipSpace(text, after);
    const badPin = unreadablePinTail(text, atPin);
    if (badPin.end > badPin.start) {
      items.push(pinResidue(text, badPin.start, badPin.end));
      cursor = badPin.end;
      { frame.cursor = cursor; frame.plural = plural; return "continue"; }
    }
    const at = skipSpace(text, after);
    const nested = readPrefix(text, at);
    if (nested) {
      frame.cursor = cursor;
      frame.plural = plural;
      return at;
    }
    const appendix = readAppendix(text, at);
    if (appendix) {
      items.pushAll(appendix.items);
      cursor = appendix.end;
      { frame.cursor = cursor; frame.plural = plural; return "continue"; }
    }
    const nextNum = readSoNumber(text, at, false);
    if (!nextNum) {
      const tight = /^\s*((?:para(?:graph)?|note|subclause|clause|cl\.?)\s+\d+[A-Za-z]*)/i.exec(text.slice(after));
      if (tight) {
        const start = skipSpace(text, after);
        const end = after + tight[0].length;
        items.push(makeItem({ kind: "residue", ref: tight[1], residue: true, textStart: start, textEnd: end }));
        cursor = end;
      }
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    if (nextNum.value !== null && isQuantityTail(text, nextNum.end, prefix.singular && /^\s*,/.test(join.text), join.text)) {
      items.push(makeItem({ kind: "quantity", ref: "QTY", quantity: true, textStart: at, textEnd: endOfQuantity(text, nextNum.end) }));
      cursor = endOfQuantity(text, nextNum.end);
      { frame.cursor = cursor; frame.plural = plural; return "break"; }
    }
    items.push(makeItem({
      kind: "standing_order",
      ref: soCpk(nextNum.raw, nextNum.pins),
      cpk: soCpk(nextNum.raw, nextNum.pins),
      pins: nextNum.pins,
      number: nextNum.value,
      textStart: at,
      textEnd: nextNum.residueStart ?? nextNum.end,
    }));
    if (nextNum.residueStart !== null) items.push(pinResidue(text, nextNum.residueStart, nextNum.end));
    cursor = nextNum.end;
    plural = true;

  frame.cursor = cursor;
  frame.plural = plural;
  return "continue";
}

function readProvisionAt(text: string, index: number, inBracket: boolean, singularComma: boolean, steps?: ScanSteps): { items: Item[]; end: number; plural: boolean } | null {
  const stack: ProvisionFrame[] = [blankFrame(index, inBracket, singularComma, steps)];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (!frame.started) {
      if (openProvision(text, frame)) {
        stack.pop();
        if (stack.length === 0) return flatProvision(frame.result);
        stack[stack.length - 1].child = frame.result;
        continue;
      }
    }
    if (frame.applyChild) {
      frame.applyChild = false;
      if (!frame.child) {
        finishProvision(text, frame);
        stack.pop();
        if (stack.length === 0) return flatProvision(frame.result);
        stack[stack.length - 1].child = frame.result;
        continue;
      }
      if (frame.child.seq) frame.items.append(frame.child.seq);
      else frame.items.pushAll(frame.child.items);
      frame.cursor = frame.child.end;
      frame.child = null;
    }
    const action = provisionPass(text, frame);
    if (typeof action === "number") {
      frame.applyChild = true;
      stack.push(blankFrame(action, frame.inBracket, false));
      continue;
    }
    if (action === "break") {
      finishProvision(text, frame);
      stack.pop();
      if (stack.length === 0) return flatProvision(frame.result);
      stack[stack.length - 1].child = frame.result;
    }
  }
  return null;
}

function groupRange(from: number, to: number): Item[] {
  const items: Item[] = [];
  items.push(makeItem({ kind: "standing_order", ref: `SO ${from}`, cpk: `SO ${from}`, number: from, textStart: 0, textEnd: 0 }));
  if (to > from + 1) {
    items.push(makeItem({
      kind: "standing_order",
      ref: `SO ${from + 1}..${to}`,
      cpk: null,
      number: from + 1,
      range: false,
      textStart: 0,
      textEnd: 0,
    }));
  }
  return items;
}

function endOfQuantity(text: string, index: number): number {
  const rest = wordAfter(text, index);
  const unit = UNIT.exec(rest) ?? GATED.exec(rest) ?? CLOCK.exec(rest);
  if (!unit) return index;
  let end = index + (text.slice(index).length - rest.length) + unit[0].length;
  if (text[end] === "'") end += 1;
  return end;
}

function readSlash(text: string, index: number): Item | null {
  const match = /^\s*(\d+)(?:\([^)]+\))?\/\d+(?:\/\d+)?/.exec(text.slice(index));
  if (!match) return null;
  const lead = match[0].length - match[0].trimStart().length;
  return makeItem({
    kind: "standing_order",
    ref: `SO ${match[0].trim()}`,
    slash: true,
    textStart: index + lead,
    textEnd: index + match[0].length,
  });
}

function readRuling(text: string, index: number, numberAt: number, inBracket: boolean): { items: Item[]; end: number; plural: boolean } | null {
  const dated = readNumericDate(text, numberAt);
  if (dated) return { plural: false, end: dated.end, items: [dateResidue(text, index, dated.end)] };
  const glued = /^\s*\d+\s*\/\s*\d+[A-Za-z]/.exec(text.slice(numberAt));
  if (glued) {
    const end = numberAt + glued[0].length;
    return {
      plural: false,
      end,
      items: [makeItem({ kind: "unresolvable", ref: text.slice(index, end).trim(), residue: true, textStart: index, textEnd: end })],
    };
  }
  const num = /^\s*(\d+)\s*\/\s*(\d+)(?![A-Za-z])/.exec(text.slice(numberAt));
  if (!num) {
    // "ruling" and "rulings" in prose are ordinary words unless a ruling number follows.
    if (!inBracket) return null;
    return { plural: false, end: numberAt, items: [makeItem({ kind: "unresolvable", ref: text.slice(index, numberAt).trim(), residue: true, textStart: index, textEnd: numberAt })] };
  }
  let end = numberAt + num[0].length;
  const pins = readPins(text, end);
  end = pins.end;
  const cpk = `R ${num[1]}/${num[2]}${pins.pins}`;
  const rulingPins = pins.pins ? readPinRange(text, end) : null;
  if (rulingPins) {
    return {
      plural: false,
      end: rulingPins.end,
      items: [makeItem({
        kind: "speakers_ruling",
        ref: `${cpk}..${rulingPins.pin}`,
        cpk,
        pins: pins.pins,
        pinRange: true,
        rangeEnd: `R ${num[1]}/${num[2]}${rulingPins.pin}`,
        textStart: index,
        textEnd: rulingPins.end,
      })],
    };
  }
  const pinTail = unreadablePinTail(text, end);
  if (pinTail.end > pinTail.start) {
    const base = makeItem({ kind: "speakers_ruling", ref: cpk.replace(/^R /, "SR "), cpk, pins: pins.pins, textStart: index, textEnd: end });
    return { plural: false, end: pinTail.end, items: [base, pinResidue(text, pinTail.start, pinTail.end)] };
  }
  const edition = readEditionPhrase(text, end);
  if (edition) {
    const item = makeItem({
      kind: "speakers_ruling",
      ref: cpk.replace(/^R /, "SR "),
      cpk,
      pins: pins.pins,
      year: edition.year,
      yearBound: edition.year !== 2023,
      textStart: index,
      textEnd: edition.end,
    });
    return { plural: false, end: edition.end, items: [item] };
  }
  const range = rangeAt(text, end);
  if (range) {
    const next = /^\s*(\d+)\s*\/\s*(\d+)/.exec(text.slice(range.end));
    if (next) {
      return {
        plural: false,
        end: range.end + next[0].length,
        items: [makeItem({ kind: "speakers_ruling", ref: `${cpk}..`, range: true, cpk, textStart: index, textEnd: range.end + next[0].length })],
      };
    }
    const bare = /^\s*(\d+)\b/.exec(text.slice(range.end));
    if (bare) {
      const endAll = range.end + bare[0].length;
      return {
        plural: false,
        end: endAll,
        items: [makeItem({
          kind: "speakers_ruling",
          ref: `${cpk}..${bare[1]}`,
          range: true,
          cpk,
          textStart: index,
          textEnd: endAll,
        })],
      };
    }
  }
  const item = finishYear(text, makeItem({ kind: "speakers_ruling", ref: cpk.replace(/^R /, "SR "), cpk, pins: pins.pins, textStart: index, textEnd: end }));
  return { plural: false, end: item.textEnd, items: [item] };
}

function readBare(text: string, index: number, inBracket: boolean): { items: Item[]; end: number; plural: boolean } | null {
  if (FRACTION_TAIL.test(text.slice(index))) return null;
  const date = readNumericDate(text, index);
  if (date) return { plural: false, end: date.end, items: [dateResidue(text, index, date.end)] };
  if (!inBracket && !/^\d+\s*\//.test(text.slice(index))) return null;
  if (/^\d+\s*\//.test(text.slice(index)) && boundary(text, index)) {
    const ruling = readRuling(text, index, index, inBracket);
    if (ruling && ruling.items[0] && !ruling.items[0].residue) return ruling;
  }
  return null;
}

function withQualifier(item: Item, text: string, end: number): { end: number; items: Item[] } {
  const edition = readYear(text, end) ?? readEditionPhrase(text, end);
  if (!edition) return { end, items: [item] };
  item.year = edition.year;
  item.yearBound = editionIsBound(edition, 2026);
  item.textEnd = edition.end;
  return { end: edition.end, items: [item] };
}

function readAppendix(text: string, index: number): { items: Item[]; end: number } | null {
  if (!boundary(text, index)) return null;
  const slice = text.slice(index);
  const table = /^appendix\s+([a-f])\s+table\s+(\d+)\s+row\s+(\d+)/i.exec(slice);
  if (table) {
    const cpk = `APP ${table[1].toUpperCase()} table ${table[2]} row ${table[3]}`;
    const end = index + table[0].length;
    return withQualifier(makeItem({ kind: "appendix", ref: cpk, cpk, textStart: index, textEnd: end }), text, end);
  }
  const partRow = /^appendix\s+([a-f])\s+part\s+(\d+)\s+row\s+(\d+)/i.exec(slice);
  if (partRow) {
    const cpk = `APP ${partRow[1].toUpperCase()} part ${partRow[2]} row ${partRow[3]}`;
    const end = index + partRow[0].length;
    return withQualifier(makeItem({ kind: "appendix", ref: cpk, cpk, textStart: index, textEnd: end }), text, end);
  }
  const note = /^appendix\s+([a-f])\s+note\b/i.exec(slice);
  if (note) {
    const cpk = `APP ${note[1].toUpperCase()} note`;
    const end = index + note[0].length;
    return withQualifier(makeItem({ kind: "appendix_note", ref: cpk, cpk, textStart: index, textEnd: end }), text, end);
  }
  const clause = /^appendix\s+([a-f])\s*,?\s*(?:clause|clauses|cl\.?)\s+(\d+[A-Za-z]*)/i.exec(slice);
  if (clause) {
    const pins = readPins(text, index + clause[0].length);
    const cpk = `APP ${clause[1].toUpperCase()} cl ${clause[2]}${pins.pins}`;
    const clauseItem = makeItem({ kind: "appendix", ref: cpk, cpk, pins: pins.pins, textStart: index, textEnd: pins.end });
    let end = pins.end;
    const pinRange = pins.pins ? readPinRange(text, end) : null;
    if (pinRange) {
      const parent = cpk.replace(/\([^()]*\)$/, "");
      clauseItem.pinRange = true;
      clauseItem.rangeEnd = `${parent}${pinRange.pin}`;
      clauseItem.textEnd = pinRange.end;
      clauseItem.ref = `${cpk}..${pinRange.pin}`;
      if (pinRange.extra > 0) clauseItem.rangeFault = "multi";
      end = pinRange.end;
    }
    const edition = readYear(text, end) ?? readEditionPhrase(text, end);
    if (edition && !pinRange) {
      clauseItem.year = edition.year;
      clauseItem.yearBound = editionIsBound(edition, 2026);
      clauseItem.textEnd = edition.end;
      end = edition.end;
    }
    const clauseItems = [clauseItem];
    if (pinRange) {
      if (clauseItem.rangeFault) return { end, items: clauseItems };
      const ranged = applyRangeTail(text, clauseItem, end, 2026);
      if (ranged.residue) clauseItems.push(ranged.residue);
      return { end: ranged.end, items: clauseItems };
    }
    const unread = unreadablePinTail(text, end);
    if (unread.end > unread.start) clauseItems.push(pinResidue(text, unread.start, unread.end));
    return { end: unread.end, items: clauseItems };
  }
  const ofStart = /^(?:clauses|clause|cl\.?)\s+/i.exec(slice);
  if (ofStart) {
    let cursor = index + ofStart[0].length;
    const numbers: Array<{ number: string; pins: string }> = [];
    for (;;) {
      const num = /^(\d+[A-Za-z]*)/.exec(text.slice(cursor));
      if (!num) break;
      cursor += num[0].length;
      const pins = readPins(text, cursor);
      cursor = pins.end;
      numbers.push({ number: num[1], pins: pins.pins });
      const join = /^\s*(?:,\s*)?(?:and|or)\s+/i.exec(text.slice(cursor));
      if (!join) break;
      cursor += join[0].length;
    }
    const of = /^\s+of\s+appendix\s+([a-f])/i.exec(text.slice(cursor));
    if (of && numbers.length > 0 && cursor + of[0].length - index < 120) {
      const letter = of[1].toUpperCase();
      const end = cursor + of[0].length;
      return {
        end,
        items: numbers.map((entry) => makeItem({
          kind: "appendix",
          ref: `APP ${letter} cl ${entry.number}${entry.pins}`,
          cpk: `APP ${letter} cl ${entry.number}${entry.pins}`,
          pins: entry.pins,
          textStart: index,
          textEnd: end,
        })),
      };
    }
  }
  const part = /^part\s+(\d+)\s+of\s+appendix\s+([a-f])/i.exec(slice);
  if (part) {
    const cpk = `APP ${part[2].toUpperCase()} part ${part[1]}`;
    return { end: index + part[0].length, items: [makeItem({ kind: "appendix", ref: cpk, cpk, textStart: index, textEnd: index + part[0].length })] };
  }
  const bare = /^appendix(?:\s+([a-f])|\s+(\d+))?\b/i.exec(slice);
  if (bare) {
    if (bare[2]) {
      return { end: index + bare[0].length, items: [makeItem({ kind: "appendix", ref: "APP ?", residue: true, textStart: index, textEnd: index + bare[0].length })] };
    }
    const letter = bare[1]?.toUpperCase();
    const cpk = letter ? `APP ${letter}` : null;
    return { end: index + bare[0].length, items: [makeItem({ kind: "appendix", ref: cpk ?? "APP ?", cpk, residue: !letter, textStart: index, textEnd: index + bare[0].length })] };
  }
  return null;
}

function readTitle(text: string, index: number): Item | null {
  if (!boundary(text, index)) return null;
  const match = /^(?:the\s+)?(?:standing\s+orders|speakers'\s+rulings(?:\s+supplement)?)\s+(1[8-9]\d{2}|20\d{2})\b/i.exec(text.slice(index));
  if (!match) return null;
  const year = Number(match[1]);
  const sr = /rulings/i.test(match[0]);
  const current = sr ? year === 2023 : year === 2026;
  return makeItem({
    kind: "instrument_title",
    ref: match[0].replace(/^the\s+/i, ""),
    title: true,
    superseded: !current,
    textStart: index,
    textEnd: index + match[0].length,
  });
}

// Authorities Open Order does not hold: McGee (Parliamentary Practice in New Zealand), the Cabinet Manual,
// sessional orders, named Acts, Business Committee determinations, select committee practice material and
// Hansard (also cited as NZPD or the Parliamentary Debates). A mention of one is not grounded by any selected
// source, so it is graded like a superseded title and withheld by the same placeholder rewrite. Plain words stay neutral: the verb "act", a committee named
// in Standing Orders text, and any of these names that a selected source itself uses (released in assessCitations).
// Each word of an Act name is capitalised and is not a determiner or a lead-in word ("Under", "Section").
const LEAD_WORDS = ["this", "that", "these", "those", "any", "each", "every", "an", "a", "the", "under", "in", "by", "at", "for", "from", "with", "to", "on", "as", "per", "see", "section", "sections", "part", "schedule", "clause"]
  .flatMap((word) => [`${word[0].toUpperCase()}${word.slice(1)}`, word.toUpperCase()])
  .join("|");
const CAP_WORD = String.raw`(?!(?:${LEAD_WORDS})(?![A-Za-z]))[A-Z][A-Za-z\u2019\x27-]*`;
const CAP_WORDS = String.raw`${CAP_WORD}(?:\s+(?:(?:and|of)\s+)?${CAP_WORD})*`;
const NOT_HELD_AUTHORITIES: readonly RegExp[] = [
  /^(?:the\s+)?(?:mcgee(?:[\x27\u2019]s)?(?:\s+(?:on\s+)?parliamentary\s+practice(?:\s+in\s+new\s+zealand)?)?|parliamentary\s+practice\s+in\s+new\s+zealand)(?![A-Za-z])/i,
  /^(?:the\s+)?cabinet\s+manual(?![A-Za-z])/i,
  /^(?:(?:a|an|the|this|that|any)\s+)?sessional\s+orders?(?![A-Za-z])/i,
  new RegExp(String.raw`^(?:(?:[Tt]he|THE)\s+)?${CAP_WORDS}\s+(?:Act|ACT)\s+(?:1[89]\d{2}|20\d{2})(?![A-Za-z0-9])`),
  new RegExp(String.raw`^(?:[Tt]he|THE)\s+${CAP_WORDS}\s+(?:Act|ACT)(?![A-Za-z])`),
  /^(?:(?:a|the|any)\s+)?(?:(?:determinations?|decisions?)\s+(?:of|by)\s+the\s+business\s+committee|business\s+committee\s+(?:determinations?|decisions?))(?![A-Za-z])/i,
  /^(?:the\s+)?(?:select\s+committee\s+(?:practice(?:\s+notes?)?|guides?|guidelines)|guide\s+to\s+the\s+select\s+committee\s+process|practice\s+of\s+select\s+committees)(?![A-Za-z])/i,
  /^hansard(?![A-Za-z])/i,
  // The Hansard series by its other names; case-sensitive, so plain parliamentary debates stay neutral.
  /^(?:(?:[Tt]he|THE)\s+)?(?:NZPD|(?:New\s+Zealand\s+)?Parliamentary\s+Debates|(?:NEW\s+ZEALAND\s+)?PARLIAMENTARY\s+DEBATES)(?![A-Za-z])/,
];
// A courtesy title, "Speaker" or "member" before McGee names a person, not the work. An abbreviated title may
// take a full stop. A full-word title counts only when the name follows it on the same line, after spaces, tabs
// or no-break spaces: "The Speaker. McGee says" ends a sentence, so McGee is the work.
const ABBREVIATED_TITLE_BEFORE = /(?:^|[^A-Za-z])(?:mr|mrs|ms|dr|hon)\.?\s+$/i;
const FULL_TITLE_BEFORE = /(?:^|[^A-Za-z])(?:miss|sir|dame|members?|speaker)([ \t\u00a0]+)$/i;
const SAME_LINE_GAP = /^[ \t\u00a0]+$/;

/** The raw text between two normalised offsets. */
type RawGap = (from: number, to: number) => string;

function personBefore(text: string, index: number, rawGap?: RawGap): boolean {
  const before = text.slice(Math.max(0, index - 16), index);
  if (ABBREVIATED_TITLE_BEFORE.test(before)) return true;
  const title = FULL_TITLE_BEFORE.exec(before);
  if (!title) return false;
  // Normalising folds a line or paragraph separator to a space, so the gap is read again in the raw text.
  return !rawGap || SAME_LINE_GAP.test(rawGap(index - title[1].length, index));
}

function foldHeldPhrase(text: string): string {
  return text.toLowerCase().replace(/[\u2018\u2019]/g, "\x27").replace(/^(?:the|a|an|this|that|any)\s+/, "").replace(/\s+/g, " ").replace(/s\b/g, "").trim();
}

function readNotHeldAuthority(text: string, index: number, rawGap?: RawGap): Item | null {
  if (!boundary(text, index)) return null;
  const rest = text.slice(index, index + 200);
  for (const pattern of NOT_HELD_AUTHORITIES) {
    const match = pattern.exec(rest);
    if (!match) continue;
    if (/mcgee/i.test(match[0]) && personBefore(text, index, rawGap)) return null;
    return makeItem({
      kind: "instrument_title",
      ref: match[0].replace(/^(?:the|a|an|this|that|any)\s+/i, "").replace(/\s+/g, " "),
      title: true,
      notHeld: true,
      textStart: index,
      textEnd: index + match[0].length,
    });
  }
  return null;
}

/** Every not-held authority named from a word start between from and to. */
function readNotHeldWithin(text: string, from: number, to: number, rawGap?: RawGap): Item[] {
  const found: Item[] = [];
  let at = from;
  while (at < to) {
    const item = readNotHeldAuthority(text, at, rawGap);
    if (item && item.textEnd <= to) {
      found.push(item);
      at = item.textEnd;
      continue;
    }
    at += 1;
  }
  return found;
}

function readQuantityAt(text: string, index: number): Item | null {
  if (!boundary(text, index)) return null;
  const number = readNumberToken(text, index) ?? (() => {
    const card = readCardinal(text, index);
    return card ? { value: card.value, raw: String(card.value), end: card.end, suffix: "" } : null;
  })();
  if (!number || number.suffix) {
    const frac = FRACTION_TAIL.exec(text.slice(index));
    if (frac) return makeItem({ kind: "quantity", ref: "QTY", quantity: true, textStart: index, textEnd: index + frac[0].length });
    const spelledFrac = /^(?:two-thirds|one-half|three-quarters)(?:\s+majority)?\b/i.exec(text.slice(index));
    if (spelledFrac) return makeItem({ kind: "quantity", ref: "QTY", quantity: true, textStart: index, textEnd: index + spelledFrac[0].length });
    return null;
  }
  if (number.value >= 1 && number.value <= 12 && CLOCK.test(wordAfter(text, number.end))) {
    return makeItem({ kind: "quantity", ref: "QTY", quantity: true, textStart: index, textEnd: endOfQuantity(text, number.end) });
  }
  if (FRACTION_REST.test(text.slice(number.end))) {
    const maj = FRACTION_REST.exec(text.slice(number.end));
    return makeItem({ kind: "quantity", ref: "QTY", quantity: true, textStart: index, textEnd: number.end + (maj?.[0].length ?? 0) });
  }
  if (isQuantityTail(text, number.end, false, "")) {
    return makeItem({ kind: "quantity", ref: "QTY", quantity: true, textStart: index, textEnd: endOfQuantity(text, number.end) });
  }
  return null;
}

/** FW-2: a plain integer count such as 5 members: whole digits, a space, then a counted unit. Not a percentage. */
function plainIntegerCount(text: string, at: number): boolean {
  const digits = /^\d+(?=\s+[A-Za-z])/.exec(text.slice(at));
  if (!digits) return false;
  const unit = UNIT.exec(wordAfter(text, at + digits[0].length)) ?? GATED.exec(wordAfter(text, at + digits[0].length));
  return unit !== null && !/^(?:per\s+cent|percent)/i.test(unit[0]);
}

/**
 * FC-5b, FW-2: a digit, or a spelled-out cardinal (readCardinal) that starts a word, in [from, to)
 * counts as a number, unless it opens a quantity (readQuantityAt). A digit is skipped only as a
 * plain integer count; fractions, ratios, decimals, percentages and times stay residue.
 */
function hasNumberToken(text: string, from: number, to: number, steps?: ScanSteps): { found: boolean; freeFrom: number } {
  let freeFrom = from;
  for (let at = from; at < to; at += 1) {
    tick(steps);
    if (/\d/.test(text[at])) {
      const quantity = (at === 0 || !/[A-Za-z0-9]/.test(text[at - 1])) && plainIntegerCount(text, at) ? readQuantityAt(text, at) : null;
      if (quantity) {
        at = quantity.textEnd - 1;
        freeFrom = quantity.textEnd;
        continue;
      }
      return { found: true, freeFrom };
    }
    if (!/[A-Za-z]/.test(text[at]) || (at > 0 && /[A-Za-z]/.test(text[at - 1]))) continue;
    const ordinal = readOrdinal(text, at);
    if (ordinal && ordinal.end <= to && [COUNT_NOUN, UNIT, GATED].some((unit) => unit.test(text.slice(ordinal.end, to).replace(/^\s+/, "")))) {
      return { found: true, freeFrom };
    }
    const cardinal = readCardinal(text, at);
    if (!cardinal || cardinal.end > to) continue;
    const quantity = readQuantityAt(text, at);
    if (quantity) {
      at = quantity.textEnd - 1;
      freeFrom = quantity.textEnd;
      continue;
    }
    return { found: true, freeFrom };
  }
  return { found: false, freeFrom };
}

/** FC-3: a group after a join that the grammar does not read as a year_q, xref suffix or nested citation.
 *  FC-5a: a pin-shaped group that reaches this check was not read as a continuation, so it is an orphan pin. */
function isJoinTailResidue(text: string, at: number, group: string): boolean {
  const inner = group.slice(1, -1).trim();
  if (/^(?:1[8-9]\d{2}|20\d{2})(?:\s+(?:edition|edn|revision))?$/i.test(inner)) return false;
  if (/^referred\s+to\s+in\b[^)]*not\s+retrieved$/i.test(inner)) return false;
  let innerAt = skipSpace(text, at + 1);
  const lead = /^(?:cf\.|cf|see also|see|also)\s+/i.exec(text.slice(innerAt));
  if (lead) innerAt += lead[0].length;
  const nested = readProvisionAt(text, innerAt, true, false);
  if (nested && nested.end <= at + group.length && nested.items.some((item) => item.cpk && !item.residue)) return false;
  return true;
}

/**
 * Move past a whitespace run whose patterns already failed at this character.
 * A pattern that starts with whitespace matches from the first character where boundary()
 * accepts. boundary() rejects only an alphanumeric predecessor, so after a letter the next
 * whitespace is tried, and the rest of the run is then skipped.
 */
function advancePastUnmatchedWhitespace(text: string, cursor: number, limit: number): number {
  if (cursor >= limit) return limit;
  if (!isJsWhitespace(text.charCodeAt(cursor))) return cursor + 1;
  const next = cursor + 1;
  if (next < limit && isJsWhitespace(text.charCodeAt(next)) && !boundary(text, cursor)) return next;
  let end = next;
  while (end < limit && isJsWhitespace(text.charCodeAt(end))) end += 1;
  return end;
}

const EMBEDDED_PHRASES = ["cited in", "mentioned in", "referred to in", "set out in", "specified in"];
const EMBEDDED_CLOSE_CAP = 256;

function embeddedPhraseEnd(text: string, phraseAt: number): number {
  const head = text.slice(phraseAt, phraseAt + 16).toLowerCase();
  for (const words of EMBEDDED_PHRASES) {
    if (!head.startsWith(words)) continue;
    const after = phraseAt + words.length;
    const code = text.charCodeAt(after);
    const word = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
    if (!word) return after;
  }
  return -1;
}

/** "as" plus the whitespace `\s+` matches. Bounded: it does not copy the tail. */
function asPrefixLength(text: string, index: number): number {
  const c0 = text.charCodeAt(index);
  const c1 = text.charCodeAt(index + 1);
  if (!((c0 === 65 || c0 === 97) && (c1 === 83 || c1 === 115))) return 0;
  let end = index + 2;
  if (!isJsWhitespace(text.charCodeAt(end))) return 0;
  while (end < text.length && isJsWhitespace(text.charCodeAt(end))) end += 1;
  return end - index;
}

function embeddedCrossReference(text: string, cursor: number, state: ScanState): number {
  let index = cursor;
  while (index < text.length && isJsWhitespace(text.charCodeAt(index))) {
    tick(state.steps);
    index += 1;
  }
  if (text[index] !== "(") return -1;
  index += 1;
  while (index < text.length && isJsWhitespace(text.charCodeAt(index))) {
    tick(state.steps);
    index += 1;
  }
  const asLead = asPrefixLength(text, index);
  const matched = asLead > 0 ? embeddedPhraseEnd(text, index + asLead) : -1;
  const phraseClose = matched >= 0 ? matched : embeddedPhraseEnd(text, index);
  if (phraseClose < 0) return -1;
  if (phraseClose >= state.xrefClear) return -1;
  const cap = state.extended ? Math.min(text.length, phraseClose + EMBEDDED_CLOSE_CAP) : text.length;
  let close = phraseClose;
  while (close < cap && text[close] !== ")") {
    tick(state.steps);
    close += 1;
  }
  if (close >= cap || text[close] !== ")") {
    // Only a search that reached the real end proves there is no closer after this point.
    if (cap === text.length) state.xrefClear = phraseClose;
    return -1;
  }
  tick(state.steps);
  return close + 1;
}

function oneLevelGroup(text: string, cursor: number, state: ScanState): { end: number; body: string; at: number } | null {
  if (cursor >= state.groupClear) return null;
  let index = cursor;
  while (index < text.length && isJsWhitespace(text.charCodeAt(index))) {
    tick(state.steps);
    index += 1;
  }
  if (text[index] !== "(") return null;
  const at = index;
  if (at >= state.groupClear) return null;
  index = at + 1;
  let lastClose = -1;
  while (index < text.length) {
    tick(state.steps);
    const ch = text[index];
    if (ch === ")") return { end: index + 1, body: text.slice(at, index + 1), at };
    if (ch === "(") {
      const inner = index + 1;
      index = inner;
      while (index < text.length && text[index] !== "(" && text[index] !== ")") {
        tick(state.steps);
        index += 1;
      }
      if (text[index] !== ")") {
        // No ")" from `inner` through the end of the text.
        if (index >= text.length) state.groupClear = Math.min(state.groupClear, inner);
        return null;
      }
      lastClose = index;
      index += 1;
      continue;
    }
    index += 1;
  }
  // No ")" remains after the last one this walk saw, or after the opener if it saw none.
  state.groupClear = Math.min(state.groupClear, lastClose < 0 ? at + 1 : lastClose + 1);
  return null;
}

function wordWithin(text: string, index: number, stop: number, word: string): boolean {
  const end = index + word.length;
  if (end > stop) return false;
  for (let i = 0; i < word.length; i += 1) {
    const code = text.charCodeAt(index + i);
    const folded = code >= 65 && code <= 90 ? code + 32 : code;
    if (folded !== word.charCodeAt(i)) return false;
  }
  if (end === stop) return true;
  // `\b` fails before a digit or underscore as well as a letter.
  return !isAsciiWordCode(text.charCodeAt(end));
}

function joinerSeenBetween(text: string, from: number, end: number, seen: { to: number; flag: boolean }, steps?: ScanSteps): boolean {
  const stop = Math.min(Math.max(end, seen.to), text.length);
  let index = seen.to < from ? from : seen.to;
  while (index < stop) {
    tick(steps);
    const ch = text[index];
    if (ch === "," || ch === ";" || ch === "&" || ch === "+") seen.flag = true;
    else if (!seen.flag) {
      const prev = index === from || !/[A-Za-z]/.test(text[index - 1] ?? "");
      if (prev && (wordWithin(text, index, stop, "and") || wordWithin(text, index, stop, "or") || wordWithin(text, index, stop, "plus"))) seen.flag = true;
    }
    index += 1;
  }
  seen.to = stop;
  return seen.flag;
}

function scanRegion(text: string, from: number, to: number, where: "bracket" | "prose", rawGap?: RawGap, scan?: { steps?: ScanSteps; extended?: boolean }): { items: Item[]; end: number } {
  const items: Item[] = [];
  const state = scanState(scan?.steps, scan?.extended === true);
  const seenJoiner = { to: from, flag: false };
  let cursor = from;
  let numberFreeFrom = Number.POSITIVE_INFINITY;
  while (cursor < to) {
    tick(state.steps);
    while (text[cursor] === " " && cursor < to) {
      tick(state.steps);
      cursor += 1;
    }
    if (cursor >= to) break;
    const outside = readNotHeldAuthority(text, cursor, rawGap);
    if (outside && outside.textEnd <= to) {
      items.push(outside);
      cursor = outside.textEnd;
      continue;
    }
    const title = readTitle(text, cursor);
    if (title && title.textEnd <= to + 1) {
      title.textStart = cursor;
      items.push(title);
      cursor = title.textEnd;
      const joined = joinerAt(text, cursor);
      if (joined && joined.end <= to) cursor = joined.end;
      if (/standing orders/i.test(title.ref)) {
        const at = skipSpace(text, cursor);
        const probe = readSoNumber(text, at, false);
        if (probe && probe.value !== null && probe.end <= to && !isQuantityTail(text, probe.end, false, "")) {
          const prefix = "SOs ";
          const parsed = readProvisionAt(`${prefix}${text.slice(at, to)}`, 0, where === "bracket", false, state.steps);
          if (parsed) {
            const delta = at - prefix.length;
            for (const item of parsed.items) {
              items.push({ ...item, textStart: Math.max(at, item.textStart + delta), textEnd: item.textEnd + delta });
            }
            cursor = Math.min(to, parsed.end + delta);
          }
        }
      }
      continue;
    }
    const appendix = readAppendix(text, cursor);
    if (appendix && appendix.end <= to) {
      items.push(...appendix.items);
      cursor = appendix.end;
      continue;
    }
    const adverb = /^(so)\b/i.exec(text.slice(cursor));
    if (adverb && (adverb[0] === "so" || adverb[0] === "So")) {
      const qty = readQuantityAt(text, skipSpace(text, cursor + adverb[0].length));
      if (qty) {
        items.push(qty);
        cursor = qty.textEnd;
        continue;
      }
    }
    const proseDate = readNumericDate(text, cursor);
    if (proseDate && proseDate.end > cursor && proseDate.end <= to) {
      items.push(dateResidue(text, cursor, proseDate.end));
      cursor = proseDate.end;
      continue;
    }
    if (where === "bracket") {
      const count = readBracketCount(text, cursor);
      if (count && count.textEnd <= to) {
        items.push(count);
        cursor = count.textEnd;
        continue;
      }
    }
    const provision = readProvisionAt(text, cursor, where === "bracket", true, state.steps);
    if (provision && provision.end <= to && provision.items.length > 0) {
      items.push(...provision.items);
      cursor = provision.end;
      continue;
    }
    const qty = readQuantityAt(text, cursor);
    if (qty && qty.textEnd <= to) {
      items.push(qty);
      cursor = qty.textEnd;
      continue;
    }
    const join = joinerAt(text, cursor);
    if (join && items.length > 0) {
      const pin = readPins(text, join.end);
      if (pin.pins && pin.end > join.end) {
        const prev = items[items.length - 1];
        if (prev?.cpk) {
          items.push(continuationItem(prev.kind, prev.cpk, pin.pins, join.end, pin.end));
          cursor = pin.end;
          continue;
        }
      }
      const next = readProvisionAt(text, skipSpace(text, join.end), where === "bracket", false, state.steps);
      if (next && next.items.length > 0 && next.end > join.end && next.end <= to) {
        items.push(...next.items);
        cursor = next.end;
        continue;
      }
      // A part next to ";" is a citation or residue, and the residue ends at the next joiner.
      // Other joiners introduce a neutral gloss when the tail has no number.
      const rest = text.slice(join.end, to);
      if (where === "bracket" && rest.trim()) {
        const start = skipSpace(text, join.end);
        const boundary = nextJoinerFrom(text, start, to, state);
        const chunk = text.slice(start, boundary).trim();
        if (chunk) {
          const semi = /;/.test(join.text) || /oo-route-placeholder/i.test(chunk);
          // Main withholds a comma or "and" gloss. A semicolon part that is not a citation is residue.
          const commaOrAnd = /^\s*(?:,|and\b)/i.test(join.text) && isPlainGloss(chunk);
          if (semi || commaOrAnd) {
            items.push(makeItem({
              kind: "residue",
              ref: chunk.slice(0, 40),
              residue: true,
              textStart: start,
              textEnd: boundary,
            }));
            cursor = boundary;
            continue;
          }
        }
      }
    }
    const numericDate = readNumericDate(text, cursor);
    if (numericDate && numericDate.end > cursor && numericDate.end <= to) {
      items.push(dateResidue(text, cursor, numericDate.end));
      cursor = numericDate.end;
      continue;
    }
    const embeddedEnd = embeddedCrossReference(text, cursor, state);
    if (embeddedEnd > cursor && !/not\s+retrieved\s*\)/i.test(text.slice(cursor, embeddedEnd))) {
      items.push(dateResidue(text, cursor, embeddedEnd));
      cursor = embeddedEnd;
      continue;
    }
    const wrapped = /^\s*\(\s*/.exec(text.slice(cursor));
    if (wrapped && cursor + wrapped[0].length < to) {
      let innerAt = cursor + wrapped[0].length;
      const lead = /^(?:cf\.|cf|see also|see|also)\s+/i.exec(text.slice(innerAt));
      if (lead) innerAt += lead[0].length;
      const inner = readProvisionAt(text, innerAt, where === "bracket", false, state.steps);
      if (inner && inner.end <= to && inner.items.some((item) => item.cpk || item.kind === "standing_order" || item.kind === "speakers_ruling" || item.kind === "appendix")) {
        items.push(...inner.items);
        cursor = inner.end;
        if (text[cursor] === ")") cursor += 1;
        continue;
      }
    }
    if (where === "bracket" && items.length > 0 && cursor < numberFreeFrom) {
      const numbers = hasNumberToken(text, cursor, to, state.steps);
      if (!numbers.found) numberFreeFrom = numbers.freeFrom;
      else {
        items.push(makeItem({
          kind: "residue",
          ref: text.slice(cursor, to).trim().slice(0, 40),
          residue: true,
          textStart: cursor,
          textEnd: to,
        }));
        break;
      }
    }
    if (where === "bracket" && items.length === 0) {
      const semiAt = text.indexOf(";", cursor);
      if (semiAt > cursor && semiAt < to && text.slice(cursor, semiAt).trim()) {
        items.push(makeItem({
          kind: "residue",
          ref: text.slice(cursor, semiAt).trim().slice(0, 40),
          residue: true,
          textStart: cursor,
          textEnd: semiAt,
        }));
        cursor = semiAt;
        continue;
      }
      const orphan = /^\s*(\((?:\d+[A-Za-z]*|[a-z]{1,2}|[ivxlcdm]+)\))/i.exec(text.slice(cursor));
      if (orphan && !/^\s*\(\d{4}\)/.test(text.slice(cursor))) {
        const end = cursor + orphan[0].length;
        items.push(makeItem({ kind: "unresolvable", ref: orphan[1], residue: true, textStart: cursor, textEnd: end }));
        cursor = end;
        continue;
      }
      const body = text.slice(cursor, to).trim();
      const url = /^https?:\/\/|^www\./i.test(body);
      const backref = /^(?:ibid\.?|op\.?\s*cit\.?|see above|see infra|see supra)$/i.test(body);
      const wholeOrphan = /^\([0-9]+[A-Za-z]*\)$/.test(body) || /^\([a-z]{1,2}\)$/i.test(body) || /^\([ivxlcdm]+\)$/i.test(body);
      const digit = /\d/.test(body) || Boolean(readCardinal(body, 0));
      const editorial = !backref && !wholeOrphan && (!digit || url || body === "..." || body === "?" || body === "-" || body === "");
      // A bracket that opens with a plain word still gets the not-held guard: "[see McGee]" names the work.
      const named = editorial ? readNotHeldWithin(text, cursor, to, rawGap) : [];
      if (named.length > 0) {
        items.push(...named);
        break;
      }
      items.push(makeItem({
        kind: editorial ? "editorial" : "unresolvable",
        ref: body || "blank",
        residue: !editorial,
        editorial,
        textStart: cursor,
        textEnd: to,
      }));
      break;
    }
    // After a join, every following group stands on its own. A parenthesised group here is
    // residue unless it is a pin, a year qualifier, an xref suffix or a nested citation.
    // A real roman pin was already read as a pin, so a roman spelling is no exemption.
    if (where === "bracket") {
      const group = oneLevelGroup(text, cursor, state);
      if (group && isJoinTailResidue(text, group.at, group.body) && joinerSeenBetween(text, from, cursor, seenJoiner, state.steps)) {
        items.push(makeItem({
          kind: "residue",
          ref: group.body.slice(0, 40),
          residue: true,
          textStart: group.at,
          textEnd: group.end,
        }));
        cursor = group.end;
        continue;
      }
    }
    cursor = advancePastUnmatchedWhitespace(text, cursor, to);
  }
  bindListYear(text, items);
  return { items, end: to };
}

type TreeIndex = {
  nodes: Map<string, Set<string>>;
  unknown: Set<string>;
};

function labelToCpk(label: string): string | null {
  const flat = label.replace(/\s+/g, " ").trim();
  const so = /^(?:standing orders?|s\.?\s*o\.?|so)\s*(\d+[A-Za-z]*)(.*)$/i.exec(flat);
  if (so && !so[1].includes("/")) return `SO ${so[1]}${so[2].replace(/\s+/g, "")}`;
  const ruling = /^(?:sr|s\.r\.|speakers?'?\s+rulings?|rulings?)?\s*(\d+\s*\/\s*\d+)(?![A-Za-z])/i.exec(flat);
  if (ruling && /\//.test(flat)) return `R ${ruling[1].replace(/\s+/g, "")}`;
  const bare = /^(\d+\s*\/\s*\d+)(?![A-Za-z])/.exec(flat);
  if (bare) return `R ${bare[1].replace(/\s+/g, "")}`;
  const note = /^appendix\s+([a-f])\s+note$/i.exec(flat);
  if (note) return `APP ${note[1].toUpperCase()} note`;
  const table = /^appendix\s+([a-f])\s+table\s+(\d+)\s+row\s+(\d+)$/i.exec(flat);
  if (table) return `APP ${table[1].toUpperCase()} table ${table[2]} row ${table[3]}`;
  const part = /^appendix\s+([a-f])\s+part\s+(\d+)(?:\s+row\s+(\d+))?$/i.exec(flat);
  if (part) return `APP ${part[1].toUpperCase()} part ${part[2]}${part[3] ? ` row ${part[3]}` : ""}`;
  const clause = /^appendix\s+([a-f])\s+(?:cl\.?|clause)\s+(\d+[A-Za-z]*)$/i.exec(flat);
  if (clause) return `APP ${clause[1].toUpperCase()} cl ${clause[2]}`;
  return null;
}

function ancestorOf(cpk: string, admitted: Set<string>): string | null {
  let best: string | null = null;
  for (const label of admitted) {
    if (cpk === label) return label;
    if (cpk.startsWith(`${label}(`) && (best === null || label.length > best.length)) best = label;
  }
  return best;
}

function isRevoked(cpk: string): boolean {
  for (const entry of REVOKED) {
    if (cpk === entry || cpk.startsWith(`${entry}(`)) return true;
  }
  return false;
}

/** The witness guards (lib/citations/witness-guards.ts) reuse the parser's label and revocation rules. */
export function citationLabelToCpk(label: string): string | null {
  return labelToCpk(label);
}

export function isRevokedCitation(cpk: string): boolean {
  return isRevoked(cpk);
}

function pinKind(token: string, roman: boolean): "num" | "letter" | "roman" | "other" {
  if (/^\d+[a-z]*$/i.test(token)) return "num";
  if (roman && romanValue(token) !== null) return "roman";
  if (/^[a-z]{1,2}$/i.test(token)) return "letter";
  return "other";
}

function comparePin(left: string, right: string, kind: "num" | "letter" | "roman"): number {
  if (kind === "num") {
    const parse = (token: string) => {
      const match = /^(\d+)([a-z]*)$/i.exec(token);
      return { n: Number(match?.[1] ?? 0), suf: (match?.[2] ?? "").toLowerCase() };
    };
    const a = parse(left);
    const b = parse(right);
    if (a.n !== b.n) return a.n - b.n;
    if (a.suf === b.suf) return 0;
    if (a.suf === "") return -1;
    if (b.suf === "") return 1;
    return a.suf < b.suf ? -1 : 1;
  }
  if (kind === "roman") return (romanValue(left) ?? 0) - (romanValue(right) ?? 0);
  if (left === right) return 0;
  if (right.startsWith(left)) return -1;
  if (left.startsWith(right)) return 1;
  return left < right ? -1 : 1;
}

function gradePinRange(item: Item, admitted: Set<string>, trees: TreeIndex): { status: PartStatus; code: RuleCode; cpk: string | null } {
  // GRAMMAR §4.7: the first matching rule decides. Nothing in a failing span is grounded.
  if (item.rangeFault === "continuation") return { status: "ungrounded", code: "ungrounded-range", cpk: null };
  if (item.kind === "speakers_ruling") return { status: "ungrounded", code: "deferred-ruling-index", cpk: null };
  if (item.rangeFault === "multi") return { status: "ungrounded", code: "ungrounded-range", cpk: null };
  const start = item.cpk;
  const end = item.rangeEnd;
  if (!start || !end) return { status: "ungrounded", code: "ungrounded-range", cpk: null };
  // Rule 2b: a non-current year is read from the text, before any tree-dependent rule.
  if (item.yearBound) return { status: "ungrounded", code: "ungrounded-edition", cpk: null };
  const parent = start.replace(/\([^()]*\)$/, "");
  const startTok = pinToken(start);
  const endTok = pinToken(end);
  const numeric = /^\d+[a-z]*$/i;
  if (isRevoked(start) || isRevoked(end) || (numeric.test(startTok) && numeric.test(endTok) && revokedIntegerBetween(parent, startTok, endTok))) {
    return { status: "ungrounded", code: "ungrounded-revoked", cpk: null };
  }
  const ancestor = ancestorOf(start, admitted);
  if (!ancestor) return { status: "ungrounded", code: "ungrounded-not-admitted", cpk: null };
  if (trees.unknown.has(ancestor)) return { status: "ungrounded", code: "unknown-tree", cpk: null };
  const nodes = trees.nodes.get(ancestor);
  if (!nodes) return { status: "ungrounded", code: "unknown-tree", cpk: null };
  if (AMBIGUOUS_PARENTS.has(parent) || AMBIGUOUS_PARENTS.has(ancestor)) {
    return { status: "ungrounded", code: "ambiguous-tree", cpk: null };
  }
  const siblings = siblingTokens(nodes, parent);
  const roman = romanSeries(siblings);
  const leftKind = pinKind(startTok, roman);
  const rightKind = pinKind(endTok, roman);
  if (leftKind === "other" || leftKind !== rightKind) {
    return { status: "ungrounded", code: "ungrounded-range", cpk: null };
  }
  if (!nodes.has(start) || !nodes.has(end)) {
    return { status: "ungrounded", code: "ungrounded-nonexistent", cpk: null };
  }
  const order = comparePin(startTok, endTok, leftKind);
  if (order === 0 || order > 0) return { status: "ungrounded", code: "ungrounded-range", cpk: null };
  if (leftKind === "num") {
    const from = Number(/^(\d+)/.exec(startTok)?.[1] ?? 0);
    const to = Number(/^(\d+)/.exec(endTok)?.[1] ?? 0);
    for (let n = from; n <= to; n += 1) {
      if (!nodes.has(`${parent}(${n})`)) return { status: "ungrounded", code: "ungrounded-nonexistent", cpk: null };
    }
  } else if (leftKind === "letter" && startTok.length === 1 && endTok.length === 1) {
    for (let code = startTok.charCodeAt(0); code <= endTok.charCodeAt(0); code += 1) {
      if (!nodes.has(`${parent}(${String.fromCharCode(code)})`)) return { status: "ungrounded", code: "ungrounded-nonexistent", cpk: null };
    }
  } else if (leftKind === "roman") {
    const from = romanValue(startTok) ?? 0;
    const to = romanValue(endTok) ?? 0;
    for (let n = from; n <= to; n += 1) {
      if (!siblings.includes(canonicalRoman(n))) return { status: "ungrounded", code: "ungrounded-nonexistent", cpk: null };
    }
  }
  const members = siblings
    .filter((token) => comparePin(token, startTok, leftKind) >= 0 && comparePin(token, endTok, leftKind) <= 0 && pinKind(token, roman) === leftKind)
    .map((token) => `${parent}(${token})`);
  item.spanMembers = members.map((key) => {
    const match = [...nodes].find((node) => node.toLowerCase() === key.toLowerCase());
    return match ?? key;
  });
  return { status: "grounded", code: "grounded-pinpoint", cpk: start };
}

function revokedIntegerBetween(parent: string, startTok: string, endTok: string): boolean {
  const from = Number(/^(\d+)/.exec(startTok)?.[1] ?? 0);
  const to = Number(/^(\d+)/.exec(endTok)?.[1] ?? 0);
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  for (let n = low; n <= high; n += 1) {
    if (isRevoked(`${parent}(${n})`)) return true;
  }
  return false;
}

/** FC-1 rule 3: exactly one reading in the tree is used. Both fail closed as ambiguous. Neither is graded as written, so it is nonexistent. */
function chooseReading(readings: string[], written: string | null, admitted: Set<string>, trees: TreeIndex): { cpk: string | null; code: RuleCode | null } {
  const existing = [...new Set(readings)].filter((reading) => {
    const ancestor = ancestorOf(reading, admitted);
    return Boolean(ancestor && trees.nodes.get(ancestor)?.has(reading));
  });
  if (existing.length === 1) return { cpk: existing[0], code: null };
  if (existing.length > 1) return { cpk: null, code: "ambiguous-tree" };
  return { cpk: written, code: null };
}

/** List and count rule (b): the unit of a count, normalised: lower case, single spaces, singular, abbreviations spelled out. */
function countUnit(rest: string): string | null {
  const match = UNIT.exec(rest) ?? GATED.exec(rest) ?? COUNT_NOUN.exec(rest);
  if (!match) return null;
  const unit = match[0].toLowerCase().replace(/\s+/g, " ");
  if (/^(?:%|per cent|percent)$/.test(unit)) return null;
  const spelled: Record<string, string> = { people: "person", persons: "person", secs: "second", sec: "second", mins: "minute", min: "minute", hrs: "hour", hr: "hour", mps: "mp", parties: "party" };
  return spelled[unit] ?? unit.replace(/s$/, "");
}

/** List and count rule (b): a plain count: 1 to 999, digits with no leading zero or a spelled-out cardinal, then a counted unit. */
function readCount(text: string, at: number): { value: number; unit: string; form: "digit" | "word" } | null {
  if (!boundary(text, at)) return null;
  const digits = /^([1-9]\d{0,2})(?![\d,.:/%A-Za-z])/.exec(text.slice(at));
  const cardinal = digits ? null : readCardinal(text, at);
  const value = digits ? Number(digits[1]) : cardinal?.value ?? null;
  const end = digits ? at + digits[0].length : cardinal?.end ?? at;
  if (value === null || value < 1 || value > 999) return null;
  const unit = countUnit(wordAfter(text, end));
  return unit ? { value, unit, form: digits ? "digit" : "word" } : null;
}

/**
 * B-1: a match in the section starts clean: at the start, or after a character that is not a letter or
 * digit and is not a digit separator (comma, point, colon, slash, hyphen or dash) written after a digit.
 */
function cleanLeft(source: string, at: number): boolean {
  if (at === 0) return true;
  if (/[0-9A-Za-z]/.test(source[at - 1])) return false;
  return !(/[,.:/\-\u2013\u2014]/.test(source[at - 1]) && at >= 2 && /\d/.test(source[at - 2]));
}

/** B-1: a match in the section ends clean: at the end, or before a character that is not a letter or digit. */
function cleanRight(source: string, end: number): boolean {
  return end >= source.length || !/[0-9A-Za-z]/.test(source[end]);
}

/** B-2, B-3: the section bounds the match at [at, end) with a comparator, before it or after it. */
function boundedInSource(source: string, at: number, end: number): boolean {
  const before = source.slice(Math.max(0, at - 80), at).split(/\s+/).filter(Boolean).slice(-6).join(" ");
  const after = source.slice(at, end + 32);
  return COMPARATOR.test(before) || TRAILING_COMPARATOR.test(after);
}

/** B-1, B-2: the section has the phrase, letter case and spacing aside, with clean ends and no comparator bounding it. */
function phraseInText(source: string, phrase: string): boolean {
  const text = source.replace(/\s+/g, " ");
  const lower = text.toLowerCase();
  const wanted = phrase.toLowerCase();
  if (!wanted) return false;
  for (let at = lower.indexOf(wanted); at !== -1; at = lower.indexOf(wanted, at + 1)) {
    const end = at + wanted.length;
    if (cleanLeft(text, at) && cleanRight(text, end) && !boundedInSource(text, at, end)) return true;
  }
  return false;
}

// Words and signs that bound a count rather than state it (list and count rule (b)).
const COMPARATOR = /(?:\b(?:fewer|less|more|most|least|up\s+to|within|later|earlier|about|around|approximately|roughly|nearly|almost|beyond|over|under|above|below|exceed\w*|excess|maximum|minimum|max|min|until|before|after|between|than|only|just|upwards|plus)\b|[<>≤≥~±+])/i;
// Words after a count in the section that bound it (list and count rule (b), B-3).
const TRAILING_COMPARATOR = /\bor\s+(?:more|fewer|less|over|under|above|greater|longer|later|earlier)\b|\band\s+(?:over|above|upwards)\b/i;
// L-1: a clock time, in digits or words, anywhere in a gloss.
const CLOCK_TIME = /(?:\b\d{1,2}(?:[.:]\d{2})?\s*(?:a\.?m\b\.?|p\.?m\b\.?)|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:[\s-]+(?:fifteen|thirty|forty[\s-]five))?\s*(?:a\.?m\b\.?|p\.?m\b\.?|o['\u2019]clock\b)|\b\d{1,2}\s*o['\u2019]clock\b|\b(?:noon|midday|midnight)\b|\bhalf\s+past\b|\bquarter\s+(?:past|to)\b|\b\d{1,2}[.:]\d{2}\b)/i;
// Fractions and majorities are withheld after a label, like percentages (list and count rule (b)).
const FRACTION = /\/|majority|thirds|half|halves|quarters|fifths/i;

// ---------------------------------------------------------------------------------------------------------------
// B-match: one shared count check for a prose claim and a bracket gloss (L-15). It reads section text, so it
// lives beside the bracket count check and is the only count rule either path uses.
// ---------------------------------------------------------------------------------------------------------------

/** One sentence of section text, the paragraph (with its lead-in chain) that holds it, and the lead-in's length. */
export type SectionSentence = { sentence: string; paragraph: string; lead: number };

// Words before a full stop that do not end a sentence.
const BM_ABBREVIATIONS = new Set(["eg", "ie", "etc", "cf", "cl", "cls", "para", "paras", "approx", "sch", "pt", "ss", "app", "appx", "viz", "hon", "rt", "pp", "ch", "art", "no", "nos", "dr", "mr", "mrs", "ms", "st", "vs", "al", "so", "sos", "sr", "vol"]);
// A list or subsection marker at the start of a line: (1), (2A), (a), (ba), (iv).
const BM_MARKER = /^\(([0-9]+[A-Z]*|[a-z]{1,4})\)\s*/;
const BM_ROMAN = /^(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/;

function bmMarkerLevel(marker: string, stack: Array<{ level: number }>): number {
  if (/^\d/.test(marker)) return 1;
  if (BM_ROMAN.test(marker) && stack.some((entry) => entry.level === 2)) return 3;
  return 2;
}

/** Split one line into sentences. A bracket, a parenthesis or a quotation is never split. */
function bmSplitLine(line: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let from = 0;
  for (let at = 0; at < line.length; at += 1) {
    const ch = line[at];
    if (ch === "(" || ch === "[") depth += 1;
    else if ((ch === ")" || ch === "]") && depth > 0) depth -= 1;
    else if (ch === "\u201c") quoted = true;
    else if (ch === "\u201d") quoted = false;
    else if (ch === "\"") quoted = !quoted;
    if (depth > 0 || quoted || !/[.?!]/.test(ch)) continue;
    if (!/^\s+[A-Z0-9(\u201c"[]/.test(line.slice(at + 1))) continue;
    if (ch === ".") {
      const word = /([A-Za-z][A-Za-z.]*)$/.exec(line.slice(from, at))?.[1] ?? "";
      const bare = word.replace(/\./g, "").toLowerCase();
      if (bare.length === 1 || BM_ABBREVIATIONS.has(bare)) continue;
    }
    out.push(line.slice(from, at + 1).trim());
    from = at + 1;
  }
  const tail = line.slice(from).trim();
  if (tail) out.push(tail);
  return out;
}

/**
 * B-match (QA Q1, sentence rule): section text as sentences. A line break is a hard break and the line-start marker is
 * dropped. A list item is its own sentence; the lead-in chain that introduces it (a line ending ":" or a dash)
 * is carried into it, so the lead-in's qualifications, exceptions and numbers reach every item.
 */
export function segmentSectionText(text: string): SectionSentence[] {
  const out: SectionSentence[] = [];
  let stack: Array<{ level: number; text: string }> = [];
  for (const raw of String(text ?? "").replace(/\r/g, "").split("\n")) {
    const line = raw.replace(/[\u00a0\u202f\u2007\t]/g, " ").replace(/ {2,}/g, " ").trim();
    if (!line) continue;
    const marker = BM_MARKER.exec(line);
    const level = marker ? bmMarkerLevel(marker[1], stack) : 0;
    stack = stack.filter((entry) => entry.level < level);
    const body = marker ? line.slice(marker[0].length).trim() : line;
    const prefix = stack.map((entry) => entry.text).join(" ");
    const sentences = bmSplitLine(body);
    const paragraph = prefix ? `${prefix} ${body}` : body;
    for (const sentence of sentences) out.push({ sentence: prefix ? `${prefix} ${sentence}` : sentence, paragraph, lead: prefix ? prefix.length + 1 : 0 });
    const last = sentences[sentences.length - 1] ?? "";
    if (/[:\u2014\u2013]\s*$|\s-\s*$/.test(last)) stack.push({ level, text: last });
  }
  return out;
}

type BmCount = { value: number; unit: string; at: number; numberEnd: number; end: number };

/** By-value rule: a count at `at`, by value (digits and words are equal), with its unit. */
function bmCountAt(text: string, at: number): BmCount | null {
  if (!boundary(text, at) || !cleanLeft(text, at)) return null;
  const digits = /^([1-9]\d{0,2})(?![\d,.:/%A-Za-z])/.exec(text.slice(at));
  const cardinal = digits ? null : readCardinal(text, at);
  const value = digits ? Number(digits[1]) : cardinal?.value ?? null;
  const numberEnd = digits ? at + digits[0].length : cardinal?.end ?? at;
  if (value === null || value < 1 || value > 999) return null;
  const gap = /^\s+/.exec(text.slice(numberEnd))?.[0].length ?? 0;
  if (gap === 0) return null;
  const tail = text.slice(numberEnd + gap);
  const match = UNIT.exec(tail) ?? GATED.exec(tail) ?? COUNT_NOUN.exec(tail);
  const unit = countUnit(tail);
  if (!match || !unit) return null;
  if (/^[-'\u2019]/.test(tail.slice(match[0].length))) return null;
  return { value, unit, at, numberEnd, end: numberEnd + gap + match[0].length };
}

function bmCounts(text: string): BmCount[] {
  const out: BmCount[] = [];
  for (let at = 0; at < text.length; at += 1) {
    if (!/[0-9A-Za-z]/.test(text[at])) continue;
    const found = bmCountAt(text, at);
    if (!found) continue;
    out.push(found);
    at = found.end - 1;
  }
  return out;
}

/** Every number in the text, digits or a cardinal word, as spans. Ordinals are not numbers here (QA Q7). */
function bmNumbers(text: string): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (let at = 0; at < text.length; at += 1) {
    if (!boundary(text, at)) continue;
    const digits = /^\d+(?:[.,:]\d+)*/.exec(text.slice(at));
    if (digits) {
      out.push({ start: at, end: at + digits[0].length });
      at += digits[0].length - 1;
      continue;
    }
    if (!/[A-Za-z]/.test(text[at])) continue;
    const cardinal = readCardinal(text, at);
    if (cardinal) {
      out.push({ start: at, end: cardinal.end });
      at = cardinal.end - 1;
    }
  }
  return out;
}

// Words that may sit in a bound before a count. The bound is the run of these words that ends at the count.
const BM_BOUND_WORDS = new Set(["not", "no", "fewer", "less", "more", "most", "least", "at", "up", "to", "within", "later", "earlier", "than", "about", "around", "approximately", "roughly", "nearly", "almost", "beyond", "over", "under", "above", "below", "exceeding", "exceed", "exceeds", "excess", "in", "of", "maximum", "minimum", "max", "min", "until", "before", "after", "between", "only", "just", "upwards", "plus", "a", "the", "for", "greater", "lesser", "or", "equal", "exactly"]);
const BM_LEAD_FILLER = new Set(["a", "the", "of", "in", "for", "to"]);
// A bound written after the count. Leading whitespace, an optional comma, and whitespace are skipped in one pass.
const BM_TRAIL_BODY = /^(or\s+(?:more|fewer|less|over|under|above|greater|longer|later|earlier|thereabouts|so)|and\s+(?:over|above|upwards|more)|at\s+(?:the\s+)?(?:least|most)|as\s+a\s+(?:minimum|maximum)|at\s+a\s+(?:minimum|maximum))\b/i;
// Count rule 6: a qualifying tail that lets the House or another body fix a different value.
const BM_SUCH_TAIL = /\bsuch\s+(?:other|longer|shorter|lesser|later|earlier|further)\b/i;

/** Same-bound rule: the bound written before the count at `at`, as lower-case words ("" when there is none). */
function bmBoundBefore(text: string, at: number): { phrase: string; start: number } {
  const words: Array<{ word: string; index: number }> = [];
  let pos = at;
  for (let step = 0; step < 6; step += 1) {
    const match = /([A-Za-z]+|[<>\u2264\u2265~\u00b1+])\s*$/.exec(text.slice(0, pos));
    if (!match || match.index + match[0].length !== pos) break;
    if (match[0].length === match[1].length && pos !== at) break;
    const word = match[1].toLowerCase();
    if (!BM_BOUND_WORDS.has(word) && !/^[<>\u2264\u2265~\u00b1+]$/.test(word)) break;
    words.unshift({ word, index: match.index });
    pos = match.index;
  }
  while (words.length > 0 && BM_LEAD_FILLER.has(words[0].word)) words.shift();
  const phrase = words.map((entry) => entry.word).join(" ");
  if (!phrase || !COMPARATOR.test(phrase)) return { phrase: "", start: at };
  return { phrase, start: words[0].index };
}

function skipWhitespaceComma(text: string): number {
  let index = 0;
  while (index < text.length && isJsWhitespace(text.charCodeAt(index))) index += 1;
  if (text[index] === ",") index += 1;
  while (index < text.length && isJsWhitespace(text.charCodeAt(index))) index += 1;
  return index;
}

function bmTrail(text: string, end: number): { phrase: string; length: number } {
  const slice = text.slice(end);
  const at = skipWhitespaceComma(slice);
  const match = BM_TRAIL_BODY.exec(slice.slice(at));
  return match ? { phrase: match[1].toLowerCase().replace(/\s+/g, " "), length: at + match[0].length } : { phrase: "", length: 0 };
}

/** The whole bound of a count: before and after, as one string to compare (same-bound rule: identical words only). */
function bmBound(text: string, count: BmCount): string {
  return `${bmBoundBefore(text, count.at).phrase}|${bmTrail(text, count.end).phrase}`;
}

// B-match negation list, with formerly, previously and no longer (D §3c, scope note §3). "not" in a bound counts.
const BM_NEGATION = /\b(?:not|no|never|none|neither|nor|nothing|unless|except|excepting|without|cannot|notwithstanding|despite|formerly|previously)\b|\bother\s+than\b|\bbut\s+for\b|\bapart\s+from\b|\bsubject\s+to\b|\bonly\s+if\b|\bprovided\s+that\b|\binstead\s+of\b|\brather\s+than\b|\bexclud(?:e|es|ed|ing)\b|\bno\s+longer\b|n['\u2019]t\b/i;

function bmNegated(text: string): boolean {
  return BM_NEGATION.test(text.replace(/\bNo\.(?=\s*\d)/g, "   "));
}

// A comparator bound: "not" opens a bound, not a negation, only in these phrases written immediately before a
// count ("not more than 60 working days").
const BM_BOUND_COMPARATORS = ["later", "earlier", "more", "less"];
const BM_BOUND_NOT_BEFORE = new RegExp(String.raw`\bnot\s+(?:${BM_BOUND_COMPARATORS.join("|")})\s+than\s+$`, "i");
const BM_BOUND_NOT_PHRASE = new RegExp(String.raw`^not (?:${BM_BOUND_COMPARATORS.join("|")}) than$`);

/** The text with only the "not" of each comparator bound blanked, so every other negator still counts. */
function bmMaskBoundNot(text: string): string {
  let out = text;
  for (const count of bmCounts(text)) {
    const match = BM_BOUND_NOT_BEFORE.exec(text.slice(0, count.at));
    if (match) out = out.slice(0, match.index) + "   " + out.slice(match.index + 3);
  }
  return out;
}

/** A count whose whole bound is one comparator bound phrase, with nothing written after the count. */
function bmComparatorBound(text: string, count: BmCount): boolean {
  return BM_BOUND_NOT_PHRASE.test(bmBoundBefore(text, count.at).phrase) && bmTrail(text, count.end).phrase === "";
}

/**
 * The own text of the sub-unit a pinpoint names, as its marked lines (a pinned label is checked against it for a
 * comparator bound only). A line with no marker is left out, so text outside the sub-unit never reaches the check.
 */
function bmSubUnitText(source: string, cpk: string): string {
  const pins = /^(?:SO \d+[A-Za-z]*|APP [A-F] cl \d+[A-Za-z]*)((?:\([0-9A-Za-z]+\))+)$/.exec(cpk)?.[1].slice(1, -1).split(")(") ?? [];
  if (pins.length === 0) return "";
  const out: string[] = [];
  let stack: Array<{ level: number; marker: string }> = [];
  for (const raw of String(source ?? "").replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    const marker = BM_MARKER.exec(line);
    if (!marker) continue;
    const level = bmMarkerLevel(marker[1], stack);
    stack = [...stack.filter((entry) => entry.level < level), { level, marker: marker[1] }];
    if (pins.every((pin, index) => stack[index]?.marker === pin)) out.push(line);
  }
  return out.join("\n");
}

// A missing limit: a claim with no count that restates a cited sentence carrying a comparator bound has dropped the
// limit. "Restates": at least this share of the sentence content words (stopwords, the bound and its count removed)
// is in the claim, and no sentence of the cited text matches better. Fixed here and pinned by a test.
const BM_RESTATE_SHARE = 0.6;
// Pinned bounds and missing limits read Standing Order and Appendix clause units, whose text can carry such a bound.
const BM_BOUND_UNIT_KINDS = new Set(["standing_order", "appendix"]);
const BM_RESTATE_STOPWORDS = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "by", "for", "from", "with", "as", "into", "under", "it", "its", "this", "that", "these", "those", "which", "who", "whom", "whose", "is", "are", "was", "were", "be", "been", "being", "has", "have", "had", "do", "does", "must", "may", "shall", "will", "can", "could", "would", "should", "any", "all", "each", "every", "such", "so", "sr", "standing", "order", "orders"]);

function bmContentWords(text: string): Set<string> {
  const words = text.toLowerCase().replace(/[\u2018\u2019]/g, "\x27").replace(/\x27s\b/g, "").split(/[^a-z]+/);
  return new Set(words.filter((word) => word.length > 1 && !BM_RESTATE_STOPWORDS.has(word)));
}

function bmShare(sentenceWords: Set<string>, claimWords: Set<string>): number {
  if (sentenceWords.size === 0) return 0;
  return [...sentenceWords].filter((word) => claimWords.has(word)).length / sentenceWords.size;
}

/** The claim (labels masked, no count left) restates a sentence of a cited unit that carries a comparator bound. */
function bmMissingLimit(masked: string, labels: GrammarMention[], authorities: CountCheckAuthority[], admitted: Set<string>): boolean {
  const claimWords = bmContentWords(masked);
  for (const label of labels) {
    if (!BM_BOUND_UNIT_KINDS.has(label.kind) || label.status !== "grounded" || label.cpk === null) continue;
    const cpk = label.cpk;
    const owners = authorities.filter((authority) => {
      const key = labelToCpk(authority.citationLabel);
      return authority.documentCorpus !== "speakers_rulings" && (key === cpk || (key !== null && key === ancestorOf(cpk, admitted)));
    });
    const whole = owners.map((authority) => authority.sectionContent ?? "").join("\n");
    const text = cpk.includes("(") ? bmSubUnitText(whole, cpk) : whole;
    let best = 0;
    let bounded = 0;
    for (const { sentence } of segmentSectionText(text)) {
      let stripped = sentence;
      let hasBound = false;
      for (const count of bmCounts(sentence)) {
        if (!bmComparatorBound(sentence, count)) continue;
        hasBound = true;
        const start = bmBoundBefore(sentence, count.at).start;
        stripped = stripped.slice(0, start) + " ".repeat(count.end - start) + stripped.slice(count.end);
      }
      const share = bmShare(bmContentWords(stripped), claimWords);
      best = Math.max(best, share);
      if (hasBound) bounded = Math.max(bounded, share);
    }
    if (bounded >= BM_RESTATE_SHARE && bounded === best) return true;
  }
  return false;
}

// A range or an alternative: another number joined to the count.
const BM_NUM_WORD = String.raw`(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|hundred)`;
const BM_RANGE_AFTER = new RegExp(String.raw`^\s*(?:to|or|and|-|\u2013|\u2014)\s*${BM_NUM_WORD}\b`, "i");

// Strict anchor rule: an anchor after the count (what the period runs from) and a procedural condition are qualifications.
const BM_ANCHOR_BODY = /^((?:of|from|after|following|commencing|since|before)\b[^,;:.\u2014\u2013]*)/i;
const BM_LEAD_CONDITION = /^((?:if|when|where|once|after|before|following|on|upon|during|while|until|for\s+the\s+purposes?\s+of|in\s+the\s+case\s+of)\b[^,;:\u2014\u2013]*)/i;
// A period scope after the count ("in the calendar year", "in each session") is an anchor too.
const BM_PERIOD_BODY = /^((?:in|during|per)\s+(?:(?:the|each|any|a|every|that|one)\s+)?(?:(?:calendar|financial|parliamentary)\s+)?(?:year|session|term|parliament)\b)/i;
// Count rule (d): a restrictive referent word in the words that lead up to the count.
const BM_REFERENT = /\b(?:other|remaining|such)\b/gi;
const BM_INLINE_CONDITION = /\b(?:after\s+consultation\s+with|by\s+order\s+of|on\s+the\s+motion\s+of|with\s+the\s+(?:leave|agreement|consent)\s+of|at\s+the\s+request\s+of|on\s+the\s+recommendation\s+of|if\s+requested|by\s+leave)\b[^,;:.\u2014\u2013]*/gi;

/** Lower case, numbers as digits, words only: the form in which a qualification is looked for in a claim. */
function bmPlain(text: string): string {
  return ` ${bmDigits(text).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
}

/** Strict anchor rule: the anchor and conditions of the source sentence a claim must keep, word for word. */
function bmQualifications(sentence: string, found: { end: number }): string[] {
  const out: string[] = [];
  const after = sentence.slice(found.end + bmTrail(sentence, found.end).length);
  const anchorAt = skipWhitespaceComma(after);
  const anchor = BM_ANCHOR_BODY.exec(after.slice(anchorAt));
  if (anchor) out.push(anchor[1]);
  const period = BM_PERIOD_BODY.exec(after.slice(anchorAt));
  if (period) out.push(period[1]);
  const lead = BM_LEAD_CONDITION.exec(sentence.trim());
  if (lead) out.push(lead[1]);
  for (const match of sentence.matchAll(BM_INLINE_CONDITION)) out.push(match[0]);
  return out.map((text) => bmPlain(text)).filter((text) => text.trim().length > 0);
}

export type CountFailure =
  | "clock" | "fraction" | "percent" | "unitless" | "two_values" | "uncited" | "no_label" | "sr" | "pinned"
  | "ungrounded" | "no_source" | "negated" | "no_match" | "many_match" | "bounded" | "range" | "other_number" | "tail"
  | "qualification" | "referent" | "missing_limit";

/**
 * B-match, source side: the count is in exactly one sentence of the section and once in it; that sentence
 * has no other number (one-number rule) and no range; its bound is the claim's bound word for word (same-bound rule); it has no
 * qualifying tail the claim drops (tail rule); neither it nor its paragraph is negated; and the claim keeps, word for
 * word, the anchor after the count and every procedural condition of the sentence (strict anchor rule).
 */
function bmSourceFailure(source: string, count: { value: number; unit: string; at: number }, claimBound: string, claimText: string): CountFailure | null {
  const claimTail = BM_SUCH_TAIL.test(claimText);
  const same = (found: BmCount) => found.value === count.value && found.unit === count.unit;
  const hits = segmentSectionText(source).filter((entry) => bmCounts(entry.sentence).some(same));
  if (hits.length === 0) return "no_match";
  if (hits.length > 1) return "many_match";
  const { sentence, paragraph, lead } = hits[0];
  const matches = bmCounts(sentence).filter(same);
  if (matches.length !== 1) return "many_match";
  const found = matches[0];
  if (BM_RANGE_AFTER.test(sentence.slice(found.end)) || BM_RANGE_AFTER.test(sentence.slice(found.numberEnd))) return "range";
  if (bmNumbers(sentence).some((span) => span.end <= found.at || span.start >= found.numberEnd)) return "other_number";
  if (bmBound(sentence, found) !== claimBound) return "bounded";
  // An unbounded claim count also needs a source with no comparator in the six words before it or a trailing one (B-2, B-3).
  if (claimBound === "|" && boundedInSource(sentence, found.at, found.end)) return "bounded";
  if (BM_SUCH_TAIL.test(sentence) && !claimTail) return "tail";
  if (bmNegated(bmMaskBoundNot(sentence)) || bmNegated(bmMaskBoundNot(paragraph))) return "negated";
  const claim = bmPlain(claimText);
  if (bmQualifications(sentence, found).some((qualification) => !claim.includes(qualification))) return "qualification";
  // Count rule (d): the words attached to the count ("Each other member: 5 minutes") carry the same restrictive
  // referent words (other, remaining, such) in the claim and in the source sentence, lead-in aside.
  if (bmReferents(claimText.slice(0, count.at)) !== bmReferents(sentence.slice(lead, found.at))) return "referent";
  return null;
}

/**
 * The restrictive referent words attached to a count, lower case and sorted, as one key: the last four words
 * before it once its bound words ("for up to") are set aside.
 */
function bmReferents(textBefore: string): string {
  const words = textBefore.split(/\s+/).filter(Boolean);
  while (words.length > 0 && BM_BOUND_WORDS.has(words[words.length - 1].replace(/[^A-Za-z]/g, "").toLowerCase())) words.pop();
  return [...words.slice(-4).join(" ").matchAll(BM_REFERENT)].map((match) => match[0].toLowerCase()).sort().join(" ");
}

/** Digits and number words compare by value (by-value rule): each cardinal word becomes its digits. */
function bmDigits(text: string): string {
  let out = "";
  for (let at = 0; at < text.length; at += 1) {
    const cardinal = /[A-Za-z]/.test(text[at]) && boundary(text, at) ? readCardinal(text, at) : null;
    if (cardinal) {
      out += String(cardinal.value);
      at = cardinal.end - 1;
      continue;
    }
    out += text[at];
  }
  return out;
}

/** B-match / L-15: a bracket gloss count, checked against its label's section by the same rule as prose. */
function glossCountFailure(source: string, phrase: string): CountFailure | null {
  const counts = bmCounts(phrase);
  if (counts.length !== 1) return "no_match";
  return bmSourceFailure(source, counts[0], bmBound(phrase, counts[0]), phrase);
}

const BM_LABEL_KINDS = new Set(["standing_order", "speakers_ruling", "appendix", "appendix_note"]);
const BM_MASK_KINDS = new Set([...BM_LABEL_KINDS, "edition_qualifier", "instrument_title"]);
// Clock-time rule and fractions in prose: any clock time, a word fraction ("half", count rule 4) or N/M read as a fraction.
const BM_WORD_FRACTION = /\b(?:half|halves|thirds|quarters|fifths|two-thirds|one-third|one-half|three-quarters|a\s+third\s+of|a\s+quarter\s+of)\b/i;
const BM_PERCENT = /\d\s*%|\bper\s*cent\b|\bpercent\b/i;
const BM_CUE_BEFORE = /(?:\bSR|\brulings?|\bSpeakers?['\u2019]?\s+rulings?)\s*$/i;
const BM_CUE_LIST_BEFORE = /(?:\bSR|\brulings?)\s*\d{1,3}\s*\/\s*\d{1,3}(?:\s*(?:,|\band\b|\bor\b|&)\s*\d{1,3}\s*\/\s*\d{1,3})*\s*(?:,|\band\b|\bor\b|&)\s*$/i;
// A cheap screen: no digit and no number, fraction or clock word means no count can be in the text.
const BM_SCREEN = /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|half|halves|thirds|quarters|fifths|noon|midday|midnight|percent|cent)\b/i;

function bmMask(text: string, spans: Array<{ start: number; end: number }>): string {
  let out = text;
  for (const span of spans) out = out.slice(0, span.start) + " ".repeat(Math.max(0, span.end - span.start)) + out.slice(span.end);
  return out;
}

/**
 * A bare N/M in prose with no ruling cue and N below M reads as a fraction in a claim (FA-N3 side, pc-f04).
 * N/M alone in its own bracket ("[2/9]") is a ruling label, as labelBareRulings writes it. A later member of a
 * ruling list ("SR 2/3 and 2/4", "SR 2/3, 2/4 and 3/1") carries the list's cue.
 */
function bmBareFraction(sentence: string, dates: Array<{ start: number; end: number }> = []): boolean {
  for (const match of sentence.matchAll(/(?<![\d/])(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])/g)) {
    const at = match.index ?? 0;
    if (dates.some((span) => at >= span.start && at < span.end)) continue;
    if (/\[\s*$/.test(sentence.slice(0, at)) && /^\s*\]/.test(sentence.slice(at + match[0].length))) continue;
    const before = sentence.slice(0, at);
    if (Number(match[1]) < Number(match[2]) && !BM_CUE_BEFORE.test(before) && !BM_CUE_LIST_BEFORE.test(before)) return true;
  }
  return false;
}

// Date rule: N/M is a date, not a fraction, only on date evidence: a D/M/Y triple, a four-digit second number,
// or "on" or "dated" just before it. A bare N/M with no such evidence is still a fraction.
const BM_DATE = /(?<![\d/])\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*\d{2,4}(?![\d/])|(?<![\d/])\d{1,2}\s*\/\s*\d{4}(?![\d/])|\b(?:on|dated)\s+\d{1,2}\s*\/\s*\d{1,2}(?![\d/])/gi;

function bmDates(text: string): Array<{ start: number; end: number }> {
  return [...text.matchAll(BM_DATE)].map((match) => {
    const start = (match.index ?? 0) + match[0].search(/\d/);
    return { start, end: (match.index ?? 0) + match[0].length };
  });
}

/** The clause breaks of a sentence (B-match clause rule): ; : dashes, ", but/while/whereas", ", and" before a label, and bracket ends. */
function bmClauseBreaks(sentence: string, labels: GrammarMention[], brackets: Array<{ start: number; end: number }>): number[] {
  const masked = bmMask(sentence, brackets.map((bracket) => ({ start: bracket.start, end: bracket.end })));
  const breaks: number[] = [];
  for (const match of masked.matchAll(/;|:|\s[-\u2013\u2014]\s|\u2014|,\s+(?:but|while|whereas)\b/g)) breaks.push(match.index ?? 0);
  for (const match of masked.matchAll(/,\s+and\s+/g)) {
    const at = (match.index ?? 0) + match[0].length;
    if (labels.some((label) => label.where === "prose" && label.start >= at && label.start <= at + 30)) breaks.push(match.index ?? 0);
  }
  for (const bracket of brackets) if (!/^\s*\[/.test(sentence.slice(bracket.end))) breaks.push(bracket.end);
  return breaks.sort((a, b) => a - b);
}

/** Count-only bracket rule: a bracket whose only content is a count (or fraction) and no label, such as "[40 working days]". */
export function isCountOnlyBracket(content: string): boolean {
  const inner = String(content ?? "").trim();
  if (!inner || !BM_SCREEN.test(inner)) return false;
  const assessed = assessCitations(`[${inner}]`, []);
  if (assessed.mentions.some((mention) => BM_LABEL_KINDS.has(mention.kind))) return false;
  return bmCounts(inner).length > 0 || BM_WORD_FRACTION.test(inner) || /\d\s*\/\s*\d/.test(inner);
}

export type CountCheckAuthority = { citationLabel: string; sectionContent?: string | null; documentCorpus?: string | null };

/**
 * B-match, claim side: the first reason a claim's counts cannot be served, or null when there is none.
 * Each sentence is checked on its own. A clock time, fraction or percentage withholds; so does a bounded number
 * with no unit (count rule 5), two values of one unit (L-15), a count with no label in its sentence, and a count
 * whose label (from its clause, then its sentence; otherwise none) is a ruling (ruling-label rule), pinned (B-5), not grounded
 * or has no section text. A negated claim sentence withholds, and the source side must pass bmSourceFailure.
 */
export function countClaimFailure(claimText: string, authorities: CountCheckAuthority[]): CountFailure | null {
  const text = String(claimText ?? "");
  if (!BM_SCREEN.test(text)) return null;
  const grammarAuthorities = authorities.map((authority) => ({ citationLabel: authority.citationLabel, sectionContent: authority.sectionContent ?? "" }));
  const admitted = new Set(authorities.map((authority) => labelToCpk(authority.citationLabel)).filter((cpk): cpk is string => cpk !== null));
  for (const line of text.split("\n")) {
    for (const sentence of bmSplitLine(line.trim())) {
      const failure = sentenceCountFailure(sentence, authorities, grammarAuthorities, admitted);
      if (failure) return failure;
    }
  }
  return null;
}

function sentenceCountFailure(sentence: string, authorities: CountCheckAuthority[], grammarAuthorities: GrammarAuthority[], admitted: Set<string>): CountFailure | null {
  if (!BM_SCREEN.test(sentence)) return null;
  const assessed = assessCitations(sentence, grammarAuthorities);
  const labels = assessed.mentions.filter((mention) => BM_LABEL_KINDS.has(mention.kind));
  const dates = bmDates(sentence);
  const masked = bmMask(bmMask(sentence, assessed.mentions.filter((mention) => BM_MASK_KINDS.has(mention.kind))), dates);
  if (CLOCK_TIME.test(masked)) return "clock";
  if (BM_WORD_FRACTION.test(masked) || /\d\s*\/\s*\d/.test(masked) || bmBareFraction(sentence, dates) || /\b\d+\s*\/\s*\d+\s+majority\b/i.test(sentence)) return "fraction";
  if (BM_PERCENT.test(masked)) return "percent";
  const counts = bmCounts(masked);
  const inCount = (span: { start: number; end: number }) => counts.some((count) => span.start >= count.at && span.end <= count.numberEnd);
  for (const span of bmNumbers(masked)) {
    if (inCount(span)) continue;
    if (bmBoundBefore(masked, span.start).phrase) return "unitless";
  }
  if (counts.length === 0) return bmMissingLimit(masked, labels, authorities, admitted) ? "missing_limit" : null;
  const values = new Map<string, Set<number>>();
  for (const count of counts) values.set(count.unit, new Set([...(values.get(count.unit) ?? []), count.value]));
  if ([...values.values()].some((set) => set.size > 1)) return "two_values";
  if (labels.length === 0) return "uncited";
  if (bmNegated(bmMaskBoundNot(masked))) return "negated";
  const brackets = assessed.brackets.map((bracket) => ({ start: bracket.start, end: bracket.end }));
  const breaks = bmClauseBreaks(sentence, labels, brackets);
  const clauseOf = (position: number) => breaks.filter((at) => at < position).length;
  const keyOf = (mention: GrammarMention) => mention.cpk ?? mention.ref;
  // Two unit labels in one clause are one authority only when one is an ancestor of the other (SO 256 and
  // SO 256(1)); the claim then resolves to the most specific unit. Otherwise there is no single label.
  let chained = false;
  const unique = (mentions: GrammarMention[]) => {
    const keys = [...new Set(mentions.map(keyOf))];
    const key = keys.length === 1 ? keys[0] : keys.find((candidate) => keys.every((other) => other === candidate || candidate.startsWith(`${other}(`)));
    if (key === undefined) return null;
    if (keys.length > 1) chained = true;
    return mentions.find((mention) => keyOf(mention) === key) ?? null;
  };
  // A ruling number whose own text does not hold the count is not a label for it, while another label remains.
  const holds = (mention: GrammarMention, count: BmCount) => mention.kind !== "speakers_ruling" || authorities.some((authority) =>
    labelToCpk(authority.citationLabel) === mention.cpk && bmCounts(authority.sectionContent ?? "").some((found) => found.value === count.value && found.unit === count.unit));
  const counted = (mentions: GrammarMention[], count: BmCount) => {
    const kept = mentions.filter((mention) => holds(mention, count));
    return kept.length > 0 ? kept : mentions;
  };
  for (const count of counts) {
    chained = false;
    const bracket = brackets.find((span) => span.start < count.at && count.end <= span.end);
    const label = bracket
      ? [...labels].reverse().find((mention) => mention.start > bracket.start && mention.start < count.at) ?? null
      : unique(counted(labels.filter((mention) => clauseOf(mention.start) === clauseOf(count.at)), count)) ?? unique(counted(labels, count));
    if (!label) return "no_label";
    if (label.kind === "speakers_ruling") return "sr";
    const pinned = label.code === "grounded-pinpoint" || (label.cpk !== null && label.cpk.includes("("));
    // A pinned label serves only a comparator bound, or any count when it is the most specific label of an
    // ancestor chain, checked against the pinned sub-unit alone.
    const subUnit = pinned && BM_BOUND_UNIT_KINDS.has(label.kind) && label.status === "grounded" && label.cpk !== null && (chained || bmComparatorBound(masked, count));
    if (pinned && !subUnit) return "pinned";
    if (label.status !== "grounded" || label.cpk === null) return "ungrounded";
    const cpk = label.cpk;
    const owners = authorities.filter((authority) => {
      const key = labelToCpk(authority.citationLabel);
      return key === cpk || (key !== null && key === ancestorOf(cpk, admitted));
    });
    if (owners.some((authority) => authority.documentCorpus === "speakers_rulings")) return "sr";
    const whole = owners.map((authority) => authority.sectionContent ?? "").join("\n");
    const source = subUnit ? bmSubUnitText(whole, cpk) : whole;
    if (subUnit && !source.trim()) return "pinned";
    if (!source.trim()) return "no_source";
    const failure = bmSourceFailure(source, count, bmBound(masked, count), sentence);
    if (failure) return failure;
  }
  return null;
}

function isAsciiWordCode(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

/** The edges `/^(?:[\s(,;&]|and\b|or\b)+|[\s),;.]+$/gi` removes. One pass from each end. */
export function stripCountPhraseEdges(phrase: string): string {
  let start = 0;
  let end = phrase.length;
  const leadChar = (index: number) => {
    const code = phrase.charCodeAt(index);
    const ch = phrase[index];
    return isJsWhitespace(code) || ch === "(" || ch === "," || ch === ";" || ch === "&";
  };
  const wordAt = (index: number, word: string) => {
    if (phrase.slice(index, index + word.length).toLowerCase() !== word) return false;
    const after = index + word.length;
    return after >= phrase.length || !isAsciiWordCode(phrase.charCodeAt(after));
  };
  while (start < end) {
    if (leadChar(start)) { start += 1; continue; }
    if (wordAt(start, "and")) { start += 3; continue; }
    if (wordAt(start, "or")) { start += 2; continue; }
    break;
  }
  while (end > start) {
    const code = phrase.charCodeAt(end - 1);
    const ch = phrase[end - 1];
    if (!(isJsWhitespace(code) || ch === ")" || ch === "," || ch === ";" || ch === ".")) break;
    end -= 1;
  }
  return phrase.slice(start, end);
}

/**
 * List and count rule (b): a count inside a citation bracket (a gloss or a bare member) is served only when the section
 * text of the label it follows has the same count, in the same form and unit. When the count is written
 * with other words, the whole phrase must appear verbatim (spacing and letter case aside) in that section. A comparator,
 * a fraction or majority, a count in a nested bracket, a count before any label, or no section text is
 * residue, and so is a count the section only bounds with a comparator. A bracket opened inside an
 * unclosed citation bracket is nested, so its count is residue too. A count after a label that pins a
 * subsection is residue (B-5), and so is any clock time in a labelled bracket (L-1). A bracket with no
 * citation that is not nested keeps main's grading.
 */
function checkCounts(text: string, start: number, end: number, parts: Array<{ item: Item; graded: { status: PartStatus; code: RuleCode; cpk: string | null } }>, admitted: Set<string>, texts: Map<string, string>, nestedIn: boolean): void {
  if (!nestedIn && !parts.some((part) => part.item.cpk && part.item.kind !== "quantity")) return;
  parts.forEach((part, index) => {
    if (part.graded.code !== "quantity") return;
    const written = text.slice(part.item.textStart, part.item.textEnd);
    const label = [...parts.slice(0, index)].reverse().find((before) => before.item.cpk && before.item.kind !== "quantity");
    const cpk = label && label.graded.status === "grounded" ? label.graded.cpk : null;
    // B-5: a label that pins a subsection is not checked against the whole section (subsection text is v1.x).
    const pinned = label !== undefined && (label.graded.code === "grounded-pinpoint" || (cpk !== null && cpk.includes("(")));
    const source = cpk ? texts.get(ancestorOf(cpk, admitted) ?? cpk) ?? "" : "";
    const count = readCount(text, part.item.textStart);
    const next = parts[index + 1]?.item.textStart ?? end;
    const phrase = stripCountPhraseEdges(text.slice(label ? label.item.textEnd : part.item.textStart, next)).replace(/\s+/g, " ");
    const bare = phrase === written.trim().replace(/\s+/g, " ");
    // By-value rule: digits and number words are equal by value, in the verbatim check too.
    const verbatim = phraseInText(bmDigits(source), bmDigits(phrase));
    const opened = text.slice(start, part.item.textStart);
    const nested = (opened.match(/\(/g)?.length ?? 0) - (opened.match(/\)/g)?.length ?? 0) > 1;
    const plain = !FRACTION.test(written) && !FRACTION.test(phrase) && !CLOCK_TIME.test(phrase) && !nested && !pinned;
    // L-15 (gloss rule): the gloss count passes the same B-match rule as a prose count, so a comparator serves only
    // when the section bounds the count with the same words (same-bound rule, r22e item 9).
    if (plain && count && source && (bare || verbatim) && glossCountFailure(source, bare ? written : phrase) === null) return;
    part.graded = { status: "ungrounded", code: "ungrounded-residue", cpk: null };
  });
  // L-1: a clock time in a labelled bracket is residue even when no part reads it as a count.
  const clock = CLOCK_TIME.exec(text.slice(start, end));
  if (!clock) return;
  const clockStart = start + clock.index;
  const clockEnd = clockStart + clock[0].length;
  const covering = parts.find((part) => part.item.textStart <= clockStart && part.item.textEnd >= clockEnd && !(part.item.cpk && part.item.kind !== "quantity"));
  if (covering) {
    covering.graded = { status: "ungrounded", code: "ungrounded-residue", cpk: null };
    return;
  }
  if (parts.some((part) => part.graded.code === "ungrounded-residue" && part.item.textStart <= clockStart && part.item.textEnd >= clockStart)) return;
  parts.push({ item: makeItem({ kind: "unresolvable", ref: clock[0], residue: true, textStart: clockStart, textEnd: clockEnd }), graded: { status: "ungrounded", code: "ungrounded-residue", cpk: null } });
}

function gradeItem(item: Item, admitted: Set<string>, trees: TreeIndex, tags: Set<string>, where: "bracket" | "prose"): { status: PartStatus; code: RuleCode; cpk: string | null } {
  if (item.pinRange) return gradePinRange(item, admitted, trees);
  if (item.quantity) return { status: "not_citation", code: "quantity", cpk: null };
  if (item.editorial) return { status: "not_citation", code: "neutral", cpk: null };
  if (item.notHeld) return { status: "ungrounded", code: "ungrounded-not-held", cpk: null };
  if (item.title && !item.superseded) return { status: "not_citation", code: "neutral", cpk: null };
  if (item.title && item.superseded) return { status: "ungrounded", code: "ungrounded-superseded", cpk: null };
  if (item.open) return { status: "ungrounded", code: "ungrounded-open-range", cpk: null };
  if (item.slash) return { status: "ungrounded", code: "ungrounded-misattributed", cpk: null };
  if (item.range && item.kind === "standing_order") return { status: "ungrounded", code: "ungrounded-range", cpk: null };
  if (item.range && item.kind === "speakers_ruling") return { status: "ungrounded", code: "deferred-ruling-index", cpk: item.cpk };
  if (item.residue || item.kind === "unresolvable") return { status: "ungrounded", code: "ungrounded-residue", cpk: null };
  if (item.yearBound) return { status: "ungrounded", code: "ungrounded-edition", cpk: item.cpk };
  if (item.kind === "speakers_ruling" && item.pins) return { status: "ungrounded", code: "deferred-ruling-index", cpk: item.cpk };
  if (item.ref.startsWith("SO ") && item.ref.includes("..")) {
    const span = /^SO (\d+)\.\.(\d+)$/.exec(item.ref);
    if (span) {
      const from = Number(span[1]);
      const to = Number(span[2]);
      const members: string[] = [];
      let all = true;
      for (let n = from; n <= to; n += 1) {
        const key = `SO ${n}`;
        if (!admitted.has(key)) all = false;
        else members.push(key);
      }
      if (all) {
        item.spanMembers = members;
        return { status: "grounded", code: "grounded", cpk: null };
      }
      return { status: "ungrounded", code: "ungrounded-not-admitted", cpk: null };
    }
  }
  if (item.cpkReadings) {
    const chosen = chooseReading(item.cpkReadings, item.cpk, admitted, trees);
    if (chosen.code) return { status: "ungrounded", code: chosen.code, cpk: null };
    item.cpk = chosen.cpk;
    item.ref = chosen.cpk ?? item.ref;
  }
  const cpk = item.cpk;
  if (!cpk) return { status: "ungrounded", code: "ungrounded-residue", cpk: null };
  if (item.kind === "appendix_note" && cpk !== "APP A note") {
    return { status: "ungrounded", code: "ungrounded-nonexistent", cpk };
  }
  if (isRevoked(cpk)) return { status: "ungrounded", code: "ungrounded-revoked", cpk };
  if (admitted.has(cpk)) {
    if (item.year && !item.yearBound) return { status: "grounded", code: "grounded", cpk };
    return { status: "grounded", code: "grounded", cpk };
  }
  const ancestor = ancestorOf(cpk, admitted);
  if (!ancestor || ancestor === cpk) {
    if (item.suffixStart !== null && where === "prose" && tags.has("deferred-Q5")) {
      return { status: "ungrounded", code: "deferred-Q5", cpk };
    }
    if (where === "bracket" && tags.has("deferred-quote")) return { status: "ungrounded", code: "deferred-quote", cpk };
    return { status: "ungrounded", code: "ungrounded-not-admitted", cpk };
  }
  if (item.kind === "appendix_note") return { status: "ungrounded", code: "ungrounded-nonexistent", cpk };
  if (trees.unknown.has(ancestor)) return { status: "ungrounded", code: "unknown-tree", cpk };
  const nodes = trees.nodes.get(ancestor);
  if (!nodes) return { status: "ungrounded", code: "unknown-tree", cpk };
  if (nodes.has(cpk)) return { status: "grounded", code: "grounded-pinpoint", cpk };
  const parent = cpk.replace(/\([^()]+\)$/, "");
  if (AMBIGUOUS_PARENTS.has(parent) || AMBIGUOUS_PARENTS.has(ancestor)) {
    return { status: "ungrounded", code: "ambiguous-tree", cpk };
  }
  if (where === "bracket" && tags.has("deferred-quote")) return { status: "ungrounded", code: "deferred-quote", cpk };
  return { status: "ungrounded", code: "ungrounded-nonexistent", cpk };
}

function bracketClass(parts: Array<{ status: PartStatus }>): BracketClass {
  const grounded = parts.some((part) => part.status === "grounded");
  const ungrounded = parts.some((part) => part.status === "ungrounded");
  if (grounded && ungrounded) return "partial";
  if (grounded) return "grounded";
  if (ungrounded) return "ungrounded";
  return "not_citation";
}

function rowCode(codes: RuleCode[]): RuleCode {
  for (const code of ROW_PRECEDENCE) {
    if (codes.includes(code)) return code;
  }
  return "uncited";
}

function verdictOf(parts: Array<{ status: PartStatus }>): RowVerdict {
  const grounded = parts.some((part) => part.status === "grounded");
  const ungrounded = parts.some((part) => part.status === "ungrounded");
  if (grounded && !ungrounded) return "yes";
  if (grounded && ungrounded) return "partial";
  return "no";
}

const ROMAN_GLYPHS: Array<[number, string]> = [
  [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"],
  [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
];

function canonicalRoman(value: number): string {
  let rest = value;
  let out = "";
  for (const [amount, glyph] of ROMAN_GLYPHS) {
    while (rest >= amount) {
      out += glyph;
      rest -= amount;
    }
  }
  return out;
}

function romanValue(token: string): number | null {
  const lower = token.toLowerCase();
  if (!/^[ivxlcdm]+$/.test(lower)) return null;
  const digit: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let total = 0;
  let previous = 0;
  for (let index = lower.length - 1; index >= 0; index -= 1) {
    const value = digit[lower[index]] ?? 0;
    if (value < previous) total -= value;
    else {
      total += value;
      previous = value;
    }
  }
  if (total <= 0 || canonicalRoman(total) !== lower) return null;
  return total;
}

function buildTree(label: string, sectionContent: string): { nodes: Set<string>; revoked: string[] } {
  const cpk = labelToCpk(label) ?? label;
  const norm = normalizeGrammarTextStable(sectionContent).text;
  const nodes = new Set<string>([cpk]);
  const revoked = new Set<string>();
  const letterCounts = new Map<string, Map<string, number>>();
  const ambiguous = new Set<string>();
  let letterParent = cpk;
  let lastLetter: string | null = null;
  let letterHost: string | null = null;
  let romanOpen = false;
  let lastRoman = 0;
  const noteLetter = (parent: string, letter: string) => {
    const counts = letterCounts.get(parent) ?? new Map<string, number>();
    const count = (counts.get(letter) ?? 0) + 1;
    counts.set(letter, count);
    letterCounts.set(parent, counts);
    if (count > 1) ambiguous.add(parent);
  };
  for (const line of norm.split(/\n/)) {
    const marker = /^\s*\(([0-9]+[A-Z]*|[a-z]{1,4}|[ivxlcdm]+)\)\s*([\s\S]*)$/i.exec(line);
    if (!marker) {
      if (/^\s*\[revoked/i.test(line)) revoked.add(cpk);
      continue;
    }
    const token = marker[1];
    const rest = marker[2] ?? "";
    const lower = token.toLowerCase();
    const revokedHere = /^\s*\[revoked/i.test(rest);
    if (/^[0-9]/.test(token)) {
      const key = `${cpk}(${token})`;
      letterParent = key;
      lastLetter = null;
      letterHost = null;
      romanOpen = false;
      lastRoman = 0;
      if (revokedHere) revoked.add(key);
      else nodes.add(key);
      continue;
    }
    const rom = romanValue(lower);
    // A two-letter insert keeps the letter run: (b)(ba)(c) and (c)(ca)(d).
    // The next single letter continues from the insert's first letter, and is not a roman under the insert.
    const anchor = lastLetter === null ? "" : lastLetter.length === 1 ? lastLetter : lastLetter[0];
    const continuesLetter = anchor.length === 1 && lower.length === 1
      && lower.charCodeAt(0) === anchor.charCodeAt(0) + 1;
    // (aa) and (ab) are letters. (ii) and (iv) are roman, even though they are two letters.
    const asLetter = (/^[a-z]{2}$/.test(lower) && rom === null) || continuesLetter || (/^[a-z]$/.test(lower) && rom === null);
    if (asLetter) {
      const key = `${letterParent}(${lower})`;
      noteLetter(letterParent, lower);
      lastLetter = lower;
      letterHost = key;
      romanOpen = false;
      lastRoman = 0;
      if (revokedHere) revoked.add(key);
      else nodes.add(key);
      continue;
    }
    if (rom !== null && (!romanOpen || rom === lastRoman + 1)) {
      const parent = letterHost ?? letterParent;
      const key = `${parent}(${lower})`;
      if (revokedHere) revoked.add(key);
      else nodes.add(key);
      romanOpen = true;
      lastRoman = rom;
    }
  }
  for (const parent of ambiguous) {
    for (const node of [...nodes]) {
      if (node.startsWith(`${parent}(`)) nodes.delete(node);
    }
  }
  for (const node of revoked) nodes.delete(node);
  return { nodes, revoked: [...revoked] };
}

/** Structural subdivisions of one provision, from its full section text. */
export function buildProvisionTree(label: string, sectionContent: string): string[] {
  return [...buildTree(label, sectionContent).nodes].sort();
}

function indexTrees(authorities: GrammarAuthority[], override: Record<string, string[]> | null | undefined): { admitted: Set<string>; trees: TreeIndex; texts: Map<string, string> } {
  const admitted = new Set<string>();
  const texts = new Map<string, string>();
  const nodes = new Map<string, Set<string>>();
  const unknown = new Set<string>();
  for (const authority of authorities) {
    const cpk = labelToCpk(authority.citationLabel);
    if (!cpk) continue;
    admitted.add(cpk);
    // Line breaks are kept: B-match reads sentences, list items and lead-ins from them (B-match sentence rule).
    if (authority.sectionContent?.trim()) texts.set(cpk, `${texts.get(cpk) ?? ""}\n${authority.sectionContent.split("\n").map((line) => normalizeGrammarTextStable(line).text).join("\n")}`);
    if (override && Object.prototype.hasOwnProperty.call(override, cpk)) {
      nodes.set(cpk, new Set(override[cpk]));
      continue;
    }
    if (override && Object.prototype.hasOwnProperty.call(override, authority.citationLabel)) {
      nodes.set(cpk, new Set(override[authority.citationLabel]));
      continue;
    }
    if (override) {
      unknown.add(cpk);
      continue;
    }
    if (!authority.sectionContent?.trim()) {
      unknown.add(cpk);
      continue;
    }
    const built = buildTree(authority.citationLabel, authority.sectionContent);
    nodes.set(cpk, built.nodes);
  }
  return { admitted, trees: { nodes, unknown }, texts };
}

function findBrackets(text: string): Array<{ start: number; end: number; contentStart: number; contentEnd: number }> {
  const found = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== "[") continue;
    let end = i + 1;
    let closed = false;
    while (end < text.length) {
      if (text[end] === "]" ) { closed = true; break; }
      if (text[end] === "\n" || text[end] === "[") break;
      end += 1;
    }
    const content = text.slice(i + 1, end);
    if (content.length === 0 && closed) { i = end; continue; }
    found.push({ start: i, end: closed ? end + 1 : end, contentStart: i + 1, contentEnd: end });
    i = end - (closed ? 0 : 1);
  }
  return found;
}

export function assessCitations(text: string, authorities: GrammarAuthority[], options: GrammarOptions = {}): GrammarAssessment {
  const norm = normalizeGrammarTextStable(text, options.steps);
  const tags = new Set(options.deferralTags ?? []);
  const { admitted, trees, texts } = indexTrees(authorities, options.provisionTree);
  const heldText = foldHeldPhrase([...texts.values()].join("\n"));
  // A not-held name that a selected source itself uses is that source wording, not an outside authority.
  const releaseHeld = (item: Item) => {
    if (item.notHeld && heldText.includes(foldHeldPhrase(item.ref))) item.notHeld = false;
  };
  const bracketsRaw = findBrackets(norm.text);
  const nestedAt = new Set<number>();
  for (const outer of bracketsRaw) {
    if (norm.text[outer.end] === "[" && outer.contentEnd === outer.end) nestedAt.add(outer.end);
  }
  const masked = norm.text.split("");
  for (const bracket of bracketsRaw) {
    for (let i = bracket.start; i < bracket.end && i < masked.length; i += 1) masked[i] = " ";
  }
  const rawGap: RawGap = (from, to) => text.slice(norm.starts[from] ?? text.length, norm.starts[to] ?? text.length);
  const scan = { steps: options.steps, extended: options.extendedCitationChecks === true };
  const prose = scanRegion(masked.join(""), 0, masked.length, "prose", rawGap, scan);
  const mentions: GrammarMention[] = [];
  const extraGrounded: string[] = [];
  const rememberSpan = (item: Item, graded: { status: PartStatus }) => {
    if (graded.status === "grounded" && item.spanMembers.length > 0) extraGrounded.push(...item.spanMembers);
  };
  const brackets: GrammarBracket[] = [];
  const proseItems = prose.items.filter((item) => {
    const inside = bracketsRaw.some((bracket) => item.textStart >= bracket.start && item.textStart < bracket.end);
    return !inside;
  });
  for (const item of proseItems) {
    releaseHeld(item);
    const graded = gradeItem(item, admitted, trees, tags, "prose");
    rememberSpan(item, graded);
    if (item.year && !item.yearBound) {
      mentions.push(toMention(item, graded, "prose", norm));
      mentions.push({
        where: "prose", ref: `ED ${item.year}`, kind: "edition_qualifier", status: "not_citation",
        code: "grounded-qualifier", cpk: null, ...origSpan(norm, item.textEnd - 6, item.textEnd),
      });
      continue;
    }
    mentions.push(toMention(item, graded, "prose", norm));
  }
  bracketsRaw.forEach((bracket) => {
    const content = norm.text.slice(bracket.contentStart, bracket.contentEnd);
    const parsed = scanRegion(norm.text, bracket.contentStart, bracket.contentEnd, "bracket", rawGap, scan);
    const besidePlaceholder = content.replace(/citation\s+not\s+verified/ig, "").trim();
    if (/citation\s+not\s+verified/i.test(content) && besidePlaceholder.length > 0) {
      parsed.items.push(makeItem({
        kind: "unresolvable",
        ref: "citation not verified",
        residue: true,
        textStart: bracket.contentStart,
        textEnd: bracket.contentEnd,
      }));
    }
    for (const item of parsed.items) releaseHeld(item);
    const parts = parsed.items.map((item) => ({ item, graded: gradeItem(item, admitted, trees, tags, "bracket") }));
    const nestedIn = nestedAt.has(bracket.start);
    checkCounts(norm.text, bracket.contentStart, bracket.contentEnd, parts, admitted, texts, nestedIn);
    for (const part of parts) rememberSpan(part.item, part.graded);
    for (const part of parts) {
      if (part.item.year && !part.item.yearBound && part.graded.status === "grounded") {
        mentions.push(toMention(part.item, part.graded, "bracket", norm));
        mentions.push({
          where: "bracket", ref: `ED ${part.item.year}`, kind: "edition_qualifier", status: "not_citation",
          code: "grounded-qualifier", cpk: null, ...origSpan(norm, part.item.textEnd - 6, part.item.textEnd),
        });
      } else {
        mentions.push(toMention(part.item, part.graded, "bracket", norm));
      }
    }
    const klass = bracketClass(parts.map((part) => part.graded));
    brackets.push({
      text: content,
      class: klass,
      code: klass === "not_citation" ? "neutral-bracket" : null,
      ...origSpan(norm, bracket.start, bracket.end),
    });
  });
  mentions.sort((a, b) => a.start - b.start || a.end - b.end);
  const codes = mentions.map((mention) => mention.code);
  const verdict = verdictOf(mentions);
  const badBracket = brackets.some((bracket) => bracket.class === "ungrounded" || bracket.class === "partial");
  const proseBad = mentions.some((mention) => mention.where === "prose" && mention.status === "ungrounded");
  const stripped = mentions.some((mention) => mention.where === "prose" && mention.status === "grounded" && text.slice(mention.start, mention.end).toLowerCase().includes("not retrieved"));
  const grounded = mentions.some((mention) => mention.status === "grounded");
  const reasonCode = badBracket ? "withheld_invalid_citations"
    : proseBad || stripped ? "rewritten"
    : grounded ? "served"
    : "served_no_authority";
  const groundedCpk = [...new Set([
    ...mentions.filter((mention) => mention.status === "grounded" && mention.cpk).map((mention) => mention.cpk as string),
    ...extraGrounded,
  ])].sort();
  return {
    mentions,
    brackets,
    verdict,
    reasonCode,
    ruleCodes: {
      parts: codes,
      brackets: brackets.map((bracket) => bracket.code),
      row: rowCode(codes),
    },
    groundedCpk,
    rewriteSpans: mentions.filter((mention) => mention.where === "prose" && mention.status === "ungrounded").map((mention) => ({ start: mention.start, end: mention.end })),
    stripSpans: mentions.filter((mention) => mention.where === "prose" && mention.status === "grounded" && text.slice(mention.start, mention.end).toLowerCase().includes("referred to in")).map((mention) => ({ start: mention.start, end: mention.end })),
    pinRangeReadback: mentions
      .filter((mention) => mention.status === "grounded" && (mention.spanMembers?.length ?? 0) > 1)
      .map((mention) => ({ start: mention.start, end: mention.end, text: mention.spanMembers!.join(", ") })),
  };
}

export type ResolvedAuthority = {
  citationLabel: string;
  sectionContent: string;
  cpk: string;
};

/** Grounded grammar parts of one citation, matched to admitted authorities. A non-resolving part is unmapped. */
export function resolveCitation(citation: string, authorities: GrammarAuthority[]): {
  resolved: ResolvedAuthority[];
  unmapped: boolean;
  assessment: GrammarAssessment;
} {
  const wrapped = `Noted [${String(citation ?? "").trim()}].`;
  const assessment = assessCitations(wrapped, authorities);
  const byCpk = new Map<string, GrammarAuthority>();
  for (const authority of authorities) {
    const cpk = labelToCpk(authority.citationLabel);
    if (cpk) byCpk.set(cpk, authority);
  }
  const admitted = new Set(byCpk.keys());
  const resolved: ResolvedAuthority[] = [];
  const seen = new Set<string>();
  let unmapped = false;
  let sawCitation = false;
  for (const mention of assessment.mentions) {
    if (mention.where !== "bracket" || mention.status === "not_citation") continue;
    sawCitation = true;
    const parent = mention.cpk ? (ancestorOf(mention.cpk, admitted) ?? (admitted.has(mention.cpk) ? mention.cpk : null)) : null;
    const authority = parent ? byCpk.get(parent) : null;
    const content = String(authority?.sectionContent ?? "");
    if (mention.status !== "grounded" || !mention.cpk || !authority || !content.trim()) {
      unmapped = true;
      continue;
    }
    if (!seen.has(authority.citationLabel)) {
      seen.add(authority.citationLabel);
      resolved.push({ citationLabel: authority.citationLabel, sectionContent: content, cpk: parent as string });
    }
  }
  if (!sawCitation) unmapped = true;
  return { resolved, unmapped, assessment };
}

function toMention(item: Item, graded: { status: PartStatus; code: RuleCode; cpk: string | null }, where: "bracket" | "prose", norm: Norm): GrammarMention {
  return {
    where,
    ref: item.ref,
    kind: item.kind,
    status: graded.status,
    code: graded.code,
    cpk: graded.cpk,
    ...(item.pinRange && item.spanMembers.length > 1 ? { spanMembers: item.spanMembers } : {}),
    ...origSpan(norm, item.textStart, item.textEnd),
  };
}

export const ACT_QUALIFICATION = "has not been confirmed to govern the specific act asked about.";
export const FORUM_QUALIFICATION = "has not been confirmed to be the body the question is about.";
/**
 * Qualifiers a witness rendering carries verbatim, attached to the word
 * they govern, wherever they sit in the clause ("only by", "only after", "without leave").
 * Dropping one turns a restriction into a bare permission or a qualified prohibition into an
 * absolute one. Checked by lib/citations/witness-guards.ts (G-COND-CARRY).
 */
export const A4_QUALIFIERS: readonly string[] = Object.freeze(["only", "without leave"]);
const SUBSTANTIVE = new Set(["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"]);
const BOTTOM_LINE = "Bottom line:";
const AUTHORITY_HEADINGS = new Set(["Best authorities to inspect or cite:", "Possibly relevant, not confirmed to apply:"]);

function lineCitesKey(line: string, key: string): boolean {
  for (const match of line.matchAll(/\[([^\[\]]+)\]/g)) {
    for (const part of match[1].split(/[;,]/)) {
      const parsed = labelToCpk(part.trim());
      if (parsed === key || (parsed !== null && parsed.startsWith(`${key}(`))) return true;
    }
  }
  return false;
}

/** Append main's qualification only where the parser says the claim is qualified or still ungrounded. */
export function applyStructuredHedge(answerText: string, assessment: GrammarAssessment, input: {
  actLabels?: string[];
  forumLabels?: string[];
}): string {
  if (answerText == null || answerText === "") {
    throw new TypeError("answer text is empty");
  }
  const actLabels = input.actLabels ?? [];
  const forumLabels = input.forumLabels ?? [];
  const act = new Set(actLabels.map((label) => labelToCpk(label)).filter((label): label is string => Boolean(label)));
  const forum = new Set(forumLabels.map((label) => labelToCpk(label)).filter((label): label is string => Boolean(label)));
  const lines = answerText.split("\n");
  let offset = 0;
  let section: string | null = null;
  const claimAt = new Map<number, number>();
  const bottomLineClaims = new Set<number>();
  lines.forEach((line, index) => {
    const start = offset;
    offset += line.length + 1;
    const trimmed = line.trim();
    if (SUBSTANTIVE.has(trimmed) || AUTHORITY_HEADINGS.has(trimmed)) {
      section = trimmed;
      return;
    }
    if (section && SUBSTANTIVE.has(section) && trimmed) {
      claimAt.set(index, start);
      if (section === BOTTOM_LINE) bottomLineClaims.add(index);
    }
  });
  // At most two copies per rule: the first citing Bottom line claim, and the first citing body claim.
  // Each region is seeded only from a copy already in that region, so re-running adds nothing
  // and a copy carried in one region never suppresses the other.
  const carriedIn = (bottom: boolean, sentence: string) =>
    [...claimAt.keys()].some((index) => bottomLineClaims.has(index) === bottom && lines[index].includes(sentence));
  const seed = (keys: Set<string>, labels: string[], qualification: string, bottom: boolean) =>
    new Set<string>([...keys].filter((key) => carriedIn(bottom, `[${displayLabel(key, labels)}] ${qualification}`)));
  const placedAct = { bottom: seed(act, actLabels, ACT_QUALIFICATION, true), body: seed(act, actLabels, ACT_QUALIFICATION, false) };
  const placedForum = { bottom: seed(forum, forumLabels, FORUM_QUALIFICATION, true), body: seed(forum, forumLabels, FORUM_QUALIFICATION, false) };
  const appendSentence = (index: number, sentence: string) => {
    if (!lines[index].includes(sentence)) lines[index] = `${lines[index]} ${sentence}`;
  };
  for (const [index, start] of claimAt) {
    const end = start + lines[index].length;
    const parts = assessment.mentions.filter((mention) => mention.end > start && mention.start < end && mention.kind !== "quantity" && mention.kind !== "editorial" && mention.kind !== "edition_qualifier" && mention.kind !== "instrument_title");
    const citationParts = parts.filter((part) => part.cpk);
    const sureGrounded = citationParts.length > 0 && citationParts.every((part) => part.status === "grounded");
    const cited = (key: string) => citationParts.some((part) => part.cpk === key || part.cpk?.startsWith(`${key}(`)) || lineCitesKey(lines[index], key);
    const actHits = [...act].filter(cited);
    const forumHits = [...forum].filter(cited);
    if (sureGrounded && actHits.length === 0 && forumHits.length === 0) continue;
    const region = bottomLineClaims.has(index) ? "bottom" : "body";
    for (const key of actHits) {
      if (placedAct[region].has(key)) continue;
      appendSentence(index, `[${displayLabel(key, actLabels)}] ${ACT_QUALIFICATION}`);
      placedAct[region].add(key);
    }
    for (const key of forumHits) {
      if (placedForum[region].has(key)) continue;
      appendSentence(index, `[${displayLabel(key, forumLabels)}] ${FORUM_QUALIFICATION}`);
      placedForum[region].add(key);
    }
  }
  const placedAnywhere = (placed: { bottom: Set<string>; body: Set<string> }, key: string) =>
    placed.bottom.has(key) || placed.body.has(key);
  const qualificationLines: string[] = [];
  for (const label of actLabels) {
    const key = labelToCpk(label);
    if (!key || placedAnywhere(placedAct, key)) continue;
    const sentence = `[${emissionLabel(label)}] ${ACT_QUALIFICATION}`;
    if (!answerText.includes(sentence)) qualificationLines.push(sentence);
  }
  for (const label of forumLabels) {
    const key = labelToCpk(label);
    if (!key || placedAnywhere(placedForum, key)) continue;
    const sentence = `[${emissionLabel(label)}] ${FORUM_QUALIFICATION}`;
    if (!answerText.includes(sentence)) qualificationLines.push(sentence);
  }
  if (qualificationLines.length > 0) lines.push("", "Qualification:", ...qualificationLines);
  return lines.join("\n");
}

function displayLabel(cpk: string, labels: string[]): string {
  const wanted = labelToCpk(cpk) ?? cpk;
  return emissionLabel(labels.find((label) => labelToCpk(label) === wanted) ?? cpk);
}

export function rewriteByGrammar(
  text: string,
  assessment: GrammarAssessment,
  citation = PLACEHOLDER_CITATION,
  priorSpans: PlaceholderSpan[] = [],
): { text: string; removed: number; placeholderSpans: PlaceholderSpan[] } {
  type Edit = { start: number; end: number; kind: "rewrite" | "strip" };
  const rewrites = [...assessment.rewriteSpans].sort((a, b) => a.start - b.start);
  const mergedRewrites: Array<{ start: number; end: number }> = [];
  for (const span of rewrites) {
    const previous = mergedRewrites[mergedRewrites.length - 1];
    if (previous && text.slice(previous.end, span.start).trim() === "") previous.end = Math.max(previous.end, span.end);
    else mergedRewrites.push({ start: span.start, end: span.end });
  }
  const edits: Edit[] = [
    ...mergedRewrites.map((span) => ({ start: span.start, end: span.end, kind: "rewrite" as const })),
    ...assessment.stripSpans.map((span) => ({ start: span.start, end: span.end, kind: "strip" as const })),
  ].sort((a, b) => b.start - a.start || b.end - a.end);
  let next = text;
  let removed = 0;
  let placeholderSpans = priorSpans.map((span) => ({ ...span }));
  let lastStart = Number.POSITIVE_INFINITY;
  const bracket = `[${citation}]`;
  for (const edit of edits) {
    if (edit.start === lastStart) continue;
    lastStart = edit.start;
    if (edit.start < 0 || edit.end > next.length || edit.end <= edit.start) continue;
    if (edit.kind === "strip") {
      const slice = next.slice(edit.start, edit.end);
      const stripped = slice.replace(/\s*\(referred to in[^)]*not retrieved\)/i, "");
      if (stripped === slice) continue;
      placeholderSpans = shiftPlaceholderSpans(placeholderSpans, edit.start, edit.end, stripped.length - slice.length);
      next = `${next.slice(0, edit.start)}${stripped}${next.slice(edit.end)}`;
      continue;
    }
    const shaped = provisionPlaceholder(next.slice(Math.max(0, edit.start - 80), edit.start), next.slice(edit.end, edit.end + 8), citation);
    const replaceStart = edit.start - shaped.consumeBefore;
    const replaceEnd = edit.end + shaped.consumeAfter;
    if (replaceStart < 0 || replaceEnd > next.length) continue;
    placeholderSpans = shiftPlaceholderSpans(placeholderSpans, replaceStart, replaceEnd, shaped.text.length - (replaceEnd - replaceStart));
    const bracketAt = shaped.text.indexOf(bracket);
    if (bracketAt >= 0) {
      const at = replaceStart + bracketAt;
      placeholderSpans.push({ start: at, end: at + bracket.length });
    }
    next = `${next.slice(0, replaceStart)}${shaped.text}${next.slice(replaceEnd)}`;
    removed += 1;
  }
  return { text: next, removed, placeholderSpans };
}
