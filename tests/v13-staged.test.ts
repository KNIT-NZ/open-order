import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { stagedStops } from "../lib/v13/adapter.mjs";
import { DECISION_ADMISSION as L, MemoryDecisionAdmissionStore, questionAdmission, type DecisionAdmissionStore } from "../lib/v13/admission";
import { selectedBackend } from "../lib/v13/backend";
import { CHOICE_MODE, FALLBACK_DECISIONS, ROUTE_DECISION_CEILING, ROUTE_LIMITS, pipelineConfig } from "../lib/v13/config";
import { admissionCharge, estimateDecisionTokens } from "../lib/v13/decision";
import { pipelineDiagnostics } from "../lib/v13/diagnostics";
import { runPipeline, type PipelineDeps } from "../lib/v13/pipeline";
import { answerWithDecisionPipeline, type DecisionPipelineDeps } from "../lib/v13/service";
import type { ChoiceMode, CorpusUnit, Decide, DecisionQuestions, DecisionReply, EngineRun, PipelineOutcome } from "../lib/v13/types";
import { ANSWER, DRAFT, QUESTION, answersFor, backendOf, calibration, corpus, list, stubDraft, stubFetch, tagOf, toy, toyResult, units } from "./v13-fixtures";

const ENV = ["OPEN_ORDER_DECISION_PIPELINE", "GEMINI_API_KEY", "OPEN_ORDER_BUNDLED_CORPUS", "OPEN_ORDER_INFERENCE_MODE", "GEMINI_MODEL"];
const on = () => Object.assign(process.env, { OPEN_ORDER_DECISION_PIPELINE: "1", GEMINI_API_KEY: "stub-key", OPEN_ORDER_INFERENCE_MODE: "zero-billed-test", OPEN_ORDER_BUNDLED_CORPUS: "1", GEMINI_MODEL: "gemini-3.5-flash-lite" });
afterEach(() => { for (const k of ENV) delete process.env[k]; });

type Scores = Record<string, number>;
const policy = () => pipelineConfig(calibration()).staged;
const input = (n = 40, question = QUESTION) => { const u = units(n); return { question, candidates: list(n), unit: (l: string) => u.get(l) }; };
const labelsOf = (text: string): string[] => { const st = JSON.parse(text); return st.candidates ? Object.values(st.candidates as Record<string, { citation: string }>).map((c) => c.citation) : []; };
const retry = { decisionDelayMs: 1, draftDelayMs: 1, minLeftMs: 1, admissionMs: 0 };

/** Records every request. 'first' scores the first choice request apart from later ones. */
function recorder(o: { scores?: Scores; first?: Scores; fail?: (n: number, tag: string, qs: DecisionQuestions) => DecisionReply | Promise<DecisionReply> | null } = {}) {
  const seen: Array<{ tag: string; wire: string; labels: string[] }> = [];
  const decide: Decide = async (text, qs, tag) => {
    seen.push({ tag, wire: JSON.stringify([text, qs, tag]), labels: labelsOf(text) });
    const f = o.fail?.(seen.length, tag, qs);
    if (f) return f;
    const scores = (seen.length === 1 ? o.first : undefined) ?? o.scores ?? { "SO 1": 0.99 };
    return { ok: true, answers: answersFor(text, qs, { scores }), requests: 1, tokens: 100 };
  };
  return { decide, seen };
}
const run = (decide: Decide, d: Partial<PipelineDeps> = {}, n = 40, question = QUESTION) => runPipeline(input(n, question), { backend: backendOf(decide), draft: stubDraft().draft, ...d });
const outcome = (o: PipelineOutcome) => { const { decisions: _d, tokens: _t, ...rest } = o.result; void _d; void _t; return rest; };

test("the staged policy is unchanged and staged choice is the default", () => {
  assert.equal(CHOICE_MODE, "staged");
  assert.deepEqual(policy(), { first_n: 8, stop_score: 0.97, min_margin: 0.1, max_n: 40, final_threshold: 0.7, tie_break: "earlier_rank" });
});

