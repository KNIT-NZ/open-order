/**
 * Offline retrieval-recall comparison.
 *
 * Retrieval only. No model call, no network call, and no question text in the output.
 *
 *   node --import tsx scripts/recall-harness.ts --selector off
 *   node --import tsx scripts/recall-harness.ts --selector b1
 *   node --import tsx scripts/recall-harness.ts --selector b2
 *   node --import tsx scripts/recall-harness.ts --selector b3
 *
 * Selectors default off. b1 also needs OPEN_ORDER_HYBRID_RETRIEVAL=1 on the answer route.
 * This script passes the selector in directly and does not read those variables.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildCorpusIndex,
  collectRecallCandidates,
  type CorpusIndex,
  type CorpusIndexRow,
} from "../lib/ai/hybrid-retrieval";
import {
  extraModelCallsPerQuestion,
  recallSelectionFor,
  type RecallSelectorName,
} from "../lib/ai/recall-selectors";
import {
  syntheticRecallCases,
  syntheticRecallSections,
  syntheticSpeakersRulingCount,
  type RecallGridCase,
} from "./recall/synthetic-recall-grid";

const PROBE_LIMIT = 24;
const STANDING_PACK = fileURLToPath(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url));

export type RecallCorpusCount = {
  corpus: string;
  sections: number;
  questions: number;
  inCands: number;
  recall: number;
  candidateSetSizeSum: number;
  candidateSetSizeMax: number;
  relatedNotGoverning: number;
};

export type RecallHarnessReport = {
  selector: RecallSelectorName;
  modelCalls: number;
  extraModelCallsPerQuestion: number;
  verifyCallCap: number;
  corpora: RecallCorpusCount[];
};

type Probe = {
  question: string;
  baselineIds: string[];
  governingId: string;
  relatedIds: string[];
};

type PackSection = {
  section_key: string;
  citation_label: string;
  heading: string | null;
  path: string[] | null;
  content: string | null;
  source_url: string | null;
  source_anchor: string | null;
  ordinal?: number;
};

type PackFile = {
  slug?: string;
  document?: { title?: string };
  sections?: PackSection[];
};

let syntheticIndex: CorpusIndex | null = null;
let standingIndex: CorpusIndex | null = null;

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function synthetic(): CorpusIndex {
  if (!syntheticIndex) syntheticIndex = buildCorpusIndex(syntheticRecallSections());
  return syntheticIndex;
}

function standingRows(): CorpusIndexRow[] {
  const pack = JSON.parse(readFileSync(STANDING_PACK, "utf8")) as PackFile;
  const title = pack.document?.title ?? "Standing Orders";
  const slug = pack.slug ?? "standing-orders";
  return (pack.sections ?? []).map((row) => ({
    sectionId: row.section_key,
    sectionKey: row.section_key,
    citationLabel: row.citation_label,
    heading: row.heading,
    path: Array.isArray(row.path) ? row.path.map((item) => String(item)) : [],
    documentSlug: slug,
    documentTitle: title,
    documentCorpus: "standing_orders",
    sourceUrl: row.source_url,
    sourceAnchor: row.source_anchor,
    sectionContent: row.content ?? "",
    ordinal: row.ordinal,
  }));
}

function standing(): CorpusIndex {
  if (!standingIndex) standingIndex = buildCorpusIndex(standingRows());
  return standingIndex;
}

function summarize(corpus: string, sections: number, hits: Array<{ inCands: boolean; size: number; related: number }>): RecallCorpusCount {
  const inCands = hits.reduce((sum, hit) => sum + (hit.inCands ? 1 : 0), 0);
  const relatedNotGoverning = hits.reduce((sum, hit) => sum + hit.related, 0);
  const candidateSetSizeSum = hits.reduce((sum, hit) => sum + hit.size, 0);
  const candidateSetSizeMax = hits.reduce((max, hit) => Math.max(max, hit.size), 0);
  return {
    corpus,
    sections,
    questions: hits.length,
    inCands,
    recall: hits.length === 0 ? 0 : round4(inCands / hits.length),
    candidateSetSizeSum,
    candidateSetSizeMax,
    relatedNotGoverning,
  };
}

function scoreProbe(index: CorpusIndex, selector: RecallSelectorName, probe: Probe): { inCands: boolean; size: number; related: number } {
  const retrieved = collectRecallCandidates({
    question: probe.question,
    plan: undefined,
    index,
    baselineIds: probe.baselineIds,
    selection: recallSelectionFor(selector),
  });
  const ids = new Set(retrieved.candidates.map((candidate) => candidate.sectionId));
  return {
    inCands: ids.has(probe.governingId),
    size: retrieved.candidates.length,
    related: probe.relatedIds.filter((id) => ids.has(id)).length,
  };
}

function scoreCase(index: CorpusIndex, selector: RecallSelectorName, item: RecallGridCase): { inCands: boolean; size: number; related: number } {
  const retrieved = collectRecallCandidates({
    question: item.question,
    plan: item.plan,
    index,
    baselineIds: item.baselineIds,
    selection: recallSelectionFor(selector),
  });
  const ids = new Set(retrieved.candidates.map((candidate) => candidate.sectionId));
  return {
    inCands: ids.has(item.governingId),
    size: retrieved.candidates.length,
    related: item.relatedIds.filter((id) => ids.has(id)).length,
  };
}

function citationProbes(index: CorpusIndex): Probe[] {
  const ordered = [...index.sections].sort((left, right) => left.sectionId < right.sectionId ? -1 : left.sectionId > right.sectionId ? 1 : 0);
  const ready = ordered.flatMap((section) => {
    const neighbors = section.explicitNeighborIds.filter((id) => id !== section.sectionId && index.byId.has(id));
    const governingId = neighbors[0];
    if (!governingId) return [];
    return [{
      question: "kivvelprobe",
      baselineIds: [section.sectionId],
      governingId,
      relatedIds: neighbors.slice(1),
      fanout: neighbors.length,
    }];
  });
  ready.sort((left, right) => right.fanout - left.fanout || (left.baselineIds[0] < right.baselineIds[0] ? -1 : left.baselineIds[0] > right.baselineIds[0] ? 1 : 0));
  return ready.slice(0, PROBE_LIMIT).map((probe) => ({
    question: probe.question,
    baselineIds: probe.baselineIds,
    governingId: probe.governingId,
    relatedIds: probe.relatedIds,
  }));
}

function headingProbes(index: CorpusIndex): Probe[] {
  const baselineId = [...index.sections].sort((left, right) => left.sectionId < right.sectionId ? -1 : left.sectionId > right.sectionId ? 1 : 0)[0]?.sectionId;
  if (!baselineId) return [];
  const probes: Probe[] = [];
  for (const section of index.sections) {
    if (section.sectionId === baselineId) continue;
    const heading = String(section.result.heading ?? "").replace(/\s+/g, " ").trim();
    if (heading.split(" ").filter((token) => token.length >= 2).length < 2) continue;
    probes.push({
      question: heading,
      baselineIds: [baselineId],
      governingId: section.sectionId,
      relatedIds: [],
    });
    if (probes.length >= PROBE_LIMIT) break;
  }
  return probes;
}

export function runRecallHarness(selector: RecallSelectorName): RecallHarnessReport {
  const selection = recallSelectionFor(selector);
  const gridIndex = synthetic();
  const gridSections = syntheticRecallSections();
  const cases = syntheticRecallCases();
  const gridHits = cases.map((item) => scoreCase(gridIndex, selector, item));
  const rulingCases = cases.filter((item) => item.corpus === "speakers_rulings");
  const rulingHits = rulingCases.map((item) => scoreCase(gridIndex, selector, item));
  const orders = standing();
  const orderHits = [
    ...citationProbes(orders).map((probe) => scoreProbe(orders, selector, probe)),
    ...headingProbes(orders).map((probe) => scoreProbe(orders, selector, probe)),
  ];
  return {
    selector,
    modelCalls: 0,
    extraModelCallsPerQuestion: extraModelCallsPerQuestion(selection),
    verifyCallCap: 1,
    corpora: [
      summarize("synthetic_grid", gridIndex.n, gridHits),
      summarize("standing_orders", orders.n, orderHits),
      summarize("speakers_rulings", syntheticSpeakersRulingCount(gridSections), rulingHits),
    ],
  };
}

function readSelector(argv: readonly string[]): RecallSelectorName | "all" {
  const index = argv.indexOf("--selector");
  const value = index >= 0 ? argv[index + 1] : "";
  if (value === "all" || value === "off" || value === "b1" || value === "b2" || value === "b3") return value;
  throw new Error("pass --selector off|b1|b2|b3|all");
}

function main(): void {
  const name = readSelector(process.argv);
  const reports = name === "all"
    ? (["off", "b1", "b2", "b3"] as const).map((selector) => runRecallHarness(selector))
    : [runRecallHarness(name)];
  process.stdout.write(`${JSON.stringify(name === "all" ? { reports } : reports[0], null, 2)}\n`);
}

const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry && entry === fileURLToPath(import.meta.url)) main();
