import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import {
  GOVERNING_REVIEW_STATES,
  MAP_FILE,
  PINNED_SR_SO_MAP_SHA256,
  buildGoverningIndex,
  governingPinForRuling,
  governingSoPinForRuling,
  parseSrSoMap,
  readMapFile,
  resetSrSoMapCacheForTests,
  reviewStateAllowsGoverning,
  rowMayGovern,
  soPinAllowsGoverning,
  useSrSoMapCandidatesForTests,
  type SrSoMapRow,
} from "../lib/authority/sr-so-map";

const HEADER = ["ruling", "so_pin", "confidence", "reason", "evidence_line", "review_state"].join("\t");

const BLOCKED_REVIEW_STATES = [
  "ambiguous",
  "unreviewed-unknown",
  "heading-level-unreviewed: subclause check required before governing use",
  " reviewed ",
  "",
];

const UNSET_PINS = ["unknown", "UNKNOWN", " unknown ", ""];

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function row(ruling: string, soPin: string, reviewState: string): SrSoMapRow {
  return {
    ruling,
    so_pin: soPin,
    confidence: "high",
    reason: "recorded",
    evidence_line: "line",
    review_state: reviewState,
  };
}

function line(ruling: string, soPin: string, reviewState: string): string {
  return [ruling, soPin, "high", "recorded", "line", reviewState].join("\t");
}

function mapText(lines: readonly string[], trailingNewline = true): string {
  const text = [HEADER, ...lines].join("\n");
  return trailingNewline ? `${text}\n` : text;
}

function adoptedRows(): SrSoMapRow[] {
  const bytes = readMapFile([join(process.cwd(), MAP_FILE)]);
  if (bytes === null) assert.fail("adopted map is not readable from the working directory");
  assert.equal(sha256(bytes), PINNED_SR_SO_MAP_SHA256);
  return parseSrSoMap(new TextDecoder("utf8", { fatal: true }).decode(bytes));
}