test("a clear winner among the first 8 ends the choice", async () => {
  const d = recorder({ scores: { "SO 1": 0.98, "SO 5": 0.5, "SO 7": 0.6, "SO 30": 0.99 } });
  let fell = 0;
  const o = await run(d.decide, { onFallback: () => { fell++; } });
  assert.equal(fell, 0);
  assert.deepEqual(d.seen.map((s) => s.tag), ["choice", "relation", "claims", "responds"]);
  const top = list(8).map((c) => c.label);
  assert.deepEqual([...d.seen[0].labels].sort(), [...top].sort());
  assert.deepEqual(d.seen[1].labels, ["SO 1", "SO 7", "SO 5"]);
  assert.equal(o.choice?.mode, "staged"); assert.equal(o.choice?.stoppedEarly, true);
  assert.deepEqual(o.choice?.scores.map((s) => s.label), top);
  assert.equal(o.result.answer, ANSWER + " [SO 1]");
  const g = pipelineDiagnostics(o);
  assert.deepEqual([g.mode, g.stoppedEarly, g.candidates, g.scored, g.reached], ["staged", true, 40, 8, 1]);
});

test("threshold and margin edges", async () => {
  const cases: Array<[number, number, boolean]> = [
    [0.97, 0.1, true], [0.9699, 0.1, false], [0.97, 0.87, true], [0.97, 0.8701, false],
    [1, 0.9, true], [1, 0.9001, false], [0.98, 0.88, true], [0.99, 0.99, false], [0.5, 0.1, false],
  ];
  for (const [a, b, stops] of cases) {
    assert.equal(stagedStops([b, a], policy()), stops);
    const d = recorder({ scores: { "SO 4": a, "SO 6": b } });
    const o = await run(d.decide);
    assert.equal(o.choice?.stoppedEarly, stops, a + " " + b);
    assert.deepEqual(d.seen.filter((s) => s.tag === "choice").map((s) => s.labels.length), stops ? [8] : [8, 40]);
  }
  assert.equal(stagedStops([], policy()), false);
});

test("ties: the earlier rank after an early stop, the order of full choice after a fallback", async () => {
  const d = recorder({ scores: { "SO 1": 0.99, "SO 5": 0.4, "SO 7": 0.4, "SO 8": 0.4 } });
  await run(d.decide);
  assert.deepEqual(d.seen[1].labels, ["SO 1", "SO 5", "SO 7"]);
  const winners = new Set<string | null>();
  for (let i = 0; i < 12; i++) {
    const q = "May the warden light lamp " + i + "?";
    const scores = { "SO 5": 0.98, "SO 7": 0.98, "SO 20": 0.98 };
    const full = await run(recorder({ scores }).decide, { choiceMode: "full" }, 40, q);
    const staged = await run(recorder({ scores }).decide, { choiceMode: "staged" }, 40, q);
    const h = (l: string) => createHash("sha256").update(q + "|" + l).digest("hex");
    assert.equal(full.result.chosen, Object.keys(scores).sort((a, b) => (h(a) < h(b) ? -1 : 1))[0]);
    assert.deepEqual(outcome(staged), outcome(full));
    winners.add(staged.result.chosen);
  }
  assert.ok(winners.size > 1);
});

test("a fallback drops the first scores and sends exactly what full choice sends", async () => {
  const cases: Array<[Scores, Scores]> = [
    [{ "SO 1": 0.9 }, { "SO 1": 0.9 }],
    [{ "SO 2": 0.95, "SO 4": 0.8 }, { "SO 1": 0.99, "SO 25": 0.5 }],
    [{ "SO 2": 0.9 }, { "SO 2": 0.3 }],
    [{}, {}],
    [{ "SO 1": 0.99, "SO 2": 0.95 }, { "SO 1": 0.99, "SO 2": 0.95, "SO 33": 0.7 }],
  ];
  for (const [first, scores] of cases) {
    const a = recorder({ scores }), b = recorder({ first, scores });
    const ga = stubDraft(), gb = stubDraft();
    let fell = 0;
    const full = await run(a.decide, { choiceMode: "full", draft: ga.draft, onFallback: () => assert.fail("full choice has no fallback") });
    const staged = await run(b.decide, { draft: gb.draft, onFallback: () => { fell++; assert.equal(b.seen.length, 1); } });
    assert.equal(fell, 1);
    assert.deepEqual(b.seen.slice(1), a.seen);
    assert.deepEqual(gb.seen, ga.seen);
    assert.deepEqual(outcome(staged), outcome(full));
    assert.deepEqual(staged.choice, { ...full.choice, mode: "staged" });
    assert.equal(staged.usage.decisions, full.usage.decisions + 1);
    assert.equal(staged.usage.decisionTokens, full.usage.decisionTokens + 100);
  }
});

