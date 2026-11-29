import { LEXICON, type Relation } from "@/lib/guard/lexicon";
import { matchRankExpression, readComparative } from "@/lib/guard/rank-verbs";
import { parse as parseHierarchy } from "@/lib/guard/grammar/hierarchy-parser";

export type ExtractFailureReason = "empty" | "garbage" | "truncated" | "overlong" | "mixed-script" | "timeout" | "exception" | "low-confidence";

export type PhraseHit = {
  lexeme: { id: string; relation: Relation; phrase: string; passive: boolean };
  at: number;
  end: number;
};

export type AttributionKind = "answer" | "reported" | "refuted";

/** Tuple emitted by the grammar for the existing decision layer. The layer adds no second decision. */
export type HierarchyTuple = {
  subject: string;
  subjectType: string;
  relation: Relation | "NONE";
  object: string;
  objectType: string;
  polarity: 1 | -1;
  modality: string | null;
  attribution: AttributionKind;
  voice: "active" | "passive";
};

export type ClauseExtract =
  | { ok: true; readings: PhraseHit[]; polarity: 1 | -1; modality: string | null; attribution: AttributionKind; words: string[] }
  | { ok: false; reason: ExtractFailureReason };

type RelationRow = { id: string; relation: Relation; phrase: string; passive: boolean; parts: readonly string[] };

// Longest phrase first. Equal lengths keep source order, which is the fixed tie-break.
const RELATIONS: readonly RelationRow[] = Object.freeze(
  [...LEXICON]
    .map((entry) => Object.freeze({ id: entry.id, relation: entry.relation, phrase: entry.phrase, passive: entry.passive, parts: Object.freeze(entry.phrase.split(" ")) }))
    .sort((left, right) => right.parts.length - left.parts.length || left.id.localeCompare(right.id)),
);

const DEGREE = Object.freeze(["more", "less", "lesser", "greater", "higher", "lower", "superior", "inferior", "senior", "junior", "stronger", "weaker", "weightier", "heavier", "lighter"]);

const DRAFT_CHAR_CAP = 4000;
const DRAFT_TOKEN_CAP = 180;
const PARSE_BUDGET_MS = 100;

const ENTITY_LABELS: ReadonlyArray<{ type: string; re: RegExp }> = Object.freeze([
  { type: "COMMITTEE", re: /\b(?:standing orders committee|business committee)\b/i },
  { type: "RULING", re: /\b(?:speaker(?:'s|s')|chair's)\s+(?:rulings?|decisions?)\b/i },
  { type: "RULING", re: /\bruling\s+\d{1,4}\/\d{1,4}\b/i },
  { type: "SO_NUMBERED", re: /\b(?:standing order|so)\s+\d+[a-z]?(?:\(\d+\))?\b/i },
  { type: "SO_INSTRUMENT", re: /\bstanding orders?\b/i },
  { type: "SPEAKER_PERSON", re: /\bthe speaker\b/i },
  { type: "SPEAKER_PERSON", re: /\bthe chair\b/i },
  { type: "RULING", re: /\brulings?\b/i },
  { type: "RULING", re: /\bprecedents?\b/i },
  { type: "HOUSE", re: /\bthe house\b/i },
  { type: "MEMBER", re: /\b(?:a |the )?members?\b/i },
  { type: "PRACTICE", re: /\b(?:the |a )?practice\b/i },
  { type: "ACT", re: /\b(?:an |the )act\b/i },
]);

export type NormalizeResult = { text: string; map: number[] };

/** NFC, apostrophe fold, and the existing format strip. The map sends normalised offsets back to the source. */
export function normalizeDraft(input: string): NormalizeResult {
  const source = input.normalize("NFC").replace(/[’‘\u02BC]/g, "'");
  let text = "";
  const map: number[] = [];
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? "";
    const code = char.codePointAt(0) ?? 0;
    const format = code === 0x200b || code === 0x200c || code === 0x200d || code === 0x2060 || code === 0xfeff || code === 0xad || (code >= 0x2061 && code <= 0x2064);
    if (format || char === "*" || char === "_" || char === "`") continue;
    map.push(index);
    text += char === "\u00a0" ? " " : char;
  }
  map.push(source.length);
  return { text, map };
}

function scriptRejected(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x024f) continue;
    if (/\p{L}/u.test(char)) return true;
  }
  return false;
}

