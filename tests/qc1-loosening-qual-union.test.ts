// Loosening: verified qualification spans join the Bottom-line union. Standing Order spans from the repository pack;
// invented claims and Bottom lines.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderAnswer, verifyDraft, type Qc1Draft, type Qc1Item } from "../lib/ai/qc1-drafter";
import { loadUnits } from "../lib/ai/qc1-pack";

const ALL = loadUnits(JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")));
const PACK = ALL.filter((unit) => ["so-4", "so-50"].includes(unit.sectionId));
const QUESTION = "Who decides when a suspended sitting resumes?";
const S50_2 = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";
const S4_3 = "A suspension motion must state the object of or reason for the proposed suspension";
const item = (claim: string, unit: string, leaf: string, span: string): Qc1Item => ({ claim, unit_id: unit, leaf_id: leaf, evidence_span: span, second: null });
const CLAIM = item("If the Speaker suspends a sitting, the Speaker decides when it resumes.", "so-50", "(2)", S50_2);
const QUAL = item("A suspension motion must state its object of or reason for the proposed suspension.", "so-4", "(3)", S4_3);
const BOTTOM = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes. A suspension motion must state the object of or reason for the proposed suspension.";

test("a Bottom line sentence carried by a verified qualification joins the union, with both cites", () => {
  const draft: Qc1Draft = { bottom_line: BOTTOM, claims: [CLAIM], qualifications: [QUAL], partials: [] };
  const verified = verifyDraft(draft, PACK, QUESTION);
  assert.equal(verified.bottomLine.ok, true, JSON.stringify(verified));
  assert.deepEqual([verified.bottomLine.support, verified.bottomLine.qualSupport], [[0], [0]]);
  assert.ok(renderAnswer(draft, verified, PACK).split("\n")[1].endsWith("[SO 50(2); SO 4(3)]"));
});

test("qualifications alone never carry the Bottom line, and an unverified qualification never counts", () => {
  const onlyQuals: Qc1Draft = { bottom_line: BOTTOM, claims: [item("An invented claim about the sitting day.", "so-50", "(2)", S50_2)], qualifications: [QUAL], partials: [] };
  assert.equal(verifyDraft(onlyQuals, PACK, QUESTION).bottomLine.ok, false);
  const badQual: Qc1Draft = { bottom_line: BOTTOM, claims: [CLAIM], qualifications: [{ ...QUAL, evidence_span: "these invented words appear nowhere in that paragraph" }], partials: [] };
  assert.equal(verifyDraft(badQual, PACK, QUESTION).bottomLine.ok, false);
});
