// Invented units and stubbed transports only. The expected spans were produced by the reference
// implementation of the widening step on this same invented text.
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import committed from "../data/v13/unit-rules.json";
import { selectedBackend } from "../lib/v13/backend";
import { DECISION_ADMISSION } from "../lib/v13/admission";
import { MAX_TEXT_CHARS, MAX_WIDE_CHARS, WIDEN_BUDGET, buildIndex, findCandidates, widenCandidates } from "../lib/v13/candidates";
import { MAX_CANDIDATE_CHARS, REPLAY_CANDIDATE_CHARS } from "../lib/v13/config";
import { corpusFromRows } from "../lib/v13/corpus";
import { admissionCharge, estimateDecisionTokens } from "../lib/v13/decision";
import { engineCandidates, runPipeline } from "../lib/v13/pipeline";
import { answerWithDecisionPipeline, prepareCorpus } from "../lib/v13/service";
import type { Candidate, CorpusUnit, Decide, DecisionQuestions } from "../lib/v13/types";
import { REPLAY_WITHOUT_RULES } from "../lib/v13/unit-rules";
import { DRAFT, LAMPS, QUESTION, backendOf, row, stubDecide, stubDraft, stubFetch, tagOf } from "./v13-fixtures";

const ENV = ["OPEN_ORDER_DECISION_PIPELINE", "GEMINI_API_KEY", "OPEN_ORDER_BUNDLED_CORPUS", "OPEN_ORDER_INFERENCE_MODE", "GEMINI_MODEL"];
beforeEach(() => { Object.assign(process.env, { OPEN_ORDER_DECISION_PIPELINE: "1", GEMINI_API_KEY: "stub-key", OPEN_ORDER_INFERENCE_MODE: "zero-billed-test", OPEN_ORDER_BUNDLED_CORPUS: "1", GEMINI_MODEL: "gemini-3.5-flash-lite" }); });
afterEach(() => { for (const k of ENV) delete process.env[k]; });

const prose = (n: number, tag = "ferry") => Array.from({ length: n }, (_, i) => "The " + tag + " clerk counts crate " + i + " on the north pier.").join(" ");
const plain = (n: number) => Array.from({ length: n }, (_, i) => "crate" + i).join(" ");
const solid = (n: number) => Array.from({ length: n }, (_, i) => String(i).padStart(5, "0")).join("");
const kites = (n: number) => Array.from({ length: n }, (_, i) => "Kite \u{1F388} " + i + " flies\u00a0high.\u0085").join(" ");
const span = (s: string, a: number, n: number) => Array.from(s).slice(a, a + n).join("");
const size = (s: string) => Array.from(s).length;
const one = (body: string, text: string) => widenCandidates([{ label: "SO 1", text }], () => body)[0].text;
const unit = (label: string, text: string, i = 0, corpus: CorpusUnit["corpus"] = "standing_orders"): CorpusUnit => ({ label, corpus, heading: "Topic " + i, path: ["Chapter 9", "Lamps"], text, ordinal: i });
const labels = (l: Candidate[]) => l.map((c) => c.label);
const sent = (input: string) => new Map(Object.values((JSON.parse(input) as { candidates: Record<string, { citation: string; text: string }> }).candidates).map((c) => [c.citation, c.text]));

test("the limits agree", () => {
  assert.equal(MAX_TEXT_CHARS, 1350); assert.equal(MAX_WIDE_CHARS, 2700); assert.equal(WIDEN_BUDGET, 13500);
  assert.equal(MAX_CANDIDATE_CHARS, MAX_WIDE_CHARS); assert.equal(REPLAY_CANDIDATE_CHARS, MAX_TEXT_CHARS);
});

test("a unit of up to 2,700 characters is shown whole and a short one is untouched", () => {
  const s = solid(600);
  for (const n of [1351, 2000, 2700]) assert.equal(one(s.slice(0, n), s.slice(10, 1300)), s.slice(0, n));
  assert.equal(one(s.slice(0, 1350), s.slice(0, 1350)), s.slice(0, 1350));
  assert.equal(one(s.slice(0, 1350), s.slice(5, 100)), s.slice(5, 100));
  assert.equal(one(s.slice(0, 2701), s.slice(0, 1350)), s.slice(0, 2700));
});

