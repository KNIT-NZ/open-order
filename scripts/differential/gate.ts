import fs from "node:fs";
import { isDifferentialCaseId, SCHEDULED_GRID_ROWS } from "./corpora/id-format";
import { DIFFERENTIAL_CORPORA, type DifferentialCorpusName } from "./corpora/names";

/** Fail closed when withholdToServe is positive, the run has no cases, or any corpus is empty. */
export function differentialGate(caseCounts: readonly number[], withholdToServe: number): "PASS" | "FAIL" {
  const totalCases = caseCounts.reduce((sum, count) => sum + count, 0);
  if (withholdToServe > 0 || totalCases === 0 || caseCounts.some((count) => count === 0)) return "FAIL";
  return "PASS";
}

/** Scheduled synthetic-grid row count. A smaller `--grid-n` is only a sample. */
export const FULL_SYNTHETIC_GRID_N = SCHEDULED_GRID_ROWS;

export const FLIP_MANIFEST_MAX_ENTRIES = 64;
export const FLIP_MANIFEST_MAX_BYTES = 16 * 1024;
export const FLIP_ID_MAX = 120;

const ENTRY_FIELDS = new Set(["corpus", "id", "direction", "listing"]);
const CORPUS_NAMES: ReadonlySet<string> = new Set(DIFFERENTIAL_CORPORA);
const LISTING_RE = /^records\/[A-Za-z0-9._/-]{1,160}@[0-9a-f]{8,64}$/;

export type FlipManifestEntry = {
  corpus: DifferentialCorpusName;
  id: string;
  direction: "w->s";
  listing: string;
};

export type FlipManifest = {
  entries: FlipManifestEntry[];
};

export type ObservedFlip = {
  corpus: string;
  id: string;
  direction: "w->s" | "s->w";
};

export type EvaluatedCase = {
  corpus: string;
  id: string;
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
  absent: StaleFlip[];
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
 * Strict manifest parse. Entries are a corpus, a case id, and a listing reference.
 * Unknown fields, more than 64 entries, duplicate corpus+id keys, a bad listing,
 * an unknown corpus, an id that does not match that corpus, or any direction other than w->s fail.
 */
export function parseFlipManifest(value: unknown): FlipManifest {
  if (!isRecord(value)) fail("root must be an object");
  for (const key of Object.keys(value)) {
    if (key !== "entries") fail('unknown field "' + key + '"');
  }
  if (!Object.hasOwn(value, "entries") || !Array.isArray(value.entries)) fail("entries must be an array");
  if (value.entries.length > FLIP_MANIFEST_MAX_ENTRIES) fail("more than " + FLIP_MANIFEST_MAX_ENTRIES + " entries");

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
    if (id.length > FLIP_ID_MAX || !isDifferentialCaseId(corpus as DifferentialCorpusName, id)) {
      fail("invalid id on " + where);
    }
    if (raw.direction !== "w->s") fail('direction must be "w->s" on ' + where);
    if (typeof raw.listing !== "string" || raw.listing.includes("\0") || /[\r\n]/.test(raw.listing)) {
      fail("invalid listing on " + where);
    }
    if (raw.listing.trim().length === 0) fail("empty listing on " + where);
    if (!LISTING_RE.test(raw.listing)) fail("invalid listing on " + where);

    const key = pairKey(corpus, id);
    if (seen.has(key)) fail('duplicate entry "' + corpus + " " + id + '"');
    seen.add(key);
    entries.push({
      corpus: corpus as DifferentialCorpusName,
      id,
      direction: "w->s",
      listing: raw.listing,
    });
  }
  return { entries };
}

export function parseFlipManifestJson(text: string): FlipManifest {
  if (Buffer.byteLength(text, "utf8") > FLIP_MANIFEST_MAX_BYTES) {
    fail("file exceeds " + FLIP_MANIFEST_MAX_BYTES + " bytes");
  }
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
 * A w->s flip passes only when its corpus and case id are an exact manifest key
 * and that id was evaluated. s->w flips are ignored.
 * A listed id that was evaluated but did not flip w->s fails.
 * A listed id that is not in the evaluated set fails separately.
 * An empty manifest reduces to differentialGate(caseCounts, observed w->s count).
 */
export function decideDifferentialGate(
  caseCounts: readonly number[],
  flips: readonly ObservedFlip[],
  manifest: FlipManifest,
  evaluated: readonly EvaluatedCase[],
): FlipGateDecision {
  const allowed = new Set(manifest.entries.map((entry) => pairKey(entry.corpus, entry.id)));
  const evaluatedKeys = new Set(evaluated.map((item) => pairKey(item.corpus, item.id)));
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
  const absent: StaleFlip[] = [];
  for (const entry of manifest.entries) {
    const key = pairKey(entry.corpus, entry.id);
    if (!evaluatedKeys.has(key)) absent.push({ corpus: entry.corpus, id: entry.id });
    else if (!seen.has(key)) stale.push({ corpus: entry.corpus, id: entry.id });
  }
  const base = differentialGate(caseCounts, unlistedWs);
  return {
    result: base === "FAIL" || stale.length > 0 || absent.length > 0 ? "FAIL" : "PASS",
    totalWs: listedWs + unlistedWs,
    listedWs,
    unlistedWs,
    stale,
    absent,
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
  for (const entry of decision.absent) {
    lines.push("w->s id absent: corpus=" + entry.corpus + " id=" + entry.id);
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
