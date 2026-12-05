// Groq adjudication through the real Groq adapter and the real answer route: a reply cut mid-JSON, or an input
// that cannot fit the budget, takes the existing adjudication outage path and is never served as checked.
// Mocked fetch and mocked other stages only; no network, provider or database call.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import * as groq from "../lib/ai/groq";
import { V40_SOURCE_ADJUDICATION_SYSTEM_PROMPT } from "../lib/ai/prompts";
import { EF_OK, answerDraft } from "./answer-route-harness";

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

const BODY_A = "Constructed rule one: the presiding officer may order a member whose conduct breaks the constructed rule to withdraw from the constructed room.";
const BODY_B = "Constructed rule two: a member named under the constructed rule is suspended for a constructed period.";
const QA = "may order a member whose conduct breaks the constructed rule to withdraw";
const QUESTION = "Constructed question: may the presiding officer order a member to withdraw?";

function unit(label: string, id: string, body: string): ProceduralSearchResult {
  return {
    sectionId: id, sectionKey: id, citationLabel: label, heading: "Constructed heading", path: ["Constructed part"], pathText: "Constructed part",
    documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null,
    rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: body,
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false, headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}
const A = unit("SO 1190", "sA", BODY_A);
const B = unit("SO 1191", "sB", BODY_B);
const PICK = { citationLabel: "SO 1190", role: "governing", exactQuote: QA, actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "constructed" };
const FULL = JSON.stringify({ selected: [PICK], remainingUncertainties: [], explanation: "constructed" });

type Reply = { content: string; finish: string; httpStatus?: number };
type Outcome = {
  groqRequests: number; prompts: string[]; adapterError: string; status: string; displayStatus: string; shown: string[]; statusLine: string;
  /** Every answer_delta text in order, concatenated: the answer the reader is shown. */
  answer: string;
  /** answerText of the final done event. */
  answerText: string;
  /** The final done event without the fields that differ by timing, attempt count or trace. */
  doneServed: string;
  /** Source units in the first adjudication prompt the route built, before any Groq trim. */
  untrimmedUnits: number;
  /** Diagnostics candidateCount for scenario adjudication. */
  candidateCount: number;
  /** trace.adjudication fields for the Groq input fit. */
  trimmedUnits: unknown;
  refusalClass: unknown;
  /** trace.adjudication as served, for leak checks. */
  traceAdjudication: string;
};
// Done-event fields that legitimately differ between two failing runs: timing, the attempt record and the trace.
const DONE_RUN_FIELDS = new Set(["latencyMs", "stageModels", "providerAttempts", "trace"]);

async function run(reply: Reply, options: { question?: string; results?: ProceduralSearchResult[]; nonGroq?: boolean } = {}): Promise<Outcome> {
  const results = options.results ?? [A, B];
  const prompts: string[] = [];
  const fetchImpl: groq.FetchLike = async (_url, init) => {
    prompts.push((JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> }).messages[1].content);
    if (reply.httpStatus) {
      return new Response(JSON.stringify({ error: { message: "constructed" } }), { status: reply.httpStatus, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: reply.content }, finish_reason: reply.finish }] }),
      { status: 200, headers: { "Content-Type": "application/json" } });
  };
  let adapterError = "";
  let untrimmedUnits = -1;
  const ok = <T,>(request: AiGenerateJsonRequest, value: unknown): T => {
    request.validate?.(value);
    request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
    return value as T;
  };
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    const sys = request.systemInstruction;
    if (sys.includes("PROCEDURAL SOURCE adjudicator")) {
      if (untrimmedUnits < 0) untrimmedUnits = (JSON.parse(request.prompt) as { sources: unknown[] }).sources.length;
      if (options.nonGroq) {
        request.onProviderAttemptStart?.("mock");
        return ok<T>(request, JSON.parse(reply.content));
      }
      try {
        return await groq.generateJson<T>(request, fetchImpl);
      } catch (error) {
        adapterError = String((error as { rawMessage?: string }).rawMessage);
        throw error;
      }
    }
    request.onProviderAttemptStart?.("mock");
    if (sys.includes("fresh bounded review")) return ok<T>(request, { selected: [], remainingUncertainties: [], explanation: "none" });
    if (sys.includes("ONLY planning targeted retrieval")) {
      return ok<T>(request, { intent: "explain_rule", preferredCorpus: null, searchQueries: ["constructed withdraw query"], salientTerms: ["withdraw"], notes: "constructed",
        situation: { kind: "incident", actor: "member", setting: "Chamber", action: "", affectedPerson: "", proceduralMoment: "debate",
          decisionQuestion: "Constructed decision question?", materialFacts: ["constructed fact"], verb: "withdraw", object: "member" } });
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok<T>(request, { claims: found.map((m) => ({ id: m[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] } });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("mock");
    request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
    return answerDraft([["Bottom line", ["The presiding officer may order the member to withdraw [SO 1190]."]]]);
  };
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const response = await runAnswerRoute(new NextRequest("mock://route.invalid/api/ai/answer", {
    method: "POST", body: JSON.stringify({ question: options.question ?? QUESTION }),
  }), {
    generateJson, streamText, loadEditionFacts: async () => EF_OK, loadHeadings: async () => [],
    searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
      query: "q", corpus: null, limit: 10, offset: 0, total: results.length, hasMore: false, results }),
    selectV517ProductionAuthorities: async () => ({
      finalAuthorities: [A], prePruneLabels: [], selectedLabels: ["SO 1190"], prunedRedundant: [], minObligationCoverage: 1,
      allObligationsComplete: true, obligationDetails: [{ coverage: 1, complete: true }], candidateCount: results.length,
      evidenceAdmission: "constructed", rejectedAuthorities: [] }) as never,
  });
  const text = await response.text();
  let done: Record<string, any> = {};
  let diag: Record<string, any> = {};
  let streamed = "";
  for (const block of text.split("\n\n")) {
    let ev = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) ev = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (ev === "done" && data.length) done = JSON.parse(data.join("\n"));
    if (ev === "diagnostics" && data.length) diag = JSON.parse(data.join("\n"));
    if (ev === "answer_delta" && data.length) streamed += String((JSON.parse(data.join("\n")) as { text?: unknown }).text ?? "");
  }
  return {
    groqRequests: prompts.length, prompts, adapterError,
    status: String(diag?.selectorSummary?.scenarioAdjudication?.status ?? ""),
    displayStatus: String(done.statusLine?.status ?? ""),
    shown: ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((a) => a.citationLabel),
    statusLine: JSON.stringify(done.statusLine ?? null),
    answer: streamed,
    answerText: String(done.answerText ?? ""),
    untrimmedUnits,
    candidateCount: Number(diag?.selectorSummary?.scenarioAdjudication?.candidateCount ?? -1),
    trimmedUnits: done.trace?.adjudication?.groqTrimmedUnits,
    refusalClass: done.trace?.adjudication?.groqRefusalClass,
    traceAdjudication: JSON.stringify(done.trace?.adjudication ?? null),
    doneServed: JSON.stringify(Object.fromEntries(Object.entries(done).filter(([key]) => !DONE_RUN_FIELDS.has(key)))),
  };
}

