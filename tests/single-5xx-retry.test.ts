// Single provider retry. Mocked failures only: no model or network call.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { mock, describe, test } from "node:test";
import { AiProviderError } from "../lib/ai/errors";
import { deliverStreamChunk, runGeminiChain } from "../lib/ai/gemini";
import {
  AiOperationFailure,
  runClaimValidationWithRetry,
  STAGE_RETRY_DELAY_MAX_MS,
  STAGE_RETRY_DELAY_MIN_MS,
} from "../lib/ai/provider-resilience";
import { ANSWER_STREAM_DEADLINE_MS } from "../lib/open-order/answer-stream";

const START = 1_000_000;
const DEADLINE = START + ANSWER_STREAM_DEADLINE_MS;

function statusError(status: number): AiProviderError {
  return new AiProviderError({
    message: "synthetic",
    kind: status === 429 ? "rate_limited" : "unavailable",
    statusCode: status,
    retryable: status === 429 || status === 500 || status === 502 || status === 503 || status === 504,
    provider: "gemini",
  });
}

describe("single 5xx retry", { concurrency: 1 }, () => {
  test("a 503 then success makes 2 calls", async () => {
    await withProductionMode(async () => {
      let calls = 0;
      const result = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        sleep: async () => undefined,
        invoke: async () => {
          calls += 1;
          if (calls === 1) throw statusError(503);
          return "ok";
        },
      });
      assert.equal(calls, 2);
      assert.equal(result.value, "ok");
      assert.equal(result.attempts, 2);
    });
  });

  test("a 503 then 503 makes 2 calls and fails", async () => {
    await withProductionMode(async () => {
      let calls = 0;
      const error = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        sleep: async () => undefined,
        invoke: async () => {
          calls += 1;
          throw statusError(503);
        },
      }).catch((caught: unknown) => caught);
      assert.equal(calls, 2);
      assert.ok(error instanceof AiOperationFailure);
      assert.equal(error.diagnostic.httpStatus, 503);
      assert.equal(error.diagnostic.attempts, 2);
    });
  });

  test("a 429 makes 1 call", async () => {
    await withProductionMode(async () => {
      let calls = 0;
      const error = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        sleep: async () => undefined,
        invoke: async () => {
          calls += 1;
          throw statusError(429);
        },
      }).catch((caught: unknown) => caught);
      assert.equal(calls, 1);
      assert.ok(error instanceof AiOperationFailure);
      assert.equal(error.diagnostic.httpStatus, 429);
      assert.equal(error.diagnostic.retryable, true);
    });
  });

  test("a 500, 502 or 504 is retried once", async () => {
    await withProductionMode(async () => {
      for (const status of [500, 502, 504]) {
        let calls = 0;
        const result = await runClaimValidationWithRetry({
          requestStartedAt: START,
          deadlineAt: DEADLINE,
          now: () => START,
          sleep: async () => undefined,
          invoke: async () => {
            calls += 1;
            if (calls === 1) throw statusError(status);
            return "ok";
          },
        });
        assert.equal(calls, 2, String(status));
        assert.equal(result.attempts, 2, String(status));
      }
    });
  });

  test("a 501 is not retried", async () => {
    await withProductionMode(async () => {
      let calls = 0;
      const error = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        sleep: async () => undefined,
        invoke: async () => {
          calls += 1;
          throw statusError(501);
        },
      }).catch((caught: unknown) => caught);
      assert.equal(calls, 1);
      assert.ok(error instanceof AiOperationFailure);
      assert.equal(error.diagnostic.retryable, false);
    });
  });

  test("a 400, 403 or 404 makes 1 call", async () => {
    await withProductionMode(async () => {
      for (const status of [400, 403, 404]) {
        let calls = 0;
        const error = await runClaimValidationWithRetry({
          requestStartedAt: START,
          deadlineAt: DEADLINE,
          now: () => START,
          sleep: async () => undefined,
          invoke: async () => {
            calls += 1;
            throw statusError(status);
          },
        }).catch((caught: unknown) => caught);
        assert.equal(calls, 1, String(status));
        assert.ok(error instanceof AiOperationFailure, String(status));
        assert.equal(error.diagnostic.httpStatus, status, String(status));
        assert.equal(error.diagnostic.retryable, false, String(status));
      }
    });
  });

  test("a network failure makes 1 call", async () => {
    await withProductionMode(async () => {
      const failures: Array<[string, () => Error]> = [
        ["ECONNRESET", () => Object.assign(new Error("connection reset"), { code: "ECONNRESET" })],
        ["fetch failed", () => new TypeError("fetch failed")],
      ];
      for (const [label, failWith] of failures) {
        let calls = 0;
        const error = await runClaimValidationWithRetry({
          requestStartedAt: START,
          deadlineAt: DEADLINE,
          now: () => START,
          sleep: async () => undefined,
          invoke: async () => {
            calls += 1;
            throw failWith();
          },
        }).catch((caught: unknown) => caught);
        assert.equal(calls, 1, label);
        assert.ok(error instanceof AiOperationFailure, label);
      }
    });
  });

  test("malformed output and a validation rejection are not retried", async () => {
    await withProductionMode(async () => {
      let calls = 0;
      const malformed = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        sleep: async () => undefined,
        invoke: async () => {
          calls += 1;
          throw new AiProviderError({ message: "bad json", kind: "parse", retryable: false, provider: "gemini" });
        },
      }).catch((caught: unknown) => caught);
      assert.equal(calls, 1);
      assert.ok(malformed instanceof AiOperationFailure);
      const validation = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        sleep: async () => undefined,
        invoke: async () => {
          calls += 1;
          const error = new Error("schema");
          error.name = "ZodError";
          throw error;
        },
      }).catch((caught: unknown) => caught);
      assert.equal(calls, 2);
      assert.ok(validation instanceof AiOperationFailure);
      assert.equal(validation.diagnostic.kind, "validation_format");
    });
  });

  test("no retry happens after the first streamed chunk", async () => {
    await withProductionMode(async () => {
      let calls = 0;
      let sent = false;
      const seen: string[] = [];
      const error = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        sleep: async () => undefined,
        emitted: () => sent,
        invoke: async () => {
          calls += 1;
          deliverStreamChunk("partial answer", (text) => seen.push(text), () => { sent = true; });
          throw statusError(503);
        },
      }).catch((caught: unknown) => caught);
      assert.equal(calls, 1);
      assert.deepEqual(seen, ["partial answer"]);
      assert.ok(error instanceof AiOperationFailure);
      assert.equal(error.diagnostic.httpStatus, 503);

      let before = 0;
      const recovered = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        sleep: async () => undefined,
        emitted: () => false,
        invoke: async () => {
          before += 1;
          if (before === 1) throw statusError(503);
          return "served";
        },
      });
      assert.equal(before, 2);
      assert.equal(recovered.value, "served");
    });
  });

  test("an empty stream chunk does not count as text sent to the user", () => {
    let sent = false;
    deliverStreamChunk("", () => { throw new Error("empty chunk was delivered"); }, () => { sent = true; });
    assert.equal(sent, false);
  });

  test("timeouts are not retried", async () => {
    await withProductionMode(async () => {
      for (const failWith of [
        () => new DOMException("The answer deadline elapsed.", "AbortError"),
        () => Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }),
        () => Object.assign(new Error("deadline"), { code: "DEADLINE_EXCEEDED" }),
      ]) {
        let calls = 0;
        const error = await runClaimValidationWithRetry({
          requestStartedAt: START,
          deadlineAt: DEADLINE,
          now: () => START,
          sleep: async () => undefined,
          invoke: async () => {
            calls += 1;
            throw failWith();
          },
        }).catch((caught: unknown) => caught);
        assert.equal(calls, 1);
        assert.ok(error instanceof AiOperationFailure);
      }
    });
  });

  test("the backoff stays within 1.5 to 2.5 s", async () => {
    await withProductionMode(async () => {
      await assertBackoff(0, STAGE_RETRY_DELAY_MIN_MS);
      await assertBackoff(0.999999999, STAGE_RETRY_DELAY_MAX_MS);
      const live = new AbortController();
      await assertBackoff(0, STAGE_RETRY_DELAY_MIN_MS, live.signal);
    });
  });

  test("abort during backoff stops with no second attempt and no dangling timer", async () => {
    await withProductionMode(async () => {
      mock.timers.enable({ apis: ["setTimeout"] });
      let clears = 0;
      const originalClear = globalThis.clearTimeout;
      globalThis.clearTimeout = ((id: Parameters<typeof clearTimeout>[0]) => {
        clears += 1;
        return originalClear(id);
      }) as typeof clearTimeout;
      const controller = new AbortController();
      try {
        let calls = 0;
        const pending = runClaimValidationWithRetry({
          requestStartedAt: START,
          deadlineAt: DEADLINE,
          now: () => START,
          signal: controller.signal,
          invoke: async () => {
            calls += 1;
            if (calls === 1) throw statusError(503);
            return "ok";
          },
        }).then(
          () => { throw new Error("retry resolved after abort"); },
          (error: unknown) => error,
        );
        await flushMicrotasks();
        assert.equal(calls, 1);
        assert.equal(clears, 0);
        controller.abort();
        const error = await pending;
        assert.equal(calls, 1);
        assert.ok(error instanceof DOMException);
        assert.equal(error.name, "AbortError");
        assert.equal(clears, 1);
        mock.timers.tick(STAGE_RETRY_DELAY_MAX_MS);
        await flushMicrotasks();
        assert.equal(calls, 1);
      } finally {
        globalThis.clearTimeout = originalClear;
        mock.timers.reset();
      }
    });
  });

  test("backoff abort keeps a caller AbortError and the deadline AbortError otherwise", async () => {
    await withProductionMode(async () => {
      const disconnect = new DOMException("The client disconnected.", "AbortError");
      const during = await abortDuringBackoff(disconnect);
      assert.equal(during, disconnect);
      assert.equal(during.name, "AbortError");

      const already = new AbortController();
      already.abort(disconnect);
      let slept = 0;
      let calls = 0;
      const skipped = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        signal: already.signal,
        sleep: async () => { slept += 1; },
        invoke: async () => {
          calls += 1;
          throw statusError(503);
        },
      }).catch((caught: unknown) => caught);
      assert.equal(calls, 1);
      assert.equal(slept, 0);
      assert.equal(skipped, disconnect);

      const missing = await abortDuringBackoff(undefined, true);
      assert.ok(missing instanceof DOMException);
      assert.equal(missing.name, "AbortError");
      assert.equal(missing.message, "The answer deadline elapsed.");

      const plain = new Error("The client disconnected.");
      const shaped = await abortDuringBackoff(plain);
      assert.ok(shaped instanceof DOMException);
      assert.equal(shaped.name, "AbortError");
      assert.equal(shaped.message, "The answer deadline elapsed.");
    });
  });

  test("a completed retry removes its abort listener", async () => {
    await withProductionMode(async () => {
      mock.timers.enable({ apis: ["setTimeout"] });
      const random = mock.method(Math, "random", () => 0);
      const controller = new AbortController();
      try {
        let calls = 0;
        const pending = runClaimValidationWithRetry({
          requestStartedAt: START,
          deadlineAt: DEADLINE,
          now: () => START,
          signal: controller.signal,
          invoke: async () => {
            calls += 1;
            if (calls === 1) throw statusError(503);
            return "ok";
          },
        });
        await flushMicrotasks();
        assert.equal(calls, 1);
        assert.equal(getEventListeners(controller.signal, "abort").length, 1);
        mock.timers.tick(STAGE_RETRY_DELAY_MIN_MS);
        const result = await pending;
        assert.equal(calls, 2);
        assert.equal(result.value, "ok");
        assert.equal(getEventListeners(controller.signal, "abort").length, 0);
      } finally {
        random.mock.restore();
        mock.timers.reset();
      }
    });
  });

  test("an already aborted signal skips the retry and does not sleep", async () => {
    await withProductionMode(async () => {
      const controller = new AbortController();
      controller.abort();
      let calls = 0;
      let slept = 0;
      const error = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        signal: controller.signal,
        sleep: async () => { slept += 1; },
        invoke: async () => {
          calls += 1;
          throw statusError(503);
        },
      }).catch((caught: unknown) => caught);
      assert.equal(calls, 1);
      assert.equal(slept, 0);
      assert.ok(error instanceof DOMException);
      assert.equal(error.name, "AbortError");
    });
  });

  test("the stacked layers no longer multiply attempts", async () => {
    await withProductionMode(async () => {
      let providerCalls = 0;
      const failure = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        sleep: async () => undefined,
        invoke: () => runGeminiChain(async () => {
          providerCalls += 1;
          throw Object.assign(new Error("synthetic upstream failure"), { status: 503 });
        }, { sleep: async () => undefined }),
      }).catch((error: unknown) => error);
      assert.ok(failure instanceof AiOperationFailure);
      assert.equal(providerCalls, 2);

      let nested = 0;
      const nestedFailure = await runClaimValidationWithRetry({
        requestStartedAt: START,
        deadlineAt: DEADLINE,
        now: () => START,
        sleep: async () => undefined,
        invoke: () => runClaimValidationWithRetry({
          requestStartedAt: START,
          deadlineAt: DEADLINE,
          now: () => START,
          sleep: async () => undefined,
          retryOwned: true,
          invoke: async () => {
            nested += 1;
            throw statusError(503);
          },
        }).then((result) => result.value),
      }).catch((error: unknown) => error);
      assert.ok(nestedFailure instanceof AiOperationFailure);
      assert.equal(nested, 2);
    });
  });
});

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

