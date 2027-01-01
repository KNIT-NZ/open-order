import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { AI_UNAVAILABLE_NOTICE, FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { AiProviderError } from "../lib/ai/errors";
import type { AiGenerateJsonRequest } from "../lib/ai/types";
import { createCorpusDatabase, insertCorpus, setSnapshotDatabaseForTest, setSnapshotQueryForTest } from "../lib/corpus/snapshot-db";
import { readCorpus, corpusDigest, corpusFromRows } from "../lib/v13/corpus";
import { CORPUS_PIN } from "../lib/v13/descriptions";
import { buildPipelineConfig } from "../lib/v13/config";
import { checkedIndex, pinnedIndex, resetDecisionPipelineCacheForTest, type DecisionPipelineDeps } from "../lib/v13/service";
import type { CorpusUnit, PipelineOutcome } from "../lib/v13/types";
import { EF_OK, askRoute, eventPayloads, QUOTE } from "./answer-route-harness";
import { ANSWER, DRAFT, LAMPS, QUESTION, calibration, corpus, row, rows, stubFetch, toy, toyServe, type Stub } from "./v13-fixtures";

const ENV = ["OPEN_ORDER_DECISION_PIPELINE", "GEMINI_API_KEY", "OPEN_ORDER_BUNDLED_CORPUS", "OPEN_ORDER_INFERENCE_MODE", "GEMINI_MODEL", "AI_ROUTE_OVERRIDE"];
beforeEach(() => { process.env.OPEN_ORDER_DECISION_PIPELINE = "1"; process.env.GEMINI_API_KEY = "stub-key"; process.env.OPEN_ORDER_INFERENCE_MODE = "zero-billed-test"; process.env.OPEN_ORDER_BUNDLED_CORPUS = "1"; process.env.GEMINI_MODEL = "gemini-3.5-flash-lite"; });
afterEach(() => { for (const k of ENV) delete process.env[k]; setSnapshotQueryForTest(null); setSnapshotDatabaseForTest(null); resetDecisionPipelineCacheForTest(); });

const ranker = { buildIndex: (u: CorpusUnit[]) => u, findCandidates: (u: CorpusUnit[]) => u.map((x) => ({ label: x.label, text: x.text })) };

async function ask(o: { stub?: Parameters<typeof stubFetch>[0]; deps?: DecisionPipelineDeps; draft?: (r: AiGenerateJsonRequest) => unknown; body?: object } = {}) {
  const f = stubFetch(o.stub as Stub);
  const drafts: AiGenerateJsonRequest[] = [];
  let old = 0;
  const seen: PipelineOutcome[] = [];
  const res = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: QUESTION, ...o.body }) }), {
    generateJson: async <T,>(r: AiGenerateJsonRequest) => {
      drafts.push(r);
      r.onProviderAttemptStart?.("gemini-3.5-flash-lite");
      const v = o.draft ? await o.draft(r) : DRAFT;
      r.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return v as T;
    },
    streamText: async () => { old++; return ""; },
    searchProceduralAuthorities: async () => { old++; throw new Error("old path"); },
    loadHeadings: async () => { old++; return []; },
    loadEditionFacts: async () => EF_OK,
    decisionPipeline: { fetch: f.fetch, loadCorpus: async () => corpus(), loadDescriptions: () => ({}), ranker, retryDelayMs: 1, admit: async () => {}, observe: (x) => seen.push(x), ...o.deps },
  });
  const text = await res.text();
  const done = eventPayloads(text, "done")[0] as Record<string, unknown> & { trace: { decisionPipeline: Record<string, unknown> }; authorities: Array<Record<string, unknown>> };
  assert.ok(done, text);
  assert.equal(old, 0, "the earlier pipeline never runs");
  return { done, text, drafts, calls: f.seen, seen };
}

function withheld(r: Awaited<ReturnType<typeof ask>>, code: string, notice: string) {
  assert.equal(r.done.abstained, true);
  assert.equal(r.done.answerState, "not_answered");
  assert.equal(r.done.fallbackCode, code);
  assert.equal(r.done.answerText, notice);
  assert.deepEqual(r.done.authorities, []);
  assert.equal(eventPayloads(r.text, "answer_delta").length, 0);
  assert.ok(!r.text.includes(ANSWER));
}

