import type { OperativeProvision } from "@/lib/ai/act-identity";
import { deriveFromReading, loadFrozenReadings, type FrozenReadingRow } from "@/lib/ai/offline-body-reading";

export type CorpusUnit = { text: string; part: string };

export type ProvisionSection = {
  citation_label: string;
  section_key?: string;
  heading?: string;
  content?: string;
  partHeading?: string;
  path?: string[];
};

/** Corpus parts the caller read. This module does not open tests/fixtures. */
export type ProvisionSources = {
  sections: readonly ProvisionSection[];
  rulings: Record<string, string>;
  extras: readonly { label: string; text: string }[];
};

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

export function loadCorpus(sources: ProvisionSources): Map<string, CorpusUnit> {
  const corpus = new Map<string, CorpusUnit>();
  for (const section of sources.sections) {
    corpus.set(section.citation_label, {
      text: `${section.heading ?? ""}\n${section.content ?? ""}`,
      part: section.partHeading || (section.path ?? []).filter((item) => item !== section.citation_label && item !== section.heading).join(" "),
    });
  }
  for (const [label, body] of Object.entries(sources.rulings)) {
    if (!corpus.has(label)) corpus.set(label, { text: body, part: "" });
  }
  for (const extra of sources.extras) {
    if (extra.text.trim() && !corpus.has(extra.label)) corpus.set(extra.label, { text: extra.text, part: "" });
  }
  return corpus;
}

/** The committed data file: each row under its section key and, when the citation is unique, its label. */
export function assembleProvisionData(record: Record<string, readonly OperativeProvision[]>, sources: ProvisionSources): Record<string, readonly OperativeProvision[]> {
  const data: Record<string, readonly OperativeProvision[]> = {};
  const citationCount = new Map<string, number>();
  for (const section of sources.sections) citationCount.set(section.citation_label, (citationCount.get(section.citation_label) ?? 0) + 1);
  for (const section of sources.sections) {
    if (!section.section_key) continue;
    const rows = record[section.citation_label];
    if (!rows || rows.length === 0) continue;
    data[section.section_key] = rows;
    if ((citationCount.get(section.citation_label) ?? 0) === 1) data[section.citation_label] = rows;
  }
  const labels = new Set<string>([...Object.keys(sources.rulings), ...sources.extras.map((extra) => extra.label)]);
  for (const label of labels) {
    const rows = record[label];
    if (!rows || rows.length === 0 || data[label]) continue;
    data[label] = rows;
    data[`sr-${label.replaceAll("/", "-")}`] = rows;
  }
  return data;
}
