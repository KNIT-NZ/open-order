import { CLOSED_CLASS } from "@/lib/closed-class.js";
import { CONCEPT_REGISTRY } from "@/lib/concept-registry";
import { stem } from "@/lib/procedural-mechanisms";
import type { ProceduralSearchResult } from "@/lib/procedural-search";
import rawParams from "./hybrid-retrieval-params.json";
import { buildSourceVerifyPrompt, sourceVerifySystemPrompt } from "./hybrid-retrieval-prompt";
import type { HybridGuardFn } from "./hybrid-retrieval-guards";
import {
  buildGranteeAttestationBundle,
  governingCheckEnabled,
  type GranteeAttestationBundle,
} from "./governing-check";
import {
  B3_MAX_VERIFY_CANDIDATES,
  RECALL_OFF,
  type RecallSelection,
} from "./recall-selectors";

export type HybridRetrievalParams = {
  schemaVersion: number;
  minTokenLen: number;
  headingWeight: number;
  pathWeight: number;
  bodyWeight: number;
  bm25K1: number;
  bm25B: number;
  minMatchedIdf: number;
  minIdfCoverage: number;
  highIdfFloorBypass: number;
  maxPlannerQueries: number;
  perQueryTopN: number;
  citationSeedCount: number;
  maxCitationNeighborsPerSeed: number;
  maxCitationAdded: number;
  maxVerifyCandidates: number;
  maxCandidateChars: number;
  minQuoteChars: number;
  maxQuoteChars: number;
  maxNewAdmissions: number;
  maxExtraRequests: number;
  verifyTemperature: number;
  verifyTimeoutMs: number;
  minDeadlineReserveMs: number;
  perHeadingCap: number;
  perQuerySeedQuota: number;
  adjacentOrderEdge: boolean;
  rankCitationNeighborsByBm25: boolean;
  quoteLengthCapParam: "maxCandidateChars" | "maxQuoteChars";
  excerptCandidates: boolean;
};

export const HYBRID_RETRIEVAL_PARAMS: HybridRetrievalParams = Object.freeze({
  ...rawParams,
  quoteLengthCapParam: rawParams.quoteLengthCapParam === "maxQuoteChars" ? "maxQuoteChars" : "maxCandidateChars",
});

export type CorpusIndexRow = {
  sectionId: string;
  sectionKey: string;
  citationLabel: string;
  heading: string | null;
  path: string[];
  documentSlug: string;
  documentTitle: string;
  documentCorpus: string;
  sourceUrl: string | null;
  sourceAnchor: string | null;
  sectionContent: string;
  ordinal?: number;
};

export type IndexedSection = {
  sectionId: string;
  tf: ReadonlyMap<string, number>;
  dl: number;
  normLen: number;
  explicitNeighborIds: readonly string[];
  adjacentNeighborIds: readonly string[];
  result: ProceduralSearchResult;
};

export type CorpusIndex = {
  sections: readonly IndexedSection[];
  byId: ReadonlyMap<string, IndexedSection>;
  df: ReadonlyMap<string, number>;
  n: number;
  avgdl: number;
  oovIdf: number;
  params: HybridRetrievalParams;
};

export type PlannerQueryInput = {
  searchQueries?: readonly string[];
  salientTerms?: readonly string[];
  situation?: {
    action?: string;
    decisionQuestion?: string;
    evidenceQueries?: readonly string[];
    setting?: string;
    actor?: string;
  } | null;
};

export type HybridRetrievalOrigin = "seed" | "explicit-edge" | "adjacency" | "bm25-neighbour";

export type RankedHybridCandidate = {
  sectionId: string;
  citationLabel: string;
  heading: string | null;
  path: string[];
  bm25: number;
  matchedIdf: number;
  idfCoverage: number;
  origin: HybridRetrievalOrigin;
  seedRank: number | null;
  explicit: boolean;
  result: ProceduralSearchResult;
};

export type VerifyAssessment = {
  id: string;
  operativeRuleQuote: string;
  actorInRule: string | null;
  actionInRule: string | null;
  forumInRule: string | null;
  governsDirectly: boolean;
  scopeMismatchReason: string | null;
};

export type VerifyResponse = {
  forumCheck: "parliamentary_procedure" | "other_body" | "non_procedural";
  forumMismatchReason: string | null;
  assessments: VerifyAssessment[];
};

export type HybridCandidateOutcome = {
  sectionId: string;
  citationLabel: string;
  admitted: boolean;
  reason: string;
};

/** Whether source.verify was not asked, skipped, finished, or attempted and failed. */
export type HybridVerifyStatus = "not_run" | "skipped" | "completed" | "failed";

export type HybridRetrievalReport = {
  clearedFloor: boolean;
  queryCount: number;
  hybridCount: number;
  citationCount: number;
  candidateCount: number;
  verifyCalls: number;
  admittedCount: number;
  skippedReason: string | null;
  /** Not copied into streamed diagnostics. */
  verifyStatus: HybridVerifyStatus;
  candidateLabels: string[];
  admittedLabels: string[];
  outcomes: HybridCandidateOutcome[];
};

export type HybridRetrievalResult = {
  authorities: ProceduralSearchResult[];
  newAdmissions: ProceduralSearchResult[];
  report: HybridRetrievalReport;
  attestations?: ReadonlyMap<string, GranteeAttestationBundle>;
};

export type HybridModelRequest = {
  task: "source.verify";
  systemInstruction: string;
  prompt: string;
  temperature: number;
  timeoutMs: number;
};

const SO_LABEL = /^SO\s+(\d+[A-Z]{0,2})$/i;
const SR_LABEL = /^(?:SR\s+)?(\d{1,3}\/\d{1,2})$/i;

export function tokenizeCorpusText(text: string, minTokenLen = HYBRID_RETRIEVAL_PARAMS.minTokenLen): string[] {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= minTokenLen && !CLOSED_CLASS.has(word))
    .map((word) => stem(word))
    .filter((word) => word.length >= minTokenLen && !CLOSED_CLASS.has(word));
}