test("serves through the existing response shape with the citation", async () => {
  const r = await ask();
  assert.equal(r.done.answerText, ANSWER + " [SO 1]");
  assert.equal(r.done.abstained, false);
  assert.equal(r.done.answerState, "supported");
  assert.equal(r.done.authorities.length, 1);
  assert.equal(r.done.authorities[0].citationLabel, "SO 1");
  assert.equal(r.done.servedModel, "gemini-3.5-flash-lite");
  assert.equal(r.done.mixedModels, false);
  assert.equal(r.done.trace.decisionPipeline.outcome, "served");
  assert.equal(r.done.trace.decisionPipeline.decisions, 4);
  assert.deepEqual((eventPayloads(r.text, "stage") as Array<{ key: string }>).map((s) => s.key), ["retrieving", "selecting", "answering", "validating"]);
  assert.equal(r.drafts[0].task, "answer.generate");
  assert.equal(r.drafts[0].temperature, 0);
  assert.equal(r.drafts[0].retryOwned, true);
  assert.ok(r.drafts[0].signal && r.drafts[0].budgetDeadlineAt);
  assert.equal(r.seen[0].result.chosen, "SO 1");
});

test("a ruling is cited in its usual form, and a corpus filter is ignored", async () => {
  const c = corpusFromRows([...rows(2), row("1/2", LAMPS, 5, "speakers_rulings")]);
  const r = await ask({ deps: { loadCorpus: async () => c }, stub: { scores: { "1/2": 0.99 } }, body: { corpus: "standing_orders" } });
  assert.equal(r.done.answerText, ANSWER + " [SR 1/2]");
  assert.equal(r.done.corpus, null);
  assert.equal(r.done.authorities[0].documentCorpus, "speakers_rulings");
  assert.equal(Object.keys(JSON.parse(r.calls[0].body.input).candidates).length, 3);
});

test("withheld answers use the existing notice", async () => {
  withheld(await ask({ stub: { scores: {} } }), "no_authority_selected", FALLBACK_NOTICE);
  withheld(await ask({ stub: { responds: 0.1 } }), "not_responsive", FALLBACK_NOTICE);
  withheld(await ask({ draft: () => ({ limits: [], sentences: [] }) }), "empty_draft", FALLBACK_NOTICE);
  withheld(await ask({ draft: () => ({ nonsense: 1 }) }), "validation_rejected", FALLBACK_NOTICE);
  withheld(await ask({ deps: { limits: { maxDecisions: 3 } } }), "validation_rejected", FALLBACK_NOTICE);
});