test("a list of 8 or fewer goes straight to full choice", async () => {
  for (const n of [1, 3, 7, 8]) for (const scores of [{ "SO 1": 0.99 }, { "SO 1": 0.8 }] as Scores[]) {
    const a = recorder({ scores }), b = recorder({ scores });
    const full = await run(a.decide, { choiceMode: "full" }, n);
    const staged = await run(b.decide, { onFallback: () => assert.fail("no fallback") }, n);
    assert.deepEqual(b.seen, a.seen);
    assert.deepEqual(staged.result, full.result);
    assert.deepEqual(staged.choice, { ...full.choice, mode: "staged" });
  }
  const d = recorder();
  assert.equal((await run(d.decide, {}, 9)).choice?.stoppedEarly, true);
  assert.equal(d.seen[0].labels.length, 8);
  const none = recorder();
  assert.equal((await runPipeline({ ...input(1), candidates: [] }, { backend: backendOf(none.decide), draft: stubDraft().draft })).result.reason, "no_candidates");
  assert.equal(none.seen.length, 0);
});

test("a failed first stage withholds as a failed choice does, with no fallback", async () => {
  const fail = (error: string, status: number, requests = 1): DecisionReply => ({ ok: false, answers: null, error, status, requests, tokens: 0 });
  const all = (qs: DecisionQuestions, v: unknown) => Object.fromEntries(Object.keys(qs).map((k) => [k, v]));
  const cases: Array<[string, (qs: DecisionQuestions) => DecisionReply | Promise<DecisionReply>, number]> = [
    ["unavailable", () => fail("unavailable", 503), 2],
    ["unavailable", () => fail("unavailable", 0), 1],
    ["rate_limited", () => fail("rate_limited", 429), 1],
    ["timeout", () => fail("timeout", 0), 1],
    ["timeout", () => new Promise(() => {}), 1],
    ["unavailable", () => fail("not_admitted", 0, 0), 1],
    ["data_invalid", () => fail("malformed", 200), 1],
    ["data_invalid", () => ({ ok: true, answers: {}, requests: 1, tokens: 5 }), 1],
    ["data_invalid", (qs) => ({ ok: true, answers: all(qs, { noul: 1.5 }), requests: 1, tokens: 5 }), 1],
    ["data_invalid", (qs) => ({ ok: true, answers: { ...all(qs, { noul: 0.1 }), g3: { noul: "high" } }, requests: 1, tokens: 5 }), 1],
    ["unavailable", () => { throw new Error("down"); }, 1],
  ];
  for (const [kind, f, tries] of cases) {
    const got: unknown[] = [];
    for (const choiceMode of ["full", "staged"] as ChoiceMode[]) {
      const d = recorder({ fail: (_n, _t, qs) => f(qs) });
      const g = stubDraft();
      const o = await run(d.decide, { choiceMode, retry, draft: g.draft, limits: { decisionTimeoutMs: 30 }, onFallback: () => assert.fail("no fallback") });
      assert.equal(o.failure?.kind, kind); assert.equal(o.failure?.stage, "choice");
      assert.equal(o.result.served, false); assert.equal(o.choice, null);
      assert.equal(g.seen.length, 0);
      assert.ok(d.seen.every((s) => s.wire === d.seen[0].wire));
      assert.equal(d.seen.length, tries, kind);
      got.push([o.failure, o.result.reason, o.result.state]);
    }
    assert.deepEqual(got[1], got[0]);
  }
  // One retry that succeeds carries on.
  const d = recorder({ fail: (n) => (n === 1 ? fail("unavailable", 503) : null) });
  const o = await run(d.decide, { retry });
  assert.equal(o.choice?.stoppedEarly, true); assert.equal(o.result.served, true);
  // A stop from an offline caller passes through.
  const halt = Object.assign(new Error("halt"), { halt: "x" });
  await assert.rejects(() => run(recorder({ fail: () => { throw halt; } }).decide), (e) => e === halt);
});

