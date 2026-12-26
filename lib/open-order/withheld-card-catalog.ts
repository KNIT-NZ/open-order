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

/** Unnumbered names of the held sources. A numbered citation is read by the citation grammar. */
export const UNNUMBERED_HELD_SOURCES = [
  "standing order",
  "standing orders",
  "speaker's ruling",
  "speaker's rulings",
  "speakers' ruling",
  "speakers' rulings",
] as const;

/** These introduce an ask and exclude it. */
export const EXCLUSION_MARKERS = ["apart from", "regardless of", "ignoring"] as const;

/** A possessive source is a content ask when the noun it modifies is one of these. */
export const CONTENT_NOUNS = ["position", "account", "view"] as const;

/**
 * Watches. These verbs do not open a not-held request in this repair.
 * An embedded content ask under one of them stays held_not_served.
 */
export const UNWIDENED_REQUESTS = ["explain", "show", "describe"] as const;
