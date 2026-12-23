// Reads the committed Standing Orders pack and the committed Speakers' rulings
// corpus, and writes the procedural-act inventory and the operative provisions.
// An act_id is assigned. It is not assembled from a verb or an object spelling.
// The term stored on an entry is the act that provision regulates: the verb and
// its object. It is not a slice of the clause. A report, a recital, a question,
// and the condition of a conditional are not stored. A present-tense provision is.
import { readFileSync, writeFileSync } from "node:fs";
import { CLOSED_CLASS } from "../lib/closed-class.js";
import { verbLemma, type Deontic, type ProceduralAct } from "../lib/ai/act-identity";

type Provision = { act_id: string; deontic: Deontic };
type Clause = { phrase: string; deontic: Deontic; act: string };

const REPORT_VERB = new Set(["report"]);
const RECITAL_VERB = new Set(["encourage", "expect", "hope", "welcome", "suggest", "think", "believe", "recall", "observe"]);
const COPULA = new Set(["is", "are", "was", "were"]);
const PERFECT = new Set(["has", "have", "had"]);
const DO = new Set(["do", "does", "did"]);
const MODAL = new Set(["may", "must", "shall", "should", "can", "could", "cannot", "will", "would", "might"]);
const GOVERNING_MODAL = new Set(["may", "must", "shall", "should", "can", "cannot", "will"]);
const RECITAL_MODAL = new Set(["would", "might"]);
const CLAUSE_BREAK = new Set(["and", "or", "but", "if", "when", "where", "while", "unless", "which", "who", "whom", "although", "because"]);
const PARTICLE = new Set(["for", "of", "on", "to"]);
const IRREGULAR = new Set([
  "put", "set", "cut", "let", "shut", "cast", "read", "run", "sit", "lead", "leave", "make", "hold",
  "take", "give", "see", "know", "show", "go", "lay", "bind", "find", "keep", "mean", "send", "spend",
  "build", "deal", "feel", "hear", "lose", "sell", "tell", "pay", "say", "meet", "feed", "fall", "rise",
  "write", "speak", "break", "choose", "begin", "ring", "sing", "draw", "grow", "throw", "wear", "bear",
  "tear", "swear", "freeze", "steal", "wake", "hide", "bite", "forget", "get", "stand", "become", "come",
  "win", "seek", "teach", "think", "bring", "catch", "buy", "fight", "beat", "bid", "cost", "hit", "hurt",
]);
const IRREGULAR_FORM: Record<string, string> = {
  led: "lead", left: "leave", made: "make", held: "hold", taken: "take", gave: "give", given: "give",
  done: "do", seen: "see", known: "know", shown: "show", gone: "go", sat: "sit", laid: "lay", bound: "bind",
  found: "find", kept: "keep", meant: "mean", sent: "send", spent: "spend", built: "build", dealt: "deal",
  felt: "feel", heard: "hear", lost: "lose", sold: "sell", told: "tell", paid: "pay", said: "say", met: "meet",
  fed: "feed", fell: "fall", fallen: "fall", rose: "rise", risen: "rise", wrote: "write", written: "write",
  spoke: "speak", spoken: "speak", broke: "break", broken: "break", chose: "choose", chosen: "choose",
  began: "begin", begun: "begin", rang: "ring", rung: "ring", sang: "sing", sung: "sing", drew: "draw",
  drawn: "draw", grew: "grow", grown: "grow", knew: "know", threw: "throw", thrown: "throw", wore: "wear",
  worn: "wear", bore: "bear", borne: "bear", tore: "tear", torn: "tear", swore: "swear", sworn: "swear",
  froze: "freeze", frozen: "freeze", stole: "steal", stolen: "steal", woke: "wake", woken: "wake",
  hid: "hide", hidden: "hide", bit: "bite", bitten: "bite", forgot: "forget", forgotten: "forget",
  got: "get", gotten: "get", stood: "stand", understood: "understand", became: "become", came: "come",
  ran: "run", won: "win", sought: "seek", taught: "teach", thought: "think", brought: "bring", caught: "catch",
  bought: "buy", fought: "fight", beaten: "beat", withdrawn: "withdraw",
};

function words(text: string): string[] {
  return text.toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/).filter((word) => word.length > 0);
}

