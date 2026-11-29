import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DOWNLOAD_TIMEOUT_MS,
  SR2023_PDF_SHA256,
  downloadPinnedText,
  pinnedTextHashes,
  publishBuffer,
  publishPinnedText,
  textHashDecision,
} from "../scripts/fetch-sr2023-pdftext.mjs";
import { SR2023_REVIEWER_SHA256, SR2023_SHA256 } from "../scripts/gen-sr2023-so-refs.mjs";

function sha(body: Buffer | string): string {
  return createHash("sha256").update(body).digest("hex");
}

test("OO-DEF the rulings fetch accepts either pinned text and keeps an existing file", async () => {
  const source = readFileSync(new URL("../scripts/fetch-sr2023-pdftext.mjs", import.meta.url), "utf8");
  assert.match(source, /AbortSignal\.timeout\(DOWNLOAD_TIMEOUT_MS\)/);
  assert.match(source, /const text = await downloadPinnedText\(\)/);
  assert.equal(source.includes("await fetch("), false);
  assert.equal(source.includes("discardStaleOutput(out)"), false);
  assert.equal(DOWNLOAD_TIMEOUT_MS, 30_000);
  assert.equal(SR2023_PDF_SHA256, "65a196bd0776a7989f0b13f63cf8a8a373c0a2a7bd3580fb6023ecbb5db876bd");
  assert.deepEqual(pinnedTextHashes(), [SR2023_SHA256, SR2023_REVIEWER_SHA256]);
  assert.equal(textHashDecision(SR2023_SHA256), "accepted");
  assert.equal(textHashDecision(SR2023_REVIEWER_SHA256), "accepted");
  assert.equal(textHashDecision(sha("not a rulings text")), "rejected");

  const dir = mkdtempSync(join(tmpdir(), "sr-fetch-"));
  try {
    const kept = join(dir, "sr2023.txt");
    writeFileSync(kept, "good");
    assert.throws(() => publishPinnedText(Buffer.from("rejected"), kept), /pdf sha256/);
    assert.equal(readFileSync(kept, "utf8"), "good");
    assert.equal(existsSync(`${kept}.${process.pid}.partial`), false);

    const pdf = Buffer.from("synthetic-pdf-body");
    const textA = Buffer.from("synthetic rulings text slot A");
    const textB = Buffer.from("synthetic rulings text slot B");
    const textC = Buffer.from("synthetic rulings text slot C");
    const hashA = sha(textA);
    const hashB = sha(textB);
    const fetchImpl = async () => ({ ok: true, arrayBuffer: async () => pdf });
    for (const acceptedTextHashes of [[hashA, hashB], [hashB, hashA]]) {
      const first = await downloadPinnedText({
        fetchImpl, pdftotextImpl: () => textA, acceptedPdfHash: sha(pdf), acceptedTextHashes,
      });
      const second = await downloadPinnedText({
        fetchImpl, pdftotextImpl: () => textB, acceptedPdfHash: sha(pdf), acceptedTextHashes,
      });
      assert.equal(sha(first), hashA);
      assert.equal(sha(second), hashB);
    }
    await assert.rejects(
      () => downloadPinnedText({
        fetchImpl, pdftotextImpl: () => textC, acceptedPdfHash: sha(pdf), acceptedTextHashes: [hashA, hashB],
      }),
      /neither/,
    );
    await assert.rejects(
      () => downloadPinnedText({
        fetchImpl: async () => ({ ok: true, arrayBuffer: async () => pdf }),
        pdftotextImpl: () => textC,
        acceptedPdfHash: sha(pdf),
      }),
      /neither/,
    );
    await assert.rejects(
      () => downloadPinnedText({ fetchImpl: async () => ({ ok: true, arrayBuffer: async () => Buffer.from("not the pdf") }) }),
      /pdf sha256/,
    );
    await assert.rejects(
      () => downloadPinnedText({ fetchImpl: async () => ({ ok: false, status: 500, arrayBuffer: async () => Buffer.from("x") }) }),
      /failed 500/,
    );
    assert.match(downloadPinnedText.toString(), /pinnedTextHashes\(\)/);
    const publishedSource = publishBuffer.toString();
    assert.match(publishedSource, /renameSync\)\(partial,out\)/);
    assert.equal(/writeFileSync\)\(out\b/.test(publishedSource), false);
    const published = publishBuffer(Buffer.from("pinned"), join(dir, "out.txt"));
    assert.equal(published.toString(), "pinned");
    assert.equal(existsSync(`${join(dir, "out.txt")}.${process.pid}.partial`), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  }
});
