import { readFileSync, readdirSync } from "node:fs";
import type { OperativeProvision } from "@/lib/ai/act-identity";
import { deriveFromReading, loadFrozenReadings, type FrozenReadingRow } from "@/lib/ai/offline-body-reading";

export type CorpusUnit = { text: string; part: string };

type Row = OperativeProvision;

/**
 * decides, setting and actor come from the frozen offline reading of this row's
 * own corpus body. The authored row supplies only act_id and deontic.
 * There is no inventory-term default and no special case. Nothing here calls a model.
 */
export function deriveRow(row: Row, reading: FrozenReadingRow | null): Row {
  return deriveFromReading(row, reading);
}

export function deriveRecord(record: Record<string, Row[]>, corpus: Map<string, CorpusUnit>): Record<string, Row[]> {
  const frozen = loadFrozenReadings(record, corpus);
  const derived: Record<string, Row[]> = {};
  for (const [label, rows] of Object.entries(record)) {
    derived[label] = rows.map((row, index) => deriveRow(row, frozen.get(`${label}#${index}`) ?? null));
  }
  return derived;
}

export function loadCorpus(): Map<string, CorpusUnit> {
  const pack = JSON.parse(readFileSync(new URL("../../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
    sections: Array<{ citation_label: string; heading?: string; content?: string; partHeading?: string; path?: string[] }>;
  };
  const rulings = JSON.parse(readFileSync(new URL("../../tests/fixtures/sr-operative-corpus.json", import.meta.url), "utf8")) as Record<string, string>;
  const corpus = new Map<string, CorpusUnit>();
  for (const section of pack.sections) {
    corpus.set(section.citation_label, {
      text: `${section.heading ?? ""}\n${section.content ?? ""}`,
      part: section.partHeading || (section.path ?? []).filter((item) => item !== section.citation_label && item !== section.heading).join(" "),
    });
  }
  for (const [label, body] of Object.entries(rulings)) {
    if (!corpus.has(label)) corpus.set(label, { text: body, part: "" });
  }
  const fixtureDir = new URL("../../tests/fixtures/", import.meta.url);
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const row = node as { authority_label?: unknown; unit_text?: unknown; provision_excerpt?: unknown };
    const label = typeof row.authority_label === "string" ? row.authority_label : "";
    const text = typeof row.unit_text === "string" ? row.unit_text : typeof row.provision_excerpt === "string" ? row.provision_excerpt : "";
    if (/^\d+\/\d+$/.test(label) && text.trim() && !corpus.has(label)) corpus.set(label, { text, part: "" });
    for (const value of Object.values(row)) walk(value);
  };
  for (const name of readdirSync(fixtureDir)) {
    if (!name.endsWith(".json") || name === "sr-operative-corpus.json") continue;
    walk(JSON.parse(readFileSync(new URL(name, fixtureDir), "utf8")));
  }
  return corpus;
}

/** The committed data file: each row under its section key and, when the citation is unique, its label. */
export function assembleProvisionData(record: Record<string, readonly OperativeProvision[]>): Record<string, readonly OperativeProvision[]> {
  const pack = JSON.parse(readFileSync(new URL("../../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
    sections: Array<{ section_key: string; citation_label: string }>;
  };
  const rulings = JSON.parse(readFileSync(new URL("../../tests/fixtures/sr-operative-corpus.json", import.meta.url), "utf8")) as Record<string, string>;
  const fixtureDir = new URL("../../tests/fixtures/", import.meta.url);
  const fixtureLabels = new Set<string>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const row = node as { authority_label?: unknown; unit_text?: unknown; provision_excerpt?: unknown };
    const label = typeof row.authority_label === "string" ? row.authority_label : "";
    const text = typeof row.unit_text === "string" ? row.unit_text : typeof row.provision_excerpt === "string" ? row.provision_excerpt : "";
    if (/^\d+\/\d+$/.test(label) && text.trim()) fixtureLabels.add(label);
    for (const value of Object.values(row)) walk(value);
  };
  for (const name of readdirSync(fixtureDir)) {
    if (!name.endsWith(".json") || name === "sr-operative-corpus.json") continue;
    walk(JSON.parse(readFileSync(new URL(name, fixtureDir), "utf8")));
  }
  const data: Record<string, readonly OperativeProvision[]> = {};
  const citationCount = new Map<string, number>();
  for (const section of pack.sections) citationCount.set(section.citation_label, (citationCount.get(section.citation_label) ?? 0) + 1);
  for (const section of pack.sections) {
    const rows = record[section.citation_label];
    if (!rows || rows.length === 0) continue;
    data[section.section_key] = rows;
    if ((citationCount.get(section.citation_label) ?? 0) === 1) data[section.citation_label] = rows;
  }
  for (const label of new Set<string>([...Object.keys(rulings), ...fixtureLabels])) {
    const rows = record[label];
    if (!rows || rows.length === 0 || data[label]) continue;
    data[label] = rows;
    data[`sr-${label.replaceAll("/", "-")}`] = rows;
  }
  return data;
}
