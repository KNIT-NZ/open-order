// Download the official Speakers' Rulings 2023 PDF and check `pdftotext -layout`
// against the pin in gen-sr2023-so-refs.mjs before the rulings extractor runs.
// The publication is not committed.
//
// URL: https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf
// pdftotext sha256: 5346ab85fa8fdcdbad0702bafabb773f443fa4a3acbcb3d55e5e682dc56032dc
// Command: node scripts/fetch-sr2023-pdftext.mjs /tmp/sr2023.txt
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { SR2023_SHA256 } from "./gen-sr2023-so-refs.mjs";

export const SR2023_URL = "https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf";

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

export function pinnedPdftotext(pdf) {
  const text = pdftotextLayout(pdf);
  const hash = createHash("sha256").update(text).digest("hex");
  if (hash !== SR2023_SHA256) {
    throw new Error(`pdftotext sha256 ${hash} !== ${SR2023_SHA256}`);
  }
  return text;
}

async function main() {
  const out = process.argv[2] ?? "sr2023.txt";
  const response = await fetch(SR2023_URL);
  if (!response.ok) {
    console.error(`download ${SR2023_URL} failed ${response.status}`);
    process.exit(1);
  }
  const pdf = Buffer.from(await response.arrayBuffer());
  let text;
  try {
    text = pinnedPdftotext(pdf);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  writeFileSync(out, text);
  console.log(`${out} ${SR2023_SHA256}`);
}

if (process.argv[1]?.endsWith("fetch-sr2023-pdftext.mjs")) {
  main();
}
