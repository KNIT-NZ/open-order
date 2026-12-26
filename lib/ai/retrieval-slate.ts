/**
 * Default off. Active only when OPEN_ORDER_RETRIEVAL_SLATE is exactly "1".
 *
 * The discovery slate is the existing dossier, at most 32 units. This carry is
 * smaller: at most RETRIEVAL_SLATE_BOUND units the v5.17 selector did not admit
 * are placed in the pack. A unit the selector marked grantee-scope ineligible
 * is taken first, so the bound includes that mark. The rest of the slate is
 * not copied into the served answer.
 */
export const RETRIEVAL_SLATE_ENV = "OPEN_ORDER_RETRIEVAL_SLATE";

/** Units carried past the selector. Two, against a discovery slate of 32. */
export const RETRIEVAL_SLATE_BOUND = 2;

export function retrievalSlateEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[RETRIEVAL_SLATE_ENV] === "1";
}

export type RetrievalSlateUnit = {
  sectionId: string;
  citationLabel: string;
  documentCorpus: string;
  sectionContent?: string | null;
};

/**
 * At most `bound` units the selector did not admit.
 * Grantee-scope units come first. Already-admitted units are not repeated.
 * A unit with no body, or from another corpus, is not carried.
 */
export function carryRetrievalSlate<T extends RetrievalSlateUnit>(input: {
  admittedIds: ReadonlySet<string>;
  slate: readonly T[];
  granteeScope: readonly T[];
  bound?: number;
}): T[] {
  const bound = input.bound ?? RETRIEVAL_SLATE_BOUND;
  const carried: T[] = [];
  const seen = new Set<string>();
  const take = (unit: T | undefined) => {
    if (!unit || carried.length >= bound) return;
    const id = unit.sectionId;
    if (!id || seen.has(id) || input.admittedIds.has(id)) return;
    if (String(unit.sectionContent ?? "").trim().length === 0) return;
    if (unit.documentCorpus !== "standing_orders" && unit.documentCorpus !== "speakers_rulings") return;
    seen.add(id);
    carried.push(unit);
  };
  for (const unit of input.granteeScope) take(unit);
  for (const unit of input.slate) take(unit);
  return carried;
}

/**
 * Explain-rule keep when authority recovery is on.
 * A slate unit is not cleared only because governingCitations returned nothing.
 * When a citation was returned, the stored-act check still withholds a unit it
 * shows does not govern. When none was returned, the text check still withholds
 * a unit whose text does not attest the asked act.
 */
export function explainRuleKeepsUnit(input: {
  slate: boolean;
  citationCount: number;
  storedStays: boolean;
  textAttests: boolean;
}): boolean {
  if (!input.slate) return input.storedStays;
  if (input.citationCount > 0) return input.storedStays;
  return input.textAttests;
}
