// The network guard is preloaded with node --import before this module loads.
import fs from "node:fs";
import path from "node:path";
import { answerGrantsProhibitedAct } from "@/lib/ai/act-actor";
import { runRouteScenario } from "./route-harness";
import { buildOw2Cases } from "./corpora/ow2";
import { buildBlindSoCases } from "./corpora/blind-so";
import { buildUnitPolarityCases } from "./corpora/unit-polarity";
import { buildMatrixScenarios, buildG4Scenarios, buildGridScenarios } from "./corpora/route-matrix";
import { buildSoPackCases, buildTargetedSoCases, buildCorpusMatrixV12Cases } from "./corpora/so-pack";
import { buildGrid484Cases, buildGrid8000Cases } from "./corpora/synthetic-grids";
import { buildGoverningRoleScenarios } from "./corpora/governing-role-grid";
import { DIFFERENTIAL_CORPUS } from "./corpora/names";
import type { DirectCase, RouteScenario, SideCorpusOutput, SideRunOutput } from "./corpora/types";

function getArg(flag: string, envName: string, fallback?: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1]!;
  if (process.env[envName]) return process.env[envName]!;
  if (fallback !== undefined) return fallback;
  throw new Error("Missing required argument " + flag + " (or env " + envName + ")");
}

function runDirectCorpus(name: string, cases: DirectCase[]): SideCorpusOutput {
  const t0 = performance.now();
  const outcomes = cases.map((c) => ({
    id: c.id,
    withheld: answerGrantsProhibitedAct(c.claim, c.units),
    claim: c.claim.replace(/\s+/g, " ").slice(0, 180),
    ...(c.note ? { note: c.note } : {}),
  }));
  return { name, elapsedMs: Math.round(performance.now() - t0), cases: outcomes };
}

async function runRouteCorpus(name: string, scenarios: RouteScenario[]): Promise<SideCorpusOutput> {
  const t0 = performance.now();
  const outcomes = [];
  for (const sc of scenarios) {
    const res = await runRouteScenario(sc);
    outcomes.push({
      id: sc.id,
      withheld: res.withheld,
      claim: sc.bottom.replace(/\s+/g, " ").slice(0, 180),
    });
  }
  return { name, elapsedMs: Math.round(performance.now() - t0), cases: outcomes };
}

async function main() {
  const repoRoot = path.resolve(getArg("--repo-root", "REPO_ROOT", process.cwd()));
  const outFile = path.resolve(getArg("--out-file", "SIDE_OUT_FILE"));
  const seed = Number(getArg("--seed", "SEED", "2026"));
  const gridN = Number(getArg("--grid-n", "GRID_N", "500"));

  const tAll = performance.now();
  const corpora: SideCorpusOutput[] = [];
  corpora.push(runDirectCorpus(DIFFERENTIAL_CORPUS.ow2, buildOw2Cases(repoRoot)));
  corpora.push(await runRouteCorpus(DIFFERENTIAL_CORPUS.matrix, buildMatrixScenarios()));
  corpora.push(await runRouteCorpus(DIFFERENTIAL_CORPUS.g4, buildG4Scenarios()));
  corpora.push(runDirectCorpus(DIFFERENTIAL_CORPUS.blind, buildBlindSoCases(repoRoot)));
  corpora.push(runDirectCorpus(DIFFERENTIAL_CORPUS.unit, buildUnitPolarityCases()));
  corpora.push(await runRouteCorpus(DIFFERENTIAL_CORPUS.grid, buildGridScenarios(seed, gridN)));
  corpora.push(runDirectCorpus(DIFFERENTIAL_CORPUS.soPack, buildSoPackCases(repoRoot)));
  corpora.push(runDirectCorpus(DIFFERENTIAL_CORPUS.targetedSo, buildTargetedSoCases(repoRoot)));
  corpora.push(runDirectCorpus(DIFFERENTIAL_CORPUS.corpusMatrixV12, buildCorpusMatrixV12Cases(repoRoot)));
  corpora.push(runDirectCorpus(DIFFERENTIAL_CORPUS.grid484, buildGrid484Cases()));
  corpora.push(runDirectCorpus(DIFFERENTIAL_CORPUS.grid8000, buildGrid8000Cases(seed)));
  corpora.push(await runRouteCorpus(DIFFERENTIAL_CORPUS.governingRole, buildGoverningRoleScenarios()));

  const output: SideRunOutput = {
    sideDir: process.cwd(),
    seed,
    gridN,
    totalElapsedMs: Math.round(performance.now() - tAll),
    corpora,
  };
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(output), "utf8");
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(2);
  },
);
