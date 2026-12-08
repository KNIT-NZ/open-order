// Loosening: lead-in credit for coverage. A sub-item span is covered together with its lead-in chain; words found
// in neither still fail coverage. Standing Order text from the repository pack; invented claims.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { verifyEvidenceClaim } from "../lib/ai/claim-support-verifier";
import { loadUnits } from "../lib/ai/qc1-pack";

const ALL = loadUnits(JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")));
const PACK = ALL.filter((unit) => unit.sectionId === "so-243");
const SPAN = "the disclosure, by the committee or by a member of the committee, of proceedings to a member of Parliament or to the Clerk";
const judge = (claim: string) => verifyEvidenceClaim({ question: "What does the rule provide?", claim, primary: { unit_id: "so-243", leaf_id: "(2)(a)", evidence_span: SPAN }, authorities: PACK });

test("lead-in words count toward coverage of a sub-item span", () => {
  const verdict = judge("Paragraph (1) does not prevent the disclosure of proceedings by the committee to the Clerk.");
  assert.ok(verdict.ok || verdict.stage !== "coverage", JSON.stringify(verdict));
});

test("a word in neither the span nor its lead-in still fails coverage", () => {
  const verdict = judge("Paragraph (1) does not prevent the publication of proceedings by the committee to the Clerk.");
  assert.equal(verdict.ok, false);
  assert.equal(verdict.ok ? null : verdict.stage, "coverage");
});