/** Fake timers: the retry must not run until the whole jitter delay has elapsed. */
async function assertBackoff(randomValue: number, delayMs: number, signal?: AbortSignal): Promise<void> {
  mock.timers.enable({ apis: ["setTimeout"] });
  const random = mock.method(Math, "random", () => randomValue);
  try {
    let calls = 0;
    let settled = false;
    const pending = runClaimValidationWithRetry({
      requestStartedAt: START,
      deadlineAt: DEADLINE,
      now: () => START,
      signal,
      invoke: async () => {
        calls += 1;
        if (calls === 1) throw statusError(503);
        return "ok";
      },
    }).then((result) => {
      settled = true;
      return result;
    });
    await flushMicrotasks();
    assert.equal(calls, 1);
    assert.equal(settled, false);
    mock.timers.tick(delayMs - 1);
    await flushMicrotasks();
    assert.equal(calls, 1, `retried before ${delayMs} ms`);
    assert.equal(settled, false);
    mock.timers.tick(1);
    const result = await pending;
    assert.equal(calls, 2);
    assert.equal(settled, true);
    assert.equal(result.value, "ok");
  } finally {
    random.mock.restore();
    mock.timers.reset();
  }
}

/** A signal whose reason stays at the value passed here, including undefined. */
function openSignal(reason: unknown): { signal: AbortSignal; abort: () => void } {
  const target = new EventTarget();
  let aborted = false;
  let current: unknown;
  const signal = {
    get aborted() { return aborted; },
    get reason() { return current; },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  } as unknown as AbortSignal;
  return {
    signal,
    abort() {
      if (aborted) return;
      current = reason;
      aborted = true;
      target.dispatchEvent(new Event("abort"));
    },
  };
}

