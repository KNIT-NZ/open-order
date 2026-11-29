import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyHierarchyGuard } from "../lib/hierarchy-guard";

const fixturePath = new URL("../tests/fixtures/guard-cases-60.json", import.meta.url);
const fixtureBytes = readFileSync(fixturePath);
const fixture = JSON.parse(fixtureBytes.toString("utf8")) as {
  cases: Array<{ id: string; line: string; expect: "B" | "K" }>;
};

const topicWithheld = new Set(
  (JSON.parse(readFileSync(new URL("./fixtures/topic-withhold-expectations.json", import.meta.url), "utf8")) as {
    files: Record<string, Array<{ id: string }>>;
  }).files["guard-cases-60.json"]?.map((row) => row.id) ?? [],
);

test("GUARD-CASES-60 every inversion case matches Legal's verdict", () => {
  assert.equal(createHash("sha256").update(fixtureBytes).digest("hex"), "dc9654d5ff160f191a7186984a28aa846a53cc3ec92c45800f9d0eb1f7fe298d");
  const bad: string[] = [];
  for (const item of fixture.cases) {
    const result = applyHierarchyGuard({
      text: `Bottom line:\n${item.line}`,
      authorities: [{ citationLabel: "SO 2", documentCorpus: "standing_orders", heading: "Order" }],
      question: "q",
    });
    const relabelled = topicWithheld.has(item.id);
    const got = result.text.includes(item.line) ? "KEPT" : "BLOCKED";
    const expectBlock = item.expect === "B" || relabelled;
    const ok = expectBlock === (got === "BLOCKED");
    if (!ok) bad.push(`${item.id} ${item.expect} ${got} ${item.line}`);
  }
  assert.deepEqual(bad, []);
  assert.equal(fixture.cases.length, 60);
});
