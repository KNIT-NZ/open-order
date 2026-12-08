// Tests for the pinned unit-pair table loader: a table that is missing, unparsable or off its pin
// fails closed with verify_xunit_table. Only unit keys, leaf pins and synthetic tables appear here.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadXunitTable, parseXunitTable, xunitTableFromBytes, xunitTablePath, XunitTableError, XUNIT_HEADER, XUNIT_TABLE_CODE, XUNIT_TABLE_SHA256 } from "../lib/ai/qc1-xunit";

const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const HEADER = XUNIT_HEADER.join("\t");
const tsv = (...rows: string[][]) => `${[HEADER, ...rows.map((row) => row.join("\t"))].join("\n")}\n`;
const ROW = ["so-1", "*", "so-2", "(1)", "(2)(a),(2)(b)", "lexical", "rules_of_debate"];
const reasonOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof XunitTableError, "fails with the table error");
    assert.equal(error.code, XUNIT_TABLE_CODE);
    return error.reason;
  }
  assert.fail("expected the table to be refused");
};

test("the checked-in table loads on its pin with the seed rows", () => {
  const bytes = readFileSync(xunitTablePath());
  assert.equal(sha(bytes), XUNIT_TABLE_SHA256);
  const table = loadXunitTable();
  assert.equal(table.sha256, XUNIT_TABLE_SHA256);
  assert.deepEqual(table.rows.map((row) => [row.src_unit, row.src_leaf, row.gov_unit, row.gov_leaf, row.basis]), [
    ["so-115", "", "so-243", "(1)", "lexical"],
    ["so-115", "", "so-244", "(1)", "lexical"],
    ["so-390", "(4)", "so-243", "(1)", "lexical"],
    ["so-396", "(3)", "so-243", "(1)", "lexical"],
    ["so-246", "(3)", "so-243", "(1)", "explicit_xref"],
    ["so-243", "", "so-243", "(1)", "structural"],
    ["so-244", "", "so-244", "(1)", "structural"],
  ]);
  const so243 = ["(2)(a)", "(2)(b)", "(3)(a)", "(3)(b)", "(3A)"];
  for (const row of table.rows.filter((item) => item.gov_unit === "so-243")) assert.deepEqual(row.exception_leaves, so243);
  // so-244(2)(b) is a required exception (fail closed), and so-243(4) extends confidentiality, so it is no exception.
  for (const row of table.rows.filter((item) => item.gov_unit === "so-244")) assert.deepEqual(row.exception_leaves, ["(2)(a)", "(2)(b)"]);
  assert.ok(table.rows.every((row) => !row.exception_leaves.includes("(4)")));
});

test("a table off its pin, or missing, fails closed", () => {
  const bytes = readFileSync(xunitTablePath());
  const edited = Buffer.concat([bytes, Buffer.from(ROW.join("\t") + "\n")]);
  assert.equal(reasonOf(() => xunitTableFromBytes(edited)), "sha256_mismatch");
  assert.equal(reasonOf(() => loadXunitTable(() => edited)), "sha256_mismatch");
  assert.equal(reasonOf(() => loadXunitTable(() => { throw new Error("ENOENT"); })), "missing");
  assert.equal(reasonOf(() => xunitTableFromBytes("")), "sha256_mismatch");
});

test("a synthetic table on its own pin parses; malformed tables are refused", () => {
  const good = tsv(ROW, ["so-2", "*", "so-2", "(1)", "-", "structural", "information_on_proceedings"]);
  const table = xunitTableFromBytes(good, sha(good));
  assert.deepEqual(table.rows[0], { src_unit: "so-1", src_leaf: "", gov_unit: "so-2", gov_leaf: "(1)", exception_leaves: ["(2)(a)", "(2)(b)"], basis: "lexical", scope_class: "rules_of_debate" });
  assert.deepEqual(table.rows[1].exception_leaves, []);
  const bad = (text: string) => reasonOf(() => parseXunitTable(text));
  assert.equal(bad(good.replace("src_unit", "source")), "header");
  assert.equal(bad(good.replace(/\n/g, "\r\n")), "carriage_return");
  assert.equal(bad(good.slice(0, -1)), "no_final_newline");
  assert.equal(bad(`${HEADER}\n`), "empty");
  assert.equal(bad(tsv(ROW.slice(0, 6))), "line_2_fields");
  assert.equal(bad(tsv(["sr-1-1", ...ROW.slice(1)])), "line_2_unit");
  assert.equal(bad(tsv([ROW[0], "4", ...ROW.slice(2)])), "line_2_src_leaf");
  assert.equal(bad(tsv([...ROW.slice(0, 3), "*", ...ROW.slice(4)])), "line_2_gov_leaf");
  assert.equal(bad(tsv([...ROW.slice(0, 4), "(2)(a),(2)(a)", ...ROW.slice(5)])), "line_2_exception_leaves");
  assert.equal(bad(tsv([...ROW.slice(0, 4), "(1)", ...ROW.slice(5)])), "line_2_exception_leaves");
  assert.equal(bad(tsv([...ROW.slice(0, 5), "inferred", ROW[6]])), "line_2_basis");
  assert.equal(bad(tsv([...ROW.slice(0, 6), "anywhere"])), "line_2_scope_class");
  assert.equal(bad(tsv([...ROW.slice(0, 5), "structural", ROW[6]])), "line_2_structural");
  assert.equal(bad(tsv(ROW, ROW)), "line_3_duplicate");
});
