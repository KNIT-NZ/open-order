// Starting state for the 2026-to-2026 Standing Orders reload.
// The live corpus must be the old pack pinned at c4d61f441d18543de2f49a2b50997228608db12e.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const hash = (value) => createHash("sha256").update(value).digest("hex");

export const OLD_PACK_GIT = "c4d61f441d18543de2f49a2b50997228608db12e";
export const OLD_PACK_SHA256 = "34771e4a6102b996fc0a9cfc5d3663e06d32cd62395af7d00702a42e0b6eb100";
export const OLD_PACK_SECTIONS_SHA256 = "7598a79f001d931fffbc7e0ca02977eda32ab4c576c66f45f3d6a0509723edb3";
export const PRIOR_EDITION_LABEL = `2026 (${OLD_PACK_SHA256})`;

const assert = (condition, message) => { if (!condition) throw new Error(message); };

export function loadOldPackBaseline(raw = readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url))) {
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  assert(hash(bytes) === OLD_PACK_SECTIONS_SHA256, "Old pack section baseline checksum mismatch");
  const baseline = JSON.parse(bytes.toString("utf8"));
  assert(baseline.packGit === OLD_PACK_GIT && baseline.packSha256 === OLD_PACK_SHA256, "Old pack pin mismatch");
  assert(baseline.slug === "standing-orders-2026" && baseline.edition === "2026", "Old pack identity mismatch");
  assert(baseline.sectionCount === 561 && baseline.chunkCount === 620 && baseline.sections.length === 561, "Old pack count mismatch");
  return baseline;
}

/** Abort unless the live Standing Orders rows are the pinned old 2026 pack. */
export function assertStartingCorpus(live, baseline) {
  const document = live.documents.length === 1 ? live.documents[0] : null;
  const identity = document
    && document.slug === "standing-orders-2026"
    && document.edition === "2026"
    && document.source_checksum === OLD_PACK_SHA256
    && live.sections.length === baseline.sectionCount
    && live.chunks.length === baseline.chunkCount;
  assert(identity, "Unexpected Standing Orders starting state");
  const byKey = new Map();
  for (const section of live.sections) {
    assert(!byKey.has(section.section_key), `Duplicate live section ${section.section_key}`);
    byKey.set(section.section_key, section);
  }
  for (const expected of baseline.sections) {
    const actual = byKey.get(expected.section_key);
    assert(actual, `Missing live section ${expected.section_key}`);
    assert(actual.heading === expected.heading, `Section heading mismatch ${expected.section_key}`);
    assert(JSON.stringify(actual.path) === JSON.stringify(expected.path), `Section path mismatch ${expected.section_key}`);
    assert(actual.content === expected.content, `Section text mismatch ${expected.section_key}`);
  }
  assert(byKey.size === baseline.sections.length, "Unexpected extra live section");
}
