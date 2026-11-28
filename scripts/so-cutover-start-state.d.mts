export const OLD_PACK_GIT: string;
export const OLD_PACK_SHA256: string;
export const FIXED_PACK_SHA256: string;
export const OLD_PACK_SECTIONS_SHA256: string;
export const PRIOR_EDITION_LABEL: string;
export const FIXED_PRIOR_EDITION_LABEL: string;
export const REHEARSE_RECEIPT_NAME: string;

export type PackChunk = { section_key: string; chunk_index: number; content: string };

export type OldPackSection = {
  section_key: string;
  heading: string;
  path: string[];
  content: string;
  id?: string;
};

export type OldPackBaseline = {
  packGit: string | null;
  packSha256: string;
  slug: string;
  edition: string;
  sectionCount: number;
  chunkCount: number;
  sections: OldPackSection[];
  chunks: PackChunk[];
};

export type LiveChunk = { section_id?: string; chunk_index?: number; content?: string };

export type LiveCorpus = {
  documents: Array<{ slug: string; edition: string; source_checksum: string }>;
  sections: OldPackSection[];
  chunks: LiveChunk[];
};

export type RehearseReceipt = {
  status?: string;
  candidateSha256?: string;
  backupSha256?: string;
  backupPath?: string;
};

export function baselineFromPack(pack: { edition: string; sections: Array<{ section_key: string; heading: string; path: string[]; content: string; draftChunks: Array<{ chunkIndex: number; content: string }> }> }, packSha256: string, packGit?: string | null): OldPackBaseline;
export function serialiseBaseline(baseline: OldPackBaseline): string;
export function loadOldPackBaseline(raw?: Buffer | string): OldPackBaseline;
export function assertStartingCorpus(live: LiveCorpus, baseline: OldPackBaseline): void;
export function assertRehearseInterlock(input: {
  candidateSha256: string;
  receipt: RehearseReceipt | null;
  backup: { format?: string; candidateSha256?: string } | null;
  backupSha256: string | null;
  allowUnrehearsed?: boolean;
}): void;
