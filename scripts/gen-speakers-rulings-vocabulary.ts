// Distinct words from the Speakers' Rulings publication. The publication is not stored here.
// Pass the PDF path. The script checks its hash, extracts text with pdftotext, and writes only the word list.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Same fold as gen-corpus-vocabulary.ts: NFD, strip combining marks, lowercase, [a-z0-9]+. */
export function foldText(text: string): string[] {
  const decomposed = String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "");
  return decomposed.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

export const PDF_URL = "https://www3.parliament.nz/media/10672/speakers-rulings-2023.pdf";
export const PDF_SHA256 = "65a196bd0776a7989f0b13f63cf8a8a373c0a2a7bd3580fb6023ecbb5db876bd";
export const TEXT_SHA256 = "5346ab85fa8fdcdbad0702bafabb773f443fa4a3acbcb3d55e5e682dc56032dc";
const FOLD = "NFD, strip combining marks, lowercase, [a-z0-9]+";

function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function vocabularyModule(tokens: string[]): string {
  return `/** Distinct words from the Speakers' Rulings publication. Do not edit by hand.
 * Source: ${PDF_URL}
 * pdfSha256: ${PDF_SHA256}
 * textSha256: ${TEXT_SHA256}
 * textTool: pdftotext -layout -enc UTF-8 (poppler 24.02.0)
 * Fold: ${FOLD}.
 */
export const speakersRulingsVocabulary = ${JSON.stringify(tokens, null, 2)};
`;
}

function main(): void {
  const pdf = process.argv[2];
  if (!pdf) throw new Error("Pass the Speakers' Rulings PDF path. The publication is not stored in the repository.");
  const bytes = readFileSync(pdf);
  const pdfSha = sha256(bytes);
  if (pdfSha !== PDF_SHA256) throw new Error(`PDF sha256 ${pdfSha} does not match ${PDF_SHA256}`);
  const extracted = spawnSync("pdftotext", ["-layout", "-enc", "UTF-8", pdf, "-"], {
    encoding: "buffer",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (extracted.status !== 0) throw new Error(extracted.stderr?.toString() || "pdftotext failed");
  const textSha = sha256(extracted.stdout);
  if (textSha !== TEXT_SHA256) throw new Error(`Text sha256 ${textSha} does not match ${TEXT_SHA256}`);
  const tokens = [...new Set(foldText(extracted.stdout.toString("utf8")))].sort();
  const target = join(dirname(fileURLToPath(import.meta.url)), "..", "lib", "speakers-rulings-vocabulary-data.js");
  writeFileSync(target, vocabularyModule(tokens));
  console.log(`words ${tokens.length}`);
}

if (process.argv[1]?.endsWith("gen-speakers-rulings-vocabulary.ts")) main();
