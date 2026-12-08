// Runner with the rulings corpus loaded at run time: pinned bytes or fail closed before any output, rulings ranked in
// the dry pack with their ranks, zero calls. Synthetic ruling-shaped fixtures only (invented text).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { repoSrPins, runOffline } from "../scripts/qc1-offline-runner";

const MARK = "QMARKsr47";
const RULING_TEXT = "Invented ruling text: an objection is not taken during a vote";
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const ruling = (n: number, m: number, content: string) => ({
  section_key: `sr-${n}-${m}`, section_type: "ruling", citation_label: `SR ${n}/${m}`, heading: "Invented", path: [`SR ${n}/${m}`],
  content, metadata: { contentSha256: sha(content) },
});
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "qc1-sr-run-"));
  const paths = { unitsPath: join(dir, "u.json"), rowsPath: join(dir, "r.jsonl"), signalsPath: join(dir, "s.jsonl"), outPath: join(dir, "o.jsonl"), edgesPath: join(dir, "e.tsv") };
  const unit = (n: string, body: string, revoked = false) => ({ sectionId: `so-${n}`, citationLabel: `SO ${n}`, documentCorpus: "standing_orders", heading: "H", sectionContent: body, path: [], revoked });
  writeFileSync(paths.unitsPath, JSON.stringify({ units: [unit("1", "(1) The Speaker may suspend the sitting."), unit("2", "(1) A member may object."), unit("3", "(1) [Revoked]", true)] }));
  writeFileSync(paths.edgesPath, "src_key\tdst_key\ttype\tanchor\tdst_anchor\tevidence\tconfidence\tstatus\tflags\n");
  writeFileSync(paths.rowsPath, JSON.stringify({ id: "a", question: `May a member object during a vote ${MARK}?` }));
  const fit: Record<string, number> = { "so-1": 0.1, "so-2": 0.5, "so-3": 0, "sr-1-1": 0.9, "sr-1-2": 0.2 };
  writeFileSync(paths.signalsPath, Object.entries(fit).map(([sectionId, lexicalFit]) => JSON.stringify({ id: "a", sectionId, lexicalFit, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 })).join("\n"));
  const pack = Buffer.from(JSON.stringify({ rulingCount: 2, sections: [ruling(1, 1, `${RULING_TEXT} under SO 2.\n1999, Vol. 1, p. 1.`), ruling(1, 2, "Invented ruling with no order named.\n2000, Vol. 2, p. 2.")] }));
  const status = Buffer.from(JSON.stringify({ entries: { "SO 1": { status: "carried" }, "SO 2": { status: "carried" }, "SO 3": { status: "revoked", pointer: ["SO 1"] } } }));
  const refs = Buffer.from(JSON.stringify({ headings: { "TOPIC (SOs 1\u20133)": ["1", "2", "3"] }, rulings: { "1/1": { heading: "TOPIC (SOs 1\u20133)" }, "1/2": { heading: "TOPIC (SOs 1\u20133)" } } }));
  const fingerprints = Buffer.from(JSON.stringify({ rulingCount: 2, packSha256: sha(pack) }));
  const manifest = `${sha(fingerprints)}  tests/fixtures/sr-fingerprints.json\n${sha(pack)}  sr-pack.json\n`;
  const pins = { units: sha(readFileSync(paths.unitsPath)), edges: sha(readFileSync(paths.edgesPath)), ids: "" };
  return { dir, paths, pins, rulings: { pack, status, refs }, rulingsPins: { manifest, fingerprints, side: { status: sha(status), refs: sha(refs) } } };
}

