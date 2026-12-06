// A withheld payload (empty lists with counts), and nulled trace labels on a served answer, pass through the
// client without throwing: the hook mapping, the panel render, the debug snapshot and the status line. A null
// label still renders as empty text. Mocks only.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CiteTargetMonitor } from "../lib/ai/cite-target";
import { emissionLabel } from "../lib/citations/emission-label";
import { buildCanonicalCitationHref, formatAiDebugSnapshot } from "../lib/open-order/format";
import { FALLBACK_NOTICE, statusLineFromEvents } from "../lib/open-order/status-line";
import { EMPTY_AI_DIAGNOSTICS, type AiAuthority, type AiPipelineTrace, type UseOpenOrderAssistantReturn } from "../lib/open-order/types";
import { browserCiteTargetMonitor } from "../lib/open-order/withheld-payload";
import { answerDraft, askRoute, authority, QUOTE } from "./answer-route-harness";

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

const SO = authority("SO 990", "s990");
const SR = authority("SR 990/1", "r990", "speakers_rulings");
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [SR 990/1]`]],
]);
const MONITOR: CiteTargetMonitor = {
  actorPower: 1, acted: 1, servedConferring: 1, withheldNoConferring: 0, notServedBefore: 0,
  demoted: { "SR 991/1": 1 },
  changed: { before: ["SO 990", "SR 991/1"], after: ["SO 990"], paragraph: "SO 990" },
  coServed: 1, added: [], flags: {}, stop: null,
  mon5: { trimmed_to_conferring: { "SR 991/1": 1 } },
};

/** What the hook does with an authorities list from the authorities or done event. */
function hookAuthorities(list: unknown): AiAuthority[] {
  return ((list ?? []) as AiAuthority[]).map((item) => ({
    ...item,
    canonicalHref: buildCanonicalCitationHref(item.citationLabel, item.documentCorpus, item.sectionKey),
  }));
}

async function renderPanel(answerText: string, authorities: AiAuthority[], trace: unknown, answerGate: "served" | "withheld"): Promise<string> {
  const { AssistantPanel } = await import("../components/open-order/AssistantPanel");
  const diagnostics = { ...EMPTY_AI_DIAGNOSTICS, authorities, answerText, pipelineTrace: trace as AiPipelineTrace };
  const assistant = {
    // answerGate is read only by a client that gates on it; an older client ignores the extra field.
    question: "May the House suspend the sitting?", setQuestion: () => {}, stageLabel: null, plan: null, authorities, answerText, answerGate,
    error: null, isLoading: false, progressValue: 100, diagnostics, copiedToken: null,
    setCopiedToken: () => {}, debugSnapshot: formatAiDebugSnapshot(diagnostics), hasDebugSnapshot: true, ask: async () => {}, statusLine: null,
  } as unknown as UseOpenOrderAssistantReturn;
  return renderToStaticMarkup(createElement(AssistantPanel, { assistant, corpus: "", currentSearchQuery: "" }));
}

test("client: a null label renders as empty text and never throws", () => {
  assert.equal(emissionLabel(null), "");
  assert.equal(emissionLabel(undefined), "");
  assert.equal(emissionLabel("990/1"), "SR 990/1", "a real label is shown as before");
  assert.doesNotThrow(() => buildCanonicalCitationHref(null as unknown as string, "standing_orders", null as unknown as string));
});

test("client: a withheld payload passes the hook mapping, panel, snapshot and status line", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO, SR], validator: "throw" });
  assert.equal(result.done.answerText, FALLBACK_NOTICE);
  const listed = result.done.authorities as Array<{ citationLabel: unknown }>;
  assert.deepEqual(listed, [], "no entry reaches the client");
  assert.equal(result.done.withheldAuthorityCount, 2, "the count of listed entries does");
  const authorities = hookAuthorities(listed);
  const html = await renderPanel(String(result.done.answerText), authorities, result.done.trace, "withheld");
  for (const label of ["SO 990", "SR 990/1"]) assert.equal(html.includes(label), false, label);
  assert.doesNotThrow(() => statusLineFromEvents([{ event: "done", data: result.done }]));
  assert.doesNotThrow(() => formatAiDebugSnapshot({ ...EMPTY_AI_DIAGNOSTICS, authorities, pipelineTrace: result.done.trace as AiPipelineTrace }));
});

test("client: a served payload with nulled trace labels passes the hook mapping, panel, snapshot and status line", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO, SR] });
  assert.equal(result.done.abstained, false);
  const trace = { ...(result.done.trace as object), citeTarget: browserCiteTargetMonitor(MONITOR, true) };
  assert.equal(JSON.stringify(trace).includes("null"), true, "the trace carries a null label");
  const done: Record<string, unknown> = { ...result.done, trace };
  const authorities = hookAuthorities(done.authorities);
  const html = await renderPanel(String(done.answerText), authorities, trace, "served");
  assert.equal(html.includes("SO 990"), true, "served labels render as before");
  assert.doesNotThrow(() => statusLineFromEvents([{ event: "done", data: done }]));
  assert.doesNotThrow(() => formatAiDebugSnapshot({ ...EMPTY_AI_DIAGNOSTICS, authorities, pipelineTrace: trace as AiPipelineTrace }));
});
