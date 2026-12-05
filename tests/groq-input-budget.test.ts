import assert from "node:assert/strict";
import test from "node:test";
import {
  estimateGroqTokens,
  fitGroqAdjudicationPrompt,
  generateJson,
  GROQ_ADJUDICATION_INPUT_BUDGET,
  GROQ_ADJUDICATION_MAX_TOKENS,
  GROQ_ESTIMATE_CALL_OVERHEAD,
  GROQ_ESTIMATE_CHARS_PER_TOKEN,
  GROQ_FREE_TIER_TPM,
  GROQ_MAX_OUTPUT_TOKENS,
  resetGroqForTests,
  setGroqLoggerForTests,
  setGroqSleepForTests,
  streamText,
  type FetchLike,
} from "../lib/ai/groq";
import { buildV40SourceAdjudicationPrompt, V40_SOURCE_ADJUDICATION_SYSTEM_PROMPT as SYSTEM } from "../lib/ai/prompts";
import type { ProceduralSearchResult } from "../lib/procedural-search";
import type { AiTask } from "../lib/ai/types";

// Groq adjudication input budget and output caps. Synthetic labels and wording, mocked fetch only; no network.

const TASKS: AiTask[] = ["query.plan", "scenario.adjudication", "source.recovery", "answer.generate", "answer.validate", "answer.repair"];
const ENV_KEYS = ["OPEN_ORDER_GROQ_ENABLED", "GROQ_API_KEY", "GROQ_MODEL", "OPEN_ORDER_INFERENCE_MODE"] as const;
// (6,464 - 70) x 4.0: the largest system plus user length whose estimate is the budget.
const LIMIT_CHARS = 25_576;

function unit(label: string, body: string): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading: "Constructed heading", path: ["Constructed part"],
    pathText: "Constructed part", documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1,
    sectionContent: body,
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}
const body = (label: string) => `${label}: constructed operative text. `.padEnd(1300, "word ");
const ADMITTED = ["SO 990", "SO 991"];
const TAIL = Array.from({ length: 12 }, (_, index) => `SO ${1110 + index}`);
type Parsed = { sources: Array<{ citationLabel: string; text: string }> } & Record<string, unknown>;
const parse = (prompt: string) => JSON.parse(prompt) as Parsed;
const labelsOf = (prompt: string) => parse(prompt).sources.map((source) => source.citationLabel);
const promptFor = (candidates: string[], admitted: string[], question: string) => buildV40SourceAdjudicationPrompt({
  question, candidates: candidates.map((label) => unit(label, body(label))), legacySelected: admitted.map((label) => unit(label, body(label))),
});
/** A prompt whose system plus user text is exactly the given number of characters. */
function promptOfLength(candidates: string[], admitted: string[], chars: number): string {
  const pad = chars - SYSTEM.length - promptFor(candidates, admitted, "").length;
  assert.ok(pad >= 0, "constructed prompt is already too long");
  return promptFor(candidates, admitted, "q".repeat(pad));
}
const fits = (prompt: string) => estimateGroqTokens(SYSTEM, prompt) <= GROQ_ADJUDICATION_INPUT_BUDGET;
const LIST = [...ADMITTED, ...TAIL];

test("groq estimate: ceil(chars / 4.0) + 70 per call, with the budget and caps pinned", () => {
  assert.equal(GROQ_ESTIMATE_CHARS_PER_TOKEN, 4.0);
  assert.equal(GROQ_ESTIMATE_CALL_OVERHEAD, 70);
  assert.equal(GROQ_ADJUDICATION_INPUT_BUDGET, 6464);
  assert.equal(GROQ_ADJUDICATION_INPUT_BUDGET + GROQ_ADJUDICATION_MAX_TOKENS, GROQ_FREE_TIER_TPM);
  assert.equal(GROQ_ADJUDICATION_MAX_TOKENS, 1536);
  assert.equal(GROQ_MAX_OUTPUT_TOKENS, 1024);
  assert.equal(GROQ_FREE_TIER_TPM, 8000);
  assert.equal(estimateGroqTokens("", ""), 70);
  assert.equal(estimateGroqTokens("a".repeat(4), ""), 71);
  assert.equal(estimateGroqTokens("a".repeat(4), "b"), 72);
  assert.equal(estimateGroqTokens("abc", "de"), 72);
  assert.equal(estimateGroqTokens("a".repeat(400), "b".repeat(400)), 270);
  assert.equal(LIMIT_CHARS, (6464 - 70) * 4);
  assert.equal(estimateGroqTokens("", "x".repeat(LIMIT_CHARS - 3)), 6464);
  assert.equal(estimateGroqTokens("", "x".repeat(LIMIT_CHARS)), 6464);
  assert.equal(estimateGroqTokens("", "x".repeat(LIMIT_CHARS + 1)), 6465);
  assert.equal(estimateGroqTokens("", "x".repeat(LIMIT_CHARS - 4)), 6463);
});

