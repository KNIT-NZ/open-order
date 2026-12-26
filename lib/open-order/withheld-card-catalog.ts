// Catalog for the withheld-card route. These words are not card wording and are not approved for display.

/** The asked property is the source's role, purpose, function, use or status, not its content. */
export const ROLE_PROPERTIES = ["role", "purpose", "function", "use", "status"] as const;

/** Quoting or citing is a procedural act. The source is the object of that act. */
export const QUOTE_ACTS = ["quote", "cite"] as const;

/** Mentioning is a passing mention. The source is the object of that act. */
export const MENTION_ACTS = ["mention"] as const;

/** A bare imperative of one of these, after a negation, opens the later ask. */
export const ASK_INTRODUCING_VERBS = ["tell", "ask"] as const;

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
export const COORDINATING_EXPRESSIONS = [
  "along with",
  "as well as",
  "together with",
  "in addition to",
  "besides",
  "beside",
  "except",
  "except for",
  "apart from",
  "other than",
  "including",
  "plus",
] as const;

/** Do-support that opens a negated later ask after a completed fronted predicate. */
export const DO_SUPPORT = ["do", "does", "did"] as const;

/** A negation that opens the later ask once the fronted predicate is complete. */
export const LATER_ASK_NEGATIONS = ["never"] as const;

/** An inverted negated later ask: this negation is followed by its subject. */
export const INVERTED_LATER_NEGATIONS = ["cannot"] as const;

/** The infinitival link inside a fronted predicate. */
export const INFINITIVE_LINK = "to";

/** Words inside a fronted predicate's auxiliary chain. */
export const FRONT_CHAIN_LINKS = ["to", "yet", "ever", "still", "also", "always"] as const;

/** Personal pronouns that open the later ask after a completed fronted predicate. */
export const LATER_ASK_SUBJECTS = ["i", "we", "you", "he", "she", "they", "it"] as const;

/** A preposition that makes the following held source the subject matter of the not-held source. */
export const TOPIC_ATTACHMENTS = ["about", "on", "of", "to"] as const;

/** The attribution lead. A negation immediately before it belongs to the later ask. */
export const ATTRIBUTION_LEAD = "according";

/**
 * These stand before a demonstrative "that". They do not head the noun phrase,
 * so that "that" stays inside it.
 */
export const DEMONSTRATIVE_PRECEDERS = [
  "same",
  "whole",
  "just",
  "very",
  "exactly",
  "precisely",
  "merely",
  "simply",
  "read",
  "given",
] as const;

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
