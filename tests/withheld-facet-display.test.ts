// The uncertainty facets come from the Unresolved trailer the drafting model wrote. They choose the status word
// only: the status line is built from fixed wording and edition facts, so no facet text reaches it. The real
// route stream is then run through the real assistant hook and panel: neither the card nor the debug copy shows
// facet text, on a withheld answer or a served one. Synthetic labels; mocks only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { deriveDisplayStatus } from "../lib/procedural-mechanisms.js";
import { buildStatusLine, STATUS_TOOLTIPS, STATUS_WORDS, type StatusLine } from "../lib/open-order/status-line";
import type { UseOpenOrderAssistantReturn } from "../lib/open-order/types";
import { answerDraft, askRoute, authority, EF_OK, QUOTE, type AskInput } from "./answer-route-harness";

const SO = authority("SO 990", "s990");
const FACET = "zq qelvarin sitting power";
const DRAFT = answerDraft([
  ["Bottom line:", [QUOTE + " [SO 990]"]],
  ["What this means:", [QUOTE + " [SO 990]"]],
]) + `\nUnresolved: interpretive_uncertainty: ${FACET}`;
const FACET_WORDING = [/\bzq\b/i, /qelvarin/i, /sitting power/i];
const facetHits = (text: string) => FACET_WORDING.filter((pattern) => pattern.test(text)).map(String);

// A minimal hook runtime handed only to the assistant hook module (as in the hook tests): state persists across
// calls and effects are skipped. The panel renders with the real React.
const slots: unknown[] = [];
let cursor = 0;
const fakeReact = {
  useState(init: unknown) {
    const at = cursor++;
    if (!(at in slots)) slots[at] = typeof init === "function" ? (init as () => unknown)() : init;
    return [slots[at], (next: unknown) => {
      slots[at] = typeof next === "function" ? (next as (value: unknown) => unknown)(slots[at]) : next;
    }];
  },
  useRef(init: unknown) {
    const at = cursor++;
    if (!(at in slots)) slots[at] = { current: init };
    return slots[at];
  },
  useEffect() { cursor++; },
  useMemo(make: () => unknown) { cursor++; return make(); },
};
const nodeRequire = createRequire(import.meta.url);
const nodeModule = nodeRequire("module") as { prototype: { require: (id: string) => unknown } };
const originalRequire = nodeModule.prototype.require;
nodeModule.prototype.require = function (this: { filename?: string }, id: string) {
  if (id === "react" && typeof this?.filename === "string" && this.filename.endsWith("useOpenOrderAssistant.ts")) return fakeReact;
  if (typeof id === "string" && id.endsWith(".css")) {
    const styles = new Proxy({ __esModule: true } as Record<string, unknown>, {
      get: (target, key) => (key in target ? target[key as string] : String(key)),
    });
    styles.default = styles;
    return styles;
  }
  return originalRequire.apply(this, [id]);
};

type Hook = () => UseOpenOrderAssistantReturn;
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** The route stream for a request, run through the hook; returns the hook state, the panel markup and the done event. */
async function shown(input: AskInput) {
  const result = await askRoute(input);
  const hook = (await import("../hooks/useOpenOrderAssistant")).useOpenOrderAssistant as Hook;
  const render = () => { cursor = 0; return hook(); };
  globalThis.fetch = (async () => new Response(result.text, { status: 200 })) as typeof fetch;
  render().setQuestion("Synthetic question");
  await render().ask(null);
  await flush();
  const state = render();
  const { AssistantPanel } = await import("../components/open-order/AssistantPanel");
  const html = renderToStaticMarkup(createElement(AssistantPanel, { assistant: state, corpus: "", currentSearchQuery: "" }));
  return { result, state, html };
}

test("display status: facets choose a status word only; the line and tooltip carry no facet text", () => {
  const uncertainty = [{ class: "interpretive_uncertainty", facet: FACET }];
  for (const answerState of ["supported", "partial", "not_answered"]) {
    const status = deriveDisplayStatus({ answerState, fallbackCode: "none", uncertainty, editionFacts: EF_OK, adjudicationOutage: false });
    assert.ok(Object.keys(STATUS_WORDS).includes(status), `${answerState}: a closed status`);
    const line = buildStatusLine({ editionFacts: EF_OK, displayStatus: status });
    assert.deepEqual(facetHits(JSON.stringify(line)), [], `${answerState}: no facet text`);
    // The same line as with no facets at all: the facet text has no way in.
    const bare = deriveDisplayStatus({ answerState, fallbackCode: "none", uncertainty: [], editionFacts: EF_OK, adjudicationOutage: false });
    assert.equal(status, bare, `${answerState}: a free-text facet does not change the status`);
  }
});

const WITHHELD: Array<[string, AskInput]> = [
  ["claim check rejects the draft", { draft: DRAFT, authorities: [SO], reject: ["claim-1", "claim-2"] }],
  ["claim check unavailable", { draft: DRAFT, authorities: [SO], validator: "throw" }],
];

for (const [name, input] of WITHHELD) {
  test(`withheld (${name}): the status line, the card and the debug copy carry no facet text`, async () => {
    const { result, state, html } = await shown(input);
    assert.equal(result.done.abstained, true, "the answer is withheld");
    assert.ok(Number(result.done.uncertaintyCount) >= 1, "the route recorded the trailer facet");
    const line = result.done.statusLine as StatusLine;
    assert.equal(line.tooltip, STATUS_TOOLTIPS[line.status], "the tooltip is the fixed tooltip for its status");
    assert.deepEqual(line, buildStatusLine({ editionFacts: EF_OK, displayStatus: line.status }), "the line is built from fixed wording");
    assert.equal(state.answerGate, "withheld");
    assert.deepEqual(facetHits(JSON.stringify(state.statusLine)), [], "hook status line");
    assert.deepEqual(facetHits(html), [], "panel markup");
    assert.deepEqual(facetHits(state.debugSnapshot), [], "debug copy");
    assert.deepEqual(facetHits(JSON.stringify(state.diagnostics)), [], "hook diagnostics");
  });
}

test("served: the done event carries the facet, but no rendered part of the card or the debug copy shows it", async () => {
  const { result, state, html } = await shown({ draft: DRAFT, authorities: [SO] });
  assert.equal(result.done.abstained, false, "the answer is served");
  assert.ok(facetHits(JSON.stringify(result.done.uncertainty)).length > 0, "the served done event carries the facet");
  assert.equal(state.answerGate, "served");
  assert.ok(html.includes("SO 990"), "the served card renders");
  assert.deepEqual(facetHits(JSON.stringify(result.done.statusLine)), [], "status line");
  assert.deepEqual(facetHits(html), [], "panel markup");
  assert.deepEqual(facetHits(state.debugSnapshot), [], "debug copy");
});

// The hook keeps the status line the done event sent, unchanged: on a served answer the done event also carries
// the facets, so this is the check that none of their text is folded into the line the card shows.
for (const [name, input] of [["served", { draft: DRAFT, authorities: [SO] }], ...WITHHELD] as Array<[string, AskInput]>) {
  test(`${name === "served" ? "served" : `withheld (${name})`}: the hook status line is the status line the done event sent`, async () => {
    const { result, state } = await shown(input);
    assert.deepEqual(state.statusLine, result.done.statusLine, "hook status line equals the done status line");
    assert.deepEqual(facetHits(JSON.stringify(state.statusLine)), [], "no facet text");
    assert.deepEqual(state.diagnostics.statusLine, result.done.statusLine, "debug status line equals the done status line");
  });
}
