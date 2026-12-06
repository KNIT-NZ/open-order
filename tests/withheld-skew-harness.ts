// Runs a read-only copy of an earlier client (its assistant hook, panel and debug snapshot code, copied
// byte for byte under tests/fixtures/client-skew/<commit>/) against an answer stream, one event at a time.
// The hook gets a minimal state runtime; the panel renders with the real React. Mocks only.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/** The main-branch client before the withheld card, and the withheld-card client. */
export const SKEW_CLIENTS = ["b693d4a3", "f6d4b1f8"] as const;
export type SkewClient = (typeof SKEW_CLIENTS)[number];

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
  if (typeof id === "string" && (id.endsWith(".css") || id.includes(".module.css"))) {
    const styles = new Proxy(
      { __esModule: true } as Record<string, unknown>,
      { get: (target, key) => (key in target ? target[key as string] : String(key)) },
    );
    styles.default = styles;
    return styles;
  }
  if (id === "react" && typeof this?.filename === "string" && this.filename.includes("/fixtures/client-skew/")
    && this.filename.endsWith("useOpenOrderAssistant.ts")) return fakeReact;
  return originalRequire.apply(this, [id]);
};

// The client copies are outside the type-check (they import "@/" paths that name this tree, not the commit
// they came from), so they load without the project settings: a "@/" import resolves to the copy when the
// copy has the file, as in the commit it came from, and to this tree otherwise; JSX compiles to
// React.createElement, so React is made global.
const SKEW_ROOT = "/fixtures/client-skew/";
const EXTENSIONS = [".ts", ".tsx", ".js", ".json"];
(globalThis as { React?: unknown }).React = React;
const resolver = nodeModule as unknown as { _resolveFilename: (request: string, parent: { filename?: string } | undefined, ...rest: unknown[]) => string };
const originalResolve = resolver._resolveFilename;
resolver._resolveFilename = function (this: unknown, request: string, parent: { filename?: string } | undefined, ...rest: unknown[]) {
  const from = parent?.filename ?? "";
  const at = from.indexOf(SKEW_ROOT);
  if (typeof request === "string" && request.startsWith("@/") && at >= 0) {
    const copyRoot = from.slice(0, from.indexOf("/", at + SKEW_ROOT.length));
    const treeRoot = from.slice(0, from.lastIndexOf("/tests/", at + 1));
    for (const root of [copyRoot, treeRoot]) {
      const base = `${root}/${request.slice(2)}`;
      if (EXTENSIONS.some((ext) => base.endsWith(ext)) && existsSync(base)) return originalResolve.call(this, base, parent, ...rest);
      for (const ext of EXTENSIONS) {
        if (existsSync(`${base}${ext}`)) return originalResolve.call(this, `${base}${ext}`, parent, ...rest);
      }
    }
  }
  return originalResolve.call(this, request, parent, ...rest);
};

/** The hook state an earlier client exposes; only the fields these tests read. */
export type SkewState = {
  authorities: Array<{ citationLabel?: unknown }>;
  answerText: string;
  error: string | null;
  isLoading: boolean;
  debugSnapshot: string;
  hasDebugSnapshot: boolean;
  statusLine: { text: string } | null;
  setQuestion: (value: string) => void;
  ask: (corpus: string | null) => Promise<void>;
};

type Loaded = { runHook: () => SkewState; AssistantPanel: (props: Record<string, unknown>) => unknown };
const loaded = new Map<SkewClient, Loaded>();

async function load(client: SkewClient): Promise<Loaded> {
  const known = loaded.get(client);
  if (known) return known;
  const hook = await import(`./fixtures/client-skew/${client}/hooks/useOpenOrderAssistant.ts`) as { useOpenOrderAssistant: () => SkewState };
  const panel = await import(`./fixtures/client-skew/${client}/components/open-order/AssistantPanel.tsx`) as Pick<Loaded, "AssistantPanel">;
  const next = { runHook: hook.useOpenOrderAssistant, AssistantPanel: panel.AssistantPanel };
  loaded.set(client, next);
  return next;
}

const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** The event blocks of a raw answer stream, in order, each ending in a blank line. */
export function streamBlocks(text: string): string[] {
  return text.split("\n\n").filter((block) => block.trim().length > 0).map((block) => `${block}\n\n`);
}

/** The event name of one block, or an empty string for a comment. */
export function blockEvent(block: string): string {
  const line = block.split("\n").find((item) => item.startsWith("event:"));
  return line ? line.slice("event:".length).trim() : "";
}

/** One mounted client: the hook state persists across asks until the next mount. */
export async function mountClient(client: SkewClient) {
  slots.length = 0;
  cursor = 0;
  const { runHook, AssistantPanel } = await load(client);
  const state = (): SkewState => {
    cursor = 0;
    return runHook();
  };
  const panel = (current: SkewState): string =>
    renderToStaticMarkup(createElement(AssistantPanel as never, { assistant: current, corpus: "", currentSearchQuery: "" }));
  /**
   * Asks a question against a stream, pushing its blocks one at a time. After each block the hook state is
   * read (which formats the debug snapshot) and the panel is rendered; onStep sees both.
   */
  const ask = async (question: string, text: string, onStep?: (step: { event: string; state: SkewState; html: string }) => void) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
    globalThis.fetch = (async () => new Response(body, { status: 200 })) as typeof fetch;
    state().setQuestion(question);
    const asked = state().ask(null);
    await flush();
    for (const block of streamBlocks(text)) {
      controller.enqueue(new TextEncoder().encode(block));
      await flush();
      const current = state();
      onStep?.({ event: blockEvent(block), state: current, html: panel(current) });
    }
    controller.close();
    await asked;
    await flush();
    const final = state();
    return { state: final, html: panel(final) };
  };
  return { ask, state, panel };
}

/** Markup an authority card draws: the heading text, card, corpus chip, cite link, path separator and source link. */
export const AUTHORITY_MARKUP = ["Authorities used", "aiAuthorityCard", "corpusTab", "aiAuthorityCitation", "aiAuthorityHeading", "aiAuthorityPath", " › ", ">Source<"];

/**
 * The debug panel draws each retrieval as a card with the same class names: "Query n", whether it matched a
 * row, and its result count and corpus. A card with no top-result line carries no unit label; it is removed
 * before the authority markup check. A card that lists top results is left in, so the check fails on it.
 */
const RETRIEVAL_CARD = /<div class="aiAuthorityCard"><div class="aiAuthorityContent"><div class="aiAuthorityCitationRow"><span class="aiAuthorityCitation">Query \d+<\/span><span class="aiAuthorityHeading">(?:matched a row|no row)<\/span><\/div><div class="aiAuthorityPath">[^<]*<\/div><\/div><\/div>/g;
export function withoutRetrievalCards(html: string): string {
  return html.replace(RETRIEVAL_CARD, "");
}
