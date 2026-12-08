// Dry pack: every row pack is built and sized, and no model call is made. Synthetic data; the real files only when
// passed by path (sha-checked), and then through the command line with a stripped environment.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runOffline } from "../scripts/qc1-offline-runner";

const MARK = "SYNTHMARK0001";
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
function files() {
  const dir = mkdtempSync(join(tmpdir(), "dry-pack-test-"));
  const paths = { unitsPath: join(dir, "u.json"), rowsPath: join(dir, "r.jsonl"), signalsPath: join(dir, "s.jsonl"), outPath: join(dir, "o.jsonl"), edgesPath: join(dir, "e.tsv") };
  const unit = (n: string, body: string, revoked = false) => ({ sectionId: `so-${n}`, citationLabel: `Example Clause ${n}`, documentCorpus: "standing_orders", heading: "Synthetic heading", sectionContent: body, path: [], revoked });
  writeFileSync(paths.unitsPath, JSON.stringify({ units: [
    unit("1", "(1) Synthetic clause alpha text, qualified by example clause two."), unit("2", "(1) Synthetic clause beta text for the qualifier."),
    unit("3", `(1) ${"Invented padding sentence here. ".repeat(30)}`), unit("4", "(1) Invented inactive entry", true),
  ] }));
  writeFileSync(paths.rowsPath, [JSON.stringify({ id: "test-row-0001", question: `Synthetic question one ${MARK}?` }), JSON.stringify({ id: "test-row-0002", question: `Synthetic question two ${MARK}?` })].join("\n"));
  writeFileSync(paths.signalsPath, ["1", "2", "3", "4"].map((n) => JSON.stringify({ id: "test-row-0001", sectionId: `so-${n}`, lexicalFit: n === "1" ? 1 : 0, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 })).join("\n"));
  writeFileSync(paths.edgesPath, "src_key\tdst_key\ttype\tanchor\tdst_anchor\tevidence\tconfidence\tstatus\tflags\nso-1\tso-2\tqualified_by\t0\tnull\tsynthetic_evidence_0001\tsynthetic_confidence\tresolved\t-\n");
  return { ...paths, pins: { units: sha(paths.unitsPath), edges: sha(paths.edgesPath), ids: "" } };
}

test("dry pack: one size record per row, zero calls, with or without a caller", async () => {
  for (const withCaller of [true, false]) {
    const paths = files();
    let calls = 0;
    const summary = await runOffline({ ...paths, dryPack: true, minGapMs: 0, ...(withCaller ? { caller: async () => { calls += 1; return { text: "{}", finishReason: "STOP" }; } } : {}) });
    assert.equal(calls, 0);
    assert.deepEqual(summary, { rows: 2, served: 0, withheld: 1, packed: 1 });
    const out = readFileSync(paths.outPath, "utf8");
    const [a, b] = out.trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(a.status, "dry_pack");
    assert.deepEqual(Object.keys(a.pack).sort(), ["budget", "closure", "entries", "leaves", "misfit_reasons", "misfits", "ranked", "skipped", "tokens", "units"]);
    assert.equal(a.pack.units, 3);
    assert.equal(a.pack.ranked, 2, "the reserve fill admits so-1 with its closure group, then so-3");
    assert.equal(a.pack.closure, 1, "so-2 enters as the closure of so-1 and is not added again as ranked");
    assert.equal(a.pack.ranked + a.pack.closure + a.pack.leaves, a.pack.units);
    assert.equal(a.pack.misfits, 0);
    assert.equal(b.status, "withheld");
    assert.equal(b.code, "rank_signals_missing");
    assert.ok(!out.includes(MARK), "no question text");
    assert.ok(!out.includes("Synthetic clause alpha"), "no unit text");
  }
});

test("a live run without a caller fails closed before any output", async () => {
  const paths = files();
  await assert.rejects(runOffline({ ...paths, minGapMs: 0 }), /caller_missing/);
  assert.equal(existsSync(paths.outPath), false);
});

// Opt-in: the real files run only when the environment supplies a directory and their sha256 hashes (comma-separated,
// in the order units, edges, ids). Each file is found in the directory by its hash, so no name or hash is fixed here.
function realFiles(): { edges: string; ids: string; units: string } | null {
  const dir = process.env.QC1_DRY_PACK_REAL_DIR ?? "";
  const hashes = (process.env.QC1_DRY_PACK_REAL_SHA256S ?? "").split(",").map((hash) => hash.trim().toLowerCase()).filter((hash) => hash !== "");
  if (dir === "" || hashes.length !== 3 || !existsSync(dir)) return null;
  const byHash = new Map<string, string>();
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isFile()) byHash.set(sha(path), path);
  }
  const [units, edges, ids] = hashes.map((hash) => byHash.get(hash) ?? "");
  return units !== "" && edges !== "" && ids !== "" ? { edges, ids, units } : null;
}
const found = realFiles();
const REAL = found ?? { edges: "", ids: "", units: "" };
const realReady = found !== null;

test("real files (read only, when passed by path): the command line dry pack runs with a stripped environment", { skip: !realReady }, () => {
  const dir = mkdtempSync(join(tmpdir(), "dry-pack-real-test-"));
  const units = (JSON.parse(readFileSync(REAL.units, "utf8")) as { units: Array<{ sectionId: string }> }).units;
  const rowsPath = join(dir, "rows.jsonl");
  const signalsPath = join(dir, "signals.jsonl");
  const outPath = join(dir, "out.jsonl");
  writeFileSync(rowsPath, JSON.stringify({ id: "test-row-0003", question: `Synthetic question three ${MARK}` }));
  writeFileSync(signalsPath, units.map((unit, index) => JSON.stringify({ id: "test-row-0003", sectionId: unit.sectionId, lexicalFit: (index * 37 % 101) / 100, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 })).join("\n"));
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/qc1-offline-runner.ts", "--dry-pack", "--units", REAL.units, "--rows", rowsPath, "--signals", signalsPath, "--edges", REAL.edges, "--ids", REAL.ids, "--out", outPath], {
    env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", TMPDIR: tmpdir(), TSX_DISABLE_CACHE: "1", NODE_DISABLE_COMPILE_CACHE: "1" }, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "rows=1 packed=1\n");
  const record = JSON.parse(readFileSync(outPath, "utf8").trim());
  assert.equal(record.status, "dry_pack");
  assert.ok(record.pack.tokens <= record.pack.budget);
});
