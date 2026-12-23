// Reads the committed Standing Orders pack and the committed Speakers' rulings
// corpus, and writes the procedural-act inventory and the operative provisions.
// An act_id is assigned. It is not assembled from a verb or an object spelling.
// A report, a recital, a question, and the condition of a conditional are not stored.
import { readFileSync, writeFileSync } from "node:fs";
import { CLOSED_CLASS } from "../lib/closed-class.js";
import { verbLemma, type Deontic, type ProceduralAct } from "../lib/ai/act-identity";

type Provision = { act_id: string; deontic: Deontic };
type Clause = { phrase: string; deontic: Deontic };

const REPORT = new Set(["report", "note", "record", "lay", "read", "await", "seek"]);

function lemmas(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/)) {
    if (raw.length < 3 || CLOSED_CLASS.has(raw)) continue;
    const lemma = verbLemma(raw);
    if (lemma.length >= 3 && !CLOSED_CLASS.has(lemma)) out.push(lemma);
  }
  return out;
}

function matchAct(phrase: string, entries: readonly ProceduralAct[]): string | null {
  const words = new Set(lemmas(phrase));
  let best: { id: string; score: number } | null = null;
  for (const entry of entries) {
    for (const term of entry.terms) {
      const termWords = lemmas(term);
      if (termWords.length < 2 || !termWords.every((word) => words.has(word))) continue;
      if (!best || termWords.length > best.score) best = { id: entry.act_id, score: termWords.length };
    }
  }
  return best?.id ?? null;
}

function words(text: string): string[] {
  return text.toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/).filter((word) => word.length > 0);
}

function deonticIn(text: string): Deontic {
  const lower = text.toLowerCase();
  if (/\bnothing\b[^.]{0,40}\brequires\b/.test(lower) || /\bneed not\b/.test(lower)) return "nothing_requires";
  if (/\b(?:must|shall) not\b/.test(lower) || /\bmustn['’]?t\b/.test(lower)) return "must_not";
  if (/\bmay not\b/.test(lower) || /\bmayn['’]?t\b/.test(lower) || /\bcannot\b/.test(lower) || /\bcan not\b/.test(lower) || /\bno\b[^.]{0,40}\bmay\b/.test(lower)) return "may_not";
  if (/\b(?:must|shall|should)\b/.test(lower)) return "must";
  if (/\b(?:may|can)\b/.test(lower)) return "may";
  if (/\b(?:is|are|was|were) not\b/.test(lower) || /\bof no effect\b/.test(lower)) return "is_not";
  return "is";
}

/** Main clause only. The condition of a conditional sentence is left out. */
function mainClause(sentence: string): string {
  return sentence
    .replace(/^\(\d+[a-z]?\)\s*/, "")
    .replace(/^(?:if|when|unless|where|while|whenever|after|on|subject to)\b[^,]*,\s*/i, "")
    .trim();
}

function operative(sentence: string): Clause | null {
  const trimmed = sentence.trim();
  if (!trimmed || /\?\s*$/.test(trimmed) || /^(?:may|can|shall|must|should)\b/i.test(trimmed)) return null;
  const main = mainClause(trimmed);
  if (!main || /^(?:if|when|unless|where|while|whenever)\b/i.test(main)) return null;
  const lower = main.toLowerCase();
  const hasModal = /\b(?:may|must|shall|can|should)\b/.test(lower);
  const predicate = words(main).find((word) => REPORT.has(verbLemma(word)));
  if (predicate && !hasModal) return null;
  if (!hasModal && !matchAct(main, inventory) && !/\bof no effect\b/.test(lower)) return null;
  return { phrase: main, deontic: deonticIn(main) };
}

function clausesIn(content: string): Clause[] {
  const out: Clause[] = [];
  for (const sentence of content.split(/[.;\n]+/)) {
    const clause = operative(sentence);
    if (clause) out.push(clause);
  }
  return out;
}

function limitClause(content: string): Clause | null {
  if (!/\b\d+\s+(?:minutes|hours)\b/i.test(content)) return null;
  const name = content.split(/\n/).map((line) => line.trim()).find((line) => line.length > 0 && !/^\d/.test(line)) ?? content;
  return { phrase: `${name} debate`, deontic: "is" };
}

const seed = JSON.parse(readFileSync(new URL("../lib/ai/procedural-act-seed.json", import.meta.url), "utf8")) as ProceduralAct[];
const inventory: ProceduralAct[] = seed.map((entry) => ({ act_id: entry.act_id, terms: [...entry.terms] }));
const byPhrase = new Map<string, string>();

function assign(phrase: string): string {
  const known = matchAct(phrase, inventory);
  if (known) return known;
  const key = words(phrase).map(verbLemma).filter((word) => word.length >= 3).slice(0, 6).join(" ");
  const prior = key ? byPhrase.get(key) : undefined;
  if (prior) return prior;
  const act_id = `pa-${String(inventory.length + 1).padStart(4, "0")}`;
  const term = key || phrase.toLowerCase().slice(0, 80);
  inventory.push({ act_id, terms: [term] });
  if (key) byPhrase.set(key, act_id);
  return act_id;
}

function rowsFrom(content: string, citation: string): Provision[] {
  const clauses = clausesIn(content);
  if (clauses.length === 0 && / table .* row /i.test(citation)) {
    const limit = limitClause(content);
    if (limit) clauses.push(limit);
  }
  const rows: Provision[] = [];
  for (const clause of clauses) {
    const act_id = assign(clause.phrase);
    if (!rows.some((row) => row.act_id === act_id && row.deontic === clause.deontic)) {
      rows.push({ act_id, deontic: clause.deontic });
    }
  }
  return rows;
}

const pack = JSON.parse(readFileSync(new URL("../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ section_key: string; citation_label: string; content: string }>;
};
const rulings = JSON.parse(readFileSync(new URL("../tests/fixtures/sr-operative-corpus.json", import.meta.url), "utf8")) as Record<string, string>;
const data: Record<string, Provision[]> = {};
const citationCount = new Map<string, number>();
for (const section of pack.sections) citationCount.set(section.citation_label, (citationCount.get(section.citation_label) ?? 0) + 1);

let provisions = 0;
for (const section of pack.sections) {
  const rows = rowsFrom(section.content, section.citation_label);
  if (rows.length === 0) continue;
  data[section.section_key] = rows;
  if ((citationCount.get(section.citation_label) ?? 0) === 1) data[section.citation_label] = rows;
  provisions += rows.length;
}
let rulingProvisions = 0;
for (const [label, content] of Object.entries(rulings)) {
  const rows = rowsFrom(content, label);
  if (rows.length === 0) continue;
  data[label] = rows;
  data[`sr-${label.replaceAll("/", "-")}`] = rows;
  rulingProvisions += rows.length;
  provisions += rows.length;
}

writeFileSync(new URL("../lib/ai/procedural-act-inventory.json", import.meta.url), `${JSON.stringify(inventory, null, 2)}\n`);
writeFileSync(new URL("../lib/ai/operative-provision-data.json", import.meta.url), `${JSON.stringify(data, null, 2)}\n`);
console.log(`inventory ${inventory.length} provisions ${provisions} rulings ${rulingProvisions}`);
console.log("SO 23", JSON.stringify(data["so-23"]));
console.log("SO 49", JSON.stringify(data["so-49"]));
console.log("SO 52", JSON.stringify(data["so-52"]));
console.log("SO 178", JSON.stringify(data["so-178"]));
console.log("SO 4", JSON.stringify(data["so-4"]));
console.log("row", JSON.stringify(data["Appendix A table 3 row 1"]));
