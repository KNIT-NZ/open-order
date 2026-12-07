// Per-attempt usageMetadata token counts (numbers only) and finishReason (code only) in the trace and runner output.
// Fake clients and callers only; zero calls.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { draftRow } from "../lib/ai/qc1-drafter";
import { finishReasonCode, makeGeminiDraftCaller, readGeminiResponse, readUsage, type DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { setQc1TimeoutsForTests } from "../lib/ai/qc1-timeouts";
import { runOffline } from "../scripts/qc1-offline-runner";

// Synthetic inputs carry their own sha256 pins; the runner checks every given file against them.
const shaOf = (path?: string | null) => (path ? createHash("sha256").update(readFileSync(path)).digest("hex") : "");
const pinsOf = (paths: { unitsPath: string; edgesPath?: string | null; idsPath?: string | null }) => ({ units: shaOf(paths.unitsPath), edges: shaOf(paths.edgesPath), ids: shaOf(paths.idsPath) });

const SPAN = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";
const UNIT = { sectionId: "so-1", citationLabel: "SO 1", documentCorpus: "standing_orders", heading: "H", sectionContent: `(1) ${SPAN}.` };
const DRAFT = { bl: "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes.", items: [
  { k: "c", t: "If the Speaker suspends a sitting, the Speaker decides when it resumes.", u: "so-1", l: "(1)", s: SPAN, u2: "", l2: "", s2: "" }] };
const USAGE = { promptTokens: 812, candidatesTokens: 140, thoughtsTokens: 0, cachedTokens: null, totalTokens: 952 };
const META = { promptTokenCount: 812, candidatesTokenCount: 140, thoughtsTokenCount: 0, totalTokenCount: 952,
  promptTokensDetails: [{ modality: "TEXT", tokenCount: 812 }], trafficType: "ON_DEMAND" };

test("usage: numbers only from usageMetadata; details, strings and bad numbers are dropped", () => {
  assert.deepEqual(readUsage(META), USAGE);
  assert.deepEqual(readUsage({ promptTokenCount: "812", totalTokenCount: -1, candidatesTokenCount: 1.5 }),
    { promptTokens: null, candidatesTokens: null, thoughtsTokens: null, cachedTokens: null, totalTokens: null });
  assert.equal(readUsage(undefined), null);
  assert.deepEqual(readGeminiResponse({ text: "{}", candidates: [{ finishReason: "STOP" }], usageMetadata: META }), { text: "{}", finishReason: "STOP", usage: USAGE });
});

test("finishReason is kept as a code only", () => {
  assert.equal(finishReasonCode("STOP"), "STOP");
  assert.equal(finishReasonCode("MAX_TOKENS"), "MAX_TOKENS");
  assert.equal(finishReasonCode("stopped because of some text"), "UNRECOGNISED");
  assert.equal(finishReasonCode(7), "UNRECOGNISED");
  assert.equal(finishReasonCode(null), null);
});

test("the adapter passes usage through from a fake client", async () => {
  const caller = makeGeminiDraftCaller({ model: "gemini-3.5-flash-lite", client: async () => ({ models: { generateContent: async () => ({ text: "{}", candidates: [{ finishReason: "STOP" }], usageMetadata: META }) } }) });
  assert.deepEqual(await caller({ systemInstruction: "S", prompt: "P", signal: new AbortController().signal, task: "answer.generate" }), { text: "{}", finishReason: "STOP", usage: USAGE });
});

test("trace: every attempt carries its finishReason and usage; draft and repair are recorded separately", async () => {
  let calls = 0;
  const caller: DraftCaller = async () => {
    calls += 1;
    return calls === 1 ? { text: "x", finishReason: "MAX_TOKENS", usage: { ...USAGE, candidatesTokens: 8192 } } : { text: JSON.stringify(DRAFT), finishReason: "STOP", usage: USAGE };
  };
  const outcome = await draftRow({ question: "Who decides when a suspended sitting resumes?", pack: [UNIT], caller, budgetDeadlineAt: Date.now() + 600_000 });
  assert.equal(outcome.status, "served");
  assert.equal(outcome.trace.draft.code, "draft_finish_max_tokens");
  assert.deepEqual(outcome.trace.draft.attempts.map((attempt) => [attempt.outcome, attempt.finishReason, attempt.usage?.candidatesTokens]), [["ok", "MAX_TOKENS", 8192]]);
  assert.deepEqual(outcome.trace.repair.attempts.map((attempt) => [attempt.outcome, attempt.finishReason, attempt.usage]), [["ok", "STOP", USAGE]]);
});

test("a timed-out attempt records no finishReason and no usage (its reply is discarded)", async () => {
  setQc1TimeoutsForTests({ draft: 5 });
  try {
    const caller: DraftCaller = ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("a", "AbortError")), { once: true }));
    const outcome = await draftRow({ question: "Q?", pack: [UNIT], caller });
    assert.equal(outcome.trace.draft.code, "draft_timeout");
    assert.deepEqual(outcome.trace.draft.attempts.map((attempt) => [attempt.outcome, attempt.finishReason, attempt.usage]), [["timeout", null, null]]);
  } finally {
    setQc1TimeoutsForTests(null);
  }
});

test("runner output: per-attempt calls hold codes and numbers only, never text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qc1-usage-"));
  const paths = { unitsPath: join(dir, "u.json"), rowsPath: join(dir, "r.jsonl"), signalsPath: join(dir, "s.jsonl"), outPath: join(dir, "o.jsonl") };
  writeFileSync(paths.unitsPath, JSON.stringify({ units: [{ ...UNIT, path: [], revoked: false }, { sectionId: "so-9", citationLabel: "SO 9", documentCorpus: "standing_orders", heading: "Revoked", sectionContent: "(1) [Revoked]", path: [], revoked: true }] }));
  writeFileSync(paths.rowsPath, JSON.stringify({ id: "a", question: "Who decides when a suspended sitting resumes? QMARK91" }));
  writeFileSync(paths.signalsPath, JSON.stringify({ id: "a", sectionId: "so-1", lexicalFit: 1, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 }));
  await runOffline({ ...paths, pins: pinsOf(paths), minGapMs: 0, caller: async () => ({ text: JSON.stringify(DRAFT), finishReason: "STOP", usage: USAGE }) });
  const record = JSON.parse(readFileSync(paths.outPath, "utf8").trim());
  assert.deepEqual(record.calls, [{ task: "draft", outcome: "ok", timeoutSource: null, armedMs: record.calls[0].armedMs, durationMs: record.calls[0].durationMs, finishReason: "STOP", usage: USAGE }]);
  for (const call of record.calls) {
    for (const value of Object.values(call)) {
      if (value === null || typeof value === "number") continue;
      if (typeof value === "string") { assert.match(value, /^[A-Za-z_]+$/); continue; }
      for (const inner of Object.values(value as Record<string, unknown>)) assert.ok(inner === null || typeof inner === "number");
    }
  }
  assert.ok(!JSON.stringify(record.calls).includes("Speaker"));
  assert.ok(!readFileSync(paths.outPath, "utf8").includes("QMARK91"));
});
