import expectedJson from "@/data/corpus-snapshot/expected.json";

export type ExpectedSnapshot = {
  documents: number;
  sections: number;
  chunks: number;
  standingOrders: {
    edition: string;
    sections: number;
    chunks: number;
    packSha256: string;
    source: string;
  };
  speakersRulings: {
    edition: string;
    sections: number;
    chunks: number;
    slug: string;
  };
};

export const EXPECTED_SNAPSHOT = expectedJson as ExpectedSnapshot;

export type CorpusCounts = {
  documents: number;
  sections: number;
  chunks: number;
  standingOrdersSections: number;
  standingOrdersChunks: number;
  speakersRulingsSections: number;
  speakersRulingsChunks: number;
};

export function countsMatchExpected(counts: CorpusCounts, expected: ExpectedSnapshot = EXPECTED_SNAPSHOT): boolean {
  return counts.documents === expected.documents
    && counts.sections === expected.sections
    && counts.chunks === expected.chunks
    && counts.standingOrdersSections === expected.standingOrders.sections
    && counts.standingOrdersChunks === expected.standingOrders.chunks
    && counts.speakersRulingsSections === expected.speakersRulings.sections
    && counts.speakersRulingsChunks === expected.speakersRulings.chunks;
}
