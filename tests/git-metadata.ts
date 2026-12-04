import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Some tests read git metadata with git show or git ls-files. A ZIP export has
// no .git, and a shallow clone may lack the commit a test pins, so those tests
// skip there with this reason. In a full clone the reason is undefined and the
// tests run as before.
const repoRoot = realpathSync(fileURLToPath(new URL("..", import.meta.url)));

export function gitMetadataSkipReason(...objects: string[]): string | undefined {
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (top.error || top.status !== 0) {
    return "git metadata is unavailable (no .git directory, or git failed); run from a full git clone";
  }
  if (realpathSync(top.stdout.trim()) !== repoRoot) {
    return "the working directory is not inside this repository git checkout; run from a full git clone";
  }
  for (const object of objects) {
    const found = spawnSync("git", ["cat-file", "-e", object], { encoding: "utf8" });
    if (found.error || found.status !== 0) {
      return `git history lacks ${object}; run from a full clone, not a shallow one`;
    }
  }
  return undefined;
}