/** First attempt fails, then the signal aborts during the backoff. No second attempt. */
async function abortDuringBackoff(reason: unknown, blank = false): Promise<DOMException> {
  mock.timers.enable({ apis: ["setTimeout"] });
  const opened = blank ? openSignal(undefined) : null;
  const controller = opened ? null : new AbortController();
  const signal = opened ? opened.signal : controller!.signal;
  try {
    let calls = 0;
    const pending = runClaimValidationWithRetry({
      requestStartedAt: START,
      deadlineAt: DEADLINE,
      now: () => START,
      signal,
      invoke: async () => {
        calls += 1;
        if (calls === 1) throw statusError(503);
        return "ok";
      },
    }).then(
      () => { throw new Error("retry resolved after abort"); },
      (error: unknown) => error,
    );
    await flushMicrotasks();
    assert.equal(calls, 1);
    if (opened) opened.abort();
    else controller!.abort(reason);
    const error = await pending;
    assert.equal(calls, 1);
    mock.timers.tick(STAGE_RETRY_DELAY_MAX_MS);
    await flushMicrotasks();
    assert.equal(calls, 1);
    assert.ok(error instanceof DOMException);
    return error;
  } finally {
    mock.timers.reset();
  }
}

async function withProductionMode<T>(run: () => Promise<T>): Promise<T> {
  const previous = process.env.OPEN_ORDER_INFERENCE_MODE;
  delete process.env.OPEN_ORDER_INFERENCE_MODE;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.OPEN_ORDER_INFERENCE_MODE;
    else process.env.OPEN_ORDER_INFERENCE_MODE = previous;
  }
}
