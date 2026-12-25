// Reads the committed Standing Orders pack, the appendices, the Speakers' rulings
// corpus, and the authored operative-provision record. It does not derive an act
// from an extracted predicate. It checks that every authored row names an inventory
// act_id, and that every retrieved label has an authored entry: the acts on that
// unit, or an explicit record that the unit has no operative provision.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import type { Deontic, OperativeProvision, ProceduralAct } from "../lib/ai/act-identity";
import { loadFrozenBodyReading } from "../lib/ai/offline-body-reading";
import { assembleProvisionData, deriveRecord, loadCorpus } from "../lib/ai/provision-derivation";
import { readOperativeSources } from "./operative-sources";

const DEONTIC = new Set<Deontic>(["must", "must_not", "may", "may_not", "nothing_requires", "is", "is_not"]);

const seed = JSON.parse(readFileSync(new URL("../lib/ai/procedural-act-seed.json", import.meta.url), "utf8")) as ProceduralAct[];
const inventory: ProceduralAct[] = seed.map((entry) => ({
  act_id: entry.act_id,
  terms: [...entry.terms],
  ...(entry.containing_act ? { containing_act: entry.containing_act } : {}),
}));
const actIds = new Set(inventory.map((entry) => entry.act_id));
for (const entry of inventory) {
  if (!entry.containing_act) continue;
  if (!actIds.has(entry.containing_act)) throw new Error(`${entry.act_id} names an unknown containing act ${entry.containing_act}`);
  if (entry.containing_act === entry.act_id) throw new Error(`${entry.act_id} contains itself`);
}

const authored = JSON.parse(readFileSync(new URL("../lib/ai/operative-provision-record.json", import.meta.url), "utf8")) as Record<string, OperativeProvision[]>;
const frozen = loadFrozenBodyReading();
if (!frozen) {
  console.log("offline body reading is not supplied; stored record and data are left unchanged");
  process.exit(0);
}
const sources = readOperativeSources();
const record = deriveRecord(authored, loadCorpus(sources));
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
const fixtureDir = new URL("../tests/fixtures/", import.meta.url);
const fixtureRulingLabels = new Set<string>();
const walkFixture = (node: unknown) => {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkFixture(item);
    return;
  }
  const row = node as { authority_label?: unknown; unit_text?: unknown; provision_excerpt?: unknown };
  const label = typeof row.authority_label === "string" ? row.authority_label : "";
  const text = typeof row.unit_text === "string" ? row.unit_text : typeof row.provision_excerpt === "string" ? row.provision_excerpt : "";
  if (/^\d+\/\d+$/.test(label) && text.trim().length > 0) fixtureRulingLabels.add(label);
  for (const value of Object.values(row)) walkFixture(value);
};
for (const name of readdirSync(fixtureDir)) {
  if (!name.endsWith(".json") || name === "sr-operative-corpus.json") continue;
  walkFixture(JSON.parse(readFileSync(new URL(name, fixtureDir), "utf8")));
}
const corpusLabels = new Set<string>([
  ...labels,
  ...packForCheck.sections.map((section) => section.citation_label),
  ...Object.keys(rulingsForCheck),
  ...fixtureRulingLabels,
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

const data = assembleProvisionData(record, sources);
const provisions = Object.values(data).reduce((sum, rows) => sum + rows.length, 0);
const rulingProvisions = Object.keys(data).filter((key) => key.startsWith("sr-")).reduce((sum, key) => sum + data[key].length, 0);

writeFileSync(new URL("../lib/ai/procedural-act-inventory.json", import.meta.url), `${JSON.stringify(inventory, null, 2)}\n`);
writeFileSync(new URL("../lib/ai/operative-provision-record.json", import.meta.url), `${JSON.stringify(record, null, 2)}\n`);
writeFileSync(new URL("../lib/ai/operative-provision-data.json", import.meta.url), `${JSON.stringify(data, null, 2)}\n`);
console.log(`inventory ${inventory.length} authored ${Object.keys(record).length} provisions ${provisions} rulings ${rulingProvisions}`);
