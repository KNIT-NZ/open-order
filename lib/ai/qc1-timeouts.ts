/**
 * Per-attempt timers for the drafter caller path (spike). Mirrors the Groq and Cloudflare pattern:
 * armed = min(task timer, budgetDeadlineAt - now - 1 s margin), a per-attempt AbortController combined with the
 * caller signal, caller abort classified before timer abort, clearTimeout in finally, one same-model retry after a
 * timer timeout only when the next armed window is at least 10 s, and a backoff wait that aborts on the caller
 * signal and never sleeps past the deadline. A timed-out attempt never returns partial text.
 * Codes and counts only: no prompt, span or answer text is recorded here.
 */
import { AiProviderError } from "./errors";

export type TimedTask = "query.plan" | "answer.generate" | "answer.validate" | "answer.repair";
export type TimeoutSource = "per_call" | "request_deadline" | "caller_abort" | "timeout_null";
export type TimedAttempt = {
  outcome: "ok" | "timeout" | "other";
  timeoutSource: TimeoutSource | null;
  armedMs: number;
  durationMs: number;
};
export type TimerClock = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

export const QC1_JSON_TIMEOUT_MS = 30_000;
export const QC1_DRAFT_TIMEOUT_MS = 75_000;
export const QC1_BUDGET_MARGIN_MS = 1_000;
export const QC1_MIN_RETRY_WINDOW_MS = 10_000;
export const QC1_BACKOFF_MS = 700;
const CLAMP_MIN_MS = 10_000;
const CLAMP_MAX_MS = 120_000;

let testOverride: Partial<Record<"json" | "draft", number>> | null = null;

/** Test hook, like setGroqRequestTimeoutForTests. Pass null to restore. */
export function setQc1TimeoutsForTests(value: Partial<Record<"json" | "draft", number>> | null): void {
  testOverride = value;
}

function clampedEnv(name: "GEMINI_JSON_TIMEOUT_MS" | "GEMINI_DRAFT_TIMEOUT_MS", fallback: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(CLAMP_MAX_MS, Math.max(CLAMP_MIN_MS, Math.floor(raw)));
}

export function isDraftTask(task: TimedTask): boolean {
  return task === "answer.generate" || task === "answer.repair";
}

/** The task timer: 75 s for draft and repair, 30 s for plan and validate; env overrides clamped to 10-120 s. */
export function taskTimeoutMs(task: TimedTask): number {
  if (isDraftTask(task)) return testOverride?.draft ?? clampedEnv("GEMINI_DRAFT_TIMEOUT_MS", QC1_DRAFT_TIMEOUT_MS);
  return testOverride?.json ?? clampedEnv("GEMINI_JSON_TIMEOUT_MS", QC1_JSON_TIMEOUT_MS);
}

/** min(task timer, budgetDeadlineAt - now - 1 s); the task timer alone when there is no deadline. */
export function armedTimeoutMs(task: TimedTask, now: number, budgetDeadlineAt?: number | null): number {
  const timer = taskTimeoutMs(task);
  if (budgetDeadlineAt === undefined || budgetDeadlineAt === null || !Number.isFinite(budgetDeadlineAt)) return timer;
  return Math.min(timer, budgetDeadlineAt - now - QC1_BUDGET_MARGIN_MS);
}

export function geminiTimeoutError(): AiProviderError {
  return new AiProviderError({
    message: "The AI provider did not answer in time.",
    kind: "unavailable",
    retryable: true,
    provider: "gemini",
    rawMessage: "gemini_timeout",
    cause: { code: "DEADLINE_EXCEEDED" },
  });
}

function abortError(): Error {
  return new DOMException("The answer deadline elapsed.", "AbortError");
}

const realClock: TimerClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function combine(caller: AbortSignal | undefined, timer: AbortSignal): AbortSignal {
  if (!caller) return timer;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([caller, timer]);
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (caller.aborted || timer.aborted) controller.abort();
  caller.addEventListener("abort", stop, { once: true });
  timer.addEventListener("abort", stop, { once: true });
  return controller.signal;
}

