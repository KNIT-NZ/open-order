import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { describeStandingOrders } from "../lib/sources-edition-label";
import { assertStartingCorpus, loadOldPackBaseline, OLD_PACK_SHA256, OLD_PACK_SECTIONS_SHA256 } from "../scripts/so-cutover-start-state.mjs";

const baseline = loadOldPackBaseline();

function liveFromBaseline() {
  return {
    documents: [{ slug: "standing-orders-2026", edition: "2026", source_checksum: OLD_PACK_SHA256 }],
    sections: baseline.sections.map((section) => ({ ...section, path: [...section.path] })),
    chunks: Array.from({ length: baseline.chunkCount }, () => ({})),
  };
}

test("the old 2026 pack is the accepted starting state", () => {
  const bytes = readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), OLD_PACK_SECTIONS_SHA256);
  assert.doesNotThrow(() => assertStartingCorpus(liveFromBaseline(), baseline));
});

test("a 2023 corpus, a wrong checksum, and a wrong count are refused", () => {
  const year2023 = {
    documents: [{ slug: "standing-orders-2023", edition: "2023", source_checksum: "not-the-2026-pack" }],
    sections: Array.from({ length: 428 }, (_, index) => ({ section_key: `so-${index}`, heading: "", path: [], content: "" })),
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

test("one altered section aborts the starting-state check", () => {
  const altered = liveFromBaseline();
  altered.sections[0] = { ...altered.sections[0], content: `${altered.sections[0].content} ` };
  assert.throws(() => assertStartingCorpus(altered, baseline), /Section text mismatch/);
});

test("the Sources page keeps the reconciled label for both 2026 checksums", () => {
  const oldPack = describeStandingOrders("2026", OLD_PACK_SHA256);
  const fixedPack = describeStandingOrders("2026", "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80");
  assert.equal(oldPack.label, "2026 (reconciled source checksum recorded)");
  assert.equal(oldPack.reconciled, true);
  assert.deepEqual(fixedPack, oldPack);
  assert.deepEqual(describeStandingOrders("2026", "0000000000000000000000000000000000000000000000000000000000000000"), {
    label: "2026 (database edition label)",
    reconciled: false,
  });
  assert.deepEqual(describeStandingOrders("2023", OLD_PACK_SHA256), { label: "2023 (superseded)", reconciled: false });
});
