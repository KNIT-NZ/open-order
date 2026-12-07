// Offline claim-support check of captured answers. No network, database, environment read or model call.
//
// usage: node --import tsx scripts/verify-captured-drafts.ts --drafts ROWS.jsonl --units UNITS.json [--fa-ids IDS.txt] --out OUT.tsv
//
// ROWS.jsonl: one JSON object per line:
//   { "rowId", "question", "draftText", "unitIds": [sectionId...], "askedAct": { "action", "verb", "object" } | null,
//     "corpusSha256", "producerTruncated": false, "actLabels": [], "forumLabels": [], "evidenceGaps": [],
//     "servedInCapture": true }
//   draftText is the captured served answer text.
// UNITS.json: { "packSha256": "<hex>", "units": [{ "sectionId", "citationLabel", "documentCorpus", "heading", "sectionContent" }] }
//   packSha256 is the sha256 of JSON.stringify(units) as parsed; a mismatch stops the run.
// IDS.txt: row ids of the hand-read false allows, one per line.
// OUT.tsv: rowId, verdict and codes only; no question or answer text. Refuses to overwrite an existing file.
// Input files are supplied at run time from outside the repository and are never committed.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import provenance from "../data/sources/standing-orders-2026.provenance.json";
import { producerView, verifyClaimSupport, type VerifierUnit } from "../lib/ai/claim-support-verifier";
import { claimSupportRouteLines } from "../lib/open-order/claim-support-input";

export type CapturedRow = {
  rowId: string;
  question: string;
  draftText: string;
  unitIds: string[];
  askedAct: { action?: string | null; verb?: string | null; object?: string | null } | null;
  corpusSha256: string;
  producerTruncated?: boolean;
  actLabels?: string[];
  forumLabels?: string[];
  evidenceGaps?: string[];
  servedInCapture: boolean;
};
export type UnitsFile = { packSha256: string; units: VerifierUnit[] };
export type RowVerdict = { rowId: string; verdict: "serve" | "withhold"; codes: string[] };
export type CapturedSummary = {
  rows: number;
  withheld: number;
  falseAllows: number;
  falseAllowsCaught: number;
  newlyWithheldOther: string[];
  missingFalseAllowIds: string[];
};

export function packSha256(units: readonly VerifierUnit[]): string {
  return createHash("sha256").update(JSON.stringify(units), "utf8").digest("hex");
}

/** Check every row; the same input builder as the route. */
export function checkCapturedRows(rows: readonly CapturedRow[], unitsFile: UnitsFile, falseAllowIds: ReadonlySet<string>, pinnedSha256: string = provenance.candidateSha256): { verdicts: RowVerdict[]; summary: CapturedSummary } {
  if (packSha256(unitsFile.units) !== unitsFile.packSha256) throw new Error("units file sha256 mismatch");
  const byId = new Map(unitsFile.units.map((unit) => [unit.sectionId, unit]));
  const verdicts: RowVerdict[] = [];
  for (const row of rows) {
    const authorities = row.unitIds.map((id) => byId.get(id)).filter((unit): unit is VerifierUnit => Boolean(unit));
    const missing = authorities.length !== row.unitIds.length;
    const result = verifyClaimSupport({
      question: row.question,
      answerText: row.draftText,
      authorities,
      askedAct: row.askedAct,
      corpus: { editionOk: row.corpusSha256 === pinnedSha256 },
      producerViews: [row.producerTruncated ? producerView(authorities, { limit: 4, slice: 4000 }) : producerView(authorities)],
      routeAuthoredLines: claimSupportRouteLines({
        actLabels: row.actLabels ?? [], forumLabels: row.forumLabels ?? [], evidenceGaps: row.evidenceGaps ?? [], authorities,
      }),
      unconfirmedLabels: [...(row.actLabels ?? []), ...(row.forumLabels ?? [])],
    });
    const codes = [...(missing ? ["verify_cite_unresolved"] : []), ...(result.ok ? [] : result.codes)];
    verdicts.push({ rowId: row.rowId, verdict: codes.length === 0 ? "serve" : "withhold", codes });
  }
  const seen = new Set(rows.map((row) => row.rowId));
  const falseAllows = verdicts.filter((item) => falseAllowIds.has(item.rowId));
  const servedBefore = new Set(rows.filter((row) => row.servedInCapture).map((row) => row.rowId));
  const summary: CapturedSummary = {
    rows: verdicts.length,
    withheld: verdicts.filter((item) => item.verdict === "withhold").length,
    falseAllows: falseAllows.length,
    falseAllowsCaught: falseAllows.filter((item) => item.verdict === "withhold").length,
    newlyWithheldOther: verdicts.filter((item) => !falseAllowIds.has(item.rowId) && servedBefore.has(item.rowId) && item.verdict === "withhold").map((item) => item.rowId),
    missingFalseAllowIds: [...falseAllowIds].filter((id) => !seen.has(id)),
  };
  return { verdicts, summary };
}

export function renderCapturedReport(verdicts: readonly RowVerdict[], summary: CapturedSummary): string {
  const lines = ["rowId\tverdict\tcodes", ...verdicts.map((item) => `${item.rowId}\t${item.verdict}\t${item.codes.join(",")}`)];
  lines.push(`# rows\t${summary.rows}`);
  lines.push(`# withheld\t${summary.withheld}`);
  lines.push(`# false allows caught\t${summary.falseAllowsCaught}/${summary.falseAllows}`);
  lines.push(`# false-allow ids not in rows\t${summary.missingFalseAllowIds.join(",")}`);
  lines.push(`# other served rows newly withheld\t${summary.newlyWithheldOther.length}\t${summary.newlyWithheldOther.join(",")}`);
  return `${lines.join("\n")}\n`;
}

function argument(argv: readonly string[], name: string): string | null {
  const index = argv.indexOf(name);
  return index >= 0 && index + 1 < argv.length ? argv[index + 1] : null;
}

export function main(argv: readonly string[]): number {
  const draftsPath = argument(argv, "--drafts");
  const unitsPath = argument(argv, "--units");
  const outPath = argument(argv, "--out");
  const idsPath = argument(argv, "--fa-ids");
  if (!draftsPath || !unitsPath || !outPath) {
    process.stderr.write("usage: verify-captured-drafts.ts --drafts ROWS.jsonl --units UNITS.json [--fa-ids IDS.txt] --out OUT.tsv\n");
    return 2;
  }
  if (existsSync(outPath)) {
    process.stderr.write(`refusing to overwrite ${outPath}\n`);
    return 2;
  }
  const rows = readFileSync(draftsPath, "utf8").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line) as CapturedRow);
  const unitsFile = JSON.parse(readFileSync(unitsPath, "utf8")) as UnitsFile;
  const ids = new Set(idsPath ? readFileSync(idsPath, "utf8").split("\n").map((line) => line.trim()).filter(Boolean) : []);
  const { verdicts, summary } = checkCapturedRows(rows, unitsFile, ids);
  writeFileSync(outPath, renderCapturedReport(verdicts, summary), { flag: "wx" });
  process.stdout.write(`rows ${summary.rows}; withheld ${summary.withheld}; false allows caught ${summary.falseAllowsCaught}/${summary.falseAllows}; other served rows newly withheld ${summary.newlyWithheldOther.length}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
