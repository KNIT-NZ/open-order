// Builds the stored act identity for each operative provision in the frozen
// standing-order pack. The selector reads the written file. It does not parse
// unit text and it does not apply a synonym list.
import { readFileSync, writeFileSync } from "node:fs";
import { actIdFor, objectPhraseHead, type Deontic } from "../lib/ai/act-identity";
import { CLOSED_CLASS, CONJUNCTIONS, OF, PREPOSITIONS } from "../lib/closed-class.js";

type Provision = { act_id: string; deontic: Deontic };

const STOP = new Set([...PREPOSITIONS, ...CONJUNCTIONS].filter((word) => word !== OF && word !== "or" && word !== "and"));
const BE = new Set(["be", "been", "being"]);
const SKIP = new Set(["also", "only", "then", "still", "thereupon"]);
const COPULA = new Set(["is", "are", "was", "were", "stands"]);
const MODAL = new Set(["may", "must", "shall", "can", "should"]);

function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/).filter((word) => word.length > 0);
}

function content(word: string): boolean {
  return word.length >= 3 && !CLOSED_CLASS.has(word);
}

function phraseUntilStop(tokens: string[]): string[] {
  const out: string[] = [];
  let started = false;
  for (const word of tokens) {
    const boundary = word === "or" || word === "and" || (STOP.has(word) && word !== "for" && word !== "to");
    if (boundary && started) break;
    if (content(word)) started = true;
    out.push(word);
  }
  return out;
}

function headed(tokens: string[]): string[] {
  if (tokens.length === 0 || tokens[0] === "or" || tokens[0] === "and" || STOP.has(tokens[0] ?? "")) return [];
  return objectPhraseHead(phraseUntilStop(tokens)) ? phraseUntilStop(tokens) : [];
}

function deonticOf(modal: string, negated: boolean, nothing: boolean): Deontic {
  if (nothing) return "nothing_requires";
  if (modal === "must" || modal === "shall") return negated ? "must_not" : "must";
  return negated ? "may_not" : "may";
}

