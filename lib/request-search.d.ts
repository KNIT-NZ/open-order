export const REQUEST_SEARCH_CONCURRENCY: number;

export type RequestSearchArgs = {
  q: string;
  corpus?: string | null;
  limit?: number;
  offset?: number;
  includeDebug?: boolean;
};

export function requestSearchKey(args: RequestSearchArgs): string;

export function createRequestSearch<A extends RequestSearchArgs, R>(
  search: (args: A) => Promise<R>,
): (args: A) => Promise<R>;

export function mapOrdered<T, R>(
  items: readonly T[],
  fn: (item: T, index: number) => Promise<R>,
  cap?: number,
): Promise<R[]>;
