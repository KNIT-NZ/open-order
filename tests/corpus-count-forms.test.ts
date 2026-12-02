import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// FW head v5 corpus regression: the count forms B-6 and B-7 name (a count with a trailing qualifier, or a
// range or alternative of two counts) must not occur in any citable document the repository ships. The v4
// gloss count check does not detect them; this test fails if one ever enters the shipped corpus.
// Documents: tests/fixtures/so-pack.json sections (heading, content, markdown, draft chunks),
// data/sources/standing-orders-2026-old-pack-sections.json sections and chunks, and the subsection texts
// in tests/fixtures/pin-regions.json. The Speakers' Rulings text is not shipped (only its fingerprints).

const WORD = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred";
const N = `(?:\\d+|(?:${WORD})(?:[-\\s](?:one|two|three|four|five|six|seven|eight|nine))?)`;
const U = "(?:members?|mps?|people|persons?|seconds?|minutes?|mins?|hours?|hrs?|(?:calendar\\s+|working\\s+|sitting\\s+)?days?|weeks?|months?|years?|votes?|times?|bills?|questions?|motions?|amendments?|readings?|speakers?|part(?:y|ies)|seats?|ministers?|committees?|petitions?|electorates?|per\\s+cent|percent|%)";
export const COUNT_FORMS: Record<string, RegExp> = {
  "N unit and more": new RegExp(`\\b${N}\\s+${U}\\s+and\\s+more\\b`, "gi"),
  "N unit + trailing qualifier": new RegExp(`\\b${N}\\s+${U}\\s+(?:at\\s+least|at\\s+most|at\\s+a\\s+minimum|as\\s+a\\s+minimum|or\\s+thereabouts|or\\s+so|or\\s+such\\s+longer\\s+period)\\b`, "gi"),
  "N to M unit": new RegExp(`\\b${N}\\s+to\\s+${N}\\s+${U}`, "gi"),
  "from N to M": new RegExp(`\\bfrom\\s+${N}\\s+to\\s+${N}\\b`, "gi"),
  "N - M unit (hyphen, en or em dash)": new RegExp(`\\b${N}\\s*[-\\u2013\\u2014]\\s*${N}\\s+${U}`, "gi"),
  "N or M unit": new RegExp(`\\b${N}\\s+or\\s+${N}\\s+${U}`, "gi"),
};

export function formHits(text: string): Record<string, number> {
  const hits: Record<string, number> = {};
  for (const [name, form] of Object.entries(COUNT_FORMS)) hits[name] = [...text.matchAll(form)].length;
  return hits;
}

type Doc = { id: string; text: string };
const read = (path: string) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

export function shippedDocuments(): Doc[] {
  const docs: Doc[] = [];
  const pack = read("tests/fixtures/so-pack.json") as { sections: Array<{ citation_label: string; heading?: string; content?: string; content_markdown?: string; draftChunks?: Array<{ content?: string }> }> };
  for (const section of pack.sections) {
    docs.push({ id: `so-pack ${section.citation_label}`, text: [section.heading, section.content, section.content_markdown, ...(section.draftChunks ?? []).map((chunk) => chunk.content)].filter(Boolean).join("\n") });
  }
  const old = read("data/sources/standing-orders-2026-old-pack-sections.json") as { sections: Array<{ section_key: string; citation_label: string; heading?: string; content?: string; content_markdown?: string }>; chunks: Array<{ section_key: string; chunk_index: number; content: string }> };
  for (const section of old.sections) docs.push({ id: `old-pack ${section.citation_label}`, text: [section.heading, section.content, section.content_markdown].filter(Boolean).join("\n") });
  for (const chunk of old.chunks) docs.push({ id: `old-pack chunk ${chunk.section_key}#${chunk.chunk_index}`, text: chunk.content });
  const pins = read("tests/fixtures/pin-regions.json") as Record<string, string>;
  for (const [label, text] of Object.entries(pins)) docs.push({ id: `pin-regions ${label}`, text: String(text) });
  return docs;
}

export function corpusHits(docs: Doc[]): Array<{ id: string; hits: Record<string, number> }> {
  return docs.map((doc) => ({ id: doc.id, hits: formHits(doc.text) })).filter((row) => Object.values(row.hits).some((count) => count > 0));
}

test("corpus regression (B-6, B-7 forms): no shipped citable document has a qualified, ranged or alternative count", () => {
  const docs = shippedDocuments();
  const sources: Record<string, number> = {};
  for (const doc of docs) {
    const source = doc.id.startsWith("old-pack chunk ") ? "old-pack chunk" : doc.id.split(" ")[0];
    sources[source] = (sources[source] ?? 0) + 1;
  }
  assert.deepEqual(sources, { "so-pack": 561, "old-pack": 561, "old-pack chunk": 620, "pin-regions": 1947 });
  assert.deepEqual(corpusHits(docs), []);
});

test("corpus regression CONSTRUCTED: every form is detected, so an injected document fails the check", () => {
  const injected: Doc = {
    id: "CONSTRUCTED injected",
    text: [
      "A quorum is 20 members and more.", "A quorum is 20 members at least.", "A quorum is 20 members at most.",
      "A quorum is 20 members at a minimum.", "A quorum is 20 members as a minimum.", "A quorum is 20 members or thereabouts.",
      "A quorum is 20 members or so.", "Notice is 3 days or such longer period as the Speaker allows.",
      "A quorum is 10 to 20 members.", "A quorum is from 10 to 20.", "A quorum is 10 - 20 members.", "A quorum is 10-20 members.",
      "A quorum is 10\u201320 members.", "A quorum is 10 or 20 members.",
    ].join(" "),
  };
  const hits = formHits(injected.text);
  for (const [name, count] of Object.entries(hits)) assert.ok(count > 0, name);
  assert.equal(hits["N unit + trailing qualifier"], 7);
  assert.equal(hits["N - M unit (hyphen, en or em dash)"], 3);
  assert.equal(corpusHits([...shippedDocuments(), injected]).length, 1);
  assert.equal(formHits("A quorum is 20 members present. The bells ring for 5 minutes.")["N or M unit"], 0);
});