export function normalizeWhitespace(text: string): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

export function truncateAtSentenceBoundary(text: string, maxChars: number): string {
  const normalized = normalizeWhitespace(text);
  if (maxChars <= 0) return "";
  if (normalized.length <= maxChars) return normalized;
  const window = normalized.slice(0, maxChars);
  let cut = -1;
  for (let index = window.length - 1; index >= 0; index -= 1) {
    const char = window[index];
    if (char !== "." && char !== "!" && char !== "?") continue;
    if (index === window.length - 1 || window[index + 1] === " ") {
      cut = index + 1;
      break;
    }
  }
  if (cut >= 16) return window.slice(0, cut).trim();
  return window.trim();
}

function quoteCap(params: HybridRetrievalParams): number {
  return params.quoteLengthCapParam === "maxCandidateChars" ? params.maxCandidateChars : params.maxQuoteChars;
}

export function verifyOperativeQuote(
  quote: string,
  presentedText: string,
  params: HybridRetrievalParams = HYBRID_RETRIEVAL_PARAMS,
): boolean {
  const normalizedQuote = normalizeWhitespace(quote);
  const normalizedText = normalizeWhitespace(presentedText);
  const cap = quoteCap(params);
  if (normalizedQuote.length < params.minQuoteChars || normalizedQuote.length > cap) return false;
  return normalizedText.includes(normalizedQuote);
}

function presentSectionText(content: string, params: HybridRetrievalParams): string {
  const normalized = normalizeWhitespace(content);
  if (!params.excerptCandidates) return normalized;
  return truncateAtSentenceBoundary(normalized, params.maxCandidateChars);
}

function headingKey(heading: string | null): string {
  return normalizeWhitespace(heading ?? "").toLowerCase();
}

function soKey(token: string): string {
  return `SO ${token.toUpperCase()}`;
}

function srKey(token: string): string {
  return `SR ${token}`;
}

function labelKeys(label: string): string[] {
  const text = normalizeWhitespace(label);
  const keys: string[] = [];
  const standing = SO_LABEL.exec(text);
  if (standing?.[1]) keys.push(soKey(standing[1]));
  const ruling = SR_LABEL.exec(text);
  if (ruling?.[1]) keys.push(srKey(ruling[1]));
  return keys;
}