describe("sr-so map", { concurrency: 1 }, () => {
  test("a non-allowlisted review state cannot govern", () => {
    assert.equal(GOVERNING_REVIEW_STATES.size, 2);
    assert.equal(GOVERNING_REVIEW_STATES.has("reviewed"), true);
    assert.equal(GOVERNING_REVIEW_STATES.has("explicit-so-ref-verified-v2"), true);
    assert.equal(GOVERNING_REVIEW_STATES.has("ambiguous"), false);
    for (const reviewState of BLOCKED_REVIEW_STATES) {
      const sample = row("1/1", "so-100", reviewState);
      assert.equal(reviewStateAllowsGoverning(reviewState), false, JSON.stringify(reviewState));
      assert.equal(rowMayGovern(sample), false, JSON.stringify(reviewState));
      assert.equal(buildGoverningIndex([sample]).size, 0, JSON.stringify(reviewState));
    }
  });

  test("an unset pin cannot govern", () => {
    for (const reviewState of ["reviewed", "explicit-so-ref-verified-v2"]) {
      for (const soPin of UNSET_PINS) {
        const sample = row("1/1", soPin, reviewState);
        assert.equal(soPinAllowsGoverning(soPin), false, JSON.stringify(soPin));
        assert.equal(rowMayGovern(sample), false, JSON.stringify([reviewState, soPin]));
        assert.equal(buildGoverningIndex([sample]).size, 0, JSON.stringify([reviewState, soPin]));
      }
    }
    assert.equal(soPinAllowsGoverning("so-100"), true);
    assert.equal(soPinAllowsGoverning(" so-100 "), true);
  });

  test("governing requires both an allowlisted review state and a set pin", () => {
    const pinOnly = row("1/1", "so-100", "ambiguous");
    const stateOnly = row("1/2", "unknown", "reviewed");
    const stateOnlyPadded = row("1/3", " UNKNOWN ", "explicit-so-ref-verified-v2");
    const both = row("1/4", " so-100 ", "reviewed");
    const bothVerified = row("1/5", "so-42(1)", "explicit-so-ref-verified-v2");
    assert.equal(rowMayGovern(pinOnly), false);
    assert.equal(rowMayGovern(stateOnly), false);
    assert.equal(rowMayGovern(stateOnlyPadded), false);
    assert.equal(rowMayGovern(both), true);
    assert.equal(rowMayGovern(bothVerified), true);
    const index = buildGoverningIndex([pinOnly, stateOnly, stateOnlyPadded, both, bothVerified]);
    assert.deepEqual([...index.keys()], ["1/4", "1/5"]);
    assert.equal(index.get("1/4"), "so-100");
    assert.equal(index.get("1/5"), "so-42(1)");
  });

  test("the parser accepts one trailing newline and rejects a malformed map", () => {
    const padded = line("1/1", " so-100 ", "reviewed");
    const withNewline = parseSrSoMap(mapText([padded], true));
    const withoutNewline = parseSrSoMap(mapText([padded], false));
    assert.deepEqual(withNewline, withoutNewline);
    assert.equal(withNewline.length, 1);
    assert.equal(withNewline[0].ruling, "1/1");
    assert.equal(withNewline[0].so_pin, " so-100 ");
    assert.equal(withNewline[0].review_state, "reviewed");
    assert.deepEqual(parseSrSoMap(`${HEADER}\n`), []);
    assert.deepEqual(parseSrSoMap(HEADER), []);

    assert.throws(() => parseSrSoMap("ruling\tso_pin\tconfidence\treason\tevidence\treview_state\n"), /header/);
    assert.throws(() => parseSrSoMap(`${HEADER}\n1/1\tso-1\thigh\trecorded\tline\n`), /6 fields/);
    assert.throws(() => parseSrSoMap(`${HEADER}\n1/1\tso-1\thigh\trecorded\tline\treviewed\textra\n`), /6 fields/);
    assert.throws(() => parseSrSoMap(mapText([line("", "so-1", "reviewed")])), /empty ruling/);
    assert.throws(() => parseSrSoMap(mapText([line("1/1", "so-1", "reviewed"), line("1/1", "so-2", "reviewed")])), /repeats a ruling/);
    assert.throws(() => parseSrSoMap(`${mapText([line("1/1", "so-1", "reviewed")])}\n`), /6 fields/);
  });

  test("a missing primary path falls back to the working directory, and no readable file fails closed", () => {
    const rows = adoptedRows();
    const act = rows.find((sample) => sample.so_pin.startsWith("act.") && rowMayGovern(sample));
    if (!act) assert.fail("adopted map has no governing act pin");
    const dir = mkdtempSync(join(tmpdir(), "sr-so-map-"));
    try {
      const missingA = join(dir, "missing-a.tsv");
      const missingB = join(dir, "missing-b.tsv");
      const cwdMap = join(process.cwd(), MAP_FILE);
      const fallback = readMapFile([missingA, cwdMap]);
      if (fallback === null) assert.fail("working-directory candidate was not read");
      assert.equal(sha256(fallback), PINNED_SR_SO_MAP_SHA256);

      useSrSoMapCandidatesForTests([missingA, cwdMap]);
      try {
        assert.equal(governingPinForRuling(act.ruling), act.so_pin);
        assert.equal(governingSoPinForRuling(act.ruling), null);
      } finally {
        resetSrSoMapCacheForTests();
      }

      assert.equal(readMapFile([missingA, missingB]), null);
      useSrSoMapCandidatesForTests([missingA, missingB]);
      try {
        assert.doesNotThrow(() => governingPinForRuling(act.ruling));
        assert.equal(governingPinForRuling(act.ruling), null);
        assert.equal(governingSoPinForRuling(act.ruling), null);
      } finally {
        resetSrSoMapCacheForTests();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      resetSrSoMapCacheForTests();
    }
  });

  test("a file whose hash differs from the adopted map fails closed", () => {
    const rows = adoptedRows();
    const sample = rows.find((item) => rowMayGovern(item) && item.so_pin.startsWith("so-"));
    if (!sample) assert.fail("adopted map has no governing standing-order pin");
    const dir = mkdtempSync(join(tmpdir(), "sr-so-map-"));
    try {
      const wrong = join(dir, "wrong.tsv");
      const text = mapText([line(sample.ruling, "so-99999", "reviewed")]);
      writeFileSync(wrong, text);
      const bytes = readMapFile([wrong, join(process.cwd(), MAP_FILE)]);
      if (bytes === null) assert.fail("synthetic map was not readable");
      assert.equal(sha256(bytes), sha256(text));
      assert.notEqual(sha256(bytes), PINNED_SR_SO_MAP_SHA256);

      useSrSoMapCandidatesForTests([wrong]);
      try {
        assert.doesNotThrow(() => governingPinForRuling(sample.ruling));
        assert.equal(governingPinForRuling(sample.ruling), null);
        assert.equal(governingSoPinForRuling(sample.ruling), null);
      } finally {
        resetSrSoMapCacheForTests();
      }

      assert.equal(governingPinForRuling(sample.ruling), sample.so_pin);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      resetSrSoMapCacheForTests();
    }
  });

  test("the adopted map loads and keeps only the governing rows", () => {
    resetSrSoMapCacheForTests();
    try {
      const bytes = readMapFile();
      if (bytes === null) assert.fail("adopted map is not readable");
      assert.equal(sha256(bytes), PINNED_SR_SO_MAP_SHA256);
      const rows = parseSrSoMap(new TextDecoder("utf8", { fatal: true }).decode(bytes));
      assert.equal(rows.length, 1337);
      const governing = rows.filter(rowMayGovern);
      const so = governing.filter((item) => item.so_pin.startsWith("so-"));
      const act = governing.filter((item) => item.so_pin.startsWith("act."));
      const bare = so.filter((item) => /^so-\d+$/.test(item.so_pin));
      const pinpoint = so.filter((item) => /^so-\d+\(\d+\)$/.test(item.so_pin));
      assert.equal(governing.length, 136);
      assert.equal(so.length, 133);
      assert.equal(bare.length, 73);
      assert.equal(pinpoint.length, 60);
      assert.equal(bare.length + pinpoint.length, so.length);
      assert.equal(act.length, 3);
      assert.equal(so.length + act.length, governing.length);
      assert.equal(governing.some((item) => item.so_pin === "unknown"), false);
      assert.equal(governing.every((item) => GOVERNING_REVIEW_STATES.has(item.review_state)), true);
      for (const item of governing) assert.equal(governingPinForRuling(item.ruling), item.so_pin);
      for (const item of so) assert.equal(governingSoPinForRuling(item.ruling), item.so_pin);
      for (const item of act) assert.equal(governingSoPinForRuling(item.ruling), null);
      for (const item of rows) {
        if (rowMayGovern(item)) continue;
        assert.equal(governingPinForRuling(item.ruling), null);
        assert.equal(governingSoPinForRuling(item.ruling), null);
      }
      assert.equal(governingPinForRuling("not-a-ruling"), null);
      assert.equal(governingSoPinForRuling("not-a-ruling"), null);
    } finally {
      resetSrSoMapCacheForTests();
    }
  });
});
