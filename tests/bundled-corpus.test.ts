import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { loadEditionFacts, resetEditionFactsCacheForTest } from "../lib/edition-facts";
import { corpusHeadingLabels, resetCorpusHeadingCacheForTest } from "../lib/corpus-headings";
import { EXPECTED_SNAPSHOT } from "../lib/corpus/expected-snapshot";
import { bundledCorpusEnabled } from "../lib/corpus/selector";
import {
  createCorpusDatabase,
  insertCorpus,
  readCorpusCounts,
  setSnapshotDatabaseForTest,
  setSnapshotQueryForTest,
} from "../lib/corpus/snapshot-db";
import {
  verifySpeakersRulingsPack,
  fetchSpeakersRulingsPack,
  type PackSection,
  type SpeakersRulingsPack,
} from "../lib/corpus/speakers-rulings-pack";
import { loadHybridCorpusIndex, resetHybridCorpusIndexCacheForTest } from "../lib/ai/hybrid-retrieval-db";
import { searchProceduralAuthorities } from "../lib/procedural-search";
import { assertPrivatePackIsUntracked } from "../scripts/prepare-bundled-corpus";
import { loaderDocument, PRIOR_EDITION_LABEL } from "../scripts/so-cutover-start-state.mjs";

function saveEnv(names: string[]): Map<string, string | undefined> {
  return new Map(names.map((name) => [name, process.env[name]]));
}

