import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ADMISSION_KEY, ADMISSION_LUA } from "../lib/ai/admission-store";
import { DECISION_ADMISSION as L, DECISION_ADMISSION_KEY, DECISION_ADMISSION_LUA, MemoryDecisionAdmissionStore, UpstashDecisionAdmissionStore, defaultDecisionAdmissionStore, questionAdmission, type DecisionAdmissionStore } from "../lib/v13/admission";
import { selectedBackend } from "../lib/v13/backend";
import { admissionCharge, estimateDecisionTokens, openBackend } from "../lib/v13/decision";
import { calibration, stubFetch } from "./v13-fixtures";

const ENV = ["OPEN_ORDER_DECISION_PIPELINE", "OPEN_ORDER_INFERENCE_MODE", "OPEN_ORDER_BUNDLED_CORPUS"];
beforeEach(() => { process.env.OPEN_ORDER_DECISION_PIPELINE = "1"; process.env.OPEN_ORDER_INFERENCE_MODE = "zero-billed-test"; process.env.OPEN_ORDER_BUNDLED_CORPUS = "1"; });
afterEach(() => { for (const k of ENV) delete process.env[k]; });

const clock = () => {
  const c = { t: 1_000_000, slept: [] as number[], now: () => c.t, sleep: async (ms: number) => { c.slept.push(ms); c.t += ms; } };
  return c;
};
const counted = (inner: DecisionAdmissionStore) => {
  const calls: Array<[number, number]> = [];
  return { calls, store: { tryAdmit: (r: number, t: number) => { calls.push([r, t]); return inner.tryAdmit(r, t); } } as DecisionAdmissionStore };
};
const no = /decision_not_admitted/;

test("decision limits are fixed and the counter is apart from the drafting counter", () => {
  assert.deepEqual([L.minuteTokens, L.minuteRequests, L.minuteMs, L.dayRequests, L.dayMs], [45_000, 60, 60_000, 6_000, 86_400_000]);
  assert.ok(Object.isFrozen(L));
  assert.notEqual(DECISION_ADMISSION_KEY, ADMISSION_KEY);
  assert.ok(!DECISION_ADMISSION_KEY.startsWith(ADMISSION_KEY));
  assert.ok(!DECISION_ADMISSION_LUA.includes(ADMISSION_KEY));
  assert.match(ADMISSION_LUA, /last_minute >= 9 or last_day >= 480/);
  for (const n of ["45000", "60", "6000", "60000", "86400000"]) assert.ok(DECISION_ADMISSION_LUA.includes(n), n);
});

test("the window holds tokens and requests a minute and requests a day", async () => {
  const c = clock();
  const s = new MemoryDecisionAdmissionStore(c.now);
  assert.deepEqual(await s.tryAdmit(1, 30_000), { admitted: true });
  c.t += 10_000;
  assert.deepEqual(await s.tryAdmit(1, 15_000), { admitted: true });
  assert.deepEqual(await s.tryAdmit(1, 1), { admitted: false, waitMs: 50_001 });
  assert.deepEqual(await s.tryAdmit(1, 30_001), { admitted: false, waitMs: 60_001 });
  assert.deepEqual(await s.tryAdmit(1, 45_001), { admitted: false, waitMs: null });
  c.t += 50_001;
  assert.deepEqual(await s.tryAdmit(1, 30_000), { admitted: true });

  const r = new MemoryDecisionAdmissionStore(c.now);
  assert.equal((await r.tryAdmit(60, 0)).admitted, true);
  assert.deepEqual(await r.tryAdmit(1, 0), { admitted: false, waitMs: 60_001 });
  for (let i = 1; i < 100; i++) { c.t += 60_001; assert.equal((await r.tryAdmit(60, 0)).admitted, true); }
  c.t += 60_001;
  assert.deepEqual(await r.tryAdmit(1, 0), { admitted: false, waitMs: null });
  await assert.rejects(() => r.tryAdmit(0, 1));
});