function actLemma(word: string): string {
  return IRREGULAR_FORM[word] ?? verbLemma(word);
}

/** Object words stay as written. Verb endings are not stripped off a noun. */
function noun(word: string): string {
  return word.toLowerCase();
}

function looksParticiple(word: string | undefined): boolean {
  if (!word) return false;
  if (IRREGULAR_FORM[word] || IRREGULAR.has(word)) return true;
  return word.endsWith("ed") || (word.endsWith("en") && word.length > 4);
}

function contentLemmas(tokens: string[]): string[] {
  const out: string[] = [];
  for (let index = 0; index < tokens.length && out.length < 3; index += 1) {
    const word = tokens[index];
    if (CLAUSE_BREAK.has(word)) break;
    if (CLOSED_CLASS.has(word) || MODAL.has(word) || word.length < 3 || word.endsWith("ly")) {
      if (out.length > 0 && (CLOSED_CLASS.has(word) || CLAUSE_BREAK.has(word))) break;
      continue;
    }
    out.push(noun(word));
  }
  return out.filter((word) => word.length >= 3 && !CLOSED_CLASS.has(word) && !MODAL.has(word));
}

const SCENE = new Set(["on", "at", "in", "during", "following", "upon", "after", "before", "with", "by"]);

/** Drop a leading scene-setting phrase ("on the election of a Speaker") so the subject remains. */
function dropScene(tokens: string[]): string[] {
  if (!SCENE.has(tokens[0] ?? "")) return tokens;
  let index = 1;
  while (index < tokens.length && (CLOSED_CLASS.has(tokens[index]) || tokens[index].length < 3)) index += 1;
  while (index < tokens.length && !CLOSED_CLASS.has(tokens[index]) && tokens[index].length >= 3) index += 1;
  if (tokens[index] === "of") {
    index += 1;
    while (index < tokens.length && (CLOSED_CLASS.has(tokens[index]) || tokens[index].length < 3)) index += 1;
    while (index < tokens.length && !CLOSED_CLASS.has(tokens[index]) && tokens[index].length >= 3) index += 1;
  }
  return index < tokens.length ? tokens.slice(index) : tokens;
}

/** The noun the act is about, after a leading scene phrase. */
function firstNoun(tokens: string[]): string[] {
  const source = [...dropScene(tokens)];
  while (source.length > 0 && (COPULA.has(source[0]) || PERFECT.has(source[0]) || source[0] === "not" || looksParticiple(source[0]))) {
    source.shift();
  }
  const group: string[] = [];
  for (const word of source) {
    if (looksParticiple(word)) break;
    if (CLOSED_CLASS.has(word) || MODAL.has(word) || word.length < 3 || word.endsWith("ly")) {
      if (group.length > 0) break;
      continue;
    }
    group.push(noun(word));
    if (group.length === 2) break;
  }
  return group;
}

type Predicate = { verb: string; object: string[]; modal: string | null; passive: boolean };

function relativeMask(tokens: string[]): boolean[] {
  const mask = tokens.map(() => false);
  for (let index = 0; index < tokens.length; index += 1) {
    const word = tokens[index];
    const relative = word === "which" || word === "who" || word === "whom"
      || (word === "that" && index > 0 && !CLOSED_CLASS.has(tokens[index - 1] ?? ""));
    if (!relative) continue;
    for (let cursor = index + 1; cursor < tokens.length; cursor += 1) {
      mask[cursor] = true;
      const token = tokens[cursor];
      if (COPULA.has(token) || PERFECT.has(token) || DO.has(token) || MODAL.has(token) || looksParticiple(token)) break;
    }
  }
  return mask;
}

