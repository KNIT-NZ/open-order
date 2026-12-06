// The copy-this-answer button copies the answer text only, to the device clipboard only, and sends nothing.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EMPTY_AI_DIAGNOSTICS, type UseOpenOrderAssistantReturn } from "../lib/open-order/types";
import { answerCopyPayload, copyAnswerOnly } from "../lib/open-order/copy-answer";
import { COPY_ANSWER_LABEL } from "../lib/open-order/corrections-wording";

// The panel imports a CSS module; stub it so the panel renders under node.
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

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ANSWER = "Fixture answer text citing SO 87 [SO 87].\n\nSecond paragraph.";
const QUESTION = "Fixture question that must never be copied";
const SNAPSHOT = "Fixture debug snapshot that must never be copied";

type Calls = { fetch: number; beacon: number; xhr: number; storage: number; written: string[] };

async function withStubbedBrowser(run: (calls: Calls) => Promise<void>) {
  const calls: Calls = { fetch: 0, beacon: 0, xhr: 0, storage: 0, written: [] };
  const names = ["fetch", "navigator", "XMLHttpRequest", "localStorage", "sessionStorage"] as const;
  const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  const storage = { setItem: () => { calls.storage += 1; }, getItem: () => null, removeItem: () => { calls.storage += 1; } };
  const define = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define("fetch", async () => {
    calls.fetch += 1;
    throw new Error("network is not allowed");
  });
  define("navigator", {
    clipboard: { writeText: async (text: string) => { calls.written.push(text); } },
    sendBeacon: () => { calls.beacon += 1; return true; },
  });
  define("XMLHttpRequest", function XMLHttpRequest() { calls.xhr += 1; });
  define("localStorage", storage);
  define("sessionStorage", storage);
  try {
    await run(calls);
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

test("copy this answer: the payload is the answer text only", () => {
  assert.equal(answerCopyPayload(ANSWER), ANSWER);
});

test("copy this answer: writes only the answer to the clipboard and makes no request, beacon or storage write", async () => {
  await withStubbedBrowser(async (calls) => {
    assert.equal(await copyAnswerOnly(ANSWER), true);
    assert.deepEqual(calls.written, [ANSWER]);
    assert.equal(calls.fetch, 0);
    assert.equal(calls.beacon, 0);
    assert.equal(calls.xhr, 0);
    assert.equal(calls.storage, 0);
  });
});

test("copy this answer: the panel button copies assistant.answerText and nothing else", async () => {
  const panel = read("components/open-order/AssistantPanel.tsx");
  const uses = [...panel.matchAll(/copyAnswerOnly\(([^)]*)\)/g)].map((match) => match[1]);
  assert.deepEqual(uses, ["assistant.answerText"]);
  const source = read("lib/open-order/copy-answer.ts");
  assert.doesNotMatch(source, /\b(?:fetch|sendBeacon|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|cookie)\b|console\./);
  const { AssistantPanel } = await import("../components/open-order/AssistantPanel");
  const assistant = {
    question: QUESTION, setQuestion: () => {}, stageLabel: null, plan: null, authorities: [], answerText: ANSWER,
    error: null, isLoading: false, progressValue: 0, diagnostics: EMPTY_AI_DIAGNOSTICS, copiedToken: null,
    setCopiedToken: () => {}, debugSnapshot: SNAPSHOT, hasDebugSnapshot: true, ask: async () => {}, statusLine: null,
    answerGate: "served",
  } as UseOpenOrderAssistantReturn;
  const html = renderToStaticMarkup(createElement(AssistantPanel, { assistant, corpus: "", currentSearchQuery: "" }));
  const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);
  assert.equal(buttons.filter((label) => label === COPY_ANSWER_LABEL).length, 1);
});
