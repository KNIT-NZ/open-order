/**
 * Offline spike runner. Takes a units file, a rows file, an optional edges TSV and an output path, all by path.
 * Writes ONLY to the output path (created exclusively; an existing file stops the run). Question and answer text go
 * nowhere else: stdout carries one count line, and nothing is logged. Evidence spans are never written; per-item
 * records carry codes, offsets and sha256 only. The model call is injected; tests pass a fake caller.
 *
 * Rank signals (planner-off lexicalFit, routeFit, flags, dvd_match, searchRank per unit) come from a signals file by path; a row
 * with no signals is withheld with rank_signals_missing and no call is made.
 *
 * Inputs are pinned by sha256 (units v2, edges v2, ids v2); a file with another sha stops the run before any output
 * with units_sha_mismatch, edges_sha_mismatch or ids_sha_mismatch.
 *
 * Dry pack (--dry-pack): builds every row pack and writes one size record per row (tokens, units packed, ranked,
 * closure and leaf counts, misfits, skips); no model call is made and the provider module is never loaded.
 *
 * Custody: the output file is created 0600 under umask 077. With --keep-drafts every attempt draft (claims and
 * evidence spans, withheld rows and repairs included) is written to the output only, and the output directory must be
 * private: created 0700 by the runner when absent, otherwise stopped with out_dir_not_private unless already 0700.
 * Drafts never go to stdout or stderr.
 *
 * Usage: node --import tsx scripts/qc1-offline-runner.ts --units U.json --rows R.jsonl --signals S.jsonl --out OUT.jsonl [--edges E.tsv] [--ids IDS.tsv] [--min-gap-ms 13000] [--rank-key K1|K2] [--dry-pack] [--pack ranked|wide] [--wide-budget 100000] [--keep-drafts] [--fill reserve|legacy] [--sr-git-dir DIR | --sr-pack P --sr-status P --sr-refs P]
 *
 * Ranked-arm fill: reserve by default (each ranked unit is admitted with its closure group and leaves, skip-and-continue
 * on an unfit bundle); --fill legacy restores stop-at-first-unfit with closure and leaves after.
 *
 * --pack wide: the whole live SO pool plus one-hop closure and leaves, no ranked cutoff, under --wide-budget (default
 * QC1_WIDE_PACK_BUDGET). The default arm (ranked, 30000) is unchanged.
 *
 * Rulings corpus (offline only, loaded at run time; no ruling text is stored in the repository): --sr-git-dir DIR reads
 * the pinned pack, SO status and heading-reference blobs from a local clone with git cat-file (no fetch, no copy), or
 * --sr-pack P --sr-status P --sr-refs P reads the same bytes from files. The pack is checked against
 * tests/fixtures/SR-PACK-MANIFEST.sha256 and tests/fixtures/sr-fingerprints.json, the other two against their sha256
 * pins; any mismatch stops the run before any output. The ruling units and ruling edges are then built in memory, and
 * the rulings join the ranked stage of the ranked arm under the same rank key (their signals are required like any pool
 * unit). Dry-pack records then carry an sr block: the ruling keys packed, with role, rank and the edge they came by.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, fchmodSync, mkdirSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { draftRow } from "../lib/ai/qc1-drafter";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { createCallPacer } from "../lib/ai/qc1-pacing";
import { buildPack, joinIdsEvidence, loadUnits, parseEdges, parseIds, poolUnits, requireRevokedMarker, type EdgeOptions, type PackArm, type PackFill, type PackResult, type RankKey, type RankSignals } from "../lib/ai/qc1-pack";
import { loadSrCorpus, SR_PACK_BLOB, SR_REFS_BLOB, SR_SIDE_PINS, SR_STATUS_BLOB, type SrPins } from "../lib/ai/qc1-sr-corpus";
import type { TimerClock } from "../lib/ai/qc1-timeouts";

export const ROW_DEADLINE_MS = 270_000;

export type InputPins = { units: string; edges: string; ids: string };
/** sha256 of the only inputs a real run accepts. */
export const QC1_INPUT_PINS: InputPins = {
  units: "ead09f1977fa9194dce88b3adae02ac622879cf7be0f172d517a9aeab5d92d66",
  edges: "d41e47d8652f6c1a220b196de790a058ddacb759f4c4747896df45851209e7a3",
  ids: "7f6f30e5927d4048d6b29262233002828fffe6ce3cb26bfed593fb76a2a71a56",
};
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export type OfflineRunInput = {
  unitsPath: string;
  rowsPath: string;
  outPath: string;
  edgesPath?: string | null;
  /** Optional ids file (closure ids and flags only); needs the edges file, which supplies pins and term names. */
  idsPath?: string | null;
  signalsPath: string;
  /** The model call; never used (and not needed) in a dry pack. */
  caller?: DraftCaller;
  /** Build packs only and write one size record per row; zero model calls. */
  dryPack?: boolean;
  /** Keep every attempt draft in the output records (custody: private directory, file 0600). */
  keepDrafts?: boolean;
  /** Ranked-arm fill, reserve by default. */
  fill?: PackFill;
  /** Pack arm (ranked by default) and its budget (the arm default when absent). */
  arm?: PackArm;
  budget?: number;
  clock?: TimerClock;
  edgeOptions?: EdgeOptions;
  /** Minimum gap between call starts, in ms (default 13000). Waited before each attempt timer and off the row budget. */
  minGapMs?: number;
  /** Rank key (K1 by default). */
  rankKey?: RankKey;
  /** Input sha256 pins; QC1_INPUT_PINS unless given. Every given file is checked; there is no unpinned mode. */
  pins?: InputPins;
  /** Rulings corpus bytes (pack, SO status, heading references), read at run time; absent: no rulings loaded. */
  rulings?: { pack: Buffer; status: Buffer; refs: Buffer } | null;
  /** Rulings pins; the repository manifest, fingerprints and SR_SIDE_PINS unless given. */
  rulingsPins?: SrPins;
};

