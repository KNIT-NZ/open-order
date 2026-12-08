// Wide arm: the whole live SO pool with no ranked cutoff, plus one-hop closure and leaves, under its own budget.
// The default (ranked) arm is unchanged. Synthetic units and edges; the real files only when passed by path.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildPack, joinIdsEvidence, loadUnits, parseEdges, parseIds, QC1_PACK_BUDGET, QC1_WIDE_PACK_BUDGET, type PackArm, type PackUnit, type RankSignals } from "../lib/ai/qc1-pack";
import { runOffline } from "../scripts/qc1-offline-runner";

const u = (id: string, body: string, revoked = false, documentCorpus = "standing_orders"): PackUnit => ({ sectionId: id, citationLabel: id.toUpperCase(), documentCorpus, heading: null, sectionContent: body, revoked, path: [] });
const UNITS: PackUnit[] = [
  u("so-1", `(1) Subject to SO 2, the Speaker may suspend the sitting. ${"Words here. ".repeat(20)}`),
  u("so-2", `(1) The Speaker may not suspend the sitting during a vote. ${"Words here. ".repeat(20)}`),
  u("so-3", `(1) ${"The House may sit. ".repeat(20)}`),
  u("so-4", "(1) [Revoked]", true),
  u("appendix-a", "(1) In this appendix, Clerk means the Clerk of the House\nquorum means twenty"),
];
const sig = (lexicalFit: number): RankSignals => ({ lexicalFit, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 });
const SIGNALS = new Map([["so-1", sig(0.9)], ["so-2", sig(0.5)], ["so-3", sig(0.1)], ["so-4", sig(1)]]);
const EDGES = parseEdges("src_key\tdst_key\ttype\tanchor\tdst_anchor\tevidence\tconfidence\tstatus\tflags\nso-3\tappendix-a\tso_ref\t0\tnull\tP_STO_SINGLE\texact\tresolved\t-\n");

test("the default arm is unchanged: no arm and arm ranked give the same pack at the 30000 default", () => {
  assert.equal(QC1_PACK_BUDGET, 30_000);
  const plain = buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, budget: 120 });
  assert.deepEqual(buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, budget: 120, arm: "ranked" }), plain);
  assert.ok(plain.entries.filter((entry) => entry.role === "ranked").length < 3, "the ranked arm cuts off at the budget");
});

test("wide: every live pool unit in rank order, no ranked cutoff, then closure; revoked and appendix keys never ranked", () => {
  const pack = buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, budget: 1_000, arm: "wide" });
  assert.deepEqual(pack.entries.filter((entry) => entry.role === "ranked").map((entry) => entry.key), ["so-1", "so-2", "so-3"]);
  assert.deepEqual(pack.entries.filter((entry) => entry.role === "closure").map((entry) => entry.key), ["appendix-a"]);
  assert.ok(pack.tokens <= 1_000);
  assert.equal(QC1_WIDE_PACK_BUDGET, 100_000);
  assert.equal(buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, arm: "wide" }).budget, 100_000, "the wide default budget");
});

test("wide: a pool larger than the wide budget fails closed; an unknown arm fails closed", () => {
  assert.throws(() => buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, budget: 100, arm: "wide" }), /pack_wide_over_budget/);
  assert.throws(() => buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, arm: "narrow" as PackArm }), /pack_arm_unknown/);
});

test("runner: --pack wide in a dry pack sizes the whole pool; a bad arm or budget stops before output", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qc1-wide-"));
  const paths = { unitsPath: join(dir, "u.json"), rowsPath: join(dir, "r.jsonl"), signalsPath: join(dir, "s.jsonl"), outPath: join(dir, "o.jsonl") };
  writeFileSync(paths.unitsPath, JSON.stringify({ units: UNITS }));
  writeFileSync(paths.rowsPath, JSON.stringify({ id: "a", question: "q?" }));
  writeFileSync(paths.signalsPath, [...SIGNALS.entries()].map(([sectionId, signal]) => JSON.stringify({ id: "a", sectionId, ...signal })).join("\n"));
  const pins = { units: createHash("sha256").update(readFileSync(paths.unitsPath)).digest("hex"), edges: "", ids: "" };
  await runOffline({ ...paths, pins, dryPack: true, arm: "wide", budget: 1_000 });
  const record = JSON.parse(readFileSync(paths.outPath, "utf8").trim());
  assert.equal(record.pack.ranked, 3);
  assert.equal(record.pack.budget, 1_000);
  for (const extra of [{ arm: "narrow" as PackArm }, { arm: "wide" as PackArm, budget: 0 }, { arm: "wide" as PackArm, budget: 1.5 }]) {
    const outPath = join(dir, `bad-${Math.random().toString(36).slice(2)}.jsonl`);
    await assert.rejects(runOffline({ ...paths, outPath, pins, dryPack: true, ...extra }), /pack_arm_unknown|pack_budget_invalid/);
    assert.equal(existsSync(outPath), false);
  }
});

const REAL = { edges: process.env.QC1_REAL_EDGES ?? "", ids: process.env.QC1_REAL_IDS ?? "", units: process.env.QC1_REAL_UNITS ?? "" };
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const realReady = Object.values(REAL).every((path) => path !== "" && existsSync(path)) &&
  sha(REAL.edges).startsWith("d41e47d8") && sha(REAL.ids).startsWith("7f6f30e5") && sha(REAL.units).startsWith("ead09f19");

test("real files (read only, when passed by path): the wide arm packs all 438 live units under the default budget", { skip: !realReady }, () => {
  const units = loadUnits(JSON.parse(readFileSync(REAL.units, "utf8")));
  const edges = joinIdsEvidence(parseIds(readFileSync(REAL.ids, "utf8")), parseEdges(readFileSync(REAL.edges, "utf8")));
  const signals = new Map(units.map((unit) => [unit.sectionId, sig(0)] as const));
  const pack = buildPack({ question: "q", units, edges, signals, arm: "wide" });
  assert.equal(pack.entries.filter((entry) => entry.role === "ranked").length, 438);
  assert.ok(pack.tokens <= QC1_WIDE_PACK_BUDGET);
  assert.equal(Object.keys(pack.skipped).filter((reason) => reason.endsWith("_over_budget")).length, 0, "no misfit in the wide arm");
});
