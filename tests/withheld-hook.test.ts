// Runs the real assistant hook against a scripted answer stream: answer_delta and authorities events
// before done never make the answer served; the done event alone decides. Synthetic labels only. Mocks only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FALLBACK_NOTICE, WITHHELD_CARD_NOTICE, type StatusLine } from "../lib/open-order/status-line";
import type { UseOpenOrderAssistantReturn } from "../lib/open-order/types";
import { NOT_VERIFIED, SERVED_TEXT, SO_990, SR_990, SUPPORTED, WITHHELD_TEXT } from "./withheld-render-fixtures";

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

const authorities = [SO_990, SR_990];
const hasLabel = (html: string) => /SO 99\d|99\d\/\d/.test(html);

test("hook: a withheld answer stays pending through answer_delta and authorities, and done withholds it", async () => {
  const { push, end } = await startAsk();
  assert.equal((await render()).answerGate, "pending");
  await push("answer_delta", { text: WITHHELD_TEXT });
  let state = await render();
  assert.ok(state.answerText.includes("[SO 990]"));
  assert.equal(state.answerGate, "pending");
  assert.equal(hasLabel(await panelOf(state)), false);
  await push("authorities", { authorities });
  state = await render();
  assert.equal(state.authorities.length, 2);
  assert.equal(state.answerGate, "pending");
  assert.equal(hasLabel(await panelOf(state)), false);
  await push("done", {
    ok: true, answerText: WITHHELD_TEXT, authorities, abstained: true, answerState: "not_answered", statusLine: NOT_VERIFIED,
  });
  await end();
  state = await render();
  assert.equal(state.isLoading, false);
  assert.equal(state.answerGate, "withheld");
  const html = await panelOf(state);
  assert.ok(html.includes(WITHHELD_CARD_NOTICE));
  assert.equal(hasLabel(html), false);
  assert.equal(html.includes("debug snapshot"), false);
});

test("hook: a served answer is held until done, then served", async () => {
  const { push, end } = await startAsk();
  await push("answer_delta", { text: SERVED_TEXT });
  await push("authorities", { authorities });
  let state = await render();
  assert.equal(state.answerGate, "pending");
  assert.equal(hasLabel(await panelOf(state)), false);
  await push("done", {
    ok: true, answerText: SERVED_TEXT, authorities, abstained: false, answerState: "supported", statusLine: SUPPORTED as StatusLine,
  });
  await end();
  state = await render();
  assert.equal(state.answerGate, "served");
  const html = await panelOf(state);
  assert.ok(html.includes("SO 990"));
  assert.ok(html.includes("Copy debug snapshot"));
});

test("hook: a stream that ends without done, or with an error event, never serves", async () => {
  let run = await startAsk();
  await run.push("answer_delta", { text: SERVED_TEXT });
  await run.push("authorities", { authorities });
  await run.end();
  let state = await render();
  assert.equal(state.answerGate, "pending");
  assert.ok(state.error);
  assert.equal(hasLabel(await panelOf(state)), false);

  run = await startAsk();
  await run.push("answer_delta", { text: SERVED_TEXT });
  await run.push("error", { message: "Synthetic failure" });
  await run.end();
  state = await render();
  assert.equal(state.answerGate, "pending");
  assert.equal(hasLabel(await panelOf(state)), false);
});

test("hook: a done event without the abstained flag withholds, and a new ask resets to pending", async () => {
  let run = await startAsk();
  await run.push("answer_delta", { text: SERVED_TEXT });
  await run.push("done", { ok: true, answerText: SERVED_TEXT, authorities, answerState: "supported" });
  await run.end();
  assert.equal((await render()).answerGate, "withheld");

  run = await startAsk();
  const state = await render();
  assert.equal(state.answerGate, "pending");
  assert.equal(state.answerText, "");
  await run.end();
});

test("hook: a server-withheld done (notice only, empty list) shows the notice and no earlier list", async () => {
  // A served answer first, so the previous list is in hook state.
  let run = await startAsk();
  await run.push("answer_delta", { text: SERVED_TEXT });
  await run.push("authorities", { authorities });
  await run.push("done", {
    ok: true, answerText: SERVED_TEXT, authorities, abstained: false, answerState: "supported", statusLine: SUPPORTED as StatusLine,
  });
  await run.end();
  assert.equal((await render()).authorities.length, 2);
  // The server now sends a withheld answer as its lead notice only: no answer text event, no authorities
  // event, and an empty done list with the count of listed entries.
  run = await startAsk();
  await run.push("done", {
    ok: true, answerText: FALLBACK_NOTICE, authorities: [], withheldAuthorityCount: 2,
    abstained: true, answerState: "not_answered", statusLine: NOT_VERIFIED,
  });
  await run.end();
  const state = await render();
  assert.equal(state.answerGate, "withheld");
  assert.deepEqual(state.authorities, [], "the previous list is not kept");
  assert.equal(state.answerText, FALLBACK_NOTICE, "the notice from the done event is the answer text");
  const html = await panelOf(state);
  assert.ok(html.includes(WITHHELD_CARD_NOTICE));
  assert.equal(hasLabel(html), false);
});
