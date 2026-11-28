import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { committedRulings } from "../lib/authority-instrument";

// Pair set of the expanded index at ef41c6f, before heading ranges were shared.
const PAIR_COUNT = 13868;
const PAIR_SHA256 = "1c635247df9fc1bde0097967879edd906cfad56b943620c3372a0519cc47494c";

type SoRef = { label?: string };
type CompactRuling = { soRefs?: SoRef[]; heading?: string; linkage?: string };
type CompactFile = { headings: Record<string, string[]>; rulings: Record<string, CompactRuling> };

function soLabel(number: string): string {
  return number.startsWith("SO ") ? number : `SO ${number}`;
}

function pairsFromCompact(file: CompactFile): string[] {
  const pairs = new Set<string>();
  for (const [ruling, row] of Object.entries(file.rulings)) {
    for (const ref of row.soRefs ?? []) {
      if (ref.label?.startsWith("SO ")) pairs.add(`${ruling}\t${ref.label}`);
    }
    const numbers = row.heading ? file.headings[row.heading] ?? [] : [];
    for (const number of numbers) pairs.add(`${ruling}\t${soLabel(number)}`);
  }
  return [...pairs].sort();
}

const file = JSON.parse(readFileSync(new URL("../data/reference/sr2023-so-refs.json", import.meta.url), "utf8")) as CompactFile;

test("the compact rulings index resolves the same Standing Order pairs for every ruling", () => {
  assert.equal(Object.keys(file.rulings).length, 1337);
  assert.equal(Object.keys(file.headings).length, 57);
  assert.equal(JSON.stringify(file).includes("headingRefs"), false);
  const pairs = pairsFromCompact(file);
  assert.equal(pairs.length, PAIR_COUNT);
  assert.equal(createHash("sha256").update(`${pairs.join("\n")}\n`).digest("hex"), PAIR_SHA256);
  const resolved = committedRulings();
  for (const [ruling, row] of Object.entries(file.rulings)) {
    const fromFile = new Set<string>();
    for (const ref of row.soRefs ?? []) if (ref.label?.startsWith("SO ")) fromFile.add(ref.label);
    for (const number of row.heading ? file.headings[row.heading] ?? [] : []) fromFile.add(soLabel(number));
    const fromApi = new Set<string>([
      ...(resolved[ruling]?.soRefs ?? []).map((ref) => ref.label),
      ...(resolved[ruling]?.headingRefs ?? []).map((ref) => ref.label),
    ]);
    assert.deepEqual([...fromApi].sort(), [...fromFile].sort(), ruling);
  }
});