test("provider failures withhold with the unavailable notice", async () => {
  const r = await ask({ stub: { status: () => 429 } });
  withheld(r, "planning_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(r.done.retryable, true);
  assert.equal(r.done.trace.decisionPipeline.code, "rate_limited");
  assert.ok(!r.text.includes("SO 1"));
  withheld(await ask({ stub: { status: (t) => (t === "claims" ? 503 : null) } }), "validation_unavailable", AI_UNAVAILABLE_NOTICE);
  withheld(await ask({ draft: () => { throw new AiProviderError({ message: "x", kind: "unavailable", statusCode: 503, retryable: true }); } }), "drafting_unavailable", AI_UNAVAILABLE_NOTICE);
  const hang = ((_u: string, i: RequestInit) => new Promise((_, rej) => i.signal!.addEventListener("abort", () => rej(new Error("a"))))) as unknown as typeof fetch;
  withheld(await ask({ deps: { fetch: hang, limits: { decisionTimeoutMs: 20 } } }), "planning_unavailable", AI_UNAVAILABLE_NOTICE);
});

test("missing key, corpus or data withholds before any call", async () => {
  const cases: Array<[DecisionPipelineDeps, string]> = [
    [{ loadCorpus: async () => { throw new Error("down"); } }, "corpus_unavailable"],
    [{ loadDescriptions: () => { throw new Error("bad"); } }, "data_invalid"],
    [{ ranker: { buildIndex: () => { throw new Error("bad"); }, findCandidates: () => [] } }, "data_invalid"],
    [{ ranker: { buildIndex: () => 0, findCandidates: () => [{ label: "SO 77", text: "x" }] } }, "data_invalid"],
  ];
  for (const [deps, code] of cases) {
    const r = await ask({ deps });
    withheld(r, "planning_unavailable", AI_UNAVAILABLE_NOTICE);
    assert.equal(r.done.trace.decisionPipeline.code, code);
    assert.equal(r.calls.length, 0);
  }
  process.env.AI_ROUTE_OVERRIDE = "cloudflare";
  assert.equal((await ask()).done.trace.decisionPipeline.code, "not_configured");
  delete process.env.AI_ROUTE_OVERRIDE;
  delete process.env.GEMINI_API_KEY;
  const r = await ask();
  withheld(r, "planning_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(r.calls.length + r.drafts.length, 0);
});

test("tester admission applies to decisions", async () => {
  let admitted = 0;
  const ok = await ask({ deps: { admit: async () => { admitted++; } } });
  assert.equal(admitted, 4); assert.equal(ok.calls.length, 4);
  process.env.OPEN_ORDER_BUNDLED_CORPUS = "1";
  const r = await ask({ deps: { admit: undefined } });
  assert.equal(r.calls.length, 0);
  assert.equal(r.done.abstained, true);
});

test("outside tester mode no decision is sent", async () => {
  delete process.env.OPEN_ORDER_INFERENCE_MODE;
  const r = await ask();
  withheld(r, "planning_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(r.done.trace.decisionPipeline.code, "not_configured");
  assert.equal(r.calls.length + r.drafts.length, 0);
});

test("an engine that may pass the route's decision ceiling is not run", async () => {
  const config = buildPipelineConfig(calibration(), { engine: { name: "t", redraftModes: ["current", "v13"], lastResort: ["off"], worstCase: { drafts: 3, decisions: 30 } } });
  const r = await ask({ deps: { config } });
  withheld(r, "planning_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(r.calls.length, 0);
});

test("an answer without its citation is not served", async () => {
  const r = await ask({ deps: { engine: async (i, io) => { const s = toy(i, io); await s.choose(); await s.draft(); await s.check([ANSWER]); return toyServe(ANSWER); } } });
  withheld(r, "invalid_citations", FALLBACK_NOTICE);
});

test("corpus is read through the bundled snapshot and the database", async () => {
  process.env.OPEN_ORDER_BUNDLED_CORPUS = "1";
  const db = await createCorpusDatabase();
  try {
    await insertCorpus(db, { slug: "invented", title: "Invented", corpus: "standing_orders", sourceType: "test", sourceUrl: null, sourceChecksum: null, edition: "2026", publishedDate: null, language: "en", metadata: {} },
      [{ section_key: "so-1", section_type: "standing_order", citation_label: "SO 1", ordinal: 1, path: ["Lamps"], heading: "Lamps", content: LAMPS, metadata: { chapter: "9" }, draftChunks: [{ chunkIndex: 0, tokenCountEst: 10, content: LAMPS }] }], {});
    setSnapshotDatabaseForTest(db);
    const c = await readCorpus();
    assert.equal(c.units[0].text, LAMPS);
    assert.deepEqual(c.units[0].metadata, { chapter: "9" });
    assert.equal(c.units[0].ordinal, 1);
    setSnapshotDatabaseForTest(null);
    let reads = 0;
    setSnapshotQueryForTest(async <T,>() => { reads++; return { rows: rows() as unknown as T[] }; });
    const real = { loadCorpus: undefined, loadDescriptions: undefined, ranker: undefined };
    assert.equal((await ask({ deps: real })).done.trace.decisionPipeline.code, "data_invalid");
    assert.equal(reads, 1);
    assert.equal((await ask({ deps: real })).done.trace.decisionPipeline.code, "data_invalid");
    assert.equal(reads, 1, "a mismatch is remembered");
    resetDecisionPipelineCacheForTest();
    setSnapshotQueryForTest(async () => { reads++; throw new Error("down"); });
    await ask({ deps: real }); await ask({ deps: real });
    assert.equal(reads, 3, "an outage is not remembered");
    delete process.env.OPEN_ORDER_BUNDLED_CORPUS;
    const g = globalThis as { __openOrderPool?: unknown };
    g.__openOrderPool = { query: async () => ({ rows: rows(2) }) };
    try { assert.equal((await readCorpus()).units.length, 2); } finally { g.__openOrderPool = undefined; }
  } finally { await db.close(); }
});

test("the installed ranker refuses an incomplete index", () => {
  const so = { ...row("SO 1", LAMPS, 1), metadata: { partHeading: "LAMPS" } };
  const gone = { ...row("SO 2", "[Revoked]", 2), metadata: { partHeading: "LAMPS" } };
  const sr = { ...row("1/1", "The ferry clerk records each crossing.", 1, "speakers_rulings"), metadata: { chapterTitle: "Ferries", sectionHeading: "LAMPS (SOs 1–2)" } };
  const d = { d: "About lamps.", q: ["Who lights the lamps?"] };
  const all = corpusFromRows([so, gone, sr]).units;
  const desc = { "SO 1": d, "1/1": d };
  assert.deepEqual({ ...checkedIndex(all, desc).stats }, { units: 3, live: 2, skipped: 0, described: 2, undescribed: 0, orphanDescriptions: 0 });
  assert.throws(() => checkedIndex(all, { "SO 1": d }), /mismatch/);
  assert.throws(() => checkedIndex(all, { ...desc, "SO 9": d }), /mismatch/);
  assert.throws(() => checkedIndex([...all, { ...all[0], label: "SO 8", text: " " }], desc), /skipped/);
  assert.throws(() => checkedIndex(all.map((u) => ({ ...u, ordinal: undefined })), desc), /ordinal/);
  assert.throws(() => checkedIndex(all.map((u) => ({ ...u, metadata: {} })), desc), /metadata/);
  assert.equal(corpusFromRows([so, row("SO 3", " ", 3)]).dropped, 1);
  const pin = corpusDigest(all);
  assert.match(CORPUS_PIN, /^[0-9a-f]{64}$/);
  assert.equal(corpusDigest([...all].reverse()), pin);
  assert.equal(corpusDigest(all.map((u) => ({ ...u, metadata: { ...u.metadata, unread: "x" } }))), pin);
  assert.equal(pinnedIndex(all, desc, pin).stats.units, 3);
  assert.throws(() => pinnedIndex(all, desc), /digest/);
  for (const change of [{ text: LAMPS + " " }, { heading: "Other" }, { path: ["Other"] }, { ordinal: 7 }, { metadata: { ...all[0].metadata, primaryHeading: "Other" } }]) {
    assert.throws(() => pinnedIndex([{ ...all[0], ...change }, ...all.slice(1)], desc, pin), /digest/);
  }
});

test("with the switch off the route is unchanged", async () => {
  delete process.env.OPEN_ORDER_DECISION_PIPELINE; delete process.env.OPEN_ORDER_INFERENCE_MODE; delete process.env.OPEN_ORDER_BUNDLED_CORPUS; delete process.env.GEMINI_MODEL;
  const draft = "Bottom line:\n" + QUOTE + " [SO 1]\n\nSettlement: supported";
  const a = await askRoute({ draft });
  process.env.OPEN_ORDER_DECISION_PIPELINE = "true";
  let touched = false;
  const b = await askRoute({ draft, route: (req, deps) => runAnswerRoute(req, { ...deps, decisionPipeline: { observe: () => { touched = true; } } }) });
  const norm = (t: string) => t.replace(/"(requestId|latencyMs|atMs)":("[^"]*"|\d+)/g, "");
  assert.equal(touched, false);
  assert.equal(norm(a.text), norm(b.text));
  assert.ok(!a.text.includes("decisionPipeline"));
});
