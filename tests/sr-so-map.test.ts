import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import {
  MAP_FILE,
  PINNED_SR_SO_MAP_SHA256,
  buildGoverningIndex,
  governingPinForRuling,
  governingSoPinForRuling,
  parseSrSoMap,
  readMapFile,
  resetSrSoMapCacheForTests,
  rowMayGovern,
  soPinAllowsGoverning,
  useSrSoMapCandidatesForTests,
  type SrSoMapRow,
} from "../lib/authority/sr-so-map";

const HEADER = ["ruling", "so_pin"].join("\t");

const UNSET_PINS = ["unknown", "UNKNOWN", " unknown ", ""];

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function row(ruling: string, soPin: string): SrSoMapRow {
  return { ruling, so_pin: soPin };
}

function line(ruling: string, soPin: string): string {
  return [ruling, soPin].join("\t");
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
  test("a two-column row with a set pin may govern", () => {
    const plain = row("901/1", "so-9001");
    const padded = row("901/2", " so-9002 ");
    const pinpoint = row("901/3", "so-9003(1)");
    assert.equal(soPinAllowsGoverning("so-9001"), true);
    assert.equal(soPinAllowsGoverning(" so-9002 "), true);
    assert.equal(rowMayGovern(plain), true);
    assert.equal(rowMayGovern(padded), true);
    assert.equal(rowMayGovern(pinpoint), true);
    const index = buildGoverningIndex([plain, padded, pinpoint]);
    assert.equal(index.size, 3);
    assert.equal(index.get("901/1"), "so-9001");
    assert.equal(index.get("901/2"), "so-9002");
    assert.equal(index.get("901/3"), "so-9003(1)");
  });

  test("an unset pin cannot govern", () => {
    for (const soPin of UNSET_PINS) {
      const sample = row("901/1", soPin);
      assert.equal(soPinAllowsGoverning(soPin), false, JSON.stringify(soPin));
      assert.equal(rowMayGovern(sample), false, JSON.stringify(soPin));
      assert.equal(buildGoverningIndex([sample]).size, 0, JSON.stringify(soPin));
    }
  });

  test("the index keeps set pins and drops unset pins", () => {
    const kept = row("901/1", "so-9001");
    const padded = row("901/2", " so-9002 ");
    const unknown = row("901/3", "unknown");
    const upper = row("901/4", " UNKNOWN ");
    const blank = row("901/5", "");
    assert.equal(rowMayGovern(kept), true);
    assert.equal(rowMayGovern(padded), true);
    assert.equal(rowMayGovern(unknown), false);
    assert.equal(rowMayGovern(upper), false);
    assert.equal(rowMayGovern(blank), false);
    const index = buildGoverningIndex([kept, padded, unknown, upper, blank]);
    assert.deepEqual([...index.keys()], ["901/1", "901/2"]);
    assert.equal(index.get("901/1"), "so-9001");
    assert.equal(index.get("901/2"), "so-9002");
  });

  test("the parser accepts one trailing newline and rejects a malformed map", () => {
    const padded = line("901/1", " so-9001 ");
    const withNewline = parseSrSoMap(mapText([padded], true));
    const withoutNewline = parseSrSoMap(mapText([padded], false));
    assert.deepEqual(withNewline, withoutNewline);
    assert.equal(withNewline.length, 1);
    assert.equal(withNewline[0].ruling, "901/1");
    assert.equal(withNewline[0].so_pin, " so-9001 ");
    assert.deepEqual(parseSrSoMap(`${HEADER}\n`), []);
    assert.deepEqual(parseSrSoMap(HEADER), []);

    assert.throws(() => parseSrSoMap("ruling\tso_pin\tconfidence\treason\tevidence_line\treview_state\n"), /header/);
    assert.throws(() => parseSrSoMap(`${HEADER}\n901/1\n`), /2 fields/);
    assert.throws(() => parseSrSoMap(`${HEADER}\n901/1\tso-9001\textra\n`), /2 fields/);
    assert.throws(() => parseSrSoMap(mapText([line("", "so-9001")])), /empty ruling/);
    assert.throws(() => parseSrSoMap(mapText([line("901/1", "so-9001"), line("901/1", "so-9002")])), /repeats a ruling/);
    assert.throws(() => parseSrSoMap(`${mapText([line("901/1", "so-9001")])}\n`), /2 fields/);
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
        assert.doesNotThrow(() => governingPinForRuling("901/1"));
        assert.equal(governingPinForRuling("901/1"), null);
        assert.equal(governingSoPinForRuling("901/1"), null);
      } finally {
        resetSrSoMapCacheForTests();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      resetSrSoMapCacheForTests();
    }
  });

  test("a file whose hash differs from the adopted map fails closed", () => {
    const dir = mkdtempSync(join(tmpdir(), "sr-so-map-"));
    try {
      const wrong = join(dir, "wrong.tsv");
      const text = mapText([line("901/1", "so-9001")]);
      writeFileSync(wrong, text);
      const bytes = readMapFile([wrong, join(process.cwd(), MAP_FILE)]);
      if (bytes === null) assert.fail("synthetic map was not readable");
      assert.equal(sha256(bytes), sha256(text));
      assert.notEqual(sha256(bytes), PINNED_SR_SO_MAP_SHA256);

      useSrSoMapCandidatesForTests([wrong]);
      try {
        assert.doesNotThrow(() => governingPinForRuling("901/1"));
        assert.equal(governingPinForRuling("901/1"), null);
        assert.equal(governingSoPinForRuling("901/1"), null);
      } finally {
        resetSrSoMapCacheForTests();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      resetSrSoMapCacheForTests();
    }
  });

  test("the committed map matches its pin and lists 136 governing rows", () => {
    resetSrSoMapCacheForTests();
    try {
      const bytes = readMapFile();
      if (bytes === null) assert.fail("adopted map is not readable");
      assert.equal(sha256(bytes), PINNED_SR_SO_MAP_SHA256);
      const rows = parseSrSoMap(new TextDecoder("utf8", { fatal: true }).decode(bytes));
      assert.equal(rows.length, 136);
      const governing = rows.filter(rowMayGovern);
      assert.equal(governing.length, 136);
      const index = buildGoverningIndex(rows);
      assert.equal(index.size, 136);
      assert.equal(governing.some((item) => item.so_pin === "unknown"), false);
      for (const item of governing) {
        assert.equal(governingPinForRuling(item.ruling), item.so_pin);
        if (item.so_pin.startsWith("so-")) assert.equal(governingSoPinForRuling(item.ruling), item.so_pin);
        else assert.equal(governingSoPinForRuling(item.ruling), null);
      }
      assert.equal(governingPinForRuling("901/1"), null);
      assert.equal(governingSoPinForRuling("901/1"), null);
    } finally {
      resetSrSoMapCacheForTests();
    }
  });
});
