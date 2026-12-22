// Load the committed Standing Orders fixture into an empty local database.
// One transaction, loopback hosts only, and no network, model, or embedding call.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  baselineFromPack,
  compareCorpus,
  documentFromProvenance,
  documentPriorEditionForCheck,
  FIXED_PACK_SHA256,
  loaderDocument,
} from "./so-cutover-start-state.mjs";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

// Same chunk metadata the replacement script writes. There is no embedding column.
const CHUNK_METADATA = { strategy: "semantic_lexical_v2", edition: "2026" };

export type Queryable = {
  query: (sql: string, values?: readonly unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
};

export type ProvenanceDocument = {
  slug: string;
  title: string;
  corpus: string;
  sourceType: string;
  sourceUrl: string;
  edition: string;
  language: string;
  metadata: Record<string, unknown>;
};

export type Provenance = {
  candidateSha256: string;
  wordSha256: string;
  sourceManifestSha256: string;
  document: ProvenanceDocument;
};

export type LocalPack = {
  edition: string;
  officialEffectiveDate: string;
  sections: Array<{
    section_key: string;
    section_type: string;
    citation_label: string;
    ordinal: number;
    path: string[];
    source_locator?: string | null;
    source_url: string;
    source_anchor?: string | null;
    heading: string | null;
    content: string;
    content_markdown: string;
    metadata: Record<string, unknown>;
    draftChunks: Array<{ chunkIndex: number; tokenCountEst: number; content: string }>;
  }>;
};

export type PlannedDocument = {
  slug: string;
  title: string;
  corpus: string;
  source_type: string;
  source_url: string;
  source_checksum: string;
  edition: string;
  published_date: null;
  language: string;
  metadata: Record<string, unknown>;
};

export type PlannedSection = {
  section_key: string;
  section_type: string;
  citation_label: string;
  ordinal: number;
  path: string[];
  source_locator: string | null;
  source_url: string;
  source_anchor: string | null;
  heading: string;
  content: string;
  content_markdown: string;
  metadata: Record<string, unknown>;
  parent_section_id: null;
};

export type PlannedChunk = {
  section_key: string;
  chunk_index: number;
  token_count_est: number;
  content: string;
};

export type LocalPlan = {
  document: PlannedDocument;
  sections: PlannedSection[];
  chunks: PlannedChunk[];
};

export type BootstrapResult = {
  status: "committed" | "rolled_back";
  documents: number;
  sections: number;
  chunks: number;
  embeddings: "skipped";
};

function fail(message: string): never {
  throw new Error(message);
}

/** Host only. Any '?' or '#' in the raw URL is refused before a client exists. */
export function assertLoopbackDatabaseUrl(connectionString: string): string {
  if (typeof connectionString !== "string" || connectionString.length === 0 || /[\u0000\r\n]/.test(connectionString)) {
    fail("DATABASE_URL is not a loopback PostgreSQL URL");
  }
  // URL.search is empty for a bare trailing '?', and URL.hash is empty for a bare '#'.
  if (connectionString.includes("?")) fail("DATABASE_URL query parameters aren't allowed");
  if (connectionString.includes("#")) fail("DATABASE_URL fragments aren't allowed");
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    fail("DATABASE_URL is not a loopback PostgreSQL URL");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    fail("DATABASE_URL is not a loopback PostgreSQL URL");
  }
  if (url.search.length > 0 || url.searchParams.size > 0) {
    fail("DATABASE_URL query parameters aren't allowed");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) fail("Refusing non-loopback DATABASE_URL host");
  return host;
}

function percentDecode(value: string, label: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    fail(`DATABASE_URL ${label} is not valid percent-encoding`);
  }
}

export type LocalPgClientOptions = {
  host: string;
  port: number;
  user?: string;
  password?: string;
  database?: string;
  ssl: false;
  connectionTimeoutMillis: number;
  application_name: string;
};

/**
 * Fields taken from the checked URL. No connectionString, so pg cannot apply
 * search params. Host is always set, so PGHOST cannot replace it. This pg
 * client does not apply PGSERVICE or PGHOSTADDR once host is set; those
 * variables are still refused so a later client cannot. A non-empty PGOPTIONS
 * is refused the same way. Empty or unset PGOPTIONS is allowed.
 */
