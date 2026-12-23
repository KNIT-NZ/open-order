// Builds the stored act identity for each operative provision in the frozen
// standing-order pack. The selector reads the written file. It does not parse
// unit text and it does not apply a synonym list.
import { readFileSync, writeFileSync } from "node:fs";
import { CLOSED_CLASS, CONJUNCTIONS, OF, PREPOSITIONS } from "../lib/closed-class.js";
import { suffixStem } from "../lib/procedural-mechanisms.js";

type Deontic = "must" | "must_not" | "may" | "may_not" | "nothing_requires" | "is" | "is_not";
type Provision = { act_id: string; deontic: Deontic };

const STOP = new Set([...PREPOSITIONS, ...CONJUNCTIONS].filter((word) => word !== OF && word !== "or" && word !== "and"));
const BE = new Set(["be", "been", "being"]);
const SKIP = new Set(["also", "only", "then", "still", "thereupon"]);
const COPULA = new Set(["is", "are", "was", "were", "stands"]);

function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/[’]/g, "'").split(/[^a-z']+/).filter((word) => word.length > 0);
}

function content(word: string): boolean {
  return word.length >= 3 && !CLOSED_CLASS.has(word);
}

function objectHead(tokens: string[]): string | null {
  for (const word of tokens) {
    if (word === OF) continue;
    if (STOP.has(word) || word === "or" || word === "and") break;
    if (!content(word)) continue;
    const head = word.endsWith("s") && word.length > 4 && !word.endsWith("ss") ? word.slice(0, -1) : word;
    return head;
  }
  return null;
}

function actId(verb: string, object: string): string | null {
  const v = suffixStem(verb);
  if (!v || v.length < 3 || CLOSED_CLASS.has(v)) return null;
  if (!object || object.length < 3 || CLOSED_CLASS.has(object)) return null;
  return `act:${v}:${object}`;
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
    .replace(/\bmust not\b/g, "must not");
  const found: Provision[] = [];
  const push = (verb: string, objectTokens: string[], deontic: Deontic) => {
    const object = objectHead(objectTokens);
    const id = object ? actId(verb, object) : null;
    if (!id) return;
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
      const stop = tokens.findIndex((word) => word === "or" || word === "and" || STOP.has(word));
      push(verb, stop >= 0 ? tokens.slice(0, stop) : tokens, deontic);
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
        push(participle, [...wordsOf((before.split(/[,;:]/).pop() ?? "")), ...after.slice(index + 2)], deontic);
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
    if (participle && content(participle)) {
      push(participle, plain.slice(0, copula), negated ? "is_not" : "is");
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

const pack = JSON.parse(readFileSync(new URL("../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ section_key: string; citation_label: string; content: string }>;
};
const data: Record<string, Provision[]> = {};
const citationCount = new Map<string, number>();
for (const section of pack.sections) citationCount.set(section.citation_label, (citationCount.get(section.citation_label) ?? 0) + 1);
let provisions = 0;
for (const section of pack.sections) {
  const rows = provisionsOf(section.content);
  if (rows.length === 0) continue;
  data[section.section_key] = rows;
  if ((citationCount.get(section.citation_label) ?? 0) === 1) data[section.citation_label] = rows;
  provisions += rows.length;
}
const out = `${JSON.stringify(data, null, 2)}\n`;
writeFileSync(new URL("../lib/ai/operative-provision-data.json", import.meta.url), out);
console.log(`sections ${pack.sections.length} provision-rows ${provisions} keys ${Object.keys(data).length}`);
console.log("SO 50", JSON.stringify(data["so-50"]));
