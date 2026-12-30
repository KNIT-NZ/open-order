import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { compareCorpus, FIXED_PACK_SHA256, type LiveCorpus } from "../scripts/so-cutover-start-state.mjs";
import {
  assertCommittedFixtureChecksum,
  assertLoopbackDatabaseUrl,
  bootstrapLocalStandingOrders,
  localClientOptions,
  planLocalStandingOrders,
  type LocalPack,
  type Provenance,
  type Queryable,
} from "../scripts/bootstrap-local-standing-orders";

const PACK_SHA = "ab".repeat(32);

const provenance: Provenance = {
  candidateSha256: PACK_SHA,
  wordSha256: "cd".repeat(32),
  sourceManifestSha256: "ef".repeat(32),
  document: {
    slug: "standing-orders-2026",
    title: "Synthetic standing orders",
    corpus: "standing_orders",
    sourceType: "synthetic",
    sourceUrl: "https://example.invalid/standing-orders",
    edition: "2026",
    language: "en",
    metadata: {},
  },
};

const pack: LocalPack = {
  edition: "2026",
  officialEffectiveDate: "2026-01-02",
  sections: [
    {
      section_key: "synth-1",
      section_type: "standing_order",
      citation_label: "SYNTH 1",
      ordinal: 1,
      path: ["Synthetic"],
      source_locator: "synthetic-locator",
      source_url: "https://example.invalid/synth-1",
      source_anchor: "s1",
      heading: "Synthetic heading",
      content: "A synthetic standing order used only by this test.",
      content_markdown: "A synthetic standing order used only by this test.",
      metadata: { synthetic: true },
      draftChunks: [
        {
          chunkIndex: 0,
          tokenCountEst: 9,
          content: "A synthetic standing order used only by this test.",
        },
      ],
    },
  ],
};

type Row = Record<string, unknown>;

class MemoryClient implements Queryable {
  committed = { documents: [] as Row[], sections: [] as Row[], chunks: [] as Row[], builds: [] as Row[] };
  tx: { documents: Row[]; sections: Row[]; chunks: Row[]; builds: Row[] } | null = null;
  statements: string[] = [];
  writes = 0;

  private store() {
    if (!this.tx) throw new Error("statement outside a transaction");
    return this.tx;
  }

  async query(sql: string, values: readonly unknown[] = []) {
    const text = sql.replace(/\s+/g, " ").trim();
    this.statements.push(text);
    if (text === "BEGIN") {
      if (this.tx) throw new Error("nested transaction");
      this.tx = structuredClone(this.committed);
      return { rows: [] };
    }
    if (text === "COMMIT") {
      if (!this.tx) throw new Error("no transaction");
      this.committed = this.tx;
      this.tx = null;
      return { rows: [] };
    }
    if (text === "ROLLBACK") {
      this.tx = null;
      return { rows: [] };
    }
    if (text.startsWith("SET LOCAL") || text.startsWith("LOCK TABLE")) return { rows: [] };
    if (text.startsWith("SELECT id::text AS id FROM public.documents WHERE corpus")) {
      const rows = this.store().documents.filter((row) => row.corpus === values[0]).slice(0, 1);
      return { rows: rows.map((row) => ({ id: row.id })) };
    }
    if (text.startsWith("INSERT INTO public.builds")) {
      this.writes += 1;
      const id = `build-${this.store().builds.length + 1}`;
      this.store().builds.push({ id, build_type: values[0], status: values[1], metadata: JSON.parse(String(values[2])) });
      return { rows: [{ id }] };
    }
    if (text.startsWith("INSERT INTO public.documents")) {
      this.writes += 1;
      const id = `doc-${this.store().documents.length + 1}`;
      this.store().documents.push({
        id,
        slug: values[0],
        title: values[1],
        corpus: values[2],
        source_type: values[3],
        source_url: values[4],
        source_checksum: values[5],
        edition: values[6],
        published_date: null,
        language: values[7],
        metadata: JSON.parse(String(values[8])),
      });
      return { rows: [{ id }] };
    }
    if (text.startsWith("INSERT INTO public.sections")) {
      this.writes += 1;
      const sections = JSON.parse(String(values[2])) as Row[];
      for (const section of sections) {
        const id = `sec-${this.store().sections.length + 1}`;
        this.store().sections.push({ ...section, id, document_id: values[0], build_id: values[1], parent_section_id: null });
      }
      return { rows: [] };
    }
    if (text.startsWith("INSERT INTO public.chunks")) {
      this.writes += 1;
      const chunks = JSON.parse(String(values[2])) as Row[];
      const metadata = JSON.parse(String(values[3])) as Row;
      for (const chunk of chunks) {
        const section = this.store().sections.find((row) => row.document_id === values[0] && row.section_key === chunk.section_key);
        if (!section) throw new Error("chunk section missing");
        this.store().chunks.push({
          section_id: section.id,
          chunk_index: chunk.chunk_index,
          token_count_est: chunk.token_count_est,
          content: chunk.content,
          metadata,
        });
      }
      return { rows: [] };
    }
    if (text.startsWith("UPDATE public.builds")) {
      this.writes += 1;
      const build = this.store().builds.find((row) => row.id === values[0]);
      if (!build) throw new Error("missing build");
      build.status = values[1];
      return { rows: [] };
    }
    throw new Error(`unexpected sql: ${text}`);
  }
}

