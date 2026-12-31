import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decisionPipelineEnabled } from "../lib/v13/switch";
import { CHOICE_MODE, ROUTE_LAST_RESORT, buildPipelineConfig, pipelineConfig } from "../lib/v13/config";
import { emptyResult, engineCandidates, runPipeline, type PipelineDeps } from "../lib/v13/pipeline";
import { DECISION_URL, createDecisionClient, readDecisionReply } from "../lib/v13/backends/gemini/client";
import { estimateDecisionTokens, spacedJson } from "../lib/v13/decision";
import { selectedBackend } from "../lib/v13/backend";
import { corpusFromRows } from "../lib/v13/corpus";
import { DESCRIPTIONS_PIN, loadDescriptions, readDescriptionsFile, verifyDescriptions } from "../lib/v13/descriptions";
import { pipelineDiagnostics } from "../lib/v13/diagnostics";
import { stagedStops } from "../lib/v13/adapter.mjs";
import { GEMINI_FREE_TIER_ALLOWLIST } from "../lib/ai/gemini";
import type { Decide, DecisionBackend, EngineRun } from "../lib/v13/types";
import { ANSWER, DRAFT, backendOf, calibration, QUESTION, list, row, stubDecide, stubDraft, stubFetch, units } from "./v13-fixtures";

afterEach(() => { delete process.env.OPEN_ORDER_DECISION_PIPELINE; });
const on = () => { process.env.OPEN_ORDER_DECISION_PIPELINE = "1"; };
const input = (n = 3) => { const u = units(n); return { question: QUESTION, candidates: list(n), unit: (l: string) => u.get(l) }; };
const run = ({ decide, ...d }: Partial<PipelineDeps> & { decide?: Decide } = {}, n = 3) => runPipeline(input(n), { backend: backendOf(decide ?? stubDecide().decide), draft: stubDraft().draft, ...d });
const err = (kind: string, statusCode?: number) => Object.assign(new Error(kind), { kind, statusCode });

test("the switch is on only for exactly 1", () => {
  assert.equal(decisionPipelineEnabled({}), false);
  for (const v of ["", "0", "true", " 1", "1 ", "on", "01"]) assert.equal(decisionPipelineEnabled({ OPEN_ORDER_DECISION_PIPELINE: v }), false);
  assert.equal(decisionPipelineEnabled({ OPEN_ORDER_DECISION_PIPELINE: "1" }), true);
});

test("defaults: staged choice, no last resort in the route, allow-list unchanged", () => {
  assert.equal(CHOICE_MODE, "staged");
  assert.equal(ROUTE_LAST_RESORT, "off");
  assert.deepEqual([...GEMINI_FREE_TIER_ALLOWLIST], ["gemini-3.5-flash-lite"]);
  assert.equal(pipelineConfig(calibration()).decision.choice.relation_top_k, 3);
});

test("serves a checked answer with its citation", async () => {
  const d = stubDecide(), g = stubDraft();
  const o = await run({ decide: d.decide, draft: g.draft });
  assert.equal(o.failure, null);
  assert.equal(o.result.answer, ANSWER + " [SO 1]");
  assert.equal(o.result.style, "plain");
  assert.deepEqual(d.seen.map((s) => s.tag), ["choice", "relation", "claims", "responds"]);
  assert.equal(g.seen[0].task, "answer.generate");
  assert.equal(g.seen[0].temperature, 0);
  assert.equal(o.usage.decisionTokens, 400);
});

test("staged choice stops early, or scores the rest", async () => {
  let d = stubDecide();
  let o = await run({ decide: d.decide }, 20);
  assert.equal(d.seen[0].labels.length, 8);
  assert.equal(o.choice?.stoppedEarly, true);
  d = stubDecide({ scores: { "SO 1": 0.98, "SO 2": 0.95, "SO 15": 0.99 } });
  o = await run({ decide: d.decide }, 20);
  assert.deepEqual(d.seen.slice(0, 2).map((s) => s.labels.length), [8, 12]);
  assert.equal(o.result.chosen, "SO 15");
  d = stubDecide();
  await run({ decide: d.decide, choiceMode: "full" }, 20);
  assert.equal(d.seen[0].labels.length, 20);
  const p = pipelineConfig(calibration()).staged;
  assert.equal(stagedStops([0.97, 0.87], p), true);
  assert.equal(stagedStops([0.969, 0.1], p), false);
  assert.equal(stagedStops([0.99, 0.9], p), false);
});

