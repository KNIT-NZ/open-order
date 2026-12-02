/**
 * Text memo for the v5.17 selector, scoped to ONE selector call.
 * The store exists only inside withTextMemo(run); outside it activeTextMemo()
 * is null and callers compute directly. Nothing is kept across calls or
 * requests. Node async_hooks stay out of the page bundle: only the server
 * selector imports this module.
 */

import { AsyncLocalStorage } from "node:async_hooks";

export const TEXT_MEMO_MAX_ENTRIES = 20000;
export const TEXT_MEMO_MAX_CHARS = 4000000;

const scope = new AsyncLocalStorage();

export function createTextMemo() {
  return { normalize: new Map(), canonical: new Map(), chars: 0 };
}

export function activeTextMemo() {
  return scope.getStore() ?? null;
}

export function withTextMemo(run) {
  return scope.run(createTextMemo(), run);
}

/**
 * Stores value under key unless a cap would be exceeded. A full memo never
 * evicts and never changes a value: callers already hold the computed value.
 */
export function rememberText(memo, map, key, value) {
  if (map.size >= TEXT_MEMO_MAX_ENTRIES) return;
  const cost = key.length + value.length;
  if (memo.chars + cost > TEXT_MEMO_MAX_CHARS) return;
  map.set(key, value);
  memo.chars += cost;
}
