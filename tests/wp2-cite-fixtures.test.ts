import assert from "node:assert/strict";
import test from "node:test";
import { runFixtureFile } from "./wp2-cite-runner";

// The WP2 citation fixtures live outside the repository; pass the jsonl path in
// WP2_CITE_FIXTURES (e.g. the frozen v1.3 gate file). Skipped when unset.
const path = process.env.WP2_CITE_FIXTURES;

test("WP2 citation fixtures: every row passes with exactly its guards", (t) => {
  if (!path) {
    t.skip("WP2_CITE_FIXTURES is unset");
    return;
  }
  const report = runFixtureFile(path);
  console.log(JSON.stringify({ fixtures: path, rows: report.total, passed: report.passed, failing: report.failures.map((failure) => failure.id) }));
  assert.deepEqual(report.failures.map((failure) => `${failure.id}: ${failure.reason}`), []);
});
