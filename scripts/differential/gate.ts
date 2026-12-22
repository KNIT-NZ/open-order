import fs from "node:fs";
import { DIFFERENTIAL_CORPORA, type DifferentialCorpusName } from "./corpora/names";

/** Fail closed when withholdToServe is positive, the run has no cases, or any corpus is empty. */
export function differentialGate(caseCounts: readonly number[], withholdToServe: number): "PASS" | "FAIL" {
  const totalCases = caseCounts.reduce((sum, count) => sum + count, 0);
  if (withholdToServe > 0 || totalCases === 0 || caseCounts.some((count) => count === 0)) return "FAIL";
  return "PASS";
}

/** Scheduled synthetic-grid row count. A smaller `--grid-n` is only a sample. */
export const FULL_SYNTHETIC_GRID_N = 8000;

/** Optional manifest notes stay a single short line. */
export const FLIP_NOTE_MAX = 200;

const ENTRY_FIELDS = new Set(["corpus", "id", "direction", "listing", "note"]);
const CORPUS_NAMES: ReadonlySet<string> = new Set(DIFFERENTIAL_CORPORA);

export type FlipManifestEntry = {
  corpus: DifferentialCorpusName;
  id: string;
  direction: "w->s";
  listing: string;
  note?: string;
};

export type FlipManifest = {
  entries: FlipManifestEntry[];
};

export type ObservedFlip = {
  corpus: string;
  id: string;
  direction: "w->s" | "s->w";
};

export type StaleFlip = {
  corpus: string;
  id: string;
};

export type FlipGateDecision = {
  result: "PASS" | "FAIL";
  totalWs: number;
  listedWs: number;
  unlistedWs: number;
  stale: StaleFlip[];
};

export class FlipManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlipManifestError";
  }
}

function fail(message: string): never {
  throw new FlipManifestError("flip manifest: " + message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function singleLine(value: unknown, label: string): string {
  if (typeof value !== "string" || value.includes("\0") || /[\r\n]/.test(value) || value.trim().length === 0) {
    fail(label);
  }
  return value;
}

/**
 * Strict manifest parse. Entries are ids and a listing reference only.
 * Unknown fields, duplicate corpus+id keys, an empty listing, an unknown corpus,
 * or any direction other than w->s fail.
 */
export function parseFlipManifest(value: unknown): FlipManifest {
  if (!isRecord(value)) fail("root must be an object");
  for (const key of Object.keys(value)) {
    if (key !== "entries") fail('unknown field "' + key + '"');
  }
  if (!Object.hasOwn(value, "entries") || !Array.isArray(value.entries)) fail("entries must be an array");

  const entries: FlipManifestEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < value.entries.length; i += 1) {
    const raw = value.entries[i];
    const where = "entry " + i;
    if (!isRecord(raw)) fail(where + " must be an object");
    for (const key of Object.keys(raw)) {
      if (!ENTRY_FIELDS.has(key)) fail('unknown field "' + key + '" on ' + where);
    }
    for (const key of ["corpus", "id", "direction", "listing"]) {
      if (!Object.hasOwn(raw, key)) fail("missing " + key + " on " + where);
    }
    const corpus = singleLine(raw.corpus, "invalid corpus on " + where);
    if (!CORPUS_NAMES.has(corpus)) fail('unknown corpus "' + corpus + '" on ' + where);
    const id = singleLine(raw.id, "invalid id on " + where);
    if (raw.direction !== "w->s") fail('direction must be "w->s" on ' + where);
    if (typeof raw.listing !== "string" || raw.listing.includes("\0") || /[\r\n]/.test(raw.listing)) {
      fail("invalid listing on " + where);
    }
    if (raw.listing.trim().length === 0) fail("empty listing on " + where);

    const entry: FlipManifestEntry = {
      corpus: corpus as DifferentialCorpusName,
      id,
      direction: "w->s",
      listing: raw.listing,
    };
    if (Object.hasOwn(raw, "note")) {
      if (typeof raw.note !== "string" || raw.note.includes("\0") || /[\r\n]/.test(raw.note) || raw.note.trim().length === 0) {
        fail("invalid note on " + where);
      }
      if (raw.note.length > FLIP_NOTE_MAX) fail("note exceeds " + FLIP_NOTE_MAX + " characters on " + where);
      entry.note = raw.note;
    }
    const key = pairKey(corpus, id);
    if (seen.has(key)) fail('duplicate entry "' + corpus + " " + id + '"');
    seen.add(key);
    entries.push(entry);
  }
  return { entries };
}

export function parseFlipManifestJson(text: string): FlipManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new FlipManifestError("flip manifest: not valid JSON");
  }
  return parseFlipManifest(parsed);
}

export function readFlipManifest(filePath: string): FlipManifest {
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    throw new FlipManifestError("flip manifest: missing " + filePath);
  }
  return parseFlipManifestJson(text);
}

/** Length-prefixed so corpus and id cannot collide by concatenation or prefix. */
function pairKey(corpus: string, id: string): string {
  return corpus.length + "\0" + corpus + "\0" + id;
}

/**
 * A w->s flip passes only when its corpus and case id are both an exact manifest key.
 * s->w flips are ignored. Manifest entries that were not observed are reported and do not fail.
 * An empty manifest reduces to differentialGate(caseCounts, observed w->s count).
 */
export function decideDifferentialGate(
  caseCounts: readonly number[],
  flips: readonly ObservedFlip[],
  manifest: FlipManifest,
): FlipGateDecision {
  const allowed = new Set(manifest.entries.map((entry) => pairKey(entry.corpus, entry.id)));
  const seen = new Set<string>();
  let listedWs = 0;
  let unlistedWs = 0;
  for (const flip of flips) {
    if (flip.direction !== "w->s") continue;
    const key = pairKey(flip.corpus, flip.id);
    seen.add(key);
    if (allowed.has(key)) listedWs += 1;
    else unlistedWs += 1;
  }
  const stale: StaleFlip[] = [];
  for (const entry of manifest.entries) {
    if (!seen.has(pairKey(entry.corpus, entry.id))) stale.push({ corpus: entry.corpus, id: entry.id });
  }
  return {
    result: differentialGate(caseCounts, unlistedWs),
    totalWs: listedWs + unlistedWs,
    listedWs,
    unlistedWs,
    stale,
  };
}

export function formatWsCountLines(decision: FlipGateDecision): string[] {
  const lines = [
    "w->s total=" +
      decision.totalWs +
      " listed=" +
      decision.listedWs +
      " unlisted=" +
      decision.unlistedWs +
      " not_observed=" +
      decision.stale.length,
  ];
  for (const entry of decision.stale) {
    lines.push("w->s not observed: corpus=" + entry.corpus + " id=" + entry.id);
  }
  return lines;
}

/** Use the full scheduled grid when the manifest lists any flip. Otherwise keep the requested sample. */
export function initialSyntheticGridN(requestedGridN: string, manifestEntries: number): string {
  if (manifestEntries <= 0) return requestedGridN;
  const requested = Number(requestedGridN);
  if (Number.isFinite(requested) && requested < FULL_SYNTHETIC_GRID_N) return String(FULL_SYNTHETIC_GRID_N);
  return requestedGridN;
}

/** A sample that already saw a w->s flip has not covered the scheduled row set. */
export function shouldReevaluateFullGrid(effectiveGridN: number, observedWs: number): boolean {
  return observedWs > 0 && Number.isFinite(effectiveGridN) && effectiveGridN < FULL_SYNTHETIC_GRID_N;
}