function restoreEnv(saved: Map<string, string | undefined>): void {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

function section(key: string, label: string, heading: string, content: string): PackSection {
  return {
    section_key: key,
    section_type: key.startsWith("so-") ? "standing_order" : "ruling",
    citation_label: label,
    ordinal: 1,
    path: ["Synthetic"],
    heading,
    content,
    content_markdown: content,
    metadata: {},
    draftChunks: [{ chunkIndex: 0, tokenCountEst: 8, content }],
  };
}

function rulingsPack(counts: { sections: number; chunks: number }): Buffer {
  const sections: PackSection[] = [];
  for (let index = 0; index < counts.sections; index += 1) {
    const chunks = index === 0 ? counts.chunks - (counts.sections - 1) : 1;
    const draftChunks = Array.from({ length: chunks }, (_, chunkIndex) => ({
      chunkIndex,
      tokenCountEst: 4,
      content: `Synthetic ruling ${index} chunk ${chunkIndex}.`,
    }));
    sections.push({
      section_key: `${index + 1}/1`,
      section_type: "ruling",
      citation_label: `SR ${index + 1}/1`,
      ordinal: index + 1,
      path: ["Synthetic"],
      heading: "Synthetic",
      content: draftChunks.map((chunk) => chunk.content).join(" "),
      content_markdown: draftChunks.map((chunk) => chunk.content).join(" "),
      draftChunks,
    });
  }
  const pack: SpeakersRulingsPack = {
    edition: "2023",
    rulingCount: counts.sections,
    chunkCount: counts.chunks,
    document: {
      slug: "speakers-rulings-2023",
      title: "Speakers' Rulings 2023",
      corpus: "speakers_rulings",
      sourceType: "html_index",
      sourceUrl: "https://www.parliament.nz/en/pb/parliamentary-rules/speakers-rulings-2023-by-chapter/",
      edition: "2023",
      language: "en",
    },
    sections,
  };
  return Buffer.from(JSON.stringify(pack));
}

test("the bundled corpus switch is off unless it is exactly 1, including on preview", () => {
  assert.equal(bundledCorpusEnabled({}), false);
  assert.equal(bundledCorpusEnabled({ OPEN_ORDER_BUNDLED_CORPUS: "true", VERCEL_ENV: "preview" }), false);
  assert.equal(bundledCorpusEnabled({ VERCEL_ENV: "preview" }), false);
  assert.equal(bundledCorpusEnabled({ VERCEL_ENV: "production" }), false);
  assert.equal(bundledCorpusEnabled({ OPEN_ORDER_BUNDLED_CORPUS: "1", VERCEL_ENV: "preview" }), true);
  assert.equal(bundledCorpusEnabled({ OPEN_ORDER_BUNDLED_CORPUS: "1", VERCEL_ENV: "production" }), true);
});

test("the expected snapshot uses the live rulings chunk count, not the PDF rebuild", () => {
  const fingerprints = JSON.parse(readFileSync(new URL("./fixtures/sr-fingerprints.json", import.meta.url), "utf8")) as {
    chunkCount: number;
    rulingCount: number;
  };
  assert.equal(EXPECTED_SNAPSHOT.documents, 2);
  assert.equal(EXPECTED_SNAPSHOT.sections, 1898);
  assert.equal(EXPECTED_SNAPSHOT.chunks, 1961);
  assert.equal(EXPECTED_SNAPSHOT.standingOrders.sections, 561);
  assert.equal(EXPECTED_SNAPSHOT.standingOrders.chunks, 620);
  assert.equal(EXPECTED_SNAPSHOT.speakersRulings.sections, 1337);
  assert.equal(EXPECTED_SNAPSHOT.speakersRulings.chunks, 1341);
  assert.equal(fingerprints.rulingCount, 1337);
  assert.equal(fingerprints.chunkCount, 1349);
  assert.notEqual(fingerprints.chunkCount, EXPECTED_SNAPSHOT.speakersRulings.chunks);
});

test("a rulings pack is accepted only when the pin and the counts match", () => {
  const bytes = rulingsPack({ sections: 1, chunks: 2 });
  const pin = createHash("sha256").update(bytes).digest("hex");
  const pack = verifySpeakersRulingsPack(bytes, pin, { sections: 1, chunks: 2 });
  assert.equal(pack.sections.length, 1);
  assert.throws(() => verifySpeakersRulingsPack(bytes, pin), /counts do not match/);
  assert.throws(() => verifySpeakersRulingsPack(bytes, "f".repeat(64), { sections: 1, chunks: 2 }), /checksum/);
  assert.throws(() => verifySpeakersRulingsPack(Buffer.from("[]"), pin, { sections: 1, chunks: 2 }), /checksum/);
});

test("the rulings fetch refuses a non-https URL and a checksum mismatch without echoing the body", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return new Response("private ruling text", { status: 200 });
  };
  await assert.rejects(
    fetchSpeakersRulingsPack("http://example.test/sr-pack.json", "ab".repeat(32), fetchImpl),
    /https/,
  );
  assert.equal(calls, 0);
  await assert.rejects(
    fetchSpeakersRulingsPack("https://example.test/sr-pack.json", "ab".repeat(32), fetchImpl),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes("private ruling text"), false);
      assert.match(error.message, /checksum/);
      return true;
    },
  );
  assert.equal(calls, 1);
});

test("a tracked rulings path is refused", () => {
  assert.throws(() => assertPrivatePackIsUntracked("tests/fixtures/so-pack.json"), /tracked/);
  assert.doesNotThrow(() => assertPrivatePackIsUntracked("/tmp/open-order-sr-pack.json"));
});

test("the snapshot path is gitignored and the count pin is not", () => {
  const ignored = spawnSync("git", ["check-ignore", "-q", "--", "data/corpus-snapshot/corpus.pglite.gz"]);
  assert.equal(ignored.status, 0);
  const pack = spawnSync("git", ["check-ignore", "-q", "--", "data/corpus-snapshot/sr-pack.json"]);
  assert.equal(pack.status, 0);
  const pin = spawnSync("git", ["check-ignore", "-q", "--", "data/corpus-snapshot/expected.json"]);
  assert.equal(pin.status, 1);
});

