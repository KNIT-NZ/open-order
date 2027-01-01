import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import {
  countsMatchExpected,
  EXPECTED_SNAPSHOT,
  type CorpusCounts,
} from "@/lib/corpus/expected-snapshot";
import { openRecordedReads, recordReads, type RecordedQuery, type RecordedReads } from "@/lib/corpus/recorded-reads";
import type { PackSection } from "@/lib/corpus/speakers-rulings-pack";
import { decisionPipelineEnabled } from "@/lib/v13/switch";

const SCHEMA_FILES = [
  "001_extensions.sql",
  "002_core_tables.sql",
  "003_text_search.sql",
  "004_search_tsv_converge.sql",
] as const;

export const CORPUS_SNAPSHOT_PATH = resolve(process.cwd(), "data/corpus-snapshot/corpus.pglite.gz");
/** Written by the decision pipeline's build check, beside the snapshot it was read from. */
export const RECORDED_READS_PATH = resolve(process.cwd(), "data/corpus-snapshot/recorded-reads.json");

export type CorpusDocument = {
  slug: string;
  title: string;
  corpus: string;
  sourceType: string;
  sourceUrl: string | null;
  sourceChecksum: string | null;
  edition: string;
  publishedDate: string | null;
  language: string;
  metadata: Record<string, unknown>;
};

type SnapshotGlobal = typeof globalThis & {
  __openOrderCorpusSnapshot?: PGlite;
  __openOrderCorpusSnapshotOpening?: Promise<PGlite>;
  __openOrderRecordedReads?: Promise<RecordedReads | null>;
};

async function postgres17Database(): Promise<PGlite> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.waitReady;
  return db;
}

export async function assertPostgres17(db: PGlite): Promise<void> {
  const result = await db.query<{ major: string }>(
    "select split_part(current_setting('server_version'), '.', 1) as major",
  );
  if (result.rows[0]?.major !== "17") {
    throw new Error("The in-process Postgres must be major version 17.");
  }
}

/** Fresh in-process database with the corpus schema. Admission SQL is not applied. */
export async function createCorpusDatabase(): Promise<PGlite> {
  const db = await postgres17Database();
  await assertPostgres17(db);
  for (const file of SCHEMA_FILES) {
    await db.exec(readFileSync(resolve(process.cwd(), "infra/sql", file), "utf8"));
  }
  return db;
}

export async function readCorpusCounts(db: PGlite): Promise<CorpusCounts> {
  const result = await db.query<CorpusCounts>(`
    select
      (select count(*)::int from public.documents) as documents,
      (select count(*)::int from public.sections) as sections,
      (select count(*)::int from public.chunks) as chunks,
      (select count(*)::int from public.sections s
        join public.documents d on d.id = s.document_id
        where d.corpus = 'standing_orders') as "standingOrdersSections",
      (select count(*)::int from public.chunks c
        join public.sections s on s.id = c.section_id
        join public.documents d on d.id = s.document_id
        where d.corpus = 'standing_orders') as "standingOrdersChunks",
      (select count(*)::int from public.sections s
        join public.documents d on d.id = s.document_id
        where d.corpus = 'speakers_rulings') as "speakersRulingsSections",
      (select count(*)::int from public.chunks c
        join public.sections s on s.id = c.section_id
        join public.documents d on d.id = s.document_id
        where d.corpus = 'speakers_rulings') as "speakersRulingsChunks"
  `);
  const row = result.rows[0];
  if (!row) throw new Error("Corpus snapshot counts could not be read.");
  return row;
}

