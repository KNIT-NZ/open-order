// The build command runs this before `next build`.
// It prepares the snapshot only when OPEN_ORDER_BUNDLED_CORPUS is exactly "1".
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

type Spawn = typeof spawnSync;

export function prepareBeforeNextBuild(env: NodeJS.ProcessEnv = process.env, spawn: Spawn = spawnSync): number {
  if (env.OPEN_ORDER_BUNDLED_CORPUS !== "1") return 0;
  const result = spawn(process.execPath, ["--import", "tsx", "scripts/prepare-bundled-corpus.ts"], {
    stdio: "inherit",
    env,
  });
  if (result.status === 0) return 0;
  return result.status ?? 1;
}

function main(): void {
  const status = prepareBeforeNextBuild();
  if (status !== 0) process.exit(status);
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entry) main();
