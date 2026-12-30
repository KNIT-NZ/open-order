import type { CorpusIndexRow, PlannerQueryInput } from "../../lib/ai/hybrid-retrieval";

/**
 * Invented retrieval cases. Provision numbers here are not taken from any
 * failure write-up. Nothing in this file is a user question.
 */

export type RecallGridCorpus = "standing_orders" | "speakers_rulings";

export type RecallGridCase = {
  id: string;
  corpus: RecallGridCorpus;
  question: string;
  plan?: PlannerQueryInput;
  baselineIds: string[];
  governingId: string;
  relatedIds: string[];
};

const FILLER_COUNT = 420;

function times(word: string, count: number): string {
  return Array.from({ length: count }, () => word).join(" ");
}

function section(input: {
  sectionId: string;
  citationLabel: string;
  heading: string;
  documentCorpus?: RecallGridCorpus;
  sectionContent: string;
}): CorpusIndexRow {
  const documentCorpus = input.documentCorpus ?? "standing_orders";
  return {
    sectionId: input.sectionId,
    sectionKey: input.sectionId,
    citationLabel: input.citationLabel,
    heading: input.heading,
    path: ["Synthetic"],
    documentSlug: documentCorpus === "speakers_rulings" ? "synthetic-rulings" : "synthetic-orders",
    documentTitle: documentCorpus === "speakers_rulings" ? "Synthetic Rulings" : "Synthetic Orders",
    documentCorpus,
    sourceUrl: null,
    sourceAnchor: null,
    sectionContent: input.sectionContent,
  };
}

function fillers(): CorpusIndexRow[] {
  return Array.from({ length: FILLER_COUNT }, (_, index) => section({
    sectionId: `fill-${index}`,
    citationLabel: `Note F${index}`,
    heading: `Filler ${index}`,
    sectionContent: `filleritem${index} remains unused in this synthetic note.`,
  }));
}

function windowSections(): CorpusIndexRow[] {
  const queryA = ["brindleoak", "cinderash"];
  const queryB = ["larkenspur", "mosskeel"];
  const pair = (words: string[], count: number) => words.map((word) => times(word, count)).join(" ");
  const distractorsA = Array.from({ length: 12 }, (_, index) => section({
    sectionId: `win-a-${index}`,
    citationLabel: `Item WA${index}`,
    heading: `Rank lane ${index}`,
    sectionContent: pair(queryA, 40 - index),
  }));
  const leadersB = Array.from({ length: 6 }, (_, index) => section({
    sectionId: `win-b-${index}`,
    citationLabel: `Item WB${index}`,
    heading: `Side lane ${index}`,
    sectionContent: pair(queryB, 24 - (index * 2)),
  }));
  const governing = section({
    sectionId: "so-750",
    citationLabel: "SO 750",
    heading: "Sealed ledger",
    sectionContent: `${pair(queryA, 1)} ${pair(queryB, 2)} ${times("paddingtoken", 24)}`,
  });
  return [...distractorsA, ...leadersB, governing];
}

function adjacentSections(): CorpusIndexRow[] {
  const pair = (count: number) => `${times("quartzvine", count)} ${times("pelicant", count)}`;
  const distractors = Array.from({ length: 12 }, (_, index) => section({
    sectionId: `adj-d-${index}`,
    citationLabel: `Item AD${index}`,
    heading: `Side note ${index}`,
    sectionContent: pair(30 - index),
  }));
  return [
    ...distractors,
    section({
      sectionId: "so-800",
      citationLabel: "SO 800",
      heading: "Quartz rule",
      sectionContent: pair(48),
    }),
    section({
      sectionId: "so-801",
      citationLabel: "SO 801",
      heading: "Neighbouring note",
      sectionContent: `${pair(1)} ${times("paddingtoken", 30)}`,
    }),
  ];
}

export function syntheticRecallSections(): CorpusIndexRow[] {
  return [
    section({
      sectionId: "sr-720-1",
      citationLabel: "SR 720/1",
      heading: "Quorum bell",
      documentCorpus: "speakers_rulings",
      sectionContent: "violetquill The attendant rings the quorum bell. See Standing Order 720 and Standing Order 721.",
    }),
    section({
      sectionId: "so-720",
      citationLabel: "SO 720",
      heading: "Ledger seal",
      sectionContent: "The ledger is sealed when the sitting closes for the night.",
    }),
    section({
      sectionId: "so-721",
      citationLabel: "SO 721",
      heading: "Gallery notice",
      sectionContent: "A notice is posted for the gallery before the doors open.",
    }),
    section({
      sectionId: "so-770",
      citationLabel: "SO 770",
      heading: "closure motion",
      sectionContent: "The question is put at once.",
    }),
    section({
      sectionId: "so-790",
      citationLabel: "SO 790",
      heading: "Amber latch",
      sectionContent: `${times("amberlatch", 12)} ${times("spool", 12)} The latch holds the spool.`,
    }),
    section({
      sectionId: "so-791",
      citationLabel: "SO 791",
      heading: "Amber spare",
      sectionContent: "amberlatch spool sits on the spare shelf.",
    }),
    ...windowSections(),
    ...adjacentSections(),
    ...fillers(),
  ];
}

const BASELINE = ["fill-0"];

export function syntheticRecallCases(): RecallGridCase[] {
  return [
    {
      id: "grid-ruling-cite",
      corpus: "speakers_rulings",
      question: "violetquill",
      baselineIds: ["sr-720-1"],
      governingId: "so-720",
      relatedIds: ["so-721"],
    },
    {
      id: "grid-empty-lexical",
      corpus: "standing_orders",
      question: "amberlatch spool",
      baselineIds: [],
      governingId: "so-790",
      relatedIds: ["so-791"],
    },
    {
      id: "grid-concept-heading",
      corpus: "standing_orders",
      question: "may debate finish early",
      plan: { situation: { setting: "closure motion" } },
      baselineIds: BASELINE,
      governingId: "so-770",
      relatedIds: [],
    },
    {
      id: "grid-wide-window",
      corpus: "standing_orders",
      question: "brindleoak cinderash",
      plan: { searchQueries: ["brindleoak cinderash", "larkenspur mosskeel"] },
      baselineIds: BASELINE,
      governingId: "so-750",
      relatedIds: [],
    },
    {
      id: "grid-adjacent-order",
      corpus: "standing_orders",
      question: "quartzvine pelicant",
      baselineIds: BASELINE,
      governingId: "so-800",
      relatedIds: ["so-801"],
    },
  ];
}

export function syntheticSpeakersRulingCount(sections: readonly CorpusIndexRow[]): number {
  return sections.filter((row) => row.documentCorpus === "speakers_rulings").length;
}
