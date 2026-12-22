// Gate probes for the differential runner. No provider, database or network call is made.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildBlindSoCases } from "../scripts/differential/corpora/blind-so";
import { isDifferentialCaseId } from "../scripts/differential/corpora/id-format";
import { buildOw2Cases } from "../scripts/differential/corpora/ow2";
import { buildG4Scenarios, buildGridScenarios, buildMatrixScenarios } from "../scripts/differential/corpora/route-matrix";
import { buildCorpusMatrixV12Cases, buildSoPackCases, buildTargetedSoCases } from "../scripts/differential/corpora/so-pack";
import { buildGrid484Cases, buildGrid8000Cases } from "../scripts/differential/corpora/synthetic-grids";
import { buildUnitPolarityCases } from "../scripts/differential/corpora/unit-polarity";
import type { DifferentialCorpusName } from "../scripts/differential/corpora/names";
import {
  FLIP_ID_MAX,
  FLIP_MANIFEST_MAX_BYTES,
  FLIP_MANIFEST_MAX_ENTRIES,
  FlipManifestError,
  decideDifferentialGate,
  differentialGate,
  formatWsCountLines,
  initialSyntheticGridN,
  parseFlipManifest,
  parseFlipManifestJson,
  readFlipManifest,
  shouldReevaluateFullGrid,
  type EvaluatedCase,
  type FlipManifest,
  type ObservedFlip,
} from "../scripts/differential/gate";
import { readAnswerDoneEvent } from "../scripts/differential/route-harness";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(repoRoot, "scripts/differential/flip-manifest.json");
const LISTING = "records/synthetic/reviewed@0123abcd";

function reviewed(corpus: FlipManifest["entries"][number]["corpus"], id: string, listing = LISTING): FlipManifest {
  return parseFlipManifest({
    entries: [{ corpus, id, direction: "w->s", listing }],
  });
}

function ws(corpus: string, id: string): ObservedFlip {
  return { corpus, id, direction: "w->s" };
}

function evaluated(corpus: string, id: string): EvaluatedCase {
  return { corpus, id };
}

test("differential gate fails on zero total or an empty corpus", () => {
  assert.equal(differentialGate([652, 32, 500], 0), "PASS");
  assert.equal(differentialGate([], 0), "FAIL");
  assert.equal(differentialGate([0], 0), "FAIL");
  assert.equal(differentialGate([652, 0, 500], 0), "FAIL");
  assert.equal(differentialGate([32], 1), "FAIL");
});

test("checked-in flip manifest is an empty entry list", () => {
  const text = fs.readFileSync(manifestPath, "utf8");
  assert.ok(Buffer.byteLength(text, "utf8") <= FLIP_MANIFEST_MAX_BYTES);
  assert.deepEqual(readFlipManifest(manifestPath), { entries: [] });
  assert.deepEqual(JSON.parse(text), { entries: [] });
});

test("a listed observed flip passes and an unlisted flip fails", () => {
  const manifest = reviewed("grid", "grid:3");
  const cases = [evaluated("grid", "grid:3"), evaluated("grid", "grid:5")];
  const listed = decideDifferentialGate([652, 32, 500], [ws("grid", "grid:3")], manifest, cases);
  assert.equal(listed.result, "PASS");
  assert.equal(listed.listedWs, 1);
  assert.equal(listed.stale.length, 0);
  assert.equal(listed.absent.length, 0);
  assert.deepEqual(formatWsCountLines(listed), ["w->s total=1 listed=1 unlisted=0 not_observed=0"]);

  const unlisted = decideDifferentialGate([652, 32, 500], [ws("grid", "grid:5")], { entries: [] }, cases);
  assert.equal(unlisted.result, "FAIL");
  assert.equal(unlisted.unlistedWs, 1);
  assert.equal(unlisted.result, differentialGate([652, 32, 500], 1));
  assert.deepEqual(formatWsCountLines(unlisted), ["w->s total=1 listed=0 unlisted=1 not_observed=0"]);
});