test("only the fallback path gets one more decision", async () => {
  assert.equal(FALLBACK_DECISIONS, 1);
  assert.equal(ROUTE_DECISION_CEILING, 12); assert.equal(ROUTE_LIMITS.maxDecisions, 12);
  let after = 0;
  const engine: EngineRun = async (i, io) => {
    await toy(i, io).choose();
    for (;;) { await io.decide!("{}", { responds: { type: "noul", instructions: "Does it?" } }, "more"); after++; }
  };
  const count = async (scores: Scores, choiceMode: ChoiceMode, n = 40, d: Partial<PipelineDeps> = {}) => {
    after = 0;
    const r = recorder({ scores });
    const o = await run(r.decide, { engine, choiceMode, ...d }, n);
    assert.equal(o.failure?.kind, "budget");
    return { after, used: o.usage.decisions };
  };
  const full = await count({ "SO 1": 0.99 }, "full");
  assert.deepEqual(full, { after: 10, used: 12 });
  assert.deepEqual(await count({ "SO 1": 0.99 }, "staged"), full);
  assert.deepEqual(await count({ "SO 1": 0.8 }, "staged", 8), full);
  assert.deepEqual(await count({ "SO 1": 0.8 }, "staged"), { after: 10, used: 13 });
  assert.deepEqual(await count({ "SO 1": 0.8 }, "staged", 40, { limits: { maxDecisions: 5 } }), { after: 3, used: 6 });
  // An engine that asks twice gets the extra request once.
  const twice: EngineRun = async (i, io) => { await toy(i, io).choose(); return engine(i, io); };
  assert.equal((await count({ "SO 1": 0.8 }, "staged", 40, { engine: twice })).used, 13);
  // The ordinary path fits the same room after the choice.
  assert.equal((await run(recorder({ scores: { "SO 1": 0.8 } }).decide, { limits: { maxDecisions: 4 } })).result.served, true);
  assert.equal((await run(recorder().decide, { limits: { maxDecisions: 3 } })).failure?.kind, "budget");
  // Tokens are not raised.
  const backend = { ...backendOf(recorder({ scores: { "SO 1": 0.8 } }).decide), estimateTokens: () => 100 };
  assert.equal((await run(backend.decide, { backend, limits: { maxDecisionTokens: 150 } })).failure?.kind, "budget");
});

test("scores and contest do not change what is drafted or served", async () => {
  const a = stubDraft(), b = stubDraft();
  const x = await run(recorder({ scores: { "SO 1": 0.99 } }).decide, { draft: a.draft });
  const y = await run(recorder({ scores: { "SO 1": 0.75, "SO 2": 0.72, "SO 30": 0.71 } }).decide, { draft: b.draft, choiceMode: "full" });
  assert.notDeepEqual(x.result.contest, y.result.contest);
  assert.deepEqual(a.seen, b.seen);
  assert.equal(x.result.answer, y.result.answer); assert.equal(x.result.state, y.result.state);
});

// ---------------------------------------------------------------- admission

const clock = () => { const c = { t: 1_000_000, slept: [] as number[], now: () => c.t, sleep: async (ms: number) => { c.slept.push(ms); c.t += ms; } }; return c; };
const counted = (inner: DecisionAdmissionStore = new MemoryDecisionAdmissionStore()) => {
  const calls: Array<[number, number]> = [];
  return { calls, store: { tryAdmit: (r: number, t: number) => { calls.push([r, t]); return inner.tryAdmit(r, t); } } as DecisionAdmissionStore };
};
const once = () => { const f = { due: false, take: () => { const d = f.due; f.due = false; return d; } }; return f; };
const no = /decision_not_admitted/;
const door = (t: number): [number, number] => [1 + L.followUpRequests, t + L.followUpTokens];

test("reopening admits the request alone and keeps untouched follow-up room", async () => {
  on();
  const c = clock(), f = once();
  const { calls, store } = counted(new MemoryDecisionAdmissionStore(c.now));
  const admit = questionAdmission({ store, deadlineAt: c.t + 150_000, now: c.now, sleep: c.sleep, reopen: f.take });
  await admit(2_500);
  f.due = true;
  // Even a request that would fit the room left is admitted on its own.
  await admit(1_000);
  assert.deepEqual(calls, [door(2_500), [1, 1_000]]);
  for (let i = 0; i < L.followUpRequests; i++) await admit(1_000);
  assert.equal(calls.length, 2);
  await admit(100);
  assert.deepEqual(calls[2], [1, 100]);
});

