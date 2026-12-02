// Head D identity harness: deterministic offline search over frozen in-repo
// corpora. No database, network or model call is made.
//
// Standing Orders: tests/fixtures/so-pack.json (pinned in tests/fixture-sha256.json).
// Speakers Rulings: there is no offline frozen ruling text, so the
// heading-sibling path uses CONSTRUCTED rows generated below. Every such row
// carries "constructed" in its ids and slug and "CONSTRUCTED" in its title.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../../lib/procedural-search";

type PackSection = {
  section_key: string;
  citation_label: string;
  heading: string | null;
  content: string;
  path: string[];
  source_url: string | null;
  source_anchor: string | null;
};

export type SearchArgs = {
  q: string;
  corpus?: string | null;
  limit?: number;
  offset?: number;
  includeDebug?: boolean;
};

type Row = {
  result: Omit<ProceduralSearchResult, "rank" | "sectionRank" | "pathRank" | "bodyRank" | "chunkRank" | "clusterSupportCount" | "matchSignals">;
  headingTokens: Set<string>;
  bodyTokens: Set<string>;
};

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "what", "when", "does", "can", "may",
  "are", "was", "were", "has", "have", "how", "who", "why", "which", "from", "into",
  "any", "its", "not", "but", "there", "their", "they", "them", "would", "should", "could",
]);

export function tokens(text: string): string[] {
  return String(text).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(" ")
    .filter((token) => token.length >= 3 && !STOP.has(token));
}

const SR_HEADINGS = [
  "Points of order", "Relevancy in debate", "Questions to Ministers", "Unparliamentary language",
  "Suspension of members", "Personal explanations", "Closure of debate", "Urgent debates",
];
const SR_PHRASES = [
  "The Speaker rules that a member raising a point of order must state it briefly.",
  "A member must keep to the question before the House during debate.",
  "A Minister answering an oral question must address the question asked.",
  "The Chair may require a member to withdraw and apologise for an offensive remark.",
  "A member ordered to withdraw from the Chamber may not vote during the suspension.",
  "A personal explanation may be made with the leave of the House.",
  "The closure motion may be accepted when the Chair considers the debate adequate.",
  "An application for an urgent debate must be lodged with the Speaker before the sitting.",
];

/** CONSTRUCTED Speakers Rulings rows: 3 per heading, 24 in total. */
export function constructedRulings(): PackSection[] {
  const rows: PackSection[] = [];
  SR_HEADINGS.forEach((heading, h) => {
    for (let n = 1; n <= 3; n += 1) {
      rows.push({
        section_key: `constructed-sr-${h + 1}-${n}`,
        citation_label: `${900 + h}/${n}`,
        heading,
        content: `${SR_PHRASES[h]} Constructed ruling ${n} under ${heading.toLowerCase()}.`,
        path: ["CONSTRUCTED", heading],
        source_url: null,
        source_anchor: null,
      });
    }
  });
  return rows;
}

function buildRows(): { so: Row[]; sr: Row[] } {
  const pack = JSON.parse(readFileSync(new URL("../fixtures/so-pack.json", import.meta.url), "utf8")) as {
    sections: PackSection[];
  };
  const toRow = (section: PackSection, corpus: "standing_orders" | "speakers_rulings"): Row => ({
    result: {
      sectionId: section.section_key,
      sectionKey: section.section_key,
      citationLabel: section.citation_label,
      heading: section.heading,
      path: section.path,
      pathText: section.path.join(" > "),
      documentSlug: corpus === "standing_orders" ? "standing-orders" : "constructed-speakers-rulings",
      documentTitle: corpus === "standing_orders" ? "Standing Orders" : "CONSTRUCTED Speakers Rulings",
      documentCorpus: corpus,
      sourceUrl: section.source_url,
      sourceAnchor: section.source_anchor,
      sectionContent: section.content,
    },
    headingTokens: new Set(tokens(`${section.heading ?? ""} ${section.path.join(" ")}`)),
    bodyTokens: new Set(tokens(section.content)),
  });
  return {
    so: pack.sections.map((section) => toRow(section, "standing_orders")),
    sr: constructedRulings().map((section) => toRow(section, "speakers_rulings")),
  };
}

let rows: { so: Row[]; sr: Row[] } | undefined;

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Stateless, deterministic search. Fresh objects on every call. */
export function mockSearch(args: SearchArgs): ProceduralSearchResponse {
  rows ??= buildRows();
  const query = String(args.q).trim().replace(/\s+/g, " ");
  const corpus = args.corpus ?? null;
  const limit = Math.max(1, Math.min(args.limit ?? 8, 50));
  const offset = Math.max(0, args.offset ?? 0);
  const pool = corpus === "standing_orders" ? rows.so : corpus === "speakers_rulings" ? rows.sr : [...rows.so, ...rows.sr];
  const wanted = [...new Set(tokens(query))];
  const exactLabel = query.toLowerCase();
  const scored: Array<{ row: Row; score: number; heading: number; body: number; exact: boolean }> = [];
  for (const row of pool) {
    const exact = row.result.citationLabel.toLowerCase() === exactLabel;
    let heading = 0;
    let body = 0;
    for (const token of wanted) {
      if (row.headingTokens.has(token)) heading += 1;
      if (row.bodyTokens.has(token)) body += 1;
    }
    const score = (exact ? 100 : 0) + heading * 3 + body;
    if (score > 0) scored.push({ row, score, heading, body, exact });
  }
  scored.sort((a, b) =>
    b.score - a.score ||
    compare(a.row.result.citationLabel, b.row.result.citationLabel) ||
    compare(a.row.result.sectionKey, b.row.result.sectionKey));
  const page = scored.slice(offset, offset + limit);
  return {
    query,
    corpus,
    limit,
    offset,
    total: scored.length,
    hasMore: offset + page.length < scored.length,
    results: page.map(({ row, score, heading, body, exact }) => ({
      ...structuredClone(row.result),
      rank: score / 10,
      sectionRank: body / 10,
      pathRank: 0,
      bodyRank: body / 10,
      chunkRank: null,
      clusterSupportCount: 1,
      matchSignals: {
        exactSectionKeyMatch: false,
        exactCitationMatch: exact,
        exactHeadingMatch: false,
        headingPhraseMatch: heading > 0,
        bodyPhraseMatch: body > 0,
        pathPhraseMatch: false,
      },
    })),
  };
}

export type CallTuple = [string, string | null, number | null, number | null, boolean];

export function tupleOf(args: SearchArgs): CallTuple {
  return [args.q, args.corpus ?? null, args.limit ?? null, args.offset ?? null, Boolean(args.includeDebug)];
}

/** Seeded delay in ms (0-7) per call, so completion order differs from start order. */
function delayFor(seed: string, tuple: CallTuple, nth: number): number {
  const digest = createHash("sha256").update(`${seed}\u0000${JSON.stringify(tuple)}\u0000${nth}`).digest();
  return digest[0] % 8;
}

export type Recorder = {
  calls: CallTuple[];
  search: (args: SearchArgs) => Promise<ProceduralSearchResponse>;
};

/** Variant A resolves on a microtask; variant B resolves after a seeded delay. */
export function recordingSearch(variant: "A" | "B", seed = "headD"): Recorder {
  const calls: CallTuple[] = [];
  return {
    calls,
    search: async (args) => {
      const tuple = tupleOf(args);
      calls.push(tuple);
      const response = mockSearch(args);
      if (variant === "B") {
        await new Promise((resolve) => setTimeout(resolve, delayFor(seed, tuple, calls.length)));
      }
      return response;
    },
  };
}
