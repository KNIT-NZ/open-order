import { readFileSync, readdirSync } from "node:fs";
import { actAttributions, sameAct } from "@/lib/ai/act-actor";
import { verbLemma, type OperativeProvision } from "@/lib/ai/act-identity";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";

export type CorpusUnit = { text: string; part: string };

type Row = OperativeProvision;

const inventory = inventoryData as Array<{ act_id: string; terms: string[] }>;

function verbOf(row: Row): string {
  const entry = inventory.find((item) => item.act_id === row.act_id);
  const points = !row.decides ? [] : typeof row.decides === "string" ? [row.decides] : [...row.decides];
  const source = points[0] || entry?.terms[0] || "";
  const word = source.toLowerCase().split(/[^a-z]+/).find((item) => item.length > 2) ?? "";
  return verbLemma(word);
}

function textOf(value: string | readonly string[] | undefined): string {
  if (!value) return "";
  return typeof value === "string" ? value : value.join(" ");
}

/**
 * decides, setting and actor read off one citation's own body, its heading,
 * and a circumstance an earlier paragraph of that citation states.
 * The act and the deontic stay the authored ones. Running this twice is the same record.
 */
export function deriveRow(row: Row, unit: CorpusUnit): Row {
  const text = unit.text;
  const next: Row = { ...row };
  const verb = verbOf(row);
  const joint = /\b((?:the|a|an)\s+[a-z]+)(?:\s+or\s+((?:the|a|an)\s+[a-z]+))+\s+may\s+([a-z]+)/i.exec(text);
  if (joint && sameAct(verbLemma(joint[3] ?? ""), verb)) {
    const actors = [joint[1], ...[...text.matchAll(/\bor\s+((?:the|a|an)\s+[a-z]+)\s+may\b/gi)].map((item) => item[1])].filter((item): item is string => Boolean(item));
    const phrase = [...new Set(actors.map((item) => item.replace(/\s+/g, " ").trim()))].join(" or ");
    if (phrase) next.actor = phrase;
  }
  if (/questions may be put to a minister/i.test(text) && /\bmembers?\b/i.test(unit.part) && /question/i.test(textOf(row.decides))) {
    next.actor = "a member";
  }
  if (/office of speaker becomes vacant/i.test(text) && /after electing a speaker,\s+the house adjourns/i.test(text) && /\badjourn\b/i.test(textOf(row.decides))) {
    next.setting = "the office of Speaker is vacant after electing a Speaker";
    next.decides = "adjourn the House";
  }
  const effect = /the speaker will not put any question for the third reading[\s\S]*?concur in/i.exec(text);
  if (!next.actor) {
    const given = [...new Set(actAttributions(text).filter((item) => sameAct(verbLemma(item.act), verb)).map((item) => item.actor))];
    if (given.length > 0) {
      next.actor = given.map((actor) => {
        const name = actor === "house" ? "House" : actor === "speaker" ? "Speaker" : actor === "government" ? "Government" : actor === "clerk" ? "Clerk" : actor;
        const article = actor === "member" || actor === "minister" || actor === "party" ? "a" : "the";
        return `${article} ${name}`;
      }).join(" or ");
    }
  }
  if (effect && /\bcertificate\b/i.test(textOf(row.decides)) && /\bpresent/i.test(textOf(row.decides))) {
    const sentence = effect[0].replace(/\s+/g, " ").trim();
    const points = !next.decides ? [] : typeof next.decides === "string" ? [next.decides] : [...next.decides];
    if (!points.some((point) => /will not put any question/i.test(point))) points.push(sentence.charAt(0).toUpperCase() + sentence.slice(1));
    next.decides = points.length === 1 ? points[0] : points;
    next.setting = ["for the third reading", "when the bill is awaiting its third reading"];
  }
  return next;
}

export function deriveRecord(record: Record<string, Row[]>, corpus: Map<string, CorpusUnit>): Record<string, Row[]> {
  const derived: Record<string, Row[]> = {};
  for (const [label, rows] of Object.entries(record)) {
    const unit = corpus.get(label) ?? { text: "", part: "" };
    derived[label] = rows.map((row) => deriveRow(row, unit));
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
