// Offline runner: synthetic units, rows and signals files; a fake injected caller; output only to the given path.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { readRows, runOffline } from "../scripts/qc1-offline-runner";

// Synthetic inputs carry their own sha256 pins; the runner checks every given file against them.
const shaOf = (path?: string | null) => (path ? createHash("sha256").update(readFileSync(path)).digest("hex") : "");
const pinsOf = (paths: { unitsPath: string; edgesPath?: string | null; idsPath?: string | null }) => ({ units: shaOf(paths.unitsPath), edges: shaOf(paths.edgesPath), ids: shaOf(paths.idsPath) });

const SPAN = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";
const MARK = "QMARK7f3a";
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "qc1-runner-"));
  const unitsPath = join(dir, "units.json");
  const rowsPath = join(dir, "rows.jsonl");
  const signalsPath = join(dir, "signals.jsonl");
  writeFileSync(unitsPath, JSON.stringify({ packSha256: "synthetic", units: [
    { sectionId: "so-1", citationLabel: "SO 1", documentCorpus: "standing_orders", heading: "Resuming", sectionContent: `(1) ${SPAN}.`, path: [], revoked: false },
    { sectionId: "so-2", citationLabel: "SO 2", documentCorpus: "standing_orders", heading: "Gone", sectionContent: "(1) [Revoked]", path: [], revoked: true },
  ] }));
  writeFileSync(rowsPath, [
    JSON.stringify({ id: "r1", question: `Who decides when a suspended sitting resumes ${MARK}?` }),
    JSON.stringify({ id: "r2", question: `A row with no signals ${MARK}?` }),
  ].join("\n"));
  writeFileSync(signalsPath, `${JSON.stringify({ id: "r1", sectionId: "so-1", lexicalFit: 0.5, routeFit: 0, flags: 1, searchRank: 0, dvd_match: 0 })}\n`);
  return { dir, unitsPath, rowsPath, signalsPath, outPath: join(dir, "out.jsonl") };
}
const draft = { bl: "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes.", items: [
  { k: "c", t: "If the Speaker suspends a sitting, the Speaker decides when it resumes.", u: "so-1", l: "(1)", s: SPAN, u2: "", l2: "", s2: "" },
] };

