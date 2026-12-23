// Reads the committed Standing Orders pack and the committed Speakers' rulings
// corpus, and writes the operative provisions.
// The inventory of procedural acts is data. The builder does not mint an entry
// from a predicate. A provision is stored only when it regulates an act the
// inventory already names. A definition, a report, a recital, a question, and
// the condition of a conditional are not stored.
import { readFileSync, writeFileSync } from "node:fs";
import { verbLemma, type Deontic, type ProceduralAct } from "../lib/ai/act-identity";
import { CLOSED_CLASS } from "../lib/closed-class.js";

type Provision = { act_id: string; deontic: Deontic };

const seed = JSON.parse(readFileSync(new URL("../lib/ai/procedural-act-seed.json", import.meta.url), "utf8")) as ProceduralAct[];
const inventory: ProceduralAct[] = seed.map((entry) => ({ act_id: entry.act_id, terms: [...entry.terms] }));
const SPEAKING_TIME = inventory.find((entry) => entry.terms.some((term) => term === "speaking time limit"))?.act_id;

function lemmas(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/)) {
    if (raw.length < 3 || CLOSED_CLASS.has(raw)) continue;
    const lemma = verbLemma(raw);
    if (lemma.length >= 3 && !CLOSED_CLASS.has(lemma)) out.push(lemma);
  }
  return out;
}

/** A term matches when its words sit together in the clause, in either order. A longer term wins. */
function termSitsIn(termWords: string[], clause: string[]): boolean {
  if (termWords.length < 2) return false;
  const need = new Map<string, number>();
  for (const word of termWords) need.set(word, (need.get(word) ?? 0) + 1);
  for (let start = 0; start <= clause.length - termWords.length; start += 1) {
    const have = new Map<string, number>();
    let fits = true;
    for (let offset = 0; offset < termWords.length; offset += 1) {
      const word = clause[start + offset];
      if (!need.has(word)) { fits = false; break; }
      have.set(word, (have.get(word) ?? 0) + 1);
    }
    if (!fits) continue;
    if ([...need].every(([word, count]) => (have.get(word) ?? 0) >= count)) return true;
  }
  return false;
}

function matches(phrase: string): Array<{ id: string; score: number }> {
  const clause = lemmas(phrase);
  const found: Array<{ id: string; score: number }> = [];
  for (const entry of inventory) {
    let score = 0;
    for (const term of entry.terms) {
      const termWords = lemmas(term);
      if (!termSitsIn(termWords, clause)) continue;
      if (termWords.length > score) score = termWords.length;
    }
    if (score > 0) found.push({ id: entry.act_id, score });
  }
  const best = found.reduce((max, item) => Math.max(max, item.score), 0);
  return found.filter((item) => item.score === best);
}

/** "On the election of a Speaker no vote may be cast" regulates the vote, not the election. */
function dropScene(text: string): string {
  const match = /^(?:on|at|in|during|before|following|upon)\b.+?(?=\b(?:no|may|must|shall|can|cannot)\b)/i.exec(text);
  return match ? text.slice(match[0].length).trim() : text;
}

