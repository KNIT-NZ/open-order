// Candidate lists for the decision-model pipeline ("desc-lex-wide").
//
// Port of the Python reference ranker. Two rankings are fused by reciprocal
// rank: a lexical ranking over the corpus text (words, headings, word pairs,
// character n-grams, neighbouring text and cross-references) and a lexical
// ranking over plain-language descriptions written once for each unit. Long
// units in the finished list are then shown with more of their text.
// Pure in-memory code: the caller supplies the units and the descriptions.

import { alnumRanges, combiningRanges, digitRanges, type Range } from "./candidates-unicode";
import { unitRules, unitRulesOn, type UnitRulesOption } from "./unit-rules";

export type CorpusUnit = {
  label: string;
  corpus: "standing_orders" | "speakers_rulings";
  heading: string;
  path: string[];
  text: string;
  sectionType?: string;
  ordinal?: number;
  metadata?: Record<string, unknown>;
};

export type Descriptions = Record<string, { d: string; q: string[] }>;

export type Candidate = { label: string; text: string };

/** Counts describing a built index. */
export type CandidateIndexStats = {
  /** Units indexed, revoked units included. */
  units: number;
  /** Units that can be returned (not revoked). */
  live: number;
  /** Input entries skipped: no label, blank text or another corpus. */
  skipped: number;
  /** Indexed units that have a usable description. */
  described: number;
  /** Live units without a usable description. */
  undescribed: number;
  /** Description keys that match no indexed unit. */
  orphanDescriptions: number;
};

export const MAX_CANDIDATES = 40;
/** Length of the window first chosen in a long unit. */
export const MAX_TEXT_CHARS = 1350;
/** Most characters shown for one long unit once that window is widened. */
export const MAX_WIDE_CHARS = 2700;
/** Most characters added over one list, spent in rank order. */
export const WIDEN_BUDGET = 13500;
const WIDEN_TOP = 40;

const FUSION_K = 20;
const FUSION_DEPTH = 200;
const SEEDS = 5;
// 0.85 ** r for r in 0..4, fixed so that every engine uses the same values.
const DECAY = [1.0, 0.85, 0.7224999999999999, 0.6141249999999999, 0.5220062499999999];

// ---------------------------------------------------------------- Unicode

const ALNUM = alnumRanges();
const COMBINING = combiningRanges();
const DIGIT = digitRanges();

/** Start of the range holding c, or -1. */
function inRanges(ranges: Range[], c: number): number {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid];
    if (c < r[0]) hi = mid - 1;
    else if (c > r[1]) lo = mid + 1;
    else return r[0];
  }
  return -1;
}

const isWord = (c: number): boolean => c === 95 || inRanges(ALNUM, c) >= 0;

/** Python's str.isspace(), which is also what \s matches there. */
function isSpace(c: number): boolean {
  if (c < 128) return c === 32 || (c >= 9 && c <= 13) || (c >= 28 && c <= 31);
  return (
    c === 0x85 || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000
  );
}

function isBlank(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (!isSpace(s.charCodeAt(i))) return false;
  return true;
}

const hex = (c: number): string => "\\u{" + c.toString(16) + "}";
const classBody = (ranges: Range[]): string =>
  ranges.map(([a, b]) => (a === b ? hex(a) : hex(a) + "-" + hex(b))).join("");

const SPACE_RANGES: Range[] = [
  [9, 13], [28, 32], [0x85, 0x85], [0xa0, 0xa0], [0x1680, 0x1680], [0x2000, 0x200a],
  [0x2028, 0x2029], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000],
];
const SPACE = "[" + classBody(SPACE_RANGES) + "]";

const NON_ASCII = /[\u0080-\uffff]/;
const SURROGATE = /[\ud800-\udfff]/;

/** Compare strings by code point, as Python does. */
function compareCodePoints(a: string, b: string): number {
  if (a === b) return 0;
  if (!SURROGATE.test(a) && !SURROGATE.test(b)) return a < b ? -1 : 1;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i) as number;
    const y = b.codePointAt(j) as number;
    if (x !== y) return x - y;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  return a.length - i - (b.length - j);
}

// ---------------------------------------------------------------- Tokens

const SUFFIXES = ["ational", "ations", "ation", "ments", "ment", "ingly", "edly", "ness", "ings", "ing", "ed", "ly", "al", "er", "ion"];

function stem(w: string): string {
  let s = w;
  if (s.length > 3 && !/[0-9]/.test(s)) {
    if (s.endsWith("ies") && s.length > 4) s = s.slice(0, -3) + "y";
    else if (s.endsWith("sses")) s = s.slice(0, -2);
    else if (s.endsWith("s") && !(s.endsWith("ss") || s.endsWith("us") || s.endsWith("is"))) s = s.slice(0, -1);
    for (const suf of SUFFIXES) {
      if (s.endsWith(suf) && s.length - suf.length >= 4) {
        s = s.slice(0, -suf.length);
        const n = s.length;
        if ((suf === "ing" || suf === "ed" || suf === "ings" || suf === "er") && n > 3 && s[n - 1] === s[n - 2] && s[n - 1] !== "l" && s[n - 1] !== "s") {
          s = s.slice(0, -1);
        }
        if ((suf === "al" || suf === "ly") && s.endsWith("ion") && s.length >= 7) s = s.slice(0, -3);
        break;
      }
    }
    if (s.endsWith("e") && s.length > 4) s = s.slice(0, -1);
    if (s.endsWith("i") && s.length > 3) s = s.slice(0, -1) + "y";
    if (s.endsWith("at") && s.length > 5) s = s.slice(0, -2);
  }
  return s;
}

