import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ADMISSION_KEY,
  ADMISSION_LUA,
  defaultAdmissionStore,
  MemoryAdmissionStore,
  UpstashRedisAdmissionStore,
  type AdmissionStore,
} from "../lib/ai/admission-store";
import { reserveTesterModelAttempt } from "../lib/ai/tester-admission";

function saveEnv(names: string[]): Map<string, string | undefined> {
  return new Map(names.map((name) => [name, process.env[name]]));
}

function restoreEnv(saved: Map<string, string | undefined>): void {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

const ADMISSION_ENV = [
  "OPEN_ORDER_INFERENCE_MODE",
  "OPEN_ORDER_ADMISSION_STORE",
  "OPEN_ORDER_BUNDLED_CORPUS",
  "DATABASE_URL",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
];

type PoolHolder = { __openOrderPool?: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> } };

function installPool(query: PoolHolder["__openOrderPool"]): () => void {
  const holder = globalThis as unknown as PoolHolder;
  const previous = holder.__openOrderPool;
  holder.__openOrderPool = query;
  return () => {
    if (previous === undefined) delete holder.__openOrderPool;
    else holder.__openOrderPool = previous;
  };
}

test("the admission window admits 9 per minute and 480 per day, then refuses", async () => {
  let now = 1_000_000;
  const minute = new MemoryAdmissionStore(() => now);
  for (let index = 0; index < 9; index += 1) assert.equal(await minute.tryAdmit(), true);
  assert.equal(await minute.tryAdmit(), false);
  now += 60_000;
  assert.equal(await minute.tryAdmit(), false);
  now += 1;
  assert.equal(await minute.tryAdmit(), true);

  let clock = 0;
  const day = new MemoryAdmissionStore(() => clock);
  for (let batch = 0; batch < 53; batch += 1) {
    for (let index = 0; index < 9; index += 1) assert.equal(await day.tryAdmit(), true);
    clock += 61_000;
  }
  for (let index = 0; index < 3; index += 1) assert.equal(await day.tryAdmit(), true);
  assert.equal(await day.tryAdmit(), false);
});

test("with the bundled corpus off, tester admission uses the corpus database counter", async () => {
  const source = readFileSync(new URL("../lib/ai/tester-admission.ts", import.meta.url), "utf8");
  assert.match(source, /SELECT public\.open_order_try_admit_inference\(\) AS allowed/);
  assert.match(source, /bundledCorpusEnabled\(\)/);
  assert.match(ADMISSION_LUA, /last_minute >= 9/);
  assert.match(ADMISSION_LUA, /last_day >= 480/);
  assert.match(ADMISSION_LUA, /25 \* 60 \* 60 \* 1000|90000000/);

  const saved = saveEnv(ADMISSION_ENV);
  const queries: string[] = [];
  const restorePool = installPool({
    query: async (sql) => {
      queries.push(sql);
      return { rows: [{ allowed: queries.length === 1 }] };
    },
  });
  const storeCalls: string[] = [];
  const throwing: AdmissionStore = {
    tryAdmit: () => {
      storeCalls.push("store");
      throw new Error("secret-token");
    },
  };
  try {
    delete process.env.OPEN_ORDER_BUNDLED_CORPUS;
    delete process.env.OPEN_ORDER_ADMISSION_STORE;
    delete process.env.DATABASE_URL;
    delete process.env.OPEN_ORDER_INFERENCE_MODE;
    await reserveTesterModelAttempt(throwing);
    assert.deepEqual(queries, []);
    assert.deepEqual(storeCalls, []);

    process.env.OPEN_ORDER_INFERENCE_MODE = "zero-billed-test";
    await reserveTesterModelAttempt(throwing);
    assert.match(queries[0] ?? "", /open_order_try_admit_inference/);
    assert.deepEqual(storeCalls, []);

    await assert.rejects(() => reserveTesterModelAttempt(throwing), /temporarily exhausted/);
    assert.equal(queries.length, 2);
    assert.deepEqual(storeCalls, []);
  } finally {
    restorePool();
    restoreEnv(saved);
  }
});

test("with the bundled corpus on, tester admission stays fail-closed and does not call the corpus database", async () => {
  const saved = saveEnv(ADMISSION_ENV);
  let databaseCalls = 0;
  const restorePool = installPool({
    query: async () => {
      databaseCalls += 1;
      throw new Error("corpus-database");
    },
  });
  try {
    delete process.env.DATABASE_URL;
    delete process.env.OPEN_ORDER_ADMISSION_STORE;
    process.env.OPEN_ORDER_BUNDLED_CORPUS = "1";
    process.env.OPEN_ORDER_INFERENCE_MODE = "zero-billed-test";
    await assert.rejects(() => reserveTesterModelAttempt(), /temporarily exhausted/);

    const memory = new MemoryAdmissionStore(() => 0);
    for (let index = 0; index < 9; index += 1) await reserveTesterModelAttempt(memory);
    await assert.rejects(() => reserveTesterModelAttempt(memory), /temporarily exhausted/);

    const throwing: AdmissionStore = {
      tryAdmit: () => {
        throw new Error("secret-token");
      },
    };
    await assert.rejects(reserveTesterModelAttempt(throwing), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /temporarily exhausted or unavailable/);
      assert.equal(error.message.includes("secret-token"), false);
      assert.equal(error.message.includes("corpus-database"), false);
      return true;
    });
    assert.equal(databaseCalls, 0);
  } finally {
    restorePool();
    restoreEnv(saved);
  }
});

test("the Upstash adapter admits only a script result of 1 and otherwise fails closed", async () => {
  const saved = saveEnv(ADMISSION_ENV);
  const requests: string[] = [];
  const store = new UpstashRedisAdmissionStore("https://example.upstash.io", "secret-token", async (_url, init) => {
    requests.push(String(init?.body ?? ""));
    const scriptResult = requests.length === 1 ? 1 : 0;
    return new Response(JSON.stringify({ result: scriptResult }), { status: 200 });
  });
  try {
    process.env.OPEN_ORDER_BUNDLED_CORPUS = "1";
    process.env.OPEN_ORDER_INFERENCE_MODE = "zero-billed-test";
    await reserveTesterModelAttempt(store);
    await assert.rejects(() => reserveTesterModelAttempt(store), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes("secret-token"), false);
      return true;
    });
    assert.match(requests[0] ?? "", /EVAL/);
    assert.match(requests[0] ?? "", new RegExp(ADMISSION_KEY));
    assert.equal(requests[0]?.includes("secret-token"), false);

    const failing = new UpstashRedisAdmissionStore("https://example.upstash.io", "secret-token", async () =>
      new Response("nope", { status: 500 }));
    await assert.rejects(() => reserveTesterModelAttempt(failing), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes("secret-token"), false);
      assert.equal(error.message.includes("nope"), false);
      return true;
    });

    process.env.OPEN_ORDER_ADMISSION_STORE = "upstash-redis";
    process.env.UPSTASH_REDIS_REST_URL = "http://example.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "secret-token";
    await assert.rejects(() => defaultAdmissionStore().tryAdmit(), /not configured/);
  } finally {
    restoreEnv(saved);
  }
});
