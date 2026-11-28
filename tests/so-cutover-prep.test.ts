import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { describeStandingOrders } from "../lib/sources-edition-label";
import {
  assertRehearseInterlock,
  assertStartingCorpus,
  baselineFromPack,
  loadOldPackBaseline,
  OLD_PACK_GIT,
  OLD_PACK_SECTIONS_SHA256,
  OLD_PACK_SHA256,
  serialiseBaseline,
} from "../scripts/so-cutover-start-state.mjs";

const baseline = loadOldPackBaseline();
const baselinePath = new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url);

function liveFromBaseline(source = baseline) {
  const sections = source.sections.map((section, index) => ({ ...section, path: [...section.path], id: `sec-${index}` }));
  const idByKey = new Map(sections.map((section) => [section.section_key, section.id]));
  return {
    documents: [{ slug: source.slug, edition: source.edition, source_checksum: source.packSha256 }],
    sections,
    chunks: source.chunks.map((chunk) => ({
      section_id: idByKey.get(chunk.section_key),
      chunk_index: chunk.chunk_index,
      content: chunk.content,
    })),
  };
}

test("the old 2026 pack file is pinned and is the accepted starting state", () => {
  const bytes = readFileSync(baselinePath);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), OLD_PACK_SECTIONS_SHA256);
  const shown = spawnSync("git", ["show", `${OLD_PACK_GIT}:tests/fixtures/so-pack.json`], { maxBuffer: 32 * 1024 * 1024 });
  assert.equal(shown.status, 0);
  assert.equal(createHash("sha256").update(shown.stdout).digest("hex"), OLD_PACK_SHA256);
  const rebuilt = serialiseBaseline(baselineFromPack(JSON.parse(shown.stdout.toString("utf8")), OLD_PACK_SHA256, OLD_PACK_GIT));
  assert.equal(createHash("sha256").update(rebuilt).digest("hex"), OLD_PACK_SECTIONS_SHA256);
  assert.doesNotThrow(() => assertStartingCorpus(liveFromBaseline(), baseline));
});

test("a 2023 corpus, a wrong checksum, and a wrong count are refused", () => {
  const year2023 = {
    documents: [{ slug: "standing-orders-2023", edition: "2023", source_checksum: "not-the-2026-pack" }],
    sections: Array.from({ length: 428 }, (_, index) => ({ id: `s-${index}`, section_key: `so-${index}`, heading: "", path: [], content: "" })),
    chunks: Array.from({ length: 458 }, () => ({})),
  };
  assert.throws(() => assertStartingCorpus(year2023, baseline), /Unexpected Standing Orders starting state/);
  const wrongChecksum = liveFromBaseline();
  wrongChecksum.documents[0].source_checksum = "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80";
  assert.throws(() => assertStartingCorpus(wrongChecksum, baseline), /Unexpected Standing Orders starting state/);
  const wrongSections = liveFromBaseline();
  wrongSections.sections.pop();
  assert.throws(() => assertStartingCorpus(wrongSections, baseline), /Unexpected Standing Orders starting state/);
  const wrongChunks = liveFromBaseline();
  wrongChunks.chunks.pop();
  assert.throws(() => assertStartingCorpus(wrongChunks, baseline), /Unexpected Standing Orders starting state/);
});

test("one altered section or chunk aborts the starting-state check", () => {
  const alteredSection = liveFromBaseline();
  alteredSection.sections[0] = { ...alteredSection.sections[0], content: `${alteredSection.sections[0].content} ` };
  assert.throws(() => assertStartingCorpus(alteredSection, baseline), /Section text mismatch/);
  const alteredChunk = liveFromBaseline();
  alteredChunk.chunks[0] = { ...alteredChunk.chunks[0], content: `${alteredChunk.chunks[0].content} ` };
  assert.equal(alteredChunk.chunks.length, 620);
  assert.throws(() => assertStartingCorpus(alteredChunk, baseline), /Chunk text mismatch/);
});

test("cutover requires a rolled-back rehearsal of the same candidate", () => {
  const candidateSha256 = "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80";
  const receipt = { status: "REHEARSAL_ROLLED_BACK", candidateSha256, backupSha256: "abc" };
  const backup = { format: "open-order-corpus-backup-v1", candidateSha256 };
  assert.doesNotThrow(() => assertRehearseInterlock({ candidateSha256, receipt, backup, backupSha256: "abc" }));
  assert.throws(() => assertRehearseInterlock({ candidateSha256: OLD_PACK_SHA256, receipt, backup, backupSha256: "abc" }), /does not match/);
  assert.throws(() => assertRehearseInterlock({ candidateSha256, receipt: null, backup: null, backupSha256: null }), /rolled-back rehearsal/);
  assert.doesNotThrow(() => assertRehearseInterlock({ candidateSha256, receipt: null, backup: null, backupSha256: null, allowUnrehearsed: true }));
});

test("the Sources page calls only the fixed pack reconciled", () => {
  const oldPack = describeStandingOrders("2026", OLD_PACK_SHA256);
  const fixedPack = describeStandingOrders("2026", "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80");
  assert.deepEqual(oldPack, { label: "2026 (source checksum recorded)", reconciled: false });
  assert.deepEqual(fixedPack, { label: "2026 (reconciled source checksum recorded)", reconciled: true });
  assert.deepEqual(describeStandingOrders("2026", "0000000000000000000000000000000000000000000000000000000000000000"), {
    label: "2026 (database edition label)",
    reconciled: false,
  });
  assert.deepEqual(describeStandingOrders("2023", OLD_PACK_SHA256), { label: "2023 (superseded)", reconciled: false });
});