test("dry pack with the rulings loaded: rulings ranked under K1 with their ranks, closure by ruling edges, zero calls, no text", async () => {
  const f = fixture();
  let calls = 0;
  const summary = await runOffline({ ...f.paths, pins: f.pins, rulings: f.rulings, rulingsPins: f.rulingsPins, dryPack: true, minGapMs: 0, caller: async () => { calls += 1; return { text: "{}", finishReason: "STOP" }; } });
  assert.equal(calls, 0);
  assert.deepEqual(summary, { rows: 1, served: 0, withheld: 0, packed: 1 });
  const out = readFileSync(f.paths.outPath, "utf8");
  const record = JSON.parse(out.trim());
  assert.equal(record.status, "dry_pack");
  assert.equal(record.pack.sr.loaded, 2);
  assert.deepEqual(record.pack.sr.packed.map((entry: { key: string; role: string; rank: number | null; via: string | null }) => [entry.key, entry.role, entry.rank, entry.via]), [
    ["sr-1-1", "ranked", 1, null], ["sr-1-2", "ranked", 3, null],
  ]);
  const so2 = record.pack.entries.find((entry: { key: string }) => entry.key === "so-2");
  assert.equal(so2.role, "closure", "the ranked ruling brings the SO it cites as closure");
  assert.ok(!out.includes(MARK), "no question text");
  assert.ok(!out.includes(RULING_TEXT), "no ruling text");
});

test("without rulings the dry-pack record has no sr block and the pool is SO only", async () => {
  const f = fixture();
  await runOffline({ ...f.paths, pins: f.pins, dryPack: true, minGapMs: 0 });
  const record = JSON.parse(readFileSync(f.paths.outPath, "utf8").trim());
  assert.equal(record.pack.sr, undefined);
  assert.ok(!record.pack.entries.some((entry: { key: string }) => entry.key.startsWith("sr-")));
});

test("a pack that does not match the manifest, or changed side files, stop the run before any output", async () => {
  for (const [name, change] of [
    ["pack byte", (f: ReturnType<typeof fixture>) => ({ rulings: { ...f.rulings, pack: Buffer.concat([f.rulings.pack, Buffer.from(" ")]) } })],
    ["manifest", (f: ReturnType<typeof fixture>) => ({ rulingsPins: { ...f.rulingsPins, manifest: f.rulingsPins.manifest.replace(sha(f.rulings.pack), "0".repeat(64)) } })],
    ["status", (f: ReturnType<typeof fixture>) => ({ rulings: { ...f.rulings, status: Buffer.from("{}") } })],
  ] as const) {
    const f = fixture();
    let calls = 0;
    await assert.rejects(runOffline({ ...f.paths, pins: f.pins, rulings: f.rulings, rulingsPins: f.rulingsPins, dryPack: true, minGapMs: 0, ...change(f), caller: async () => { calls += 1; return { text: "", finishReason: "STOP" }; } }),
      name === "status" ? /sr_status_sha_mismatch/ : /sr_pack_manifest_mismatch/, name);
    assert.equal(existsSync(f.paths.outPath), false, `${name}: no output`);
    assert.equal(calls, 0);
  }
});

test("the default pins are the repository manifest: a synthetic pack fails closed against them", async () => {
  const pins = repoSrPins();
  assert.match(pins.manifest, /\bsr-pack\.json\b/);
  const f = fixture();
  await assert.rejects(runOffline({ ...f.paths, pins: f.pins, rulings: f.rulings, dryPack: true, minGapMs: 0 }), /sr_pack_manifest_mismatch/);
  assert.equal(existsSync(f.paths.outPath), false);
});

test("command line: rulings flags must be one git dir or all three files; anything else is a usage error with no output", () => {
  const f = fixture();
  const base = ["--import", "tsx", "scripts/qc1-offline-runner.ts", "--dry-pack", "--units", f.paths.unitsPath, "--rows", f.paths.rowsPath, "--signals", f.paths.signalsPath, "--out", f.paths.outPath];
  const env = { NODE_ENV: "test" as const, PATH: process.env.PATH ?? "", TMPDIR: tmpdir(), TSX_DISABLE_CACHE: "1", NODE_DISABLE_COMPILE_CACHE: "1" };
  for (const extra of [["--sr-pack", join(f.dir, "p")], ["--sr-git-dir", f.dir, "--sr-pack", join(f.dir, "p")], ["--sr-pack", "a", "--sr-status", "b"]]) {
    const result = spawnSync(process.execPath, [...base, ...extra], { env, encoding: "utf8" });
    assert.equal(result.status, 2, extra.join(" "));
    assert.match(result.stderr, /--sr-git-dir DIR/);
    assert.equal(existsSync(f.paths.outPath), false);
  }
});
