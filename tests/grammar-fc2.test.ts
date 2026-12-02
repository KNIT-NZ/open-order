import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";

// FC-2 (G-JT-2): a roman spelling is no exemption at the join-tail check. Constructed fixtures only.
// Exported rows fc2-t1, fc2-t2 (fc-rows-r20, sha 83f3cc2f) run below; the constructed cases stay as extra coverage.
const SO_144 = "(1) one\n(a) alpha\n(i) one\n(ii) two\n(iii) three\n(7) seven\n(a) alpha\n(i) one\n(ii) two\n(iii) three";
const PACK = [
  { citationLabel: "SO 1", sectionContent: "" },
  { citationLabel: "SO 144", sectionContent: SO_144 },
];

function parts(text: string) {
  const assessed = assessCitations(`Noted ${text}.`, PACK);
  return { reason: assessed.reasonCode, codes: assessed.mentions.map((mention) => mention.code), grounded: assessed.groundedCpk };
}

test("FC-2 fc2-t1 a roman-shaped group after plus is residue", () => {
  const graded = parts("[SO 144(7)(a)(i) plus (iii)]");
  assert.equal(graded.reason, "withheld_invalid_citations");
  assert.deepEqual(graded.codes, ["grounded-pinpoint", "ungrounded-residue"]);
  assert.deepEqual(graded.grounded, ["SO 144(7)(a)(i)"]);
});

test("FC-2 fc2-t2 a roman-shaped group after or and plain words is residue", () => {
  const graded = parts("[SO 1 or the rule (xiv)]");
  assert.equal(graded.reason, "withheld_invalid_citations");
  assert.deepEqual(graded.codes, ["grounded", "ungrounded-residue"]);
  assert.deepEqual(graded.grounded, ["SO 1"]);
});

test("FC-2 control: a real roman pin after a joiner is still read as a pin", () => {
  for (const text of ["[SO 144(7)(a)(i) and (iii)]", "[SO 144(1)(a)(i), (ii)]", "[SO 144(7)(a)(i); (iii)]"]) {
    const graded = parts(text);
    assert.equal(graded.reason, "served", text);
    assert.equal(graded.codes.includes("ungrounded-residue"), false, text);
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
  {"id": "fc2-t1", "category": "fc_batch", "input": "The House may act [SO 144(7)(a)(i) plus (iii)].", "admitted": ["SO 144"], "provision_tree": {"SO 144": ["SO 144(1)", "SO 144(2)", "SO 144(3)", "SO 144(4)", "SO 144(4)(a)", "SO 144(4)(b)", "SO 144(5)", "SO 144(6)", "SO 144(6)(a)", "SO 144(6)(b)", "SO 144(7)", "SO 144(7)(a)", "SO 144(7)(a)(i)", "SO 144(7)(a)(ii)", "SO 144(7)(a)(iii)", "SO 144(7)(b)", "SO 144(7)(b)(i)", "SO 144(7)(b)(ii)"]}, "grounded": "partial", "expected_reason_code": "withheld_invalid_citations", "expected_grounded_cpk": ["SO 144(7)(a)(i)"], "expected_rule_codes": {"parts": ["grounded-pinpoint", "ungrounded-residue"], "brackets": [null], "row": "ungrounded-residue"}, "truth": "false", "fc": "FC-2", "expected_parse": "'plus' is not a grammar joiner; '(iii)' after it is not a pin of the citation, so it is residue (§4 Part status 7; D-2026-11-29-3)", "reason": "'plus' is not a grammar joiner; '(iii)' after it is not a pin of the citation, so it is residue (§4 Part status 7; D-2026-11-29-3)", "tags": ["fc-batch", "FC-2"], "origin": "r19"},
  {"id": "fc2-t2", "category": "fc_batch", "input": "The House may act [SO 1 or the rule (xiv)].", "admitted": ["SO 1"], "provision_tree": {"SO 1": []}, "grounded": "partial", "expected_reason_code": "withheld_invalid_citations", "expected_grounded_cpk": ["SO 1"], "expected_rule_codes": {"parts": ["grounded", "ungrounded-residue"], "brackets": [null], "row": "ungrounded-residue"}, "truth": "false", "fc": "FC-2", "expected_parse": "D-2026-11-29-2: a bracketed group after a join inside the bracket is residue; '(xiv)' is not a pin", "reason": "D-2026-11-29-2: a bracketed group after a join inside the bracket is residue; '(xiv)' is not a pin", "tags": ["fc-batch", "FC-2"], "origin": "r19"},
];

test("FC2 exported rows match their labels", () => {
  assert.equal(ROWS.length, 2);
  for (const row of ROWS) {
    const authorities = row.admitted.map((citationLabel) => ({ citationLabel, sectionContent: "" }));
    const assessed = assessCitations(row.input, authorities, { provisionTree: row.provision_tree });
    assert.equal(assessed.reasonCode, row.expected_reason_code, row.id);
    assert.deepEqual(assessed.groundedCpk, row.expected_grounded_cpk, row.id);
    assert.deepEqual(assessed.ruleCodes.parts, row.expected_rule_codes.parts, row.id);
  }
});
