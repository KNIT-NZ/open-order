/**
 * Closed list of rank verbs. A negated precedence claim with the Standing
 * Orders as subject is replaced only when the verb is on this list.
 * Adding a verb is a doctrine change needing approval.
 */
export const RANK_VERBS = ["precedence", "supremacy", "outrank", "prevail over", "take priority over"] as const;

function inflected(token: string, head: string): boolean {
  if (!token.startsWith(head) || token.length === head.length) return false;
  const tail = token.slice(head.length);
  return tail === "s" || tail === "es" || tail === "ed" || tail === "d" || tail === "ing";
}

function matchesRank(tokens: readonly string[], rank: string): boolean {
  const parts = rank.split(" ");
  const head = parts[0] ?? "";
  if (parts.length === 1) return tokens.some((token) => token === head || inflected(token, head));
  for (let index = 0; index + parts.length <= tokens.length; index += 1) {
    const first = tokens[index] ?? "";
    if (first !== head && !inflected(first, head)) continue;
    let rest = true;
    for (let offset = 1; offset < parts.length; offset += 1) {
      if (tokens[index + offset] !== parts[offset]) rest = false;
    }
    if (rest) return true;
  }
  return false;
}

/** True when a lexicon phrase is one of the closed rank verbs, including a regular inflection. */
export function isRankVerb(phrase: string): boolean {
  const tokens = phrase.toLowerCase().split(/\s+/);
  return RANK_VERBS.some((rank) => matchesRank(tokens, rank));
}
