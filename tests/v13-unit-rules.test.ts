import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { FALLBACK_NOTICE, splitLeadNotices } from "../lib/open-order/status-line";
import { renderAiAnswerHtml } from "../lib/open-order/format";
import { segmentAnswerCitations } from "../lib/open-order/answer-citations";
import type { AiGenerateJsonRequest } from "../lib/ai/types";
import committed from "../data/v13/unit-rules.json";
import { buildIndex, findCandidates } from "../lib/v13/candidates";
import { buildPipelineConfig, pipelineConfig, ROUTE_LIMITS } from "../lib/v13/config";
import { DECISION_ADMISSION } from "../lib/v13/admission";
import { estimateDecisionTokens } from "../lib/v13/decision";
import { retryableDraft, retryableHttp } from "../lib/v13/retry";
import { corpusFromRows, type CorpusRow } from "../lib/v13/corpus";
import { CORPUS_PIN, loadDescriptions } from "../lib/v13/descriptions";
import { runPipeline, type PipelineDeps } from "../lib/v13/pipeline";
import { allPassages, passageIn, passageOf, quotePlan, quotedAnswer, readPick, type QuotePlan } from "../lib/v13/quote-only";
import { answerChecks, citationAttached, quoteCheckWithhold, routeBackstop } from "../lib/v13/serve-checks";
import { prepareCorpus, serveRefusal, startupCheck, type DecisionPipelineDeps } from "../lib/v13/service";
import type { CorpusUnit, EngineResult, EngineRun, LastResortMode, PipelineOutcome, RedraftMode } from "../lib/v13/types";
import { REPLAY_WITHOUT_RULES, checkUnitRulesCover, parseUnitRules, unitRules } from "../lib/v13/unit-rules";
import { prepareBeforeNextBuild } from "../scripts/prepare-bundled-corpus-before-build";
import { EF_OK, eventPayloads } from "./answer-route-harness";
import { ANSWER, DRAFT, LAMPS, QUESTION, backendOf, calibration, row, stubDecide, stubDraft, stubFetch, tagOf, toy, toyServe, type Stub } from "./v13-fixtures";

const ENV = ["OPEN_ORDER_DECISION_PIPELINE", "GEMINI_API_KEY", "OPEN_ORDER_BUNDLED_CORPUS", "OPEN_ORDER_INFERENCE_MODE", "GEMINI_MODEL"];
beforeEach(() => { Object.assign(process.env, { OPEN_ORDER_DECISION_PIPELINE: "1", GEMINI_API_KEY: "stub-key", OPEN_ORDER_INFERENCE_MODE: "zero-billed-test", OPEN_ORDER_BUNDLED_CORPUS: "1", GEMINI_MODEL: "gemini-3.5-flash-lite" }); });
afterEach(() => { for (const k of ENV) delete process.env[k]; });

const OUT = "13/2";
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const filler = " and the ferry clerk records each crossing in the ledger kept at the north pier beside the old customs house".repeat(4);
const GAP = " \u2026 ";
const LEAD = "(1) In these harbour rules, if not inconsistent with the context,\u2014";
const DEFS = [
  "anchor includes\u2014\n\n(a) a bower anchor:\n\n(b) a kedge anchor",
  "beacon means a light on the north pier" + filler,
  "cable, for the purposes of the harbour bylaws, means a rope that\u2014\n\n(a) holds a ferry, and\n\n(b) is made of hemp",
  "dock has the meaning set out in the harbour bylaws" + filler,
  "estuary\u2014\n\n(a) means the mouth of the river, and\n\n(b) includes the mud flats" + filler,
  ...Array.from({ length: 31 }, (_, i) => "ferry" + "abcdefghijklmnopqrstuvwxyz"[i % 26] + (i < 26 ? "a" : "b") + " means a boat of class " + (i + 1) + (i === 30 ? "." : "")),
];
const LATER = ["(2) References to the warden include the deputy warden.", "(3) The warden may light the harbour lamps at dusk."];
const LONG = [LEAD, ...DEFS, ...LATER].join("\n\n");
const CLEAD = "The harbour committees and their subjects are\u2014";
const COMS = ["Beacon Committee: lights" + filler, "Cable and Dock Committee: ropes" + filler, "Ferry Committee: crossings" + filler, "Tide Committee: tides."];
const COMMITTEES = CLEAD + "\n\n" + COMS[0] + "\n\n" + COMS[1] + "\n" + COMS[2] + "\n\n" + COMS[3];

const world = (...more: CorpusRow[]) => corpusFromRows([row("SO 1", LAMPS, 0), ...more]);
const mixed = () => world(row("SO 109", LAMPS, 1), row("SO 3", LONG, 2), row("SO 189", COMMITTEES, 3), row(OUT, LAMPS, 4, "speakers_rulings"));
type Cut = Extract<QuotePlan, { entries: unknown }>;
const cut = (label: string, text: string) => { const p = quotePlan({ label, text }); assert.ok(p && "entries" in p); return p as Cut; };