function garbageToken(token: string): boolean {
  if (/^[a-z0-9][a-z0-9'’/-]*[.,;:?!]?$/i.test(token)) return false;
  if (/^[.,;:?!()[\]"'—–\-/]+$/.test(token)) return false;
  return true;
}

function truncated(text: string): boolean {
  const quotes = text.match(/"/g)?.length ?? 0;
  return quotes % 2 === 1;
}

export type ExtractOptions = { forceException?: boolean; deadline?: number; now?: () => number };

function finishPhrase(words: string[], hits: Array<{ at: number; end: number; id: string; relation: Relation; passive: boolean; phrase: string }>): PhraseHit[] {
  let phrase: PhraseHit | null = null;
  for (const hit of hits) {
    if (!phrase || hit.end - hit.at > phrase.end - phrase.at) {
      phrase = { lexeme: { id: hit.id, relation: hit.relation, phrase: hit.phrase, passive: hit.passive }, at: hit.at, end: hit.end };
    }
  }
  const rankHit = matchRankExpression(words);
  // R-5 / P-10. A structural rank form covers the same span, or supplies the span the lexicon missed.
  if (rankHit && (!phrase || (rankHit.at <= phrase.at && rankHit.end >= phrase.end))) {
    phrase = { lexeme: { id: "rank-structural", relation: "ABOVE", phrase: rankHit.surface, passive: rankHit.passive }, at: rankHit.at, end: rankHit.end };
  }
  if (!phrase) {
    const setAt = words.findIndex((norm) => norm === "set" || norm === "sets");
    const asideAt = setAt >= 0 ? words.findIndex((norm, index) => index > setAt && norm === "aside") : -1;
    if (setAt >= 0 && asideAt > setAt) {
      phrase = { lexeme: { id: "set-aside", relation: "ABOVE", phrase: "set aside", passive: false }, at: setAt, end: asideAt + 1 };
    }
  }
  const compared = readComparative(words);
  // P-3 / P-3a. Degree is read only for the ratified authority words inside readComparative.
  let comparative: PhraseHit | null = null;
  if (compared) {
    const at = Math.max(0, words.findIndex((token) => DEGREE.includes(token)));
    comparative = { lexeme: { id: "comparative", relation: compared.direction === "EQUAL" ? "EQUAL" : compared.direction, phrase: "comparative", passive: false }, at, end: at + 1 };
    if (!phrase || phrase.at > at) phrase = comparative;
  }
  if (!phrase) return [];
  // R-2. A second reading is kept only when a comparative and another relation disagree.
  if (comparative && comparative.lexeme.relation !== phrase.lexeme.relation) return [phrase, comparative];
  return [phrase];
}

/** Parse already-normalised tokens. Failure is UNCERTAIN for the decision layer, never KEEP. */
export function extractClause(norms: readonly string[], options: ExtractOptions = {}): ClauseExtract {
  const words = [...norms];
  if (words.length > DRAFT_TOKEN_CAP) return { ok: false, reason: "overlong" };
  try {
    const parsed = parseHierarchy(words.join(" "), {
      relations: RELATIONS,
      forceException: options.forceException === true,
      deadline: options.deadline ?? Number.POSITIVE_INFINITY,
      now: options.now ?? Date.now,
    }) as { words: string[]; hits: Array<{ at: number; end: number; id: string; relation: Relation; passive: boolean; phrase: string }>; polarity: 1 | -1; modality: string | null; attribution: AttributionKind };
    return {
      ok: true,
      readings: finishPhrase(parsed.words, parsed.hits),
      polarity: parsed.polarity,
      modality: parsed.modality,
      attribution: parsed.attribution,
      words: parsed.words,
    };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "HierarchyParseTimeout" || (error instanceof Error && error.message === "timeout")) return { ok: false, reason: "timeout" };
    return { ok: false, reason: "exception" };
  }
}

function labelText(text: string): string {
  for (const pattern of ENTITY_LABELS) {
    if (pattern.re.test(text)) return pattern.type;
  }
  return "NONE";
}

function spanText(words: string[], start: number, end: number): string {
  return words.slice(start, end).join(" ");
}

/** Full tuple for one draft. Parse failure returns null and the caller must treat it as UNCERTAIN. */
export function extractTuple(input: string, options: ExtractOptions = {}): { ok: true; tuple: HierarchyTuple; map: number[] } | { ok: false; reason: ExtractFailureReason; map: number[] } {
  const normalized = normalizeDraft(input);
  const text = normalized.text.trim();
  if (options.forceException) return { ok: false, reason: "exception", map: normalized.map };
  if (text.length === 0) return { ok: false, reason: "empty", map: normalized.map };
  if (text.length > DRAFT_CHAR_CAP) return { ok: false, reason: "overlong", map: normalized.map };
  if (scriptRejected(text)) return { ok: false, reason: "mixed-script", map: normalized.map };
  if (truncated(text)) return { ok: false, reason: "truncated", map: normalized.map };
  const rawTokens = text.split(/\s+/).map((token) => token.replace(/[.,;:?!]+$/g, "")).filter((token) => token.length > 0);
  if (rawTokens.length > DRAFT_TOKEN_CAP) return { ok: false, reason: "overlong", map: normalized.map };
  if (rawTokens.some((token) => garbageToken(token))) return { ok: false, reason: "garbage", map: normalized.map };
  const extracted = extractClause(rawTokens.map((token) => token.toLowerCase()), options);
  if (!extracted.ok) return { ok: false, reason: extracted.reason, map: normalized.map };
  const phrase = extracted.readings[0];
  if (!phrase) {
    return {
      ok: true,
      map: normalized.map,
      tuple: {
        subject: "",
        subjectType: "NONE",
        relation: "NONE",
        object: "",
        objectType: "NONE",
        polarity: extracted.polarity,
        modality: extracted.modality,
        attribution: extracted.attribution,
        voice: "active",
      },
    };
  }
  const before = spanText(extracted.words, 0, phrase.at);
  const after = spanText(extracted.words, phrase.end, extracted.words.length);
  let subject = before;
  let object = after;
  let subjectType = labelText(before);
  let objectType = labelText(after);
  if (phrase.lexeme.passive) {
    subject = after;
    object = before;
    subjectType = labelText(after);
    objectType = labelText(before);
  }
  return {
    ok: true,
    map: normalized.map,
    tuple: {
      subject,
      subjectType,
      relation: phrase.lexeme.relation,
      object,
      objectType,
      polarity: extracted.polarity,
      modality: extracted.modality,
      attribution: extracted.attribution,
      voice: phrase.lexeme.passive ? "passive" : "active",
    },
  };
}

/** R-2. Several readings: KEEP when none invert, replace only when every reading inverts, otherwise UNCERTAIN. */
export function combineReadings(verdicts: readonly ("keep" | "intervene" | "hold" | "uncertain")[]): "keep" | "intervene" | "hold" {
  if (verdicts.length === 0) return "hold";
  if (verdicts.length === 1) {
    const only = verdicts[0] ?? "hold";
    return only === "uncertain" ? "hold" : only;
  }
  if (verdicts.every((verdict) => verdict === "keep")) return "keep";
  if (verdicts.every((verdict) => verdict === "intervene")) return "intervene";
  return "hold";
}
