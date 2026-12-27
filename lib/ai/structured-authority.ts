/**
 * Selector-on recovery from frozen structured readings.
 * The asking question is read from a frozen dependency tree.
 * Stored decides, settings, actors, inventory terms and aliases are not reparsed.
 * The module is reached only from the selector-on path.
 */
import { readFileSync } from "node:fs";
import { dutyCatalog, eventMarkers, limitingCondition, matchingOffice, officeLinks, officeWords, permissionMarkers, proceduralActorCatalog, sameLemma, storedPlaces, subsequentMarkers, surfaceMarkers } from "@/lib/ai/agent";
import { askedTokens } from "@/lib/ai/ask";
import { clauseRelation, prepareClauseRelations } from "@/lib/ai/clause-relation";
import { incidentalModifierKinds, incidentalRelations, inflectionOf, nominalVerb, proceduralActorHeads, proceduralActorPhrases } from "@/lib/ai/agent";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";

const INCIDENTAL_KIND = new Set<string>(incidentalModifierKinds);
const INCIDENTAL_RELATION = new Set<string>(incidentalRelations);
const STORED_PLACES = new Set<string>(storedPlaces);

export type Modifier = { lemma: string; kind: string; head?: string; modifiers?: Modifier[]; parts?: string[]; occurrence?: number };
export type NounPhrase = { text: string; head: string; modifiers: Modifier[]; parts?: string[] };
export type Predicate = { lemma: string; voice: string; polarity: string; tense: string; wrapper?: string; nominal?: string };
export type Circumstance = {
  relation: string;
  text?: string;
  predicate: Predicate | null;
  noun_phrases: NounPhrase[];
  forum: string | null;
  voteKind: string | null;
  voteClosed: boolean;
  occurring: boolean;
  inCourse?: boolean;
  distinguishing?: boolean;
  required?: boolean;
  modality?: string;
  unlisted?: boolean;
  /** Acts for which this occurrence is object-location, manner, or the act's own circumstance. */
  cleared?: string[];
  /** Token index of this occurrence's own noun. */
  occurrence?: number;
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
  complements?: string[];
  manner?: string[];
  outside?: boolean;
  opened?: boolean;
  agents?: string[];
  carried?: boolean;
  /** An extra forum from a where-clause or an attachment. It adds a contradiction and does not replace forum. */
  addedForum?: string | null;
  /** Question text is not in the committed dependency file. A supplied extra tree for a committed question stays off. */
  openForum?: boolean;
};

type Qualifying = {
  predicate?: Predicate | null;
  noun_phrases?: NounPhrase[];
  excluded?: boolean;
  condition?: string;
  satisfied_when?: string;
} | null;