export function localClientOptions(databaseUrl: string, env?: Record<string, string | undefined>): LocalPgClientOptions {
  assertLoopbackDatabaseUrl(databaseUrl);
  const source = env ?? (process.env as Record<string, string | undefined>);
  if (typeof source.PGSERVICE === "string" || typeof source.PGHOSTADDR === "string") {
    fail("PGSERVICE and PGHOSTADDR aren't allowed");
  }
  if (typeof source.PGOPTIONS === "string" && source.PGOPTIONS.length > 0) {
    fail("PGOPTIONS isn't allowed");
  }
  const url = new URL(databaseUrl);
  const port = url.port === "" ? 5432 : Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail("DATABASE_URL port is invalid");
  const options: LocalPgClientOptions = {
    host: url.hostname.replace(/^\[|\]$/g, "").toLowerCase(),
    port,
    ssl: false,
    connectionTimeoutMillis: 10_000,
    application_name: "open_order_local_standing_orders_bootstrap",
  };
  const user = percentDecode(url.username, "user");
  if (user.length > 0) options.user = user;
  const password = percentDecode(url.password, "password");
  if (password.length > 0) options.password = password;
  const database = percentDecode(url.pathname.replace(/^\/+/, ""), "database");
  if (database.length > 0) options.database = database;
  return options;
}

export function assertCommittedFixtureChecksum(packSha256: string, provenanceCandidateSha256: string): void {
  if (packSha256 !== provenanceCandidateSha256 || packSha256 !== FIXED_PACK_SHA256) {
    fail("Standing Orders fixture checksum does not match the committed pack");
  }
}

function requiredId(rows: Array<Record<string, unknown>>, label: string): string {
  const id = rows[0]?.id;
  if (typeof id !== "string" || id.length === 0) fail(`${label} insert did not return an id`);
  return id;
}

/**
 * Document, section, and chunk columns the replacement script writes and `--check` compares.
 * Chunk text is the fixture `draftChunks` via `baselineFromPack`, not a second chunker.
 */
export function planLocalStandingOrders(pack: LocalPack, provenance: Provenance, packSha256: string): LocalPlan {
  if (!/^[0-9a-f]{64}$/.test(packSha256)) fail("Pack checksum is not 64 hex characters");
  const identity = documentFromProvenance(provenance.document);
  const language = identity.language;
  if (identity.corpus !== "standing_orders" || typeof language !== "string" || language.length === 0) {
    fail("Provenance document is not a standing_orders row");
  }
  const loaded = loaderDocument(
    {
      edition: pack.edition,
      candidateSha256: packSha256,
      wordSha256: provenance.wordSha256,
      sourceManifestSha256: provenance.sourceManifestSha256,
      document: provenance.document,
    },
    pack.officialEffectiveDate,
    documentPriorEditionForCheck(packSha256),
  );
  const document: PlannedDocument = {
    slug: loaded.slug,
    title: loaded.title,
    corpus: identity.corpus,
    source_type: loaded.source_type,
    source_url: loaded.source_url,
    source_checksum: loaded.source_checksum,
    edition: pack.edition,
    published_date: null,
    language,
    metadata: loaded.metadata,
  };
  // The pack sections have no parent id. baselineFromPack sets parent_section_id to null.
  const baseline = baselineFromPack(pack as unknown as Parameters<typeof baselineFromPack>[0], packSha256, null, document);
  const sections: PlannedSection[] = baseline.sections.map((section) => ({
    section_key: section.section_key,
    section_type: section.section_type,
    citation_label: section.citation_label,
    ordinal: section.ordinal,
    path: section.path,
    source_locator: section.source_locator ?? null,
    source_url: section.source_url,
    source_anchor: section.source_anchor ?? null,
    heading: section.heading,
    content: section.content,
    content_markdown: section.content_markdown,
    metadata: section.metadata,
    parent_section_id: null,
  }));
  const chunks: PlannedChunk[] = baseline.chunks.map((chunk) => ({
    section_key: chunk.section_key,
    chunk_index: chunk.chunk_index,
    token_count_est: chunk.token_count_est,
    content: chunk.content,
  }));
  const sectionIds = new Map(sections.map((section, index) => [section.section_key, `planned-section-${index}`]));
  const report = compareCorpus(
    {
      documents: [{ ...document, id: "planned-document" }],
      sections: sections.map((section) => {
        const id = sectionIds.get(section.section_key);
        if (!id) fail(`Missing planned section id ${section.section_key}`);
        return { ...section, id, document_id: "planned-document" };
      }),
      chunks: chunks.map((chunk) => {
        const sectionId = sectionIds.get(chunk.section_key);
        if (!sectionId) fail(`Missing planned chunk section ${chunk.section_key}`);
        return {
          section_id: sectionId,
          chunk_index: chunk.chunk_index,
          token_count_est: chunk.token_count_est,
          content: chunk.content,
        };
      }),
    },
    baseline,
  );
  if (report.mismatches.length > 0) {
    fail(`Standing Orders plan does not match the replacement check: ${report.mismatches[0]?.message ?? "mismatch"}`);
  }
  return { document, sections, chunks };
}