test("mixed listed and unlisted w->s flips fail", () => {
  const manifest = parseFlipManifest({
    entries: [
      { corpus: "grid", id: "grid:3", direction: "w->s", listing: LISTING },
      { corpus: "ow2", id: "ow2:R:1", direction: "w->s", listing: "records/synthetic/other@abcdef01" },
    ],
  });
  const cases = [evaluated("grid", "grid:3"), evaluated("ow2", "ow2:R:1"), evaluated("unit", "unit:0:LIM_unless_same")];
  const decision = decideDifferentialGate(
    [652, 155, 500],
    [ws("grid", "grid:3"), ws("ow2", "ow2:R:1"), ws("unit", "unit:0:LIM_unless_same")],
    manifest,
    cases,
  );
  assert.equal(decision.result, "FAIL");
  assert.equal(decision.totalWs, 3);
  assert.equal(decision.listedWs, 2);
  assert.equal(decision.unlistedWs, 1);
  assert.deepEqual(decision.stale, []);
  assert.deepEqual(decision.absent, []);
});

test("a stale manifest entry fails", () => {
  const manifest = reviewed("grid", "grid:4");
  const decision = decideDifferentialGate([10, 10], [], manifest, [evaluated("grid", "grid:4")]);
  assert.equal(decision.result, "FAIL");
  assert.equal(decision.listedWs, 0);
  assert.equal(decision.unlistedWs, 0);
  assert.deepEqual(formatWsCountLines(decision), [
    "w->s total=0 listed=0 unlisted=0 not_observed=1",
    "w->s not observed: corpus=grid id=grid:4",
  ]);
});

test("a non-existent id fails", () => {
  const manifest = reviewed("grid", "grid:4");
  const decision = decideDifferentialGate([10, 10], [], manifest, [evaluated("grid", "grid:1")]);
  assert.equal(decision.result, "FAIL");
  assert.deepEqual(decision.stale, []);
  assert.deepEqual(decision.absent, [{ corpus: "grid", id: "grid:4" }]);
  const lines = formatWsCountLines(decision);
  assert.equal(lines.includes("w->s id absent: corpus=grid id=grid:4"), true);
  assert.equal(lines.some((line) => line.startsWith("w->s not observed:")), false);
});

test("a listed id missing from the evaluated cases fails", () => {
  const manifest: FlipManifest = {
    entries: [{ corpus: "grid", id: "grid:9999", direction: "w->s", listing: LISTING }],
  };
  const present = [evaluated("grid", "grid:0")];
  const missing = decideDifferentialGate([1], [], manifest, present);
  assert.equal(missing.result, "FAIL");
  assert.deepEqual(missing.absent, [{ corpus: "grid", id: "grid:9999" }]);
  assert.deepEqual(missing.stale, []);
  assert.equal(formatWsCountLines(missing).includes("w->s id absent: corpus=grid id=grid:9999"), true);

  const reportedFlip = decideDifferentialGate([1], [ws("grid", "grid:9999")], manifest, present);
  assert.equal(reportedFlip.result, "FAIL");
  assert.deepEqual(reportedFlip.absent, [{ corpus: "grid", id: "grid:9999" }]);
});

test("65 manifest entries fail and 64 parse", () => {
  const row = (index: number) => ({
    corpus: "grid",
    id: "grid:" + index,
    direction: "w->s",
    listing: "records/synthetic/item-" + index + "@0123abcd",
  });
  const accepted = parseFlipManifest({ entries: Array.from({ length: FLIP_MANIFEST_MAX_ENTRIES }, (_, index) => row(index)) });
  assert.equal(accepted.entries.length, FLIP_MANIFEST_MAX_ENTRIES);
  assert.throws(
    () => parseFlipManifest({ entries: Array.from({ length: FLIP_MANIFEST_MAX_ENTRIES + 1 }, (_, index) => row(index)) }),
    /more than 64 entries/,
  );
});

test("a so-pack id of 120 characters is accepted", () => {
  const id = "so:" + "a".repeat(117);
  assert.equal(id.length, FLIP_ID_MAX);
  const parsed = parseFlipManifest({
    entries: [{ corpus: "so-pack", id, direction: "w->s", listing: LISTING }],
  });
  assert.equal(parsed.entries[0]?.id, id);
  assert.equal(isDifferentialCaseId("so-pack", id), true);
});

test("a so-pack id of 121 characters is rejected", () => {
  const id = "so:" + "a".repeat(118);
  assert.equal(id.length, FLIP_ID_MAX + 1);
  assert.throws(
    () => parseFlipManifest({ entries: [{ corpus: "so-pack", id, direction: "w->s", listing: LISTING }] }),
    /invalid id/,
  );
  assert.equal(isDifferentialCaseId("so-pack", id), false);
});

