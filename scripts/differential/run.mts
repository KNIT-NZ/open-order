import { installNetworkGuard } from "./network-guard";
installNetworkGuard();

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SideRunOutput } from "./corpora/types";
import {
  decideDifferentialGate,
  formatWsCountLines,
  initialSyntheticGridN,
  readFlipManifest,
  shouldReevaluateFullGrid,
  FULL_SYNTHETIC_GRID_N,
  type FlipManifest,
} from "./gate";

function getArg(flag: string, envName: string, fallback?: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1]!;
  if (process.env[envName]) return process.env[envName]!;
  if (fallback !== undefined) return fallback;
  throw new Error("Missing required argument " + flag + " (or env " + envName + ")");
}

type DiffRow = {
  corpus: string;
  direction: "w->s" | "s->w";
  id: string;
  claim: string;
  note: string;
};

type CorpusSummary = {
  name: string;
  total: number;
  same_w: number;
  same_s: number;
  w_to_s: number;
  s_to_w: number;
  baseMs: number;
  headMs: number;
};

const PLACEHOLDER_DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

function workerEnv(sideDir: string, tsconfigPath: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    TZ: "UTC",
    NODE_ENV: "test",
    TSX_DISABLE_CACHE: "1",
    NODE_DISABLE_COMPILE_CACHE: "1",
    NODE_OPTIONS: "--max-old-space-size=3072",
    NODE_PATH: path.join(sideDir, "node_modules"),
    TSX_TSCONFIG_PATH: tsconfigPath,
    OPEN_ORDER_INFERENCE_MODE: "zero-billed-test",
    DATABASE_URL: PLACEHOLDER_DATABASE_URL,
    NEXT_TELEMETRY_DISABLED: "1",
  };
  for (const name of ["PATH", "HOME", "TMPDIR", "CI"]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

function runSide(
  sideDir: string,
  repoRoot: string,
  outFile: string,
  seed: string,
  gridN: string,
  workerPath: string,
): SideRunOutput {
  const tsconfigPath = path.join(sideDir, "tsconfig.json");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const loaderPath = path.join(sideDir, "node_modules", "tsx", "dist", "loader.mjs");
  const guardPath = path.join(here, "network-guard.ts");
  execFileSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(loaderPath).href,
      "--import",
      pathToFileURL(guardPath).href,
      workerPath,
      "--repo-root",
      repoRoot,
      "--out-file",
      outFile,
      "--seed",
      seed,
      "--grid-n",
      gridN,
    ],
    { cwd: sideDir, env: workerEnv(sideDir, tsconfigPath), stdio: "inherit" },
  );
  return JSON.parse(fs.readFileSync(outFile, "utf8")) as SideRunOutput;
}

function compareSides(baseOut: SideRunOutput, headOut: SideRunOutput): {
  summaries: CorpusSummary[];
  wsRows: DiffRow[];
  swRows: DiffRow[];
  evaluated: Array<{ corpus: string; id: string }>;
} {
  const headByCorpus = new Map(headOut.corpora.map((c) => [c.name, c]));
  const summaries: CorpusSummary[] = [];
  const wsRows: DiffRow[] = [];
  const swRows: DiffRow[] = [];
  const evaluated: Array<{ corpus: string; id: string }> = [];

  for (const bc of baseOut.corpora) {
    const hc = headByCorpus.get(bc.name);
    if (!hc) throw new Error("Missing head corpus: " + bc.name);
    if (bc.cases.length !== hc.cases.length) {
      throw new Error("Case count mismatch in " + bc.name + ": base=" + bc.cases.length + " head=" + hc.cases.length);
    }
    let sameW = 0;
    let sameS = 0;
    let ws = 0;
    let sw = 0;
    for (let i = 0; i < bc.cases.length; i += 1) {
      const b = bc.cases[i]!;
      const h = hc.cases[i]!;
      if (b.id !== h.id) throw new Error("Case id mismatch in " + bc.name + " at " + i + ": " + b.id + " vs " + h.id);
      evaluated.push({ corpus: bc.name, id: b.id });
      if (b.withheld === h.withheld) {
        if (b.withheld) sameW += 1;
        else sameS += 1;
      } else if (b.withheld && !h.withheld) {
        ws += 1;
        wsRows.push({ corpus: bc.name, direction: "w->s", id: b.id, claim: b.claim, note: b.note ?? "" });
      } else {
        sw += 1;
        swRows.push({ corpus: bc.name, direction: "s->w", id: b.id, claim: b.claim, note: b.note ?? "" });
      }
    }
    summaries.push({
      name: bc.name,
      total: bc.cases.length,
      same_w: sameW,
      same_s: sameS,
      w_to_s: ws,
      s_to_w: sw,
      baseMs: bc.elapsedMs,
      headMs: hc.elapsedMs,
    });
  }
  return { summaries, wsRows, swRows, evaluated };
}

