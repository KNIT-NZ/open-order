// Starting state for the 2026-to-2026 Standing Orders reload.
// The live corpus must be the old pack pinned at c4d61f441d18543de2f49a2b50997228608db12e.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const assert = (condition, message) => { if (!condition) throw new Error(message); };

export const OLD_PACK_GIT = "c4d61f441d18543de2f49a2b50997228608db12e";
export const OLD_PACK_SHA256 = "34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100";
export const FIXED_PACK_SHA256 = "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80";
export const OLD_PACK_SECTIONS_SHA256 = "8cd9a5623e4f9ad5cd03373fbfcfba964398873cbfa4a6c61230ac670190df2e";
export const PRIOR_EDITION_LABEL = `2026 (${OLD_PACK_SHA256})`;
export const FIXED_PRIOR_EDITION_LABEL = `2026 (${FIXED_PACK_SHA256})`;
export const REHEARSE_RECEIPT_NAME = "rehearse-receipt.json";

export function baselineFromPack(pack, packSha256, packGit = null) {
  const sections = [];
  const chunks = [];
  for (const section of pack.sections) {
    sections.push({
      section_key: section.section_key,
      heading: section.heading,
      path: section.path,
      content: section.content,
    });
    for (const chunk of section.draftChunks) {
      chunks.push({
        section_key: section.section_key,
        chunk_index: chunk.chunkIndex,
        content: chunk.content,
      });
    }
  }
  return {
    packGit,
    packSha256,
    slug: "standing-orders-2026",
    edition: pack.edition,
    sectionCount: sections.length,
    chunkCount: chunks.length,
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
  return baseline;
}

/** Abort unless every live section and chunk matches this pack baseline. */
export function assertStartingCorpus(live, baseline) {
  const document = live.documents.length === 1 ? live.documents[0] : null;
  const identity = document
    && document.slug === baseline.slug
    && document.edition === baseline.edition
    && document.source_checksum === baseline.packSha256
    && live.sections.length === baseline.sectionCount
    && live.chunks.length === baseline.chunkCount;
  assert(identity, "Unexpected Standing Orders starting state");
  const byKey = new Map();
  const keyById = new Map();
  for (const section of live.sections) {
    assert(!byKey.has(section.section_key), `Duplicate live section ${section.section_key}`);
    assert(section.id, `Live section missing id ${section.section_key}`);
    byKey.set(section.section_key, section);
    keyById.set(section.id, section.section_key);
  }
  for (const expected of baseline.sections) {
    const actual = byKey.get(expected.section_key);
    assert(actual, `Missing live section ${expected.section_key}`);
    assert(actual.heading === expected.heading, `Section heading mismatch ${expected.section_key}`);
    assert(JSON.stringify(actual.path) === JSON.stringify(expected.path), `Section path mismatch ${expected.section_key}`);
    assert(actual.content === expected.content, `Section text mismatch ${expected.section_key}`);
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
  }
  assert(liveChunks.size === baseline.chunks.length, "Unexpected extra chunk");
}

/** --cutover refuses until this candidate has a rolled-back rehearsal backup. */
export function assertRehearseInterlock({ candidateSha256, receipt, backup, backupSha256, allowUnrehearsed = false }) {
  if (allowUnrehearsed) return;
  assert(receipt?.status === "REHEARSAL_ROLLED_BACK", "Cutover requires a rolled-back rehearsal");
  assert(receipt.candidateSha256 === candidateSha256, "Rehearsal candidate does not match this cutover");
  assert(receipt.backupSha256 === backupSha256, "Rehearsal backup checksum mismatch");
  assert(backup?.format === "open-order-corpus-backup-v1" && backup.candidateSha256 === candidateSha256, "Rehearsal backup is not this candidate");
}
