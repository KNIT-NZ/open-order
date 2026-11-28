import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DOWNLOAD_TIMEOUT_MS,
  SR2023_PDF_SHA256,
  publishPinnedText,
} from "../scripts/fetch-sr2023-pdftext.mjs";
import { SR2023_REVIEWER_SHA256, SR2023_SHA256 } from "../scripts/gen-sr2023-so-refs.mjs";

test("OO-DEF the rulings fetch checks both text hashes and keeps an existing file", () => {
  const source = readFileSync(new URL("../scripts/fetch-sr2023-pdftext.mjs", import.meta.url), "utf8");
  assert.match(source, /AbortSignal\.timeout\(DOWNLOAD_TIMEOUT_MS\)/);
  assert.match(source, /renameSync\(partial, out\)/);
  assert.equal(source.includes("discardStaleOutput(out)"), false);
  assert.equal(DOWNLOAD_TIMEOUT_MS, 30_000);
  assert.match(source, new RegExp(SR2023_SHA256));
  assert.match(source, new RegExp(SR2023_REVIEWER_SHA256));
  assert.equal(SR2023_PDF_SHA256, "65a196bd0776a7989f0b13f63cf8a8a373c0a2a7bd3580fb6023ecbb5db876bd");
  const dir = mkdtempSync(join(tmpdir(), "sr-fetch-"));
  const kept = join(dir, "sr2023.txt");
  writeFileSync(kept, "good");
  assert.throws(() => publishPinnedText(Buffer.from("rejected"), kept), /pdf sha256/);
  assert.equal(readFileSync(kept, "utf8"), "good");
  assert.equal(existsSync(`${kept}.${process.pid}.partial`), false);
  const pdfPath = process.env.SR2023_PDF ?? "/tmp/oo-src/sr2023.pdf";
  if (existsSync(pdfPath)) {
    const pdf = readFileSync(pdfPath);
    assert.equal(createHash("sha256").update(pdf).digest("hex"), SR2023_PDF_SHA256);
    const text = publishPinnedText(pdf, kept);
    const hash = createHash("sha256").update(text).digest("hex");
    assert.ok(hash === SR2023_SHA256 || hash === SR2023_REVIEWER_SHA256, hash);
    assert.equal(readFileSync(kept).equals(text), true);
  }
});