test("a bad id format fails", () => {
  assert.throws(
    () => reviewed("grid", "grid:1extra"),
    /invalid id/,
  );
  assert.throws(
    () => reviewed("grid", "grid:01"),
    /invalid id/,
  );
  assert.throws(
    () => reviewed("grid", "g".repeat(FLIP_ID_MAX + 1)),
    /invalid id/,
  );
});

test("a bad listing format fails", () => {
  const id = "grid:1";
  assert.throws(
    () => reviewed("grid", id, "records/synthetic/item@0123abc"),
    /invalid listing/,
  );
  assert.throws(
    () => reviewed("grid", id, "records/synthetic/item@0123ABCD"),
    /invalid listing/,
  );
  assert.throws(
    () => reviewed("grid", id, "notes/synthetic/item@0123abcd"),
    /invalid listing/,
  );
  assert.equal(reviewed("grid", id, LISTING).entries[0]?.listing, LISTING);
});

test("carriage return and line feed in corpus and id are rejected", () => {
  for (const corpus of ["grid\r", "grid\n", "grid\r\n"]) {
    assert.throws(
      () => parseFlipManifest({ entries: [{ corpus, id: "grid:1", direction: "w->s", listing: LISTING }] }),
      /invalid corpus/,
    );
  }
  for (const id of ["grid:1\r", "grid:1\n", "grid:1\r\n"]) {
    assert.throws(
      () => parseFlipManifest({ entries: [{ corpus: "grid", id, direction: "w->s", listing: LISTING }] }),
      /invalid id/,
    );
  }
});

test("nul in corpus and id is rejected", () => {
  assert.throws(
    () => parseFlipManifest({ entries: [{ corpus: "grid\0", id: "grid:1", direction: "w->s", listing: LISTING }] }),
    /invalid corpus/,
  );
  assert.throws(
    () => parseFlipManifest({ entries: [{ corpus: "grid", id: "grid:1\0", direction: "w->s", listing: LISTING }] }),
    /invalid id/,
  );
});

test("nul in listing is rejected", () => {
  assert.throws(
    () => parseFlipManifest({ entries: [{ corpus: "grid", id: "grid:1", direction: "w->s", listing: "records/\0synthetic/reviewed@0123abcd" }] }),
    /invalid listing/,
  );
});

test("a note field is rejected", () => {
  assert.throws(
    () =>
      parseFlipManifest({
        entries: [{ corpus: "grid", id: "grid:1", direction: "w->s", listing: LISTING, note: "text" }],
      }),
    /unknown field "note"/,
  );
});

