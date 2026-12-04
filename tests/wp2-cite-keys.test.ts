import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { citationLabelToCpk } from "../lib/citations/grammar";
import { checkWitnessCite, witnessTypeOf, witnessUnitKey } from "../lib/citations/witness-guards";
import { fixtureCorpus, runFixtureRow, type FixtureRow } from "./wp2-cite-runner";

// WP2 grounding keys, row-form case and spacing, exact-node pins and scope-exemption typing.
// The pinned fixture corpus covers the same cases; these run on the vendored pack alone.

const corpus = fixtureCorpus([]);
const guards = (cite: string, groundKey?: string) => [...checkWitnessCite(cite, corpus, { groundKey }).guards].sort();

function packSections(): Array<{ citation_label: string; section_key: string }> {
  return (JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as {
    sections: Array<{ citation_label: string; section_key: string }>;
  }).sections;
}

test("WP2 keys: every pack unit key derives verbatim from its canonical label", () => {
  const sections = packSections();
  assert.equal(sections.length, 561);
  for (const section of sections) {
    const cpk = citationLabelToCpk(section.citation_label);
    assert.ok(cpk, section.citation_label);
    assert.equal(witnessUnitKey(cpk), section.section_key, section.citation_label);
  }
});

test("WP2 keys: Appendix A and E rows emit and ground on the pack key", () => {
  const rows = packSections().filter((section) => /^Appendix [AE] (?:table|part) \d+ row \d+$/.test(section.citation_label));
  assert.equal(rows.length, 50, "24 Appendix A rows and 26 Appendix E rows");
  assert.equal(rows.filter((row) => row.citation_label.startsWith("Appendix A")).length, 24);
  for (const row of rows) {
    const result = checkWitnessCite(`[${row.citation_label}]`, corpus);
    assert.deepEqual(result.guards, [], row.citation_label);
    assert.deepEqual(result.units.map((unit) => unit.key), [row.section_key], row.citation_label);
    assert.match(row.section_key, /^appendix-(?:a-table|e-part)-\d+-row-\d+$/);
  }
  assert.equal(checkWitnessCite("[Appendix A table 2 row 10]", corpus).units[0].key, "appendix-a-table-2-row-10");
  assert.equal(checkWitnessCite("[Appendix E part 2 row 1]", corpus).units[0].key, "appendix-e-part-2-row-1");
});

test("WP2 keys: app-a- and app-e- keys are not aliases, and keys are never case-folded", () => {
  assert.deepEqual(guards("[Appendix A table 1 row 1]", "app-a-table-1-row-1"), ["G-UNIT-EXIST"]);
  assert.deepEqual(guards("[Appendix E part 1 row 1]", "app-e-part-1-row-1"), ["G-UNIT-EXIST"]);
  assert.deepEqual(guards("[Appendix A table 1 row 1]", "Appendix-A-table-1-row-1"), ["G-UNIT-EXIST"]);
  assert.deepEqual(guards("[Appendix E part 1 row 1]", "APPENDIX-E-PART-1-ROW-1"), ["G-UNIT-EXIST"]);
  assert.deepEqual(guards("[Appendix A table 1 row 1]", "appendix-a-table-1-row-1"), []);
});

test("WP2 keys: a pack key that names a different unit from the label is G-KEY-LABEL", () => {
  assert.deepEqual(guards("[Appendix A table 1 row 1]", "appendix-a-table-1-row-3"), ["G-KEY-LABEL"], "same table, other row");
  assert.deepEqual(guards("[Appendix A table 1 row 1]", "appendix-e-part-1-row-1"), ["G-KEY-LABEL"], "Appendix E key on an Appendix A label");
  assert.deepEqual(guards("[SO 27]", "so-28"), ["G-KEY-LABEL"]);
  assert.deepEqual(guards("[SO 104(1)]", "so-27"), ["G-KEY-LABEL"], "a pinned cite is checked against its own unit key");
  assert.deepEqual(guards("[Appendix A table 1 row 3]", "appendix-a-table-1-row-3"), [], "control: key and label name the same unit");
  assert.deepEqual(guards("[SO 104(1)]", "so-104"), []);
});

test("WP2 keys: a row that is not a pack row does not ground", () => {
  assert.deepEqual(guards("[Appendix A table 5 row 1]"), ["G-UNIT-EXIST"]);
  assert.deepEqual(guards("[Appendix E part 1 row 12]"), ["G-UNIT-EXIST"]);
  assert.deepEqual(guards("[Appendix A table 1 row 2]"), ["G-UNIT-EXIST"], "row 2 is not a block-start row");
  assert.deepEqual(guards("[Appendix A cl 1]"), ["G-UNIT-EXIST"]);
});

