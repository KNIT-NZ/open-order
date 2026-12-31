import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { AI_UNAVAILABLE_NOTICE, FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { ADMISSION_KEY } from "../lib/ai/admission-store";
import { generateJson } from "../lib/ai/index";
import { AiProviderError } from "../lib/ai/errors";
import type { AiGenerateJsonRequest } from "../lib/ai/types";
import { DECISION_ADMISSION, DECISION_ADMISSION_KEY, MemoryDecisionAdmissionStore } from "../lib/v13/admission";
import { selectedBackend } from "../lib/v13/backend";
import { buildIndex, findCandidates } from "../lib/v13/candidates";
import manifest from "../lib/v13/config/engine.json";
import { corpusFromRows } from "../lib/v13/corpus";
import { REVIEWED_ENGINE_REASONS, pipelineDiagnostics } from "../lib/v13/diagnostics";
import { failedOutcome, runPipeline } from "../lib/v13/pipeline";
import { retryableDecision, retryableDraft, retryableHttp } from "../lib/v13/retry";
import { answerCheckWithhold, answerChecks, routeBackstop } from "../lib/v13/serve-checks";
import { draftCall, type DecisionPipelineDeps } from "../lib/v13/service";
import type { CorpusUnit, Decide, EngineRun, PipelineOutcome } from "../lib/v13/types";
import { EF_OK, eventPayloads } from "./answer-route-harness";
import { ANSWER, DRAFT, LAMPS, QUESTION, backendOf, corpus, list, row, stubDecide, stubDraft, stubFetch, tagOf, toy, toyServe, units } from "./v13-fixtures";

const ENV = ["OPEN_ORDER_DECISION_PIPELINE", "GEMINI_API_KEY", "OPEN_ORDER_BUNDLED_CORPUS", "OPEN_ORDER_INFERENCE_MODE", "GEMINI_MODEL", "OPEN_ORDER_ADMISSION_STORE", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"];
const realFetch = globalThis.fetch;
beforeEach(() => { Object.assign(process.env, { OPEN_ORDER_DECISION_PIPELINE: "1", GEMINI_API_KEY: "stub-key", OPEN_ORDER_INFERENCE_MODE: "zero-billed-test", OPEN_ORDER_BUNDLED_CORPUS: "1", GEMINI_MODEL: "gemini-3.5-flash-lite" }); });
afterEach(() => { for (const k of ENV) delete process.env[k]; globalThis.fetch = realFetch; });

const ranker = { buildIndex: (u: CorpusUnit[]) => u, findCandidates: (u: CorpusUnit[]) => u.map((x) => ({ label: x.label, text: x.text })) };
type Done = Record<string, unknown> & { trace: { decisionPipeline: Record<string, unknown> }; stageModels: Array<{ task: string; model: string; outcome: string }>; providerAttempts: Array<{ model: string; outcome: string }> };

async function ask(o: { deps?: DecisionPipelineDeps; draft?: (r: AiGenerateJsonRequest, n: number) => unknown; real?: boolean; body?: object } = {}) {
  const drafts: AiGenerateJsonRequest[] = [];
  const seen: PipelineOutcome[] = [];
  const res = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: QUESTION, ...o.body }) }), {
    ...(o.real ? {} : { generateJson: async <T,>(r: AiGenerateJsonRequest) => {
      drafts.push(r);
      r.onProviderAttemptStart?.("gemini-3.5-flash-lite");
      let v: unknown;
      try { v = o.draft ? await o.draft(r, drafts.length) : DRAFT; }
      catch (e) { r.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "5xx" }); throw e; }
      r.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return v as T;
    } }),
    loadEditionFacts: async () => EF_OK,
    decisionPipeline: { fetch: stubFetch().fetch, loadCorpus: async () => corpus(), loadDescriptions: () => ({}), ranker, retryDelayMs: 1, admissionStore: new MemoryDecisionAdmissionStore(), observe: (x) => seen.push(x), ...o.deps },
  });
  const text = await res.text();
  const done = eventPayloads(text, "done")[0] as Done;
  assert.ok(done, text);
  return { done, text, drafts, seen, trace: done.trace.decisionPipeline };
}