function predicateIn(tokens: string[]): Predicate | null {
  const insideRelative = relativeMask(tokens);
  for (let index = 0; index < tokens.length; index += 1) {
    if (insideRelative[index]) continue;
    const word = tokens[index];
    if (!MODAL.has(word)) continue;
    let cursor = index + 1;
    while (cursor < tokens.length) {
      const token = tokens[cursor];
      if (token === "be" || token === "been") break;
      if (token === "not" || token === "never" || token === "to" || token.endsWith("ly") || CLOSED_CLASS.has(token)) {
        cursor += 1;
        continue;
      }
      break;
    }
    const held = tokens[cursor];
    if (held === "be" || held === "been") {
      let next = cursor + 1;
      while (next < tokens.length && (tokens[next] === "not" || tokens[next].endsWith("ly"))) next += 1;
      if (looksParticiple(tokens[next])) {
        const object = firstNoun(tokens.slice(0, index));
        if (object.length === 0) continue;
        return { verb: actLemma(tokens[next] ?? ""), object, modal: word, passive: true };
      }
      const object = complement(tokens.slice(next));
      if (object.length === 0) continue;
      return { verb: "be", object, modal: word, passive: false };
    }
    const verb = held;
    if (!verb || CLOSED_CLASS.has(verb) || MODAL.has(verb)) continue;
    const after = objectLemmas(tokens.slice(cursor + 1));
    const object = after.length > 0 ? after : firstNoun(tokens.slice(0, index));
    if (object.length === 0) continue;
    return { verb: actLemma(verb), object, modal: word, passive: false };
  }
  for (let index = 0; index < tokens.length; index += 1) {
    if (insideRelative[index]) continue;
    const word = tokens[index];
    if (!COPULA.has(word) && !PERFECT.has(word)) continue;
    let cursor = index + 1;
    if (tokens[cursor] === "not") cursor += 1;
    if (tokens[cursor] === "been" || tokens[cursor] === "being") cursor += 1;
    if (looksParticiple(tokens[cursor])) {
      const verb = actLemma(tokens[cursor] ?? "");
      return { verb, object: firstNoun(tokens.slice(0, index)), modal: null, passive: true };
    }
    if (COPULA.has(word)) {
      const object = objectLemmas(tokens.slice(cursor));
      if (object.length === 0) continue;
      return { verb: "be", object, modal: null, passive: false };
    }
  }
  for (let index = 0; index < tokens.length - 1; index += 1) {
    if (insideRelative[index]) continue;
    if (!DO.has(tokens[index]) || tokens[index + 1] !== "not") continue;
    let verbAt = index + 2;
    if (tokens[verbAt] === "have" && tokens[verbAt + 1] === "to") {
      verbAt += 2;
      if (tokens[verbAt] === "be" || tokens[verbAt] === "been") verbAt += 1;
    }
    const verb = tokens[verbAt];
    if (!verb) continue;
    const object = firstNoun(tokens.slice(0, index));
    const after = object.length > 0 ? object : objectLemmas(tokens.slice(verbAt + 1));
    if (after.length === 0) continue;
    return { verb: actLemma(verb), object: after, modal: null, passive: looksParticiple(verb) };
  }
  for (let index = 0; index < tokens.length; index += 1) {
    if (insideRelative[index]) continue;
    const word = tokens[index];
    if (CLOSED_CLASS.has(word) || MODAL.has(word) || COPULA.has(word)) continue;
    const previous = tokens[index - 1];
    const finite = word.endsWith("s") && !word.endsWith("ss") && word.length > 3 && actLemma(word) !== word;
    if (!finite) continue;
    if (previous && (CLOSED_CLASS.has(previous) && !new Set(["not", "then", "also", "again"]).has(previous))) continue;
    const object = objectLemmas(tokens.slice(index + 1));
    return { verb: actLemma(word), object: object.length > 0 ? object : firstNoun(tokens.slice(0, index)), modal: null, passive: false };
  }
  for (let index = 0; index < tokens.length; index += 1) {
    if (!looksParticiple(tokens[index])) continue;
    const object = firstNoun(tokens.slice(0, index));
    if (object.length === 0) continue;
    return { verb: actLemma(tokens[index]), object, modal: null, passive: true };
  }
  return null;
}

const NO_OBJECT = new Set([
  "until", "without", "from", "into", "within", "during", "after", "before", "by", "with", "in", "at",
  "upon", "under", "over", "through", "about", "between", "against", "via", "per", "despite",
]);

function complement(tokens: string[]): string[] {
  const direct = objectLemmas(tokens);
  if (direct.length > 0) return direct;
  let index = 0;
  while (tokens[index] && (CLOSED_CLASS.has(tokens[index]) || tokens[index].endsWith("ly"))) index += 1;
  return contentLemmas(tokens.slice(index));
}

