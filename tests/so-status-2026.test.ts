import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SO2023_SHA256, SO_STATUS_2026_SHA256, bundledReferenceFiles, loadVerifiedStatus } from "../lib/authority-instrument";

test("so-status-2026 is hash-checked at load and pins the 2023 input", () => {
  const bytes = readFileSync(new URL("../data/reference/so-status-2026.json", import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), SO_STATUS_2026_SHA256);
  assert.equal(SO2023_SHA256, "131fa3edf4118b2fd9c950e43c7148f96227fef06b44a71a1161bcd17c8ba5e1");
  const parsed = loadVerifiedStatus(bytes) as { generatedFrom: { pack: string; so2023: string } };
  assert.equal(parsed.generatedFrom.so2023, SO2023_SHA256);
  assert.equal(parsed.generatedFrom.pack, "34b592454f44b03c69159aff140868c6c3c8b0b05faa91266676c21333533a80");
  const generator = readFileSync(new URL("../scripts/gen-so-status-2026.mjs", import.meta.url), "utf8");
  assert.match(generator, new RegExp(SO2023_SHA256));
  assert.throws(() => loadVerifiedStatus(Buffer.from(bytes.toString("utf8").replace("carried", "new_2026"))), /so-status-2026 sha256/);
  assert.equal(bundledReferenceFiles.length, 3);
  for (const file of bundledReferenceFiles) assert.equal(typeof file, "object");
});