const isApostrophe = (c: number): boolean => c === 39 || c === 0x2019;

/** Normalised text; every surviving non-ASCII character becomes a space. */
function normalise(s: string): string {
  if (!NON_ASCII.test(s)) {
    const t = s.toLowerCase();
    return t.indexOf("'") < 0 ? t : t.replace(/'s\b/g, "").replace(/'/g, "");
  }
  let kept = "";
  for (const ch of s.normalize("NFKD")) {
    if (inRanges(COMBINING, ch.codePointAt(0) as number) < 0) kept += ch;
  }
  const cps: number[] = [];
  for (const ch of kept.toLowerCase()) cps.push(ch.codePointAt(0) as number);
  let out = "";
  for (let i = 0; i < cps.length; i++) {
    const c = cps[i];
    if (isApostrophe(c)) {
      if (cps[i + 1] === 115 && (i + 2 >= cps.length || !isWord(cps[i + 2]))) i++;
      continue;
    }
    out += c < 128 ? String.fromCharCode(c) : " ";
  }
  return out;
}

function tokens(s: string, cache?: Map<string, string>): string[] {
  const words = normalise(s).match(/[a-z0-9]+/g);
  if (!words) return [];
  const out: string[] = new Array<string>(words.length);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (cache) {
      let t = cache.get(w);
      if (t === undefined) {
        t = stem(w);
        cache.set(w, t);
      }
      out[i] = t;
    } else out[i] = stem(w);
  }
  return out;
}

// ---------------------------------------------------------------- Citations

type CitationPatterns = { so: RegExp; app: RegExp; clause: RegExp; range: RegExp };

function fold(word: string, unicode: boolean): string {
  let out = "";
  for (const ch of word) {
    if (ch < "a" || ch > "z") {
      out += ch;
      continue;
    }
    let extra = "";
    if (unicode && ch === "i") extra = hex(0x130) + hex(0x131);
    if (unicode && ch === "s") extra = hex(0x17f);
    out += "[" + ch + ch.toUpperCase() + extra + "]";
  }
  return out;
}

function makePatterns(unicode: boolean): CitationPatterns {
  const alnum = unicode ? classBody(ALNUM) : "a-zA-Z0-9";
  const digit = unicode ? "[" + classBody(DIGIT) + "]" : "[0-9]";
  const before = "(?<![" + alnum + "_])";
  const after = "(?![" + alnum + "_])";
  const extra = unicode ? hex(0x130) + hex(0x131) + hex(0x17f) + hex(0x212a) : "";
  const f = (w: string): string => fold(w, unicode);
  const dash = "[-" + hex(0x2013) + "]";
  const so =
    before + "(?:" + f("standing order") + f("s") + "?|" + f("so") + f("s") + "?)" + SPACE + "+" +
    "((?:" + digit + "+[A-Za-z" + extra + "]{0,2}(?:\\([0-9a-zA-Z" + extra + "]+\\))*" +
    "(?:" + SPACE + "*(?:,|" + f("and") + "|" + f("or") + "|" + f("to") + "|" + dash + ")" + SPACE + "*(?=" + digit + "))?)+)";
  return {
    so: new RegExp(so, "gu"),
    app: new RegExp(before + "Appendix" + SPACE + "+([A-F])" + after, "gu"),
    clause: new RegExp(before + "clauses?" + SPACE + "+(" + digit + "+[A-Z]{0,2})", "gu"),
    range: new RegExp("(" + digit + "+)([A-Z]{0,2})(?:\\([0-9a-z]+\\))*" + SPACE + "*(?:(?:to|" + dash + ")" + SPACE + "*(" + digit + "+))?", "gu"),
  };
}

let asciiPatterns: CitationPatterns | null = null;
let unicodePatterns: CitationPatterns | null = null;
function patternsFor(s: string): CitationPatterns {
  if (NON_ASCII.test(s)) return (unicodePatterns ??= makePatterns(true));
  return (asciiPatterns ??= makePatterns(false));
}

/** int() of a run of decimal digits; null where Python would refuse an over-long run. */
function parseDigits(s: string): bigint | null {
  let ascii = "";
  let count = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) as number;
    ascii += c < 128 ? ch : String((c - inRanges(DIGIT, c)) % 10);
    if (++count > 4300) return null;
  }
  return BigInt(ascii);
}

function soRefs(text: string, maxSpan: number): string[] {
  const out: string[] = [];
  if (!text) return out;
  const p = patternsFor(text);
  for (const m of text.matchAll(p.so)) {
    for (const r of m[1].toUpperCase().matchAll(p.range)) {
      const a = parseDigits(r[1]);
      if (a === null) continue;
      const b = r[3] ? parseDigits(r[3]) : null;
      if (b !== null && b > a && b - a <= BigInt(maxSpan)) {
        for (let n = a; n <= b; n++) out.push("SO " + n.toString());
      } else out.push("SO " + a.toString() + r[2]);
    }
  }
  return out;
}

// ---------------------------------------------------------------- BM25 index

