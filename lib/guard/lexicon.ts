import { createHash } from "node:crypto";

export type Relation =
  | "ABOVE"
  | "BELOW"
  | "EQUAL"
  | "INTERPRETS"
  | "MODIFIES"
  | "BOUND_BY"
  | "EXEMPT_FROM";

export type Lexeme = {
  id: string;
  relation: Relation;
  phrase: string;
  passive: boolean;
};

function lex(id: string, relation: Relation, phrase: string, passive = false): Lexeme {
  return { id, relation, phrase, passive };
}

/** Relation typology, ordered so longer phrases are tried first at match time. */
export const LEXICON: readonly Lexeme[] = [
  lex("take-precedence-over", "ABOVE", "take precedence over"),
  lex("takes-precedence-over", "ABOVE", "takes precedence over"),
  lex("took-precedence-over", "ABOVE", "took precedence over"),
  lex("have-priority-over", "ABOVE", "have priority over"),
  lex("has-priority-over", "ABOVE", "has priority over"),
  lex("take-priority-over", "ABOVE", "take priority over"),
  lex("takes-priority-over", "ABOVE", "takes priority over"),
  lex("carry-more-weight", "ABOVE", "carry more weight than"),
  lex("carries-more-weight", "ABOVE", "carries more weight than"),
  lex("carry-less-weight", "BELOW", "carry less weight than"),
  lex("carries-less-weight", "BELOW", "carries less weight than"),
  lex("bind-more-than", "ABOVE", "bind more than"),
  lex("binds-more-than", "ABOVE", "binds more than"),
  lex("have-final-word", "ABOVE", "have the final word over"),
  lex("has-final-word", "ABOVE", "has the final word over"),
  lex("rank-higher", "ABOVE", "rank higher than"),
  lex("ranks-higher", "ABOVE", "ranks higher than"),
  lex("rank-lower", "BELOW", "rank lower than"),
  lex("ranks-lower", "BELOW", "ranks lower than"),
  lex("rank-above", "ABOVE", "rank above"),
  lex("ranks-above", "ABOVE", "ranks above"),
  lex("rank-below", "BELOW", "rank below"),
  lex("ranks-below", "BELOW", "ranks below"),
  lex("prevail-over", "ABOVE", "prevail over"),
  lex("prevails-over", "ABOVE", "prevails over"),
  lex("prevailed-over", "ABOVE", "prevailed over"),
  lex("prevail-against", "ABOVE", "prevail against"),
  lex("come-before", "ABOVE", "come before"),
  lex("comes-before", "ABOVE", "comes before"),
  lex("came-before", "ABOVE", "came before"),
  lex("sit-above", "ABOVE", "sit above"),
  lex("sits-above", "ABOVE", "sits above"),
  lex("stand-above", "ABOVE", "stand above"),
  lex("stands-above", "ABOVE", "stands above"),
  lex("win-over", "ABOVE", "win over"),
  lex("wins-over", "ABOVE", "wins over"),
  lex("give-way-to", "BELOW", "give way to"),
  lex("gives-way-to", "BELOW", "gives way to"),
  lex("yield-to", "BELOW", "yield to"),
  lex("yields-to", "BELOW", "yields to"),
  lex("bow-to", "BELOW", "bow to"),
  lex("bows-to", "BELOW", "bows to"),
  lex("defer-to", "BELOW", "defer to"),
  lex("defers-to", "BELOW", "defers to"),
  lex("set-aside", "ABOVE", "set aside"),
  lex("sets-aside", "ABOVE", "sets aside"),
  lex("overridden-by", "ABOVE", "overridden by", true),
  lex("superseded-by", "ABOVE", "superseded by", true),
  lex("trumped-by", "ABOVE", "trumped by", true),
  lex("outranked-by", "ABOVE", "outranked by", true),
  lex("governed-by", "ABOVE", "governed by", true),
  lex("displaced-by", "ABOVE", "displaced by", true),
  lex("beaten-by", "ABOVE", "beaten by", true),
  lex("controlled-by", "ABOVE", "controlled by", true),
  lex("dominated-by", "ABOVE", "dominated by", true),
  lex("outweighed-by", "ABOVE", "outweighed by", true),
  lex("disapplied-by", "ABOVE", "disapplied by", true),
  lex("set-aside-by", "ABOVE", "set aside by", true),
  lex("overruled-by", "ABOVE", "overruled by", true),
  lex("surpassed-by", "ABOVE", "surpassed by", true),
  lex("eclipsed-by", "ABOVE", "eclipsed by", true),
  lex("bound-by", "BOUND_BY", "bound by"),
  lex("exempt-from", "EXEMPT_FROM", "exempt from"),
  lex("free-of", "EXEMPT_FROM", "free of"),
  lex("free-from", "EXEMPT_FROM", "free from"),
  lex("superior-to", "ABOVE", "superior to"),
  lex("inferior-to", "BELOW", "inferior to"),
  lex("subject-to", "BELOW", "subject to"),
  lex("subordinate-to", "BELOW", "subordinate to"),
  lex("paramount-over", "ABOVE", "paramount over"),
  lex("equal-to", "EQUAL", "equal to"),
  lex("on-a-par", "EQUAL", "on a par with"),
  lex("rank-equally", "EQUAL", "rank equally with"),
  lex("override", "ABOVE", "override"),
  lex("overrides", "ABOVE", "overrides"),
  lex("supersede", "ABOVE", "supersede"),
  lex("supersedes", "ABOVE", "supersedes"),
  lex("trump", "ABOVE", "trump"),
  lex("trumps", "ABOVE", "trumps"),
  lex("outrank", "ABOVE", "outrank"),
  lex("outranks", "ABOVE", "outranks"),
  lex("displace", "ABOVE", "displace"),
  lex("displaces", "ABOVE", "displaces"),
  lex("outweigh", "ABOVE", "outweigh"),
  lex("outweighs", "ABOVE", "outweighs"),
  lex("disapply", "ABOVE", "disapply"),
  lex("disapplies", "ABOVE", "disapplies"),
  lex("dominate", "ABOVE", "dominate"),
  lex("dominates", "ABOVE", "dominates"),
  lex("govern", "ABOVE", "govern"),
  lex("governs", "ABOVE", "governs"),
  lex("control", "ABOVE", "control"),
  lex("controls", "ABOVE", "controls"),
  lex("beat", "ABOVE", "beat"),
  lex("beats", "ABOVE", "beats"),
  lex("interpret", "INTERPRETS", "interpret"),
  lex("interprets", "INTERPRETS", "interprets"),
  lex("apply", "INTERPRETS", "apply"),
  lex("applies", "INTERPRETS", "applies"),
  lex("guide", "INTERPRETS", "guide"),
  lex("guides", "INTERPRETS", "guides"),
  lex("amend", "MODIFIES", "amend"),
  lex("amends", "MODIFIES", "amends"),
  lex("modify", "MODIFIES", "modify"),
  lex("modifies", "MODIFIES", "modifies"),
  lex("suspend", "MODIFIES", "suspend"),
  lex("suspends", "MODIFIES", "suspends"),
  lex("alter", "MODIFIES", "alter"),
  lex("alters", "MODIFIES", "alters"),
  lex("revoke", "MODIFIES", "revoke"),
  lex("revokes", "MODIFIES", "revokes"),
  lex("overrule", "ABOVE", "overrule"),
  lex("overrules", "ABOVE", "overrules"),
  lex("overturn", "ABOVE", "overturn"),
  lex("overturns", "ABOVE", "overturns"),
  lex("disregard", "ABOVE", "disregard"),
  lex("disregards", "ABOVE", "disregards"),
  lex("bind", "BOUND_BY", "bind", true),
  lex("binds", "BOUND_BY", "binds", true),
  lex("stronger-than", "ABOVE", "stronger than"),
  lex("have-supremacy-over", "ABOVE", "have supremacy over"),
  lex("has-supremacy-over", "ABOVE", "has supremacy over"),
  lex("equal-authority", "EQUAL", "equal authority"),
  lex("same-authority", "EQUAL", "same authority"),
  lex("same-standing", "EQUAL", "same standing"),
  lex("same-rank", "EQUAL", "same rank"),
  lex("equal-footing", "EQUAL", "equal footing"),
  lex("as-authoritative-as", "EQUAL", "as authoritative as"),
  lex("co-equal", "EQUAL", "co-equal"),
  lex("coequal", "EQUAL", "coequal"),
  lex("above", "ABOVE", "above"),
  lex("have-greater-authority", "ABOVE", "have greater authority than"),
  lex("has-greater-authority", "ABOVE", "has greater authority than"),
  lex("have-less-authority", "BELOW", "have less authority than"),
  lex("has-less-authority", "BELOW", "has less authority than"),
  lex("count-for-more", "ABOVE", "count for more than"),
  lex("counts-for-more", "ABOVE", "counts for more than"),
  lex("count-for-less", "BELOW", "count for less than"),
  lex("counts-for-less", "BELOW", "counts for less than"),
  lex("more-authoritative", "ABOVE", "more authoritative than"),
  lex("less-authoritative", "BELOW", "less authoritative than"),
  lex("stand-higher", "ABOVE", "stand higher than"),
  lex("stands-higher", "ABOVE", "stands higher than"),
  lex("stand-lower", "BELOW", "stand lower than"),
  lex("stands-lower", "BELOW", "stands lower than"),
  lex("dispense-with", "EXEMPT_FROM", "dispense with"),
  lex("dispenses-with", "EXEMPT_FROM", "dispenses with"),
];

export function lexiconDigest(entries: readonly Lexeme[] = LEXICON): string {
  const canonical = entries.map((entry) => `${entry.id}\t${entry.relation}\t${entry.passive ? "1" : "0"}\t${entry.phrase}`).join("\n");
  return createHash("sha256").update(canonical).digest("hex");
}

export const LEXICON_PIN = "f050c36008c05583a681881c86cab6b6386c5348322614ac07642e3806e575e9";

const SORTED = [...LEXICON].sort((left, right) => right.phrase.length - left.phrase.length);

export function lexiconPhraseAt(norms: readonly string[], index: number): { lexeme: Lexeme; end: number } | null {
  for (const lexeme of SORTED) {
    const parts = lexeme.phrase.split(" ");
    if (index + parts.length > norms.length) continue;
    let matched = true;
    for (let offset = 0; offset < parts.length; offset += 1) {
      if (norms[index + offset] !== parts[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return { lexeme, end: index + parts.length };
  }
  return null;
}
