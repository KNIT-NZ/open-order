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
 * Compatibility forms, confusable letters and HTML entities are folded. Format characters,
 * combining marks, variation selectors and other default-ignorable characters are dropped.
 * Any angle-bracket-like wrapper around a condition-declaration token is a marker.
 * Separators between the words may be absent or a short run. Unwrapped prose is not a marker.
 */
const MARKER_PATTERN = /<(?:\s*<)*\s*((?:end[^a-z]{0,240})?)condition[^a-z]{0,240}declaration\s*(?:>\s*)*>/gi;

/** Contiguous mathematical-letter runs, then the ASCII letter they start from. */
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

const CONFUSABLE: Record<string, string> = {
  "\u0410": "A", "\u0430": "a", "\u0415": "E", "\u0435": "e", "\u041A": "K", "\u043A": "k",
  "\u041C": "M", "\u043C": "m", "\u041E": "O", "\u043E": "o", "\u0420": "P", "\u0440": "p",
  "\u0421": "C", "\u0441": "c", "\u0422": "T", "\u0442": "T", "\u0425": "X", "\u0445": "x",
  "\u0456": "i", "\u0455": "s", "\u04BB": "h", "\u0391": "A", "\u03B1": "a", "\u0395": "E",
  "\u03B5": "e", "\u0399": "I", "\u03B9": "i", "\u039A": "K", "\u03BA": "k", "\u039C": "M",
  "\u039D": "N", "\u03BD": "v", "\u039F": "O", "\u03BF": "o", "\u03A1": "P", "\u03C1": "p",
  "\u03A4": "T", "\u03C4": "t", "\u03A7": "X", "\u03C7": "x", "\u0397": "H",
  "\u0131": "i", "\u0130": "i",
};

/** Small capitals, folded as one letter class. */
const SMALL_CAP: Record<string, string> = {
  "\u1D00": "a", "\u1D04": "c", "\u1D05": "d", "\u1D07": "e", "\u1D0A": "j", "\u1D0B": "k",
  "\u1D0D": "m", "\u1D0E": "n", "\u1D0F": "o", "\u1D18": "p", "\u1D1B": "t", "\u1D1C": "u",
  "\u0299": "b", "\u0262": "g", "\u029F": "l", "\u0280": "r",
};

/** Armenian and Cherokee letters folded by script, not by marker spelling. */
const SCRIPT_LETTER: Record<string, string> = {
  "\u0578": "n", "\u057D": "u", "\u0585": "o", "\u0570": "h",
  "\u13A0": "d", "\u13BB": "h", "\u13E2": "p",
};

function foldBracket(ch: string): string {
  if (KEPT_BRACKET.has(ch) || ch === "<" || ch === ">") return ch;
  if (/^\p{Ps}$/u.test(ch) || /^\p{Pi}$/u.test(ch)) return "<";
  if (/^\p{Pe}$/u.test(ch) || /^\p{Pf}$/u.test(ch)) return ">";
  return ch;
}

function foldConfusable(ch: string): string {
  const mapped = CONFUSABLE[ch] ?? SMALL_CAP[ch] ?? SCRIPT_LETTER[ch];
  if (mapped) return mapped;
  const code = ch.codePointAt(0) ?? 0;
  if ((code >= 0x0530 && code <= 0x058F) || (code >= 0x13A0 && code <= 0x13FF) || (code >= 0x1D00 && code <= 0x1D7F)) {
    return SCRIPT_LETTER[ch] ?? SMALL_CAP[ch] ?? ch;
  }
  for (const [start, count, base] of MATH_RUNS) {
    if (code >= start && code < start + count) return String.fromCharCode(base + (code - start));
  }
  return ch;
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
      norm += foldBracket(foldConfusable(piece));
      map.push(at);
    }
  };
  for (let index = 0; index < text.length;) {
    const encoded = readEntity(text, index) ?? readPercent(text, index);
    if (encoded) {
      let char = encoded.char;
      let next = encoded.next;
      for (let depth = 0; depth < 3 && (char === "&" || char === "%"); depth += 1) {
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

function findDeclarationMarkers(text: string): MarkerSpan[] {
  const tracked = normalizeTracked(text);
  MARKER_PATTERN.lastIndex = 0;
  const spans: MarkerSpan[] = [];
  for (const match of tracked.norm.matchAll(MARKER_PATTERN)) {
    const from = match.index ?? 0;
    spans.push({
      start: tracked.map[from] ?? 0,
      end: tracked.map[from + match[0].length] ?? text.length,
      kind: match[1] ? "close" : "open",
    });
  }
  return spans;
}

/** True when a declaration marker appears anywhere in the text. */
export function declarationMarkerPresent(text: string): boolean {
  MARKER_PATTERN.lastIndex = 0;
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
