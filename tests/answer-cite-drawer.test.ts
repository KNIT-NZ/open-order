import { createRequire } from "node:module";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AnswerCiteAuthority } from "../lib/open-order/answer-citations";
import { citationNavigationFromHref } from "../lib/open-order/citation-navigation";
import type { SearchResponse, SearchResult } from "../lib/open-order/types";

const nodeRequire = createRequire(import.meta.url);
const nodeModule = nodeRequire("module") as {
  prototype: { require: (id: string) => unknown };
};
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

const so4: AnswerCiteAuthority = {
  citationLabel: "SO 4",
  documentCorpus: "standing_orders",
  sectionKey: "so-4",
  sectionId: "sec-so-4",
  unconfirmed: false,
};
const so5: AnswerCiteAuthority = {
  citationLabel: "SO 5",
  documentCorpus: "standing_orders",
  sectionKey: "so-5",
  sectionId: "sec-so-5",
  unconfirmed: false,
};

function result(authority: AnswerCiteAuthority, heading: string, sectionContent: string): SearchResult {
  return {
    sectionId: authority.sectionId,
    sectionKey: authority.sectionKey,
    citationLabel: authority.citationLabel,
    heading,
    headingHighlighted: null,
    path: ["Fixture", heading],
    documentSlug: "standing-orders",
    documentTitle: "Standing Orders",
    documentCorpus: authority.documentCorpus,
    sourceUrl: null,
    sourceAnchor: null,
    rank: 1,
    sectionRank: 1,
    chunkRank: null,
    sectionContent,
    matchSignals: {
      exactSectionKeyMatch: true,
      exactCitationMatch: true,
      exactHeadingMatch: false,
      headingPhraseMatch: false,
      bodyPhraseMatch: false,
    },
  };
}

const sections = new Map<string, SearchResult>([
  ["SO 4", result(so4, "Fixture sittings rule", "(2) The pinpoint is part of the parent section in this fixture.")],
  ["SO 5", result(so5, "Fixture notice rule", "A different section that the pinpoint must not open.")],
]);

function pillTag(html: string, pin: string): string {
  const escaped = pin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`<a\\b(?=[^>]*\\bdata-pin="${escaped}")[^>]*>`).exec(html);
  assert.ok(match, `missing pill ${pin}`);
  return match[0];
}

test("a pill in the answer body opens the drawer for the pinpoint's section", async () => {
  const { renderLinkedAnswer } = await import("../components/open-order/LinkedAnswer");
  const { ResultsList } = await import("../components/open-order/ResultsList");
  const answer = "The House may sit [SO 4(2), SO 5]. A further rule is [SO 4].";
  const html = renderToStaticMarkup(
    createElement("div", null, ...(renderLinkedAnswer(answer, [so4, so5]) as ReactNode[])),
  );

  const pinpoint = pillTag(html, "SO 4(2)");
  assert.ok(pinpoint.includes('aria-label="Standing Orders SO 4(2)"'));
  assert.ok(html.includes("Standing Orders"));
  assert.ok(html.includes(">SO 4(2)<"));
  assert.ok(html.includes(">SO 5<"));
  assert.ok(html.includes(", "));

  const href = /href="([^"]+)"/.exec(pinpoint)?.[1]?.replaceAll("&amp;", "&");
  assert.ok(href);
  const navigation = citationNavigationFromHref(href, "https://openorder.test/");
  assert.deepEqual(navigation, { citation: "SO 4", corpus: "standing_orders", focus: "so-4" });

  const section = sections.get(navigation.citation);
  assert.ok(section);
  assert.equal(section.sectionKey, navigation.focus);
  const response: SearchResponse = {
    ok: true,
    query: navigation.citation,
    corpus: navigation.corpus,
    limit: 10,
    offset: 0,
    total: 1,
    hasMore: false,
    latencyMs: 3,
    results: [section],
  };
  const drawer = renderToStaticMarkup(createElement(ResultsList, {
    response,
    error: null,
    hasSearched: true,
    isLoading: false,
    isLoadingMore: false,
    summaryText: "1 of 1 results",
    focusKey: navigation.focus,
    citationNavigationSerial: 1,
    submittedQuery: navigation.citation,
    submittedCorpus: navigation.corpus,
    onLoadMore: () => {},
  }));
  const aside = /<aside\b[^>]*>/.exec(drawer)?.[0] ?? "";
  assert.ok(aside.includes('id="open-order-results-drawer"'));
  assert.ok(aside.includes('aria-hidden="false"'));
  assert.ok(drawer.includes("Fixture sittings rule"));
  assert.equal(drawer.includes("Fixture notice rule"), false);
  assert.ok(drawer.includes('href="/?q=SO+4&amp;corpus=standing_orders&amp;focus=so-4"'));
  assert.ok(drawer.includes("oo-clauseLabel"));
  assert.ok(drawer.includes("(2)"));
  assert.ok(drawer.includes("The pinpoint is part of the parent section in this fixture."));
});

test("an unconfirmed pill keeps its drawer target and adds the class, the visible word and the accessible name", async () => {
  const { renderLinkedAnswer } = await import("../components/open-order/LinkedAnswer");
  const answer = "The House may sit [SO 4(2), SO 5].";
  const html = renderToStaticMarkup(
    createElement("div", null, ...(renderLinkedAnswer(answer, [{ ...so4, unconfirmed: true }, so5]) as ReactNode[])),
  );
  const marked = pillTag(html, "SO 4(2)");
  const plain = pillTag(html, "SO 5");
  const name = "Standing Orders SO 4(2), unconfirmed: not confirmed to apply to your question. Check it before relying on it.";
  assert.ok(marked.includes(`aria-label="${name}"`));
  assert.ok(marked.includes(`title="${name}"`));
  assert.ok(marked.includes('data-state="unconfirmed"'));
  // Visible text item 12: the corpus word is gone from view; the corpus colour moves onto the pill.
  assert.match(marked, /class="answerCitePill answerCitePillTone corpusTabStandingOrders answerCitePillUnconfirmed"/);
  assert.ok(html.includes('<span class="answerCitePillState"> · unconfirmed</span>'));
  assert.equal(/href="([^"]+)"/.exec(marked)?.[1], "/?q=SO+4&amp;corpus=standing_orders&amp;focus=so-4");
  assert.ok(plain.includes('aria-label="Standing Orders SO 5"'));
  assert.equal(plain.includes("Unconfirmed"), false);
  assert.equal(plain.includes("data-state"), false);
  assert.equal(plain.includes("title="), false);
  assert.match(plain, /class="answerCitePill answerCitePillTone corpusTabStandingOrders"/);
});