test("kept follow-up room still lapses a minute after the first admission", async () => {
  on();
  const c = clock(), f = once();
  const { calls, store } = counted(new MemoryDecisionAdmissionStore(c.now));
  const admit = questionAdmission({ store, deadlineAt: c.t + 150_000, now: c.now, sleep: c.sleep, reopen: f.take });
  await admit(2_500);
  c.t += L.minuteMs - 1_000;
  f.due = true;
  await admit(12_000);
  await admit(500);
  assert.deepEqual(calls, [door(2_500), [1, 12_000]]);
  c.t += 1_000;
  await admit(500);
  assert.deepEqual(calls[2], [1, 500]);
});

test("reopening after the room was drawn on or lapsed admits with fresh follow-up room in one step", async () => {
  on();
  for (const before of ["drawn", "spent", "lapsed"] as const) {
    const c = clock(), f = once();
    const { calls, store } = counted(new MemoryDecisionAdmissionStore(c.now));
    const admit = questionAdmission({ store, deadlineAt: c.t + 150_000, now: c.now, sleep: c.sleep, reopen: f.take });
    await admit(2_500);
    if (before === "drawn") await admit(2_500);
    else if (before === "spent") await admit(L.followUpTokens + 1);
    else c.t += L.minuteMs;
    const n = calls.length;
    f.due = true;
    await admit(1_000);
    assert.deepEqual(calls.slice(n), [door(1_000)], before);
    for (let i = 0; i < L.followUpRequests; i++) await admit(1_000);
    assert.equal(calls.length, n + 1, before);
    await admit(100);
    assert.deepEqual(calls[n + 1], [1, 100], before);
  }
});

test("reopening shares the wait budget and a refusal closes admission", async () => {
  on();
  const c = clock(), f = once();
  const verdicts = [{ admitted: false as const, waitMs: 6_000 }, { admitted: true as const }, { admitted: false as const, waitMs: 5_000 }];
  const store: DecisionAdmissionStore = { tryAdmit: async () => verdicts.shift() ?? { admitted: true } };
  const admit = questionAdmission({ store, deadlineAt: c.t + 150_000, now: c.now, sleep: c.sleep, reopen: f.take });
  await admit(2_500);
  f.due = true;
  await assert.rejects(() => admit(12_000), no);
  assert.deepEqual(c.slept, [6_000]);
  await assert.rejects(() => admit(100), no);

  const g = once();
  const more = [{ admitted: true as const }, { admitted: false as const, waitMs: 4_000 }, { admitted: true as const }];
  const waits = questionAdmission({ store: { tryAdmit: async () => more.shift()! }, deadlineAt: c.t + 150_000, now: c.now, sleep: c.sleep, reopen: g.take });
  await waits(2_500); g.due = true; await waits(12_000);
  assert.deepEqual(c.slept, [6_000, 4_000]);
});

const ranker = { buildIndex: (u: CorpusUnit[]) => u, findCandidates: (u: CorpusUnit[]) => u.map((x) => ({ label: x.label, text: x.text })) };
async function serve(deps: DecisionPipelineDeps, n = 40) {
  on();
  let seen: PipelineOutcome | null = null;
  const r = await answerWithDecisionPipeline({ question: QUESTION, deadlineAt: Date.now() + 100_000, generate: async () => DRAFT, onStage: () => {} }, {
    loadCorpus: async () => corpus(n), loadDescriptions: () => ({}), ranker, retryDelayMs: 1, observe: (o) => { seen = o; }, ...deps,
  });
  return { r, seen: seen as PipelineOutcome | null };
}
const charge = (b: { input: string; questions: DecisionQuestions }) => admissionCharge(selectedBackend(), estimateDecisionTokens(b));

