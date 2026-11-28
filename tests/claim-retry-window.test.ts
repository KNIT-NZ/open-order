import assert from "node:assert/strict";
import test from "node:test";
import { AiProviderError } from "../lib/ai/errors";
import { GEMINI_ANSWER_MAX_TOKENS, GEMINI_DRAFT_THINKING_LEVEL } from "../lib/ai/gemini";
import { runClaimValidationWithRetry } from "../lib/ai/provider-resilience";

test("a transient validation retry is measured from the call, not the request", async () => {
  const started = Date.parse("2026-11-28T23:00:00.000Z");
  let invokes = 0;
  const result = await runClaimValidationWithRetry({
    invoke: async () => {
      invokes += 1;
      if (invokes === 1) {
        throw new AiProviderError({
          message: "busy",
          kind: "unavailable",
          statusCode: 503,
          retryable: true,
          provider: "gemini",
        });
      }
      return "ok";
    },
    requestStartedAt: started - 40_000,
    now: () => started,
    sleep: async () => undefined,
  });
  assert.equal(result.value, "ok");
  assert.equal(invokes, 2);
  assert.equal(GEMINI_ANSWER_MAX_TOKENS, 2500);
  assert.equal(GEMINI_DRAFT_THINKING_LEVEL, "low");
});
