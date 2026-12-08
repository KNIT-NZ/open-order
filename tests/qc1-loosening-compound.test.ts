// Loosening: a compound single-sentence Bottom line is split into its clauses for the union. Standing Order spans from
// the repository pack; invented claims and Bottom lines.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compoundParts, verifyDraft, type Qc1Draft, type Qc1Item } from "../lib/ai/qc1-drafter";
import { loadUnits } from "../lib/ai/qc1-pack";

const ALL = loadUnits(JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")));
const PACK = ALL.filter((unit) => ["so-4", "so-50"].includes(unit.sectionId));
const QUESTION = "Who decides when a suspended sitting resumes?";
const S50_2 = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";
const S4_3 = "A suspension motion must state the object of or reason for the proposed suspension";
const item = (claim: string, unit: string, leaf: string, span: string): Qc1Item => ({ claim, unit_id: unit, leaf_id: leaf, evidence_span: span, second: null });
const CLAIMS = [
  item("If the Speaker suspends a sitting, the Speaker decides when it resumes.", "so-50", "(2)", S50_2),
  item("A suspension motion must state its object of or reason for the proposed suspension.", "so-4", "(3)", S4_3),
];

test("compound clauses split only when each side has its own subject and verb", () => {
  assert.deepEqual(compoundParts(["The Speaker decides when the sitting resumes, and a suspension motion must state its reason."]),
    ["The Speaker decides when the sitting resumes.", "A suspension motion must state its reason."]);
  assert.deepEqual(compoundParts(["Any member may attend but may participate only by leave."]), ["Any member may attend but may participate only by leave."], "no second subject");
  assert.deepEqual(compoundParts(["One.", "Two."]), ["One.", "Two."], "several sentences are left as they are");
});

test("a compound Bottom line is carried when each clause is carried by its own verified claim", () => {
  const bottom = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes, and a suspension motion must state the object of or reason for the proposed suspension.";
  const draft: Qc1Draft = { bottom_line: bottom, claims: CLAIMS, qualifications: [], partials: [] };
  const verified = verifyDraft(draft, PACK, QUESTION);
  assert.equal(verified.bottomLine.ok, true, JSON.stringify(verified.bottomLine));
  assert.deepEqual(verified.bottomLine.support, [0, 1]);
  const uncarried: Qc1Draft = { ...draft, bottom_line: "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes, and a suspension motion must be printed in the invented journal." };
  assert.equal(verifyDraft(uncarried, PACK, QUESTION).bottomLine.ok, false);
});
