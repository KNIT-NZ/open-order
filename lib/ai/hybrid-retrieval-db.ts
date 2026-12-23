import { queryBundledCorpus } from "@/lib/corpus/snapshot-db";
import { bundledCorpusEnabled } from "@/lib/corpus/selector";
import { db } from "@/lib/db";
import { buildCorpusIndex, type CorpusIndex, type CorpusIndexRow } from "@/lib/ai/hybrid-retrieval";

type CorpusRow = {
  section_id: string;
  section_key: string;
  citation_label: string;
  heading: string | null;
  path: string[] | null;
  ordinal: number;
  content: string | null;
  source_url: string | null;
  source_anchor: string | null;
  document_slug: string;
  document_title: string;
  document_corpus: string;
  edition_key: string;
};

const CORPUS_SQL = `
  with joined as (
    select
      s.id as section_id,
      s.section_key,
      s.citation_label,
      s.heading,
      s.path,
      s.ordinal,
      s.content,
      s.source_url,
      s.source_anchor,
      d.slug as document_slug,
      d.title as document_title,
      d.corpus as document_corpus,
      d.edition
    from sections s
    join documents d on d.id = s.document_id
  ),
  keyed as (
    select coalesce(string_agg(distinct edition, ',' order by edition), '') || ':' || count(*)::text as edition_key
    from joined
  )
  select
    joined.section_id,
    joined.section_key,
    joined.citation_label,
    joined.heading,
    joined.path,
    joined.ordinal,
    joined.content,
    joined.source_url,
    joined.source_anchor,
    joined.document_slug,
    joined.document_title,
    joined.document_corpus,
    keyed.edition_key
  from joined
  cross join keyed
  order by joined.ordinal
`;

let cached: { key: string; index: CorpusIndex; source: "neon" | "bundle" } | null = null;

function asPath(value: string[] | null): string[] {
  return Array.isArray(value) ? value.map((item) => String(item)) : [];
}

function toRow(row: CorpusRow): CorpusIndexRow {
  return {
    sectionId: row.section_id,
    sectionKey: row.section_key,
    citationLabel: row.citation_label,
    heading: row.heading,
    path: asPath(row.path),
    documentSlug: row.document_slug,
    documentTitle: row.document_title,
    documentCorpus: row.document_corpus,
    sourceUrl: row.source_url,
    sourceAnchor: row.source_anchor,
    sectionContent: row.content ?? "",
    ordinal: row.ordinal,
  };
}

/** Read-only corpus load. The index is reused while the edition key is unchanged. */
export async function loadHybridCorpusIndex(): Promise<CorpusIndex> {
  if (bundledCorpusEnabled()) {
    if (cached?.source === "bundle") return cached.index;
    const result = await queryBundledCorpus<CorpusRow>(CORPUS_SQL);
    const key = result.rows[0]?.edition_key ?? ":0";
    const index = buildCorpusIndex(result.rows.map(toRow));
    cached = { key, index, source: "bundle" };
    return index;
  }
  const result = await db.query<CorpusRow>(CORPUS_SQL);
  const key = result.rows[0]?.edition_key ?? ":0";
  if (cached?.source === "neon" && cached.key === key) return cached.index;
  const index = buildCorpusIndex(result.rows.map(toRow));
  cached = { key, index, source: "neon" };
  return index;
}

export function resetHybridCorpusIndexCacheForTest(): void {
  cached = null;
}