export async function bootstrapLocalStandingOrders(input: {
  databaseUrl: string;
  dryRun: boolean;
  client: Queryable;
  pack: LocalPack;
  packSha256: string;
  provenance: Provenance;
}): Promise<BootstrapResult> {
  assertLoopbackDatabaseUrl(input.databaseUrl);
  const plan = planLocalStandingOrders(input.pack, input.provenance, input.packSha256);
  const result = (status: BootstrapResult["status"]): BootstrapResult => ({
    status,
    documents: 1,
    sections: plan.sections.length,
    chunks: plan.chunks.length,
    embeddings: "skipped",
  });
  let opened = false;
  try {
    await input.client.query("BEGIN");
    opened = true;
    await input.client.query("SET LOCAL statement_timeout = '60s'");
    await input.client.query("SET LOCAL lock_timeout = '3s'");
    await input.client.query("LOCK TABLE public.documents, public.sections, public.chunks, public.builds IN SHARE ROW EXCLUSIVE MODE");
    const existing = await input.client.query(
      "SELECT id::text AS id FROM public.documents WHERE corpus = $1 LIMIT 1",
      ["standing_orders"],
    );
    if (existing.rows.length > 0) fail("Refusing to bootstrap: a standing-orders document already exists");
    const build = await input.client.query(
      "INSERT INTO public.builds (build_type, status, metadata) VALUES ($1, $2, $3::jsonb) RETURNING id::text AS id",
      [
        "bootstrap_local_standing_orders",
        "running",
        JSON.stringify({ candidateSha256: input.packSha256, edition: input.pack.edition }),
      ],
    );
    const buildId = requiredId(build.rows, "Build");
    const doc = plan.document;
    const inserted = await input.client.query(
      `INSERT INTO public.documents (
         slug, title, corpus, source_type, source_url, source_checksum, edition, published_date, language, metadata
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9::jsonb)
       RETURNING id::text AS id`,
      [
        doc.slug,
        doc.title,
        doc.corpus,
        doc.source_type,
        doc.source_url,
        doc.source_checksum,
        doc.edition,
        doc.language,
        JSON.stringify(doc.metadata),
      ],
    );
    const documentId = requiredId(inserted.rows, "Document");
    await input.client.query(
      `INSERT INTO public.sections (
         document_id, build_id, section_key, section_type, citation_label, ordinal, path,
         source_locator, source_url, source_anchor, heading, content, content_markdown, metadata
       )
       SELECT $1::uuid, $2::uuid, x.section_key, x.section_type, x.citation_label, x.ordinal, x.path,
              x.source_locator, x.source_url, x.source_anchor, x.heading, x.content, x.content_markdown, x.metadata
       FROM jsonb_to_recordset($3::jsonb) AS x(
         section_key text, section_type text, citation_label text, ordinal int, path text[],
         source_locator text, source_url text, source_anchor text, heading text, content text,
         content_markdown text, metadata jsonb
       )`,
      [documentId, buildId, JSON.stringify(plan.sections)],
    );
    await input.client.query(
      `INSERT INTO public.chunks (section_id, build_id, chunk_index, token_count_est, content, metadata)
       SELECT s.id, $2::uuid, x.chunk_index, x.token_count_est, x.content, $4::jsonb
       FROM jsonb_to_recordset($3::jsonb) AS x(section_key text, chunk_index int, token_count_est int, content text)
       JOIN public.sections s ON s.document_id = $1::uuid AND s.section_key = x.section_key`,
      [documentId, buildId, JSON.stringify(plan.chunks), JSON.stringify(CHUNK_METADATA)],
    );
    await input.client.query(
      "UPDATE public.builds SET status = $2, completed_at = now(), metadata = metadata || $3::jsonb WHERE id = $1::uuid",
      [buildId, "completed", JSON.stringify({ sections: plan.sections.length, chunks: plan.chunks.length })],
    );
    if (input.dryRun) {
      await input.client.query("ROLLBACK");
      opened = false;
      return result("rolled_back");
    }
    await input.client.query("COMMIT");
    opened = false;
    return result("committed");
  } catch (error) {
    if (opened) {
      opened = false;
      try {
        await input.client.query("ROLLBACK");
      } catch {
        // The original error is the one to surface. A second rollback failure stays closed.
      }
    }
    throw error;
  }
}

