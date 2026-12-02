// Request-scoped search helpers. Nothing here outlives one answer request:
// the memo lives in the closure returned by createRequestSearch, which the
// route creates per request. Nothing is persisted or shared across requests.

export const REQUEST_SEARCH_CONCURRENCY = 4;

/**
 * The memo key. includeDebug is coerced to a boolean: the route omits it and
 * the selector passes false, and the search treats both alike. Limit stays in
 * the key, so a limit-10 search is never served from a limit-30 response.
 */
export function requestSearchKey(args) {
  return JSON.stringify([
    args.q,
    args.corpus ?? null,
    args.limit ?? null,
    args.offset ?? null,
    Boolean(args.includeDebug),
  ]);
}

/**
 * Wraps a search function with a per-request memo of in-flight promises.
 * Every caller receives its own structured copy of the settled response, so
 * a mutation by one caller is never seen by another and no result object is
 * shared between callers. A rejection is evicted, so a repeat call retries.
 */
export function createRequestSearch(search) {
  const inFlight = new Map();
  return async (args) => {
    const key = requestSearchKey(args);
    let pending = inFlight.get(key);
    if (!pending) {
      // Invoke synchronously, as an unwrapped call would; a synchronous
      // throw becomes a rejection of this key and is evicted like any other.
      let started;
      try {
        started = Promise.resolve(search(args));
      } catch (error) {
        started = Promise.reject(error);
      }
      pending = started;
      inFlight.set(key, started);
      started.catch(() => {
        if (inFlight.get(key) === started) inFlight.delete(key);
      });
    }
    const response = await pending;
    return structuredClone(response);
  };
}

/**
 * Runs fn over items with at most `cap` calls in flight. Calls start in index
 * order, every call settles before this returns, results come back in index
 * order, and a failure rethrows the lowest-index rejection.
 */
export async function mapOrdered(items, fn, cap = REQUEST_SEARCH_CONCURRENCY) {
  const width = Math.max(1, Math.floor(cap));
  const settled = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      try {
        settled[index] = { status: "fulfilled", value: await fn(items[index], index) };
      } catch (reason) {
        settled[index] = { status: "rejected", reason };
      }
    }
  };
  const workers = [];
  for (let i = 0; i < Math.min(width, items.length); i += 1) workers.push(worker());
  await Promise.all(workers);
  const values = [];
  for (const outcome of settled) {
    if (outcome.status === "rejected") throw outcome.reason;
    values.push(outcome.value);
  }
  return values;
}
