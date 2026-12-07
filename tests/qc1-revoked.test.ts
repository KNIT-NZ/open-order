// Revoked exclusion does not depend on the units file shape: metadata marker, row field or heading. A Standing Orders
// units set with no revoked unit at all fails closed (units_revoked_marker_missing) and never widens the pool.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildPack, loadUnits, poolUnits, rankPool, requireRevokedMarker, type PackUnit, type RankSignals } from "../lib/ai/qc1-pack";
import { runOffline } from "../scripts/qc1-offline-runner";

const PACK_URL = new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url);
const PACK_BYTES = readFileSync(PACK_URL);
const PACK_JSON = JSON.parse(PACK_BYTES.toString("utf8")) as { sections: Array<Record<string, unknown>> };
const REVOKED_KEYS = ["appendix-b-cl-15", "appendix-b-cl-19", "so-135", "so-136", "so-150", "so-208", "so-265", "so-282", "so-283"];
const revokedOf = (units: readonly PackUnit[]) => units.filter((unit) => unit.revoked).map((unit) => unit.sectionId).sort();
const camel = (row: Record<string, unknown>, heading: unknown) => ({
  sectionId: row.section_key, citationLabel: row.citation_label, documentCorpus: "standing_orders", heading, sectionContent: row.content, path: row.path,
});
const zero = (units: readonly PackUnit[]) => new Map<string, RankSignals>(units.map((unit) => [unit.sectionId, { lexicalFit: 0, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 }]));

test("pinned pack file: loadUnits marks exactly the 9 revoked units", () => {
  assert.equal(createHash("sha256").update(PACK_BYTES).digest("hex"), "de5d3bc85b9b042e2b57de3e8e31feef585c5d33aa67b6395b4caf9b92350155");
  const units = loadUnits(PACK_JSON);
  assert.equal(units.length, 561);
  const revoked = new Set(revokedOf(units));
  assert.equal(revoked.size, 9);
  assert.deepEqual([...revoked], REVOKED_KEYS);
  assert.doesNotThrow(() => requireRevokedMarker(units));
  assert.equal(poolUnits(units).length, 438);
});

test("camel rows of the same sections with no revoked field: the heading marks the same 9", () => {
  const units = loadUnits(PACK_JSON.sections.map((row) => camel(row, row.heading)));
  assert.deepEqual(revokedOf(units), REVOKED_KEYS);
  const pool = poolUnits(units).map((unit) => unit.sectionId);
  assert.equal(pool.length, 438);
  assert.ok(!pool.includes("so-135"));
});

test("camel rows with no revoked field and no heading: the build fails closed, never a pool with so-135", () => {
  const units = loadUnits(PACK_JSON.sections.map((row) => camel(row, null)));
  assert.equal(revokedOf(units).length, 0);
  assert.throws(() => requireRevokedMarker(units), /units_revoked_marker_missing/);
  assert.throws(() => rankPool("q", units, zero(units)), /units_revoked_marker_missing/);
  assert.throws(() => buildPack({ question: "q", units, edges: [], signals: zero(units) }), /units_revoked_marker_missing/);
});

test("runner: units with no revoked marker stop the run before any output or call", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qc1-revoked-"));
  const paths = { unitsPath: join(dir, "u.json"), rowsPath: join(dir, "r.jsonl"), signalsPath: join(dir, "s.jsonl"), outPath: join(dir, "o.jsonl") };
  writeFileSync(paths.unitsPath, JSON.stringify({ units: [{ sectionId: "so-1", citationLabel: "SO 1", documentCorpus: "standing_orders", heading: "H", sectionContent: "(1) Text.", path: [] }] }));
  writeFileSync(paths.rowsPath, JSON.stringify({ id: "a", question: "q?" }));
  writeFileSync(paths.signalsPath, JSON.stringify({ id: "a", sectionId: "so-1", lexicalFit: 0, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 }));
  let calls = 0;
  await assert.rejects(runOffline({ ...paths, caller: async () => { calls += 1; return { text: "", finishReason: "STOP" }; } }), /units_revoked_marker_missing/);
  assert.equal(existsSync(paths.outPath), false);
  assert.equal(calls, 0);
});

const REAL_UNITS = process.env.QC1_REAL_UNITS ?? "";
const realReady = REAL_UNITS !== "" && existsSync(REAL_UNITS) &&
  createHash("sha256").update(readFileSync(REAL_UNITS)).digest("hex") === "ead09f1977fa9194dce88b3adae02ac622879cf7be0f172d517a9aeab5d92d66";

test("real units v2 (read only, when passed by path): the same 9 revoked, pool 438", { skip: !realReady }, () => {
  const units = loadUnits(JSON.parse(readFileSync(REAL_UNITS, "utf8")));
  assert.deepEqual(revokedOf(units), REVOKED_KEYS);
  assert.equal(poolUnits(units).length, 438);
});