test("the runner writes only to the output path, logs no question or answer text, and never writes a span", async () => {
  const paths = setup();
  let calls = 0;
  const caller: DraftCaller = async () => { calls += 1; return { text: JSON.stringify(draft), finishReason: "STOP" }; };
  const before = readdirSync(paths.dir).sort();
  const writes: string[] = [];
  const original = process.stdout.write.bind(process.stdout);
  const originalErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => { writes.push(String(chunk)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { writes.push(String(chunk)); return true; }) as typeof process.stderr.write;
  let summary;
  try {
    summary = await runOffline({ ...paths, pins: pinsOf(paths), caller });
  } finally {
    process.stdout.write = original;
    process.stderr.write = originalErr;
  }
  assert.deepEqual(summary, { rows: 2, served: 1, withheld: 1 });
  assert.equal(calls, 1, "a row without signals makes no call");
  assert.ok(!writes.join("").includes(MARK), "no question text on stdout or stderr");
  assert.ok(!writes.join("").includes("Speaker"), "no answer text on stdout or stderr");
  assert.deepEqual(readdirSync(paths.dir).sort(), [...before, "out.jsonl"].sort(), "only the output file is created");
  const lines = readFileSync(paths.outPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines[0].status, "served");
  assert.equal(lines[1].status, "withheld");
  assert.equal(lines[1].code, "rank_signals_missing");
  const out = readFileSync(paths.outPath, "utf8");
  assert.ok(!out.includes(SPAN), "evidence spans are never persisted");
  assert.ok(!out.includes(MARK), "the question is not echoed into the output records");
  assert.ok(!out.includes("so-2"), "the revoked unit never enters a pack");
});

test("an existing output path stops the run before anything is written", async () => {
  const paths = setup();
  writeFileSync(paths.outPath, "keep");
  await assert.rejects(runOffline({ ...paths, pins: pinsOf(paths), caller: async () => ({ text: "{}", finishReason: "STOP" }) }), /EEXIST/);
  assert.equal(readFileSync(paths.outPath, "utf8"), "keep");
});

test("rows: JSON lines or a JSON array; a row without id or question fails closed", () => {
  assert.deepEqual(readRows("[{\"id\":\"a\",\"question\":\"q\"}]"), [{ id: "a", question: "q" }]);
  assert.deepEqual(readRows("{\"row_id\":\"b\",\"question\":\"q\"}\n"), [{ id: "b", question: "q" }]);
  assert.throws(() => readRows("{\"id\":\"c\"}"), /rows_row_unreadable/);
});

// The ids file header exactly as shipped: src_key, dst_key, type, flags (tab separated, LF).
const IDS_HEADER = "src_key\tdst_key\ttype\tflags";
const EDGES_HEADER = "src_key\tdst_key\ttype\tanchor\tdst_anchor\tevidence\tconfidence\tstatus\tflags";
function idsSetup() {
  const paths = setup();
  const units = JSON.parse(readFileSync(paths.unitsPath, "utf8")) as { units: unknown[] };
  units.units.push({ sectionId: "so-6", citationLabel: "SO 6", documentCorpus: "standing_orders", heading: "Linked", sectionContent: "(1) The Speaker may also adjourn the House.", path: [], revoked: false });
  writeFileSync(paths.unitsPath, JSON.stringify(units));
  writeFileSync(paths.signalsPath, [
    JSON.stringify({ id: "r1", sectionId: "so-1", lexicalFit: 0.5, routeFit: 0, flags: 1, searchRank: 0, dvd_match: 0 }),
    JSON.stringify({ id: "r1", sectionId: "so-6", lexicalFit: 0, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 }),
  ].join("\n"));
  writeFileSync(paths.rowsPath, JSON.stringify({ id: "r1", question: `Who decides ${MARK}?` }));
  const idsPath = join(paths.dir, "ids.tsv");
  const edgesPath = join(paths.dir, "edges.tsv");
  writeFileSync(idsPath, `${IDS_HEADER}\nso-1\tso-6\tqualified_by\t-\n`);
  writeFileSync(edgesPath, `${EDGES_HEADER}\nso-1\tso-6\tqualified_by\t0\tnull\tQ_SUBJECT_TO\theuristic\tresolved\t-\n`);
  return { ...paths, idsPath, edgesPath };
}
const fake: DraftCaller = async () => ({ text: JSON.stringify(draft), finishReason: "STOP" });

test("--ids takes the ids file with its exact header; the same file passed as --edges fails closed with edges_is_ids_file", async () => {
  const paths = idsSetup();
  await assert.rejects(runOffline({ ...paths, edgesPath: paths.idsPath, caller: fake }), /edges_is_ids_file/);
  await assert.rejects(runOffline({ ...paths, outPath: join(paths.dir, "b.jsonl"), idsPath: paths.idsPath, edgesPath: null, caller: fake }), /ids_without_edges/);
  await assert.rejects(runOffline({ ...paths, outPath: join(paths.dir, "c.jsonl"), idsPath: paths.edgesPath, caller: fake }), /ids_header/);
  const summary = await runOffline({ ...paths, pins: pinsOf(paths), outPath: join(paths.dir, "d.jsonl"), idsPath: paths.idsPath, caller: fake });
  assert.equal(summary.rows, 1);
  const record = JSON.parse(readFileSync(join(paths.dir, "d.jsonl"), "utf8").trim());
  assert.ok(record.pack.entries.some((entry: { key: string; role: string }) => entry.key === "so-6"), "so-6 is ranked or reached through the ids edge");
});

const REAL = { edges: process.env.QC1_REAL_EDGES ?? "", ids: process.env.QC1_REAL_IDS ?? "", units: process.env.QC1_REAL_UNITS ?? "" };
const realSha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const realReady = Object.values(REAL).every((path) => path !== "" && existsSync(path)) &&
  realSha(REAL.edges).startsWith("d41e47d8") && realSha(REAL.ids).startsWith("7f6f30e5") && realSha(REAL.units).startsWith("ead09f19");

test("real files (read only, when passed by path): the runner reads --edges and --ids; ids as --edges fails closed", { skip: !realReady }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "qc1-runner-real-"));
  const units = (JSON.parse(readFileSync(REAL.units, "utf8")) as { units: Array<{ sectionId: string }> }).units;
  const rowsPath = join(dir, "rows.jsonl");
  const signalsPath = join(dir, "signals.jsonl");
  writeFileSync(rowsPath, JSON.stringify({ id: "r1", question: `Synthetic row ${MARK}` }));
  writeFileSync(signalsPath, units.map((unit) => JSON.stringify({ id: "r1", sectionId: unit.sectionId, lexicalFit: unit.sectionId === "so-275" ? 1 : 0, routeFit: 0, flags: 0, searchRank: 0, dvd_match: 0 })).join("\n"));
  let calls = 0;
  const caller: DraftCaller = async () => { calls += 1; return { text: "{}", finishReason: "STOP" }; };
  const base = { unitsPath: REAL.units, rowsPath, signalsPath, caller, minGapMs: 0 };
  await assert.rejects(runOffline({ ...base, outPath: join(dir, "a.jsonl"), edgesPath: REAL.ids }), /edges_is_ids_file/);
  const summary = await runOffline({ ...base, outPath: join(dir, "b.jsonl"), edgesPath: REAL.edges, idsPath: REAL.ids });
  assert.equal(summary.rows, 1);
  assert.ok(calls >= 1 && calls <= 2, "a fake caller: one draft plus at most one repair");
  const record = JSON.parse(readFileSync(join(dir, "b.jsonl"), "utf8").trim());
  assert.equal(record.pack.entries[0].key, "so-275");
  assert.ok(record.pack.tokens <= 30_000);
  assert.ok(!readFileSync(join(dir, "b.jsonl"), "utf8").includes(MARK));
});