function run(databaseUrl: string, dryRun: boolean, client: Queryable) {
  return bootstrapLocalStandingOrders({
    databaseUrl,
    dryRun,
    client,
    pack,
    packSha256: PACK_SHA,
    provenance,
  });
}

test("the host guard rejects non-loopback hosts before any query", async () => {
  const accepted = [
    "postgres://USER@127.0.0.1:5432/open_order_dev",
    "postgres://USER@localhost:5432/open_order_dev",
    "postgresql://USER@[::1]:5432/open_order_dev",
    "postgres://127.0.0.1@127.0.0.1/open_order_dev",
    "postgres://LOCALHOST/open_order_dev",
  ];
  assert.deepEqual(accepted.map((url) => assertLoopbackDatabaseUrl(url)), [
    "127.0.0.1",
    "localhost",
    "::1",
    "127.0.0.1",
    "localhost",
  ]);

  const rejected = [
    "postgres://user@localhost.example.com/open_order_dev",
    "postgres://127.0.0.1@example.com/open_order_dev",
    "postgres://user@example.com/127.0.0.1",
    "postgres://user@127.0.0.1.example.com/db",
    "postgres://user@localhost.localdomain/db",
    "postgres://user@127.0.0.2/db",
    "http://127.0.0.1/db",
    "",
  ];
  for (const databaseUrl of rejected) {
    let queried = false;
    const client: Queryable = {
      query: () => {
        queried = true;
        return Promise.resolve({ rows: [] });
      },
    };
    await assert.rejects(() => run(databaseUrl, true, client), /non-loopback|not a loopback/);
    assert.equal(queried, false, databaseUrl);
  }
});

