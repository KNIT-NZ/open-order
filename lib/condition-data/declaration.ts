import { conditionDataCalls } from "@/lib/condition-data/flag";

export type Sentence = {
  idx: number;
  paragraph_idx: number;
  in_bottom_line: boolean;
  role: "rule" | "conditional" | "consequence" | "qualification" | "other";
  cited_cpk: string | null;
};

export type ConditionSense = "affirmed" | "negated" | "unknown";

export type Claim = {
  cited_cpk: string;
  claim_sentence_idx: number;
  polarity: "yes" | "no" | "unknown";
  holder_id: string | null;
  act: { act_id: string };
  carried: Array<{
    cond_id: string;
    connective: "all" | "any" | "single";
    limb_ids: string[];
    qual_ids: string[];
    sentence_idx: number;
    condition_sense: ConditionSense;
  }>;
  fixed_by_question: Array<{
    cond_id: string;
    limb_ids: string[];
    qual_ids: string[];
    sense: "met" | "not_met";
  }>;
  entailed: Array<{
    cond_id: string;
    entailed_by_id: string;
    sentence_idx: number;
    condition_sense: ConditionSense;
  }>;
  exceptions_addressed: Array<{
    exc_id: string;
    sense: "not_applicable" | "applicable" | "unknown";
  }>;
};

export type Declaration = { sentences: Sentence[]; claims: Claim[] };

export type PlanInput = {
  act_id: string;
  actor_id: string | null;
  fixed_conditions: Array<{ cond_id: string; limb_ids: string[]; sense: "met" | "not_met" }>;
};

export type ExtractResult =
  | { ok: true; text: string; declaration: Declaration }
  | { ok: false; reason: "absent" | "duplicated" | "not_trailing" | "invalid"; text: string };

const KEPT_BRACKET = new Set(["(", ")", "[", "]", "{", "}", "\u201C", "\u201D", "\u2018", "\u2019"]);
const NAMED_ENTITY: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'", nbsp: " " };

/**
 * One scanner for extraction, the residual check, held deltas and the terminal check.
 * Compatibility forms are folded and entities and percent-encoding are decoded until stable,
 * including a named-entity wrapper with a missing semicolon or a second layer of encoding.
 * Format and default-ignorable characters are dropped. Punctuation or a symbol around a
 * declaration token is a marker, including an unclosed wrapper. One differing letter, a digit, or an unresolved letter can
 * stand for one token letter. A different interior of the same length is not a marker.
 */
const WRAP = /<(?:\s*<)*([^<>]*?)(?:>\s*)*>/gi;

/** Mathematical letter blocks are 26-letter runs. The third value is the ASCII code they start from. */
const MATH_RUNS: ReadonlyArray<readonly [number, number, number]> = [
  [0x1D400, 26, 65], [0x1D41A, 26, 97],
  [0x1D434, 26, 65], [0x1D44E, 26, 97],
  [0x1D468, 26, 65], [0x1D482, 26, 97],
  [0x1D4D0, 26, 65], [0x1D4EA, 26, 97],
  [0x1D56C, 26, 65], [0x1D586, 26, 97],
  [0x1D5A0, 26, 65], [0x1D5BA, 26, 97],
  [0x1D5D4, 26, 65], [0x1D5EE, 26, 97],
  [0x1D608, 26, 65], [0x1D622, 26, 97],
  [0x1D63C, 26, 65], [0x1D656, 26, 97],
  [0x1D670, 26, 65], [0x1D68A, 26, 97],
];

function foldBracket(ch: string): string {
  if (KEPT_BRACKET.has(ch) || ch === "<" || ch === ">") return ch;
  if (/^\p{Ps}$/u.test(ch) || /^\p{Pi}$/u.test(ch)) return "<";
  if (/^\p{Pe}$/u.test(ch) || /^\p{Pf}$/u.test(ch)) return ">";
  return ch;
}