function stringField(source: Record<string, unknown>, key: string, label: string): string {
  const value = source[key];
  if (typeof value !== "string" || value.length === 0) fail(`${label} ${key} is missing`);
  return value;
}

function readProvenance(value: unknown): Provenance {
  if (!value || typeof value !== "object") fail("Provenance is not an object");
  const row = value as Record<string, unknown>;
  const document = row.document;
  if (!document || typeof document !== "object") fail("Provenance document is missing");
  const doc = document as Record<string, unknown>;
  return {
    candidateSha256: stringField(row, "candidateSha256", "Provenance"),
    wordSha256: stringField(row, "wordSha256", "Provenance"),
    sourceManifestSha256: stringField(row, "sourceManifestSha256", "Provenance"),
    document: {
      slug: stringField(doc, "slug", "Provenance document"),
      title: stringField(doc, "title", "Provenance document"),
      corpus: stringField(doc, "corpus", "Provenance document"),
      sourceType: stringField(doc, "sourceType", "Provenance document"),
      sourceUrl: stringField(doc, "sourceUrl", "Provenance document"),
      edition: stringField(doc, "edition", "Provenance document"),
      language: stringField(doc, "language", "Provenance document"),
      metadata: {},
    },
  };
}

function readPack(value: unknown): LocalPack {
  if (!value || typeof value !== "object") fail("Standing Orders fixture is not an object");
  const row = value as Record<string, unknown>;
  if (typeof row.edition !== "string" || typeof row.officialEffectiveDate !== "string" || !Array.isArray(row.sections)) {
    fail("Standing Orders fixture is missing edition, date, or sections");
  }
  return row as LocalPack;
}

function parseArgs(argv: readonly string[]): { dryRun: boolean } {
  if (argv.length > 1 || (argv.length === 1 && argv[0] !== "--dry-run")) fail("Expected only an optional --dry-run");
  return { dryRun: argv.length === 1 };
}

function publicError(error: unknown): string {
  if (error instanceof Error && !("code" in error)) return error.message;
  const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
  return code && /^[A-Z0-9]{5}$/.test(code) ? `Database error ${code}` : "Database error";
}

async function main(): Promise<void> {
  const { dryRun } = parseArgs(process.argv.slice(2));
  const databaseUrl = process.env.DATABASE_URL ?? "";
  // URL and libpq checks run before pg is imported or a client connects.
  const clientOptions = localClientOptions(databaseUrl);
  const packBytes = readFileSync(new URL("../tests/fixtures/so-pack.json", import.meta.url));
  const packSha256 = createHash("sha256").update(packBytes).digest("hex");
  const provenance = readProvenance(JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026.provenance.json", import.meta.url), "utf8")));
  assertCommittedFixtureChecksum(packSha256, provenance.candidateSha256);
  const pack = readPack(JSON.parse(packBytes.toString("utf8")));
  const { Client } = await import("pg");
  const client = new Client(clientOptions);
  await client.connect();
  try {
    const result = await bootstrapLocalStandingOrders({ databaseUrl, dryRun, client, pack, packSha256, provenance });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await client.end();
  }
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error: unknown) => {
    process.stderr.write(`${publicError(error)}\n`);
    process.exitCode = 1;
  });
}
