/**
 * Closed rank-verb list. A negated precedence claim with the Standing Orders
 * as subject is replaced only for a verb on this list, and only after
 * polarity is combined with direction.
 * Sources, cited by file and sha:
 * Legal, R2-DOCTRINE-RULINGS.md
 * sha256 0acc8a13db7f50272930674e32a84f76e2abe9056df0d6e2277ec1567907c15d
 * Principal, PRINCIPAL-RULINGS.md (P-11 replaces P-2)
 * sha256 f93bdc17aa27daa39c077d3eb5f2ada42525c84910b06b6f15db71b0a5a16655
 * Legal, COMPARATIVE-AUTHORITY-WORDS-v0.md, ratified by P-10
 * sha256 0faebdc48ef0499149cb3069e9738ec1ba3d38d7972b026c4cd5317145a64b4d
 * Adding a rank verb is a doctrine change requiring the Principal's ratification.
 * Inflection, aspect, voice and split phrasal forms are derived. No verb is added.
 */
export const RANK_VERBS = [
  "take precedence",
  "prevail",
  "outrank",
  "rank above",
  "outweigh",
  "have the final word",
  "be stronger",
  "govern",
  "dominate",
  "take priority over",
  "have supremacy over",
] as const;

/**
 * P-11, replacing P-2. Active "X binds Y" is read as "Y is bound by X".
 * One constant turns the whole rule off.
 */
export const ACTIVE_BIND_AS_BOUND_BY = true;

/**
 * P-9 option 4. An in-scope pair whose relation cannot be classified is held,
 * not served unmarked. One constant turns the backstop off.
 */
export const FAIL_CLOSED_UNCLASSIFIED = true;

/**
 * P-10. Comparative degree applies only to these authority words.
 * More, -er, greater, higher and superior mean above. Less, lower and inferior mean below.
 * Entries 13 and 14 count only when the comparison is unqualified.
 * Entry 11 (high/low) counts only with sit, stand, rank or be placed.
 * Near-miss words describe detail, time, utility or accessibility, not who prevails, so they stay off.
 */
export const COMPARATIVE_RULE_ENABLED = true;
/** One base word per ratified entry. Paired below-forms are matched with the entry, not as extra entries. */
export const COMPARATIVE_AUTHORITY_WORDS = [
  "weight",
  "force",
  "authority",
  "authoritative",
  "standing",
  "status",
  "rank",
  "binding",
  "senior",
  "superior",
  "high",
  "precedence",
  "power",
  "important",
  "strong",
] as const;

/** Compared words that are not authority. The comparative rule does not apply to them. */
export const COMPARATIVE_NEAR_MISS = [
  "detailed",
  "granular",
  "specific",
  "narrower",
  "longer",
  "shorter",
  "extensive",
  "recent",
  "newer",
  "older",
  "useful",
  "helpful",
  "practical",
  "clearer",
  "easier",
  "relevant",
] as const;

const BE = ["be", "is", "are", "was", "were", "been", "being", "am"];
const TAKE = ["take", "takes", "took", "taken", "taking"];
const HAVE = ["have", "has", "had", "having"];

function formsOf(verb: string): readonly string[] {
  if (verb === "be") return BE;
  if (verb === "take") return TAKE;
  if (verb === "have") return HAVE;
  const stem = verb.endsWith("e") ? verb.slice(0, -1) : verb;
  return [verb, `${verb}s`, `${verb}es`, `${verb}ed`, `${stem}ed`, `${stem}ing`, `${verb}ing`];
}

function headIs(token: string, verb: string): boolean {
  return formsOf(verb).includes(token);
}

/** True when a lexicon phrase is one of the closed rank verbs, including ordinary inflection and an optional particle. */
export function isRankVerb(phrase: string): boolean {
  const tokens = phrase.toLowerCase().split(/\s+/).filter((token, index, all) => token !== "by" || index !== all.length - 1);
  return RANK_VERBS.some((rank) => matchesEntry(tokens, rank));
}

function matchesEntry(tokens: readonly string[], rank: (typeof RANK_VERBS)[number]): boolean {
  const first = tokens[0] ?? "";
  if (rank === "prevail") {
    return headIs(first, "prevail") && (tokens.length === 1 || (tokens.length === 2 && (tokens[1] === "over" || tokens[1] === "against")));
  }
  if (rank === "rank above") {
    return headIs(first, "rank") && tokens[1] === "above" && tokens.length === 2;
  }
  if (rank === "be stronger") {
    const start = BE.includes(first) ? 1 : 0;
    return tokens[start] === "stronger" && (tokens.length === start + 1 || (tokens.length === start + 2 && tokens[start + 1] === "than"));
  }
  if (rank === "take precedence") {
    return headIs(first, "take") && tokens[1] === "precedence" && (tokens.length === 2 || (tokens.length === 3 && tokens[2] === "over"));
  }
  if (rank === "have the final word") {
    return headIs(first, "have") && tokens[1] === "the" && tokens[2] === "final" && tokens[3] === "word" && (tokens.length === 4 || (tokens.length === 5 && tokens[4] === "over"));
  }
  if (rank === "have supremacy over") {
    return headIs(first, "have") && tokens[1] === "supremacy" && (tokens.length === 2 || (tokens.length === 3 && tokens[2] === "over"));
  }
  if (rank === "take priority over") {
    return headIs(first, "take") && tokens[1] === "priority" && tokens[2] === "over" && tokens.length === 3;
  }
  return tokens.length === 1 && headIs(first, rank);
}