export async function insertCorpus(
  db: PGlite,
  document: CorpusDocument,
  sections: readonly PackSection[],
  chunkMetadata: Record<string, unknown>,
): Promise<void> {
  const inserted = await db.query<{ id: string }>(
    `insert into public.documents (
       slug, title, corpus, source_type, source_url, source_checksum, edition, published_date, language, metadata
     ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
     returning id`,
    [
      document.slug,
      document.title,
      document.corpus,
      document.sourceType,
      document.sourceUrl,
      document.sourceChecksum,
      document.edition,
      document.publishedDate,
      document.language,
      JSON.stringify(document.metadata),
    ],
  );
  const documentId = inserted.rows[0]?.id;
  if (!documentId) throw new Error("Corpus document was not inserted.");
  const sectionRows = sections.map((section) => ({
    section_key: section.section_key,
    section_type: section.section_type,
    citation_label: section.citation_label,
    ordinal: section.ordinal,
    path: section.path,
    source_locator: section.source_locator ?? null,
    source_url: section.source_url ?? null,
    source_anchor: section.source_anchor ?? null,
    heading: section.heading ?? null,
    content: section.content,
    content_markdown: section.content_markdown ?? section.content,
    metadata: section.metadata ?? {},
  }));
  const chunkRows = sections.flatMap((section) => {
    if (!Array.isArray(section.draftChunks) || section.draftChunks.length === 0) {
      throw new Error(`Section ${section.section_key} has no chunks.`);
    }
    return section.draftChunks.map((chunk) => ({
      section_key: section.section_key,
      chunk_index: chunk.chunkIndex,
      token_count_est: chunk.tokenCountEst,
      content: chunk.content,
    }));
  });
  await db.query(
    `insert into public.sections (
       document_id, section_key, section_type, citation_label, ordinal, path,
       source_locator, source_url, source_anchor, heading, content, content_markdown, metadata
     )
     select $1::uuid, x.section_key, x.section_type, x.citation_label, x.ordinal, x.path,
            x.source_locator, x.source_url, x.source_anchor, x.heading, x.content, x.content_markdown, x.metadata
     from jsonb_to_recordset($2::jsonb) as x(
       section_key text, section_type text, citation_label text, ordinal int, path text[],
       source_locator text, source_url text, source_anchor text, heading text, content text,
       content_markdown text, metadata jsonb
     )`,
    [documentId, JSON.stringify(sectionRows)],
  );
  await db.query(
    `insert into public.chunks (section_id, chunk_index, token_count_est, content, metadata)
     select s.id, x.chunk_index, x.token_count_est, x.content, $3::jsonb
     from jsonb_to_recordset($2::jsonb) as x(section_key text, chunk_index int, token_count_est int, content text)
     join public.sections s on s.document_id = $1::uuid and s.section_key = x.section_key`,
    [documentId, JSON.stringify(chunkRows), JSON.stringify(chunkMetadata)],
  );
}

/** The pack pin lives on this builds row, not on the speakers-rulings document. */
export const SPEAKERS_RULINGS_PIN_BUILD = "speakers_rulings_pack_pin";

export async function recordSpeakersRulingsPackPin(db: PGlite, pin: string): Promise<void> {
  const normalized = pin.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalized)) {
    throw new Error("Speakers' rulings pack pin is not a sha256.");
  }
  await db.query(
    `insert into public.builds (build_type, status, completed_at, metadata)
     values ($1, 'completed', now(), $2::jsonb)`,
    [SPEAKERS_RULINGS_PIN_BUILD, JSON.stringify({ speakersRulingsPackSha256: normalized })],
  );
}

/** Document rows match the local twin: priorEdition is JSON null, and the rulings checksum is null. */
export async function assertBundledCorpusDocuments(
  db: PGlite,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const standingOrders = await db.query<{ source_checksum: string | null; prior_edition_is_null: boolean | null }>(
    `select source_checksum,
            (jsonb_exists(metadata, 'priorEdition')
              and jsonb_typeof(metadata->'priorEdition') = 'null') as prior_edition_is_null
     from public.documents where corpus = 'standing_orders'`,
  );
  if (standingOrders.rows.length !== 1
    || standingOrders.rows[0]?.source_checksum !== EXPECTED_SNAPSHOT.standingOrders.packSha256
    || standingOrders.rows[0]?.prior_edition_is_null !== true) {
    throw new Error("Bundled corpus snapshot does not match the Standing Orders pack.");
  }
  const rulings = await db.query<{ source_checksum: string | null }>(
    "select source_checksum from public.documents where corpus = 'speakers_rulings'",
  );
  if (rulings.rows.length !== 1 || rulings.rows[0]?.source_checksum !== null) {
    throw new Error("Bundled corpus snapshot stores a Speakers' rulings checksum.");
  }
  const pin = env.OPEN_ORDER_SR_PACK_SHA256?.trim().toLowerCase() ?? "";
  if (!pin) return;
  const stored = await db.query<{ pin: string | null }>(
    `select metadata->>'speakersRulingsPackSha256' as pin
     from public.builds
     where build_type = $1`,
    [SPEAKERS_RULINGS_PIN_BUILD],
  );
  if (stored.rows.length !== 1 || stored.rows[0]?.pin !== pin) {
    throw new Error("Bundled corpus snapshot does not match the Speakers' rulings pack pin.");
  }
}

export async function dumpCorpusSnapshot(db: PGlite): Promise<Buffer> {
  const dump = await db.dumpDataDir("gzip");
  return Buffer.from(await dump.arrayBuffer());
}