function objectLemmas(tokens: string[]): string[] {
  let start = 0;
  while (tokens[start]?.endsWith("ly")) start += 1;
  const head = tokens[start];
  if (!head) return [];
  if (NO_OBJECT.has(head)) return [];
  if (PARTICLE.has(head)) start += 1;
  return contentLemmas(tokens.slice(start));
}

function deonticIn(text: string): Deontic {
  const lower = text.toLowerCase();
  if (/\bnothing\b[^.]{0,40}\brequires\b/.test(lower) || /\bneed not\b/.test(lower)) return "nothing_requires";
  if (/\b(?:must|shall) not\b/.test(lower) || /\bmustn['’]?t\b/.test(lower)) return "must_not";
  if (/\b(?:may|can) not\b/.test(lower) || /\bmayn['’]?t\b/.test(lower) || /\bcannot\b/.test(lower) || /\bno\b[^.]{0,48}\b(?:may|can|shall|must)\b/.test(lower)) return "may_not";
  if (/\bwill not\b/.test(lower)) return "must_not";
  if (/\b(?:must|shall|should)\b/.test(lower)) return "must";
  if (/\b(?:may|can|could)\b/.test(lower)) return "may";
  if (/\b(?:is|are|was|were|do|does|did) not\b/.test(lower) || /\bof no effect\b/.test(lower) || /\bthere is no\b/.test(lower) || /\bno\b[^.]{0,24}\b(?:is|are)\b/.test(lower)) return "is_not";
  return "is";
}

function hasFinite(text: string): boolean {
  return predicateIn(words(text)) !== null;
}

/** The condition is left out. A leading "On" is removed only when the comma is its boundary. */
function mainClause(sentence: string): string {
  let text = sentence.replace(/^\(\d+[a-z]?\)\s*/, "").replace(/\(\s*[a-z]\s*\)\s*/gi, " ").replace(/\bas the case may be\b/gi, "").trim();
  for (let pass = 0; pass < 3; pass += 1) {
    const conditional = /^(?:if|when|unless|where|while|whenever|after|before|once|subject to)\b/i.test(text);
    const scene = /^(?:on|at|in|during|following|upon)\b/i.test(text);
    if (!conditional && !scene) break;
    const comma = text.indexOf(",");
    if (comma < 0) break;
    const before = text.slice(0, comma);
    const after = text.slice(comma + 1).trim();
    // A scene phrase is not a condition when its own clause already carries the modal (SO 21).
    if (scene && /\b(?:may|must|shall|should|can|cannot)\b/i.test(before)) break;
    if (!hasFinite(after) && !/\b(?:is|are|was|were|may|must|shall|can|cannot)\b/i.test(after)) break;
    text = after;
  }
  return text;
}

function isQuestion(sentence: string): boolean {
  return /\?\s*$/.test(sentence) || /^(?:may|can|shall|must|should|is|are|does|do|did|has|have|will|would|could)\b/i.test(sentence);
}

function actName(predicate: Predicate): string | null {
  const object = predicate.object.filter((word) => word !== predicate.verb).slice(0, 3);
  if (!predicate.verb || (predicate.verb !== "be" && predicate.verb.length < 3) || object.length === 0) return null;
  if (CLOSED_CLASS.has(predicate.verb) && predicate.verb !== "be") return null;
  if (MODAL.has(predicate.verb)) return null;
  return [predicate.verb, ...object].join(" ");
}

function operative(sentence: string): Clause | null {
  const trimmed = sentence.trim();
  if (!trimmed || isQuestion(trimmed)) return null;
  const main = mainClause(trimmed);
  if (!main) return null;
  const predicate = predicateIn(words(main));
  if (!predicate) return null;
  if (REPORT_VERB.has(predicate.verb) && (predicate.modal === null || !GOVERNING_MODAL.has(predicate.modal))) return null;
  if (predicate.modal && RECITAL_MODAL.has(predicate.modal)) return null;
  if (RECITAL_VERB.has(predicate.verb) && predicate.modal === null) return null;
  const act = actName(predicate);
  if (!act) return null;
  return { phrase: main, deontic: deonticIn(main), act };
}

function pieces(content: string): string[] {
  const rough = content.split(/[.;\n]+|:\s+(?=\()|(?:—|–)\s+/);
  const out: string[] = [];
  for (const part of rough) {
    const bits = part.split(/\s*,\s*or\s+/i);
    const verbalAnd = bits.flatMap((bit) => bit.split(/\s+(?<=\S(?:ed|en|ing))\s+and\s+(?=(?:the|a|an)\s+)/i));
    out.push(...(verbalAnd.length > 1 ? verbalAnd : bits.length > 1 ? bits : [part]));
  }
  const carried: string[] = [];
  let modal = "";
  for (const part of out.map((item) => item.trim()).filter((item) => item.length > 0)) {
    if (/\b(?:may|must|shall|should|can|cannot)(?:\s+not)?$/i.test(part) && predicateIn(words(part)) === null) {
      modal = part;
      continue;
    }
    carried.push(modal ? `${modal} ${part.replace(/^\(\s*[a-z]\s*\)\s*/i, "")}` : part);
  }
  return carried;
}

function clausesIn(content: string): Clause[] {
  const out: Clause[] = [];
  for (const sentence of pieces(content)) {
    const clause = operative(sentence);
    if (clause) out.push(clause);
  }
  return out;
}

function limitClause(content: string): Clause | null {
  if (!/\b\d+\s+(?:minutes|hours)\b/i.test(content)) return null;
  const name = content.split(/\n/).map((line) => line.trim()).find((line) => line.length > 0 && !/^\d/.test(line)) ?? content;
  const object = contentLemmas(words(name));
  if (object.length === 0) return null;
  return { phrase: name, deontic: "is", act: ["debate", ...object].join(" ") };
}

const seed = JSON.parse(readFileSync(new URL("../lib/ai/procedural-act-seed.json", import.meta.url), "utf8")) as ProceduralAct[];
const inventory: ProceduralAct[] = seed.map((entry) => ({ act_id: entry.act_id, terms: [...entry.terms] }));
const byPhrase = new Map<string, string>();

function lemmasOf(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/)) {
    if (raw.length < 3 || CLOSED_CLASS.has(raw)) continue;
    const lemma = actLemma(raw);
    if (lemma.length >= 3 && !CLOSED_CLASS.has(lemma) && !MODAL.has(lemma)) out.push(lemma);
  }
  return out;
}

function matchAct(phrase: string, entries: readonly ProceduralAct[]): string | null {
  const wordsInPhrase = new Set(lemmasOf(phrase));
  if (wordsInPhrase.size === 0) return null;
  let best: { id: string; score: number } | null = null;
  for (const entry of entries) {
    for (const term of entry.terms) {
      const termWords = lemmasOf(term);
      if (termWords.length < 2 || !termWords.every((word) => wordsInPhrase.has(word))) continue;
      if (!best || termWords.length > best.score) best = { id: entry.act_id, score: termWords.length };
    }
  }
  return best?.id ?? null;
}

function assign(act: string): string {
  const known = matchAct(act, inventory);
  if (known) return known;
  const prior = byPhrase.get(act);
  if (prior) return prior;
  const act_id = `pa-${String(inventory.length + 1).padStart(4, "0")}`;
  inventory.push({ act_id, terms: [act] });
  byPhrase.set(act, act_id);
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
    const act_id = assign(clause.act);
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

const termBad = inventory.filter((entry) => entry.terms.some((term) => /\b(?:may|must|shall|should)\b/.test(term) || term.split(" ").length > 4));
console.log(`inventory ${inventory.length} provisions ${provisions} rulings ${rulingProvisions} badTerms ${termBad.length}`);
console.log("sample", inventory.slice(5, 12).map((entry) => entry.terms[0]).join(" | "));
for (const key of ["so-19", "so-21", "so-27", "so-93", "so-183", "so-4", "so-23", "so-49", "so-52", "so-178"]) {
  const rows = data[key] ?? [];
  const named = rows.map((row) => `${inventory.find((entry) => entry.act_id === row.act_id)?.terms[0] ?? row.act_id}:${row.deontic}`);
  console.log(key, named.join("; ") || "(none)");
}
console.log("row", JSON.stringify(data["Appendix A table 3 row 1"]));