test("the CLI entry refuses a non-local URL before connecting", { timeout: 20_000 }, () => {
  const tsx = path.join(process.cwd(), "node_modules", ".bin", "tsx");
  const script = path.join(process.cwd(), "scripts", "bootstrap-local-standing-orders.ts");
  const runCli = (databaseUrl: string) => spawnSync(tsx, [script, "--dry-run"], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 5_000,
    killSignal: "SIGKILL",
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
  const remote = runCli("postgres://192.0.2.1/db");
  assert.equal(remote.error, undefined);
  assert.equal(remote.signal, null);
  assert.notEqual(remote.status, 0);
  assert.match(remote.stderr, /Refusing non-loopback DATABASE_URL host/);
  const query = runCli("postgres://192.0.2.1/db?");
  assert.equal(query.error, undefined);
  assert.equal(query.signal, null);
  assert.notEqual(query.status, 0);
  assert.match(query.stderr, /DATABASE_URL query parameters aren't allowed/);
});

test("query parameters are refused before a client is created", async () => {
  const rejected = [
    "postgresql://localhost/db?host=db.example",
    "postgresql://localhost/db?host=/tmp/socket",
    "postgresql://localhost/db?host=",
    "postgresql://localhost/db?HOST=db.example",
    "postgresql://localhost/db?hostaddr=192.0.2.1",
    "postgresql://localhost/db?service=remote",
  ];
  for (const databaseUrl of rejected) {
    let queried = false;
    const client: Queryable = {
      query: () => {
        queried = true;
        return Promise.resolve({ rows: [] });
      },
    };
    await assert.rejects(() => run(databaseUrl, true, client), /query parameters aren't allowed/);
    assert.equal(queried, false, databaseUrl);
    assert.throws(() => localClientOptions(databaseUrl, {}), /query parameters aren't allowed/);
  }
});

async function assertMarkerRefused(databaseUrl: string, message: string) {
  let queried = false;
  const client: Queryable = {
    query: () => {
      queried = true;
      return Promise.resolve({ rows: [] });
    },
  };
  await assert.rejects(() => run(databaseUrl, true, client), { message });
  assert.equal(queried, false);
  assert.throws(() => assertLoopbackDatabaseUrl(databaseUrl), { message });
  assert.throws(() => localClientOptions(databaseUrl, {}), { message });
}

test("a bare trailing question mark is refused", async () => {
  await assertMarkerRefused("postgres://127.0.0.1/db?", "DATABASE_URL query parameters aren't allowed");
});

test("an equals-only query is refused", async () => {
  await assertMarkerRefused("postgres://127.0.0.1/db?=", "DATABASE_URL query parameters aren't allowed");
});

test("a bare hash marker is refused", async () => {
  await assertMarkerRefused("postgres://127.0.0.1/db#", "DATABASE_URL fragments aren't allowed");
});

test("a fragment is refused", async () => {
  await assertMarkerRefused("postgres://127.0.0.1/db#frag", "DATABASE_URL fragments aren't allowed");
});

test("a question mark and hash together are refused", async () => {
  await assertMarkerRefused("postgres://127.0.0.1/db?#", "DATABASE_URL query parameters aren't allowed");
});

test("PGOPTIONS is refused when set and restored afterwards", () => {
  const url = "postgres://127.0.0.1/open_order_dev";
  const marker = "statement_timeout=1s";
  assert.throws(() => localClientOptions(url, { PGOPTIONS: marker }), { message: "PGOPTIONS isn't allowed" });
  const previous = process.env.PGOPTIONS;
  process.env.PGOPTIONS = marker;
  try {
    assert.throws(() => localClientOptions(url), { message: "PGOPTIONS isn't allowed" });
  } finally {
    if (previous === undefined) delete process.env.PGOPTIONS;
    else process.env.PGOPTIONS = previous;
  }
  assert.equal(process.env.PGOPTIONS, previous);
});

test("a clean loopback URL still passes", () => {
  const url = "postgres://127.0.0.1:5432/open_order_dev";
  assert.equal(assertLoopbackDatabaseUrl(url), "127.0.0.1");
  const empty = localClientOptions(url, { PGOPTIONS: "" });
  assert.equal(empty.host, "127.0.0.1");
  assert.equal(empty.port, 5432);
  assert.equal(empty.database, "open_order_dev");
  assert.equal(empty.ssl, false);
  assert.equal(Object.hasOwn(empty, "connectionString"), false);
  assert.equal(Object.hasOwn(empty, "password"), false);
  const unset = localClientOptions(url, {});
  assert.equal(unset.host, "127.0.0.1");
  assert.equal(unset.database, "open_order_dev");
});

test("client options come from the checked URL and omit connectionString", () => {
  const options = localClientOptions("postgres://us%65r@127.0.0.1:5432/open%5Forder", { PGHOST: "db.example" });
  assert.equal(Object.hasOwn(options, "connectionString"), false);
  assert.equal(options.host, "127.0.0.1");
  assert.equal(options.port, 5432);
  assert.equal(options.user, "user");
  assert.equal(options.database, "open_order");
  assert.equal(options.ssl, false);
  const v6 = localClientOptions("postgresql://user@[::1]/db", {});
  assert.equal(v6.host, "::1");
  assert.equal(v6.port, 5432);
  assert.equal(Object.hasOwn(v6, "connectionString"), false);
  assert.throws(() => localClientOptions("postgres://user@127.0.0.1/db", { PGSERVICE: "remote" }), /PGSERVICE and PGHOSTADDR aren't allowed/);
  assert.throws(() => localClientOptions("postgres://user@localhost/db", { PGHOSTADDR: "192.0.2.1" }), /PGSERVICE and PGHOSTADDR aren't allowed/);
});

test("an existing standing-orders document is refused before any write", async () => {
  const existing = new MemoryClient();
  existing.committed.documents.push({ id: "already", corpus: "standing_orders", slug: "standing-orders-2026" });
  await assert.rejects(
    () => run("postgres://user@127.0.0.1/open_order_dev", false, existing),
    /standing-orders document already exists/,
  );
  assert.equal(existing.writes, 0);
  assert.equal(existing.statements.some((statement) => statement.startsWith("INSERT") || statement.startsWith("UPDATE")), false);
  assert.deepEqual(existing.committed.documents, [{ id: "already", corpus: "standing_orders", slug: "standing-orders-2026" }]);
  assert.equal(existing.committed.sections.length, 0);
  assert.equal(existing.committed.chunks.length, 0);
  assert.equal(existing.tx, null);

  const otherCorpus = new MemoryClient();
  otherCorpus.committed.documents.push({ id: "rulings", corpus: "speakers_rulings", slug: "speakers-rulings-2023" });
  const dry = await run("postgres://user@localhost/open_order_dev", true, otherCorpus);
  assert.equal(dry.status, "rolled_back");
  assert.deepEqual(otherCorpus.committed.documents, [{ id: "rulings", corpus: "speakers_rulings", slug: "speakers-rulings-2023" }]);
});

test("--dry-run writes nothing", async () => {
  const client = new MemoryClient();
  const result = await run("postgresql://user@[::1]/open_order_dev", true, client);
  assert.equal(result.status, "rolled_back");
  assert.equal(result.embeddings, "skipped");
  assert.equal(result.sections, 1);
  assert.equal(result.chunks, 1);
  assert.ok(client.writes > 0);
  assert.equal(client.statements.includes("COMMIT"), false);
  assert.equal(client.statements.includes("ROLLBACK"), true);
  assert.equal(client.committed.documents.length, 0);
  assert.equal(client.committed.sections.length, 0);
  assert.equal(client.committed.chunks.length, 0);
  assert.equal(client.committed.builds.length, 0);
  assert.equal(client.statements.join("\n").includes("embedding"), false);
});

test("a committed synthetic load matches the replacement check and stores no embedding", async () => {
  const client = new MemoryClient();
  const result = await run("postgres://user@127.0.0.1:5432/open_order_dev", false, client);
  assert.equal(result.status, "committed");
  assert.equal(result.embeddings, "skipped");
  assert.equal(client.committed.documents.length, 1);
  assert.equal(client.committed.sections.length, 1);
  assert.equal(client.committed.chunks.length, 1);
  assert.equal(client.committed.chunks[0]?.metadata && (client.committed.chunks[0].metadata as Row).strategy, "semantic_lexical_v2");
  assert.equal("embedding" in (client.committed.chunks[0] ?? {}), false);
  const plan = planLocalStandingOrders(pack, provenance, PACK_SHA);
  const report = compareCorpus(
    {
      documents: client.committed.documents,
      sections: client.committed.sections,
      chunks: client.committed.chunks,
    } as LiveCorpus,
    {
      packGit: null,
      packSha256: PACK_SHA,
      slug: plan.document.slug,
      edition: pack.edition,
      sectionCount: plan.sections.length,
      chunkCount: plan.chunks.length,
      document: plan.document,
      sections: plan.sections,
      chunks: plan.chunks,
    },
  );
  assert.deepEqual(report.mismatches, []);
});

test("the fixture checksum guard accepts only the committed pack pin", () => {
  assert.doesNotThrow(() => assertCommittedFixtureChecksum(FIXED_PACK_SHA256, FIXED_PACK_SHA256));
  assert.throws(() => assertCommittedFixtureChecksum(PACK_SHA, PACK_SHA), /checksum does not match/);
  assert.throws(() => assertCommittedFixtureChecksum(FIXED_PACK_SHA256, PACK_SHA), /checksum does not match/);
});