async function run(label: string, o: { stub?: Stub; replies?: unknown[]; deps?: Partial<PipelineDeps>; c?: ReturnType<typeof world> } = {}) {
  const c = o.c ?? mixed();
  const units = new Map(c.units.map((u) => [u.label, u]));
  const d = stubDecide({ scores: { [label]: 0.99 }, ...o.stub });
  const w = stubDraft(...(o.replies ?? []));
  const out = await runPipeline({ question: QUESTION, candidates: c.units.map((u) => ({ label: u.label, text: "" })), unit: (l) => units.get(l) }, { backend: backendOf(d.decide), draft: w.draft, ...o.deps });
  return { ...out, r: out.result, calls: d.seen, drafts: w.seen };
}

const ranker = { buildIndex: (u: CorpusUnit[]) => u, findCandidates: (u: CorpusUnit[]) => u.map((x) => ({ label: x.label, text: "" })) };
async function ask(label: string, o: { c?: ReturnType<typeof world>; reply?: unknown; deps?: DecisionPipelineDeps } = {}) {
  const f = stubFetch({ scores: { [label]: 0.99 } });
  const drafts: AiGenerateJsonRequest[] = [];
  const seen: PipelineOutcome[] = [];
  const res = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: QUESTION }) }), {
    generateJson: async <T,>(r: AiGenerateJsonRequest) => { drafts.push(r); r.onProviderAttemptStart?.("gemini-3.5-flash-lite"); r.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" }); return (o.reply ?? DRAFT) as T; },
    loadEditionFacts: async () => EF_OK,
    decisionPipeline: { fetch: f.fetch, loadCorpus: async () => o.c ?? mixed(), loadDescriptions: () => ({}), ranker, retryDelayMs: 1, admit: async () => {}, observe: (x) => seen.push(x), ...o.deps },
  });
  const text = await res.text();
  const done = eventPayloads(text, "done")[0] as Record<string, unknown> & { authorities: Array<Record<string, unknown>> };
  assert.ok(done, text);
  return { done, text, drafts, seen, tags: f.seen.map((x) => tagOf(x.body.input, x.body.questions)) };
}

const pack = (JSON.parse(readFileSync("tests/fixtures/so-pack.json", "utf8")) as { sections: Array<{ citation_label: string; heading: string; content: string }> }).sections;
const real = (label: string) => { const s = pack.find((x) => x.citation_label === label); assert.ok(s, label); return { label, heading: s.heading, text: s.content }; };

// ---------------------------------------------------------------- the lists

test("the committed lists hold labels and the corpus pin only", () => {
  assert.deepEqual(Object.keys(committed).sort(), ["corpusSha256", "entryCounts", "excluded", "quoteOnly"]);
  assert.equal(committed.corpusSha256, CORPUS_PIN);
  const r = unitRules();
  assert.equal(r.excluded.size, 21);
  assert.deepEqual([...r.entryCounts], [["SO 3", 38]]);
  assert.deepEqual([...r.quoteOnly].sort(), ["Appendix C cl 16", "Appendix C cl 5", "SO 109", "SO 189", "SO 266", "SO 3", "SO 370"]);
  const described = loadDescriptions({});
  for (const l of r.quoteOnly) { real(l); assert.ok(Object.hasOwn(described, l), l); }
  // Rulings are not committed; the descriptions pinned to the same corpus name each one.
  for (const l of r.excluded) { assert.match(l, /^\d+\/\d+$/); assert.ok(Object.hasOwn(described, l), l); }
});

test("lists for another corpus, malformed lists and unknown units are invalid", () => {
  assert.throws(() => parseUnitRules({ ...committed, corpusSha256: "0".repeat(64) }), /pin_mismatch/);
  assert.throws(() => parseUnitRules(committed, "0".repeat(64)), /pin_mismatch/);
  for (const bad of [null, [], { ...committed, excluded: [] }, { ...committed, excluded: ["1/1", "1/1"] }, { ...committed, excluded: [{ ruling: "1/1" }] }, { ...committed, reasons: {} }, { ...committed, quoteOnly: undefined }, { ...committed, entryCounts: undefined }, { ...committed, entryCounts: { "SO 4": 38 } }, { ...committed, entryCounts: { "SO 3": "38" } }, { ...committed, entryCounts: { "SO 3": 1 } }]) assert.throws(() => parseUnitRules(bad), /bad_shape/);
  assert.throws(() => parseUnitRules({ ...committed, quoteOnly: [OUT] }), /overlap/);
  const all = [...committed.excluded, ...committed.quoteOnly].map((label) => ({ label }));
  checkUnitRulesCover(unitRules(), all);
  assert.throws(() => checkUnitRulesCover(unitRules(), all.slice(1)), /unknown_unit/);
  assert.throws(() => checkUnitRulesCover(unitRules(), all.slice(0, -1)), /unknown_unit/);
});

