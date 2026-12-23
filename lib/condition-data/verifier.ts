import { conditionDataCalls } from "@/lib/condition-data/flag";
import { covers, type ScopeMode } from "@/lib/condition-data/keys";
import { declarationMarkerPresent, normalizeScanWord, type Claim, type PlanInput, type Sentence } from "@/lib/condition-data/declaration";
import type {
  Condition,
  Deontic,
  ExceptionRecord,
  FieldSet,
  ItemRole,
  PointerBlock,
  Provision,
  Qualifier,
} from "@/lib/condition-data/schema";
import type { LoadResult, UnsealedReason } from "@/lib/condition-data/loader";

export type FailCode =
  | "CF-FIELDS-UNSEALED"
  | "CF-PIN-AMBIG"
  | "CF-LIMB-AS-PROVISION"
  | "CF-WRONG-UNIT"
  | "CF-HOLDER"
  | "CF-DECL-MISSING"
  | "CF-DECL-INVALID"
  | "CF-NO-CARRY"
  | "CF-LIMB-DROP"
  | "CF-CONN-FLIP"
  | "CF-OPINION-DROP"
  | "CF-DECL-UNANCHORED"
  | "CF-POLARITY"
  | "CF-EXC-DROP"
  | "CF-RO1";

export type TraceReason =
  | "ok"
  | "unit_unsealed"
  | "provision_absent_from_sealed_set"
  | "section_sha_mismatch"
  | "unknown_polarity"
  | "invalid_decl_id"
  | "pin_ambiguous"
  | "limb_as_provision"
  | "cite_mismatch"
  | "wrong_unit"
  | "holder_conflict"
  | "holder_mismatch"
  | "decl_missing"
  | "no_carry"
  | "limb_drop"
  | "conn_flip"
  | "opinion_drop"
  | "unanchored"
  | "exc_drop"
  | "ro1";

export type TraceNote = {
  unit_key: string;
  pin_key: string | null;
  pack_section_sha256: string | null;
  field_set_sha256: string | null;
  primary_code: FailCode | null;
  recorded_codes: FailCode[];
  reason: TraceReason;
};

export type VerifyInput = {
  load: LoadResult;
  unitText: string;
  claim: Claim | null;
  sentences: Sentence[];
  plan: PlanInput;
  /** Served answer, used when no claim is declared for a holder provision. */
  answerText?: string;
};

export type VerifyResult = {
  outcome: "pass" | "withhold";
  primary_code: FailCode | null;
  recorded_codes: FailCode[];
  trace: TraceNote;
};

const MAIN_CLAUSE = new Set<Deontic>(["must", "must_not", "may", "may_not", "nothing_requires"]);

const POLARITY: Record<Deontic, "yes" | "no"> = {
  must: "yes",
  may: "yes",
  is: "yes",
  must_not: "no",
  may_not: "no",
  nothing_requires: "no",
  is_not: "no",
};

function unsealedReason(reason: UnsealedReason): TraceReason {
  if (reason === "section_sha_mismatch") return "section_sha_mismatch";
  return "unit_unsealed";
}

function result(input: {
  unitKey: string;
  pin: string | null;
  sectionSha: string | null;
  fieldSha: string | null;
  codes: FailCode[];
  reason: TraceReason;
}): VerifyResult {
  const primary = input.codes[0] ?? null;
  const trace: TraceNote = {
    unit_key: input.unitKey,
    pin_key: input.pin,
    pack_section_sha256: input.sectionSha,
    field_set_sha256: input.fieldSha,
    primary_code: primary,
    recorded_codes: input.codes,
    reason: primary === null ? "ok" : input.reason,
  };
  return {
    outcome: primary === null ? "pass" : "withhold",
    primary_code: primary,
    recorded_codes: input.codes,
    trace,
  };
}

function roleOf(fieldSet: FieldSet, key: string): ItemRole | null {
  for (const lead of fieldSet.lead_ins) {
    const role = lead.item_roles[key];
    if (role) return role;
  }
  return null;
}

function coversTarget(record: PointerBlock, target: string): boolean {
  return record.attaches_to.some((key) => covers(key, record.scope_mode as ScopeMode, target));
}

function attachedTo(record: PointerBlock, provision: Provision): boolean {
  return coversTarget(record, provision.pin_key) || coversTarget(record, provision.host);
}

function exceptionApplies(exception: ExceptionRecord, provision: Provision): boolean {
  if (provision.exceptions.includes(exception.id)) return true;
  if (attachedTo(exception, provision)) return true;
  return exception.targets.some((key) => covers(key, "subtree", provision.pin_key) || covers(key, "subtree", provision.host));
}

function attachedConditions(fieldSet: FieldSet, provision: Provision): Condition[] {
  return fieldSet.conditions.filter((condition) => attachedTo(condition, provision));
}

function attachedQualifiers(fieldSet: FieldSet, provision: Provision): Qualifier[] {
  const conditions = attachedConditions(fieldSet, provision);
  const conditionIds = new Set(conditions.map((condition) => condition.id));
  return fieldSet.qualifiers.filter((qualifier) =>
    attachedTo(qualifier, provision)
    || (qualifier.attaches_to_cond !== null && conditionIds.has(qualifier.attaches_to_cond)));
}

/** The whole served answer from the bottom line onward, including later sections. */
function servedAnswerBody(answerText: string): string {
  const text = String(answerText ?? "").replace(/\r\n/g, "\n");
  const header = /bottom line:[ \t]*/i.exec(text);
  return (header ? text.slice(header.index + header[0].length) : text).trim();
}