async function withGroq(body: () => Promise<void>): Promise<void> {
  const keys = ["OPEN_ORDER_GROQ_ENABLED", "GROQ_API_KEY", "GROQ_MODEL", "OPEN_ORDER_INFERENCE_MODE"] as const;
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.OPEN_ORDER_GROQ_ENABLED = "true";
  process.env.GROQ_API_KEY = "gsk_test_key_not_real";
  process.env.GROQ_MODEL = "openai/gpt-oss-120b";
  groq.setGroqSleepForTests(async () => {});
  groq.setGroqLoggerForTests(() => {});
  try {
    await body();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    groq.resetGroqForTests();
  }
}

const TRUNCATED: Array<[string, Reply, string]> = [
  ["finish_reason length on a complete reply", { content: FULL, finish: "length" }, "groq_truncated"],
  ["finish_reason length on a cut reply", { content: FULL.slice(0, 120), finish: "length" }, "groq_truncated"],
  ["finish_reason length with no text", { content: "", finish: "length" }, "groq_truncated"],
  ["unclosed object", { content: FULL.slice(0, 120), finish: "stop" }, "groq_parse"],
  ["unclosed object after the selected array", { content: FULL.slice(0, FULL.indexOf("\"remainingUncertainties\"")), finish: "stop" }, "groq_parse"],
  ["truncated selected array", { content: `{"selected":[${JSON.stringify(PICK)},{"citationLabel":"SO 1191","role":"gov`, finish: "stop" }, "groq_parse"],
  ["truncated top-level array of picks", { content: `[${JSON.stringify(PICK)},{"citationLabel":"S`, finish: "stop" }, "groq_parse"],
  ["truncated top-level array whose first element is a complete reply", { content: `[${FULL},{"selected":[`, finish: "stop" }, "groq_parse"],
  ["unclosed array ending after a closed nested array", { content: `[${FULL},{"selected":["SO 1191"]`, finish: "stop" }, "groq_parse"],
  ["prose before an unclosed array", { content: `Here is the result:\n[${FULL},{"selected":[`, finish: "stop" }, "groq_parse"],
  ["unclosed array ending in an empty nested array", { content: `[${FULL},{"selected":[]`, finish: "stop" }, "groq_parse"],
  ["leading space before an unclosed array", { content: ` [${FULL},{"selected":[`, finish: "stop" }, "groq_parse"],
  ["unclosed array ending in a comma", { content: `[${FULL}, `, finish: "stop" }, "groq_parse"],
  ["fenced unclosed array", { content: "```json\n[" + FULL + ",{\"selected\":[", finish: "stop" }, "groq_parse"],
  ["prose before a fenced unclosed array", { content: "Here is the result:\n```json\n[" + FULL + ",{\"selected\":[", finish: "stop" }, "groq_parse"],
  ["prose before an unclosed array, then a lone closing bracket", { content: `Here is the result:\n[${FULL},{"selected":["SO 1191"]\n]`, finish: "stop" }, "groq_parse"],
  ["valid JSON missing required fields", { content: JSON.stringify({ selected: [PICK] }), finish: "stop" }, "groq_parse"],
  ["valid JSON with a pick missing its quote", { content: JSON.stringify({ selected: [{ ...PICK, exactQuote: undefined }], remainingUncertainties: [], explanation: "x" }), finish: "stop" }, "groq_parse"],
];

