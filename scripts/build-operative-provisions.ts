// Reads the committed Standing Orders pack and the committed Speakers' rulings
// corpus. The inventory is a closed list of procedural acts, each named in
// ordinary words. A provision stores the inventory act its main clause regulates,
// including when the clause states that act in other words. A definition, a
// report, a recital, a question, and the condition of a conditional are not stored.
import { readFileSync, writeFileSync } from "node:fs";
import { verbLemma, type Deontic, type ProceduralAct } from "../lib/ai/act-identity";
import { CLOSED_CLASS } from "../lib/closed-class.js";

type Provision = { act_id: string; deontic: Deontic };

const seed = JSON.parse(readFileSync(new URL("../lib/ai/procedural-act-seed.json", import.meta.url), "utf8")) as ProceduralAct[];
const inventory: ProceduralAct[] = seed.map((entry) => ({ act_id: entry.act_id, terms: [...entry.terms] }));

const MODAL = new Set(["may", "must", "shall", "should", "can", "cannot"]);
const COPULA = new Set(["is", "are", "was", "were"]);
const OBJECT_OF = new Set(["point", "notice", "election", "question", "matter", "duty", "authority"]);
const SUBJECT_OBJECT = new Set(["adjourn", "sit", "rise", "meet", "resume"]);
const PARTICIPLE = new Set([
  "made", "held", "left", "given", "taken", "sat", "laid", "found", "kept", "lost", "told", "paid", "met",
  "led", "done", "seen", "known", "shown", "written", "spoken", "begun", "put", "set", "read", "cut", "let",
]);

function isParticiple(word: string): boolean {
  return Boolean(word) && (word.endsWith("ed") || word.endsWith("en") || PARTICIPLE.has(word));
}
const NOT_A_VERB = new Set([
  "order", "orders", "member", "members", "house", "speaker", "speakers", "committee", "committees",
  "bill", "bills", "motion", "motions", "question", "questions", "day", "days", "time", "notice",
  "notices", "amendment", "amendments", "paper", "papers", "business", "deputy", "chair", "term", "terms",
]);