const withheld = (r: { done: Done }, code: string, notice = FALLBACK_NOTICE) => {
  assert.equal(r.done.abstained, true); assert.equal(r.done.fallbackCode, code); assert.equal(r.done.answerText, notice); assert.deepEqual(r.done.authorities, []);
};
const json = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const httpError = (status: number, message = "stub", code: unknown = status, g = "X") => json(status, { error: { code, status: g, message } });
const hang = (i: RequestInit) => new Promise<Response>((_, rej) => i.signal!.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));

/** A decision transport that fails the first 'times' calls of one kind. */
function flaky(tag: string, times: number, fail: (i: RequestInit) => Response | Promise<Response>) {
  const ok = stubFetch();
  let n = 0, all = 0;
  const f = (async (u: string, i: RequestInit) => {
    all++;
    const b = JSON.parse(String(i.body));
    if (tagOf(b.input, b.questions) === tag && n++ < times) return fail(i);
    return ok.fetch(u, i);
  }) as unknown as typeof fetch;
  return { fetch: f, tries: () => n, all: () => all };
}
const passing: Array<[string, (i: RequestInit) => Response | Promise<Response>]> = [
  ...[500, 502, 503, 504].map((s): [string, () => Response] => [String(s), () => httpError(s)]),
];
const lasting: Array<[string, (i: RequestInit) => Response | Promise<Response>]> = [
  ["408", () => httpError(408)], ["network", () => { throw new TypeError("fetch failed"); }], ["timeout", hang],
  ["safety in 500", () => httpError(500, "x", "safety")], ["blocked in 503", () => httpError(503, "x", "content_blocked")],
  ["safety reason in 500", () => json(500, { error: { code: 500, status: "INTERNAL", message: "x", details: [{ reason: "SAFETY" }] } })],
  ["429", () => httpError(429)], ["400", () => httpError(400)], ["402", () => httpError(402)], ["403", () => httpError(403)], ["501", () => httpError(501)],
  ["quota in 503", () => httpError(503, "x", 503, "RESOURCE_EXHAUSTED")], ["billing in 503", () => httpError(503, "Enable billing for this project")],
  ["malformed", () => json(200, "not json")],
];

test("decisions use their own counter and drafts the existing one, retries included", async () => {
  Object.assign(process.env, { OPEN_ORDER_ADMISSION_STORE: "upstash-redis", UPSTASH_REDIS_REST_URL: "https://store.test/", UPSTASH_REDIS_REST_TOKEN: "tok" });
  const evals: string[][] = [];
  let sent = 0;
  globalThis.fetch = (async (u: string, i: RequestInit) => {
    if (String(u).startsWith("https://store.test")) {
      assert.equal(new Headers(i.headers).get("authorization"), "Bearer tok");
      const cmd = JSON.parse(String(i.body)); evals.push(cmd);
      return json(200, { result: cmd[3] === ADMISSION_KEY ? 1 : 0 });
    }
    assert.match(String(u), /generateContent/);
    if (sent++ === 0) return httpError(503);
    return json(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(DRAFT) }], role: "model" }, finishReason: "STOP" }] });
  }) as unknown as typeof fetch;
  const f = flaky("claims", 1, () => httpError(503));
  const r = await ask({ real: true, deps: { fetch: f.fetch, admissionStore: undefined } });
  assert.equal(r.done.answerText, ANSWER + " [SO 1]");
  assert.equal(r.done.providerRetries, 2);
  assert.equal(evals.filter((e) => e[3] === ADMISSION_KEY).length, 2, "each draft attempt takes one drafting slot");
  const own = evals.filter((e) => e[3] === DECISION_ADMISSION_KEY);
  assert.equal(own[0][4], String(1 + DECISION_ADMISSION.followUpRequests));
  assert.equal(own.reduce((n, e) => n + Number(e[4]), 0), f.all());
  assert.ok(!JSON.stringify(evals).includes("warden"));
});