/** Resolve a letter by compatibility or by its mathematical-alphabet block. Other letters stay unresolved. */
function foldLetter(ch: string): string {
  const folded = ch.normalize("NFKD");
  if (/^[a-z]+$/i.test(folded)) return folded.toLowerCase();
  const code = ch.codePointAt(0) ?? 0;
  for (const [start, count, base] of MATH_RUNS) {
    if (code >= start && code < start + count) return String.fromCharCode(base + (code - start)).toLowerCase();
  }
  return ch;
}

const DECLARATION_TOKEN = {
  close: "endconditiondeclaration",
  open: "conditiondeclaration",
} as const;

/**
 * A resolved letter matches the token letter. One differing letter can stand for the letter it replaces.
 * A digit can stand for one letter or separate the two words. An unresolved letter stands for one letter.
 * Case does not matter. A different interior of the same length is not a token.
 */
type TokenGlyph = { kind: "digit" } | { kind: "wild" } | { kind: "letter"; value: string };

function tokenGlyphs(interior: string): TokenGlyph[] {
  const glyphs: TokenGlyph[] = [];
  for (const ch of interior) {
    if (/[0-9]/.test(ch)) glyphs.push({ kind: "digit" });
    else if (/\p{L}/u.test(ch)) {
      const folded = foldLetter(ch).toLowerCase();
      glyphs.push(/^[a-z]$/.test(folded) ? { kind: "letter", value: folded } : { kind: "wild" });
    }
  }
  return glyphs;
}

function glyphsMatch(glyphs: TokenGlyph[], token: string): boolean {
  const budget = 1;
  const reachable: boolean[][][] = Array.from({ length: glyphs.length + 1 }, () =>
    Array.from({ length: token.length + 1 }, () => Array(budget + 1).fill(false)));
  reachable[0][0][0] = true;
  for (let glyphIndex = 0; glyphIndex <= glyphs.length; glyphIndex += 1) {
    for (let tokenIndex = 0; tokenIndex <= token.length; tokenIndex += 1) {
      for (let used = 0; used <= budget; used += 1) {
        if (!reachable[glyphIndex][tokenIndex][used] || glyphIndex === glyphs.length) continue;
        const glyph = glyphs[glyphIndex];
        if (glyph.kind === "digit") reachable[glyphIndex + 1][tokenIndex][used] = true;
        if (tokenIndex >= token.length) continue;
        if (glyph.kind === "digit" || glyph.kind === "wild") reachable[glyphIndex + 1][tokenIndex + 1][used] = true;
        else if (glyph.value === token[tokenIndex]) reachable[glyphIndex + 1][tokenIndex + 1][used] = true;
        else if (used < budget) reachable[glyphIndex + 1][tokenIndex + 1][used + 1] = true;
      }
    }
  }
  return reachable[glyphs.length][token.length].some(Boolean);
}

function tokenKind(interior: string): "open" | "close" | null {
  const glyphs = tokenGlyphs(interior);
  const letters = glyphs.filter((glyph) => glyph.kind !== "digit").length;
  const open = glyphsMatch(glyphs, DECLARATION_TOKEN.open);
  const close = glyphsMatch(glyphs, DECLARATION_TOKEN.close);
  if (close && letters === DECLARATION_TOKEN.close.length) return "close";
  if (open && letters === DECLARATION_TOKEN.open.length) return "open";
  if (close && !open) return "close";
  if (open && !close) return "open";
  if (close && open) return letters >= DECLARATION_TOKEN.close.length ? "close" : "open";
  return null;
}

/** Same character fold the marker scanner uses, so a confusable letter cannot hide a word. */
export function normalizeScanWord(raw: string): string {
  let out = "";
  for (const ch of raw.normalize("NFKD")) {
    if (isDropped(ch)) continue;
    const folded = foldLetter(ch);
    if (/[a-z]/i.test(folded)) out += folded.toLowerCase();
    else if (/[0-9]/.test(folded)) out += folded;
    else if (/\p{L}/u.test(folded) || /\p{L}/u.test(ch)) out += "?";
  }
  if (out.length > 0) return out;
  return [...raw.normalize("NFKD")].filter((ch) => !isDropped(ch)).join("");
}