test("preview with the switch on runs the existing search SQL on the snapshot and does not open Neon", async () => {
  const saved = saveEnv(["OPEN_ORDER_BUNDLED_CORPUS", "VERCEL_ENV", "DATABASE_URL"]);
  const db = await createCorpusDatabase();
  try {
    const admission = await db.query<{ fn: string | null; rel: string | null }>(
      `select to_regprocedure('public.open_order_try_admit_inference()')::text as fn,
              to_regclass('public.open_order_test_model_admissions')::text as rel`,
    );
    assert.equal(admission.rows[0]?.fn, null);
    assert.equal(admission.rows[0]?.rel, null);
    const version = await db.query<{ version: string }>("select version() as version");
    assert.match(version.rows[0]?.version ?? "", /^PostgreSQL 17\./);

    await insertCorpus(db, {
      slug: "standing-orders-2026",
      title: "Standing Orders",
      corpus: "standing_orders",
      sourceType: "test",
      sourceUrl: "https://www3.parliament.nz/en/pb/parliamentary-rules/standing-orders/",
      sourceChecksum: "synthetic",
      edition: "2026",
      publishedDate: null,
      language: "en",
      metadata: { effectiveDate: "2026-10-02" },
    }, [section("so-1", "SO 1", "Opening", "The Speaker takes the Chair at the start of the sitting.")], {
      strategy: "semantic_lexical_v2",
      edition: "2026",
    });
    await insertCorpus(db, {
      slug: "speakers-rulings-2023",
      title: "Speakers' Rulings",
      corpus: "speakers_rulings",
      sourceType: "test",
      sourceUrl: "https://www.parliament.nz/en/pb/parliamentary-rules/speakers-rulings/",
      sourceChecksum: "synthetic",
      edition: "2023",
      publishedDate: null,
      language: "en",
      metadata: {},
    }, [section("1/2", "1/2", "Points", "A point of order is raised before the question is proposed.")], {
      strategy: "semantic_lexical_v2",
    });

    delete process.env.DATABASE_URL;
    process.env.OPEN_ORDER_BUNDLED_CORPUS = "1";
    process.env.VERCEL_ENV = "preview";
    setSnapshotDatabaseForTest(db);

    const exact = await searchProceduralAuthorities({ q: "SO 1", includeDebug: true });
    assert.equal(exact.results[0]?.sectionKey, "so-1");
    assert.equal(exact.results[0]?.matchSignals.exactSectionKeyMatch, true);
    assert.equal(Array.isArray(exact.results[0]?.path), true);
    assert.equal((exact.debug?.tsQuery ?? "").length > 0, true);

    const filtered = await searchProceduralAuthorities({ q: "point of order", corpus: "standing_orders" });
    assert.equal(filtered.results.some((row) => row.documentCorpus === "speakers_rulings"), false);

    const ruling = await searchProceduralAuthorities({ q: "1/2", corpus: "speakers_rulings" });
    assert.equal(ruling.results[0]?.sectionKey, "1/2");
    assert.equal(ruling.results[0]?.documentCorpus, "speakers_rulings");
  } finally {
    setSnapshotDatabaseForTest(null);
    setSnapshotQueryForTest(null);
    restoreEnv(saved);
    await db.close();
  }
});

test("with the switch on, the hybrid load checks its cache before a second corpus read", async () => {
  const saved = saveEnv(["OPEN_ORDER_BUNDLED_CORPUS", "VERCEL_ENV", "DATABASE_URL"]);
  let reads = 0;
  try {
    delete process.env.DATABASE_URL;
    process.env.OPEN_ORDER_BUNDLED_CORPUS = "1";
    process.env.VERCEL_ENV = "preview";
    resetHybridCorpusIndexCacheForTest();
    setSnapshotQueryForTest(async () => {
      reads += 1;
      return { rows: [] };
    });
    await loadHybridCorpusIndex();
    await loadHybridCorpusIndex();
    assert.equal(reads, 1);
  } finally {
    resetHybridCorpusIndexCacheForTest();
    setSnapshotQueryForTest(null);
    restoreEnv(saved);
  }
});