// ---------------------------------------------------------------- excluded units

test("excluded units stay in the index and the fusion and leave the list", () => {
  const rows = [
    ...committed.excluded.map((l, i) => row(l, "The warden may light the harbour lamps. Warden light harbour lamps.", i, "speakers_rulings")),
    ...Array.from({ length: 60 }, (_, i) => row("SO " + (400 + i), i % 2 ? "The warden keeps the ferry ledger " + i + "." : "Harbour crossings are recorded " + i + ".", i)),
  ];
  const c = corpusFromRows(rows);
  const index = buildIndex(c.units, {});
  assert.equal(index.stats.units, 81); assert.equal(index.stats.live, 81);
  const before = findCandidates(index, QUESTION, REPLAY_WITHOUT_RULES).map((x) => x.label);
  const now = findCandidates(index, QUESTION).map((x) => x.label);
  assert.ok(before.some((l) => unitRules().excluded.has(l)));
  assert.equal(now.length, 40);
  assert.ok(now.every((l) => !unitRules().excluded.has(l)));
  const kept = before.filter((l) => !unitRules().excluded.has(l));
  assert.deepEqual(now.slice(0, kept.length), kept);
  const ready = prepareCorpus(c, {}, ranker);
  assert.ok(ready.units.has(OUT));
  assert.ok(ready.find(QUESTION).every((x) => !unitRules().excluded.has(x.label)));
  assert.ok(prepareCorpus(c, {}, ranker, REPLAY_WITHOUT_RULES).find(QUESTION).some((x) => x.label === OUT));
});

test("the pipeline neither offers nor serves an excluded unit", async () => {
  const o = await run(OUT);
  assert.ok(!o.candidates.includes(OUT));
  assert.ok(o.calls.every((c) => !c.labels.includes(OUT)));
  assert.equal(o.r.served, false);
  const only = await run(OUT, { c: corpusFromRows([row(OUT, LAMPS, 0, "speakers_rulings")]) });
  assert.equal(only.r.served, false); assert.equal(only.calls.length, 0);
  const forced: EngineRun = async (i, io) => { await toy(i, io).choose(); return toyServe(ANSWER + " [SR " + OUT + "]", { chosen: OUT }); };
  const f = await run("SO 1", { deps: { engine: forced } });
  assert.equal(f.r.served, false); assert.equal(f.r.answer, "");
  const old = await run(OUT, { deps: { unitRules: REPLAY_WITHOUT_RULES } });
  assert.equal(old.r.answer, ANSWER + " [SR " + OUT + "]");
  const odd = await run(OUT, { deps: { unitRules: "off" as typeof REPLAY_WITHOUT_RULES } });
  assert.ok(!odd.candidates.includes(OUT));
});

test("the route checks excluded units again", async () => {
  const c = mixed();
  const u = c.units.find((x) => x.label === OUT);
  assert.deepEqual(serveRefusal({ style: "plain", state: "served", chosen: OUT, answer: ANSWER + " [SR " + OUT + "]" }, c.rows.get(OUT), u), { code: "validation_rejected", fallback: "validation_rejected" });
  const r = await ask(OUT, { deps: { unitRules: REPLAY_WITHOUT_RULES } as DecisionPipelineDeps });
  assert.ok(!r.seen[0].candidates.includes(OUT));
  assert.equal(r.done.abstained, true);
});

// ---------------------------------------------------------------- quote only

test("a short quote-only unit is quoted whole without a draft, in every mode", async () => {
  for (const choiceMode of ["full", "staged"] as const) for (const redraftMode of ["current", "v13"] as RedraftMode[]) for (const lastResort of ["off", "shadow", "on"] as LastResortMode[]) {
    const o = await run("SO 109", { deps: { choiceMode, redraftMode, lastResort } });
    assert.equal(o.r.answer, "\u201c" + flat(LAMPS) + "\u201d [SO 109]");
    assert.equal(o.r.style, "quote"); assert.equal(o.r.state, "served");
    assert.equal(o.drafts.length, 0); assert.equal(o.usage.drafts, 0);
    assert.deepEqual(o.calls.map((c) => c.tag).filter((t) => t !== "choice" && t !== "relation"), ["responds"]);
    assert.ok(!o.r.lastResort?.tried);
  }
  const old = await run("SO 109", { deps: { unitRules: REPLAY_WITHOUT_RULES } });
  assert.equal(old.r.style, "plain"); assert.equal(old.drafts.length, 1);
});