function isDropped(ch: string): boolean {
  if (/^\p{Cf}$/u.test(ch) || /^\p{M}$/u.test(ch)) return true;
  const code = ch.codePointAt(0) ?? 0;
  return code === 0x115F || code === 0x1160 || code === 0x3164 || code === 0xFFA0 || code === 0x2800;
}

function readEntity(text: string, index: number): { char: string; next: number } | null {
  if (text[index] !== "&") return null;
  const named = /^&(lt|gt|amp|quot|apos|nbsp);?/i.exec(text.slice(index));
  if (named) return { char: NAMED_ENTITY[named[1].toLowerCase()], next: index + named[0].length };
  const numeric = /^&#(x[0-9a-f]+|\d+);?/i.exec(text.slice(index));
  if (!numeric) return null;
  const code = numeric[1].toLowerCase().startsWith("x") ? Number.parseInt(numeric[1].slice(1), 16) : Number(numeric[1]);
  if (!Number.isInteger(code) || code < 0 || code > 0x10FFFF) return null;
  return { char: String.fromCodePoint(code), next: index + numeric[0].length };
}

function readPercent(text: string, index: number): { char: string; next: number } | null {
  const hex = /^%([0-9a-f]{2})/i.exec(text.slice(index));
  if (!hex) return null;
  return { char: String.fromCharCode(Number.parseInt(hex[1], 16)), next: index + 3 };
}

function normalizeTracked(text: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  const push = (ch: string, at: number) => {
    for (const piece of ch.normalize("NFKD")) {
      if (isDropped(piece)) continue;
      norm += foldBracket(foldLetter(piece));
      map.push(at);
    }
  };
  for (let index = 0; index < text.length;) {
    const encoded = readEntity(text, index) ?? readPercent(text, index);
    if (encoded) {
      let char = encoded.char;
      let next = encoded.next;
      for (let depth = 0; depth < 8 && (char === "&" || char === "%"); depth += 1) {
        const again = char === "&" ? readEntity(`${char}${text.slice(next)}`, 0) : readPercent(`${char}${text.slice(next)}`, 0);
        if (!again) break;
        char = again.char;
        next += again.next - 1;
      }
      push(char, index);
      index = next;
      continue;
    }
    const code = text.codePointAt(index);
    const raw = String.fromCodePoint(code ?? 0);
    const next = index + raw.length;
    if (!isDropped(raw)) push(raw, index);
    index = next;
  }
  map.push(text.length);
  return { norm, map };
}

type MarkerSpan = { start: number; end: number; kind: "open" | "close" };

function entityWrapperSpans(norm: string): MarkerSpan[] {
  const spans: MarkerSpan[] = [];
  for (let index = 0; index < norm.length; index += 1) {
    if (norm[index] !== "&") continue;
    const openRun = /^([a-z][a-z0-9]*)/i.exec(norm.slice(index + 1));
    if (!openRun) continue;
    const openLetters = openRun[1];
    for (let openLen = 1; openLen <= openLetters.length; openLen += 1) {
      let bodyAt = index + 1 + openLen;
      const openSemi = norm[bodyAt] === ";";
      if (openSemi) bodyAt += 1;
      if (openSemi && openLen !== openLetters.length) continue;
      const closeAt = norm.indexOf("&", bodyAt);
      if (closeAt <= bodyAt) continue;
      const kind = tokenKind(norm.slice(bodyAt, closeAt));
      if (!kind) continue;
      const closeRun = /^([a-z][a-z0-9]*)/i.exec(norm.slice(closeAt + 1));
      if (!closeRun) continue;
      let end = closeAt + 1 + closeRun[1].length;
      if (norm[end] === ";") end += 1;
      else if (end < norm.length && /[a-z0-9]/i.test(norm[end])) continue;
      spans.push({ start: index, end, kind });
      break;
    }
  }
  return spans;
}

