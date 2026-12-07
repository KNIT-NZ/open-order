// Pre-timer pacing gate: a minimum gap between call starts, waited before the attempt timer and off the row budget.
// Fake clock and fake callers only; zero calls.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { draftRow } from "../lib/ai/qc1-drafter";
import { createCallPacer, QC1_MIN_CALL_GAP_MS } from "../lib/ai/qc1-pacing";
import { runTimed, type TimedAttempt, type TimerClock } from "../lib/ai/qc1-timeouts";
import { runOffline } from "../scripts/qc1-offline-runner";

// Synthetic inputs carry their own sha256 pins; the runner checks every given file against them.
const shaOf = (path?: string | null) => (path ? createHash("sha256").update(readFileSync(path)).digest("hex") : "");
const pinsOf = (paths: { unitsPath: string; edgesPath?: string | null; idsPath?: string | null }) => ({ units: shaOf(paths.unitsPath), edges: shaOf(paths.edgesPath), ids: shaOf(paths.idsPath) });

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function fakeClock(start = 0) {
  let now = start;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: TimerClock & { advance: (ms: number) => Promise<void> } = {
    now: () => now,
    setTimeout: (fn, ms) => { id += 1; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: (handle) => { timers.delete(handle as number); },
    async advance(ms: number) {
      const target = now + ms;
      for (;;) {
        await flush();
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        now = due[1].at;
        timers.delete(due[0]);
        due[1].fn();
      }
      now = target;
      await flush();
    },
  };
  return clock;
}
const stuck = (signal: AbortSignal) => new Promise<never>((_, reject) => {
  signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
});

test("default gap is 13 s between call starts; the first call never waits; the budget clock leaves the wait out", async () => {
  assert.equal(QC1_MIN_CALL_GAP_MS, 13_000);
  const clock = fakeClock();
  const pacer = createCallPacer({ clock });
  assert.equal(pacer.gapMs, 13_000);
  assert.equal(await pacer.gate(), 0);
  await clock.advance(1_000);
  let done = false;
  const second = pacer.gate().then((wait) => { done = true; return wait; });
  await clock.advance(11_999);
  assert.equal(done, false);
  assert.equal(pacer.clock.now(), 1_000, "time spent at the gate is not budget time, even mid-wait");
  await clock.advance(1);
  assert.equal(await second, 12_000);
  assert.equal(clock.now(), 13_000);
  assert.equal(pacer.clock.now(), 1_000);
  assert.equal(pacer.waitedMs(), 12_000);
});

test("the gap is configurable; an invalid gap fails closed", async () => {
  const clock = fakeClock();
  const pacer = createCallPacer({ clock, minGapMs: 2_000 });
  await pacer.gate();
  const next = pacer.gate();
  await clock.advance(2_000);
  assert.equal(await next, 2_000);
  assert.equal(await createCallPacer({ clock, minGapMs: 0 }).gate(), 0);
  assert.throws(() => createCallPacer({ minGapMs: -1 }), /pacing_gap_invalid/);
  assert.throws(() => createCallPacer({ minGapMs: Number.NaN }), /pacing_gap_invalid/);
});

test("the 75 s attempt timer is armed only after the gate: a paced stuck draft still gets the full 75 s", async () => {
  const clock = fakeClock();
  const pacer = createCallPacer({ clock });
  await pacer.gate();
  const log: TimedAttempt[] = [];
  const settled = runTimed({ task: "answer.generate", attempt: stuck, clock: pacer.clock, gate: pacer.gate, attempts: log, maxAttempts: 1 })
    .then(() => "ok", (error: { rawMessage?: string }) => error.rawMessage);
  await clock.advance(13_000 + 74_999);
  assert.equal(log.length, 0, "not timed out 74.999 s after the gate opened");
  await clock.advance(1);
  assert.equal(await settled, "gemini_timeout");
  assert.deepEqual(log, [{ outcome: "timeout", timeoutSource: "per_call", armedMs: 75_000, durationMs: 75_000 }]);
});

test("the row budget never pays for pacing: armed stays 75 s although the gate waited 13 s inside an 80 s row", async () => {
  const clock = fakeClock();
  const pacer = createCallPacer({ clock });
  await pacer.gate();
  const deadline = pacer.clock.now() + 80_000;
  let calls = 0;
  const row = draftRow({ question: "Q?", pack: [], clock: pacer.clock, gate: pacer.gate, budgetDeadlineAt: deadline,
    caller: async ({ signal }) => { calls += 1; return stuck(signal); } });
  await clock.advance(13_000 + 75_000);
  const outcome = await row;
  assert.equal(calls, 1);
  assert.equal(outcome.trace.draft.attempts[0].armedMs, 75_000, "without the pacer clock this would be 66 s");
  assert.equal(outcome.trace.repair.state, "repair_skipped_budget", "4 s of budget left after the 75 s attempt");
});

test("a caller abort while waiting at the gate makes no call and withholds as caller abort", async () => {
  const clock = fakeClock();
  const pacer = createCallPacer({ clock });
  await pacer.gate();
  const controller = new AbortController();
  let calls = 0;
  const row = draftRow({ question: "Q?", pack: [], clock: pacer.clock, gate: pacer.gate, signal: controller.signal,
    caller: async () => { calls += 1; return { text: "", finishReason: "STOP" }; } });
  await clock.advance(5_000);
  controller.abort();
  const outcome = await row;
  assert.equal(calls, 0);
  assert.equal(outcome.trace.draft.code, "draft_caller_abort");
});

test("runner: call starts across rows are at least 13 s apart and every attempt keeps its full timer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qc1-pacing-"));
  const span = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";
  const paths = { unitsPath: join(dir, "u.json"), rowsPath: join(dir, "r.jsonl"), signalsPath: join(dir, "s.jsonl"), outPath: join(dir, "o.jsonl") };
  writeFileSync(paths.unitsPath, JSON.stringify({ units: [{ sectionId: "so-1", citationLabel: "SO 1", documentCorpus: "standing_orders", heading: "H", sectionContent: `(1) ${span}.`, path: [], revoked: false }, { sectionId: "so-9", citationLabel: "SO 9", documentCorpus: "standing_orders", heading: "Revoked", sectionContent: "(1) [Revoked]", path: [], revoked: true }] }));
  writeFileSync(paths.rowsPath, ["a", "b", "c"].map((id) => JSON.stringify({ id, question: "Who decides when a suspended sitting resumes?" })).join("\n"));
  writeFileSync(paths.signalsPath, ["a", "b", "c"].map((id) => JSON.stringify({ id, sectionId: "so-1", lexicalFit: 1, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 })).join("\n"));
  const draft = { bl: "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes.", items: [
    { k: "c", t: "If the Speaker suspends a sitting, the Speaker decides when it resumes.", u: "so-1", l: "(1)", s: span, u2: "", l2: "", s2: "" }] };
  const clock = fakeClock(1_000_000);
  const starts: number[] = [];
  const run = runOffline({ ...paths, pins: pinsOf(paths), clock, caller: async () => { starts.push(clock.now()); return { text: JSON.stringify(draft), finishReason: "STOP" }; } });
  let finished = false;
  void run.then(() => { finished = true; }, () => { finished = true; });
  for (let step = 0; step < 100 && !finished; step += 1) await clock.advance(1_000);
  assert.deepEqual(await run, { rows: 3, served: 3, withheld: 0 });
  assert.deepEqual(starts.map((at) => at - starts[0]), [0, 13_000, 26_000]);
  const records = readFileSync(paths.outPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  for (const record of records) assert.equal(record.trace.draft.attempts[0].armedMs, 75_000);
});
