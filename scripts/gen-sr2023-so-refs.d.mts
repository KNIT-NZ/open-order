export const SR2023_EXTRACT_SHA256: string;
export function extractionsMatch(left: unknown, right: unknown): boolean;
export function extractsMatchAcrossCopies(textA: string, textB: string, statusEntries: unknown): boolean;
export function writeIdenticalExtract(
  left: { headings: unknown; rulings: unknown; queue: unknown },
  right: { headings: unknown; rulings: unknown; queue: unknown },
  refsOut: string,
  queueOut: string,
  payload: { generatedFrom: Record<string, unknown> },
): number;
