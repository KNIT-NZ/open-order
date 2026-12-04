/**
 * Offline runner for the WP2 citation fixtures (WP2-CITE-FIXTURES v1..v1.6 jsonl). A row with
 * key_under_test (v1.4+) is grounded on that key instead of the derived one.
 * The fixture file path is a parameter; nothing outside the repository is read except
 * that file. No network, no model.
 *
 * Corpus: Standing Orders and appendices come from tests/fixtures/so-pack.json (structure by
 * buildProvisionTree). The Speakers' Rulings text is not vendored in this repository (see
 * sr-pack.test.ts), so SR unit existence is taken from the SR anchors the fixture file itself
 * records as verified, including "SR chapter N" anchors whose quote names the chapter's last
 * ruling (e.g. "75/8").
 */
import { readFileSync } from "node:fs";
import { buildProvisionTree, citationLabelToCpk } from "../lib/citations/grammar";
import {
  checkWitnessCite,
  checkWitnessRendering,
  type WitnessCorpus,
  type WitnessType,
  type WitnessUnit,
} from "../lib/citations/witness-guards";

export type FixtureRow = {
  id: string;
  group: string;
  row_type: string;
  witness_form: string;
  input_kind: "cite" | "rendered";
  input: string;
  expected: "valid" | "invalid";
  expected_parse: { units: Array<{ label: string; cpk: string; key: string }>; guards_failed: string[] };
  status: string | null;
  witness_type: WitnessType | null;
  anchor: { file: string; unit: string; lines: number[]; quote: string; verified: boolean } | null;
  witness_quote: string | null;
  conditions: Array<{ text: string }> | null;
  negation_required: string[] | null;
  list_items: Array<{ cite: string; text: string }> | null;
  lead_in: string | null;
  actor?: string | null;
  xref_cites?: string[] | null;
  act_qualification?: string[] | null;
  no_actor?: boolean | null;
  mutation_kills: string | null;
  /** v1.4+: ground on this key instead of the derived one. */
  key_under_test?: string | null;
};

export type RowResult = { id: string; pass: boolean; expected: string[]; got: string[]; reason: string };

let soUnits: { byCpk: Map<string, WitnessUnit>; byKey: Map<string, WitnessUnit> } | null = null;

function standingOrderUnits(): { byCpk: Map<string, WitnessUnit>; byKey: Map<string, WitnessUnit> } {
  if (soUnits) return soUnits;
  const pack = JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as {
    sections: Array<{ citation_label: string; section_key: string; content: string; heading: string | null }>;
  };
  soUnits = { byCpk: new Map(), byKey: new Map() };
  for (const section of pack.sections) {
    const cpk = citationLabelToCpk(section.citation_label);
    if (!cpk) continue;
    const unit = { cpk, key: section.section_key, nodes: buildProvisionTree(section.citation_label, section.content), heading: section.heading, content: section.content };
    soUnits.byCpk.set(cpk, unit);
    soUnits.byKey.set(section.section_key, unit);
  }
  return soUnits;
}

export function readFixtureRows(path: string): FixtureRow[] {
  return readFileSync(path, "utf8").split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line) as FixtureRow);
}

export function fixtureCorpus(rows: FixtureRow[]): WitnessCorpus {
  const units = standingOrderUnits();
  const known = new Set<string>();
  const chapterMax = new Map<number, number>();
  for (const row of rows) {
    const anchor = row.anchor;
    if (!anchor || anchor.file !== "sr2023.txt" || !anchor.verified) continue;
    const ruling = /^SR (\d+\/\d+)$/.exec(anchor.unit);
    if (ruling) known.add(`R ${ruling[1]}`);
    const chapter = /^SR chapter (\d+)$/.exec(anchor.unit);
    const last = chapter ? new RegExp(`^${chapter[1]}/(\\d+)$`).exec(anchor.quote.trim()) : null;
    if (chapter && last) chapterMax.set(Number(chapter[1]), Number(last[1]));
  }
  return {
    unit: (cpk) => units.byCpk.get(cpk) ?? null,
    unitByKey: (key) => units.byKey.get(key) ?? null,
    srExists: (cpk) => {
      if (known.has(cpk)) return true;
      const parts = /^R (\d+)\/(\d+)$/.exec(cpk);
      if (!parts) return false;
      const max = chapterMax.get(Number(parts[1]));
      return max !== undefined && Number(parts[2]) >= 1 && Number(parts[2]) <= max;
    },
  };
}

const dedupe = <T>(values: T[], key: (value: T) => string) => {
  const seen = new Set<string>();
  return values.filter((value) => (seen.has(key(value)) ? false : (seen.add(key(value)), true)));
};

export function runFixtureRow(row: FixtureRow, corpus: WitnessCorpus): RowResult {
  const result = row.input_kind === "cite"
    ? checkWitnessCite(row.input, corpus, { groundKey: row.key_under_test ?? null })
    : checkWitnessRendering({
      text: row.input,
      form: row.witness_form,
      status: row.status,
      witnessType: row.witness_type,
      witnessQuote: row.witness_quote,
      unit: row.anchor?.unit ?? null,
      conditions: (row.conditions ?? []).map((condition) => condition.text),
      negations: row.negation_required ?? [],
      listItems: row.list_items,
      leadIn: row.lead_in,
      actor: row.actor ?? null,
      xrefCites: row.xref_cites ?? null,
      actQualification: row.act_qualification ?? null,
      noActor: row.no_actor ?? null,
    }, corpus);
  const expected = [...row.expected_parse.guards_failed].sort();
  const got = [...result.guards].sort();
  if (row.expected === "valid") {
    if (got.length > 0) return { id: row.id, pass: false, expected, got, reason: `valid row rejected by ${got.join("+")}` };
    const want = dedupe(row.expected_parse.units, (unit) => unit.cpk).map((unit) => `${unit.label}|${unit.cpk}|${unit.key}`);
    const have = dedupe(result.units, (unit) => unit.cpk).map((unit) => `${unit.label}|${unit.cpk}|${unit.key}`);
    if (JSON.stringify(want) !== JSON.stringify(have)) return { id: row.id, pass: false, expected, got, reason: `units differ: want ${want.join(", ")}; got ${have.join(", ")}` };
    return { id: row.id, pass: true, expected, got, reason: "" };
  }
  if (got.length === 0) return { id: row.id, pass: false, expected, got, reason: `invalid row accepted (expected ${expected.join("+")})` };
  if (JSON.stringify(expected) !== JSON.stringify(got)) return { id: row.id, pass: false, expected, got, reason: `rejected, but by ${got.join("+")} instead of ${expected.join("+")}` };
  return { id: row.id, pass: true, expected, got, reason: "" };
}

export function runFixtureFile(path: string): { total: number; passed: number; detected: number; failures: RowResult[] } {
  const rows = readFixtureRows(path);
  const corpus = fixtureCorpus(rows);
  const results = rows.map((row) => runFixtureRow(row, corpus));
  const failures = results.filter((result) => !result.pass);
  // "detected": invalid rows rejected by at least one guard, whichever guard it was.
  const detected = rows.filter((row, index) => row.expected === "invalid" && results[index].got.length > 0).length;
  return { total: rows.length, passed: results.length - failures.length, detected, failures };
}
