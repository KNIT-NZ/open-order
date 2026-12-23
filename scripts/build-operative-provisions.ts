// Reads the committed Standing Orders pack, the appendices, the Speakers' rulings
// corpus, and the authored operative-provision record. It does not derive an act
// from an extracted predicate. It checks that every authored row names an inventory
// act_id, and that every retrieved label has an authored entry: the acts on that
// unit, or an explicit record that the unit has no operative provision.
import { readFileSync, writeFileSync } from "node:fs";
import type { Deontic, ProceduralAct } from "../lib/ai/act-identity";

type Provision = { act_id: string; deontic: Deontic };

const DEONTIC = new Set<Deontic>(["must", "must_not", "may", "may_not", "nothing_requires", "is", "is_not"]);

const seed = JSON.parse(readFileSync(new URL("../lib/ai/procedural-act-seed.json", import.meta.url), "utf8")) as ProceduralAct[];
const inventory: ProceduralAct[] = seed.map((entry) => ({ act_id: entry.act_id, terms: [...entry.terms] }));
const actIds = new Set(inventory.map((entry) => entry.act_id));

const record = JSON.parse(readFileSync(new URL("../lib/ai/operative-provision-record.json", import.meta.url), "utf8")) as Record<string, Provision[]>;
const retrieved = JSON.parse(readFileSync(new URL("../lib/ai/retrieved-labels.json", import.meta.url), "utf8")) as {
  labels: { standing_orders: string[]; standing_orders_appendix: string[]; speakers_rulings: string[] };
};
const labels = [
  ...retrieved.labels.standing_orders,
  ...retrieved.labels.standing_orders_appendix,
  ...retrieved.labels.speakers_rulings,
];
const packForCheck = JSON.parse(readFileSync(new URL("../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ citation_label: string }>;
};
const rulingsForCheck = JSON.parse(readFileSync(new URL("../tests/fixtures/sr-operative-corpus.json", import.meta.url), "utf8")) as Record<string, string>;
const corpusLabels = new Set<string>([
  ...labels,
  ...packForCheck.sections.map((section) => section.citation_label),
  ...Object.keys(rulingsForCheck),
]);
for (const label of corpusLabels) {
  if (!Object.prototype.hasOwnProperty.call(record, label)) throw new Error(`corpus unit has no authored entry: ${label}`);
}
for (const [label, rows] of Object.entries(record)) {
  if (!Array.isArray(rows)) throw new Error(`authored entry is not a list: ${label}`);
  for (const row of rows) {
    if (!actIds.has(row.act_id)) throw new Error(`${label} names an unknown act_id ${row.act_id}`);
    if (!DEONTIC.has(row.deontic)) throw new Error(`${label} names an unknown deontic ${row.deontic}`);
  }
}

const pack = JSON.parse(readFileSync(new URL("../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ section_key: string; citation_label: string }>;
};
const rulings = JSON.parse(readFileSync(new URL("../tests/fixtures/sr-operative-corpus.json", import.meta.url), "utf8")) as Record<string, string>;
const data: Record<string, Provision[]> = {};
const citationCount = new Map<string, number>();
for (const section of pack.sections) citationCount.set(section.citation_label, (citationCount.get(section.citation_label) ?? 0) + 1);

let provisions = 0;
for (const section of pack.sections) {
  const rows = record[section.citation_label];
  if (!rows || rows.length === 0) continue;
  data[section.section_key] = rows;
  if ((citationCount.get(section.citation_label) ?? 0) === 1) data[section.citation_label] = rows;
  provisions += rows.length;
}
let rulingProvisions = 0;
for (const label of Object.keys(rulings)) {
  const rows = record[label];
  if (!rows || rows.length === 0) continue;
  data[label] = rows;
  data[`sr-${label.replaceAll("/", "-")}`] = rows;
  rulingProvisions += rows.length;
  provisions += rows.length;
}

writeFileSync(new URL("../lib/ai/procedural-act-inventory.json", import.meta.url), `${JSON.stringify(inventory, null, 2)}\n`);
writeFileSync(new URL("../lib/ai/operative-provision-data.json", import.meta.url), `${JSON.stringify(data, null, 2)}\n`);
console.log(`inventory ${inventory.length} authored ${Object.keys(record).length} provisions ${provisions} rulings ${rulingProvisions}`);
