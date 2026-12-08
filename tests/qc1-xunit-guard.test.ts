// Guard: no loosening of the drafter verification may land without the cross-unit table and loader, the row gate,
// the row holder checks and the acceptance fixtures. Loosenings are found by their code markers and registry.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { QC1_LOOSENING_IDS, QC1_LOOSENINGS } from "../lib/ai/qc1-loosenings";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const MARKER = new RegExp("QC1-" + "LOOSENING:([a-z_]+)", "g");

function markers(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const dir of ["lib/ai", "lib"]) {
    for (const name of readdirSync(join(ROOT, dir))) {
      if (!/\.(?:ts|js|mjs)$/.test(name) || name === "qc1-loosenings.ts") continue;
      for (const match of read(`${dir}/${name}`).matchAll(MARKER)) found.set(match[1], [...(found.get(match[1]) ?? []), `${dir}/${name}`]);
    }
  }
  return found;
}

test("every loosening marker is registered, every registration has a marker, and ids are known", () => {
  const found = markers();
  assert.deepEqual([...found.keys()].sort(), [...QC1_LOOSENINGS].sort());
  for (const id of QC1_LOOSENINGS) assert.ok((QC1_LOOSENING_IDS as readonly string[]).includes(id), id);
  assert.equal(new Set(QC1_LOOSENINGS).size, QC1_LOOSENINGS.length);
});

test("a loosening lands only with the table, the gate, the holder checks and the fixtures in place", async () => {
  if (QC1_LOOSENINGS.length === 0 && markers().size === 0) return;
  for (const path of ["lib/ai/qc1-xunit-table.tsv", "lib/ai/qc1-xunit.ts", "lib/ai/qc1-row-holder.ts", "tests/qc1-xunit-fixtures.test.ts", "tests/qc1-xunit-gate.test.ts", "tests/qc1-row-holder.test.ts"]) {
    assert.ok(existsSync(join(ROOT, path)), `${path} present`);
  }
  const xunit = await import("../lib/ai/qc1-xunit");
  assert.equal(xunit.loadXunitTable().sha256, xunit.XUNIT_TABLE_SHA256, "table loads on its pin");
  assert.match(read("lib/ai/qc1-drafter.ts"), /xunitGate\(current\.draft, verified, options\.pack, options\.question, table\)/, "gate wired into the drafter");
  assert.match(read("lib/ai/qc1-xunit.ts"), /rowHolderCode\(draft, verified, pack, question\)/, "holder checks wired into the gate");
  const holder = await import("../lib/ai/qc1-row-holder");
  assert.deepEqual([holder.HOLDER_WIDENED, holder.HOLDER_SHIFT_NONEXPRESS, holder.LIMITER_DROPPED, holder.EXCLUSIVITY_UNSUPPORTED],
    ["verify_holder_widened", "verify_holder_shift_nonexpress", "verify_limiter_dropped", "verify_exclusivity_unsupported"]);
  const fixtures = read("tests/qc1-xunit-fixtures.test.ts");
  for (const id of ["W:RPN-030", "R:RPN-011", "R:RPN-012", "W:RPN-010", "R:RPN-035", "W:RPN-009", "R:RPN-007", "W:RPN-008"]) assert.ok(fixtures.includes(`"${id}`), `fixture ${id}`);
});
