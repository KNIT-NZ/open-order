// Rows recorded from the bundled snapshot at build time. Invented text only, in a temporary folder.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { after } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { EXPECTED_SNAPSHOT } from "../lib/corpus/expected-snapshot";
import { openRecordedReads, recordReads } from "../lib/corpus/recorded-reads";
import type { PackSection } from "../lib/corpus/speakers-rulings-pack";

const root = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "recorded-reads-"));
cpSync(resolve(root, "infra/sql"), join(dir, "infra/sql"), { recursive: true });
mkdirSync(join(dir, "data/corpus-snapshot"), { recursive: true });
process.chdir(dir);

const holder = globalThis as { __openOrderCorpusSnapshot?: PGlite };
const PIN = "ab".repeat(32);
const load = async () => ({
  S: await import("../lib/corpus/snapshot-db"),
  C: await import("../lib/v13/corpus"),
  E: await import("../lib/edition-facts"),
});

async function fresh() {
  const { S, E } = await load();
  await holder.__openOrderCorpusSnapshot?.close();
  holder.__openOrderCorpusSnapshot = undefined;
  S.resetRecordedReadsForTest();
  E.resetEditionFactsCacheForTest();
}

after(async () => {
  await fresh();
  process.chdir(root);
  rmSync(dir, { recursive: true, force: true });
});

function sections(prefix: string, count: number, chunks: number): PackSection[] {
  return Array.from({ length: count }, (_, i) => {
    const content = "The warden lights harbour lamp " + (i + 1) + " at dusk.";
    return {
      section_key: prefix + i, section_type: "standing_order", citation_label: prefix + " " + (i + 1), ordinal: i + 1,
      path: ["Harbour", "Lamps"], heading: "Lamp " + (i + 1), content, source_url: i % 2 ? "https://example.invalid/" + i : null,
      metadata: { sectionHeading: "Lamps", nested: { list: [1, "two", null] } },
      draftChunks: Array.from({ length: i === 0 ? chunks - (count - 1) : 1 }, (_, chunkIndex) => ({ chunkIndex, tokenCountEst: 9, content })),
    };
  });
}

test("recorded reads come back unchanged and only for the snapshot they were made from", async () => {
  const snapshot = Buffer.from("invented snapshot");
  const rows = [{ a: "text", b: null, c: 3, d: true, e: ["x"], f: { g: 1.5 }, at: new Date("2026-01-02T03:04:05.678Z") }];
  const recorder = recordReads(async () => ({ rows: structuredClone(rows) }));
  await recorder.query("select lamps");
  await recorder.query("select lamp $1", ["one"]);
  const text = await recorder.seal(snapshot);
  const reads = openRecordedReads(text, snapshot);
  assert.ok(reads);
  assert.deepEqual((await reads.query("select lamps")).rows, rows);
  assert.deepEqual((await reads.query("select lamp $1", ["one"])).rows, rows);
  assert.equal(reads.has("select lamp $1", ["two"]), false);
  await assert.rejects(() => reads.query("select ferries"));
  (await reads.query("select lamps")).rows[0].a = "changed";
  assert.equal((await reads.query("select lamps")).rows[0].a, "text");

  assert.equal(openRecordedReads(text, Buffer.from("another snapshot")), null);
  assert.equal(openRecordedReads(text.replace('"text"', '"other"'), snapshot), null);
  for (const bad of ["", "{}", "null\n[]", text.slice(0, -5)]) assert.equal(openRecordedReads(bad, snapshot), null);

  const lossy = recordReads(async () => ({ rows: [{ n: Number.NaN }] }));
  await lossy.query("select lossy");
  await assert.rejects(() => lossy.seal(snapshot), /rows differ/);
});

test("the recorded reads file is never tracked", () => {
  assert.equal(spawnSync("git", ["check-ignore", "-q", "--", "data/corpus-snapshot/recorded-reads.json"], { cwd: root }).status, 0);
});

