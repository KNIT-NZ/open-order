// Reserve fill: each ranked unit is admitted only with its own one-hop closure group and used defined-term leaves, and
// an unfit bundle is skipped while later ranked units are still tried. Closure and leaves never misfit. The legacy fill
// stays the library default. Synthetic units and edges; the real files only when passed by path.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildPack, joinIdsEvidence, loadUnits, parseEdges, parseIds, type PackFill, type PackResult, type PackUnit, type RankSignals } from "../lib/ai/qc1-pack";
import { runOffline } from "../scripts/qc1-offline-runner";

const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

const u = (n: string, body: string, revoked = false): PackUnit => ({ sectionId: `so-${n}`, citationLabel: `SO ${n}`, documentCorpus: "standing_orders", heading: null, sectionContent: body, revoked, path: [] });
const pad = (words: number) => " filler".repeat(words);
const UNITS: PackUnit[] = [
  u("3", "(1) In these Standing Orders,\u2014\nClerk means the Clerk of the House\nquorum means twenty members"),
  u("10", `(1) Subject to SO 11, the Clerk may suspend the reading.${pad(40)}`),
  u("11", `(1) The Speaker may not suspend the sitting during a vote.${pad(40)}`),
  u("12", `(1) A very long order.${pad(400)}`),
  u("13", `(1) A member may speak about the quorum.${pad(40)}`),
  u("14", "(1) [Revoked]", true),
];
const sig = (lexicalFit: number): RankSignals => ({ lexicalFit, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 });
const SIGNALS = new Map([["so-10", sig(0.9)], ["so-12", sig(0.8)], ["so-13", sig(0.7)], ["so-11", sig(0.1)], ["so-3", sig(0)], ["so-14", sig(1)]]);
const EDGE_TSV = [
  "src_key\tdst_key\ttype\tanchor\tdst_anchor\tevidence\tconfidence\tstatus\tflags",
  "so-10\tso-11\tqualified_by\t0\tnull\tQ_SUBJECT_TO\theuristic\tresolved\t-",
  "so-10\tso-3\tdefined_term\t0\t1\tdt:clerk\theuristic\tresolved\t-",
  "so-13\tso-3\tdefined_term\t0\t2\tdt:quorum\theuristic\tresolved\t-",
].join("\n");
const EDGES = parseEdges(EDGE_TSV);
const pack = (budget: number, fill?: PackFill) => buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, budget, ...(fill ? { fill } : {}) });
const roles = (result: PackResult) => result.entries.map((entry) => `${entry.key}:${entry.role}`);
const misfits = (result: PackResult) => Object.entries(result.skipped).filter(([reason]) => reason.endsWith("_over_budget")).reduce((sum, [, count]) => sum + count, 0);

test("legacy stays the library default: it stops at the first unfit ranked unit, and closure can misfit", () => {
  for (const budget of [80, 120, 300]) assert.deepEqual(pack(budget), pack(budget, "legacy"));
  const tight = pack(120, "legacy");
  assert.deepEqual(roles(tight), ["so-10:ranked", "so-3#1-1:defined_term"]);
  assert.equal(tight.skipped.closure_group_over_budget, 1, "the closure of so-10 misfits");
  const stopped = pack(300, "legacy");
  assert.deepEqual(roles(stopped), ["so-10:ranked", "so-11:closure", "so-3#1-1:defined_term"], "so-12 does not fit, so so-13 is never tried");
});

test("reserve: a ranked unit enters only with its closure group and used leaves", () => {
  const tight = pack(120, "reserve");
  assert.deepEqual(roles(tight), ["so-13:ranked", "so-3#2-2:defined_term"], "so-10 does not fit with its closure, so it is skipped whole");
  assert.equal(misfits(tight), 0);
  const roomy = pack(200, "reserve");
  assert.deepEqual(roles(roomy), ["so-10:ranked", "so-11:closure", "so-3#1-1:defined_term"]);
  for (const budget of [40, 80, 120, 160, 200, 250, 300, 350, 400, 1000]) {
    const result = pack(budget, "reserve");
    assert.equal(misfits(result), 0, `no closure or leaf misfit at ${budget}`);
    assert.ok(result.tokens <= budget);
    if (result.entries.some((entry) => entry.key === "so-10")) assert.ok(result.entries.some((entry) => entry.key === "so-11"), "so-10 never enters without its closure");
  }
});

