import { queryBundledCorpus } from "@/lib/corpus/snapshot-db";
import { bundledCorpusEnabled } from "@/lib/corpus/selector";
import { REVIEWED_SO_PACK, formatStatusDate, type EditionFacts } from "@/lib/open-order/status-line";
import provenanceJson from "@/data/sources/standing-orders-2026.provenance.json";

type Query = (sql: string) => Promise<{ rows: unknown[] }>;
type Provenance = {
  edition?: string;
  effectiveDate?: string;
  candidateSha256?: string;
  productionLoad?: { loadedAt?: string; packSha256?: string; evidence?: string };
};

export type { EditionFacts };

const CACHE_MS = 60_000;
export const EDITION_FACTS_SQL = "SELECT edition, source_checksum, metadata, updated_at FROM public.documents WHERE corpus = 'standing_orders'";
let cached: { at: number; facts: EditionFacts } | null = null;

export function resetEditionFactsCacheForTest(): void {
  cached = null;
}

type DocumentRow = {
  edition?: string | null;
  source_checksum?: string | null;
  metadata?: { effectiveDate?: string } | string | null;
  updated_at?: string | Date | null;
};

function metadataDate(metadata: DocumentRow["metadata"]): string {
  if (!metadata) return "";
  if (typeof metadata === "string") {
    try {
      const parsed = JSON.parse(metadata) as { effectiveDate?: string };
      return String(parsed.effectiveDate ?? "");
    } catch {
      return "";
    }
  }
  return String(metadata.effectiveDate ?? "");
}

function aucklandDate(value: string | Date): string | null {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-NZ", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) return null;
  return `${year}-${month}-${day}`;
}

function factsFromRows(rows: unknown[], provenance: Provenance): EditionFacts {
  if (rows.length !== 1) return { ok: false, reason: "no_row" };
  const row = rows[0] as DocumentRow;
  const edition = String(row.edition ?? "").trim();
  if (!edition) return { ok: false, reason: "edition_missing" };
  const checksum = String(row.source_checksum ?? "").trim().toLowerCase();
  const corpusId = checksum.slice(0, 8);
  const reviewed = (provenance.candidateSha256 ?? REVIEWED_SO_PACK.sha256).toLowerCase();
  const inForce = (provenance.effectiveDate ?? REVIEWED_SO_PACK.inForce);
  if (checksum !== reviewed || metadataDate(row.metadata) !== inForce) {
    return { ok: false, reason: "checksum_mismatch", edition, corpusId };
  }
  const loadedAt = provenance.productionLoad?.loadedAt?.trim() ?? "";
  if (!loadedAt) return { ok: false, reason: "load_date_missing", edition, corpusId };
  const asAt = formatStatusDate(loadedAt);
  const inForceText = formatStatusDate(inForce);
  if (!asAt || !inForceText) return { ok: false, reason: "load_date_missing", edition, corpusId };
  const updated = row.updated_at ? aucklandDate(row.updated_at) : null;
  const warning = updated && updated !== loadedAt ? "load_date_differs_from_updated_at" : undefined;
  return { ok: true, edition, inForce: inForceText, asAt, corpusId, ...(warning ? { warning } : {}) };
}

async function defaultQuery(sql: string): Promise<{ rows: unknown[] }> {
  if (bundledCorpusEnabled()) {
    const result = await queryBundledCorpus<Record<string, unknown>>(sql);
    return { rows: result.rows };
  }
  const { db } = await import("@/lib/db");
  const result = await db.query(sql);
  return { rows: result.rows as unknown[] };
}

/** Reads the standing-orders document. Never throws. Injected query and provenance skip the process cache. */
export async function loadEditionFacts(opts?: {
  query?: Query;
  provenance?: Provenance;
  now?: () => number;
}): Promise<EditionFacts> {
  const provenance = opts?.provenance ?? provenanceJson;
  const injected = Boolean(opts?.query || opts?.provenance);
  const now = opts?.now ?? Date.now;
  if (!injected && cached && now() - cached.at < CACHE_MS) return cached.facts;
  try {
    const query = opts?.query ?? defaultQuery;
    const result = await query(EDITION_FACTS_SQL);
    const facts = factsFromRows(result.rows ?? [], provenance);
    if (!injected) cached = { at: now(), facts };
    return facts;
  } catch {
    return { ok: false, reason: "query_failed" };
  }
}
