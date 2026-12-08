// Rulings in the ranked stage (when the corpus is loaded) and reachable by closure. Synthetic ruling-shaped units only.
import assert from "node:assert/strict";
import test from "node:test";
import { buildPack, poolUnits, rankPool, rulingPool, type EdgeRow, type PackUnit, type RankSignals } from "../lib/ai/qc1-pack";

const so = (n: string, body: string, revoked = false): PackUnit => ({ sectionId: `so-${n}`, citationLabel: `SO ${n}`, documentCorpus: "standing_orders", heading: "H", sectionContent: body, revoked, path: [] });
const sr = (n: number, m: number, body: string): PackUnit => ({ sectionId: `sr-${n}-${m}`, citationLabel: `SR ${n}/${m}`, documentCorpus: "speakers_rulings", heading: "Invented", sectionContent: `${body}\n1999, Vol. 1, p. 1.`, revoked: false, path: [] });
const UNITS: PackUnit[] = [
  so("1", "(1) The Speaker may suspend the sitting."), so("2", "(1) A member may raise a point of order."), so("3", "(1) [Revoked]", true),
  sr(1, 1, "Invented ruling: a point of order may not be raised during a vote."), sr(1, 2, "Invented ruling on suspensions of the sitting."),
];
const edge = (src: string, dst: string, type: string, evidence = "mention", flags: string[] = []): EdgeRow => ({ src, dst, type, anchor: "null", dstAnchor: "null", evidence, confidence: "derived", status: "resolved", flags });
const EDGES: EdgeRow[] = [
  edge("sr-1-1", "so-2", "sr_cites"), edge("so-2", "sr-1-1", "interpreted_by", "mention_reverse"),
  edge("so-1", "sr-1-2", "sr_topic", "heading", ["scope_expansion"]),
];
const sig = (lexicalFit: number, extra: Partial<RankSignals> = {}): RankSignals => ({ lexicalFit, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0, ...extra });
const SIGNALS = new Map<string, RankSignals>([["so-1", sig(0.2)], ["so-2", sig(0.5)], ["so-3", sig(0.9)], ["sr-1-1", sig(0.7)], ["sr-1-2", sig(0.2)]]);

test("without the rulings corpus the pool stays the live SO pool; rulings are not ranked", () => {
  assert.deepEqual(poolUnits(UNITS).map((unit) => unit.sectionId), ["so-1", "so-2"]);
  assert.deepEqual(rankPool("q", UNITS, SIGNALS).map((item) => item.unit.sectionId), ["so-2", "so-1"]);
  const pack = buildPack({ question: "q", units: UNITS, edges: [], signals: SIGNALS, fill: "reserve" });
  assert.ok(!pack.entries.some((entry) => entry.key.startsWith("sr-")));
});

test("with the rulings corpus loaded, rulings are ranked alongside SO units under the same K1 key", () => {
  const ranked = rankPool("q", UNITS, SIGNALS, "K1", { rulings: true }).map((item) => item.unit.sectionId);
  assert.deepEqual(ranked, ["sr-1-1", "so-2", "so-1", "sr-1-2"], "lexicalFit desc, then sectionId in code-unit order (so- before sr-)");
  assert.deepEqual(rulingPool(UNITS).map((unit) => unit.sectionId), ["sr-1-1", "sr-1-2"]);
  const explicit = rankPool("What does SR 1/2 say?", UNITS, SIGNALS, "K1", { rulings: true }).map((item) => item.unit.sectionId);
  assert.equal(explicit[0], "sr-1-2", "a ruling named in the question is an explicit match");
  const named = rankPool("What does Speaker\u2019s Ruling 1/2 say?", UNITS, SIGNALS, "K1", { rulings: true }).map((item) => item.unit.sectionId);
  assert.equal(named[0], "sr-1-2");
  const routed = new Map(SIGNALS);
  routed.set("so-1", sig(0.7, { routeFit: 0.1 }));
  assert.deepEqual(rankPool("q", UNITS, routed, "K1", { rulings: true }).map((item) => item.unit.sectionId).slice(0, 2), ["so-1", "sr-1-1"], "the same key steps break a lexicalFit tie");
});

test("ranked rulings need signals and a well-formed key, or the build fails closed", () => {
  const missing = new Map(SIGNALS);
  missing.delete("sr-1-2");
  assert.throws(() => rankPool("q", UNITS, missing, "K1", { rulings: true }), /rank_signals_missing/);
  assert.doesNotThrow(() => rankPool("q", UNITS, missing), "without the corpus flag ruling signals are not needed");
  const bad = [...UNITS, { ...sr(2, 1, "Invented."), sectionId: "sr-2" }];
  assert.throws(() => rankPool("q", bad, SIGNALS, "K1", { rulings: true }), /units_unknown_key_shape/);
  assert.throws(() => buildPack({ question: "q", units: UNITS, edges: [], signals: missing, fill: "reserve", rankRulings: true }), /rank_signals_missing/);
});

test("reserve fill with rulings ranked: a ranked ruling is packed with its rank and brings its sr_cites closure", () => {
  const pack = buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, fill: "reserve", rankRulings: true, budget: 1000 });
  const at = (key: string) => pack.entries.find((entry) => entry.key === key);
  assert.deepEqual(at("sr-1-1"), { key: "sr-1-1", role: "ranked", rank: 1, tokens: at("sr-1-1")?.tokens, via: null, flags: [] });
  assert.equal(at("so-2")?.role, "closure", "the ruling cites so-2, so so-2 enters as its closure");
  assert.deepEqual(at("so-2")?.via, { src: "sr-1-1", type: "sr_cites" });
  assert.equal(at("sr-1-2")?.role, "ranked");
  assert.equal(at("sr-1-2")?.rank, 4);
  assert.equal(pack.skipped.edge_scope_expansion_carrier_words_kept, 1, "the sr_topic edge of so-1 is refused");
});

test("rulings are reachable by closure without ranking: interpreted_by is admitted into the reserve, sr_topic is not", () => {
  for (const arm of ["ranked", "wide"] as const) {
    const pack = buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, arm, fill: arm === "ranked" ? "reserve" : undefined, rankRulings: arm === "wide", budget: 1000 });
    const ruling = pack.entries.find((entry) => entry.key === "sr-1-1");
    assert.equal(ruling?.role, "closure", arm);
    assert.deepEqual(ruling?.via, { src: "so-2", type: "interpreted_by" }, arm);
    assert.ok(!pack.entries.some((entry) => entry.key.startsWith("sr-") && entry.role === "ranked"), "no ranked ruling: the ranked arm without the corpus flag, the wide arm keeps the SO pool even with it");
    assert.ok(!pack.entries.some((entry) => entry.key === "sr-1-2"), `${arm}: sr_topic stays out of closure`);
  }
  const reserved = buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, fill: "reserve", budget: 1000 });
  assert.equal(reserved.entries.find((entry) => entry.key === "sr-1-1")?.role, "closure", "without the corpus flag the ruling still arrives by closure");
  const tight = buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, fill: "reserve", budget: 25 });
  assert.ok(!tight.entries.some((entry) => entry.key === "so-2"), "so-2 is not admitted without room for its ruling closure");
  assert.ok((tight.skipped.ranked_unfit_skipped ?? 0) >= 1);
});
