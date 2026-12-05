// STOP guard for the Groq free tier: no adjudication request to Groq may carry an estimated input plus its
// max_tokens above 8,000 tokens per minute. Checked on the constants and on every request body the adapter
// builds. Synthetic labels and wording, mocked fetch only; no network or provider call.
import assert from "node:assert/strict";
import test from "node:test";
import {
  estimateGroqTokens,
  generateJson,
  GROQ_ADJUDICATION_INPUT_BUDGET,
  GROQ_ADJUDICATION_MAX_TOKENS,
  GROQ_ESTIMATE_CALL_OVERHEAD,
  GROQ_ESTIMATE_CHARS_PER_TOKEN,
  GROQ_FREE_TIER_TPM,
  resetGroqForTests,
  setGroqLoggerForTests,
  setGroqSleepForTests,
  streamText,
  type FetchLike,
} from "../lib/ai/groq";
import { buildV40SourceAdjudicationPrompt, V40_SOURCE_ADJUDICATION_SYSTEM_PROMPT as SYSTEM } from "../lib/ai/prompts";
import type { ProceduralSearchResult } from "../lib/procedural-search";

const FREE_TIER_TPM = 8000;
const ENV_KEYS = ["OPEN_ORDER_GROQ_ENABLED", "GROQ_API_KEY", "GROQ_MODEL", "OPEN_ORDER_INFERENCE_MODE"] as const;

function unit(label: string, length: number): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading: "Constructed heading", path: ["Constructed part"],
    pathText: "Constructed part", documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1,
    sectionContent: `${label}: constructed operative text. `.padEnd(length, "word "),
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}

/** Adjudication inputs from far under to far over the budget, including sub-units ranked low. */
function inputs(): string[] {
  const out: string[] = [];
  for (const count of [1, 2, 5, 10, 13, 14, 15, 17, 18, 20, 30, 40]) {
    for (const length of [200, 900, 1350, 2000]) {
      for (const pad of [0, 700, 5000, 25000]) {
        const labels = Array.from({ length: count }, (_, index) => `SO ${1300 + index}`);
        if (count > 3) labels.push("SO 1300(2)", "SO 1301(1)(a)");
        out.push(buildV40SourceAdjudicationPrompt({
          question: `Constructed question. ${"Constructed detail. ".repeat(pad / 20)}`,
          candidates: labels.map((label) => unit(label, length)),
          legacySelected: [],
        }));
      }
    }
  }
  // Unreadable inputs on both sides of the budget and of the TPM ceiling less the adjudication cap.
  const tenths = Math.round(GROQ_ESTIMATE_CHARS_PER_TOKEN * 10);
  const charsFor = (tokens: number) => Math.floor(((tokens - GROQ_ESTIMATE_CALL_OVERHEAD) * tenths) / 10) - SYSTEM.length;
  const ceiling = GROQ_FREE_TIER_TPM - GROQ_ADJUDICATION_MAX_TOKENS;
  for (const tokens of [1000, 6000, ceiling - 1, ceiling, ceiling + 1, GROQ_ADJUDICATION_INPUT_BUDGET - 1, GROQ_ADJUDICATION_INPUT_BUDGET,
    GROQ_ADJUDICATION_INPUT_BUDGET + 1, 7000, 8000]) out.push("x".repeat(charsFor(tokens)));
  return out;
}

async function capture(call: (fetchImpl: FetchLike) => Promise<unknown>): Promise<string[]> {
  const bodies: string[] = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    bodies.push(String(init?.body));
    return new Response(JSON.stringify({ error: { message: "bad request" } }), { status: 400, headers: { "Content-Type": "application/json" } });
  };
  await call(fetchImpl).catch(() => undefined);
  return bodies;
}

test("STOP guard: the adjudication budget plus the adjudication output cap stays within the 8,000 free-tier TPM", () => {
  assert.equal(GROQ_FREE_TIER_TPM, FREE_TIER_TPM);
  assert.ok(GROQ_ADJUDICATION_INPUT_BUDGET + GROQ_ADJUDICATION_MAX_TOKENS <= GROQ_FREE_TIER_TPM,
    `budget ${GROQ_ADJUDICATION_INPUT_BUDGET} + adjudication max_tokens ${GROQ_ADJUDICATION_MAX_TOKENS} exceeds ${GROQ_FREE_TIER_TPM}`);
});

test("STOP guard: every adjudication request the adapter builds keeps estimated input plus max_tokens within 8,000", async () => {
  const saved = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.OPEN_ORDER_GROQ_ENABLED = "true";
  process.env.GROQ_API_KEY = "gsk_test_key_not_real";
  process.env.GROQ_MODEL = "openai/gpt-oss-120b";
  setGroqSleepForTests(async () => {});
  setGroqLoggerForTests(() => {});
  let sent = 0;
  let trimmed = 0;
  let refused = 0;
  try {
    for (const prompt of inputs()) {
      const over = estimateGroqTokens(SYSTEM, prompt) > GROQ_ADJUDICATION_INPUT_BUDGET;
      for (const call of [
        (f: FetchLike) => generateJson({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt, temperature: 0 }, f),
        (f: FetchLike) => streamText({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt, temperature: 0 }, f),
        (f: FetchLike) => streamText({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt, temperature: 0, onChunk: () => {} }, f),
      ]) {
        const bodies = await capture(call);
        if (bodies.length === 0) refused += 1;
        for (const body of bodies) {
          const parsed = JSON.parse(body) as { max_tokens: number; messages: Array<{ role: string; content: string }> };
          assert.equal(parsed.max_tokens, GROQ_ADJUDICATION_MAX_TOKENS);
          const [system, user] = parsed.messages;
          const total = estimateGroqTokens(system.content, user.content) + parsed.max_tokens;
          assert.ok(total <= FREE_TIER_TPM, `adjudication request at ${total} exceeds ${FREE_TIER_TPM}`);
          sent += 1;
          if (over) trimmed += 1;
        }
      }
    }
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetGroqForTests();
  }
  assert.ok(sent > 0 && trimmed > 0 && refused > 0, `coverage: sent ${sent}, trimmed ${trimmed}, refused ${refused}`);
});
