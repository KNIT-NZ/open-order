// Offline loader for the adopted ruling-to-Standing-Order map.
// A row may govern only when its review state is allowlisted and its pin is set.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAP_FILE = "data/authority/SR-SO-MAP-v1d.tsv";

export const PINNED_SR_SO_MAP_SHA256 = "31dfb84c6be4e12d4c83a3640ade58549d342399d96a7fda29791224508970ae";

export const GOVERNING_REVIEW_STATES: ReadonlySet<string> = new Set([
  "reviewed",
  "explicit-so-ref-verified-v2",
]);

const HEADER = ["ruling", "so_pin", "confidence", "reason", "evidence_line", "review_state"].join("\t");

export type SrSoMapRow = {
  ruling: string;
  so_pin: string;
  confidence: string;
  reason: string;
  evidence_line: string;
  review_state: string;
};

export function reviewStateAllowsGoverning(reviewState: string): boolean {
  return GOVERNING_REVIEW_STATES.has(reviewState);
}

export function soPinAllowsGoverning(soPin: string): boolean {
  const pin = soPin.trim().toLowerCase();
  return pin !== "" && pin !== "unknown";
}

export function rowMayGovern(row: Pick<SrSoMapRow, "review_state" | "so_pin">): boolean {
  return reviewStateAllowsGoverning(row.review_state) && soPinAllowsGoverning(row.so_pin);
}

export function parseSrSoMap(text: string): SrSoMapRow[] {
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  const lines = body.split("\n");
  if (lines[0] !== HEADER) throw new Error("Invalid SR-SO map header.");
  const rows: SrSoMapRow[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < lines.length; i++) {
    const fields = lines[i].split("\t");
    if (fields.length !== 6) throw new Error("SR-SO map row does not have 6 fields.");
    const [ruling, so_pin, confidence, reason, evidence_line, review_state] = fields;
    if (ruling === "") throw new Error("SR-SO map row has an empty ruling.");
    if (seen.has(ruling)) throw new Error("SR-SO map row repeats a ruling.");
    seen.add(ruling);
    rows.push({ ruling, so_pin, confidence, reason, evidence_line, review_state });
  }
  return rows;
}

export function buildGoverningIndex(rows: readonly SrSoMapRow[]): ReadonlyMap<string, string> {
  const index = new Map<string, string>();
  for (const row of rows) {
    if (!rowMayGovern(row)) continue;
    index.set(row.ruling, row.so_pin.trim());
  }
  return index;
}

export function readMapFile(candidates?: readonly string[]): Uint8Array | null {
  const paths = candidates ?? [
    fileURLToPath(new URL("../../data/authority/SR-SO-MAP-v1d.tsv", import.meta.url)),
    path.join(process.cwd(), MAP_FILE),
  ];
  for (const candidate of paths) {
    try {
      return readFileSync(candidate);
    } catch {
      // Unreadable candidate. The next path is tried.
    }
  }
  return null;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

let cachedIndex: ReadonlyMap<string, string> | null | undefined;
let candidateOverride: readonly string[] | undefined;

export function resetSrSoMapCacheForTests(): void {
  cachedIndex = undefined;
  candidateOverride = undefined;
}

export function useSrSoMapCandidatesForTests(candidates: readonly string[]): void {
  candidateOverride = candidates;
  cachedIndex = undefined;
}

function loadIndex(): ReadonlyMap<string, string> | null {
  if (cachedIndex !== undefined) return cachedIndex;
  const bytes = readMapFile(candidateOverride);
  if (bytes === null) {
    cachedIndex = null;
    return cachedIndex;
  }
  if (sha256(bytes) !== PINNED_SR_SO_MAP_SHA256) {
    cachedIndex = null;
    return cachedIndex;
  }
  try {
    const text = new TextDecoder("utf8", { fatal: true }).decode(bytes);
    cachedIndex = buildGoverningIndex(parseSrSoMap(text));
  } catch {
    cachedIndex = null;
  }
  return cachedIndex;
}

export function governingPinForRuling(rulingKey: string): string | null {
  try {
    const index = loadIndex();
    if (index === null) return null;
    return index.get(rulingKey) ?? null;
  } catch {
    return null;
  }
}

export function governingSoPinForRuling(rulingKey: string): string | null {
  const pin = governingPinForRuling(rulingKey);
  if (pin === null || !/^so-/.test(pin)) return null;
  return pin;
}