test("the responsiveness threshold decides, with no redraft or last resort", async () => {
  const at = (pipelineConfig(calibration()).decision.responds as { accept_if_at_least: number }).accept_if_at_least;
  assert.equal((await run("SO 109", { stub: { responds: at } })).r.served, true);
  for (const [label, replies] of [["SO 109", []], ["SO 3", [{ entries: ["E1"] }]]] as Array<[string, unknown[]]>) {
    const o = await run(label, { stub: { responds: at - 0.01 }, replies, deps: { lastResort: "on" } });
    assert.equal(o.r.served, false); assert.equal(o.r.reason, "not_responsive"); assert.equal(o.r.answer, "");
    assert.equal(o.drafts.length, replies.length);
    assert.equal(o.r.lastResort?.tried, false);
    assert.equal(o.calls.filter((c) => c.tag === "responds").length, 1);
    assert.ok(!o.calls.some((c) => c.tag === "claims"));
  }
  const down = await run("SO 109", { stub: { fail: (t) => (t === "responds" ? "rate_limited" : null) } });
  assert.equal(down.failure?.kind, "rate_limited"); assert.equal(down.failure?.stage, "check"); assert.equal(down.r.chosen, "SO 109");
});

test("a long unit is cut into whole entries and copied in source order", async () => {
  const p = cut("SO 3", LONG);
  assert.equal(p.lead, LEAD);
  assert.deepEqual(p.entries.map((e) => e.text), [...DEFS, ...LATER].map(flat));
  assert.equal(p.entries.length, 38);

  const o = await run("SO 3", { replies: [{ entries: ["E38", "E3", "E1"] }], deps: { lastResort: "on" } });
  assert.equal(o.r.answer, quotedAnswer(LEAD + " " + [flat(DEFS[0]), flat(DEFS[2]), LATER[1]].join(GAP), "SO 3"));
  assert.match(o.drafts[0].systemInstruction, /asks for the whole list, or answering it needs more than 3 entries, return \{"entries": \[\]\}/);
  assert.equal(o.drafts.length, 1);
  assert.equal(o.drafts[0].task, "answer.generate"); assert.equal(o.drafts[0].temperature, 0);
  assert.equal(JSON.parse(o.drafts[0].prompt).entries.length, 38);
  assert.ok(!o.calls.some((c) => c.tag === "claims"));
  assert.equal((await run("SO 3", { replies: [{ entries: ["E37"] }] })).r.answer, quotedAnswer(LATER[0], "SO 3"));
});

test("shown entries are joined by one rule", () => {
  const p = cut("SO 3", LONG);
  const t = (n: number) => p.entries[n - 1].text;
  assert.equal(passageOf(p, ["E2"]), LEAD + " " + t(2));
  assert.equal(passageOf(p, ["E1", "E2"]), LEAD + " " + t(1) + ". " + t(2));
  assert.equal(passageOf(p, ["E1", "E3"]), LEAD + " " + t(1) + GAP + t(3));
  assert.equal(passageOf(p, ["E36", "E37", "E38"]), LEAD + " " + t(36) + " " + t(37) + " " + t(38));
  assert.equal(passageOf(p, ["E35", "E36", "E38"]), LEAD + " " + t(35) + ". " + t(36) + GAP + t(38));
  const u = { label: "SO 3", text: LONG };
  for (const x of [LEAD + " " + t(1) + " " + t(2), LEAD + " " + t(1) + " " + t(3), LEAD + " " + t(1) + ". " + t(3), LEAD + " " + t(1) + GAP + t(2), LEAD + " " + t(2) + ".", LEAD + GAP + t(2), LEAD + " " + t(2) + " \u2026", t(37) + ". " + t(38)])
    assert.equal(passageIn(quotedAnswer(x, "SO 3"), u), null, x.slice(-40));
  for (const end of ["!", "?"]) {
    const text = LONG.replace(t(6), t(6) + end);
    const x = passageOf(cut("SO 3", text), ["E6", "E7"])!;
    assert.equal(x, LEAD + " " + t(6) + end + " " + t(7));
    assert.equal(passageIn(quotedAnswer(x, "SO 3"), { label: "SO 3", text }), x);
  }
});

