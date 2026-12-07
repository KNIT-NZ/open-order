// dvd_match: rank key step 5, read from the signals file (0 or 1), never recomputed. It only reorders units already in
// the pool: it never adds or removes a candidate and never outranks a higher explicit match, lexicalFit, routeFit or flags.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildPack, rankPool, type PackUnit, type RankSignals } from "../lib/ai/qc1-pack";
import { readSignals, runOffline } from "../scripts/qc1-offline-runner";

const u = (n: string): PackUnit => ({ sectionId: `so-${n}`, citationLabel: `SO ${n.toUpperCase()}`, documentCorpus: "standing_orders", heading: null, sectionContent: `(1) Text ${n}.`, revoked: false, path: [] });
const UNITS = [u("1"), u("2"), u("3"), u("4"), u("14a"), { ...u("9"), revoked: true }];
const s = (lexicalFit: number, routeFit: number, flags: number, dvd_match: number, searchRank = 0): RankSignals => ({ lexicalFit, routeFit, flags, searchRank, dvd_match });
const order = (question: string, signals: Map<string, RankSignals>) => rankPool(question, UNITS, signals).map((item) => item.unit.sectionId);

test("dvd_match breaks a tie on equal lexicalFit, routeFit and flags, ahead of searchRank", () => {
  const signals = new Map([["so-1", s(0.5, 0.2, 1, 0, 9)], ["so-2", s(0.5, 0.2, 1, 1, 0)], ["so-3", s(0, 0, 0, 0)], ["so-4", s(0, 0, 0, 0)], ["so-14a", s(0, 0, 0, 0)]]);
  assert.deepEqual(order("q", signals).slice(0, 2), ["so-2", "so-1"]);
  signals.set("so-2", s(0.5 + 1e-12, 0.2 - 1e-12, 1, 1, 0));
  assert.deepEqual(order("q", signals).slice(0, 2), ["so-2", "so-1"], "float steps use eps 1e-9");
});

test("dvd_match never outranks a higher explicit match, lexicalFit, routeFit or flags", () => {
  const base = (): Map<string, RankSignals> => new Map([["so-1", s(0.5, 0.2, 2, 0)], ["so-2", s(0.5, 0.2, 1, 1)], ["so-3", s(0.6, 0.2, 0, 0)], ["so-4", s(0.5, 0.3, 0, 0)], ["so-14a", s(0, 0, 0, 0)]]);
  assert.deepEqual(order("q", base()), ["so-3", "so-4", "so-1", "so-2", "so-14a"]);
  assert.deepEqual(order("What does SO 14A say?", base())[0], "so-14a", "explicit match stays first");
});

test("the candidate set is identical with and without dvd_match, and only tied units move", () => {
  const without = new Map(UNITS.map((unit, i) => [unit.sectionId, s(i % 2 ? 0.4 : 0.1, 0, 1, 0)] as const));
  const withDvd = new Map(UNITS.map((unit, i) => [unit.sectionId, s(i % 2 ? 0.4 : 0.1, 0, 1, i === 4 ? 1 : 0)] as const));
  const a = order("q", without); const b = order("q", withDvd);
  assert.deepEqual([...a].sort(), [...b].sort());
  assert.deepEqual(a, ["so-2", "so-4", "so-1", "so-14a", "so-3"]);
  assert.deepEqual(b, ["so-2", "so-4", "so-14a", "so-1", "so-3"]);
  const pack = (signals: Map<string, RankSignals>) => buildPack({ question: "q", units: UNITS, signals, edges: [] });
  const keys = (signals: Map<string, RankSignals>) => pack(signals).entries.map((entry) => entry.key).sort();
  assert.deepEqual(keys(without), keys(withDvd));
});

test("deterministic: the same signals give the same order on every run and input order", () => {
  const signals = new Map(UNITS.map((unit) => [unit.sectionId, s(0.3, 0.1, 1, unit.sectionId === "so-3" ? 1 : 0)] as const));
  const first = order("q", signals);
  for (let i = 0; i < 5; i += 1) assert.deepEqual(rankPool("q", [...UNITS].reverse(), signals).map((item) => item.unit.sectionId), first);
  assert.deepEqual(first, ["so-3", "so-1", "so-14a", "so-2", "so-4"]);
});

test("rankPool fails closed when dvd_match is not 0 or 1", () => {
  for (const bad of [2, -1, 0.5, Number.NaN]) {
    const signals = new Map(UNITS.map((unit) => [unit.sectionId, s(0, 0, 0, 0)] as const));
    signals.set("so-2", s(0, 0, 0, bad));
    assert.throws(() => rankPool("q", UNITS, signals), /rank_signals_missing/);
  }
});

const line = (extra: Record<string, unknown>) => JSON.stringify({ id: "a", sectionId: "so-1", lexicalFit: 0, routeFit: 0, flags: 0, searchRank: 0, ...extra });

test("signals: dvd_match is read as given; missing or not 0/1 is signals_bad_dvd_match", () => {
  assert.equal(readSignals(line({ dvd_match: 1 })).get("a")?.get("so-1")?.dvd_match, 1);
  assert.equal(readSignals(line({ dvd_match: 0 })).get("a")?.get("so-1")?.dvd_match, 0);
  for (const extra of [{}, { dvd_match: null }, { dvd_match: "1" }, { dvd_match: true }, { dvd_match: 2 }, { dvd_match: 0.5 }]) {
    assert.throws(() => readSignals(line(extra)), /signals_bad_dvd_match/, JSON.stringify(extra));
  }
});

test("runner: a bad dvd_match stops before any output or call", async () => {
  for (const extra of [{}, { dvd_match: 3 }]) {
    const dir = mkdtempSync(join(tmpdir(), "qc1-dvd-"));
    const paths = { unitsPath: join(dir, "u.json"), rowsPath: join(dir, "r.jsonl"), signalsPath: join(dir, "s.jsonl"), outPath: join(dir, "o.jsonl") };
    writeFileSync(paths.unitsPath, JSON.stringify({ units: UNITS }));
    writeFileSync(paths.rowsPath, JSON.stringify({ id: "a", question: "q?" }));
    writeFileSync(paths.signalsPath, line(extra));
    let calls = 0;
    await assert.rejects(runOffline({ ...paths, caller: async () => { calls += 1; return { text: "", finishReason: "STOP" }; } }), /signals_bad_dvd_match/);
    assert.equal(existsSync(paths.outPath), false);
    assert.equal(calls, 0);
  }
});