export type ComparativeDirection = "ABOVE" | "BELOW" | "EQUAL";

export type ComparativeReading = {
  direction: ComparativeDirection;
  /** "not as / not so W as" already means below, so the caller must not negate again. */
  polarityIncluded: boolean;
  /** Entries 13 and 14 narrowed to a purpose, audience, domain or time. */
  qualified: boolean;
  /** A qualifier is present but its attachment is not clear. */
  ambiguous: boolean;
};

const AUX = new Set(["is", "are", "was", "were", "be", "been", "being", "am", "have", "has", "had", "having", "do", "does", "did", "will", "would", "can", "could", "may", "might", "must", "shall", "should"]);
const POSITIONAL = new Set(["sit", "sits", "sat", "sitting", "stand", "stands", "stood", "standing", "rank", "ranks", "ranked", "ranking", "placed", "place"]);
const RESTRICTED = new Set(["power", "powerful", "important", "matter", "count"]);

const ABOVE_DEGREE = new Set(["more", "greater", "higher", "weightier", "heavier", "stronger", "senior", "superior"]);
const BELOW_DEGREE = new Set(["less", "lesser", "lower", "lighter", "weaker", "junior", "inferior"]);

/**
 * Structural comparative over a clause's tokens. Degree is above or below only
 * for a ratified authority word. Near-miss words are refused.
 */
export function readComparative(
  tokens: readonly string[],
  enabled: boolean = COMPARATIVE_RULE_ENABLED,
  authorityWords: readonly string[] = COMPARATIVE_AUTHORITY_WORDS,
): ComparativeReading | null {
  if (!enabled || authorityWords.length === 0) return null;
  const words = tokens.map((token) => token.toLowerCase());
  if (words.some((token) => (COMPARATIVE_NEAR_MISS as readonly string[]).includes(token)) && !words.some((token) => authorityWords.includes(token as (typeof COMPARATIVE_AUTHORITY_WORDS)[number]))) return null;
  const asThan = asConstruction(words, authorityWords);
  if (asThan) return asThan;
  const hit = authorityHit(words, authorityWords);
  if (!hit) return null;
  const restriction = hit.restricted ? restrictedQualifier(words) : "none";
  if (restriction === "qualified") return { direction: hit.direction, polarityIncluded: false, qualified: true, ambiguous: false };
  if (restriction === "ambiguous") return { direction: hit.direction, polarityIncluded: false, qualified: false, ambiguous: true };
  return { direction: hit.direction, polarityIncluded: false, qualified: false, ambiguous: false };
}

/** Back-compatible degree read used by tests. "widget" stands in for an unratified word. */
export function comparativeDirection(
  phrase: string,
  enabled: boolean = COMPARATIVE_RULE_ENABLED,
  authorityWords: readonly string[] = COMPARATIVE_AUTHORITY_WORDS,
): ComparativeDirection | null {
  const reading = readComparative(phrase.toLowerCase().split(/\s+/), enabled, authorityWords);
  if (!reading || reading.qualified || reading.ambiguous) return null;
  return reading.direction;
}

function asConstruction(words: string[], authorityWords: readonly string[]): ComparativeReading | null {
  const asAt = words.findIndex((token, index) => token === "as" && words.slice(index + 1).includes("as"));
  const soAt = words.findIndex((token, index) => token === "so" && words.slice(index + 1).includes("as"));
  const at = asAt >= 0 ? asAt : soAt;
  if (at < 0) return null;
  const between = words.slice(at + 1, words.indexOf(asAt >= 0 ? "as" : "as", at + 1));
  if (!between.some((token) => authorityWords.includes(token as (typeof COMPARATIVE_AUTHORITY_WORDS)[number]) || token === "authoritative")) return null;
  const negated = words.slice(0, at).some((token) => token === "not" || token === "no" || token === "never");
  if (negated) return { direction: "BELOW", polarityIncluded: true, qualified: false, ambiguous: false };
  return { direction: "EQUAL", polarityIncluded: false, qualified: false, ambiguous: false };
}