export function citationKeys(text: string): string[] {
  const found: Array<{ index: number; key: string }> = [];
  const standing = /\b(?:Standing\s+Orders?|SO)\s+(\d+[A-Z]{0,2})\b/gi;
  const ruling = /\b(?:Speakers['’]?\s+Rulings?\s+|SR\s+)(\d{1,3}\/\d{1,2})\b/gi;
  for (const match of text.matchAll(standing)) {
    if (match.index === undefined || !match[1]) continue;
    found.push({ index: match.index, key: soKey(match[1]) });
  }
  for (const match of text.matchAll(ruling)) {
    if (match.index === undefined || !match[1]) continue;
    found.push({ index: match.index, key: srKey(match[1]) });
  }
  found.sort((left, right) => left.index - right.index || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  const keys: string[] = [];
  for (const item of found) {
    if (!keys.includes(item.key)) keys.push(item.key);
  }
  return keys;
}

function soParts(key: string): { n: number; suffix: string } | null {
  const match = /^SO (\d+)([A-Z]{0,2})$/.exec(key);
  if (!match?.[1]) return null;
  return { n: Number(match[1]), suffix: match[2] ?? "" };
}

function compareSectionId(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function toSearchResult(row: CorpusIndexRow): ProceduralSearchResult {
  const path = Array.isArray(row.path) ? row.path.map((item) => String(item)) : [];
  return {
    sectionId: row.sectionId,
    sectionKey: row.sectionKey,
    citationLabel: row.citationLabel,
    heading: row.heading,
    path,
    pathText: path.join(" > "),
    documentSlug: row.documentSlug,
    documentTitle: row.documentTitle,
    documentCorpus: row.documentCorpus,
    sourceUrl: row.sourceUrl,
    sourceAnchor: row.sourceAnchor,
    rank: 0,
    sectionRank: 0,
    pathRank: 0,
    bodyRank: 0,
    chunkRank: null,
    clusterSupportCount: 1,
    sectionContent: row.sectionContent,
    matchSignals: {
      exactSectionKeyMatch: false,
      exactCitationMatch: false,
      exactHeadingMatch: false,
      headingPhraseMatch: false,
      bodyPhraseMatch: false,
      pathPhraseMatch: false,
    },
  };
}

function addWeightedTokens(tf: Map<string, number>, text: string, weight: number, minTokenLen: number): number {
  let added = 0;
  for (const token of tokenizeCorpusText(text, minTokenLen)) {
    tf.set(token, (tf.get(token) ?? 0) + weight);
    added += weight;
  }
  return added;
}

function sectionText(row: CorpusIndexRow): string {
  return `${row.heading ?? ""}\n${(row.path ?? []).join(" ")}\n${row.sectionContent ?? ""}`;
}

function adjacentIdsFromKeys(keyToId: ReadonlyMap<string, string>): Map<string, string[]> {
  const adjacent = new Map<string, string[]>();
  const chain = [...keyToId.entries()]
    .flatMap(([key, sectionId]) => {
      const parts = soParts(key);
      return parts ? [{ key, sectionId, ...parts }] : [];
    })
    .sort((left, right) => left.n - right.n || (left.suffix < right.suffix ? -1 : left.suffix > right.suffix ? 1 : 0) || compareSectionId(left.sectionId, right.sectionId));
  const linkAdjacent = (leftId: string, rightId: string) => {
    const left = adjacent.get(leftId) ?? [];
    const right = adjacent.get(rightId) ?? [];
    if (!left.includes(rightId)) left.push(rightId);
    if (!right.includes(leftId)) right.push(leftId);
    adjacent.set(leftId, left);
    adjacent.set(rightId, right);
  };
  for (let index = 1; index < chain.length; index += 1) {
    const previous = chain[index - 1];
    const current = chain[index];
    if (!previous || !current) continue;
    if (Math.abs(current.n - previous.n) > 1) continue;
    linkAdjacent(previous.sectionId, current.sectionId);
  }
  return adjacent;
}

function keyToIdFromIndex(index: CorpusIndex): Map<string, string> {
  const keyToId = new Map<string, string>();
  for (const section of index.sections) {
    for (const key of labelKeys(section.result.citationLabel)) {
      if (!keyToId.has(key)) keyToId.set(key, section.sectionId);
    }
  }
  return keyToId;
}

export function buildCorpusIndex(
  rows: readonly CorpusIndexRow[],
  params: HybridRetrievalParams = HYBRID_RETRIEVAL_PARAMS,
): CorpusIndex {
  const drafts: Array<{
    sectionId: string;
    tf: Map<string, number>;
    dl: number;
    result: ProceduralSearchResult;
    ownKeys: string[];
    citeKeys: string[];
  }> = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const sectionId = String(row.sectionId ?? "");
    if (!sectionId || seen.has(sectionId)) continue;
    seen.add(sectionId);
    const tf = new Map<string, number>();
    let dl = 0;
    dl += addWeightedTokens(tf, row.heading ?? "", params.headingWeight, params.minTokenLen);
    dl += addWeightedTokens(tf, (row.path ?? []).join(" "), params.pathWeight, params.minTokenLen);
    dl += addWeightedTokens(tf, row.sectionContent ?? "", params.bodyWeight, params.minTokenLen);
    const result = toSearchResult({ ...row, sectionId, path: Array.isArray(row.path) ? [...row.path] : [] });
    drafts.push({
      sectionId,
      tf,
      dl,
      result,
      ownKeys: labelKeys(row.citationLabel),
      citeKeys: citationKeys(sectionText(row)),
    });
  }

  const n = drafts.length;
  const totalDl = drafts.reduce((sum, draft) => sum + draft.dl, 0);
  const avgdl = n > 0 ? totalDl / n : 1;
  const oovIdf = Math.log(n + 1) + 1;
  const df = new Map<string, number>();
  for (const draft of drafts) {
    for (const term of draft.tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
  }

  const keyToId = new Map<string, string>();
  for (const draft of drafts) {
    for (const key of draft.ownKeys) {
      if (!keyToId.has(key)) keyToId.set(key, draft.sectionId);
    }
  }

  const explicit = new Map<string, string[]>();
  const pushLink = (fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId) return;
    const list = explicit.get(fromId) ?? [];
    if (!list.includes(toId)) list.push(toId);
    explicit.set(fromId, list);
  };
  for (const draft of drafts) {
    for (const key of draft.citeKeys) {
      const target = keyToId.get(key);
      if (!target) continue;
      pushLink(draft.sectionId, target);
    }
  }

  const adjacent = params.adjacentOrderEdge ? adjacentIdsFromKeys(keyToId) : new Map<string, string[]>();

  const sections: IndexedSection[] = drafts.map((draft) => ({
    sectionId: draft.sectionId,
    tf: draft.tf,
    dl: draft.dl,
    normLen: 1 - params.bm25B + params.bm25B * (draft.dl / Math.max(1, avgdl)),
    explicitNeighborIds: explicit.get(draft.sectionId) ?? [],
    adjacentNeighborIds: adjacent.get(draft.sectionId) ?? [],
    result: draft.result,
  }));
  return {
    sections,
    byId: new Map(sections.map((section) => [section.sectionId, section])),
    df,
    n,
    avgdl,
    oovIdf,
    params,
  };
}

function termIdf(index: CorpusIndex, term: string): number {
  const df = index.df.get(term);
  if (df === undefined) return index.oovIdf;
  return Math.log((index.n + 1) / (df + 1)) + 1;
}

type SectionScore = { bm25: number; matchedIdf: number; idfCoverage: number; matchedTerms: number };

const MIN_BYPASS_MATCHED_TERMS = 2;

function scoreSection(section: IndexedSection, query: string, index: CorpusIndex): SectionScore {
  const params = index.params;
  const terms = [...new Set(tokenizeCorpusText(query, params.minTokenLen))];
  let bm25 = 0;
  let matchedIdf = 0;
  let matchedTerms = 0;
  let totalQueryIdf = 0;
  const k1 = params.bm25K1;
  for (const term of terms) {
    const idf = termIdf(index, term);
    totalQueryIdf += idf;
    const tf = section.tf.get(term) ?? 0;
    if (tf <= 0) continue;
    matchedTerms += 1;
    matchedIdf += idf;
    bm25 += idf * ((tf * (k1 + 1)) / (tf + k1 * section.normLen));
  }
  return {
    bm25,
    matchedIdf,
    matchedTerms,
    idfCoverage: totalQueryIdf > 0 ? matchedIdf / totalQueryIdf : 0,
  };
}

/** A high summed IDF clears the coverage floor only when more than one query term matched. */
export function clearsHybridFloor(
  score: { matchedIdf: number; idfCoverage: number; matchedTerms: number },
  params: HybridRetrievalParams = HYBRID_RETRIEVAL_PARAMS,
): boolean {
  if (score.matchedIdf >= params.minMatchedIdf && score.idfCoverage >= params.minIdfCoverage) return true;
  return params.highIdfFloorBypass > 0
    && score.matchedIdf >= params.highIdfFloorBypass
    && score.matchedTerms >= MIN_BYPASS_MATCHED_TERMS;
}

function sectionClearsFloor(score: SectionScore, params: HybridRetrievalParams): boolean {
  return clearsHybridFloor(score, params);
}

function isEmptySection(section: IndexedSection): boolean {
  return normalizeWhitespace(section.result.sectionContent).length === 0;
}

export function extractPlannerQueries(
  question: string,
  plan?: PlannerQueryInput | null,
  params: HybridRetrievalParams = HYBRID_RETRIEVAL_PARAMS,
): string[] {
  const situation = plan?.situation;
  const raw = [
    ...(plan?.searchQueries ?? []).slice(0, 3),
    (plan?.salientTerms ?? []).slice(0, 4).join(" "),
    situation?.action ?? "",
    situation?.decisionQuestion ?? "",
    ...(situation?.evidenceQueries ?? []).slice(0, 2),
    question,
  ];
  const seen = new Set<string>();
  const queries: string[] = [];
  for (const query of raw) {
    const text = normalizeWhitespace(query);
    if (!text) continue;
    const key = tokenizeCorpusText(text, params.minTokenLen).join(" ");
    if (seen.has(key)) continue;
    seen.add(key);
    queries.push(text);
    if (queries.length >= params.maxPlannerQueries) break;
  }
  return queries;
}

function toCandidate(
  section: IndexedSection,
  score: SectionScore,
  origin: HybridRetrievalOrigin,
  seedRank: number | null,
  explicit: boolean,
): RankedHybridCandidate {
  return {
    sectionId: section.sectionId,
    citationLabel: section.result.citationLabel,
    heading: section.result.heading,
    path: section.result.path,
    bm25: score.bm25,
    matchedIdf: score.matchedIdf,
    idfCoverage: score.idfCoverage,
    origin,
    seedRank,
    explicit,
    result: section.result,
  };
}

function rankQuery(
  index: CorpusIndex,
  query: string,
  baseline: ReadonlySet<string>,
): { kept: RankedHybridCandidate[]; cleared: boolean } {
  const params = index.params;
  const ranked: Array<{ section: IndexedSection; score: SectionScore }> = [];
  let cleared = false;
  for (const section of index.sections) {
    if (baseline.has(section.sectionId) || isEmptySection(section)) continue;
    const score = scoreSection(section, query, index);
    if (score.bm25 <= 0) continue;
    if (sectionClearsFloor(score, params)) cleared = true;
    ranked.push({ section, score });
  }
  ranked.sort((left, right) => right.score.bm25 - left.score.bm25 || compareSectionId(left.section.sectionId, right.section.sectionId));
  const kept: RankedHybridCandidate[] = [];
  const headings = new Map<string, number>();
  for (const item of ranked) {
    if (kept.length >= params.perQueryTopN) break;
    const key = headingKey(item.section.result.heading);
    if (key) {
      const count = headings.get(key) ?? 0;
      if (count >= params.perHeadingCap) continue;
      headings.set(key, count + 1);
    }
    kept.push(toCandidate(item.section, item.score, "seed", null, false));
  }
  return { kept, cleared };
}

function mergeQueryLists(lists: readonly RankedHybridCandidate[][], params: HybridRetrievalParams): { hybridList: RankedHybridCandidate[]; seedKept: number } {
  const seedBudget = Math.max(0, Math.min(params.maxVerifyCandidates, params.maxVerifyCandidates - params.maxCitationAdded));
  const hybridList: RankedHybridCandidate[] = [];
  const seen = new Set<string>();
  const headings = new Map<string, number>();
  const take = (item: RankedHybridCandidate | undefined): boolean => {
    if (!item || seen.has(item.sectionId)) return false;
    const key = headingKey(item.heading);
    if (key) {
      const count = headings.get(key) ?? 0;
      if (count >= params.perHeadingCap) return false;
      headings.set(key, count + 1);
    }
    seen.add(item.sectionId);
    hybridList.push(item);
    return true;
  };
  let seedKept = 0;
  for (let rank = 0; rank < params.perQuerySeedQuota; rank += 1) {
    for (const list of lists) {
      if (seedKept >= seedBudget) break;
      if (take(list[rank])) seedKept += 1;
    }
  }
  const maxLen = lists.reduce((max, list) => Math.max(max, list.length), 0);
  for (let rank = params.perQuerySeedQuota; rank < maxLen; rank += 1) {
    for (const list of lists) take(list[rank]);
  }
  return { hybridList, seedKept };
}

function citationSeedIds(hybridList: readonly RankedHybridCandidate[], baselineIds: readonly string[], params: HybridRetrievalParams): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  for (const candidate of hybridList.slice(0, params.citationSeedCount)) push(candidate.sectionId);
  for (const id of baselineIds) push(id);
  return ids;
}

function maxScoreAcrossQueries(section: IndexedSection, queries: readonly string[], index: CorpusIndex): SectionScore {
  let best: SectionScore = { bm25: 0, matchedIdf: 0, idfCoverage: 0, matchedTerms: 0 };
  for (const query of queries) {
    const score = scoreSection(section, query, index);
    if (score.bm25 > best.bm25) best = score;
  }
  return best;
}

type NeighborPoolItem = {
  section: IndexedSection;
  score: SectionScore;
  seedRank: number;
  explicit: boolean;
};

function betterNeighbor(next: NeighborPoolItem, prior: NeighborPoolItem): boolean {
  if (next.score.bm25 !== prior.score.bm25) return next.score.bm25 > prior.score.bm25;
  if (next.seedRank !== prior.seedRank) return next.seedRank < prior.seedRank;
  if (next.explicit !== prior.explicit) return next.explicit;
  return false;
}

function selectCitationNeighbors(
  index: CorpusIndex,
  queries: readonly string[],
  seedIds: readonly string[],
  blocked: ReadonlySet<string>,
  adjacentOverride?: ReadonlyMap<string, readonly string[]> | null,
): RankedHybridCandidate[] {
  const params = index.params;
  const adjacentOf = (section: IndexedSection): readonly string[] =>
    adjacentOverride?.get(section.sectionId) ?? section.adjacentNeighborIds;
  if (!params.rankCitationNeighborsByBm25) {
    const added: RankedHybridCandidate[] = [];
    const seen = new Set<string>();
    const headings = new Map<string, number>();
    for (let seedRank = 0; seedRank < seedIds.length; seedRank += 1) {
      const seedId = seedIds[seedRank];
      if (!seedId) continue;
      const seed = index.byId.get(seedId);
      if (!seed) continue;
      const neighborIds = [...seed.explicitNeighborIds, ...adjacentOf(seed)];
      let taken = 0;
      for (const neighborId of neighborIds) {
        if (taken >= params.maxCitationNeighborsPerSeed) break;
        if (added.length >= params.maxCitationAdded) return added;
        if (seen.has(neighborId) || blocked.has(neighborId)) continue;
        const neighbor = index.byId.get(neighborId);
        if (!neighbor || isEmptySection(neighbor)) continue;
        const score = maxScoreAcrossQueries(neighbor, queries, index);
        if (!sectionClearsFloor(score, params)) continue;
        const key = headingKey(neighbor.result.heading);
        if (key) {
          const count = headings.get(key) ?? 0;
          if (count >= params.perHeadingCap) continue;
          headings.set(key, count + 1);
        }
        seen.add(neighborId);
        taken += 1;
        const explicit = seed.explicitNeighborIds.includes(neighborId);
        added.push(toCandidate(neighbor, score, explicit ? "explicit-edge" : "adjacency", seedRank, explicit));
      }
    }
    return added;
  }

  const pooled: NeighborPoolItem[] = [];
  const seen = new Set<string>();
  for (let seedRank = 0; seedRank < seedIds.length; seedRank += 1) {
    const seedId = seedIds[seedRank];
    if (!seedId) continue;
    const seed = index.byId.get(seedId);
    if (!seed) continue;
    const considered = [
      ...seed.explicitNeighborIds.map((id) => ({ id, explicit: true })),
      ...adjacentOf(seed).map((id) => ({ id, explicit: false })),
    ];
    const fromSeed: NeighborPoolItem[] = [];
    const seenHere = new Set<string>();
    for (const item of considered) {
      if (blocked.has(item.id) || seen.has(item.id) || seenHere.has(item.id)) continue;
      const neighbor = index.byId.get(item.id);
      if (!neighbor || isEmptySection(neighbor)) continue;
      const score = maxScoreAcrossQueries(neighbor, queries, index);
      if (!sectionClearsFloor(score, params)) continue;
      const next: NeighborPoolItem = { section: neighbor, score, seedRank, explicit: item.explicit };
      const prior = fromSeed.find((entry) => entry.section.sectionId === item.id);
      if (!prior) {
        seenHere.add(item.id);
        fromSeed.push(next);
      } else if (betterNeighbor(next, prior)) {
        fromSeed[fromSeed.indexOf(prior)] = next;
      }
    }
    fromSeed.sort(compareNeighborPool);
    for (const item of fromSeed.slice(0, params.maxCitationNeighborsPerSeed)) {
      seen.add(item.section.sectionId);
      pooled.push(item);
    }
  }
  const kept: NeighborPoolItem[] = [];
  const headings = new Map<string, number>();
  for (const item of [...pooled].sort(compareNeighborPool)) {
    if (kept.length >= params.maxCitationAdded) break;
    const key = headingKey(item.section.result.heading);
    if (key) {
      const count = headings.get(key) ?? 0;
      if (count >= params.perHeadingCap) continue;
      headings.set(key, count + 1);
    }
    kept.push(item);
  }
  return kept.map((item) => toCandidate(
    item.section,
    item.score,
    item.explicit ? "bm25-neighbour" : "adjacency",
    item.seedRank,
    item.explicit,
  ));
}

function compareNeighborPool(left: NeighborPoolItem, right: NeighborPoolItem): number {
  return right.score.bm25 - left.score.bm25
    || left.seedRank - right.seedRank
    || Number(right.explicit) - Number(left.explicit)
    || compareSectionId(left.section.sectionId, right.section.sectionId);
}

export type HybridCandidateSet = {
  queries: string[];
  clearedFloor: boolean;
  hybridList: RankedHybridCandidate[];
  citationNeighbors: RankedHybridCandidate[];
  candidates: RankedHybridCandidate[];
  hybridCount: number;
  citationCount: number;
  seedKept: number;
};

const B3_EXTRA_QUERIES = 4;

function retrievalParamsFor(params: HybridRetrievalParams, selection: RecallSelection): HybridRetrievalParams {
  if (!selection.b3) return params;
  return { ...params, adjacentOrderEdge: true, maxVerifyCandidates: B3_MAX_VERIFY_CANDIDATES };
}

function conceptTriggers(question: string, plan: PlannerQueryInput | null | undefined): string {
  const situation = plan?.situation;
  return normalizeWhitespace([
    question,
    ...(plan?.searchQueries ?? []),
    ...(plan?.salientTerms ?? []),
    situation?.action ?? "",
    situation?.decisionQuestion ?? "",
    situation?.setting ?? "",
    situation?.actor ?? "",
    ...(situation?.evidenceQueries ?? []),
  ].join(" ")).toLowerCase();
}

/** B3 only. Base planner queries stay in front; concept and heading queries are appended. */
function expandPlannerQueries(
  question: string,
  plan: PlannerQueryInput | null | undefined,
  params: HybridRetrievalParams,
  index: CorpusIndex,
): string[] {
  const base = extractPlannerQueries(question, plan, params);
  const haystack = conceptTriggers(question, plan);
  const hayTokens = new Set(tokenizeCorpusText(haystack, params.minTokenLen));
  const additions: string[] = [];
  for (const concept of CONCEPT_REGISTRY) {
    const triggers = [...concept.aliases, ...(concept.plannerTriggers ?? []), ...concept.preferredQueries];
    const matched = triggers.some((trigger) => {
      const text = normalizeWhitespace(trigger).toLowerCase();
      return text.length > 0 && haystack.includes(text);
    });
    if (!matched) continue;
    additions.push(...concept.preferredQueries);
    for (const slot of concept.slots) additions.push(...(slot.headings ?? []));
  }
  const covered: string[] = [];
  for (const section of index.sections) {
    const heading = normalizeWhitespace(section.result.heading ?? "");
    if (!heading) continue;
    const tokens = tokenizeCorpusText(heading, params.minTokenLen);
    if (tokens.length < 2 || !tokens.every((token) => hayTokens.has(token))) continue;
    covered.push(heading);
  }
  covered.sort((left, right) => left.length - right.length || (left < right ? -1 : left > right ? 1 : 0));
  const seenHeadings = new Set<string>();
  for (const heading of covered) {
    const key = heading.toLowerCase();
    if (seenHeadings.has(key)) continue;
    seenHeadings.add(key);
    additions.push(heading);
    if (seenHeadings.size >= 2) break;
  }
  const seen = new Set(base.map((query) => tokenizeCorpusText(query, params.minTokenLen).join(" ")));
  const extra: string[] = [];
  for (const query of additions) {
    if (extra.length >= B3_EXTRA_QUERIES) break;
    const text = normalizeWhitespace(query);
    if (!text) continue;
    const key = tokenizeCorpusText(text, params.minTokenLen).join(" ");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    extra.push(text);
  }
  return extra.length === 0 ? base : [...base, ...extra];
}

function promoteExplicitSeeds(
  index: CorpusIndex,
  queries: readonly string[],
  baselineIds: readonly string[],
  hybridList: readonly RankedHybridCandidate[],
  params: HybridRetrievalParams,
): RankedHybridCandidate[] {
  const cap = params.maxCitationAdded;
  const promoted: RankedHybridCandidate[] = [];
  const seen = new Set<string>([...baselineIds, ...hybridList.map((candidate) => candidate.sectionId)]);
  const sources = [
    ...baselineIds,
    ...hybridList.slice(0, params.citationSeedCount).map((candidate) => candidate.sectionId),
  ];
  for (const sourceId of sources) {
    if (promoted.length >= cap) break;
    const source = index.byId.get(sourceId);
    if (!source) continue;
    for (const neighborId of source.explicitNeighborIds) {
      if (promoted.length >= cap) break;
      if (seen.has(neighborId)) continue;
      const neighbor = index.byId.get(neighborId);
      if (!neighbor || isEmptySection(neighbor)) continue;
      seen.add(neighborId);
      promoted.push(toCandidate(neighbor, maxScoreAcrossQueries(neighbor, queries, index), "seed", null, true));
    }
  }
  return promoted;
}

function originAdmissible(origin: HybridRetrievalOrigin, selection: RecallSelection): boolean {
  if (origin === "seed") return true;
  return selection.b1 && (origin === "explicit-edge" || origin === "bm25-neighbour");
}

export function retrieveHybridCandidates(input: {
  question: string;
  plan?: PlannerQueryInput | null;
  index: CorpusIndex;
  baselineIds?: readonly string[];
  selection?: RecallSelection;
}): HybridCandidateSet {
  const selection = input.selection ?? RECALL_OFF;
  const params = retrievalParamsFor(input.index.params, selection);
  const baselineIds = input.baselineIds ?? [];
  const baseline = new Set(baselineIds);
  const queries = selection.b3
    ? expandPlannerQueries(input.question, input.plan, input.index.params, input.index)
    : extractPlannerQueries(input.question, input.plan, input.index.params);
  const ranked = queries.map((query) => rankQuery(input.index, query, baseline));
  const clearedFloor = ranked.some((entry) => entry.cleared);
  const empty: HybridCandidateSet = {
    queries,
    clearedFloor,
    hybridList: [],
    citationNeighbors: [],
    candidates: [],
    hybridCount: 0,
    citationCount: 0,
    seedKept: 0,
  };
  const { hybridList, seedKept } = clearedFloor
    ? mergeQueryLists(ranked.map((entry) => entry.kept), params)
    : { hybridList: [] as RankedHybridCandidate[], seedKept: 0 };
  const promoted = selection.b2
    ? promoteExplicitSeeds(input.index, queries, baselineIds, hybridList, params)
    : [];
  if (!clearedFloor && promoted.length === 0) return empty;
  const blocked = new Set<string>([
    ...baselineIds,
    ...hybridList.map((candidate) => candidate.sectionId),
    ...promoted.map((candidate) => candidate.sectionId),
  ]);
  const adjacentOverride = selection.b3 && !input.index.params.adjacentOrderEdge
    ? adjacentIdsFromKeys(keyToIdFromIndex(input.index))
    : null;
  const citationNeighbors = selectCitationNeighbors(
    input.index,
    queries,
    citationSeedIds(hybridList, baselineIds, params),
    blocked,
    adjacentOverride,
  );
  const head = [...promoted, ...hybridList];
  const hybridSlots = Math.max(seedKept + promoted.length, Math.max(0, params.maxVerifyCandidates - citationNeighbors.length));
  const hybridSlice = head.slice(0, hybridSlots);
  const candidates = [...hybridSlice, ...citationNeighbors].slice(0, params.maxVerifyCandidates);
  const hybridCount = candidates.filter((candidate) => candidate.origin === "seed").length;
  const citationCount = candidates.filter((candidate) => candidate.origin !== "seed").length;
  return {
    queries,
    clearedFloor,
    hybridList,
    citationNeighbors,
    candidates,
    hybridCount,
    citationCount,
    seedKept,
  };
}

/** Candidate set the route would verify. An empty baseline stays empty unless selector B1 is on. */
export function collectRecallCandidates(input: {
  question: string;
  plan?: PlannerQueryInput | null;
  index: CorpusIndex;
  baselineIds?: readonly string[];
  selection?: RecallSelection;
}): HybridCandidateSet {
  const selection = input.selection ?? RECALL_OFF;
  const baselineIds = input.baselineIds ?? [];
  if (baselineIds.length === 0 && !selection.b1) {
    return {
      queries: [],
      clearedFloor: false,
      hybridList: [],
      citationNeighbors: [],
      candidates: [],
      hybridCount: 0,
      citationCount: 0,
      seedKept: 0,
    };
  }
  return retrieveHybridCandidates({ ...input, baselineIds, selection });
}

const FORUM_CHECKS = new Set(["parliamentary_procedure", "other_body", "non_procedural"]);

function readVerifyField(value: unknown, governing: boolean): string | null | undefined {
  if (!governing) return null;
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  return undefined;
}

export function parseVerifyResponse(value: unknown, governingCheck = governingCheckEnabled()): VerifyResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const forumCheck = record.forumCheck;
  if (typeof forumCheck !== "string" || !FORUM_CHECKS.has(forumCheck)) return null;
  if (record.forumMismatchReason !== null && record.forumMismatchReason !== undefined && typeof record.forumMismatchReason !== "string") return null;
  if (!Array.isArray(record.assessments)) return null;
  const assessments: VerifyAssessment[] = [];
  const seen = new Set<string>();
  for (const item of record.assessments) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const assessment = item as Record<string, unknown>;
    if (typeof assessment.id !== "string" || assessment.id.length === 0) return null;
    if (typeof assessment.operativeRuleQuote !== "string") return null;
    if (typeof assessment.governsDirectly !== "boolean") return null;
    if (assessment.scopeMismatchReason !== null && assessment.scopeMismatchReason !== undefined && typeof assessment.scopeMismatchReason !== "string") return null;
    const actorInRule = readVerifyField(assessment.actorInRule, governingCheck);
    const actionInRule = readVerifyField(assessment.actionInRule, governingCheck);
    const forumInRule = readVerifyField(assessment.forumInRule, governingCheck);
    if (actorInRule === undefined || actionInRule === undefined || forumInRule === undefined) return null;
    if (seen.has(assessment.id)) return null;
    seen.add(assessment.id);
    assessments.push({
      id: assessment.id,
      operativeRuleQuote: assessment.operativeRuleQuote,
      actorInRule,
      actionInRule,
      forumInRule,
      governsDirectly: assessment.governsDirectly,
      scopeMismatchReason: typeof assessment.scopeMismatchReason === "string" ? assessment.scopeMismatchReason : null,
    });
  }
  return {
    forumCheck: forumCheck as VerifyResponse["forumCheck"],
    forumMismatchReason: typeof record.forumMismatchReason === "string" ? record.forumMismatchReason : null,
    assessments,
  };
}

