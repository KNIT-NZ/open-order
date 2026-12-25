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
  forums?: string[] | null;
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
const LIGHT = new Set(["be", "do"]);
const ASKED_ROLE = "asked";
const INCHOATIVE = new Set(["begin", "start", "commence"]);
const COMPLETIVE = new Set(["end", "finish", "conclude", "stop", "cease", "complete", "close", "fail", "approach"]);
const COMPLETION_PARTICLE = new Set(["out", "down", "up"]);
const OCCURRENCE_ADJECTIVE = new Set(["underway", "ongoing"]);
const COORDINATOR = new Set(["and", "or"]);
const RELATIVE = new Set(["who", "whose", "which", "whereof", "that"]);
const DETERMINER = new Set(["a", "an", "the", "this", "that", "these", "those", "any", "no", "each", "every", "its", "their", "his", "her", "our"]);
const KIND_POSSESSIVE = "possessive";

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

function adjectiveState(tok: Tok): boolean {
  if (OCCURRENCE_ADJECTIVE.has(tok.lemma)) return false;
  return hasTag(tok.tags, "Adjective") || tok.switch === "Adj|Past";
}

type Tok = { normal: string; lemma: string; tags: string[]; text: string; switch: string; comma: boolean };

function lexiconLemma(normal: string, root: string, nouns: Set<string>, verbs: Set<string>): string {
  if (nouns.has(normal)) return normal;
  if (verbs.has(root) && !nouns.has(root)) return root;
  if (nouns.has(root)) return root;
  const stem = normal.endsWith("s") && normal.length > 3 ? normal.slice(0, -1) : normal;
  if (nouns.has(stem)) return stem;
  if (verbs.has(stem)) return stem;
  return root || normal;
}

function forceNoun(tok: Tok): void {
  tok.tags = tok.tags.filter((tag) => tag !== "Verb" && tag !== "Infinitive" && tag !== "PresentTense");
  if (!tok.tags.includes("Noun")) tok.tags.push("Noun");
}

function forceVerb(tok: Tok): void {
  if (!tok.tags.includes("Verb")) tok.tags.push("Verb");
}

function correctTokens(tokens: Tok[], nouns: Set<string>, verbs: Set<string>): void {
  for (let index = 0; index < tokens.length; index += 1) {
    const previous = tokens[index - 1];
    const tok = tokens[index];
    if (previous && (hasTag(previous.tags, "Determiner") || DETERMINER.has(previous.normal))) forceNoun(tok);
    if (nouns.has(tok.lemma) && !verbs.has(tok.lemma)) forceNoun(tok);
    if (previous && (previous.normal === "of" || previous.normal === "for")) forceNoun(tok);
  }
  for (let index = 0; index < tokens.length; index += 1) {
    if (!hasTag(tokens[index].tags, "Modal")) continue;
    const beAt = tokens.findIndex((tok, at) => at > index && COPULA_FORM.has(tok.normal));
    const participle = beAt >= 0 ? tokens[beAt + 1] : undefined;
    if (beAt < 0 || !participle || hasTag(participle.tags, "Preposition") || hasTag(participle.tags, "Determiner") || participle.normal === "to") continue;
    for (let at = index + 1; at < beAt; at += 1) {
      if (!hasTag(tokens[at].tags, "Determiner") && !DETERMINER.has(tokens[at].normal)) forceNoun(tokens[at]);
    }
    forceVerb(participle);
  }
  for (let index = 0; index < tokens.length; index += 1) {
    const tok = tokens[index];
    if (!verbs.has(tok.lemma) || nouns.has(tok.lemma) && hasTag(tok.tags, "Noun")) continue;
    const previous = tokens[index - 1];
    if (previous && hasTag(previous.tags, "Noun") && !tokens[index + 1]) forceVerb(tok);
  }
}

function tokenize(text: string): Tok[] {
  const nouns = catalogCache?.nounLemmas ?? new Set<string>();
  const verbs = catalogCache?.predicates ?? new Set<string>();
  const doc = nlp(text);
  doc.compute("root");
  const out: Tok[] = [];
  for (const sentence of doc.docs) {
    for (const term of sentence) {
      const tags = tagList(term.tags);
      const normal = term.normal || "";
      const root = term.root || "";
      const lemma = lexiconLemma(normal, root, nouns, verbs);
      out.push({ normal, lemma, tags, text: term.text || normal, switch: term.switch || "", comma: (term.post || "").includes(",") });
    }
  }
  correctTokens(out, nouns, verbs);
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
  const comma = tokens.findIndex((tok, at) => at > index && tok.comma);
  if (comma < 0) return false;
  return tokens.slice(comma + 1).some((tok) => hasTag(tok.tags, "Modal") || tok.normal === "does" || tok.normal === "do" || tok.normal === "did");
}