type FrozenReading = {
  text?: string;
  predicate?: Predicate | null;
  subject?: NounPhrase | null;
  objects?: NounPhrase[];
  circumstances?: Circumstance[];
  forum?: string | null;
  forums?: string[] | null;
  admitted_by?: string[] | null;
  admitted_when?: string | null;
  admitted_points?: string[] | null;
  admitted_settings?: string[] | null;
  equivalent_forms?: string[] | null;
  point?: { type?: string; matter?: string; matter_text?: string | null };
  modality?: string;
  modality_negated?: boolean;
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
  catalog?: {
    vote_result_nouns?: string[];
    vote_bells?: string[];
    house_own_names?: string[];
    time_past?: string[];
    time_future?: string[];
    vote_state_closed?: string[];
    vote_state_not_occurring?: string[];
    vote_state_occurring?: string[];
    vote_state_perfect_occurring?: string[];
    committee_whole_forum_modifiers?: string[];
    house_own_election_modifiers?: string[];
    outside_election_markers?: string[];
    possessor_past_modifiers?: string[];
    interrogative_openers?: string[];
    time_relations?: string[];
    day_nouns?: string[];
    term_function_words?: string[];
    subordinate_markers?: string[];
    placement_words?: string[];
    occurrence_shells?: string[];
    interrogative_subjects?: string[];
    phrase_prepositions?: string[];
  };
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
const OBLIGATION_WRAP = new Set(["expect", "oblige", "require", "bind", "compel", "need", "duty", "incumbent", "have", "obligation"]);
const PERMISSION_WRAP = new Set(["able", "possible", "permit", "allow", "liberty"]);
const SIMULTANEOUS = new Set(["while", "whilst", "when", "whenever", "during", "in", "where", "as", "into"]);
const SUBSEQUENT = new Set(["after", "once", "following", "before", "until"]);
const CONDITIONAL = new Set(["if", "unless", "except", "provided", "providing", "supposing", "assuming"]);
const SCENE = new Set(["while", "whilst", "when", "whenever", "during", "in", "where", "after", "once", "following", "before", "until", "if", "unless", "except", "provided", "whenever"]);
const LIGHT = new Set(["be", "do"]);
const COMPLETIVE = new Set(["end", "conclude", "stop", "cease", "complete", "close", "fail", "approach"]);
const COMPLETION_PARTICLE = new Set(["out", "down", "up"]);
const RELATIVE = new Set(["who", "whose", "whom", "which", "whereof", "that"]);
const DETERMINER = new Set(["a", "an", "the", "this", "that", "these", "those", "any", "no", "each", "every", "its", "their", "his", "her", "our"]);
const KIND_POSSESSIVE = "possessive";

let authority: AuthorityFile | null = null;
const readingCache = new Map<string, Reading[]>();
const compoundNamed = new WeakSet<Reading>();
let nestedPlaces = false;


function loadAuthority(): AuthorityFile {
  if (authority) return authority;
  const url = new URL("structured-authority.json", import.meta.url);
  authority = JSON.parse(readFileSync(url, "utf8")) as AuthorityFile;
  return authority;
}

type ComplementLists = {
  agent: string[];
  means: string[];
  manner: string[];
  manner_heads?: string[];
  idiom?: { relation: string; head: string }[];
  place: string[];
  locative: string[];
  destination: string[];
  time: string[];
  purpose: string[];
  result: string[];
  citation: string[];
  instrument: string[];
  part: string[];
  demonstrative: string[];
  narrowing: string[];
  classing: string[];
  copula: string[];
  conflict: string[];
  measure: string[];
  duration: string[];
  open?: string[];
  possessor?: string[];
  direct?: string[];
  limit?: string[];
  gerund_adjunct?: string[];
  gerund_adjunct_when_head?: string[];
  gerund_adjunct_heads?: string[];
  gerund_selected?: { verb: string; relation: string }[];
  gerund_temporal_event?: string[];
  gerund_temporal_span?: string[];
  gerund_absence?: string[];
  gerund_time_heads?: string[];
  gerund_event_heads?: string[];
  gerund_absence_heads?: string[];
  gerund_with_adjunct_verbs?: string[];
  gerund_open_adjunct?: { verb: string; relation: string }[];
  gerund_complement_roles?: string[];
  gerund_place_attachments?: string[];
};

let complementLists: ComplementLists | null = null;

function complementCatalog(): ComplementLists {
  if (complementLists) return complementLists;
  const url = new URL("ordinary-complement.json", import.meta.url);
  complementLists = JSON.parse(readFileSync(url, "utf8")) as ComplementLists;
  return complementLists;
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

function catalogHas(group: Set<string>, lemma: string): boolean {
  if (!lemma) return false;
  if (group.has(lemma)) return true;
  for (const item of group) if (near(item, lemma)) return true;
  return false;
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

function splitWords(text: string): string[] {
  const words: string[] = [];
  let part = "";
  const keep = (character: string) => character.toLowerCase() !== character.toUpperCase() || character === "'" || character === "-" || character === "’";
  for (const character of text.toLowerCase()) {
    if (keep(character)) part += character === "’" ? "'" : character;
    else if (part) {
      words.push(part);
      part = "";
    }
  }
  if (part) words.push(part);
  return words.filter((word) => word !== "'" && word !== "-");
}

function reducedWord(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function wordNear(left: string, right: string): boolean {
  return near(left, right) || near(reducedWord(left), reducedWord(right)) || near(reducedWord(left), right) || near(left, reducedWord(right));
}

function isContentWord(word: string, catalog: Catalog): boolean {
  if (word.length < 3 || catalog.termFunctionWords.has(word) || DETERMINER.has(word)) return false;
  return true;
}

function termContent(term: TermEntry, catalog: Catalog): string[] {
  return splitWords(term.termText).filter((word) => isContentWord(word, catalog));
}

function wordPresent(word: string, words: string[]): boolean {
  return words.some((got) => wordNear(word, got));
}

function tokenForms(tok: DepToken): string[] {
  return [depLemma(tok), (tok.text || "").toLowerCase()];
}

function surfaceOf(tok: DepToken): string {
  return (tok.text || "").toLowerCase();
}

function markerName(tok: DepToken, catalog: Catalog): string {
  const surface = surfaceOf(tok);
  if (catalog.subordinateMarkers.has(surface)) return surface;
  return depLemma(tok);
}

function surroundingIntro(name: string, catalog: Catalog): boolean {
  return catalog.subordinateMarkers.has(name) && !catalog.placementWords.has(name) && !SUBSEQUENT.has(name) && name.length > 3;
}

function isOccurrence(tok: DepToken, catalog: Catalog): boolean {
  return catalog.occurrenceShells.has(depLemma(tok)) || catalog.occurrenceShells.has(surfaceOf(tok));
}

function storedNominal(tok: DepToken, catalog: Catalog): string | null {
  const lemma = depLemma(tok);
  const surface = surfaceOf(tok);
  for (const term of catalog.terms) {
    if (!term.nominal || term.nominal === term.predicate) continue;
    if (!term.termText.toLowerCase().startsWith(term.nominal)) continue;
    if (term.nominal === lemma || term.nominal === surface) return term.predicate;
  }
  return null;
}

let regionCache: { tokens: DepToken[]; regions: Map<number, string> } | null = null;

function regionOf(tokens: DepToken[], catalog: Catalog): Map<number, string> {
  if (regionCache && regionCache.tokens === tokens) return regionCache.regions;
  const out = new Map<number, string>();
  const markAll = (head: number, name: string) => {
    for (const id of subtreeIds(tokens, head)) if (!out.has(id)) out.set(id, name);
  };
  const release = (head: number) => {
    for (const id of subtreeIds(tokens, head)) out.delete(id);
  };
  const root = tokens.find((item) => item.dep === "ROOT" || item.head === item.i);
  for (const tok of tokens) {
    const name = markerName(tok, catalog);
    if (tok.dep === "advcl") {
      const mark = depKids(tokens, tok.i).find((child) => child.dep === "mark");
      const lemma = mark ? markerName(mark, catalog) : clauseMark(tokens, tok);
      if (catalog.subordinateMarkers.has(lemma)) {
        if (lemma.length === 2 && !CONDITIONAL.has(lemma)) {
          const hasSubject = depKids(tokens, tok.i).some((child) => child.dep === "nsubj" || child.dep === "nsubjpass");
          if (!hasSubject) continue;
        }
        markAll(tok.i, lemma);
      }
    }
    if (surroundingIntro(name, catalog) && tok.dep === "prep") {
      const fronted = tok.i === 0 || tokens.slice(0, tok.i).every((item) => item.pos === "PUNCT");
      if (fronted) markAll(tok.i, name);
      else if (name.length < 7 && !catalog.subordinateMarkers.has(depLemma(tok))) {
        for (const item of tokens) if (item.i >= tok.i) out.set(item.i, name);
      } else markAll(tok.i, name);
    }
    if (surroundingIntro(name, catalog) && root && tok.i === root.i) {
      if (name.length >= 8) {
        for (const item of tokens) {
          if (item.i < root.i) out.delete(item.i);
          else out.set(item.i, name);
        }
      } else {
        out.set(tok.i, name);
        for (const child of depKids(tokens, tok.i)) {
          if (child.i > tok.i && (child.dep === "pobj" || child.dep === "pcomp" || child.dep === "ccomp" || child.dep === "nsubj")) markAll(child.i, name);
        }
      }
    }
    if (surroundingIntro(name, catalog) && name.length < 7 && !catalog.subordinateMarkers.has(depLemma(tok)) && clausalSubject(tok.dep) && root && root.i > tok.i) {
      for (const item of tokens) if (item.i >= tok.i) out.set(item.i, name);
    }
    if (catalog.subordinateMarkers.has(name) && tok.pos === "NOUN" && catalog.phrasePrepositions.has(depLemma(tokens[tok.head] || tok))) {
      const host = tokens[tok.head];
      if (host && root && root.i > tok.i) {
        for (const item of tokens) if (item.i >= host.i) out.set(item.i, name);
      }
    }
  }
  if (root) {
    const front = depKids(tokens, root.i).find((child) => (child.dep === "mark" || child.dep === "advmod") && catalog.subordinateMarkers.has(markerName(child, catalog)) && child.i < root.i);
    const frontPrep = depKids(tokens, root.i).find((child) => child.dep === "prep" && surroundingIntro(markerName(child, catalog), catalog) && markerName(child, catalog).length >= 8 && child.i < root.i);
    const rootName = markerName(root, catalog);
    if (surroundingIntro(rootName, catalog) && rootName.length >= 8) {
      for (const item of tokens) {
        if (item.i < root.i) out.delete(item.i);
        else out.set(item.i, rootName);
      }
    } else if (front || frontPrep) {
      const name = front ? markerName(front, catalog) : markerName(frontPrep!, catalog);
      const later = tokens.filter((item) => item.i > root.i && (catalog.predicates.has(depLemma(item)) || isOccurrence(item, catalog) || storedNominal(item, catalog)) && (item.dep === "ccomp" || item.dep === "relcl" || clausalSubject(item.dep) || askingLead(tokens, item, catalog)));
      if (later.length) {
        const askingIds = new Set<number>();
        for (const item of later) for (const id of subtreeIds(tokens, item.i)) askingIds.add(id);
        for (const id of subtreeIds(tokens, root.i)) if (!askingIds.has(id) && !out.has(id)) out.set(id, name);
      }
    }
  }
  for (const tok of tokens) {
    if (!out.has(tok.i)) continue;
    if (!(catalog.predicates.has(depLemma(tok)) || isOccurrence(tok, catalog) || storedNominal(tok, catalog))) continue;
    const lead = depKids(tokens, tok.i).find((child) => child.pos === "PRON" && catalog.interrogativeSubjects.has(depLemma(child)));
    if (lead && (tok.dep === "ccomp" || tok.dep === "relcl" || tok.dep === "advcl")) release(tok.i);
  }
  regionCache = { tokens, regions: out };
  return out;
}

function clausalSubject(dep: string): boolean {
  const tail = "nsubj".slice(1);
  return dep.length === 5 && dep !== "nsubj" && dep.endsWith(tail);
}

function askingLead(tokens: DepToken[], tok: DepToken, catalog: Catalog): boolean {
  return depKids(tokens, tok.i).some((child) => catalog.interrogativeSubjects.has(depLemma(child)) && child.i < tok.i && child.pos === "PRON")
    || depKids(tokens, tok.i).some((child) => child.dep === "aux" && LIGHT.has(depLemma(child)) && depLemma(child) !== "be");
}

function inSubordinate(tokens: DepToken[], tok: DepToken, catalog: Catalog): boolean {
  return regionOf(tokens, catalog).has(tok.i);
}

function subtreeIds(tokens: DepToken[], head: number): Set<number> {
  const ids = new Set<number>();
  const walk = (index: number) => {
    if (ids.has(index)) return;
    ids.add(index);
    for (const child of tokens) if (child.head === index && child.i !== index) walk(child.i);
  };
  walk(head);
  return ids;
}

function clauseWords(tokens: DepToken[], catalog: Catalog): { asking: string[]; outsideSubject: string[] } {
  const root = tokens.find((tok) => tok.dep === "ROOT") ?? tokens.find((tok) => tok.head === tok.i) ?? tokens[0];
  const subject = root ? depKids(tokens, root.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass") : undefined;
  const subjectIds = subject ? subtreeIds(tokens, subject.i) : new Set<number>();
  const asking: string[] = [];
  const outsideSubject: string[] = [];
  for (const tok of tokens) {
    const forms = tokenForms(tok).filter((form) => isContentWord(form, catalog));
    if (!subjectIds.has(tok.i)) outsideSubject.push(...forms);
    if (!inSubordinate(tokens, tok, catalog)) asking.push(...forms);
  }
  return { asking, outsideSubject };
}


type Catalog = {
  predicates: Set<string>;
  terms: TermEntry[];
  containing: Map<string, string>;
  forumByHead: Map<string, Pattern[]>;
  voteByHead: Map<string, Pattern[]>;
  actorHeads: Set<string>;
  proceduralActors: Set<string>;
  proceduralPhrases: string[][];
  officeLinks: string[][];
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
  lexicon: Set<string>;
  bells: Set<string>;
  houseNames: Set<string>;
  houseOwnNames: string[];
  timePast: Set<string>;
  timeFuture: Set<string>;
  closedState: Set<string>;
  notOccurring: Set<string>;
  occurringState: Set<string>;
  perfectOccurring: Set<string>;
  committeeWholeModifiers: Set<string>;
  houseElectionModifiers: Set<string>;
  outsideMarkers: Set<string>;
  possessorPast: Set<string>;
  interrogativeOpeners: Set<string>;
  timeRelations: Set<string>;
  dayNouns: Set<string>;
  termFunctionWords: Set<string>;
  subordinateMarkers: Set<string>;
  placementWords: Set<string>;
  occurrenceShells: Set<string>;
  interrogativeSubjects: Set<string>;
  phrasePrepositions: Set<string>;
  electionHeads: Set<string>;
  electionActors: Set<string>;
  ownModifiers: Set<string>;
};

type TermEntry = {
  actId: string;
  source: string;
  predicate: string;
  voice: string;
  subject: NounPhrase | null;
  objects: NounPhrase[];
  circumstances: Circumstance[];
  forum: string | null;
  voteKind: string | null;
  specificity: number;
  termText: string;
  nominal: string;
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
      addPattern(voteByHead, object, reading.forum ?? null, voteCarried(object, reading.voteKind ?? null));
      const modifierHead = (modifier: { head?: string; lemma?: string }) => modifier.head || modifier.lemma || "";
      if (object.modifiers?.some((modifier) => modifierHead(modifier) === voteHead)) resultHeads.add(object.head);
    }
    for (const circumstance of reading.circumstances ?? []) {
      if (!circumstance.forum) continue;
      for (const phrase of circumstance.noun_phrases ?? []) {
        addPattern(forumByHead, phrase, circumstance.forum, null);
        addPattern(voteByHead, phrase, null, voteCarried(phrase, circumstance.voteKind ?? reading.voteKind ?? null));
      }
    }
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
      subject: reading.subject ?? null,
      objects: reading.objects ?? [],
      circumstances: (reading.circumstances ?? []) as Circumstance[],
      forum: reading.forum ?? null,
      voteKind: reading.voteKind ?? null,
      specificity,
      termText: item.term,
      nominal: reading.predicate?.nominal || "",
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
  for (const noun of file.catalog?.vote_result_nouns ?? []) resultHeads.add(noun);
  const bells = new Set(file.catalog?.vote_bells ?? []);
  const houseOwnNames = file.catalog?.house_own_names ?? [];
  const houseNames = new Set<string>();
  for (const name of file.catalog?.house_own_names ?? []) {
    let part = "";
    const keep = (character: string) => {
      const code = character.charCodeAt(0);
      return (code >= 97 && code <= 122) || "āēīōū".includes(character);
    };
    for (const character of name.toLowerCase()) {
      if (keep(character)) part += character;
      else {
        if (part.length > 1) houseNames.add(part);
        part = "";
      }
    }
    if (part.length > 1) houseNames.add(part);
  }
  const listed = (values: string[] | undefined) => new Set(values ?? []);
  const timePast = listed(file.catalog?.time_past);
  const timeFuture = listed(file.catalog?.time_future);
  const closedState = listed(file.catalog?.vote_state_closed);
  const notOccurring = listed(file.catalog?.vote_state_not_occurring);
  const occurringState = listed(file.catalog?.vote_state_occurring);
  const perfectOccurring = listed(file.catalog?.vote_state_perfect_occurring);
  const committeeWholeModifiers = listed(file.catalog?.committee_whole_forum_modifiers);
  const houseElectionModifiers = listed(file.catalog?.house_own_election_modifiers);
  const outsideMarkers = listed(file.catalog?.outside_election_markers);
  const possessorPast = listed(file.catalog?.possessor_past_modifiers);
  const interrogativeOpeners = listed(file.catalog?.interrogative_openers);
  const timeRelations = listed(file.catalog?.time_relations);
  const dayNouns = listed(file.catalog?.day_nouns);
  const termFunctionWords = listed(file.catalog?.term_function_words);
  const subordinateMarkers = listed(file.catalog?.subordinate_markers);
  const placementWords = listed(file.catalog?.placement_words);
  const occurrenceShells = listed(file.catalog?.occurrence_shells);
  const interrogativeSubjects = listed(file.catalog?.interrogative_subjects);
  const phrasePrepositions = listed(file.catalog?.phrase_prepositions);
  const lexicon = new Set<string>();
  const remember = (phrase: NounPhrase | null | undefined) => {
    if (!phrase?.head) return;
    lexicon.add(phrase.head);
    for (const modifier of phrase.modifiers ?? []) if (modifier.lemma) lexicon.add(modifier.lemma);
  };
  for (const term of terms) {
    for (const object of term.objects) remember(object);
    for (const circumstance of term.circumstances) for (const phrase of circumstance.noun_phrases ?? []) remember(phrase);
  }
  for (const row of file.stored) {
    const readings = [row.decides?.reading, row.setting?.reading, ...(row.actors ?? []).map((actor) => actor.reading)];
    for (const reading of readings) {
      if (!reading) continue;
      remember(reading.subject);
      for (const object of reading.objects ?? []) remember(object);
      for (const circumstance of reading.circumstances ?? []) for (const phrase of circumstance.noun_phrases ?? []) remember(phrase);
    }
  }
  const electionHeads = new Set<string>();
  const electionActors = new Set<string>();
  const ownModifiers = new Set(houseElectionModifiers);
  const bareSpeaker = (term: TermEntry) => term.objects.find((object) => actorHeads.has(object.head) && object.modifiers.length === 0)?.head || "";
  const speakerAct = terms.find((term) => {
    const speaker = bareSpeaker(term);
    if (!speaker) return false;
    return terms.some((other) => other.actId === term.actId && [...other.objects, ...other.circumstances.flatMap((item) => item.noun_phrases ?? [])].some((phrase) => phrase.head !== speaker && (phrase.modifiers ?? []).some((modifier) => modifier.lemma === speaker)));
  });
  const speaker = speakerAct ? bareSpeaker(speakerAct) : "";
  if (speaker) electionActors.add(speaker);
  if (speakerAct && speaker) {
    for (const term of terms) {
      if (term.actId !== speakerAct.actId) continue;
      for (const phrase of [...term.objects, ...term.circumstances.flatMap((item) => item.noun_phrases ?? [])]) {
        if (phrase.head && phrase.head !== speaker && (phrase.modifiers ?? []).some((modifier) => modifier.lemma === speaker)) electionHeads.add(phrase.head);
      }
    }
  }
  const proceduralActors = new Set<string>(proceduralActorCatalog.heads);
  const proceduralPhrases = proceduralActorCatalog.phrases.map((phrase) => [...phrase]);
  const officeLinkList = officeLinks.map((item) => [...item]);
  catalogCache = {
    predicates, terms, containing, forumByHead, voteByHead, actorHeads, proceduralActors, proceduralPhrases, officeLinks: officeLinkList, objectHeads, voteKindByAct,
    rowsByKey, rowsById, keyIndex: file.key_index, restricting, otherProceeding, resultHeads,
    genericVote, voteHead, nounLemmas, rowsByAct, actsByKind, wholeForum: null, lexicon, bells, houseNames, houseOwnNames,
    timePast, timeFuture, closedState, notOccurring, occurringState, perfectOccurring,
    committeeWholeModifiers, houseElectionModifiers, outsideMarkers, possessorPast, interrogativeOpeners, timeRelations, dayNouns, termFunctionWords, subordinateMarkers, placementWords, occurrenceShells, interrogativeSubjects, phrasePrepositions,
    electionHeads, electionActors, ownModifiers,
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
  const whole = catalog.wholeForum;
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
    const wholeFit = pool.filter((pattern) => pattern.forum === whole && subset(pattern.modifiers, contentModifiers(phrase))).sort((left, right) => right.modifiers.length - left.modifiers.length);
    if (wholeFit.length && (!specific[0] || wholeFit[0].modifiers.length >= specific[0].modifiers.length)) return whole;
    if (specific[0]?.forum) return specific[0].forum;
    if (outside.length) {
      const other = [...catalog.forumByHead.values()].flat().find((pattern) => pattern.forum && pattern.forum !== whole)?.forum;
      return pool.find((pattern) => pattern.forum !== whole)?.forum ?? other ?? null;
    }
  }
  const best = bestPattern(pool, phrase);
  return best?.forum ?? null;
}

function voteOfPhrase(phrase: NounPhrase, catalog: Catalog): string | null {
  const direct = (catalog.voteByHead.get(phrase.head) ?? []).filter((pattern) => pattern.voteKind);
  const pool = direct.length ? direct : [...catalog.voteByHead.entries()].filter(([head]) => near(head, phrase.head)).flatMap(([, patterns]) => patterns).filter((pattern) => pattern.voteKind);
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
  const bare = catalog.wholeForum;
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



const COPULA_FORM = new Set(["be", "been", "is", "are", "was", "were", "being"]);
const FINITE_COPULA = new Set(["is", "are", "was", "were"]);














type DepToken = { i: number; text: string; lemma: string; pos: string; tag: string; dep: string; head: number; morph: string };

const QUESTION_DEPENDENCIES_EXTRA = "OPEN_ORDER_QUESTION_DEPENDENCIES_EXTRA";

let dependencyCache: Map<string, DepToken[]> | null = null;
let extraDependencyPath = "";
let extraDependencyCache: Map<string, DepToken[]> | null = null;
const parsedCache = new Map<string, DepToken[]>();

function readDependencyFile(source: URL | string): Map<string, DepToken[]> {
  const file = JSON.parse(readFileSync(source, "utf8")) as { questions: { question: string; tokens: DepToken[] }[] };
  return new Map(file.questions.map((item) => [item.question, item.tokens]));
}

function committedDependencies(): Map<string, DepToken[]> {
  if (!dependencyCache) dependencyCache = readDependencyFile(new URL("question-dependencies.json", import.meta.url));
  return dependencyCache;
}

function loadDependencies(): Map<string, DepToken[]> {
  const committed = committedDependencies();
  const extraPath = process.env[QUESTION_DEPENDENCIES_EXTRA];
  if (!extraPath || process.env.OPEN_ORDER_AUTHORITY_RECOVERY !== "1") return committed;
  if (extraPath !== extraDependencyPath) {
    extraDependencyPath = extraPath;
    extraDependencyCache = readDependencyFile(extraPath);
  }
  const merged = new Map(committed);
  for (const [question, tokens] of extraDependencyCache ?? []) merged.set(question, tokens);
  return merged;
}

function questionTokens(text: string): DepToken[] | undefined {
  const stored = loadDependencies().get(text);
  if (stored) return stored;
  if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY !== "1") return undefined;
  const cached = parsedCache.get(text);
  if (cached) return cached;
  const parsed = askedTokens(text);
  if (!parsed) return undefined;
  parsedCache.set(text, parsed);
  return parsed;
}

function depLemma(tok: DepToken): string {
  return (tok.lemma || tok.text || "").toLowerCase();
}

function depKids(tokens: DepToken[], head: number): DepToken[] {
  return tokens.filter((tok) => tok.head === head && tok.i !== head);
}

function depPhrase(tokens: DepToken[], head: DepToken, path: ReadonlySet<number> = new Set()): NounPhrase {
  const modifiers: Modifier[] = [];
  const walked = new Set(path);
  walked.add(head.i);
  for (const child of depKids(tokens, head.i)) {
    if ((child.dep === "amod" || child.dep === "compound" || child.dep === "nummod" || child.dep === "nmod") && !PERMISSION_WRAP.has(depLemma(child)) && !PERMISSION.has(depLemma(child)) && !OBLIGATION.has(depLemma(child)) && !FUTURE.has(depLemma(child))) {
      const kind = child.dep === "nummod" ? "numeral" : child.dep === "amod" ? "adjective" : "nominal";
      pushModifier(modifiers, kind, depLemma(child));
      const surface = (child.text || "").toLowerCase();
      const pastParticiple = child.dep === "amod" && surface !== depLemma(child) && (child.tag === "VBN" || (child.morph.includes("Part") && child.morph.includes("Past")));
      if (pastParticiple && !catalogCache?.predicates.has(depLemma(child))) modifiers.push({ lemma: surface, kind, head: depLemma(child) });
      if (child.dep === "amod") {
        const particle = depKids(tokens, child.i).find((tok) => tok.dep === "prt");
        if (particle) pushModifier(modifiers, "adjective", depLemma(particle));
      }
      if (child.dep === "compound") {
        for (const nested of depKids(tokens, child.i)) {
          if (nested.dep !== "compound" && nested.dep !== "amod") continue;
          pushModifier(modifiers, "nominal", depLemma(nested));
          pushModifier(modifiers, "nominal", `${depLemma(nested)}-${depLemma(child)}`);
        }
      }
    }
    if (child.dep === "poss" && child.pos !== "PRON" && catalogCache) {
      const possessor = depLemma(child);
      const surface = (child.text || "").toLowerCase();
      const stored = catalogCache.terms.some((term) => term.objects.some((object) => near(object.head, depLemma(head)) && object.modifiers.some((modifier) => modifier.kind === "possessive" && (near(modifier.lemma, possessor) || near(modifier.lemma, `${possessor}'s`) || near(modifier.lemma, surface)))));
      if (stored) {
        pushModifier(modifiers, "possessive", possessor);
        pushModifier(modifiers, "possessive", `${possessor}'s`);
        pushModifier(modifiers, "possessive", surface);
      }
    }
    if (child.dep === "prep" && phraseAttachment(depLemma(child))) {
      const object = depKids(tokens, child.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp");
      if (object && !walked.has(object.i) && !walked.has(child.i)) {
        walked.add(child.i);
        const nested = depPhrase(tokens, object, walked);
        walked.delete(child.i);
        const attachment = { lemma: nested.head, kind: depLemma(child), modifiers: nested.modifiers, parts: nested.parts, occurrence: object.i };
        modifiers.push(attachment);
        if (nestedPlaces) {
          for (const modifier of nested.modifiers) if (!modifiers.includes(modifier)) modifiers.push(modifier);
        } else {
          for (const modifier of nested.modifiers) pushModifier(modifiers, modifier.kind, modifier.lemma);
        }
      }
    }
  }
  return { text: head.text, head: depLemma(head), modifiers, parts: orderedParts(tokens, head) };
}

function wraps(tok: DepToken): boolean {
  if (!OBLIGATION_WRAP.has(depLemma(tok))) return false;
  return !(depLemma(tok) === "have" && (tok.dep === "aux" || tok.pos === "AUX"));
}

function depModal(tokens: DepToken[], head: number): boolean {
  return depKids(tokens, head).some((tok) => (tok.dep === "aux" || tok.dep === "dep") && (tok.pos === "AUX" || PERMISSION.has(depLemma(tok)) || OBLIGATION.has(depLemma(tok))));
}

function clauseMark(tokens: DepToken[], head: DepToken): string {
  const mark = depKids(tokens, head.i).find((tok) => tok.dep === "mark");
  if (mark) return depLemma(mark);
  const adverb = depKids(tokens, head.i).find((tok) => tok.dep === "advmod" && SIMULTANEOUS.has(depLemma(tok)));
  return adverb ? depLemma(adverb) : "";
}

function markedTime(tokens: DepToken[], tok: DepToken, catalog: Catalog): string | null {
  if (depKids(tokens, tok.i).some((child) => depLemma(child) === "how")) return null;
  if (catalogHas(catalog.timePast, depLemma(tok))) return "past";
  if (catalogHas(catalog.timeFuture, depLemma(tok))) return "future";
  return null;
}

function clauseTense(tokens: DepToken[], head: DepToken, catalog: Catalog, auxiliariesCount = true): string {
  if (head.morph.includes("Past") && (head.morph.includes("Fin") || head.pos === "AUX")) return "past";
  const auxiliaries = depKids(tokens, head.i).filter((tok) => tok.dep === "aux" || tok.dep === "auxpass");
  if (auxiliaries.some((tok) => depLemma(tok) === "have") && head.morph.includes("Part")) return "past";
  if (auxiliariesCount) {
    const finite = auxiliaries.find((tok) => tok.morph.includes("Fin") || tok.morph.includes("Ind") || tok.pos === "AUX");
    if (finite && finite.morph.includes("Past") && depLemma(finite) !== "have") return "past";
    if (auxiliaries.some((tok) => FUTURE.has(depLemma(tok)) && depLemma(tok) !== "would")) return "future";
    if (depKids(tokens, head.i).some((tok) => tok.dep === "xcomp" && depKids(tokens, tok.i).some((child) => child.dep === "aux"))) return "future";
  }
  for (const tok of depKids(tokens, head.i)) {
    if (tok.dep !== "npadvmod" && tok.dep !== "advmod" && tok.dep !== "nmod") continue;
    const direct = markedTime(tokens, tok, catalog);
    if (direct) return direct;
    for (const modifier of depKids(tokens, tok.i)) {
      if (modifier.dep !== "amod" && modifier.dep !== "compound" && modifier.dep !== "advmod") continue;
      const nested = markedTime(tokens, modifier, catalog);
      if (nested) return nested;
    }
  }
  return "present";
}

function clauseNegative(tokens: DepToken[], head: DepToken): boolean {
  if (depKids(tokens, head.i).some((tok) => tok.dep === "neg" || depKids(tokens, tok.i).some((child) => child.dep === "neg"))) return true;
  return depKids(tokens, head.i).some((tok) => depKids(tokens, tok.i).some((child) => child.dep === "det" && depLemma(child) === "no"));
}

function clauseModality(tokens: DepToken[], head: DepToken): string {
  if (OBLIGATION.has(depLemma(head))) return "obligation";
  const auxiliary = depKids(tokens, head.i).find((tok) => tok.dep === "aux" && (PERMISSION.has(depLemma(tok)) || OBLIGATION.has(depLemma(tok))));
  if (!auxiliary) return "none";
  return PERMISSION.has(depLemma(auxiliary)) ? "permission" : "obligation";
}

function reaches(tokens: DepToken[], tok: DepToken, root: DepToken): boolean {
  let cursor: DepToken | undefined = tok;
  const seen = new Set<number>();
  while (cursor && !seen.has(cursor.i)) {
    if (cursor.i === root.i) return true;
    seen.add(cursor.i);
    if (cursor.head === cursor.i) return false;
    cursor = tokens[cursor.head];
  }
  return false;
}

function nominalAct(tokens: DepToken[], host: DepToken, catalog: Catalog): DepToken | undefined {
  const subject = depKids(tokens, host.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
  if (!subject || (subject.pos !== "NOUN" && subject.pos !== "PROPN")) return undefined;
  if (!catalog.predicates.has(depLemma(subject))) return undefined;
  const prep = depKids(tokens, subject.i).find((tok) => tok.dep === "prep" && depLemma(tok) !== "of");
  const object = prep ? depKids(tokens, prep.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp") : undefined;
  if (!object || object.pos === "VERB") return undefined;
  return subject;
}

function depPredicate(tokens: DepToken[], root: DepToken, catalog: Catalog): DepToken {
  const particle = depKids(tokens, root.i).find((tok) => tok.dep === "prt");
  if (particle && catalog.predicates.has(`${depLemma(root)} ${depLemma(particle)}`)) return { ...root, lemma: `${depLemma(root)} ${depLemma(particle)}` };
  const permissionHost = tokens.find((tok) => PERMISSION_WRAP.has(depLemma(tok)));
  const permissionVerb = permissionHost ? depKids(tokens, permissionHost.i).find((tok) => tok.dep === "xcomp" && catalog.predicates.has(depLemma(tok))) : undefined;
  if (permissionVerb) return permissionVerb;
  if (root.pos === "ADJ" && depKids(tokens, root.i).some((tok) => depLemma(tok) === "be")) {
    const nominal = nominalAct(tokens, root, catalog);
    if (nominal) return nominal;
  }
  if (depLemma(root) === "be" || root.pos === "AUX") {
    const carried = depKids(tokens, root.i).find((tok) => (tok.dep === "attr" || tok.dep === "acomp") && wraps(tok));
    const infinitive = depKids(tokens, root.i).find((tok) => tok.dep === "xcomp" && catalog.predicates.has(depLemma(tok)));
    const permission = tokens.some((tok) => PERMISSION_WRAP.has(depLemma(tok)) && reaches(tokens, tok, root));
    if (infinitive && (carried || permission)) return infinitive;
    if (depLemma(root) === "be") {
      const attributeNoun = depKids(tokens, root.i).find((tok) => (tok.dep === "attr" || tok.dep === "acomp") && (tok.pos === "NOUN" || tok.pos === "PROPN"));
      const nominal = attributeNoun ? undefined : nominalAct(tokens, root, catalog);
      if (nominal) return nominal;
    }
    const attribute = depKids(tokens, root.i).find((tok) => tok.dep === "attr" || tok.dep === "acomp");
    const fromAttribute = attribute ? deverbal(depLemma(attribute), catalog.predicates) : null;
    const existential = depKids(tokens, root.i).some((tok) => tok.dep === "expl" || depLemma(tok) === "there");
    if (attribute && fromAttribute && !existential) return { ...attribute, lemma: fromAttribute, pos: "VERB" };
    const subject = depKids(tokens, root.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
    const recoveryOn = process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1";
    if (recoveryOn) {
      const complement = depKids(tokens, root.i).find((tok) => tok.dep === "ccomp" && catalog.predicates.has(depLemma(tok)));
      if (complement) return complement;
    }
    const clause = subject ? depKids(tokens, subject.i).find((tok) => {
      if ((recoveryOn ? tok.dep === "acl" || tok.dep === "relcl" : tok.dep === "relcl" || tok.dep === "acl") && catalog.predicates.has(depLemma(tok)) && !OBLIGATION_WRAP.has(depLemma(tok)) && !PERMISSION_WRAP.has(depLemma(tok))) {
        if (recoveryOn && tok.dep === "relcl") {
          const pronoun = depKids(tokens, tok.i).some((child) => (child.dep === "nsubj" || child.dep === "nsubjpass" || child.dep === "mark") && (depLemma(child) === "that" || depLemma(child) === "which" || depLemma(child) === "who" || depLemma(child) === "whom"));
          if (pronoun) return false;
        }
        return true;
      }
      return false;
    }) : undefined;
    if (clause) return clause;
    const named = subject ? deverbal(depLemma(subject), catalog.predicates) : null;
    if (named) return { ...root, lemma: named, pos: "VERB" };
  }
  if (OBLIGATION.has(depLemma(root)) || ((depLemma(root) === "be" || root.pos === "AUX") && depKids(tokens, root.i).some((tok) => tok.dep === "aux" && OBLIGATION.has(depLemma(tok))))) {
    const complement = depKids(tokens, root.i).find((tok) => tok.dep === "ccomp" && catalog.predicates.has(depLemma(tok)));
    if (complement) return complement;
  }
  const wrapped = tokens.find((tok) => wraps(tok) && depKids(tokens, tok.i).some((child) => child.dep === "xcomp" || child.dep === "acl"));
  const wrappedInner = wrapped ? depKids(tokens, wrapped.i).find((tok) => tok.dep === "xcomp" || tok.dep === "acl") : undefined;
  if (wrappedInner && wrappedInner.i !== root.i && catalog.predicates.has(depLemma(wrappedInner))) return wrappedInner;
  if (root.pos === "NOUN" && depModal(tokens, root.i)) {
    const attached = depKids(tokens, root.i).find((tok) => tok.dep === "amod" && catalog.predicates.has(depLemma(tok)));
    if (attached) return depPredicate(tokens, attached, catalog);
    if (catalog.predicates.has(depLemma(root))) return root;
  }
  const motion = depKids(tokens, root.i).filter((tok) => tok.dep === "dobj" || tok.dep === "appos" || tok.dep === "obj").find((tok) => depKids(tokens, tok.i).some((child) => child.dep === "acl" || child.dep === "xcomp"));
  const infinitive = motion ? depKids(tokens, motion.i).find((tok) => (tok.dep === "acl" || tok.dep === "xcomp") && catalog.predicates.has(depLemma(tok))) : undefined;
  if (infinitive && infinitive.i !== root.i) {
    const rootLemma = depLemma(root);
    const continued = catalog.predicates.has(rootLemma) && catalog.terms.some((term) => near(term.predicate, rootLemma) && termContent(term, catalog).some((word) => wordNear(word, depLemma(infinitive))));
    if (!continued) return infinitive;
    return root;
  }
  const mark = clauseMark(tokens, root);
  if ((SIMULTANEOUS.has(mark) || CONDITIONAL.has(mark)) && !catalog.predicates.has(depLemma(root))) {
    const following = tokens.find((tok) => tok.i > root.i && tok.i !== root.i && catalog.predicates.has(depLemma(tok)) && tok.dep !== "conj" && tok.dep !== "advcl");
    if (following) return following;
  }
  if ((SIMULTANEOUS.has(mark) || CONDITIONAL.has(mark)) && catalog.predicates.has(depLemma(root))) {
    const following = tokens.find((tok) => tok.i > root.i && catalog.predicates.has(depLemma(tok)) && tok.dep === "relcl");
    if (following) return following;
  }
  if (!catalog.predicates.has(depLemma(root))) {
    const subject = depKids(tokens, root.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
    const inner = subject ? depKids(tokens, subject.i).find((tok) => (tok.dep === "relcl" || tok.dep === "acl" || tok.dep === "amod") && catalog.predicates.has(depLemma(tok))) : undefined;
    if (inner) return inner;
    const subjectNamed = subject ? deverbal(depLemma(subject), catalog.predicates) : null;
    if (subjectNamed) return { ...root, lemma: subjectNamed, pos: "VERB" };
    const attribute = depKids(tokens, root.i).find((tok) => tok.dep === "attr" || tok.dep === "acomp");
    const named = attribute ? deverbal(depLemma(attribute), catalog.predicates) : null;
    const there = depKids(tokens, root.i).some((tok) => tok.dep === "expl" || depLemma(tok) === "there");
    if (named && !there) return { ...attribute!, lemma: named, pos: "VERB" };
    const scene = depKids(tokens, root.i).find((tok) => tok.dep === "advcl" && CONDITIONAL.has(clauseMark(tokens, tok)) && catalog.predicates.has(depLemma(tok)));
    if (scene) return scene;
    const predicateObject = tokens.find((tok) => tok.dep === "oprd" && catalog.predicates.has(depLemma(tok)));
    if (predicateObject) return predicateObject;
    const complement = depKids(tokens, root.i).find((tok) => tok.dep === "ccomp");
    const complementSubject = complement ? depKids(tokens, complement.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass") : undefined;
    const complementNamed = complementSubject ? deverbal(depLemma(complementSubject), catalog.predicates) : null;
    if (complement && complementNamed) return { ...complement, lemma: complementNamed, pos: "VERB" };
  }
  if (root.pos !== "VERB" && root.pos !== "AUX" && root.pos !== "NOUN") {
    const clause = tokens.find((tok) => (tok.dep === "relcl" || tok.dep === "advcl") && catalog.predicates.has(depLemma(tok)));
    if (clause) return clause;
  }
  const buried = buriedAct(tokens, root, catalog);
  if (buried) return buried;
  return root;
}

function actBearing(tokens: DepToken[], tok: DepToken, catalog: Catalog): DepToken | null {
  const nominal = storedNominal(tok, catalog);
  if (nominal && (tok.pos === "NOUN" || tok.pos === "PROPN")) return { ...tok, lemma: nominal, pos: "VERB" };
  if ((tok.pos === "VERB" || tok.pos === "AUX") && catalog.predicates.has(depLemma(tok)) && !isOccurrence(tok, catalog) && depLemma(tok) !== "be" && depLemma(tok) !== "do") return tok;
  return null;
}

function underOtherPrep(tokens: DepToken[], tok: DepToken): boolean {
  const host = tokens[tok.head];
  return Boolean(host && host.i !== tok.i && host.dep === "prep" && depLemma(host) !== "to");
}

function buriedAct(tokens: DepToken[], root: DepToken, catalog: Catalog): DepToken | null {
  const sentenceRoot = tokens.find((item) => item.dep === "ROOT" || item.head === item.i);
  if (!sentenceRoot || sentenceRoot.i !== root.i) return null;
  const regions = regionOf(tokens, catalog);
  const rootWeak = depLemma(root) === "be" || root.pos === "AUX" || isOccurrence(root, catalog) || !catalog.predicates.has(depLemma(root)) || regions.has(root.i);
  if (!rootWeak) return null;
  if (depLemma(root) === "be" || root.pos === "AUX") {
    const attr = depKids(tokens, root.i).find((tok) => (tok.dep === "attr" || tok.dep === "acomp") && (tok.pos === "NOUN" || tok.pos === "PROPN"));
    if (attr && !regions.has(attr.i)) {
      const participle = depKids(tokens, attr.i).find((tok) => (tok.dep === "acl" || tok.dep === "amod") && tok.pos === "VERB" && catalog.predicates.has(depLemma(tok)));
      if (participle) return participle;
      const nominal = storedNominal(attr, catalog) ? actBearing(tokens, attr, catalog) : null;
      if (nominal) return nominal;
    }
  }
  for (const tok of tokens) {
    if (!isOccurrence(tok, catalog) || regions.has(tok.i)) continue;
    const subject = depKids(tokens, tok.i).find((child) => (child.dep === "nsubj" || child.dep === "nsubjpass") && storedNominal(child, catalog));
    if (subject && !regions.has(subject.i)) return actBearing(tokens, subject, catalog);
    for (const prep of depKids(tokens, tok.i)) {
      if (prep.dep !== "prep" || depLemma(prep) !== "to") continue;
      const object = depKids(tokens, prep.i).find((child) => child.dep === "pobj" && storedNominal(child, catalog));
      if (object && !regions.has(object.i)) return actBearing(tokens, object, catalog);
    }
    const host = tokens[tok.head];
    if (host && regions.has(host.i)) {
      const sub = depKids(tokens, tok.i).find((child) => storedNominal(child, catalog));
      if (sub) return actBearing(tokens, sub, catalog);
    }
  }
  if (regions.has(root.i)) {
    const verbs: DepToken[] = [];
    const nominals: DepToken[] = [];
    for (const tok of tokens) {
      if (regions.has(tok.i) || underOtherPrep(tokens, tok)) continue;
      const bearing = actBearing(tokens, tok, catalog);
      if (!bearing) continue;
      if (storedNominal(tok, catalog)) nominals.push(bearing);
      else verbs.push(bearing);
    }
    if (verbs.length) return verbs[0];
    if (nominals.length) return nominals[0];
  }
  return null;
}

function permissionFrame(tok: DepToken | undefined): boolean {
  if (!tok) return false;
  const lemma = depLemma(tok);
  return permissionMarkers.some((word) => word === lemma);
}

function actorForm(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (left === right) return true;
  if (`${left}ing` === right || `${right}ing` === left) return true;
  if (`${left}ed` === right || `${right}ed` === left) return true;
  if (left.endsWith("e") && `${left.slice(0, -1)}ed` === right) return true;
  if (right.endsWith("e") && `${right.slice(0, -1)}ed` === left) return true;
  return false;
}

function officePart(stored: string, part: string): boolean {
  if (actorForm(stored, part)) return true;
  if (part === `${stored}s`) return true;
  if (stored.endsWith("y") && part === `${stored.slice(0, -1)}ies`) return true;
  return false;
}


function headBelongs(person: DepToken, phrase: readonly string[]): boolean {
  return depLemma(person).split("-").some((part) => phrase.some((word) => officePart(word, part.toLowerCase())));
}

function officePieces(token: DepToken, tokens: DepToken[], allowed: ReadonlySet<string>): { word: string; index: number }[] {
  const nodes: { node: DepToken }[] = [];
  const seen = new Set<number>();
  const gather = (node: DepToken, link: string) => {
    if (seen.has(node.i)) return;
    if (link !== "" && link !== "compound" && !allowed.has(link)) return;
    seen.add(node.i);
    nodes.push({ node });
    for (const child of depKids(tokens, node.i)) {
      if (child.dep === "compound" || child.dep === "amod") gather(child, "compound");
      else if (child.dep === "poss") gather(child, "poss");
      else if (child.dep === "conj") gather(child, "conj");
      else if (child.dep === "prep" && depLemma(child) === "of") {
        const object = depKids(tokens, child.i).find((tok) => tok.dep === "pobj");
        if (object) gather(object, "of");
      }
    }
  };
  gather(token, "");
  const parts: { word: string; index: number }[] = [];
  for (const item of nodes.sort((left, right) => left.node.i - right.node.i)) {
    for (const part of depLemma(item.node).split("-")) {
      const word = part.toLowerCase();
      if (word) parts.push({ word, index: item.node.i });
    }
  }
  return parts;
}

function matchPhrase(parts: { word: string; index: number }[], phrase: readonly string[]): { from: number; to: number } | null {
  let cursor = 0;
  let from = -1;
  let to = -1;
  for (const word of phrase) {
    let found = false;
    while (cursor < parts.length) {
      const part = parts[cursor];
      cursor += 1;
      if (!part) continue;
      if (officePart(word, part.word)) {
        if (from < 0) from = part.index;
        to = part.index;
        found = true;
        break;
      }
    }
    if (!found) return null;
  }
  return { from, to };
}

function spanClear(tokens: DepToken[], phrase: readonly string[], from: number, to: number, catalog: Catalog): boolean {
  for (const tok of tokens) {
    if (tok.i <= from || tok.i >= to) continue;
    for (const part of depLemma(tok).split("-")) {
      const word = part.toLowerCase();
      if (!word || word.length < 3) continue;
      if ((process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1" && word === "and") || DETERMINER.has(word) || catalog.termFunctionWords.has(word)) continue;
      if (phrase.some((stored) => officePart(stored, word))) continue;
      return false;
    }
  }
  return true;
}

function actorSubject(person: DepToken, tokens: DepToken[], catalog: Catalog): NounPhrase | null {
  for (let index = 0; index < catalog.proceduralPhrases.length; index += 1) {
    const phrase = catalog.proceduralPhrases[index] ?? [];
    if (!headBelongs(person, phrase)) continue;
    const allowed = new Set(catalog.officeLinks[index] ?? []);
    const span = matchPhrase(officePieces(person, tokens, allowed), phrase);
    if (!span || !spanClear(tokens, phrase, span.from, span.to, catalog)) continue;
    const last = phrase[phrase.length - 1] ?? "";
    const joined = process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1" && phrase.length > 2 && last === "general";
    const head = joined ? phrase.join("-") : last;
    return { text: joined ? phrase.join(" ") : person.text, head, modifiers: phrase.slice(0, -1).map((lemma) => ({ lemma, kind: "nominal" })) };
  }
  const head = depLemma(person).split("-").map((part) => part.toLowerCase()).find((part) => [...catalog.proceduralActors].some((actor) => actorForm(actor, part)));
  if (!head) return null;
  return depPhrase(tokens, person);
}

function byMarker(child: DepToken): boolean {
  return child.dep === "agent" || (child.dep === "prep" && depLemma(child) === "by");
}

function markerSurface(tok: DepToken): string {
  return (tok.text || "").toLowerCase();
}

function laterMarker(tok: DepToken): boolean {
  const lemma = depLemma(tok);
  const surface = markerSurface(tok);
  if (SUBSEQUENT.has(lemma) || CONDITIONAL.has(lemma)) return true;
  if (subsequentMarkers.some((word) => word === lemma || word === surface)) return true;
  return surfaceMarkers.some((word) => word === surface);
}

function subordinateEvent(tokens: DepToken[], predicate: DepToken): boolean {
  const seen = new Set<number>();
  let current: DepToken | undefined = predicate;
  while (current && !seen.has(current.i)) {
    seen.add(current.i);
    if (current.dep === "advcl" || current.dep === "ccomp") {
      const mark = clauseMark(tokens, current);
      if (eventMarkers.some((word) => word === mark)) return true;
    }
    const parent: DepToken | undefined = tokens[current.head];
    if (!parent || parent.i === current.i) break;
    current = parent;
  }
  return false;
}

function byPhrases(tokens: DepToken[], head: DepToken): { marker: DepToken; person: DepToken }[] {
  const found: { marker: DepToken; person: DepToken }[] = [];
  const seen = new Set<number>();
  const take = (marker: DepToken) => {
    if (seen.has(marker.i)) return;
    const person = depKids(tokens, marker.i).find((tok) => tok.dep === "pobj");
    if (!person) return;
    seen.add(marker.i);
    found.push({ marker, person });
  };
  for (const child of depKids(tokens, head.i)) if (byMarker(child)) take(child);
  for (const prep of depKids(tokens, head.i)) {
    if (prep.dep !== "prep" && prep.dep !== "agent") continue;
    if (laterMarker(prep)) continue;
    const object = depKids(tokens, prep.i).find((tok) => tok.dep === "pobj");
    if (!object) continue;
    for (const child of depKids(tokens, object.i)) if (byMarker(child)) take(child);
  }
  return found;
}

function askedByPhrases(tokens: DepToken[], predicate: DepToken, root: DepToken): { marker: DepToken; person: DepToken }[] {
  const heads: DepToken[] = [predicate];
  const parent = tokens[predicate.head];
  if (parent && parent.i !== predicate.i && (predicate.dep === "xcomp" || predicate.dep === "oprd" || predicate.dep === "acl")) heads.push(parent);
  if (!subordinateEvent(tokens, predicate) && !heads.some((item) => item.i === root.i)) heads.push(root);
  const found: { marker: DepToken; person: DepToken }[] = [];
  const seen = new Set<number>();
  for (const head of heads) {
    for (const item of byPhrases(tokens, head)) {
      if (seen.has(item.marker.i)) continue;
      seen.add(item.marker.i);
      found.push(item);
    }
  }
  return found;
}

function passiveHost(tokens: DepToken[], predicate: DepToken): DepToken | undefined {
  if (predicate.dep !== "xcomp") return undefined;
  const host = tokens[predicate.head];
  if (!host || host.i === predicate.i) return undefined;
  const marked = depKids(tokens, host.i).some((tok) => tok.dep === "auxpass" || tok.dep === "nsubjpass");
  return marked ? host : undefined;
}

function phraseAttachment(lemma: string): boolean {
  return Boolean(catalogCache?.phrasePrepositions.has(lemma)) || (nestedPlaces && (lemma === "at" || lemma === "where"));
}

function depSubject(tokens: DepToken[], predicate: DepToken, root: DepToken, normalize = false, catalog?: Catalog): DepToken | undefined {
  const ability = tokens[predicate.head];
  if (predicate.dep === "xcomp" && ability && PERMISSION_WRAP.has(depLemma(ability)) && !(normalize && permissionFrame(ability))) {
    const hosts = [ability, tokens[ability.head], root];
    const bearer = hosts.find((host) => host && depKids(tokens, host.i).some((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass"));
    const person = bearer ? depKids(tokens, bearer.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass") : undefined;
    if (normalize && catalog && person && storedOffice(orderedParts(tokens, person))) return person;
    return undefined;
  }
  if (predicate.dep === "oprd") {
    const host = tokens[predicate.head];
    const person = host ? tokens[host.head] : undefined;
    if (person && person.i !== predicate.i && (person.pos === "NOUN" || person.pos === "PROPN")) return person;
  }
  if ((depLemma(root) === "be" || root.pos === "AUX") && predicate.dep === "xcomp") {
    const duty = depKids(tokens, root.i).find((tok) => tok.dep === "attr" && wraps(tok));
    const possessor = duty ? depKids(tokens, duty.i).find((tok) => tok.dep === "poss") : undefined;
    if (possessor) return possessor;
    const carried = depKids(tokens, root.i).find((tok) => (tok.dep === "acomp" || tok.dep === "attr" || tok.dep === "amod") && wraps(tok));
    const prep = carried ? depKids(tokens, carried.i).find((tok) => tok.dep === "prep") : undefined;
    const person = prep ? depKids(tokens, prep.i).find((tok) => tok.dep === "pobj" && tok.pos !== "PRON") : undefined;
    if (person) return person;
  }
  if (OBLIGATION.has(depLemma(root)) && predicate.dep === "ccomp") {
    const person = depKids(tokens, root.i).find((tok) => tok.dep === "dobj" || tok.dep === "nsubj");
    if (person) return person;
  }
  const wrapper = tokens.find((tok) => wraps(tok) && depKids(tokens, tok.i).some((child) => child.i === predicate.i));
  if (wrapper) {
    const prep = depKids(tokens, wrapper.i).find((tok) => tok.dep === "prep");
    const person = prep ? depKids(tokens, prep.i).find((tok) => tok.dep === "pobj" && tok.pos !== "PRON") : undefined;
    if (person) return person;
    const own = depKids(tokens, wrapper.i).find((tok) => (tok.dep === "nsubj" || tok.dep === "nsubjpass") && tok.pos !== "PRON");
    if (own) return own;
    const host = tokens[wrapper.head];
    if (host && (host.pos === "NOUN" || host.pos === "PROPN")) return host;
    const earlier = tokens.filter((tok) => tok.i < wrapper.i && (tok.pos === "NOUN" || tok.pos === "PROPN")).pop();
    if (earlier) return earlier;
  }
  return depKids(tokens, predicate.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass")
    || depKids(tokens, root.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass")
    || (predicate.pos === "NOUN" ? depKids(tokens, predicate.i).find((tok) => tok.dep === "compound" && (tok.pos === "NOUN" || tok.pos === "PROPN")) : undefined)
    || (normalize ? leadingCompound(tokens, root) : undefined);
}

function wordParts(word: string): string[] {
  const parts: string[] = [];
  let part = "";
  for (const character of word.toLowerCase()) {
    if (character === "-") {
      if (part) parts.push(part);
      part = "";
      continue;
    }
    part += character;
  }
  if (part) parts.push(part);
  return parts;
}

function actorInflection(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (left === right) return true;
  return reducedWord(left) === right || reducedWord(right) === left || reducedWord(left) === reducedWord(right);
}

function orderedParts(tokens: DepToken[], head: DepToken): string[] {
  const seen = new Set<number>();
  const take = (tok: DepToken | undefined) => {
    if (!tok || seen.has(tok.i)) return;
    seen.add(tok.i);
    for (const child of depKids(tokens, tok.i)) {
      if (child.dep === "compound" || child.dep === "amod" || child.dep === "poss" || child.dep === "conj") take(child);
      if (child.dep === "prep" && depLemma(child) === "of") take(depKids(tokens, child.i).find((item) => item.dep === "pobj" || item.dep === "pcomp"));
    }
  };
  take(head);
  return tokens.filter((tok) => seen.has(tok.i)).sort((left, right) => left.i - right.i).flatMap((tok) => wordParts(depLemma(tok)));
}

function actorHead(word: string): boolean {
  const parts = wordParts(word);
  if (parts.length > 1) return proceduralActorPhrases.some((phrase) => phrase.length === parts.length && phrase.every((part, index) => actorInflection(part, parts[index] || "")));
  return proceduralActorHeads.some((head) => actorInflection(head, word));
}

function storedOffice(parts: string[]): boolean {
  return proceduralActorPhrases.some((phrase) => phrase.length > 1 && phrase.length === parts.length && phrase.every((part, index) => actorInflection(part, parts[index] || "")));
}

function proceduralActorPhrase(head: string, parts: string[]): boolean {
  const sequence = parts.length ? parts : wordParts(head);
  if (storedOffice(sequence)) return true;
  return actorHead(head);
}

function leadingCompound(tokens: DepToken[], root: DepToken): DepToken | undefined {
  if (root.pos !== "VERB" && root.pos !== "AUX") return undefined;
  return depKids(tokens, root.i).find((tok) => {
    if (tok.dep !== "compound" || tok.i >= root.i || (tok.pos !== "NOUN" && tok.pos !== "PROPN")) return false;
    return proceduralActorPhrase(depLemma(tok), orderedParts(tokens, tok));
  });
}

function depObjects(tokens: DepToken[], predicate: DepToken, root: DepToken, subject: DepToken | undefined, catalog: Catalog): NounPhrase[] {
  const objects: NounPhrase[] = [];
  const take = (tok: DepToken | undefined) => {
    if (!tok) return;
    objects.push(depPhrase(tokens, tok));
  };
  const directObjects = depKids(tokens, predicate.i).filter((child) => child.dep === "dobj" || child.dep === "obj" || child.dep === "appos");
  for (const child of directObjects) take(child);
  if (!directObjects.length) {
    for (const child of depKids(tokens, predicate.i)) {
      if (child.dep !== "ccomp") continue;
      const named = depKids(tokens, child.i).find((tok) => (tok.dep === "nsubj" || tok.dep === "nsubjpass") && tok.pos !== "PRON" && tok.pos !== "VERB");
      const modified = named ? depKids(tokens, named.i).some((tok) => tok.dep === "amod" || tok.dep === "compound" || tok.dep === "prep") : false;
      if (modified) take(named);
    }
  }
  for (const child of depKids(tokens, predicate.i)) {
    if (child.dep === "prep" && depLemma(child) === "as") {
      const verbal = depKids(tokens, child.i).find((tok) => tok.pos === "VERB" || tok.dep === "pcomp");
      if (verbal) objects.push({ text: depLemma(verbal), head: depLemma(verbal), modifiers: [] });
      const object = depKids(tokens, child.i).find((tok) => tok.dep === "pobj" && tok.pos !== "VERB");
      take(object);
    }
  }
  const host = tokens[predicate.head];
  if (host && (predicate.dep === "acl" || predicate.dep === "xcomp") && (host.pos === "NOUN" || host.pos === "PROPN")) take(host);
  const bearer = host && (predicate.dep === "oprd" || predicate.dep === "xcomp" || predicate.dep === "acl") ? host : predicate;
  for (const child of depKids(tokens, bearer.i)) {
    if (child.dep !== "agent" && !(child.dep === "prep" && depLemma(child) === "by")) continue;
    take(depKids(tokens, child.i).find((tok) => tok.dep === "pobj"));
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
  const source = tokens[predicate.i];
  if (source && storedNominal(source, catalog) === depLemma(predicate)) {
    for (const prep of depKids(tokens, source.i)) {
      if (prep.dep !== "prep" || depLemma(prep) !== "of") continue;
      take(depKids(tokens, prep.i).find((tok) => tok.dep === "pobj"));
    }
  }
  if (subject && subject.dep === "nsubj" && !directObjects.length && depKids(tokens, predicate.i).some((tok) => tok.dep === "aux" && depLemma(tok) === "be") && (source?.tag === "VBN" || (source?.morph || "").includes("Part"))) take(subject);
  const existential = depKids(tokens, root.i).some((tok) => tok.dep === "expl");
  if (existential || depLemma(root) === "be") {
    const attr = depKids(tokens, root.i).find((tok) => tok.dep === "attr");
    if (attr) {
      const prep = depKids(tokens, attr.i).find((tok) => tok.dep === "prep");
      const inner = prep ? depKids(tokens, prep.i).find((tok) => tok.dep === "pobj") : undefined;
      if (attr && !wraps(attr)) take(inner ?? attr);
    }
  }
  return objects;
}

function phraseForum(phrases: NounPhrase[], catalog: Catalog, resolveBare = false): string | null {
  const found = phrases.map((phrase) => ({ phrase, forum: depForum(phrase, catalog, resolveBare) })).filter((item): item is { phrase: NounPhrase; forum: string } => Boolean(item.forum));
  const other = found.find((item) => item.forum !== catalog.wholeForum && contentModifiers(item.phrase).some((modifier) => !catalog.committeeWholeModifiers.has(modifier)));
  if (other) return other.forum;
  const actorForum = [...catalog.forumByHead.values()].flat().find((pattern) => pattern.forum && pattern.forum !== catalog.wholeForum && catalog.actorHeads.has(pattern.head))?.forum;
  return found.find((item) => item.forum !== catalog.wholeForum && item.forum !== actorForum)?.forum || found.find((item) => item.forum === catalog.wholeForum)?.forum || found[0]?.forum || null;
}

function namedHouse(catalog: Catalog): string | null {
  for (const [head, patterns] of catalog.forumByHead) {
    if (patterns.some((pattern) => pattern.modifiers.length === 0 && pattern.forum === head)) return head;
  }
  return null;
}

function foldedName(name: string): string {
  let out = "";
  const keep = (character: string) => {
    const code = character.charCodeAt(0);
    return (code >= 97 && code <= 122) || "āēīōū".includes(character);
  };
  for (const character of name.toLowerCase()) {
    if (keep(character)) out += character;
    else if (out && !out.endsWith(" ")) out += " ";
  }
  return out.trim();
}

function wholeHouseName(head: string, catalog: Catalog, parts?: string[]): boolean {
  const sequence = (parts && parts.length ? parts : [head]).map((part) => foldedName(part)).filter((part) => part).join(" ");
  const bare = sequence.startsWith("the ") ? sequence.slice(4) : sequence;
  return Boolean(bare) && catalog.houseOwnNames.some((name) => {
    const folded = foldedName(name);
    const named = folded.startsWith("the ") ? folded.slice(4) : folded;
    return named === bare;
  });
}

function depForum(phrase: NounPhrase, catalog: Catalog, resolveBare = false): string | null {
  if (phrase.modifiers.some((modifier) => modifier.kind === "possessive")) phrase = { ...phrase, modifiers: phrase.modifiers.filter((modifier) => modifier.kind !== "possessive") };
  const pool = (catalog.forumByHead.get(phrase.head) ?? []).filter((pattern) => pattern.forum);
  if (!pool.length) return resolveBare && wholeHouseName(phrase.head, catalog, phrase.parts) ? namedHouse(catalog) : null;
  const whole = catalog.wholeForum;
  if (whole && pool.some((pattern) => pattern.forum === whole) && contentModifiers(phrase).some((modifier) => !catalog.committeeWholeModifiers.has(modifier))) {
    return pool.find((pattern) => pattern.forum && pattern.forum !== whole)?.forum ?? "other";
  }
  const wholePatterns = pool.filter((pattern) => pattern.forum === whole && pattern.modifiers.some((modifier) => catalog.committeeWholeModifiers.has(modifier)));
  if (whole && wholePatterns.length) {
    const modifiers = contentModifiers(phrase);
    if (modifiers.length && !modifiers.every((modifier) => catalog.committeeWholeModifiers.has(modifier))) {
      return pool.find((pattern) => pattern.forum && pattern.forum !== whole)?.forum ?? "other";
    }
    if (modifiers.every((modifier) => catalog.committeeWholeModifiers.has(modifier))) return whole;
  }
  if (!phrase.modifiers.length) {
    const whole = catalog.wholeForum;
    if (whole && pool.some((pattern) => pattern.forum === whole)) return whole;
    const bare = pool.filter((pattern) => pattern.modifiers.length === 0);
    if (whole && bare.some((pattern) => pattern.forum === whole)) {
      const wholeCount = bare.filter((pattern) => pattern.forum === whole).length;
      const otherCount = bare.filter((pattern) => pattern.forum !== whole).length;
      if (wholeCount >= otherCount && wholeCount > 0) return whole;
    }
    if (resolveBare) {
      const agreed = [...new Set(bare.filter((pattern) => pattern.forum).map((pattern) => pattern.forum as string))];
      if (agreed.length === 1) {
        const forum = agreed[0];
        const count = bare.filter((pattern) => pattern.forum === forum).length;
        if (count > 1 || phrase.head === forum) return forum;
      }
      if (wholeHouseName(phrase.head, catalog, phrase.parts)) {
        const named = namedHouse(catalog);
        if (named) return named;
      }
    }
    if (catalog.actorHeads.has(phrase.head)) return null;
    return null;
  }
  return forumOfPhrase(phrase, catalog);
}

function depVoteState(tokens: DepToken[], noun: DepToken, catalog: Catalog): { closed: boolean; occurring: boolean } {
  const clause = depKids(tokens, noun.i).find((tok) => tok.dep === "relcl" || tok.dep === "acl") ?? (noun.dep === "nsubj" || noun.dep === "nsubjpass" ? tokens[noun.head] : undefined);
  if (!clause) return { closed: false, occurring: false };
  const subject = depKids(tokens, clause.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
  const subjectLemma = subject ? depLemma(subject) : "";
  const ofWhich = depKids(tokens, clause.i).some((tok) => tok.dep === "prep" && depKids(tokens, tok.i).some((child) => child.dep === "pobj" && (depLemma(child) === "which" || depLemma(child) === "whom")));
  const about = !subject || subjectLemma === "that" || subjectLemma === "which" || subjectLemma === "whose" || subjectLemma === "who" || ofWhich || catalog.resultHeads.has(subjectLemma) || catalog.bells.has(subjectLemma) || subjectLemma === catalog.voteHead || subjectLemma === depLemma(noun);
  if (!about) return { closed: false, occurring: false };
  if (catalog.bells.has(subjectLemma)) return { closed: false, occurring: true };
  const lemmas = [depLemma(clause), ...depKids(tokens, clause.i).map((tok) => depLemma(tok))];
  const perfect = depKids(tokens, clause.i).some((tok) => tok.dep === "aux" && depLemma(tok) === "have");
  if (perfect && lemmas.some((lemma) => catalogHas(catalog.perfectOccurring, lemma))) return { closed: false, occurring: true };
  if (lemmas.some((lemma) => catalogHas(catalog.closedState, lemma) || COMPLETIVE.has(lemma))) return { closed: true, occurring: false };
  if (lemmas.some((lemma) => PERMISSION.has(lemma) || lemma === "about")) return { closed: false, occurring: false };
  if ((subjectLemma === catalog.voteHead || subjectLemma === depLemma(noun)) && lemmas.some((lemma) => catalogHas(catalog.notOccurring, lemma) || FUTURE.has(lemma))) return { closed: false, occurring: false };
  const passive = depKids(tokens, clause.i).some((tok) => tok.dep === "auxpass");
  if (!passive && depKids(tokens, clause.i).some((tok) => (COMPLETION_PARTICLE.has(depLemma(tok)) && (tok.dep === "prt" || tok.dep === "advmod" || tok.dep === "prep")) || (tok.dep === "advmod" && depKids(tokens, tok.i).some((child) => child.dep === "prep")))) return { closed: false, occurring: false };
  if (depKids(tokens, clause.i).some((tok) => tok.dep === "prt" && !COMPLETION_PARTICLE.has(depLemma(tok)))) return { closed: false, occurring: true };
  const place = [
    ...depKids(tokens, clause.i).filter((tok) => tok.dep === "prep").flatMap((prep) => depKids(tokens, prep.i).filter((tok) => tok.dep === "pobj").map((tok) => depLemma(tok))),
    ...depKids(tokens, clause.i).filter((tok) => tok.dep === "dobj").map((tok) => depLemma(tok)),
  ];
  if (lemmas.some((lemma) => PERMISSION.has(lemma))) return { closed: false, occurring: false };
  if (place.some((lemma) => catalogHas(catalog.occurringState, lemma)) || lemmas.some((lemma) => catalogHas(catalog.occurringState, lemma))) return { closed: false, occurring: true };
  if (clauseTense(tokens, clause, catalog) === "past") return { closed: false, occurring: false };
  if (passive && storedOccurring(tokens, clause, catalog)) return { closed: false, occurring: true };
  if (passive && catalog.resultHeads.has(subjectLemma)) return { closed: true, occurring: false };
  return { closed: false, occurring: false };
}

function storedOccurring(tokens: DepToken[], clause: DepToken, catalog: Catalog): boolean {
  const seq = [...depKids(tokens, clause.i).filter((tok) => tok.dep === "aux" || tok.dep === "auxpass" || tok.dep === "prt"), clause]
    .sort((left, right) => left.i - right.i)
    .map((tok) => (tok.text || "").toLowerCase());
  for (const form of catalog.occurringState) {
    if (!form.includes(" ")) continue;
    const parts = form.split(" ");
    let cursor = 0;
    for (const word of seq) {
      if (word === parts[cursor]) cursor += 1;
      if (cursor === parts.length) return true;
    }
  }
  return false;
}

function loosened(word: string): string {
  if (word.length < 6 || !word.endsWith("ed")) return word;
  const stem = word.slice(0, -2);
  const last = stem[stem.length - 1] ?? "";
  const before = stem[stem.length - 2] ?? "";
  return last === before ? stem.slice(0, -1) : stem;
}

function hitsState(group: Set<string>, tok: DepToken): boolean {
  const lemma = depLemma(tok);
  const surface = (tok.text || "").toLowerCase();
  return catalogHas(group, lemma) || catalogHas(group, surface) || catalogHas(group, loosened(lemma)) || catalogHas(group, loosened(surface));
}

function underNoun(tokens: DepToken[], noun: DepToken, tok: DepToken): boolean {
  let cursor: DepToken | undefined = tok;
  const seen = new Set<number>();
  while (cursor && !seen.has(cursor.i)) {
    if (cursor.i === noun.i) return true;
    seen.add(cursor.i);
    if (cursor.head === cursor.i) return false;
    cursor = tokens[cursor.head];
  }
  return false;
}

function clauseGroup(tokens: DepToken[], clause: DepToken): DepToken[] {
  const found: DepToken[] = [];
  const seen = new Set<number>();
  const walk = (tok: DepToken) => {
    if (seen.has(tok.i)) return;
    seen.add(tok.i);
    found.push(tok);
    for (const child of depKids(tokens, tok.i)) walk(child);
  };
  walk(clause);
  return found;
}

function relativePronoun(lemma: string): boolean {
  return RELATIVE.has(lemma);
}

function opensAsking(tokens: DepToken[], noun: DepToken, clause: DepToken, catalog: Catalog): boolean {
  if (clause.head !== noun.i || (clause.dep !== "acl" && clause.dep !== "relcl")) return false;
  const group = clauseGroup(tokens, clause);
  let first = group[0];
  for (const tok of group) if (!first || tok.i < first.i) first = tok;
  if (!first || !hitsState(catalog.interrogativeOpeners, first)) return false;
  if (!relativePronoun(depLemma(first))) return true;
  const subject = depKids(tokens, clause.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
  const openerIsSubject = Boolean(subject && subject.i === first.i);
  const modal = group.some((tok) => (tok.dep === "aux" || tok.dep === "auxpass") && (PERMISSION.has(depLemma(tok)) || OBLIGATION.has(depLemma(tok))));
  if (openerIsSubject && !modal) return false;
  return true;
}

function placedVoteNoun(tokens: DepToken[], host: DepToken | undefined, catalog: Catalog): boolean {
  if (!host || host.dep !== "pobj" || depLemma(host) !== catalog.voteHead) return false;
  const prep = tokens[host.head];
  return Boolean(prep && prep.i !== host.i && (prep.dep === "prep" || prep.pos === "ADP" || prep.pos === "SCONJ"));
}

function placementEnd(tokens: DepToken[], noun: DepToken, catalog: Catalog): number {
  const asking = new Set<number>();
  for (const child of depKids(tokens, noun.i)) {
    if ((child.dep !== "acl" && child.dep !== "relcl") || !opensAsking(tokens, noun, child, catalog)) continue;
    for (const tok of clauseGroup(tokens, child)) asking.add(tok.i);
  }
  for (const tok of tokens) {
    if (tok.i <= noun.i) continue;
    if (asking.has(tok.i)) return tok.i;
    if (underNoun(tokens, noun, tok)) continue;
    if (hitsState(catalog.timePast, tok) || hitsState(catalog.timeFuture, tok)) continue;
    return tok.i;
  }
  return tokens.length;
}

function ownVoteState(tokens: DepToken[], noun: DepToken, catalog: Catalog): { blocked: boolean; closed: boolean } {
  let blocked = false;
  let closed = false;
  const consider = (tok: DepToken, direct: boolean) => {
    const lemma = depLemma(tok);
    const surface = (tok.text || "").toLowerCase();
    let closes = hitsState(catalog.closedState, tok);
    if (direct) {
      for (const item of catalog.closedState) {
        if (item.length === 5 && (item === lemma || item === surface)) closes = false;
      }
    }
    const shifts = closes || hitsState(catalog.notOccurring, tok) || hitsState(catalog.timePast, tok) || hitsState(catalog.timeFuture, tok);
    if (closes) closed = true;
    if (shifts) blocked = true;
  };
  const relative = (lemma: string) => lemma === "that" || lemma === "which" || lemma === "who" || lemma === "whose";
  const readClause = (clause: DepToken) => {
    const subject = depKids(tokens, clause.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
    const subjectLemma = subject ? depLemma(subject) : "";
    if (subject && !relative(subjectLemma) && !catalog.resultHeads.has(subjectLemma)) return;
    consider(clause, false);
    for (const child of depKids(tokens, clause.i)) {
      if (child.dep === "aux" && (FUTURE.has(depLemma(child)) || depLemma(child) === "to")) blocked = true;
      if (child.dep === "acomp" || child.dep === "attr" || child.dep === "advmod" || child.dep === "npadvmod" || child.dep === "oprd") consider(child, false);
      if (child.dep === "prep") for (const object of depKids(tokens, child.i)) if (object.dep === "pobj" || object.dep === "pcomp") consider(object, false);
    }
  };
  for (const tok of depKids(tokens, noun.i)) {
    if (tok.dep === "amod" || tok.dep === "compound" || tok.dep === "npadvmod" || tok.dep === "advmod") {
      consider(tok, tok.dep === "amod" || tok.dep === "compound");
      for (const nested of depKids(tokens, tok.i)) if (nested.dep === "amod" || nested.dep === "advmod" || nested.dep === "npadvmod") consider(nested, false);
    }
    if (tok.dep === "poss") {
      consider(tok, false);
      for (const nested of depKids(tokens, tok.i)) {
        if (nested.dep !== "amod" && nested.dep !== "compound" && nested.dep !== "advmod" && nested.dep !== "npadvmod") continue;
        if (hitsState(catalog.possessorPast, nested)) blocked = true;
        else consider(nested, false);
      }
    }
    if (tok.dep === "prep" && (depLemma(tok) === "about" || depLemma(tok) === "after")) {
      blocked = true;
      for (const child of depKids(tokens, tok.i)) consider(child, false);
    }
    if (tok.dep === "acl" || tok.dep === "relcl") readClause(tok);
  }
  const end = placementEnd(tokens, noun, catalog);
  for (const tok of tokens) {
    if (tok.i <= noun.i || tok.i >= end) continue;
    if (hitsState(catalog.timePast, tok) || hitsState(catalog.timeFuture, tok)) blocked = true;
    for (const nested of depKids(tokens, tok.i)) {
      if (nested.dep !== "amod" && nested.dep !== "advmod") continue;
      if (hitsState(catalog.timePast, nested) || hitsState(catalog.timeFuture, nested)) blocked = true;
    }
  }
  return { blocked, closed };
}

function placedVote(tokens: DepToken[], noun: DepToken, catalog: Catalog, preposition: boolean): { voteKind: string | null; occurring: boolean; voteClosed: boolean; inCourse: boolean } {
  const phrase = depPhrase(tokens, noun);
  const voteKind = phrase.head === catalog.voteHead ? voteOfPhrase({ ...phrase, head: catalog.voteHead || phrase.head }, catalog) : null;
  const state = depVoteState(tokens, noun, catalog);
  if (!voteKind || !preposition) return { voteKind, occurring: state.occurring, voteClosed: state.closed, inCourse: true };
  if (state.occurring) return { voteKind, occurring: true, voteClosed: false, inCourse: true };
  const own = ownVoteState(tokens, noun, catalog);
  if (own.blocked || state.closed) return { voteKind, occurring: false, voteClosed: own.closed || state.closed, inCourse: false };
  return { voteKind, occurring: false, voteClosed: state.closed, inCourse: true };
}

function depCircumstances(tokens: DepToken[], predicate: DepToken, root: DepToken, catalog: Catalog, resolveBare = false): Circumstance[] {
  const out: Circumstance[] = [];
  const host = tokens[predicate.head];
  const prep = host ? tokens[host.head] : undefined;
  if (prep && host && placedVoteNoun(tokens, host, catalog) && (predicate.dep === "acl" || predicate.dep === "relcl") && opensAsking(tokens, host, predicate, catalog)) {
    const placed = placedVote(tokens, host, catalog, true);
    const phrase = depPhrase(tokens, host);
    out.push({
      relation: depLemma(prep),
      predicate: null,
      noun_phrases: [phrase],
      forum: depLemma(prep) === "to" || depLemma(prep) === "from" || depLemma(prep) === "by" ? null : depForum(phrase, catalog, resolveBare),
      voteKind: placed.voteKind,
      voteClosed: placed.voteClosed,
      occurring: placed.occurring,
      inCourse: placed.inCourse,
    });
  }
  const anchors = [predicate, root, ...depKids(tokens, root.i).filter((tok) => tok.dep === "advcl")];
  const auxiliaries = resolveBare ? anchors.flatMap((anchor) => depKids(tokens, anchor.i).filter((tok) => tok.dep === "aux" || tok.dep === "auxpass")) : [];
  const sources = [...new Map([...anchors, ...auxiliaries].map((tok) => [tok.i, tok])).values()];
  if (predicate.i !== root.i) {
    const subject = depKids(tokens, root.i).find((tok) => (tok.dep === "nsubj" || tok.dep === "nsubjpass") && depLemma(tok) === catalog.voteHead);
    if (subject) {
      const phrase = depPhrase(tokens, subject);
      const state = depVoteState(tokens, subject, catalog);
      const object = depKids(tokens, root.i).find((tok) => tok.dep === "dobj");
      const permitted = depKids(tokens, root.i).some((tok) => tok.dep === "aux" && PERMISSION.has(depLemma(tok)));
      const occurring = state.occurring || (!permitted && object ? catalogHas(catalog.occurringState, depLemma(object)) : false);
      out.push({
        relation: clauseMark(tokens, root) || "while",
        predicate: { lemma: depLemma(root), voice: "active", polarity: "positive", tense: "present" },
        noun_phrases: [phrase],
        forum: depForum(phrase, catalog, resolveBare),
        voteKind: voteOfPhrase({ ...phrase, head: catalog.voteHead || phrase.head }, catalog),
        voteClosed: state.closed,
        occurring,
      });
    }
  }
  for (const source of sources) {
    if (depLemma(source) === "be" || source.pos === "AUX") {
      const subject = depKids(tokens, source.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
      if (subject && depLemma(subject) === catalog.voteHead) {
        const phrase = depPhrase(tokens, subject);
        const state = depVoteState(tokens, subject, catalog);
        out.push({
          relation: "while",
          predicate: { lemma: "be", voice: "active", polarity: "positive", tense: "present" },
          noun_phrases: [phrase],
          forum: depForum(phrase, catalog, resolveBare),
          voteKind: voteOfPhrase({ ...phrase, head: catalog.voteHead || phrase.head }, catalog),
          voteClosed: state.closed,
          occurring: state.occurring,
        });
      }
    }
    for (const child of depKids(tokens, source.i)) {
      if (source.pos === "ADP" && child.dep === "pobj") {
        const phrase = depPhrase(tokens, child);
        const placed = placedVote(tokens, child, catalog, true);
        out.push({
          relation: depLemma(source),
          predicate: null,
          noun_phrases: [phrase],
          occurrence: child.i,
          forum: depLemma(source) === "to" || depLemma(source) === "from" || depLemma(source) === "by" ? null : depForum(phrase, catalog, resolveBare),
          voteKind: placed.voteKind,
          voteClosed: placed.voteClosed,
          occurring: placed.occurring,
          inCourse: placed.inCourse,
        });
        continue;
      }
      if (child.dep === "prep" && source.dep === "advcl") continue;
      const bellsLinked = child.dep === "ccomp" && tokens.some((tok) => catalog.bells.has(depLemma(tok)) && (tok.head === child.i || (tokens[tok.head] && (tokens[tok.head].dep === "acl" || tokens[tok.head].dep === "relcl"))));
      if (child.dep === "ccomp" && !bellsLinked && !depKids(tokens, child.i).some((tok) => tok.dep === "aux" && OBLIGATION.has(depLemma(tok)))) continue;
      if (child.dep !== "prep" && child.dep !== "advcl" && child.dep !== "ccomp") continue;
      const ownMark = child.dep === "prep" ? depLemma(child) : clauseMark(tokens, child);
      const introduced = source.dep === "advcl" ? undefined : depKids(tokens, source.i).find((tok) => tok.dep === "mark" && CONDITIONAL.has(depLemma(tok)));
      const outsidePrep = child.dep === "advcl" ? depKids(tokens, child.i).find((tok) => tok.dep === "prep" && catalog.outsideMarkers.has(depLemma(tok))) : undefined;
      const relation = outsidePrep ? depLemma(outsidePrep) : introduced && child.dep === "advcl" && (ownMark === "" || SIMULTANEOUS.has(ownMark)) ? depLemma(introduced) : ownMark || depLemma(child);
      const phrases: NounPhrase[] = [];
      const verbComplement = child.dep === "prep" ? depKids(tokens, child.i).find((tok) => tok.pos === "VERB") : undefined;
      if (child.dep === "prep") {
        const object = depKids(tokens, child.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp");
        if (object && object.pos !== "VERB") {
          const phrase = depPhrase(tokens, object);
          for (const sibling of depKids(tokens, child.head)) {
            if (sibling.i <= child.i || sibling.dep !== "prep") continue;
            if (depLemma(sibling) !== "for" && depLemma(sibling) !== "of") continue;
            const extra = depKids(tokens, sibling.i).find((tok) => tok.dep === "pobj");
            if (extra) pushModifier(phrase.modifiers, depLemma(sibling), depLemma(extra));
          }
          phrases.push(phrase);
        }
        else if (object) {
          const inner = depKids(tokens, object.i).find((tok) => tok.dep === "dobj");
          if (resolveBare && (object.pos === "VERB" || object.tag === "VBG") && (!inner || inner.pos === "PRON")) phrases.push(depPhrase(tokens, object));
          else if (inner) phrases.push(depPhrase(tokens, inner));
          for (const prep of depKids(tokens, object.i)) {
            if (prep.dep !== "prep") continue;
            const nested = depKids(tokens, prep.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp");
            const named = nested && nested.pos === "VERB" ? depKids(tokens, nested.i).find((tok) => tok.dep === "dobj") : nested;
            if (named && named.pos !== "VERB") {
              const phrase = depPhrase(tokens, named);
              phrases.push(phrase);
              if (SUBSEQUENT.has(depLemma(prep)) || SCENE.has(depLemma(prep))) {
                out.push({ relation: depLemma(prep), predicate: null, noun_phrases: [phrase], forum: null, voteKind: null, voteClosed: false, occurring: false, occurrence: named.i });
              }
            }
          }
        }
      } else {
        const nouns = [
          ...depKids(tokens, child.i),
          ...depKids(tokens, child.i).filter((tok) => tok.dep === "conj").flatMap((tok) => depKids(tokens, tok.i)),
        ];
        for (const noun of nouns) {
          if ((noun.dep === "nsubj" || noun.dep === "nsubjpass" || noun.dep === "dobj" || noun.dep === "attr" || noun.dep === "acomp") && noun.pos !== "PRON") phrases.push(depPhrase(tokens, noun));
        }
        const preps = [
          ...depKids(tokens, child.i).filter((tok) => tok.dep === "prep"),
          ...depKids(tokens, child.i).filter((tok) => tok.dep === "xcomp").flatMap((tok) => depKids(tokens, tok.i).filter((prep) => prep.dep === "prep")),
        ];
        for (const prep of preps) {
          const object = depKids(tokens, prep.i).find((tok) => tok.dep === "pobj");
          if (!object) continue;
          const host = phrases[phrases.length - 1];
          if (host && (depLemma(prep) === "for" || depLemma(prep) === "of") && !depKids(tokens, object.i).some((tok) => tok.dep === "prep")) {
            pushModifier(host.modifiers, depLemma(prep), depLemma(object));
            continue;
          }
          phrases.push(depPhrase(tokens, object));
        }
      }
      const voteNoun = phrases.find((phrase) => phrase.head === catalog.voteHead);
      const voteToken = child.dep === "prep"
        ? depKids(tokens, child.i).find((tok) => depLemma(tok) === catalog.voteHead)
        : depKids(tokens, child.i).find((tok) => (tok.dep === "nsubj" || tok.dep === "nsubjpass") && depLemma(tok) === catalog.voteHead);
      const placed = voteToken ? placedVote(tokens, voteToken, catalog, child.dep === "prep") : { voteKind: null, occurring: false, voteClosed: false, inCourse: true };
      const bellsNamed = phrases.some((phrase) => catalog.bells.has(phrase.head)) || bellsLinked;
      const occurring = bellsNamed ? true : placed.occurring;
      const voteClosed = bellsNamed ? false : placed.voteClosed;
      const ownObject = child.dep === "prep" ? depKids(tokens, child.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp") : undefined;
      out.push({
        occurrence: ownObject ? ownObject.i : undefined,
        relation,
        predicate: verbComplement || child.dep === "advcl" || child.dep === "ccomp" ? { lemma: depLemma(verbComplement ?? child), voice: "active", polarity: clauseNegative(tokens, verbComplement ?? child) ? "negative" : "positive", tense: clauseTense(tokens, verbComplement ?? child, catalog) } : null,
        modality: child.dep === "advcl" ? clauseModality(tokens, child) : "none",
        noun_phrases: phrases,
        forum: relation === "to" || relation === "from" || relation === "by" ? null : phraseForum(phrases, catalog, resolveBare),
        voteKind: bellsNamed ? (voteNoun ? voteOfPhrase({ ...voteNoun, head: catalog.voteHead || voteNoun.head }, catalog) : null) : placed.voteKind,
        voteClosed,
        occurring,
        inCourse: bellsNamed ? true : placed.inCourse,
      });
    }
  }
  return out;
}

function attachmentForum(modifier: Modifier, catalog: Catalog, resolveBare: boolean, placesOnly = false): string | null {
  const place = modifier.kind === "in" || modifier.kind === "at" || modifier.kind === "where";
  const recorded = place || (!resolveBare && (modifier.kind === "of" || modifier.kind === "for" || modifier.kind === "on" || modifier.kind === "without"));
  if ((placesOnly || resolveBare) ? !place : !recorded) return null;
  const direct = depForum({ text: modifier.lemma, head: modifier.lemma, modifiers: modifier.modifiers ?? [], parts: modifier.parts }, catalog, resolveBare);
  if (direct) return direct;
  for (const child of modifier.modifiers ?? []) {
    const nested = attachmentForum(child, catalog, resolveBare, placesOnly);
    if (nested) return nested;
  }
  return null;
}

function listedPlace(lemma: string, catalog: Catalog): boolean {
  return STORED_PLACES.has(lemma) || catalog.forumByHead.has(lemma) || Boolean(bareForum(lemma, catalog));
}

function forumInside(tokens: DepToken[], clause: DepToken, catalog: Catalog): string | null {
  for (const child of depKids(tokens, clause.i)) {
    if (child.dep !== "prep" || !placeAttachment(depLemma(child))) continue;
    const object = depKids(tokens, child.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp");
    if (!object) continue;
    const forum = depForum(depPhrase(tokens, object), catalog, true);
    if (forum) return forum;
  }
  const subject = depKids(tokens, clause.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
  if (!subject) return null;
  return depForum(depPhrase(tokens, subject), catalog, true);
}

function limitingModifier(modifier: Modifier, catalog: Catalog): boolean {
  if (!placeAttachment(modifier.kind)) return (modifier.modifiers ?? []).some((child) => limitingModifier(child, catalog));
  if (attachmentForum(modifier, catalog, true, true)) return false;
  if (listedPlace(modifier.lemma, catalog)) return false;
  return true;
}

function placeInside(tokens: DepToken[], clause: DepToken, catalog: Catalog): boolean {
  for (const child of depKids(tokens, clause.i)) {
    if (child.dep !== "prep" || !placeAttachment(depLemma(child))) continue;
    const object = depKids(tokens, child.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp");
    if (object && listedPlace(depLemma(object), catalog)) return true;
  }
  const subject = depKids(tokens, clause.i).find((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass");
  return Boolean(subject && listedPlace(depLemma(subject), catalog));
}

function phraseHead(scene: Circumstance): string {
  return (scene.noun_phrases ?? []).map((phrase) => phrase.head).find((head) => head) || "";
}

function actTerms(lemma: string, catalog: Catalog): TermEntry[] {
  return catalog.terms.filter((term) => sameLemma(term.predicate, lemma));
}

function takeOccurrence(tokens: DepToken[], relation: string, head: string, used: Set<number>, own?: number): DepToken | undefined {
  if (own !== undefined && tokens[own]) {
    const child = tokens[own];
    const prep = tokens[child.head];
    used.add(child.i);
    if (prep) used.add(prep.i);
    return child;
  }
  const found: { prep: DepToken; child: DepToken }[] = [];
  for (const prep of tokens) {
    if (prep.dep !== "prep" || used.has(prep.i) || depLemma(prep) !== relation) continue;
    const child = depKids(tokens, prep.i).find((item) => (item.dep === "pobj" || item.dep === "pcomp") && !used.has(item.i) && sameLemma(depLemma(item), head));
    if (!child) continue;
    found.push({ prep, child });
  }
  if (found.length !== 1) return undefined;
  used.add(found[0].prep.i);
  used.add(found[0].child.i);
  return found[0].child;
}

function ownDeterminer(tokens: DepToken[], noun: DepToken | undefined): boolean {
  return Boolean(noun && depKids(tokens, noun.i).some((item) => item.dep === "det"));
}

function listedIdiom(relation: string, head: string): boolean {
  return (complementCatalog().idiom ?? []).some((item) => item.relation === relation && sameLemma(item.head, head));
}

function storesHead(term: TermEntry, relation: string, head: string): boolean {
  return (term.circumstances ?? []).some((item) => {
    if (item.forum || item.relation !== relation) return false;
    if (item.predicate?.tense === "gerund") {
      const recorded = item.predicate as { surface?: string };
      return sameLemma(recorded.surface || "", head) || sameLemma(item.text || "", head);
    }
    return (item.noun_phrases ?? []).some((phrase) => sameLemma(phrase.head, head) && !(phrase.modifiers ?? []).some((modifier) => modifier.kind === "adjective" || modifier.kind === "nominal" || modifier.kind === "numeral"));
  });
}

function particleCircumstance(term: TermEntry, relation: string, head: string): boolean {
  if (term.objects.some((object) => directRole((object as { role?: string }).role) && !sameLemma(object.head, head))) return false;
  for (const row of loadAuthority().stored) {
    if (row.act_id !== term.actId) continue;
    const reading = row.decides?.reading;
    if (!(reading?.objects ?? []).some((item) => sameLemma(item.head, head))) continue;
    if ((reading?.circumstances ?? []).some((item) => item.relation === relation)) continue;
    return true;
  }
  return false;
}

function actClearance(tokens: DepToken[], scene: Circumstance, noun: DepToken | undefined, lemma: string, catalog: Catalog): string[] {
  if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY !== "1") return [];
  const head = phraseHead(scene);
  const relation = scene.relation;
  if (!head || !relation || !lemma) return [];
  const cleared = new Set<string>();
  const idiom = listedIdiom(relation, head);
  const determined = ownDeterminer(tokens, noun);
  const gerund = relation === "in" && Boolean(noun && (noun.pos === "VERB" || noun.tag === "VBG"));
  const manner = relation === "in" && (complementCatalog().manner_heads ?? []).some((item) => sameLemma(item, head));
  for (const term of actTerms(lemma, catalog)) {
    if (relation === "in" && !idiom && determined && term.objects.some((object) => sameLemma(object.head, head))) cleared.add(term.actId);
    if (gerund && storesHead(term, relation, head)) cleared.add(term.actId);
    if (manner && storesHead(term, relation, head)) cleared.add(term.actId);
    if (storesHead(term, relation, head) && !particleCircumstance(term, relation, head)) cleared.add(term.actId);
    if (noun && (noun.pos === "VERB" || noun.tag === "VBG")) {
      for (const modifier of depKids(tokens, noun.i)) {
        if (modifier.dep !== "amod") continue;
        const stored = depLemma(modifier);
        if (storesHead(term, relation, stored) && !particleCircumstance(term, relation, stored)) cleared.add(term.actId);
      }
    }
  }
  return [...cleared];
}

function stampClearance(scene: Circumstance, tokens: DepToken[], noun: DepToken | undefined, lemma: string, catalog: Catalog): void {
  const cleared = actClearance(tokens, scene, noun, lemma, catalog);
  if (cleared.length) scene.cleared = cleared;
}

function noteUnlisted(tokens: DepToken[], root: DepToken, circumstances: Circumstance[], subject: NounPhrase | null, objects: NounPhrase[], lemma: string, catalog: Catalog): void {
  const used = new Set<number>();
  const attached = new Set(["relcl", "acl", "advcl", "xcomp", "ccomp", "conj"]);
  for (const clause of tokens) {
    if (!attached.has(clause.dep)) continue;
    if (depKids(tokens, clause.i).some((tok) => depLemma(tok) === "where")) {
      const forum = forumInside(tokens, clause, catalog);
      const placed = placeInside(tokens, clause, catalog);
      const named = [
        ...depKids(tokens, clause.i).filter((tok) => tok.dep === "nsubj" || tok.dep === "nsubjpass" || tok.dep === "dobj"),
        ...depKids(tokens, clause.i).filter((tok) => tok.dep === "prep").flatMap((prep) => depKids(tokens, prep.i).filter((tok) => tok.dep === "pobj" || tok.dep === "pcomp")),
      ].map((tok) => depPhrase(tokens, tok));
      if (placed) {
        for (const scene of circumstances) {
          if (scene.relation !== "where") continue;
          for (const phrase of named) if (!scene.noun_phrases.some((noun) => noun.head === phrase.head)) scene.noun_phrases.push(phrase);
        }
      }
      circumstances.push({
        relation: "where",
        predicate: null,
        noun_phrases: named,
        forum,
        voteKind: null,
        voteClosed: false,
        occurring: false,
        unlisted: !forum && !placed,
      });
    }
    const clauseHosts = [clause, ...depKids(tokens, clause.i).filter((tok) => tok.dep === "aux" || tok.dep === "auxpass")];
    for (const prep of clauseHosts.flatMap((host) => depKids(tokens, host.i))) {
      if (prep.dep !== "prep" || !placeAttachment(depLemma(prep))) continue;
      const object = depKids(tokens, prep.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp");
      if (!object) continue;
      const phrase = depPhrase(tokens, object);
      if (depForum(phrase, catalog, true) || listedPlace(phrase.head, catalog)) continue;
      if (clause.dep === "conj" && process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1" && coordinatedVerbPredicate(tokens, clause) && ownedElsewhere(tokens, prep, readingPredicate(tokens, root)) && occurrenceAccounted(tokens, prep, object, phrase, lemma, catalog)) continue;
      const added = { relation: depLemma(prep), predicate: null, noun_phrases: [phrase], forum: null, voteKind: null, voteClosed: false, occurring: false, unlisted: true, occurrence: object.i };
      used.add(prep.i);
      used.add(object.i);
      stampClearance(added, tokens, object, lemma, catalog);
      circumstances.push(added);
    }
  }
  for (const scene of circumstances) {
    if (scene.unlisted || !placeAttachment(scene.relation) || scene.forum) continue;
    if (scene.noun_phrases.some((phrase) => listedPlace(phrase.head, catalog) || phrase.modifiers.some((modifier) => Boolean(attachmentForum(modifier, catalog, true, true))))) continue;
    const own = scene.occurrence !== undefined ? tokens[scene.occurrence] : undefined;
    const bareGerund = Boolean(scene.predicate && own && (own.pos === "VERB" || own.tag === "VBG") && scene.noun_phrases.length === 1 && sameLemma(phraseHead(scene), depLemma(own)));
    if (scene.predicate && !bareGerund) continue;
    stampClearance(scene, tokens, takeOccurrence(tokens, scene.relation, phraseHead(scene), used, scene.occurrence), lemma, catalog);
    scene.unlisted = true;
  }
  const hosts = [subject, ...objects, ...circumstances.flatMap((scene) => scene.noun_phrases)].filter((phrase): phrase is NounPhrase => Boolean(phrase));
  for (const phrase of hosts) {
    for (const modifier of phrase.modifiers) {
      if (!limitingModifier(modifier, catalog)) continue;
      const added = { relation: modifier.kind || "in", predicate: null, noun_phrases: [{ text: modifier.lemma, head: modifier.lemma, modifiers: modifier.modifiers ?? [] }], forum: null, voteKind: null, voteClosed: false, occurring: false, unlisted: true, occurrence: modifier.occurrence };
      stampClearance(added, tokens, takeOccurrence(tokens, added.relation, phraseHead(added), used, added.occurrence), lemma, catalog);
      circumstances.push(added);
    }
  }
  carryQuestionOccurrences(tokens, root, circumstances, lemma, catalog);
}

const SHARED_OCCURRENCE = -1;

function lexicalPredicateOf(tokens: DepToken[], tok: DepToken): DepToken {
  if (tok.pos === "AUX" && (tok.dep === "ROOT" || tok.head === tok.i)) {
    const verbs = depKids(tokens, tok.i).filter((child) => child.pos === "VERB" && (child.dep === "conj" || child.dep === "xcomp" || child.dep === "ccomp" || child.dep === "attr" || child.dep === "acomp"));
    if (verbs.length === 1) return verbs[0];
  }
  return tok;
}

function occurrenceOwner(tokens: DepToken[], tok: DepToken): number {
  let current: DepToken | undefined = tok;
  const seen = new Set<number>();
  while (current && !seen.has(current.i)) {
    seen.add(current.i);
    if (current.i !== tok.i && (current.dep === "nsubj" || current.dep === "nsubjpass")) return SHARED_OCCURRENCE;
    if (current.pos === "VERB") {
      const host = tokens[current.head];
      const nested = current.dep === "pcomp" || (host && host.dep === "prep");
      if (!nested) return current.i;
    }
    if (current.dep === "conj" && (current.pos === "AUX" || current.pos === "NOUN")) {
      const host = tokens[current.head];
      if (host && host.dep !== "prep" && host.dep !== "pobj" && host.dep !== "pcomp") return current.i;
    }
    if (current.dep === "ROOT" || current.head === current.i) {
      if (current.pos === "AUX") {
        const lexical = lexicalPredicateOf(tokens, current);
        if (lexical.i !== current.i) return SHARED_OCCURRENCE;
      }
      return current.i;
    }
    current = tokens[current.head];
  }
  return SHARED_OCCURRENCE;
}

function reachesRoot(tokens: DepToken[], tok: DepToken): boolean {
  let current: DepToken | undefined = tok;
  const seen = new Set<number>();
  while (current && !seen.has(current.i)) {
    seen.add(current.i);
    if (current.dep === "ROOT" || current.head === current.i) return true;
    current = tokens[current.head];
  }
  return false;
}

function readingPredicate(tokens: DepToken[], root: DepToken): number {
  const lexical = lexicalPredicateOf(tokens, root);
  if (lexical.pos === "VERB") {
    const host = tokens[lexical.head];
    if (lexical.dep === "pcomp" || (host && host.dep === "prep")) return occurrenceOwner(tokens, lexical);
  }
  return lexical.i;
}

function ownedElsewhere(tokens: DepToken[], prep: DepToken, mine: number): boolean {
  const owner = occurrenceOwner(tokens, prep);
  if (owner === SHARED_OCCURRENCE) return false;
  const owned = tokens[owner];
  if (!owned || !reachesRoot(tokens, owned)) return false;
  const reading = tokens[mine];
  if (!reading || !reachesRoot(tokens, reading)) return false;
  return owner !== mine;
}

function coordinatedVerbPredicate(tokens: DepToken[], clause: DepToken): boolean {
  if (clause.dep !== "conj" || clause.pos !== "VERB") return false;
  const host = tokens[clause.head];
  if (!host || host.i === clause.i) return false;
  return lexicalPredicateOf(tokens, host).pos === "VERB";
}

function occurrenceAccounted(tokens: DepToken[], prep: DepToken, object: DepToken, phrase: NounPhrase, lemma: string, catalog: Catalog): boolean {
  const owner = tokens[occurrenceOwner(tokens, prep)];
  if (!owner || owner.pos !== "VERB") return false;
  const scene: Circumstance = { relation: depLemma(prep), predicate: null, noun_phrases: [phrase], forum: null, voteKind: null, voteClosed: false, occurring: false, unlisted: true, occurrence: object.i };
  const attachments = complementCatalog().gerund_place_attachments ?? [];
  const relations = [scene.relation, ...attachments.filter((item) => item !== scene.relation)];
  for (const relation of relations) {
    const held: Circumstance = { ...scene, relation };
    if (actClearance(tokens, held, object, depLemma(owner), catalog).length) return true;
    if (actClearance(tokens, held, object, lemma, catalog).length) return true;
  }
  return false;
}

function listedIn(list: string[] | undefined, word: string): boolean {
  return (list ?? []).some((item) => sameLemma(item, word));
}

function gerundSelects(gerund: string, relation: string, catalog: Catalog): boolean {
  const lists = complementCatalog();
  if ((lists.gerund_selected ?? []).some((item) => item.relation === relation && sameLemma(item.verb, gerund))) return true;
  const roles = lists.gerund_complement_roles ?? [];
  for (const term of actTerms(gerund, catalog)) {
    const words: string[] = [];
    let word = "";
    for (const character of (term.termText || "").toLowerCase()) {
      const space = character === " " || character === "\n" || character === "\t" || character === "\r";
      if (space) {
        if (word) words.push(word);
        word = "";
      } else word += character;
    }
    if (word) words.push(word);
    let follows = false;
    for (let i = 0; i + 1 < words.length; i++) if (sameLemma(words[i], gerund) && words[i + 1] === relation) follows = true;
    if (!follows) continue;
    if (term.objects.some((item) => roles.includes((item as { role?: string }).role || ""))) return true;
  }
  return false;
}

function gerundTimeHead(reached: DepToken, catalog: Catalog, events: boolean): boolean {
  const lists = complementCatalog();
  const head = depLemma(reached);
  if (catalog.dayNouns.has(head) || listedIn(lists.duration, head) || listedIn(lists.gerund_time_heads, head)) return true;
  return events && listedIn(lists.gerund_event_heads, head);
}

function hostHasTime(tokens: DepToken[], host: DepToken, catalog: Catalog): boolean {
  return depKids(tokens, host.i).some((child) => {
    if (child.dep !== "prep") return false;
    const held = depKids(tokens, child.i).find((item) => item.dep === "pobj");
    return Boolean(held && gerundTimeHead(held, catalog, false));
  });
}

function gerundWithOpen(gerund: string, catalog: Catalog): boolean {
  const lists = complementCatalog();
  if (listedIn(lists.gerund_with_adjunct_verbs, gerund)) return true;
  return actTerms(gerund, catalog).some((term) => term.objects.some((item) => directRole((item as { role?: string }).role)));
}

function gerundLeavesOpen(gerund: string, relation: string, catalog: Catalog): boolean {
  if (gerundWithOpen(gerund, catalog)) return true;
  const lists = complementCatalog();
  if ((lists.gerund_open_adjunct ?? []).some((item) => item.relation === relation && sameLemma(item.verb, gerund))) return true;
  return actTerms(gerund, catalog).some((term) => (term.circumstances ?? []).some((item) => item.relation === relation));
}

function carryQuestionOccurrences(tokens: DepToken[], root: DepToken, circumstances: Circumstance[], lemma: string, catalog: Catalog): void {
  if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY !== "1") return;
  const recorded = new Set<number>();
  for (const scene of circumstances) if (scene.occurrence !== undefined) recorded.add(scene.occurrence);
  const mine = readingPredicate(tokens, root);
  const carry = (prep: DepToken, object: DepToken) => {
    if (recorded.has(object.i)) return;
    if (ownedElsewhere(tokens, prep, mine)) return;
    const phrase = depPhrase(tokens, object);
    if (depForum(phrase, catalog, true) || listedPlace(phrase.head, catalog)) return;
    const added: Circumstance = { relation: depLemma(prep), predicate: null, noun_phrases: [phrase], forum: null, voteKind: null, voteClosed: false, occurring: false, unlisted: true, occurrence: object.i };
    stampClearance(added, tokens, object, lemma, catalog);
    circumstances.push(added);
    recorded.add(object.i);
  };
  const attachmentPreps = tokens.filter((tok) => {
    if (!placeAttachment(depLemma(tok))) return false;
    if (tok.dep === "prep") return true;
    if (tok.dep !== "conj" || tok.pos !== "ADP") return false;
    const host = tokens[tok.head];
    return Boolean(host && placeAttachment(depLemma(host)) && (host.dep === "prep" || host.dep === "conj"));
  });
  for (const prep of attachmentPreps) {
    const object = depKids(tokens, prep.i).find((tok) => tok.dep === "pobj" || tok.dep === "pcomp");
    if (!object) continue;
    const gerund = object.pos === "VERB" || object.tag === "VBG";
    if (gerund) {
      const nominal = (tok: DepToken | undefined) => Boolean(tok && (tok.pos === "NOUN" || tok.pos === "PROPN" || tok.pos === "NUM"));
      const host = tokens[prep.head];
      const adjunctPrep = (innerPrep: DepToken, reached: DepToken): boolean => {
        const relation = depLemma(innerPrep);
        const lists = complementCatalog();
        const gerundLemma = depLemma(object);
        if ((lists.gerund_temporal_event ?? []).includes(relation) && gerundTimeHead(reached, catalog, false)) return true;
        if (gerundSelects(gerundLemma, relation, catalog)) return false;
        if ((lists.gerund_adjunct ?? []).includes(relation)) return true;
        if ((lists.gerund_temporal_event ?? []).includes(relation) && gerundTimeHead(reached, catalog, true) && gerundLeavesOpen(gerundLemma, relation, catalog)) return true;
        if ((lists.gerund_temporal_event ?? []).includes(relation) && reached.pos === "PRON" && host && hostHasTime(tokens, host, catalog)) return true;
        if ((lists.gerund_temporal_span ?? []).includes(relation) && gerundTimeHead(reached, catalog, false)) return true;
        if ((lists.gerund_absence ?? []).includes(relation) && listedIn(lists.gerund_absence_heads, depLemma(reached)) && gerundLeavesOpen(gerundLemma, relation, catalog)) return true;
        if ((lists.gerund_adjunct_when_head ?? []).includes(relation) && (lists.gerund_adjunct_heads ?? []).some((head) => sameLemma(head, depLemma(reached))) && gerundWithOpen(gerundLemma, catalog)) return true;
        if (!host || !gerundTimeHead(reached, catalog, false)) return false;
        return depKids(tokens, host.i).some((sibling) => {
          if (sibling.i === prep.i || sibling.dep !== "prep" || depLemma(sibling) !== relation) return false;
          const held = depKids(tokens, sibling.i).find((child) => child.dep === "pobj");
          return Boolean(held && sameLemma(depLemma(held), depLemma(reached)));
        });
      };
      const inner = depKids(tokens, object.i).find((tok) => {
        if ((tok.dep === "dobj" || tok.dep === "obj" || tok.dep === "nsubjpass") && nominal(tok)) return true;
        if (tok.dep !== "prep") return false;
        const reached = depKids(tokens, tok.i).find((child) => child.dep === "pobj");
        if (!reached || !(nominal(reached) || reached.pos === "PRON")) return false;
        return !adjunctPrep(tok, reached);
      });
      if (!inner) continue;
      let present = false;
      for (const scene of circumstances) {
        if (scene.occurrence !== object.i) continue;
        present = true;
        if (scene.unlisted || scene.forum) continue;
        const gerundScene: Circumstance = { ...scene, noun_phrases: [depPhrase(tokens, object)] };
        scene.cleared = actClearance(tokens, gerundScene, object, lemma, catalog);
        if (!scene.cleared.length) delete scene.cleared;
        scene.unlisted = true;
      }
      if (!present) {
        if (ownedElsewhere(tokens, prep, mine)) continue;
        const phrase = depPhrase(tokens, object);
        if (depForum(phrase, catalog, true) || listedPlace(phrase.head, catalog)) continue;
        const added: Circumstance = { relation: depLemma(prep), predicate: null, noun_phrases: [phrase], forum: null, voteKind: null, voteClosed: false, occurring: false, unlisted: true, occurrence: object.i };
        stampClearance(added, tokens, object, lemma, catalog);
        circumstances.push(added);
        recorded.add(object.i);
      }
      continue;
    }
    const covered = circumstances.some((scene) => scene.occurrence === undefined && scene.relation === depLemma(prep) && sameLemma(phraseHead(scene), depLemma(object)));
    if (!covered) carry(prep, object);
    const queue = [object];
    while (queue.length) {
      const noun = queue.shift()!;
      for (const child of depKids(tokens, noun.i)) {
        if (child.dep !== "conj") continue;
        queue.push(child);
        if ((child.pos === "NOUN" || child.pos === "PROPN") && sameLemma(depLemma(child), depLemma(object))) carry(prep, child);
      }
    }
    let end = object.i;
    const stack = [object];
    const seenEnd = new Set<number>();
    while (stack.length) {
      const item = stack.pop()!;
      if (seenEnd.has(item.i)) continue;
      seenEnd.add(item.i);
      if (item.i > end) end = item.i;
      for (const child of depKids(tokens, item.i)) stack.push(child);
    }
    const comma = tokens[end + 1];
    const repeat = tokens[end + 2];
    if (comma && comma.text === "," && repeat && (repeat.pos === "NOUN" || repeat.pos === "PROPN") && sameLemma(depLemma(repeat), depLemma(object))) {
      const determined = depKids(tokens, repeat.i).some((child) => child.dep === "det");
      if (!determined && (repeat.dep === "npadvmod" || repeat.dep === "conj" || repeat.dep === "appos" || repeat.dep === "dep")) carry(prep, repeat);
    }
  }
}

function depReading(tokens: DepToken[], root: DepToken, catalog: Catalog, normalize = false): Reading {
  const resolveBare = normalize;
  const predicate = depPredicate(tokens, root, catalog);
  let subjectTok = depSubject(tokens, predicate, root, normalize, catalog);
  if (!subjectTok && predicate.pos === "NOUN" && depKids(tokens, predicate.i).some((tok) => tok.dep === "aux" && depLemma(tok) === "be")) subjectTok = predicate;
  const subjectVerb = subjectTok ? deverbal(depLemma(subjectTok), catalog.predicates) : null;
  const passive = depKids(tokens, predicate.i).some((tok) => tok.dep === "nsubjpass" || tok.dep === "auxpass");
  const existential = depKids(tokens, root.i).some((tok) => tok.dep === "expl");
  let lemma = depLemma(predicate);
  let voice = passive ? "passive" : "active";
  if (subjectVerb && (!catalog.predicates.has(depLemma(root)) || depLemma(root) === "be" || subjectVerb === lemma)) {
    lemma = subjectVerb;
    voice = "nominal";
  }
  const origin = tokens[predicate.i];
  if (origin && storedNominal(origin, catalog) === lemma) voice = "nominal";
  if (origin && origin.dep === "acl" && depLemma(root) === "be" && tokens[origin.head] && (tokens[origin.head].dep === "attr" || tokens[origin.head].dep === "acomp")) voice = "passive";
  if (origin && depKids(tokens, origin.i).some((tok) => tok.dep === "aux" && depLemma(tok) === "be") && (origin.tag === "VBN" || (origin.morph || "").includes("Part")) && depKids(tokens, origin.i).some((tok) => tok.dep === "nsubj")) voice = "passive";
  if (existential) voice = "existential";
  const interrogativeSubject = Boolean(subjectTok && subjectTok.pos === "PRON" && catalog.interrogativeSubjects.has(depLemma(subjectTok)));
  const subject = subjectTok && depLemma(subjectTok) !== "there" && !interrogativeSubject ? depPhrase(tokens, subjectTok) : null;
  let agents: string[] | undefined;
  let compoundAgent = false;
  if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1") {
    let current: DepToken | undefined = predicate;
    const seen = new Set<number>();
    let found: DepToken | undefined;
    while (current && !seen.has(current.i)) {
      seen.add(current.i);
      const child = depKids(tokens, current.i).find((tok) => (tok.dep === "nsubj" || tok.dep === "nsubjpass") && tok.pos !== "PRON");
      if (child) {
        found = child;
        break;
      }
      if ((current.dep === "nsubj" || current.dep === "nsubjpass") && current.pos !== "PRON") {
        found = current;
        break;
      }
      const parent: DepToken | undefined = tokens[current.head];
      if (!parent || parent.i === current.i) break;
      current = parent;
    }
    if (!found) {
      const compound = leadingCompound(tokens, predicate);
      const object = compound ? depKids(tokens, predicate.i).find((tok) => (tok.dep === "dobj" || tok.dep === "obj") && depLemma(tok) === depLemma(compound)) : undefined;
      if (compound && object) {
        found = compound;
        compoundAgent = true;
      }
    }
    if (found) {
      const phrase = depPhrase(tokens, found);
      const performer = phrasePerformer(phrase.text, phrase.head, phrase.modifiers, phrase.parts);
      if (performer) agents = [performer];
    }
  }
  if (interrogativeSubject && voice === "active") voice = "existential";
  if (subject && subjectTok) {
    for (const clause of depKids(tokens, subjectTok.i)) {
      if (clause.dep !== "relcl" && clause.dep !== "acl") continue;
      if (normalize && permissionFrame(clause) && depKids(tokens, clause.i).some((tok) => tok.dep === "xcomp")) continue;
      subject.modifiers.push({ lemma: depLemma(clause), kind: "nominal" });
    }
    if (normalize) subject.modifiers = subject.modifiers.filter((modifier) => !depKids(tokens, subjectTok.i).some((tok) => permissionFrame(tok) && depLemma(tok) === modifier.lemma && depKids(tokens, tok.i).some((child) => child.dep === "xcomp")));
  }
  const objects = depObjects(tokens, { ...predicate, lemma }, root, subjectTok, catalog);
  const circumstances = depCircumstances(tokens, predicate, root, catalog, resolveBare);
  const complementTokens = depKids(tokens, predicate.i).filter((tok) => tok.dep === "ccomp");
  const complements = complementTokens.flatMap((tok) => [depLemma(tok), ...depKids(tokens, tok.i).filter((child) => child.dep === "dobj" || child.dep === "nsubj" || child.dep === "nsubjpass" || child.dep === "obj").map((child) => depLemma(child))]);
  const manner = depKids(tokens, predicate.i).filter((tok) => tok.dep === "advmod").map((tok) => depLemma(tok));
  const nestedForum = (phrase: NounPhrase): string | null => {
    const direct = depForum(phrase, catalog, resolveBare);
    if (direct) return direct;
    for (const modifier of phrase.modifiers) {
      const forum = resolveBare
        ? attachmentForum(modifier, catalog, resolveBare)
        : depForum({ text: modifier.lemma, head: modifier.lemma, modifiers: phrase.modifiers.filter((item) => item !== modifier) }, catalog, false);
      if (forum) return forum;
    }
    return null;
  };
  const forumPhrase = (phrase: NounPhrase): string | null => catalog.actorHeads.has(phrase.head) ? null : nestedForum(phrase);
  const pastForum = new Set(circumstances.filter((item) => item.predicate?.tense === "past" && item.forum).map((item) => item.forum));
  const subjectForum = resolveBare && subject ? subject.modifiers.reduce<string | null>((found, modifier) => found || attachmentForum(modifier, catalog, resolveBare, true), null) : null;
  const attachedForum = resolveBare ? circumstances.flatMap((item) => item.noun_phrases).reduce<string | null>((found, phrase) => {
    if (found) return found;
    for (const modifier of phrase.modifiers) {
      const forum = attachmentForum(modifier, catalog, resolveBare, true);
      if (forum) return forum;
    }
    return null;
  }, null) : null;
  if (resolveBare) noteUnlisted(tokens, root, circumstances, subject, objects, lemma, catalog);
  const forum = circumstances.filter((item) => item.relation !== "where" && item.predicate?.tense !== "past" && item.predicate?.polarity !== "negative" && !pastForum.has(item.forum) && !catalog.outsideMarkers.has(item.relation) && item.relation !== "before" && item.relation !== "until" && (!CONDITIONAL.has(item.relation) || (item.predicate != null && near(item.predicate.lemma, lemma))) && !(item.relation === "when" && item.predicate && !near(item.predicate.lemma, lemma) && item.predicate.lemma !== "be")).map((item) => item.forum).find((item) => item) || objects.map((object) => forumPhrase(object)).find((item) => item) || subjectForum || null;
  const addedForum = circumstances.find((item) => item.relation === "where" && item.forum)?.forum || attachedForum || null;
  const voteKind = objects.map((object) => (object.head === catalog.voteHead ? voteOfPhrase(object, catalog) : null)).find((item) => item) || circumstances.find((item) => item.voteKind && !SUBSEQUENT.has(item.relation))?.voteKind || null;
  const own = depKids(tokens, predicate.i).filter((tok) => tok.dep === "aux" || tok.dep === "auxpass" || tok.dep === "neg");
  const ownLemmas = own.map((tok) => depLemma(tok));
  let modality = "none";
  const obligationHost = tokens[predicate.head];
  if (ownLemmas.some((item) => OBLIGATION.has(item)) || (predicate.i === root.i && OBLIGATION.has(depLemma(root))) || depKids(tokens, predicate.i).some((tok) => wraps(tok)) || (predicate.i === root.i && depKids(tokens, root.i).some((tok) => wraps(tok))) || (obligationHost && wraps(obligationHost)) || (obligationHost && depKids(tokens, obligationHost.i).some((tok) => wraps(tok)))) modality = "obligation";
  else if (depKids(tokens, predicate.i).some((tok) => PERMISSION_WRAP.has(depLemma(tok))) || (predicate.i === root.i && depKids(tokens, root.i).some((tok) => PERMISSION_WRAP.has(depLemma(tok)))) || (obligationHost && PERMISSION_WRAP.has(depLemma(obligationHost))) || tokens.some((tok) => PERMISSION_WRAP.has(depLemma(tok)))) modality = "permission";
  else if (ownLemmas.some((item) => PERMISSION.has(item))) modality = "permission";
  const negative = clauseNegative(tokens, predicate);
  const tense = clauseTense(tokens, predicate, catalog, false);
  const pointHost = tokens[predicate.head];
  const pointKids = [...depKids(tokens, predicate.i), ...(pointHost && wraps(pointHost) ? depKids(tokens, pointHost.i) : [])];
  if (predicate.dep === "nsubj" || predicate.dep === "nsubjpass") pointKids.push(...depKids(tokens, root.i).filter((tok) => tok.dep === "advmod"));
  const modified = pointKids.find((tok) => depKids(tokens, tok.i).some((child) => depLemma(child) === "how"));
  const how = modified ? depKids(tokens, modified.i).find((tok) => depLemma(tok) === "how") : pointKids.find((tok) => depLemma(tok) === "how") ?? (depLemma(predicate) === "how" ? predicate : undefined);
  const howHost = how && how.dep === "advmod" ? tokens[how.head] : undefined;
  const soon = modified && modified.i !== predicate.i ? modified : howHost && howHost.i !== predicate.i ? howHost : undefined;
  const point = pointKids.find((tok) => tok.dep === "advmod" && (depLemma(tok) === "where" || depLemma(tok) === "when" || depLemma(tok) === "who"));
  const pointType = how && soon && depLemma(soon) !== "how" ? `${depLemma(how)} ${depLemma(soon)}` : point ? depLemma(point) : how ? "manner" : "whether";
  const host = passiveHost(tokens, predicate);
  const askedPassive = passive || Boolean(host);
  const candidates = normalize && askedPassive ? askedByPhrases(tokens, predicate, root) : [];
  const chosen = candidates.find((item) => actorSubject(item.person, tokens, catalog));
  const recognized = chosen ? actorSubject(chosen.person, tokens, catalog) : null;
  const patient = depKids(tokens, predicate.i).find((tok) => tok.dep === "nsubjpass")
    || (host ? depKids(tokens, host.i).find((tok) => tok.dep === "nsubjpass") : undefined)
    || depKids(tokens, root.i).find((tok) => tok.dep === "nsubjpass");
  let roleSubject = subject;
  let roleObjects = objects;
  let roleVoice = voice;
  let roleCircumstances = circumstances;
  if (normalize && askedPassive && (voice === "passive" || Boolean(host))) {
    roleVoice = "active";
    if (recognized && chosen) {
      roleSubject = recognized;
      roleObjects = objects.filter((object) => object.head !== depLemma(chosen.person));
      roleCircumstances = circumstances.filter((item) => item.relation !== "by" || !item.noun_phrases.some((phrase) => phrase.head === depLemma(chosen.person) || phrase.head === recognized.head));
    } else roleSubject = null;
    for (const item of candidates) {
      if (chosen && item.person.i === chosen.person.i) continue;
      if (item.marker.dep !== "agent") continue;
      const phrase = depPhrase(tokens, item.person);
      const recorded = roleCircumstances.some((entry) => entry.relation === "by" && entry.noun_phrases.some((noun) => noun.head === phrase.head));
      if (!recorded) roleCircumstances = [...roleCircumstances, { relation: "by", predicate: null, noun_phrases: [phrase], forum: null, voteKind: null, voteClosed: false, occurring: false }];
    }
    if (patient && !roleObjects.some((object) => near(object.head, depLemma(patient)))) roleObjects = [...roleObjects, depPhrase(tokens, patient)];
  }
  if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1") {
    const office = askedByPhrases(tokens, predicate, root).map((item) => actorSubject(item.person, tokens, catalog)).find((phrase) => phrase && phrase.modifiers.length > 1)
      || (subjectTok ? actorSubject(subjectTok, tokens, catalog) : null);
    if (office && office.modifiers.length > 1) roleSubject = office;
  }
  const reading: Reading = {
    text: tokens.map((tok) => tok.text).join(" "),
    predicate: { lemma, voice: roleVoice, polarity: negative ? "negative" : "positive", tense },
    subject: roleSubject,
    objects: roleObjects,
    circumstances: roleCircumstances,
    forum,
    point: { type: pointType, matter: "general" },
    modality,
    voteKind,
    voteClosed: circumstances.some((item) => item.voteClosed),
    occurring: circumstances.some((item) => item.occurring),
    addedForum,
    complements,
    manner,
    outside: outsideHouse(tokens, catalog),
    agents,
  };
  if (compoundAgent) compoundNamed.add(reading);
  return reading;
}

function outsideHouse(tokens: DepToken[], catalog: Catalog): boolean {
  const known = (lemma: string) => catalog.electionActors.has(lemma) || catalog.electionHeads.has(lemma) || catalog.houseNames.has(lemma) || catalog.ownModifiers.has(lemma);
  const hyphenElection = (tok: DepToken) => {
    const text = (tok.text || "").toLowerCase();
    if (text.includes("-")) {
      const tail = text.split("-").pop() || "";
      if (catalog.electionHeads.has(tail) && catalog.outsideMarkers.has(text)) return true;
    }
    const hyphen = tokens.find((item) => item.i === tok.i + 1 && item.text === "-");
    const tail = hyphen ? tokens.find((item) => item.i === tok.i + 2) : undefined;
    return Boolean(tail && catalog.electionHeads.has(depLemma(tail)) && catalog.outsideMarkers.has(`${depLemma(tok)}-${depLemma(tail)}`));
  };
  if (tokens.some((tok) => hyphenElection(tok))) return true;
  const elections = tokens.filter((tok) => catalog.electionHeads.has(depLemma(tok)));
  const linked = (election: DepToken): DepToken[] => {
    const seen = new Set<number>();
    const found: DepToken[] = [];
    const walk = (tok: DepToken | undefined) => {
      if (!tok || seen.has(tok.i)) return;
      seen.add(tok.i);
      found.push(tok);
      for (const child of depKids(tokens, tok.i)) {
        if (child.dep === "amod" || child.dep === "compound" || child.dep === "appos" || child.dep === "det" || child.dep === "prep" || child.dep === "acl" || child.dep === "relcl" || child.dep === "xcomp" || child.dep === "pobj" || child.dep === "pcomp") walk(child);
      }
    };
    walk(election);
    for (const vote of tokens) {
      if (depLemma(vote) !== catalog.voteHead) continue;
      for (const child of depKids(tokens, vote.i)) if (child.dep === "acl" && child.i > election.i) walk(child);
    }
    return found;
  };
  const foreign = elections.some((election) => linked(election).some((tok) => {
    const lemma = depLemma(tok);
    if (catalog.outsideMarkers.has(lemma) || catalog.outsideMarkers.has((tok.text || "").toLowerCase())) return true;
    if ((tok.pos === "PROPN" || tok.pos === "ADJ") && !known(lemma)) return true;
    if (catalog.houseNames.has(lemma)) {
      const possessor = depKids(tokens, tok.i).find((child) => child.dep === "poss" && child.pos === "PRON");
      return Boolean(possessor && depLemma(possessor) !== "our");
    }
    return false;
  }));
  if (foreign) return true;
  const attached = elections.some((election) => {
    const parent = tokens[election.head];
    return Boolean(parent && (SUBSEQUENT.has(depLemma(parent)) || depLemma(parent) === "before"));
  });
  if (attached) return true;
  return tokens.some((tok) => {
    if (tok.dep !== "advcl" && tok.dep !== "ccomp") return false;
    const mark = clauseMark(tokens, tok);
    if (mark !== "before" && !SUBSEQUENT.has(mark)) return false;
    const person = depKids(tokens, tok.i).find((child) => (child.dep === "nsubj" || child.dep === "nsubjpass" || child.dep === "dobj") && catalog.electionActors.has(depLemma(child)));
    if (!person) return false;
    return catalog.terms.some((term) => term.predicate === depLemma(tok) && term.objects.some((object) => catalog.actorHeads.has(object.head) || catalog.electionHeads.has(object.head)));
  });
}

function depReadings(tokens: DepToken[], catalog: Catalog, normalize = false): Reading[] {
  const root = tokens.find((tok) => tok.dep === "ROOT") ?? tokens.find((tok) => tok.head === tok.i) ?? tokens[0];
  if (!root) return [];
  const regions = regionOf(tokens, catalog);
  const coordinated = tokens.filter((tok) => (tok.dep === "conj" && tok.head === root.i || tok.dep === "pcomp") && tok.i !== root.i && (tok.pos === "VERB" || tok.pos === "AUX" || tok.pos === "NOUN") && !(tok.dep === "pcomp" && regions.has(tok.i)));
  const asking = tokens.filter((tok) => {
    if (tok.i === root.i || (tok.dep !== "acl" && tok.dep !== "relcl")) return false;
    const host = tokens[tok.head];
    return placedVoteNoun(tokens, host, catalog) && opensAsking(tokens, host, tok, catalog);
  });
  const roots = [root, ...coordinated, ...asking];
  return roots.map((item) => depReading(tokens, item, catalog, normalize)).filter((reading) => reading.predicate || reading.subject || reading.objects.length || reading.circumstances.length);
}

function readQuestion(text: string): Reading[] {
  const cached = readingCache.get(text);
  if (cached) return cached;
  const catalog = buildCatalog();
  const tokens = questionTokens(text);
  const committed = committedDependencies().has(text);
  nestedPlaces = !committed;
  const readings = tokens ? depReadings(tokens, catalog, !committed) : [];
  if (!committed) {
    for (const reading of readings) {
      reading.opened = true;
      reading.openForum = true;
    }
  }
  if (tokens || committed) readingCache.set(text, readings);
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
    ...((reading as Reading).complements ?? []),
    ...((reading as Reading).manner ?? []),
  ];
  if (reading.predicate?.lemma) heads.push(reading.predicate.lemma);
  return heads.filter((head) => head.length > 2);
}

let performerHeads: Set<string> | null = null;

function storedPerformer(head: string): boolean {
  if (!performerHeads) {
    const heads = new Set<string>();
    for (const row of loadAuthority().stored) {
      for (const actor of row.actors ?? []) {
        const role = actor.role || actor.reading?.role;
        if (role !== "performs") continue;
        const name = actor.reading?.subject?.head;
        if (name) heads.add(name);
      }
    }
    performerHeads = heads;
  }
  return [...performerHeads].some((item) => item === head || wordNear(item, head));
}

function frontedAside(reading: Reading): boolean {
  if (reading.carried || !reading.subject?.head || !reading.objects.length) return false;
  const parts = reading.subject.parts ?? wordParts(reading.subject.head);
  if (proceduralActorPhrase(reading.subject.head, parts)) return false;
  return storedPerformer(reading.subject.head);
}

function coveredObjects(term: TermEntry, reading: Reading, catalog: Catalog): boolean {
  const heads = askingHeads(reading, false);
  if (reading.predicate?.voice === "passive" || reading.predicate?.voice === "nominal") heads.push(...phraseHeads(reading.subject || undefined));
  const subjectHeads = frontedAside(reading) ? phraseHeads(reading.subject || undefined) : [];
  const copiedIntoObject = (head: string) => reading.objects.some((object) => near(object.head, head) || contentModifiers(object).some((modifier) => near(modifier, head)));
  const anotherObject = reading.objects.some((object) => !subjectHeads.some((head) => near(object.head, head)));
  const aside = subjectHeads.filter((head) => {
    if (reading.subject && !near(head, reading.subject.head) && reading.objects.some((object) => near(object.head, head))) return false;
    if (!copiedIntoObject(head)) return true;
    return anotherObject && Boolean(reading.subject && near(head, reading.subject.head));
  });
  const usable = aside.length ? heads.filter((head) => !aside.some((skip) => near(head, skip))) : heads;
  const bare = catalog.wholeForum;
  return term.objects.every((object) => {
    if (!usable.some((head) => near(head, object.head))) return false;
    if (subset(contentModifiers(object), heads)) {
      const asked = reading.objects.find((item) => near(item.head, object.head));
      const extraItems = asked ? asked.modifiers.filter((modifier) => !contentModifiers(object).some((kept) => near(kept, modifier.lemma)) && !catalog.committeeWholeModifiers.has(modifier.lemma)) : [];
      const excused = new Set<Modifier>();
      if (reading.openForum && asked) {
        const excuse = (modifier: Modifier) => {
          const forum = attachmentForum(modifier, catalog, true, true);
          if (forum && !(term.forum && forum !== term.forum)) {
            excused.add(modifier);
            for (const own of modifier.modifiers ?? []) excused.add(own);
          }
          for (const child of modifier.modifiers ?? []) excuse(child);
        };
        for (const modifier of asked.modifiers) excuse(modifier);
      }
      if (extraItems.some((item) => {
        const modifier = item.lemma;
        if (excused.has(item)) return false;
        if (PERMISSION.has(modifier) || OBLIGATION.has(modifier) || FUTURE.has(modifier)) return false;
        if (asked?.modifiers.some((item) => item.kind === "possessive" && (item.lemma === modifier || item.head === modifier))) return false;
        const kinds = [...catalog.voteByHead.values()].flat().filter((pattern) => pattern.voteKind && pattern.modifiers.some((item) => near(item, modifier))).map((pattern) => pattern.voteKind);
        if (kinds.length) return !term.voteKind || !kinds.includes(term.voteKind);
        if (!asked) return false;
        const withExtra = depForum(asked, catalog, Boolean(reading.openForum));
        const without = depForum({ ...asked, modifiers: asked.modifiers.filter((item) => item.lemma !== modifier) }, catalog, Boolean(reading.openForum));
        return Boolean(withExtra && term.forum && withExtra !== term.forum && (!without || without === term.forum));
      })) return false;
      if (term.forum && term.forum === catalog.wholeForum) {
        const blocks = (item: Circumstance) => {
          const asked = Boolean(item.predicate && reading.predicate && near(item.predicate.lemma, reading.predicate.lemma) && item.predicate.polarity !== "negative" && item.predicate.tense !== "past" && item.predicate.tense !== "future");
          if (item.relation === "once") return item.predicate?.tense === "past" || item.predicate?.tense === "future";
          if (asked && !SUBSEQUENT.has(item.relation) && !catalog.outsideMarkers.has(item.relation)) return false;
          return SUBSEQUENT.has(item.relation) || CONDITIONAL.has(item.relation) || catalog.outsideMarkers.has(item.relation) || item.predicate?.polarity === "negative" || item.predicate?.tense === "past" || item.predicate?.tense === "future";
        };
        const placements = reading.circumstances.filter((item) => item.forum === term.forum);
        const otherCommittee = reading.circumstances.some((item) => item.forum && item.forum !== term.forum);
        if ((placements.length > 0 && placements.every(blocks)) || (placements.length === 0 && otherCommittee)) return false;
      }
      return true;
    }
    if (!(term.forum && bare && term.forum === bare && placedNow(reading, term.forum, catalog))) return false;
    const unnamed = contentModifiers(object).filter((modifier) => !heads.some((head) => near(head, modifier)));
    return unnamed.every((modifier) => catalog.committeeWholeModifiers.has(modifier) || catalog.placementWords.has(modifier));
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
  const circumstances = reading.circumstances.filter((item) => (includeConcessive || !concessive.has(item.relation)) && item.relation !== "where");
  return [
    ...phraseHeads(reading.subject || undefined),
    ...reading.objects.flatMap((object) => phraseHeads(object)),
    ...circumstances.flatMap((item) => item.noun_phrases.flatMap((phrase) => {
      const surrounding = SIMULTANEOUS.has(item.relation) || SUBSEQUENT.has(item.relation) || CONDITIONAL.has(item.relation);
      if (!surrounding) return phraseHeads(phrase);
      return phraseHeads({ ...phrase, modifiers: phrase.modifiers.filter((modifier) => modifier.kind !== "possessive") });
    })),
    ...(reading.complements ?? []),
    ...(reading.manner ?? []),
  ].filter((head) => head.length > 2);
}

function circumstancesNamed(term: TermEntry, reading: Reading, catalog: Catalog): boolean {
  const heads = [...askingHeads(reading, false), ...reading.circumstances.filter((item) => item.relation === "where").flatMap((item) => item.noun_phrases.flatMap((phrase) => phraseHeads(phrase)))];
  return term.circumstances.every((need) => {
    const phrases = need.noun_phrases ?? [];
    if (!phrases.length) return true;
    return phrases.every((phrase) => {
      const hosts = reading.circumstances.filter((have) => have.noun_phrases.some((got) => near(got.head, phrase.head)));
      if (SIMULTANEOUS.has(need.relation) && hosts.length && hosts.every((have) => SUBSEQUENT.has(have.relation))) return false;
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
  if (term.predicate === "be") {
    if (!term.subject?.head || !reading.subject || !near(reading.subject.head, term.subject.head)) return null;
    if (!subset(contentModifiers(term.subject), contentModifiers(reading.subject))) return null;
  }
  if (!coveredObjects(term, reading, catalog)) return null;
  if (!circumstancesNamed(term, reading, catalog)) return null;
  if (term.objects.length === 0) {
    const unnamed = catalog.terms.filter((item) => item.actId === term.actId && item.voteKind && item.voteKind !== catalog.genericVote).flatMap((item) => item.objects.flatMap((object) => contentModifiers(object))).filter((modifier) => !askingHeads(reading, false).some((head) => near(head, modifier)));
    if (unnamed.length) return null;
  }
  if (term.forum && term.forum === catalog.wholeForum) {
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
  if (!verb || !reading.predicate || near(reading.predicate.lemma, verb)) return null;
  const shifted: Reading = { ...reading, predicate: { ...reading.predicate, lemma: verb, voice: "nominal" } };
  let best: { id: string; score: number } | null = null;
  for (const term of catalog.terms) {
    if (!near(term.predicate, verb)) continue;
    const score = scoreTerm(term, shifted, catalog);
    if (score == null) continue;
    if (!best || score > best.score) best = { id: term.actId, score };
  }
  return best;
}

function fromVote(reading: Reading, catalog: Catalog): { id: string; score: number } | null {
  const from = reading.circumstances.find((item) => item.relation === "from");
  const manner = reading.manner ?? [];
  if (!from || !manner.length) return null;
  const fromHeads = from.noun_phrases.flatMap((phrase) => phraseHeads(phrase));
  let best: { id: string; score: number } | null = null;
  for (const term of catalog.terms) {
    const groups = term.circumstances.filter((item) => item.relation === "from" && (item.noun_phrases ?? []).length > 1);
    const matched = groups.some((group) => {
      const heads = (group.noun_phrases ?? []).map((phrase) => phrase.head);
      const mannerNamed = heads.some((head) => manner.some((got) => near(got, head)));
      const partyNamed = heads.some((head) => fromHeads.some((got) => near(got, head)) && !manner.some((got) => near(got, head)));
      return mannerNamed && partyNamed;
    });
    if (!matched) continue;
    const score = term.specificity + 6;
    if (!best || score > best.score) best = { id: term.actId, score };
  }
  return best;
}

function objectHeadNamed(term: TermEntry, reading: Reading): boolean {
  const heads = [...reading.objects.map((object) => object.head), ...reading.circumstances.flatMap((item) => item.noun_phrases.map((phrase) => phrase.head))];
  if (reading.subject && (reading.predicate?.voice === "passive" || reading.predicate?.voice === "nominal")) heads.push(reading.subject.head);
  return term.objects.every((object) => !object.head || heads.some((head) => wordNear(head, object.head)));
}

function placedVoteKind(reading: Reading, catalog: Catalog): string | null {
  if (reading.voteKind && reading.voteKind !== catalog.genericVote) return reading.voteKind;
  const found = reading.circumstances.find((item) => item.voteKind && item.voteKind !== catalog.genericVote && item.inCourse !== false && !SUBSEQUENT.has(item.relation));
  return found?.voteKind || null;
}

function missingWords(words: string[], asking: string[]): string[] {
  return words.filter((word) => !wordPresent(word, asking));
}

function termScope(term: TermEntry, tokens: DepToken[], catalog: Catalog, asking: string[]): string[] {
  const words = new Set(splitWords(term.termText));
  const regions = regionOf(tokens, catalog);
  const extra: string[] = [];
  for (const tok of tokens) {
    const region = regions.get(tok.i);
    if (!region || !words.has(region)) continue;
    extra.push(...tokenForms(tok).filter((form) => isContentWord(form, catalog)));
  }
  return extra.length ? [...asking, ...extra] : asking;
}

function fullWords(tokens: DepToken[], catalog: Catalog): string[] {
  return tokens.flatMap((tok) => tokenForms(tok).filter((form) => isContentWord(form, catalog)));
}

function challengerAct(chosen: string, reading: Reading, catalog: Catalog, tokens: DepToken[]): string {
  const { asking } = clauseWords(tokens, catalog);
  const whole = fullWords(tokens, catalog);
  const own = catalog.terms.filter((term) => term.actId === chosen);
  const complete = own.map((term) => termContent(term, catalog)).filter((words, index) => words.length > 0 && missingWords(words, termScope(own[index], tokens, catalog, asking)).length === 0);
  const completeCount = complete.reduce((best, words) => words.length > best ? words.length : best, 0);
  const kind = placedVoteKind(reading, catalog);
  const forum = reading.forum;
  let winner: { id: string; count: number; score: number } | null = null;
  for (const term of catalog.terms) {
    if (term.actId === chosen || term.predicate === "be") continue;
    const score = scoreTerm(term, reading, catalog);
    if (score == null) continue;
    const words = termContent(term, catalog);
    if (!words.length || missingWords(words, termScope(term, tokens, catalog, asking)).length || words.length <= completeCount) continue;
    if (!objectHeadNamed(term, reading)) continue;
    if (isKindOf(chosen, term.actId, catalog.containing)) {
      const kept = own.some((item) => {
        const have = termContent(item, catalog);
        const missing = missingWords(have, whole);
        return missing.length === 0 || (have.length > 0 && missing.every((word) => catalog.placementWords.has(reducedWord(word)) || catalog.placementWords.has(word)));
      });
      if (kept) continue;
    }
    if (kind && !isKindOf(term.actId, chosen, catalog.containing) && catalog.voteKindByAct.get(term.actId) !== kind) continue;
    if (forum && !isKindOf(term.actId, chosen, catalog.containing)) {
      const challengerForum = catalog.terms.find((item) => item.actId === term.actId && item.forum)?.forum;
      if (challengerForum !== forum) continue;
    }
    if (!winner || words.length > winner.count || (words.length === winner.count && score > winner.score)) winner = { id: term.actId, count: words.length, score };
  }
  return winner?.id ?? chosen;
}

function actsFromReading(reading: Reading, catalog: Catalog, tokens: DepToken[] = []): string[] {
  if (reading.outside && reading.predicate?.lemma === catalog.voteHead) return [];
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
        carried: true,
      };
      return actsFromReading(nested, catalog, tokens);
    }
  }
  const motion = motionAct(reading, catalog);
  let best: { id: string; score: number } | null = motion;
  const repeated = reading.subject && reading.circumstances.find((item) => item.predicate && item.noun_phrases.some((phrase) => phrase.head === reading.subject?.head));
  if (repeated?.predicate && reading.subject && reading.predicate && deverbal(reading.subject.head, catalog.predicates) === reading.predicate.lemma) {
    const shifted: Reading = { ...reading, predicate: { ...reading.predicate, lemma: repeated.predicate.lemma }, objects: [reading.subject, ...reading.objects] };
    for (const term of catalog.terms) {
      const score = scoreTerm(term, shifted, catalog);
      if (score == null) continue;
      if (!best || score > best.score) best = { id: term.actId, score };
    }
  }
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
      const score = (upgraded?.score ?? 0) + term.specificity + 1;
      upgraded = { id: term.actId, score };
    }
    const from = fromVote(reading, catalog);
    if (from) upgraded = from;
    const challenged = upgraded ? { id: challengerAct(upgraded.id, reading, catalog, tokens), score: upgraded.score } : null;
    if (reading.voteClosed && challenged) return [challenged.id];
    return challenged ? [challenged.id] : [];
  }
  const existential = existentialAct(reading, catalog);
  return existential ? [existential] : [];
}

function placedNow(reading: Reading, forum: string, catalog: Catalog): boolean {
  const bare = catalog.wholeForum;
  if (!bare || forum !== bare) return reading.forum === forum;
  const open = (item: Circumstance) => {
    const asked = Boolean(item.predicate && reading.predicate && near(item.predicate.lemma, reading.predicate.lemma) && item.predicate.polarity !== "negative" && item.predicate.tense !== "past" && item.predicate.tense !== "future");
    if (asked && !catalog.outsideMarkers.has(item.relation) && !SUBSEQUENT.has(item.relation)) return true;
    if (item.relation === "once") return item.predicate?.tense !== "past" && item.predicate?.tense !== "future";
    if (catalog.outsideMarkers.has(item.relation) || CONDITIONAL.has(item.relation) || SUBSEQUENT.has(item.relation)) return false;
    if (item.modality === "permission" || item.modality === "obligation") return false;
    if (item.predicate && (item.predicate.polarity === "negative" || item.predicate.tense === "past" || item.predicate.tense === "future")) return false;
    return true;
  };
  const placement = reading.circumstances.find((item) => item.forum === forum && open(item));
  if (!placement) return false;
  if (reading.predicate?.tense === "past" || reading.predicate?.tense === "future") return false;
  const asked = Boolean(placement.predicate && reading.predicate && near(placement.predicate.lemma, reading.predicate.lemma));
  if (asked) return true;
  const presentOnce = placement.relation === "once";
  if (placement.predicate?.lemma === "be" && !presentOnce && !SIMULTANEOUS.has(placement.relation)) return false;
  if (placement.predicate && placement.predicate.lemma !== "be" && !presentOnce && !SIMULTANEOUS.has(placement.relation)) return false;
  return presentOnce || SIMULTANEOUS.has(placement.relation);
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

export function occurringSurface(): string[] {
  return [...buildCatalog().occurringState];
}

export function structuredAskedActs(question: string): string[] {
  const catalog = buildCatalog();
  const readings = readQuestion(question);
  const tokens = questionTokens(question) ?? [];
  const ids = readings.flatMap((reading) => actsFromReading(reading, catalog, tokens));
  return [...new Set(ids)];
}

export function structuredSubjectHead(question: string): string {
  const readings = readQuestion(question);
  const asked = readings.find((reading) => reading.predicate?.lemma);
  return asked?.subject?.head || readings[0]?.subject?.head || "";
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
    const tokens = questionTokens(question) ?? [];
    const hit = group.filter((row) => ids.some((id) => rowGoverns(row, id, readings, catalog, tokens)));
    if (!hit.length) continue;
    (hit.some((row) => ids.includes(row.act_id)) ? exact : kinds).push(label);
  }
  return [...exact, ...kinds];
}

function obligationDuty(row: FrozenRow): boolean {
  const wrapper = row.decides?.reading?.predicate?.wrapper || "";
  if (!dutyCatalog.wrapper.some((word) => actorForm(word, wrapper))) return false;
  return (row.decides?.reading?.objects ?? []).some((object) => {
    const clause = object as NounPhrase & { predicate?: { lemma?: string }; noun_phrases?: { head?: string }[] };
    const verb = clause.predicate?.lemma || "";
    if (!dutyCatalog.fulfil.some((word) => actorForm(word, verb))) return false;
    return (clause.noun_phrases ?? []).some((phrase) => dutyCatalog.obligation.some((word) => actorForm(word, phrase.head || "")));
  });
}

function decidesStoredAct(row: FrozenRow, catalog: Catalog): boolean {
  const lemma = row.decides?.reading?.predicate?.lemma || "";
  return catalog.terms.some((term) => term.actId === row.act_id && actorForm(term.predicate, lemma));
}

function askedPredicates(asked: string, catalog: Catalog): string[] {
  return catalog.terms.filter((term) => term.actId === asked && term.predicate).map((term) => term.predicate);
}

function readingExpresses(reading: Reading, asked: string, catalog: Catalog): boolean {
  const own = reading.predicate?.lemma || "";
  if (!own) return false;
  const predicates = askedPredicates(asked, catalog);
  if (LIGHT.has(own) && !predicates.some((predicate) => predicate === own)) return false;
  return predicates.some((predicate) => near(own, predicate));
}

type LoosePhrase = {
  head?: string;
  text?: string;
  kind?: string;
  lemma?: string;
  predicate?: { lemma?: string; surface?: string };
  modifiers?: LoosePhrase[];
  noun_phrases?: LoosePhrase[];
};

type LooseReading = {
  text?: string;
  predicate?: { lemma?: string };
  subject?: LoosePhrase | null;
  objects?: LoosePhrase[];
  circumstances?: { relation?: string; text?: string; noun_phrases?: LoosePhrase[]; predicate?: { lemma?: string; surface?: string } }[];
  coordinated?: { lemma?: string; predicate?: { lemma?: string; surface?: string } }[];
};

function samePredicate(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (left === right || near(left, right)) return true;
  const cited = inflectionOf(left);
  if (cited && (cited === right || near(cited, right))) return true;
  const back = inflectionOf(right);
  return Boolean(back && (back === left || near(back, left)));
}

function quoteInteriors(text: string): string[] {
  const found: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const curly = text.indexOf("“", cursor);
    const straight = text.indexOf("\"", cursor);
    let start = -1;
    let mark = "";
    if (curly >= 0 && (straight < 0 || curly < straight)) {
      start = curly + 1;
      mark = "”";
    } else if (straight >= 0) {
      start = straight + 1;
      mark = "\"";
    } else break;
    const end = text.indexOf(mark, start);
    if (end < 0) break;
    found.push(text.slice(start, end).toLowerCase());
    cursor = end + mark.length;
  }
  return found;
}

function folded(text: string): string {
  let out = "";
  for (const character of text.toLowerCase()) {
    if (character.toLowerCase() !== character.toUpperCase()) out += character;
    else if (out && !out.endsWith(" ")) out += " ";
  }
  return out.trim();
}

function insideQuote(text: string, quotes: string[]): boolean {
  const body = folded(text);
  return Boolean(body) && quotes.some((quote) => folded(quote).includes(body));
}

function looseReading(reading: FrozenReading | undefined): LooseReading {
  return (reading ?? {}) as LooseReading;
}

function blankSpan(text: string, span: string): string {
  const lower = span.toLowerCase();
  const at = text.indexOf(lower);
  if (at < 0) return text;
  return text.slice(0, at) + " ".repeat(lower.length) + text.slice(at + lower.length);
}

function withoutIncidental(reading: LooseReading, quotes: string[]): string {
  let text = blankRelatives(reading.text || "", reading);
  const walk = (phrase: LoosePhrase | undefined) => {
    if (!phrase) return;
    if (phrase.kind && INCIDENTAL_KIND.has(phrase.kind) && !insideQuote(phrase.text || "", quotes) && !clauseCounts(reading.text || "", phrase.text || "")) text = blankSpan(text, phrase.text || "");
    for (const child of phrase.modifiers ?? []) walk(child);
  };
  walk(reading.subject || undefined);
  for (const object of reading.objects ?? []) walk(object);
  for (const item of reading.circumstances ?? []) {
    if (INCIDENTAL_RELATION.has(item.relation || "")) text = blankSpan(text, item.text || "");
  }
  return text;
}

const RELATIVE_AUX = new Set(["is", "are", "was", "were", "be", "been", "being", "has", "have", "had"]);

function contentClause(text: string): boolean {
  const body = folded(text);
  if (!body.startsWith("that ")) return false;
  const words = body.slice(5).split(" ").filter((word) => word);
  if (!words.length || RELATIVE_AUX.has(words[0] || "")) return false;
  if ((PERMISSION.has(words[0] || "") || OBLIGATION.has(words[0] || "") || FUTURE.has(words[0] || "")) && words.includes("be")) return false;
  return true;
}

let clausesReady = false;
const knownClause = new Map<string, string>();

function storedRelation(decision: string, span: string): string | null {
  if (!clausesReady) {
    clausesReady = true;
    const texts: string[] = [];
    for (const row of loadAuthority().stored) {
      const text = row.decides?.reading?.text || "";
      if (text && relativeTexts(row.decides?.reading).length) texts.push(text);
    }
    prepareClauseRelations(texts);
  }
  return clauseRelation(decision, span);
}

function recordedClause(decision: string, span: string): string {
  const wanted = span.toLowerCase();
  for (const row of loadAuthority().stored) {
    const text = row.decides?.reading?.text || "";
    if (text !== decision) continue;
    let found = "";
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object" || found) return;
      const record = node as { text?: string; clause?: string };
      if ((record.text || "").toLowerCase() === wanted && record.clause) found = record.clause;
      for (const value of Object.values(node as Record<string, unknown>)) walk(value);
    };
    walk(row.decides?.reading);
    if (found) return found;
  }
  return knownClause.get(`${decision}\0${span}`) || "";
}

function clauseCounts(decision: string, span: string): boolean {
  if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY !== "1") return contentClause(span);
  const relation = storedRelation(decision, span);
  const key = `${decision}\0${span}`;
  if (relation === null) return recordedClause(decision, span) === "ccomp";
  knownClause.set(key, relation);
  return relation === "ccomp";
}

function followingWord(text: string, at: number): string {
  let cursor = at;
  while (cursor < text.length && text[cursor] === " ") cursor += 1;
  let end = cursor;
  while (end < text.length && text[end] !== " ") end += 1;
  return text.slice(cursor, end);
}

function relativeTexts(reading: unknown): string[] {
  const found: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const record = node as { kind?: string; text?: string };
    if (record.kind && INCIDENTAL_KIND.has(record.kind) && record.text) found.push(record.text);
    for (const value of Object.values(node as Record<string, unknown>)) walk(value);
  };
  walk(reading);
  return found;
}

function blankRelatives(text: string, reading?: unknown): string {
  const marks = [" which ", " who ", " whom ", " whose "];
  let out = text.toLowerCase();
  for (const span of reading ? relativeTexts(reading) : []) if (!clauseCounts(text, span)) out = blankSpan(out, span);
  let cursor = 0;
  while (cursor < out.length) {
    let at = -1;
    let length = 0;
    for (const mark of marks) {
      const found = out.indexOf(mark, cursor);
      if (found >= 0 && (at < 0 || found < at)) {
        at = found;
        length = mark.length;
      }
    }
    if (at < 0) break;
    let end = out.length;
    for (const boundary of [",", ";", "\n"]) {
      const found = out.indexOf(boundary, at + length);
      if (found >= 0 && found < end) end = found;
    }
    out = out.slice(0, at) + " ".repeat(end - at) + out.slice(end);
    cursor = end;
  }
  return out;
}

function insideRelative(text: string, surface: string, reading?: unknown): boolean {
  const words = surface.toLowerCase().split(" ").filter((word) => word);
  const needle = words[words.length - 1] || "";
  if (!needle) return false;
  const original = text.toLowerCase();
  const blank = blankRelatives(text, reading);
  let seen = false;
  let cursor = 0;
  while (cursor < original.length) {
    const at = original.indexOf(needle, cursor);
    if (at < 0) break;
    seen = true;
    if (blank.slice(at, at + needle.length).trim() !== "") return false;
    cursor = at + needle.length;
  }
  return seen;
}

function inflectedPredicate(form: string, catalog: Catalog): string {
  const cited = inflectionOf(form);
  if (cited && catalog.predicates.has(cited)) return cited;
  if (!(form.endsWith("ing") || form.endsWith("ed") || form.endsWith("en"))) return "";
  for (const predicate of catalog.predicates) {
    if (form !== predicate && samePredicate(form, predicate)) return predicate;
  }
  return "";
}

function storedNoun(reading: LooseReading): Set<string> {
  const nouns = new Set<string>();
  const take = (phrase: LoosePhrase | undefined) => {
    if (phrase?.head) nouns.add(phrase.head);
  };
  take(reading.subject || undefined);
  for (const object of reading.objects ?? []) take(object);
  for (const item of reading.circumstances ?? []) for (const noun of item.noun_phrases ?? []) take(noun);
  return nouns;
}

function followingPredicates(text: string, catalog: Catalog, nouns: Set<string> = new Set()): string[] {
  const found: string[] = [];
  const words = splitWords(text);
  for (let index = 0; index < words.length; index += 1) {
    const form = words[index] || "";
    const inflected = inflectedPredicate(form, catalog);
    if (inflected) {
      found.push(inflected);
      continue;
    }
    if (!catalog.predicates.has(form) || nouns.has(form) || DETERMINER.has(words[index - 1] || "")) continue;
    found.push(form);
  }
  return found;
}

function carriedPredicates(reading: LooseReading, catalog: Catalog): string[] {
  const quotes = quoteInteriors(reading.text || "");
  const found: string[] = [];
  const text = reading.text || "";
  const keep = (lemma?: string, surface?: string) => {
    if (!lemma) return;
    if (insideRelative(text, surface || lemma, reading)) return;
    found.push(lemma);
  };
  const walk = (phrase: LoosePhrase | undefined) => {
    if (!phrase) return;
    const quoted = insideQuote(phrase.text || "", quotes);
    const keptComplement = phrase.kind && INCIDENTAL_KIND.has(phrase.kind) && clauseCounts(text, phrase.text || "");
    const incidental = Boolean(phrase.kind && INCIDENTAL_KIND.has(phrase.kind) && !quoted && !keptComplement);
    if (!incidental) keep(phrase.predicate?.lemma, phrase.predicate?.surface || phrase.lemma);
    if (!incidental) for (const child of phrase.modifiers ?? []) walk(child);
    if (!incidental) for (const noun of phrase.noun_phrases ?? []) if (noun.predicate?.lemma) keep(noun.predicate.lemma);
  };
  if (reading.subject) for (const modifier of reading.subject.modifiers ?? []) walk(modifier);
  for (const object of reading.objects ?? []) {
    keep(object.predicate?.lemma, object.predicate?.surface);
    for (const modifier of object.modifiers ?? []) walk(modifier);
  }
  for (const item of reading.circumstances ?? []) {
    if (INCIDENTAL_RELATION.has(item.relation || "")) continue;
    keep(item.predicate?.lemma, item.predicate?.surface);
  }
  for (const item of reading.coordinated ?? []) {
    keep(item.predicate?.lemma || item.lemma, item.predicate?.surface);
  }
  found.push(...followingPredicates(withoutIncidental(reading, quotes), catalog, storedNoun(reading)));
  return found;
}

function nominalCarrier(reading: FrozenReading | undefined, predicates: string[]): boolean {
  const known = new Set(predicates);
  const heads = [reading?.subject?.head, ...(reading?.objects ?? []).map((object) => object.head)].filter((head): head is string => Boolean(head));
  return heads.some((head) => {
    const listed = nominalVerb(head);
    if (listed && predicates.some((predicate) => predicate === listed || samePredicate(predicate, listed))) return true;
    const verb = deverbal(head, known);
    return Boolean(verb && predicates.some((predicate) => predicate === verb || near(predicate, verb)));
  });
}

function predicateIsTermObject(own: string, asked: string, catalog: Catalog): boolean {
  return catalog.terms.some((term) => term.actId === asked && term.objects.some((object) => object.head === own || near(object.head, own)));
}

function decisionGovernsAsked(row: FrozenRow, asked: string, catalog: Catalog): boolean {
  const decided = row.decides?.reading;
  const own = decided?.predicate?.lemma || "";
  if (!own) return false;
  const predicates = askedPredicates(asked, catalog);
  const matches = (lemma: string) => predicates.some((predicate) => samePredicate(lemma, predicate));
  if (matches(own)) return true;
  if (nominalCarrier(decided, predicates)) return true;
  if (!LIGHT.has(own) && predicateIsTermObject(own, asked, catalog)) return true;
  return carriedPredicates(looseReading(decided), catalog).some((lemma) => lemma !== own && matches(lemma));
}

function rowFromReadings(row: FrozenRow, decided: FrozenReading, asked: string, readings: Reading[], catalog: Catalog, tokens: DepToken[]): boolean {
  let passed = false;
  let byAllowance = false;
  let vetoed = false;
  for (const reading of readings) {
    if (!eligible(row.act_id, asked, catalog, reading, tokens)) continue;
    if (decidesReading(reading, row, decided, catalog, asked, false)) {
      passed = true;
      continue;
    }
    if (decidesReading(reading, row, decided, catalog, asked, true)) {
      byAllowance = true;
      continue;
    }
    if (readingVetoes(reading, row, decided, catalog, asked)) vetoed = true;
  }
  if (passed) return true;
  return byAllowance && !vetoed;
}

function rowGoverns(row: FrozenRow, asked: string, readings: Reading[], catalog: Catalog, tokens: DepToken[]): boolean {
  const decided = row.decides?.reading;
  if (!decided?.predicate) return false;
  if (readings.some((reading) => reading.opened) && isKindOf(asked, row.act_id, catalog.containing) && obligationDuty(row) && !decidesStoredAct(row, catalog)) return false;
  return rowFromReadings(row, decided, asked, readings, catalog, tokens);
}

function provisionNumber(label: string): { family: string; n: number } | null {
  let index = 0;
  while (index < label.length) {
    const code = label.charCodeAt(index);
    if (code >= 48 && code <= 57) break;
    index += 1;
  }
  if (index >= label.length) return null;
  let end = index;
  while (end < label.length) {
    const code = label.charCodeAt(end);
    if (code < 48 || code > 57) break;
    end += 1;
  }
  return { family: label.slice(0, index), n: Number(label.slice(index, end)) };
}

function directRole(role: string | undefined): boolean {
  return Boolean(role && role.length === 6 && role.charCodeAt(0) === 100);
}

function limitingHeadMissing(reading: Reading, row: FrozenRow, decided: FrozenReading, catalog: Catalog): boolean {
  if (decided.predicate?.polarity !== "negative") return false;
  const here = provisionNumber(row.label);
  if (!here) return false;
  const have = readingHeads(reading);
  const spoken = splitWords((reading as Reading).text || "").filter((word) => word.length > 2);
  const named = (head: string) => have.some((got) => near(got, head)) || spoken.some((got) => near(got, head));
  const own = new Set<string>();
  if (decided.subject?.head) own.add(decided.subject.head);
  for (const actor of row.actors ?? []) if (actor.reading?.subject?.head) own.add(actor.reading.subject.head);
  const neighbours = new Set<string>();
  for (const rows of catalog.rowsByAct.values()) {
    for (const item of rows) {
      if (item.act_id === row.act_id) continue;
      const there = provisionNumber(item.label);
      if (!there || there.family !== here.family || Math.abs(there.n - here.n) > 1) continue;
      const head = item.decides?.reading?.subject?.head || "";
      if (head.length > 2) neighbours.add(head);
    }
  }
  const actActors = new Set<string>();
  const spread = new Map<string, Set<string>>();
  for (const [act, rows] of catalog.rowsByAct) {
    for (const item of rows) {
      for (const actor of item.actors ?? []) {
        const head = actor.reading?.subject?.head || "";
        if (!head) continue;
        const acts = spread.get(head) ?? new Set<string>();
        acts.add(act);
        spread.set(head, acts);
        if (act === row.act_id) actActors.add(head);
      }
    }
  }
  const limiting = (head: string) => neighbours.has(head) && spread.has(head) && (spread.get(head)?.size ?? 0) <= 3 && !own.has(head) && !actActors.has(head) && !catalog.forumByHead.has(head) && !catalog.committeeWholeModifiers.has(head);
  for (const object of decided.objects ?? []) {
    const role = (object as NounPhrase & { role?: string }).role;
    if (!object.head || directRole(role)) continue;
    if (limiting(object.head) && !named(object.head)) return true;
  }
  const subject = row.setting?.reading?.subject?.head || "";
  if (subject && limiting(subject) && !named(subject)) return true;
  return false;
}

function readingBlocked(reading: Reading, row: FrozenRow, decided: FrozenReading, catalog: Catalog, asked: string): boolean {
  if (inCourseWithheld(reading, row, catalog)) return true;
  if (specialHeadMissing(reading, row, decided, catalog, asked)) return true;
  if (limitingHeadMissing(reading, row, decided, catalog)) return true;
  if (!pointsAgree(reading, decided, row.deontic || "", row, catalog, asked)) return true;
  if (conflicts(reading, row.setting ?? null, row.act_id, catalog, row)) return true;
  if (conductClosed(reading, row, catalog)) return true;
  const allowed = decided.forums?.length ? decided.forums : decided.forum ? [decided.forum] : [];
  const forums = [reading.forum, reading.addedForum].filter((item): item is string => Boolean(item));
  if (allowed.length && forums.some((item) => !allowed.includes(item))) return true;
  const rowForum = catalog.terms.find((term) => term.actId === row.act_id && term.forum)?.forum;
  if (rowForum && forums.some((item) => item !== rowForum)) return true;
  if (reading.openForum && modifierContradicts(reading, row, catalog)) return true;
  return recipientDiffers(reading, row, catalog);
}

function namedPerformer(reading: Reading): string {
  return reading.predicate?.voice === "passive" || reading.predicate?.voice === "nominal" ? "" : reading.subject?.head || "";
}

function readingVetoes(reading: Reading, row: FrozenRow, decided: FrozenReading, catalog: Catalog, asked: string): boolean {
  const performer = namedPerformer(reading);
  const mismatch = Boolean(performer && !actorAllows(reading, row, catalog, asked, true));
  if (!readingExpresses(reading, asked, catalog)) return conflicts(reading, row.setting ?? null, row.act_id, catalog) || mismatch;
  if (readingBlocked(reading, row, decided, catalog, asked)) return true;
  return mismatch;
}

function decidesReading(reading: Reading, row: FrozenRow, decided: FrozenReading, catalog: Catalog, asked: string, allowUnnamed = true): boolean {
  if (readingBlocked(reading, row, decided, catalog, asked)) return false;
  return actorAllows(reading, row, catalog, asked, allowUnnamed);
}

function recipientDiffers(reading: Reading, row: FrozenRow, catalog: Catalog): boolean {
  const asked = reading.circumstances.filter((item) => item.relation === "to").flatMap((item) => item.noun_phrases.map((phrase) => phrase.head)).filter((head) => !catalog.terms.some((term) => term.nominal && term.nominal === head && term.predicate === reading.predicate?.lemma));
  if (!asked.length) return false;
  const performers = (row.actors ?? []).map((actor) => actor.reading?.subject?.head || "").filter((head) => head);
  const recipients = (row.decides?.reading?.objects ?? []).map((object) => object.head).filter((head) => catalog.actorHeads.has(head));
  if (asked.some((got) => [...performers, ...recipients].some((head) => near(got, head)))) return false;
  if (!recipients.length) return false;
  return recipients.some((head) => !asked.some((got) => near(got, head)));
}

function contentHeads(item: Circumstance): string[] {
  return (item.noun_phrases ?? []).map((phrase) => phrase.head).filter((head) => head.length > 2);
}

function listed(value: string, names: string[] | undefined): boolean {
  return Boolean(value && names?.includes(value));
}

function modifierLemmas(item: Circumstance, kinds: string[] | undefined): string[] {
  const found: string[] = [];
  for (const phrase of item.noun_phrases ?? []) {
    for (const modifier of phrase.modifiers ?? []) {
      if (!listed(modifier.kind, kinds) || modifier.lemma.length < 3) continue;
      found.push(modifier.lemma);
    }
  }
  return found;
}

function circumstanceAgrees(stored: Circumstance, asked: Circumstance, kinds: string[] | undefined): boolean {
  const storedHeads = contentHeads(stored);
  const askedHeads = contentHeads(asked);
  const headsOk = !storedHeads.length || !askedHeads.length || overlapsHeads(storedHeads, askedHeads);
  const storedMods = modifierLemmas(stored, kinds);
  const askedMods = modifierLemmas(asked, kinds);
  const modsOk = !storedMods.length || !askedMods.length || overlapsHeads(storedMods, askedMods);
  return headsOk && modsOk;
}

function statedConflict(item: Circumstance, reading: Reading, catalog: Catalog, lists: ComplementLists): boolean {
  const role = complementRole(item, catalog, lists);
  if (!role || role === "infinitive") return false;
  const same = reading.circumstances.filter((other) => complementRole(other, catalog, lists) === role);
  if (!same.length) return false;
  return same.every((other) => !circumstanceAgrees(item, other, lists.conflict));
}

function copularOffice(item: Circumstance, catalog: Catalog, lists: ComplementLists): boolean {
  const lemma = item.predicate?.lemma || "";
  if (!listed(lemma, lists.copula)) return false;
  return contentHeads(item).some((head) => catalog.actorHeads.has(head) || catalog.electionHeads.has(head));
}

function narrowerKind(item: Circumstance, decided: FrozenReading, catalog: Catalog, lists: ComplementLists): boolean {
  if (listed(item.relation, lists.citation) || listed(item.relation, lists.open) || listed(item.relation, lists.locative)) return false;
  if (!modifierLemmas(item, lists.narrowing).length) return false;
  const heads = contentHeads(item);
  if (heads.length > 0 && heads.every((head) => catalog.dayNouns.has(head) || listed(head, lists.duration))) return false;
  const objects = new Set((decided.objects ?? []).map((object) => object.head));
  if (item.predicate?.tense === "infinitive" && listed(item.relation, lists.purpose)) {
    return heads.some((head) => objects.has(head) || head === catalog.voteHead);
  }
  return heads.some((head) => head === catalog.voteHead || objects.has(head) || catalog.objectHeads.has(head));
}

function exclusiveAgent(item: Circumstance, decided: FrozenReading, lists: ComplementLists): boolean {
  if (!listed(item.relation, lists.direct)) return false;
  const offices = contentHeads(item).filter((head) => actorHead(head));
  if (!offices.length) return false;
  const subject = decided.subject?.head || "";
  if (!subject || offices.every((head) => sameLemma(head, subject))) return false;
  const classed = (item.noun_phrases ?? []).some((phrase) => (phrase.modifiers ?? []).some((modifier) => listed(modifier.kind, lists.classing)));
  return classed || offices.some((head) => !sameLemma(head, subject));
}

function sameRule(item: Circumstance, lists: ComplementLists): boolean {
  if (!listed(item.relation, lists.citation)) return false;
  const heads = contentHeads(item);
  return heads.length > 0 && heads.every((head) => listed(head, lists.instrument));
}

function identifyingCitation(item: Circumstance, lists: ComplementLists): boolean {
  if (!listed(item.relation, lists.citation) || sameRule(item, lists)) return false;
  return contentHeads(item).length > 0;
}

function ordinaryTime(item: Circumstance, catalog: Catalog, lists: ComplementLists): boolean {
  if (timeCircumstance(item)) return true;
  if (!listed(item.relation, lists.time)) return false;
  const heads = contentHeads(item);
  if (heads.length > 0 && heads.every((head) => catalog.dayNouns.has(head) || listed(head, lists.duration))) return true;
  return (item.noun_phrases ?? []).some((phrase) => (phrase.modifiers ?? []).some((modifier) => listed(modifier.kind, lists.measure)));
}

function ordinaryBody(head: string, catalog: Catalog): boolean {
  return catalog.houseNames.has(head) || catalog.forumByHead.has(head);
}

function exclusiveOffice(head: string, catalog: Catalog): boolean {
  return actorHead(head) && !ordinaryBody(head, catalog);
}

function officeLead(head: string): boolean {
  return proceduralActorPhrases.some((phrase) => phrase.length > 1 && sameLemma(phrase[0] || "", head));
}

function subordinateAgent(item: Circumstance, decided: FrozenReading): boolean {
  const lists = complementCatalog();
  if (!listed(item.relation, lists.direct)) return false;
  const subject = decided.subject?.head || "";
  if (!subject || !actorHead(subject)) return false;
  const agents = contentHeads(item).filter((head) => actorHead(head));
  return agents.length > 0 && agents.every((head) => !sameLemma(head, subject));
}

function questionWords(reading: Reading): string[] {
  return [reading.predicate?.lemma || "", ...readingHeads(reading), ...reading.circumstances.flatMap((item) => [item.predicate?.lemma || "", ...contentHeads(item)])];
}

function verbOfInfinitive(item: Circumstance): string {
  const words = splitWords(item.text || "");
  const at = words.indexOf("to");
  const following = at >= 0 ? words[at + 1] || "" : "";
  if (following && !LIGHT.has(following) && !DETERMINER.has(following)) return following;
  return item.predicate?.lemma || "";
}

function termNames(word: string, catalog: Catalog, rowAct: string): boolean {
  if (!word || word.length < 4 || LIGHT.has(word)) return false;
  return catalog.terms.some((term) => term.actId !== rowAct && splitWords(term.termText).some((part) => sameLemma(part, word)));
}

function predicativeResult(item: Circumstance): boolean {
  const heads = contentHeads(item);
  return (item.noun_phrases ?? []).some((phrase) => (phrase.modifiers ?? []).some((modifier) => heads.some((head) => sameLemma(head, modifier.lemma))));
}

function statedVerb(reading: Reading, verb: string): boolean {
  if (!verb) return false;
  if (questionWords(reading).some((word) => sameLemma(word, verb))) return true;
  return splitWords(reading.text || "").some((word) => sameLemma(word, verb));
}

function actMentions(actId: string, word: string, catalog: Catalog): boolean {
  return catalog.terms.some((term) => term.actId === actId && splitWords(term.termText).some((part) => sameLemma(part, word)));
}

function infinitiveLimits(item: Circumstance, reading: Reading, decided: FrozenReading, catalog: Catalog, lists: ComplementLists, rowAct: string, asked: string): boolean {
  if (item.predicate?.tense !== "infinitive") return false;
  const verb = verbOfInfinitive(item);
  if (!verb || LIGHT.has(verb)) return false;
  if (predicativeResult(item) && !modifierLemmas(item, lists.narrowing).some((lemma) => !contentHeads(item).some((head) => sameLemma(head, lemma)))) return false;
  if (statedVerb(reading, verb)) return false;
  if (narrowerKind(item, decided, catalog, lists)) return true;
  const stored = item.predicate?.lemma || "";
  if (stored && !sameLemma(stored, verb) && !catalog.predicates.has(stored) && !LIGHT.has(stored) && isContentWord(stored, catalog)) return true;
  if (isKindOf(rowAct, asked, catalog.containing) && actMentions(rowAct, verb, catalog) && !actMentions(asked, verb, catalog)) return true;
  if (sameLemma(verb, decided.predicate?.lemma || "")) return false;
  if (catalog.predicates.has(verb)) {
    if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1") return true;
    const placed = Boolean(item.forum) || (item.noun_phrases ?? []).some((phrase) => Boolean((phrase as { preposition?: string }).preposition));
    if (placed) return true;
    return contentHeads(item).some((head) => !actorHead(head));
  }
  return termNames(verb, catalog, rowAct);
}

function ordinaryPurpose(item: Circumstance, reading: Reading, decided: FrozenReading, catalog: Catalog, lists: ComplementLists, rowAct: string, asked: string): boolean {
  const purpose = item.predicate?.tense === "infinitive" && listed(item.relation, lists.purpose);
  const result = Boolean(item.predicate) && listed(item.relation, lists.result);
  if (!purpose && !result) return false;
  if (purpose && infinitiveLimits(item, reading, decided, catalog, lists, rowAct, asked)) return false;
  return true;
}

function ordinaryAgent(item: Circumstance, decided: FrozenReading, catalog: Catalog, lists: ComplementLists, asked: string, rowAct: string): boolean {
  if (!listed(item.relation, lists.agent)) return false;
  const heads = contentHeads(item);
  if (!heads.length) return false;
  if (heads.every((head) => ordinaryBody(head, catalog))) return !isKindOf(asked, rowAct, catalog.containing);
  const subject = decided.subject?.head || "";
  if (subject && heads.every((head) => sameLemma(head, subject))) return true;
  return !subject && listed(item.relation, lists.direct) && heads.every((head) => actorHead(head) && !officeLead(head));
}

function limitingMeans(item: Circumstance): boolean {
  if (item.predicate?.tense === "infinitive") return false;
  return contentHeads(item).some((head) => limitingCondition(head));
}

function continuedName(head: string, decided: FrozenReading | undefined): boolean {
  const body = (decided?.text || "").toLowerCase();
  const at = body.indexOf(head);
  if (at < 0 || !body.startsWith(" and ", at + head.length)) return false;
  const next = body.slice(at + head.length + 5).split(" ").find((word) => word) || "";
  return Boolean(next) && !next.endsWith("ed") && !next.endsWith("ing");
}

function ordinaryMeans(item: Circumstance, lists: ComplementLists, decided: FrozenReading | undefined): boolean {
  if (limitingMeans(item)) return false;
  if (!listed(item.relation, lists.means) && !listed(item.relation, lists.manner)) return false;
  if (item.predicate?.tense === "infinitive") return false;
  const heads = contentHeads(item);
  if (!heads.length) return false;
  if (heads.some((head) => officeLead(head) || continuedName(head, decided))) return false;
  if ((item.noun_phrases ?? []).some((phrase) => matchingOffice(officeWords(`${phrase.text || ""} ${phrase.head}`)))) return false;
  return heads.every((head) => !actorHead(head));
}

function phraseIsOffice(item: Circumstance): boolean {
  return (item.noun_phrases ?? []).some((phrase) => matchingOffice(officeWords(phrase.text || "")));
}

function limitingOccasion(item: Circumstance, catalog: Catalog, lists: ComplementLists): boolean {
  if (!listed(item.relation, lists.open) && !listed(item.relation, lists.locative)) return false;
  const heads = contentHeads(item);
  if (!heads.length || heads.every((head) => catalog.dayNouns.has(head) || listed(head, lists.duration))) return false;
  const modifiers = (item.noun_phrases ?? []).flatMap((phrase) => phrase.modifiers ?? []);
  const stage = modifiers.some((modifier) => modifier.kind === "numeral" || modifier.kind === "nominal" || modifier.kind === "adjective" || listed(modifier.kind, lists.possessor));
  if (listed(item.relation, lists.locative) && stage) return true;
  const first = splitWords(item.text || "")[0] || "";
  if (!(listed(item.relation, lists.open) && item.relation !== "from" && DETERMINER.has(first) && modifiers.length === 0)) return false;
  const head = heads[0] || "";
  return !(STORED_PLACES.has(head) || catalog.forumByHead.has(head) || catalog.houseNames.has(head));
}

function ordinaryPlace(item: Circumstance, catalog: Catalog, lists: ComplementLists): boolean {
  if (item.predicate || phraseIsOffice(item) || limitingOccasion(item, catalog, lists)) return false;
  const heads = contentHeads(item);
  if (!heads.length) return false;
  const modifiers = (item.noun_phrases ?? []).flatMap((phrase) => phrase.modifiers ?? []);
  const possessed = modifiers.some((modifier) => listed(modifier.kind, lists.possessor));
  if (listed(item.relation, lists.open) && modifiers.some((modifier) => modifier.kind === "adjective" || modifier.kind === "numeral")) return false;
  if (listed(item.relation, lists.locative) && !possessed) return true;
  if (listed(item.relation, lists.open) && !possessed) return true;
  if (!listed(item.relation, lists.place) || listed(item.relation, lists.citation)) return false;
  return Boolean(item.forum);
}

function limitingEnd(item: Circumstance, lists: ComplementLists): boolean {
  return contentHeads(item).some((head) => listed(head, lists.limit));
}

function ordinaryDestination(item: Circumstance, lists: ComplementLists): boolean {
  if (limitingEnd(item, lists)) return false;
  if (item.predicate || !listed(item.relation, lists.destination)) return false;
  const heads = contentHeads(item);
  if (!heads.length || heads.some((head) => actorHead(head))) return false;
  if (modifierLemmas(item, lists.narrowing).length) return false;
  const possessed = (item.noun_phrases ?? []).some((phrase) => (phrase.modifiers ?? []).some((modifier) => listed(modifier.kind, lists.possessor)));
  return !possessed;
}

function restatesAct(item: Circumstance, reading: Reading): boolean {
  const predicate = item.predicate?.lemma || "";
  const asked = reading.predicate?.lemma || "";
  if (!predicate || !asked || LIGHT.has(predicate) || LIGHT.has(asked)) return false;
  return sameLemma(predicate, asked);
}

function ordinaryComplement(item: Circumstance, decided: FrozenReading, reading: Reading, catalog: Catalog, rowAct: string, asked: string): boolean {
  const lists = complementCatalog();
  if (limitingEnd(item, lists)) return false;
  if (subordinateAgent(item, decided)) return true;
  if (alternativeAgent(item, decided, reading, lists)) return true;
  if (copularOffice(item, catalog, lists)) return false;
  if (limitingMeans(item)) return false;
  if (limitingOccasion(item, catalog, lists)) return false;
  if (narrowerKind(item, decided, catalog, lists)) return false;
  if (exclusiveAgent(item, decided, lists) && !headsAreBody(item, catalog)) return false;
  if (identifyingCitation(item, lists)) return false;
  if (sameRule(item, lists) && rowAct === asked) return true;
  if (ordinaryTime(item, catalog, lists)) return true;
  if (ordinaryPurpose(item, reading, decided, catalog, lists, rowAct, asked)) return true;
  if (ordinaryAgent(item, decided, catalog, lists, asked, rowAct)) return true;
  if (ordinaryMeans(item, lists, decided)) return true;
  if (ordinaryPlace(item, catalog, lists)) return true;
  if (ordinaryDestination(item, lists)) return true;
  return restatesAct(item, reading);
}

function headsAreBody(item: Circumstance, catalog: Catalog): boolean {
  const heads = contentHeads(item);
  return heads.length > 0 && heads.every((head) => ordinaryBody(head, catalog));
}

function timeShape(item: Circumstance, catalog: Catalog, lists: ComplementLists): boolean {
  if (timeCircumstance(item)) return true;
  const heads = contentHeads(item);
  if (heads.length > 0 && heads.every((head) => catalog.dayNouns.has(head) || listed(head, lists.duration))) return true;
  return (item.noun_phrases ?? []).some((phrase) => (phrase.modifiers ?? []).some((modifier) => listed(modifier.kind, lists.measure)));
}

function complementRole(item: Circumstance, catalog: Catalog, lists: ComplementLists): string {
  if (item.predicate?.tense === "infinitive") return "infinitive";
  if (listed(item.relation, lists.citation)) return item.relation || "";
  if (timeShape(item, catalog, lists) && (timeCircumstance(item) || listed(item.relation, lists.time))) return "when";
  if (listed(item.relation, lists.place) || listed(item.relation, lists.locative) || listed(item.relation, lists.open)) return "where";
  return item.relation || "";
}

function phrasePerformer(text: string, head: string, modifiers: Modifier[] = [], parts: string[] = []): string {
  const surface = officeWords(text);
  const extra = officeWords(modifiers.map((item) => item.lemma).join(" "));
  const covered = extra.every((word) => surface.includes(word));
  const words = covered && surface.length ? surface : officeWords(`${modifiers.map((item) => item.lemma).join(" ")} ${text || head}`);
  if (matchingOffice(words)) return words.join(" ");
  const grounded = new Set(parts);
  if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1" && actorHead(head) && words.length > 1 && modifiers.some((item) => item.kind === "nominal" && !actorHead(item.lemma) && grounded.has(item.lemma))) return words.join(" ");
  return actorHead(head) ? head : "";
}

function questionPerformers(reading: Reading): string[] {
  const found: string[] = [];
  const subject = phrasePerformer(reading.subject?.text || "", reading.subject?.head || "", reading.subject?.modifiers, reading.subject?.parts);
  if (subject) found.push(subject);
  for (const agent of reading.agents ?? []) if (!found.some((got) => got === agent)) found.push(agent);
  for (const item of reading.circumstances) {
    if (item.relation !== "by" && item.relation !== "agent") continue;
    for (const phrase of item.noun_phrases ?? []) {
      const performer = phrasePerformer(phrase.text || "", phrase.head, phrase.modifiers, phrase.parts);
      if (performer && !found.some((got) => got === performer)) found.push(performer);
    }
  }
  return found;
}

function alternativeAgent(item: Circumstance, decided: FrozenReading, reading: Reading, lists: ComplementLists): boolean {
  if (!listed(item.relation, lists.direct)) return false;
  const offices = contentHeads(item).filter((head) => actorHead(head));
  if (!offices.length) return false;
  const named = questionPerformers(reading);
  if (!named.length) return false;
  const stored = [decided.subject?.head || ""];
  for (const other of decided.circumstances ?? []) {
    if (other === item || !listed(other.relation, lists.direct)) continue;
    stored.push(...contentHeads(other));
  }
  return named.some((performer) => stored.some((head) => head && (sameLemma(head, performer) || officeWords(performer).some((word) => sameLemma(word, head)))));
}

function subjectIncludes(decided: FrozenReading, performer: string): boolean {
  const words = officeWords(`${decided.subject?.text || ""} ${decided.subject?.head || ""}`);
  return words.some((word) => sameLemma(word, performer)) || officeWords(performer).every((word) => words.some((got) => sameLemma(got, word)));
}

function ordinaryPlural(decided: FrozenReading): boolean {
  const head = decided.subject?.head || "";
  if (!head) return false;
  return officeWords(decided.subject?.text || "").some((word) => word === `${head}s` || (head.endsWith("y") && word === `${head.slice(0, -1)}ies`));
}

function actorCovers(actor: { reading?: { subject?: NounPhrase | null; text?: string } | null }, performer: string): boolean {
  const subject = actor.reading?.subject;
  if (subject && subjectIncludes({ subject } as FrozenReading, performer)) return true;
  return officeWords(actor.reading?.text || "").some((word) => sameLemma(word, performer));
}

function exclusiveSubjectBlocks(reading: Reading, decided: FrozenReading, catalog: Catalog, row: FrozenRow | null = null): boolean {
  const subject = decided.subject?.head || "";
  if (!subject || !actorHead(subject) || ordinaryPlural(decided)) return false;
  const performers = questionPerformers(reading);
  if (!performers.length) return false;
  return performers.some((performer) => {
    if (subjectIncludes(decided, performer)) return false;
    return !(row?.actors ?? []).some((actor) => actorCovers(actor, performer));
  });
}

function bearerWords(text: string, catalog: Catalog, broader: Set<string>): string[] {
  return officeWords(text).filter((word) => isContentWord(word, catalog) && !broader.has(word) && !actorHead(word) && !ordinaryBody(word, catalog) && !catalog.outsideMarkers.has(word));
}

function sequenceFound(haystack: string[], needle: string[]): boolean {
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    if (needle.every((word, index) => sameLemma(haystack[start + index] || "", word))) return true;
  }
  return false;
}

function distinctionWords(text: string, asked: string, catalog: Catalog): string[][] {
  const broader = new Set(catalog.terms.filter((term) => term.actId === asked).flatMap((term) => officeWords(term.termText)));
  const bearer = bearerWords(text, catalog, broader);
  const found: string[][] = [];
  for (const term of catalog.terms) {
    if (term.actId === asked) continue;
    const words = bearerWords(term.termText, catalog, broader);
    for (let start = 0; start < words.length; start += 1) {
      const window = words.slice(start, start + 2);
      if (window.length < 2 || found.some((got) => got.join(" ") === window.join(" "))) continue;
      if (sequenceFound(bearer, window)) found.push(window);
    }
  }
  return found;
}

function narrowedBearer(reading: Reading, row: FrozenRow, decided: FrozenReading, catalog: Catalog, asked: string): boolean {
  const head = decided.subject?.head || row.actors?.[0]?.reading?.subject?.head || "";
  if (!head || actorHead(head)) return false;
  const text = [decided.subject?.text || "", ...(row.actors ?? []).map((actor) => actor.reading?.text || "")].join(" ");
  const distinctions = distinctionWords(text, asked, catalog);
  if (!distinctions.length) return false;
  const have = [...questionWords(reading), ...splitWords(reading.text || "")];
  return distinctions.some((window) => window.some((word) => !have.some((got) => sameLemma(got, word))));
}

function differentPerformer(reading: Reading, decided: FrozenReading): boolean {
  return questionPerformers(reading).some((performer) => !subjectIncludes(decided, performer) && !(decided.circumstances ?? []).some((item) => listed(item.relation, complementCatalog().direct) && contentHeads(item).some((head) => sameLemma(head, performer))));
}

function modifierOfficeMissing(reading: Reading, decided: FrozenReading, catalog: Catalog, lists: ComplementLists): boolean {
  const have = [...readingHeads(reading), ...splitWords(reading.text || "")];
  for (const item of decided.circumstances ?? []) {
    if (subordinateAgent(item, decided)) continue;
    for (const phrase of item.noun_phrases ?? []) {
      for (const modifier of phrase.modifiers ?? []) {
        if (!listed(modifier.kind, lists.possessor) || !exclusiveOffice(modifier.lemma, catalog)) continue;
        if (have.some((head) => sameLemma(head, modifier.lemma))) continue;
        return true;
      }
    }
  }
  return false;
}

function specialHeadMissing(reading: Reading, row: FrozenRow, decided: FrozenReading, catalog: Catalog, asked: string): boolean {
  const have = readingHeads(reading);
  const pointWords = reading.point.type.split(" ");
  const asksWhen = reading.point.type === "when" || (pointWords.length === 2 && pointWords[0] === "how" && catalogHas(catalogCache?.timeFuture ?? new Set(), pointWords[1]));
  const recovery = process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1";
  const lists = recovery ? complementCatalog() : null;
  const rowAct = row.act_id;
  let excused = false;
  for (const item of decided.circumstances ?? []) {
    if (item.distinguishing === false) continue;
    if (asksWhen && timeCircumstance(item)) continue;
    if (item.relation === "at" && !(lists && limitingEnd(item, lists))) continue;
    if (SCENE.has(item.relation) || SUBSEQUENT.has(item.relation) || CONDITIONAL.has(item.relation) || SIMULTANEOUS.has(item.relation)) continue;
    const heads = contentHeads(item);
    if (item.relation === "on" && rowAct === asked && heads.length > 0 && heads.every((head) => catalog.dayNouns.has(head))) continue;
    if (lists && statedConflict(item, reading, catalog, lists)) return true;
    if (heads.some((head) => !have.some((got) => near(got, head)))) {
      if (recovery && ordinaryComplement(item, decided, reading, catalog, rowAct, asked)) {
        excused = true;
        continue;
      }
      const otherPerformer = questionPerformers(reading).some((performer) => !heads.some((head) => sameLemma(head, performer) || officeWords(performer).some((word) => sameLemma(word, head))));
      const sameVerb = sameLemma(decided.predicate?.lemma || "", reading.predicate?.lemma || "");
      if (rowAct === asked && !(sameVerb && otherPerformer) && heads.length > 0 && heads.every((head) => continuedName(head, decided))) continue;
      return true;
    }
  }
  const performers = questionPerformers(reading);
  const storedHead = decided.subject?.head || "";
  const bareTitle = recovery && performers.some((performer) => {
    const words = officeWords(performer);
    if (words.length < 2 || matchingOffice(words)) return false;
    return sameLemma(storedHead, words[words.length - 1] || "") && !subjectIncludes(decided, performer);
  });
  const repeated = recovery && compoundNamed.has(reading);
  if ((performers.some((performer) => matchingOffice(officeWords(performer))) || bareTitle || repeated) && exclusiveSubjectBlocks(reading, decided, catalog, row)) return true;
  if (!excused || !lists) return false;
  if (modifierOfficeMissing(reading, decided, catalog, lists) && differentPerformer(reading, decided)) return true;
  return exclusiveSubjectBlocks(reading, decided, catalog, row) || narrowedBearer(reading, row, decided, catalog, asked);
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
    if (item.required === false || item.distinguishing === false) continue;
    if (!item.predicate && !(item.noun_phrases ?? []).some((phrase) => phrase.head)) continue;
    const key = item.relation || "main";
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const questionParts = [question, ...sceneParts(question)];
  const required = [...groups.values()].filter((group) => group.some((item) => (item.predicate || (item.noun_phrases ?? []).some((phrase) => phrase.head.length > 2))));
  const need = required.length ? required : [[setting.reading as Circumstance]];
  const equivalents = setting.reading.equivalent_forms ?? [];
  return need.every((group) => group.some((item) => questionParts.some((part) => circumstanceCovers(item, part, equivalents))));
}

function digits(lemma: string): boolean {
  return lemma.length > 0 && [...lemma].every((character) => character >= "0" && character <= "9");
}

function isReading(part: Reading | Circumstance): part is Reading {
  return Array.isArray((part as Reading).objects);
}

function formSeen(form: string, have: string[]): boolean {
  const parts = form.split(" ").map((part) => part.trim()).filter((part) => part.length > 2);
  return parts.some((part) => have.some((got) => near(got, part)));
}

function circumstanceCovers(item: Circumstance, part: Reading | Circumstance, equivalents: string[] = []): boolean {
  const pred = item.predicate?.lemma || "";
  const heads = (item.noun_phrases ?? []).filter((phrase) => !phrase.modifiers.some((modifier) => digits(modifier.lemma))).flatMap((phrase) => [phrase.head, ...contentModifiers(phrase)]).filter((head) => head.length > 2 && head !== pred);
  const have = isReading(part) ? readingHeads(part) : headsOfCircumstance(part);
  const partPredicate = part.predicate?.lemma || "";
  const headsMatch = heads.every((head) => have.some((got) => near(got, head)));
  const equivalent = equivalents.some((form) => formSeen(form, have));
  const derived = heads.some((head) => {
    const verb = deverbal(head, catalogCache?.predicates ?? new Set());
    return Boolean(verb && (verb === pred || near(verb, pred)));
  });
  const predOk = equivalent || derived || !pred || have.some((head) => near(head, pred)) || (partPredicate && near(partPredicate, pred)) || (headsMatch && (partPredicate === "be" || pred === "be"));
  if (!predOk) return false;
  const questionForum = isReading(part) ? part.forum : part.forum;
  const implied = Boolean(questionForum && catalogCache?.wholeForum && questionForum === catalogCache.wholeForum);
  const missing = heads.filter((head) => !have.some((got) => near(got, head)) && !equivalents.some((form) => formSeen(form, [head]) && formSeen(form, have)));
  if (!missing.length || (implied && missing.every((head) => !((item.noun_phrases ?? []).some((phrase) => phrase.head === head))))) return true;
  const fromContrast = isReading(part) && part.circumstances.some((scene) => scene.relation === "from");
  return item.relation === "unless" && fromContrast && missing.length <= 1;
}

function placeAttachment(kind: string): boolean {
  return kind === "in" || kind === "at" || kind === "where";
}

function modifierContradicts(reading: Reading, row: FrozenRow, catalog: Catalog): boolean {
  const stored = rowForums(row);
  if (!stored.length) return false;
  const phrases = [
    reading.subject,
    ...reading.objects,
    ...reading.circumstances.flatMap((item) => item.noun_phrases),
  ].filter((phrase): phrase is NounPhrase => Boolean(phrase));
  for (const phrase of phrases) {
    const placesOnly = phrase === reading.subject;
    for (const modifier of phrase.modifiers) {
      const forum = attachmentForum(modifier, catalog, true, placesOnly);
      if (forum && !stored.includes(forum)) return true;
    }
  }
  return false;
}

function rowForums(row: FrozenRow | null | undefined): string[] {
  const decided = row?.decides?.reading;
  const listed = (decided?.forums ?? []).filter((forum): forum is string => Boolean(forum));
  if (listed.length) return listed;
  const forums: string[] = [];
  if (decided?.forum) forums.push(decided.forum);
  const settingForum = row?.setting?.reading?.forum;
  if (settingForum && !forums.includes(settingForum)) forums.push(settingForum);
  return forums;
}

function bareForum(head: string, catalog: Catalog): string | null {
  return depForum({ text: head, head, modifiers: [] }, catalog, true);
}

function placePhrase(scene: Circumstance, catalog: Catalog): boolean {
  if (scene.predicate || scene.voteKind) return false;
  if (!placeAttachment(scene.relation)) return false;
  if (scene.forum) return true;
  return scene.noun_phrases.some((phrase) => STORED_PLACES.has(phrase.head) || Boolean(bareForum(phrase.head, catalog)));
}

function forumContradicts(scene: Circumstance, row: FrozenRow | null | undefined): boolean {
  const stored = rowForums(row);
  if (!scene.forum || stored.length === 0) return false;
  return !stored.includes(scene.forum);
}

/** A forum or place phrase drops the act only when its stored forum differs from the row's. */
function placeKeepsAct(question: Reading, scene: Circumstance, row: FrozenRow | null | undefined, catalog: Catalog): boolean {
  if (!question.openForum || forumContradicts(scene, row)) return false;
  if (scene.noun_phrases.some((phrase) => listedPlace(phrase.head, catalog))) return true;
  return placePhrase(scene, catalog);
}

function decisionPhrase(reading: FrozenReading | undefined, scene: Circumstance): boolean {
  if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1") return false;
  const head = phraseHead(scene);
  const relation = scene.relation;
  if (!reading || !head || !relation) return false;
  return (reading.circumstances ?? []).some((item) => {
    if (item.forum || item.relation !== relation) return false;
    const own = (item.noun_phrases ?? [])[0]?.head || "";
    return sameLemma(own, head);
  });
}

function phraseCleared(scene: Circumstance, actId: string): boolean {
  return Boolean(scene.cleared?.includes(actId));
}

function conflicts(question: Reading, setting: FrozenSetting, actId: string, catalog: Catalog, row: FrozenRow | null = null): boolean {
  if (question.openForum) {
    if (process.env.OPEN_ORDER_AUTHORITY_RECOVERY === "1") {
      if (question.circumstances.some((scene) => scene.unlisted && !phraseCleared(scene, actId) && !decisionPhrase(row?.setting?.reading, scene))) return true;
    }
    const body = (row?.decides?.reading?.text || "").toLowerCase();
    const stated = (head: string) => {
      let cursor = 0;
      while (cursor < body.length) {
        const at = body.indexOf(head, cursor);
        if (at < 0) return false;
        const before = at === 0 || body.charCodeAt(at - 1) < 97 || body.charCodeAt(at - 1) > 122;
        const afterAt = at + head.length;
        const after = afterAt >= body.length || body.charCodeAt(afterAt) < 97 || body.charCodeAt(afterAt) > 122;
        if (before && after) return true;
        cursor = afterAt;
      }
      return false;
    };
    const extra = question.circumstances.filter((scene) => scene.unlisted && !phraseCleared(scene, actId));
    if (extra.some((scene) => {
      const heads = scene.noun_phrases.map((phrase) => phrase.head).filter((head) => head);
      return !heads.length || heads.some((head) => !stated(head));
    })) return true;
  }
  if (!setting?.reading) return false;
  if (setting.reading.voteKind && setting.reading.voteKind !== catalog.genericVote && setting.reading.voteKind !== question.voteKind) {
    const asksVote = question.predicate?.lemma === catalog.voteHead || question.objects.some((object) => object.head === catalog.voteHead || object.modifiers.some((modifier) => modifier.lemma === catalog.voteHead));
    const placedKind = question.circumstances.some((item) => item.voteKind === setting.reading?.voteKind && !SUBSEQUENT.has(item.relation));
    if (!question.voteKind && asksVote && !placedKind) return true;
    if (question.voteKind) {
      const selected = fromVote(question, catalog)?.id ?? null;
      if (!selected || catalog.voteKindByAct.get(selected) !== setting.reading.voteKind) return true;
    }
  }
  if (setting.reading.voteKind && setting.reading.voteKind === question.voteKind) {
    const scene = question.circumstances.find((item) => item.voteKind === setting.reading?.voteKind);
    if (scene?.inCourse === false) return true;
    if (scene?.predicate && !scene.occurring && !scene.voteClosed) return true;
  }
  const questionForums = [question.forum, question.addedForum].filter((item): item is string => Boolean(item));
  if (setting.reading.forum && questionForums.some((item) => item !== setting.reading?.forum)) return true;
  if (setting.restricts && !placed(question, setting)) return true;
  const scenes = sceneParts(question);
  if (setting.restricts) {
    for (const scene of scenes) {
      if (placeKeepsAct(question, scene, row, catalog)) continue;
      const heads = headsOfCircumstance(scene).filter((head) => head.length > 2);
      if (heads.length < 2) continue;
      const covered = (item: FrozenSetting) => heads.filter((head) => settingHeads(item).some((got) => near(got, head))).length;
      const others = catalog.restricting.get(actId) ?? [];
      if (others.some((other) => other !== setting && covered(other) > covered(setting))) return true;
    }
  }
  for (const scene of scenes) {
    if (scene.relation === "as" || placeKeepsAct(question, scene, row, catalog)) continue;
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

function actorPlacement(row: FrozenRow | undefined): string[] {
  const found: string[] = [];
  for (const actor of row?.actors ?? []) {
    const text = (actor.reading?.text || "").toLowerCase();
    const subject = actor.reading?.subject?.head || "";
    let word = "";
    const take = () => {
      if (word.length > 3 && word !== subject) found.push(word);
      word = "";
    };
    for (const character of text) {
      if (character >= "a" && character <= "z") word += character;
      else take();
    }
    take();
  }
  return found;
}

function carriesPlacement(question: Reading, words: string[]): boolean {
  if (!words.length) return false;
  const have = readingHeads(question);
  return words.every((word) => have.some((got) => near(got, word)));
}

function asksFurther(question: Reading, decided: FrozenReading, row?: FrozenRow): boolean {
  const admittedBy = decided.admitted_by ?? [];
  if (admittedBy.length) {
    if (admittedBy.some((head) => readingHeads(question).some((got) => near(got, head)))) return true;
    const sameSubject = decided.subject?.head && question.subject?.head && near(question.subject.head, decided.subject.head);
    const sameObjects = (decided.objects ?? []).every((object) => question.objects.some((asked) => near(asked.head, object.head)));
    return Boolean(sameSubject && sameObjects && (decided.objects ?? []).length);
  }
  const admittedPoints = decided.admitted_points ?? [];
  const pointsAdmit = admittedPoints.some((point) => point === question.point.type || point.startsWith(question.point.type));
  const settingsAdmit = (decided.admitted_settings ?? []).some((form) => {
    const words = form.split(" ").filter((word) => word.length > 0);
    const heads = words.filter((word) => word.length > 2);
    if (words[0] && words[0].length < 3) {
      const named = heads.every((head) => readingHeads(question).some((got) => near(got, head)));
      const negated = question.predicate?.polarity === "negative" || question.circumstances.some((item) => item.predicate?.polarity === "negative");
      return named && negated;
    }
    return heads.some((head) => readingHeads(question).some((got) => near(got, head)));
  });
  if (admittedPoints.length || (decided.admitted_settings ?? []).length) return pointsAdmit || settingsAdmit;
  if (decided.admitted_when) {
    const parts = decided.admitted_when.toLowerCase().split(" ").filter((word) => word.length > 0);
    const marker = parts.lastIndexOf("after");
    const named = marker >= 0 ? parts.slice(marker + 1) : [];
    return question.circumstances.some((item) => (item.relation === "after" || item.relation === "once" || item.relation === "following") && Boolean(item.voteKind) && named.some((word) => word === item.voteKind));
  }
  const matter = decided.point?.matter;
  if (matter !== "further") return true;
  if (decided.point?.type === "whether" && carriesPlacement(question, actorPlacement(row))) return true;
  const shared = new Set([question.predicate?.lemma || "", ...question.objects.map((object) => object.head), question.subject?.head || ""]);
  const gates = (decided.circumstances ?? []).filter((item) => item.relation && (item.noun_phrases ?? []).some((phrase) => phrase.head));
  if (gates.length && gates.every((gate) => question.circumstances.some((item) => item.relation === gate.relation && overlapsHeads(headsOfCircumstance(gate), headsOfCircumstance(item))))) return true;
  const scenic = new Set((decided.circumstances ?? []).filter((item) => CONDITIONAL.has(item.relation)).flatMap((item) => [item.predicate?.lemma || "", ...(item.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase))]));
  const distinctive = readingHeads(decided).filter((head) => head !== decided.predicate?.lemma && !scenic.has(head) && ![...shared].some((item) => near(item, head)));
  return distinctive.length > 0 && distinctive.every((head) => readingHeads(question).some((got) => near(got, head)));
}

function actPredicates(actId: string, catalog: Catalog): string[] {
  return catalog.terms.filter((term) => term.actId === actId).map((term) => term.predicate);
}

function recipientDeadline(row: FrozenRow, catalog: Catalog): boolean {
  const decided = row.decides?.reading;
  const predicate = decided?.predicate;
  if (!decided || !predicate?.wrapper || row.deontic !== "must" || decided.modality !== "permission") return false;
  const predicates = actPredicates(row.act_id, catalog);
  if (!predicates.length || predicates.some((item) => near(item, predicate.lemma))) return false;
  if (!(decided.objects ?? []).some((object) => predicates.some((item) => near(item, object.head)))) return false;
  return (decided.circumstances ?? []).some((item) => timeCircumstance(item));
}

function asksAct(question: Reading, row: FrozenRow, catalog: Catalog): boolean {
  return actPredicates(row.act_id, catalog).some((item) => near(item, question.predicate?.lemma || ""));
}

function statedDuty(item: Circumstance): boolean {
  if (timeCircumstance(item)) return false;
  if (item.predicate?.lemma) return true;
  return (item.noun_phrases ?? []).some((phrase) => phrase.head.length > 2);
}

function pointsAgree(question: Reading, decided: FrozenReading, deontic: string, row?: FrozenRow, catalog?: Catalog, asked?: string): boolean {
  const stored = decided.modality || "none";
  const descriptive = deontic === "is" || deontic === "is_not";
  const onPhrase = question.objects.some((object) => object.modifiers.some((modifier) => modifier.kind === "on")) || question.circumstances.some((item) => item.relation === "on");
  const ownDuty = question.point.type === "whether" && question.modality === "permission" && Boolean(row && asked && row.act_id === asked) && deontic === "must" && decided.modality === "obligation" && !decided.modality_negated && (decided.circumstances ?? []).some(statedDuty);
  if (!descriptive && question.modality === "permission" && stored === "obligation" && !(decided.modality_negated && onPhrase) && !ownDuty) return false;
  if (question.point.type === "where" && !mentionsPlace(decided)) {
    const placed = Boolean(decided.voteKind) && question.circumstances.some((item) => item.voteKind === decided.voteKind && item.inCourse !== false && !SUBSEQUENT.has(item.relation));
    if (!placed) return false;
  }
  const known = catalog ?? catalogCache;
  const recipient = Boolean(known && row && question.point.type === "when" && asksAct(question, row, known) && recipientDeadline(row, known));
  if (!descriptive && question.modality === "obligation" && stored === "permission" && !carriesPlacement(question, actorPlacement(row)) && !recipient) return false;
  const admittedPoint = (decided.admitted_points ?? []).some((point) => point === question.point.type || point.startsWith(question.point.type) || question.point.type.startsWith(point));
  if (!descriptive && question.modality === "obligation" && stored === "prohibition" && question.point.type !== "when" && !admittedPoint) return false;
  if (!asksFurther(question, decided, row)) return false;
  if (decided.point?.type === "whether" && question.point.type !== "whether") return false;
  return true;
}

function conditionStated(question: Reading, qual: Qualifying): boolean {
  if (!qual) return true;
  const pred = qual.predicate?.lemma || "";
  if (pred) {
    const predicates = [question.predicate?.lemma || "", ...question.circumstances.map((item) => item.predicate?.lemma || ""), ...(question.subject?.modifiers ?? []).map((modifier) => modifier.lemma)];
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
  if (qual.satisfied_when && question.predicate?.voice === "existential") {
    const heads = (qual.noun_phrases ?? []).map((phrase) => phrase.head);
    if (!heads.length || heads.every((head) => question.objects.some((object) => near(object.head, head) || object.modifiers.some((modifier) => near(modifier.lemma, head))))) return true;
  }
  return conditionStated(question, qual) || clauseStates(question, qual);
}

function actorAllows(question: Reading, row: FrozenRow, catalog: Catalog, asked = "", allowUnnamed = true): boolean {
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
    if (role !== "performs" && role !== "acted_on") continue;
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
  const voting = question.voteKind || question.predicate?.lemma === catalog.voteHead || question.objects.some((object) => object.head === catalog.voteHead);
  const expressed = allowUnnamed && row.act_id === asked && readingExpresses(question, asked, catalog) && decisionGovernsAsked(row, asked, catalog);
  if (!performer) return !blocked && (unnamed || expressed || performers === 0 || Boolean(voting) || question.modality === "permission");
  if (blocked && !matched) return false;
  if (matched || performers === 0) return true;
  const acted = (row.decides?.reading?.objects ?? []).some((object) => near(object.head, performer));
  if (acted && !blocked) return true;
  if (question.point.type === "when" && asksAct(question, row, catalog) && recipientDeadline(row, catalog) && !blocked) return true;
  return Boolean(voting) && !blocked;
}

function inCourseWithheld(question: Reading, row: FrozenRow, catalog: Catalog): boolean {
  const withheld = question.circumstances.filter((item) => item.inCourse === false && item.voteKind);
  if (!withheld.length) return false;
  const rowKind = row.setting?.reading?.voteKind || row.decides?.reading?.voteKind || catalog.voteKindByAct.get(row.act_id) || null;
  if (!rowKind) return false;
  return withheld.some((item) => item.voteKind === rowKind);
}

function conductClosed(question: Reading, row: FrozenRow, catalog: Catalog): boolean {
  if (!question.voteClosed) return false;
  const kind = question.circumstances.find((item) => item.voteClosed)?.voteKind || question.voteKind;
  if (!kind) return false;
  const rowKind = row.setting?.reading?.voteKind || row.decides?.reading?.voteKind || catalog.voteKindByAct.get(row.act_id) || null;
  if (!rowKind) return false;
  return rowKind === kind || rowKind === catalog.genericVote;
}

function timeCircumstance(item: Circumstance): boolean {
  const relation = item.relation || "";
  if (SUBSEQUENT.has(relation) || relation === "when" || relation === "whenever") return true;
  return Boolean(catalogCache?.timeRelations.has(relation));
}

function onlyTimeDistinction(rowAct: string, catalog: Catalog): boolean {
  const broader = catalog.containing.get(rowAct);
  if (!broader) return false;
  const shared = new Set(catalog.terms.filter((item) => item.actId === broader).flatMap((item) => [...item.objects.flatMap((object) => [object.head, ...contentModifiers(object)]), ...item.circumstances.flatMap((circumstance) => (circumstance.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase)))]));
  const narrow = catalog.terms.filter((item) => item.actId === rowAct);
  const objectExtra = narrow.flatMap((item) => item.objects.flatMap((object) => [object.head, ...contentModifiers(object)])).filter((head) => head.length > 2 && head !== catalog.voteHead && !shared.has(head));
  if (objectExtra.length) return false;
  const rowKind = catalog.voteKindByAct.get(rowAct);
  const broaderKind = catalog.voteKindByAct.get(broader);
  if (rowKind && broaderKind && rowKind !== broaderKind) return false;
  const extras = narrow.flatMap((item) => item.circumstances).filter((item) => {
    const heads = (item.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase)).filter((head) => head !== catalog.voteHead && !shared.has(head));
    const predicate = item.predicate?.lemma || "";
    return heads.length > 0 || (predicate.length > 2 && !shared.has(predicate));
  });
  return extras.length > 0 && extras.every((item) => timeCircumstance(item));
}

function termDistinction(rowAct: string, catalog: Catalog, strict = false): string[] | null {
  const broader = catalog.containing.get(rowAct);
  if (!broader) return null;
  const shorter = catalog.terms.filter((term) => term.actId === broader).map((term) => termContent(term, catalog)).reduce<string[] | null>((best, words) => best === null || words.length < best.length ? words : best, null);
  if (!shorter) return null;
  const same = (left: string, right: string) => strict ? actorForm(left, right) : wordNear(left, right);
  return [...new Set(catalog.terms.filter((term) => term.actId === rowAct).flatMap((term) => termContent(term, catalog)).filter((word) => !shorter.some((kept) => same(word, kept))))];
}

function termTextNamed(rowAct: string, catalog: Catalog, tokens: DepToken[], strict = false): boolean {
  const distinction = termDistinction(rowAct, catalog, strict);
  if (!distinction) return true;
  if (!distinction.length) return true;
  const { outsideSubject } = clauseWords(tokens, catalog);
  return distinction.some((word) => outsideSubject.some((got) => strict ? actorForm(word, got) : wordNear(word, got)));
}

function distinctionBeyondPerformer(rowAct: string, catalog: Catalog, tokens: DepToken[], performer: string, strict = false): boolean {
  const distinction = termDistinction(rowAct, catalog, strict);
  if (!distinction?.length) return false;
  const { outsideSubject } = clauseWords(tokens, catalog);
  const present = (word: string) => outsideSubject.some((got) => strict ? actorForm(word, got) : wordNear(word, got));
  return distinction.some((word) => present(word) && !(performer && actorForm(performer, word)));
}

function eligible(rowAct: string, asked: string, catalog: Catalog, reading: Reading, tokens: DepToken[] = []): boolean {
  if (rowAct === asked) return true;
  if (isKindOf(rowAct, asked, catalog.containing)) {
    const rowKind = catalog.voteKindByAct.get(rowAct);
    if (rowKind && rowKind !== catalog.genericVote) {
      const carried = reading.voteKind === rowKind || reading.circumstances.some((item) => item.voteKind === rowKind && !SUBSEQUENT.has(item.relation));
      if (!carried) return false;
    }
    const pointWords = reading.point.type.split(" ");
    const howSoon = pointWords.length === 2 && pointWords[0] === "how" && catalogHas(catalog.timeFuture, pointWords[1]);
    const timedPoint = reading.point.type === "when" || howSoon;
    const strict = Boolean(reading.opened);
    const performer = reading.subject?.head || "";
    if (strict) {
      if (!termTextNamed(rowAct, catalog, tokens, true) && !(timedPoint && onlyTimeDistinction(rowAct, catalog))) return false;
      const distinction = termDistinction(rowAct, catalog, true);
      if (distinction?.length && !distinctionBeyondPerformer(rowAct, catalog, tokens, performer, true) && !(timedPoint && onlyTimeDistinction(rowAct, catalog))) return false;
    } else if (!termTextNamed(rowAct, catalog, tokens) && !(timedPoint && onlyTimeDistinction(rowAct, catalog))) return false;
    const broader = catalog.containing.get(rowAct);
    const shared = new Set(catalog.terms.filter((item) => item.actId === broader).flatMap((item) => [...item.objects.flatMap((object) => [object.head, ...contentModifiers(object)]), ...item.circumstances.flatMap((circumstance) => (circumstance.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase)))]));
    const distinctive = catalog.terms.filter((item) => item.actId === rowAct).flatMap((item) => [...item.objects.flatMap((object) => contentModifiers(object)), ...item.circumstances.flatMap((circumstance) => (circumstance.noun_phrases ?? []).flatMap((phrase) => phraseHeads(phrase)))]).filter((head) => !shared.has(head) && head !== catalog.voteHead);
    if (!distinctive.length) {
      const laterVote = reading.circumstances.some((item) => SUBSEQUENT.has(item.relation) && item.noun_phrases.some((phrase) => phrase.head === catalog.voteHead));
      const rowKind = catalog.voteKindByAct.get(rowAct);
      const askedKind = catalog.voteKindByAct.get(asked);
      if (laterVote && rowKind && askedKind && rowKind !== askedKind) return false;
      if (strict) {
        const distinction = termDistinction(rowAct, catalog, true);
        if (distinction?.length && !distinctionBeyondPerformer(rowAct, catalog, tokens, performer, true)) return false;
      }
      return true;
    }
    const later = new Set(reading.circumstances.filter((item) => SUBSEQUENT.has(item.relation)).flatMap((item) => item.noun_phrases.flatMap((phrase) => phraseHeads(phrase))));
    const present = [...readingHeads(reading), ...reading.point.type.split(" ")].filter((head) => !later.has(head));
    const have = present.filter((head) => !(performer && actorForm(performer, head)));
    const match = (left: string, right: string) => strict ? actorForm(left, right) : near(left, right);
    if (distinctive.some((head) => have.some((got) => match(got, head)))) return true;
    const onlyPerformer = distinctive.some((head) => present.some((got) => match(got, head)));
    if (onlyPerformer && distinctionBeyondPerformer(rowAct, catalog, tokens, performer, strict)) return true;
    return timedPoint && onlyTimeDistinction(rowAct, catalog);
  }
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
  if (found) return found;
  const text = joinText(row.decides);
  if (!text) return null;
  return [...catalog.rowsById.values()].find((item) => textOf(item.decides?.reading) === text) ?? null;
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
  const tokens = questionTokens(question) ?? [];
  return rowGoverns(frozen, asked, readings, catalog, tokens);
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
