// Starting state for the 2026-to-2026 Standing Orders reload.
// The live corpus must be the old pack pinned at c4d61f441d18543de2f49a2b50997228608db12e.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const assert = (condition, message) => { if (!condition) throw new Error(message); };

export const OLD_PACK_GIT = "c4d61f441d18543de2f49a2b50997228608db12e";
export const OLD_PACK_SHA256 = "34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100";
export const FIXED_PACK_SHA256 = "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80";
export const OLD_PACK_SECTIONS_SHA256 = "de5d3bc85b9b042e2b57de3e8e31feef585c5d33aa67b6395b4caf9b92350155";
export const PRIOR_EDITION_LABEL = `2026 (${OLD_PACK_SHA256})`;
export const FIXED_PRIOR_EDITION_LABEL = `2026 (${FIXED_PACK_SHA256})`;
export const REHEARSE_RECEIPT_NAME = "rehearse-receipt.json";

// Columns the database or the import transaction creates, which the pack does not define.
// documents.published_date is set to null by the loader and is compared.
// documents.language and documents.corpus are left from the previous row; c4d61f4's loader does not set them.
// sections.parent_section_id is compared: the pack names no parent, so the live value must be null.
// The uuid itself is not a pack value. section.document_id must equal the single document id.
// chunks.metadata is written by the importer, not by draftChunks, so it is not compared.
export const EXCLUDED_DB_COLUMNS = {
  documents: ["id", "created_at", "updated_at", "language", "corpus"],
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

/** The document row c4d61f4's replace script writes. priorEdition is '2023' there, or this script's fixed-pack label after a rollback. */
export function loaderDocument(provenance, officialEffectiveDate, priorEdition = "2023") {
  if (typeof officialEffectiveDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(officialEffectiveDate)) throw new Error("effectiveDate shape invalid");
  const source = provenance.document;
  return {
    slug: source.slug,
    title: source.title,
    source_type: source.sourceType,
    source_url: source.sourceUrl,
    edition: provenance.edition,
    published_date: null,
    source_checksum: provenance.candidateSha256,
    metadata: {
      effectiveDate: officialEffectiveDate,
      wordSha256: provenance.wordSha256,
      sourceManifestSha256: provenance.sourceManifestSha256,
      priorEdition,
      candidateSha256: provenance.candidateSha256,
    },
  };
}

/** Apply that loader to the previous document. Language and corpus stay as they were. */
export function applyHistoricalLoader(previous, provenance, pack, priorEdition = "2023") {
  return { ...previous, ...loaderDocument(provenance, pack.officialEffectiveDate, priorEdition) };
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
const DOCUMENT_FIELDS = ["slug", "title", "source_type", "source_url", "edition", "published_date", "metadata"];
const SAMPLE_LIMIT = 8;

function acceptedDocuments(baseline) {
  if (!baseline.document) return [];
  if (baseline.packSha256 !== OLD_PACK_SHA256) return [baseline.document];
  return [
    baseline.document,
    { ...baseline.document, metadata: { ...baseline.document.metadata, priorEdition: FIXED_PRIOR_EDITION_LABEL } },
  ];
}

/** Every mismatch. --check prints this instead of stopping at the first field. */
export function compareCorpus(live, baseline) {
  const mismatches = [];
  const sampleKeys = [];
  const note = (message, key) => {
    mismatches.push({ message, key: key ?? null });
    if (key && sampleKeys.length < SAMPLE_LIMIT && !sampleKeys.includes(key)) sampleKeys.push(key);
  };
  const documents = live.documents ?? [];
  const sections = live.sections ?? [];
  const chunks = live.chunks ?? [];
  const counts = {
    documents: { expected: 1, actual: documents.length },
    sections: { expected: baseline.sectionCount, actual: sections.length },
    chunks: { expected: baseline.chunkCount, actual: chunks.length },
  };
  const document = documents.length === 1 ? documents[0] : null;
  if (!document || document.slug !== baseline.slug || document.edition !== baseline.edition || document.source_checksum !== baseline.packSha256 || sections.length !== baseline.sectionCount || chunks.length !== baseline.chunkCount) {
    note("Unexpected Standing Orders starting state");
  }
  const accepted = acceptedDocuments(baseline);
  if (document && accepted.length) {
    if (!document.id) note("Live document missing id");
    for (const field of DOCUMENT_FIELDS) {
      if (!accepted.some((expected) => sameValue(document[field] ?? null, expected[field] ?? null))) {
        note(`Document field mismatch ${field}`);
        if (field === "metadata") mismatches[mismatches.length - 1].actual = document.metadata ?? null;
      }
    }
  }
  const byKey = new Map();
  const keyById = new Map();
  for (const section of sections) {
    if (byKey.has(section.section_key)) note(`Duplicate live section ${section.section_key}`, section.section_key);
    else byKey.set(section.section_key, section);
    if (!section.id) note(`Live section missing id ${section.section_key}`, section.section_key);
    else keyById.set(section.id, section.section_key);
    if (document?.id && section.document_id !== document.id) note(`Section document link mismatch ${section.section_key}`, section.section_key);
  }
  for (const expected of baseline.sections) {
    const actual = byKey.get(expected.section_key);
    if (!actual) { note(`Missing live section ${expected.section_key}`, expected.section_key); continue; }
    if ((actual.parent_section_id ?? null) !== (expected.parent_section_id ?? null)) note(`Section parent mismatch ${expected.section_key}`, expected.section_key);
    for (const field of SECTION_FIELDS) {
      if (!sameValue(actual[field], expected[field])) note(`Section field mismatch ${expected.section_key} ${field}`, expected.section_key);
    }
  }
  if (byKey.size !== baseline.sections.length) note("Unexpected extra live section");
  const liveChunks = new Map();
  for (const chunk of chunks) {
    const sectionKey = keyById.get(chunk.section_id);
    if (!sectionKey) { note(`Chunk section link missing ${chunk.section_id ?? ""}`, chunk.section_id ?? null); continue; }
    const id = `${sectionKey}:${chunk.chunk_index}`;
    if (liveChunks.has(id)) note(`Duplicate chunk ${id}`, id);
    else liveChunks.set(id, chunk);
  }
  for (const expected of baseline.chunks) {
    const id = `${expected.section_key}:${expected.chunk_index}`;
    const actual = liveChunks.get(id);
    if (!actual) { note(`Missing chunk ${id}`, id); continue; }
    if (actual.content !== expected.content) note(`Chunk text mismatch ${id}`, id);
    if (actual.token_count_est !== expected.token_count_est) note(`Chunk token count mismatch ${id}`, id);
  }
  if (liveChunks.size !== baseline.chunks.length) note("Unexpected extra chunk");
  return { mismatches, sampleKeys, counts };
}

/** Abort unless every pack-defined column matches this baseline. */
export function assertStartingCorpus(live, baseline) {
  const report = compareCorpus(live, baseline);
  if (report.mismatches.length) throw new Error(report.mismatches[0].message);
}

/** --cutover refuses until this candidate has a rolled-back rehearsal backup. */
export const UNREHEARSED_WARNING = "WARNING: --allow-unrehearsed skips the rolled-back rehearsal requirement for this cutover";
export const REHEARSAL_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function databaseFingerprint(row) {
  const systemIdentifier = row?.system_identifier;
  const database = row?.database;
  const host = row?.host;
  const port = row?.port;
  const missing = [systemIdentifier, database, host, port].some((part) => part === undefined || part === null || part === "" || part === "undefined");
  if (missing) throw new Error("Database fingerprint is incomplete");
  return {
    systemIdentifier: String(systemIdentifier),
    database: String(database),
    hostSha256: hash(String(host)),
    port: String(port),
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

const LOOPBACK_NAMES = new Set(["localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback"]);

function expandIpv6(host) {
  const lower = host.toLowerCase();
  const halves = lower.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if ([...left, ...right].some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  const full = halves.length === 1 ? left : [...left, ...Array(missing).fill("0"), ...right];
  if (full.length !== 8) return null;
  return full.map((part) => part.padStart(4, "0")).join(":");
}

function parseIpv4Part(part) {
  if (/^0x[0-9a-f]+$/i.test(part)) {
    const value = Number.parseInt(part.slice(2), 16);
    return Number.isInteger(value) ? value : null;
  }
  if (part.length > 1 && /^0[0-7]+$/.test(part)) return Number.parseInt(part, 8);
  if (/^\d+$/.test(part)) return Number(part);
  return null;
}

/** inet_aton forms: 1, 2, 3, or 4 parts, each decimal, 0x hex, or leading-zero octal. */
function ipv4FromHost(host) {
  if (!/^[0-9a-fx.]+$/i.test(host)) return null;
  const parts = host.split(".");
  if (parts.length < 1 || parts.length > 4 || parts.some((part) => part.length === 0)) return null;
  const values = parts.map(parseIpv4Part);
  if (values.some((value) => value === null)) return null;
  const limits = parts.length === 1 ? [0xffffffff]
    : parts.length === 2 ? [0xff, 0xffffff]
    : parts.length === 3 ? [0xff, 0xff, 0xffff]
    : [0xff, 0xff, 0xff, 0xff];
  if (values.some((value, index) => value < 0 || value > limits[index])) return null;
  const weights = parts.length === 1 ? [1]
    : parts.length === 2 ? [2 ** 24, 1]
    : parts.length === 3 ? [2 ** 24, 2 ** 16, 1]
    : [2 ** 24, 2 ** 16, 256, 1];
  return values.reduce((sum, value, index) => (sum + value * weights[index]) >>> 0, 0);
}

function ipv4AddressUnusable(addr) {
  const high = (addr >>> 24) & 255;
  const next = (addr >>> 16) & 255;
  return high === 0 || high === 127 || (high === 169 && next === 254);
}

function dottedQuadOutOfRange(host) {
  const match = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!match) return false;
  return match.slice(1).some((part) => Number(part) > 255);
}

/** A cutover host must be a real remote address, not a loopback, unspecified, or link-local alias. */
export function isRemoteDatabaseHost(hostname) {
  const host = String(hostname ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host.includes("%") || LOOPBACK_NAMES.has(host) || host.endsWith(".localhost")) return false;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
  if (mapped) return isRemoteDatabaseHost(mapped[1]);
  if (dottedQuadOutOfRange(host)) return false;
  const parsed = ipv4FromHost(host);
  if (parsed !== null) return !ipv4AddressUnusable(parsed);
  if (host.includes(":")) {
    const full = expandIpv6(host);
    if (!full) return false;
    if (full === "0000:0000:0000:0000:0000:0000:0000:0000") return false;
    if (full === "0000:0000:0000:0000:0000:0000:0000:0001") return false;
    if (full.startsWith("fe80:")) return false;
    if (full.startsWith("0000:0000:0000:0000:0000:ffff:")) {
      const [hi, lo] = full.split(":").slice(6).map((part) => parseInt(part, 16));
      return isRemoteDatabaseHost(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
    }
    return true;
  }
  return true;
}

export function documentPriorEditionForCheck(candidateSha) {
  return candidateSha === OLD_PACK_SHA256 ? "2023" : PRIOR_EDITION_LABEL;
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
