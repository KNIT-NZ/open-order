import { LEXICON, type Relation } from "@/lib/guard/lexicon";
import { COMPARATIVE_AUTHORITY_WORDS, matchRankExpression, readComparative } from "@/lib/guard/rank-verbs";
import { parse as parseHierarchy } from "@/lib/guard/grammar/hierarchy-parser";

export type ExtractFailureReason = "empty" | "garbage" | "truncated" | "overlong" | "mixed-script" | "timeout" | "exception" | "low-confidence";

export type PhraseHit = {
  lexeme: { id: string; relation: Relation | "NONE"; phrase: string; passive: boolean };
  at: number;
  end: number;
  structural?: boolean;
  subjectType?: string;
  objectType?: string;
  subjectText?: string;
  objectText?: string;
  polarity?: 1 | -1;
  polarityIncluded?: boolean;
  modality?: string | null;
  attribution?: AttributionKind;
  exceptionFavours?: boolean;
  gapPartial?: boolean;
  qualified?: boolean;
  ambiguous?: boolean;
  voice?: "active" | "passive";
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
  if (/^[.,;:?!()[\]"'“”‘’—–\-/…]+$/u.test(token)) return false;
  return true;
}

function truncated(text: string): boolean {
  const quotes = text.match(/"/g)?.length ?? 0;
  return quotes % 2 === 1;
}

export type ExtractOptions = { forceException?: boolean; deadline?: number; now?: () => number };

const CLOSED = new Set([
  "the", "a", "an", "this", "that", "these", "those", "of", "to", "by", "in", "on", "for", "with", "from",
  "and", "or", "but", "not", "no", "do", "does", "did", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "may", "might", "can", "could", "will", "would", "must", "should", "shall",
  "than", "as", "at", "if", "where", "when", "which", "who", "their", "its", "so", "over", "under",
]);

const ENTITY_WORD = new Set(["ruling", "rulings", "precedent", "precedents", "decision", "decisions", "speaker", "chair", "order", "orders", "practice", "custom", "convention", "house", "member", "members", "act"]);

type Classified = { relation: Relation | "NONE"; id: string; phrase: string; passive: boolean };

function classifyLexical(tokens: string[]): Classified | null {
  if (tokens.length === 0 || tokens.length > 6) return null;
  const rank = matchRankExpression(tokens);
  if (rank) {
    const prefix = tokens.slice(0, rank.at);
    const rest = tokens.slice(rank.end);
    const filler = new Set(["have", "has", "had", "having", "is", "are", "was", "were", "be", "been", "being", "not"]);
    if (prefix.every((token) => filler.has(token)) && rest.every((token) => token === "over" || token === "against" || token === "than" || token === "by" || token === "to")) {
      return { relation: "ABOVE", id: "rank-structural", phrase: rank.surface, passive: rest.includes("by") || rank.passive };
    }
  }
  for (const rel of RELATIONS) {
    if (rel.parts.length === tokens.length && rel.parts.every((part, index) => part === tokens[index])) {
      return { relation: rel.relation, id: rel.id, phrase: rel.phrase, passive: rel.passive };
    }
  }
  if (tokens.length === 1 && (isOpenVerb(tokens[0] ?? "") || tokens[0] === "have" || tokens[0] === "has" || tokens[0] === "had")) {
    return { relation: "NONE", id: "open", phrase: tokens[0] ?? "", passive: false };
  }
  return null;
}

function isOpenVerb(token: string): boolean {
  return /^[a-z][a-z'-]{2,}$/.test(token) && !CLOSED.has(token) && !ENTITY_WORD.has(token) && !DEGREE.includes(token);
}

function isOpenNoun(token: string): boolean {
  return /^[a-z][a-z0-9'-]*$/i.test(token) && !CLOSED.has(token) && !ENTITY_WORD.has(token);
}

function isAuthority(token: string): boolean {
  return (COMPARATIVE_AUTHORITY_WORDS as readonly string[]).includes(token)
    || DEGREE.includes(token)
    || token === "authoritative" || token === "superior" || token === "inferior" || token === "senior" || token === "junior"
    || token === "stronger" || token === "weaker" || token === "powerful" || token === "priority" || token === "weight";
}

function comparativeOf(tokens: string[], obj: { type: string; text: string }) {
  const compared = readComparative(tokens);
  if (!compared) return null;
  return {
    relation: compared.direction === "EQUAL" ? "EQUAL" : compared.direction,
    id: "comparative",
    phrase: "comparative",
    obj,
    polarityIncluded: compared.polarityIncluded,
    qualified: compared.qualified,
    ambiguous: compared.ambiguous,
    polarity: compared.polarityIncluded ? 1 : (tokens.some((token) => token === "no" || token === "not") ? -1 : 1),
  };
}

/** Parse already-normalised tokens. Failure is UNCERTAIN for the decision layer, never KEEP. */
export function extractClause(norms: readonly string[], options: ExtractOptions = {}): ClauseExtract {
  const words = norms.map((token) => token.replace(/[.,;:?!…]+$/u, "")).filter((token) => token.length > 0);
  if (words.some((token) => garbageToken(token))) return { ok: false, reason: "garbage" };
  if (words.length > DRAFT_TOKEN_CAP) return { ok: false, reason: "overlong" };
  try {
    const parsed = parseHierarchy(words.join(" "), {
      relations: RELATIONS,
      classify: classifyLexical,
      isOpenNoun,
      isAuthority,
      comparativeOf,
      exceptionFavours: (tokens: string[]) => {
        const ruling = tokens.some((token) => token === "ruling" || token === "rulings" || token === "speaker" || token === "chair");
        const rank = tokens.some((token) => token === "otherwise" || token === "override" || token === "overrides" || token === "prevail" || token === "prevails" || token === "outrank" || token === "outranks" || token === "govern" || token === "governs" || token === "precedence" || token === "depart" || token === "departs");
        return ruling && rank;
      },
      forceException: options.forceException === true,
      deadline: options.deadline ?? Number.POSITIVE_INFINITY,
      now: options.now ?? Date.now,
    }) as { readings: Array<PhraseHit & { id?: string; relation?: Relation | "NONE"; phrase?: string; passive?: boolean }>; unparsed?: boolean };
    if (parsed.unparsed || !parsed.readings?.length) return { ok: false, reason: "low-confidence" };
    const readings = (parsed.readings ?? []).map((item) => ({
      ...item,
      lexeme: { id: item.id ?? item.lexeme?.id ?? "open", relation: item.relation ?? item.lexeme?.relation ?? "NONE", phrase: item.phrase ?? item.lexeme?.phrase ?? "", passive: item.passive ?? item.lexeme?.passive ?? false },
      at: item.at ?? 0,
      end: item.end ?? 0,
      structural: true,
    }));
    const first = readings[0];
    return {
      ok: true,
      readings,
      polarity: first?.polarity ?? 1,
      modality: first?.modality ?? null,
      attribution: first?.attribution ?? "answer",
      words,
    };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "HierarchyParseTimeout" || (error instanceof Error && error.message === "timeout")) return { ok: false, reason: "timeout" };
    return { ok: false, reason: "exception" };
  }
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
  if (!phrase || phrase.lexeme.relation === "NONE") {
    return {
      ok: true,
      map: normalized.map,
      tuple: {
        subject: phrase?.subjectText ?? "",
        subjectType: phrase?.subjectType ?? "NONE",
        relation: "NONE",
        object: phrase?.objectText ?? "",
        objectType: phrase?.objectType ?? "NONE",
        polarity: phrase?.polarity ?? extracted.polarity,
        modality: phrase?.modality ?? extracted.modality,
        attribution: phrase?.attribution ?? extracted.attribution,
        voice: phrase?.voice ?? "active",
      },
    };
  }
  return {
    ok: true,
    map: normalized.map,
    tuple: {
      subject: phrase.subjectText ?? "",
      subjectType: phrase.subjectType ?? "NONE",
      relation: phrase.lexeme.relation,
      object: phrase.objectText ?? "",
      objectType: phrase.objectType ?? "NONE",
      polarity: phrase.polarityIncluded ? 1 : (phrase.polarity ?? extracted.polarity),
      modality: phrase.modality ?? extracted.modality,
      attribution: phrase.attribution ?? extracted.attribution,
      voice: phrase.lexeme.passive || phrase.voice === "passive" ? "passive" : "active",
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