function tokens(text: string): string[] {
  return text.toLowerCase().replace(/['’]/g, "").split(/[^a-z-]+/).filter((word) => word.length > 0);
}

function infinitive(word: string): string | null {
  const value = word.toLowerCase();
  if (!value || value.includes("-") || CLOSED_CLASS.has(value) || NOT_A_VERB.has(value)) return null;
  return verbLemma(value);
}

function phraseLemmas(phrase: string): string[] {
  const out: string[] = [];
  tokens(phrase).forEach((raw, index) => {
    if (index === 0 && raw === "be") {
      out.push("be");
      return;
    }
    if (raw.includes("-") || CLOSED_CLASS.has(raw) || raw.length < 3) return;
    const lemma = verbLemma(raw);
    if (lemma.length >= 3 && !CLOSED_CLASS.has(lemma)) out.push(lemma);
  });
  return out;
}

/** The inventory act named by a phrase, including when the clause uses other words for that act. */
function knownAct(phrase: string): string | null {
  const lemmas = phraseLemmas(phrase);
  if (lemmas.length < 2) return null;
  const verb = lemmas[0];
  const object = new Set(lemmas.slice(1));
  let best: { id: string; score: number } | null = null;
  for (const entry of inventory) {
    for (const term of entry.terms) {
      const termWords = phraseLemmas(term);
      if (termWords[0] !== verb || termWords.length < 2) continue;
      const rest = termWords.slice(1);
      if (!rest.every((word) => object.has(word))) continue;
      if (!best || rest.length > best.score) best = { id: entry.act_id, score: rest.length };
    }
  }
  return best?.id ?? null;
}

function deonticIn(text: string): Deontic {
  const lower = text.toLowerCase().replace(/^\(\d+[a-z]?\)\s*/, "").trim();
  if (/\bnothing\b[^.]{0,40}\brequires\b/.test(lower) || /\bneed not\b/.test(lower)) return "nothing_requires";
  if (/\b(?:must|shall) not\b/.test(lower) || /\bmustn['’]?t\b/.test(lower) || /\bwill not\b/.test(lower)) return "must_not";
  if (/\b(?:may|can) not\b/.test(lower) || /\bmayn['’]?t\b/.test(lower) || /\bcannot\b/.test(lower)) return "may_not";
  if (/\bno\b[^.]{0,200}\b(?:may|can)\b/.test(lower)) return "may_not";
  if (/^no\b/.test(lower) && /\b(?:must|shall)\b/.test(lower)) return "must_not";
  if (/\b(?:must|shall|should)\b/.test(lower)) return "must";
  if (/\b(?:may|can)\b/.test(lower)) return "may";
  const negatedCopula = [...lower.matchAll(/\b(?:is|are|was|were)\s+not\b/g)].pop();
  const afterNegation = negatedCopula ? lower.slice((negatedCopula.index ?? 0) + negatedCopula[0].length) : "";
  const laterGrant = /\b(?:is|are|was|were)\s+(?!not\b)/.test(afterNegation);
  if ((negatedCopula && !laterGrant) || /\b(?:do|does|did) not\b/.test(lower)) return "is_not";
  return "is";
}

function prepare(sentence: string): string {
  return sentence
    .replace(/[“"][^”"]*[”"]/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\bas the case may be\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mainClause(sentence: string): string {
  const text = prepare(sentence).replace(/^\(\d+[a-z]?\)\s*/i, "").replace(/^at the conclusion of\b[^,]*,\s*/i, "").trim();
  if (!/^(?:if|when|unless|where|while|whenever|although|after|before|once|subject to)\b/i.test(text)) return text.replace(/,\s*$/, "");
  const parts = text.split(",");
  for (let index = parts.length - 1; index > 0; index -= 1) {
    const after = parts.slice(index).join(",").trim().replace(/,\s*$/, "");
    if (after) return after;
  }
  return "";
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

function readObject(words: string[], start: number, _headForOf: boolean, allowTo = false): string[] {
  let index = start;
  if (words[index] === "up" && words[index + 1] === "to") index += 2;
  const out: string[] = [];
  if (words[index] === "no" || words[index] === "which") index += 1;
  const first = words[index];
  if (first && ["a", "an", "the", "any", "each", "every"].includes(first)) {
    out.push(first === "any" || first === "each" || first === "every" ? "a" : first);
    index += 1;
  }
  while (index < words.length && ["all", "any", "each", "every", "some", "such"].includes(words[index])) index += 1;
  const allowOf = true;
  let ofs = 0;
  let tos = 0;
  while (index < words.length) {
    const word = words[index];
    if (!word || word.includes("-") || word.endsWith("ly")) break;
    if (word === "of" && allowOf && ofs < 1) {
      out.push("of");
      ofs += 1;
      index += 1;
      continue;
    }
    if (word === "to" && allowTo && tos < 1) {
      out.push("to");
      tos += 1;
      index += 1;
      continue;
    }
    if (["a", "an", "the"].includes(word)) {
      out.push(word);
      index += 1;
      continue;
    }
    if (CLOSED_CLASS.has(word) || MODAL.has(word) || word === "and" || word === "or") break;
    if (isParticiple(word) && out.some((item) => !["a", "an", "the", "of", "to"].includes(item))) break;
    out.push(word);
    index += 1;
    if (out.length > 7) break;
  }
  return out;
}

const DETERMINER = new Set(["a", "an", "the", "any", "no", "each", "every"]);

/** The noun phrase immediately before the verb. A trailing "of ..." complement is not the subject. */
function subjectPhrase(words: string[]): string[] {
  const cut = words.findIndex((word) => word === "who" || word === "which" || word === "that");
  const head = words.slice(0, cut < 0 ? words.length : cut);
  let index = head.length - 1;
  while (index > 0 && !DETERMINER.has(head[index])) index -= 1;
  if (index > 0 && head[index - 1] === "of") {
    index -= 2;
    while (index > 0 && !DETERMINER.has(head[index])) index -= 1;
  }
  return readObject(head, Math.max(0, index), true).filter((word) => word !== "no");
}

function nameAct(clause: string): string | null {
  const words = tokens(clause);
  let verb = "";
  let object: string[] = [];
  const modalAt = words.findIndex((word) => MODAL.has(word));
  if (modalAt >= 0) {
    let cursor = modalAt + 1;
    while (words[cursor] === "not" || words[cursor] === "never" || words[cursor]?.endsWith("ly")) cursor += 1;
    const passive = words[cursor] === "be" || words[cursor] === "been";
    if (passive) cursor += 1;
    while (words[cursor]?.endsWith("ly")) cursor += 1;
    const found = infinitive(words[cursor] ?? "");
    if (!found) return null;
    verb = found;
    const allowTo = verb === "proceed" || verb === "refer" || verb === "commit";
    const beAt = words.indexOf("be", cursor);
    const office = verb === "appoint" && words[beAt - 1] === "to" ? readObject(words, beAt + 1, false) : [];
    const complement = readObject(words, cursor + 1, false, allowTo);
    object = office.length > 0 || (verb === "appoint" && complement.length > 0)
      ? (office.length > 0 ? office : complement)
      : (passive ? subjectPhrase(words.slice(0, modalAt)) : complement);
    if (object.length === 0 && passive) object = subjectPhrase(words.slice(0, modalAt));
  } else {
    const copula = words.findIndex((word, index) => {
      if (!COPULA.has(word)) return false;
      const at = index + (words[index + 1] === "not" ? 2 : 1);
      return Boolean(infinitive(words[at] ?? "") && isParticiple(words[at] ?? ""));
    });
    const denial = words.findIndex((word, index) => (word === "does" || word === "do" || word === "did") && words[index + 1] === "not");
    if (!verb && denial >= 0) {
      const found = infinitive(words[denial + 2] ?? "");
      if (found) {
        verb = found;
        object = readObject(words, denial + 3, OBJECT_OF.has(words[denial + 3] ?? ""));
      }
    }
    if (!verb) {
      for (let index = 0; index < words.length; index += 1) {
        const word = words[index];
        const previous = words[index - 1];
        if (!infinitive(word) || (previous && ["a", "an", "the", "of", "any", "being", "been", "be", "on", "is", "are", "was", "were"].includes(previous))) continue;
        if (isParticiple(word) || !(word.endsWith("s") || word.endsWith("ed"))) continue;
        verb = infinitive(word) ?? "";
        const allowTo = verb === "proceed" || verb === "refer" || verb === "commit";
        const beAt = words.indexOf("be", index);
        const office = verb === "appoint" && words[beAt - 1] === "to" ? readObject(words, beAt + 1, false) : [];
        object = office.length > 0 ? office : readObject(words, index + 1, false, allowTo);
        if (object.length === 0 && (SUBJECT_OBJECT.has(verb) || isParticiple(word))) object = subjectPhrase(words.slice(0, index));
        if (object.length === 0) {
          verb = "";
          continue;
        }
        if (verb === "stand" && words[index + 1] && infinitive(words[index + 1]) === "adjourn") {
          verb = "adjourn";
          object = ["the", "house"];
        }
        break;
      }
    }
    if (!verb && copula >= 0 && infinitive(words[copula + (words[copula + 1] === "not" ? 2 : 1)] ?? "")) {
      const at = copula + (words[copula + 1] === "not" ? 2 : 1);
      const found = infinitive(words[at] ?? "");
      if (found && isParticiple(words[at])) {
        const toBe = words.indexOf("be", at);
        const inner = words[toBe - 1] === "to" ? infinitive(words[toBe + 1] ?? "") : null;
        if ((found === "entitle" || found === "require") && inner) {
          verb = inner;
          const asAt = words.indexOf("as", toBe);
          object = asAt > toBe ? readObject(words, asAt + 1, true) : subjectPhrase(words.slice(0, copula));
        } else {
          verb = found;
          object = subjectPhrase(words.slice(0, copula));
        }
      }
    }
  }
  if (!verb || object.length === 0) return null;
  if (object.some((word) => isParticiple(word) && infinitive(word) !== word)) return null;
  const phrase = [verb, ...object].join(" ").replace(/\s+/g, " ").trim();
  if (verb === "be" && !/\b(?:order|effect)\b/.test(phrase)) return null;
  return phrase;
}

function pieces(main: string): string[] {
  if (/\bbe\s+[a-z]+\s+or\s+[a-z]+/i.test(main)) return [main];
  return main.split(/\s+(?:and|or)\s+(?=[a-z]+\b)/i).reduce<string[]>((out, part) => {
    const bit = part.trim();
    if (!bit) return out;
    if (out.length === 0) return [bit];
    const stripped = bit.replace(/^\(\s*[a-z0-9]+\s*\)\s*/i, "");
    const next = stripped.split(" ")[0] ?? "";
    if (stripped.startsWith("the ") || (infinitive(next) && !["a", "an", "the", "other"].includes(next))) out.push(bit);
    else out[out.length - 1] = `${out[out.length - 1]} and ${bit}`;
    return out;
  }, []);
}

function clauses(content: string): string[] {
  const out: string[] = [];
  let carried = "";
  for (const rough of content.split(/[.;\n]+|(?:—|–)\s+/)) {
    if (!rough.trim() || isQuestion(rough)) continue;
    const main = mainClause(rough);
    if (!main) continue;
    if (/\b(?:may|must|shall|should|can|cannot)(?:\s+not)?$/i.test(main) && !nameAct(main)) {
      carried = main;
      continue;
    }
    const useCarry = carried.length > 0 && !/\b(?:may|must|shall|should|can|cannot)\b/i.test(main);
    if (!useCarry) carried = "";
    const prefixed = useCarry ? `${carried} ${main.replace(/^\(\s*[a-z]\s*\)\s*/i, "")}` : main;
    for (const part of pieces(prefixed)) {
      const shared = part.match(/^(.*\b(?:be|been)\s+)([a-z]+)\s+or\s+([a-z]+)\b(.*)$/i);
      const bits = shared ? [`${shared[1]}${shared[2]}${shared[4]}`, `${shared[1]}${shared[3]}${shared[4]}`] : [part];
      for (const bit of bits) {
        if (!bit || isDefinition(bit) || isReport(bit) || isRecital(bit)) continue;
        out.push(bit);
      }
    }
  }
  return out;
}

const SPEAKING_TIME = inventory.find((entry) => entry.terms.includes("limit speaking time"))?.act_id ?? "";

function rowsFrom(content: string, citation: string, heading = ""): Provision[] {
  const rows: Provision[] = [];
  const add = (actId: string, deontic: Deontic) => {
    if (!rows.some((row) => row.act_id === actId && row.deontic === deontic)) rows.push({ act_id: actId, deontic });
  };
  for (const clause of clauses(content)) {
    if (heading === "Definitions" && !/\b(?:may|must|shall|cannot)\b/i.test(clause)) continue;
    const phrase = nameAct(clause);
    if (!phrase) continue;
    const actId = knownAct(phrase);
    if (actId) add(actId, deonticIn(clause));
  }
  if (rows.length === 0 && SPEAKING_TIME && / table .* row /i.test(citation) && /\b\d+\s+(?:minutes|hours)\b/i.test(content)) {
    add(SPEAKING_TIME, "is");
  }
  return rows;
}

const pack = JSON.parse(readFileSync(new URL("../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ section_key: string; citation_label: string; heading?: string; content: string }>;
};
const rulings = JSON.parse(readFileSync(new URL("../tests/fixtures/sr-operative-corpus.json", import.meta.url), "utf8")) as Record<string, string>;
const data: Record<string, Provision[]> = {};
const citationCount = new Map<string, number>();
for (const section of pack.sections) citationCount.set(section.citation_label, (citationCount.get(section.citation_label) ?? 0) + 1);

let provisions = 0;
for (const section of pack.sections) {
  const rows = rowsFrom(section.content, section.citation_label, section.heading);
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
for (const key of ["so-4", "so-22", "so-23", "so-28", "so-29", "so-31", "so-49", "so-50", "so-52", "so-77", "so-89", "so-91", "so-126", "so-178", "so-183", "so-3", "so-6", "so-26"]) {
  console.log(key, show(key));
}
console.log("row", show("Appendix A table 3 row 1"));