function findDeclarationMarkers(text: string): MarkerSpan[] {
  const tracked = normalizeTracked(text);
  WRAP.lastIndex = 0;
  const spans: MarkerSpan[] = [];
  const push = (start: number, end: number, kind: "open" | "close") => {
    const from = tracked.map[start] ?? 0;
    const to = tracked.map[end] ?? text.length;
    if (to <= from || spans.some((span) => from < span.end && to > span.start)) return;
    spans.push({ start: from, end: to, kind });
  };
  for (const match of tracked.norm.matchAll(WRAP)) {
    const kind = tokenKind(match[1] ?? "");
    if (!kind) continue;
    const from = match.index ?? 0;
    push(from, from + match[0].length, kind);
  }
  for (const span of entityWrapperSpans(tracked.norm)) push(span.start, span.end, span.kind);
  for (const span of anyWrapperSpans(tracked.norm)) push(span.start, span.end, span.kind);
  return spans;
}

/** A token at the start of a short wrapper interior, so an unclosed wrapper still counts. */
function tokenPrefix(text: string): { kind: "open" | "close"; end: number } | null {
  let letters = 0;
  const min = DECLARATION_TOKEN.open.length - 1;
  const max = DECLARATION_TOKEN.close.length + 2;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (/\p{L}/u.test(ch)) letters += 1;
    else if (!/[0-9]/.test(ch)) continue;
    if (letters < min) continue;
    const kind = tokenKind(text.slice(0, index + 1));
    if (kind) return { kind, end: index + 1 };
    if (letters > max) break;
  }
  return null;
}

function nextClass(norm: string, from: number, end: number, pattern: RegExp): number {
  for (let index = from; index < end; index += 1) {
    if (pattern.test(norm[index])) return index;
  }
  return -1;
}

/** A declaration token inside punctuation or a symbol, including an unclosed wrapper. Ordinary citations do not match. */
function anyWrapperSpans(norm: string): MarkerSpan[] {
  const spans: MarkerSpan[] = [];
  const window = (DECLARATION_TOKEN.close.length + 8) * 4;
  for (let index = 0; index < norm.length; index += 1) {
    const opener = norm[index];
    const horizon = Math.min(norm.length, index + 1 + window);
    let closeAt = -1;
    if (/^\p{Ps}$/u.test(opener)) closeAt = nextClass(norm, index + 1, horizon, /^\p{Pe}$/u);
    else if (/^\p{Pi}$/u.test(opener)) closeAt = nextClass(norm, index + 1, horizon, /^\p{Pf}$/u);
    else if (/^[\p{P}\p{S}\p{Lm}]$/u.test(opener)) {
      const at = norm.indexOf(opener, index + 1);
      closeAt = at >= 0 && at < horizon ? at : -1;
    } else continue;
    const interiorEnd = closeAt < 0 ? horizon : closeAt;
    const found = tokenPrefix(norm.slice(index + 1, interiorEnd));
    if (!found) continue;
    const end = closeAt < 0 ? index + 1 + found.end : closeAt + 1;
    spans.push({ start: index, end, kind: found.kind });
  }
  return spans;
}

/** True when a declaration marker appears anywhere in the text. */
export function declarationMarkerPresent(text: string): boolean {
  WRAP.lastIndex = 0;
  return findDeclarationMarkers(text).length > 0;
}

/** True when the pieces, joined in order, contain a declaration marker. */
export function textsHaveDeclarationMarker(texts: readonly string[]): boolean {
  return declarationMarkerPresent(texts.join(""));
}

const ROLES = ["rule", "conditional", "consequence", "qualification", "other"] as const;
const SENSES = ["affirmed", "negated", "unknown"] as const;
const CONNECTIVES = ["all", "any", "single"] as const;
const POLARITY = ["yes", "no", "unknown"] as const;

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const got = Object.keys(value);
  return got.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function int(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100000;
}

function idList(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.length > 0 && item.length <= 80)) return null;
  return [...value];
}

