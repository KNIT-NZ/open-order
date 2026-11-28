export const OLD_PACK_GIT: string;
export const OLD_PACK_SHA256: string;
export const FIXED_PACK_SHA256: string;
export const OLD_PACK_SECTIONS_SHA256: string;
export const PRIOR_EDITION_LABEL: string;
export const FIXED_PRIOR_EDITION_LABEL: string;
export const REHEARSE_RECEIPT_NAME: string;
export const UNREHEARSED_WARNING: string;
export const REHEARSAL_MAX_AGE_MS: number;
export const EXCLUDED_DB_COLUMNS: { documents: string[]; sections: string[]; chunks: string[] };

export type PackChunk = { section_key: string; chunk_index: number; token_count_est: number; content: string };
export type OldPackSection = {
  section_key: string;
  section_type: string;
  citation_label: string;
  ordinal: number;
  path: string[];
  source_locator: string | null;
  source_url: string;
  source_anchor: string | null;
  heading: string;
  content: string;
  content_markdown: string;
  metadata: Record<string, unknown>;
  parent_section_id: string | null;
  id?: string;
  document_id?: string;
};
export type BaselineDocument = {
  slug: string;
  title: string;
  corpus: string;
  source_type: string;
  source_url: string;
  edition: string;
  language?: string;
  corpus?: string;
  metadata: Record<string, unknown>;
  id?: string;
  source_checksum?: string;
};
export type OldPackBaseline = {
  packGit: string | null;
  packSha256: string;
  slug: string;
  edition: string;
  sectionCount: number;
  chunkCount: number;
  document: BaselineDocument | null;
  sections: OldPackSection[];
  chunks: PackChunk[];
};
export type LiveChunk = { section_id?: string; chunk_index?: number; content?: string; token_count_est?: number };
export type LiveCorpus = {
  documents: Array<BaselineDocument & { source_checksum: string }>;
  sections: OldPackSection[];
  chunks: LiveChunk[];
};
export type DatabaseFingerprint = { systemIdentifier: string; database: string; hostSha256: string };
export type RehearseReceipt = {
  status?: string;
  candidateSha256?: string;
  backupSha256?: string;
  backupPath?: string;
  rehearsedAt?: string;
  databaseFingerprint?: DatabaseFingerprint;
};

export function sameValue(actual: unknown, expected: unknown): boolean;
export function documentFromProvenance(document: { slug: string; title: string; corpus: string; sourceType: string; sourceUrl: string; edition: string; language: string; metadata: Record<string, unknown> }): BaselineDocument;
export function loaderDocument(provenance: { edition: string; candidateSha256: string; wordSha256: string; sourceManifestSha256: string; document: { slug: string; title: string; sourceType: string; sourceUrl: string } }, officialEffectiveDate: string, priorEdition?: string): BaselineDocument & { source_checksum: string; published_date: null; metadata: Record<string, unknown> };
export function applyHistoricalLoader(previous: Record<string, unknown>, provenance: { edition: string; candidateSha256: string; wordSha256: string; sourceManifestSha256: string; document: { slug: string; title: string; sourceType: string; sourceUrl: string } }, pack: { officialEffectiveDate: string }, priorEdition?: string): BaselineDocument & { id?: string; source_checksum: string; published_date: null; language?: string; metadata: Record<string, unknown> & { priorEdition: string } };
export function compareCorpus(live: LiveCorpus, baseline: OldPackBaseline): { mismatches: Array<{ message: string; key: string | null; actual?: unknown }>; sampleKeys: string[]; counts: Record<string, { expected: number; actual: number }> };
export function baselineFromPack(pack: { edition: string; sections: Array<OldPackSection & { draftChunks: Array<{ chunkIndex: number; tokenCountEst: number; content: string }> }> }, packSha256: string, packGit?: string | null, document?: BaselineDocument | null): OldPackBaseline;
export function serialiseBaseline(baseline: OldPackBaseline): string;
export function loadOldPackBaseline(raw?: Buffer | string): OldPackBaseline;
export function assertStartingCorpus(live: LiveCorpus, baseline: OldPackBaseline): void;
export function databaseFingerprint(row: { system_identifier?: string; database?: string; host?: string; port?: string | number }): DatabaseFingerprint;
export function assertRehearseInterlock(input: {
  candidateSha256: string;
  receipt: RehearseReceipt | null;
  backup: { format?: string; candidateSha256?: string } | null;
  backupSha256: string | null;
  fingerprint?: DatabaseFingerprint | null;
  now?: number;
  allowUnrehearsed?: boolean;
}): void;
export function parseCutoverArgs(argv: string[]): { mode: string; candidatePath: string; backupPath: string | undefined; allowUnrehearsed: boolean };
