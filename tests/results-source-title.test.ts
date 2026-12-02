import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  FORBIDDEN_STATUS_WORDS,
  SOURCE_LINK_HINT,
  SO_SOURCE_LINK_TITLE,
  SR_SOURCE_LINK_TITLE,
  sourceLinkTitle,
} from "../lib/open-order/status-line";
import type { SearchResponse, SearchResult } from "../lib/open-order/types";

// A-2: separate source-link titles for Standing Orders and Speakers' Rulings. Mocks only.
const nodeRequire = createRequire(import.meta.url);
const nodeModule = nodeRequire("module") as { prototype: { require: (id: string) => unknown } };
const originalRequire = nodeModule.prototype.require;
nodeModule.prototype.require = function (this: unknown, id: string) {
  if (typeof id === "string" && (id.endsWith(".css") || id.includes(".module.css"))) {
    const styles = new Proxy(
      { __esModule: true } as Record<string, unknown>,
      { get: (target, key) => (key in target ? target[key as string] : String(key)) },
    );
    styles.default = styles;
    return styles;
  }
  return originalRequire.apply(this, [id]);
};

test("approved wording: SOURCE_LINK_HINT (A-2 copy hint) value is byte-exact", () => {
  const bytes = Buffer.from(SOURCE_LINK_HINT, "utf8");
  assert.equal(bytes.toString("utf8"), "Alt/Option-click to copy the link.");
  assert.equal(bytes.length, 34);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "9065ba73aba5955e4b1f0df664bf32d175f91cc4af74a617b472ebd6730580f2");
});

test("approved wording: SO_SOURCE_LINK_TITLE (A-2a) value is byte-exact", () => {
  const bytes = Buffer.from(SO_SOURCE_LINK_TITLE, "utf8");
  assert.equal(bytes.toString("utf8"), "Open this Standing Order on Parliament’s website. Alt/Option-click to copy the link.");
  assert.equal(bytes.length, 86);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "d5035944a2d0ea663cb91427a4e765a004add855e1b4c171de11cee5d104b224");
});

test("approved wording: SR_SOURCE_LINK_TITLE (A-2b) value is byte-exact", () => {
  const bytes = Buffer.from(SR_SOURCE_LINK_TITLE, "utf8");
  assert.equal(bytes.toString("utf8"), "Open this ruling’s Speakers’ Rulings extract on Parliament’s website. Not itself an authoritative source: the ruling is in Hansard or the committee report. Alt/Option-click to copy the link.");
  assert.equal(bytes.length, 196);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "29134d12b34cbcdf2697e2041dd8ec8303890dd60cde56f7581d4f035ec22c76");
});

function result(label: string, key: string, documentCorpus: string): SearchResult {
  return {
    sectionId: key, sectionKey: key, citationLabel: label, heading: "Fixture heading", headingHighlighted: null,
    path: ["Fixture"], documentSlug: "fixture", documentTitle: "Fixture", documentCorpus,
    sourceUrl: `/fixture-source/${key}`, sourceAnchor: null, rank: 1, sectionRank: 1, chunkRank: null,
    sectionContent: "Fixture body.",
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false },
  };
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

async function titles(results: SearchResult[]): Promise<string[]> {
  const { ResultsList } = await import("../components/open-order/ResultsList");
  const response: SearchResponse = {
    ok: true, query: "fixture", corpus: null, limit: 10, offset: 0, total: results.length, hasMore: false, latencyMs: 1, results,
  };
  const html = renderToStaticMarkup(createElement(ResultsList, {
    response, error: null, hasSearched: true, isLoading: false, isLoadingMore: false, summaryText: "fixture",
    focusKey: null, citationNavigationSerial: 0, submittedQuery: "fixture", submittedCorpus: "", onLoadMore: () => {},
  }));
  return [...html.matchAll(/<a\b[^>]*href="\/fixture-source\/[^"]*"[^>]*>/g)].map((match) => /title="([^"]*)"/.exec(match[0])?.[1] ?? "");
}

test("source links: SO, SR and any other corpus each get their own title", async () => {
  const found = await titles([
    result("SO 4", "so-4", "standing_orders"),
    result("12/3", "sr-12-3", "speakers_rulings"),
    result("X 1", "x-1", "other_corpus"),
  ]);
  assert.deepEqual(found, [escapeAttr(SO_SOURCE_LINK_TITLE), escapeAttr(SR_SOURCE_LINK_TITLE), escapeAttr(SOURCE_LINK_HINT)]);
});

test("source links: the titles share the hint and make no authority claim", () => {
  for (const title of [SO_SOURCE_LINK_TITLE, SR_SOURCE_LINK_TITLE]) assert.ok(title.endsWith(` ${SOURCE_LINK_HINT}`));
  assert.equal(sourceLinkTitle("standing_orders"), SO_SOURCE_LINK_TITLE);
  assert.equal(sourceLinkTitle("speakers_rulings"), SR_SOURCE_LINK_TITLE);
  assert.equal(sourceLinkTitle("other_corpus"), SOURCE_LINK_HINT);
  assert.equal(/authoritative/i.test(SO_SOURCE_LINK_TITLE), false);
  assert.equal(/authoritative/i.test(SOURCE_LINK_HINT), false);
  assert.equal(/(?<!not itself an )\bauthoritative\b/i.test(SR_SOURCE_LINK_TITLE), false);
  for (const title of [SO_SOURCE_LINK_TITLE, SR_SOURCE_LINK_TITLE, SOURCE_LINK_HINT]) {
    for (const pattern of FORBIDDEN_STATUS_WORDS) assert.equal(pattern.test(title), false, title);
  }
});

test("source links: the old title is gone from app, components, hooks and lib", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(path);
    }
  };
  for (const root of ["app", "components", "hooks", "lib"]) walk(root);
  for (const path of files) {
    assert.equal(readFileSync(path, "utf8").includes("Open authoritative source"), false, path);
  }
});
