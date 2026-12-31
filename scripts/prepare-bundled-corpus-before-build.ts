// The build command runs this before `next build`.
// It prepares the snapshot only when OPEN_ORDER_BUNDLED_CORPUS is exactly "1".
// With OPEN_ORDER_DECISION_PIPELINE exactly "1" it also requires that snapshot and checks it as the route would.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { decisionPipelineEnabled } from "../lib/v13/switch";

type Spawn = typeof spawnSync;

export const BUILD_CHECK_CODES = ["ok", "bundled_corpus_off", "external_descriptions_set", "bundled_corpus_not_prepared", "corpus_unavailable", "data_invalid", "not_configured", "check_failed"] as const;
type BuildCheckCode = (typeof BUILD_CHECK_CODES)[number];

function checkDecisionPipeline(env: NodeJS.ProcessEnv, spawn: Spawn, report: (line: string) => void): number {
  const say = (code: BuildCheckCode) => { report("decision_pipeline_build_check " + code); return code === "ok" ? 0 : 1; };
  if (env.OPEN_ORDER_BUNDLED_CORPUS !== "1") return say("bundled_corpus_off");
  // A descriptions file outside the repository is not carried into the deployment.
  if (env.OPEN_ORDER_V13_DESCRIPTIONS_FILE) return say("external_descriptions_set");
  const run = (script: string) => {
    try { return spawn(process.execPath, ["--import", "tsx", script], { stdio: ["ignore", "pipe", "ignore"], env, encoding: "utf8" }); }
    catch { return null; }
  };
  if (run("scripts/prepare-bundled-corpus.ts")?.status !== 0) return say("bundled_corpus_not_prepared");
  const checked = run("scripts/check-decision-pipeline-build.ts");
  const code = String(checked?.stdout ?? "").trim();
  if (checked?.status === 0 && code === "ok") return say("ok");
  return say(code === "corpus_unavailable" || code === "data_invalid" || code === "not_configured" ? code : "check_failed");
}

export function prepareBeforeNextBuild(env: NodeJS.ProcessEnv = process.env, spawn: Spawn = spawnSync, report: (line: string) => void = (line) => { process.stderr.write(line + "\n"); }): number {
  if (decisionPipelineEnabled(env)) return checkDecisionPipeline(env, spawn, report);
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