test("a multibyte file over 16384 bytes fails", () => {
  const body = "\u2603".repeat(6000);
  assert.ok(body.length <= FLIP_MANIFEST_MAX_BYTES);
  assert.ok(Buffer.byteLength(body, "utf8") > FLIP_MANIFEST_MAX_BYTES);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flip-manifest-"));
  const file = path.join(dir, "flip-manifest.json");
  try {
    fs.writeFileSync(file, body);
    assert.throws(() => readFlipManifest(file), /file exceeds 16384 bytes/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an oversize file fails", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flip-manifest-"));
  const file = path.join(dir, "flip-manifest.json");
  try {
    fs.writeFileSync(file, "x".repeat(FLIP_MANIFEST_MAX_BYTES + 1));
    assert.throws(() => readFlipManifest(file), /file exceeds 16384 bytes/);
    fs.writeFileSync(file, "x".repeat(FLIP_MANIFEST_MAX_BYTES));
    assert.throws(() => readFlipManifest(file), /not valid JSON/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("each flip-manifest schema violation fails", () => {
  const valid = { corpus: "grid", id: "grid:1", direction: "w->s", listing: LISTING };
  const cases: Array<[string, unknown, RegExp]> = [
    ["unknown root field", { entries: [], claim: "x" }, /unknown field "claim"/],
    ["unknown entry field", { entries: [{ ...valid, question: "x" }] }, /unknown field "question"/],
    ["duplicate corpus and id", { entries: [valid, { ...valid, listing: "records/synthetic/second@0123abcd" }] }, /duplicate entry "grid grid:1"/],
    ["empty listing", { entries: [{ ...valid, listing: "" }] }, /empty listing/],
    ["blank listing", { entries: [{ ...valid, listing: " \t " }] }, /empty listing/],
    ["unknown corpus", { entries: [{ ...valid, corpus: "not-a-corpus" }] }, /unknown corpus "not-a-corpus"/],
    ["direction s->w", { entries: [{ ...valid, direction: "s->w" }] }, /direction must be "w->s"/],
    ["direction other", { entries: [{ ...valid, direction: "W->S" }] }, /direction must be "w->s"/],
    ["missing listing", { entries: [{ corpus: "grid", id: "grid:1", direction: "w->s" }] }, /missing listing/],
    ["missing id", { entries: [{ corpus: "unit", direction: "w->s", listing: LISTING }] }, /missing id/],
    ["empty id", { entries: [{ ...valid, id: "  " }] }, /invalid id/],
    ["multiline listing", { entries: [{ ...valid, listing: "records/synthetic/item@0123abcd\n" }] }, /invalid listing/],
    ["root array", [valid], /root must be an object/],
    ["entry not an object", { entries: [null] }, /must be an object/],
    ["entries not an array", { entries: {} }, /entries must be an array/],
  ];
  for (const [name, value, pattern] of cases) {
    assert.throws(
      () => parseFlipManifest(value),
      (err: unknown) => err instanceof FlipManifestError && pattern.test((err as Error).message),
      name,
    );
  }
  assert.throws(() => readFlipManifest(manifestPath + ".missing"), /flip manifest: missing/);
  assert.throws(() => parseFlipManifestJson('{"entries":'), /not valid JSON/);
});

test("manifest match requires the exact corpus and the exact case id", () => {
  const counts = [4, 4, 4];
  const gridManifest = reviewed("grid", "grid:1");
  const gridCases = [evaluated("grid", "grid:1"), evaluated("grid", "grid:10"), evaluated("grid", "grid:12")];
  assert.equal(decideDifferentialGate(counts, [ws("grid", "grid:1")], gridManifest, gridCases).result, "PASS");
  assert.equal(decideDifferentialGate(counts, [ws("grid", "grid:12")], gridManifest, gridCases).result, "FAIL");
  assert.equal(decideDifferentialGate(counts, [ws("grid", "grid:10")], gridManifest, gridCases).result, "FAIL");
  assert.equal(decideDifferentialGate(counts, [ws("grid", "xgrid:1")], gridManifest, gridCases).result, "FAIL");
  assert.equal(decideDifferentialGate(counts, [ws("grid8000", "grid:1")], gridManifest, gridCases).result, "FAIL");

  const ow2Manifest = reviewed("ow2", "ow2:R:1");
  const ow2Cases = [evaluated("ow2", "ow2:R:1")];
  assert.equal(decideDifferentialGate(counts, [ws("unit", "ow2:R:1")], ow2Manifest, ow2Cases).result, "FAIL");

  const prefixedManifest = reviewed("grid", "grid:12");
  assert.equal(
    decideDifferentialGate(counts, [ws("grid", "grid:1")], prefixedManifest, [evaluated("grid", "grid:12"), evaluated("grid", "grid:1")]).result,
    "FAIL",
  );
});

test("s->w flips stay report-only", () => {
  const onlyServeToWithhold: ObservedFlip[] = [{ corpus: "grid", id: "grid:4", direction: "s->w" }];
  const cases = [evaluated("grid", "grid:4")];
  const empty = decideDifferentialGate([155, 32], onlyServeToWithhold, { entries: [] }, cases);
  assert.equal(empty.result, "PASS");
  assert.equal(empty.result, differentialGate([155, 32], 0));
  assert.equal(empty.totalWs, 0);
  assert.equal(empty.listedWs, 0);
  assert.equal(empty.unlistedWs, 0);
  assert.deepEqual(empty.stale, []);
  assert.deepEqual(empty.absent, []);

  const besideUnlisted = decideDifferentialGate([155], [...onlyServeToWithhold, ws("ow2", "ow2:R:2")], { entries: [] }, cases);
  assert.equal(besideUnlisted.result, "FAIL");
  assert.equal(besideUnlisted.totalWs, 1);
  assert.equal(besideUnlisted.unlistedWs, 1);
});

test("an empty manifest matches the count-only gate", () => {
  const samples: Array<[number[], number]> = [
    [[652, 32, 500], 0],
    [[], 0],
    [[0], 0],
    [[652, 0, 500], 0],
    [[32], 1],
    [[32], 4],
    [[1, 1], 0],
  ];
  for (const [counts, n] of samples) {
    const flips = Array.from({ length: n }, (_, i) => ws("grid", "grid:" + i));
    const decision = decideDifferentialGate(counts, flips, { entries: [] }, []);
    assert.equal(decision.result, differentialGate(counts, n));
    assert.equal(decision.listedWs, 0);
    assert.equal(decision.unlistedWs, n);
    assert.equal(decision.totalWs, n);
    assert.deepEqual(decision.stale, []);
    assert.deepEqual(decision.absent, []);
  }
  const withServeToWithhold = decideDifferentialGate(
    [8],
    [ws("grid", "grid:2"), { corpus: "matrix", id: "matrix | may not | nonActorQ | bottom", direction: "s->w" }],
    { entries: [] },
    [],
  );
  assert.equal(withServeToWithhold.result, differentialGate([8], 1));
  assert.equal(withServeToWithhold.totalWs, 1);
});

test("a listed flip does not bypass an empty corpus", () => {
  const decision = decideDifferentialGate(
    [652, 0, 500],
    [ws("ow2", "ow2:R:1")],
    reviewed("ow2", "ow2:R:1"),
    [evaluated("ow2", "ow2:R:1")],
  );
  assert.equal(decision.result, "FAIL");
  assert.equal(decision.listedWs, 1);
  assert.equal(decision.unlistedWs, 0);
  assert.equal(decision.result, differentialGate([652, 0, 500], 0));
});

test("synthetic grid uses every scheduled row when the manifest is non-empty or a w->s flip was seen", () => {
  assert.equal(initialSyntheticGridN("500", 0), "500");
  assert.equal(initialSyntheticGridN("8000", 0), "8000");
  assert.equal(initialSyntheticGridN("500", 1), "8000");
  assert.equal(initialSyntheticGridN("8000", 2), "8000");
  assert.equal(initialSyntheticGridN("9000", 1), "9000");
  assert.equal(shouldReevaluateFullGrid(500, 0), false);
  assert.equal(shouldReevaluateFullGrid(500, 1), true);
  assert.equal(shouldReevaluateFullGrid(8000, 4), false);
  assert.equal(shouldReevaluateFullGrid(Number.NaN, 1), false);
});

test("loader ids match the manifest id format and a suffix does not", () => {
  const groups: Array<[DifferentialCorpusName, string[]]> = [
    ["ow2", buildOw2Cases(repoRoot).map((item) => item.id)],
    ["matrix", buildMatrixScenarios().map((item) => item.id)],
    ["g4", buildG4Scenarios().map((item) => item.id)],
    ["blind", buildBlindSoCases(repoRoot).map((item) => item.id)],
    ["unit", buildUnitPolarityCases().map((item) => item.id)],
    ["grid", buildGridScenarios(2026, 3).map((item) => item.id)],
    ["so-pack", buildSoPackCases(repoRoot).map((item) => item.id)],
    ["targeted-so", buildTargetedSoCases(repoRoot).map((item) => item.id)],
    ["corpus-matrix-v1.2", buildCorpusMatrixV12Cases(repoRoot).map((item) => item.id)],
    ["grid484", buildGrid484Cases().map((item) => item.id)],
    ["grid8000", buildGrid8000Cases(2026).slice(0, 3).map((item) => item.id)],
  ];
  for (const [corpus, ids] of groups) {
    assert.ok(ids.length > 0, corpus);
    for (const id of ids) assert.equal(isDifferentialCaseId(corpus, id), true, corpus + " " + id);
    assert.equal(isDifferentialCaseId(corpus, ids[0] + "!"), false, corpus);
  }
  assert.equal(isDifferentialCaseId("grid", "grid:7999"), true);
  assert.equal(isDifferentialCaseId("grid", "grid:8000"), false);
  assert.equal(isDifferentialCaseId("grid8000", "g8k:7999"), true);
  assert.equal(isDifferentialCaseId("grid8000", "g8k:8000"), false);
});

test("a missing SSE done event throws instead of counting as withheld", () => {
  assert.throws(() => readAnswerDoneEvent(""), /no SSE done event/);
  assert.throws(() => readAnswerDoneEvent("event: token\ndata: {\"abstained\":false}\n\n", "grid:0"), /for grid:0/);
  assert.throws(() => readAnswerDoneEvent("event: done\n\n"), /no SSE done event/);
  const done = readAnswerDoneEvent('event: done\ndata: {"abstained":false,"answerState":"answered"}\n\n');
  assert.equal(done.abstained, false);
  assert.equal(done.answerState, "answered");
});
