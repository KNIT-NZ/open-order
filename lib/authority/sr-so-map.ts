/**
 * Reviewed Speakers' Ruling to Standing Order pin map.
 *
 * A row may supply governing authority only when both limbs hold:
 * the review state is one of the two allowlisted states, and the pin is set.
 * "unknown", in any case and with surrounding spaces, is unset. A general-practice row is reviewed and still unset, so the
 * pin limb is required. An act-id pin is not a Standing Order provision key, so
 * it stays eligible for the count and does not attest a Standing Order.
 * The file is read once. Nothing from a question, answer or prompt is logged.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const GOVERNING_REVIEW_STATES = ["reviewed", "explicit-so-ref-verified-v2"] as const;

const REVIEW_ALLOWLIST: ReadonlySet<string> = new Set(GOVERNING_REVIEW_STATES);
const MAP_FILE = "data/authority/SR-SO-MAP-v1d.tsv";
const HEADER = ["ruling", "so_pin", "confidence", "reason", "evidence_line", "review_state"];
const SO_PIN = /^so-(\d+[A-Za-z]*)((?:\([^)]+\))*)$/;

export type SrSoMapRow = {
  ruling: string;
  so_pin: string;
  confidence: string;
  reason: string;
  evidence_line: string;
  review_state: string;
};

export type ResolvedSoPin = {
  /** Parent order, for example "SO 243". */
  parentCpk: string;
  /** Order or pinpoint, for example "SO 243(1)". */
  cpk: string;
};

/** Limb 1: the review state is exactly one of the two governing states. */
export function reviewStateAllowsGoverning(reviewState: string): boolean {
  return REVIEW_ALLOWLIST.has(reviewState);
}

/** Limb 2: the pin is present. Blank, and "unknown" in any case, are unset. */
export function soPinAllowsGoverning(soPin: string): boolean {
  const pin = soPin.trim().toLowerCase();
  return pin !== "" && pin !== "unknown";
}

/** Both limbs. Removing either one admits a row the other limb still excludes. */
export function rowMayGovern(row: { review_state: string; so_pin: string }): boolean {
  return reviewStateAllowsGoverning(row.review_state) && soPinAllowsGoverning(row.so_pin);
}

export function rulingKeyFromLabel(label: string): string | null {
  const match = /^(?:(?:SR|Speakers?['\u2019]?s? rulings?)\s+)?(\d+\/\d+)$/i.exec(
    String(label ?? "").replace(/\s+/g, " ").trim(),
  );
  return match ? match[1] : null;
}

/** A pack key such as so-243(1). An act id does not resolve. */
export function resolveSoPin(soPin: string): ResolvedSoPin | null {
  const match = SO_PIN.exec(soPin);
  if (!match) return null;
  const parentCpk = `SO ${match[1]}`;
  return { parentCpk, cpk: `${parentCpk}${match[2]}` };
}

export function citationMatchesResolvedSo(citationLabel: string, resolved: ResolvedSoPin): boolean {
  const flat = String(citationLabel ?? "").replace(/\s+/g, " ").trim();
  const so = /^(?:standing orders?|s\.?\s*o\.?|so)\s*(\d+[A-Za-z]*)(.*)$/i.exec(flat);
  if (!so || so[1].includes("/")) return false;
  const cpk = `SO ${so[1]}${so[2].replace(/\s+/g, "")}`;
  return cpk === resolved.parentCpk || cpk === resolved.cpk;
}

/** The path beside this module, then the path from the process working directory. */
export function mapCandidatePaths(): readonly string[] {
  return [
    fileURLToPath(new URL(`../../${MAP_FILE}`, import.meta.url)),
    path.join(process.cwd(), MAP_FILE),
  ];
}

/** The first path that can be read, or null when every path is missing. */
export function readMapFile(paths: readonly string[]): Buffer | null {
  for (const candidate of paths) {
    try {
      return readFileSync(candidate);
    } catch {
      // The bundled module may not sit next to data/. Try the next path.
    }
  }
  return null;
}

let cache: Map<string, SrSoMapRow> | null | undefined;

function parseMap(bytes: Buffer): Map<string, SrSoMapRow> {
  const text = bytes.toString("utf8");
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const header = lines[0]?.split("\t") ?? [];
  if (header.length !== HEADER.length || header.some((cell, index) => cell !== HEADER[index])) {
    throw new Error("sr_so_map_unavailable");
  }
  const rows = new Map<string, SrSoMapRow>();
  for (const line of lines.slice(1)) {
    const cells = line.split("\t");
    if (cells.length !== HEADER.length) throw new Error("sr_so_map_unavailable");
    const row: SrSoMapRow = {
      ruling: cells[0] ?? "",
      so_pin: cells[1] ?? "",
      confidence: cells[2] ?? "",
      reason: cells[3] ?? "",
      evidence_line: cells[4] ?? "",
      review_state: cells[5] ?? "",
    };
    if (!row.ruling || rows.has(row.ruling)) throw new Error("sr_so_map_unavailable");
    rows.set(row.ruling, row);
  }
  return rows;
}

function rowsOrNull(): Map<string, SrSoMapRow> | null {
  if (cache !== undefined) return cache;
  try {
    const bytes = readMapFile(mapCandidatePaths());
    cache = bytes ? parseMap(bytes) : null;
  } catch {
    cache = null;
  }
  return cache;
}

/** The shipped rows. Throws when the pinned file cannot be read. */
export function loadMapRows(): SrSoMapRow[] {
  const rows = rowsOrNull();
  if (!rows) throw new Error("sr_so_map_unavailable");
  return [...rows.values()];
}

/**
 * The governing Standing Order for one ruling, or null. Null covers an ineligible
 * row, an act-id pin, and a map that could not be read. Callers then withhold.
 */
export function governingSoForRuling(ruling: string): ResolvedSoPin | null {
  const key = rulingKeyFromLabel(ruling) ?? (/^\d+\/\d+$/.test(ruling) ? ruling : null);
  if (!key) return null;
  const row = rowsOrNull()?.get(key);
  if (!row || !rowMayGovern(row)) return null;
  return resolveSoPin(row.so_pin);
}
