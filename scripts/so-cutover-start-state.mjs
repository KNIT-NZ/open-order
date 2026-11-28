// Starting state for the 2026-to-2026 Standing Orders reload.
// The live corpus must be the old pack pinned at c4d61f441d18543de2f49a2b50997228608db12e.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const assert = (condition, message) => { if (!condition) throw new Error(message); };

export const OLD_PACK_GIT = "c4d61f441d18543de2f49a2b50997228608db12e";
export const OLD_PACK_SHA256 = "34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100";
export const FIXED_PACK_SHA256 = "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80";
export const OLD_PACK_SECTIONS_SHA256 = "b58383c89a475d849c5d5810a5519d6f9e641db5e3af63a86ede6a16e185a631";
export const PRIOR_EDITION_LABEL = `2026 (${OLD_PACK_SHA256})`;
export const FIXED_PRIOR_EDITION_LABEL = `2026 (${FIXED_PACK_SHA256})`;
export const REHEARSE_RECEIPT_NAME = "rehearse-receipt.json";

// Columns the database or the import transaction creates, which the pack does not define.
// documents.published_date is not a pack field; the replacement writes null and the guard ignores it.
// sections.parent_section_id is compared: the pack names no parent, so the live value must be null.
// The uuid itself is not a pack value. section.document_id must equal the single document id.
// chunks.metadata is written by the importer, not by draftChunks, so it is not compared.
export const EXCLUDED_DB_COLUMNS = {
  documents: ["id", "created_at", "updated_at", "published_date"],
  sections: ["id", "build_id", "created_at", "updated_at", "search_tsv"],
  chunks: ["id", "build_id", "created_at", "search_tsv", "metadata"],
};

const canonical = (value) => Array.isArray(value)
  ? value.map(canonical)
  : value !== null && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
    : value;

export function sameValue(actual, expected) {
  return JSON.stringify(canonical(actual ?? null)) === JSON.stringify(canonical(expected ?? null));
}

export function documentFromProvenance(document) {
  return {
    slug: document.slug,
    title: document.title,
    corpus: document.corpus,
    source_type: document.sourceType,
    source_url: document.sourceUrl,
    edition: document.edition,
    language: document.language,
    metadata: document.metadata,
  };
}

export function baselineFromPack(pack, packSha256, packGit = null, document = null) {
  const sections = [];
  const chunks = [];
  for (const section of pack.sections) {
    sections.push({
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
    });
    for (const chunk of section.draftChunks) {
      chunks.push({
        section_key: section.section_key,
        chunk_index: chunk.chunkIndex,
        token_count_est: chunk.tokenCountEst,
        content: chunk.content,
      });
    }
  }
  return {
    packGit,
    packSha256,
    slug: document?.slug ?? "standing-orders-2026",
    edition: pack.edition,
    sectionCount: sections.length,
    chunkCount: chunks.length,
    document,
    sections,
    chunks,
  };
}

export function serialiseBaseline(baseline) {
  return JSON.stringify(baseline);
}

export function loadOldPackBaseline(raw = readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url))) {
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  assert(hash(bytes) === OLD_PACK_SECTIONS_SHA256, "Old pack section baseline checksum mismatch");
  const baseline = JSON.parse(bytes.toString("utf8"));
  assert(baseline.packGit === OLD_PACK_GIT && baseline.packSha256 === OLD_PACK_SHA256, "Old pack pin mismatch");
  assert(baseline.slug === "standing-orders-2026" && baseline.edition === "2026", "Old pack identity mismatch");
  assert(baseline.sectionCount === 561 && baseline.sections.length === 561, "Old pack section count mismatch");
  assert(baseline.chunkCount === 620 && baseline.chunks.length === 620, "Old pack chunk count mismatch");
  assert(baseline.document?.title && baseline.document.metadata, "Old pack document fields missing");
  return baseline;
}

const SECTION_FIELDS = ["section_type", "citation_label", "ordinal", "path", "source_locator", "source_url", "source_anchor", "heading", "content", "content_markdown", "metadata"];
const DOCUMENT_FIELDS = ["slug", "title", "corpus", "source_type", "source_url", "edition", "language", "metadata"];