function verifyStatusFor(
  verifyCalls: number,
  skippedReason: string | null,
  explicit?: HybridVerifyStatus,
): HybridVerifyStatus {
  if (explicit) return explicit;
  if (verifyCalls > 0 && skippedReason === null) return "completed";
  if (skippedReason !== null) return "skipped";
  return "not_run";
}

function reportFrom(
  retrieved: HybridCandidateSet,
  extra: Partial<HybridRetrievalReport> & Pick<HybridRetrievalReport, "verifyCalls" | "admittedCount" | "skippedReason" | "admittedLabels" | "outcomes">,
): HybridRetrievalReport {
  return {
    clearedFloor: retrieved.clearedFloor,
    queryCount: retrieved.queries.length,
    hybridCount: retrieved.hybridCount,
    citationCount: retrieved.citationCount,
    candidateCount: retrieved.candidates.length,
    candidateLabels: retrieved.candidates.map((candidate) => candidate.citationLabel),
    verifyCalls: extra.verifyCalls,
    admittedCount: extra.admittedCount,
    skippedReason: extra.skippedReason,
    verifyStatus: verifyStatusFor(extra.verifyCalls, extra.skippedReason, extra.verifyStatus),
    admittedLabels: extra.admittedLabels,
    outcomes: extra.outcomes,
  };
}

