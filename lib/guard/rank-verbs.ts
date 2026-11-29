/**
 * Closed rank-verb list. A negated precedence claim with the Standing Orders
 * as subject is replaced only for a verb on this list.
 * Source: R2-DOCTRINE-RULINGS-r1.md, Ratified amendment r1.
 * sha256 d7977103a0bcaa092cab1a966dc7451dd7d44c356ad4fb07f8c48005e6c14b06
 * Adding a verb is a doctrine change requiring the Principal's ratification.
 * Inflections and comparative forms are derived from these entries, not listed again.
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

/** True when a lexicon phrase is one of the closed rank verbs, including inflection, comparison, and an optional particle. */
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
    return headIs(first, "rank") && (tokens[1] === "above" || tokens[1] === "higher") && (tokens.length === 2 || (tokens.length === 3 && tokens[2] === "than"));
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
