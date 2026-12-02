import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";

// FC-1 rule 3 (P-101): a single ambiguous group after a join is read as a letter and as a roman,
// and the tree picks. Exactly one existing reading is served; both are ambiguous-tree; neither is
// ungrounded-nonexistent. Exported rows fc1-r20-letter, -roman, -both, -neither (fc-rows-r20,
// sha 83f3cc2f) run below. Constructed cases add coverage.
// PILL SLOT (M-FC1e): rows carry expected_pill_cpk. The pill harness is not in this repo yet.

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
  {"id": "fc1-r20-letter", "category": "fc_batch", "input": "The House may act [SO 190(h) and (i)].", "admitted": ["SO 190"], "provision_tree": {"SO 190": ["SO 190(a)", "SO 190(b)", "SO 190(c)", "SO 190(d)", "SO 190(e)", "SO 190(f)", "SO 190(g)", "SO 190(h)", "SO 190(i)"]}, "grounded": "yes", "expected_reason_code": "served", "expected_grounded_cpk": ["SO 190(h)", "SO 190(i)"], "expected_rule_codes": {"parts": ["grounded-pinpoint", "grounded-pinpoint"], "brackets": [null], "row": "grounded-pinpoint"}, "expected_pill_cpk": ["SO 190(h)", "SO 190(i)"], "readings": {"letter": "SO 190(i)", "letter_exists": true, "roman": "SO 190(h)(i)", "roman_exists": false}, "truth": "true", "fc": "FC-1", "branch": "letter-only", "expected_parse": "P-101 rule 3, branch letter-only: letter reading SO 190(i) (exists), roman reading SO 190(h)(i) (absent); serve, pill to SO 190(i)", "reason": "P-101 (c8498860) FC-1 rule 3 branch fixture", "tags": ["fc-batch", "FC-1", "rule3", "letter-only"], "origin": "r20"},
  {"id": "fc1-r20-roman", "category": "fc_batch", "input": "The House may act [SO 35(2)(b) and (i)].", "admitted": ["SO 35"], "provision_tree": {"SO 35": ["SO 35(1)", "SO 35(2)", "SO 35(2)(a)", "SO 35(2)(b)", "SO 35(2)(b)(i)", "SO 35(2)(b)(ii)", "SO 35(2)(c)", "SO 35(2)(c)(i)", "SO 35(2)(c)(ii)", "SO 35(2A)", "SO 35(3)", "SO 35(4)", "SO 35(5)"]}, "grounded": "yes", "expected_reason_code": "served", "expected_grounded_cpk": ["SO 35(2)(b)", "SO 35(2)(b)(i)"], "expected_rule_codes": {"parts": ["grounded-pinpoint", "grounded-pinpoint"], "brackets": [null], "row": "grounded-pinpoint"}, "expected_pill_cpk": ["SO 35(2)(b)", "SO 35(2)(b)(i)"], "readings": {"letter": "SO 35(2)(i)", "letter_exists": false, "roman": "SO 35(2)(b)(i)", "roman_exists": true}, "truth": "true", "fc": "FC-1", "branch": "roman-only", "expected_parse": "P-101 rule 3, branch roman-only: letter reading SO 35(2)(i) (absent), roman reading SO 35(2)(b)(i) (exists); serve, pill to SO 35(2)(b)(i)", "reason": "P-101 (c8498860) FC-1 rule 3 branch fixture", "tags": ["fc-batch", "FC-1", "rule3", "roman-only"], "origin": "r20"},
  {"id": "fc1-r20-both", "category": "fc_batch", "input": "The House may act [Appendix B cl 5(1)(g) and (i)].", "admitted": ["Appendix B cl 5"], "provision_tree": {"APP B cl 5": ["APP B cl 5(1)", "APP B cl 5(1)(a)", "APP B cl 5(1)(b)", "APP B cl 5(1)(c)", "APP B cl 5(1)(d)", "APP B cl 5(1)(d)(i)", "APP B cl 5(1)(d)(ii)", "APP B cl 5(1)(d)(iii)", "APP B cl 5(1)(d)(iv)", "APP B cl 5(1)(e)", "APP B cl 5(1)(f)", "APP B cl 5(1)(g)", "APP B cl 5(1)(g)(i)", "APP B cl 5(1)(g)(ii)", "APP B cl 5(1)(g)(iii)", "APP B cl 5(1)(g)(iv)", "APP B cl 5(1)(h)", "APP B cl 5(1)(i)", "APP B cl 5(1)(j)", "APP B cl 5(1)(k)", "APP B cl 5(2)", "APP B cl 5(3)", "APP B cl 5(3A)", "APP B cl 5(4)"]}, "grounded": "partial", "expected_reason_code": "withheld_invalid_citations", "expected_grounded_cpk": ["APP B cl 5(1)(g)"], "expected_rule_codes": {"parts": ["grounded-pinpoint", "ambiguous-tree"], "brackets": [null], "row": "ambiguous-tree"}, "expected_pill_cpk": null, "readings": {"letter": "APP B cl 5(1)(i)", "letter_exists": true, "roman": "APP B cl 5(1)(g)(i)", "roman_exists": true}, "truth": "false", "fc": "FC-1", "branch": "both", "expected_parse": "P-101 rule 3, branch both: letter reading APP B cl 5(1)(i) (exists), roman reading APP B cl 5(1)(g)(i) (exists); withhold", "reason": "P-101 (c8498860) FC-1 rule 3 branch fixture", "tags": ["fc-batch", "FC-1", "rule3", "both"], "origin": "r20"},
  {"id": "fc1-r20-neither", "category": "fc_batch", "input": "The House may act [SO 79(h) and (i)].", "admitted": ["SO 79"], "provision_tree": {"SO 79": ["SO 79(a)", "SO 79(b)", "SO 79(c)", "SO 79(d)", "SO 79(e)", "SO 79(f)", "SO 79(g)", "SO 79(h)"]}, "grounded": "partial", "expected_reason_code": "withheld_invalid_citations", "expected_grounded_cpk": ["SO 79(h)"], "expected_rule_codes": {"parts": ["grounded-pinpoint", "ungrounded-nonexistent"], "brackets": [null], "row": "ungrounded-nonexistent"}, "expected_pill_cpk": null, "readings": {"letter": "SO 79(i)", "letter_exists": false, "roman": "SO 79(h)(i)", "roman_exists": false}, "truth": "false", "fc": "FC-1", "branch": "neither", "expected_parse": "P-101 rule 3, branch neither: letter reading SO 79(i) (absent), roman reading SO 79(h)(i) (absent); withhold", "reason": "P-101 (c8498860) FC-1 rule 3 branch fixture", "tags": ["fc-batch", "FC-1", "rule3", "neither"], "origin": "r20"},
];