function askingClause(tokens: Tok[], index: number): boolean {
  const tok = tokens[index];
  if (!tok || subordinatorAt(tokens, index)) return false;
  if (hasTag(tok.tags, "Modal") || hasTag(tok.tags, "QuestionWord")) return true;
  if (tok.normal === "does" || tok.normal === "do" || tok.normal === "did") return true;
  if (COPULA_FORM.has(tok.normal) && tokens[index + 1]?.normal === "there") return true;
  return false;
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
    const right = tokens.slice(index + 1);
    const leftAsks = current.some((item, at) => askingClause([item], at));
    const rightAsks = right.some((item, at) => askingClause(right, at));
    if (coordinator(tok) && leftAsks && rightAsks) {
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
  if (word.endsWith("tion") || word.endsWith("sion")) {
    candidates.push(`${word.slice(0, -4)}e`);
    candidates.push(`${word.slice(0, -4)}d`);
    candidates.push(word.slice(0, -3));
  }
  if (word.endsWith("ment")) candidates.push(word.slice(0, -4));
  if (word.endsWith("al") && word.length > 5) candidates.push(`${word.slice(0, -2)}e`);
  if (word.endsWith("ing") && word.length > 4) {
    candidates.push(word.slice(0, -3));
    candidates.push(`${word.slice(0, -3)}e`);
  }
  for (const candidate of candidates) if (predicates.has(candidate)) return candidate;
  return null;
}

function near(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (left === right) return true;
  if (`${left}ing` === right || `${right}ing` === left) return true;
  if (`${left}ed` === right || `${right}ed` === left) return true;
  if (left.endsWith("e") && `${left.slice(0, -1)}ed` === right) return true;
  if (right.endsWith("e") && `${right.slice(0, -1)}ed` === left) return true;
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
  while (tokens[index] && (hasTag(tokens[index].tags, "Determiner") || hasTag(tokens[index].tags, "Pronoun") || hasTag(tokens[index].tags, "Possessive") || DETERMINER.has(tokens[index].normal))) index += 1;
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
  nounLemmas: Set<string>;
  rowsByAct: Map<string, FrozenRow[]>;
  actsByKind: Map<string, string[]>;
  wholeForum: string | null;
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
    const voteCarried = (phrase: NounPhrase, kind: string | null) => phrase.head === voteHead ? kind : null;
    for (const object of reading.objects ?? []) {
      addPattern(forumByHead, object, reading.forum ?? null, null);
      addPattern(voteByHead, object, reading.forum ?? null, voteCarried(object, reading.voteKind ?? null));
      const modifierHead = (modifier: { head?: string; lemma?: string }) => modifier.head || modifier.lemma || "";
      if (object.modifiers?.some((modifier) => modifierHead(modifier) === voteHead)) resultHeads.add(object.head);
    }
    for (const circumstance of reading.circumstances ?? []) {
      for (const phrase of circumstance.noun_phrases ?? []) {
        addPattern(forumByHead, phrase, circumstance.forum ?? reading.forum ?? null, null);
        addPattern(voteByHead, phrase, circumstance.forum ?? null, voteCarried(phrase, circumstance.voteKind ?? reading.voteKind ?? null));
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
  const nounLemmas = new Set<string>(objectHeads);
  const rowsByAct = new Map<string, FrozenRow[]>();
  for (const row of file.stored) {
    const list = rowsByAct.get(row.act_id) ?? [];
    list.push(row);
    rowsByAct.set(row.act_id, list);
  }
  const actsByKind = new Map<string, string[]>();
  for (const [act, kind] of voteKindByAct) {
    const list = actsByKind.get(kind) ?? [];
    if (!list.includes(act)) list.push(act);
    actsByKind.set(kind, list);
  }
  catalogCache = {
    predicates, terms, containing, forumByHead, voteByHead, actorHeads, objectHeads, voteKindByAct,
    rowsByKey, rowsById, keyIndex: file.key_index, restricting, otherProceeding, resultHeads,
    genericVote, voteHead, nounLemmas, rowsByAct, actsByKind, wholeForum: null,
  };
  catalogCache.wholeForum = forumOfBare(catalogCache);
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
  const modal = tokens.some((tok) => hasTag(tok.tags, "Modal") || FUTURE.has(tok.normal) || tok.normal === "about" || tok.normal === "due" || PERMISSION_WRAP.has(tok.lemma) || OBLIGATION_WRAP.has(tok.lemma));
  const particle = tokens.some((tok) => hasTag(tok.tags, "Particle") && COMPLETION_PARTICLE.has(tok.normal));
  const depletion = tokens.some((tok, index) => tok.normal === "of" && index > 0 && (hasTag(tokens[index - 1]?.tags ?? [], "Gerund") || hasTag(tokens[index - 1]?.tags ?? [], "Noun")));
  const adjective = tokens.find((tok) => adjectiveState(tok));
  const lexical = tokens.find((tok) => isVerbToken(tok) && !hasTag(tok.tags, "Modal") && !hasTag(tok.tags, "Auxiliary") && !hasTag(tok.tags, "Copula") && tok.lemma !== "be");
  if (tokens.some((tok) => tok.normal === "being")) return { closed: false, occurring: true };
  const perfect = tokens.some((tok) => tok.normal === "has" || tok.normal === "have" || tok.normal === "had");
  const past = lexical ? hasTag(lexical.tags, "PastTense") && !hasTag(lexical.tags, "Gerund") : false;
  const progressive = lexical ? hasTag(lexical.tags, "Gerund") || hasTag(lexical.tags, "Participle") : false;
  const lemma = lexical?.lemma || adjective?.lemma || "";
  const phase = INCHOATIVE.has(lemma) || COMPLETIVE.has(lemma);
  const closedAdjective = Boolean(adjective && !OCCURRENCE_ADJECTIVE.has(adjective.lemma) && !hasTag(adjective.tags, "Gerund"));
  if (modal) return { closed: false, occurring: false };
  if (particle || (depletion && progressive)) return { closed: false, occurring: false };
  if (perfect && lexical && COMPLETIVE.has(lexical.lemma)) return { closed: true, occurring: false };
  if (perfect && lexical && adjectiveState(lexical)) return { closed: true, occurring: false };
  if (perfect && lexical && INCHOATIVE.has(lexical.lemma)) return { closed: false, occurring: true };
  if (perfect && lexical) return { closed: false, occurring: true };
  if (past && !progressive) {
    const copula = tokens.some((tok) => COPULA_FORM.has(tok.normal));
    if (copula && lexical && !COMPLETIVE.has(lexical.lemma) && !adjectiveState(lexical)) return { closed: false, occurring: true };
    return { closed: true, occurring: false };
  }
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
  const current = reading.circumstances.filter((item) => setsForum(item));
  const forums = [reading.forum, ...current.map((item) => item.forum)].filter((item): item is string => Boolean(item));
  reading.forum = pickForum(forums, catalog);
  if (!reading.voteKind) {
    const found = reading.circumstances.find((item) => item.voteKind)?.voteKind || phrases.map((phrase) => voteOfPhrase(phrase, catalog)).find((item) => item) || null;
    reading.voteKind = found;
  }
}

function setsForum(item: Circumstance): boolean {
  if (item.relation === "before" || item.relation === "after" || item.relation === "following" || item.relation === "to" || item.relation === "from" || item.relation === "by" || item.relation === "on" || item.relation === "as") return false;
  if (item.relation === "once") return item.predicate?.tense !== "past";
  if (item.predicate?.polarity === "negative" || item.predicate?.tense === "past") return false;
  return true;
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
  const aboutVote = relativeSubject ? catalog.resultHeads.has(relativeSubject) : voteItself || Boolean(voteKind && predicate && predicate.lemma !== "be");
  let marked = predicate;
  if (tokens.some((tok) => hasTag(tok.tags, "Modal") || OTHER_TIME.has(tok.normal)) && marked) marked = { ...marked, tense: "future" };
  return {
    relation,
    predicate: marked,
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
    const noun = tokens.slice(pronoun + 1).find((tok) => (hasTag(tok.tags, "Noun") || hasTag(tok.tags, "Gerund")) && !adjectiveState(tok));
    return noun?.lemma || null;
  }
  const earlier = tokens.slice(0, pronoun).reverse().find((tok) => (hasTag(tok.tags, "Noun") || hasTag(tok.tags, "Gerund")) && !adjectiveState(tok));
  return earlier?.lemma || null;
}

const COPULA_FORM = new Set(["be", "been", "is", "are", "was", "were", "being"]);
const FINITE_COPULA = new Set(["is", "are", "was", "were"]);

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
    if (tok.normal === "who" || tok.normal === "whom") {
      const earlierNoun = tokens.slice(0, index).some((item) => hasTag(item.tags, "Noun") || hasTag(item.tags, "Pronoun"));
      if (earlierNoun) relative = true;
      continue;
    }
    if (tok.normal === "whether" || tok.normal === "whose" || tok.normal === "which" || tok.normal === "whereof") {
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
    if (tok.normal === "to") continue;
    if ((OBLIGATION_WRAP.has(tok.lemma) || PERMISSION_WRAP.has(tok.lemma) || tok.normal === "have") && tokens[index + 1]?.normal === "to") continue;
    if (verb < 0 && contentVerb(tok)) {
      const particle = tokens[index + 1];
      if (particle && predicates.has(`${tok.lemma} ${particle.lemma}`)) {
        tok.lemma = `${tok.lemma} ${particle.lemma}`;
        if (!particle.tags.includes("Particle")) particle.tags.push("Particle");
      }
      verb = index;
    }
  }
  if (verb >= 0 && (passive < 0 || verb < passive)) return verb;
  if (passive >= 0) return passive;
  const finite = tokens.findIndex((tok) => FINITE_COPULA.has(tok.normal));
  if (finite >= 0) return finite;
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
  const lemma = COPULA_FORM.has(tok.normal) ? "be" : tok.lemma;
  return { lemma, voice: passive ? "passive" : "active", polarity, tense };
}

function lexicalPredicate(tokens: Tok[]): Predicate | null {
  const at = predicateAt(tokens, new Set());
  if (at >= 0) return predicateFrom(tokens, at);
  const be = tokens.findIndex((tok) => COPULA_FORM.has(tok.normal));
  return be >= 0 ? predicateFrom(tokens, be) : null;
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
  if (first?.normal === "where") return { type: "where", matter: "general" };
  if (first?.normal === "who" || first?.normal === "whom") return { type: "who", matter: "general" };
  if (first?.normal === "when" || first?.normal === "how") return { type: "when", matter: "general" };
  if (first?.normal === "how") return { type: "manner", matter: "general" };
  if (first?.normal === "what") return { type: "content", matter: "general" };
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
  let pending: Tok[] = [];
  while (cursor < matrix) {
    if (subordinatorAt(tokens, cursor) || tokens[cursor].normal === "once") {
      const relation = tokens[cursor].normal === "even" ? "although" : tokens[cursor].normal;
      const end = tokens.findIndex((tok, at) => at > cursor && tok.comma);
      const sliceEnd = end < 0 ? matrix : Math.min(end + 1, matrix);
      const body = [...pending, ...tokens.slice(cursor + (relation === "although" ? 2 : 1), sliceEnd)];
      pending = [];
      const pieces = splitScene(body);
      for (const piece of pieces) leading.push({ relation, tokens: piece });
      cursor = sliceEnd + 1;
      continue;
    }
    pending.push(tokens[cursor]);
    cursor += 1;
  }
  const main = tokens.slice(matrix);
  const cut = main.findIndex((tok, index) => index > 0 && (subordinatorAt(main, index) || tok.normal === "even" || tok.normal === "from" || tok.normal === "before" || tok.normal === "by" || tok.normal === "without" || (tok.normal === "on" && main.slice(index + 1).some((item) => hasTag(item.tags, "WeekDay") || hasTag(item.tags, "Date")))));
  const mainTokens = cut > 0 ? main.slice(0, cut) : main;
  const trailingTokens = cut > 0 ? main.slice(cut) : [];
  const at = predicateAt(mainTokens, catalog.predicates);
  let predicate = predicateFrom(mainTokens, at);
  const subject = at >= 0 ? subjectBefore(mainTokens, at) : subjectPhrase(mainTokens);
  const nominalSource = subject?.head || "";
  const nominal = (!predicate || LIGHT.has(predicate.lemma)) ? deverbal(nominalSource, catalog.predicates) : null;
  let usedPredicate = nominal ? { lemma: nominal, voice: "nominal", polarity: predicate?.polarity || polarityOf(mainTokens), tense: predicate?.tense || "present" } : predicate;
  const objects = objectPhrases(mainTokens, usedPredicate?.lemma || "");
  if (usedPredicate?.voice === "passive" && subject && !objects.some((object) => near(object.head, subject.head))) objects.unshift(subject);
  if (nominal && subject) {
    for (const modifier of subject.modifiers) {
      if (modifier.kind === "of" || modifier.kind === "for") objects.push({ text: modifier.lemma, head: modifier.lemma, modifiers: [] });
    }
  }
  const circumstances = leading.map((item) => circumstanceFrom(item.relation, item.tokens, catalog));
  const infinitive = mainTokens.findIndex((tok, index) => tok.normal === "to" && index + 1 < mainTokens.length && (contentVerb(mainTokens[index + 1]) || catalog.predicates.has(mainTokens[index + 1]?.lemma || "")));
  if (infinitive >= 0 && mainTokens[infinitive + 1]?.lemma !== usedPredicate?.lemma) circumstances.push(circumstanceFrom("to", mainTokens.slice(infinitive + 1), catalog));
  if (trailingTokens.length) {
    const relation = trailingTokens[0]?.normal === "even" ? "although" : trailingTokens[0]?.normal || "while";
    const body = trailingTokens[0]?.normal === "even" ? trailingTokens.slice(2) : trailingTokens.slice(1);
    circumstances.push(circumstanceFrom(relation, body, catalog));
  }
  if (usedPredicate && !catalog.predicates.has(usedPredicate.lemma)) {
    const named = [...circumstances.flatMap((item) => item.noun_phrases), ...objects].map((phrase) => (catalog.predicates.has(phrase.head) ? phrase.head : deverbal(phrase.head, catalog.predicates))).find((verb) => verb);
    if (named) usedPredicate = { lemma: named, voice: "nominal", polarity: usedPredicate.polarity, tense: usedPredicate.tense };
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
  const from = reading.circumstances.find((item) => item.relation === "from");
  if (from) {
    const term = catalog.terms.find((item) => item.voteKind && item.circumstances.some((circumstance) => circumstance.relation === "from"));
    const need = term?.circumstances.flatMap((circumstance) => (circumstance.noun_phrases ?? []).map((phrase) => phrase.head)) ?? [];
    const have = from.noun_phrases.flatMap((phrase) => phraseHeads(phrase));
    if (term?.voteKind && need.some((head) => have.some((got) => near(got, head)))) reading.voteKind = term.voteKind;
  }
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
  for (let index = 0; index < region.length; index += 1) {
    const tok = region[index];
    if (hasTag(tok.tags, "Modal") || tok.normal === "does" || tok.normal === "do" || tok.normal === "did") start = index + 1;
  }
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
    if (!seenVerb && (tok.lemma === predicateLemma || (predicateLemma && near(tok.lemma, predicateLemma)) || (predicateLemma === "be" && COPULA_FORM.has(tok.normal)))) {
      seenVerb = true;
      continue;
    }
    if (!seenVerb) continue;
    if (hasTag(tok.tags, "Particle")) continue;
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

type DepToken = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

const QUESTION_DEPENDENCIES_EXTRA = "OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA";

let dependencyCache: Map<string, DepToken[]> | null = null;
let extraDependencyPath = "";
let extraDependencyCache: Map<string, DepToken[]> | null = null;

function readDependencyFile(source: URL | string): Map<string, DepToken[]> {
  const file = JSON.parse(readFileSync(source, "utf8")) as { questions: { question: string; tokens: DepToken[] }[] };
  return new Map(file.questions.map((item) => [item.question, item.tokens]));
}

function loadDependencies(): Map<string, DepToken[]> {
  if (!dependencyCache) dependencyCache = readDependencyFile(new URL("question-dependencies.json", import.meta.url));
  const extraPath = process.env[QUESTION_DEPENDENCIES_EXTRA];
  if (!extraPath || process.env.OPEN_ORDER_AUTHORITY_RECOVERY !== "1") return dependencyCache;
  if (extraPath !== extraDependencyPath) {
    extraDependencyPath = extraPath;
    extraDependencyCache = readDependencyFile(extraPath);
  }
  const merged = new Map(dependencyCache);
  for (const [question, tokens] of extraDependencyCache ?? []) merged.set(question, tokens);
  return merged;
}

function depLemma(tok: DepToken): string {
  return (tok.lemma || tok.text || "").toLowerCase();
}

function depKids(tokens: DepToken[], head: number): DepToken[] {
  return tokens.filter((tok) => tok.head === head && tok.i !== head);
}

function depPhrase(tokens: DepToken[], head: DepToken): NounPhrase {
  const modifiers: Modifier[] = [];
  for (const child of depKids(tokens, head.i)) {
    if (child.dep === "amod" || child.dep === "compound" || child.dep === "nummod" || child.dep === "nmod") {
      pushModifier(modifiers, child.dep === "nummod" ? "numeral" : child.dep === "amod" ? "adjective" : "nominal", depLemma(child));
    }
    if (child.dep === "prep" && (depLemma(child) === "of" || depLemma(child) === "for")) {
      const object = depKids(tokens, child.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp");
      if (object) {
        const nested = depPhrase(tokens, object);
        pushModifier(modifiers, depLemma(child), nested.head);
        for (const modifier of nested.modifiers) pushModifier(modifiers, modifier.kind, modifier.lemma);
      }
    }
  }
  return { text: head.text, head: depLemma(head), modifiers };
}

function depModal(tokens: DepToken[], head: number): boolean {
  return depKids(tokens, head).some((tok) => (tok.dep === "aux" || tok.dep === "dep") && (tok.pos === "AUX" || PERMISSION.has(depLemma(tok)) || OBLIGATION.has(depLemma(tok))));
}

function depPredicate(tokens: DepToken[], root: DepToken, catalog: Catalog): DepToken {
  const particle = depKids(tokens, root.i).find((tok) => tok.dep === "prt");
  if (particle && catalog.predicates.has(`${depLemma(root)} ${depLemma(particle)}`)) return { ...root, lemma: `${depLemma(root)} ${depLemma(particle)}` };
  const wrapped = OBLIGATION_WRAP.has(depLemma(root)) ? depKids(tokens, root.i).find((tok) => tok.dep === "xcomp") : undefined;
  if (wrapped) return depPredicate(tokens, wrapped, catalog);
  if (depLemma(root) === "be" || root.pos === "AUX") {
    const wrapper = depKids(tokens, root.i).find((tok) => OBLIGATION_WRAP.has(depLemma(tok)));
    const inner = wrapper ? depKids(tokens, wrapper.i).find((tok) => tok.dep === "xcomp") : undefined;
    if (inner) return depPredicate(tokens, inner, catalog);
    const subject = depKids(tokens, root.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
    const named = subject ? deverbal(depLemma(subject), catalog.predicates) : null;
    if (named) return { ...root, lemma: named, pos: "VERB" };
  }
  if (root.pos === "NOUN" && catalog.predicates.has(depLemma(root)) && depModal(tokens, root.i)) return root;
  if (root.pos === "NOUN") {
    const attached = depKids(tokens, root.i).find((tok) => catalog.predicates.has(depLemma(tok)) && depModal(tokens, tok.i));
    if (attached) return depPredicate(tokens, attached, catalog);
  }
  if (!catalog.predicates.has(depLemma(root))) {
    const complement = tokens.find((tok) => (tok.dep === "pcomp" || tok.dep === "xcomp" || tok.dep === "relcl" || tok.dep === "advcl") && catalog.predicates.has(depLemma(tok)) && depLemma(tok) !== "be");
    if (complement) return depPredicate(tokens, complement, catalog);
  }
  return root;
}

function depSubject(tokens: DepToken[], predicate: DepToken, root: DepToken): DepToken | undefined {
  return depKids(tokens, predicate.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass")
    || depKids(tokens, root.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass")
    || (predicate.pos === "NOUN" ? depKids(tokens, predicate.i).find((tok) => tok.dep === "compound" && (tok.pos === "NOUN" || tok.pos === "PROPN")) : undefined);
}

function depObjects(tokens: DepToken[], predicate: DepToken, root: DepToken, subject: DepToken | undefined, catalog: Catalog): NounPhrase[] {
  const objects: NounPhrase[] = [];
  const take = (tok: DepToken | undefined) => {
    if (!tok) return;
    objects.push(depPhrase(tokens, tok));
  };
  for (const child of depKids(tokens, predicate.i)) {
    if (child.dep === "dobj" || child.dep === "obj") take(child);
  }
  if (subject && (subject.dep === "nsubjpass" || depKids(tokens, predicate.i).some((tok) => tok.dep === "auxpass") || depKids(tokens, root.i).some((tok) => tok.dep === "auxpass"))) take(subject);
  if (subject) {
    const named = deverbal(depLemma(subject), catalog.predicates);
    if (named && named === depLemma(predicate)) {
      for (const prep of depKids(tokens, subject.i)) {
        if (prep.dep !== "prep") continue;
        const object = depKids(tokens, prep.i).find((tok) => tok.dep === "pobj");
        take(object);
      }
    }
  }
  const existential = depKids(tokens, root.i).some((tok) => tok.dep === "expl");
  if (existential || depLemma(root) === "be") {
    const attr = depKids(tokens, root.i).find((tok) => tok.dep === "attr");
    if (attr) {
      const prep = depKids(tokens, attr.i).find((tok) => tok.dep === "prep");
      const inner = prep ? depKids(tokens, prep.i).find((tok) => tok.dep === "pobj") : undefined;
      take(inner ?? attr);
    }
  }
  const complement = depKids(tokens, predicate.i).find((tok) => tok.dep === "ccomp");
  if (complement && catalog.predicates.has(depLemma(complement))) objects.push({ text: depLemma(complement), head: depLemma(complement), modifiers: [] });
  return objects;
}

function depForum(phrase: NounPhrase, catalog: Catalog): string | null {
  const pool = (catalog.forumByHead.get(phrase.head) ?? []).filter((pattern) => pattern.forum);
  if (!pool.length) return null;
  if (!phrase.modifiers.length) {
    const bare = pool.filter((pattern) => pattern.modifiers.length === 0);
    const whole = catalog.wholeForum;
    if (whole && bare.some((pattern) => pattern.forum === whole)) {
      const wholeCount = bare.filter((pattern) => pattern.forum === whole).length;
      const otherCount = bare.filter((pattern) => pattern.forum !== whole).length;
      if (wholeCount >= otherCount && wholeCount > 0) return whole;
    }
    if (catalog.actorHeads.has(phrase.head)) return null;
    return null;
  }
  return forumOfPhrase(phrase, catalog);
}

function depVoteState(tokens: DepToken[], noun: DepToken, catalog: Catalog): { closed: boolean; occurring: boolean } {
  const clause = depKids(tokens, noun.i).find((tok) => tok.dep === "relcl" || tok.dep === "acl") ?? (noun.dep === "nsubj" ? tokens[noun.head] : undefined);
  if (!clause) return { closed: false, occurring: false };
  const subject = depKids(tokens, clause.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
  const subjectLemma = subject ? depLemma(subject) : "";
  const about = !subject || subjectLemma === "that" || subjectLemma === "which" || catalog.resultHeads.has(subjectLemma) || subjectLemma === catalog.voteHead || subjectLemma === depLemma(noun);
  if (!about) return { closed: false, occurring: false };
  const pending = depKids(tokens, clause.i).some((tok) => tok.dep === "xcomp");
  const state = depKids(tokens, clause.i).find((tok) => tok.dep === "acomp" || tok.dep === "advmod");
  if (state && pending) return { closed: false, occurring: false };
  if (state) return { closed: true, occurring: false };
  if (COMPLETIVE.has(depLemma(clause))) return { closed: true, occurring: false };
  if (INCHOATIVE.has(depLemma(clause)) || depKids(tokens, clause.i).some((tok) => tok.dep === "prep")) return { closed: false, occurring: true };
  return { closed: false, occurring: false };
}

function depCircumstances(tokens: DepToken[], predicate: DepToken, root: DepToken, catalog: Catalog): Circumstance[] {
  const out: Circumstance[] = [];
  const sources = [...new Map([predicate, root, ...depKids(tokens, root.i).filter((tok) => tok.dep === "advcl")].map((tok) => [tok.i, tok])).values()];
  for (const source of sources) {
    for (const child of depKids(tokens, source.i)) {
      if (child.dep !== "prep" && child.dep !== "advcl" && child.dep !== "ccomp") continue;
      if (child.dep === "ccomp" && depLemma(predicate) !== depLemma(root)) continue;
      const relation = child.dep === "prep" ? depLemma(child) : depLemma(depKids(tokens, child.i).find((tok) => tok.dep === "mark") ?? child);
      const phrases: NounPhrase[] = [];
      const verbComplement = child.dep === "prep" ? depKids(tokens, child.i).find((tok) => tok.pos === "VERB") : undefined;
      if (child.dep === "prep") {
        const object = depKids(tokens, child.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp");
        if (object && object.pos !== "VERB") phrases.push(depPhrase(tokens, object));
        else if (object) {
          const inner = depKids(tokens, object.i).find((tok) => tok.dep === "dobj");
          if (inner) phrases.push(depPhrase(tokens, inner));
        }
      } else {
        for (const noun of depKids(tokens, child.i)) {
          if ((noun.dep === "nsubj" || noun.dep === "dobj" || noun.dep === "attr" || noun.dep === "acomp") && noun.pos !== "PRON") phrases.push(depPhrase(tokens, noun));
        }
        for (const prep of depKids(tokens, child.i)) {
          if (prep.dep !== "prep") continue;
          const object = depKids(tokens, prep.i).find((tok) => tok.dep === "pobj");
          if (object) phrases.push(depPhrase(tokens, object));
        }
      }
      const voteNoun = phrases.find((phrase) => phrase.head === catalog.voteHead);
      const voteToken = child.dep === "prep"
        ? depKids(tokens, child.i).find((tok) => depLemma(tok) === catalog.voteHead)
        : depKids(tokens, child.i).find((tok) => tok.dep === "nsubj" && depLemma(tok) === catalog.voteHead);
      const state = voteToken ? depVoteState(tokens, voteToken, catalog) : { closed: false, occurring: false };
      const prepState = child.dep === "advcl" && phrases.some((phrase) => phrase.head === catalog.voteHead);
      const occurring = state.occurring || (prepState && depKids(tokens, child.i).some((tok) => tok.dep === "prep") && !state.closed);
      out.push({
        relation,
        predicate: verbComplement || child.dep === "advcl" || child.dep === "ccomp" ? { lemma: depLemma(verbComplement ?? child), voice: "active", polarity: "positive", tense: depKids(tokens, child.i).some((tok) => tok.dep === "advmod") ? "future" : "present" } : null,
        noun_phrases: phrases,
        forum: relation === "to" || relation === "from" || relation === "by" ? null : phrases.map((phrase) => depForum(phrase, catalog)).find((forum) => forum) || null,
        voteKind: voteNoun ? voteOfPhrase({ ...voteNoun, head: catalog.voteHead || voteNoun.head }, catalog) : null,
        voteClosed: state.closed,
        occurring,
      });
    }
  }
  return out;
}

function depReading(tokens: DepToken[], root: DepToken, catalog: Catalog): Reading {
  const predicate = depPredicate(tokens, root, catalog);
  const subjectTok = depSubject(tokens, predicate, root);
  const subjectVerb = subjectTok ? deverbal(depLemma(subjectTok), catalog.predicates) : null;
  const passive = depKids(tokens, predicate.i).some((tok) => tok.dep === "nsubjpass" || tok.dep === "auxpass") || depKids(tokens, root.i).some((tok) => tok.dep === "auxpass");
  const existential = depKids(tokens, root.i).some((tok) => tok.dep === "expl");
  let lemma = depLemma(predicate);
  let voice = passive ? "passive" : "active";
  if (subjectVerb && (!catalog.predicates.has(depLemma(root)) || depLemma(root) === "be" || subjectVerb === lemma)) {
    lemma = subjectVerb;
    voice = "nominal";
  }
  if (existential) voice = "existential";
  const objects = depObjects(tokens, { ...predicate, lemma }, root, subjectTok, catalog);
  const circumstances = depCircumstances(tokens, predicate, root, catalog);
  const nestedForum = (phrase: NounPhrase): string | null => {
    const direct = depForum(phrase, catalog);
    if (direct) return direct;
    for (const modifier of phrase.modifiers) {
      const forum = depForum({ text: modifier.lemma, head: modifier.lemma, modifiers: phrase.modifiers.filter((item) => item !== modifier) }, catalog);
      if (forum) return forum;
    }
    return null;
  };
  const forum = circumstances.map((item) => item.forum).find((item) => item) || objects.map((object) => nestedForum(object)).find((item) => item) || null;
  const voteKind = circumstances.find((item) => item.voteKind)?.voteKind || objects.map((object) => (object.head === catalog.voteHead ? voteOfPhrase(object, catalog) : null)).find((item) => item) || null;
  const aux = [...depKids(tokens, predicate.i), ...depKids(tokens, root.i)].map((tok) => depLemma(tok));
  let modality = "none";
  if (aux.some((item) => OBLIGATION.has(item) || OBLIGATION_WRAP.has(item)) || OBLIGATION_WRAP.has(depLemma(root))) modality = "obligation";
  else if (aux.some((item) => PERMISSION.has(item))) modality = "permission";
  const point = tokens.find((tok) => tok.dep === "advmod" && (depLemma(tok) === "where" || depLemma(tok) === "when" || depLemma(tok) === "who"));
  return {
    text: tokens.map((tok) => tok.text).join(" "),
    predicate: { lemma, voice, polarity: "positive", tense: "present" },
    subject: subjectTok && depLemma(subjectTok) !== "there" ? depPhrase(tokens, subjectTok) : null,
    objects,
    circumstances,
    forum,
    point: { type: point ? depLemma(point) : "whether", matter: "general" },
    modality,
    voteKind,
    voteClosed: circumstances.some((item) => item.voteClosed),
    occurring: circumstances.some((item) => item.occurring),
  };
}

function depReadings(tokens: DepToken[], catalog: Catalog): Reading[] {
  const root = tokens.find((tok) => tok.dep === "ROOT") ?? tokens[0];
  if (!root) return [];
  const roots = [root, ...tokens.filter((tok) => tok.dep === "conj" && (tok.pos === "VERB" || tok.pos === "AUX"))];
  return roots.map((item) => depReading(tokens, item, catalog)).filter((reading) => reading.predicate || reading.subject || reading.objects.length || reading.circumstances.length);
}

function readQuestion(text: string): Reading[] {
  const cached = readingCache.get(text);
  if (cached) return cached;
  const catalog = buildCatalog();
  const tokens = loadDependencies().get(text);
  const readings = tokens ? depReadings(tokens, catalog) : [];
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
    ...(reading.circumstances ?? []).flatMap((item) => [item.predicate?.lemma || "", ...(item.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase))]),
  ];
  if (reading.predicate?.lemma) heads.push(reading.predicate.lemma);
  return heads.filter((head) => head.length > 2);
}

function coveredObjects(term: TermEntry, reading: Reading, catalog: Catalog): boolean {
  const heads = askingHeads(reading, false);
  if (reading.predicate?.voice === "passive" || reading.predicate?.voice === "nominal") heads.push(...phraseHeads(reading.subject || undefined));
  const bare = forumOfBare(catalog);
  return term.objects.every((object) => {
    if (!heads.some((head) => near(head, object.head))) return false;
    if (subset(contentModifiers(object), heads)) return true;
    return Boolean(term.forum && bare && term.forum === bare && placedNow(reading, term.forum, catalog));
  });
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

function circumstancesNamed(term: TermEntry, reading: Reading, catalog: Catalog): boolean {
  const heads = askingHeads(reading, false);
  return term.circumstances.every((need) => {
    const phrases = need.noun_phrases ?? [];
    if (!phrases.length) return true;
    return phrases.every((phrase) => {
      if (!heads.some((got) => near(got, phrase.head))) return false;
      const modifiers = contentModifiers(phrase);
      if (modifiers.every((modifier) => heads.some((got) => near(got, modifier)))) return true;
      return Boolean(need.forum && catalog.wholeForum && need.forum === catalog.wholeForum && reading.forum === need.forum);
    });
  });
}

function scoreTerm(term: TermEntry, reading: Reading, catalog: Catalog): number | null {
  if (!reading.predicate || !term.predicate) return null;
  const predicateMatches = near(reading.predicate.lemma, term.predicate) || (reading.predicate.voice === "nominal" && near(reading.predicate.lemma, term.predicate));
  if (!predicateMatches) return null;
  if (!coveredObjects(term, reading, catalog)) return null;
  if (!circumstancesNamed(term, reading, catalog)) return null;
  if (term.objects.length === 0) {
    const unnamed = catalog.terms.filter((item) => item.actId === term.actId && item.voteKind && item.voteKind !== catalog.genericVote).flatMap((item) => item.objects.flatMap((object) => contentModifiers(object))).filter((modifier) => !askingHeads(reading, false).some((head) => near(head, modifier)));
    if (unnamed.length) return null;
  }
  if (term.forum && term.forum === forumOfBare(catalog)) {
    const namedOnObject = term.objects.some((object) => object.modifiers.length > 0 && reading.objects.some((got) => near(got.head, object.head) && subset(contentModifiers(object), contentModifiers(got)) && (!term.forum || !reading.forum || reading.forum === term.forum)));
    if (!namedOnObject && !placedNow(reading, term.forum, catalog)) return null;
  }
  let score = term.objects.reduce((sum, object) => sum + 1 + contentModifiers(object).length, 0);
  if (term.voteKind && (reading.voteKind === term.voteKind || reading.circumstances.some((item) => item.voteKind === term.voteKind))) score += 2;
  if (term.forum && reading.forum === term.forum) score += 2;
  score += term.circumstances.filter((need) => (need.noun_phrases ?? []).some((phrase) => readingHeads(reading).some((head) => near(head, phrase.head)))).length;
  return score;
}

function motionShell(phrase: NounPhrase, reading: Reading, catalog: Catalog): boolean {
  if (!reading.predicate) return false;
  return catalog.terms.some((term) => near(term.predicate, reading.predicate?.lemma || "") && term.objects.some((object) => near(object.head, phrase.head) && object.modifiers.some((modifier) => deverbal(modifier.lemma, catalog.predicates))));
}

function motionVerb(reading: Reading, catalog: Catalog): string | null {
  const phrases = [reading.subject, ...reading.objects].filter((phrase): phrase is NounPhrase => Boolean(phrase));
  for (const phrase of phrases) {
    if (!motionShell(phrase, reading, catalog)) continue;
    for (const modifier of phrase.modifiers) {
      const verb = deverbal(modifier.lemma, catalog.predicates);
      if (verb) return verb;
    }
  }
  const infinitive = reading.circumstances.find((item) => item.relation === "to" && item.predicate && catalog.predicates.has(item.predicate.lemma));
  if (infinitive?.predicate && phrases.some((phrase) => motionShell(phrase, reading, catalog))) return infinitive.predicate.lemma;
  if (reading.predicate && LIGHT.has(reading.predicate.lemma)) {
    for (const phrase of phrases) {
      const verb = deverbal(phrase.head, catalog.predicates);
      if (verb) return verb;
    }
  }
  return null;
}

function motionAct(reading: Reading, catalog: Catalog): { id: string; score: number } | null {
  const verb = motionVerb(reading, catalog);
  if (!verb) return null;
  const counts = new Map<string, number>();
  for (const term of catalog.terms) {
    if (!near(term.predicate, verb)) continue;
    counts.set(term.actId, (counts.get(term.actId) ?? 0) + 1);
  }
  let id = "";
  let count = 0;
  for (const [act, total] of counts) {
    if (total > count) {
      id = act;
      count = total;
    }
  }
  return id ? { id, score: 20 } : null;
}

function apartAct(reading: Reading, catalog: Catalog): { id: string; score: number } | null {
  const from = reading.circumstances.find((item) => item.relation === "from");
  if (!from) return null;
  const pair = [...catalog.actsByKind.entries()].find(([, acts]) => acts.length === 2);
  if (!pair) return null;
  const term = catalog.terms.find((item) => item.voteKind === pair[0] && item.circumstances.some((circumstance) => circumstance.relation === "from"));
  if (!term) return null;
  const heads = from.noun_phrases.flatMap((phrase) => phraseHeads(phrase));
  const need = term.circumstances.flatMap((circumstance) => (circumstance.noun_phrases ?? []).map((phrase) => phrase.head));
  if (!need.some((head) => heads.some((got) => near(got, head)))) return null;
  return { id: term.actId, score: term.specificity + 6 };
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
  const motion = motionAct(reading, catalog);
  let best: { id: string; score: number } | null = motion;
  for (const term of catalog.terms) {
    const score = scoreTerm(term, reading, catalog);
    if (score == null) continue;
    if (!best || score > best.score) best = { id: term.actId, score };
  }
  if (reading.predicate?.lemma === "be") {
    const existential = existentialAct(reading, catalog);
    if (existential) best = { id: existential, score: (best?.score ?? 0) + 1 };
  }
  const base = best?.id ?? null;
  if (base) {
    let upgraded = best;
    for (const term of catalog.terms) {
      if (term.actId === base) continue;
      if (term.objects.length === 0 && term.circumstances.length > 0) continue;
      if (!isKindOf(term.actId, base, catalog.containing)) continue;
      if (!circumstancesNamed(term, reading, catalog)) continue;
      const askedHeads = askingHeads(reading, false);
      const bare = catalog.wholeForum;
      const implied = Boolean(bare && term.forum === bare && reading.forum === bare && placedNow(reading, bare, catalog));
      if (!term.objects.every((object) => askedHeads.some((head) => near(head, object.head)) && (implied || subset(contentModifiers(object), askedHeads)))) continue;
      const kindNamed = (term.voteKind && reading.voteKind === term.voteKind && (reading.occurring || reading.circumstances.some((item) => item.voteKind === term.voteKind && !item.predicate)))
        || (term.forum && reading.forum === term.forum && placedNow(reading, term.forum, catalog))
        || circumstanceNames(term, reading);
      if (!kindNamed) continue;
      const score = term.specificity + 3;
      if (!upgraded || score > upgraded.score) upgraded = { id: term.actId, score };
    }
    const apart = apartAct(reading, catalog);
    if (apart && (!upgraded || apart.score > upgraded.score)) upgraded = apart;
    if (reading.voteClosed && upgraded) return [upgraded.id];
    return upgraded ? [upgraded.id] : [];
  }
  const existential = existentialAct(reading, catalog);
  return existential ? [existential] : [];
}

function placedNow(reading: Reading, forum: string, catalog: Catalog): boolean {
  const bare = forumOfBare(catalog);
  if (!bare || forum !== bare) return reading.forum === forum;
  const placement = reading.circumstances.find((item) => item.forum === forum);
  if (!placement) return false;
  if (placement.predicate && reading.predicate && near(placement.predicate.lemma, reading.predicate.lemma) && placement.predicate.lemma !== "be") return true;
  if (placement.relation === "once" && placement.predicate?.tense !== "past") return true;
  if (CONDITIONAL.has(placement.relation) || SUBSEQUENT.has(placement.relation)) return false;
  if (placement.predicate && (placement.predicate.polarity === "negative" || placement.predicate.tense === "past" || placement.predicate.tense === "future")) return false;
  if (placement.predicate && placement.predicate.lemma !== "be" && !SIMULTANEOUS.has(placement.relation)) return false;
  const shifted = reading.circumstances.some((item) => item !== placement && (item.predicate?.tense === "future" || FUTURE.has(item.relation)));
  if (shifted) return false;
  return placement.occurring || !placement.predicate || placement.predicate.lemma === "be";
}

function existentialAct(reading: Reading, catalog: Catalog): string | null {
  if (reading.predicate?.lemma !== "be") return null;
  const complements = [...reading.objects, ...reading.circumstances.flatMap((item) => item.noun_phrases)].filter((phrase) => phrase.head && phrase.head !== "there");
  if (!complements.length) return null;
  let best: { id: string; score: number } | null = null;
  for (const term of catalog.terms) {
    if (!term.objects.length || !circumstancesNamed(term, reading, catalog)) continue;
    if (!term.objects.every((object) => complements.some((phrase) => near(phrase.head, object.head) && subset(contentModifiers(object), contentModifiers(phrase))))) continue;
    const score = term.specificity + term.objects.reduce((sum, object) => sum + contentModifiers(object).length, 0);
    if (!best || score > best.score) best = { id: term.actId, score };
  }
  return best?.id ?? null;
}

export function structuredAskedActs(question: string): string[] {
  const catalog = buildCatalog();
  const readings = readQuestion(question);
  const ids = readings.flatMap((reading) => actsFromReading(reading, catalog));
  return [...new Set(ids)];
}

export function structuredGoverning(question: string): string[] {
  const catalog = buildCatalog();
  const ids = structuredAskedActs(question);
  if (!ids.length) return [];
  const readings = readQuestion(question);
  const acts = new Set<string>();
  for (const id of ids) {
    acts.add(id);
    for (const term of catalog.terms) {
      if (isKindOf(term.actId, id, catalog.containing) || isKindOf(id, term.actId, catalog.containing)) acts.add(term.actId);
    }
    const kind = catalog.voteKindByAct.get(id);
    const pair = kind ? catalog.actsByKind.get(kind) : undefined;
    if (pair && pair.length === 2) for (const act of pair) acts.add(act);
  }
  const grouped = new Map<string, FrozenRow[]>();
  for (const act of acts) {
    for (const row of catalog.rowsByAct.get(act) ?? []) {
      const list = grouped.get(row.label) ?? [];
      list.push(row);
      grouped.set(row.label, list);
    }
  }
  const exact: string[] = [];
  const kinds: string[] = [];
  for (const [label, group] of grouped) {
    const hit = group.filter((row) => ids.some((id) => rowGoverns(row, id, readings, catalog)));
    if (!hit.length) continue;
    (hit.some((row) => ids.includes(row.act_id)) ? exact : kinds).push(label);
  }
  return [...exact, ...kinds];
}

function rowGoverns(row: FrozenRow, asked: string, readings: Reading[], catalog: Catalog): boolean {
  const decided = row.decides?.reading;
  if (!decided?.predicate) return false;
  if (!eligible(row.act_id, asked, catalog)) return false;
  return readings.some((reading) => decidesReading(reading, row, decided, catalog));
}

function decidesReading(reading: Reading, row: FrozenRow, decided: FrozenReading, catalog: Catalog): boolean {
  if (specialHeadMissing(reading, decided)) return false;
  if (!pointsAgree(reading, decided, row.deontic || "")) return false;
  if (conflicts(reading, row.setting ?? null, row.act_id, catalog)) return false;
  if (conductClosed(reading, row, catalog)) return false;
  const allowed = decided.forums?.length ? decided.forums : decided.forum ? [decided.forum] : [];
  if (allowed.length && reading.forum && !allowed.includes(reading.forum)) return false;
  return actorAllows(reading, row);
}

function specialHeadMissing(reading: Reading, decided: FrozenReading): boolean {
  const have = readingHeads(reading);
  for (const item of decided.circumstances ?? []) {
    if (SCENE.has(item.relation) || SUBSEQUENT.has(item.relation) || CONDITIONAL.has(item.relation) || SIMULTANEOUS.has(item.relation)) continue;
    const heads = (item.noun_phrases ?? []).map((phrase) => phrase.head).filter((head) => head.length > 2);
    if (heads.some((head) => !have.some((got) => near(got, head)))) return true;
  }
  return false;
}

function sceneParts(reading: Reading): Circumstance[] {
  return reading.circumstances.filter((item) => SCENE.has(item.relation) || SUBSEQUENT.has(item.relation) || CONDITIONAL.has(item.relation) || SIMULTANEOUS.has(item.relation) || Boolean(item.predicate));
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
  const required = [...groups.values()].filter((group) => group.some((item) => (item.predicate || (item.noun_phrases ?? []).some((phrase) => phrase.head.length > 2))));
  const need = required.length ? required : [[setting.reading as Circumstance]];
  return need.every((group) => group.some((item) => questionParts.some((part) => circumstanceCovers(item, part))));
}

function digits(lemma: string): boolean {
  return lemma.length > 0 && [...lemma].every((character) => character >= "0" && character <= "9");
}

function isReading(part: Reading | Circumstance): part is Reading {
  return Array.isArray((part as Reading).objects);
}

function circumstanceCovers(item: Circumstance, part: Reading | Circumstance): boolean {
  const pred = item.predicate?.lemma || "";
  const heads = (item.noun_phrases ?? []).filter((phrase) => !phrase.modifiers.some((modifier) => digits(modifier.lemma))).flatMap((phrase) => [phrase.head, ...contentModifiers(phrase)]).filter((head) => head.length > 2 && head !== pred);
  const have = isReading(part) ? readingHeads(part) : headsOfCircumstance(part);
  const partPredicate = part.predicate?.lemma || "";
  const headsMatch = heads.every((head) => have.some((got) => near(got, head)));
  const predOk = !pred || have.some((head) => near(head, pred)) || (partPredicate && near(partPredicate, pred)) || (headsMatch && (partPredicate === "be" || pred === "be"));
  if (!predOk) return false;
  const questionForum = isReading(part) ? part.forum : part.forum;
  const implied = Boolean(questionForum && catalogCache?.wholeForum && questionForum === catalogCache.wholeForum);
  const missing = heads.filter((head) => !have.some((got) => near(got, head)));
  if (!missing.length || (implied && missing.every((head) => !((item.noun_phrases ?? []).some((phrase) => phrase.head === head))))) return true;
  const fromContrast = isReading(part) && part.circumstances.some((scene) => scene.relation === "from");
  return item.relation === "unless" && fromContrast && missing.length <= 1;
}

function conflicts(question: Reading, setting: FrozenSetting, actId: string, catalog: Catalog): boolean {
  if (!setting?.reading) return false;
  if (setting.reading.voteKind && setting.reading.voteKind !== catalog.genericVote && setting.reading.voteKind !== question.voteKind) return true;
  if (setting.reading.voteKind && setting.reading.voteKind === question.voteKind) {
    const scene = question.circumstances.find((item) => item.voteKind === setting.reading?.voteKind);
    if (scene?.predicate && scene.predicate.lemma !== "be" && !scene.occurring && !scene.voteClosed) return true;
  }
  if (setting.reading.forum && question.forum && setting.reading.forum !== question.forum) return true;
  if (setting.restricts && !placed(question, setting)) return true;
  const scenes = sceneParts(question);
  if (setting.restricts) {
    for (const scene of scenes) {
      const heads = headsOfCircumstance(scene).filter((head) => head.length > 2);
      if (heads.length < 2) continue;
      const covered = (item: FrozenSetting) => heads.filter((head) => settingHeads(item).some((got) => near(got, head))).length;
      const others = catalog.restricting.get(actId) ?? [];
      if (others.some((other) => other !== setting && covered(other) > covered(setting))) return true;
    }
  }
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

function mentionsPlace(reading: FrozenReading): boolean {
  if (reading.forum) return true;
  return (reading.circumstances ?? []).some((item) => item.forum || item.relation === "in" || item.relation === "at" || item.relation === "with" || item.relation === "where");
}

function asksFurther(question: Reading, decided: FrozenReading): boolean {
  const matter = decided.point?.matter;
  if (matter !== "further") return true;
  const shared = new Set([question.predicate?.lemma || "", ...question.objects.map((object) => object.head), question.subject?.head || ""]);
  const gates = (decided.circumstances ?? []).filter((item) => item.relation && (item.noun_phrases ?? []).some((phrase) => phrase.head));
  if (gates.length && gates.every((gate) => question.circumstances.some((item) => item.relation === gate.relation && overlapsHeads(headsOfCircumstance(gate), headsOfCircumstance(item))))) return true;
  const distinctive = readingHeads(decided).filter((head) => head !== decided.predicate?.lemma && ![...shared].some((item) => near(item, head)));
  return distinctive.length > 0 && distinctive.every((head) => readingHeads(question).some((got) => near(got, head)));
}

function pointsAgree(question: Reading, decided: FrozenReading, deontic: string): boolean {
  const stored = decided.modality || "none";
  const descriptive = deontic === "is" || deontic === "is_not";
  if (!descriptive && question.modality === "permission" && stored === "obligation") return false;
  if (question.point.type === "where" && !mentionsPlace(decided)) return false;
  if (!descriptive && question.modality === "obligation" && stored === "permission") return false;
  if (!descriptive && question.modality === "obligation" && stored === "prohibition" && question.point.type !== "when") return false;
  if (!asksFurther(question, decided)) return false;
  if (decided.point?.type === "whether" && question.point.type !== "whether") return false;
  return true;
}

function splitScene(tokens: Tok[]): Tok[][] {
  const parts: Tok[][] = [];
  let current: Tok[] = [];
  for (const tok of tokens) {
    if (COORDINATOR.has(tok.normal) && current.length) {
      parts.push(current);
      current = [];
      continue;
    }
    current.push(tok);
  }
  if (current.length) parts.push(current);
  return parts.length ? parts : [tokens];
}

function conditionStated(question: Reading, qual: Qualifying): boolean {
  if (!qual) return true;
  const pred = qual.predicate?.lemma || "";
  if (pred) {
    const predicates = [question.predicate?.lemma || "", ...question.circumstances.map((item) => item.predicate?.lemma || "")];
    return predicates.some((item) => near(item, pred) || near(item, pred.split(" ")[0] || ""));
  }
  const heads = (qual.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase)).filter((head) => head.length > 2);
  return heads.every((head) => readingHeads(question).some((got) => near(got, head)));
}

function clauseStates(question: Reading, qual: Qualifying): boolean {
  if (!qual?.predicate?.lemma || !question.predicate) return false;
  const qualVerb = qual.predicate.lemma.split(" ")[0] || "";
  if (!near(qualVerb, question.predicate.lemma) && qualVerb !== question.predicate.lemma) return false;
  const people = (qual.noun_phrases ?? []).map((phrase) => phrase.head).filter((head) => head.length > 2);
  if (!people.length) return true;
  return people.some((head) => near(head, question.subject?.head || "") || readingHeads(question).some((got) => near(got, head)));
}

function qualificationStated(question: Reading, qual: Qualifying): boolean {
  if (!qual) return true;
  return conditionStated(question, qual) || clauseStates(question, qual);
}

function actorAllows(question: Reading, row: FrozenRow): boolean {
  const actors = row.actors ?? [];
  if (!actors.length) return true;
  const performer = question.predicate?.voice === "passive" || question.predicate?.voice === "nominal" ? "" : question.subject?.head || "";
  let matched = false;
  let blocked = false;
  let performers = 0;
  for (const actor of actors) {
    const role = actor.role || actor.reading?.role;
    const qual = actor.qualifying_condition || actor.reading?.qualifying_condition || null;
    const excluded = Boolean(qual && (qual as { excluded?: boolean }).excluded);
    const stated = qualificationStated(question, qual);
    if (excluded && !stated) return false;
    if (role === "on_behalf" || role === ASKED_ROLE) continue;
    if (role === "acted_on") {
      if (qual && !stated) blocked = true;
      continue;
    }
    const head = actor.reading?.subject?.head || "";
    if (qual && !stated) {
      blocked = true;
      continue;
    }
    performers += 1;
    if (performer && near(head, performer)) matched = true;
  }
  const unnamed = question.predicate?.voice === "passive" || question.predicate?.voice === "nominal" || question.predicate?.voice === "existential";
  if (!performer) return !blocked && (unnamed || performers === 0);
  if (blocked && !matched) return false;
  if (matched || performers === 0) return true;
  return false;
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
  if (isKindOf(rowAct, asked, catalog.containing)) return true;
  if (isKindOf(asked, rowAct, catalog.containing)) {
    const bare = catalog.wholeForum;
    const askedWhole = catalog.terms.some((term) => term.actId === asked && term.forum === bare);
    const rowWhole = catalog.terms.some((term) => term.actId === rowAct && term.forum === bare);
    if (askedWhole && bare && !rowWhole) return false;
    return true;
  }
  const rowKind = catalog.voteKindByAct.get(rowAct);
  const askedKind = catalog.voteKindByAct.get(asked);
  const pair = rowKind ? catalog.actsByKind.get(rowKind) : undefined;
  return Boolean(rowKind && rowKind === askedKind && pair && pair.length === 2);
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

function firstReading(question: string): Reading {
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
  if (!frozen || !decided?.predicate) return false;
  if (!eligible(frozen.act_id, asked, catalog)) return false;
  return readings.some((reading) => decidesReading(reading, frozen, decided, catalog));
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
