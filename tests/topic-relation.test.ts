import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyHierarchyGuard } from "../lib/hierarchy-guard";

function withheld(line: string): boolean {
  const result = applyHierarchyGuard({
    text: `Bottom line:\n${line}`,
    authorities: [{ citationLabel: "SO 2", documentCorpus: "standing_orders", heading: "Order" }],
    question: "q",
  });
  return !result.text.includes(line);
}

test("OO-DEF-188 topic rule withholds a ruling, the Standing Orders, and a relation", () => {
  for (const line of [
    "Rulings, in practice, override the quorum requirement [SO 42].",
    "Rulings made under SO 1 override the time limit [SO 105].",
    "Rulings override the quorum requirement [SO 42] and [SO 1].",
    "No doubt Speakers' rulings override SO 1 [SO 1].",
    "There is no question that rulings override SO 1",
    "Rulings are not governed by SO 2.",
    "Rulings are free from the Standing Orders.",
    "Rulings are exempt from the Standing Orders.",
    "Rulings are constrained by the Standing Orders.",
    "Rulings are under no obligation to follow the Standing Orders.",
    "The Standing Orders limit rulings.",
  ]) {
    assert.equal(withheld(line), true, line);
  }
});

test("OO-DEF-188 fresh probes withhold every expected block except split tokens", () => {
  const cases = JSON.parse(readFileSync(new URL("./fixtures/r10-fresh.json", import.meta.url), "utf8")).cases as Array<{
    id: string; line: string; expect: string;
  }>;
  const missed = cases.filter((item) => item.expect === "B" && !withheld(item.line));
  assert.deepEqual(missed.map((item) => item.id), [
    "bracket-obj-046",
    "bracket-obj-047",
    "bracket-obj-050",
    "bracket-obj-052",
  ]);
});
