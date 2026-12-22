// Offline loader for the adopted ruling-to-Standing-Order map.
// The file lists only rulings allowed to govern.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAP_FILE = "data/authority/SR-SO-MAP-v1e.tsv";

export const PINNED_SR_SO_MAP_SHA256 = "ed9f150555e2fbb247cfc1a4ff7a2b6712c7101139af74bb47ecec7d8dc82aea";

const HEADER = ["ruling", "so_pin"].join("\t");

export type SrSoMapRow = {
  ruling: string;
  so_pin: string;
};

export function soPinAllowsGoverning(soPin: string): boolean {
  const pin = soPin.trim().toLowerCase();
  return pin !== "" && pin !== "unknown";
}

export function rowMayGovern(row: Pick<SrSoMapRow, "so_pin">): boolean {
  return soPinAllowsGoverning(row.so_pin);
}

export function parseSrSoMap(text: string): SrSoMapRow[] {
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  const lines = body.split("\n");
  if (lines[0] !== HEADER) throw new Error("Invalid SR-SO map header.");
  const rows: SrSoMapRow[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < lines.length; i++) {
    const fields = lines[i].split("\t");
    if (fields.length !== 2) throw new Error("SR-SO map row does not have 2 fields.");
    const [ruling, so_pin] = fields;
    if (ruling === "") throw new Error("SR-SO map row has an empty ruling.");
    if (seen.has(ruling)) throw new Error("SR-SO map row repeats a ruling.");
    seen.add(ruling);
    rows.push({ ruling, so_pin });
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
    fileURLToPath(new URL("../../data/authority/SR-SO-MAP-v1e.tsv", import.meta.url)),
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
