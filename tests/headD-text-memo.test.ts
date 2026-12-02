// Head D: the selector-call-scoped text memo for normalize and canonicalToken.
// Offline, frozen in-repo corpora and synthetic inputs only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { selectorTextFunctionsForTest, selectV517AuthorityPack } from "../lib/v5-17-semantic-selector.js";
import {
  activeTextMemo, createTextMemo, rememberText, TEXT_MEMO_MAX_CHARS, TEXT_MEMO_MAX_ENTRIES, withTextMemo,
} from "../lib/v5-17-text-memo.js";
import { mockSearch } from "./headD/identity-mock";

function corpusTokens(): string[] {
  const pack = JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as {
    sections: Array<{ heading: string | null; content: string }>;
  };
  const spec = JSON.parse(readFileSync(new URL("./fixtures/forum-spec-v2.33.json", import.meta.url), "utf8")) as {
    rows: Array<{ question: string }>;
  };
  const seen = new Set<string>();
  for (const section of pack.sections) for (const t of `${section.heading ?? ""} ${section.content}`.split(/\s+/)) seen.add(t);
  for (const row of spec.rows) for (const t of row.question.split(/\s+/)) seen.add(t);
  return [...seen];
}

test("text memo: memoised normalize and canonicalToken equal direct computation over every corpus token", () => {
  const { normalize, canonicalToken } = selectorTextFunctionsForTest;
  const inputs: unknown[] = [
    ...corpusTokens(), "__proto__", "constructor", "hasOwnProperty", "toString", "sits", "Sitting", "",
    null, undefined, 42, "  Spaced  Out  ", "Members’", "it's",
  ];
  assert.equal(activeTextMemo(), null);
  const direct = inputs.map((value) => [normalize(value), canonicalToken(value)]);
  const memoised = withTextMemo(() => {
    const first = inputs.map((value) => [normalize(value), canonicalToken(value)]);
    const second = inputs.map((value) => [canonicalToken(value), normalize(value)]).map(([c, n]) => [n, c]);
    assert.deepEqual(second, first, "hits equal misses");
    return first;
  });
  assert.deepEqual(memoised, direct);
  assert.ok(inputs.length > 1000);
});

test("text memo: normalize and canonicalToken keep separate maps", () => {
  const { normalize, canonicalToken } = selectorTextFunctionsForTest;
  withTextMemo(() => {
    assert.equal(normalize("sits"), "sits");
    assert.equal(canonicalToken("sits"), "sit");
    assert.equal(normalize("sits"), "sits");
    assert.equal(canonicalToken("incidents"), "matter");
    assert.equal(normalize("incidents"), "incidents");
    const memo = activeTextMemo();
    assert.ok(memo);
    assert.notEqual(memo.normalize, memo.canonical);
  });
});

test("text memo: caps stop storing without evicting or changing a value", () => {
  assert.equal(TEXT_MEMO_MAX_ENTRIES, 20000);
  assert.equal(TEXT_MEMO_MAX_CHARS, 4000000);
  const memo = createTextMemo();
  for (let i = 0; i < TEXT_MEMO_MAX_ENTRIES; i += 1) rememberText(memo, memo.normalize, `k${i}`, "v");
  assert.equal(memo.normalize.size, TEXT_MEMO_MAX_ENTRIES);
  rememberText(memo, memo.normalize, "overflow", "v");
  assert.equal(memo.normalize.has("overflow"), false);
  assert.equal(memo.normalize.get("k0"), "v", "no eviction");
  const chars = createTextMemo();
  chars.chars = TEXT_MEMO_MAX_CHARS - 3;
  rememberText(chars, chars.canonical, "ab", "cd");
  assert.equal(chars.canonical.size, 0, "character budget respected");
  rememberText(chars, chars.canonical, "a", "b");
  assert.equal(chars.canonical.get("a"), "b");
  assert.equal(chars.chars, TEXT_MEMO_MAX_CHARS - 1);
  const { normalize } = selectorTextFunctionsForTest;
  withTextMemo(() => {
    const live = activeTextMemo();
    assert.ok(live);
    live.chars = TEXT_MEMO_MAX_CHARS;
    assert.equal(normalize("Full Memo"), "full memo", "a full memo still computes");
    assert.equal(normalize("Full Memo"), "full memo");
    assert.equal(live.normalize.has("Full Memo"), false);
  });
});

test("text memo: one store per selector call, none outside, none shared across calls", async () => {
  const stores: Array<ReturnType<typeof activeTextMemo>> = [];
  const run = (question: string) => selectV517AuthorityPack({
    question,
    plannerRelations: ["rule"],
    searches: [{ query: question, corpus: "standing_orders", provenance: "planner", results: [] }],
    searchProceduralAuthorities: async (args: { q: string; corpus?: string | null; limit?: number }) => {
      stores.push(activeTextMemo());
      return mockSearch(args);
    },
  });
  await Promise.all([run("May a member raise a point of order during question time?"), run("Who may move the closure of a debate zqxjvw?")]);
  await run("When is an urgent debate application lodged?");
  assert.equal(activeTextMemo(), null);
  const distinct = new Set(stores);
  assert.ok(stores.every((store) => store !== null));
  assert.equal(distinct.size, 3, "each selector call has its own store");
  const last = stores[stores.length - 1];
  assert.ok(last);
  assert.equal([...last.normalize.keys()].some((key) => key.includes("zqxjvw")), false, "no carry-over from an earlier call");
});