test("WP2 runner: a row with key_under_test is grounded on that key", () => {
  const row = {
    id: "LOCAL-K", group: "APPROW", row_type: "mutation", witness_form: "", input_kind: "cite",
    input: "[Appendix A table 4 row 14]", expected: "invalid",
    expected_parse: { units: [], guards_failed: ["G-UNIT-EXIST"] },
    status: null, witness_type: null, anchor: null, witness_quote: null, conditions: null,
    negation_required: null, list_items: null, lead_in: null, mutation_kills: "G-UNIT-EXIST",
    key_under_test: "app-a-table-4-row-14",
  } satisfies FixtureRow;
  assert.equal(runFixtureRow(row, corpus).pass, true, JSON.stringify(runFixtureRow(row, corpus)));
  const mismatch = { ...row, key_under_test: "appendix-a-table-4-row-1", expected_parse: { units: [], guards_failed: ["G-KEY-LABEL"] } };
  assert.equal(runFixtureRow(mismatch, corpus).pass, true, JSON.stringify(runFixtureRow(mismatch, corpus)));
  const control = { ...row, key_under_test: undefined, expected: "valid" as const, expected_parse: { units: [{ label: "Appendix A table 4 row 14", cpk: "APP A table 4 row 14", key: "appendix-a-table-4-row-14" }], guards_failed: [] } };
  assert.equal(runFixtureRow(control, corpus).pass, true, JSON.stringify(runFixtureRow(control, corpus)));
});

test("WP2 row form: an emitted row cite is exactly canonical; loose spacing is G-SPACE", () => {
  for (const cite of [
    "[Appendix A table 1  row 1]",
    "[Appendix A table  1 row 1]",
    "[Appendix A  table 1 row 1]",
    "[Appendix  A table 1 row 1]",
    "[Appendix E  part 1 row 1]",
    "[Appendix A table 1 row  1]",
    "[Appendix E part 2\u00a0 row 1]",
  ]) assert.deepEqual(guards(cite), ["G-SPACE"], cite);
  assert.deepEqual(guards("[Appendix A table 1 row 1]"), []);
});

test("WP2 row form: case and spacing are collected before the scope check", () => {
  assert.deepEqual(guards("[Appendix B Table 1 row 1]"), ["G-APP-WHOLE", "G-CASE"]);
  assert.deepEqual(guards("[Appendix B table 1  row 1]"), ["G-APP-WHOLE", "G-SPACE"]);
  assert.deepEqual(guards("[Appendix A Table 1 Row 1]"), ["G-CASE"]);
  assert.deepEqual(guards("[Appendix A table 1 Row 1]"), ["G-APP-CANON"], "a capital Row alone is not the canonical row word");
  assert.deepEqual(guards("[Appendix A table 1 ROW 1]"), ["G-APP-CANON"]);
  assert.deepEqual(guards("[Appendix A table 1]"), ["G-APP-WHOLE"]);
});

test("WP2 pins: a pin grounds only on its exact node", () => {
  assert.deepEqual(guards("[SO 47(a)]"), ["G-PIN-EXIST"], "(a) exists only as SO 47(2)(a)");
  assert.deepEqual(guards("[SO 94(i)]"), ["G-PIN-EXIST"], "(i) exists only as SO 94(b)(i)");
  assert.deepEqual(guards("[Appendix B cl 8(a)]"), ["G-PIN-EXIST"]);
  assert.deepEqual(guards("[SO 47(2)(a)]"), []);
  assert.deepEqual(guards("[SO 94(b)(i)]"), []);
  assert.deepEqual(guards("[Appendix B cl 8(1)(a)(i)]"), []);
});

test("WP2 typing: a scope exemption (does not apply, do not apply) is a limitation", () => {
  assert.equal(witnessTypeOf("WF-LIM-DECL", "This Standing Order does not apply in relation to a provision of a bill"), "limitation");
  assert.equal(witnessTypeOf("WF-LIM-DECL", "Paragraphs (4) and (5) do not apply to activities"), "limitation");
  assert.equal(witnessTypeOf("WF-GOV-DECL", "This Standing Order applies in relation to a provision of a bill"), "duty");
  assert.equal(witnessTypeOf("WF-GOV-DECL", "The Speaker decides any dispute as to the seats to be occupied"), "duty");
});