test("the store adapter sends only the script, its key and two numbers, and fails closed", async () => {
  const sent: Array<{ url: string; auth: string | null; body: string[] }> = [];
  const reply = (v: unknown, status = 200) => new UpstashDecisionAdmissionStore("https://store.test", "tok", (async (url: string, init: RequestInit) => {
    sent.push({ url, auth: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) });
    return new Response(typeof v === "string" ? v : JSON.stringify(v), { status });
  }) as unknown as typeof fetch);
  assert.deepEqual(await reply({ result: 0 }).tryAdmit(4, 15_000), { admitted: true });
  assert.deepEqual(sent[0], { url: "https://store.test", auth: "Bearer tok", body: ["EVAL", DECISION_ADMISSION_LUA, "1", DECISION_ADMISSION_KEY, "4", "15000"] });
  assert.deepEqual(await reply({ result: -1 }).tryAdmit(1, 1), { admitted: false, waitMs: null });
  assert.deepEqual(await reply({ result: "2500" }).tryAdmit(1, 1), { admitted: false, waitMs: 2500 });
  for (const bad of [{}, { result: null }, { result: "" }, { result: -7 }, { result: 1.5 }, { error: "x" }, "nope", "null"]) await assert.rejects(() => reply(bad).tryAdmit(1, 1), /store error/);
  await assert.rejects(() => reply({ result: 0 }, 500).tryAdmit(1, 1), /store error/);
  await assert.rejects(() => new UpstashDecisionAdmissionStore("https://store.test", "tok", (async () => { throw new Error("secret"); }) as unknown as typeof fetch).tryAdmit(1, 1), (e: Error) => !e.message.includes("secret"));

  const env = { OPEN_ORDER_ADMISSION_STORE: "upstash-redis", UPSTASH_REDIS_REST_URL: "https://store.test", UPSTASH_REDIS_REST_TOKEN: "tok" } as unknown as NodeJS.ProcessEnv;
  assert.ok(defaultDecisionAdmissionStore(env) instanceof UpstashDecisionAdmissionStore);
  assert.equal(defaultDecisionAdmissionStore({} as NodeJS.ProcessEnv), null);
  assert.equal(defaultDecisionAdmissionStore({ ...env, UPSTASH_REDIS_REST_URL: "http://store.test" }), null);
  assert.equal(defaultDecisionAdmissionStore({ ...env, UPSTASH_REDIS_REST_TOKEN: "" }), null);
});

test("the first decision reserves room that later decisions draw on", async () => {
  const c = clock();
  const mem = new MemoryDecisionAdmissionStore(c.now);
  const { calls, store } = counted(mem);
  const admit = questionAdmission({ store, deadlineAt: c.t + 150_000, now: c.now, sleep: c.sleep });
  await admit(12_000);
  assert.deepEqual(calls, [[1 + L.followUpRequests, 12_000 + L.followUpTokens]]);
  // Others fill the window; this question still finishes its usual checks.
  await mem.tryAdmit(1, L.minuteTokens - 12_000 - L.followUpTokens);
  await admit(1_300); await admit(800); await admit(400);
  assert.equal(calls.length, 1);
  await assert.rejects(() => admit(500), no);
  assert.deepEqual(calls[1], [1, 500]);
  assert.deepEqual(c.slept, [], "a wait beyond the bound is not taken");

  const late = questionAdmission({ store, deadlineAt: c.t + 150_000, now: c.now, sleep: c.sleep });
  await assert.rejects(() => late(12_000), no);
  c.t += 61_000;
  await assert.rejects(() => late(10), no, "a refused question stays refused");
});

test("a choice in two requests is reserved whole", async () => {
  const c = clock();
  const { calls, store } = counted(new MemoryDecisionAdmissionStore(c.now));
  const admit = questionAdmission({ store, deadlineAt: c.t + 150_000, now: c.now, choice: () => ({ requests: 2, tokens: 12_000 }) });
  await admit(3_000); await admit(9_000);
  assert.deepEqual(calls, [[2 + L.followUpRequests, 12_000 + L.followUpTokens]]);
});

