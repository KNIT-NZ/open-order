import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runFixtureFile } from "./wp2-cite-runner";

// WP2 citation fixture gate. The pinned jsonl is the public copy of WP2-CITE-FIXTURES v1.6,
// vendored beside its SHA256SUMS sidecar. The file must match the sidecar byte for byte before
// any row runs, and every row must pass with exactly its expected guards. Changing the gate
// means replacing the jsonl and the sidecar together. Offline: no network, no model.
const PINNED_NAME = "WP2-CITE-FIXTURES-v1.6-public.jsonl";
const PINNED = new URL(`./fixtures/wp2/${PINNED_NAME}`, import.meta.url);
const SUMS = new URL("./fixtures/wp2/WP2-CITE-FIXTURES-v1.6-public.SHA256SUMS", import.meta.url);
const PINNED_ROWS = 298;

test("WP2 citation fixtures: the pinned gate file matches its SHA256SUMS sidecar", () => {
  const entry = readFileSync(SUMS, "utf8").split("\n").find((line) => line.endsWith(`  ${PINNED_NAME}`));
  assert.ok(entry, "the sidecar names the pinned jsonl");
  const sha = createHash("sha256").update(readFileSync(PINNED)).digest("hex");
  assert.equal(sha, entry.split("  ")[0], "the pinned jsonl differs from its recorded sha256");
});

test("WP2 citation fixtures: every pinned row passes with exactly its guards", () => {
  const report = runFixtureFile(fileURLToPath(PINNED));
  assert.equal(report.total, PINNED_ROWS);
  assert.deepEqual(report.failures.map((failure) => `${failure.id}: ${failure.reason}`), []);
  assert.equal(report.passed, PINNED_ROWS);
});

// Optional local run against another fixture file, e.g. a candidate gate. Skipped when unset.
test("WP2 citation fixtures: a local jsonl named in WP2_CITE_FIXTURES", (t) => {
  const path = process.env.WP2_CITE_FIXTURES;
  if (!path) {
    t.skip("WP2_CITE_FIXTURES is unset");
    return;
  }
  const report = runFixtureFile(path);
  console.log(JSON.stringify({ rows: report.total, passed: report.passed, failing: report.failures.map((failure) => failure.id) }));
  assert.deepEqual(report.failures.map((failure) => `${failure.id}: ${failure.reason}`), []);
});