function authorityHit(words: string[], authorityWords: readonly string[]): { direction: "ABOVE" | "BELOW"; restricted: boolean } | null {
  if (words.includes("superior")) return { direction: "ABOVE", restricted: false };
  if (words.includes("inferior")) return { direction: "BELOW", restricted: false };
  if (words.includes("senior")) return { direction: "ABOVE", restricted: false };
  if (words.includes("junior")) return { direction: "BELOW", restricted: false };
  if (words.includes("stronger")) return { direction: "ABOVE", restricted: false };
  if (words.includes("weaker")) return { direction: "BELOW", restricted: false };
  if (words.includes("weightier") || words.includes("heavier")) return { direction: "ABOVE", restricted: false };
  if (words.includes("lighter")) return { direction: "BELOW", restricted: false };
  const listed = words.find((token, index) => {
    if (token === "standing" && (words[index + 1] === "order" || words[index + 1] === "orders")) return false;
    return authorityWords.includes(token as (typeof COMPARATIVE_AUTHORITY_WORDS)[number]) || token === "priority" || token === "powerful" || token === "matter" || token === "count";
  });
  if (!listed) {
    const positional = words.some((token) => POSITIONAL.has(token));
    if (positional && words.includes("higher")) return { direction: "ABOVE", restricted: false };
    if (positional && words.includes("lower")) return { direction: "BELOW", restricted: false };
    return null;
  }
  const at = words.indexOf(listed);
  const window = words.slice(Math.max(0, at - 3), Math.min(words.length, at + 4));
  const above = window.some((token) => ABOVE_DEGREE.has(token));
  const below = window.some((token) => BELOW_DEGREE.has(token));
  if (!above && !below) return null;
  const direction = below && !above ? "BELOW" : "ABOVE";
  return { direction, restricted: RESTRICTED.has(listed) || listed === "powerful" || listed === "matter" || listed === "count" };
}

/** A purpose, audience, domain or time narrows entries 13 and 14. "count for" itself is not a purpose. */
function restrictedQualifier(words: string[]): "qualified" | "ambiguous" | "none" {
  if (words[0] === "for" || words[0] === "when") return "qualified";
  if (words.includes("when")) return "qualified";
  for (let index = 0; index < words.length; index += 1) {
    if (words[index] === "as" && (words[index + 1] === "a" || words[index + 1] === "an")) return "qualified";
    if (words[index] === "in" && (words[index + 1] === "practice" || words[index + 1] === "day")) return "qualified";
    if (words[index] === "for" && words[index + 1] !== "more" && words[index + 1] !== "less" && words[index - 1] !== "count" && words[index - 1] !== "matter") return "qualified";
  }
  return "none";
}

export type RankMatch = { at: number; end: number; passive: boolean; surface: string };

/**
 * A ratified rank expression, allowing tense, aspect, voice, auxiliaries and
 * words split around the phrase. No verb is added.
 */
export function matchRankExpression(tokens: readonly string[]): RankMatch | null {
  const words = tokens.map((token) => token.toLowerCase());
  const patterns: Array<{ parts: Array<readonly string[]>; surface: string }> = [
    { surface: "take precedence", parts: [formsOf("take"), ["precedence"], ["over"]] },
    { surface: "take precedence", parts: [formsOf("take"), ["precedence"]] },
    { surface: "prevail", parts: [formsOf("prevail"), ["over"]] },
    { surface: "prevail", parts: [formsOf("prevail"), ["against"]] },
    { surface: "prevail", parts: [formsOf("prevail")] },
    { surface: "outrank", parts: [formsOf("outrank")] },
    { surface: "rank above", parts: [formsOf("rank"), ["above"]] },
    { surface: "outweigh", parts: [formsOf("outweigh")] },
    { surface: "have the final word", parts: [formsOf("have"), ["the"], ["final"], ["word"]] },
    { surface: "be stronger", parts: [["stronger"]] },
    { surface: "govern", parts: [formsOf("govern")] },
    { surface: "dominate", parts: [formsOf("dominate")] },
    { surface: "take priority over", parts: [formsOf("take"), ["priority"], ["over"]] },
    { surface: "have supremacy over", parts: [formsOf("have"), ["supremacy"], ["over"]] },
  ];
  for (const pattern of patterns) {
    const found = findParts(words, pattern.parts);
    if (!found) continue;
    const after = words.slice(found.end);
    const passive = after.find((token) => !AUX.has(token) && token !== "not") === "by";
    return { at: found.at, end: found.end, passive, surface: pattern.surface };
  }
  return null;
}

function findParts(words: string[], parts: Array<readonly string[]>): { at: number; end: number } | null {
  for (let start = 0; start < words.length; start += 1) {
    let cursor = start;
    let matched = true;
    for (let part = 0; part < parts.length; part += 1) {
      if (part > 0) cursor = skipFillers(words, cursor);
      const token = words[cursor] ?? "";
      if (!parts[part]?.includes(token)) {
        matched = false;
        break;
      }
      cursor += 1;
    }
    if (matched) return { at: start, end: cursor };
  }
  return null;
}

function skipFillers(words: string[], index: number): number {
  let cursor = index;
  while (cursor < words.length && (AUX.has(words[cursor] ?? "") || words[cursor] === "not" || words[cursor] === "no")) cursor += 1;
  return cursor;
}
