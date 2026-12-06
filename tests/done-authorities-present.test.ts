// Every done event carries an authorities list: served or withheld, it is never omitted, null or undefined.
// An earlier client falls back to the previous answer's list when the field is missing, so this is load-bearing.
// The smoke diagnostics never reach a production stream. Synthetic labels; mocks only.
import assert from "node:assert/strict";
import test from "node:test";
import { smokeDiagnosticsEnabled } from "../lib/open-order/smoke-diagnostics";
import { answerDraft, askRoute, authority, eventPayloads, QUOTE, type AskInput } from "./answer-route-harness";

const SO = authority("SO 990", "s990");
const SR = authority("SR 990/1", "r990", "speakers_rulings");
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [SR 990/1]`]],
]);

const CASES: Array<[string, AskInput, "served" | "withheld"]> = [
  ["served", { draft: DRAFT, authorities: [SO, SR] }, "served"],
  ["served, incident route", { draft: DRAFT, authorities: [SO, SR], incident: true, adjudicatorSelects: ["SO 990", "SR 990/1"] }, "served"],
  ["withheld, claim check rejected", { draft: DRAFT, authorities: [SO, SR], reject: ["claim-1", "claim-2"] }, "withheld"],
  ["withheld, claim check unavailable", { draft: DRAFT, authorities: [SO, SR], validator: "throw" }, "withheld"],
  ["withheld, drafting failed", { draft: DRAFT, authorities: [SO, SR], drafter: "throw" }, "withheld"],
  ["withheld, adjudication outage", { draft: DRAFT, authorities: [SO, SR], incident: true, adjudicator: "throw", validator: "throw" }, "withheld"],
  ["withheld, no authority retrieved", { draft: DRAFT, authorities: [] }, "withheld"],
];

test("every done event carries an authorities list: never omitted, null or undefined", async () => {
  for (const [name, input, expected] of CASES) {
    const result = await askRoute(input);
    const served = result.done.abstained === false && result.done.answerState !== "not_answered";
    assert.equal(served ? "served" : "withheld", expected, `${name}: outcome`);
    const done = eventPayloads(result.text, "done") as Array<Record<string, unknown>>;
    assert.equal(done.length, 1, `${name}: one done event`);
    assert.equal(Object.prototype.hasOwnProperty.call(done[0], "authorities"), true, `${name}: authorities is present`);
    assert.notEqual(done[0].authorities, null, `${name}: authorities is not null`);
    assert.notEqual(done[0].authorities, undefined, `${name}: authorities is not undefined`);
    assert.equal(Array.isArray(done[0].authorities), true, `${name}: authorities is a list`);
    if (served) {
      const listed = eventPayloads(result.text, "authorities") as Array<{ authorities: unknown[] }>;
      assert.equal(listed.length, 1, `${name}: one authorities event`);
      assert.deepEqual(done[0].authorities, listed[0].authorities, `${name}: the done list matches the authorities event`);
      assert.ok((done[0].authorities as unknown[]).length > 0, `${name}: the served list has entries`);
    } else {
      assert.deepEqual(done[0].authorities, [], `${name}: the withheld list is empty`);
      assert.equal(typeof done[0].withheldAuthorityCount, "number", `${name}: with its count`);
      assert.equal(done[0].withheldAuthorityCount, result.serverAuthoritiesLength, `${name}: the count is the listed number`);
    }
  }
});

test("withheldAuthorityCount is present on a withheld answer and equals the number of entries the route listed", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO, SR], validator: "throw" });
  assert.equal(result.done.withheldAuthorityCount, 2);
  assert.equal(result.serverAuthoritiesLength, 2);
});

test("smoke diagnostics are off in production and absent from the stream", async () => {
  assert.equal(smokeDiagnosticsEnabled({ OPEN_ORDER_SMOKE: "1", NODE_ENV: "production" }), false);
  assert.equal(smokeDiagnosticsEnabled({ OPEN_ORDER_SMOKE: "1", VERCEL_ENV: "production" }), false);
  assert.equal(smokeDiagnosticsEnabled({}), false);
  const saved = { smoke: process.env.OPEN_ORDER_SMOKE, vercel: process.env.VERCEL_ENV };
  process.env.OPEN_ORDER_SMOKE = "1";
  process.env.VERCEL_ENV = "production";
  try {
    for (const input of [CASES[0][1], CASES[3][1]]) {
      const result = await askRoute(input);
      assert.equal("smoke" in result.done, false, "no smoke field in done");
      assert.equal("admissionDebug" in result.done, false, "no admission debug field in done");
      assert.equal(result.text.includes("\"smoke\""), false, "no smoke field in the stream");
    }
  } finally {
    if (saved.smoke === undefined) delete process.env.OPEN_ORDER_SMOKE; else process.env.OPEN_ORDER_SMOKE = saved.smoke;
    if (saved.vercel === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = saved.vercel;
  }
});
