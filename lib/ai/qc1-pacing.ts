/**
 * Pre-timer pacing gate for the spike drafter path: a minimum gap between call STARTS (default 13 s, configurable).
 * The gate runs before the per-attempt timer is armed, and the pacer clock leaves gate waits out of its time, so a
 * row budget measured on that clock never pays for pacing. Codes and counts only; nothing else is recorded.
 */
import type { TimerClock } from "./qc1-timeouts";

export const QC1_MIN_CALL_GAP_MS = 13_000;

export type CallPacer = {
  /** Budget clock: real time minus every gate wait (finished or in progress). Timers pass through unchanged. */
  clock: TimerClock;
  /** Wait until the gap since the previous call start has passed, then mark this call start. Returns the wait in ms. */
  gate: (signal?: AbortSignal) => Promise<number>;
  waitedMs: () => number;
  gapMs: number;
};

const systemClock: TimerClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createCallPacer(options: { minGapMs?: number; clock?: TimerClock } = {}): CallPacer {
  const base = options.clock ?? systemClock;
  const gapMs = options.minGapMs ?? QC1_MIN_CALL_GAP_MS;
  if (!Number.isFinite(gapMs) || gapMs < 0) throw new Error("pacing_gap_invalid");
  let lastStart: number | null = null;
  let waited = 0;
  let waitingSince: number | null = null;
  const clock: TimerClock = {
    now: () => base.now() - waited - (waitingSince === null ? 0 : base.now() - waitingSince),
    setTimeout: (fn, ms) => base.setTimeout(fn, ms),
    clearTimeout: (handle) => base.clearTimeout(handle),
  };
  async function gate(signal?: AbortSignal): Promise<number> {
    if (signal?.aborted) throw new DOMException("The caller aborted.", "AbortError");
    const at = base.now();
    const wait = lastStart === null ? 0 : Math.max(0, lastStart + gapMs - at);
    if (wait > 0) {
      waitingSince = at;
      try {
        await new Promise<void>((resolve, reject) => {
          const handle = base.setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, wait);
          function onAbort() { base.clearTimeout(handle); reject(new DOMException("The caller aborted.", "AbortError")); }
          signal?.addEventListener("abort", onAbort, { once: true });
        });
      } finally {
        waited += base.now() - at;
        waitingSince = null;
      }
    }
    lastStart = base.now();
    return wait;
  }
  return { clock, gate, waitedMs: () => waited, gapMs };
}