test("a unit of up to 2,000 characters is quoted whole within the route's limits", async () => {
  assert.ok(COMMITTEES.length > 1400 && COMMITTEES.length <= 2000);
  const o = await run("SO 189");
  assert.equal(o.r.answer, quotedAnswer(flat(COMMITTEES), "SO 189"));
  assert.equal(o.drafts.length, 0);
  const text = "The warden may light the harbour lamps at dusk. ".repeat(42).slice(0, 2000);
  const c = world(row("SO 189", text, 1));
  const d = stubDecide({ scores: { "SO 189": 0.99 } });
  let size = 0, sent = "";
  const out = await runPipeline({ question: "w".repeat(ROUTE_LIMITS.maxQuestionChars), candidates: [{ label: "SO 189", text: "" }], unit: (l) => c.units.find((u) => u.label === l) }, {
    backend: backendOf(async (input, questions, tag) => { if (tag === "responds") { size = estimateDecisionTokens({ input, questions }); sent = input; } return d.decide(input, questions, tag); }),
    draft: stubDraft().draft,
  });
  assert.equal(out.result.served, true);
  assert.ok(sent.includes(flat(text)));
  assert.ok(size > 0 && size < DECISION_ADMISSION.followUpTokens && size < ROUTE_LIMITS.maxDecisionRequestTokens);
});

test("a bad pick withholds", async () => {
  const parse = Object.assign(new Error("x"), { kind: "parse" });
  const cases: Array<[unknown, string]> = [
    [{ entries: [] }, "empty_draft"], [{ entries: ["E1", "E2", "E3", "E4"] }, "bad_too_many_sentences"],
    [{ entries: ["E99"] }, "bad_malformed"], [{ entries: ["E1", "E1"] }, "bad_malformed"], [{ entries: [ANSWER] }, "bad_malformed"],
    [{ entries: "E1" }, "bad_malformed"], [{ entries: ["E1"], text: ANSWER }, "bad_malformed"], [DRAFT, "bad_malformed"], [null, "bad_malformed"], ["E1", "bad_malformed"], [parse, "bad_malformed"],
  ];
  for (const [reply, reason] of cases) {
    const o = await run("SO 3", { replies: [reply], deps: { lastResort: "on" } });
    assert.equal(o.r.served, false); assert.equal(o.r.reason, reason); assert.equal(o.failure, null);
    assert.equal(o.drafts.length, 1);
    assert.ok(!o.calls.some((c) => c.tag === "responds"));
  }
  assert.deepEqual(readPick({ entries: ["E2"] }, cut("SO 3", LONG)), { ids: ["E2"] });
  const down = await run("SO 3", { replies: [Object.assign(new Error("x"), { kind: "unavailable", statusCode: 503 })], deps: { lastResort: "shadow" } });
  assert.equal(down.failure?.kind, "unavailable"); assert.equal(down.failure?.stage, "draft");
  const halt = Object.assign(new Error("stop"), { halt: true });
  await assert.rejects(run("SO 3", { replies: [halt] }), (e) => e === halt);
});

test("a unit that cannot be cut cleanly is withheld", async () => {
  const broken: Array<[string, string]> = [
    ["SO 3", LONG.replace("(b) a kedge anchor", "(c) a kedge anchor")],
    ["SO 3", LONG.replace("beacon means", "and this applies to the beacon which means")],
    ["SO 3", LONG.replace("beacon means", "The beacon is")],
    ["SO 3", LONG.replace("beacon means", "zephyr means")],
    ["SO 3", LONG.replace("(3)", "(4)")],
    ["SO 3", LONG + "\n\nThis does not apply in winter."],
    ["SO 3", LONG.replace("(a) holds a ferry, and\n\n(b) is made of hemp", "")],
    ["SO 3", LONG.replace(LEAD, "In these rules")],
    ["SO 3", LONG + "\n\n(4) The warden decides."],
    ["SO 3", LONG.replace("\n\n" + LATER[1], "")],
    ["SO 189", COMMITTEES + filler.repeat(2)],
    ["SO 266", LONG],
  ];
  for (const [label, text] of broken) assert.equal(quotePlan({ label, text }), null, text.slice(0, 40));
  const o = await run("SO 3", { c: world(row("SO 3", broken[0][1], 1)) });
  assert.equal(o.r.served, false); assert.equal(o.failure, null); assert.equal(o.drafts.length, 0);
  const more = await run("SO 3", { c: world(row("SO 3", LONG + "\n\n(4) The warden decides.", 1)), replies: [{ entries: ["E1"] }] });
  assert.equal(more.r.reason, "fragment"); assert.equal(more.drafts.length, 0);
  assert.deepEqual(quotePlan({ label: "SO 266", text: "a".repeat(2000) }), { whole: "a".repeat(2000) });
  assert.equal(quotePlan({ label: "SO 266", text: "a".repeat(2001) }), null);
});