test("a longer unit grows evenly around its window and stops at a boundary", () => {
  const p = prose(150), q = plain(1200), s = solid(1200);
  const cases: [string, number, number, number][] = [
    [p, 0, 0, 2693], [p, 100, 0, 2693], [p, 2000, 1367, 2652], [p, 6289, 5039, 2650], [p, 6339, 5039, 2650],
    [q, 1001, 334, 2687], [q, 2003, 1330, 2690],
    [s, 2000, 1325, 2700],
  ];
  for (const [body, a, start, n] of cases) {
    const w = body.slice(a, a + 1350), got = one(body, w);
    assert.equal(got, body.slice(start, start + n), String(a));
    assert.ok(got.includes(w));
  }
});

test("characters and spaces are counted as the reference counts them", () => {
  const k = kites(300);
  assert.equal(size(k), 7089);
  for (const [a, start, n] of [[0, 0, 2698], [1500, 841, 2673], [5739, 4402, 2687]]) assert.equal(one(k, span(k, a, 1350)), span(k, start, n), String(a));
  // 2,000 code points in 4,000 UTF-16 units is a whole unit.
  const balloons = "\u{1F388}".repeat(2000);
  assert.equal(one(balloons, "\u{1F388}".repeat(1350)), balloons);
});

test("at most 13,500 characters are added to a list, in rank order", () => {
  const s = solid(1200);
  const bodies = [s.slice(0, 2350), ...Array.from({ length: 12 }, () => s)];
  const list = bodies.map((b, i) => ({ label: "SO " + (i + 1), text: b.slice(500, 1850) }));
  const got = widenCandidates(list, (l) => bodies[Number(l.slice(3)) - 1]);
  assert.deepEqual(labels(got), labels(list));
  assert.equal(got[0].text, bodies[0]);
  for (let i = 1; i <= 9; i++) assert.equal(got[i].text, s.slice(0, 2700));
  assert.equal(got[10].text, s.slice(325, 2025));
  assert.equal(got[11].text, list[11].text); assert.equal(got[12].text, list[12].text);
  assert.equal(got.reduce((n, c, i) => n + c.text.length - list[i].text.length, 0), WIDEN_BUDGET);
  assert.equal(list[0].text.length, 1350);
});

test("only the first 40 are widened, and a window from elsewhere is refused", () => {
  const body = solid(400);
  const list = Array.from({ length: 41 }, (_, i) => ({ label: "SO " + (i + 1), text: i < 39 ? "x" : body.slice(0, 1350) }));
  const got = widenCandidates(list, (l) => (l === "SO 40" || l === "SO 41" ? body : "x"));
  assert.equal(got[39].text, body); assert.equal(got[40].text, list[40].text);
  assert.throws(() => one(solid(800), "elsewhere"), RangeError);
});

test("widening follows the drop of excluded units and keeps units and order", () => {
  // No boundary near either edge, so each window is 1,350 characters and each widening adds 1,350.
  const long = (lead: string) => lead + " " + solid(800);
  const units = [
    ...committed.excluded.slice(0, 12).map((l, i) => ({ ...unit(l, long("warden light harbour lamps warden light harbour lamps"), i, "speakers_rulings"), heading: "Warden harbour lamps" })),
    ...Array.from({ length: 50 }, (_, i) => unit("SO " + (400 + i), i < 14 ? long("warden harbour") : "The clerk keeps ledger " + i + ".", i)),
  ];
  const by = new Map(units.map((u) => [u.label, u.text]));
  const index = buildIndex(units, {});
  const before = findCandidates(index, QUESTION, REPLAY_WITHOUT_RULES), now = findCandidates(index, QUESTION);
  const out = new Set<string>(committed.excluded);
  assert.ok(before.slice(0, 10).some((c) => out.has(c.label)));
  assert.ok(now.every((c) => !out.has(c.label)));
  const kept = before.filter((c) => !out.has(c.label));
  assert.deepEqual(labels(now).slice(0, kept.length), labels(kept));
  // The whole allowance goes to the first ten units offered.
  assert.deepEqual(now.slice(0, 14).map((c) => c.text.length), [...Array(10).fill(2700), ...Array(4).fill(1350)]);
  assert.deepEqual(now.slice(0, kept.length), widenCandidates(kept, (l) => by.get(l) ?? ""));
});