function readSentence(sentence: string): Provision[] {
  const trimmed = sentence.replace(/^\(\d+[a-z]?\)\s*/, "").trim();
  if (!trimmed || /\?\s*$/.test(trimmed)) return [];
  if (/^(?:may|can|shall|must)\b/i.test(trimmed)) return [];
  const main = trimmed.replace(/^(?:if|when|unless|where|while|whenever)\b[^,]*,\s*/i, "");
  const text = main.toLowerCase()
    .replace(/\bmayn['’]?t\b/g, "may not")
    .replace(/\bcannot\b/g, "can not")
    .replace(/\bcan['’]t\b/g, "can not")
    .replace(/\bshall not\b/g, "shall not")
    .replace(/\bmust not\b/g, "must not")
    .replace(/\bshould\b/g, "must");
  const found: Provision[] = [];
  const push = (verb: string, objectTokens: string[], deontic: Deontic) => {
    const object = objectPhraseHead(phraseUntilStop(objectTokens));
    const id = object ? actIdFor(verb, object) : null;
    if (!id || id.includes("'")) return;
    if (!found.some((item) => item.act_id === id && item.deontic === deontic)) found.push({ act_id: id, deontic });
  };
  for (const match of text.matchAll(/\b(?:may|must|shall|can)\b/g)) {
    const at = match.index ?? 0;
    const before = text.slice(0, at);
    const after = wordsOf(text.slice(at + match[0].length));
    const nothing = /\bnothing\b/.test(before.slice(-40)) && /\brequires\b/.test(text.slice(Math.max(0, at - 12), at + 12));
    let index = 0;
    while (index < after.length && SKIP.has(after[index] ?? "")) index += 1;
    const negated = after[index] === "not" || after[index] === "never" || /\bno\b/.test((before.split(/[,;:]/).pop() ?? ""));
    if (after[index] === "not" || after[index] === "never") index += 1;
    const deontic = deonticOf(match[0], negated, nothing);
    const take = (from: number) => {
      const verb = after[from];
      if (!verb || !content(verb) || BE.has(verb)) return;
      const tokens = after.slice(from + 1);
      const stop = tokens.findIndex((word) => word === "or" || word === "and" || (STOP.has(word) && word !== "for" && word !== "to"));
      const objectTokens = headed(stop >= 0 ? tokens.slice(0, stop) : tokens);
      push(verb, objectTokens.length > 0 ? objectTokens : wordsOf((before.split(/[,;:]/).pop() ?? "")), deontic);
      if (stop >= 0 && (tokens[stop] === "or" || tokens[stop] === "and")) {
        const rest = tokens.slice(stop + 1);
        const next = rest.findIndex((word) => content(word));
        if (next >= 0) {
          const tail = rest.slice(next);
          const end = tail.findIndex((word, place) => place > 0 && (STOP.has(word) || word === "or" || word === "and"));
          push(tail[0] ?? "", end >= 0 ? tail.slice(1, end) : tail.slice(1), deontic);
        }
      }
    };
    if (BE.has(after[index] ?? "")) {
      const participle = after[index + 1];
      if (participle && content(participle)) {
        const afterObject = headed(after.slice(index + 2));
        const subject = wordsOf((before.split(/[,;:]/).pop() ?? ""));
        push(participle, afterObject.length > 0 ? afterObject : subject, deontic);
      }
      continue;
    }
    take(index);
  }
  if (found.length > 0) return found;
  const plain = wordsOf(text);
  const copula = plain.findIndex((word) => COPULA.has(word));
  if (copula >= 0) {
    const negated = plain[copula + 1] === "not";
    const participle = plain[copula + (negated ? 2 : 1)];
    if (participle && content(participle) && participle !== "of") {
      push(participle, plain.slice(0, copula), negated ? "is_not" : "is");
    } else if (plain.slice(copula + 1, copula + 4).join(" ") === "of no effect" || plain[copula + 1] === "not") {
      push("effect", plain.slice(0, copula), "is_not");
    }
  }
  if (found.length === 0 && /\bdoes not\b|\bdo not\b/.test(text)) {
    const plain = wordsOf(text);
    const at = plain.findIndex((word, index) => (word === "does" || word === "do") && plain[index + 1] === "not");
    const verb = plain[at + 2];
    if (verb && content(verb)) push(verb, plain.slice(at + 3), "is_not");
  }
  if (found.length === 0 && /\bis the\b/.test(text)) {
    const words = wordsOf(text);
    const at = words.findIndex((word, index) => word === "is" && words[index + 1] === "the");
    const noun = words.slice(at + 2).find((word) => content(word));
    const ofAt = words.indexOf("of", at);
    if (noun) push(noun, ofAt >= 0 ? words.slice(ofAt + 1) : words.slice(0, at), "is");
  }
  if (found.length === 0 && /\bthere is no\b/.test(text)) {
    const words = wordsOf(text);
    const at = words.findIndex((word, index) => word === "there" && words[index + 1] === "is" && words[index + 2] === "no");
    const noun = words[at + 3];
    if (noun && content(noun)) push(noun, words.slice(at + 4), "is_not");
  }
  if (found.length === 0 && /\bdoes not have to\b/.test(text)) {
    const words = wordsOf(text);
    const noun = [...words].reverse().find((word) => content(word));
    if (noun) push(noun, words, "nothing_requires");
  }
  if (found.length === 0) {
    const words = wordsOf(text);
    const move = words.indexOf("move");
    if (move >= 0) push("move", words.slice(move + 1), "may");
  }
  if (found.length === 0) {
    const words = wordsOf(text);
    const has = words.findIndex((word) => word === "has" || word === "have");
    const noun = words.slice(has + 1).find((word) => content(word));
    if (has >= 0 && noun) push(noun, words.slice(0, has), "is");
  }
  if (found.length === 0) {
    for (let index = 0; index < plain.length; index += 1) {
      const word = plain[index] ?? "";
      if (!content(word) || MODAL.has(word) || COPULA.has(word) || BE.has(word)) continue;
      if (!/(?:s|ed|ing)$/.test(word)) continue;
      push(word, plain.slice(index + 1), "is");
      break;
    }
  }
  return found;
}

function provisionsOf(content: string): Provision[] {
  const out: Provision[] = [];
  for (const sentence of content.split(/[.;\n]+/)) {
    for (const item of readSentence(sentence)) {
      if (!out.some((have) => have.act_id === item.act_id && have.deontic === item.deontic)) out.push(item);
    }
  }
  return out;
}

function addRows(data: Record<string, Provision[]>, key: string, rows: Provision[]) {
  if (rows.length === 0 || !key) return;
  const prior = data[key] ?? [];
  const merged = [...prior];
  for (const row of rows) {
    if (!merged.some((item) => item.act_id === row.act_id && item.deontic === row.deontic)) merged.push(row);
  }
  data[key] = merged;
}

const pack = JSON.parse(readFileSync(new URL("../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ section_key: string; citation_label: string; content: string }>;
};
const data: Record<string, Provision[]> = {};
const citationCount = new Map<string, number>();
for (const section of pack.sections) citationCount.set(section.citation_label, (citationCount.get(section.citation_label) ?? 0) + 1);
let provisions = 0;
for (const section of pack.sections) {
  const rows = provisionsOf(section.content);
  if (process.env.DEBUG_LABELS?.split(",").includes(section.citation_label)) {
    console.log("DEBUG", section.citation_label, JSON.stringify(rows), section.content.slice(0, 180));
  }
  if (rows.length === 0) continue;
  data[section.section_key] = rows;
  if ((citationCount.get(section.citation_label) ?? 0) === 1) data[section.citation_label] = rows;
  provisions += rows.length;
}
const rulingsPath = process.env.SR_BODIES;
let rulingSections = 0;
let rulingProvisions = 0;
if (rulingsPath) {
  const rulings = JSON.parse(readFileSync(rulingsPath, "utf8")) as Record<string, string>;
  for (const [label, content] of Object.entries(rulings)) {
    const rows = provisionsOf(content);
    if (rows.length === 0) continue;
    addRows(data, label, rows);
    addRows(data, `sr-${label.replaceAll("/", "-")}`, rows);
    rulingSections += 1;
    rulingProvisions += rows.length;
    provisions += rows.length;
  }
}
const out = `${JSON.stringify(data, null, 2)}\n`;
writeFileSync(new URL("../lib/ai/operative-provision-data.json", import.meta.url), out);
console.log(`sections ${pack.sections.length} provision-rows ${provisions} keys ${Object.keys(data).length} rulings ${rulingSections} ruling-provisions ${rulingProvisions}`);
console.log("SO 4", JSON.stringify(data["so-4"]));
console.log("SO 41", JSON.stringify(data["so-41"]));
console.log("SO 213", JSON.stringify(data["so-213"]));
console.log("SO 50", JSON.stringify(data["so-50"]));
