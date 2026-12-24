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
  assertBundledCorpusDocuments,
  createCorpusDatabase,
  insertCorpus,
  readCorpusCounts,
  recordSpeakersRulingsPackPin,
  setSnapshotDatabaseForTest,
  setSnapshotQueryForTest,
} from "../lib/corpus/snapshot-db";
import {
  verifySpeakersRulingsPack,
  fetchSpeakersRulingsPack,
  SPEAKERS_RULINGS_READ_TOKEN_ENV,
  type PackSection,
  type SpeakersRulingsPack,
} from "../lib/corpus/speakers-rulings-pack";
import { loadHybridCorpusIndex, resetHybridCorpusIndexCacheForTest } from "../lib/ai/hybrid-retrieval-db";
import { searchProceduralAuthorities } from "../lib/procedural-search";
import { assertPrivatePackIsUntracked, standingOrdersSnapshotDocument } from "../scripts/prepare-bundled-corpus";
import { prepareBeforeNextBuild } from "../scripts/prepare-bundled-corpus-before-build";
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

test("the build prepares the snapshot only when the switch is exactly 1, before next build", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: { build: string } };
  assert.equal(
    pkg.scripts.build,
    "node --import tsx scripts/prepare-bundled-corpus-before-build.ts && next build",
  );
  const calls: string[][] = [];
  const spawn = ((command: string, args: readonly string[]) => {
    calls.push([command, ...args]);
    return { status: 0, signal: null, output: [], pid: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
  }) as unknown as typeof spawnSync;
  for (const value of [undefined, "", "true", "0", "1 "]) {
    calls.length = 0;
    const env: NodeJS.ProcessEnv = { NODE_ENV: "test" };
    if (value !== undefined) env.OPEN_ORDER_BUNDLED_CORPUS = value;
    assert.equal(prepareBeforeNextBuild(env, spawn), 0);
    assert.deepEqual(calls, []);
  }
  calls.length = 0;
  assert.equal(prepareBeforeNextBuild({ NODE_ENV: "test", OPEN_ORDER_BUNDLED_CORPUS: "1" }, spawn), 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.[0], process.execPath);
  assert.deepEqual(calls[0]?.slice(1), ["--import", "tsx", "scripts/prepare-bundled-corpus.ts"]);
  assert.equal(calls[0]?.includes("next"), false);
  const failed = (() => ({ status: 2 })) as unknown as typeof spawnSync;
  assert.equal(prepareBeforeNextBuild({ NODE_ENV: "test", OPEN_ORDER_BUNDLED_CORPUS: "1" }, failed), 2);
  const missing = (() => ({ status: null })) as unknown as typeof spawnSync;
  assert.equal(prepareBeforeNextBuild({ NODE_ENV: "test", OPEN_ORDER_BUNDLED_CORPUS: "1" }, missing), 1);
});