test("reserve: an unfit bundle is skipped and later ranked units are still tried", () => {
  const result = pack(300, "reserve");
  assert.deepEqual(roles(result), ["so-10:ranked", "so-13:ranked", "so-11:closure", "so-3#1-1:defined_term", "so-3#2-2:defined_term"]);
  assert.equal(result.skipped.ranked_unfit_skipped, 2, "so-12, then so-3 at the tail");
  assert.equal(result.tokens, 294);
});

test("reserve: deterministic, the wide arm ignores it, and an unknown fill fails closed", () => {
  assert.deepEqual(pack(300, "reserve"), pack(300, "reserve"));
  const wide = (fill?: PackFill) => buildPack({ question: "q", units: UNITS, edges: EDGES, signals: SIGNALS, arm: "wide", ...(fill ? { fill } : {}) });
  assert.deepEqual(wide("reserve"), wide());
  assert.throws(() => pack(300, "greedy" as PackFill), /pack_fill_unknown/);
});

test("runner: the ranked arm uses the reserve fill by default; legacy on request; an unknown fill fails closed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qc1-fill-"));
  const paths = { unitsPath: join(dir, "u.json"), rowsPath: join(dir, "r.jsonl"), signalsPath: join(dir, "s.jsonl"), edgesPath: join(dir, "e.tsv") };
  writeFileSync(paths.unitsPath, JSON.stringify({ units: UNITS }));
  writeFileSync(paths.rowsPath, JSON.stringify({ id: "a", question: "q?" }));
  writeFileSync(paths.signalsPath, [...SIGNALS.entries()].map(([sectionId, signal]) => JSON.stringify({ id: "a", sectionId, ...signal })).join("\n"));
  writeFileSync(paths.edgesPath, EDGE_TSV);
  const pins = { units: sha(paths.unitsPath), edges: sha(paths.edgesPath), ids: "" };
  const run = async (fill?: PackFill) => {
    const outPath = join(dir, `out-${fill ?? "default"}.jsonl`);
    await runOffline({ ...paths, outPath, pins, dryPack: true, budget: 120, ...(fill ? { fill } : {}) });
    return JSON.parse(readFileSync(outPath, "utf8").trim()).pack;
  };
  const byDefault = await run();
  assert.deepEqual(byDefault, await run("reserve"));
  assert.equal(byDefault.misfits, 0);
  assert.deepEqual(byDefault.entries.map((entry: { key: string }) => entry.key), ["so-13", "so-3#2-2"]);
  const legacy = await run("legacy");
  assert.equal(legacy.misfits, 1);
  await assert.rejects(runOffline({ ...paths, outPath: join(dir, "bad.jsonl"), pins, dryPack: true, fill: "greedy" as PackFill }), /pack_fill_unknown/);
});

const REAL = { edges: process.env.QC1_REAL_EDGES ?? "", ids: process.env.QC1_REAL_IDS ?? "", units: process.env.QC1_REAL_UNITS ?? "" };
const realReady = Object.values(REAL).every((path) => path !== "" && existsSync(path)) &&
  sha(REAL.edges).startsWith("d41e47d8") && sha(REAL.ids).startsWith("7f6f30e5") && sha(REAL.units).startsWith("ead09f19");

test("real files (read only, when passed by path): reserve fill has no closure or leaf misfit at 30000; legacy has many", { skip: !realReady }, () => {
  const units = loadUnits(JSON.parse(readFileSync(REAL.units, "utf8")));
  const edges = joinIdsEvidence(parseIds(readFileSync(REAL.ids, "utf8")), parseEdges(readFileSync(REAL.edges, "utf8")));
  const signals = new Map(units.map((unit, index) => [unit.sectionId, sig((index * 37) % 101 / 100)] as const));
  const reserve = buildPack({ question: "q", units, edges, signals, fill: "reserve" });
  const legacy = buildPack({ question: "q", units, edges, signals });
  assert.equal(misfits(reserve), 0);
  assert.ok(reserve.tokens <= 30_000);
  assert.ok(misfits(legacy) > 0);
});