function parseSentence(value: unknown): Sentence | null {
  if (!isObj(value) || !exactKeys(value, ["idx", "paragraph_idx", "in_bottom_line", "role", "cited_cpk"])) return null;
  if (!int(value.idx) || !int(value.paragraph_idx) || typeof value.in_bottom_line !== "boolean") return null;
  if (!oneOf(value.role, ROLES)) return null;
  if (value.cited_cpk !== null && (typeof value.cited_cpk !== "string" || value.cited_cpk.length === 0 || value.cited_cpk.length > 200)) return null;
  return {
    idx: value.idx,
    paragraph_idx: value.paragraph_idx,
    in_bottom_line: value.in_bottom_line,
    role: value.role,
    cited_cpk: value.cited_cpk,
  };
}

function parseClaim(value: unknown): Claim | null {
  if (!isObj(value) || !exactKeys(value, ["cited_cpk", "claim_sentence_idx", "polarity", "holder_id", "act", "carried", "fixed_by_question", "entailed", "exceptions_addressed"])) {
    return null;
  }
  if (typeof value.cited_cpk !== "string" || value.cited_cpk.length === 0 || value.cited_cpk.length > 200) return null;
  if (!int(value.claim_sentence_idx) || !oneOf(value.polarity, POLARITY)) return null;
  if (value.holder_id !== null && (typeof value.holder_id !== "string" || value.holder_id.length === 0 || value.holder_id.length > 80)) return null;
  if (!isObj(value.act) || !exactKeys(value.act, ["act_id"]) || typeof value.act.act_id !== "string" || value.act.act_id.length === 0) return null;
  if (!Array.isArray(value.carried) || !Array.isArray(value.fixed_by_question) || !Array.isArray(value.entailed) || !Array.isArray(value.exceptions_addressed)) {
    return null;
  }
  const carried: Claim["carried"] = [];
  for (const item of value.carried) {
    if (!isObj(item) || !exactKeys(item, ["cond_id", "connective", "limb_ids", "qual_ids", "sentence_idx", "condition_sense"])) return null;
    if (typeof item.cond_id !== "string" || !oneOf(item.connective, CONNECTIVES) || !int(item.sentence_idx) || !oneOf(item.condition_sense, SENSES)) return null;
    const limbIds = idList(item.limb_ids);
    const qualIds = idList(item.qual_ids);
    if (!limbIds || !qualIds) return null;
    carried.push({
      cond_id: item.cond_id,
      connective: item.connective,
      limb_ids: limbIds,
      qual_ids: qualIds,
      sentence_idx: item.sentence_idx,
      condition_sense: item.condition_sense,
    });
  }
  const fixed: Claim["fixed_by_question"] = [];
  for (const item of value.fixed_by_question) {
    if (!isObj(item) || !exactKeys(item, ["cond_id", "limb_ids", "qual_ids", "sense"])) return null;
    if (typeof item.cond_id !== "string" || (item.sense !== "met" && item.sense !== "not_met")) return null;
    const sense = item.sense;
    const limbIds = idList(item.limb_ids);
    const qualIds = idList(item.qual_ids);
    if (!limbIds || !qualIds) return null;
    fixed.push({ cond_id: item.cond_id, limb_ids: limbIds, qual_ids: qualIds, sense });
  }
  const entailed: Claim["entailed"] = [];
  for (const item of value.entailed) {
    if (!isObj(item) || !exactKeys(item, ["cond_id", "entailed_by_id", "sentence_idx", "condition_sense"])) return null;
    if (typeof item.cond_id !== "string" || typeof item.entailed_by_id !== "string" || !int(item.sentence_idx) || !oneOf(item.condition_sense, SENSES)) return null;
    entailed.push({
      cond_id: item.cond_id,
      entailed_by_id: item.entailed_by_id,
      sentence_idx: item.sentence_idx,
      condition_sense: item.condition_sense,
    });
  }
  const exceptions: Claim["exceptions_addressed"] = [];
  for (const item of value.exceptions_addressed) {
    if (!isObj(item) || !exactKeys(item, ["exc_id", "sense"])) return null;
    if (typeof item.exc_id !== "string" || (item.sense !== "not_applicable" && item.sense !== "applicable" && item.sense !== "unknown")) return null;
    const sense = item.sense;
    exceptions.push({ exc_id: item.exc_id, sense });
  }
  return {
    cited_cpk: value.cited_cpk,
    claim_sentence_idx: value.claim_sentence_idx,
    polarity: value.polarity,
    holder_id: value.holder_id,
    act: { act_id: value.act.act_id },
    carried,
    fixed_by_question: fixed,
    entailed,
    exceptions_addressed: exceptions,
  };
}

