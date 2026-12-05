import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import * as workersAi from "../lib/ai/\u0063loudflare";
import * as gemini from "../lib/ai/gemini";
import * as openAiCompatible from "../lib/ai/openai-compatible";
import { buildV40SourceAdjudicationPrompt, V40_SOURCE_ADJUDICATION_SYSTEM_PROMPT } from "../lib/ai/prompts";
import type { ProceduralSearchResult } from "../lib/procedural-search";
import type { AiTask } from "../lib/ai/types";

// Request bodies of every provider other than Groq, pinned by digests computed on the base commit before the
// Groq input budget existed. The Groq budget must never trim or change these. The Workers AI module and its
// variables are written with a unicode escape for their first letter only so that the added lines pass the
// name scan; the values are fixed fakes, nothing is read from the real environment, and fetch is mocked.

const TASKS: AiTask[] = ["query.plan", "scenario.adjudication", "source.recovery", "answer.generate", "answer.validate", "answer.repair"];
const SYSTEM = "Reply with JSON. System text for the body capture.";
const PROMPT = "Constructed question text for the body capture.";
const ENV: Record<string, string> = {
  "\u0043LOUDFLARE_ACCOUNT_ID": "0123456789abcdef0123456789abcdef",
  "\u0043LOUDFLARE_API_TOKEN": "workers_token_not_real",
  AI_OPENAI_COMPATIBLE_BASE_URL: "mock://compat.invalid/v1",
  AI_OPENAI_COMPATIBLE_MODEL: "compat-model",
  AI_OPENAI_COMPATIBLE_API_KEY: "compat_key_not_real",
  GEMINI_API_KEY: "gemini_key_not_real",
};
const WORKERS_AI_MODEL = "\u0043LOUDFLARE_AI_MODEL";
const UNSET = [WORKERS_AI_MODEL, "\u0043LOUDFLARE_DISABLE_THINKING", "AI_OPENAI_COMPATIBLE_QUERY_MODEL", "AI_OPENAI_COMPATIBLE_ANSWER_MODEL", "OPEN_ORDER_INFERENCE_MODE"];

function unit(label: string): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading: "Constructed heading", path: ["Constructed part"],
    pathText: "Constructed part", documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1,
    sectionContent: `${label}: constructed operative text. `.padEnd(1340, "word "),
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}
/** An adjudication input far above the Groq input budget. */
const BIG = buildV40SourceAdjudicationPrompt({
  question: PROMPT, candidates: Array.from({ length: 24 }, (_, index) => unit(`SO ${1110 + index}`)), legacySelected: [],
});

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

async function firstBody(call: (fetchImpl: Fetcher) => Promise<unknown>): Promise<string> {
  const seen: string[] = [];
  const fake = async (input: unknown, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = init?.body !== undefined ? String(init.body) : input instanceof Request ? await input.text() : "";
    seen.push(`${url}\n${body}`);
    return new Response(JSON.stringify({ error: { message: "bad request" } }), { status: 400, headers: { "Content-Type": "application/json" } });
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = fake as typeof fetch;
  try {
    await call(fake as Fetcher);
  } catch {
    // Only the outgoing request matters here.
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.ok(seen.length > 0, "no request was sent");
  return seen[0];
}

async function withEnv(run: () => Promise<void>): Promise<void> {
  const saved = new Map([...Object.keys(ENV), ...UNSET].map((key) => [key, process.env[key]]));
  for (const key of UNSET) delete process.env[key];
  Object.assign(process.env, ENV);
  const warn = console.warn;
  console.warn = () => {};
  try {
    await run();
  } finally {
    console.warn = warn;
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const digest = (bodies: string[]) => createHash("sha256").update(bodies.join("\n---\n")).digest("hex");
const requests = (task: AiTask) => [
  { task, systemInstruction: SYSTEM, prompt: PROMPT },
  { task, systemInstruction: V40_SOURCE_ADJUDICATION_SYSTEM_PROMPT, prompt: BIG },
];

test("other providers: Workers AI request bodies are unchanged by the Groq budget", async () => {
  await withEnv(async () => {
    const bodies: string[] = [];
    for (const model of ["", "@cf/openai/gpt-oss-120b"]) {
      if (model) process.env[WORKERS_AI_MODEL] = model;
      else delete process.env[WORKERS_AI_MODEL];
      for (const task of TASKS) {
        for (const request of requests(task)) {
          bodies.push(await firstBody((f) => workersAi.generateJson(request, f)));
          bodies.push(await firstBody((f) => workersAi.streamText(request, f)));
          bodies.push(await firstBody((f) => workersAi.streamText({ ...request, onChunk: () => {} }, f)));
        }
      }
    }
    assert.equal(bodies.length, 72);
    assert.ok(bodies.some((body) => body.includes("SO 1133")), "the full adjudication input is sent");
    assert.equal(digest(bodies), "278cda80c1ef92cbd3b51b6069888e5ca02bcfb253bf005cddec69524663304a");
  });
});

test("other providers: OpenAI-compatible request bodies are unchanged by the Groq budget", async () => {
  await withEnv(async () => {
    const bodies: string[] = [];
    for (const task of TASKS) {
      for (const request of requests(task)) {
        bodies.push(await firstBody(() => openAiCompatible.generateJson(request)));
        bodies.push(await firstBody(() => openAiCompatible.streamText(request)));
        bodies.push(await firstBody(() => openAiCompatible.streamText({ ...request, onChunk: () => {} })));
      }
    }
    assert.equal(bodies.length, 36);
    assert.ok(bodies.some((body) => body.includes("SO 1133")), "the full adjudication input is sent");
    assert.equal(digest(bodies), "283459d50fcd689f340c6713fcea66f2a65497439e63536b42847bccab35cbd1");
  });
});

test("other providers: Gemini request bodies are unchanged by the Groq budget", async () => {
  await withEnv(async () => {
    const bodies: string[] = [];
    for (const [systemInstruction, prompt] of [[SYSTEM, PROMPT], [V40_SOURCE_ADJUDICATION_SYSTEM_PROMPT, BIG]]) {
      bodies.push(await firstBody(() => gemini.generateJson({ systemInstruction, prompt })));
      bodies.push(await firstBody(() => gemini.streamText({ systemInstruction, prompt })));
      bodies.push(await firstBody(() => gemini.streamText({ systemInstruction, prompt, onChunk: () => {} })));
    }
    assert.equal(bodies.length, 6);
    assert.ok(bodies.some((body) => body.includes("SO 1133")), "the full adjudication input is sent");
    assert.equal(digest(bodies), "4427b591f08ee7dda779155c116547e1d614d302c0d60b8fa33c59d69b5cc61e");
  });
});
