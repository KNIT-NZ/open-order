// A rejected pre-repair draft never reaches a served payload, on any environment and with any flag value.
import assert from "node:assert/strict";
import test from "node:test";
import { firstDraftDebugEnabled } from "../lib/procedural-reasoning";
import { answerDraft, askRoute, eventPayloads, QUOTE } from "./answer-route-harness";

const FLAG = "OPEN_ORDER_DEBUG_FIRST_DRAFT";

async function withEnv<T>(values: Record<string, string>, run: () => Promise<T>): Promise<T> {
  const env = process.env as Record<string, string | undefined>;
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, env[key]]));
  Object.assign(env, values);
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(env, key);
      else env[key] = value;
    }
  }
}

test("the first-draft debug record is off for every flag and environment value", () => {
  for (const flag of [undefined, "", "0", "1", "true", "yes"]) {
    for (const nodeEnv of [undefined, "development", "test", "production"]) {
      for (const vercelEnv of [undefined, "development", "preview", "production"]) {
        assert.equal(firstDraftDebugEnabled({ OPEN_ORDER_DEBUG_FIRST_DRAFT: flag, NODE_ENV: nodeEnv, VERCEL_ENV: vercelEnv }), false);
      }
    }
  }
  assert.equal(firstDraftDebugEnabled(), false);
});

test("an accepted incident repair is served without the draft it replaced, with the flag set", async () => {
  const before = answerDraft([["What this means:", [`${QUOTE} [SO 1]`]]]);
  const repaired = answerDraft([["Bottom line:", [`${QUOTE} [SO 1]`]], ["What this means:", [`${QUOTE} [SO 1]`]]]);
  for (const nodeEnv of ["development", "test"]) {
    const result = await withEnv({ [FLAG]: "1", NODE_ENV: nodeEnv, VERCEL_ENV: "preview" }, () =>
      askRoute({ draft: before, incident: true, repair: repaired }));
    assert.equal(result.done.abstained, false, "the repaired answer is served");
    assert.equal("firstDraft" in result.done, false, "done carries no first-draft record");
    assert.equal(result.text.includes("firstDraft"), false, "no event carries a first-draft record");
    for (const payload of eventPayloads(result.text, "done") as Array<Record<string, unknown>>) {
      assert.equal("firstDraft" in payload, false);
    }
  }
});
