/**
 * Usage: node --import tsx scripts/wp2-cite-fixtures.ts <fixtures.jsonl> [--json]
 * Runs the WP2 citation fixtures offline and prints the pass count and every failing id.
 * Exit code 0 only when every row passes.
 */
import { runFixtureFile } from "../tests/wp2-cite-runner";

const [path, flag] = process.argv.slice(2);
if (!path) {
  console.error("usage: wp2-cite-fixtures.ts <fixtures.jsonl> [--json]");
  process.exit(2);
}
const report = runFixtureFile(path);
if (flag === "--json") console.log(JSON.stringify(report, null, 2));
else {
  console.log(`rows ${report.total} pass ${report.passed} fail ${report.failures.length} (invalid rows detected by some guard: ${report.detected})`);
  for (const failure of report.failures) console.log(`FAIL ${failure.id}: ${failure.reason}`);
}
process.exit(report.failures.length === 0 ? 0 : 1);
