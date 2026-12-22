// The Sources page uses the Standing Orders and Speakers Rulings credit lines from data/NOTICE.md.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { COVERAGE_STATEMENT_LINES } from "../lib/open-order/corrections-wording";
import { SR_SEGMENT } from "../lib/open-order/status-line";

// The component imports a CSS module; stub it so the page renders under node.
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
const { SourcesContent } = nodeRequire("../components/open-order/LaunchNotice") as {
  SourcesContent: (props: { standingOrders: string; speakersRulings: string; reconciled: boolean }) => ReactNode;
};

const notice = readFileSync(new URL("../data/NOTICE.md", import.meta.url), "utf8").split("\n");

function pageText(reconciled: boolean): string {
  const html = renderToStaticMarkup(createElement(SourcesContent, { standingOrders: "2026", speakersRulings: "2023", reconciled }));
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&#x27;/g, "\u0027")
    .replace(/&quot;/g, "\u0022")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

const SPEAKERS_RULINGS_CAVEAT = `${SR_SEGMENT.slice(3)}. ${COVERAGE_STATEMENT_LINES[2]}`;

test("the Sources page shows the Speakers’ Rulings 2023 caveat from the existing wording", () => {
  const source = readFileSync(new URL("../components/open-order/LaunchNotice.tsx", import.meta.url), "utf8");
  assert.ok(source.includes("{SR_SEGMENT.slice(3)}"), "the page reuses the status-line caveat");
  assert.ok(source.includes("{COVERAGE_STATEMENT_LINES[2]}"), "the page reuses the corrections coverage sentence");
  assert.equal(source.includes(SR_SEGMENT.trim()), false, "the status-line caveat string stays in its wording module");
  assert.equal(source.includes("keeps no record of that"), false, "the corrections sentence is not copied into the page");
  for (const speakersRulings of ["2023 (database edition label)", "not verified"]) {
    for (const reconciled of [true, false]) {
      const html = renderToStaticMarkup(createElement(SourcesContent, { standingOrders: "2026", speakersRulings, reconciled }));
      const text = html
        .replace(/<[^>]*>/g, "")
        .replace(/&#x27;/g, "\u0027")
        .replace(/&quot;/g, "\u0022")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
      const label = `Indexed Speakers’ Rulings: ${speakersRulings}.`;
      const labelAt = text.indexOf(label);
      const caveatAt = text.indexOf(SPEAKERS_RULINGS_CAVEAT);
      assert.ok(labelAt >= 0, label);
      assert.equal(text.split(SPEAKERS_RULINGS_CAVEAT).length - 1, 1, `${speakersRulings} reconciled=${reconciled}`);
      assert.ok(labelAt < caveatAt, "the caveat follows the indexed Speakers’ Rulings label");
    }
  }
});

test("the Sources page shows the NOTICE credit lines verbatim, Standing Orders then Speakers Rulings", () => {
  const standingOrders = notice[6];
  const speakersRulings = notice[27];
  assert.match(standingOrders, /^This work includes part of .*Standing Orders of the House of Representatives 2026, /);
  assert.match(speakersRulings, /^This work includes part of .*Rulings 2023, /);
  for (const reconciled of [true, false]) {
    const text = pageText(reconciled);
    const first = text.indexOf(standingOrders);
    const second = text.indexOf(speakersRulings);
    assert.ok(first >= 0, "the Standing Orders credit line appears verbatim");
    assert.ok(second >= 0, "the Speakers Rulings credit line appears verbatim");
    assert.ok(first < second, "the Standing Orders credit comes first");
    assert.equal(text.includes("credit is due to"), false, "the old combined credit sentence is gone");
  }
});
