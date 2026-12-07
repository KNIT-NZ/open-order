// Rank pool P0: every live Standing Orders unit by key (so-<n> and lettered so-<n><letters>), appendix keys excluded,
// revoked units dropped, unknown key shapes fail closed. Synthetic units; the real units file only when passed by path.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadUnits, poolUnits, rankPool, SO_KEY, type PackUnit, type RankSignals } from "../lib/ai/qc1-pack";
import { runOffline } from "../scripts/qc1-offline-runner";

const u = (sectionId: string, citationLabel: string, revoked = false, documentCorpus = "standing_orders"): PackUnit => ({
  sectionId, citationLabel, documentCorpus, heading: null, sectionContent: "(1) Text.", revoked, path: [],
});
const UNITS: PackUnit[] = [
  u("so-1", "SO 1"), u("so-2", "SO 2"), u("so-14a", "SO 14A"), u("so-38a", "SO 38A"), u("so-39aa", "SO 39AA"),
  u("so-135", "SO 135", true), u("so-14b", "SO 14B", true),
  u("appendix-a-table-1-row-2", "Appendix A"), u("appendix-b-cl-15", "Appendix B cl 15", true),
  u("sr-1", "SR 1/2026", false, "speakers_rulings"),
];
const sig = (lexicalFit: number): RankSignals => ({ lexicalFit, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 });
const signalsFor = (units: readonly PackUnit[]) => new Map(units.map((unit) => [unit.sectionId, sig(0)] as const));

test("the pool keeps plain and lettered SOs, drops revoked ones, and excludes appendix and other-corpus keys (count on a synthetic fixture)", () => {
  const pool = poolUnits(UNITS).map((unit) => unit.sectionId);
  assert.deepEqual(pool, ["so-1", "so-2", "so-14a", "so-38a", "so-39aa"]);
  assert.equal(pool.length, 5);
  assert.ok(pool.includes("so-14a"), "a lettered SO is kept");
  assert.ok(!pool.some((key) => key.startsWith("appendix-")), "a non-SO prefix is excluded");
  assert.ok(!pool.includes("so-135") && !pool.includes("so-14b"), "revoked units stay dropped");
});

test("key shape: so-<n> and so-<n> with one or two lower-case letters; nothing else", () => {
  for (const key of ["so-1", "so-414", "so-14a", "so-39aa"]) assert.ok(SO_KEY.test(key), key);
  for (const key of ["so-14A", "SO-14", "so-", "so-14abc", "so-14-a", "s.o.-14", "so-a14"]) assert.ok(!SO_KEY.test(key), key);
});

test("unknown key shapes in the Standing Orders corpus fail closed, in the pool and in the runner before any output", async () => {
  for (const key of ["so-14A", "so-12-x", "s-o-5", "sr-9"]) {
    assert.throws(() => poolUnits([...UNITS, u(key, "SO ?")]), /units_unknown_key_shape/, key);
    assert.throws(() => rankPool("q", [...UNITS, u(key, "SO ?")], signalsFor(UNITS)), /units_unknown_key_shape/, key);
  }
  const dir = mkdtempSync(join(tmpdir(), "qc1-pool-"));
  const paths = { unitsPath: join(dir, "u.json"), rowsPath: join(dir, "r.jsonl"), signalsPath: join(dir, "s.jsonl"), outPath: join(dir, "o.jsonl") };
  writeFileSync(paths.unitsPath, JSON.stringify({ units: [...UNITS, u("so-12-x", "SO 12")] }));
  writeFileSync(paths.rowsPath, JSON.stringify({ id: "a", question: "q?" }));
  writeFileSync(paths.signalsPath, JSON.stringify({ id: "a", sectionId: "so-1", lexicalFit: 0, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 }));
  let calls = 0;
  await assert.rejects(runOffline({ ...paths, caller: async () => { calls += 1; return { text: "", finishReason: "STOP" }; } }), /units_unknown_key_shape/);
  assert.equal(existsSync(paths.outPath), false, "no output is written");
  assert.equal(calls, 0);
});

test("explicit match accepts lettered keys: Standing Order 14A and SO 39aa rank first", () => {
  const signals = signalsFor(poolUnits(UNITS));
  assert.equal(rankPool("What does Standing Order 14A say?", UNITS, signals)[0].unit.sectionId, "so-14a");
  assert.equal(rankPool("Read SO 39aa please", UNITS, signals)[0].unit.sectionId, "so-39aa");
  assert.equal(rankPool("Read SO 14 please", UNITS, signals)[0].unit.sectionId, "so-1", "SO 14 is not so-14a; no match, so code-unit order");
});

const REAL_UNITS = process.env.QC1_REAL_UNITS ?? "";
const realReady = REAL_UNITS !== "" && existsSync(REAL_UNITS) &&
  createHash("sha256").update(readFileSync(REAL_UNITS)).digest("hex") === "ead09f1977fa9194dce88b3adae02ac622879cf7be0f172d517a9aeab5d92d66";

test("real units v2 (read only, when passed by path): the pool is the 438 live SO units, 25 of them lettered", { skip: !realReady }, () => {
  const pool = poolUnits(loadUnits(JSON.parse(readFileSync(REAL_UNITS, "utf8"))));
  assert.equal(pool.length, 438);
  assert.equal(pool.filter((unit) => /[a-z]$/.test(unit.sectionId)).length, 25);
});