class IntList {
  data: Int32Array;
  length = 0;
  constructor(capacity = 1024) {
    this.data = new Int32Array(capacity);
  }
  push(v: number): void {
    if (this.length === this.data.length) {
      const next = new Int32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = v;
  }
}

const idfOf = (n: number, df: number): number => Math.log(1 + (n - df + 0.5) / (df + 0.5));

function normaliseScores(v: Float64Array): Float64Array {
  let m = 0;
  for (let i = 0; i < v.length; i++) if (v[i] > m) m = v[i];
  if (m > 0) for (let i = 0; i < v.length; i++) v[i] = v[i] / m;
  return v;
}

function addWeighted(out: Float64Array, v: Float64Array, w: number): void {
  for (let i = 0; i < out.length; i++) if (v[i]) out[i] += w * v[i];
}

/** BM25 postings in compressed rows, one row per term. */
class Postings {
  private readonly start: Int32Array;
  private readonly docs: Int32Array;
  private readonly tf: Int32Array;
  private readonly idf: Float64Array;
  private readonly norm: Float64Array;
  private readonly k1p1: number;
  private readonly emptyIdf: number;
  private readonly n: number;

  constructor(n: number, start: Int32Array, docs: Int32Array, tf: Int32Array, lens: Int32Array, k1: number, b: number) {
    this.n = n;
    this.start = start;
    this.docs = docs;
    this.tf = tf;
    this.k1p1 = k1 + 1;
    let total = 0;
    for (let i = 0; i < n; i++) total += lens[i];
    const avg = total / Math.max(1, n) || 1;
    this.norm = new Float64Array(n);
    for (let i = 0; i < n; i++) this.norm[i] = k1 * (1 - b + (b * lens[i]) / avg);
    const terms = start.length - 1;
    this.idf = new Float64Array(terms);
    const byDf = new Map<number, number>();
    for (let t = 0; t < terms; t++) {
      const df = start[t + 1] - start[t];
      let v = byDf.get(df);
      if (v === undefined) {
        v = idfOf(n, df);
        byDf.set(df, v);
      }
      this.idf[t] = v;
    }
    this.emptyIdf = idfOf(n, 0);
  }

  df(t: number): number {
    return t < 0 || t >= this.idf.length ? 0 : this.start[t + 1] - this.start[t];
  }

  idfOf(t: number): number {
    return t < 0 || t >= this.idf.length ? this.emptyIdf : this.idf[t];
  }

  /** Scores divided by the highest score. Terms must be distinct and in query order. */
  score(terms: number[]): Float64Array {
    const out = new Float64Array(this.n);
    const { start, docs, tf, norm, k1p1 } = this;
    for (const t of terms) {
      if (t < 0 || t >= this.idf.length) continue;
      const idf = this.idf[t];
      for (let k = start[t]; k < start[t + 1]; k++) {
        const i = docs[k];
        const f = tf[k];
        out[i] += (idf * f * k1p1) / (f + norm[i]);
      }
    }
    return normaliseScores(out);
  }
}

class PostingsBuilder {
  private readonly terms = new IntList(4096);
  private readonly counts = new IntList(4096);
  private readonly ends: Int32Array;
  private readonly lens: Int32Array;
  private readonly n: number;
  private scratch = new Int32Array(4096);
  private readonly touched = new IntList(256);
  private doc = 0;
  private len = 0;
  private maxTerm = -1;

  constructor(n: number) {
    this.n = n;
    this.ends = new Int32Array(n);
    this.lens = new Int32Array(n);
  }

  add(t: number, f = 1): void {
    if (t >= this.scratch.length) {
      const next = new Int32Array(Math.max(t + 1, this.scratch.length * 2));
      next.set(this.scratch);
      this.scratch = next;
    }
    if (this.scratch[t] === 0) this.touched.push(t);
    this.scratch[t] += f;
    this.len += f;
    if (t > this.maxTerm) this.maxTerm = t;
  }

  addAll(ts: number[]): void {
    for (let i = 0; i < ts.length; i++) this.add(ts[i]);
  }

  /** Distinct terms and counts of the open document. */
  snapshot(): { t: Int32Array; f: Int32Array } {
    const t = this.touched.data.slice(0, this.touched.length);
    const f = new Int32Array(t.length);
    for (let k = 0; k < t.length; k++) f[k] = this.scratch[t[k]];
    return { t, f };
  }

  reset(): void {
    for (let k = 0; k < this.touched.length; k++) this.scratch[this.touched.data[k]] = 0;
    this.touched.length = 0;
    this.len = 0;
  }

  endDoc(): void {
    for (let k = 0; k < this.touched.length; k++) {
      const t = this.touched.data[k];
      this.terms.push(t);
      this.counts.push(this.scratch[t]);
      this.scratch[t] = 0;
    }
    this.touched.length = 0;
    this.ends[this.doc] = this.terms.length;
    this.lens[this.doc] = this.len;
    this.doc++;
    this.len = 0;
  }

