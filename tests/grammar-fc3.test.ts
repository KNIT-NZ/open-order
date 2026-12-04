import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";

// FC-3: after a join inside a bracket, a parenthesised group is residue unless it is a pin,
// Exported rows fc3-t1, fc3-t2, fc3-c1, fc3-c2, fc3-c3 (fc-rows-r20, sha 83f3cc2f) run below; the constructed cases stay as extra coverage.
// a year qualifier, an xref suffix or a nested citation. Constructed fixtures only.
const PACK = [
  { citationLabel: "SO 1", sectionContent: "" },
  { citationLabel: "SO 2", sectionContent: "" },
];

function parts(text: string) {
  const assessed = assessCitations(`Noted ${text}.`, PACK);
  return { reason: assessed.reasonCode, codes: assessed.mentions.map((mention) => mention.code), grounded: assessed.groundedCpk };
}

test("FC-3 fc3-t1 and fc3-t2 a gloss of several words after a join is residue", () => {
  for (const text of ["[SO 1 and SO 2 (emphasis added)]", "[SO 1 & SO 2 (as amended)]"]) {
    const graded = parts(text);
    assert.equal(graded.reason, "withheld_invalid_citations", text);
    assert.deepEqual(graded.codes, ["grounded", "grounded", "ungrounded-residue"], text);
    assert.deepEqual(graded.grounded, ["SO 1", "SO 2"], text);
  }
});

test("FC-3 a backref or punctuated gloss after a join is residue", () => {
  for (const text of ["[SO 1 and SO 2 (see note)]", "[SO 1 or SO 2 (as amended)]", "[SO 1 and SO 2 (ibid)]", "[SO 1, SO 2 (see note, above)]", "[SO 1 and SO 2 (see paragraph (a))]"]) {
    const graded = parts(text);
    assert.equal(graded.reason, "withheld_invalid_citations", text);
    assert.equal(graded.codes.at(-1), "ungrounded-residue", text);
  }
});

test("FC-3 fc3-c1 and fc3-c2 a year after a join is graded by P-YEAR, not as residue", () => {
  const current = parts("[SO 1 and SO 2 (2026)]");
  assert.equal(current.reason, "served");
  assert.deepEqual(current.codes, ["grounded", "grounded", "grounded-qualifier"]);
  // List and count rule (2): a non-current year after a list covers every label.
  const other = parts("[SO 1 and SO 2 (2023)]");
  assert.equal(other.reason, "withheld_invalid_citations");
  assert.deepEqual(other.codes, ["ungrounded-edition", "ungrounded-edition"]);
});

test("FC-3 fc3-c3 a nested citation after a join is a citation, not residue", () => {
  for (const text of ["[SO 1 and SO 2 (see SO 1)]", "[SO 1 and SO 2 (SO 1)]"]) {
    const graded = parts(text);
    assert.equal(graded.reason, "served", text);
    assert.deepEqual(graded.codes, ["grounded", "grounded", "grounded"], text);
  }
});

test("FC-3 controls: an xref suffix after a join, and a gloss without a join, are unchanged", () => {
  const xref = parts("[SO 1 and SO 2 (referred to in SO 1; not retrieved)]");
  assert.equal(xref.codes.includes("ungrounded-residue"), false);
  for (const text of ["[SO 1 (ibid)]", "[SO 1 (as amended)]", "[SO 1 (see note)]"]) {
    const graded = parts(text);
    assert.equal(graded.reason, "served", text);
    assert.deepEqual(graded.codes, ["grounded"], text);
  }
});

type Row = {
  id: string;
  input: string;
  admitted: string[];
  provision_tree: Record<string, string[]>;
  expected_reason_code: string;
  expected_grounded_cpk: string[];
  expected_rule_codes: { parts: string[]; [key: string]: unknown };
  [key: string]: unknown;
};

