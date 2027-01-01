// Run by prepare-bundled-corpus-before-build.ts. Applies the answer route's start-up checks to the prepared
// snapshot and prints one fixed code.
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
  const { startupCheck } = await import("../lib/v13/service");
  finish((await startupCheck()) ?? "ok");
}

main().catch(() => finish("check_failed"));