test("no generated text is served for a quote-only unit", async () => {
  const gen = ANSWER + " [SO 109]";
  const swallow = async (f: () => Promise<unknown>) => { try { await f(); } catch { /* ignored */ } };
  const engines: EngineRun[] = [
    async (i, io) => { const s = toy(i, io); await swallow(s.choose); await swallow(() => s.draft()); await swallow(() => s.check([ANSWER], ANSWER, "SO 109")); await swallow(() => io.decide!("{}", {}, "x")); return toyServe(gen, { chosen: "SO 109" }); },
    async (i, io) => { await swallow(toy(i, io).choose); throw new Error("engine"); },
    async (i, io) => { await swallow(toy(i, io).choose); return toyServe(ANSWER + " [SO 1]"); },
  ];
  for (const engine of engines) {
    const o = await run("SO 109", { deps: { engine } });
    assert.equal(o.r.answer, quotedAnswer(flat(LAMPS), "SO 109"));
    assert.equal(o.drafts.length, 0);
  }
  const never: EngineRun[] = [
    async () => toyServe(gen, { chosen: "SO 109" }),
    async () => toyServe(quotedAnswer(flat(LAMPS), "SO 109"), { chosen: "SO 109", style: "quote" }),
    async (i, io) => { await toy(i, io).draft(); return toyServe(gen, { chosen: "SO 109" }); },
  ];
  for (const engine of never) {
    const o = await run("SO 109", { deps: { engine } });
    assert.equal(o.r.served, false); assert.equal(o.r.answer, ""); assert.equal(o.drafts.length, 0);
  }
  const other: EngineRun[] = [
    async (i, io) => { const s = toy(i, io); await s.choose(); await s.draft(); await s.check([ANSWER]); return toyServe(ANSWER + " [SO 1]", { style: "quote" }); },
    async (i, io) => { const s = toy(i, io); await s.choose(); await s.draft(); await s.check([ANSWER]); return toyServe(gen, { chosen: "SO 109" }); },
  ];
  for (const engine of other) assert.equal((await run("SO 1", { deps: { engine } })).r.served, false);
});

test("only an exact allowed passage passes", () => {
  const u = { label: "SO 3", text: LONG };
  const p = cut("SO 3", LONG);
  const every = allPassages(p);
  assert.equal(every.length, 38 + 703 + 8436);
  const all = every.filter((_, i) => i % 60 === 0 || i >= every.length - 60);
  for (const x of all) assert.equal(passageIn(quotedAnswer(x, "SO 3"), u), x);
  const good = passageOf(p, ["E1", "E2"])!;
  for (const x of [good + " Indeed.", "Note: " + good, flat(DEFS[0]), LEAD + " " + [flat(DEFS[1]), flat(DEFS[0])].join(GAP), LEAD + " " + DEFS.slice(0, 4).map(flat).join(". "), LEAD + " " + LATER[0], [LEAD, "anchor includes\u2014 (a) a bower anchor:"].join(" "), good.replace(" ", "  "), LEAD])
    assert.equal(passageIn(quotedAnswer(x, "SO 3"), u), null, x.slice(0, 50));
  assert.equal(passageIn(good + " [SO 3]", u), null);
  assert.equal(passageIn(quotedAnswer(good, "SO 4"), u), null);
  assert.equal(passageIn(quotedAnswer(good, "SO 3") + " ", u), null);
  assert.equal(passageIn(quotedAnswer("The warden may light the harbour lamps at dusk.", "SO 109"), { label: "SO 109", text: LAMPS }), null);
});

test("the route serves quotations and accepts that style only for these units", async () => {
  const r = await ask("SO 109");
  assert.equal(r.done.answerText, quotedAnswer(flat(LAMPS), "SO 109"));
  assert.equal(r.done.abstained, false); assert.equal(r.done.answerState, "supported");
  assert.equal(r.done.authorities[0].citationLabel, "SO 109");
  assert.equal(r.drafts.length, 0);
  assert.ok(!r.tags.includes("claims"));
  const l = await ask("SO 3", { reply: { entries: ["E1", "E3"] } });
  assert.equal(l.done.answerText, quotedAnswer(LEAD + " " + flat(DEFS[0]) + GAP + flat(DEFS[2]), "SO 3"));
  assert.equal(l.drafts[0].task, "answer.generate");
  assert.equal((await ask("SO 189")).done.answerText, quotedAnswer(flat(COMMITTEES), "SO 189"));
  const none = await ask("SO 3", { reply: { entries: [] } });
  assert.equal(none.done.answerText, FALLBACK_NOTICE); assert.equal(none.done.fallbackCode, "empty_draft");

  const c = mixed();
  const check = (chosen: string, answer: string, style: EngineResult["style"], state = "served") => serveRefusal({ chosen, answer, style, state }, c.rows.get(chosen), c.units.find((u) => u.label === chosen));
  const q = quotedAnswer(flat(LAMPS), "SO 109");
  assert.equal(check("SO 109", q, "quote"), null);
  assert.ok(check("SO 109", q, "plain"));
  assert.ok(check("SO 109", q, "quote", "partial"));
  assert.ok(check("SO 109", ANSWER + " [SO 109]", "plain"));
  assert.ok(check("SO 109", quotedAnswer(ANSWER, "SO 109"), "quote"));
  assert.ok(check("SO 1", quotedAnswer(flat(LAMPS), "SO 1"), "quote"));
  assert.equal(check("SO 1", ANSWER + " [SO 1]", "plain"), null);
  assert.equal(check("SO 1", ANSWER + " [SO 1]", "close"), "style");
  assert.equal(quoteCheckWithhold(quotedAnswer(ANSWER, "SO 109"), { label: "SO 109", text: LAMPS })?.code, "unverified_quote");
});

