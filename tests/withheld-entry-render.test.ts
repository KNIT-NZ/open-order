// An all-null authority entry from a withheld answer renders no heading, path, label or source link. On the
// current client the entry still draws an empty card shell (an empty cite link); the withheld-card client
// shows no authority card for a withheld answer. The test pins whichever client is present. Mocks only.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildCanonicalCitationHref } from "../lib/open-order/format";
import { FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { EMPTY_AI_DIAGNOSTICS, type AiAuthority, type UseOpenOrderAssistantReturn } from "../lib/open-order/types";
import { withheldAuthority } from "../lib/open-order/withheld-payload";
import { authority } from "./answer-route-harness";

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

const WITHHELD_CARD_CLIENT = existsSync(new URL("../lib/open-order/answer-gate.ts", import.meta.url));
const SOURCE = {
  ...authority("SR 990/1", "r990", "speakers_rulings"),
  heading: "Fixture heading text", path: ["Fixture path part", "Second path part"],
  sourceUrl: "https://example.invalid/sr-990-1", sourceAnchor: "sr-990-1",
};

function allNullEntry(): AiAuthority {
  const entry = withheldAuthority({ ...SOURCE, sourceHref: "https://example.invalid/sr-990-1#sr-990-1", unconfirmed: false }) as unknown as AiAuthority;
  return { ...entry, canonicalHref: buildCanonicalCitationHref(entry.citationLabel, entry.documentCorpus, entry.sectionKey) };
}

async function render(authorities: AiAuthority[]): Promise<string> {
  const { AssistantPanel } = await import("../components/open-order/AssistantPanel");
  const assistant = {
    question: "Who may suspend the sitting?", setQuestion: () => {}, stageLabel: null, plan: null, authorities, answerText: FALLBACK_NOTICE,
    error: null, isLoading: false, progressValue: 100, diagnostics: { ...EMPTY_AI_DIAGNOSTICS, authorities }, copiedToken: null,
    setCopiedToken: () => {}, debugSnapshot: "", hasDebugSnapshot: false, ask: async () => {}, statusLine: null,
    answerGate: "withheld",
  } as unknown as UseOpenOrderAssistantReturn;
  return renderToStaticMarkup(createElement(AssistantPanel, { assistant, corpus: "", currentSearchQuery: "" }));
}

test("an all-null entry carries no label, heading, path or link, and keeps its closed codes", () => {
  const entry = allNullEntry();
  assert.equal(entry.citationLabel, null);
  assert.equal(entry.heading, null);
  assert.deepEqual(entry.path, [null, null]);
  assert.equal(entry.sourceUrl, null);
  assert.equal(entry.sourceAnchor, null);
  assert.equal(entry.sourceHref, null);
  assert.equal(entry.documentTitle, null);
  assert.equal(entry.documentCorpus, "speakers_rulings");
  assert.equal(entry.unconfirmed, false);
});

test("an all-null entry renders no heading, path, label or source link", async () => {
  const html = await render([allNullEntry()]);
  for (const text of ["Fixture heading text", "Fixture path part", "Second path part", "SR 990/1", "990/1", "example.invalid", "sr-990-1", "r990"]) {
    assert.equal(html.includes(text), false, text);
  }
  assert.equal(/>Source</.test(html), false, "no source link");
  assert.equal(html.includes("aiAuthorityHeading"), false, "no heading element");
  if (WITHHELD_CARD_CLIENT) {
    // The withheld-card client shows no authority card for a withheld answer.
    assert.equal(html.includes("aiAuthorityCard"), false, "no authority card");
  } else {
    // The current client still draws one empty card shell: the corpus chip, a cite link with no text, and a
    // path line holding only the separator between the two null parts.
    assert.equal(html.split("aiAuthorityCard\"").length - 1, 1, "one empty card shell");
    assert.match(html, /<a class="aiAuthorityCitation" href="[^"]*"><\/a>/, "the cite link has no text");
    assert.match(html, /<div class="aiAuthorityPath"> › <\/div>/, "the path line holds only a separator");
  }
});
