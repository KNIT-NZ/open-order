// K2 rank key (flags first, then lexicalFit, routeFit, max rank, sectionId) beside the default K1, and the runner
// input sha256 pins. Synthetic data and fake callers only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildPack, rankPool, type PackUnit, type RankKey, type RankSignals } from "../lib/ai/qc1-pack";
import { QC1_INPUT_PINS, runOffline } from "../scripts/qc1-offline-runner";

const u = (n: string, revoked = false): PackUnit => ({ sectionId: `so-${n}`, citationLabel: `SO ${n}`, documentCorpus: "standing_orders", heading: null, sectionContent: `(1) Text ${n}.`, revoked, path: [] });
const UNITS = [u("1"), u("2"), u("3"), u("4"), u("5"), u("9", true)];
const s = (lexicalFit: number, routeFit: number, flags: number, searchRank: number, dvd_match = 0): RankSignals => ({ lexicalFit, routeFit, flags, searchRank, dvd_match });
const order = (question: string, signals: Map<string, RankSignals>, key?: RankKey) => rankPool(question, UNITS, signals, key).map((item) => item.unit.sectionId);
const SIGNALS = new Map([
  ["so-1", s(0.9, 0.9, 0, 9)], ["so-2", s(0.1, 0, 3, 0)], ["so-3", s(0.5, 0.1, 2, 0)], ["so-4", s(0.5, 0.2, 2, 0)], ["so-5", s(0.5, 0.2, 2, 4, 1)], ["so-9", s(1, 1, 3, 9)],
]);

test("K2: flags first, then lexicalFit, routeFit, max rank, sectionId; no explicit match or dvd_match step", () => {
  assert.deepEqual(order("q", SIGNALS, "K2"), ["so-2", "so-5", "so-4", "so-3", "so-1"]);
  assert.deepEqual(order("What does SO 1 say?", SIGNALS, "K2"), ["so-2", "so-5", "so-4", "so-3", "so-1"], "an explicit SO number does not move K2");
  const dvd = new Map([...SIGNALS, ["so-4", s(0.5, 0.2, 2, 0, 1)], ["so-5", s(0.5, 0.2, 2, 0, 0)]]);
  assert.deepEqual(order("q", dvd, "K2").slice(1, 3), ["so-4", "so-5"], "dvd_match does not move K2; sectionId breaks the tie");
});

test("K2 floats compare with eps 1e-9; K1 stays the default", () => {
  const near = new Map([...SIGNALS, ["so-3", s(0.5 + 1e-12, 0.2 - 1e-12, 2, 0)], ["so-4", s(0.5, 0.2, 2, 0)]]);
  assert.deepEqual(order("q", near, "K2").slice(1, 4), ["so-5", "so-3", "so-4"]);
  assert.deepEqual(order("q", SIGNALS), order("q", SIGNALS, "K1"));
  assert.deepEqual(order("q", SIGNALS), ["so-1", "so-5", "so-4", "so-3", "so-2"]);
  assert.deepEqual(order("What does SO 2 say?", SIGNALS, "K1")[0], "so-2");
});

test("K2 through buildPack, and an unknown key fails closed", () => {
  const pack = buildPack({ question: "q", units: UNITS, edges: [], signals: SIGNALS, rankKey: "K2" });
  assert.deepEqual(pack.entries.map((entry) => entry.key), ["so-2", "so-5", "so-4", "so-3", "so-1"]);
  assert.throws(() => rankPool("q", UNITS, SIGNALS, "K3" as RankKey), /rank_key_unknown/);
});

function files() {
  const dir = mkdtempSync(join(tmpdir(), "qc1-pins-"));
  const paths = { unitsPath: join(dir, "u.json"), rowsPath: join(dir, "r.jsonl"), signalsPath: join(dir, "s.jsonl"), outPath: join(dir, "o.jsonl"), edgesPath: join(dir, "e.tsv"), idsPath: join(dir, "i.tsv") };
  writeFileSync(paths.unitsPath, JSON.stringify({ units: UNITS }));
  writeFileSync(paths.rowsPath, JSON.stringify({ id: "a", question: "q?" }));
  writeFileSync(paths.signalsPath, UNITS.map((unit) => JSON.stringify({ id: "a", sectionId: unit.sectionId, lexicalFit: 0, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 })).join("\n"));
  writeFileSync(paths.edgesPath, "src_key\tdst_key\ttype\tanchor\tdst_anchor\tevidence\tconfidence\tstatus\tflags\nso-1\tso-2\tqualified_by\t0\tnull\tQ_SUBJECT_TO\theuristic\tresolved\t-\n");
  writeFileSync(paths.idsPath, "src_key\tdst_key\ttype\tflags\nso-1\tso-2\tqualified_by\t-\n");
  return paths;
}
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

test("runner pins: the real input sha256 values, in full", () => {
  assert.deepEqual(QC1_INPUT_PINS, {
    units: "ead09f1977fa9194dce88b3adae02ac622879cf7be0f172d517a9aeab5d92d66",
    edges: "d41e47d8652f6c1a220b196de790a058ddacb759f4c4747896df45851209e7a3",
    ids: "7f6f30e5927d4048d6b29262233002828fffe6ce3cb26bfed593fb76a2a71a56",
  });
});

test("runner pins: any input with another sha stops the run before output or call, with a named code", async () => {
  const cases: Array<[string, (p: ReturnType<typeof files>) => object]> = [
    ["units_sha_mismatch", (p) => ({ edgesPath: null, idsPath: null })],
    ["units_sha_mismatch", (p) => ({ pins: { ...QC1_INPUT_PINS, edges: sha(p.edgesPath), ids: sha(p.idsPath) } })],
    ["edges_sha_mismatch", (p) => ({ pins: { ...QC1_INPUT_PINS, units: sha(p.unitsPath), ids: sha(p.idsPath) } })],
    ["ids_sha_mismatch", (p) => ({ pins: { ...QC1_INPUT_PINS, units: sha(p.unitsPath), edges: sha(p.edgesPath) } })],
  ];
  for (const [code, extra] of cases) {
    const paths = files();
    let calls = 0;
    await assert.rejects(runOffline({ ...paths, ...extra(paths), minGapMs: 0, caller: async () => { calls += 1; return { text: "", finishReason: "STOP" }; } }), new RegExp(code));
    assert.equal(existsSync(paths.outPath), false, code);
    assert.equal(calls, 0);
  }
  const paths = files();
  const summary = await runOffline({ ...paths, pins: { units: sha(paths.unitsPath), edges: sha(paths.edgesPath), ids: sha(paths.idsPath) }, minGapMs: 0, rankKey: "K2", caller: async () => ({ text: "{}", finishReason: "STOP" }) });
  assert.equal(summary.rows, 1, "matching pins run");
  await assert.rejects(runOffline({ ...files(), rankKey: "K9" as RankKey, caller: async () => ({ text: "{}", finishReason: "STOP" }) }), /rank_key_unknown/);
});
