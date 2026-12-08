/**
 * Loads the pinned unit-pair table used by the qc1 checks.
 *
 * A row says that a cited source unit (src) is governed by the general rule at gov_leaf of another unit (gov), and
 * lists the exception leaves of gov that a Bottom line asserting that general rule must carry. Structural rows map a
 * unit onto itself (sibling paragraphs). The table is a checked-in TSV beside this module, pinned by sha256: a table
 * that is missing, unparsable or off its pin fails closed, and the drafter withholds every row with verify_xunit_table.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SO_KEY } from "./qc1-pack";

export const XUNIT_TABLE_FILE = "qc1-xunit-table.tsv";
/** sha256 of the checked-in table bytes. Any edit to the table must update this pin in the same change. */
export const XUNIT_TABLE_SHA256 = "1975b9fc5197da771892231fad935abc17e987dbdee2379e9fb41336f05539fc";
export const XUNIT_TABLE_CODE = "verify_xunit_table";
export const XUNIT_HEADER = ["src_unit", "src_leaf", "gov_unit", "gov_leaf", "exception_leaves", "basis", "scope_class"] as const;

export type XunitBasis = "explicit_xref" | "lexical" | "structural";
export type XunitScope = "rules_of_debate" | "questions" | "information_on_proceedings";
const BASES: ReadonlySet<string> = new Set<XunitBasis>(["explicit_xref", "lexical", "structural"]);
const SCOPES: ReadonlySet<string> = new Set<XunitScope>(["rules_of_debate", "questions", "information_on_proceedings"]);

export type XunitRow = {
  src_unit: string;
  /** Paragraph pin of the source, or "" for the whole unit (written * in the table). */
  src_leaf: string;
  gov_unit: string;
  gov_leaf: string;
  exception_leaves: string[];
  basis: XunitBasis;
  scope_class: XunitScope;
};
export type XunitTable = { sha256: string; rows: XunitRow[] };

/** A table that may not be used. The reason is a short code, never table or source text. */
export class XunitTableError extends Error {
  readonly code = XUNIT_TABLE_CODE;
  readonly reason: string;
  constructor(reason: string) {
    super(`${XUNIT_TABLE_CODE}: ${reason}`);
    this.name = "XunitTableError";
    this.reason = reason;
  }
}

/** A paragraph pin such as (1), (3A), (2)(b) or (3)(b)(ii). */
const LEAF = /^(?:\((?:[0-9]+[A-Z]{0,2}|[a-z]{1,2}|[ivx]{1,5})\))+$/;

function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Parse table text. Strict: exact header, seven tab-separated fields, known keys, leaves, bases and scopes. */
export function parseXunitTable(text: string): XunitRow[] {
  if (text.includes("\r")) throw new XunitTableError("carriage_return");
  if (!text.endsWith("\n")) throw new XunitTableError("no_final_newline");
  const lines = text.slice(0, -1).split("\n");
  if (lines[0] !== XUNIT_HEADER.join("\t")) throw new XunitTableError("header");
  const rows: XunitRow[] = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.slice(1).entries()) {
    const fields = line.split("\t");
    const where = `line_${index + 2}`;
    if (fields.length !== XUNIT_HEADER.length) throw new XunitTableError(`${where}_fields`);
    const [src, srcLeaf, gov, govLeaf, exceptions, basis, scope] = fields;
    if (!SO_KEY.test(src) || !SO_KEY.test(gov)) throw new XunitTableError(`${where}_unit`);
    if (srcLeaf !== "*" && !LEAF.test(srcLeaf)) throw new XunitTableError(`${where}_src_leaf`);
    if (!LEAF.test(govLeaf)) throw new XunitTableError(`${where}_gov_leaf`);
    const leaves = exceptions === "-" ? [] : exceptions.split(",");
    if (leaves.some((leaf) => !LEAF.test(leaf)) || new Set(leaves).size !== leaves.length || leaves.includes(govLeaf)) throw new XunitTableError(`${where}_exception_leaves`);
    if (!BASES.has(basis)) throw new XunitTableError(`${where}_basis`);
    if (!SCOPES.has(scope)) throw new XunitTableError(`${where}_scope_class`);
    if ((basis === "structural") !== (src === gov)) throw new XunitTableError(`${where}_structural`);
    const key = `${src}\t${srcLeaf}\t${gov}`;
    if (seen.has(key)) throw new XunitTableError(`${where}_duplicate`);
    seen.add(key);
    rows.push({ src_unit: src, src_leaf: srcLeaf === "*" ? "" : srcLeaf, gov_unit: gov, gov_leaf: govLeaf, exception_leaves: leaves, basis: basis as XunitBasis, scope_class: scope as XunitScope });
  }
  if (rows.length === 0) throw new XunitTableError("empty");
  return rows;
}

/** Check table bytes against the pin, then parse. */
export function xunitTableFromBytes(bytes: Buffer | string, pin: string = XUNIT_TABLE_SHA256): XunitTable {
  const digest = sha256(bytes);
  if (digest !== pin) throw new XunitTableError("sha256_mismatch");
  return { sha256: digest, rows: parseXunitTable(Buffer.isBuffer(bytes) ? bytes.toString("utf8") : bytes) };
}

export function xunitTablePath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), XUNIT_TABLE_FILE);
}

/** Read and check the checked-in table. Throws XunitTableError when it is missing, unparsable or off its pin. */
export function loadXunitTable(read: () => Buffer = () => readFileSync(xunitTablePath())): XunitTable {
  let bytes: Buffer;
  try {
    bytes = read();
  } catch {
    throw new XunitTableError("missing");
  }
  return xunitTableFromBytes(bytes);
}