test("groq adjudication control: a complete reply is served as checked", async () => {
  await withGroq(async () => {
    const r = await run({ content: FULL, finish: "stop" });
    assert.equal(r.groqRequests, 1);
    assert.equal(r.adapterError, "");
    assert.equal(r.trimmedUnits, 0, "no trim: the trace count is 0");
    assert.equal(r.refusalClass, null);
    assert.equal(r.candidateCount, r.untrimmedUnits, "no trim: candidateCount is the dossier size, unchanged");
    assert.equal(r.candidateCount, 2);
    assert.equal(r.status, "v40_quoted_source_adjudication");
    assert.equal(r.displayStatus, "supported");
    assert.deepEqual(r.shown, ["SO 1190"]);
  });
});

test("groq adjudication control: well-formed replies after prose or in a closed array are served as checked", async () => {
  await withGroq(async () => {
    // Only the closed array is parsed whole, never the rest of the reply: a closed array followed by trailing text
    // and a numeric bracket in the prose before a valid object are both still served.
    for (const content of [`Here is the result:\n${FULL}`, `[${FULL}]`, "```json\n[" + FULL + "]\n```",
      `[${FULL}]\nThat is the full result.`, `See note [1] below.\n${FULL}`]) {
      const r = await run({ content, finish: "stop" });
      assert.equal(r.groqRequests, 1, content);
      assert.equal(r.adapterError, "", content);
      assert.equal(r.status, "v40_quoted_source_adjudication", content);
      assert.equal(r.displayStatus, "supported", content);
      assert.deepEqual(r.shown, ["SO 1190"], content);
    }
  });
});

test("groq adjudication: a reply cut mid-JSON fails closed into the outage path, never a checked answer", async () => {
  await withGroq(async () => {
    for (const [name, reply, raw] of TRUNCATED) {
      const r = await run(reply);
      assert.equal(r.groqRequests, 1, name);
      assert.equal(r.adapterError, raw, name);
      assert.ok(r.status.startsWith("adjudication_unavailable:"), `${name}: ${r.status}`);
      assert.equal(r.displayStatus, "not_verified", name);
    }
  });
});

const filler = (label: string) => `${label} constructed text. `.padEnd(1340, "word ");
const many = [A, B, ...Array.from({ length: 18 }, (_, index) => unit(`SO ${1200 + index}`, `s${1200 + index}`, filler(`SO ${1200 + index}`)))];
// The route caps the dossier and the source text per unit, so long constructed headings are what put it over the budget.
const longHeading = "Constructed heading ".repeat(100);
const manyLong = many.map((source) => ({ ...source, heading: longHeading }));