test("with the switch off, the hybrid load still queries before it checks the cache", () => {
  const source = readFileSync(new URL("../lib/ai/hybrid-retrieval-db.ts", import.meta.url), "utf8");
  const bundleCache = source.indexOf('cached?.source === "bundle"');
  const bundleRead = source.indexOf("queryBundledCorpus<CorpusRow>(CORPUS_SQL)");
  const neonRead = source.indexOf("const result = await db.query<CorpusRow>(CORPUS_SQL)");
  const neonCache = source.indexOf('cached?.source === "neon"');
  assert.ok(bundleCache !== -1 && bundleRead !== -1 && bundleCache < bundleRead);
  assert.ok(neonRead !== -1 && neonCache !== -1 && neonRead < neonCache);
  const search = readFileSync(new URL("../lib/procedural-search.ts", import.meta.url), "utf8");
  assert.match(search, /if \(bundledCorpusEnabled\(\)\) return queryBundledCorpus/);
  assert.match(search, /return db\.query/);
  assert.match(search, /websearch_to_tsquery\('english', \$1\)/);
  assert.equal(bundledCorpusEnabled({ VERCEL_ENV: "preview" }), false);
});

test("Standing Orders from so-pack.json match the twin section and chunk counts", { timeout: 180_000 }, async () => {
  const saved = saveEnv(["OPEN_ORDER_BUNDLED_CORPUS", "DATABASE_URL"]);
  const raw = readFileSync(new URL("./fixtures/so-pack.json", import.meta.url));
  const packSha = createHash("sha256").update(raw).digest("hex");
  assert.equal(packSha, EXPECTED_SNAPSHOT.standingOrders.packSha256);
  const pack = JSON.parse(raw.toString("utf8")) as {
    edition: string;
    officialEffectiveDate: string;
    sections: PackSection[];
  };
  const chunks = pack.sections.reduce((sum, item) => sum + item.draftChunks.length, 0);
  assert.equal(pack.sections.length, 561);
  assert.equal(chunks, 620);
  const provenance = JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026.provenance.json", import.meta.url), "utf8")) as Parameters<typeof loaderDocument>[0];
  const loaded = loaderDocument(provenance, pack.officialEffectiveDate, PRIOR_EDITION_LABEL);
  const db = await createCorpusDatabase();
  try {
    await insertCorpus(db, {
      slug: loaded.slug,
      title: loaded.title,
      corpus: "standing_orders",
      sourceType: loaded.source_type,
      sourceUrl: loaded.source_url,
      sourceChecksum: loaded.source_checksum,
      edition: loaded.edition,
      publishedDate: null,
      language: "en",
      metadata: loaded.metadata as Record<string, unknown>,
    }, pack.sections, { strategy: "semantic_lexical_v2", edition: "2026" });
    const counts = await readCorpusCounts(db);
    assert.equal(counts.documents, 1);
    assert.equal(counts.standingOrdersSections, 561);
    assert.equal(counts.standingOrdersChunks, 620);
    assert.equal(counts.speakersRulingsSections, 0);
    assert.equal(counts.speakersRulingsChunks, 0);
    assert.equal(counts.sections, 561);
    assert.equal(counts.chunks, 620);

    delete process.env.DATABASE_URL;
    process.env.OPEN_ORDER_BUNDLED_CORPUS = "1";
    setSnapshotDatabaseForTest(db);
    resetEditionFactsCacheForTest();
    resetCorpusHeadingCacheForTest();
    const found = await searchProceduralAuthorities({ q: "SO 1" });
    assert.equal(found.results[0]?.sectionKey, "so-1");
    assert.equal(found.results[0]?.citationLabel, "SO 1");
    assert.equal(found.results[0]?.matchSignals.exactSectionKeyMatch, true);
    const facts = await loadEditionFacts();
    assert.equal(facts.ok, true);
    if (facts.ok) assert.equal(facts.edition, "2026");
    const headings = await corpusHeadingLabels();
    assert.equal(headings.length > 0, true);
  } finally {
    setSnapshotDatabaseForTest(null);
    resetEditionFactsCacheForTest();
    resetCorpusHeadingCacheForTest();
    resetHybridCorpusIndexCacheForTest();
    restoreEnv(saved);
    await db.close();
  }
});