function deonticIn(text: string): Deontic {
  const lower = text.toLowerCase();
  if (/\bnothing\b[^.]{0,40}\brequires\b/.test(lower) || /\bneed not\b/.test(lower)) return "nothing_requires";
  if (/\b(?:must|shall) not\b/.test(lower) || /\bmustn['’]?t\b/.test(lower) || /\bwill not\b/.test(lower)) return "must_not";
  if (/\b(?:may|can) not\b/.test(lower) || /\bmayn['’]?t\b/.test(lower) || /\bcannot\b/.test(lower) || /\bno\b[^.]{0,48}\b(?:may|can|shall|must)\b/.test(lower)) return "may_not";
  if (/\b(?:must|shall|should)\b/.test(lower)) return "must";
  if (/\b(?:may|can)\b/.test(lower)) return "may";
  if (/\b(?:is|are|was|were|do|does|did) not\b/.test(lower) || /\bof no effect\b/.test(lower)) return "is_not";
  return "is";
}

function hasVerb(text: string): boolean {
  return /\b(?:may|must|shall|can|cannot|is|are|was|were|be|been)\b/i.test(text)
    || lemmas(text).length > 0;
}

/** The condition of a conditional is left out. A sentence that is only a condition is empty. */
function mainClause(sentence: string): string {
  const text = sentence
    .replace(/^\(\d+[a-z]?\)\s*/i, "")
    .replace(/\(\s*[a-z]\s*\)\s*/gi, " ")
    .replace(/\bas the case may be\b/gi, "")
    .trim();
  if (!/^(?:if|when|unless|where|while|whenever|although|after|before|once|subject to)\b/i.test(text)) return text;
  const comma = text.lastIndexOf(",");
  if (comma < 0) return "";
  const after = text.slice(comma + 1).trim();
  return hasVerb(after) ? after : "";
}

function isQuestion(sentence: string): boolean {
  return /\?\s*$/.test(sentence) || /^(?:may|can|shall|must|should|is|are|does|do|did|has|have|will|would|could)\b/i.test(sentence.trim());
}

function isDefinition(sentence: string): boolean {
  if (/\b(?:may|must|shall|cannot)\b/i.test(sentence)) return false;
  return /\bmeans\b/i.test(sentence) || /\bincludes\b/i.test(sentence) || /\bhas the meaning\b/i.test(sentence);
}

function isReport(sentence: string): boolean {
  if (/\b(?:may|must|shall|can|cannot)\b/i.test(sentence)) return false;
  return /\breports?\b/i.test(sentence);
}

function isRecital(sentence: string): boolean {
  return /\b(?:would|might)\b/i.test(sentence) && !/\b(?:may|must|shall|cannot)\b/i.test(sentence);
}

function clauses(content: string): string[] {
  const out: string[] = [];
  for (const rough of content.split(/[.;\n]+|(?:—|–)\s+/)) {
    if (!rough.trim() || isQuestion(rough)) continue;
    const main = mainClause(rough);
    if (!main) continue;
    for (const part of main.split(/\s+and\s+(?=the\s+)/i)) {
      const clause = dropScene(part);
      const shared = clause.match(/^(.*\b(?:be|been)\s+)([a-z]+)\s+or\s+([a-z]+)\b(.*)$/i);
      const pieces = shared ? [`${shared[1]}${shared[2]}${shared[4]}`, `${shared[1]}${shared[3]}${shared[4]}`] : [clause];
      for (const piece of pieces) {
        if (!piece.trim() || isDefinition(piece) || isReport(piece) || isRecital(piece)) continue;
        out.push(piece);
      }
    }
  }
  return out;
}

function rowsFrom(content: string, citation: string): Provision[] {
  const rows: Provision[] = [];
  const add = (actId: string, deontic: Deontic) => {
    if (!rows.some((row) => row.act_id === actId && row.deontic === deontic)) rows.push({ act_id: actId, deontic });
  };
  for (const clause of clauses(content)) {
    for (const match of matches(clause)) add(match.id, deonticIn(clause));
  }
  if (rows.length === 0 && SPEAKING_TIME && / table .* row /i.test(citation) && /\b\d+\s+(?:minutes|hours)\b/i.test(content)) {
    add(SPEAKING_TIME, "is");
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

const byId = new Map(inventory.map((entry) => [entry.act_id, entry.terms[0]]));
const show = (key: string) => (data[key] ?? []).map((row) => `${byId.get(row.act_id)}:${row.deontic}`).join("; ") || "(none)";
console.log(`inventory ${inventory.length} provisions ${provisions} rulings ${rulingProvisions}`);
for (const key of ["so-3", "so-6", "so-19", "so-21", "so-23", "so-26", "so-27", "so-49", "so-52", "so-93", "so-178", "so-183", "so-4"]) {
  console.log(key, show(key));
}
console.log("row", show("Appendix A table 3 row 1"));
