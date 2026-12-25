/**
 * Selector-on recovery from frozen structured readings.
 * The asking question is read with the vendored compromise build.
 * Stored decides, settings, actors, inventory terms and aliases are not reparsed.
 * The module is reached only from the selector-on path.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";

const require = createRequire(import.meta.url);
const slash = String.fromCharCode(47);
const parserPath = fileURLToPath(new URL(["..", "..", "vendor", "compromise-14.22.0", "compromise-three.mjs"].join(slash), import.meta.url));

type NlpTerm = { text?: string; normal?: string; root?: string; post?: string; tags?: Set<string> | string[]; switch?: string };
type NlpDoc = {
  docs: NlpTerm[][];
  tag: (tag: string) => NlpDoc;
  compute: (name: string) => void;
  verbs: () => { toInfinitive: () => { text: () => string } };
  nouns: () => { toSingular: () => { text: () => string } };
};
type NlpFn = (text: string) => NlpDoc;

export type Modifier = { lemma: string; kind: string; head?: string };
export type NounPhrase = { text: string; head: string; modifiers: Modifier[] };
export type Predicate = { lemma: string; voice: string; polarity: string; tense: string };
export type Circumstance = {
  relation: string;
  predicate: Predicate | null;
  noun_phrases: NounPhrase[];
  forum: string | null;
  voteKind: string | null;
  voteClosed: boolean;
  occurring: boolean;
};
export type Reading = {
  text: string;
  predicate: Predicate | null;
  subject: NounPhrase | null;
  objects: NounPhrase[];
  circumstances: Circumstance[];
  forum: string | null;
  point: { type: string; matter: string };
  modality: string;
  voteKind: string | null;
  voteClosed: boolean;
  occurring: boolean;
};

type Qualifying = {
  predicate?: Predicate | null;
  noun_phrases?: NounPhrase[];
  excluded?: boolean;
  condition?: string;
} | null;

type FrozenReading = {
  text?: string;
  predicate?: Predicate | null;
  subject?: NounPhrase | null;
  objects?: NounPhrase[];
  circumstances?: Circumstance[];
  forum?: string | null;
  point?: { type?: string; matter?: string; matter_text?: string | null };
  modality?: string;
  voteKind?: string | null;
  voteClosed?: boolean;
  role?: string;
  qualifying_condition?: Qualifying;
};

type FrozenActor = { reading?: FrozenReading; role?: string; qualifying_condition?: Qualifying };
type FrozenSetting = { reading?: FrozenReading; restricts?: boolean } | null;
type FrozenRow = {
  id: string;
  label: string;
  index: number;
  section_keys?: string[];
  act_id: string;
  deontic?: string;
  decides?: { reading?: FrozenReading } | null;
  setting?: FrozenSetting;
  actors?: FrozenActor[];
};

type AuthorityFile = {
  key_index: Record<string, string[]>;
  stored: FrozenRow[];
  inventory: { act_id: string; term: string; source: string; reading: FrozenReading }[];
};

export type OperativeLike = {
  act_id: string;
  deontic?: string;
  setting?: string | readonly string[];
  decides?: string | readonly string[];
  actor?: string | readonly string[];
  setting_restricts?: boolean;
};

type Pattern = { head: string; modifiers: string[]; forum: string | null; voteKind: string | null };

const OBLIGATION = new Set(["must", "shall", "should", "ought"]);
const PERMISSION = new Set(["may", "can", "could", "might"]);
const FUTURE = new Set(["will", "shall", "would"]);
const OBLIGATION_WRAP = new Set(["expect", "oblige", "require", "bind", "compel", "need", "duty", "incumbent"]);
const PERMISSION_WRAP = new Set(["able", "possible", "permit", "allow", "liberty"]);
const SIMULTANEOUS = new Set(["while", "whilst", "when", "whenever", "during", "in", "where", "as"]);
const SUBSEQUENT = new Set(["after", "once", "following"]);
const CONDITIONAL = new Set(["if", "unless", "except", "provided", "providing", "supposing", "assuming"]);
const SCENE = new Set(["while", "whilst", "when", "whenever", "during", "in", "where", "after", "once", "following", "before", "until", "if", "unless", "except", "provided", "whenever"]);
const LIGHT = new Set(["be", "happen", "do"]);
const INCHOATIVE = new Set(["begin", "start", "commence"]);
const COMPLETIVE = new Set(["end", "finish", "conclude", "stop", "cease", "complete", "close", "fail", "approach"]);
const COMPLETION_PARTICLE = new Set(["out", "down", "up"]);
const OCCURRENCE_ADJECTIVE = new Set(["underway", "ongoing"]);
const COORDINATOR = new Set(["and", "or"]);
const RELATIVE = new Set(["who", "whose", "which", "whereof", "that"]);
const DETERMINER = new Set(["a", "an", "the", "this", "that", "these", "those", "any", "no", "each", "every", "its", "their", "his", "her", "our"]);
const KIND_POSSESSIVE = "possessive";
const EXISTENTIAL_HEAD = "provision";

let nlpFn: NlpFn | null = null;
let authority: AuthorityFile | null = null;
const verbCache = new Map<string, string>();
const nounCache = new Map<string, string>();
const readingCache = new Map<string, Reading[]>();

function nlp(text: string): NlpDoc {
  if (!nlpFn) {
    const loaded = require(parserPath) as { default: NlpFn };
    nlpFn = loaded.default;
  }
  return nlpFn(text);
}

function loadAuthority(): AuthorityFile {
  if (authority) return authority;
  const url = new URL("structured-authority.json", import.meta.url);
  authority = JSON.parse(readFileSync(url, "utf8")) as AuthorityFile;
  return authority;
}

function tagList(tags: NlpTerm["tags"]): string[] {
  if (!tags) return [];
  if (Array.isArray(tags)) return tags;
  return [...tags];
}

function hasTag(tags: string[], name: string): boolean {
  return tags.includes(name);
}

function verbLemma(word: string): string {
  const cached = verbCache.get(word);
  if (cached) return cached;
  const doc = nlp(word);
  doc.compute("root");
  let lemma = doc.docs[0]?.[0]?.root || "";
  if (!lemma) {
    const tagged = nlp(word);
    tagged.tag("#Verb");
    lemma = tagged.verbs().toInfinitive().text().split(" ")[0] || word;
  }
  verbCache.set(word, lemma);
  return lemma;
}

function nounLemma(word: string): string {
  const cached = nounCache.get(word);
  if (cached) return cached;
  const doc = nlp(word);
  doc.compute("root");
  let lemma = doc.docs[0]?.[0]?.root || "";
  if (!lemma) {
    const singular = nlp(word).nouns().toSingular().text().split(" ")[0];
    lemma = singular || word;
  }
  nounCache.set(word, lemma);
  return lemma;
}

function adjectiveState(lemma: string): boolean {
  if (!lemma) return false;
  if (OCCURRENCE_ADJECTIVE.has(lemma)) return false;
  const doc = nlp(`is ${lemma}`);
  const term = doc.docs[0]?.[1];
  return term ? hasTag(tagList(term.tags), "Adjective") : false;
}

type Tok = { normal: string; lemma: string; tags: string[]; text: string; switch: string; comma: boolean };

function tokenize(text: string): Tok[] {
  const doc = nlp(text);
  doc.compute("root");
  const out: Tok[] = [];
  for (const sentence of doc.docs) {
    for (const term of sentence) {
      const tags = tagList(term.tags);
      const normal = term.normal || "";
      let lemma = term.root || normal;
      if (!term.root && (hasTag(tags, "Verb") || hasTag(tags, "PastTense") || hasTag(tags, "Gerund") || hasTag(tags, "Participle") || term.switch === "Adj|Past")) {
        lemma = verbLemma(normal);
      } else if (!term.root && (hasTag(tags, "Noun") || hasTag(tags, "ProperNoun") || hasTag(tags, "Plural"))) {
        lemma = nounLemma(normal);
      }
      out.push({ normal, lemma, tags, text: term.text || normal, switch: term.switch || "", comma: (term.post || "").includes(",") });
    }
  }
  return out;
}

function isVerbToken(tok: Tok): boolean {
  return hasTag(tok.tags, "Verb") || hasTag(tok.tags, "PastTense") || hasTag(tok.tags, "Gerund") || hasTag(tok.tags, "Modal") || hasTag(tok.tags, "Copula") || hasTag(tok.tags, "Participle");
}

function isNominal(tok: Tok): boolean {
  if (hasTag(tok.tags, "Modal") || hasTag(tok.tags, "Copula") || hasTag(tok.tags, "Preposition") || hasTag(tok.tags, "Conjunction") || hasTag(tok.tags, "Determiner")) return false;
  if (hasTag(tok.tags, "Verb") && !hasTag(tok.tags, "Noun") && !hasTag(tok.tags, "Gerund") && tok.switch !== "Noun|Verb") return false;
  return hasTag(tok.tags, "Noun") || hasTag(tok.tags, "ProperNoun") || hasTag(tok.tags, "Adjective") || hasTag(tok.tags, "Gerund") || hasTag(tok.tags, "Value") || hasTag(tok.tags, "Hyphenated") || tok.switch === "Noun|Verb";
}

function coordinator(tok: Tok): boolean {
  return COORDINATOR.has(tok.normal);
}

function subordinatorAt(tokens: Tok[], index: number): boolean {
  const tok = tokens[index];
  if (!tok) return false;
  if (coordinator(tok)) return false;
  if (hasTag(tok.tags, "Condition")) return true;
  if (tok.normal === "even" && tokens[index + 1]?.normal === "though") return true;
  if (SCENE.has(tok.normal) || SUBSEQUENT.has(tok.normal) || CONDITIONAL.has(tok.normal) || SIMULTANEOUS.has(tok.normal)) {
    if (hasTag(tok.tags, "QuestionWord") && !leadingQuestionIsScene(tokens, index)) return false;
    return hasTag(tok.tags, "Preposition") || hasTag(tok.tags, "Conjunction") || hasTag(tok.tags, "QuestionWord") || tok.normal === "once";
  }
  if (tok.normal === "once") return true;
  return false;
}

function leadingQuestionIsScene(tokens: Tok[], index: number): boolean {
  return tokens.slice(index + 1).some((tok, offset) => tok.comma && tokens.slice(index + offset + 2).some((item) => hasTag(item.tags, "QuestionWord")));
}

function matrixAt(tokens: Tok[], index: number): boolean {
  const tok = tokens[index];
  if (!tok) return false;
  if (hasTag(tok.tags, "Modal") || hasTag(tok.tags, "QuestionWord")) return true;
  if (tok.normal === "does" || tok.normal === "do" || tok.normal === "did") return true;
  if (hasTag(tok.tags, "Copula") && (tok.normal === "is" || tok.normal === "are" || tok.normal === "was" || tok.normal === "were")) return true;
  return false;
}

function splitCoordinated(tokens: Tok[]): Tok[][] {
  const parts: Tok[][] = [];
  let current: Tok[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const tok = tokens[index];
    if (coordinator(tok) && current.length > 0 && tokens.slice(index + 1).some((item) => matrixAt([item], 0) || item.normal === "there")) {
      parts.push(current);
      current = [];
      continue;
    }
    current.push(tok);
  }
  if (current.length) parts.push(current);
  return parts.length ? parts : [tokens];
}

function deverbal(word: string, predicates: Set<string>): string | null {
  if (!word) return null;
  const candidates: string[] = [];
  if (word.endsWith("tion")) {
    candidates.push(`${word.slice(0, -4)}e`);
    candidates.push(word.slice(0, -3));
  }
  if (word.endsWith("ment")) candidates.push(word.slice(0, -4));
  if (word.endsWith("al") && word.length > 5) candidates.push(`${word.slice(0, -2)}e`);
  if (word.endsWith("ing") && word.length > 4) candidates.push(word.slice(0, -3));
  for (const candidate of candidates) if (predicates.has(candidate)) return candidate;
  return null;
}

function near(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (left === right) return true;
  if (`${left}ing` === right || `${right}ing` === left) return true;
  if (left.length < 5 || right.length < 5) return false;
  const diff = left.length > right.length ? left.length - right.length : right.length - left.length;
  return diff <= 1 && left.slice(0, 5) === right.slice(0, 5);
}

function pushModifier(modifiers: Modifier[], kind: string, lemma: string): void {
  if (!lemma || DETERMINER.has(lemma)) return;
  if (modifiers.some((item) => item.lemma === lemma)) return;
  modifiers.push({ lemma, kind });
}

function readNoun(tokens: Tok[], start: number): { phrase: NounPhrase; next: number } | null {
  let index = start;
  while (tokens[index] && (hasTag(tokens[index].tags, "Determiner") || DETERMINER.has(tokens[index].normal))) index += 1;
  const modifiers: Modifier[] = [];
  const words: string[] = [];
  const begin = index;
  while (tokens[index] && isNominal(tokens[index]) && !matrixAt(tokens, index) && !RELATIVE.has(tokens[index].normal)) {
    const tok = tokens[index];
    words.push(tok.text);
    if (hasTag(tok.tags, "Adjective") || hasTag(tok.tags, "Value") || hasTag(tok.tags, "Hyphenated") || hasTag(tok.tags, "Gerund")) {
      pushModifier(modifiers, hasTag(tok.tags, "Value") ? "numeral" : "adjective", tok.lemma);
    } else if (tokens[index + 1] && isNominal(tokens[index + 1])) {
      pushModifier(modifiers, "nominal", tok.lemma);
    }
    index += 1;
    if (hasTag(tok.tags, "Possessive")) pushModifier(modifiers, KIND_POSSESSIVE, tok.lemma);
  }
  if (index === begin) return null;
  const headTok = tokens[index - 1];
  const head = headTok?.lemma || "";
  if (tokens[index] && (tokens[index].normal === "whereof" || tokens[index].normal === "whose" || tokens[index].normal === "which" || tokens[index].normal === "who")) {
    const phrase: NounPhrase = { text: words.join(" "), head, modifiers };
    return { phrase, next: index };
  }
  if (tokens[index]?.normal === "of" || tokens[index]?.normal === "for") {
    const relation = tokens[index].normal;
    const nested = readNoun(tokens, index + 1);
    if (nested) {
      pushModifier(modifiers, relation, nested.phrase.head);
      for (const modifier of nested.phrase.modifiers) pushModifier(modifiers, modifier.kind, modifier.lemma);
      words.push(relation, nested.phrase.text);
      index = nested.next;
    }
  }
  const phrase: NounPhrase = { text: words.join(" "), head, modifiers };
  return { phrase, next: index };
}

type Catalog = {
  predicates: Set<string>;
  terms: TermEntry[];
  containing: Map<string, string>;
  forumByHead: Map<string, Pattern[]>;
  voteByHead: Map<string, Pattern[]>;
  actorHeads: Set<string>;
  objectHeads: Set<string>;
  voteKindByAct: Map<string, string>;
  rowsByKey: Map<string, FrozenRow>;
  rowsById: Map<string, FrozenRow>;
  keyIndex: Record<string, string[]>;
  restricting: Map<string, FrozenSetting[]>;
  otherProceeding: Set<string>;
  resultHeads: Set<string>;
  genericVote: string | null;
  voteHead: string | null;
};

type TermEntry = {
  actId: string;
  source: string;
  predicate: string;
  voice: string;
  objects: NounPhrase[];
  circumstances: Circumstance[];
  forum: string | null;
  voteKind: string | null;
  specificity: number;
};

let catalogCache: Catalog | null = null;

function contentModifiers(phrase: NounPhrase | undefined): string[] {
  if (!phrase) return [];
  return phrase.modifiers.map((modifier) => modifier.lemma || modifier.head || "").filter((lemma) => lemma.length > 2);
}

function buildCatalog(): Catalog {
  if (catalogCache) return catalogCache;
  const file = loadAuthority();
  const inventory = inventoryData as { act_id: string; containing_act?: string; terms: string[] }[];
  const containing = new Map<string, string>();
  for (const entry of inventory) if (entry.containing_act) containing.set(entry.act_id, entry.containing_act);
  const predicates = new Set<string>();
  const forumByHead = new Map<string, Pattern[]>();
  const voteByHead = new Map<string, Pattern[]>();
  const actorHeads = new Set<string>();
  const objectHeads = new Set<string>();
  const voteKindByAct = new Map<string, string>();
  const otherProceeding = new Set<string>();
  const resultHeads = new Set<string>();
  const headCounts = new Map<string, number>();
  for (const item of file.inventory) {
    if (!item.reading.voteKind) continue;
    for (const object of item.reading.objects ?? []) {
      if (!object.head) continue;
      headCounts.set(object.head, (headCounts.get(object.head) ?? 0) + 1);
    }
  }
  let voteHead: string | null = null;
  let voteHeadCount = 0;
  for (const [head, count] of headCounts) {
    if (count > voteHeadCount) {
      voteHead = head;
      voteHeadCount = count;
    }
  }
  const addPattern = (map: Map<string, Pattern[]>, phrase: NounPhrase | undefined, forum: string | null, voteKind: string | null) => {
    if (!phrase?.head) return;
    const list = map.get(phrase.head) ?? [];
    list.push({ head: phrase.head, modifiers: contentModifiers(phrase), forum, voteKind });
    map.set(phrase.head, list);
    objectHeads.add(phrase.head);
  };
  const terms: TermEntry[] = file.inventory.map((item) => {
    const reading = item.reading;
    const predicate = reading.predicate?.lemma || "";
    if (predicate) predicates.add(predicate);
    if (reading.voteKind) voteKindByAct.set(item.act_id, reading.voteKind);
    for (const object of reading.objects ?? []) {
      addPattern(forumByHead, object, reading.forum ?? null, reading.voteKind ?? null);
      addPattern(voteByHead, object, reading.forum ?? null, reading.voteKind ?? null);
      const modifierHead = (modifier: { head?: string; lemma?: string }) => modifier.head || modifier.lemma || "";
      if (object.modifiers?.some((modifier) => modifierHead(modifier) === voteHead)) resultHeads.add(object.head);
    }
    for (const circumstance of reading.circumstances ?? []) {
      for (const phrase of circumstance.noun_phrases ?? []) {
        addPattern(forumByHead, phrase, circumstance.forum ?? reading.forum ?? null, circumstance.voteKind ?? reading.voteKind ?? null);
        addPattern(voteByHead, phrase, circumstance.forum ?? null, circumstance.voteKind ?? reading.voteKind ?? null);
      }
    }
    if (reading.subject?.head) addPattern(forumByHead, reading.subject, reading.forum ?? null, reading.voteKind ?? null);
    if (!reading.voteKind && predicate) otherProceeding.add(predicate);
    if (!reading.voteKind) for (const object of reading.objects ?? []) {
      if (!object.modifiers?.some((modifier) => (modifier.head || modifier.lemma) === voteHead)) otherProceeding.add(object.head);
    }
    const specificity = (reading.objects ?? []).reduce((sum, object) => sum + 1 + contentModifiers(object).length, 0) + (reading.circumstances ?? []).length;
    return {
      actId: item.act_id,
      source: item.source,
      predicate,
      voice: reading.predicate?.voice || "",
      objects: reading.objects ?? [],
      circumstances: (reading.circumstances ?? []) as Circumstance[],
      forum: reading.forum ?? null,
      voteKind: reading.voteKind ?? null,
      specificity,
    };
  });
  const rowsByKey = new Map<string, FrozenRow>();
  const rowsById = new Map<string, FrozenRow>();
  const restricting = new Map<string, FrozenSetting[]>();
  for (const row of file.stored) {
    rowsById.set(row.id, row);
    rowsByKey.set(rowKey(row.act_id, textOf(row.decides?.reading), textOf(row.setting?.reading)), row);
    const actor = row.actors?.[0]?.reading?.subject?.head;
    if (actor) actorHeads.add(actor);
    if (row.setting?.restricts) {
      const list = restricting.get(row.act_id) ?? [];
      list.push(row.setting);
      restricting.set(row.act_id, list);
    }
  }
  let genericVote: string | null = null;
  for (const term of terms) {
    if (term.voteKind && term.objects.length === 0 && term.circumstances.length === 0) genericVote = term.voteKind;
  }
  catalogCache = {
    predicates, terms, containing, forumByHead, voteByHead, actorHeads, objectHeads, voteKindByAct,
    rowsByKey, rowsById, keyIndex: file.key_index, restricting, otherProceeding, resultHeads,
    genericVote, voteHead,
  };
  return catalogCache;
}

function textOf(reading: FrozenReading | undefined): string {
  return reading?.text || "";
}

function rowKey(actId: string, decides: string, setting: string): string {
  return [actId, decides, setting].join("\n");
}

function joinText(value: string | readonly string[] | undefined): string {
  if (!value) return "";
  return typeof value === "string" ? value : value.join(" ");
}

function isKindOf(kind: string, broader: string, containing: Map<string, string>): boolean {
  const seen = new Set<string>();
  let current = containing.get(kind);
  while (current && !seen.has(current)) {
    if (current === broader) return true;
    seen.add(current);
    current = containing.get(current);
  }
  return false;
}

function subset(need: string[], have: string[]): boolean {
  return need.every((item) => have.some((got) => near(got, item)));
}

function bestPattern(patterns: Pattern[], phrase: NounPhrase): Pattern | null {
  const have = contentModifiers(phrase);
  const ranked = patterns.filter((pattern) => near(pattern.head, phrase.head) && subset(pattern.modifiers, have));
  ranked.sort((left, right) => right.modifiers.length - left.modifiers.length);
  return ranked[0] ?? null;
}

function forumOfPhrase(phrase: NounPhrase, catalog: Catalog): string | null {
  const pool = (catalog.forumByHead.get(phrase.head) ?? []).filter((pattern) => pattern.forum);
  if (!pool.length) return null;
  const whole = forumOfBare(catalog);
  const forums = new Set(pool.map((pattern) => pattern.forum));
  if (whole && forums.has(whole) && [...forums].some((forum) => forum !== whole)) {
    const allowed = pool.filter((pattern) => pattern.forum === whole).flatMap((pattern) => pattern.modifiers);
    const outside = contentModifiers(phrase).filter((lemma) => !allowed.some((item) => near(item, lemma)));
    if (!outside.length) {
      const bareForums = pool.filter((pattern) => pattern.modifiers.length === 0).map((pattern) => pattern.forum);
      const wholeCount = bareForums.filter((forum) => forum === whole).length;
      const otherCount = bareForums.filter((forum) => forum !== whole).length;
      if (wholeCount >= otherCount) return whole;
    }
    const specific = pool.filter((pattern) => pattern.forum !== whole && pattern.modifiers.length > 0 && subset(pattern.modifiers, contentModifiers(phrase)));
    specific.sort((left, right) => right.modifiers.length - left.modifiers.length);
    if (specific[0]?.forum) return specific[0].forum;
    if (outside.length) return pool.find((pattern) => pattern.forum !== whole)?.forum ?? whole;
  }
  const best = bestPattern(pool, phrase);
  return best?.forum ?? null;
}

function voteOfPhrase(phrase: NounPhrase, catalog: Catalog): string | null {
  const pool = [...catalog.voteByHead.values()].flat().filter((pattern) => near(pattern.head, phrase.head) && pattern.voteKind);
  const best = bestPattern(pool, phrase);
  return best?.voteKind ?? null;
}

function resultNoun(head: string, catalog: Catalog): boolean {
  if (!head) return false;
  if (catalog.resultHeads.has(head)) return true;
  if ([...catalog.voteKindByAct.values()].length && [...catalog.terms].some((term) => term.voteKind && near(term.predicate, head))) return true;
  if (catalog.otherProceeding.has(head)) return false;
  return !catalog.objectHeads.has(head);
}

function votePredicateState(tokens: Tok[]): { closed: boolean; occurring: boolean } {
  const modal = tokens.some((tok) => hasTag(tok.tags, "Modal") || FUTURE.has(tok.normal) || tok.normal === "about" || PERMISSION_WRAP.has(tok.lemma) || OBLIGATION_WRAP.has(tok.lemma));
  const particle = tokens.some((tok) => hasTag(tok.tags, "Particle") && COMPLETION_PARTICLE.has(tok.normal));
  const depletion = tokens.some((tok, index) => tok.normal === "of" && index > 0 && (hasTag(tokens[index - 1]?.tags ?? [], "Gerund") || hasTag(tokens[index - 1]?.tags ?? [], "Noun")));
  const adjective = tokens.find((tok) => hasTag(tok.tags, "Adjective") || adjectiveState(tok.lemma));
  const lexical = tokens.find((tok) => isVerbToken(tok) && !hasTag(tok.tags, "Modal") && !hasTag(tok.tags, "Auxiliary") && !hasTag(tok.tags, "Copula") && tok.lemma !== "be");
  const perfect = tokens.some((tok) => tok.normal === "has" || tok.normal === "have" || tok.normal === "had");
  const past = lexical ? hasTag(lexical.tags, "PastTense") && !hasTag(lexical.tags, "Gerund") : false;
  const progressive = lexical ? hasTag(lexical.tags, "Gerund") || hasTag(lexical.tags, "Participle") : false;
  const lemma = lexical?.lemma || adjective?.lemma || "";
  const phase = INCHOATIVE.has(lemma) || COMPLETIVE.has(lemma);
  const closedAdjective = Boolean(adjective && !OCCURRENCE_ADJECTIVE.has(adjective.lemma) && !hasTag(adjective.tags, "Gerund"));
  if (modal) return { closed: false, occurring: false };
  if (particle || (depletion && progressive)) return { closed: false, occurring: false };
  if (perfect && lexical && COMPLETIVE.has(lexical.lemma)) return { closed: true, occurring: false };
  if (perfect && lexical && (adjectiveState(lexical.lemma) || hasTag(lexical.tags, "Adjective"))) return { closed: true, occurring: false };
  if (perfect && lexical && INCHOATIVE.has(lexical.lemma)) return { closed: false, occurring: true };
  if (perfect && lexical) return { closed: false, occurring: true };
  if (past && !progressive) return { closed: true, occurring: false };
  if (closedAdjective && !lexical) return { closed: true, occurring: false };
  if (phase && !perfect) return { closed: COMPLETIVE.has(lemma) && past, occurring: false };
  const preposition = tokens.some((tok) => hasTag(tok.tags, "Preposition"));
  if (preposition && !lexical) return { closed: false, occurring: true };
  if (lexical && (progressive || hasTag(lexical.tags, "PresentTense") || hasTag(lexical.tags, "Infinitive"))) return { closed: false, occurring: true };
  if (OCCURRENCE_ADJECTIVE.has(adjective?.lemma || "")) return { closed: false, occurring: true };
  return { closed: false, occurring: false };
}

function attachForums(reading: Reading, catalog: Catalog): void {
  const phrases = [reading.subject, ...reading.objects, ...reading.circumstances.flatMap((item) => item.noun_phrases)].filter((item): item is NounPhrase => Boolean(item));
  for (const phrase of phrases) {
    const forum = forumOfPhrase(phrase, catalog);
    const voteKind = voteOfPhrase(phrase, catalog);
    if (voteKind && !reading.voteKind) reading.voteKind = voteKind;
  }
  for (const circumstance of reading.circumstances) {
    let place: string | null = null;
    for (const phrase of circumstance.noun_phrases) {
      const forum = forumOfPhrase(phrase, catalog);
      const voteKind = voteOfPhrase(phrase, catalog) || reading.voteKind;
      if (forum) place = forum;
      if (voteKind) circumstance.voteKind = circumstance.voteKind || voteKind;
    }
    if (place) circumstance.forum = place;
    if (circumstance.voteKind && circumstance.predicate) {
      const state = votePredicateState([]);
      void state;
    }
  }
  const forums = [reading.forum, ...reading.circumstances.map((item) => item.forum)].filter((item): item is string => Boolean(item));
  reading.forum = pickForum(forums, catalog);
  if (!reading.voteKind) {
    const found = reading.circumstances.find((item) => item.voteKind)?.voteKind || phrases.map((phrase) => voteOfPhrase(phrase, catalog)).find((item) => item) || null;
    reading.voteKind = found;
  }
}

function forumOfBare(catalog: Catalog): string | null {
  for (const [head, patterns] of catalog.forumByHead) {
    for (const pattern of patterns) {
      if (!pattern.forum) continue;
      const support = patterns.filter((item) => item.forum === pattern.forum).length;
      if (support < 4) continue;
      for (const modifier of pattern.modifiers) {
        if (modifier === head) continue;
        const owns = (catalog.forumByHead.get(modifier) ?? []).filter((item) => item.modifiers.length === 0 && item.forum);
        if (owns.some((item) => item.forum !== pattern.forum)) return pattern.forum;
      }
    }
  }
  return null;
}

function pickForum(forums: string[], catalog: Catalog): string | null {
  if (!forums.length) return null;
  const bare = forumOfBare(catalog);
  const modified = new Set<string>();
  for (const patterns of catalog.forumByHead.values()) {
    for (const pattern of patterns) {
      if (pattern.forum && pattern.forum !== bare && pattern.modifiers.length > 0) modified.add(pattern.forum);
    }
  }
  const other = forums.find((forum) => modified.has(forum));
  if (other) return other;
  if (bare && forums.includes(bare)) return bare;
  return forums.find((forum) => Boolean(forum)) ?? null;
}

function circumstanceFrom(relation: string, tokens: Tok[], catalog: Catalog): Circumstance {
  const phrases: NounPhrase[] = [];
  let index = 0;
  while (index < tokens.length) {
    if (hasTag(tokens[index].tags, "Preposition") && tokens[index].normal !== "of") {
      index += 1;
      continue;
    }
    const noun = readNoun(tokens, index);
    if (noun) {
      phrases.push(noun.phrase);
      index = noun.next;
      continue;
    }
    index += 1;
  }
  const predicate = lexicalPredicate(tokens);
  const state = votePredicateState(tokens);
  const voteKind = phrases.map((phrase) => voteOfPhrase(phrase, catalog)).find((item) => item) || null;
  const forum = phrases.map((phrase) => forumOfPhrase(phrase, catalog)).find((item) => item) || null;
  const relativeSubject = relativeHead(tokens, phrases);
  const voteItself = tokens.some((tok) => RELATIVE.has(tok.normal) && tok.normal !== "whose" && tok.normal !== "whereof");
  const aboutVote = voteItself || (relativeSubject ? resultNoun(relativeSubject, catalog) : false);
  return {
    relation,
    predicate,
    noun_phrases: phrases,
    forum,
    voteKind,
    voteClosed: aboutVote && state.closed,
    occurring: aboutVote && state.occurring && !state.closed,
  };
}

function relativeHead(tokens: Tok[], phrases: NounPhrase[]): string | null {
  const pronoun = tokens.findIndex((tok) => RELATIVE.has(tok.normal));
  if (pronoun < 0) return null;
  if (tokens[pronoun].normal === "whose" || tokens[pronoun].normal === "whereof") {
    return phrases.length ? phrases[phrases.length - 1]?.head || null : null;
  }
  return null;
}

const COPULA_FORM = new Set(["be", "been", "is", "are", "was", "were", "being"]);

function polarityOf(tokens: Tok[]): string {
  return tokens.some((tok) => hasTag(tok.tags, "Negative") || tok.normal === "not" || tok.normal === "no") ? "negative" : "positive";
}

function contentVerb(tok: Tok): boolean {
  if (hasTag(tok.tags, "Modal") || hasTag(tok.tags, "Copula") || COPULA_FORM.has(tok.normal)) return false;
  if (tok.normal === "does" || tok.normal === "do" || tok.normal === "did" || tok.normal === "have" || tok.normal === "has" || tok.normal === "had") return false;
  if (hasTag(tok.tags, "Noun") && !hasTag(tok.tags, "PastTense") && !hasTag(tok.tags, "Gerund") && !hasTag(tok.tags, "Participle")) return false;
  return hasTag(tok.tags, "Verb") || hasTag(tok.tags, "PastTense") || hasTag(tok.tags, "Gerund") || hasTag(tok.tags, "Participle");
}

function passiveAt(tokens: Tok[], index: number): number {
  if (!COPULA_FORM.has(tokens[index]?.normal || "")) return -1;
  const next = tokens[index + 1];
  if (next && (hasTag(next.tags, "PastTense") || hasTag(next.tags, "Participle") || next.switch === "Adj|Past")) return index + 1;
  return -1;
}

function predicateAt(tokens: Tok[], predicates: Set<string>): number {
  let relative = false;
  let passive = -1;
  let verb = -1;
  for (let index = 0; index < tokens.length; index += 1) {
    const tok = tokens[index];
    if (tok.normal === "whether" || tok.normal === "who" || tok.normal === "whose" || tok.normal === "which" || tok.normal === "whereof") {
      relative = true;
      continue;
    }
    const passiveIndex = passiveAt(tokens, index);
    if (passiveIndex >= 0) {
      if (passive < 0) passive = passiveIndex;
      relative = false;
      index = passiveIndex;
      continue;
    }
    if (relative) continue;
    if (verb < 0 && contentVerb(tok)) verb = index;
  }
  if (verb >= 0 && (passive < 0 || verb < passive)) return verb;
  if (passive >= 0) return passive;
  let seenNoun = false;
  for (let index = 0; index < tokens.length; index += 1) {
    const tok = tokens[index];
    if (tok.normal === "whether" || tok.normal === "who" || tok.normal === "which") break;
    if (hasTag(tok.tags, "Noun") && !predicates.has(tok.lemma)) seenNoun = true;
    if (!seenNoun || !predicates.has(tok.lemma) || !hasTag(tok.tags, "Noun") || hasTag(tok.tags, "Adjective")) continue;
    const later = tokens.slice(index + 1).some((item) => contentVerb(item) || COPULA_FORM.has(item.normal));
    if (!later) return index;
  }
  return -1;
}

function predicateFrom(tokens: Tok[], index: number): Predicate | null {
  if (index < 0 || !tokens[index]) return null;
  const tok = tokens[index];
  const polarity = polarityOf(tokens);
  const passive = index > 0 && COPULA_FORM.has(tokens[index - 1]?.normal || "");
  let tense = "present";
  if (hasTag(tok.tags, "PastTense")) tense = "past";
  if (hasTag(tok.tags, "Gerund")) tense = "gerund";
  if (hasTag(tok.tags, "Infinitive")) tense = "infinitive";
  return { lemma: tok.lemma, voice: passive ? "passive" : "active", polarity, tense };
}

function lexicalPredicate(tokens: Tok[]): Predicate | null {
  return predicateFrom(tokens, predicateAt(tokens, new Set()));
}

function modalityOf(tokens: Tok[]): string {
  let obligation = false;
  let permission = false;
  let negative = false;
  for (const tok of tokens) {
    if (hasTag(tok.tags, "Negative") || tok.normal === "not" || tok.normal === "no" || tok.normal === "cannot") negative = true;
    if (OBLIGATION.has(tok.normal) || OBLIGATION_WRAP.has(tok.lemma) || tok.lemma === "have" && tokens.some((item) => item.normal === "to")) obligation = true;
    if (PERMISSION.has(tok.normal) || PERMISSION_WRAP.has(tok.lemma)) permission = true;
  }
  if (obligation && negative) return "prohibition";
  if (obligation) return "obligation";
  if (permission && negative) return "prohibition";
  if (permission) return "permission";
  return "none";
}

function pointOf(tokens: Tok[], predicate: Predicate | null): { type: string; matter: string } {
  const first = tokens.find((tok) => hasTag(tok.tags, "QuestionWord"));
  const soon = tokens.some((tok) => tok.normal === "soon" || tok.normal === "long");
  if (first?.normal === "where") return { type: "where", matter: "general" };
  if (first?.normal === "when" || (first?.normal === "how" && soon)) return { type: "when", matter: "general" };
  if (first?.normal === "what" && (predicate?.lemma === "happen" || tokens.some((tok) => tok.lemma === "happen"))) return { type: "follows", matter: "general" };
  return { type: "whether", matter: "general" };
}

function parseSegment(tokens: Tok[], catalog: Catalog): Reading {
  let matrix = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    if (subordinatorAt(tokens, index)) {
      const comma = tokens.findIndex((tok, at) => at > index && tok.comma);
      if (comma > index) {
        index = comma;
        continue;
      }
    }
    if (matrixAt(tokens, index) && !subordinatorAt(tokens, index)) {
      matrix = index;
      break;
    }
  }
  const leading: { relation: string; tokens: Tok[] }[] = [];
  let cursor = 0;
  while (cursor < matrix) {
    if (subordinatorAt(tokens, cursor) || tokens[cursor].normal === "once") {
      const relation = tokens[cursor].normal === "even" ? "although" : tokens[cursor].normal;
      const end = tokens.findIndex((tok, at) => at > cursor && tok.comma);
      const sliceEnd = end < 0 ? matrix : Math.min(end + 1, matrix);
      leading.push({ relation, tokens: tokens.slice(cursor + (relation === "although" ? 2 : 1), sliceEnd) });
      cursor = sliceEnd + 1;
      continue;
    }
    cursor += 1;
  }
  const main = tokens.slice(matrix);
  const cut = main.findIndex((tok, index) => index > 0 && (subordinatorAt(main, index) || tok.normal === "even" || tok.normal === "from" || tok.normal === "before" || tok.normal === "without" || (tok.normal === "on" && main.slice(index + 1).some((item) => hasTag(item.tags, "WeekDay") || hasTag(item.tags, "Date")))));
  const mainTokens = cut > 0 ? main.slice(0, cut) : main;
  const trailingTokens = cut > 0 ? main.slice(cut) : [];
  const at = predicateAt(mainTokens, catalog.predicates);
  let predicate = predicateFrom(mainTokens, at);
  const subject = at >= 0 ? subjectBefore(mainTokens, at) : subjectPhrase(mainTokens);
  const nominalSource = subject?.head || "";
  const nominal = (!predicate || LIGHT.has(predicate.lemma)) ? deverbal(nominalSource, catalog.predicates) : null;
  const usedPredicate = nominal ? { lemma: nominal, voice: "nominal", polarity: predicate?.polarity || polarityOf(mainTokens), tense: predicate?.tense || "present" } : predicate;
  const objects = objectPhrases(mainTokens, usedPredicate?.lemma || "");
  if (nominal && subject) {
    for (const modifier of subject.modifiers) {
      if (modifier.kind === "of" || modifier.kind === "for") objects.push({ text: modifier.lemma, head: modifier.lemma, modifiers: [] });
    }
  }
  const circumstances = leading.map((item) => circumstanceFrom(item.relation, item.tokens, catalog));
  if (trailingTokens.length) {
    const relation = trailingTokens[0]?.normal === "even" ? "although" : trailingTokens[0]?.normal || "while";
    const body = trailingTokens[0]?.normal === "even" ? trailingTokens.slice(2) : trailingTokens.slice(1);
    circumstances.push(circumstanceFrom(relation, body, catalog));
  }
  const reading: Reading = {
    text: tokens.map((tok) => tok.text).join(" "),
    predicate: usedPredicate,
    subject,
    objects,
    circumstances,
    forum: null,
    point: pointOf(tokens, usedPredicate),
    modality: modalityOf(mainTokens),
    voteKind: null,
    voteClosed: false,
    occurring: false,
  };
  attachForums(reading, catalog);
  const voteCircumstance = reading.circumstances.find((item) => item.voteKind);
  reading.voteClosed = Boolean(voteCircumstance?.voteClosed);
  reading.occurring = Boolean(voteCircumstance?.occurring);
  return reading;
}

function subjectHead(tokens: Tok[]): string {
  return subjectPhrase(tokens)?.head || "";
}

function subjectBefore(tokens: Tok[], predicateAtIndex: number): NounPhrase | null {
  const region = tokens.slice(0, Math.max(predicateAtIndex, 0));
  let start = 0;
  while (region[start] && (hasTag(region[start].tags, "Modal") || hasTag(region[start].tags, "QuestionWord") || hasTag(region[start].tags, "Copula") || region[start].normal === "does" || region[start].normal === "do" || region[start].normal === "did")) start += 1;
  return readNoun(region, start)?.phrase ?? null;
}

function subjectPhrase(tokens: Tok[]): NounPhrase | null {
  const start = tokens.findIndex((tok) => !hasTag(tok.tags, "Modal") && !hasTag(tok.tags, "QuestionWord") && !hasTag(tok.tags, "Copula") && !COPULA_FORM.has(tok.normal) && tok.normal !== "does" && tok.normal !== "do" && tok.normal !== "did");
  if (start < 0) return null;
  const noun = readNoun(tokens, start);
  return noun?.phrase ?? null;
}

function objectPhrases(tokens: Tok[], predicateLemma: string): NounPhrase[] {
  const objects: NounPhrase[] = [];
  let seenVerb = false;
  for (let index = 0; index < tokens.length; index += 1) {
    const tok = tokens[index];
    if (!seenVerb && (tok.lemma === predicateLemma || (predicateLemma && near(tok.lemma, predicateLemma)))) {
      seenVerb = true;
      continue;
    }
    if (!seenVerb) continue;
    if (tok.normal === "who" || tok.normal === "whom" || tok.normal === "whether") {
      const rest = lexicalPredicate(tokens.slice(index + 1));
      if (rest) objects.push({ text: rest.lemma, head: rest.lemma, modifiers: [] });
    }
    const noun = readNoun(tokens, index);
    if (noun) {
      objects.push(noun.phrase);
      index = noun.next - 1;
    }
  }
  return objects;
}

function readQuestion(text: string): Reading[] {
  const cached = readingCache.get(text);
  if (cached) return cached;
  const catalog = buildCatalog();
  const tokens = tokenize(text);
  const segments = splitCoordinated(tokens);
  const readings = segments.map((segment) => parseSegment(segment, catalog)).filter((reading) => reading.predicate || reading.circumstances.length || reading.subject);
  readingCache.set(text, readings);
  return readings;
}

function phraseHeads(phrase: NounPhrase | undefined): string[] {
  if (!phrase?.head) return [];
  return [phrase.head, ...contentModifiers(phrase)];
}

function readingHeads(reading: Reading | FrozenReading): string[] {
  const heads = [
    ...phraseHeads(reading.subject || undefined),
    ...(reading.objects ?? []).flatMap((object) => phraseHeads(object)),
    ...(reading.circumstances ?? []).flatMap((item) => (item.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase))),
  ];
  if (reading.predicate?.lemma) heads.push(reading.predicate.lemma);
  return heads.filter((head) => head.length > 2);
}

function coveredObjects(term: TermEntry, reading: Reading): boolean {
  const heads = askingHeads(reading, false);
  if (reading.predicate?.voice === "passive" || reading.predicate?.voice === "nominal") heads.push(...phraseHeads(reading.subject || undefined));
  return term.objects.every((object) => heads.some((head) => near(head, object.head)) && subset(contentModifiers(object), heads));
}

function circumstanceNames(term: TermEntry, reading: Reading): boolean {
  return term.circumstances.some((need) => reading.circumstances.some((have) => {
    const needPhrases = need.noun_phrases ?? [];
    if (!needPhrases.length) return false;
    return needPhrases.every((phrase) => have.noun_phrases.some((got) => near(got.head, phrase.head) && subset(contentModifiers(phrase), contentModifiers(got))));
  }));
}

function askingHeads(reading: Reading, includeConcessive: boolean): string[] {
  const concessive = new Set(["although", "though", "despite"]);
  const circumstances = reading.circumstances.filter((item) => includeConcessive || !concessive.has(item.relation));
  return [
    ...phraseHeads(reading.subject || undefined),
    ...reading.objects.flatMap((object) => phraseHeads(object)),
    ...circumstances.flatMap((item) => item.noun_phrases.flatMap((phrase) => phraseHeads(phrase))),
  ].filter((head) => head.length > 2);
}

function circumstancesNamed(term: TermEntry, reading: Reading): boolean {
  const heads = askingHeads(reading, false);
  return term.circumstances.every((need) => {
    const needHeads = (need.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase)).filter((head) => head.length > 2);
    if (!needHeads.length) return true;
    return needHeads.every((head) => heads.some((got) => near(got, head)));
  });
}

function scoreTerm(term: TermEntry, reading: Reading, catalog: Catalog): number | null {
  if (!reading.predicate || !term.predicate) return null;
  const predicateMatches = near(reading.predicate.lemma, term.predicate) || (reading.predicate.voice === "nominal" && near(reading.predicate.lemma, term.predicate));
  if (!predicateMatches) return null;
  if (!coveredObjects(term, reading)) return null;
  if (!circumstancesNamed(term, reading)) return null;
  if (term.forum && term.forum === forumOfBare(catalog)) {
    const namedOnObject = term.objects.some((object) => object.modifiers.length > 0 && reading.objects.some((got) => near(got.head, object.head) && subset(contentModifiers(object), contentModifiers(got))));
    if (!namedOnObject && !placedNow(reading, term.forum, catalog)) return null;
  }
  let score = term.objects.reduce((sum, object) => sum + 1 + contentModifiers(object).length, 0);
  if (term.voteKind && (reading.voteKind === term.voteKind || reading.circumstances.some((item) => item.voteKind === term.voteKind))) score += 2;
  if (term.forum && reading.forum === term.forum) score += 2;
  score += term.circumstances.filter((need) => (need.noun_phrases ?? []).some((phrase) => readingHeads(reading).some((head) => near(head, phrase.head)))).length;
  return score;
}

function namedVoteAct(reading: Reading, catalog: Catalog): string | null {
  const phrases = [
    ...reading.objects,
    ...reading.circumstances.flatMap((item) => item.noun_phrases),
  ].map((phrase) => ({ phrase, kind: voteOfPhrase(phrase, catalog) })).filter((item) => item.kind && item.kind !== catalog.genericVote);
  phrases.sort((left, right) => contentModifiers(right.phrase).length - contentModifiers(left.phrase).length);
  const chosen = phrases[0];
  if (!chosen?.kind) return null;
  const scene = reading.circumstances.find((item) => item.voteKind === chosen.kind) || reading.circumstances[0];
  if (scene?.predicate && !scene.occurring && !scene.voteClosed && contentModifiers(chosen.phrase).length < 2) return null;
  const phrase = chosen.phrase;
  const sceneKind = chosen.kind;
  if (!phrase) return null;
  const have = contentModifiers(phrase);
  let best: { id: string; score: number } | null = null;
  for (const term of catalog.terms) {
    if (term.voteKind !== sceneKind || term.circumstances.length > 0) continue;
    const object = term.objects.find((item) => near(item.head, phrase.head));
    if (!object) continue;
    if (!subset(contentModifiers(object), have)) continue;
    const extra = contentModifiers(object).filter((lemma) => !have.some((got) => near(got, lemma))).length;
    if (extra > 0) continue;
    const score = contentModifiers(object).length - term.objects.length;
    if (!best || score > best.score) best = { id: term.actId, score };
  }
  return best?.id ?? null;
}

function actsFromReading(reading: Reading, catalog: Catalog): string[] {
  if (reading.predicate && LIGHT.has(reading.predicate.lemma)) {
    const inner = reading.circumstances.find((item) => item.predicate && !LIGHT.has(item.predicate.lemma));
    if (inner?.predicate) {
      const nested: Reading = {
        ...reading,
        predicate: inner.predicate,
        subject: inner.noun_phrases[0] ?? reading.subject,
        objects: inner.noun_phrases.slice(1),
        forum: inner.forum || reading.forum,
        circumstances: [inner],
      };
      return actsFromReading(nested, catalog);
    }
  }
  if (splitNamed(reading, catalog)) {
    const split = catalog.terms.find((term) => term.voteKind && term.voteKind === splitKind(catalog) && term.circumstances.some((item) => item.relation === "from"));
    if (split) return [split.actId];
  }
  const named = namedVoteAct(reading, catalog);
  if (named) return [named];
  let best: { id: string; score: number } | null = null;
  for (const term of catalog.terms) {
    const score = scoreTerm(term, reading, catalog);
    if (score == null) continue;
    if (!best || score > best.score) best = { id: term.actId, score };
  }
  const base = best?.id ?? null;
  if (base) {
    let upgraded = best;
    for (const term of catalog.terms) {
      if (term.actId === base) continue;
      if (!isKindOf(term.actId, base, catalog.containing) && !sameSplit(term.actId, base, catalog)) continue;
      const named = (term.voteKind && reading.voteKind === term.voteKind && (reading.occurring || reading.circumstances.some((item) => item.voteKind === term.voteKind && !item.predicate)))
        || (term.forum && reading.forum === term.forum && placedNow(reading, term.forum, catalog))
        || circumstanceNames(term, reading);
      if (!named) continue;
      const score = term.specificity + 3;
      if (!upgraded || score > upgraded.score) upgraded = { id: term.actId, score };
    }
    if (upgraded && splitNamed(reading, catalog)) {
      const split = catalog.terms.find((term) => term.voteKind && term.voteKind === splitKind(catalog) && term.circumstances.some((item) => item.relation === "from"));
      if (split && reading.circumstances.some((item) => item.relation === "from")) upgraded = { id: split.actId, score: (upgraded?.score ?? 0) + 4 };
    }
    if (reading.voteClosed && upgraded) return [upgraded.id];
    return upgraded ? [upgraded.id] : [];
  }
  const existential = existentialAct(reading, catalog);
  return existential ? [existential] : [];
}

function splitKind(catalog: Catalog): string | null {
  const counts = new Map<string, number>();
  for (const term of catalog.terms) {
    if (!term.voteKind) continue;
    counts.set(term.voteKind, (counts.get(term.voteKind) ?? 0) + 1);
  }
  for (const [kind, count] of counts) if (count === 2) return kind;
  return null;
}

function sameSplit(left: string, right: string, catalog: Catalog): boolean {
  const kind = splitKind(catalog);
  if (!kind) return false;
  return catalog.voteKindByAct.get(left) === kind && catalog.voteKindByAct.get(right) === kind;
}

function splitNamed(reading: Reading, catalog: Catalog): boolean {
  const kind = splitKind(catalog);
  if (!kind) return false;
  return reading.circumstances.some((item) => item.relation === "from" && item.noun_phrases.some((phrase) => phraseHeads(phrase).some((head) => catalog.terms.some((term) => term.voteKind === kind && term.circumstances.some((need) => (need.noun_phrases ?? []).some((noun) => near(noun.head, head)))))));
}

function placedNow(reading: Reading, forum: string, catalog: Catalog): boolean {
  const bare = forumOfBare(catalog);
  if (!bare || forum !== bare) return reading.forum === forum;
  const placement = reading.circumstances.find((item) => item.forum === forum);
  if (!placement) return false;
  if (placement.predicate && reading.predicate && near(placement.predicate.lemma, reading.predicate.lemma) && placement.predicate.lemma !== "be") return true;
  if (CONDITIONAL.has(placement.relation) || SUBSEQUENT.has(placement.relation)) return false;
  if (placement.predicate && (placement.predicate.polarity === "negative" || placement.predicate.tense === "past" || placement.predicate.tense === "future")) return false;
  if (placement.predicate && placement.predicate.lemma !== "be" && !SIMULTANEOUS.has(placement.relation)) return false;
  const shifted = reading.circumstances.some((item) => item !== placement && (item.relation === "tomorrow" || FUTURE.has(item.relation)));
  if (shifted) return false;
  return placement.occurring || !placement.predicate || placement.predicate.lemma === "be";
}

function existentialAct(reading: Reading, catalog: Catalog): string | null {
  const provision = reading.objects.find((object) => object.head === EXISTENTIAL_HEAD) || (reading.subject?.head === EXISTENTIAL_HEAD ? reading.subject : null);
  if (!provision && reading.predicate?.lemma !== "be") return null;
  const complement = reading.objects.find((object) => object.head !== EXISTENTIAL_HEAD) || reading.circumstances.flatMap((item) => item.noun_phrases).find((phrase) => phrase.head);
  if (!complement) return null;
  let best: { id: string; score: number } | null = null;
  for (const term of catalog.terms) {
    if (!term.objects.some((object) => near(object.head, complement.head) && subset(contentModifiers(object), contentModifiers(complement)))) continue;
    const score = contentModifiers(complement).length;
    if (!best || score > best.score) best = { id: term.actId, score };
  }
  return best?.id ?? null;
}

export function structuredAskedActs(question: string): string[] {
  const catalog = buildCatalog();
  const readings = readQuestion(question);
  const ids = readings.flatMap((reading) => actsFromReading(reading, catalog));
  for (const reading of readings) {
    for (const circumstance of reading.circumstances) {
      if (circumstance.relation !== "whether" || !circumstance.predicate) continue;
      const nested: Reading = {
        ...reading,
        predicate: circumstance.predicate,
        subject: circumstance.noun_phrases[0] ?? null,
        objects: circumstance.noun_phrases.slice(1),
        circumstances: [],
        voteKind: circumstance.voteKind,
        voteClosed: false,
        occurring: false,
        text: circumstance.noun_phrases.map((phrase) => phrase.text).join(" "),
      };
      ids.push(...actsFromReading(nested, catalog));
    }
  }
  return [...new Set(ids)];
}

function sceneParts(reading: Reading): Circumstance[] {
  return reading.circumstances.filter((item) => SCENE.has(item.relation) || SUBSEQUENT.has(item.relation) || CONDITIONAL.has(item.relation) || SIMULTANEOUS.has(item.relation));
}

function headsOfCircumstance(item: Circumstance | FrozenReading["circumstances"] extends (infer _)[] | undefined ? Circumstance : Circumstance): string[] {
  return [item.predicate?.lemma || "", ...(item.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase))].filter((head) => head.length > 2);
}

function overlapsHeads(left: string[], right: string[]): boolean {
  return left.some((item) => right.some((got) => near(item, got)));
}

function settingHeads(setting: FrozenSetting): string[] {
  if (!setting?.reading) return [];
  return readingHeads(setting.reading);
}

function placed(question: Reading, setting: FrozenSetting): boolean {
  if (!setting?.reading) return false;
  const circumstances = setting.reading.circumstances ?? [];
  const groups = new Map<string, Circumstance[]>();
  for (const item of circumstances) {
    if (!item.predicate && !(item.noun_phrases ?? []).some((phrase) => phrase.head)) continue;
    const key = item.relation || "main";
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const questionParts = [question, ...sceneParts(question)];
  const required = [...groups.values()].filter((group) => group.some((item) => item.predicate && (item.noun_phrases ?? []).some((phrase) => phrase.head.length > 2)));
  const need = required.length ? required : [[setting.reading as Circumstance]];
  return need.every((group) => group.some((item) => {
    const needHeads = headsOfCircumstance(item);
    return questionParts.some((part) => overlapsHeads(needHeads, "circumstances" in part ? readingHeads(part) : headsOfCircumstance(part as Circumstance)));
  }));
}

function conflicts(question: Reading, setting: FrozenSetting, actId: string, catalog: Catalog): boolean {
  if (!setting?.reading) return false;
  if (setting.reading.voteKind && setting.reading.voteKind !== catalog.genericVote && setting.reading.voteKind !== question.voteKind) return true;
  if (setting.reading.forum && question.forum && setting.reading.forum !== question.forum) return true;
  if (setting.restricts && !placed(question, setting)) return true;
  const scenes = sceneParts(question);
  for (const scene of scenes) {
    const heads = headsOfCircumstance(scene);
    if (!heads.length) continue;
    const overlapsThis = overlapsHeads(heads, settingHeads(setting));
    if (overlapsThis) continue;
    const others = catalog.restricting.get(actId) ?? [];
    if (others.some((other) => other !== setting && overlapsHeads(heads, settingHeads(other)))) return true;
    if (setting.restricts && setting.reading.forum && scene.forum && scene.forum !== setting.reading.forum) return true;
  }
  return false;
}

function asksFurther(question: Reading, decided: FrozenReading): boolean {
  const matter = decided.point?.matter;
  if (matter !== "further") return true;
  const distinctive = readingHeads(decided).filter((head) => head !== decided.predicate?.lemma);
  if (!distinctive.length) return question.point.type === "whether";
  if (overlapsHeads(distinctive, readingHeads(question))) return true;
  if (decided.point?.type === "whether" && !question.occurring) return true;
  return false;
}

function pointsAgree(question: Reading, decided: FrozenReading, deontic: string): boolean {
  const stored = decided.modality || "none";
  const descriptive = deontic === "is" || deontic === "is_not";
  if (!descriptive && question.modality === "permission" && stored === "obligation") return false;
  if (!descriptive && question.modality === "obligation" && (stored === "permission" || stored === "prohibition")) return false;
  if (!asksFurther(question, decided)) return false;
  if (decided.point?.type === "whether" && question.point.type !== "whether" && question.point.type !== "follows" && decided.point.matter === "further") return question.point.type === "whether";
  return true;
}

function conditionStated(question: Reading, qual: Qualifying): boolean {
  if (!qual) return true;
  const heads = [qual.predicate?.lemma || "", ...(qual.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase))].filter((head) => head.length > 2);
  if (!heads.length) return true;
  return overlapsHeads(heads, readingHeads(question));
}

function actorAllows(question: Reading, row: FrozenRow, catalog: Catalog): boolean {
  const actors = row.actors ?? [];
  if (!actors.length) return true;
  for (const actor of actors) {
    const role = actor.role || actor.reading?.role;
    if (role === "acted_on") continue;
    const qual = actor.qualifying_condition || actor.reading?.qualifying_condition || null;
    if (qual && (qual as { excluded?: boolean }).excluded && !conditionStated(question, qual)) return false;
  }
  const voice = question.predicate?.voice;
  const performer = voice === "passive" || voice === "nominal" ? "" : question.subject?.head || "";
  const decidedLemma = row.decides?.reading?.predicate?.lemma || "";
  if (performer && decidedLemma && question.predicate && !near(question.predicate.lemma, decidedLemma)) return true;
  let saw = false;
  let matched = false;
  for (const actor of actors) {
    const role = actor.role || actor.reading?.role;
    if (role === "acted_on" || role === "on_behalf" || role === "asked") continue;
    const qual = actor.qualifying_condition || actor.reading?.qualifying_condition || null;
    if (qual && !conditionStated(question, qual)) continue;
    saw = true;
    const head = actor.reading?.subject?.head || "";
    if (!performer || near(head, performer)) matched = true;
  }
  if (!saw || !performer) return true;
  const actActors = new Set(loadAuthority().stored.filter((item) => item.act_id === row.act_id).flatMap((item) => (item.actors ?? []).map((actor) => actor.reading?.subject?.head || "")).filter((head) => head.length > 2));
  if (![...actActors].some((head) => near(head, performer))) return true;
  return matched;
}

function conductClosed(question: Reading, row: FrozenRow, catalog: Catalog): boolean {
  if (!question.voteClosed) return false;
  const kind = question.circumstances.find((item) => item.voteClosed)?.voteKind || question.voteKind;
  if (!kind) return false;
  const rowKind = row.setting?.reading?.voteKind || row.decides?.reading?.voteKind || catalog.voteKindByAct.get(row.act_id) || null;
  if (!rowKind) return false;
  return rowKind === kind || rowKind === catalog.genericVote;
}

function eligible(rowAct: string, asked: string, catalog: Catalog): boolean {
  if (rowAct === asked) return true;
  if (isKindOf(rowAct, asked, catalog.containing) || isKindOf(asked, rowAct, catalog.containing)) return true;
  return sameSplit(rowAct, asked, catalog);
}

function broaderBlocked(rowAct: string, asked: string, question: Reading, catalog: Catalog): boolean {
  if (!isKindOf(asked, rowAct, catalog.containing)) return false;
  const kind = catalog.terms.find((term) => term.actId === asked);
  if (!kind) return false;
  if (kind.voteKind && question.voteKind === kind.voteKind) return true;
  if (kind.forum && question.forum === kind.forum) return true;
  return false;
}

function frozenRow(row: OperativeLike): FrozenRow | null {
  const catalog = buildCatalog();
  const found = catalog.rowsByKey.get(rowKey(row.act_id, joinText(row.decides), joinText(row.setting)));
  return found ?? null;
}

function questionReading(question: string): Reading {
  return readQuestion(question)[0] ?? {
    text: question,
    predicate: null,
    subject: null,
    objects: [],
    circumstances: [],
    forum: null,
    point: { type: "whether", matter: "general" },
    modality: "none",
    voteKind: null,
    voteClosed: false,
    occurring: false,
  };
}

export function structuredRowDecides(row: OperativeLike, asked: string, question: string): boolean {
  if (!row.decides && !row.act_id) return false;
  const catalog = buildCatalog();
  const readings = readQuestion(question);
  const askedIds = structuredAskedActs(question);
  if (!askedIds.includes(asked) && askedIds.length) return false;
  const frozen = frozenRow(row);
  const decided = frozen?.decides?.reading;
  if (!decided?.predicate && !frozen) {
    if (!joinText(row.decides)) return false;
    const parsed = parseSegment(tokenize(joinText(row.decides)), catalog);
    return readings.some((reading) => reading.predicate && parsed.predicate && near(reading.predicate.lemma, parsed.predicate.lemma));
  }
  if (!frozen || !decided) return false;
  if (!eligible(frozen.act_id, asked, catalog)) return false;
  if (broaderBlocked(frozen.act_id, asked, readings[0] ?? questionReading(question), catalog)) return false;
  return readings.some((reading) => {
    if (!pointsAgree(reading, decided, frozen.deontic || "")) return false;
    if (conflicts(reading, frozen.setting ?? null, frozen.act_id, catalog)) return false;
    if (conductClosed(reading, frozen, catalog)) return false;
    if (!actorAllows(reading, frozen, catalog)) return false;
    return true;
  });
}

export function structuredLabels(question: string): { exact: string[]; kinds: string[] } {
  const catalog = buildCatalog();
  const ids = structuredAskedActs(question);
  const exact: string[] = [];
  const kinds: string[] = [];
  const seen = new Set<string>();
  for (const row of loadAuthority().stored) {
    if (seen.has(row.label)) continue;
    if (!row.decides?.reading) continue;
    const group = loadAuthority().stored.filter((item) => item.label === row.label);
    const governs = group.filter((item) => ids.some((id) => structuredRowDecides({
      act_id: item.act_id,
      decides: item.decides?.reading?.text,
      setting: item.setting?.reading?.text,
      setting_restricts: item.setting?.restricts,
    }, id, question)));
    if (!governs.length) continue;
    seen.add(row.label);
    (governs.some((item) => ids.includes(item.act_id)) ? exact : kinds).push(row.label);
  }
  return { exact, kinds };
}
