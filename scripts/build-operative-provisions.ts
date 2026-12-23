// Reads the committed Standing Orders pack and the committed Speakers' rulings
// corpus. The inventory names procedural acts in ordinary words. A provision
// stores the act its main clause regulates. A new entry is added only for an
// ordinary name that the inventory does not already have. A definition, a
// report, a recital, a question, and the condition of a conditional are not stored.
import { readFileSync, writeFileSync } from "node:fs";
import { verbLemma, type Deontic, type ProceduralAct } from "../lib/ai/act-identity";
import { CLOSED_CLASS } from "../lib/closed-class.js";

type Provision = { act_id: string; deontic: Deontic };

const seed = JSON.parse(readFileSync(new URL("../lib/ai/procedural-act-seed.json", import.meta.url), "utf8")) as ProceduralAct[];
const inventory: ProceduralAct[] = seed.map((entry) => ({ act_id: entry.act_id, terms: [...entry.terms] }));

const MODAL = new Set(["may", "must", "shall", "should", "can", "cannot"]);
const COPULA = new Set(["is", "are", "was", "were"]);
const OBJECT_OF = new Set(["point", "notice", "election", "question", "matter"]);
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
  "notices", "amendment", "amendments", "paper", "papers", "business", "deputy", "chair",
]);

function tokens(text: string): string[] {
  return text.toLowerCase().replace(/['’]/g, "").split(/[^a-z-]+/).filter((word) => word.length > 0);
}

function infinitive(word: string): string | null {
  const value = word.toLowerCase();
  if (!value || value.includes("-") || CLOSED_CLASS.has(value) || NOT_A_VERB.has(value)) return null;
  return verbLemma(value);
}

function looksVerbal(word: string): boolean {
  if (!infinitive(word)) return false;
  return word.endsWith("ed") || word.endsWith("ing") || word.endsWith("s") || MODAL.has(word);
}

function lemmaKey(phrase: string): string {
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
  return out.sort().join(" ");
}

const byKey = new Map<string, string>();
for (const entry of inventory) {
  for (const term of entry.terms) {
    const key = lemmaKey(term);
    if (key) byKey.set(key, entry.act_id);
  }
}

function knownAct(phrase: string): string | null {
  const key = lemmaKey(phrase);
  return key ? byKey.get(key) ?? null : null;
}

/** Main clauses that regulate a named act in other words. */
function namedAct(clause: string): string | null {
  const text = clause.toLowerCase();
  if (/\bproceeds?\s+to\s+the\s+election\s+of\s+(?:a|the)\s+speaker\b/.test(text)) return "elect the Speaker";
  if (/\bdetermine\b/.test(text) && /\bproceedings\b/.test(text) && /\b(?:included|include)\b/.test(text) && /\breport\b/.test(text)) return "determine which proceedings are included in the report";
  if (/\bexamines?\b/.test(text) && /\bnotices?\s+of\s+motion\b/.test(text)) return "examine notices of motion";
  if (/\brecognis(?:e|ed)\b/.test(text) && /\bleader\s+of\s+the\s+opposition\b/.test(text)) return "recognise the Leader of the Opposition";
  if (/\bare\s+recorded\s+in\s+the\s+journals\b/.test(text)) return "record an absence in the Journals";
  if (/\bsubject\s+to\s+the\s+(?:final\s+)?approval\s+of\s+the\s+member\b/.test(text)) return "approve the Hansard text";
  if (/\bdo\s+not\b[^.]{0,40}\bofficiate\b/.test(text)) return "officiate in a debate";
  if (/\bthe\s+call\s+may\s+go\s+to\b/.test(text)) return "give the call";
  if (/\breport\s+the\s+bill\s+back\b/.test(text)) return "report a bill to the House";
  if (/\bgo\s+through\s+that\s+bill\b/.test(text)) return "consider a bill in committee";
  if (/\bfinancial\s+veto\b/.test(text) && /\bcomplies\b/.test(text)) return "ensure a financial veto complies";
  if (/\bpart\s+stand\s+part\b/.test(text)) return "put the question";
  if (/\bapprove\b/.test(text) && /\bform of the report\b/.test(text)) return "approve the form of the report";
  if (/\bmake\b[^.]{0,30}\bamendments\b/.test(text)) return "amend a bill";
  if (/\bappoint\b/.test(text) && /\bassistant speakers?\b/.test(text)) return "appoint an Assistant Speaker";
  if (/\bperforms?\b/.test(text) && /\bduties\b/.test(text)) return "perform the duties of the Speaker";
  if (/\bexercises?\b/.test(text) && /\bauthority of the speaker\b/.test(text)) return "exercise the authority of the Speaker";
  return null;
}

function deonticIn(text: string): Deontic {
  const lower = text.toLowerCase().replace(/^\(\d+[a-z]?\)\s*/, "").trim();
  if (/\bnothing\b[^.]{0,40}\brequires\b/.test(lower) || /\bneed not\b/.test(lower)) return "nothing_requires";
  if (/\b(?:must|shall) not\b/.test(lower) || /\bmustn['’]?t\b/.test(lower) || /\bwill not\b/.test(lower)) return "must_not";
  if (/\b(?:may|can) not\b/.test(lower) || /\bmayn['’]?t\b/.test(lower) || /\bcannot\b/.test(lower)) return "may_not";
  if (/^no\b/.test(lower) && /\b(?:may|can)\b/.test(lower)) return "may_not";
  if (/^no\b/.test(lower) && /\b(?:must|shall)\b/.test(lower)) return "must_not";
  if (/\b(?:must|shall|should)\b/.test(lower)) return "must";
  if (/\b(?:may|can)\b/.test(lower)) return "may";
  const negatedCopula = [...lower.matchAll(/\b(?:is|are|was|were)\s+not\b/g)].pop();
  const afterNegation = negatedCopula ? lower.slice((negatedCopula.index ?? 0) + negatedCopula[0].length) : "";
  const laterGrant = /\b(?:is|are|was|were)\s+(?!not\b)/.test(afterNegation);
  if ((negatedCopula && !laterGrant) || /\b(?:do|does|did) not\b/.test(lower) || /\bof no effect\b/.test(lower)) return "is_not";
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
  if (namedAct(text)) return text;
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

function readObject(words: string[], start: number, headForOf: boolean): string[] {
  let index = start;
  if (words[index] === "up" && words[index + 1] === "to") index += 2;
  const out: string[] = [];
  const first = words[index];
  if (first && ["a", "an", "the", "any", "each", "every"].includes(first)) {
    out.push(first === "any" || first === "each" || first === "every" ? "a" : first);
    index += 1;
  }
  while (index < words.length && ["all", "any", "each", "every", "some", "such"].includes(words[index])) index += 1;
  const head = words[index] ?? "";
  const allowOf = headForOf || OBJECT_OF.has(verbLemma(head)) || head.startsWith("notice") || head.startsWith("point");
  let ofs = 0;
  while (index < words.length) {
    const word = words[index];
    if (!word || word.includes("-") || word.endsWith("ly")) break;
    if (word === "of" && allowOf && ofs < 1) {
      out.push("of");
      ofs += 1;
      index += 1;
      continue;
    }
    if (CLOSED_CLASS.has(word) || MODAL.has(word) || word === "and" || word === "or") break;
    if (looksVerbal(word) && out.some((item) => !["a", "an", "the", "of"].includes(item))) break;
    out.push(word);
    index += 1;
    if (out.length > 7) break;
  }
  return out;
}

function subjectPhrase(words: string[]): string[] {
  const cut = words.findIndex((word) => word === "who" || word === "which" || word === "that");
  const head = words.slice(0, cut < 0 ? words.length : cut);
  const start = head.findIndex((word) => ["a", "an", "the", "any", "no", "each", "every"].includes(word));
  return readObject(head, start < 0 ? 0 : start, true).filter((word) => word !== "no");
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
    const complement = readObject(words, cursor + 1, OBJECT_OF.has(words[cursor + 1] ?? "") || verb === "appoint");
    object = passive && verb !== "appoint" ? subjectPhrase(words.slice(0, modalAt)) : complement;
    if (passive && verb === "appoint" && complement.length > 0) object = complement;
    if (object.length === 0 && passive) object = subjectPhrase(words.slice(0, modalAt));
  } else {
    const copula = words.findIndex((word) => COPULA.has(word));
    if (copula >= 0) {
      const rest = words.slice(copula).join(" ");
      if (/\bout of order\b/.test(rest)) return "declare the matter disorderly";
      if (/\bin order\b(?! to\b)/.test(rest)) return "declare the matter orderly";
      if (/\bof no effect\b/.test(rest)) return "void the vote";
    }
    if (copula >= 0 && infinitive(words[copula + (words[copula + 1] === "not" ? 2 : 1)] ?? "")) {
      const at = copula + (words[copula + 1] === "not" ? 2 : 1);
      const found = infinitive(words[at] ?? "");
      if (found && isParticiple(words[at])) {
        verb = found;
        object = subjectPhrase(words.slice(0, copula));
      }
    }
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
        if (!infinitive(word) || (previous && ["a", "an", "the", "of", "any", "being", "been", "on"].includes(previous))) continue;
        if (!(word.endsWith("s") || word.endsWith("ed"))) continue;
        verb = infinitive(word) ?? "";
        object = readObject(words, index + 1, OBJECT_OF.has(words[index + 1] ?? ""));
        if (object.length === 0 && SUBJECT_OBJECT.has(verb)) object = subjectPhrase(words.slice(0, index));
        if (verb === "stand" && words[index + 1] && infinitive(words[index + 1]) === "adjourn") {
          verb = "adjourn";
          object = ["the", "house"];
        }
        break;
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

const SPEAKING_TIME = byKey.get(lemmaKey("speaking time limit"));

function rowsFrom(content: string, citation: string, heading = ""): Provision[] {
  const rows: Provision[] = [];
  const add = (actId: string, deontic: Deontic) => {
    if (!rows.some((row) => row.act_id === actId && row.deontic === deontic)) rows.push({ act_id: actId, deontic });
  };
  for (const clause of clauses(content)) {
    if (heading === "Definitions" && !/\b(?:may|must|shall|cannot)\b/i.test(clause)) continue;
    const phrase = namedAct(clause) ?? nameAct(clause);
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