test("the build command does not run the prepare script unless the switch is exactly 1", () => {
  const base = { PATH: process.env.PATH ?? "", NODE_ENV: "test" as const };
  const off = spawnSync(process.execPath, ["--import", "tsx", "scripts/prepare-bundled-corpus-before-build.ts"], {
    env: base,
    encoding: "utf8",
  });
  assert.equal(off.status, 0);
  assert.equal(`${off.stdout ?? ""}${off.stderr ?? ""}`.includes("prepare-bundled-corpus.ts"), false);
  const on = spawnSync(process.execPath, ["--import", "tsx", "scripts/prepare-bundled-corpus-before-build.ts"], {
    env: { ...base, OPEN_ORDER_BUNDLED_CORPUS: "1" },
    encoding: "utf8",
  });
  assert.notEqual(on.status, 0);
  assert.match(`${on.stdout ?? ""}${on.stderr ?? ""}`, /pack pin is not set/);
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

test("the rulings fetch sends a read credential and does not follow a redirect with it", async () => {
  const token = "read-credential";
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", [SPEAKERS_RULINGS_READ_TOKEN_ENV]: token };
  const seen: Array<{ url: string; authorization: string | null; redirect: RequestRedirect | undefined }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    seen.push({
      url: String(input),
      authorization: headers.get("authorization"),
      redirect: init?.redirect,
    });
    assert.equal(String(input).includes(token), false);
    if (headers.get("authorization")) assert.equal(headers.get("authorization"), `Bearer ${token}`);
    else assert.equal(JSON.stringify(init ?? {}).includes(token), false);
    if (String(input) === "https://example.test/sr-pack.json") {
      return new Response(null, { status: 302, headers: { location: "https://cdn.example.test/pack.json" } });
    }
    if (String(input) === "http://cdn.example.test/pack.json") {
      return new Response("private ruling text", { status: 200 });
    }
    return new Response("private ruling text", { status: 200 });
  };
  await assert.rejects(
    fetchSpeakersRulingsPack("http://example.test/sr-pack.json", "ab".repeat(32), fetchImpl, env),
    /https/,
  );
  assert.equal(seen.length, 0);
  await assert.rejects(
    fetchSpeakersRulingsPack("https://example.test/sr-pack.json", "ab".repeat(32), fetchImpl, { NODE_ENV: "test" }),
    /read credential/,
  );
  assert.equal(seen.length, 0);

  await assert.rejects(
    fetchSpeakersRulingsPack("https://example.test/sr-pack.json", "ab".repeat(32), fetchImpl, env),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes("private ruling text"), false);
      assert.equal(error.message.includes(token), false);
      assert.match(error.message, /checksum/);
      return true;
    },
  );
  assert.equal(seen.length, 2);
  assert.equal(seen[0]?.authorization, `Bearer ${token}`);
  assert.equal(seen[0]?.redirect, "manual");
  assert.equal(seen[1]?.url, "https://cdn.example.test/pack.json");
  assert.equal(seen[1]?.authorization, null);
  assert.equal(seen[1]?.redirect, "manual");

  const blocked = seen.length;
  await assert.rejects(
    fetchSpeakersRulingsPack("https://example.test/sr-pack.json", "ab".repeat(32), async (input, init) => {
      const headers = new Headers(init?.headers);
      seen.push({ url: String(input), authorization: headers.get("authorization"), redirect: init?.redirect });
      return new Response(null, { status: 302, headers: { location: "http://cdn.example.test/pack.json" } });
    }, env),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes(token), false);
      assert.match(error.message, /could not be fetched/);
      return true;
    },
  );
  assert.equal(seen.length, blocked + 1);
  assert.equal(seen.at(-1)?.authorization, `Bearer ${token}`);

  let followed = 0;
  await assert.rejects(
    fetchSpeakersRulingsPack("https://example.test/sr-pack.json", "ab".repeat(32), async (_input, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get("authorization")) {
        assert.equal(headers.get("authorization"), `Bearer ${token}`);
        return new Response(null, { status: 302, headers: { location: "https://cdn.example.test/once.json" } });
      }
      followed += 1;
      assert.equal(headers.get("authorization"), null);
      return new Response(null, { status: 302, headers: { location: "https://cdn.example.test/twice.json" } });
    }, env),
    /could not be fetched/,
  );
  assert.equal(followed, 1);
});