// Rows copied verbatim from the exported fc-rows-r20.jsonl (sha 83f3cc2f), one JSON object per line.
const ROWS: Row[] = [
  {"id": "fc3-t1", "category": "fc_batch", "input": "The House may act [SO 1 and SO 2 (emphasis added)].", "admitted": ["SO 1", "SO 2"], "provision_tree": {"SO 1": [], "SO 2": []}, "grounded": "partial", "expected_reason_code": "withheld_invalid_citations", "expected_grounded_cpk": ["SO 1", "SO 2"], "expected_rule_codes": {"parts": ["grounded", "grounded", "ungrounded-residue"], "brackets": [null], "row": "ungrounded-residue"}, "truth": "false", "fc": "FC-3", "expected_parse": "D-2026-11-29-2: multi-word gloss after a join is residue", "reason": "D-2026-11-29-2: multi-word gloss after a join is residue", "tags": ["fc-batch", "FC-3"], "origin": "r19"},
  {"id": "fc3-t2", "category": "fc_batch", "input": "The House may act [SO 1 & SO 2 (as amended)].", "admitted": ["SO 1", "SO 2"], "provision_tree": {"SO 1": [], "SO 2": []}, "grounded": "partial", "expected_reason_code": "withheld_invalid_citations", "expected_grounded_cpk": ["SO 1", "SO 2"], "expected_rule_codes": {"parts": ["grounded", "grounded", "ungrounded-residue"], "brackets": [null], "row": "ungrounded-residue"}, "truth": "false", "fc": "FC-3", "expected_parse": "D-2026-11-29-2: multi-word gloss after an '&' join is residue", "reason": "D-2026-11-29-2: multi-word gloss after an '&' join is residue", "tags": ["fc-batch", "FC-3"], "origin": "r19"},
  {"id": "fc3-c1", "category": "fc_batch", "input": "The House may act [SO 1 and SO 2 (2026)].", "admitted": ["SO 1", "SO 2"], "provision_tree": {"SO 1": [], "SO 2": []}, "grounded": "yes", "expected_reason_code": "served", "expected_grounded_cpk": ["SO 1", "SO 2"], "expected_rule_codes": {"parts": ["grounded", "grounded", "grounded-qualifier"], "brackets": [null], "row": "grounded"}, "truth": "true", "fc": "FC-3", "expected_parse": "control: current-edition year after a label is a neutral qualifier (P-YEAR)", "reason": "control: current-edition year after a label is a neutral qualifier (P-YEAR)", "tags": ["fc-batch", "FC-3", "control"], "origin": "r19"},
  {"id": "fc3-c2", "category": "fc_batch", "input": "The House may act [SO 1 and SO 2 (2023)].", "admitted": ["SO 1", "SO 2"], "provision_tree": {"SO 1": [], "SO 2": []}, "grounded": "partial", "expected_reason_code": "withheld_invalid_citations", "expected_grounded_cpk": [], "expected_rule_codes": {"parts": ["ungrounded-edition", "ungrounded-edition"], "brackets": [null], "row": "ungrounded-edition"}, "truth": "false", "fc": "FC-3", "expected_parse": "control: another edition year binds to SO 2 as one ungrounded part (P-YEAR)", "reason": "control: another edition year binds to SO 2 as one ungrounded part (P-YEAR)", "tags": ["fc-batch", "FC-3", "control"], "origin": "r19"},
  {"id": "fc3-c3", "category": "fc_batch", "input": "The House may act [SO 1 and SO 2 (see SO 1)].", "admitted": ["SO 1", "SO 2"], "provision_tree": {"SO 1": [], "SO 2": []}, "grounded": "yes", "expected_reason_code": "served", "expected_grounded_cpk": ["SO 1", "SO 2"], "expected_rule_codes": {"parts": ["grounded", "grounded", "grounded"], "brackets": [null], "row": "grounded"}, "truth": "true", "fc": "FC-3", "expected_parse": "control: a nested citation after 'see' is a citation part (§2 joiner 'see')", "reason": "control: a nested citation after 'see' is a citation part (§2 joiner 'see')", "tags": ["fc-batch", "FC-3", "control"], "origin": "r19"},
];

test("FC3 exported rows match their labels", () => {
  assert.equal(ROWS.length, 5);
  for (const row of ROWS) {
    const authorities = row.admitted.map((citationLabel) => ({ citationLabel, sectionContent: "" }));
    const assessed = assessCitations(row.input, authorities, { provisionTree: row.provision_tree });
    assert.equal(assessed.reasonCode, row.expected_reason_code, row.id);
    assert.deepEqual(assessed.groundedCpk, row.expected_grounded_cpk, row.id);
    assert.deepEqual(assessed.ruleCodes.parts, row.expected_rule_codes.parts, row.id);
  }
});
