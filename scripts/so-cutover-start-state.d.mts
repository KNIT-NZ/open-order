export const OLD_PACK_GIT: string;
export const OLD_PACK_SHA256: string;
export const OLD_PACK_SECTIONS_SHA256: string;
export const PRIOR_EDITION_LABEL: string;

export type OldPackSection = {
  section_key: string;
  heading: string;
  path: string[];
  content: string;
};

export type OldPackBaseline = {
  packGit: string;
  packSha256: string;
  slug: string;
  edition: string;
  sectionCount: number;
  chunkCount: number;
  sections: OldPackSection[];
};

export type LiveCorpus = {
  documents: Array<{ slug: string; edition: string; source_checksum: string }>;
  sections: OldPackSection[];
  chunks: unknown[];
};

export function loadOldPackBaseline(raw?: Buffer | string): OldPackBaseline;
export function assertStartingCorpus(live: LiveCorpus, baseline: OldPackBaseline): void;
