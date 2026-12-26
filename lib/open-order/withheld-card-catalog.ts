// Catalog for the withheld-card route. These words are not card wording and are not approved for display.

/** The asked property is the source's role, purpose, function, use or status, not its content. */
export const ROLE_PROPERTIES = ["role", "purpose", "function", "use", "status"] as const;

/** Quoting or citing is a procedural act. The source is the object of that act. */
export const QUOTE_ACTS = ["quote", "cite"] as const;

/** Mentioning is a passing mention. The source is the object of that act. */
export const MENTION_ACTS = ["mention"] as const;

/** Relatives that end a withheld-card noun phrase. Closed-class relatives stay unchanged. */
export const NOUN_PHRASE_RELATIVES = ["that", "which"] as const;

/** The subject frame continues only across these. Any other conjunction ends the phrase. */
export const COORDINATING_CONJUNCTIONS = ["and", "or", "nor"] as const;

/**
 * These open an earlier subordinate clause. The clause ends at its own predicate,
 * with or without a comma, and a later ask keeps the negation that follows it.
 */
export const FRONT_CLAUSE_MARKERS = [
  "if",
  "unless",
  "when",
  "whenever",
  "although",
  "because",
  "while",
  "though",
  "since",
  "where",
] as const;

/** These coordinate a held source. A preposition inside one is not the source's complement. */
export const COORDINATING_EXPRESSIONS = ["along with", "as well as"] as const;

/** Unnumbered names of the held sources. A numbered citation is read by the citation grammar. */
export const UNNUMBERED_HELD_SOURCES = [
  "standing order",
  "standing orders",
  "speaker's ruling",
  "speaker's rulings",
  "speakers' ruling",
  "speakers' rulings",
  "SO",
  "SOs",
  "SR",
  "SRs",
] as const;

/** These introduce an ask and exclude it. */
export const EXCLUSION_MARKERS = ["apart from", "regardless of", "ignoring"] as const;

/** A possessive source is a content ask when the noun it modifies is one of these. */
export const CONTENT_NOUNS = ["position", "account", "view"] as const;

/** Words that negate the ask itself. A contracted n't is matched separately. */
export const NEGATION_WORDS = ["not", "never", "cannot"] as const;

/** The last word of a House Act title. Without a four-digit year the title is not legislation. */
export const HOUSE_WORD = "house";

/** "that" ends a noun phrase after a noun. As a demonstrative it can open one. */
export const DEMONSTRATIVE_RELATIVE = "that";

/**
 * Watches. These verbs do not open a not-held request in this repair.
 * An embedded content ask under one of them stays held_not_served.
 */
export const UNWIDENED_REQUESTS = ["explain", "show", "describe"] as const;
