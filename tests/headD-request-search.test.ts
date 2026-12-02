// Head D: request-scoped search memo and ordered capped batches.
// Offline, synthetic inputs only.
import assert from "node:assert/strict";
import test from "node:test";
import { createRequestSearch, mapOrdered, REQUEST_SEARCH_CONCURRENCY, requestSearchKey } from "../lib/request-search.js";
import { mockSearch } from "./headD/identity-mock";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("memo key: includeDebug is a boolean, corpus null and undefined agree, limit and corpus separate", () => {
  assert.equal(requestSearchKey({ q: "x", corpus: null, limit: 10, offset: 0 }), requestSearchKey({ q: "x", corpus: undefined, limit: 10, offset: 0, includeDebug: false }));
  assert.notEqual(requestSearchKey({ q: "x", limit: 10 }), requestSearchKey({ q: "x", limit: 30 }));
  assert.notEqual(requestSearchKey({ q: "x", corpus: "standing_orders" }), requestSearchKey({ q: "x", corpus: "speakers_rulings" }));
  assert.notEqual(requestSearchKey({ q: "x", corpus: "standing_orders" }), requestSearchKey({ q: "x", corpus: null }));
  assert.notEqual(requestSearchKey({ q: "x", offset: 0 }), requestSearchKey({ q: "x", offset: 10 }));
  assert.notEqual(requestSearchKey({ q: "x", includeDebug: true }), requestSearchKey({ q: "x", includeDebug: false }));
  assert.notEqual(requestSearchKey({ q: "Points of order" }), requestSearchKey({ q: "points of order" }));
});

test("request search: one underlying call per key, a fresh copy for every caller", async () => {
  let calls = 0;
  const search = createRequestSearch(async (args: { q: string; corpus?: string | null; limit?: number; includeDebug?: boolean }) => {
    calls += 1;
    return mockSearch(args);
  });
  const [a, b] = await Promise.all([
    search({ q: "points of order", corpus: null, limit: 10 }),
    search({ q: "points of order", corpus: null, limit: 10, includeDebug: false }),
  ]);
  const c = await search({ q: "points of order", corpus: null, limit: 10 });
  assert.equal(calls, 1);
  assert.notEqual(a, b);
  assert.notEqual(a.results, c.results);
  assert.notEqual(a.results[0], b.results[0]);
  assert.deepEqual(a, b);
  a.results.reverse();
  a.results[0].citationLabel = "mutated";
  const d = await search({ q: "points of order", corpus: null, limit: 10 });
  assert.deepEqual(d, c, "a mutating caller cannot change what the next caller receives");
  await search({ q: "points of order", corpus: null, limit: 30 });
  await search({ q: "points of order", corpus: "standing_orders", limit: 10 });
  assert.equal(calls, 3, "limit and corpus are separate keys");
});

test("request search: a rejection is evicted, so a repeat call retries", async () => {
  let calls = 0;
  const search = createRequestSearch(async (args: { q: string }) => {
    calls += 1;
    if (calls === 1) throw new Error("transient");
    return mockSearch(args);
  });
  await assert.rejects(search({ q: "debate" }), /transient/);
  const response = await search({ q: "debate" });
  assert.equal(calls, 2);
  assert.ok(response.results.length > 0);
});

test("request search: a synchronous throw is a rejection and is evicted", async () => {
  let calls = 0;
  const search = createRequestSearch((args: { q: string }) => {
    calls += 1;
    if (calls === 1) throw new Error("sync");
    return Promise.resolve(mockSearch(args));
  });
  await assert.rejects(search({ q: "debate" }), /sync/);
  await search({ q: "debate" });
  assert.equal(calls, 2);
});

test("mapOrdered: starts in index order, returns in index order whatever the completion order", async () => {
  const started: number[] = [];
  const delays = [9, 1, 7, 3, 5, 0, 8, 2, 6, 4];
  const out = await mapOrdered(delays, async (delay, index) => {
    started.push(index);
    await wait(delay);
    return index * 10;
  });
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(out, [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
});

test("mapOrdered: never more than the cap in flight, and the default cap is 4", async () => {
  assert.equal(REQUEST_SEARCH_CONCURRENCY, 4);
  let inFlight = 0;
  let peak = 0;
  await mapOrdered(Array.from({ length: 12 }, (_, i) => i), async (i) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await wait(i % 3);
    inFlight -= 1;
  });
  assert.equal(peak, 4);
});

test("mapOrdered: rethrows the lowest-index failure after every call settles", async () => {
  const settled: number[] = [];
  const failure = await mapOrdered([0, 1, 2, 3, 4], async (i) => {
    try {
      if (i === 1) { await wait(12); throw Object.assign(new Error("index-1"), { kind: "low" }); }
      if (i === 3) { await wait(0); throw Object.assign(new Error("index-3"), { kind: "high" }); }
      await wait(6);
      return i;
    } finally {
      settled.push(i);
    }
  }).then(() => null, (error: unknown) => error as Error & { kind: string });
  assert.ok(failure);
  assert.equal(failure.message, "index-1");
  assert.equal(failure.kind, "low");
  assert.deepEqual([...settled].sort(), [0, 1, 2, 3, 4]);
});

test("mapOrdered: an empty batch returns an empty list", async () => {
  assert.deepEqual(await mapOrdered([], async () => 1), []);
});