test("no decision is sent without the store or with the bundled corpus off", async () => {
  const f = stubFetch();
  const r = await ask({ deps: { fetch: f.fetch, admissionStore: undefined } });
  withheld(r, "planning_unavailable", AI_UNAVAILABLE_NOTICE);
  const full = new MemoryDecisionAdmissionStore();
  await full.tryAdmit(1, DECISION_ADMISSION.minuteTokens);
  withheld(await ask({ deps: { fetch: f.fetch, admissionStore: full } }), "planning_unavailable", AI_UNAVAILABLE_NOTICE);
  delete process.env.OPEN_ORDER_BUNDLED_CORPUS;
  for (const deps of [{}, { admit: async () => {} }]) {
    const off = await ask({ deps: { fetch: f.fetch, ...deps } });
    withheld(off, "planning_unavailable", AI_UNAVAILABLE_NOTICE);
    assert.equal(off.trace.code, "not_configured");
  }
  assert.equal(f.seen.length, 0);
});

test("a server error on a decision is retried once and admitted", async () => {
  for (const [name, fail] of passing) {
    const f = flaky("choice", 1, fail);
    let admitted = 0;
    const r = await ask({ deps: { fetch: f.fetch, admit: async () => { admitted++; } } });
    assert.equal(r.done.answerText, ANSWER + " [SO 1]", name);
    assert.equal(f.tries(), 2, name); assert.equal(admitted, 5, name);
    assert.equal(r.trace.decisions, 5, name); assert.equal(r.done.providerRetries, 1, name);
    assert.ok((r.trace.decisionTokens as number) > 480, name);
  }
  const twice = flaky("claims", 9, () => httpError(500));
  withheld(await ask({ deps: { fetch: twice.fetch } }), "validation_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(twice.tries(), 2);
  const noRoom = realDraft(() => httpError(503), 1);
  withheld(await ask({ draft: noRoom.draft }), "drafting_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(noRoom.tries(), 1); assert.equal(noRoom.slots(), 2);
  const slow = flaky("choice", 9, hang);
  const t = await ask({ deps: { fetch: slow.fetch, limits: { decisionTimeoutMs: 20 } } });
  withheld(t, "planning_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(t.trace.code, "timeout"); assert.equal(slow.tries(), 1);
});

test("other decision failures are not retried", async () => {
  for (const [name, fail] of [...lasting, ["missing", () => json(200, { answers: {} })] as [string, () => Response]]) {
    const f = flaky("choice", 9, fail);
    const r = await ask({ deps: { fetch: f.fetch, limits: { decisionTimeoutMs: name === "timeout" ? 20 : 5_000 } } });
    withheld(r, "planning_unavailable", AI_UNAVAILABLE_NOTICE);
    assert.equal(f.tries(), 1, name); assert.equal(r.done.providerRetries, 0, name);
  }
});

test("a decision retry stays inside the limits for the question", async () => {
  const a = flaky("responds", 9, () => httpError(503));
  withheld(await ask({ deps: { fetch: a.fetch, limits: { maxDecisions: 4 } } }), "validation_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(a.tries(), 1);
  const probe = { ...selectedBackend(), estimateTokens: () => 1_000 };
  const b = flaky("choice", 9, () => httpError(503));
  withheld(await ask({ deps: { fetch: b.fetch, backend: probe, limits: { maxDecisionTokens: 1_500 } } }), "planning_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(b.tries(), 1);
  const c = flaky("choice", 9, () => httpError(503));
  withheld(await ask({ deps: { fetch: c.fetch, retryDelayMs: 5_000, limits: { totalMs: 2_000 } } }), "planning_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(c.tries(), 1);
  // The limits for one question use the unscaled estimate.
  const d = flaky("choice", 9, () => httpError(503));
  const scaled = { ...probe, admissionScale: 0.5 };
  const r = await ask({ deps: { fetch: d.fetch, backend: scaled, limits: { maxDecisionTokens: 900 } } });
  assert.equal(r.trace.code, "budget"); assert.equal(d.tries(), 0);
  const store = new MemoryDecisionAdmissionStore();
  await ask({ deps: { fetch: stubFetch({ scores: {} }).fetch, backend: scaled, admissionStore: store } });
  assert.equal(store.usage().minuteTokens, 500 + DECISION_ADMISSION.followUpTokens);
});

/** Drafting through the repository's own client in tester mode, with a stubbed drafting counter. */
function realDraft(script: (n: number, i: RequestInit) => Response | Promise<Response>, room = Infinity) {
  let n = 0, slots = 0;
  Object.assign(process.env, { OPEN_ORDER_ADMISSION_STORE: "upstash-redis", UPSTASH_REDIS_REST_URL: "https://store.test/", UPSTASH_REDIS_REST_TOKEN: "tok" });
  globalThis.fetch = (async (u: string, i: RequestInit) => (String(u).startsWith("https://store.test") ? json(200, { result: ++slots <= room ? 1 : 0 }) : script(++n, i))) as unknown as typeof fetch;
  return { draft: (r: AiGenerateJsonRequest) => generateJson(r), tries: () => n, slots: () => slots };
}
const drafted = () => json(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(DRAFT) }], role: "model" }, finishReason: "STOP" }] });