/** Backoff wait: aborts on the caller signal, never past budgetDeadlineAt - margin. */
export function abortableSleep(ms: number, clock: TimerClock, signal?: AbortSignal, budgetDeadlineAt?: number | null): Promise<void> {
  const cap = budgetDeadlineAt === undefined || budgetDeadlineAt === null ? ms : Math.min(ms, budgetDeadlineAt - clock.now() - QC1_BUDGET_MARGIN_MS);
  const wait = Math.max(0, cap);
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const handle = clock.setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, wait);
    function onAbort() { clock.clearTimeout(handle); reject(abortError()); }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export type TimedRunOptions<T> = {
  task: TimedTask;
  /** One provider attempt. It must honour the signal; its result is discarded if the timer fires first. */
  attempt: (signal: AbortSignal) => Promise<T>;
  callerSignal?: AbortSignal;
  budgetDeadlineAt?: number | null;
  clock?: TimerClock;
  /** 2 normally; 1 in tester mode (no retries). */
  maxAttempts?: number;
  attempts?: TimedAttempt[];
  /** Pacing gate awaited before each attempt, before its timer is armed. Rejects only on caller abort. */
  gate?: (signal?: AbortSignal) => Promise<unknown>;
};

/** Run attempts under per-attempt timers. Throws AbortError on caller abort, geminiTimeoutError on timer expiry. */
export async function runTimed<T>(options: TimedRunOptions<T>): Promise<T> {
  const clock = options.clock ?? realClock;
  const log = options.attempts ?? [];
  const testerMode = process.env.OPEN_ORDER_INFERENCE_MODE?.trim() === "zero-billed-test";
  const maxAttempts = testerMode ? 1 : Math.max(1, Math.min(2, options.maxAttempts ?? 2));
  for (let index = 0; index < maxAttempts; index += 1) {
    if (options.callerSignal?.aborted) {
      log.push({ outcome: "timeout", timeoutSource: "caller_abort", armedMs: 0, durationMs: 0 });
      throw abortError();
    }
    if (options.gate) {
      try {
        await options.gate(options.callerSignal);
      } catch {
        log.push({ outcome: "timeout", timeoutSource: "caller_abort", armedMs: 0, durationMs: 0 });
        throw abortError();
      }
    }
    const started = clock.now();
    const armed = armedTimeoutMs(options.task, started, options.budgetDeadlineAt);
    if (armed <= 0) {
      log.push({ outcome: "timeout", timeoutSource: "request_deadline", armedMs: armed, durationMs: 0 });
      throw geminiTimeoutError();
    }
    const timer = new AbortController();
    const signal = combine(options.callerSignal, timer.signal);
    let handle: unknown = null;
    const expiry = new Promise<never>((_, reject) => {
      handle = clock.setTimeout(() => { timer.abort(); reject(geminiTimeoutError()); }, armed);
      options.callerSignal?.addEventListener("abort", () => reject(abortError()), { once: true });
    });
    expiry.catch(() => undefined);
    try {
      const value = await Promise.race([options.attempt(signal), expiry]);
      log.push({ outcome: "ok", timeoutSource: null, armedMs: armed, durationMs: clock.now() - started });
      return value;
    } catch (error) {
      const durationMs = clock.now() - started;
      if (options.callerSignal?.aborted) {
        log.push({ outcome: "timeout", timeoutSource: "caller_abort", armedMs: armed, durationMs });
        throw abortError();
      }
      if (timer.signal.aborted) {
        log.push({ outcome: "timeout", timeoutSource: "per_call", armedMs: armed, durationMs });
        const nextArmed = armedTimeoutMs(options.task, clock.now() + QC1_BACKOFF_MS, options.budgetDeadlineAt);
        if (index + 1 < maxAttempts && nextArmed >= QC1_MIN_RETRY_WINDOW_MS) {
          await abortableSleep(QC1_BACKOFF_MS, clock, options.callerSignal, options.budgetDeadlineAt);
          continue;
        }
        throw geminiTimeoutError();
      }
      log.push({ outcome: "other", timeoutSource: null, armedMs: armed, durationMs });
      throw error;
    } finally {
      clock.clearTimeout(handle);
    }
  }
  throw geminiTimeoutError();
}
