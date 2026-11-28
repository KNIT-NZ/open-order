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
  databaseFingerprint,
  documentFromProvenance,
  loadOldPackBaseline,
  OLD_PACK_GIT,
  OLD_PACK_SECTIONS_SHA256,
  OLD_PACK_SHA256,
  parseCutoverArgs,
  serialiseBaseline,
  type LiveCorpus,
} from "../scripts/so-cutover-start-state.mjs";

const baseline = loadOldPackBaseline();
const baselinePath = new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url);

function liveFromBaseline(source = baseline): LiveCorpus {
  const sourceDocument = source.document;
  if (!sourceDocument) throw new Error("baseline document missing");
  const document = { ...sourceDocument, id: "doc-1", source_checksum: source.packSha256, slug: source.slug, edition: source.edition };
  const sections = source.sections.map((section, index) => ({
    ...section,
    path: [...section.path],
    id: `sec-${index}`,
    document_id: document.id,
    parent_section_id: null as string | null,
  }));
  const idByKey = new Map(sections.map((section) => [section.section_key, section.id]));
  return {
    documents: [document],
    sections,
    chunks: source.chunks.map((chunk) => ({
      section_id: idByKey.get(chunk.section_key),
      chunk_index: chunk.chunk_index,
      token_count_est: chunk.token_count_est,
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
  const provenance = spawnSync("git", ["show", `${OLD_PACK_GIT}:data/sources/standing-orders-2026.provenance.json`], { maxBuffer: 1024 * 1024 });
  assert.equal(provenance.status, 0);
  const rebuilt = serialiseBaseline(baselineFromPack(
    JSON.parse(shown.stdout.toString("utf8")),
    OLD_PACK_SHA256,
    OLD_PACK_GIT,
    documentFromProvenance(JSON.parse(provenance.stdout.toString("utf8")).document),
  ));
  assert.equal(createHash("sha256").update(rebuilt).digest("hex"), OLD_PACK_SECTIONS_SHA256);
  assert.doesNotThrow(() => assertStartingCorpus(liveFromBaseline(), baseline));
});

test("a 2023 corpus, a wrong checksum, and a wrong count are refused", () => {
  const year2023 = {
    documents: [{ slug: "standing-orders-2023", edition: "2023", source_checksum: "not-the-2026-pack", title: "", corpus: "", source_type: "", source_url: "", language: "", metadata: {} }],
    sections: Array.from({ length: 428 }, (_, index) => ({ id: `s-${index}`, section_key: `so-${index}`, heading: "", path: [], content: "" })),
    chunks: Array.from({ length: 458 }, () => ({})),
  } as unknown as LiveCorpus;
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
  assert.throws(() => assertStartingCorpus(alteredSection, baseline), /Section field mismatch so-1 content/);
  const alteredChunk = liveFromBaseline();
  alteredChunk.chunks[0] = { ...alteredChunk.chunks[0], content: `${alteredChunk.chunks[0].content} ` };
  assert.equal(alteredChunk.chunks.length, 620);
  assert.throws(() => assertStartingCorpus(alteredChunk, baseline), /Chunk text mismatch/);
  const alteredTokens = liveFromBaseline();
  alteredTokens.chunks[0] = { ...alteredTokens.chunks[0], token_count_est: 1 };
  assert.throws(() => assertStartingCorpus(alteredTokens, baseline), /Chunk token count mismatch/);
  const alteredTitle = liveFromBaseline();
  alteredTitle.documents[0] = { ...alteredTitle.documents[0], title: "Not the pack title" };
  assert.throws(() => assertStartingCorpus(alteredTitle, baseline), /Document field mismatch title/);
  const alteredParent = liveFromBaseline();
  alteredParent.sections[0] = { ...alteredParent.sections[0], parent_section_id: "sec-1" };
  assert.throws(() => assertStartingCorpus(alteredParent, baseline), /Section parent mismatch/);
});

test("cutover requires a fresh rehearsal receipt for this database", () => {
  const candidateSha256 = "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80";
  const fingerprint = databaseFingerprint({ systemIdentifier: "99", database: "open_order", host: "db.example" });
  const receipt = { status: "REHEARSAL_ROLLED_BACK", candidateSha256, backupSha256: "abc", rehearsedAt: new Date().toISOString(), databaseFingerprint: fingerprint };
  const backup = { format: "open-order-corpus-backup-v1", candidateSha256 };
  assert.doesNotThrow(() => assertRehearseInterlock({ candidateSha256, receipt, backup, backupSha256: "abc", fingerprint }));
  assert.throws(() => assertRehearseInterlock({ candidateSha256: OLD_PACK_SHA256, receipt, backup, backupSha256: "abc", fingerprint }), /does not match/);
  assert.throws(() => assertRehearseInterlock({ candidateSha256, receipt: null, backup: null, backupSha256: null, fingerprint }), /rolled-back rehearsal/);
  assert.throws(() => assertRehearseInterlock({
    candidateSha256, receipt: { ...receipt, rehearsedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() }, backup, backupSha256: "abc", fingerprint,
  }), /expired/);
  assert.throws(() => assertRehearseInterlock({
    candidateSha256, receipt, backup, backupSha256: "abc", fingerprint: { ...fingerprint, database: "other" },
  }), /database does not match/);
  assert.doesNotThrow(() => assertRehearseInterlock({ candidateSha256, receipt: null, backup: null, backupSha256: null, allowUnrehearsed: true }));
  assert.throws(() => parseCutoverArgs(["--rehearse", "candidate.json", "backups/rehearse.json", "--allow-unrehearsed"]), /only valid with --cutover/);
  assert.throws(() => parseCutoverArgs(["--check", "candidate.json", "--allow-unrehearsed"]), /only valid with --cutover/);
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
