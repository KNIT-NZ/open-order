// Run by prepare-bundled-corpus-before-build.ts. Applies the answer route's start-up checks to the prepared
// snapshot and prints one fixed code. When they pass it records the rows the route reads beside the snapshot.
import { writeSync } from "node:fs";

function finish(code: string): never {
  writeSync(1, code + "\n");
  process.exit(code === "ok" ? 0 : 1);
}

process.on("uncaughtException", () => finish("check_failed"));
process.on("unhandledRejection", () => finish("check_failed"));
for (const k of ["log", "info", "warn", "error", "debug"] as const) console[k] = () => {};

async function main(): Promise<void> {
  if (process.env.OPEN_ORDER_BUNDLED_CORPUS !== "1") finish("check_failed");
  const { removeRecordedReads, writeRecordedReads } = await import("../lib/corpus/snapshot-db");
  // The check reads the snapshot itself, never rows recorded by an earlier build.
  removeRecordedReads();
  const { startupCheck } = await import("../lib/v13/service");
  const refused = await startupCheck();
  if (refused) finish(refused);
  const { CORPUS_SQL } = await import("../lib/v13/corpus");
  const { EDITION_FACTS_SQL } = await import("../lib/edition-facts");
  await writeRecordedReads([CORPUS_SQL, EDITION_FACTS_SQL]);
  finish("ok");
}

main().catch(() => finish("check_failed"));