function main() {
  const baseDir = path.resolve(getArg("--base-dir", "BASE_DIR"));
  const headDir = path.resolve(getArg("--head-dir", "HEAD_DIR"));
  const repoRoot = path.resolve(getArg("--repo-root", "REPO_ROOT", headDir));
  const outDir = path.resolve(getArg("--out-dir", "OUT_DIR"));
  const seed = getArg("--seed", "SEED", "2026");
  const requestedGridN = getArg("--grid-n", "GRID_N", "500");

  fs.mkdirSync(outDir, { recursive: true });
  const here = path.dirname(fileURLToPath(import.meta.url));
  const workerPath = path.join(here, "side-worker.mts");
  const manifest: FlipManifest = readFlipManifest(path.join(here, "flip-manifest.json"));
  let gridN = initialSyntheticGridN(requestedGridN, manifest.entries.length);
  if (gridN !== requestedGridN) {
    console.log("synthetic grid rows: requested=" + requestedGridN + " effective=" + gridN + " reason=manifest");
  }

  const t0 = performance.now();
  let baseOut = runSide(baseDir, repoRoot, path.join(outDir, "side-base.json"), seed, gridN, workerPath);
  let headOut = runSide(headDir, repoRoot, path.join(outDir, "side-head.json"), seed, gridN, workerPath);
  let compared = compareSides(baseOut, headOut);
  // The 500-row pull-request sample cannot vouch for a grid id past that sample.
  if (shouldReevaluateFullGrid(Number(gridN), compared.wsRows.length)) {
    const widened = String(FULL_SYNTHETIC_GRID_N);
    console.log("synthetic grid rows: requested=" + gridN + " effective=" + widened + " reason=w->s");
    gridN = widened;
    baseOut = runSide(baseDir, repoRoot, path.join(outDir, "side-base.json"), seed, gridN, workerPath);
    headOut = runSide(headDir, repoRoot, path.join(outDir, "side-head.json"), seed, gridN, workerPath);
    compared = compareSides(baseOut, headOut);
  }
  const wallMs = Math.round(performance.now() - t0);
  const { summaries, wsRows, swRows, evaluated } = compared;
  if (manifest.entries.some((entry) => entry.corpus === "grid") && Number(gridN) < FULL_SYNTHETIC_GRID_N) {
    throw new Error("listed grid ids were not evaluated on the full row set");
  }
  const decision = decideDifferentialGate(summaries.map((s) => s.total), [...wsRows, ...swRows], manifest, evaluated);

  const totalCases = summaries.reduce((a, s) => a + s.total, 0);
  const totalWS = wsRows.length;
  const totalSW = swRows.length;

  const report = {
    seed: Number(seed),
    gridN: Number(gridN),
    wallMs,
    baseTotalMs: baseOut.totalElapsedMs,
    headTotalMs: headOut.totalElapsedMs,
    totalCases,
    totalWS,
    totalSW,
    wsListed: decision.listedWs,
    wsUnlisted: decision.unlistedWs,
    wsNotObserved: decision.stale,
    wsAbsent: decision.absent,
    gate: decision.result,
    corpora: summaries,
    wsFlips: wsRows,
    swFlips: swRows,
  };
  fs.writeFileSync(path.join(outDir, "differential-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");

  const tsvLines = [
    "corpus\tdirection\tid\tclaim\tnote",
    ...[...wsRows, ...swRows].map((r) => [r.corpus, r.direction, r.id, r.claim.replace(/\t/g, " "), r.note.replace(/\t/g, " ")].join("\t")),
  ];
  fs.writeFileSync(path.join(outDir, "differential-sw-delta.tsv"), tsvLines.join("\n") + "\n", "utf8");

  const mdLines = [
    "### Differential Corpus Summary",
    "",
    "| Corpus | Total | same_w | same_s | w->s | s->w | Base (ms) | Head (ms) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|",
    ...summaries.map(
      (s) =>
        "| " +
        [s.name, s.total, s.same_w, s.same_s, s.w_to_s, s.s_to_w, s.baseMs, s.headMs].join(" | ") +
        " |",
    ),
    "",
    "Totals: cases=" + totalCases + " w->s=" + totalWS + " s->w=" + totalSW + " wallMs=" + wallMs + " gate=" + report.gate,
    ...formatWsCountLines(decision),
  ];
  const md = mdLines.join("\n") + "\n";
  fs.writeFileSync(path.join(outDir, "differential-summary.md"), md, "utf8");
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md, "utf8");
  }
  console.log(md);

  if (report.gate === "FAIL") {
    const empty = summaries.filter((s) => s.total === 0).map((s) => s.name);
    if (totalCases === 0 || empty.length > 0) {
      console.error(
        "HARD FAIL: incomplete differential run (cases=" +
          totalCases +
          (empty.length > 0 ? ", empty=" + empty.join(",") : "") +
          ").",
      );
    }
    if (decision.unlistedWs > 0) {
      console.error("HARD FAIL: " + decision.unlistedWs + " withhold->serve flip(s) detected.");
    }
    if (decision.stale.length > 0) {
      console.error("HARD FAIL: " + decision.stale.length + " listed withhold->serve flip(s) not observed.");
    }
    if (decision.absent.length > 0) {
      console.error("HARD FAIL: " + decision.absent.length + " listed id(s) not in corpus.");
    }
    process.exit(1);
  }
  process.exit(0);
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    main();
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}