test("the outside-authority check still runs on quotations", () => {
  const broken = { label: "SO 109", text: LAMPS, get heading(): string { throw new Error("x"); } };
  assert.equal(quoteCheckWithhold(quotedAnswer(flat(LAMPS), "SO 109"), broken)?.code, "validation_rejected");
  const u = { label: "SO 109", heading: "", text: "The warden may light the lamps at dusk under Standing Order 135." };
  const a = quotedAnswer(u.text, u.label);
  assert.equal(answerChecks(a, u).outsideIgnored, 1);
  assert.equal(quoteCheckWithhold(a, u), null);
});

test("the quotation check refuses any unit that is not quote-only", () => {
  for (const label of ["SO 1", "SO 150", "1/2"]) {
    const u = { label, heading: "", text: "The warden lights the lamps." };
    assert.deepEqual(quoteCheckWithhold(quotedAnswer(u.text, label), u), { fallback: "validation_rejected", code: "validation_rejected" });
  }
});

test("a final code at the top level or as a string error is not retried", () => {
  for (const kind of ["decision", "draft"] as const) {
    const go = (b: object) => retryableHttp(kind, 503, JSON.stringify(b));
    assert.equal(go({ code: "content_blocked" }), false);
    assert.equal(go({ code: "safety", error: { code: 503 } }), false);
    assert.equal(go({ error: "prohibited_content" }), false);
    assert.equal(go({ code: 503, error: "unavailable" }), true);
    assert.equal(go({ message: "safety service unavailable" }), true);
    assert.equal(go({ error: { code: 503, message: "safety service unavailable" } }), true);
  }
  assert.equal(retryableDraft(Object.assign(new Error("x"), { statusCode: 503, error: "safety" })), false);
  assert.equal(retryableDraft(Object.assign(new Error("x"), { statusCode: 503, rawMessage: JSON.stringify({ code: "safety" }) })), false);
});

test("the committed quote-only units cut as intended and pass the serving checks", () => {
  const counts: Record<string, number> = {};
  for (const label of unitRules().quoteOnly) {
    const u = real(label);
    const plan = quotePlan(u);
    assert.ok(plan, label);
    counts[label] = "entries" in plan ? plan.entries.length : 0;
    const some = "entries" in plan ? [...plan.entries.map((e) => passageOf(plan, [e.id])!), passageOf(plan, plan.entries.slice(-3).map((e) => e.id))!, passageOf(plan, ["E1", "E5", "E9"])!] : [plan.whole];
    for (const p of some) {
      const a = quotedAnswer(p, label);
      assert.equal(passageIn(a, u), p);
      assert.ok(citationAttached(a, label, u.text), label);
      assert.equal(quoteCheckWithhold(a, u), null, label);
      assert.equal(routeBackstop(a, label, u.text), null, label);
      assert.equal(splitLeadNotices(a).notices.length, 0);
      assert.equal((renderAiAnswerHtml(a).match(/<p /g) ?? []).length, 1);
      const segs = segmentAnswerCitations(a, [{ citationLabel: label, documentCorpus: "standing_orders", sectionKey: "k", sectionId: "s", unconfirmed: false }], { markUnresolved: true });
      assert.ok(segs.some((s) => s.kind !== "text" && s.kind !== "unresolved"), label);
    }
  }
  assert.deepEqual(counts, { "SO 3": 38, "SO 109": 0, "SO 189": 0, "SO 266": 0, "SO 370": 0, "Appendix C cl 5": 0, "Appendix C cl 16": 0 });
  const defs = cut("SO 3", real("SO 3").text);
  assert.equal(defs.entries.filter((e) => !e.led).length, 3);
  assert.ok(defs.entries.every((e) => !e.led || !/[\u2014:]$/.test(e.text)));
});

// ---------------------------------------------------------------- build check