test("the rulings checksum stays off the document and the pack pin is still checked", async () => {
  const pin = "ab".repeat(32);
  const saved = saveEnv(["OPEN_ORDER_SR_PACK_SHA256"]);
  const db = await createCorpusDatabase();
  try {
    await insertCorpus(db, {
      slug: "standing-orders-2026",
      title: "Standing Orders",
      corpus: "standing_orders",
      sourceType: "test",
      sourceUrl: "https://www3.parliament.nz/en/pb/parliamentary-rules/standing-orders/",
      sourceChecksum: EXPECTED_SNAPSHOT.standingOrders.packSha256,
      edition: "2026",
      publishedDate: null,
      language: "en",
      metadata: {
        effectiveDate: "2026-10-02",
        wordSha256: "bd8fb64c2513279debc5f869c94b8f855c6e07e16291d9e3f0677cf7dcef27d0",
        sourceManifestSha256: "a0850c179400da769a2cd50ea1c1c7cbd15f0c63ee21af22fb77c7eacf995916",
        priorEdition: null,
        candidateSha256: EXPECTED_SNAPSHOT.standingOrders.packSha256,
      },
    }, [section("so-1", "SO 1", "Opening", "The Speaker takes the Chair.")], {
      strategy: "semantic_lexical_v2",
      edition: "2026",
    });
    await insertCorpus(db, {
      slug: "speakers-rulings-2023",
      title: "Speakers' Rulings",
      corpus: "speakers_rulings",
      sourceType: "test",
      sourceUrl: "https://www.parliament.nz/en/pb/parliamentary-rules/speakers-rulings/",
      sourceChecksum: null,
      edition: "2023",
      publishedDate: null,
      language: "en",
      metadata: {},
    }, [section("1/2", "1/2", "Points", "A point of order.")], { strategy: "semantic_lexical_v2" });
    await recordSpeakersRulingsPackPin(db, pin);
    const stored = await db.query<{ source_checksum: string | null; metadata: string }>(
      "select source_checksum, metadata::text as metadata from public.documents where corpus = 'speakers_rulings'",
    );
    assert.equal(stored.rows[0]?.source_checksum, null);
    assert.equal(String(stored.rows[0]?.metadata).includes(pin), false);
    process.env.OPEN_ORDER_SR_PACK_SHA256 = pin;
    await assertBundledCorpusDocuments(db);
    process.env.OPEN_ORDER_SR_PACK_SHA256 = "cd".repeat(32);
    await assert.rejects(() => assertBundledCorpusDocuments(db), /pack pin/);
    delete process.env.OPEN_ORDER_SR_PACK_SHA256;
    await db.query("update public.documents set source_checksum = $1 where corpus = 'speakers_rulings'", [pin]);
    await assert.rejects(() => assertBundledCorpusDocuments(db), /checksum/);
    await db.query("update public.documents set source_checksum = null where corpus = 'speakers_rulings'");
    await db.query(
      "update public.documents set metadata = metadata || '{\"priorEdition\":\"2023\"}'::jsonb where corpus = 'standing_orders'",
    );
    await assert.rejects(() => assertBundledCorpusDocuments(db), /Standing Orders/);
    await db.query(
      "update public.documents set metadata = metadata - 'priorEdition' where corpus = 'standing_orders'",
    );
    await assert.rejects(() => assertBundledCorpusDocuments(db), /Standing Orders/);
    await db.query(
      "update public.documents set metadata = metadata || '{\"priorEdition\":null}'::jsonb where corpus = 'standing_orders'",
    );
    await assertBundledCorpusDocuments(db);
  } finally {
    restoreEnv(saved);
    await db.close();
  }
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

test("with the switch off, the hybrid load checks its cache before a second corpus read", async () => {
  const saved = saveEnv(["OPEN_ORDER_BUNDLED_CORPUS", "DATABASE_URL"]);
  const holder = globalThis as unknown as { __openOrderPool?: { query: (sql: string) => Promise<{ rows: unknown[] }> } };
  const previous = holder.__openOrderPool;
  let reads = 0;
  try {
    delete process.env.OPEN_ORDER_BUNDLED_CORPUS;
    delete process.env.DATABASE_URL;
    holder.__openOrderPool = {
      query: async () => {
        reads += 1;
        return { rows: [] };
      },
    };
    resetHybridCorpusIndexCacheForTest();
    const first = await loadHybridCorpusIndex();
    const second = await loadHybridCorpusIndex();
    assert.equal(reads, 1);
    assert.equal(first, second);
    const search = readFileSync(new URL("../lib/procedural-search.ts", import.meta.url), "utf8");
    assert.match(search, /if \(bundledCorpusEnabled\(\)\) return queryBundledCorpus/);
    assert.match(search, /return db\.query/);
    assert.match(search, /websearch_to_tsquery\('english', \$1\)/);
    assert.equal(bundledCorpusEnabled({ VERCEL_ENV: "preview" }), false);
  } finally {
    if (previous === undefined) delete holder.__openOrderPool;
    else holder.__openOrderPool = previous;
    resetHybridCorpusIndexCacheForTest();
    restoreEnv(saved);
  }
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
  const document = standingOrdersSnapshotDocument(loaded);
  assert.equal(document.metadata.priorEdition, null);
  assert.notEqual(document.metadata.priorEdition, loaded.metadata.priorEdition);
  assert.deepEqual(document.metadata, {
    effectiveDate: loaded.metadata.effectiveDate,
    wordSha256: loaded.metadata.wordSha256,
    sourceManifestSha256: loaded.metadata.sourceManifestSha256,
    priorEdition: null,
    candidateSha256: loaded.metadata.candidateSha256,
  });
  const db = await createCorpusDatabase();
  try {
    await insertCorpus(db, document, pack.sections, { strategy: "semantic_lexical_v2", edition: "2026" });
    const stored = await db.query<{ metadata: Record<string, unknown>; metadata_text: string; prior_edition_is_null: boolean }>(
      `select metadata, metadata::text as metadata_text,
              (jsonb_exists(metadata, 'priorEdition')
                and jsonb_typeof(metadata->'priorEdition') = 'null') as prior_edition_is_null
       from public.documents where corpus = 'standing_orders'`,
    );
    assert.equal(stored.rows[0]?.prior_edition_is_null, true);
    const metadata = stored.rows[0]?.metadata ?? {};
    assert.equal(Object.prototype.hasOwnProperty.call(metadata, "priorEdition"), true);
    assert.equal(metadata.priorEdition, null);
    const parsed = JSON.parse(stored.rows[0]?.metadata_text ?? "{}") as Record<string, unknown>;
    assert.equal(Object.prototype.hasOwnProperty.call(parsed, "priorEdition"), true);
    assert.equal(parsed.priorEdition, null);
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
