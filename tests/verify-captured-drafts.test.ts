// Offline captured-answer check: synthetic rows only; no file is written.
import assert from "node:assert/strict";
import test from "node:test";
import { checkCapturedRows, packSha256, renderCapturedReport, type CapturedRow } from "../scripts/verify-captured-drafts";

const QUOTE = "The House may suspend the sitting when the Speaker so decides.";
const units = [{ sectionId: "s1", citationLabel: "SO 1", documentCorpus: "standing_orders", heading: "Suspension", sectionContent: QUOTE }];
const PIN = "a".repeat(64);
const row = (rowId: string, draftText: string, extra: Partial<CapturedRow> = {}): CapturedRow => ({
  rowId, question: "May the House suspend the sitting?", draftText, unitIds: ["s1"], askedAct: null,
  corpusSha256: PIN, servedInCapture: true, ...extra,
});

test("captured rows: verdicts and codes only, false allows counted, other newly withheld rows listed", () => {
  const rows = [
    row("r1", `Bottom line:\n${QUOTE} [SO 1]`),
    row("r2", "Bottom line:\nThe House can pause the sitting whenever it likes [SO 1]."),
    row("r3", "Bottom line:\nThe House must suspend the sitting when the Speaker so decides [SO 1]."),
    row("r4", `Bottom line:\n${QUOTE} [SO 1]`, { corpusSha256: "b".repeat(64) }),
    row("r5", `Bottom line:\n${QUOTE} [SO 1]`, { unitIds: ["s1", "s9"] }),
  ];
  const { verdicts, summary } = checkCapturedRows(rows, { packSha256: packSha256(units), units }, new Set(["r2", "r3", "r9"]), PIN);
  assert.deepEqual(verdicts, [
    { rowId: "r1", verdict: "serve", codes: [] },
    { rowId: "r2", verdict: "withhold", codes: ["verify_no_witness"] },
    { rowId: "r3", verdict: "withhold", codes: ["verify_modality"] },
    { rowId: "r4", verdict: "withhold", codes: ["verify_corpus_version"] },
    { rowId: "r5", verdict: "withhold", codes: ["verify_cite_unresolved"] },
  ]);
  assert.deepEqual(summary, { rows: 5, withheld: 4, falseAllows: 2, falseAllowsCaught: 2, newlyWithheldOther: ["r4", "r5"], missingFalseAllowIds: ["r9"] });
  const report = renderCapturedReport(verdicts, summary);
  assert.equal(report.includes("suspend"), false, "no answer text in the report");
  assert.match(report, /# false allows caught\t2\/2/);
});

test("a units file whose sha256 does not match stops the run", () => {
  assert.throws(() => checkCapturedRows([], { packSha256: "0".repeat(64), units }, new Set(), PIN), /sha256 mismatch/);
});