test("groq budget boundary: an estimate of exactly 6,464 is sent as given; one character more drops the last unit only", () => {
  const exact = promptOfLength(LIST, ADMITTED, LIMIT_CHARS);
  assert.equal(estimateGroqTokens(SYSTEM, exact), 6464);
  assert.equal(fitGroqAdjudicationPrompt(SYSTEM, exact), exact);
  const over = promptOfLength(LIST, ADMITTED, LIMIT_CHARS + 1);
  assert.equal(estimateGroqTokens(SYSTEM, over), 6465);
  const fitted = fitGroqAdjudicationPrompt(SYSTEM, over);
  assert.ok(fitted !== null && fits(fitted));
  assert.deepEqual(labelsOf(fitted), LIST.slice(0, -1));
});

test("groq budget boundary through the adapter: at 6,464 the input is sent as given; one character more is trimmed or fails closed", async () => {
  const exact = promptOfLength(LIST, ADMITTED, LIMIT_CHARS);
  const over = promptOfLength(LIST, ADMITTED, LIMIT_CHARS + 1);
  const flatExact = "x".repeat(LIMIT_CHARS - SYSTEM.length);
  const flatOver = "x".repeat(LIMIT_CHARS - SYSTEM.length + 1);
  assert.equal(estimateGroqTokens(SYSTEM, flatExact), 6464);
  assert.equal(estimateGroqTokens(SYSTEM, flatOver), 6465);
  await withGroq(async () => {
    for (const call of CALLS) {
      const atBudget = await capture(call(exact));
      assert.equal(atBudget.bodies.length, 1);
      assert.equal(sentPrompt(atBudget.bodies[0]), exact, "at the budget the input is sent as given");
      assert.equal(sentMaxTokens(atBudget.bodies[0]), GROQ_ADJUDICATION_MAX_TOKENS);
      const flatAtBudget = await capture(call(flatExact));
      assert.equal(flatAtBudget.bodies.length, 1);
      assert.equal(sentPrompt(flatAtBudget.bodies[0]), flatExact, "at the budget an unreadable input is sent as given");
      const oneOver = await capture(call(over));
      assert.equal(oneOver.bodies.length, 1);
      assert.deepEqual(labelsOf(sentPrompt(oneOver.bodies[0])), LIST.slice(0, -1), "one character over drops the last unit");
      const flatOneOver = await capture(call(flatOver));
      assert.equal(flatOneOver.bodies.length, 0, "one character over with nothing to drop sends nothing");
      assert.equal((flatOneOver.error as { rawMessage?: string })?.rawMessage, "groq_input_budget");
    }
  });
});

test("groq budget: only whole units are dropped, from the tail only, with order and every kept byte unchanged", () => {
  for (const extra of [1, 1400, 3 * 1400, 6 * 1400, 10 * 1400]) {
    const over = promptOfLength(LIST, ADMITTED, LIMIT_CHARS + extra);
    const fitted = fitGroqAdjudicationPrompt(SYSTEM, over);
    assert.ok(fitted !== null && fits(fitted), `extra ${extra}`);
    const before = parse(over);
    const after = parse(fitted);
    const kept = after.sources.length;
    assert.ok(kept < before.sources.length, `extra ${extra}: something was dropped`);
    assert.deepEqual(after.sources, before.sources.slice(0, kept), `extra ${extra}: a prefix of whole units, in order, unchanged`);
    const { sources: _a, ...restBefore } = before;
    const { sources: _b, ...restAfter } = after;
    assert.deepEqual(restAfter, restBefore, "only the source list changes");
    assert.deepEqual(Object.keys(after), Object.keys(before));
    const oneMore = JSON.stringify({ ...before, sources: before.sources.slice(0, kept + 1) });
    assert.equal(fits(oneMore), false, `extra ${extra}: no more units are dropped than needed`);
  }
});

