// Rulings corpus size on the packer basis: the sum of the per-unit charge the packer books for each ruling unit
// (a ranked pack with rulings ranked and no budget limit). The synthetic test always runs. The real total is pinned
// only when the pinned pack blob is present in this clone (read with git cat-file into memory, checked against the
// repository manifest pins, never written); when the blob is absent that test is skipped. No ruling text is kept here.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildPack, type PackUnit, type RankSignals } from "../lib/ai/qc1-pack";
import { assertSrPackPinned, srUnitsFromPack, SR_CORPUS, SR_PACK_BLOB } from "../lib/ai/qc1-sr-corpus";

const SR_UNIT_COUNT = 1337;
const SR_PACKER_TOKENS = 137_147;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function packerTotal(units: readonly PackUnit[]): { count: number; total: number } {
  const zero: RankSignals = { lexicalFit: 0, routeFit: 0, flags: 0, dvd_match: 0, searchRank: 0 };
  const signals = new Map(units.map((unit) => [unit.sectionId, zero] as const));
  const pack = buildPack({ question: "", units, edges: [], signals, rankRulings: true, budget: Number.MAX_SAFE_INTEGER });
  const ranked = pack.entries.filter((entry) => entry.role === "ranked");
  const total = ranked.reduce((sum, entry) => sum + entry.tokens, 0);
  assert.equal(pack.tokens, total, "the pack total is the sum of the per-unit charges");
  return { count: ranked.length, total };
}

function pinnedPackBlob(): Buffer | null {
  try {
    return execFileSync("git", ["-C", ROOT, "cat-file", "blob", SR_PACK_BLOB], { maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

test("packer basis on synthetic ruling units: ceil(chars / 4) + 1 per unit over id, label, heading and content", () => {
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const unit = (n: number, m: number, heading: string | null, content: string): PackUnit => ({
    sectionId: `sr-${n}-${m}`, citationLabel: `SR ${n}/${m}`, documentCorpus: SR_CORPUS, heading, sectionContent: content, revoked: false, path: [],
  });
  const units = [unit(1, 1, "Invented heading", "Invented ruling body."), unit(2, 3, null, "Another invented body,\nwith a note."), unit(30, 12, "H", "x".repeat(401))];
  const expected = units.reduce((sum, item) => sum + Math.ceil(`${item.sectionId} | ${item.citationLabel} | ${item.heading ?? ""}\n${item.sectionContent}`.length / 4) + 1, 0);
  assert.deepEqual(packerTotal(units), { count: 3, total: expected });
  assert.ok(units.every((item) => sha(item.sectionContent).length === 64));
});

const blob = pinnedPackBlob();
test("pinned rulings corpus: 1,337 units total 137,147 on the packer basis", { skip: blob === null ? "pinned rulings pack blob not present in this clone" : false }, () => {
  const pack = blob as Buffer;
  const fixtures = join(ROOT, "tests", "fixtures");
  const pins = assertSrPackPinned(pack, readFileSync(join(fixtures, "SR-PACK-MANIFEST.sha256"), "utf8"), readFileSync(join(fixtures, "sr-fingerprints.json")));
  const units = srUnitsFromPack(JSON.parse(pack.toString("utf8")), pins.rulingCount);
  assert.deepEqual(packerTotal(units), { count: SR_UNIT_COUNT, total: SR_PACKER_TOKENS });
});