/** The repository pins for the rulings pack: tests/fixtures/SR-PACK-MANIFEST.sha256 and sr-fingerprints.json. */
export function repoSrPins(): SrPins {
  const fixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "tests", "fixtures");
  return { manifest: readFileSync(join(fixtures, "SR-PACK-MANIFEST.sha256"), "utf8"), fingerprints: readFileSync(join(fixtures, "sr-fingerprints.json")), side: SR_SIDE_PINS };
}

/** Rulings corpus bytes from a local clone by the pinned blob ids (git cat-file, read only; nothing is fetched or written). */
export function readSrBlobs(gitDir: string): { pack: Buffer; status: Buffer; refs: Buffer } {
  const blob = (id: string) => execFileSync("git", ["-C", gitDir, "cat-file", "blob", id], { maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  return { pack: blob(SR_PACK_BLOB), status: blob(SR_STATUS_BLOB), refs: blob(SR_REFS_BLOB) };
}

/** Ruling keys in a pack: key, role, rank and the edge they came by. Keys and numbers only. */
export function srPackSummary(pack: PackResult, loaded: number): Record<string, unknown> {
  const packed = pack.entries.filter((entry) => entry.key.startsWith("sr-"));
  return {
    loaded, packed: packed.map((entry) => ({ key: entry.key, role: entry.role, rank: entry.rank, tokens: entry.tokens, via: entry.via ? `${entry.via.src}/${entry.via.type}` : null })),
    ranked: packed.filter((entry) => entry.role === "ranked").length, closure: packed.filter((entry) => entry.role === "closure").length,
  };
}

/** Rows: a JSON array or JSON lines, each { id | row_id, question }. */
export function readRows(text: string): Array<{ id: string; question: string }> {
  const trimmed = text.trim();
  const values: unknown[] = trimmed.startsWith("[") ? JSON.parse(trimmed) : trimmed.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  return values.map((value) => {
    const row = value as Record<string, unknown>;
    const id = String(row.id ?? row.row_id ?? "");
    const question = typeof row.question === "string" ? row.question : "";
    if (!id || !question) throw new Error("rows_row_unreadable");
    return { id, question };
  });
}

/** Signals: JSON lines, each { id, sectionId, lexicalFit, routeFit, flags, searchRank, dvd_match }; dvd_match is 0 or 1. */
export function readSignals(text: string): Map<string, Map<string, RankSignals>> {
  const out = new Map<string, Map<string, RankSignals>>();
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const row = JSON.parse(line) as Record<string, unknown>;
    const id = String(row.id ?? "");
    const sectionId = String(row.sectionId ?? "");
    if (row.dvd_match !== 0 && row.dvd_match !== 1) throw new Error("signals_bad_dvd_match");
    const signal = { lexicalFit: Number(row.lexicalFit), routeFit: Number(row.routeFit), flags: Number(row.flags), dvd_match: row.dvd_match, searchRank: Number(row.searchRank ?? 0) };
    if (!id || !sectionId) throw new Error("signals_row_unreadable");
    if (!out.has(id)) out.set(id, new Map());
    out.get(id)?.set(sectionId, signal);
  }
  return out;
}

/** Per-row pack size record for a dry pack: counts and keys only, no text. */
export function packSummary(pack: PackResult): Record<string, unknown> {
  const count = (role: string) => pack.entries.filter((entry) => entry.role === role).length;
  const misfits = Object.fromEntries(Object.entries(pack.skipped).filter(([reason]) => reason.endsWith("_over_budget")));
  return {
    tokens: pack.tokens, budget: pack.budget, units: pack.units.length, ranked: count("ranked"), closure: count("closure"), leaves: count("defined_term"),
    misfits: Object.values(misfits).reduce((sum, value) => sum + value, 0), misfit_reasons: misfits, skipped: pack.skipped,
    entries: pack.entries.map((entry) => ({ key: entry.key, role: entry.role, tokens: entry.tokens })),
  };
}

export async function runOffline(input: OfflineRunInput): Promise<{ rows: number; served: number; withheld: number; packed?: number }> {
  if (!input.dryPack && !input.caller) throw new Error("caller_missing");
  const pins = input.pins ?? QC1_INPUT_PINS;
  const unitsBytes = readFileSync(input.unitsPath);
  const units = loadUnits(JSON.parse(unitsBytes.toString("utf8")));
  requireRevokedMarker(units);
  poolUnits(units);
  const edgesBytes = input.edgesPath ? readFileSync(input.edgesPath) : null;
  const evidence = edgesBytes ? parseEdges(edgesBytes.toString("utf8")) : [];
  if (input.idsPath && !input.edgesPath) throw new Error("ids_without_edges");
  const idsBytes = input.idsPath ? readFileSync(input.idsPath) : null;
  const ids = idsBytes ? parseIds(idsBytes.toString("utf8")) : null;
  const edges = ids ? joinIdsEvidence(ids, evidence) : evidence;
  const rows = readRows(readFileSync(input.rowsPath, "utf8"));
  const signals = readSignals(readFileSync(input.signalsPath, "utf8"));
  if (input.rankKey !== undefined && input.rankKey !== "K1" && input.rankKey !== "K2") throw new Error("rank_key_unknown");
  if (input.arm !== undefined && input.arm !== "ranked" && input.arm !== "wide") throw new Error("pack_arm_unknown");
  if (input.fill !== undefined && input.fill !== "reserve" && input.fill !== "legacy") throw new Error("pack_fill_unknown");
  if (input.budget !== undefined && !(Number.isInteger(input.budget) && input.budget > 0)) throw new Error("pack_budget_invalid");
  if (sha256(unitsBytes) !== pins.units) throw new Error("units_sha_mismatch");
  if (edgesBytes && sha256(edgesBytes) !== pins.edges) throw new Error("edges_sha_mismatch");
  if (idsBytes && sha256(idsBytes) !== pins.ids) throw new Error("ids_sha_mismatch");
  const sr = input.rulings ? loadSrCorpus({ ...input.rulings, soUnits: units, pins: input.rulingsPins ?? repoSrPins() }) : null;
  const packUnits = sr ? [...units, ...sr.units] : units;
  const packEdges = sr ? [...edges, ...sr.edges] : edges;
  const pacer = createCallPacer({ minGapMs: input.minGapMs, clock: input.clock });
  const now = pacer.clock.now;
  const fd = openCustodyFile(input.outPath, Boolean(input.keepDrafts));
  let served = 0;
  let packed = 0;
  try {
    for (const row of rows) {
      let pack: ReturnType<typeof buildPack>;
      try {
        pack = buildPack({
          question: row.question, units: packUnits, edges: packEdges, edgeOptions: input.edgeOptions, signals: signals.get(row.id) ?? new Map(), rankKey: input.rankKey, arm: input.arm, budget: input.budget,
          fill: input.fill ?? "reserve", ...(sr ? { rankRulings: true } : {}),
        });
      } catch (error) {
        const code = error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : "pack_failed";
        writeSync(fd, `${JSON.stringify({ id: row.id, status: "withheld", code, answer_text: null, done_keys: [], pack: null, trace: null })}\n`);
        continue;
      }
      if (input.dryPack) {
        packed += 1;
        writeSync(fd, `${JSON.stringify({ id: row.id, status: "dry_pack", code: null, pack: sr ? { ...packSummary(pack), sr: srPackSummary(pack, sr.units.length) } : packSummary(pack) })}\n`);
        continue;
      }
      const outcome = await draftRow({
        question: row.question, pack: pack.units, caller: input.caller as DraftCaller, clock: pacer.clock, gate: pacer.gate, budgetDeadlineAt: now() + ROW_DEADLINE_MS,
        keepDrafts: Boolean(input.keepDrafts),
      });
      if (outcome.status === "served") served += 1;
      const record = {
        id: row.id,
        status: outcome.status,
        code: outcome.code,
        answer_text: outcome.answerText,
        done_keys: Object.keys(outcome.donePayload),
        pack: { tokens: pack.tokens, budget: pack.budget, entries: pack.entries, skipped: pack.skipped },
        // Per attempt: timer outcome, finishReason code and token counts. Numbers and codes only, no text.
        calls: [
          ...outcome.trace.draft.attempts.map((attempt) => ({ task: "draft", ...attempt })),
          ...outcome.trace.repair.attempts.map((attempt) => ({ task: "repair", ...attempt })),
        ],
        trace: outcome.trace,
        ...(input.keepDrafts ? { drafts: outcome.drafts ?? [] } : {}),
      };
      writeSync(fd, `${JSON.stringify(record)}\n`);
    }
  } finally {
    closeSync(fd);
  }
  if (input.dryPack) return { rows: rows.length, served: 0, withheld: rows.length - packed, packed };
  return { rows: rows.length, served, withheld: rows.length - served };
}

/** Open the output exclusively, 0600 under umask 077; with drafts kept the directory must be private (0700). */
function openCustodyFile(outPath: string, privateDir: boolean): number {
  const previous = process.umask(0o077);
  try {
    if (privateDir) {
      const dir = dirname(outPath);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
      if ((statSync(dir).mode & 0o777) !== 0o700) throw new Error("out_dir_not_private");
    }
    const fd = openSync(outPath, "wx", 0o600);
    fchmodSync(fd, 0o600);
    return fd;
  } finally {
    process.umask(previous);
  }
}

function argValue(args: string[], name: string): string | null {
  const at = args.indexOf(name);
  return at >= 0 && at + 1 < args.length ? args[at + 1] : null;
}

async function main(): Promise<void> {
  process.umask(0o077);
  const args = process.argv.slice(2);
  const unitsPath = argValue(args, "--units");
  const rowsPath = argValue(args, "--rows");
  const outPath = argValue(args, "--out");
  const signalsPath = argValue(args, "--signals");
  const gapArg = argValue(args, "--min-gap-ms");
  const minGapMs = gapArg === null ? undefined : Number(gapArg);
  const keyArg = argValue(args, "--rank-key") ?? "K1";
  const armArg = argValue(args, "--pack") ?? "ranked";
  const fillArg = argValue(args, "--fill") ?? "reserve";
  const wideArg = argValue(args, "--wide-budget");
  const wideBudget = wideArg === null ? undefined : Number(wideArg);
  const srGitDir = argValue(args, "--sr-git-dir");
  const srFiles = [argValue(args, "--sr-pack"), argValue(args, "--sr-status"), argValue(args, "--sr-refs")];
  const srFlags = ["--sr-git-dir", "--sr-pack", "--sr-status", "--sr-refs"].filter((flag) => args.includes(flag));
  const badSr = srFlags.length > 0 && !(srGitDir !== null && srFlags.length === 1) && !(srGitDir === null && srFlags.length === 3 && srFiles.every((path) => path !== null));
  const badArm = (armArg !== "ranked" && armArg !== "wide") || (wideBudget !== undefined && (armArg !== "wide" || !(Number.isInteger(wideBudget) && wideBudget > 0)));
  if (badSr || badArm || (fillArg !== "reserve" && fillArg !== "legacy") || !unitsPath || !rowsPath || !outPath || !signalsPath || (minGapMs !== undefined && !(Number.isInteger(minGapMs) && minGapMs >= 0)) || (keyArg !== "K1" && keyArg !== "K2")) {
    process.stderr.write("usage: --units PATH --rows PATH --signals PATH --out PATH [--edges PATH] [--ids PATH] [--min-gap-ms N] [--rank-key K1|K2] [--include-low-precision] [--dry-pack] [--pack ranked|wide] [--wide-budget N] [--keep-drafts] [--fill reserve|legacy] [--sr-git-dir DIR | --sr-pack P --sr-status P --sr-refs P]\n");
    process.exitCode = 2;
    return;
  }
  const dryPack = args.includes("--dry-pack");
  const rulings = srGitDir !== null ? readSrBlobs(srGitDir) : srFlags.length === 3 ? { pack: readFileSync(srFiles[0] as string), status: readFileSync(srFiles[1] as string), refs: readFileSync(srFiles[2] as string) } : null;
  // A dry pack never loads the provider module, so no client exists and no call or network use is possible.
  const caller = dryPack ? undefined : (await import("../lib/ai/qc1-gemini-adapter")).makeGeminiDraftCaller();
  const summary = await runOffline({
    unitsPath, rowsPath, outPath, signalsPath, edgesPath: argValue(args, "--edges"), idsPath: argValue(args, "--ids"), caller, dryPack, arm: armArg as PackArm, budget: wideBudget, keepDrafts: args.includes("--keep-drafts"), fill: fillArg as PackFill,
    edgeOptions: { includeLowPrecision: args.includes("--include-low-precision") }, minGapMs, rankKey: keyArg, rulings,
  });
  process.stdout.write(dryPack ? `rows=${summary.rows} packed=${summary.packed ?? 0}\n` : `rows=${summary.rows} served=${summary.served} withheld=${summary.withheld}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.stderr.write("qc1 runner failed\n");
    process.exitCode = 1;
  });
}