test("groq budget: the admitted pack is kept even when every other unit has to go", () => {
  const over = promptOfLength(LIST, ADMITTED, LIMIT_CHARS + 11 * 1400);
  const fitted = fitGroqAdjudicationPrompt(SYSTEM, over);
  assert.ok(fitted !== null && fits(fitted));
  assert.deepEqual(labelsOf(fitted).slice(0, 2), ADMITTED);
  // An admitted unit listed after tail units: it and every unit before it stay; only units after it are dropped.
  const mixed = ["SO 990", "SO 1110", "SO 1111", "SO 995", ...TAIL.slice(2)];
  const mixedFit = fitGroqAdjudicationPrompt(SYSTEM, promptOfLength(mixed, ["SO 990", "SO 995"], LIMIT_CHARS + 4 * 1400));
  assert.ok(mixedFit !== null && fits(mixedFit));
  assert.deepEqual(labelsOf(mixedFit).slice(0, 4), mixed.slice(0, 4));
});

test("groq budget: still over budget with only the admitted pack (or the first unit) left fails closed with no request", async () => {
  const packOver = promptFor(LIST, ADMITTED, "q".repeat(LIMIT_CHARS));
  assert.equal(fitGroqAdjudicationPrompt(SYSTEM, packOver), null);
  const mixedOver = promptOfLength(["SO 990", "SO 1110", "SO 1111", "SO 995", ...TAIL.slice(2)], ["SO 990", "SO 995"], LIMIT_CHARS + 12 * 1400);
  assert.equal(fitGroqAdjudicationPrompt(SYSTEM, mixedOver), null, "units up to the last admitted one are never dropped");
  assert.equal(fitGroqAdjudicationPrompt(SYSTEM, promptFor(TAIL, [], "q".repeat(LIMIT_CHARS))), null, "with no admitted pack the first unit stays");
  assert.equal(fitGroqAdjudicationPrompt(SYSTEM, promptFor([], [], "q".repeat(LIMIT_CHARS))), null);
  assert.equal(fitGroqAdjudicationPrompt(SYSTEM, "x".repeat(LIMIT_CHARS)), null, "an unreadable over-budget prompt fails closed");
  await withGroq(async () => {
    for (const call of CALLS) {
      const { bodies, error } = await capture(call(packOver));
      assert.equal(bodies.length, 0);
      const failure = error as { kind?: string; retryable?: boolean; rawMessage?: string };
      assert.equal(failure?.kind, "upstream");
      assert.equal(failure?.retryable, false);
      assert.equal(failure?.rawMessage, "groq_input_budget");
    }
  });
});

test("groq budget: with no admitted pack the first source is never dropped, even when the question alone would fit", async () => {
  // Control: the question fits with the first source, so exactly the first source is kept and the whole tail goes.
  const padFirst = LIMIT_CHARS - SYSTEM.length - promptFor(TAIL.slice(0, 1), [], "").length;
  assert.equal(estimateGroqTokens(SYSTEM, promptFor(TAIL.slice(0, 1), [], "q".repeat(padFirst))), GROQ_ADJUDICATION_INPUT_BUDGET);
  const firstFits = fitGroqAdjudicationPrompt(SYSTEM, promptFor(TAIL, [], "q".repeat(padFirst)));
  assert.ok(firstFits !== null && fits(firstFits));
  assert.deepEqual(labelsOf(firstFits), TAIL.slice(0, 1), "the tail is dropped and the first source stays");
  // The question fits with no sources at all but not with the first source: the first source is not dropped to make
  // room, so the call fails closed with no request.
  const padNone = LIMIT_CHARS - SYSTEM.length - promptFor([], [], "").length;
  assert.ok(fits(promptFor([], [], "q".repeat(padNone))), "with every source gone the prompt would fit");
  const firstOver = promptFor(TAIL, [], "q".repeat(padNone));
  assert.equal(fits(promptFor(TAIL.slice(0, 1), [], "q".repeat(padNone))), false, "the first source alone does not fit");
  assert.equal(fitGroqAdjudicationPrompt(SYSTEM, firstOver), null);
  await withGroq(async () => {
    for (const call of CALLS) {
      const { bodies, error } = await capture(call(firstOver));
      assert.equal(bodies.length, 0, "no request with the first source dropped");
      assert.equal((error as { rawMessage?: string })?.rawMessage, "groq_input_budget");
    }
  });
});