test("FC-1 exported rule-3 rows match their labels", () => {
  assert.equal(ROWS.length, 4);
  for (const row of ROWS) {
    const authorities = row.admitted.map((citationLabel) => ({ citationLabel, sectionContent: "" }));
    const assessed = assessCitations(row.input, authorities, { provisionTree: row.provision_tree });
    assert.equal(assessed.reasonCode, row.expected_reason_code, row.id);
    assert.deepEqual(assessed.groundedCpk, row.expected_grounded_cpk, row.id);
    assert.deepEqual(assessed.ruleCodes.parts, row.expected_rule_codes.parts, row.id);
  }
});

// Constructed trees. (i) straight after (h) is a letter; (i) after (b) opens a roman list.
const LETTER_ONLY = "(1) one\n(a) a\n(b) b\n(c) c\n(d) d\n(e) e\n(f) f\n(g) g\n(h) h\n(i) letter i\n(j) j";
const ROMAN_ONLY = "(1) one\n(a) a\n(b) bee\n(i) roman one\n(ii) roman two\n(e) e";
const BOTH = "(1) one\n(a) a\n(b) bee\n(i) roman one\n(ii) roman two\n(e) e\n(f) f\n(g) g\n(h) h\n(i) letter i\n(j) j";
const NEITHER = "(1) one\n(a) a\n(b) bee\n(e) e";
const ROMAN_END = "(1) one\n(a) a\n(b) bee\n(i) roman one\n(ii) roman two\n(iii) roman three\n(e) e\n(f) f\n(g) g\n(h) h\n(i) letter i";

const PACK = [
  { citationLabel: "SO 51", sectionContent: LETTER_ONLY },
  { citationLabel: "SO 53", sectionContent: ROMAN_ONLY },
  { citationLabel: "SO 52", sectionContent: BOTH },
  { citationLabel: "SO 54", sectionContent: NEITHER },
  { citationLabel: "SO 56", sectionContent: ROMAN_END },
];

function parts(text: string) {
  const assessed = assessCitations(`Noted ${text}.`, PACK);
  return {
    reason: assessed.reasonCode,
    codes: assessed.mentions.map((mention) => mention.code),
    cpks: assessed.mentions.map((mention) => mention.cpk),
    grounded: assessed.groundedCpk,
  };
}

test("FC-1 rule 3 letter-only: the letter reading is served", () => {
  const graded = parts("[SO 51(1)(h) and (i)]");
  assert.equal(graded.reason, "served");
  assert.deepEqual(graded.cpks, ["SO 51(1)(h)", "SO 51(1)(i)"]);
});

test("FC-1 rule 3 roman-only: the roman reading is served", () => {
  const graded = parts("[SO 53(1)(b) and (i)]");
  assert.equal(graded.reason, "served");
  assert.deepEqual(graded.cpks, ["SO 53(1)(b)", "SO 53(1)(b)(i)"]);
});

test("FC-1 rule 3 both: ambiguous-tree, withheld", () => {
  const graded = parts("[SO 52(1)(b) and (i)]");
  assert.equal(graded.reason, "withheld_invalid_citations");
  assert.deepEqual(graded.codes, ["grounded-pinpoint", "ambiguous-tree"]);
  assert.deepEqual(graded.grounded, ["SO 52(1)(b)"]);
});

test("FC-1 rule 3 neither: ungrounded-nonexistent, withheld", () => {
  const graded = parts("[SO 54(1)(b) and (i)]");
  assert.equal(graded.reason, "withheld_invalid_citations");
  assert.deepEqual(graded.codes, ["grounded-pinpoint", "ungrounded-nonexistent"]);
  assert.deepEqual(graded.grounded, ["SO 54(1)(b)"]);
});

test("FC-1 rule 3 a path that ends in a roman: both readings exist, so withheld", () => {
  const graded = parts("[SO 56(1)(b)(iii) and (i)]");
  assert.equal(graded.reason, "withheld_invalid_citations");
  assert.deepEqual(graded.codes, ["grounded-pinpoint", "ambiguous-tree"]);
});

test("FC-1 rule 3 controls: an unambiguous group and a number-ending path keep the PR #43 reading", () => {
  const plain = parts("[SO 51(1)(h) and (j)]");
  assert.equal(plain.reason, "served");
  assert.deepEqual(plain.cpks, ["SO 51(1)(h)", "SO 51(1)(j)"]);
  const roman = parts("[SO 56(1)(b)(i) and (ii)]");
  assert.equal(roman.reason, "served");
  assert.deepEqual(roman.cpks, ["SO 56(1)(b)(i)", "SO 56(1)(b)(ii)"]);
});
