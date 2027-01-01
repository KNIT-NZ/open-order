/** Corpus units for the decision pipeline, read through the same access as the rest of the app. */
import { createHash } from "node:crypto";
import { queryBundledCorpus } from "@/lib/corpus/snapshot-db";
import { bundledCorpusEnabled } from "@/lib/corpus/selector";
import { db } from "@/lib/db";
import type { CorpusName, CorpusUnit } from "./types";

export type CorpusRow = {
  section_id: string;
  section_key: string;
  section_type?: string | null;
  citation_label: string | null;
  heading: string | null;
  path: string[] | null;
  ordinal: number | null;
  content: string | null;
  metadata?: Record<string, unknown> | null;
  source_url: string | null;
  source_anchor: string | null;
  document_slug: string;
  document_title: string;
  document_corpus: string;
};

export const CORPUS_SQL = [
  "select s.id as section_id, s.section_key, s.section_type, s.citation_label, s.heading, s.path, s.ordinal,",
  "s.content, s.metadata, s.source_url, s.source_anchor,",
  "d.slug as document_slug, d.title as document_title, d.corpus as document_corpus",
  "from sections s join documents d on d.id = s.document_id",
].join(" ");

/** dropped: rows of the two corpora left out for want of a label or text. */
export type LoadedCorpus = { units: CorpusUnit[]; rows: Map<string, CorpusRow>; dropped: number };

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Units in (corpus, ordinal, label) order. A label held by two units is refused. */
export function corpusFromRows(input: readonly CorpusRow[]): LoadedCorpus {
  const known = input.filter((r) => r && (r.document_corpus === "standing_orders" || r.document_corpus === "speakers_rulings"));
  const kept = known.filter((r) => typeof r.citation_label === "string" && r.citation_label !== ""
    && typeof r.content === "string" && r.content.trim() !== "");
  kept.sort((a, b) => cmp(a.document_corpus, b.document_corpus) || (a.ordinal ?? 0) - (b.ordinal ?? 0) || cmp(a.citation_label!, b.citation_label!));
  const rows = new Map<string, CorpusRow>();
  const units: CorpusUnit[] = [];
  for (const r of kept) {
    const label = r.citation_label!;
    if (rows.has(label)) throw new Error("corpus_duplicate_label");
    rows.set(label, r);
    units.push({
      label,
      corpus: r.document_corpus as CorpusName,
      heading: r.heading ?? "",
      path: Array.isArray(r.path) ? r.path.map(String) : [],
      text: r.content!,
      ...(r.section_type ? { sectionType: r.section_type } : {}),
      ...(typeof r.ordinal === "number" ? { ordinal: r.ordinal } : {}),
      ...(r.metadata && typeof r.metadata === "object" ? { metadata: r.metadata } : {}),
    });
  }
  if (!units.length) throw new Error("corpus_empty");
  return { units, rows, dropped: known.length - kept.length };
}

/** Metadata keys the ranker reads. */
export const RANKED_METADATA = ["sectionHeading", "primaryHeading", "secondaryHeading", "chapterTitle", "partHeading", "appendix"] as const;

/** The fields of one unit that the ranker and the engine read, as the ranker reads them. */
export function rankedFields(u: CorpusUnit): Record<string, string | number | string[] | null> {
  const out: Record<string, string | number | string[] | null> = { corpus: u.corpus, label: u.label, heading: u.heading ?? "", path: u.path ?? [], ordinal: u.ordinal ?? null, text: u.text };
  for (const k of RANKED_METADATA) { const v = u.metadata?.[k]; out[k] = typeof v === "string" ? v : ""; }
  return out;
}

/** One digest over every unit's ranked fields, independent of the order given. */
export function corpusDigest(units: readonly CorpusUnit[]): string {
  const h = createHash("sha256");
  const sorted = [...units].sort((a, b) => cmp(a.corpus, b.corpus) || (a.ordinal ?? 0) - (b.ordinal ?? 0) || cmp(a.label, b.label));
  for (const u of sorted) h.update(JSON.stringify(Object.values(rankedFields(u))) + "\n");
  return h.digest("hex");
}

export async function readCorpus(): Promise<LoadedCorpus> {
  const result = bundledCorpusEnabled() ? await queryBundledCorpus<CorpusRow>(CORPUS_SQL) : await db.query<CorpusRow>(CORPUS_SQL);
  return corpusFromRows(result.rows);
}
