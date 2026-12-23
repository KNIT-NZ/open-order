// Settled Scope keep/strip ledger. A later head that flips an entry fails.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { scopeProseLineKept } from "../lib/p807cq/q04-prompt";

test("scope ledger v1", () => {
  const file = join(dirname(fileURLToPath(import.meta.url)), "scope-ledger-v3.tsv");
  const rows = readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .slice(1)
    .map((row) => {
      const tab = row.indexOf("\t");
      return { expected: row.slice(0, tab), line: row.slice(tab + 1) };
    })
    .filter((row) => row.expected === "KEPT" || row.expected === "STRIP");
  assert.equal(rows.length, 1203);
  for (const row of rows) {
    assert.equal(scopeProseLineKept(row.line), row.expected === "KEPT", row.line);
  }
});