export async function runHybridRetrieval(input: {
  question: string;
  plan?: PlannerQueryInput | null;
  baseline: readonly ProceduralSearchResult[];
  index: CorpusIndex;
  callModel: (request: HybridModelRequest) => Promise<unknown>;
  guards: HybridGuardFn;
  deadlineAt?: number;
  now?: () => number;
  selection?: RecallSelection;
  governingCheck?: boolean;
}): Promise<HybridRetrievalResult> {
  const selection = input.selection ?? RECALL_OFF;
  const governing = input.governingCheck ?? governingCheckEnabled();
  const attestations = new Map<string, GranteeAttestationBundle>();
  const finish = (result: HybridRetrievalResult): HybridRetrievalResult => (
    governing ? { ...result, attestations } : result
  );
  const params = input.index.params;
  const baseline = input.baseline.slice();
  if (baseline.length === 0 && !selection.b1) {
    return finish({
      authorities: [],
      newAdmissions: [],
      report: {
        clearedFloor: false,
        queryCount: 0,
        hybridCount: 0,
        citationCount: 0,
        candidateCount: 0,
        verifyCalls: 0,
        admittedCount: 0,
        skippedReason: "empty_baseline",
        verifyStatus: "skipped",
        candidateLabels: [],
        admittedLabels: [],
        outcomes: [],
      },
    });
  }
  const retrieved = retrieveHybridCandidates({
    question: input.question,
    plan: input.plan,
    index: input.index,
    baselineIds: baseline.map((authority) => authority.sectionId),
    selection,
  });
  const unchanged = (): HybridRetrievalResult => finish({
    authorities: baseline,
    newAdmissions: [],
    report: reportFrom(retrieved, {
      verifyCalls: 0,
      admittedCount: 0,
      skippedReason: retrieved.clearedFloor ? "no_candidates" : "floor",
      admittedLabels: [],
      outcomes: [],
    }),
  });
  if (retrieved.candidates.length === 0 || (!retrieved.clearedFloor && !selection.b2)) return unchanged();

  const now = input.now ?? Date.now;
  if (typeof input.deadlineAt === "number" && input.deadlineAt - now() < params.minDeadlineReserveMs) {
    return finish({
      authorities: baseline,
      newAdmissions: [],
      report: reportFrom(retrieved, {
        verifyCalls: 0,
        admittedCount: 0,
        skippedReason: "deadline",
        admittedLabels: [],
        outcomes: retrieved.candidates.map((candidate) => ({
          sectionId: candidate.sectionId,
          citationLabel: candidate.citationLabel,
          admitted: false,
          reason: "deadline",
        })),
      }),
    });
  }
  if (params.maxExtraRequests < 1) {
    return finish({
      authorities: baseline,
      newAdmissions: [],
      report: reportFrom(retrieved, {
        verifyCalls: 0,
        admittedCount: 0,
        skippedReason: "request_cap",
        admittedLabels: [],
        outcomes: [],
      }),
    });
  }

  const presented = retrieved.candidates.map((candidate) => ({
    candidate,
    text: presentSectionText(candidate.result.sectionContent, params),
  }));
  let verifyCalls = 0;
  let parsed: VerifyResponse | null = null;
  if (verifyCalls < params.maxExtraRequests) {
    verifyCalls += 1;
    let raw: unknown;
    try {
      raw = await input.callModel({
        task: "source.verify",
        systemInstruction: sourceVerifySystemPrompt(selection.b1, governing),
        prompt: buildSourceVerifyPrompt(input.question, presented.map((item) => ({
          id: item.candidate.sectionId,
          citationLabel: item.candidate.citationLabel,
          documentCorpus: item.candidate.result.documentCorpus,
          retrievalOrigin: item.candidate.origin,
          heading: item.candidate.heading,
          path: item.candidate.path,
          text: item.text,
        }))),
        temperature: params.verifyTemperature,
        timeoutMs: params.verifyTimeoutMs,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      return finish({
        authorities: baseline,
        newAdmissions: [],
        report: reportFrom(retrieved, {
          verifyCalls,
          admittedCount: 0,
          skippedReason: null,
          verifyStatus: "failed",
          admittedLabels: [],
          outcomes: presented.map((item) => ({
            sectionId: item.candidate.sectionId,
            citationLabel: item.candidate.citationLabel,
            admitted: false,
            reason: "verify_failed",
          })),
        }),
      });
    }
    parsed = parseVerifyResponse(raw, governing);
  }

  const outcomes: HybridCandidateOutcome[] = [];
  const newAdmissions: ProceduralSearchResult[] = [];
  const baselineIds = new Set(baseline.map((authority) => authority.sectionId));
  const rejectAll = parsed === null || parsed.forumCheck !== "parliamentary_procedure";
  const byId = new Map<string, VerifyAssessment>();
  for (const assessment of parsed?.assessments ?? []) {
    if (!byId.has(assessment.id)) byId.set(assessment.id, assessment);
  }
  for (const item of presented) {
    const candidate = item.candidate;
    if (rejectAll) {
      outcomes.push({
        sectionId: candidate.sectionId,
        citationLabel: candidate.citationLabel,
        admitted: false,
        reason: parsed === null ? "verify_parse" : "forum",
      });
      continue;
    }
    if (newAdmissions.length >= params.maxNewAdmissions) {
      outcomes.push({
        sectionId: candidate.sectionId,
        citationLabel: candidate.citationLabel,
        admitted: false,
        reason: "admission_cap",
      });
      continue;
    }
    if (baselineIds.has(candidate.sectionId)) {
      outcomes.push({
        sectionId: candidate.sectionId,
        citationLabel: candidate.citationLabel,
        admitted: false,
        reason: "baseline",
      });
      continue;
    }
    if (!originAdmissible(candidate.origin, selection)) {
      outcomes.push({
        sectionId: candidate.sectionId,
        citationLabel: candidate.citationLabel,
        admitted: false,
        reason: "non_seed",
      });
      continue;
    }
    const assessment = byId.get(candidate.sectionId);
    if (!assessment) {
      outcomes.push({
        sectionId: candidate.sectionId,
        citationLabel: candidate.citationLabel,
        admitted: false,
        reason: "not_assessed",
      });
      continue;
    }
    if (!assessment.governsDirectly || (assessment.scopeMismatchReason !== null && assessment.scopeMismatchReason.trim().length > 0)) {
      outcomes.push({
        sectionId: candidate.sectionId,
        citationLabel: candidate.citationLabel,
        admitted: false,
        reason: "not_direct",
      });
      continue;
    }
    if (!verifyOperativeQuote(assessment.operativeRuleQuote, item.text, params)) {
      outcomes.push({
        sectionId: candidate.sectionId,
        citationLabel: candidate.citationLabel,
        admitted: false,
        reason: "quote",
      });
      continue;
    }
    let bundle: GranteeAttestationBundle | null = null;
    if (governing) {
      try {
        bundle = buildGranteeAttestationBundle({ candidate, assessment, params });
      } catch {
        bundle = null;
      }
      if (bundle && !attestations.has(candidate.sectionId)) attestations.set(candidate.sectionId, bundle);
    }
    const guard = governing ? input.guards(candidate.result, bundle) : input.guards(candidate.result);
    if (guard) {
      outcomes.push({
        sectionId: candidate.sectionId,
        citationLabel: candidate.citationLabel,
        admitted: false,
        reason: `guard:${guard}`,
      });
      continue;
    }
    newAdmissions.push(candidate.result);
    outcomes.push({
      sectionId: candidate.sectionId,
      citationLabel: candidate.citationLabel,
      admitted: true,
      reason: "admitted",
    });
  }

  return finish({
    authorities: [...baseline, ...newAdmissions],
    newAdmissions,
    report: reportFrom(retrieved, {
      verifyCalls,
      admittedCount: newAdmissions.length,
      skippedReason: null,
      admittedLabels: newAdmissions.map((authority) => authority.citationLabel),
      outcomes,
    }),
  });
}