test("groq budget: a budget refusal logs its own input_budget class with counts only, never prompt, question or source text", async () => {
  const over = promptFor(TAIL, [], `Constructed refusal question refusal-marker ${"q".repeat(LIMIT_CHARS)}`);
  await withGroq(async () => {
    for (const call of CALLS) {
      const records: unknown[] = [];
      setGroqLoggerForTests((record) => { records.push(record); });
      const { bodies, error } = await capture(call(over));
      assert.equal(bodies.length, 0);
      assert.deepEqual(records, [{ provider: "groq", statusClass: "input_budget", retryAfterMs: null, sourceUnits: TAIL.length }],
        "one record: provider, reason class, no retry-after, and the source-unit count");
      const failure = error as { message?: string; rawMessage?: string; statusCode?: number | null; cause?: { statusClass?: string } };
      assert.equal(failure.rawMessage, "groq_input_budget");
      assert.equal(failure.cause?.statusClass, "input_budget", "the thrown failure carries the same reason class");
      const text = JSON.stringify(records);
      for (const leaked of ["refusal-marker", "Constructed refusal question", "SO 1110", "constructed operative text", "qqqq"]) {
        assert.equal(text.includes(leaked), false, `the refusal record carries no prompt text (${leaked})`);
      }
      assert.equal(/[0-9a-f]{16,}/i.test(text), false, "the refusal record carries no hash");
    }
  });
});

test("groq budget: the input_budget refusal class is distinct from a real provider HTTP 400", async () => {
  const fitsPrompt = promptFor(TAIL.slice(0, 2), [], "Constructed short question");
  const over = promptFor(TAIL, [], "q".repeat(LIMIT_CHARS));
  await withGroq(async () => {
    const refusal: Array<{ statusClass?: string }> = [];
    setGroqLoggerForTests((record) => { refusal.push(record); });
    const refused = await capture((f) => generateJson({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt: over }, f));
    assert.equal(refused.bodies.length, 0);
    const provider: Array<{ statusClass?: string }> = [];
    setGroqLoggerForTests((record) => { provider.push(record); });
    const http400 = await capture((f) => generateJson({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt: fitsPrompt }, f));
    assert.equal(http400.bodies.length, 1, "the fitting prompt is sent and the mocked provider answers 400");
    assert.equal((http400.error as { rawMessage?: string })?.rawMessage, "groq_http_400");
    assert.equal((refused.error as { cause?: { statusClass?: string } })?.cause?.statusClass, "input_budget");
    assert.equal((http400.error as { cause?: { statusClass?: string } })?.cause?.statusClass, "4xx");
    assert.deepEqual(refusal.map((record) => record.statusClass), ["input_budget"]);
    assert.ok(provider.length >= 1 && provider.every((record) => record.statusClass === "4xx"), JSON.stringify(provider));
    assert.notEqual(refusal[0].statusClass, provider[0].statusClass);
  });
});

