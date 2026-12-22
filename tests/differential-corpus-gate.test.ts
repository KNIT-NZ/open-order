// Gate probes for the differential runner. No provider, database or network call is made.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  FLIP_NOTE_MAX,
  FlipManifestError,
  decideDifferentialGate,
  differentialGate,
  formatWsCountLines,
  initialSyntheticGridN,
  parseFlipManifest,
  parseFlipManifestJson,
  readFlipManifest,
  shouldReevaluateFullGrid,
  type FlipManifest,
  type ObservedFlip,
} from "../scripts/differential/gate";
import { readAnswerDoneEvent } from "../scripts/differential/route-harness";

const manifestPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "../scripts/differential/flip-manifest.json");

function reviewed(corpus: FlipManifest["entries"][number]["corpus"], id: string, listing = "ref-1"): FlipManifest {
  return parseFlipManifest({
    entries: [{ corpus, id, direction: "w->s", listing }],
  });
}

function ws(corpus: string, id: string): ObservedFlip {
  return { corpus, id, direction: "w->s" };
}

test("differential gate fails on zero total or an empty corpus", () => {
  assert.equal(differentialGate([652, 32, 500], 0), "PASS");
  assert.equal(differentialGate([], 0), "FAIL");
  assert.equal(differentialGate([0], 0), "FAIL");
  assert.equal(differentialGate([652, 0, 500], 0), "FAIL");
  assert.equal(differentialGate([32], 1), "FAIL");
});

test("checked-in flip manifest is an empty entry list", () => {
  assert.deepEqual(readFlipManifest(manifestPath), { entries: [] });
  assert.deepEqual(JSON.parse(fs.readFileSync(manifestPath, "utf8")), { entries: [] });
});

test("a listed w->s flip passes and an unlisted w->s flip fails", () => {
  const manifest = reviewed("grid", "grid:3");
  const listed = decideDifferentialGate([652, 32, 500], [ws("grid", "grid:3")], manifest);
  assert.equal(listed.result, "PASS");
  assert.deepEqual(formatWsCountLines(listed), ["w->s total=1 listed=1 unlisted=0 not_observed=0"]);
  assert.equal(differentialGate([652, 32, 500], 1), "FAIL");

  const unlisted = decideDifferentialGate([652, 32, 500], [ws("unit", "unit:0:bare")], { entries: [] });
  assert.equal(unlisted.result, "FAIL");
  assert.equal(unlisted.unlistedWs, 1);
  assert.deepEqual(formatWsCountLines(unlisted), ["w->s total=1 listed=0 unlisted=1 not_observed=0"]);
});

test("mixed listed and unlisted w->s flips fail", () => {
  const manifest = parseFlipManifest({
    entries: [
      { corpus: "grid", id: "grid:3", direction: "w->s", listing: "ref-grid" },
      { corpus: "ow2", id: "ow2:R:1", direction: "w->s", listing: "ref-ow2", note: "listed id" },
    ],
  });
  const decision = decideDifferentialGate(
    [652, 155, 500],
    [ws("grid", "grid:3"), ws("ow2", "ow2:R:1"), ws("unit", "unit:2:edge")],
    manifest,
  );
  assert.equal(decision.result, "FAIL");
  assert.equal(decision.totalWs, 3);
  assert.equal(decision.listedWs, 2);
  assert.equal(decision.unlistedWs, 1);
  assert.deepEqual(decision.stale, []);
});

test("a stale manifest entry is reported and does not fail", () => {
  const manifest = parseFlipManifest({
    entries: [
      { corpus: "grid", id: "grid:3", direction: "w->s", listing: "ref-grid" },
      { corpus: "unit", id: "unit:4:quiet", direction: "w->s", listing: "ref-unit" },
      { corpus: "ow2", id: "ow2:B:9", direction: "w->s", listing: "ref-ow2" },
    ],
  });
  const decision = decideDifferentialGate([10, 10], [ws("grid", "grid:3")], manifest);
  assert.equal(decision.result, "PASS");
  assert.deepEqual(formatWsCountLines(decision), [
    "w->s total=1 listed=1 unlisted=0 not_observed=2",
    "w->s not observed: corpus=unit id=unit:4:quiet",
    "w->s not observed: corpus=ow2 id=ow2:B:9",
  ]);
});