test("the build checks the snapshot only with the switch on", async () => {
  const fake = (replies: Array<{ status: number | null; stdout?: string }>) => {
    const calls: Array<{ script: string; stdio: unknown }> = [];
    const spawn = ((_c: string, args: string[], o: { stdio: unknown }) => { calls.push({ script: args[2], stdio: o.stdio }); return replies[calls.length - 1]; }) as unknown as typeof spawnSync;
    return { calls, spawn };
  };
  const go = (env: Record<string, string>, replies: Array<{ status: number | null; stdout?: string }>) => {
    const f = fake(replies), said: string[] = [];
    const status = prepareBeforeNextBuild({ NODE_ENV: "test", ...env }, f.spawn, (l) => said.push(l));
    return { status, said, calls: f.calls };
  };
  const on = { OPEN_ORDER_DECISION_PIPELINE: "1", OPEN_ORDER_BUNDLED_CORPUS: "1" };
  const code = (c: string) => ["decision_pipeline_build_check " + c];

  for (const v of ["", "true", "0"]) {
    assert.deepEqual(go({ OPEN_ORDER_DECISION_PIPELINE: v }, []), { status: 0, said: [], calls: [] });
    assert.deepEqual(go({ OPEN_ORDER_DECISION_PIPELINE: v, OPEN_ORDER_BUNDLED_CORPUS: "1" }, [{ status: 0 }]), { status: 0, said: [], calls: [{ script: "scripts/prepare-bundled-corpus.ts", stdio: "inherit" }] });
  }
  assert.deepEqual(go({ OPEN_ORDER_DECISION_PIPELINE: "1" }, []), { status: 1, said: code("bundled_corpus_off"), calls: [] });
  assert.deepEqual(go({ ...on, OPEN_ORDER_V13_DESCRIPTIONS_FILE: "/elsewhere.json" }, []), { status: 1, said: code("external_descriptions_set"), calls: [] });
  assert.deepEqual(go({ OPEN_ORDER_V13_DESCRIPTIONS_FILE: "/elsewhere.json" }, []), { status: 0, said: [], calls: [] });
  const prep = go(on, [{ status: 1, stdout: "detail" }]);
  assert.equal(prep.status, 1); assert.deepEqual(prep.said, code("bundled_corpus_not_prepared")); assert.equal(prep.calls.length, 1);
  const ok = go(on, [{ status: 0 }, { status: 0, stdout: "ok\n" }]);
  assert.equal(ok.status, 0); assert.deepEqual(ok.said, code("ok"));
  assert.deepEqual(ok.calls.map((c) => c.script), ["scripts/prepare-bundled-corpus.ts", "scripts/check-decision-pipeline-build.ts"]);
  for (const [reply, want] of [[{ status: 1, stdout: "data_invalid\n" }, "data_invalid"], [{ status: 1, stdout: "corpus_unavailable" }, "corpus_unavailable"], [{ status: 1, stdout: "not_configured" }, "not_configured"], [{ status: 1, stdout: "ok" }, "check_failed"], [{ status: 0, stdout: "" }, "check_failed"], [{ status: null, stdout: "noise" }, "check_failed"]] as Array<[{ status: number | null; stdout: string }, string]>) {
    const r = go(on, [{ status: 0 }, reply]);
    assert.equal(r.status, 1); assert.deepEqual(r.said, code(want));
  }

  assert.equal(await startupCheck({ loadCorpus: async () => { throw new Error("down"); } }), "corpus_unavailable");
  assert.equal(await startupCheck({ loadCorpus: async () => mixed(), loadDescriptions: () => ({}) }), "data_invalid");
  assert.equal(await startupCheck({ loadCorpus: async () => mixed(), loadDescriptions: () => ({}), ranker }), null);
  const config = buildPipelineConfig(calibration(), { engine: { name: "t", redraftModes: ["current", "v13"], lastResort: ["off"], worstCase: { drafts: 3, decisions: 30 } } });
  assert.equal(await startupCheck({ loadCorpus: async () => mixed(), loadDescriptions: () => ({}), ranker, config }), "not_configured");
});

test("the build command prints one fixed code", () => {
  const base = { PATH: process.env.PATH ?? "", NODE_ENV: "test" as const, OPEN_ORDER_DECISION_PIPELINE: "1", TSX_DISABLE_CACHE: "1" };
  const off = spawnSync(process.execPath, ["--import", "tsx", "scripts/prepare-bundled-corpus-before-build.ts"], { env: base, encoding: "utf8" });
  assert.equal(off.status, 1);
  assert.equal(off.stdout + off.stderr, "decision_pipeline_build_check bundled_corpus_off\n");
  const on = spawnSync(process.execPath, ["--import", "tsx", "scripts/prepare-bundled-corpus-before-build.ts"], { env: { ...base, OPEN_ORDER_BUNDLED_CORPUS: "1" }, encoding: "utf8" });
  assert.equal(on.status, 1);
  assert.equal(on.stdout + on.stderr, "decision_pipeline_build_check bundled_corpus_not_prepared\n");
});