test("staged ties go to the earlier rank", async () => {
  for (const q of ["one question here", "another question here", "a third question"]) {
    const o = await runPipeline({ ...input(20), question: q }, { backend: backendOf(stubDecide({ scores: { "SO 5": 0.8, "SO 12": 0.8 } }).decide), draft: stubDraft().draft });
    assert.equal(o.result.chosen, "SO 5");
  }
});

test("a failed decision at any step withholds", async () => {
  for (const tag of ["choice", "relation", "claims", "responds"]) {
    for (const kind of ["rate_limited", "unavailable", "timeout", "malformed"]) {
      const o = await run({ decide: stubDecide({ fail: (t) => (t === tag ? kind : null) }).decide });
      assert.equal(o.result.served, false); assert.equal(o.result.answer, "");
      assert.equal(o.failure?.kind, kind === "malformed" ? "data_invalid" : kind);
    }
  }
  const o = await run({ decide: stubDecide({ scores: { "SO 1": 0.8 }, fail: (_t, n) => (n === 2 ? "unavailable" : null) }).decide }, 20);
  assert.equal(o.failure?.stage, "choice");
  const bad = await run({ decide: async (_i, qs) => ({ ok: true, answers: Object.fromEntries(Object.keys(qs).map((k) => [k, { noul: 7 }])) }) });
  assert.equal(bad.result.served, false); assert.equal(bad.failure?.kind, "data_invalid");
});

test("draft failures and refusals withhold", async () => {
  assert.equal((await run({ draft: stubDraft(err("rate_limited", 429)).draft })).failure?.kind, "rate_limited");
  const m = await run({ draft: stubDraft(err("parse")).draft });
  assert.equal(m.result.reason, "bad_malformed"); assert.equal(m.failure, null);
  assert.equal((await run({ decide: stubDecide({ scores: {} }).decide })).result.reason, "none_chosen");
  assert.equal((await run({ decide: stubDecide({ responds: 0.1 }).decide })).result.reason, "not_responsive");
  const g = stubDraft(DRAFT, { sentences: [] });
  const r = await run({ decide: stubDecide({ claim: () => 0.4 }).decide, draft: g.draft });
  assert.equal(r.result.served, false); assert.equal(g.seen.length, 2);
});

test("bounds on calls, tokens and time", async () => {
  assert.equal((await run({ limits: { maxDecisions: 2 } })).failure?.kind, "budget");
  assert.equal((await run({ limits: { maxDecisionTokens: 50 } })).failure?.kind, "budget");
  assert.equal((await run({ limits: { maxDraftChars: 10 } })).failure?.kind, "budget");
  assert.equal((await run({ decide: () => new Promise(() => {}), limits: { decisionTimeoutMs: 10 } })).failure?.kind, "timeout");
  assert.equal((await run({ draft: () => new Promise(() => {}), limits: { draftTimeoutMs: 10 } })).failure?.kind, "timeout");
  const c = new AbortController(); c.abort();
  assert.equal((await run({ signal: c.signal })).failure?.kind, "timeout");
  const greedy: EngineRun = async (_i, io) => {
    for (let i = 0; i < 5; i++) { try { await io.draft({ task: "answer.generate", systemInstruction: "s", prompt: "p" }); } catch { /* swallowed */ } }
    return { ...emptyResult("done", "served"), served: true, chosen: "SO 1", answer: "x [SO 1]" };
  };
  const g = stubDraft();
  const o = await run({ engine: greedy, draft: g.draft });
  assert.equal(g.seen.length, 3); assert.equal(o.result.served, false); assert.equal(o.failure?.kind, "budget");
});

test("invalid input withholds without a call", async () => {
  const d = stubDecide();
  const go = (i: object) => runPipeline({ ...input(), ...i }, { backend: backendOf(d.decide), draft: stubDraft().draft });
  assert.equal((await go({ question: " " })).failure?.kind, "invalid_question");
  assert.equal((await go({ question: "a".repeat(5000) })).failure?.kind, "invalid_question");
  assert.equal((await go({ candidates: [{ label: "SO 99", text: "x" }] })).failure?.kind, "data_invalid");
  assert.equal((await go({ candidates: [{ label: "SO 1", text: "x".repeat(1351) }] })).failure?.kind, "data_invalid");
  assert.equal((await go({ candidates: [] })).result.reason, "no_candidates");
  assert.equal(d.seen.length, 0);
  assert.equal(engineCandidates([{ label: "SO 1", text: "not in the unit" }], input().unit)?.[0].excerpt, undefined);
});

