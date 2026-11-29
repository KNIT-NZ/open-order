// Download the official Speakers' Rulings 2023 PDF and check `pdftotext -layout`
// against the two pins in gen-sr2023-so-refs.mjs before the rulings extractor runs.
// The publication is not committed.
//
// URL: https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf
// PDF sha256: 65a196bd0776a7989f0b13f63cf8a8a373c0a2a7bd3580fb6023ecbb5db876bd
// pdftotext sha256: 5346ab85fa8fdcdbad0702bafabb773f443fa4a3acbcb3d55e5e682dc56032dc
// reviewer pdftotext sha256: d0c6df5a873a403202bdd7120be57903dc34db2e22036295d9945b88dde84d7b
// Command: node scripts/fetch-sr2023-pdftext.mjs /tmp/sr2023.txt
import { createHash } from "node:crypto";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { SR2023_REVIEWER_SHA256, SR2023_SHA256 } from "./gen-sr2023-so-refs.mjs";

export const SR2023_URL = "https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf";
export const SR2023_PDF_SHA256 = "65a196bd0776a7989f0b13f63cf8a8a373c0a2a7bd3580fb6023ecbb5db876bd";
export const DOWNLOAD_TIMEOUT_MS = 30_000;

export function pdftotextLayout(pdf) {
  const extracted = spawnSync("pdftotext", ["-layout", "-", "-"], {
    input: pdf,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (extracted.status !== 0) {
    throw new Error(extracted.stderr?.toString() || "pdftotext failed");
  }
  return extracted.stdout;
}

export function pinnedTextHashes() {
  return [SR2023_SHA256, SR2023_REVIEWER_SHA256];
}

export function textHashDecision(hash, accepted = pinnedTextHashes()) {
  return accepted.includes(hash) ? "accepted" : "rejected";
}

export function pinnedPdftotext(pdf, pdftotextImpl = pdftotextLayout, options = {}) {
  const pdfHash = createHash("sha256").update(pdf).digest("hex");
  const acceptedPdf = options.acceptedPdfHash ?? SR2023_PDF_SHA256;
  if (pdfHash !== acceptedPdf) {
    throw new Error(`pdf sha256 ${pdfHash} !== ${acceptedPdf}`);
  }
  const text = pdftotextImpl(pdf);
  const hash = createHash("sha256").update(text).digest("hex");
  if (textHashDecision(hash, options.acceptedTextHashes ?? pinnedTextHashes()) !== "accepted") {
    throw new Error(`pdftotext sha256 ${hash} is neither ${SR2023_SHA256} nor ${SR2023_REVIEWER_SHA256}`);
  }
  return text;
}

export async function downloadPinnedText({
  fetchImpl = fetch,
  pdftotextImpl = pdftotextLayout,
  acceptedPdfHash = SR2023_PDF_SHA256,
  acceptedTextHashes = pinnedTextHashes(),
} = {}) {
  const response = await fetchImpl(SR2023_URL, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`download ${SR2023_URL} failed ${response.status}`);
  const pdf = Buffer.from(await response.arrayBuffer());
  return pinnedPdftotext(pdf, pdftotextImpl, { acceptedPdfHash, acceptedTextHashes });
}

export function discardPartial(out) {
  try {
    unlinkSync(out);
  } catch (error) {
    if (!error || error.code !== "ENOENT") throw error;
  }
}

export function publishBuffer(text, out) {
  const partial = `${out}.${process.pid}.partial`;
  try {
    writeFileSync(partial, text);
    renameSync(partial, out);
    return text;
  } catch (error) {
    discardPartial(partial);
    throw error;
  }
}

/** Replace out only after both checks pass. A rejection leaves an existing file alone. */
export function publishPinnedText(pdf, out) {
  const text = pinnedPdftotext(pdf);
  return publishBuffer(text, out);
}

async function main() {
  const out = process.argv[2] ?? "sr2023.txt";
  try {
    const text = await downloadPinnedText();
    publishBuffer(text, out);
    console.log(`${out} ${createHash("sha256").update(text).digest("hex")}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (process.argv[1]?.endsWith("fetch-sr2023-pdftext.mjs")) {
  main();
}