test("the replay opt-out keeps the narrower text", () => {
  const c = corpusFromRows([row("SO 1", LAMPS + "\n\n" + prose(80), 0), row("SO 2", LAMPS + " " + prose(30), 1)]);
  const ranker = { buildIndex, findCandidates };
  const now = prepareCorpus(c, {}, ranker).find(QUESTION), old = prepareCorpus(c, {}, ranker, REPLAY_WITHOUT_RULES).find(QUESTION);
  assert.deepEqual(labels(now), labels(old));
  assert.ok(old.every((x) => x.text.length <= 1350));
  assert.ok(now.every((x) => x.text.length > 1350 && x.text.length <= 2700));
  assert.deepEqual(now, widenCandidates(old, (l) => c.units.find((u) => u.label === l)?.text ?? ""));
  const index = buildIndex(c.units, {});
  assert.deepEqual(findCandidates(index, QUESTION, "off" as typeof REPLAY_WITHOUT_RULES), now);
});

const world = () => corpusFromRows([row("SO 1", LAMPS + "\n\n" + prose(80), 0), row("SO 2", prose(40, "quay"), 1), row("SO 4", "The warden keeps the ferry ledger.", 2)]);

test("widened text reaches the choice and relation requests uncut", async () => {
  const c = world();
  const ready = prepareCorpus(c, {}, { buildIndex, findCandidates });
  const candidates = ready.find(QUESTION);
  assert.equal(candidates.filter((x) => x.text.length > 1350).length, 2);
  for (const choiceMode of ["full", "staged"] as const) {
    const d = stubDecide({ scores: { "SO 1": 0.99 } });
    const seen: { tag: string; input: string }[] = [];
    const decide: Decide = async (input, qs, tag) => { seen.push({ tag, input }); return d.decide(input, qs, tag); };
    const o = await runPipeline({ question: QUESTION, candidates, unit: (l) => ready.units.get(l) }, { backend: backendOf(decide), draft: stubDraft().draft, choiceMode });
    assert.equal(o.failure, null);
    for (const tag of ["choice", "relation"]) {
      const got = new Map(seen.filter((x) => x.tag === tag).flatMap((x) => [...sent(x.input)]));
      assert.equal(got.size, 3, tag);
      for (const x of candidates) assert.equal(got.get(x.label), x.text, tag);
    }
  }
});

test("the contract takes 2,700 characters, and 1,350 under the opt-out", async () => {
  const c = world();
  const units = new Map(c.units.map((u) => [u.label, u]));
  const of = (n: number) => [{ label: "SO 1", text: (units.get("SO 1")?.text ?? "").slice(0, n) }];
  const get = (l: string) => units.get(l);
  assert.equal(engineCandidates(of(2700), get)?.[0].excerpt?.length, 2700);
  assert.equal(engineCandidates(of(2701), get), null);
  assert.equal(engineCandidates(of(1350), get, REPLAY_WITHOUT_RULES)?.[0].excerpt?.length, 1350);
  assert.equal(engineCandidates(of(1351), get, REPLAY_WITHOUT_RULES), null);
  const d = stubDecide();
  const o = await runPipeline({ question: QUESTION, candidates: of(1351), unit: get }, { backend: backendOf(d.decide), draft: stubDraft().draft, unitRules: REPLAY_WITHOUT_RULES });
  assert.equal(o.failure?.kind, "data_invalid"); assert.equal(d.seen.length, 0);
});

test("the route sends the widened text and reserves room for its size", async () => {
  const c = world();
  const f = stubFetch({ scores: { "SO 1": 0.99 } });
  const held: number[] = [];
  await answerWithDecisionPipeline({ question: QUESTION, deadlineAt: Date.now() + 100_000, generate: async () => DRAFT, onStage: () => {} }, {
    fetch: f.fetch, loadCorpus: async () => c, loadDescriptions: () => ({}), ranker: { buildIndex, findCandidates }, retryDelayMs: 1,
    admissionStore: { tryAdmit: async (_r, t) => { held.push(t); return { admitted: true }; } },
  });
  const first = f.seen[0].body as { input: string; questions: DecisionQuestions };
  assert.equal(tagOf(first.input, first.questions), "choice");
  const got = sent(first.input);
  for (const x of findCandidates(buildIndex(c.units, {}), QUESTION)) assert.equal(got.get(x.label), x.text);
  assert.equal(got.get("SO 2"), c.units[1].text);
  assert.equal(held[0], admissionCharge(selectedBackend(), estimateDecisionTokens(first)) + DECISION_ADMISSION.followUpTokens);
});