test("a later decision waits briefly for room, inside the deadline", async () => {
  const setup = async (left: number, deadline = 150_000) => {
    const c = clock();
    const mem = new MemoryDecisionAdmissionStore(c.now);
    await mem.tryAdmit(1, L.minuteTokens - 12_000 - L.followUpTokens);
    c.t += L.minuteMs - left;
    const admit = questionAdmission({ store: mem, deadlineAt: c.t + deadline, now: c.now, sleep: c.sleep });
    await admit(12_000);
    return { c, mem, admit };
  };
  const a = await setup(4_000);
  await a.admit(5_000);
  assert.deepEqual(a.c.slept, [4_001]);
  assert.equal(a.mem.usage().minuteTokens, 12_000 + L.followUpTokens + 5_000);

  const b = await setup(4_000, 5_000);
  await assert.rejects(() => b.admit(5_000), no);
  assert.deepEqual(b.c.slept, []);

  const d = await setup(L.maxWaitMs + 1);
  await assert.rejects(() => d.admit(5_000), no);
  assert.deepEqual(d.c.slept, []);

  // The wait is shared over the whole question.
  const c = clock();
  let n = 0;
  const busy: DecisionAdmissionStore = { tryAdmit: async () => (n++ === 0 ? { admitted: true } : { admitted: false, waitMs: 4_000 }) };
  const admit = questionAdmission({ store: busy, deadlineAt: c.t + 150_000, now: c.now, sleep: c.sleep });
  await admit(100);
  await assert.rejects(() => admit(9_000), no);
  assert.deepEqual(c.slept, [4_000, 4_000]);
});

test("the first reservation waits briefly for room, or is refused at once", async () => {
  const setup = async (left: number, deadline = 150_000) => {
    const c = clock();
    const mem = new MemoryDecisionAdmissionStore(c.now);
    await mem.tryAdmit(1, 40_000);
    c.t += L.minuteMs - left;
    return { c, mem, admit: questionAdmission({ store: mem, deadlineAt: c.t + deadline, now: c.now, sleep: c.sleep }) };
  };
  const a = await setup(8_000);
  await a.admit(12_000);
  assert.deepEqual(a.c.slept, [8_001]);
  // The held room counts from when it was taken.
  a.c.t += L.minuteMs - 1_000;
  await a.admit(1_000);
  assert.equal(a.mem.usage().dayRequests, 1 + 1 + L.followUpRequests);

  // One wait budget for the whole question.
  const b = await setup(8_000);
  await b.admit(12_000);
  await b.mem.tryAdmit(1, L.minuteTokens - 12_000 - L.followUpTokens);
  b.c.t += L.minuteMs - 4_000;
  await assert.rejects(() => b.admit(9_000), no);
  assert.deepEqual(b.c.slept, [8_001]);

  for (const x of [await setup(L.maxWaitMs + 1), await setup(4_000, 5_000)]) {
    await assert.rejects(() => x.admit(12_000), no);
    assert.deepEqual(x.c.slept, []);
    assert.equal(x.mem.usage().dayRequests, 1);
  }

  // Room taken by another question during the wait.
  const c = clock();
  const busy: DecisionAdmissionStore = { tryAdmit: async () => ({ admitted: false, waitMs: 6_000 }) };
  await assert.rejects(() => questionAdmission({ store: busy, deadlineAt: c.t + 150_000, now: c.now, sleep: c.sleep })(100), no);
  assert.deepEqual(c.slept, [6_000]);
});

test("held room lapses with the minute window", async () => {
  const c = clock();
  const { calls, store } = counted(new MemoryDecisionAdmissionStore(c.now));
  const admit = questionAdmission({ store, deadlineAt: c.t + 150_000, now: c.now });
  await admit(1_000);
  c.t += L.minuteMs;
  await admit(100);
  assert.deepEqual(calls[1], [1, 100]);
});