test("a fresh process answers recorded queries without opening the snapshot, under the same checks", { timeout: 120_000 }, async () => {
  const { S, C, E } = await load();
  assert.ok(S.RECORDED_READS_PATH.includes("recorded-reads-"));
  Object.assign(process.env, { OPEN_ORDER_BUNDLED_CORPUS: "1", OPEN_ORDER_DECISION_PIPELINE: "1", OPEN_ORDER_SR_PACK_SHA256: PIN });

  // A failed opening is shared and not remembered.
  const failed = await Promise.allSettled([S.queryBundledCorpus(C.CORPUS_SQL), S.queryBundledCorpus(C.CORPUS_SQL)]);
  assert.deepEqual(failed.map((r) => r.status), ["rejected", "rejected"]);
  await fresh();

  const db = await S.createCorpusDatabase();
  const doc = { title: "Invented", sourceType: "test", sourceUrl: null, publishedDate: null, language: "en" };
  const { standingOrders: so, speakersRulings: sr } = EXPECTED_SNAPSHOT;
  await S.insertCorpus(db, { ...doc, slug: "invented-orders", corpus: "standing_orders", sourceChecksum: so.packSha256, edition: so.edition, metadata: { effectiveDate: "2026-10-02", priorEdition: null } }, sections("SO", so.sections, so.chunks), {});
  await S.insertCorpus(db, { ...doc, slug: sr.slug, corpus: "speakers_rulings", sourceChecksum: null, edition: sr.edition, metadata: {} }, sections("R", sr.sections, sr.chunks), {});
  await S.recordSpeakersRulingsPackPin(db, PIN);
  const bytes = await S.dumpCorpusSnapshot(db);
  await db.close();
  writeFileSync(S.CORPUS_SNAPSHOT_PATH, bytes);

  // Without recorded reads, concurrent callers share one opening.
  const opened = new Set<PGlite>();
  let current: PGlite | undefined;
  Object.defineProperty(holder, "__openOrderCorpusSnapshot", { configurable: true, get: () => current, set: (v?: PGlite) => { current = v; if (v) opened.add(v); } });
  const [live, liveFacts] = await Promise.all([S.queryBundledCorpus(C.CORPUS_SQL), E.loadEditionFacts()]);
  assert.equal(opened.size, 1);
  assert.equal(live.rows.length, EXPECTED_SNAPSHOT.sections);
  assert.equal(liveFacts.ok, true);
  const liveEdition = (await S.queryBundledCorpus(E.EDITION_FACTS_SQL)).rows;

  await S.writeRecordedReads([C.CORPUS_SQL, E.EDITION_FACTS_SQL]);
  const text = readFileSync(S.RECORDED_READS_PATH, "utf8");

  await fresh();
  const [again, facts] = await Promise.all([S.queryBundledCorpus(C.CORPUS_SQL), E.loadEditionFacts()]);
  assert.deepEqual(again.rows, live.rows);
  assert.deepEqual(facts, liveFacts);
  assert.deepEqual((await S.queryBundledCorpus(E.EDITION_FACTS_SQL)).rows, liveEdition);
  assert.equal((await C.readCorpus()).units.length, EXPECTED_SNAPSHOT.sections);
  assert.equal(holder.__openOrderCorpusSnapshot, undefined);

  // Test seams still come first.
  S.setSnapshotQueryForTest(async () => ({ rows: [] }));
  assert.deepEqual((await S.queryBundledCorpus(C.CORPUS_SQL)).rows, []);
  S.setSnapshotQueryForTest(null);

  // Any other query opens the snapshot.
  assert.equal((await S.queryBundledCorpus("select 1 as one")).rows[0].one, 1);
  assert.ok(holder.__openOrderCorpusSnapshot);

  // A wrong pin at runtime is refused, as by the snapshot.
  await fresh();
  process.env.OPEN_ORDER_SR_PACK_SHA256 = "cd".repeat(32);
  await assert.rejects(() => S.queryBundledCorpus(C.CORPUS_SQL), /pack pin/);
  process.env.OPEN_ORDER_SR_PACK_SHA256 = PIN;

  // With the decision pipeline off the snapshot answers.
  await fresh();
  delete process.env.OPEN_ORDER_DECISION_PIPELINE;
  await S.queryBundledCorpus(E.EDITION_FACTS_SQL);
  assert.ok(holder.__openOrderCorpusSnapshot);
  process.env.OPEN_ORDER_DECISION_PIPELINE = "1";

  // An altered file is ignored.
  await fresh();
  writeFileSync(S.RECORDED_READS_PATH, text.replace("harbour lamp 7 ", "harbour lamp 0 "));
  assert.deepEqual((await S.queryBundledCorpus(C.CORPUS_SQL)).rows, live.rows);
  assert.ok(holder.__openOrderCorpusSnapshot);

  // Well-formed reads whose counts are wrong are not used.
  await fresh();
  const entries = JSON.parse(text.slice(text.indexOf("\n") + 1)) as Array<{ key: string; rows: Array<Record<string, unknown>> }>;
  const recorder = recordReads(async (sql) => ({ rows: entries.find((e) => JSON.parse(e.key)[0] === sql)!.rows.map((r) => ("sections" in r ? { ...r, sections: 1 } : r)) }));
  for (const e of entries) await recorder.query(...(JSON.parse(e.key) as [string, unknown[]]));
  writeFileSync(S.RECORDED_READS_PATH, await recorder.seal(bytes));
  await S.queryBundledCorpus(C.CORPUS_SQL);
  assert.ok(holder.__openOrderCorpusSnapshot);

  S.removeRecordedReads();
  assert.equal(existsSync(S.RECORDED_READS_PATH), false);
});