test("the route holds the first stage at the door and carries its follow-up room into a fallback", async () => {
  const early = stubFetch(), a = counted();
  const e = await serve({ fetch: early.fetch, admissionStore: a.store });
  assert.equal(e.r.served, true); assert.equal(e.r.diagnostics.stoppedEarly, true);
  assert.equal(Object.keys(early.seen[0].body.questions).length, 8);
  assert.deepEqual(a.calls, [door(charge(early.seen[0].body))]);

  const late = stubFetch({ scores: { "SO 1": 0.8 } }), b = counted();
  const l = await serve({ fetch: late.fetch, admissionStore: b.store });
  assert.equal(l.r.served, true); assert.equal(l.r.diagnostics.mode, "staged"); assert.equal(l.r.diagnostics.stoppedEarly, false);
  assert.deepEqual(b.calls, [door(charge(late.seen[0].body)), [1, charge(late.seen[1].body)]]);

  const whole = stubFetch({ scores: { "SO 1": 0.8 } }), w = counted();
  const f = await serve({ fetch: whole.fetch, admissionStore: w.store, choiceMode: "full" });
  assert.equal(f.r.diagnostics.mode, "full");
  assert.deepEqual(w.calls, [door(charge(whole.seen[0].body))]);
  assert.deepEqual(late.seen.slice(1).map((s) => s.body), whole.seen.map((s) => s.body));

  const short = stubFetch({ scores: { "SO 1": 0.8 } }), s = counted();
  await serve({ fetch: short.fetch, admissionStore: s.store }, 8);
  assert.deepEqual(s.calls, [door(charge(short.seen[0].body))]);
});

test("a retried first stage does not reopen, and a retried fallback reopens once", async () => {
  const ok = stubFetch({ scores: { "SO 1": 0.8 } });
  let n = 0;
  const f = (async (u: string, i: RequestInit) => (++n === 1 || n === 3 ? new Response("{}", { status: 503 }) : ok.fetch(u, i))) as unknown as typeof fetch;
  const { calls, store } = counted();
  const { r } = await serve({ fetch: f, admissionStore: store });
  assert.equal(r.served, true);
  assert.deepEqual(calls.filter((c) => c[0] > 1), [door(charge(ok.seen[0].body)), door(charge(ok.seen[1].body))]);

  // A retried fallback after an untouched first stage is admitted as any later attempt is.
  const again = stubFetch({ scores: { "SO 1": 0.8 } }), a = counted();
  let m = 0;
  const g = (async (u: string, i: RequestInit) => (++m === 2 ? new Response("{}", { status: 503 }) : again.fetch(u, i))) as unknown as typeof fetch;
  assert.equal((await serve({ fetch: g, admissionStore: a.store })).r.served, true);
  assert.deepEqual(a.calls.filter((c) => c[0] > 1), [door(charge(again.seen[0].body))]);
  assert.deepEqual(a.calls[1], [1, charge(again.seen[1].body)]);
});

test("a refusal at either admission withholds as a refused choice", async () => {
  const refusing = (at: number): DecisionAdmissionStore => { let n = 0; return { tryAdmit: async () => (++n >= at ? { admitted: false, waitMs: null } : { admitted: true }) }; };
  const got: unknown[] = [];
  for (const [at, choiceMode] of [[1, "full"], [1, "staged"], [2, "staged"]] as Array<[number, ChoiceMode]>) {
    const f = stubFetch({ scores: { "SO 1": 0.8 } });
    const { r, seen } = await serve({ fetch: f.fetch, admissionStore: refusing(at), choiceMode });
    assert.equal(f.seen.length, at - 1);
    assert.equal(r.served, false); assert.equal(r.retryable, true);
    got.push([r.fallbackCode, r.answerText, seen?.failure, r.diagnostics.code]);
  }
  assert.deepEqual(got[1], got[0]); assert.deepEqual(got[2], got[0]);
});

test("the route gives the fallback path one more decision and no other", async () => {
  const engine: EngineRun = async (i, io) => {
    await toy(i, io).choose();
    for (let k = 0; k < 30; k++) await io.decide!("{}", { responds: { type: "noul", instructions: "Does it?" } }, "more");
    return toyResult();
  };
  const used = async (p: number, choiceMode?: ChoiceMode) => {
    const f = stubFetch({ scores: { "SO 1": p } });
    const { seen } = await serve({ fetch: f.fetch, engine, choiceMode, admissionStore: { tryAdmit: async () => ({ admitted: true }) } });
    assert.equal(seen?.failure?.kind, "budget");
    assert.equal(tagOf(f.seen[0].body.input, f.seen[0].body.questions), "choice");
    return f.seen.length;
  };
  assert.equal(await used(0.8), 13);
  assert.equal(await used(0.99), 12);
  assert.equal(await used(0.8, "full"), 12);
});
