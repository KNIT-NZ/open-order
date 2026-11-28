export const SR2023_SHA256: string;
export const SR2023_REVIEWER_SHA256: string;
export const SO_STATUS_2026_SHA256: string;
export const SR2023_EXTRACT_SHA256: string;
export function extractRulings(text: string, statusEntries: unknown): {
  headings: Record<string, unknown>;
  rulings: Record<string, unknown>;
  queue: unknown;
};
export function extractionsMatch(left: unknown, right: unknown): boolean;
export function extractsMatchAcrossCopies(textA: string, textB: string, statusEntries: unknown): boolean;
export function serialiseRefs(
  left: { headings: unknown; rulings: unknown; queue?: unknown },
  identical: boolean,
  payload: { generatedFrom: Record<string, unknown>; collection: string; appliedEdition: Record<string, unknown> },
): unknown;
export function writeIdenticalExtract(
  left: { headings: unknown; rulings: unknown; queue: unknown },
  right: { headings: unknown; rulings: unknown; queue: unknown },
  refsOut: string,
  queueOut: string,
  payload: { generatedFrom: Record<string, unknown> },
): number;