async function openSnapshotBytes(bytes: Uint8Array): Promise<PGlite> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
  const db = new PGlite({ loadDataDir: new Blob([bytes as BlobPart]), extensions: { pgcrypto } });
  await db.waitReady;
  await assertPostgres17(db);
  return db;
}

async function assertLiveSnapshot(db: PGlite): Promise<void> {
  const counts = await readCorpusCounts(db);
  if (!countsMatchExpected(counts)) {
    throw new Error("Bundled corpus snapshot counts do not match the expected snapshot.");
  }
  await assertBundledCorpusDocuments(db);
}

/**
 * One database per process. Callers that arrive while it is opening share that opening, checks included.
 * A failed opening is not kept, so a later call tries again.
 */
function openLiveSnapshot(): Promise<PGlite> {
  const holder = globalThis as SnapshotGlobal;
  if (holder.__openOrderCorpusSnapshot) return Promise.resolve(holder.__openOrderCorpusSnapshot);
  holder.__openOrderCorpusSnapshotOpening ??= openCheckedSnapshot().finally(() => {
    holder.__openOrderCorpusSnapshotOpening = undefined;
  });
  return holder.__openOrderCorpusSnapshotOpening;
}

async function openCheckedSnapshot(): Promise<PGlite> {
  const holder = globalThis as SnapshotGlobal;
  let bytes: Buffer;
  try {
    bytes = readFileSync(CORPUS_SNAPSHOT_PATH);
  } catch {
    throw new Error("Bundled corpus snapshot is not in this deployment.");
  }
  const db = await openSnapshotBytes(bytes);
  try {
    await assertLiveSnapshot(db);
  } catch (error) {
    await db.close();
    throw error;
  }
  holder.__openOrderCorpusSnapshot = db;
  return db;
}

const asDatabase = (query: RecordedQuery): PGlite => ({ query }) as unknown as PGlite;

export function removeRecordedReads(): void {
  rmSync(RECORDED_READS_PATH, { force: true });
}

/**
 * Build time. Reads 'queries' from the checked snapshot, with every query the snapshot checks make, and
 * writes their rows beside it.
 */
export async function writeRecordedReads(queries: readonly string[]): Promise<void> {
  removeRecordedReads();
  const bytes = readFileSync(CORPUS_SNAPSHOT_PATH);
  const db = await openLiveSnapshot();
  const recorder = recordReads((sql, params) => db.query<Record<string, unknown>>(sql, params));
  const recording = asDatabase(recorder.query);
  await assertPostgres17(recording);
  await assertLiveSnapshot(recording);
  for (const sql of queries) await recorder.query(sql);
  writeFileSync(RECORDED_READS_PATH, await recorder.seal(bytes), { mode: 0o600 });
}

/**
 * The recorded reads once they pass the same checks as the snapshot. Null when there are none, they were
 * made for another snapshot, or a check fails: the snapshot itself then answers, or refuses.
 */
async function loadRecordedReads(): Promise<RecordedReads | null> {
  try {
    const text = readFileSync(RECORDED_READS_PATH, "utf8");
    const reads = openRecordedReads(text, readFileSync(CORPUS_SNAPSHOT_PATH));
    if (!reads) return null;
    const db = asDatabase(reads.query);
    await assertPostgres17(db);
    await assertLiveSnapshot(db);
    return reads;
  } catch {
    return null;
  }
}

export function resetRecordedReadsForTest(): void {
  (globalThis as SnapshotGlobal).__openOrderRecordedReads = undefined;
}

let snapshotOverride: PGlite | null = null;
let queryOverride: (<T extends Record<string, unknown>>(
  sql: string,
  params?: unknown[],
) => Promise<{ rows: T[] }>) | null = null;

export function setSnapshotDatabaseForTest(db: PGlite | null): void {
  snapshotOverride = db;
}

export function setSnapshotQueryForTest(query: typeof queryOverride): void {
  queryOverride = query;
}

export async function queryBundledCorpus<T extends Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<{ rows: T[] }> {
  if (queryOverride) return queryOverride<T>(sql, params);
  if (!snapshotOverride && params.length === 0 && decisionPipelineEnabled()) {
    const holder = globalThis as SnapshotGlobal;
    const reads = await (holder.__openOrderRecordedReads ??= loadRecordedReads());
    if (reads?.has(sql)) return { rows: (await reads.query(sql)).rows as T[] };
  }
  const db = snapshotOverride ?? await openLiveSnapshot();
  const result = await db.query<T>(sql, params);
  return { rows: result.rows };
}