test("each flip-manifest schema violation fails", () => {
  const valid = { corpus: "grid", id: "grid:1", direction: "w->s", listing: "ref-1" };
  const cases: Array<[string, unknown, RegExp]> = [
    ["unknown root field", { entries: [], claim: "x" }, /unknown field "claim"/],
    ["unknown entry field", { entries: [{ ...valid, question: "x" }] }, /unknown field "question"/],
    ["duplicate corpus and id", { entries: [valid, { ...valid, listing: "ref-2", note: "again" }] }, /duplicate entry "grid grid:1"/],
    ["empty listing", { entries: [{ ...valid, listing: "" }] }, /empty listing/],
    ["blank listing", { entries: [{ ...valid, listing: " \t " }] }, /empty listing/],
    ["unknown corpus", { entries: [{ ...valid, corpus: "not-a-corpus" }] }, /unknown corpus "not-a-corpus"/],
    ["direction s->w", { entries: [{ ...valid, direction: "s->w" }] }, /direction must be "w->s"/],
    ["direction other", { entries: [{ ...valid, direction: "W->S" }] }, /direction must be "w->s"/],
    ["missing listing", { entries: [{ corpus: "grid", id: "grid:1", direction: "w->s" }] }, /missing listing/],
    ["missing id", { entries: [{ corpus: "unit", direction: "w->s", listing: "ref-1" }] }, /missing id/],
    ["empty id", { entries: [{ ...valid, id: "  " }] }, /invalid id/],
    ["multiline listing", { entries: [{ ...valid, listing: "ref\nmore" }] }, /invalid listing/],
    ["empty note", { entries: [{ ...valid, note: "" }] }, /invalid note/],
    ["multiline note", { entries: [{ ...valid, note: "line\nline" }] }, /invalid note/],
    ["note over 200 characters", { entries: [{ ...valid, note: "n".repeat(FLIP_NOTE_MAX + 1) }] }, /note exceeds 200/],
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
  const withNote = parseFlipManifest({ entries: [{ ...valid, note: "n".repeat(FLIP_NOTE_MAX) }] });
  assert.equal(withNote.entries[0]?.note?.length, FLIP_NOTE_MAX);
  assert.throws(() => readFlipManifest(manifestPath + ".missing"), /flip manifest: missing/);
  assert.throws(() => parseFlipManifestJson('{"entries":'), /not valid JSON/);
});

test("manifest match requires the exact corpus and the exact case id", () => {
  const manifest = parseFlipManifest({
    entries: [
      { corpus: "grid", id: "grid:1", direction: "w->s", listing: "ref-grid" },
      { corpus: "ow2", id: "shared-id", direction: "w->s", listing: "ref-ow2" },
      { corpus: "grid", id: "8000:1", direction: "w->s", listing: "ref-join" },
    ],
  });
  const counts = [4, 4, 4];
  const sameId = parseFlipManifest({
    entries: [
      { corpus: "ow2", id: "shared-id", direction: "w->s", listing: "ref-a" },
      { corpus: "unit", id: "shared-id", direction: "w->s", listing: "ref-b" },
    ],
  });
  assert.equal(sameId.entries.length, 2);
  assert.equal(decideDifferentialGate(counts, [ws("grid", "grid:1")], manifest).result, "PASS");
  assert.equal(decideDifferentialGate(counts, [ws("unit", "shared-id")], manifest).result, "FAIL");
  assert.equal(decideDifferentialGate(counts, [ws("grid", "grid:12")], manifest).result, "FAIL");
  assert.equal(decideDifferentialGate(counts, [ws("grid", "grid:10")], manifest).result, "FAIL");
  assert.equal(decideDifferentialGate(counts, [ws("grid", "xgrid:1")], manifest).result, "FAIL");
  assert.equal(decideDifferentialGate(counts, [ws("grid8000", "grid:1")], manifest).result, "FAIL");
  assert.equal(decideDifferentialGate(counts, [ws("grid", "grid:")], manifest).result, "FAIL");
  assert.equal(decideDifferentialGate(counts, [ws("grid8000", ":1")], manifest).result, "FAIL");
  const prefixedManifest = parseFlipManifest({
    entries: [{ corpus: "grid", id: "grid:12", direction: "w->s", listing: "ref-long" }],
  });
  assert.equal(decideDifferentialGate(counts, [ws("grid", "grid:1")], prefixedManifest).result, "FAIL");
});

test("s->w flips stay report-only", () => {
  const manifest = reviewed("unit", "unit:1:leave");
  const onlyServeToWithhold: ObservedFlip[] = [{ corpus: "unit", id: "unit:1:leave", direction: "s->w" }];
  const listedKey = decideDifferentialGate([155], onlyServeToWithhold, manifest);
  assert.equal(listedKey.result, "PASS");
  assert.equal(listedKey.totalWs, 0);
  assert.equal(listedKey.listedWs, 0);
  assert.equal(listedKey.unlistedWs, 0);
  assert.deepEqual(listedKey.stale, [{ corpus: "unit", id: "unit:1:leave" }]);

  const empty = decideDifferentialGate([155, 32], onlyServeToWithhold, { entries: [] });
  assert.equal(empty.result, differentialGate([155, 32], 0));
  assert.equal(empty.result, "PASS");

  const besideUnlisted = decideDifferentialGate(
    [155],
    [...onlyServeToWithhold, ws("ow2", "ow2:R:2")],
    { entries: [] },
  );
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
    const flips = Array.from({ length: n }, (_, i) => ws("unit", "unit:" + i + ":case"));
    const decision = decideDifferentialGate(counts, flips, { entries: [] });
    assert.equal(decision.result, differentialGate(counts, n));
    assert.equal(decision.listedWs, 0);
    assert.equal(decision.unlistedWs, n);
    assert.equal(decision.totalWs, n);
    assert.deepEqual(decision.stale, []);
  }
  const withServeToWithhold = decideDifferentialGate(
    [8],
    [ws("grid", "grid:2"), { corpus: "matrix", id: "matrix | may not | bottom", direction: "s->w" }],
    { entries: [] },
  );
  assert.equal(withServeToWithhold.result, differentialGate([8], 1));
  assert.equal(withServeToWithhold.totalWs, 1);
});

test("a listed flip does not bypass an empty corpus", () => {
  const decision = decideDifferentialGate([652, 0, 500], [ws("ow2", "ow2:R:1")], reviewed("ow2", "ow2:R:1"));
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

test("a missing SSE done event throws instead of counting as withheld", () => {
  assert.throws(() => readAnswerDoneEvent(""), /no SSE done event/);
  assert.throws(() => readAnswerDoneEvent("event: token\ndata: {\"abstained\":false}\n\n", "grid:0"), /for grid:0/);
  assert.throws(() => readAnswerDoneEvent("event: done\n\n"), /no SSE done event/);
  const done = readAnswerDoneEvent('event: done\ndata: {"abstained":false,"answerState":"answered"}\n\n');
  assert.equal(done.abstained, false);
  assert.equal(done.answerState, "answered");
});