test("runner stops pass through; unsupported modes are refused", async () => {
  await assert.rejects(run({ decide: async () => { throw Object.assign(new Error("h"), { halt: "cap" }); } }), /h/);
  await assert.rejects(run({ draft: stubDraft(Object.assign(new Error("h2"), { halt: "cap" })).draft }), /h2/);
  const narrow = buildPipelineConfig(calibration(), { engine: { name: "t", redraftModes: ["current"], lastResort: ["off"], worstCase: { drafts: 2, decisions: 9 } } });
  assert.equal((await run({ config: narrow, lastResort: "shadow" })).failure?.kind, "not_configured");
});

test("a revised engine gets its policy, and a close answer needs last resort on", async () => {
  const config = buildPipelineConfig(calibration(), { engine: { name: "t", redraftModes: ["current", "v13"], lastResort: ["off", "shadow", "on"], worstCase: { drafts: 3, decisions: 12 } } });
  let seen: unknown;
  const engine: EngineRun = async (_i, io) => {
    seen = io.policy;
    await io.draft({ task: "answer.generate", systemInstruction: "s", prompt: "p" });
    await io.decide!("{}", { a: { type: "noul", instructions: "i" } }, "extra");
    return { ...emptyResult("done", "served"), served: true, state: "served", chosen: "SO 1", answer: "x [SO 1]", style: "close", lastResort: { tried: true, passed: true, reason: "r", answer: "x", calls: 1 } };
  };
  const o = await run({ config, engine, redraftMode: "v13", lastResort: "on" });
  assert.equal(o.result.style, "close");
  assert.equal((seen as { redraftMode: string }).redraftMode, "v13");
  assert.equal((await run({ config, engine, lastResort: "shadow" })).result.served, false);
  const failing = await run({ config, engine, lastResort: "on", decide: stubDecide({ fail: () => "unavailable" }).decide });
  assert.equal(failing.result.served, false); assert.equal(failing.result.lastResort, undefined);
});

test("decision client: gated, wire format, errors", async () => {
  assert.throws(() => createDecisionClient({ apiKey: "k" }), /disabled/);
  on();
  assert.throws(() => createDecisionClient({ apiKey: "" }), /not_configured/);
  const qs = { responds: { type: "noul", instructions: "Does it?" } };
  const f = stubFetch();
  const r = await createDecisionClient({ apiKey: "k", fetchImpl: f.fetch })("{}", qs, "responds");
  assert.equal(r.ok, true); assert.equal(r.tokens, 120);
  assert.equal(f.seen[0].url, DECISION_URL);
  assert.equal(f.seen[0].headers.get("x-goog-api-key"), "k");
  assert.deepEqual(Object.keys(f.seen[0].body), ["model", "input", "questions"]);
  assert.equal(f.seen[0].body.model, "gemini-decision-2");
  assert.equal(spacedJson({ a: [1, "é"], b: {} }), '{"a": [1, "é"], "b": {}}');
  assert.equal(estimateDecisionTokens({ input: "{}", questions: qs }), 111);
  const s503 = stubFetch({ status: () => 503 });
  assert.equal((await createDecisionClient({ apiKey: "k", fetchImpl: s503.fetch, retryDelayMs: 1 })("{}", qs, "t")).requests, 2);
  const s429 = stubFetch({ status: () => 429 });
  assert.equal((await createDecisionClient({ apiKey: "k", fetchImpl: s429.fetch })("{}", qs, "t")).error, "rate_limited");
  assert.equal(s429.seen.length, 1);
  const denied = stubFetch();
  assert.equal((await createDecisionClient({ apiKey: "k", fetchImpl: denied.fetch, admit: async () => { throw new Error("no"); } })("{}", qs, "t")).error, "not_admitted");
  assert.equal(denied.seen.length, 0);
  const hang = ((_u: string, i: RequestInit) => new Promise((_, rej) => i.signal!.addEventListener("abort", () => rej(new Error("a"))))) as unknown as typeof fetch;
  assert.equal((await createDecisionClient({ apiKey: "k", fetchImpl: hang, timeoutMs: 10 })("{}", qs, "t")).error, "timeout");
  assert.equal(readDecisionReply(200, "nope", qs).error, "malformed");
  assert.equal(readDecisionReply(200, '{"answers":{}}', qs).error, "missing_answers");
  assert.equal(readDecisionReply(403, "", qs).error, "refused");
  const later = createDecisionClient({ apiKey: "k", fetchImpl: denied.fetch });
  delete process.env.OPEN_ORDER_DECISION_PIPELINE;
  assert.equal((await later("{}", qs, "t")).error, "disabled");
  assert.equal(denied.seen.length, 0);
});

