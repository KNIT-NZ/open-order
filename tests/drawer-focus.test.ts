import { createRequire } from "node:module";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  answerCitePlainText,
  resolveAnswerCite,
  segmentAnswerCitations,
  type AnswerCiteAuthority,
} from "../lib/open-order/answer-citations";
import {
  drawerHiddenProps,
  drawerReturnFocusTarget,
  isDrawerCloseKey,
  moveFocusIntoDrawer,
  returnFocusFromDrawer,
  shouldMoveDrawerFocus,
} from "../lib/open-order/drawer-focus";
import type { SearchResponse } from "../lib/open-order/types";

// No DOM test environment ships with the repo, so the drawer's focus rules
// are exercised through the pure helpers the component calls, plus a static
// render of the open drawer.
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

type FakeElement = {
  name: string;
  isConnected: boolean;
  focusCalls: Array<{ preventScroll?: boolean } | undefined>;
  focus: (options?: { preventScroll?: boolean }) => void;
};

function fakeElement(name: string, isConnected = true): FakeElement {
  const element: FakeElement = {
    name,
    isConnected,
    focusCalls: [],
    focus(options) {
      element.focusCalls.push(options);
    },
  };
  return element;
}

function fakeDrawer(...inside: FakeElement[]) {
  return { contains: (other: unknown) => inside.includes(other as FakeElement) };
}

test("the closed drawer is inert as well as aria-hidden, and the open drawer is neither", () => {
  assert.deepEqual(drawerHiddenProps(false), { "aria-hidden": true, inert: true });
  assert.deepEqual(drawerHiddenProps(true), { "aria-hidden": false, inert: false });
});

test("Escape closes the drawer; other keys and handled or composing keys do not", () => {
  assert.equal(isDrawerCloseKey({ key: "Escape" }), true);
  assert.equal(isDrawerCloseKey({ key: "Enter" }), false);
  assert.equal(isDrawerCloseKey({ key: "Tab" }), false);
  assert.equal(isDrawerCloseKey({ key: "Escape", defaultPrevented: true }), false);
  assert.equal(isDrawerCloseKey({ key: "Escape", isComposing: true }), false);
});

test("opening from a pill moves focus to the cited card, or to the drawer heading", () => {
  const card = fakeElement("card");
  const heading = fakeElement("heading");
  assert.equal(moveFocusIntoDrawer(card, heading), card);
  assert.deepEqual(card.focusCalls, [{ preventScroll: true }]);
  assert.equal(heading.focusCalls.length, 0);

  const headingOnly = fakeElement("heading");
  assert.equal(moveFocusIntoDrawer(null, headingOnly), headingOnly);
  assert.equal(headingOnly.focusCalls.length, 1);
});

test("focus moves into the drawer once per citation navigation", () => {
  assert.equal(shouldMoveDrawerFocus(1, null), true);
  assert.equal(shouldMoveDrawerFocus(2, 1), true);
  assert.equal(shouldMoveDrawerFocus(1, 1), false);
  assert.equal(shouldMoveDrawerFocus(0, null), false);
});

test("closing returns focus to the invoking pill, else to the drawer toggle", () => {
  const pill = fakeElement("pill");
  const toggle = fakeElement("toggle");
  assert.equal(returnFocusFromDrawer(pill, fakeDrawer(), toggle), pill);
  assert.equal(pill.focusCalls.length, 1);
  assert.equal(toggle.focusCalls.length, 0);

  const gone = fakeElement("pill", false);
  assert.equal(drawerReturnFocusTarget(gone, fakeDrawer(), toggle), toggle);

  const insideLink = fakeElement("drawer link");
  assert.equal(drawerReturnFocusTarget(insideLink, fakeDrawer(insideLink), toggle), toggle);

  assert.equal(drawerReturnFocusTarget(null, fakeDrawer(), toggle), toggle);
  assert.equal(drawerReturnFocusTarget(null, fakeDrawer(), null), null);
});

test("the open drawer renders without inert and exposes focus targets", async () => {
  const { ResultsList } = await import("../components/open-order/ResultsList");
  const response: SearchResponse = {
    ok: true,
    query: "SO 4",
    corpus: "standing_orders",
    limit: 10,
    offset: 0,
    total: 1,
    hasMore: false,
    latencyMs: 3,
    results: [{
      sectionId: "sec-so-4",
      sectionKey: "so-4",
      citationLabel: "SO 4",
      heading: "Fixture sittings rule",
      headingHighlighted: null,
      path: ["Fixture"],
      documentSlug: "standing-orders",
      documentTitle: "Standing Orders",
      documentCorpus: "standing_orders",
      sourceUrl: null,
      sourceAnchor: null,
      rank: 1,
      sectionRank: 1,
      chunkRank: null,
      sectionContent: "Fixture text.",
      matchSignals: {
        exactSectionKeyMatch: true,
        exactCitationMatch: true,
        exactHeadingMatch: false,
        headingPhraseMatch: false,
        bodyPhraseMatch: false,
      },
    }],
  };
  const html = renderToStaticMarkup(createElement(ResultsList, {
    response,
    error: null,
    hasSearched: true,
    isLoading: false,
    isLoadingMore: false,
    summaryText: "1 of 1 results",
    focusKey: "so-4",
    citationNavigationSerial: 1,
    submittedQuery: "SO 4",
    submittedCorpus: "standing_orders",
    onLoadMore: () => {},
  }));
  const aside = /<aside\b[^>]*>/.exec(html)?.[0] ?? "";
  assert.ok(aside.includes('aria-hidden="false"'));
  assert.equal(/\binert\b/.test(aside), false);
  assert.match(html, /<h2\b[^>]*tabindex="-1"[^>]*>Search drawer<\/h2>/);
  assert.match(html, /<li\b[^>]*tabindex="-1"/);
});

const so4: AnswerCiteAuthority = {
  citationLabel: "SO 4",
  documentCorpus: "standing_orders",
  sectionKey: "so-4",
  sectionId: "sec-so-4",
};
const so5: AnswerCiteAuthority = {
  citationLabel: "SO 5",
  documentCorpus: "standing_orders",
  sectionKey: "so-5",
  sectionId: "sec-so-5",
};

test("an authority outside the drawer corpora never becomes a pill", () => {
  const outside: AnswerCiteAuthority = { ...so4, documentCorpus: "other_corpus" };
  assert.equal(resolveAnswerCite("SO 4", [outside]), null);
  const text = "The House may sit [SO 4].";
  assert.deepEqual(segmentAnswerCitations(text, [outside]), [{ kind: "text", text }]);
  assert.equal(resolveAnswerCite("SO 4", [outside, so4])?.documentCorpus, "standing_orders");
});

test("plain-text export keeps cite whitespace exactly as written", () => {
  const text = "See [ SO 4 ] and [SO 4(2) ,  SO 5 ].";
  const found = segmentAnswerCitations(text, [so4, so5]).filter((segment) => segment.kind === "pill");
  assert.deepEqual(
    found.map((segment) => segment.kind === "pill" ? [segment.original, segment.label] : []),
    [[" SO 4 ", "SO 4"], ["SO 4(2)", "SO 4(2)"], ["SO 5 ", "SO 5"]],
  );
  assert.equal(answerCitePlainText(text, [so4, so5]), text);
  assert.equal(answerCitePlainText("[ SO 4 ]", [so4]), "[ SO 4 ]");
});