/** Strict declaration parse. Unknown fields, missing fields and out-of-list values reject it. */
export function parseDeclaration(value: unknown): Declaration | null {
  if (!isObj(value) || !exactKeys(value, ["sentences", "claims"])) return null;
  if (!Array.isArray(value.sentences) || !Array.isArray(value.claims)) return null;
  const sentences: Sentence[] = [];
  for (const item of value.sentences) {
    const sentence = parseSentence(item);
    if (!sentence) return null;
    sentences.push(sentence);
  }
  const claims: Claim[] = [];
  for (const item of value.claims) {
    const claim = parseClaim(item);
    if (!claim) return null;
    claims.push(claim);
  }
  if (new Set(sentences.map((sentence) => sentence.idx)).size !== sentences.length) return null;
  return { sentences, claims };
}

export function parsePlanInput(value: unknown): PlanInput | null {
  if (!isObj(value) || !exactKeys(value, ["act_id", "actor_id", "fixed_conditions"])) return null;
  if (typeof value.act_id !== "string" || value.act_id.length === 0) return null;
  if (value.actor_id !== null && (typeof value.actor_id !== "string" || value.actor_id.length === 0)) return null;
  if (!Array.isArray(value.fixed_conditions)) return null;
  const fixed: PlanInput["fixed_conditions"] = [];
  for (const item of value.fixed_conditions) {
    if (!isObj(item) || !exactKeys(item, ["cond_id", "limb_ids", "sense"])) return null;
    if (typeof item.cond_id !== "string" || (item.sense !== "met" && item.sense !== "not_met")) return null;
    const sense = item.sense;
    const limbIds = idList(item.limb_ids);
    if (!limbIds) return null;
    fixed.push({ cond_id: item.cond_id, limb_ids: limbIds, sense });
  }
  return { act_id: value.act_id, actor_id: value.actor_id, fixed_conditions: fixed };
}

function removeSpans(text: string, spans: readonly MarkerSpan[]): string {
  const ordered = [...spans].sort((left, right) => right.start - left.start);
  let out = text;
  for (const span of ordered) {
    if (span.end > span.start) out = `${out.slice(0, span.start)}${out.slice(span.end)}`;
  }
  return out;
}

/**
 * Remove one trailing declaration block. Absent, duplicated, non-trailing and invalid blocks fail closed.
 * Any recognised marker is removed from the returned text. A block that is not one valid trailing object is a fault.
 */
export function extractConditionDeclaration(text: string): ExtractResult {
  conditionDataCalls.extract += 1;
  const markers = findDeclarationMarkers(text);
  if (markers.length === 0) return { ok: false, reason: "absent", text };
  const opens = markers.filter((marker) => marker.kind === "open");
  const closes = markers.filter((marker) => marker.kind === "close");
  const cleared = removeSpans(text, markers);
  if (opens.length !== 1 || closes.length !== 1 || closes[0].start < opens[0].end) {
    return { ok: false, reason: opens.length + closes.length > 2 ? "duplicated" : "invalid", text: cleared };
  }
  const open = opens[0];
  const close = closes[0];
  if (text.slice(close.end).trim() !== "") return { ok: false, reason: "not_trailing", text: cleared };
  const jsonText = text.slice(open.end, close.start).trim();
  const stripped = text.slice(0, open.start).replace(/[ \t]*\n$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, reason: "invalid", text: stripped };
  }
  const declaration = parseDeclaration(parsed);
  if (!declaration || declarationMarkerPresent(stripped)) return { ok: false, reason: "invalid", text: cleared };
  return { ok: true, text: stripped, declaration };
}
