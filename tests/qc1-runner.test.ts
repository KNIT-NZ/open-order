// Offline runner: synthetic units, rows and signals files; a fake injected caller; output only to the given path.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { readRows, runOffline } from "../scripts/qc1-offline-runner";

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
  writeFileSync(signalsPath, `${JSON.stringify({ id: "r1", sectionId: "so-1", lexicalFit: 0.5, routeFit: 0, flags: 1, searchRank: 0 })}\n`);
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
    summary = await runOffline({ ...paths, caller });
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
  await assert.rejects(runOffline({ ...paths, caller: async () => ({ text: "{}", finishReason: "STOP" }) }), /EEXIST/);
  assert.equal(readFileSync(paths.outPath, "utf8"), "keep");
});

test("rows: JSON lines or a JSON array; a row without id or question fails closed", () => {
  assert.deepEqual(readRows("[{\"id\":\"a\",\"question\":\"q\"}]"), [{ id: "a", question: "q" }]);
  assert.deepEqual(readRows("{\"row_id\":\"b\",\"question\":\"q\"}\n"), [{ id: "b", question: "q" }]);
  assert.throws(() => readRows("{\"id\":\"c\"}"), /rows_row_unreadable/);
});