test("corpus rows and pinned descriptions", () => {
  const c = corpusFromRows([row("SO 2", "b", 2), row("1/1", "c", 9, "speakers_rulings"), row("SO 1", "a", 1), row("SO 3", " ", 3)]);
  assert.deepEqual(c.units.map((u) => u.label), ["1/1", "SO 1", "SO 2"]);
  assert.equal(c.units[0].sectionType, "standing_order");
  assert.throws(() => corpusFromRows([]));
  assert.throws(() => corpusFromRows([row("SO 1", "a"), row("SO 1", "b", 1)]));
  const bytes = Buffer.from(JSON.stringify({ "SO 1": { d: "Lamps.", q: ["Who lights them?"] } }));
  const pin = { sha256: createHash("sha256").update(bytes).digest("hex"), count: 1 };
  assert.equal(verifyDescriptions(bytes, pin)["SO 1"].d, "Lamps.");
  assert.throws(() => verifyDescriptions(Buffer.from("{}"), pin), /pin_mismatch/);
  assert.throws(() => readDescriptionsFile("https://example.test/d.json", pin), /not_local/);
  const dir = mkdtempSync(join(tmpdir(), "v13-"));
  try { writeFileSync(join(dir, "d.json"), bytes); assert.ok(readDescriptionsFile(join(dir, "d.json"), pin)["SO 1"]); } finally { rmSync(dir, { recursive: true }); }
  assert.equal(Object.keys(loadDescriptions({})).length, DESCRIPTIONS_PIN.count);
});

test("diagnostics hold counts and fixed codes; the pipeline logs nothing", async () => {
  const o = await run();
  const d = pipelineDiagnostics({ ...o, result: { ...o.result, reason: QUESTION, stage: ANSWER } });
  assert.equal(d.code, "other"); assert.equal(d.stage, "other");
  assert.ok(!JSON.stringify(pipelineDiagnostics(o)).includes("SO 1"));
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  for (const f of walk("lib/v13")) if (/\.(ts|mjs|js)$/.test(f)) assert.doesNotMatch(readFileSync(f, "utf8"), /\bconsole\s*\.|writeFile|appendFile/, f);
});

test("another backend brings its own thresholds and staged policy", async () => {
  type Cal = { choice: { choose_if_governs_at_least: number }; claim: { accept_below: number; reject_from: number }; responds: { accept_if_at_least: number } };
  const make = (decide: Decide, change: (c: Cal) => void = () => {}): DecisionBackend => {
    const decision = structuredClone(calibration().decision) as Cal;
    decision.choice.choose_if_governs_at_least = 0.4;
    change(decision);
    return { model: "stub-model", decide, calibration: { decision, staged: { first_n: 4, stop_score: 0.6, min_margin: 0.2, max_n: 40, final_threshold: 0.4 } } };
  };
  const scores = { "SO 1": 0.65, "SO 2": 0.3 };
  assert.equal((await run({ decide: stubDecide({ scores }).decide }, 20)).result.reason, "none_chosen");

  const d = stubDecide({ scores, claim: () => 0.3 });
  const o = await run({ backend: make(d.decide, (c) => { c.claim.accept_below = 0.5; }) }, 20);
  assert.equal(o.result.answer, ANSWER + " [SO 1]");
  assert.equal(d.seen[0].labels.length, 4);
  assert.equal(o.choice?.stoppedEarly, true);

  const strict = await run({ backend: make(stubDecide({ scores }).decide, (c) => { c.responds.accept_if_at_least = 0.99; }) }, 20);
  assert.equal(strict.result.reason, "not_responsive");
  assert.equal((await run({ backend: { ...make(d.decide), estimateTokens: () => 1e9 } })).failure?.kind, "budget");
  assert.equal((await run({ backend: make(d.decide, (c) => { c.choice.choose_if_governs_at_least = 0.5; }) })).failure?.kind, "data_invalid");

  // Only the backend's own folder and the one place that selects it name the model.
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  for (const f of walk("lib/v13")) {
    if (f.startsWith(join("lib", "v13", "backends")) || f === join("lib", "v13", "backend.ts")) continue;
    const text = readFileSync(f, "utf8");
    assert.ok(!text.includes(selectedBackend().model) && !text.includes(DECISION_URL) && !text.includes("backends/"), f);
  }
});