test("groq adjudication: an over-budget dossier is fitted by dropping low-ranked units and still answers", async () => {
  await withGroq(async () => {
    const r = await run({ content: FULL, finish: "stop" }, { results: manyLong });
    assert.equal(r.groqRequests, 1);
    const sent = JSON.parse(r.prompts[0]) as { sources: Array<{ citationLabel: string }> };
    assert.ok(sent.sources.length < many.length, "some candidates were dropped");
    assert.equal(sent.sources[0].citationLabel, "SO 1190", "the top-ranked candidate is kept");
    assert.ok(r.untrimmedUnits > sent.sources.length, "the route dossier really was trimmed");
    assert.equal(r.trimmedUnits, r.untrimmedUnits - sent.sources.length, "the trace count equals the units dropped");
    assert.equal(r.candidateCount, sent.sources.length, "candidateCount equals the units actually sent");
    assert.equal(r.refusalClass, null);
    assert.equal(/SO 1[0-9]{3}|constructed|[0-9a-f]{32}/i.test(r.traceAdjudication.replace(/"dossierOutcomes":\[[^\]]*\]/, "")), false, "counts only in the trace fit fields");
    assert.ok(groq.estimateGroqTokens(V40_SOURCE_ADJUDICATION_SYSTEM_PROMPT, r.prompts[0]) <= groq.GROQ_ADJUDICATION_INPUT_BUDGET);
    assert.equal(r.status, "v40_quoted_source_adjudication");
    assert.equal(r.displayStatus, "supported");
  });
});

test("groq adjudication: another provider adds no fit fields to the trace and its candidate count is the dossier size", async () => {
  await withGroq(async () => {
    const r = await run({ content: FULL, finish: "stop" }, { results: manyLong, nonGroq: true });
    assert.equal(r.groqRequests, 0);
    assert.equal(r.trimmedUnits, undefined);
    assert.equal(r.refusalClass, undefined);
    assert.equal(/groqTrimmedUnits|groqRefusalClass/.test(r.traceAdjudication), false, "the trace is unchanged for other providers");
    assert.equal(r.candidateCount, r.untrimmedUnits);
    assert.equal(r.status, "v40_quoted_source_adjudication");
  });
});

test("groq adjudication: an input whose top-ranked unit cannot fit fails closed with no request sent", async () => {
  await withGroq(async () => {
    const r = await run({ content: FULL, finish: "stop" }, { question: `${QUESTION} ${"Further constructed detail. ".repeat(900)}` });
    assert.equal(r.groqRequests, 0);
    assert.equal(r.adapterError, "groq_input_budget");
    assert.equal(r.refusalClass, "input_budget", "the refusal has its own reason class in the trace");
    assert.equal(r.trimmedUnits, 0);
    assert.ok(r.status.startsWith("adjudication_unavailable:"), r.status);
    assert.equal(r.displayStatus, "not_verified");
  });
});

test("groq adjudication: a groq_truncated overrun stays fail-closed, never serves as checked, and serves exactly the existing outage path", async () => {
  await withGroq(async () => {
    // The existing outage path, reached through a provider failure that has nothing to do with the output cap.
    const outage = await run({ content: "", finish: "stop", httpStatus: 503 });
    assert.ok(outage.status.startsWith("adjudication_unavailable:"), outage.status);
    assert.equal(outage.displayStatus, "not_verified");
    assert.equal(outage.refusalClass, null, "a provider failure is not a budget refusal");
    assert.ok(outage.answer.length > 0, "the outage path serves answer text through answer_delta");
    assert.equal(outage.answerText, outage.answer, "the done event carries the text the deltas served");
    assert.notEqual(outage.statusLine, "null", "the outage path sends a status line");
    for (const reply of [
      { content: FULL, finish: "length" },
      { content: FULL.slice(0, 80), finish: "length" },
      { content: "", finish: "length" },
    ]) {
      const r = await run(reply);
      assert.equal(r.groqRequests, 1, "a truncated reply is not retried at the adapter");
      assert.equal(r.adapterError, "groq_truncated");
      assert.notEqual(r.status, "v40_quoted_source_adjudication", "never served as a checked adjudication");
      assert.ok(r.status.startsWith("adjudication_unavailable:"), r.status);
      assert.equal(r.displayStatus, "not_verified");
      assert.equal(r.statusLine, outage.statusLine, "the same status line as the existing outage path; no new wording");
      assert.equal(r.answer, outage.answer, "the same concatenated answer_delta text as the existing outage path; no new wording");
      assert.equal(r.answerText, outage.answerText, "the same done-event answer text as the existing outage path");
      assert.equal(r.doneServed, outage.doneServed, "the same done event as the existing outage path, apart from timing, attempts and trace");
    }
  });
});
