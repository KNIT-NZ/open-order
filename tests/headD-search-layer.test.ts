// Head D: the small tsquery pre-query runs only when includeDebug is true.
// A fake pg pool records each query; no database or network is used.
// Level 3 identity: main SQL text and params are byte-identical to base 7fcf6a7f.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { captureL3, L3_STRIDE, questions, stride, type L3Case } from "./headD/identity-capture";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_search_gate_test?sslmode=disable";
}

const PRE_QUERY = "websearch_to_tsquery('english', $1)::text as ts_query";

test("D1: production calls issue one query; debug calls issue the pre-query, then the same main query", async () => {
  const seen: Array<{ sql: string; params: unknown[] }> = [];
  const row = {
    section_id: "s1", section_key: "so-1", citation_label: "SO 1", heading: "Interpretation", section_content: "text",
    path: ["Chapter 1"], path_text: "Chapter 1", document_slug: "standing-orders", document_title: "Standing Orders",
    document_corpus: "standing_orders", source_url: null, source_anchor: null, section_rank: "0.5", heading_phrase_rank: 0,
    body_phrase_rank: "0.1", path_phrase_rank: 0, chunk_rank: null, chunk_phrase_rank: null, cluster_support_count: "1",
    overall_rank: "0.9", total_count: "1", exact_section_key_match: false, exact_citation_match: false, exact_heading_match: false,
    heading_phrase_match: false, body_phrase_match: true, path_phrase_match: false,
  };
  (globalThis as unknown as { __openOrderPool?: unknown }).__openOrderPool = {
    query: async (sql: string, params: unknown[]) => {
      seen.push({ sql, params });
      if (sql.includes(PRE_QUERY)) return { rows: [{ ts_query: "'interpret'", phrase_query: "'interpret'", singular_phrase_query: null }] };
      return { rows: [row] };
    },
  };
  const { searchProceduralAuthorities } = await import("../lib/procedural-search");

  const plain = await searchProceduralAuthorities({ q: "interpretation", corpus: null, limit: 10, offset: 0 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].sql.includes(PRE_QUERY), false);
  assert.equal("debug" in plain, false);
  const mainSql = seen[0].sql;
  const falseFlag = await searchProceduralAuthorities({ q: "interpretation", corpus: null, limit: 10, offset: 0, includeDebug: false });
  assert.equal(seen.length, 2);
  assert.deepEqual(falseFlag, plain);

  seen.length = 0;
  const debug = await searchProceduralAuthorities({ q: "interpretation", corpus: null, limit: 10, offset: 0, includeDebug: true });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].sql.includes(PRE_QUERY), true);
  assert.equal(seen[1].sql, mainSql, "main SQL text is the same with and without debug");
  assert.equal(debug.debug?.tsQuery, "'interpret'");
  assert.equal(debug.debug?.singularPhraseQuery, null);
  assert.deepEqual(debug.results, plain.results);
});

const manifest = JSON.parse(readFileSync(new URL("./fixtures/headD-identity-digests.json", import.meta.url), "utf8")) as {
  l3: { cases: L3Case[]; preSqlSha: string; mainSqlSha: string };
};

test("L3: main SQL text sha and params match base; the pre-query runs only for debug", async () => {
  const head = await captureL3(stride(questions(), L3_STRIDE));
  assert.equal(head.mainSqlSha, manifest.l3.mainSqlSha, "main SQL text unchanged");
  assert.equal(head.preSqlSha, manifest.l3.preSqlSha, "debug pre-query SQL text unchanged");
  assert.equal(head.cases.length, manifest.l3.cases.length);
  let debugCases = 0;
  for (const item of head.cases) {
    const base = manifest.l3.cases.find((entry) => entry.id === item.id);
    assert.ok(base, `manifest has ${item.id}`);
    assert.equal(base.queries.length, 2, `base ran two queries for ${item.id}`);
    const want = item.includeDebug ? base.queries : base.queries.filter((query) => query.sqlSha !== manifest.l3.preSqlSha);
    assert.deepEqual(item.queries, want, `queries for ${item.id}`);
    assert.equal(item.queries.length, item.includeDebug ? 2 : 1);
    assert.equal(item.responseSha, base.responseSha, `response bytes for ${item.id}`);
    if (item.includeDebug) debugCases += 1;
  }
  assert.ok(debugCases >= 2);
});