/** Abort unless every pack-defined column matches this baseline. */
export function assertStartingCorpus(live, baseline) {
  const document = live.documents.length === 1 ? live.documents[0] : null;
  const identity = document
    && document.slug === baseline.slug
    && document.edition === baseline.edition
    && document.source_checksum === baseline.packSha256
    && live.sections.length === baseline.sectionCount
    && live.chunks.length === baseline.chunkCount;
  assert(identity, "Unexpected Standing Orders starting state");
  if (baseline.document) {
    assert(document.id, "Live document missing id");
    for (const field of DOCUMENT_FIELDS) {
      assert(sameValue(document[field], baseline.document[field]), `Document field mismatch ${field}`);
    }
  }
  const byKey = new Map();
  const keyById = new Map();
  for (const section of live.sections) {
    assert(!byKey.has(section.section_key), `Duplicate live section ${section.section_key}`);
    assert(section.id, `Live section missing id ${section.section_key}`);
    if (document.id) assert(section.document_id === document.id, `Section document link mismatch ${section.section_key}`);
    byKey.set(section.section_key, section);
    keyById.set(section.id, section.section_key);
  }
  for (const expected of baseline.sections) {
    const actual = byKey.get(expected.section_key);
    assert(actual, `Missing live section ${expected.section_key}`);
    assert((actual.parent_section_id ?? null) === (expected.parent_section_id ?? null), `Section parent mismatch ${expected.section_key}`);
    for (const field of SECTION_FIELDS) {
      assert(sameValue(actual[field], expected[field]), `Section field mismatch ${expected.section_key} ${field}`);
    }
  }
  assert(byKey.size === baseline.sections.length, "Unexpected extra live section");
  const liveChunks = new Map();
  for (const chunk of live.chunks) {
    const sectionKey = keyById.get(chunk.section_id);
    assert(sectionKey, `Chunk section link missing ${chunk.section_id ?? ""}`);
    const id = `${sectionKey}:${chunk.chunk_index}`;
    assert(!liveChunks.has(id), `Duplicate chunk ${id}`);
    liveChunks.set(id, chunk);
  }
  for (const expected of baseline.chunks) {
    const id = `${expected.section_key}:${expected.chunk_index}`;
    const actual = liveChunks.get(id);
    assert(actual, `Missing chunk ${id}`);
    assert(actual.content === expected.content, `Chunk text mismatch ${id}`);
    assert(actual.token_count_est === expected.token_count_est, `Chunk token count mismatch ${id}`);
  }
  assert(liveChunks.size === baseline.chunks.length, "Unexpected extra chunk");
}

/** --cutover refuses until this candidate has a rolled-back rehearsal backup. */
export const UNREHEARSED_WARNING = "WARNING: --allow-unrehearsed skips the rolled-back rehearsal requirement for this cutover";
export const REHEARSAL_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function databaseFingerprint({ systemIdentifier, database, host }) {
  return {
    systemIdentifier: String(systemIdentifier),
    database: String(database),
    hostSha256: hash(String(host)),
  };
}

export function assertRehearseInterlock({ candidateSha256, receipt, backup, backupSha256, fingerprint, now = Date.now(), allowUnrehearsed = false }) {
  if (allowUnrehearsed) return;
  assert(receipt?.status === "REHEARSAL_ROLLED_BACK", "Cutover requires a rolled-back rehearsal");
  assert(receipt.candidateSha256 === candidateSha256, "Rehearsal candidate does not match this cutover");
  assert(receipt.backupSha256 === backupSha256, "Rehearsal backup checksum mismatch");
  assert(backup?.format === "open-order-corpus-backup-v1" && backup.candidateSha256 === candidateSha256, "Rehearsal backup is not this candidate");
  const rehearsedAt = Date.parse(receipt.rehearsedAt ?? "");
  assert(Number.isFinite(rehearsedAt) && now >= rehearsedAt && now - rehearsedAt <= REHEARSAL_MAX_AGE_MS, "Rehearsal receipt has expired");
  assert(fingerprint && sameValue(receipt.databaseFingerprint, fingerprint), "Rehearsal database does not match this connection");
}

export function parseCutoverArgs(argv) {
  const allowUnrehearsed = argv.includes("--allow-unrehearsed");
  const positional = argv.filter((arg) => arg !== "--allow-unrehearsed");
  const [mode, candidatePath, backupPath] = positional;
  assert(["--rehearse", "--cutover", "--check"].includes(mode), "Expected --rehearse, --cutover, or --check");
  if (allowUnrehearsed && mode !== "--cutover") throw new Error("--allow-unrehearsed is only valid with --cutover");
  if (mode === "--check") assert(positional.length === 2, "Expected --check and a candidate path");
  else assert(positional.length === 3, "Expected a candidate path and a backup path");
  return { mode, candidatePath, backupPath, allowUnrehearsed };
}
