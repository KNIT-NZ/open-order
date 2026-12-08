// Draft keep: every attempt draft (claims and evidence spans; withheld rows and repairs too) goes to the output file
// only, written 0600 inside a 0700 directory; nothing reaches stdout or stderr. Fake callers only, zero calls.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { runOffline } from "../scripts/qc1-offline-runner";

const SPAN = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";
const MARK = "QMARKkeep42";
const item = (k: string, t: string, s: string) => ({ k, t, u: "so-1", l: "(1)", s, u2: "", l2: "", s2: "" });
const GOOD = { bl: "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes.", items: [item("c", "If the Speaker suspends a sitting, the Speaker decides when it resumes.", SPAN)] };
const BADQ = { bl: GOOD.bl, items: [...GOOD.items, item("q", "This applies only on a Tuesday sitting day.", SPAN)] };
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "qc1-keep-"));
  const unitsPath = join(dir, "units.json");
  const rowsPath = join(dir, "rows.jsonl");
  const signalsPath = join(dir, "signals.jsonl");
  writeFileSync(unitsPath, JSON.stringify({ units: [
    { sectionId: "so-1", citationLabel: "SO 1", documentCorpus: "standing_orders", heading: "Resuming", sectionContent: `(1) ${SPAN}.`, path: [], revoked: false },
    { sectionId: "so-2", citationLabel: "SO 2", documentCorpus: "standing_orders", heading: "Gone", sectionContent: "(1) [Revoked]", path: [], revoked: true },
  ] }));
  writeFileSync(rowsPath, [JSON.stringify({ id: "served", question: `Who decides ${MARK}?` }), JSON.stringify({ id: "withheld", question: `Who decides again ${MARK}?` }), JSON.stringify({ id: "unparsed", question: `Third ${MARK}?` })].join("\n"));
  writeFileSync(signalsPath, ["served", "withheld", "unparsed"].map((id) => JSON.stringify({ id, sectionId: "so-1", lexicalFit: 0.5, routeFit: 0, flags: 1, searchRank: 0, dvd_match: 0 })).join("\n"));
  const pins = { units: createHash("sha256").update(readFileSync(unitsPath)).digest("hex"), edges: "", ids: "" };
  return { dir, unitsPath, rowsPath, signalsPath, pins };
}
const replies = [JSON.stringify(GOOD), JSON.stringify(BADQ), JSON.stringify(BADQ), "not json at all"];
const scripted = (): DraftCaller & { calls: number } => {
  const fn = Object.assign(async () => { const text = replies[Math.min(fn.calls, replies.length - 1)]; fn.calls += 1; return { text, finishReason: "STOP" }; }, { calls: 0 });
  return fn;
};

test("keep drafts: claims and spans of every attempt, served and withheld and repaired, in a 0600 file inside a runner-made 0700 dir", async () => {
  const paths = setup();
  const outPath = join(paths.dir, "custody", "out.jsonl");
  const writes: string[] = [];
  const original = process.stdout.write.bind(process.stdout);
  const originalErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => { writes.push(String(chunk)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { writes.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try {
    await runOffline({ ...paths, outPath, caller: scripted(), minGapMs: 0, keepDrafts: true });
  } finally {
    process.stdout.write = original;
    process.stderr.write = originalErr;
  }
  assert.equal(statSync(join(paths.dir, "custody")).mode & 0o777, 0o700, "directory created 0700");
  assert.equal(statSync(outPath).mode & 0o777, 0o600, "file 0600");
  const [served, withheld, unparsed] = readFileSync(outPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(served.status, "served");
  assert.equal(served.drafts.length, 1);
  assert.equal(served.drafts[0].task, "draft");
  assert.equal(served.drafts[0].draft.claims[0].evidence_span, SPAN);
  assert.equal(withheld.status, "withheld");
  assert.deepEqual(withheld.drafts.map((kept: { task: string }) => kept.task), ["draft", "repair"], "the repair attempt is kept too");
  assert.equal(withheld.drafts[1].draft.qualifications[0].claim, "This applies only on a Tuesday sitting day.");
  assert.equal(unparsed.drafts[0].code, "draft_parse");
  assert.deepEqual(unparsed.drafts.map((kept: { task: string }) => kept.task), ["draft", "repair"]);
  assert.equal(unparsed.drafts[0].reply, "not json at all", "an unparsed reply is kept as text");
  const logged = writes.join("");
  for (const text of [SPAN, "Tuesday", MARK, "not json"]) assert.ok(!logged.includes(text), `nothing of ${text} on stdout or stderr`);
});

test("without keep drafts: no drafts field, no span in the output, file still 0600", async () => {
  const paths = setup();
  const outPath = join(paths.dir, "out.jsonl");
  await runOffline({ ...paths, outPath, caller: scripted(), minGapMs: 0 });
  assert.equal(statSync(outPath).mode & 0o777, 0o600);
  const out = readFileSync(outPath, "utf8");
  assert.ok(!out.includes(SPAN));
  assert.ok(!out.includes("\"drafts\""));
});

test("keep drafts into an existing directory that is not 0700 stops before any output or call", async () => {
  const paths = setup();
  const open = join(paths.dir, "open");
  mkdirSync(open);
  chmodSync(open, 0o755);
  const caller = scripted();
  await assert.rejects(runOffline({ ...paths, outPath: join(open, "out.jsonl"), caller, minGapMs: 0, keepDrafts: true }), /out_dir_not_private/);
  assert.equal(existsSync(join(open, "out.jsonl")), false);
  assert.equal(caller.calls, 0);
});
