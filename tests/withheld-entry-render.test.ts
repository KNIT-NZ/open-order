// A withheld answer sends no authority entry: its done list is empty. The panel present in this tree then
// renders no authority card, heading, cite link, path separator or source link. Mocks only.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { EMPTY_AI_DIAGNOSTICS, type AiAuthority, type UseOpenOrderAssistantReturn } from "../lib/open-order/types";
import { withheldDonePayload } from "../lib/open-order/withheld-payload";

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

test("a withheld done event lists no authority entry", () => {
  const done = withheldDonePayload({ answerText: FALLBACK_NOTICE, authorities: [{ citationLabel: "SR 990/1" }] }, 1);
  assert.deepEqual(done.authorities, []);
  assert.equal(done.withheldAuthorityCount, 1);
});

test("the panel renders no authority card, cite link, separator or source link for a withheld answer", async () => {
  const done = withheldDonePayload({ answerText: FALLBACK_NOTICE }, 2);
  const html = await render(done.authorities as AiAuthority[]);
  assert.equal(html.includes("aiAuthorityCard"), false, "no authority card");
  assert.equal(html.includes("aiAuthorityHeading"), false, "no heading element");
  assert.equal(html.includes("aiAuthorityCitation"), false, "no cite link");
  assert.equal(html.includes(" › "), false, "no path separator");
  assert.equal(/>Source</.test(html), false, "no source link");
  assert.equal(html.includes("Authorities used"), false, "no authorities heading");
});
