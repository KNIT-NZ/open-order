/**
 * Closed rank-verb list. A negated precedence claim with the Standing Orders
 * as subject is replaced only for a verb on this list, and only after
 * polarity is combined with direction.
 * Sources: Legal, R2-DOCTRINE-RULINGS.md
 * sha256 0acc8a13db7f50272930674e32a84f76e2abe9056df0d6e2277ec1567907c15d
 * and the Principal, PRINCIPAL-RULINGS.md P-1, P-2, P-3
 * sha256 16f8e10f92eb7e8a7c87c21b7eafbe4cc66515bdcbeb144801d214f0ce50d730
 * Adding a verb is a doctrine change requiring the Principal's ratification.
 * Ordinary inflections (tense, person) are derived here. Comparative forms are not.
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
 * Active "X binds Y" is the converse of "Y is bound by X" only for a ruling
 * subject and a Standing Order object. Any other subject is uncertain.
 * One constant turns the whole rule off.
 */
export const ACTIVE_BIND_AS_BOUND_BY = true;

/**
 * Comparative degree (more / -er / greater / higher = above, less / lower = below)
 * applies only to words on COMPARATIVE_AUTHORITY_WORDS. The list is empty until
 * Legal authors it and the Principal ratifies it. The switch stays off.
 */
export const COMPARATIVE_RULE_ENABLED = false;
export const COMPARATIVE_AUTHORITY_WORDS: readonly string[] = [];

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

export type ComparativeDirection = "ABOVE" | "BELOW";

/**
 * Structural comparative. Degree words mean above or below only when the
 * compared word is on the ratified authority list and the switch is on.
 */
export function comparativeDirection(
  phrase: string,
  enabled: boolean = COMPARATIVE_RULE_ENABLED,
  authorityWords: readonly string[] = COMPARATIVE_AUTHORITY_WORDS,
): ComparativeDirection | null {
  if (!enabled || authorityWords.length === 0) return null;
  const tokens = phrase.toLowerCase().split(/\s+/);
  const listed = authorityWords.some((word) => tokens.includes(word.toLowerCase()));
  if (!listed) return null;
  const above = tokens.some((token) => token === "more" || token === "greater" || token === "higher" || (token.endsWith("er") && token.length > 4 && token !== "other"));
  const below = tokens.some((token) => token === "less" || token === "lower");
  if (below && !above) return "BELOW";
  if (above && !below) return "ABOVE";
  return null;
}