  build(k1: number, b: number): Postings {
    const total = this.terms.length;
    const start = new Int32Array(this.maxTerm + 2);
    for (let k = 0; k < total; k++) start[this.terms.data[k] + 1]++;
    for (let t = 0; t <= this.maxTerm; t++) start[t + 1] += start[t];
    const fill = start.slice(0, this.maxTerm + 1);
    const docs = new Int32Array(total);
    const tf = new Int32Array(total);
    let k = 0;
    for (let i = 0; i < this.n; i++) {
      for (; k < this.ends[i]; k++) {
        const at = fill[this.terms.data[k]]++;
        docs[at] = i;
        tf[at] = this.counts.data[k];
      }
    }
    return new Postings(this.n, start, docs, tf, this.lens, k1, b);
  }
}

class Vocab<K> {
  private readonly ids = new Map<K, number>();
  id(key: K): number {
    let v = this.ids.get(key);
    if (v === undefined) {
      v = this.ids.size;
      this.ids.set(key, v);
    }
    return v;
  }
  find(key: K): number {
    return this.ids.get(key) ?? -1;
  }
}

const pairKey = (a: number, b: number): number => a * 67108864 + b;

function gramCode(c: number): number {
  if (c === 35) return 0;
  return c >= 97 ? c - 97 + 11 : c - 48 + 1;
}

/** Character 4-grams of "#" + token + "#", packed into distinct integers. */
function gramsOf(t: string, out: number[]): void {
  const w = "#" + t + "#";
  let code = 0;
  if (w.length <= 4) {
    for (let i = 0; i < w.length; i++) code = code * 40 + gramCode(w.charCodeAt(i)) + 1;
    out.push(code);
    return;
  }
  for (let i = 0; i < w.length; i++) {
    code = (code * 64 + gramCode(w.charCodeAt(i))) % 16777216;
    if (i >= 3) out.push(code + 16777216);
  }
}

/** sum() over floats as Python 3.12 and later computes it (Neumaier compensation). */
function pySum(xs: number[]): number {
  if (xs.length === 0) return 0;
  let s = 0 + xs[0];
  let c = 0;
  for (let i = 1; i < xs.length; i++) {
    const x = xs[i];
    const t = s + x;
    if (Math.abs(s) >= Math.abs(x)) c += s - t + x;
    else c += x - t + s;
    s = t;
  }
  if (c && Number.isFinite(c)) s += c;
  return s;
}

// ---------------------------------------------------------------- Windows

type LongText = {
  /** UTF-16 offset of each code point, plus the end; null when all are in the BMP. */
  offsets: Int32Array | null;
  length: number;
  starts: number[];
  /** Per token, the start and end of each occurrence, flattened. */
  hits: Map<string, number[]>;
};

type WindowTerm = { term: string; idf: number };

let alnumRun: RegExp | null = null;
const CUTS = new RegExp("\\n+|[.;:]" + SPACE + "+", "gu");

function prepareLongText(body: string, cache: Map<string, string>): LongText | null {
  if (body.length <= MAX_TEXT_CHARS) return null;
  let offsets: Int32Array | null = null;
  let length = body.length;
  let toCp: Int32Array | null = null;
  if (SURROGATE.test(body)) {
    offsets = new Int32Array(body.length + 1);
    toCp = new Int32Array(body.length + 1);
    let n = 0;
    for (let i = 0; i < body.length; ) {
      const w = (body.codePointAt(i) as number) > 0xffff ? 2 : 1;
      offsets[n] = i;
      toCp[i] = n;
      if (w === 2) toCp[i + 1] = n;
      i += w;
      n++;
    }
    offsets[n] = body.length;
    toCp[body.length] = n;
    length = n;
    if (length <= MAX_TEXT_CHARS) return null;
  }
  const cp = (i: number): number => (toCp ? toCp[i] : i);

  const hits = new Map<string, number[]>();
  const run = NON_ASCII.test(body) ? (alnumRun ??= new RegExp("[" + classBody(ALNUM) + "]+", "gu")) : /[a-zA-Z0-9]+/g;
  let consumed = 0;
  for (const m of body.matchAll(run)) {
    const a = m.index;
    if (a < consumed) continue;
    let e = a + m[0].length;
    // An optional possessive extends the match but adds no token.
    if (isApostrophe(body.charCodeAt(e)) && body.charCodeAt(e + 1) === 115) {
      const next = e + 2 < body.length ? (body.codePointAt(e + 2) as number) : -1;
      if (next < 0 || !isWord(next)) e += 2;
    }
    consumed = e;
    for (const t of tokens(m[0], cache)) {
      let list = hits.get(t);
      if (!list) hits.set(t, (list = []));
      list.push(cp(a), cp(e));
    }
  }

  const limit = Math.max(0, length - MAX_TEXT_CHARS / 2);
  const starts = [0];
  for (const m of body.matchAll(CUTS)) {
    const s = cp(m.index + m[0].length);
    if (s < length && s <= limit) starts.push(s);
  }
  return { offsets, length, starts, hits };
}

/** Also stay within MAX_TEXT_CHARS UTF-16 units. Only text with astral characters is affected. */
function capUtf16(s: string): string {
  if (s.length <= MAX_TEXT_CHARS) return s;
  let end = MAX_TEXT_CHARS;
  const c = s.charCodeAt(end - 1);
  const d = s.charCodeAt(end);
  if (c >= 0xd800 && c <= 0xdbff && d >= 0xdc00 && d <= 0xdfff) end--;
  return s.slice(0, end);
}

/** The window first chosen, counted in code points. */
function baseWindow(body: string, long: LongText | null, query: WindowTerm[]): string {
  if (!long) return body;
  const present: { list: number[]; idf: number }[] = [];
  for (const q of query) {
    const list = long.hits.get(q.term);
    if (list) present.push({ list, idf: q.idf });
  }
  let best = 0;
  let bestScore = -1;
  const seen: number[] = [];
  for (const s of long.starts) {
    seen.length = 0;
    for (const p of present) {
      const l = p.list;
      for (let k = 0; k < l.length && l[k] <= s + MAX_TEXT_CHARS; k += 2) {
        if (l[k] >= s && l[k + 1] <= s + MAX_TEXT_CHARS) {
          seen.push(p.idf);
          break;
        }
      }
    }
    const v = pySum(seen);
    if (v > bestScore + 1e-9) {
      best = s;
      bestScore = v;
    }
  }
  const end = Math.min(long.length, best + MAX_TEXT_CHARS);
  const off = long.offsets;
  let w = body.slice(off ? off[best] : best, off ? off[end] : end);
  if (best + MAX_TEXT_CHARS < long.length) {
    const cut = Math.max(w.lastIndexOf(" "), w.lastIndexOf("\n"));
    if (cut >= 0) {
      const cutCp = off ? Array.from(w.slice(0, cut)).length : cut;
      if (cutCp > MAX_TEXT_CHARS - 80) w = w.slice(0, cut);
    }
  }
  return w;
}

function windowOf(body: string, long: LongText | null, query: WindowTerm[]): string {
  return capUtf16(baseWindow(body, long, query));
}

// ---------------------------------------------------------------- Wider text

/** A text indexed by code point, as Python indexes it. */
type Points = { length: number; slice: (a: number, b: number) => string; find: (w: string) => number; space: (a: number, b: number) => number; lastBreak: (a: number, b: number) => number; cuts: () => number[] };

function cutEnds(body: string, cp: (i: number) => number, length: number): number[] {
  const out: number[] = [];
  for (const m of body.matchAll(CUTS)) {
    const end = cp(m.index + m[0].length);
    if (end < length) out.push(end);
  }
  return out;
}

function pointsOf(body: string): Points {
  if (!SURROGATE.test(body)) {
    return {
      length: body.length,
      slice: (a, b) => body.slice(a, b),
      find: (w) => body.indexOf(w),
      space: (a, b) => { const k = body.indexOf(" ", a); return k >= 0 && k < b ? k : -1; },
      lastBreak: (a, b) => {
        for (let k = b - 1; k >= a; k--) { const c = body.charCodeAt(k); if (c === 32 || c === 10) return k; }
        return -1;
      },
      cuts: () => cutEnds(body, (i) => i, body.length),
    };
  }
  const cps = Array.from(body);
  const off = new Int32Array(cps.length + 1);
  const toCp = new Int32Array(body.length + 1);
  for (let i = 0; i < cps.length; i++) {
    off[i + 1] = off[i] + cps[i].length;
    for (let k = off[i]; k < off[i + 1]; k++) toCp[k] = i;
  }
  toCp[body.length] = cps.length;
  return {
    length: cps.length,
    slice: (a, b) => body.slice(off[a], off[b]),
    find: (w) => {
      // A match must begin and end on code point boundaries.
      for (let k = body.indexOf(w); k >= 0; k = body.indexOf(w, k + 1)) {
        const a = toCp[k], e = toCp[k + w.length];
        if (off[a] === k && off[e] === k + w.length) return a;
      }
      return -1;
    },
    space: (a, b) => { for (let k = a; k < b; k++) if (cps[k] === " ") return k; return -1; },
    lastBreak: (a, b) => { for (let k = b - 1; k >= a; k--) if (cps[k] === " " || cps[k] === "\n") return k; return -1; },
    cuts: () => cutEnds(body, (i) => toCp[i], cps.length),
  };
}

const points = (s: string): number => (SURROGATE.test(s) ? Array.from(s).length : s.length);

/**
 * One substring of at most 'size' characters that contains the window w. The added room is split evenly on
 * both sides, and room one side cannot use goes to the other.
 */
function extend(body: string, p: Points, w: string, wn: number, size: number): string {
  const n = p.length;
  if (n <= size) return body;
  const a = p.find(w);
  if (a < 0 || size < wn) throw new RangeError("widenCandidates: window is not part of the text");
  const b = a + wn;
  const room = size - wn;
  let s = Math.min(Math.max(0, a - Math.floor(room / 2)), n - size);
  let e = s + size;
  const cuts = p.cuts();
  if (s > 0) {
    // Start on a sentence or line boundary when one is near.
    const hi = Math.min(a, s + 150);
    const near = cuts.find((c) => s <= c && c <= hi);
    if (near !== undefined) s = near;
    else {
      const k = p.space(s, Math.min(a, s + 40));
      if (k >= 0) s = k + 1;
    }
  }
  if (e < n) {
    const lo = Math.max(b, e - 150);
    let last = -1;
    for (const c of cuts) if (lo <= c && c <= e) last = c;
    if (last >= 0) e = last;
    else {
      const k = p.lastBreak(b, e);
      if (k > Math.max(b, e - 80)) e = k;
    }
  }
  return p.slice(s, e);
}

function widen<T extends { text: string }>(list: T[], bodyAt: (c: T, i: number) => string): T[] {
  let left = WIDEN_BUDGET;
  return list.map((c, r) => {
    const body = bodyAt(c, r);
    if (r >= WIDEN_TOP || body.length <= MAX_TEXT_CHARS) return c;
    const n = points(body);
    if (n <= MAX_TEXT_CHARS) return c;
    const wn = points(c.text);
    const size = Math.min(MAX_WIDE_CHARS, n, wn + left);
    if (size <= wn) return c;
    const text = extend(body, pointsOf(body), c.text, wn, size);
    left -= points(text) - wn;
    return { ...c, text };
  });
}

/**
 * The step findCandidates applies to its finished list: long units get more text around their window, in rank
 * order, within WIDEN_BUDGET. Units and order stay as they are. 'bodyOf' gives the whole text of a unit.
 */
export function widenCandidates(list: readonly Candidate[], bodyOf: (label: string) => string): Candidate[] {
  return widen(list.map((c) => ({ label: c.label, text: c.text })), (c) => bodyOf(c.label));
}

// ---------------------------------------------------------------- Building

type Unit = {
  label: string;
  corpus: string;
  body: string;
  heading: string;
  path: string[];
  ordinal: number;
  meta: Record<string, unknown>;
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function pathItem(v: unknown): string {
  if (typeof v === "string") return v;
  if (v === null) return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  if (typeof v === "number") return String(v);
  return "";
}

function isRevoked(body: string): boolean {
  let i = 0;
  while (i < body.length && isSpace(body.charCodeAt(i))) i++;
  if (body.charCodeAt(i) === 91) i++;
  return body.startsWith("Revoked", i);
}

function descriptionText(v: unknown): string | null {
  if (!isRecord(v)) return null;
  if (typeof v.d !== "string" && !Array.isArray(v.q)) return null;
  const q = Array.isArray(v.q) ? v.q.filter((x): x is string => typeof x === "string") : [];
  return str(v.d) + " " + q.join(" ");
}

type Lexical = { words: Vocab<string>; pairs: Vocab<number>; grams: Vocab<number> };

function addPairs(b: PostingsBuilder, lex: Lexical, ids: number[]): void {
  for (let i = 0; i + 1 < ids.length; i++) b.add(lex.pairs.id(pairKey(ids[i], ids[i + 1])));
}

type GramCache = Map<string, number[]>;

function addGrams(b: PostingsBuilder, lex: Lexical, ts: string[], cache: GramCache): void {
  for (const t of ts) {
    let ids = cache.get(t);
    if (!ids) {
      const buf: number[] = [];
      gramsOf(t, buf);
      ids = buf.map((g) => lex.grams.id(g));
      cache.set(t, ids);
    }
    b.addAll(ids);
  }
}

type Query = { uniq: string[]; ids: number[]; pairs: number[]; grams: number[] };

function makeQuery(q: string, lex: Lexical): Query {
  const ts = tokens(q);
  const all = ts.map((t) => lex.words.find(t));
  const uniq: string[] = [];
  const ids: number[] = [];
  const seen = new Set<string>();
  const pairs = new Set<number>();
  const grams = new Set<number>();
  const buf: number[] = [];
  for (let i = 0; i < ts.length; i++) {
    if (!seen.has(ts[i])) {
      seen.add(ts[i]);
      uniq.push(ts[i]);
      ids.push(all[i]);
    }
    if (i > 0 && all[i - 1] >= 0 && all[i] >= 0) {
      const p = lex.pairs.find(pairKey(all[i - 1], all[i]));
      if (p >= 0) pairs.add(p);
    }
    buf.length = 0;
    gramsOf(ts[i], buf);
    for (const g of buf) {
      const id = lex.grams.find(g);
      if (id >= 0) grams.add(id);
    }
  }
  return { uniq, ids, pairs: [...pairs], grams: [...grams] };
}

const rareGrams = (G: Postings, grams: number[], n: number): number[] => grams.filter((g) => G.df(g) < 0.3 * n);

/** The first "limit" ids of pool by descending score; ties go to the lower id. */
function topK(v: Float64Array, pool: Int32Array, limit: number, positiveOnly: boolean): number[] {
  const out: number[] = [];
  for (let k = 0; k < pool.length; k++) {
    const i = pool[k];
    if (!positiveOnly || v[i] > 0) out.push(i);
  }
  out.sort((a, b) => v[b] - v[a] || a - b);
  if (out.length > limit) out.length = limit;
  return out;
}

type State = {
  n: number;
  labels: string[];
  bodies: string[];
  long: (LongText | null)[];
  everyone: Int32Array;
  live: Int32Array;
  /** Live units that may be offered: the excluded ones stay in the index and out of this pool. */
  offered: Int32Array;
  lex: Lexical;
  F: Postings;
  H: Postings;
  P: Postings;
  B: Postings;
  G: Postings;
  X: Postings;
  DL: Postings;
  DB: Postings;
  DG: Postings;
  links: number[][];
};

/** Opaque handle returned by buildIndex. */
export type CandidateIndex = { readonly stats: Readonly<CandidateIndexStats> };

const STATE_KEY = "__candidateIndexState";
const stateOf = (index: CandidateIndex): State | undefined =>
  (index as unknown as Record<string, State | undefined> | null)?.[STATE_KEY];

function group<K>(m: Map<K, number[]>, k: K, i: number): void {
  const g = m.get(k);
  if (g) g.push(i);
  else m.set(k, [i]);
}

export function buildIndex(units: CorpusUnit[], descriptions: Descriptions): CandidateIndex {
  const input: unknown[] = Array.isArray(units) ? units : [];
  const kept: Unit[] = [];
  for (const raw of input) {
    if (!isRecord(raw)) continue;
    const label = str(raw.label);
    const body = str(raw.text);
    const corpus = raw.corpus;
    if (!label || isBlank(body) || corpus !== "standing_orders" && corpus !== "speakers_rulings") continue;
    kept.push({
      label,
      corpus,
      body,
      heading: str(raw.heading),
      path: Array.isArray(raw.path) ? Array.from(raw.path as unknown[], pathItem) : [],
      ordinal: typeof raw.ordinal === "number" && Number.isFinite(raw.ordinal) ? raw.ordinal : 0,
      meta: isRecord(raw.metadata) ? raw.metadata : {},
    });
  }
  kept.sort((a, b) => compareCodePoints(a.corpus, b.corpus) || a.ordinal - b.ordinal || compareCodePoints(a.label, b.label));

  const n = kept.length;
  const cache = new Map<string, string>();
  const lex: Lexical = { words: new Vocab(), pairs: new Vocab(), grams: new Vocab() };
  const toIds = (ts: string[]): number[] => ts.map((t) => lex.words.id(t));
  const buf: GramCache = new Map();

  const fb = new PostingsBuilder(n);
  const hb = new PostingsBuilder(n);
  const pb = new PostingsBuilder(n);
  const bb = new PostingsBuilder(n);
  const gb = new PostingsBuilder(n);

  const nearKeys: string[] = [];
  const near = new Map<string, number[]>();
  const links: string[][] = [];
  const appendix: string[] = [];
  const apps = new Map<string, number[]>();
  const byLabel = new Map<string, number>();
  const own: { t: Int32Array; f: Int32Array }[] = [];
  const live: number[] = [];
  const dead = new Uint8Array(n);
  const counter = new PostingsBuilder(0);

  for (let i = 0; i < n; i++) {
    const u = kept[i];
    const m = u.meta;
    let nearKey: string;
    let htxt: string;
    let ptxt: string;
    let link: string[] = [];
    if (u.corpus === "speakers_rulings") {
      const part = str(m.sectionHeading);
      const prim = str(m.primaryHeading);
      const sec = str(m.secondaryHeading);
      const chap = str(m.chapterTitle);
      nearKey = JSON.stringify(prim ? [u.corpus, chap, part, prim] : [u.corpus, chap, part]);
      htxt = [prim, sec].filter((x) => x).join(" ") || u.heading;
      ptxt = chap + " " + part.replace(/\(SOs?[^)]*\)/g, "");
      link = soRefs(part, 40);
    } else {
      const p = u.path;
      const part = str(m.partHeading) || (p.length > 2 && p[2] !== u.label && p[2] !== u.heading ? p[2] : "");
      const chap = p.length > 1 ? p[1] : "";
      nearKey = JSON.stringify([u.corpus, p.length ? p[0] : "", part]);
      htxt = u.heading;
      ptxt = chap + " " + part;
    }
    nearKeys.push(nearKey);
    group(near, nearKey, i);
    links.push(link);
    const app = str(m.appendix);
    appendix.push(app);
    if (app) group(apps, app, i);
    byLabel.set(u.label, i);
    if (isRevoked(u.body)) dead[i] = 1;
    else live.push(i);

    const ht = tokens(htxt, cache);
    const pt = tokens(ptxt, cache);
    const bt = tokens(u.body, cache);
    const h = toIds(ht);
    const p = toIds(pt);
    const b = toIds(bt);
    fb.addAll(h);
    fb.addAll(p);
    fb.addAll(b);
    fb.endDoc();
    hb.addAll(h);
    hb.endDoc();
    pb.addAll(p);
    pb.endDoc();
    addPairs(bb, lex, h);
    addPairs(bb, lex, p);
    addPairs(bb, lex, b);
    bb.endDoc();
    addGrams(gb, lex, ht, buf);
    addGrams(gb, lex, pt, buf);
    addGrams(gb, lex, bt, buf);
    gb.endDoc();

    counter.addAll(h);
    counter.addAll(b);
    own.push(counter.snapshot());
    counter.reset();
  }

  const F = fb.build(1.2, 0.6);
  const H = hb.build(1.2, 0.5);
  const P = pb.build(1.2, 0.5);
  const B = bb.build(1.2, 0.6);
  const G = gb.build(1.2, 0.6);

  const cite: number[][] = [];
  const citedBy: number[][] = kept.map(() => []);
  const xlink: number[][] = kept.map(() => []);
  for (let i = 0; i < n; i++) {
    const body = kept[i].body;
    const refs = new Set<number>();
    for (const r of soRefs(body, 10)) {
      const j = byLabel.get(r);
      if (j !== undefined) refs.add(j);
    }
    if (appendix[i]) {
      for (const m of body.matchAll(patternsFor(body).clause)) {
        const j = byLabel.get("Appendix " + appendix[i] + " cl " + m[1]);
        if (j !== undefined) refs.add(j);
      }
    } else {
      for (const m of body.matchAll(patternsFor(body).app)) for (const j of apps.get(m[1]) ?? []) refs.add(j);
    }
    refs.delete(i);
    const list = [...refs].sort((a, b) => a - b);
    cite.push(list);
    for (const j of list) citedBy[j].push(i);
    for (const r of links[i]) {
      const j = byLabel.get(r);
      if (j !== undefined) {
        xlink[i].push(j);
        xlink[j].push(i);
      }
    }
  }

  // Context: text borrowed from linked units and close neighbours.
  const xb = new PostingsBuilder(n);
  for (let i = 0; i < n; i++) {
    const nb = new Set<number>([...cite[i], ...citedBy[i]]);
    for (const j of kept[i].corpus === "speakers_rulings" ? xlink[i].slice(0, 12) : xlink[i]) nb.add(j);
    const grp = near.get(nearKeys[i]) as number[];
    if (grp.length <= 25) for (const j of grp) nb.add(j);
    nb.delete(i);
    for (const j of nb) {
      const o = own[j];
      for (let k = 0; k < o.t.length; k++) xb.add(o.t[k], o.f[k]);
    }
    xb.endDoc();
  }
  const X = xb.build(1.5, 0.75);

  const desc: Record<string, unknown> = isRecord(descriptions) ? descriptions : {};
  const dlb = new PostingsBuilder(n);
  const dbb = new PostingsBuilder(n);
  const dgb = new PostingsBuilder(n);
  let described = 0;
  let undescribed = 0;
  for (let i = 0; i < n; i++) {
    const label = kept[i].label;
    const text = Object.prototype.hasOwnProperty.call(desc, label) ? descriptionText(desc[label]) : null;
    if (text !== null) {
      described++;
      const ts = tokens(text, cache);
      const ids = toIds(ts);
      dlb.addAll(ids);
      addPairs(dbb, lex, ids);
      addGrams(dgb, lex, ts, buf);
    } else if (!dead[i]) undescribed++;
    dlb.endDoc();
    dbb.endDoc();
    dgb.endDoc();
  }
  let orphanDescriptions = 0;
  for (const k of Object.keys(desc)) if (!byLabel.has(k)) orphanDescriptions++;

  const index: CandidateIndex = {
    stats: Object.freeze({
      units: n,
      live: live.length,
      skipped: input.length - n,
      described,
      undescribed,
      orphanDescriptions,
    }),
  };
  const excluded = unitRules().excluded;
  const state: State = {
    n,
    labels: kept.map((u) => u.label),
    bodies: kept.map((u) => u.body),
    long: kept.map((u, i) => (dead[i] ? null : prepareLongText(u.body, cache))),
    everyone: Int32Array.from({ length: n }, (_, i) => i),
    live: Int32Array.from(live),
    offered: Int32Array.from(live.filter((i) => !excluded.has(kept[i].label))),
    lex,
    F,
    H,
    P,
    B,
    G,
    X,
    DL: dlb.build(1.2, 0.6),
    DB: dbb.build(1.2, 0.6),
    DG: dgb.build(1.2, 0.6),
    links: kept.map((_, i) => [...cite[i], ...citedBy[i]]),
  };
  Object.defineProperty(index, STATE_KEY, { value: state, enumerable: false });
  return Object.freeze(index);
}

// ---------------------------------------------------------------- Querying

function lexicalScores(s: State, q: Query): Float64Array {
  const out = s.F.score(q.ids);
  addWeighted(out, s.H.score(q.ids), 0.3);
  addWeighted(out, s.P.score(q.ids), 0.3);
  addWeighted(out, s.B.score(q.pairs), 0.4);
  addWeighted(out, s.G.score(rareGrams(s.G, q.grams, s.n)), 0.7);
  addWeighted(out, s.X.score(q.ids), 0.3);
  normaliseScores(out);

  const spread = new Float64Array(s.n);
  topK(out, s.everyone, SEEDS, true).forEach((seed, r) => {
    const nb = s.links[seed];
    if (!nb.length) return;
    const d = DECAY[r] / Math.sqrt(Math.max(1, nb.length / 6));
    for (const j of nb) spread[j] += d;
  });
  addWeighted(out, normaliseScores(spread), 0.3);
  return out;
}

function descriptionScores(s: State, q: Query): Float64Array {
  const a = s.DL.score(q.ids);
  const b = s.DB.score(q.pairs);
  const g = s.DG.score(rareGrams(s.DG, q.grams, s.n));
  for (let i = 0; i < s.n; i++) a[i] = a[i] + 0.4 * b[i] + 0.7 * g[i];
  return a;
}

/**
 * Up to 40 candidate units for a question, best first. Excluded units are scored and fused with the rest, so
 * that other ranks stay put, and are left out when the list is taken. Long units in that list then get more text.
 * 'rules' is for replaying older recordings only: it keeps excluded units and the narrower text.
 */
export function findCandidates(index: CandidateIndex, question: string, rules?: UnitRulesOption): Candidate[] {
  const s = stateOf(index);
  if (!s) throw new TypeError("findCandidates: index was not made by buildIndex");
  const on = unitRulesOn(rules);
  const pool = on ? s.offered : s.live;
  if (!pool.length) return [];
  const q = makeQuery(str(question), s.lex);

  const fused = new Float64Array(s.n);
  for (const v of [lexicalScores(s, q), descriptionScores(s, q)]) {
    const order = topK(v, s.live, FUSION_DEPTH, true);
    for (let r = 0; r < order.length; r++) fused[order[r]] += 1 / (FUSION_K + 1 + r);
  }

  let terms: WindowTerm[] | null = null;
  const top = topK(fused, pool, MAX_CANDIDATES, false);
  const list = top.map((i) => {
    const long = s.long[i];
    if (long && !terms) {
      terms = q.uniq
        .map((term, k) => ({ term, idf: s.F.idfOf(q.ids[k]) }))
        .sort((x, y) => compareCodePoints(x.term, y.term));
    }
    return { label: s.labels[i], text: (on ? baseWindow : windowOf)(s.bodies[i], long, terms ?? []) };
  });
  return on ? widen(list, (_, r) => s.bodies[top[r]]) : list;
}