function stripCitationBrackets(text: string): string {
  return text.replace(/\[[^\]]*\]/g, (span) => (declarationMarkerPresent(span) ? span : " "));
}

const PRONOUN = new Set(["he", "she", "they", "him", "her", "them", "his", "their", "hers", "theirs"]);
const FUNCTION = new Set([
  "the", "a", "an", "of", "in", "at", "on", "for", "during", "under", "after", "before", "within",
  "from", "into", "about", "to", "by", "with", "and", "but", "or", "nor", "if", "as", "than", "that", "when",
  "this", "these", "those", "not", "no", "is", "are", "was", "were", "be",
  "may", "must", "shall", "can", "cannot", "might", "should", "would", "could", "will", "ought",
]);

function wordsOf(text: string): string[] {
  const prepared = text.replace(/n['’]t\b/gi, " not ");
  return (prepared.match(/\p{L}[\p{L}\p{N}'’-]*|\p{N}+|[^\s\p{L}\p{N}\p{P}]+/gu) ?? [])
    .map((word) => normalizeScanWord(word))
    .filter((word) => word.length > 0);
}

function stem(word: string): string {
  let next = word;
  if (/(?:ing|ed)$/.test(word)) next = word.replace(/(?:ing|ed)$/, "");
  else if (/(?:ses|xes|zes|ches|shes)$/.test(word)) next = word.replace(/es$/, "");
  else if (/s$/.test(word) && !/ss$/.test(word)) next = word.replace(/s$/, "");
  return next.length >= 3 ? next : word;
}

/** A progressive or past form is the sealed verb, including a dropped e or a doubled consonant. */
function isSealedVerb(word: string, sealed: string): boolean {
  if (!sealed || !word) return false;
  if (stem(word) === sealed) return true;
  const bare = word.replace(/(?:ing|ed|es|s)$/, "");
  if (!bare || bare === word) return false;
  if (bare === sealed || bare + "e" === sealed) return true;
  return bare.length > 1 && bare[bare.length - 1] === bare[bare.length - 2] && bare.slice(0, -1) === sealed;
}

function appearsIn(word: string, unitText: string): boolean {
  const escaped = stem(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\w*\\b`, "i").test(unitText);
}

type ServedClause = { text: string; continues: boolean };

function clausesOf(body: string): ServedClause[] {
  const clauses: ServedClause[] = [];
  const lines = stripCitationBrackets(body).replace(/[{}]/g, " ").split(/\n+/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || isKnownHeading(line)) continue;
    const prepared = line.replace(/[ \t]*[,;:][ \t]*/g, "\n");
    for (const chunk of prepared.split(/\n+/)) {
      const sentences = chunk.split(/(?<=[.!?])\s+/);
      for (const sentence of sentences) {
        const parts = sentence.split(/\s+\band\b\s+/i);
        for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
          const text = parts[partIndex].trim();
          if (!text || isKnownHeading(text)) continue;
          clauses.push({ text, continues: partIndex > 0 });
        }
      }
    }
  }
  return clauses;
}

/** A line is skipped only when it is one of the answer's own section headings. */
function isKnownHeading(line: string): boolean {
  const text = line.replace(/[:\s]+$/g, "").trim();
  return /^(?:what this means|your options|risks or constraints|bottom line|best authorities to inspect or cite|authorities|settlement)$/i.test(text);
}

function holderPhrase(holderId: string): string {
  return holderId.toLowerCase().replace(/['\u2019]/g, "'").replace(/\s+/g, " ").trim();
}

type ClauseRead = { kind: "modal" | "other"; actor: string; polarity: "yes" | "no" | null; holderFail: boolean; affirms: boolean };

/**
 * A noun phrase names another holder when it is the subject of a following word,
 * or it is not the direct object and its head is outside the sealed text.
 */
function namesOtherHolder(clause: string, holder: string | null, unitText: string, verb: string, subjectsOnly: boolean, bare = true): boolean {
  const words = wordsOf(clause);
  for (let index = 0; index < words.length; index += 1) {
    if (words[index] !== "the" && words[index] !== "a" && words[index] !== "an") continue;
    const phrase: string[] = [];
    let next = index + 1;
    const holderWords = holder ? holder.split(" ") : [];
    while (next < words.length && !FUNCTION.has(words[next]) && holderWords[phrase.length] === words[next]) {
      phrase.push(words[next]);
      next += 1;
    }
    if (phrase.length === 0 && next < words.length && !FUNCTION.has(words[next])) {
      phrase.push(words[next]);
      next += 1;
    }
    if (phrase.length === 0) continue;
    const text = phrase.join(" ");
    if (holder !== null && (text === holder || phraseMatchesHolder(words, index, phrase.length, holder))) continue;
    const follows = words[next] ?? "";
    if (isFiniteVerb(follows)) return true;
    if (subjectsOnly) continue;
    const head = phrase[phrase.length - 1];
    if (words[index - 1] !== verb && holder !== null && !appearsIn(head, unitText)) return true;
  }
  return bare && bareSubject(words, holder);
}

function phraseMatchesHolder(words: string[], determinerAt: number, length: number, holder: string): boolean {
  return words.slice(determinerAt + 1, determinerAt + 1 + length).join(" ") === holder;
}

function isFiniteVerb(word: string): boolean {
  if (word.length === 0 || FUNCTION.has(word)) return false;
  if (/(?:ed|ing)$/.test(word)) return true;
  return /s$/.test(word) && !/(?:ss|ies|ous|ness)$/.test(word);
}

/** A subject with no article, or a personal pronoun, names another holder. */
function bareSubject(words: string[], holder: string | null): boolean {
  const parts = holder ? holder.split(" ") : [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const follows = words[index + 1] ?? "";
    if (PRONOUN.has(word) && follows.length > 0 && !FUNCTION.has(follows)) return true;
    if (!isFiniteVerb(follows) && !/^(?:may|must|shall|can|cannot|might|should|would|could|will|ought)$/.test(follows)) continue;
    if (FUNCTION.has(word)) continue;
    const start = index + 1 - parts.length;
    if (parts.length > 0 && start >= 0 && words.slice(start, index + 1).join(" ") === holder) continue;
    if (holder !== null && word === holder) continue;
    return true;
  }
  return false;
}

const RECOGNISED_NAMES = ["cannot", "can", "may", "must", "shall"] as const;
const UNRECOGNISED_NAMES = ["might", "should", "would", "could", "will", "ought"] as const;

const NEGATION_WORDS = ["nowhere", "nothing", "neither", "nobody", "never", "none", "nor", "not", "no"] as const;

function wordStandsFor(word: string, expected: string): boolean {
  const units = [...word].map((ch) => (/[a-z]/.test(ch) ? ch : null));
  if (units.length !== expected.length) return false;
  return units.every((unit, index) => unit === null || unit === expected[index]);
}

function isNegationWord(word: string): boolean {
  return NEGATION_WORDS.some((name) => wordStandsFor(word, name));
}

function isModalWord(word: string): boolean {
  return [...RECOGNISED_NAMES, ...UNRECOGNISED_NAMES].some((name) => wordStandsFor(word, name));
}

function findNamed(words: string[], names: readonly string[]): { index: number; name: string } | null {
  for (let index = 0; index < words.length; index += 1) {
    for (const name of names) {
      if (wordStandsFor(words[index], name)) return { index, name };
    }
  }
  return null;
}

function actorPhrase(words: string[]): string {
  let index = 0;
  while (words[index] === "the" || words[index] === "a" || words[index] === "an") index += 1;
  return words.slice(index).join(" ");
}

function isVerbal(word: string): boolean {
  return /(?:ed|ing)$/.test(word);
}

function isHolderWord(word: string, holder: string | null): boolean {
  if (!holder) return false;
  const head = stem(word);
  return holder.split(" ").includes(word) || holder.split(" ").includes(head);
}

/**
 * Anything left after the sealed object is residue, including a word that also appears in the sealed text.
 * Words may stay only when they continue the sealed text after that object, in order.
 */
function extraAgent(words: string[], verbIndex: number, holder: string | null, unitText: string): boolean {
  const sealed = sealedPredicate(unitText);
  let index = verbIndex + 1;
  if (words[index] === "the" || words[index] === "a" || words[index] === "an") index += 1;
  if (sealed.object && stem(words[index] ?? "") === sealed.object) index += 1;
  const rest = words.slice(index);
  if (!isSealedVerb(words[verbIndex] ?? "", sealed.verb)) {
    for (let at = 0; at < rest.length; at += 1) {
      const word = rest[at];
      if (!word) continue;
      if (word === "the" || word === "a" || word === "an") {
        const next = rest[at + 1] ?? "";
        if (!next || FUNCTION.has(next) || !appearsIn(next, unitText)) return true;
        continue;
      }
      if (PRONOUN.has(word) || isHolderWord(word, holder) || !appearsIn(word, unitText)) return true;
    }
    return false;
  }
  const continuation = sealedContinuation(unitText);
  if (rest.length > continuation.length) return true;
  return rest.some((word, at) => word !== continuation[at]);
}

function sealedPredicate(unitText: string): { verb: string; object: string } {
  const walked = walkSealedPredicate(unitText);
  return { verb: walked.verb, object: walked.object };
}

/** The sealed words that follow the object head, in order. */
function sealedContinuation(unitText: string): string[] {
  return walkSealedPredicate(unitText).continuation;
}

function walkSealedPredicate(unitText: string): { verb: string; object: string; continuation: string[] } {
  const words = wordsOf(unitText);
  const found = findNamed(words, RECOGNISED_NAMES);
  if (!found) return { verb: "", object: "", continuation: [] };
  let index = found.index + 1;
  if (wordStandsFor(words[index] ?? "", "not")) index += 1;
  const verb = stem(words[index] ?? "");
  index += 1;
  if (words[index] === "the" || words[index] === "a" || words[index] === "an") index += 1;
  const object = words[index] && !FUNCTION.has(words[index]) ? stem(words[index]) : "";
  if (object) index += 1;
  return { verb, object, continuation: words.slice(index) };
}

function objectHead(words: string[], verbIndex: number): string {
  let index = verbIndex + 1;
  if (words[index] === "the" || words[index] === "a" || words[index] === "an") index += 1;
  const word = words[index] ?? "";
  if (!word || FUNCTION.has(word) || isNegationWord(word)) return "";
  return stem(word);
}

function subjectBefore(words: string[], verbIndex: number): string {
  const word = words[verbIndex - 1] ?? "";
  if (!word || FUNCTION.has(word) || isNegationWord(word)) return "";
  return word;
}

/** Any word before the holder, other than its article, means the clause is not only the sealed claim. */
function prefixBeforeHolder(words: string[], verbIndex: number, holder: string): boolean {
  const parts = holder.split(" ");
  let index = verbIndex - parts.length;
  if (index < 0 || words.slice(index, verbIndex).join(" ") !== holder) return false;
  index -= 1;
  while (index >= 0 && (words[index] === "the" || words[index] === "a" || words[index] === "an")) index -= 1;
  return index >= 0;
}

/** A preposition that hands the act to a nominal outside the sealed text names another holder. */
function assignsOtherHolder(words: string[], holder: string | null, unitText: string): boolean {
  for (let index = 0; index < words.length; index += 1) {
    if (words[index] !== "for" && words[index] !== "to" && words[index] !== "by") continue;
    if (words[index + 1] !== "the" && words[index + 1] !== "a" && words[index + 1] !== "an") continue;
    const noun = words[index + 2] ?? "";
    if (!noun || FUNCTION.has(noun) || isVerbal(noun) || isFiniteVerb(noun) || isNegationWord(noun)) continue;
    if (holder !== null && noun === holder) continue;
    if (!appearsIn(noun, unitText)) return true;
  }
  return false;
}

function wrongSealedObject(words: string[], holder: string | null, unitText: string): boolean {
  const sealed = sealedPredicate(unitText);
  if (!sealed.verb || !sealed.object) return false;
  for (let index = 0; index < words.length; index += 1) {
    if (stem(words[index]) !== sealed.verb) continue;
    if (holder !== null && subjectBefore(words, index) !== holder && !isModalWord(words[index - 1] ?? "")) continue;
    const object = objectHead(words, index);
    if (object && object !== sealed.object) return true;
  }
  return false;
}

function restatesAct(words: string[], holder: string | null, unitText: string): boolean {
  const sealed = sealedPredicate(unitText);
  if (!sealed.verb || holder === null) return false;
  for (let index = 0; index < words.length; index += 1) {
    if (stem(words[index]) !== sealed.verb || subjectBefore(words, index) !== holder) continue;
    if (prefixBeforeHolder(words, index, holder)) continue;
    const object = objectHead(words, index);
    if (sealed.object && object !== sealed.object) continue;
    if (extraAgent(words, index, holder, unitText)) continue;
    return true;
  }
  return false;
}

/**
 * Punctuation that is a question mark and that folding, sentence-terminal, and tag
 * rules do not already match. The set is closed: the inverted interrobang, the Armenian
 * and Adlam question marks, and the script marks whose names do not say "question"
 * but whose annotation does.
 */
const UNFOLDED_QUESTION = new Set<number>([
  0x2e18,
  0x055e,
  0x1e95f,
  0x0835,
  0x0709,
]);

/**
 * A question mark, after compatibility folding, including a mark that does not fold to "?".
 * A sentence terminal that is not a stop or an exclamation is one. So is a terminal mark that
 * folds to a semicolon, the inverted mark whose ASCII counterpart is "?", a tag character
 * whose ASCII counterpart is "?", and every other punctuation question mark. An ASCII
 * semicolon, a period, an exclamation, and an emphasis, apostrophe or abbreviation mark
 * stay statements.
 */
function isQuestionMark(character: string): boolean {
  const folded = character.normalize("NFKD");
  if (folded.includes("?")) return true;
  if (/\p{Sentence_Terminal}/u.test(character) && !/[.!。｡]/.test(folded)) return true;
  if (folded === ";" && character !== ";" && /\p{Terminal_Punctuation}/u.test(character) && !/\p{Pattern_Syntax}/u.test(character)) return true;
  const code = character.codePointAt(0) ?? 0;
  if (code > 0x7f && String.fromCodePoint(code - 0x80) === "?") return true;
  if (code >= 0xe0020 && code <= 0xe007e && code - 0xe0000 === 0x3f) return true;
  return UNFOLDED_QUESTION.has(code);
}

function clauseAsks(text: string): boolean {
  for (const character of text) {
    if (isQuestionMark(character)) return true;
  }
  return false;
}

function isYesNoQuestion(text: string): boolean {
  const letters = [...text].filter((character) => /\p{L}/u.test(character)).join("");
  return /^(yes|no)$/i.test(letters) && clauseAsks(text);
}

/** A modal clause matches only when its verb and object are the sealed ones. A missing actor stays missing. */
function readClause(sentence: string, holder: string | null, unitText: string, modality: "may" | "must" | null): ClauseRead {
  if (clauseAsks(sentence)) return { kind: "other", actor: "", polarity: null, holderFail: false, affirms: false };
  const words = wordsOf(sentence);
  const recognised = findNamed(words, RECOGNISED_NAMES);
  const found = recognised ?? findNamed(words, UNRECOGNISED_NAMES);
  if (!found) {
    const content = words.filter((word) => !FUNCTION.has(word));
    const lone = content.length === 1 ? content[0] : "";
    const copula = words.some((word) => word === "is" || word === "are" || word === "was" || word === "were" || word === "be");
    const sealedVerb = sealedPredicate(unitText).verb;
    const trailed = words.some((word, index) => stem(word) === sealedVerb && extraAgent(words, index, holder, unitText));
    const otherHolder = namesOtherHolder(sentence, holder, unitText, "", true)
      || words.some((word) => PRONOUN.has(word))
      || assignsOtherHolder(words, holder, unitText)
      || trailed
      || (lone.length > 0 && !copula && !isNegationWord(lone) && lone !== holder && !appearsIn(lone, unitText) && !isVerbal(lone));
    const affirms = restatesAct(words, holder, unitText)
      && !words.some((word) => isNegationWord(word))
      && !otherHolder
      && !wrongSealedObject(words, holder, unitText);
    return { kind: "other", actor: "", polarity: affirms ? "yes" : null, holderFail: otherHolder, affirms };
  }
  const actor = actorPhrase(words.slice(0, found.index));
  if (!recognised) {
    return { kind: "modal", actor, polarity: null, holderFail: actor !== "" && holder !== null && actor !== holder, affirms: false };
  }
  const later = words.slice(found.index + 1);
  if (later.some((word) => findNamed([word], RECOGNISED_NAMES))) {
    return { kind: "modal", actor, polarity: null, holderFail: true, affirms: false };
  }
  const modalNot = wordStandsFor(later[0] ?? "", "not");
  let polarity: "yes" | "no" | null = found.name === "cannot" || modalNot ? "no" : "yes";
  if (modality && found.name !== modality) polarity = null;
  const afterNot = modalNot ? later.slice(1) : later;
  const verbAt = afterNot.findIndex((word) => !FUNCTION.has(word) && !isNegationWord(word));
  const verb = verbAt >= 0 ? afterNot[verbAt] : "";
  const spokenObject = verbAt >= 0 ? objectHead(afterNot, verbAt) : "";
  if (sealedPredicate(unitText).object && !spokenObject) polarity = null;
  const negationCount = words.filter((word) => isNegationWord(word)).length;
  const extraNot = negationCount > (modalNot ? 1 : 0);
  if (!verb || !appearsIn(stem(verb), unitText) || extraNot) polarity = null;
  const passive = verb === "be" || verb === "been" || verb === "being" || afterNot.some((word) => wordStandsFor(word, "by"));
  const objectMismatch = wrongSealedObject(afterNot, holder, unitText) || (actor === holder && wrongSealedObject([actor, verb, ...afterNot.slice(verbAt + 1)], holder, unitText));
  const holderFail = passive || words.some((word) => PRONOUN.has(word))
    || extraAgent(afterNot, Math.max(verbAt, 0), holder, unitText)
    || namesOtherHolder(sentence, holder, unitText, verb, false)
    || objectMismatch
    || assignsOtherHolder(afterNot, holder, unitText);
  const affirms = polarity !== null && !holderFail && stem(verb) === sealedPredicate(unitText).verb;
  return { kind: "modal", actor, polarity, holderFail, affirms };
}

/**
 * Every served clause matches only when it restates the sealed holder, polarity and object.
 * A known section heading is not a clause. Anything else that cannot be matched withholds.
 */
function bottomLineMatches(body: string, holderId: string | null, sealed: "yes" | "no", unitText: string, modality: "may" | "must" | null): { holder: boolean; polarity: boolean } {
  if (declarationMarkerPresent(body)) return { holder: false, polarity: false };
  const wanted = holderId === null ? null : holderPhrase(holderId);
  const sentences = clausesOf(body);
  if (sentences.length === 0) return { holder: false, polarity: false };
  let holder = true;
  let polarity = true;
  let sawOpener = false;
  let sawClause = false;
  let sawHolder = false;
  for (const sentence of sentences) {
    const opener = /^(yes|no)[.]?$/i.exec(sentence.text);
    if (opener) {
      sawOpener = true;
      if ((opener[1].toLowerCase() === "yes" ? "yes" : "no") !== sealed) polarity = false;
      continue;
    }
    if (isYesNoQuestion(sentence.text)) {
      polarity = false;
      continue;
    }
    const clause = readClause(sentence.text, wanted, unitText, modality);
    if (clause.kind === "modal" && clause.actor === "") {
      const continued = sentence.continues && sawHolder && clause.polarity === sealed && !clause.holderFail;
      if (!continued) {
        holder = false;
        polarity = false;
      } else sawClause = true;
      continue;
    }
    if ((clause.kind === "modal" && clause.polarity !== null) || (clause.affirms && clause.polarity === sealed && !clause.holderFail)) sawClause = true;
    if (clause.polarity === null || (clause.kind === "modal" && clause.polarity !== sealed)) polarity = false;
    if (wanted !== null && (clause.holderFail || (clause.kind === "modal" && clause.actor !== "" && clause.actor !== wanted))) holder = false;
    else if (wanted !== null && !clause.holderFail && clause.kind === "modal" && clause.actor === wanted) sawHolder = true;
    else if (wanted !== null && !clause.holderFail && clause.kind === "other" && new RegExp(`\\b${wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(sentence.text)) sawHolder = true;
  }
  if (!sawOpener || !sawClause) polarity = false;
  if (wanted !== null && !sawHolder) holder = false;
  return { holder, polarity };
}

function hasAttachedRecord(fieldSet: FieldSet, provision: Provision): boolean {
  if (attachedConditions(fieldSet, provision).length > 0) return true;
  if (attachedQualifiers(fieldSet, provision).length > 0) return true;
  return fieldSet.exceptions.some((exception) => exceptionApplies(exception, provision));
}

function typeBLead(fieldSet: FieldSet, condition: Condition): boolean {
  return fieldSet.lead_ins.some((lead) =>
    lead.lead_in_type === "provision" && (lead.key === condition.host || condition.attaches_to.includes(lead.key)));
}

function nearestProvision(fieldSet: FieldSet, key: string): Provision | null {
  let current: string | null = key;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    const found = fieldSet.provisions.find((provision) => provision.pin_key === current);
    if (found) return found;
    const node = fieldSet.nodes.find((item) => item.key === current);
    current = node?.parent ?? null;
  }
  return null;
}

function holdersOf(fieldSet: FieldSet, provision: Provision): string[] {
  const found = new Set<string>();
  for (const condition of fieldSet.conditions) {
    if (attachedTo(condition, provision) && condition.opinion_holder) found.add(condition.opinion_holder);
  }
  for (const qualifier of fieldSet.qualifiers) {
    if (attachedTo(qualifier, provision) && qualifier.holder_id) found.add(qualifier.holder_id);
  }
  for (const exception of fieldSet.exceptions) {
    if (attachedTo(exception, provision) && exception.opinion_holder) found.add(exception.opinion_holder);
  }
  return [...found];
}

/**
 * Structural check of one claim against one sealed or unsealed unit.
 * It reads structured fields only. A failure withholds; a pass adds nothing.
 */
export function verifyConditionClaim(input: VerifyInput): VerifyResult {
  conditionDataCalls.verify += 1;
  const codes: FailCode[] = [];
  const add = (code: FailCode) => {
    if (!codes.includes(code)) codes.push(code);
  };
  let reason: TraceReason = "ok";
  const setReason = (next: TraceReason) => {
    if (reason === "ok") reason = next;
  };
  const unitKey = input.load.status === "sealed" ? input.load.fieldSet.unit_key : input.load.unit_key;
  if (input.load.status !== "sealed") {
    add("CF-FIELDS-UNSEALED");
    setReason(unsealedReason(input.load.reason));
    return result({
      unitKey,
      pin: null,
      sectionSha: null,
      fieldSha: null,
      codes,
      reason,
    });
  }
  const fieldSet = input.load.fieldSet;
  const claim = input.claim;
  if (!claim) {
    if (fieldSet.provisions.some((provision) => hasAttachedRecord(fieldSet, provision))) {
      add("CF-DECL-MISSING");
      setReason("decl_missing");
    }
    const body = servedAnswerBody(input.answerText ?? "");
    for (const provision of fieldSet.provisions) {
      const attachedHolders = holdersOf(fieldSet, provision);
      if (attachedHolders.length >= 2) {
        add("CF-HOLDER");
        setReason("holder_conflict");
      }
      const holder = provision.holder_id ?? (attachedHolders.length === 1 ? attachedHolders[0] : null);
      const modality = provision.deontic === "may" || provision.deontic === "may_not"
        ? "may"
        : provision.deontic === "must" || provision.deontic === "must_not"
          ? "must"
          : null;
      const matched = bottomLineMatches(body, holder, POLARITY[provision.deontic], input.unitText ?? "", modality);
      if (holder !== null && !matched.holder) {
        add("CF-HOLDER");
        setReason("holder_mismatch");
      }
      if (!matched.polarity) {
        add("CF-POLARITY");
        setReason("unknown_polarity");
      }
    }
    return result({
      unitKey,
      pin: null,
      sectionSha: fieldSet.section_sha256,
      fieldSha: fieldSet.field_set_sha256,
      codes,
      reason,
    });
  }

  const sentence = input.sentences.find((item) => item.idx === claim.claim_sentence_idx);
  if (!sentence || sentence.role !== "rule" || !sentence.in_bottom_line || sentence.cited_cpk !== claim.cited_cpk) {
    add("CF-DECL-INVALID");
    setReason("cite_mismatch");
  }

  let provision: Provision | null = null;
  const cited = claim.cited_cpk;
  const inNodes = fieldSet.nodes.some((node) => node.key === cited);
  const role = roleOf(fieldSet, cited);
  if (role === "limb") {
    add("CF-LIMB-AS-PROVISION");
    setReason("limb_as_provision");
  } else if (role === "act_part") {
    const matches = fieldSet.provisions.filter((item) => item.act_terms.includes(cited));
    if (matches.length !== 1) {
      add("CF-PIN-AMBIG");
      setReason("pin_ambiguous");
    } else provision = matches[0];
  } else if (role === "record" || role === "term") {
    provision = nearestProvision(fieldSet, cited);
    if (!provision) {
      add("CF-FIELDS-UNSEALED");
      setReason("provision_absent_from_sealed_set");
    }
  } else if (cited === fieldSet.unit_key) {
    const matches = fieldSet.provisions.filter((item) => item.act_id === input.plan.act_id);
    if (matches.length !== 1) {
      add("CF-PIN-AMBIG");
      setReason("pin_ambiguous");
    } else provision = matches[0];
  } else if (!inNodes) {
    add("CF-PIN-AMBIG");
    setReason("pin_ambiguous");
  } else {
    provision = fieldSet.provisions.find((item) => item.pin_key === cited) ?? null;
    if (!provision) {
      add("CF-FIELDS-UNSEALED");
      setReason("provision_absent_from_sealed_set");
    }
  }

  const knownIds = new Set<string>();
  for (const condition of fieldSet.conditions) {
    knownIds.add(condition.id);
    for (const limb of condition.limbs) knownIds.add(limb.id);
    for (const pair of condition.entailed_by) knownIds.add(pair.id);
  }
  for (const exception of fieldSet.exceptions) {
    knownIds.add(exception.id);
    for (const limb of exception.limbs) knownIds.add(limb.id);
  }
  for (const qualifier of fieldSet.qualifiers) knownIds.add(qualifier.id);

  const conditionById = (id: string) => fieldSet.conditions.find((condition) => condition.id === id) ?? null;
  const fixedOk = (entry: Claim["fixed_by_question"][number]) => input.plan.fixed_conditions.some((item) =>
    item.cond_id === entry.cond_id && item.sense === "met" && entry.limb_ids.every((limb) => item.limb_ids.includes(limb)));
  const pairOf = (condId: string, entailedId: string) => {
    const condition = conditionById(condId);
    return condition?.entailed_by.find((pair) => pair.id === entailedId) ?? null;
  };
  const limbDeclared = (condId: string, limbId: string) =>
    claim.carried.some((entry) => entry.cond_id === condId && entry.condition_sense === "affirmed" && entry.limb_ids.includes(limbId))
    || claim.fixed_by_question.some((entry) => entry.cond_id === condId && entry.sense === "met" && fixedOk(entry) && entry.limb_ids.includes(limbId));
  const conditionCovered = (condId: string) =>
    claim.carried.some((entry) => entry.cond_id === condId && entry.condition_sense === "affirmed")
    || claim.entailed.some((entry) => entry.cond_id === condId && entry.condition_sense === "affirmed" && pairOf(condId, entry.entailed_by_id))
    || claim.fixed_by_question.some((entry) => entry.cond_id === condId && entry.sense === "met" && fixedOk(entry));
  const qualDeclared = (qualId: string) =>
    claim.carried.some((entry) => entry.condition_sense === "affirmed" && entry.qual_ids.includes(qualId))
    || claim.fixed_by_question.some((entry) => entry.sense === "met" && fixedOk(entry) && entry.qual_ids.includes(qualId));

  const declaredSomething = claim.carried.length + claim.fixed_by_question.length + claim.entailed.length + claim.exceptions_addressed.length > 0;

  if (provision) {
    if (claim.act.act_id !== provision.act_id || claim.act.act_id !== input.plan.act_id) {
      add("CF-WRONG-UNIT");
      setReason("wrong_unit");
    }
    const attachedHolders = holdersOf(fieldSet, provision);
    if (attachedHolders.length >= 2) {
      add("CF-HOLDER");
      setReason("holder_conflict");
    }
    const holder = provision.holder_id ?? (attachedHolders.length === 1 ? attachedHolders[0] : null);
    if (holder !== null) {
      if (claim.holder_id === null) {
        add("CF-DECL-MISSING");
        setReason("decl_missing");
      } else if (claim.holder_id !== holder || claim.holder_id !== input.plan.actor_id) {
        add("CF-HOLDER");
        setReason("holder_mismatch");
      }
    } else if (claim.holder_id !== null) {
      add("CF-HOLDER");
      setReason("holder_mismatch");
    }
  }

  const checkDeclaredId = (id: string) => {
    if (!knownIds.has(id)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
  };
  for (const entry of claim.carried) {
    checkDeclaredId(entry.cond_id);
    const condition = conditionById(entry.cond_id);
    for (const limbId of entry.limb_ids) {
      checkDeclaredId(limbId);
      if (condition && !condition.limbs.some((limb) => limb.id === limbId)) {
        add("CF-DECL-INVALID");
        setReason("invalid_decl_id");
      }
    }
    for (const qualId of entry.qual_ids) {
      checkDeclaredId(qualId);
      const qualifier = fieldSet.qualifiers.find((item) => item.id === qualId);
      if (!qualifier || (qualifier.attaches_to_cond !== null && qualifier.attaches_to_cond !== entry.cond_id)) {
        add("CF-DECL-INVALID");
        setReason("invalid_decl_id");
      }
    }
    if (provision && condition && !attachedTo(condition, provision)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
  }
  for (const entry of claim.fixed_by_question) {
    checkDeclaredId(entry.cond_id);
    const condition = conditionById(entry.cond_id);
    for (const limbId of entry.limb_ids) {
      checkDeclaredId(limbId);
      if (condition && !condition.limbs.some((limb) => limb.id === limbId)) {
        add("CF-DECL-INVALID");
        setReason("invalid_decl_id");
      }
    }
    for (const qualId of entry.qual_ids) {
      checkDeclaredId(qualId);
      const qualifier = fieldSet.qualifiers.find((item) => item.id === qualId);
      if (!qualifier || (qualifier.attaches_to_cond !== null && qualifier.attaches_to_cond !== entry.cond_id)) {
        add("CF-DECL-INVALID");
        setReason("invalid_decl_id");
      }
    }
    if (entry.sense === "met" && !fixedOk(entry)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
    if (provision && condition && !attachedTo(condition, provision)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
  }
  for (const entry of claim.entailed) {
    checkDeclaredId(entry.cond_id);
    checkDeclaredId(entry.entailed_by_id);
    const condition = conditionById(entry.cond_id);
    if (condition && !condition.entailed_by.some((pair) => pair.id === entry.entailed_by_id)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
    if (provision && condition && !attachedTo(condition, provision)) {
      add("CF-DECL-INVALID");
      setReason("invalid_decl_id");
    }
  }
  for (const entry of claim.exceptions_addressed) checkDeclaredId(entry.exc_id);

  const runRecords = Boolean(provision && (hasAttachedRecord(fieldSet, provision) || declaredSomething));
  if (provision && runRecords) {
    const conditions = attachedConditions(fieldSet, provision);
    for (const entry of [...claim.carried, ...claim.entailed]) {
      if (entry.condition_sense !== "affirmed") {
        add("CF-NO-CARRY");
        setReason("no_carry");
      }
    }
    for (const entry of claim.fixed_by_question) {
      if (entry.sense === "not_met") {
        add("CF-NO-CARRY");
        setReason("no_carry");
      }
    }
    for (const condition of conditions) {
      if (!conditionCovered(condition.id)) {
        add("CF-NO-CARRY");
        setReason("no_carry");
      }
      const carried = claim.carried.filter((entry) => entry.cond_id === condition.id);
      const fixed = claim.fixed_by_question.filter((entry) => entry.cond_id === condition.id && entry.sense === "met" && fixedOk(entry));
      const entailedOnly = carried.length === 0 && fixed.length === 0
        && claim.entailed.some((entry) => entry.cond_id === condition.id && entry.condition_sense === "affirmed" && pairOf(condition.id, entry.entailed_by_id));
      for (const entry of carried) {
        if (entry.connective !== condition.connective) {
          add("CF-CONN-FLIP");
          setReason("conn_flip");
        }
      }
      if (!(entailedOnly && !typeBLead(fieldSet, condition))) {
        if (condition.connective === "all") {
          if (condition.limbs.some((limb) => !limbDeclared(condition.id, limb.id))) {
            add("CF-LIMB-DROP");
            setReason("limb_drop");
          }
        } else if (condition.connective === "any") {
          if (!condition.limbs.some((limb) => limbDeclared(condition.id, limb.id))) {
            add("CF-LIMB-DROP");
            setReason("limb_drop");
          }
        }
      }
    }
    for (const qualifier of attachedQualifiers(fieldSet, provision)) {
      if (!qualDeclared(qualifier.id)) {
        if (qualifier.type === "opinion") {
          add("CF-OPINION-DROP");
          setReason("opinion_drop");
        } else {
          add("CF-NO-CARRY");
          setReason("no_carry");
        }
      }
    }
    for (const entry of claim.entailed) {
      const pair = pairOf(entry.cond_id, entry.entailed_by_id);
      const condition = conditionById(entry.cond_id);
      const refTargets = condition?.refs.map((ref) => ref.target).filter((target): target is string => target !== null) ?? [];
      if (!pair || (refTargets.length > 0 && !refTargets.includes(pair.form_ref))) {
        add("CF-NO-CARRY");
        setReason("no_carry");
        continue;
      }
      for (const required of pair.requires) {
        const asCondition = conditionById(required);
        const asLimb = fieldSet.conditions.some((condition) => condition.limbs.some((limb) => limb.id === required));
        if (asCondition && !conditionCovered(required)) {
          add("CF-NO-CARRY");
          setReason("no_carry");
        } else if (asLimb && !fieldSet.conditions.some((condition) => condition.limbs.some((limb) => limb.id === required) && limbDeclared(condition.id, required))) {
          add("CF-NO-CARRY");
          setReason("no_carry");
        } else if (!asCondition && !asLimb) {
          add("CF-NO-CARRY");
          setReason("no_carry");
        }
      }
    }
    const window = new Set<number>();
    const claimSentence = input.sentences.find((item) => item.idx === claim.claim_sentence_idx);
    if (claimSentence) {
      window.add(claimSentence.idx);
      for (const neighbor of input.sentences) {
        if (neighbor.idx !== claim.claim_sentence_idx - 1 && neighbor.idx !== claim.claim_sentence_idx + 1) continue;
        if (neighbor.paragraph_idx !== claimSentence.paragraph_idx || !neighbor.in_bottom_line) continue;
        if (neighbor.role === "conditional" || neighbor.role === "consequence") window.add(neighbor.idx);
      }
    }
    const sentenceAt = (idx: number) => input.sentences.find((item) => item.idx === idx) ?? null;
    for (const entry of claim.carried) {
      const anchored = sentenceAt(entry.sentence_idx);
      if (!anchored || !window.has(entry.sentence_idx) || !anchored.in_bottom_line || (anchored.role !== "conditional" && anchored.role !== "consequence")) {
        add("CF-DECL-UNANCHORED");
        setReason("unanchored");
      }
    }
    for (const entry of claim.entailed) {
      const anchored = sentenceAt(entry.sentence_idx);
      const pair = pairOf(entry.cond_id, entry.entailed_by_id);
      const inWindow = Boolean(anchored && window.has(entry.sentence_idx) && anchored.in_bottom_line);
      let roleOk = false;
      if (anchored && pair) {
        if (pair.basis === "carried_by_consequence") roleOk = anchored.role === "consequence" && anchored.cited_cpk === pair.form_ref;
        else roleOk = (anchored.role === "conditional" || anchored.role === "consequence") && anchored.cited_cpk === pair.form_ref;
      }
      if (!inWindow || !roleOk) {
        add("CF-DECL-UNANCHORED");
        setReason("unanchored");
      }
    }
    for (const exception of fieldSet.exceptions) {
      if (!exceptionApplies(exception, provision)) continue;
      const addressed = claim.exceptions_addressed.find((item) => item.exc_id === exception.id);
      if (!addressed || addressed.sense !== "not_applicable") {
        add("CF-EXC-DROP");
        setReason("exc_drop");
      }
    }
  }

  if (provision) {
    if (claim.polarity !== POLARITY[provision.deontic]) {
      add("CF-POLARITY");
      setReason("unknown_polarity");
    }
    if (provision.source === "ruling" && !MAIN_CLAUSE.has(provision.deontic)) {
      add("CF-RO1");
      setReason("ro1");
    }
  }

  return result({
    unitKey,
    pin: provision?.pin_key ?? null,
    sectionSha: fieldSet.section_sha256,
    fieldSha: fieldSet.field_set_sha256,
    codes,
    reason,
  });
}