test("groq budget: the fit is reported to the caller as counts only, for adjudication only", async () => {
  const exact = promptOfLength(LIST, ADMITTED, LIMIT_CHARS);
  const over = promptOfLength(LIST, ADMITTED, LIMIT_CHARS + 3 * 1400);
  const fitted = fitGroqAdjudicationPrompt(SYSTEM, over)!;
  const dropped = LIST.length - labelsOf(fitted).length;
  assert.ok(dropped >= 2);
  const huge = promptFor(LIST, ADMITTED, "q".repeat(LIMIT_CHARS));
  await withGroq(async () => {
    for (const call of [
      (prompt: string, onGroqInputFit: (fit: unknown) => void) => (f: FetchLike) => generateJson({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt, onGroqInputFit }, f),
      (prompt: string, onGroqInputFit: (fit: unknown) => void) => (f: FetchLike) => streamText({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt, onGroqInputFit }, f),
      (prompt: string, onGroqInputFit: (fit: unknown) => void) => (f: FetchLike) => streamText({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt, onGroqInputFit, onChunk: () => {} }, f),
    ]) {
      for (const [prompt, expected] of [
        [exact, { droppedUnits: 0, refused: false }],
        [over, { droppedUnits: dropped, refused: false }],
        [huge, { droppedUnits: 0, refused: true }],
      ] as const) {
        const fits: unknown[] = [];
        await capture(call(prompt, (fit) => { fits.push(fit); }));
        assert.deepEqual(fits, [expected]);
      }
    }
    for (const task of TASKS.filter((name) => name !== "scenario.adjudication")) {
      const fits: unknown[] = [];
      await capture((f) => generateJson({ task, systemInstruction: SYSTEM, prompt: over, onGroqInputFit: (fit) => { fits.push(fit); } }, f));
      assert.deepEqual(fits, [], task);
    }
  });
});

test("groq budget: only adjudication is fitted; adjudication sends 1,536 max_tokens and every other role 1,024", async () => {
  const over = promptOfLength(LIST, ADMITTED, LIMIT_CHARS + 2 * 1400);
  const fitted = fitGroqAdjudicationPrompt(SYSTEM, over)!;
  await withGroq(async () => {
    for (const task of TASKS) {
      const request = { task, systemInstruction: SYSTEM, prompt: over, temperature: 0 };
      const sent = [
        await capture((f) => generateJson(request, f)),
        await capture((f) => streamText(request, f)),
        await capture((f) => streamText({ ...request, onChunk: () => {} }, f)),
      ];
      for (const [index, { bodies }] of sent.entries()) {
        assert.equal(bodies.length, 1, task);
        const parsed = JSON.parse(bodies[0]) as { max_tokens: number; stream: boolean; messages: Array<{ content: string }> };
        assert.equal(parsed.max_tokens, task === "scenario.adjudication" ? 1536 : 1024, task);
        assert.equal(parsed.stream, index === 2, task);
        assert.equal(parsed.messages[1].content, task === "scenario.adjudication" ? fitted : over, task);
      }
    }
  });
});

const CALLS = [
  (prompt: string) => (f: FetchLike) => generateJson({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt }, f),
  (prompt: string) => (f: FetchLike) => streamText({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt }, f),
  (prompt: string) => (f: FetchLike) => streamText({ task: "scenario.adjudication", systemInstruction: SYSTEM, prompt, onChunk: () => {} }, f),
];
const sentPrompt = (bodyText: string) => (JSON.parse(bodyText) as { messages: Array<{ content: string }> }).messages[1].content;
const sentMaxTokens = (bodyText: string) => (JSON.parse(bodyText) as { max_tokens: number }).max_tokens;

async function withGroq(run: () => Promise<void>): Promise<void> {
  const saved = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.OPEN_ORDER_GROQ_ENABLED = "true";
  process.env.GROQ_API_KEY = "gsk_test_key_not_real";
  process.env.GROQ_MODEL = "openai/gpt-oss-120b";
  setGroqSleepForTests(async () => {});
  setGroqLoggerForTests(() => {});
  try {
    await run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetGroqForTests();
  }
}

async function capture(call: (fetchImpl: FetchLike) => Promise<unknown>): Promise<{ bodies: string[]; error: unknown }> {
  const bodies: string[] = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    bodies.push(String(init?.body));
    return new Response(JSON.stringify({ error: { message: "bad request" } }), { status: 400, headers: { "Content-Type": "application/json" } });
  };
  let error: unknown = null;
  await call(fetchImpl).catch((thrown: unknown) => { error = thrown; });
  return { bodies, error };
}
