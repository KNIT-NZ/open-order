import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

// FW head v5 corpus regression: the count forms B-6 and B-7 name (a count with a trailing qualifier, or a
// range or alternative of two counts) must not occur in any citable document the repository ships. B-match
// withholds them when they occur; this test fails if one ever enters the shipped corpus.
// L-18: the documents come from every pack file in data/sources and every *pack*.json fixture, each of which
// must belong to a source in data/sources/source-manifest.json; an unmanifested pack fails. Plus the subsection
// texts in tests/fixtures/pin-regions.json. The Speakers' Rulings text is not shipped (only its fingerprints);
// N-B8a records its scan against tests/fixtures/SR-PACK-MANIFEST.sha256 below.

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

// N-B8a: a ruling locator range such as "74/2 - 4" is a citation, not a range of counts.
const LOCATOR_RANGE = /(?<!\d)\d{1,3}\/\d{1,3}\s*[-\u2013\u2014]\s*\d{1,3}(?!\d)/g;

export function formHits(text: string): Record<string, number> {
  const hits: Record<string, number> = {};
  const masked = text.replace(LOCATOR_RANGE, (match) => " ".repeat(match.length));
  for (const [name, form] of Object.entries(COUNT_FORMS)) hits[name] = [...masked.matchAll(form)].length;
  return hits;
}

type Doc = { id: string; text: string };
const read = (path: string) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

type Manifest = { sources: Array<{ slug: string; sourceUrl?: string }> };
type Pack = {
  slug?: string;
  document?: { slug?: string };
  sourceManifest?: Array<{ url?: string }>;
  sections?: Array<{ citation_label: string; heading?: string; content?: string; content_markdown?: string; draftChunks?: Array<{ content?: string }> }>;
  chunks?: Array<{ section_key: string; chunk_index: number; content: string }>;
};

/** L-18: every pack file the repository ships, by glob. */
export function packFiles(): string[] {
  const data = readdirSync(new URL("../data/sources/", import.meta.url))
    .filter((name) => name.endsWith(".json") && name !== "source-manifest.json" && !name.endsWith(".provenance.json"))
    .map((name) => `data/sources/${name}`);
  const fixtures = readdirSync(new URL("./fixtures/", import.meta.url))
    .filter((name) => /pack.*\.json$/i.test(name))
    .map((name) => `tests/fixtures/${name}`);
  return [...data, ...fixtures].sort();
}

/** L-18: the manifest source a pack belongs to, by slug or by its recorded source URL; null when none. */
export function manifestSourceOf(pack: Pack, manifest: Manifest): string | null {
  const slugs = [pack.slug, pack.document?.slug].filter((slug): slug is string => Boolean(slug));
  const urls = (pack.sourceManifest ?? []).map((entry) => entry.url).filter((url): url is string => Boolean(url));
  const source = manifest.sources.find((entry) => slugs.includes(entry.slug) || (entry.sourceUrl !== undefined && urls.includes(entry.sourceUrl)));
  return source?.slug ?? null;
}

export function shippedDocuments(): Doc[] {
  const manifest = read("data/sources/source-manifest.json") as Manifest;
  const docs: Doc[] = [];
  for (const path of packFiles()) {
    const pack = read(path) as Pack;
    const slug = manifestSourceOf(pack, manifest);
    assert.ok(slug, `${path} is a pack with no source in data/sources/source-manifest.json`);
    for (const section of pack.sections ?? []) {
      docs.push({ id: `${path} ${section.citation_label}`, text: [section.heading, section.content, section.content_markdown, ...(section.draftChunks ?? []).map((chunk) => chunk.content)].filter(Boolean).join("\n") });
    }
    for (const chunk of pack.chunks ?? []) docs.push({ id: `${path} chunk ${chunk.section_key}#${chunk.chunk_index}`, text: chunk.content });
  }
  const pins = read("tests/fixtures/pin-regions.json") as Record<string, string>;
  for (const [label, text] of Object.entries(pins)) docs.push({ id: `pin-regions ${label}`, text: String(text) });
  return docs;
}

export function corpusHits(docs: Doc[]): Array<{ id: string; hits: Record<string, number> }> {
  return docs.map((doc) => ({ id: doc.id, hits: formHits(doc.text) })).filter((row) => Object.values(row.hits).some((count) => count > 0));
}

test("corpus regression (B-6, B-7 forms): no shipped citable document has a qualified, ranged or alternative count", () => {
  const docs = shippedDocuments();
  // L-18: no fixed count pin; every globbed pack contributes documents.
  for (const path of packFiles()) assert.ok(docs.some((doc) => doc.id.startsWith(`${path} `)), path);
  assert.ok(docs.some((doc) => doc.id.startsWith("pin-regions ")));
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

test("L-18 CONSTRUCTED: a pack with no manifest source fails, by slug or source URL", () => {
  const manifest = read("data/sources/source-manifest.json") as Manifest;
  assert.equal(manifestSourceOf({ slug: "standing-orders-2026" }, manifest), "standing-orders-2026");
  assert.equal(manifestSourceOf({ document: { slug: "speakers-rulings-2023" } }, manifest), "speakers-rulings-2023");
  assert.equal(manifestSourceOf({ sourceManifest: [{ url: manifest.sources[1].sourceUrl }] }, manifest), manifest.sources[1].slug);
  assert.equal(manifestSourceOf({ slug: "standing-orders-2029" }, manifest), null);
  assert.equal(manifestSourceOf({}, manifest), null);
  assert.ok(packFiles().includes("tests/fixtures/so-pack.json"));
});

test("N-B8a: the Speakers' Rulings scan is recorded against the SR pack manifest, with locator ranges allowed", () => {
  // Recorded scan of speakers-rulings-2023.txt: 50 "N - M unit" hits, every one a ruling locator range; 0 after
  // the locator allow-list. The text is not shipped, so the record is pinned to its manifest hash.
  const manifest = readFileSync(new URL("./fixtures/SR-PACK-MANIFEST.sha256", import.meta.url), "utf8");
  assert.match(manifest, /^5346ab85fa8fdcdbad0702bafabb773f443fa4a3acbcb3d55e5e682dc56032dc {2}speakers-rulings-2023\.txt$/m);
  assert.equal(formHits("See ruling 74/2 - 4 days later.")["N - M unit (hyphen, en or em dash)"], 0);
  assert.equal(formHits("See ruling 74/2\u20134 days later.")["N - M unit (hyphen, en or em dash)"], 0);
  assert.equal(formHits("A delay of 2 - 4 days.")["N - M unit (hyphen, en or em dash)"], 1);
});
