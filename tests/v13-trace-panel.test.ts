// The trace panel is left out when the decision pipeline answered and the panel would be empty.
// Other routes render as before. Synthetic labels only. Mocks only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FALLBACK_NOTICE, TRACE_PANEL_SUMMARY } from "../lib/open-order/status-line";
import { EMPTY_AI_DIAGNOSTICS, type AiPipelineTrace, type UseOpenOrderAssistantReturn } from "../lib/open-order/types";
import { DIAGNOSTICS_WITH_TRACE, NOT_VERIFIED, SO_990, SUPPORTED, SYNTHETIC_PLAN, panel } from "./withheld-render-fixtures";

// A minimal hook runtime: state persists across calls, effects are skipped. It is handed only to the
// assistant hook module, so the panel still renders with the real React.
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
  return originalRequire.apply(this, [id]);
};

type Hook = () => UseOpenOrderAssistantReturn;
let useHook: Hook;
async function loadHook(): Promise<Hook> {
  if (!useHook) useHook = (await import("../hooks/useOpenOrderAssistant")).useOpenOrderAssistant as Hook;
  return useHook;
}
async function render(): Promise<UseOpenOrderAssistantReturn> {
  cursor = 0;
  return (await loadHook())();
}
async function panelOf(state: UseOpenOrderAssistantReturn): Promise<string> {
  const { AssistantPanel } = await import("../components/open-order/AssistantPanel");
  return renderToStaticMarkup(createElement(AssistantPanel, { assistant: state, corpus: "", currentSearchQuery: "" }));
}
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** Starts an ask against a stream whose events the test pushes one at a time. */
async function startAsk() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
  globalThis.fetch = (async () => new Response(stream, { status: 200 })) as typeof fetch;
  (await render()).setQuestion("Synthetic question");
  const asked = (await render()).ask(null);
  await flush();
  const push = async (event: string, data: unknown) => {
    controller.enqueue(new TextEncoder().encode(sse(event, data)));
    await flush();
  };
  const end = async () => { controller.close(); await asked; await flush(); };
  return { push, end };
}
const ANSWER = "The warden is allowed to light the harbour lamps at dusk. [SO 990]";
const TRACE: AiPipelineTrace = {
  schemaVersion: 2, requestId: "synthetic-request", buildCommit: null,
  stageTimeline: [{ key: "retrieving", label: "Retrieving authorities", atMs: 1 }],
};
const PIPELINE_TRACE: AiPipelineTrace = { ...TRACE, decisionPipeline: { outcome: "served", stage: "done", code: "served" } };
const SERVED = { ok: true, corpus: null, latencyMs: 1234, answerText: ANSWER, authorities: [SO_990], abstained: false, answerState: "supported", statusLine: SUPPORTED };
const WITHHELD = { ok: true, corpus: null, latencyMs: 1234, answerText: FALLBACK_NOTICE, authorities: [], abstained: true, answerState: "not_answered", statusLine: NOT_VERIFIED };

async function finish(done: Record<string, unknown>): Promise<UseOpenOrderAssistantReturn> {
  const { push, end } = await startAsk();
  await push("stage", { key: "retrieving", label: "Retrieving authorities" });
  await push("answer_delta", { text: done.answerText });
  await push("done", done);
  await end();
  return render();
}

const showsPanel = (html: string) => html.includes(TRACE_PANEL_SUMMARY) || html.includes("<details");

test("trace panel: left out for a served or withheld decision pipeline answer with nothing to show", async () => {
  const served = await finish({ ...SERVED, route: "decision_pipeline", trace: PIPELINE_TRACE });
  assert.equal(served.answerGate, "served");
  assert.equal(served.diagnostics.latencyMs, 1234);
  const html = await panelOf(served);
  assert.equal(showsPanel(html), false);
  assert.ok(html.includes("harbour lamps"));
  assert.ok(html.includes("Authorities used"));
  assert.ok(html.includes("Copy debug snapshot"));

  const withheld = await finish({ ...WITHHELD, route: "decision_pipeline", trace: { ...TRACE, decisionPipeline: { outcome: "withheld", stage: "choice", code: "none_chosen" } } });
  assert.equal(withheld.answerGate, "withheld");
  const withheldHtml = await panelOf(withheld);
  assert.equal(showsPanel(withheldHtml), false);
  assert.ok(withheldHtml.includes("data-answer-withheld"));
});

test("trace panel: other routes still show it with only a latency, also after a decision pipeline answer", async () => {
  await finish({ ...SERVED, route: "decision_pipeline", trace: PIPELINE_TRACE });
  for (const done of [SERVED, WITHHELD]) {
    for (const extra of [{ route: "semantic_selector", trace: TRACE }, { route: "incident_adjudication", trace: TRACE }, {}]) {
      const html = await panelOf(await finish({ ...done, ...extra }));
      assert.ok(html.includes("<span>" + TRACE_PANEL_SUMMARY + "</span>"));
    }
  }
});

test("trace panel: kept when the decision pipeline answer has something to show in it", async () => {
  const base = { answerGate: "served" as const, answerText: ANSWER, authorities: [SO_990], statusLine: SUPPORTED };
  const planned = await panel({ ...base, plan: SYNTHETIC_PLAN, diagnostics: { ...EMPTY_AI_DIAGNOSTICS, latencyMs: 1234, pipelineTrace: PIPELINE_TRACE } });
  assert.ok(showsPanel(planned));
  assert.ok(planned.includes("Retrieval plan"));
  const traced = await panel({ ...base, diagnostics: { ...DIAGNOSTICS_WITH_TRACE, pipelineTrace: PIPELINE_TRACE } });
  assert.ok(showsPanel(traced));
  assert.ok(traced.includes("Retrieval diagnostics"));
});
