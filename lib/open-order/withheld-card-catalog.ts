// Catalog for the withheld-card route. These words are not card wording and are not approved for display.

/** The asked property is the source's role, purpose, function, use or status, not its content. */
export const ROLE_PROPERTIES = ["role", "purpose", "function", "use", "status"] as const;

/** Quoting or citing is a procedural act. The source is the object of that act. */
export const QUOTE_ACTS = ["quote", "cite"] as const;

/**
 * Watches. These verbs do not open a not-held request in this repair.
 * An embedded content ask under one of them stays held_not_served.
 */
export const UNWIDENED_REQUESTS = ["explain", "show", "describe"] as const;