test("a server error on a draft is retried once", async () => {
  for (const [name, fail] of passing) {
    const d = realDraft((n, i) => (n === 1 ? fail(i) : drafted()));
    const r = await ask({ draft: d.draft });
    assert.equal(r.done.answerText, ANSWER + " [SO 1]", name);
    assert.equal(d.tries(), 2, name); assert.equal(d.slots(), 2, name); assert.equal(r.done.providerRetries, 1, name);
    assert.equal(r.seen[0].usage.draftChars, 2 * (r.drafts[0].systemInstruction.length + r.drafts[0].prompt.length), name);
    assert.ok(r.drafts.every((x) => x.retryOwned === true));
  }
  const twice = realDraft(() => httpError(503));
  withheld(await ask({ draft: twice.draft }), "drafting_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(twice.tries(), 2);
  const slow = realDraft((_n, i) => hang(i));
  const t = await ask({ draft: slow.draft, deps: { limits: { draftTimeoutMs: 100 } } });
  withheld(t, "drafting_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(t.trace.code, "timeout"); assert.equal(slow.tries(), 1);
});

test("other draft failures are not retried", async () => {
  for (const [name, fail] of lasting) {
    const d = realDraft((_n, i) => fail(i));
    const r = await ask({ draft: d.draft, deps: { limits: { draftTimeoutMs: name === "timeout" ? 100 : 5_000 } } });
    withheld(r, "drafting_unavailable", AI_UNAVAILABLE_NOTICE);
    assert.equal(d.tries(), 1, name); assert.equal(r.drafts.length, 1, name);
  }
  const empty = realDraft(() => json(200, { candidates: [] }));
  assert.equal((await ask({ draft: empty.draft })).done.providerRetries, 0);
  const full = realDraft(drafted, 0);
  const refused = await ask({ draft: full.draft });
  withheld(refused, "drafting_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(refused.drafts.length, 1); assert.equal(full.tries(), 0);
  const engine: EngineRun = async (i, io) => { const s = toy(i, io); await s.choose(); await s.draft("0123456789"); return toyServe(ANSWER + " [SO 1]"); };
  const tight = await ask({ deps: { engine, limits: { maxDraftChars: 15 } }, draft: () => { throw new AiProviderError({ message: "x", kind: "unavailable", statusCode: 503 }); } });
  withheld(tight, "drafting_unavailable", AI_UNAVAILABLE_NOTICE);
  assert.equal(tight.drafts.length, 1);
});

test("the retry rules, and no second retry for a caller that owns its own", async () => {
  assert.equal(retryableHttp("decision", 503, "<html>busy</html>"), true);
  assert.equal(retryableHttp("decision", 500, JSON.stringify([{ error: { code: "quota_exceeded" } }])), false);
  assert.equal(retryableHttp("draft", 500, JSON.stringify({ error: { message: "prepayment credits are depleted" } })), false);
  assert.equal(retryableDecision({ ok: false, error: "unavailable", status: 503, requests: 2 }), false);
  assert.equal(retryableDecision({ ok: false, error: "billing", status: 0 }), false);
  assert.equal(retryableDecision({ ok: false, error: "unavailable", status: 503 }), true);
  assert.equal(retryableDecision({ ok: false, error: "timeout", status: 0 }), false);
  assert.equal(retryableDecision({ ok: false, error: "unavailable", status: 0 }), false);
  assert.equal(retryableDecision({ ok: false, error: "unavailable", status: 408, transient: true }), false);
  for (const code of ["safety", "prohibited_content", "blocklist", "image_safety", "content_blocked", "RECITATION"]) {
    assert.equal(retryableHttp("decision", 500, JSON.stringify({ error: { code } })), false, code);
    assert.equal(retryableHttp("draft", 503, JSON.stringify({ error: { code: 503, status: code } })), false, code);
  }
  assert.equal(retryableHttp("draft", 500, JSON.stringify({ promptFeedback: { blockReason: "OTHER" } })), false);
  assert.equal(retryableDraft(new Error("something else")), false);
  assert.equal(retryableDraft(new TypeError("fetch failed")), false);
  assert.equal(retryableDraft(Object.assign(new Error("x"), { kind: "timeout" })), false);
  assert.equal(retryableDraft(Object.assign(new Error("x"), { statusCode: 500, code: "SAFETY" })), false);
  assert.equal(retryableDraft(Object.assign(new TypeError("fetch failed"), { halt: "x" })), false);
  assert.equal(draftCall({ task: "answer.generate", systemInstruction: "s", prompt: "p" }).retryOwned, true);
  const u = units();
  const input = { question: QUESTION, candidates: list(), unit: (l: string) => u.get(l) };
  const d = stubDecide({ fail: () => "unavailable" });
  assert.equal((await runPipeline(input, { backend: backendOf(d.decide), draft: stubDraft().draft })).failure?.kind, "unavailable");
  assert.equal(d.seen.length, 1);
  const dr = stubDraft(Object.assign(new Error("x"), { kind: "unavailable", statusCode: 503 }));
  await runPipeline(input, { backend: backendOf(stubDecide().decide), draft: dr.draft });
  assert.equal(dr.seen.length, 1);
  // A thrown error from another backend is not retried.
  let n = 0;
  const boom: Decide = async () => { n++; throw new Error("boom"); };
  await runPipeline(input, { backend: backendOf(boom), draft: stubDraft().draft, retry: { decisionDelayMs: 1, draftDelayMs: 1, minLeftMs: 1, admissionMs: 0 } });
  assert.equal(n, 1);
});

const serving = (text: string, label = "SO 1"): EngineRun => async (i, io) => { const s = toy(i, io); await s.choose(); await s.draft(); await s.check([text], text, label); return toyServe(text + " [" + label + "]", { chosen: label }); };

test("outside authorities and unverified quotations withhold with existing codes", async () => {
  const u = { label: "SO 1", heading: "Lamps", text: LAMPS };
  const cases: Array<[string, string]> = [["as Hansard records", "not_held"], ["under Standing Order 135", "revoked"], ["under the Standing Orders 2017", "superseded"], ["under SO 1 (2017)", "edition"]];
  for (const [tail, code] of cases) {
    const text = "The warden may light the lamps at dusk " + tail + ".";
    assert.deepEqual(answerChecks(text + " [SO 1]", u).outside, [code]);
    const r = await ask({ deps: { engine: serving(text) } });
    withheld(r, "ungrounded_mentions");
    assert.equal(r.trace.outcome, "withheld"); assert.equal(r.trace.code, "ungrounded_mentions");
    assert.ok(!r.text.includes("light the lamps"));
  }
  // References the unit makes itself are left alone.
  const own = { ...u, heading: "Hansard", text: LAMPS + " See Standing Order 135 and the Standing Orders 2017." };
  for (const [tail] of cases.slice(0, 3)) assert.deepEqual(answerChecks("The warden may light the lamps at dusk " + tail + ". [SO 1]", own), { outside: [], outsideIgnored: 1, quote: false });

  const q = await ask({ deps: { engine: serving('The warden may "ring the brass bell twice" at dusk.') } });
  withheld(q, "validation_rejected");
  assert.equal(q.trace.code, "unverified_quote");
  assert.equal(answerCheckWithhold('The warden "may light the harbour lamps at dusk". [SO 1]', u), null);
  assert.equal(answerCheckWithhold('The warden may "ring the brass bell twice" at dusk. [SR 1/2]', { ...u, label: "1/2" })?.code, "unverified_quote");
  const broken = { label: "SO 1", text: LAMPS, get heading(): string { throw new Error("x"); } };
  assert.equal(answerCheckWithhold(ANSWER + " [SO 1]", broken)?.fallback, "validation_rejected");
});

test("a corpus filter fills the list from that corpus", async () => {
  const rows = [
    ...Array.from({ length: 60 }, (_, i) => row("SO " + (i + 1), "The warden may light the harbour lamps. Harbour lamps warden light " + i + ".", i)),
    ...Array.from({ length: 60 }, (_, i) => row("1/" + (i + 1), i < 5 ? "A warden keeps the ferry ledger." : "The ferry clerk records crossings.", i, "speakers_rulings")),
  ];
  const c = corpusFromRows(rows);
  const index = buildIndex(c.units, {});
  const all = findCandidates(index, QUESTION);
  assert.ok(all.filter((x) => x.label.startsWith("1/")).length < 40);
  assert.deepEqual(findCandidates(index, QUESTION, null), all);
  const only = findCandidates(index, QUESTION, "speakers_rulings");
  assert.equal(only.length, 40);
  assert.ok(only.every((x) => x.label.startsWith("1/")));
  assert.ok(only.slice(0, 5).every((x) => x.text.includes("warden")));
  assert.deepEqual(findCandidates(buildIndex(c.units.filter((x) => x.corpus === "standing_orders"), {}), QUESTION, "speakers_rulings"), []);

  const deps = { loadCorpus: async () => c, ranker: { buildIndex, findCandidates }, fetch: stubFetch({ scores: {} }).fetch };
  const r = await ask({ deps, body: { corpus: "speakers_rulings" } });
  assert.deepEqual(r.seen[0].candidates, only.map((x) => x.label));
  assert.deepEqual((await ask({ deps })).seen[0].candidates, all.map((x) => x.label));
});

test("outcome fields describe the decision pipeline", async () => {
  const model = selectedBackend().model;
  const r = await ask();
  assert.equal(r.done.route, "decision_pipeline");
  assert.equal(r.done.servedModel, "gemini-3.5-flash-lite");
  assert.equal(r.done.mixedModels, false);
  assert.deepEqual(r.done.stageModels.map((s) => s.task), ["decision", "decision", "answer.generate", "decision", "decision"]);
  assert.ok(r.done.stageModels.filter((s) => s.task === "decision").every((s) => s.model === model && s.outcome === "ok"));
  assert.equal(r.done.providerAttempts.length, 5);

  const none = await ask({ deps: { fetch: stubFetch({ scores: {} }).fetch } });
  assert.equal(none.done.route, "decision_pipeline");
  assert.equal(none.done.servedModel, null);
  assert.deepEqual(none.done.stageModels, [{ task: "decision", model, outcome: "ok" }]);

  const text = "The warden need not keep a written log of lamp oil in the tower.";
  assert.ok(routeBackstop(text + " [SO 1]", "SO 1", LAMPS));
  const stopped = await ask({ deps: { engine: serving(text) } });
  assert.equal(stopped.seen[0].result.served, true);
  assert.equal(stopped.done.abstained, true); assert.equal(stopped.done.fallbackCode, "validation_rejected");
  assert.ok(!stopped.text.includes("lamp oil"));
  assert.equal(stopped.trace.outcome, "withheld");
  assert.equal(stopped.trace.code, "validation_rejected");
});

test("every reason in the engine manifest has been reviewed", () => {
  for (const r of (manifest as { reasons?: string[] }).reasons ?? []) assert.ok(REVIEWED_ENGINE_REASONS.includes(r), "review this reason and list it in lib/v13/diagnostics.ts: " + r);
  const o = { ...failedOutcome("internal"), failure: null };
  const code = (reason: string) => pipelineDiagnostics({ ...o, result: { ...o.result, reason } }).code;
  assert.equal(code("unchanged"), "unchanged");
  assert.equal(code("some_new_reason"), "other");
});