test("a missing store, an error, a full day or the bundled corpus off admits nothing", async () => {
  const far = Date.now() + 100_000;
  const stores: Array<DecisionAdmissionStore | null> = [null, { tryAdmit: async () => { throw new Error("down"); } }, { tryAdmit: async () => ({ admitted: false, waitMs: null }) }, { tryAdmit: async () => undefined as never }];
  for (const store of stores) await assert.rejects(() => questionAdmission({ store, deadlineAt: far })(100), no);
  await assert.rejects(() => questionAdmission({ store: new MemoryDecisionAdmissionStore(), deadlineAt: far })(NaN), no);

  let fail = false;
  const mem = new MemoryDecisionAdmissionStore();
  const flaky = questionAdmission({ store: { tryAdmit: (r, t) => (fail ? Promise.reject(new Error("down")) : mem.tryAdmit(r, t)) }, deadlineAt: far });
  await flaky(100); fail = true;
  await assert.rejects(() => flaky(9_000), no);

  const admit = questionAdmission({ store: mem, deadlineAt: far });
  await admit(100);
  delete process.env.OPEN_ORDER_BUNDLED_CORPUS;
  await assert.rejects(() => admit(100), no);
  await assert.rejects(() => questionAdmission({ store: mem, deadlineAt: far })(100), no);
});

test("openBackend admits every attempt with its estimate when the route owns retries", async () => {
  const qs = { responds: { type: "noul", instructions: "Does it?" } };
  const est = estimateDecisionTokens({ input: "{}", questions: qs });
  const seen: Array<number | undefined> = [];
  const admit = async (t?: number) => { seen.push(t); };
  const f = stubFetch({ status: () => 503 });
  const b = openBackend(selectedBackend(), { apiKey: "k", fetchImpl: f.fetch, admit, retryOwned: true });
  const r = await b.decide("{}", qs, "t");
  assert.equal(r.requests, 1); assert.equal(r.transient, true); assert.equal(f.seen.length, 1);
  await Promise.all([b.decide("{}", qs, "t"), b.decide("{}", qs, "t")]);
  const scale = selectedBackend().admissionScale!;
  assert.ok(scale > 0.8 && scale < 1);
  const charged = Math.ceil(est * scale);
  assert.deepEqual(seen, [charged, charged, charged]);
  assert.equal(admissionCharge({}, 1_000), 1_000);
  assert.equal(admissionCharge({ admissionScale: 0.5 }, 1_001), 501);
  for (const bad of [0, -1, 1.5, NaN]) assert.throws(() => openBackend({ ...selectedBackend(), admissionScale: bad }, { apiKey: "k", admit, retryOwned: true }), /not_configured/);

  // A backend that retries inside is charged for each send, and one without a factor in full.
  seen.length = 0;
  const twice = openBackend({ model: "m", calibration: calibration(), estimateTokens: () => 7, open: (o) => async () => { await o.admit!(); await o.admit!(); return { ok: true, answers: {}, requests: 2 }; } }, { admit, retryOwned: true });
  await twice.decide("{}", qs, "t");
  assert.deepEqual(seen, [7, 7]);

  const refused = openBackend(selectedBackend(), { apiKey: "k", fetchImpl: f.fetch, admit: async () => { throw new Error("no"); }, retryOwned: true });
  assert.equal((await refused.decide("{}", qs, "t")).error, "not_admitted");
  assert.equal(f.seen.length, 3);

  delete process.env.OPEN_ORDER_BUNDLED_CORPUS;
  assert.equal((await b.decide("{}", qs, "t")).error, "not_admitted");
  assert.throws(() => openBackend(selectedBackend(), { apiKey: "k", admit, retryOwned: true }), /not_configured/);
  // Without the route's option, as the offline runner opens it, nothing changes.
  assert.ok(openBackend(selectedBackend(), { apiKey: "k", admit }));
});
