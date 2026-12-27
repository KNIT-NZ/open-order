/**
 * Generic procedural mechanisms.
 * Retrieval- or relation-driven. No topic catalogues, authority sentences,
 * benchmark ids, or fixed admission scores.
 */

import {
  COMMITTEE_REFERENCE_WORDS,
  committeeNameAction,
  herNamesCommittee,
  committeeRecords,
  committeeWords,
  foldCommitteeText,
  isCommitteeHeadingPrefix,
  nameShapedCommitteeText,
  stripLeadingHeadingPrefix,
} from "./committee-names.js";
import { committeeClassWords } from "./committee-class-data.js";
import { foldPlural } from "./plural-fold.js";
import { corpusProceedingHeads, corpusProceedingPhrases, corpusWholeHouseAliases, corpusWholeHousePhrases } from "./corpus-proceedings-data.js";
import { corpusVocabulary } from "./corpus-vocabulary-data.js";
import { corpusFunctionWords, corpusReferentPhrases, corpusReferentWords } from "./corpus-referents-data.js";
import { ARTICLES, CLOSED_CLASS, HER, OF, isArticle, isComplementPreposition, isNamedNonContent, isTopicPreposition } from "./closed-class.js";

const ONES = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
};
const TEENS = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const NUMBER_WORD = { ...ONES, ...TEENS, ...TENS, hundred: 100 };

export const FALLBACK_REASONS = [
  "none",
  "no_authority_selected",
  "empty_draft",
  "prune_emptied_draft",
  "invalid_citations",
  "ungrounded_mentions",
  "no_grounded_claims",
  "not_responsive",
  "validation_rejected",
  "bottom_line_lost",
  "drafting_unavailable",
  "validation_unavailable",
  "sources_insufficient",
  "planning_unavailable",
];

export const STREAM_ERROR_REASONS = [
  "invalid_request",
  "deadline_exceeded",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_upstream",
  "internal",
];

export function stem(token) {
  const value = String(token ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (value.length > 5 && value.endsWith("ies")) return `${value.slice(0, -3)}y`;
  if (value.length > 5 && value.endsWith("ing")) return value.slice(0, -3);
  if (value.length > 4 && value.endsWith("ed")) return value.slice(0, -2);
  if (value.length > 4 && value.endsWith("es")) return value.slice(0, -2);
  if (value.length > 4 && value.endsWith("s")) return value.slice(0, -1);
  return value;
}

export function contentTokens(text) {
  return [...new Set(String(text ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
    .filter((token) => token && !CLOSED_CLASS.has(token))
    .map(stem).filter((token) => token.length >= 4 && !CLOSED_CLASS.has(token)))];
}

function sharesPrefix(left, right) {
  if (!left || !right || left.length < 4 || right.length < 4) return false;
  return left.slice(0, 4) === right.slice(0, 4);
}

export function normaliseNumberWords(text) {
  return String(text ?? "")
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[-\s](one|two|three|four|five|six|seven|eight|nine)\b/gi,
      (_, ten, one) => String(TENS[ten.toLowerCase()] + ONES[one.toLowerCase()]))
    .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/gi,
      (word) => String(NUMBER_WORD[word.toLowerCase()]));
}

export function routeFromPlanner(situationKind) {
  return situationKind === "incident" ? "incident_adjudication" : "semantic_selector";
}

/** Kind alone is not a route. Callers that adjudicate use adjudicationRouting, which also requires corroboration. */
export function mustAdjudicateFromPlanner(kind, hasLegacy) {
  if (!hasLegacy) return true;
  return kind === "incident";
}

export function relationsFromPlanner(input) {
  const decision = `${input?.situation?.decisionQuestion ?? ""} ${input?.situation?.action ?? ""}`.toLowerCase();
  const relations = new Set();
  if (/\b(?:may not|must not|shall not|cannot|prohibited)\b/.test(decision)) relations.add("prohibition");
  else if (/\b(?:may|can|could|permitted|allowed)\b/.test(decision)) relations.add("permission");
  if (/\b(?:must|shall|required|duty|obliged)\b/.test(decision)) relations.add("requirement");
  if (/\b(?:discretion|whether)\b/.test(decision) || (/\b(?:may|can)\b/.test(decision) && /\b(?:decide|determine|consider)\b/.test(decision))) {
    relations.add("discretion");
  }
  if (/\b(?:after|before|once|when|while|reopen|closed)\b/.test(decision)) relations.add("timing");
  if (/\b(?:if|unless|provided)\b/.test(decision)) relations.add("condition");
  if (/\b(?:who|which actor|which body)\b/.test(decision)) relations.add("actor_scope");
  if (input?.intent === "options" || input?.intent === "tactic") relations.add("procedure");
  if (relations.size === 0) relations.add("rule");
  return [...relations];
}

export function authorisingRuleQueries(situation) {
  const action = String(situation?.action ?? "").replace(/\s+/g, " ").trim();
  if (action.length < 3 || action.length > 90) return [];
  const decision = `${situation?.decisionQuestion ?? ""} ${action}`;
  if (!/\b(?:may|can|could|authoris|permit|allowed|power)\b/i.test(decision)) return [];
  return [action];
}

function hasRelation(situation, name) {
  return Array.isArray(situation?.relations) && situation.relations.includes(name);
}

export function stageReopeningQueries(situation) {
  return hasRelation(situation, "stage_reopening") ? ["reopening a concluded stage"] : [];
}

export function proceedingConsequenceQueries(situation) {
  return hasRelation(situation, "proceeding_consequence") ? ["privilege and immunity of proceedings"] : [];
}

export function errorCorrectionQueries(situation) {
  return hasRelation(situation, "error_correction") ? ["correction of an erroneous recorded outcome"] : [];
}

export function presidingOfficerAppealQuery(situation) {
  return hasRelation(situation, "presiding_appeal") ? "appeal from a presiding officer" : null;
}

export function actorClassQualificationQuery(actor) {
  const text = String(actor ?? "").replace(/\s+/g, " ").trim();
  if (!text || !/\b(?:only|except|other than|not a|non-|who is not|who are not|unless)\b/i.test(text)) return null;
  const cleaned = text.replace(/\b(?:only|except|other than|not a|non-|who is not|who are not|unless)\b/gi, " ")
    .replace(/\s+/g, " ").trim();
  return cleaned ? `qualifications on ${cleaned}`.slice(0, 90) : null;
}

export function splitActAndObject(action) {
  const tokens = contentTokens(action);
  if (tokens.length < 2) return { act: tokens, object: tokens };
  return { act: [tokens[0]], object: tokens.slice(1) };
}

function hasVowel(word) {
  return /[aeiou]/.test(word);
}

/** Porter-style suffix stem. Exact equality only. Agentive -er/-or nouns are not reduced to the verb. */
export function suffixStem(word) {
  let value = String(word ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (value.length < 3) return value;
  if (/(?:er|or)s?$/.test(value) && value.length > 4) return value;
  if (value.endsWith("sses")) value = value.slice(0, -2);
  else if (value.endsWith("ies") && value.length > 4) value = `${value.slice(0, -3)}y`;
  else if (value.endsWith("ss")) { /* keep */ }
  else if (value.endsWith("s") && value.length > 3) value = value.slice(0, -1);
  if (value.endsWith("ing") && value.length > 5 && hasVowel(value.slice(0, -3))) {
    value = value.slice(0, -3);
    if (value.length > 3 && value.at(-1) === value.at(-2) && /[bcdfghjkmnpqrtvwx]/.test(value.at(-1))) {
      value = value.slice(0, -1);
    }
  } else if (value.endsWith("ed") && value.length > 4 && hasVowel(value.slice(0, -2))) {
    value = value.slice(0, -2);
    if (value.length > 3 && value.at(-1) === value.at(-2) && /[bcdfghjkmnpqrtvwx]/.test(value.at(-1))) {
      value = value.slice(0, -1);
    }
  }
  if (value.endsWith("ation") && value.length > 7) value = `${value.slice(0, -5)}e`;
  else if (value.endsWith("sion") && value.length > 6) value = `${value.slice(0, -4)}d`;
  else if (value.endsWith("tion") && value.length > 6) value = value.slice(0, -4);
  else if (value.endsWith("ment") && value.length > 6) value = value.slice(0, -4);
  return value.length >= 3 ? value : word;
}

function actLemmas(text) {
  const lemmas = [];
  for (const raw of String(text ?? "").toLowerCase().split(/[^a-z]+/)) {
    if (!raw || CLOSED_CLASS.has(raw)) continue;
    const stem = suffixStem(raw);
    if (!stem || stem.length < 3 || CLOSED_CLASS.has(stem)) continue;
    lemmas.push(stem);
  }
  return [...new Set(lemmas)];
}

function askedActParts(action, verb, objectText) {
  if (verb || objectText) return { verbs: actLemmas(verb || ""), objects: actLemmas(objectText || "") };
  const lemmas = actLemmas(action || "");
  return { verbs: lemmas.slice(0, 1), objects: lemmas.slice(1) };
}

/** Clean only when a verb lemma and an object lemma both occur. Anything weaker is unconfirmed. */
export function actAttestation(quote, action, verb, objectText) {
  if (!String(action || verb || objectText || "").trim()) return "clean";
  const asked = askedActParts(action, verb, objectText);
  if (asked.verbs.length === 0 || asked.objects.length === 0) return "unconfirmed";
  const present = new Set(actLemmas(quote));
  const verbOk = asked.verbs.some((lemma) => present.has(lemma));
  const objectOk = asked.objects.some((lemma) => present.has(lemma));
  return verbOk && objectOk ? "clean" : "unconfirmed";
}

export function quoteAttestsActAndObject(quote, action, verb, objectText) {
  return actAttestation(quote, action, verb, objectText) === "clean";
}

/**
 * True when a unit grants a power (it holds a positive may-clause) but its text does not attest the asked act.
 * Built only from granteeClauses and quoteAttestsActAndObject; a unit with no positive may-clause is never caught.
 */
export function mayClauseLacksAct(source, action, verb, objectText) {
  const text = String(source ?? "");
  const grants = granteeClauses(text).some((clause) => clause.modal === "may" && !clause.negative && !clause.copula);
  return grants && !quoteAttestsActAndObject(text, action, verb, objectText);
}

export function procedureHomonymMismatch(question, heading) {
  const match = String(heading ?? "").toLowerCase().match(/\b(\w+?)ing\s+(?:a|the|an)\s+([a-z]{3,})/);
  if (!match) return null;
  const verbStem = stem(match[1]);
  const object = stem(match[2]);
  const questionTokens = contentTokens(question);
  const usesVerb = questionTokens.some((token) => token === verbStem || sharesPrefix(token, verbStem));
  const sameObject = questionTokens.some((token) => token === object || sharesPrefix(token, object));
  return usesVerb && !sameObject ? "procedure-homonym" : null;
}

/**
 * Heading prefixes are emitted by the generator. They introduce a body
 * ("Functions of …") and are stripped before identity when a name token remains.
 * A heading that is only a prefix stays a name, so a corpus noun such as
 * "report" is not discarded.
 * - Proceeding kinds are only the heads produced by the corpus generator.
 *   Number folding applies to those heads, and not to committee names.
 * - STRUCTURAL_WORD was removed. It ignored leftover leaf words such as
 *   "rules" and "procedure", and the three later additions introduction,
 *   procedures and provisions. That list decided which neutral leaves matched.
 *   A neutral leaf now matches without a word list.
 *
 * Forum identity. A match needs positive evidence. A reject needs a corpus-listed
 * committee. Every other conflict is uncertain.
 *
 * A committee name is generic only when every content word is a generated
 * class word or a reference word. Any other name is listed only when its
 * content-word multiset, with function words removed and without plural
 * folding, equals one record. Otherwise it is unlisted.
 *
 * Cross-kind conflict is judged on the leaf. A House or Chamber setting passes
 * when the leaf is House-level, even if an ancestor names a listed body.
 * An ancestor naming a different listed body rejects a committee setting only.
 *
 * Proceeding heads and phrases come from the generated corpus derivation.
 * Head-on-object applies only when the head is one of those nouns. The same
 * proceeding on the leaf matches; a different name or a conflicting ancestor
 * is uncertain.
 *
 * An unclassified setting matches its own leaf. An ancestor caps that match
 * only when it carries an identity: a listed body, a corpus proceeding, the
 * committee of the whole, a committee-shaped name, or a committee chapter or
 * part. Generic content words in an ancestor do not cap on their own.
 */
const CORPUS_PROCEEDING_HEADS = new Set(corpusProceedingHeads);
const CORPUS_PROCEEDING_PHRASES = corpusProceedingPhrases;

const REFERENCE_WORD = new Set(COMMITTEE_REFERENCE_WORDS);

function sameTokens(left, right) {
  return Array.isArray(left) && Array.isArray(right)
    && left.length > 0
    && left.length === right.length
    && left.every((token, index) => token === right[index]);
}

function forumWords(text) {
  return committeeWords(text).filter((word) => word !== "s");
}

function pluralFold(word) {
  if (CLOSED_CLASS.has(word)) return word;
  return foldPlural(word);
}

const CORPUS_VOCABULARY = new Set(corpusVocabulary);
const REFERENT_WORDS = new Set(corpusReferentWords);
const REFERENT_PHRASES = new Set(corpusReferentPhrases);
const GENERATED_FUNCTION = new Set(corpusFunctionWords);

function isCorpusWord(word) {
  return CORPUS_VOCABULARY.has(word)
    || CORPUS_VOCABULARY.has(pluralFold(word))
    || CORPUS_VOCABULARY.has(`${word}s`)
    || CORPUS_VOCABULARY.has(`${word}es`);
}

function isNameWord(word) {
  return !isCorpusWord(word);
}

function foldedWords(text) {
  return forumWords(text).map(pluralFold);
}

function hasWord(text, word) {
  const words = forumWords(text);
  return words.includes(word) || (word === "committee" && words.includes("committees"));
}

function isListedNameToken(word) {
  const tokens = listedNameTokens();
  return tokens.has(word) || tokens.has(pluralFold(word));
}

/**
 * A generated function word ends a name. "and" stays a conjunction.
 * "of" stays only once a name token is already in hand ("officers of parliament").
 * The scan stops at the word and keeps the name already collected.
 */
function takeNameWord(word, collected, nameShaped, nextWord = "") {
  return committeeNameAction(word, collected, nameShaped, nextWord);
}

function scanCommitteeSides(words, stopAtProceeding, nameShaped = false) {
  const left = [];
  const right = [];
  for (let index = 0; index < words.length; index += 1) {
    if (words[index] !== "committee" && words[index] !== "committees") continue;
    const pluralHead = words[index] === "committees";
    const keepName = nameShaped && !pluralHead;
    const sideLeft = [];
    let crossedOf = false;
    for (let prior = index - 1; prior >= 0; prior -= 1) {
      const word = words[prior];
      if (word === "committee" || word === "committees") break;
      const action = takeNameWord(word, sideLeft, keepName, words[prior + 1] ?? "");
      if (action === "skip") {
        if (word === OF) crossedOf = true;
        continue;
      }
      if (action === "stop") break;
      const onlyClass = sideLeft.length > 0 && sideLeft.every((item) => committeeClassWords.includes(item) || committeeClassWords.includes(pluralFold(item)));
      if (crossedOf && onlyClass) break;
      if (stopAtProceeding && isProceedingKindWord(word) && sideLeft.length > 0 && !onlyClass) break;
      sideLeft.unshift(word);
      crossedOf = false;
    }
    const sideRight = [];
    const introducer = words[index + 1] ?? "";
    const classOnly = sideLeft.length > 0 && sideLeft.every((item) => committeeClassWords.includes(item) || committeeClassWords.includes(pluralFold(item)));
    if (isComplementPreposition(introducer) && !(isTopicPreposition(introducer) && classOnly && pluralHead)) {
      let next = index + 2;
      while (isArticle(words[next] ?? "")) next += 1;
      while (words[next] && words[next] !== "committee" && words[next] !== "committees") {
        const word = words[next];
        const action = takeNameWord(word, sideRight, keepName, words[next + 1] ?? "");
        if (action === "skip") { next += 1; continue; }
        if (action === "stop") break;
        sideRight.push(word);
        next += 1;
      }
    }
    // "Committee on/for Name" is the same order as "Name Committee".
    // "Committee of Name" is the reordered form and stays on the other side.
    left.push(...sideLeft);
    if (introducer === OF) right.push(...sideRight);
    else left.push(...sideRight);
  }
  return { left, right };
}

function surfaceCommitteeTokens(text) {
  const scanned = scanCommitteeSides(forumWords(text), false, nameShapedCommitteeText(text));
  return stripLeadingHeadingPrefix([...new Set([...scanned.left, ...scanned.right])]);
}

function committeeNamePlacement(text) {
  const scanned = scanCommitteeSides(forumWords(text), false, nameShapedCommitteeText(text));
  const left = [];
  const right = [];
  for (const word of scanned.left) left.push(word);
  for (const word of scanned.right) right.push(word);
  const keptLeft = stripLeadingHeadingPrefix(left);
  return `${keptLeft.map((word) => `L:${word}`).join(",")}|${right.map((word) => `R:${word}`).join(",")}`;
}

function sameListedCommittee(setting, leaf) {
  const left = listedRecord(setting);
  const right = listedRecord(leaf);
  return Boolean(left && right && sameTokens(left.tokens, right.tokens));
}

function sameCommitteeIdentity(setting, leaf) {
  // A generated committee record is the identity, whichever side of "of" the name is on.
  if (sameListedCommittee(setting, leaf)) return true;
  if (nameHead(setting) !== nameHead(leaf)) return false;
  if (!sameTokens(surfaceCommitteeTokens(setting), surfaceCommitteeTokens(leaf))) return false;
  return committeeNamePlacement(setting) === committeeNamePlacement(leaf);
}

function isProceedingKindWord(word) {
  return CORPUS_PROCEEDING_HEADS.has(pluralFold(word));
}

function listedNameTokens() {
  const tokens = new Set();
  for (const record of committeeRecords()) {
    for (const token of record?.tokens ?? []) tokens.add(token);
  }
  return tokens;
}

function collectedNameWords(text) {
  const scanned = scanCommitteeSides(committeeWords(text), true, nameShapedCommitteeText(text));
  return [...scanned.left, ...scanned.right];
}

function committeeHeadShape(word) {
  if (pluralFold(word) !== "committee") return null;
  return word === pluralFold(word) ? "singular" : "plural";
}

function pluralOnlyCommittee(text) {
  const shapes = forumWords(text).map(committeeHeadShape).filter(Boolean);
  return shapes.length > 0 && shapes.every((shape) => shape === "plural");
}

function hasSingularCommittee(text) {
  return forumWords(text).some((word) => committeeHeadShape(word) === "singular");
}

function nameContentMultiset(text) {
  return stripLeadingHeadingPrefix(collectedNameWords(text)).slice().sort();
}

function nameHead(text) {
  const words = committeeWords(text);
  let head = "";
  for (const word of words) {
    if (word === "committee" || word === "committees") head = word;
  }
  return head;
}

function sameMultiset(left, right) {
  return sameTokens(left, right);
}

function recordNameText(record) {
  const segments = Array.isArray(record?.path) && record.path.length > 0 ? record.path : [];
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    if (!hasWord(segments[index], "committee")) continue;
    if (nameContentMultiset(segments[index]).length > 0) return segments[index];
  }
  return String(record?.citationLabel ?? "");
}

function recordContent(record) {
  return nameContentMultiset(recordNameText(record));
}

function recordHead(record) {
  return nameHead(recordNameText(record));
}

function activeClassWords() {
  const used = new Set();
  for (const record of committeeRecords()) {
    for (const token of recordContent(record)) used.add(token);
  }
  return committeeClassWords.filter((word) => !used.has(word));
}

function isGenericCommitteeName(text) {
  if (!hasWord(text, "committee") || isWholeHouseSetting(text)) return false;
  if (pluralOnlyCommittee(text)) return true;
  const collected = collectedNameWords(text);
  const content = nameContentMultiset(text);
  if (content.length === 0) return collected.length === 0;
  const classes = new Set(activeClassWords());
  return content.every((word) => classes.has(word) || REFERENCE_WORD.has(word));
}

function listedRecord(text) {
  if (isGenericCommitteeName(text)) return null;
  const tokens = nameContentMultiset(text);
  if (tokens.length === 0) return null;
  const head = nameHead(text);
  const hits = committeeRecords().filter((record) => sameMultiset(recordContent(record), tokens) && recordHead(record) === head);
  return hits.length === 1 ? hits[0] : null;
}

function bareInCommittee(text) {
  return /\bin committees?\b/.test(foldCommitteeText(text)) && !hasWord(text, "house") && !namesWholeHouse(text);
}

function isHouseLevel(text) {
  return (hasWord(text, "house") || hasWord(text, "chamber")) && !hasWord(text, "committee") && !namesWholeHouse(text);
}

function containsContiguous(haystack, needle) {
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    if (needle.every((word, index) => haystack[start + index] === word)) return true;
  }
  return false;
}

function phrasesIn(text) {
  const folded = foldedWords(text);
  return CORPUS_PROCEEDING_PHRASES.filter((phrase) => containsContiguous(folded, phrase));
}

function corpusHead(text) {
  const words = forumWords(text);
  const link = words.findIndex((word) => isComplementPreposition(word));
  if (link > 0 && CORPUS_PROCEEDING_HEADS.has(pluralFold(words[link - 1]))) return pluralFold(words[link - 1]);
  const name = new Set(surfaceCommitteeTokens(text).map(pluralFold));
  const heads = foldedWords(text).filter((word) => CORPUS_PROCEEDING_HEADS.has(word) && !name.has(word));
  return heads.length > 0 ? heads[heads.length - 1] : null;
}

function syntheticHead(text) {
  if (corpusHead(text) || namesWholeHouse(text) || (isHouseLevel(text) && !corpusHead(text))) return null;
  const words = forumWords(text);
  if (hasWord(text, "committee")) {
    const index = words.findIndex((word) => word === "committee" || word === "committees");
    if (isComplementPreposition(words[index + 1] ?? "")) return null;
    const after = words.slice(index + 1).filter((word) => !CLOSED_CLASS.has(word));
    const afterHead = after.length > 0 ? after[after.length - 1] : "";
    if (!afterHead || isNameWord(afterHead)) return null;
    return pluralFold(afterHead);
  }
  const content = words.filter((word) => !CLOSED_CLASS.has(word));
  if (content.length === 0) return null;
  const head = content[content.length - 1];
  if (wholeHouseContent().has(head) || head === "house" || head === "chamber" || isNameWord(head)) return null;
  return pluralFold(head);
}

function proceedingHead(text) {
  return corpusHead(text) || syntheticHead(text);
}

function nameWords(text, head) {
  const committeeName = new Set(surfaceCommitteeTokens(text).map(pluralFold));
  return foldedWords(text).filter((word) => {
    if (word === head || CLOSED_CLASS.has(word) || CORPUS_PROCEEDING_HEADS.has(word) || committeeName.has(word)) return false;
    if (committeeName.size > 0 && (word === "committee" || word === "committees")) return false;
    return true;
  });
}

function proceedingRelation(setting, other) {
  const settingPhrases = phrasesIn(setting);
  const otherPhrases = phrasesIn(other);
  if (settingPhrases.length > 0 && otherPhrases.some((phrase) => settingPhrases.some((item) => sameTokens(item, phrase)))) {
    return "same";
  }
  if (settingPhrases.length > 0 && otherPhrases.length > 0) return "different";
  if (settingPhrases.length === 0 && otherPhrases.length > 0) return "different";
  const head = proceedingHead(setting);
  if (!head) return "none";
  const otherHead = corpusHead(other);
  if (otherHead && otherHead !== head) return "different";
  const otherWords = foldedWords(other);
  if (!otherWords.includes(head) && phrasesIn(other).length === 0) return "none";
  if (!otherWords.includes(head)) return "different";
  const names = nameWords(setting, head);
  const present = new Set(otherWords);
  if (names.every((word) => present.has(word))) return "same";
  return "different";
}

function containsWholeHousePhrase(text, phrases) {
  const folded = foldedWords(text);
  return phrases.some((phrase) => containsContiguous(folded, phrase));
}

function namesWholeHouse(text) {
  return containsWholeHousePhrase(text, [...corpusWholeHousePhrases, ...corpusWholeHouseAliases]);
}

function isWholeHouseSetting(text) {
  if (containsWholeHousePhrase(text, corpusWholeHousePhrases)) return true;
  const raw = forumWords(text);
  const words = raw.map(pluralFold);
  return corpusWholeHouseAliases.some((phrase) => {
    for (let start = 0; start + phrase.length <= words.length; start += 1) {
      if (!phrase.every((word, index) => words[start + index] === word)) continue;
      const outside = [...raw.slice(0, start), ...raw.slice(start + phrase.length)];
      if (outside.every((word) => isNamedNonContent(word))) return true;
    }
    return false;
  });
}

function wholeHouseContent() {
  const words = new Set();
  for (const phrase of corpusWholeHousePhrases) {
    for (const word of phrase) {
      if (word !== "committee" && word !== "committees" && !CLOSED_CLASS.has(word)) words.add(word);
    }
  }
  return words;
}

function ancestorNameQualifier(setting, segment) {
  const head = corpusHead(setting);
  if (!head || !isProceedingKindWord(head) || phrasesIn(segment).length > 0) return false;
  if (!foldedWords(segment).includes(head)) return false;
  const names = (text) => foldedWords(text).filter((word) => word !== head && isNameWord(word));
  const own = new Set(names(setting));
  return names(segment).some((word) => !own.has(word));
}

function ancestorProceedingConflict(setting, segment) {
  if (inGeneral(segment)) return false;
  // Whole-house is a generated phrase. The setting naming that phrase is the same relation.
  if (namesWholeHouse(segment) && !namesWholeHouse(setting)) return true;
  if (phrasesIn(segment).length > 0 && proceedingRelation(setting, segment) === "different") return true;
  return ancestorNameQualifier(setting, segment);
}

function unlistedNamedCommittee(segment) {
  if (namesWholeHouse(segment) || listedRecord(segment) || pluralOnlyCommittee(segment)) return false;
  if (!hasSingularCommittee(segment)) return false;
  const tokens = surfaceCommitteeTokens(segment);
  return tokens.some((token) => (token === HER || !isNamedNonContent(token)) && !REFERENCE_WORD.has(token)
    && !committeeClassWords.includes(token) && !committeeClassWords.includes(pluralFold(token)));
}

function settingNamesCommittee(setting, segment) {
  if (!hasWord(setting, "committee")) return false;
  const left = nameContentMultiset(setting);
  const right = nameContentMultiset(segment);
  return left.length > 0 && sameTokens(left, right);
}

function inGeneral(text) {
  return /\bin general\b/.test(foldCommitteeText(text));
}

function listedIn(segments) {
  const found = [];
  for (const segment of segments) {
    const record = listedRecord(segment);
    if (record && !found.some((item) => sameTokens(item.tokens, record.tokens))) found.push(record);
  }
  return found;
}

function ancestorHasCommittee(segments) {
  return segments.some((segment) => hasWord(segment, "committee"));
}

function pathHasCotwh(segments) {
  return segments.some((segment) => namesWholeHouse(segment));
}

function houseResult(setting, segments) {
  const leaf = segments.length > 0 ? segments[segments.length - 1] : "";
  const ancestors = segments.slice(0, -1);
  if (namesWholeHouse(leaf) || bareInCommittee(leaf) || hasWord(leaf, "committee")) {
    if (phrasesIn(setting).length > 0 && listedRecord(leaf)) return "reject";
    return "uncertain";
  }
  if (pathHasCotwh(segments)) return "uncertain";
  if (isHouseLevel(leaf)) return "match";
  const head = corpusHead(leaf);
  if (head) return listedIn(ancestors).length > 0 ? "uncertain" : "match";
  if (ancestorHasCommittee(ancestors)) return "uncertain";
  return "match";
}

function cotwhResult(setting, segments) {
  const leaf = segments.length > 0 ? segments[segments.length - 1] : "";
  const asked = listedRecord(setting);
  const bodies = listedIn(segments);
  const different = bodies.filter((record) => !asked || !sameTokens(record.tokens, asked.tokens));
  const same = asked && bodies.some((record) => sameTokens(record.tokens, asked.tokens));
  if (segments.slice(0, -1).some((segment) => unlistedNamedCommittee(segment))) return "uncertain";
  if (pathHasCotwh(segments) && different.length === 0 && !isHouseLevel(leaf)) return "match";
  if (different.length > 0 && !same) return "reject";
  if (namesWholeHouse(leaf)) return "match";
  if (isHouseLevel(leaf)) return "uncertain";
  return "uncertain";
}

function committeeKind(setting) {
  if (!hasWord(setting, "committee") || isWholeHouseSetting(setting)) return null;
  if (listedRecord(setting)) return "listed";
  if (isGenericCommitteeName(setting)) return "generic";
  return "unlisted";
}

function committeeResult(setting, segments) {
  const leaf = segments.length > 0 ? segments[segments.length - 1] : "";
  const kind = committeeKind(setting);
  if (!kind) return "match";
  const asked = listedRecord(setting);
  const bodies = listedIn(segments);
  const different = bodies.filter((record) => !asked || !sameTokens(record.tokens, asked.tokens));
  const same = Boolean(asked && bodies.some((record) => sameTokens(record.tokens, asked.tokens)));
  if (kind === "listed") {
    if (same && different.length > 0) return "uncertain";
    if (different.length > 0) return "reject";
    if (namesWholeHouse(leaf) && !same) return "reject";
    if (same && isHouseLevel(leaf) && !listedRecord(leaf)) return "uncertain";
    if (same) return differentSpecificCommittee(setting, segments) ? "uncertain" : "match";
    if (committeeKind(leaf) === "generic") {
      const head = corpusHead(leaf);
      if (!head || forumWords(setting).includes(head)) return "match";
      return "uncertain";
    }
    if (isHouseLevel(leaf) || hasWord(leaf, "house") || hasWord(leaf, "chamber") || ancestorHasCommittee(segments.slice(0, -1))) {
      return "uncertain";
    }
    if (sameCommitteeIdentity(setting, leaf)) return differentSpecificCommittee(setting, segments) ? "uncertain" : "match";
    return "uncertain";
  }
  if (kind === "generic") {
    if (namesWholeHouse(leaf) || isHouseLevel(leaf)) return "uncertain";
    if (segments.some((segment) => isHouseLevel(segment)) && !listedRecord(leaf)) return "uncertain";
    // A generic name matches a leaf whose committee mention is generic.
    // Descriptive words around that mention do not make a specific body.
    if (committeeMentionIsSpecific(leaf)) return "uncertain";
    const classes = new Set(activeClassWords());
    const other = classlessWords(setting).filter((word) => word !== "committee" && word !== "committees"
      && !classes.has(word) && !REFERENCE_WORD.has(word));
    if (other.length > 0 && !sameTokens(classlessWords(setting), classlessWords(leaf))
      && other.some((word) => classlessWords(leaf).some((item) => item === word || differentForm(word, item)))) {
      return "uncertain";
    }
    if (hasWord(leaf, "committee")) return "match";
    if (isNeutralLeaf(leaf) && segments.slice(0, -1).some((segment) => specificBodyText(segment) || namesWholeHouse(segment))) return "uncertain";
    return "match";
  }
  if (sameCommitteeIdentity(setting, leaf)) return differentSpecificCommittee(setting, segments) ? "uncertain" : "match";
  if (namesWholeHouse(leaf)) return "reject";
  if (isNeutralLeaf(leaf) && segments.some((segment) => sameCommitteeIdentity(setting, segment))) {
    return differentSpecificCommittee(setting, segments) ? "uncertain" : "match";
  }
  if (committeeKind(leaf) === "generic") {
    if (namesWholeHouse(leaf)) return "uncertain";
    const collected = collectedNameWords(setting);
    if (collected.some((word) => wholeHouseContent().has(word))) return "uncertain";
    if (collected.length > 0 && collected.every((word) => isCommitteeHeadingPrefix(word))) return "uncertain";
    if (segments.some((segment) => sameCommitteeIdentity(setting, segment)) && differentSpecificCommittee(setting, segments)) return "uncertain";
    return "match";
  }
  return "uncertain";
}

function proceedingResult(setting, segments) {
  if (!proceedingHead(setting)) return "match";
  if (segments.some((segment) => inGeneral(segment))) return "match";
  const leaf = segments.length > 0 ? segments[segments.length - 1] : "";
  const ancestors = segments.slice(0, -1);
  if (ancestors.some((segment) => {
    const record = listedRecord(segment);
    const asked = listedRecord(setting);
    if (record && (!asked || !sameMultiset(recordContent(record), recordContent(asked)))) return true;
    if (bareNameHeading(segment) && !ancestorNamesOwnName(setting, segment)) return true;
    if (unlistedNamedCommittee(segment) && !settingNamesCommittee(setting, segment)) return true;
    return ancestorProceedingConflict(setting, segment);
  })) return "uncertain";
  return proceedingRelation(setting, leaf) === "same" ? "match" : "uncertain";
}

function committeeMentionIsSpecific(text) {
  if (!hasWord(text, "committee") || namesWholeHouse(text)) return false;
  if (pluralOnlyCommittee(text)) return false;
  if (listedRecord(text)) return true;
  const nameShaped = nameShapedCommitteeText(text);
  const words = forumWords(text);
  const classes = new Set(activeClassWords());
  for (let index = 0; index < words.length; index += 1) {
    if (words[index] !== "committee" && words[index] !== "committees") continue;
    const plural = words[index] === "committees";
    const stops = (word) => isNamedNonContent(word) && !classes.has(word) && !REFERENCE_WORD.has(word);
    const left = [];
    for (let prior = index - 1; prior >= 0; prior -= 1) {
      const word = words[prior];
      if (word === "committee" || word === "committees") break;
      if (classes.has(word) || REFERENCE_WORD.has(word)) {
        left.unshift(word);
        continue;
      }
      if (word === HER && !herNamesCommittee(words[prior + 1] ?? "")) break;
      if (stops(word)) break;
      left.unshift(word);
    }
    const keepName = nameShaped && !plural;
    if (!keepName && left.length > 0 && (classes.has(left[left.length - 1]) || REFERENCE_WORD.has(left[left.length - 1]))) {
      const run = [];
      for (let cursor = left.length - 1; cursor >= 0; cursor -= 1) {
        const word = left[cursor];
        if (!(classes.has(word) || REFERENCE_WORD.has(word))) break;
        run.unshift(word);
      }
      left.length = 0;
      left.push(...run);
    }
    const keptLeft = stripLeadingHeadingPrefix(left);
    left.length = 0;
    left.push(...keptLeft);
    const content = left.filter((word) => !classes.has(word) && !REFERENCE_WORD.has(word) && (word === HER || !isNamedNonContent(word)));
    if (!plural && isComplementPreposition(words[index + 1] ?? "")) {
      for (let after = index + 2; after < words.length; after += 1) {
        const word = words[after];
        if (word === HER) {
          if (herNamesCommittee(words[after + 1] ?? "")) content.push(word);
          continue;
        }
        if (isNamedNonContent(word)) continue;
        if (word === "committee" || word === "committees") break;
        if (!classes.has(word) && !REFERENCE_WORD.has(word)) content.push(word);
      }
    }
    if (content.length > 0) return true;
  }
  return false;
}

function classlessWords(text) {
  return forumWords(text).filter((word) => !CLOSED_CLASS.has(word));
}

function bareNameHeading(segment) {
  if (isHouseLevel(segment) || namesWholeHouse(segment) || hasWord(segment, "committee") || inGeneral(segment)) return false;
  if (phrasesIn(segment).length > 0 || corpusHead(segment)) return false;
  const words = forumWords(segment).filter((word) => !CLOSED_CLASS.has(word));
  return words.length > 0 && words.every((word) => isNameWord(word));
}

function prefixOverlap(left, right) {
  if (left === right) return false;
  const short = left.length <= right.length ? left : right;
  const long = left.length <= right.length ? right : left;
  return short.length >= 4 && long.startsWith(short);
}

function differentForm(left, right) {
  if (left === right) return false;
  if (prefixOverlap(left, right)) return true;
  const stem = foldPlural(left);
  return stem.length >= 1 && stem === foldPlural(right);
}

function headingParts(segment) {
  // "and" and "or" split only as whole words. "&" and commas split anywhere.
  const parts = String(segment).split(/\s*(?:,|&|\band\b|\bor\b)\s*/i).map((part) => part.trim()).filter(Boolean);
  return parts.length > 0 ? parts : [String(segment)];
}

function keptContent(text) {
  const words = forumWords(text);
  const phraseIndex = new Set();
  for (const phrase of REFERENT_PHRASES) {
    const parts = phrase.split(" ");
    for (let start = 0; start + parts.length <= words.length; start += 1) {
      if (parts.every((part, offset) => words[start + offset] === part)) {
        parts.forEach((_, offset) => phraseIndex.add(start + offset));
      }
    }
  }
  return words.filter((word, index) => {
    if (word === "committee" || word === "committees" || REFERENT_WORDS.has(word) || phraseIndex.has(index)) return true;
    return !CLOSED_CLASS.has(word) && !GENERATED_FUNCTION.has(word);
  });
}

function partContainsNames(part, names) {
  const present = new Set(forumWords(part));
  return names.every((word) => present.has(word));
}

function referentPhraseAdded(setting, part) {
  const settingWords = new Set(forumWords(setting));
  const words = forumWords(part);
  for (const phrase of REFERENT_PHRASES) {
    const tokens = phrase.split(" ");
    for (let start = 0; start + tokens.length <= words.length; start += 1) {
      if (!tokens.every((token, offset) => words[start + offset] === token)) continue;
      if (tokens.every((token) => settingWords.has(token))) continue;
      return true;
    }
  }
  return false;
}

function ruling4(setting, part) {
  const left = keptContent(setting);
  const right = keptContent(part);
  if (sameTokens(left, right)) return "match";
  const extra = right.filter((word) => !left.includes(word));
  if (extra.some((word) => isNameWord(word) || REFERENT_WORDS.has(word) || word === "committee" || word === "committees")) {
    return "uncertain";
  }
  if (referentPhraseAdded(setting, part)) return "uncertain";
  return "match";
}

function ruling3(setting, segment) {
  const left = classlessWords(setting);
  const right = classlessWords(segment);
  if (sameTokens(left, right)) return false;
  return left.some((word) => right.some((other) => word === other || prefixOverlap(word, other)));
}

function leafIsSpecific(leaf) {
  if (isHouseLevel(leaf) || namesWholeHouse(leaf)) return true;
  if (hasWord(leaf, "committee") || listedRecord(leaf)) return true;
  if (phrasesIn(leaf).length > 0 || corpusHead(leaf)) return true;
  if (forumWords(leaf).some((word) => REFERENT_WORDS.has(word))) return true;
  const phrase = forumWords(leaf).filter((word) => !ARTICLES.includes(word)).join(" ");
  return REFERENT_PHRASES.has(phrase);
}

function ancestorNamesOwnName(setting, segment) {
  const names = classlessWords(setting).filter((word) => isNameWord(word));
  if (names.length === 0) return false;
  const present = new Set(forumWords(segment));
  return names.every((word) => present.has(word));
}

function ancestorNamesSetting(setting, segment) {
  const words = forumWords(setting).filter((word) => !CLOSED_CLASS.has(word));
  if (words.length === 0) return false;
  const present = new Set(forumWords(segment));
  return words.every((word) => present.has(word));
}

function differentSpecificCommittee(setting, segments) {
  return segments.some((segment) => {
    if (sameCommitteeIdentity(setting, segment)) return false;
    return Boolean(listedRecord(segment)) || unlistedNamedCommittee(segment);
  });
}

function specificBodyText(text) {
  return Boolean(listedRecord(text)) || (hasWord(text, "committee") && !isGenericCommitteeName(text) && !namesWholeHouse(text));
}

function isNeutralLeaf(leaf) {
  if (isHouseLevel(leaf) || namesWholeHouse(leaf)) return false;
  if (specificBodyText(leaf)) return false;
  if (phrasesIn(leaf).length > 0 || corpusHead(leaf)) return false;
  return true;
}

function classlessIdentityConflict(setting, segment) {
  if (isHouseLevel(segment) || inGeneral(segment)) return false;
  if (ancestorNamesSetting(setting, segment)) return false;
  if (listedRecord(segment) || namesWholeHouse(segment) || hasWord(segment, "committee")) return true;
  return phrasesIn(segment).length > 0;
}

function distinguishingTokens(setting) {
  const names = classlessWords(setting).filter((word) => isNameWord(word));
  return names.length > 0 ? names : classlessWords(setting);
}

function foreignLeafHead(setting, leaf) {
  const leafHead = corpusHead(leaf);
  if (!leafHead) return false;
  return !forumWords(setting).includes(leafHead) && !foldedWords(setting).includes(leafHead);
}

function leafEqualsClassless(setting, leaf) {
  // Generated function words stay in the comparison, so they cannot make a leaf equal.
  return sameTokens(classlessWords(setting), classlessWords(leaf));
}

function classlessResult(setting, segments) {
  const leaf = segments.length > 0 ? segments[segments.length - 1] : "";
  const names = classlessWords(setting).filter((word) => isNameWord(word));
  const tokens = distinguishingTokens(setting);
  const leafEqual = leafEqualsClassless(setting, leaf);
  if (foreignLeafHead(setting, leaf)) return "uncertain";
  if (names.length > 0 && !segments.some((segment) => headingParts(segment).some((part) => partContainsNames(part, names)))) {
    return "uncertain";
  }
  for (const segment of segments) {
    for (const part of headingParts(segment)) {
      if (!partContainsNames(part, tokens)) continue;
      if (ruling4(setting, part) === "uncertain") return "uncertain";
    }
  }
  if (leafEqual) return "match";
  const namedLeafParts = headingParts(leaf).filter((part) => partContainsNames(part, tokens));
  for (const segment of segments) {
    if (headingParts(segment).some((part) => partContainsNames(part, tokens))) continue;
    if (ruling3(setting, segment)) return "uncertain";
  }
  if (namedLeafParts.length === 0 && classlessWords(leaf).some((word) => isNameWord(word) && !classlessWords(setting).includes(word))) {
    return "uncertain";
  }
  if (namedLeafParts.length === 0 && leafIsSpecific(leaf)) return "uncertain";
  const leafHead = corpusHead(leaf);
  if (leafHead && !forumWords(setting).includes(leafHead) && !foldedWords(setting).includes(leafHead)) return "uncertain";
  return "match";
}

function combineOutcomes(results) {
  if (results.includes("reject")) return "reject";
  if (results.includes("uncertain")) return "uncertain";
  return "match";
}

export function forumIdentityOutcome(setting, path) {
  const segments = Array.isArray(path) ? path : String(path ?? "").trim() ? [String(path)] : [];
  if (forumWords(setting).length === 0) return "match";
  if (bareInCommittee(setting) && !listedRecord(setting) && !isWholeHouseSetting(setting)) return "uncertain";
  const results = [];
  const namedCommittee = hasWord(setting, "committee") && !isWholeHouseSetting(setting) && !isGenericCommitteeName(setting);
  if ((hasWord(setting, "house") || hasWord(setting, "chamber")) && !isWholeHouseSetting(setting) && !namedCommittee) {
    results.push(houseResult(setting, segments));
  }
  if (isWholeHouseSetting(setting)) results.push(cotwhResult(setting, segments));
  if (hasWord(setting, "committee") && !isWholeHouseSetting(setting) && !bareInCommittee(setting)) {
    results.push(committeeResult(setting, segments));
  }
  const generatedHead = corpusHead(setting);
  const classless = !generatedHead && committeeKind(setting) === null && !isWholeHouseSetting(setting)
    && !hasWord(setting, "house") && !hasWord(setting, "chamber");
  if (classless && segments.slice(0, -1).some((segment) => classlessIdentityConflict(setting, segment))) {
    results.push("uncertain");
  }
  if (classless) results.push(classlessResult(setting, segments));
  if (generatedHead) results.push(proceedingResult(setting, segments));
  if (results.length === 0) return classlessResult(setting, segments);
  return combineOutcomes(results);
}

export function tallyForumOutcomes(records, setting) {
  const seen = new Set();
  let identity = 0;
  let ambiguous = 0;
  for (const record of records ?? []) {
    const id = String(record?.sectionId || record?.citationLabel || "");
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    const path = Array.isArray(record?.path) && record.path.length > 0
      ? record.path
      : [record?.heading].filter(Boolean);
    const outcome = forumIdentityOutcome(String(setting ?? ""), path);
    if (outcome === "reject") identity += 1;
    else if (outcome === "uncertain") ambiguous += 1;
  }
  return { identity, ambiguous };
}

export function forumIdentityMismatch(setting, path) {
  return forumIdentityOutcome(setting, path) === "reject" ? "forum-identity" : null;
}

export function expressCrossReferences(text) {
  const refs = new Set();
  for (const match of String(text ?? "").matchAll(/\b(?:standing order|so)\s+(\d+[a-z]*)\b/gi)) {
    refs.add(`SO ${match[1].toUpperCase()}`);
  }
  for (const match of String(text ?? "").matchAll(/\b(\d+\/\d+)\b/g)) refs.add(match[1]);
  return [...refs];
}

export function isApplicabilityRejection(reason) {
  return /^(?:scope-not-established|forum-identity|procedure-homonym)/.test(String(reason ?? ""));
}

const BLOCKING_REASON = new Set([
  "unverified-verbatim-witness",
  "ambiguous-source-identity",
  "invalid-source-role",
]);

export function rejectionKeysFor(record) {
  const keys = [];
  if (record?.sectionId) keys.push(`id:${record.sectionId}`);
  const corpus = String(record?.documentCorpus || record?.corpus || "");
  const label = String(record?.citationLabel || "").trim().toLowerCase();
  if (label) keys.push(`label:${corpus}:${label}`);
  return keys;
}

export function dispositionBlocksRecovery(row) {
  if (!row) return false;
  if (row.status && row.status !== "admitted") return true;
  return BLOCKING_REASON.has(row.reason) || isApplicabilityRejection(row.reason);
}

export function collectRejectionKeys(input) {
  const keys = new Set();
  const add = (row) => { for (const key of rejectionKeysFor(row)) keys.add(key); };
  for (const row of input?.dispositions ?? []) if (dispositionBlocksRecovery(row)) add(row);
  for (const row of input?.recoveryDispositions ?? []) if (dispositionBlocksRecovery(row)) add(row);
  for (const row of input?.selectorRejections ?? []) add(row);
  return keys;
}

export function recoverySuppressed(diagnostic) {
  const status = String(diagnostic?.status ?? "");
  if (status === "v40_no_governing_witness") return true;
  if (status === "no_retrieved_source_bodies") return true;
  if (status.startsWith("adjudication_unavailable")) return true;
  if (diagnostic?.recovery?.status === "provider_unavailable") return true;
  return false;
}

export function isRejectedCandidate(candidate, rejectedKeys) {
  return rejectionKeysFor(candidate).some((key) => rejectedKeys.has(key));
}

/** Overlooked candidates still have to attest the act. A cross-reference does not waive that. */
export function selectOverlookedCandidates(input) {
  const admitted = new Set(input.admittedIds ?? []);
  const seen = new Set();
  const selected = [];
  for (const candidate of input.pool ?? []) {
    if (!candidate?.sectionId || admitted.has(candidate.sectionId) || seen.has(candidate.sectionId)) continue;
    if (isRejectedCandidate(candidate, input.rejectedKeys)) continue;
    if ((input.action || input.verb || input.objectText) && !quoteAttestsActAndObject(candidate.sectionContent || "", input.action, input.verb, input.objectText)) continue;
    seen.add(candidate.sectionId);
    selected.push(candidate);
  }
  return selected;
}

export function filterDraftNamedAuthorities(named, admitted) {
  const allowed = new Set((admitted ?? []).map((authority) => String(authority.citationLabel || "").toLowerCase()));
  return (named ?? []).filter((authority) => allowed.has(String(authority.citationLabel || "").toLowerCase()));
}

/** A bracket may list several citations. A longer number is a different token. */
export function citationTokensInBrackets(text) {
  const tokens = [];
  for (const match of String(text ?? "").matchAll(/\[([^\]]+)\]/g)) {
    for (const part of match[1].split(/\s*[,;]\s*/)) {
      const token = part.trim();
      if (token) tokens.push(token);
    }
  }
  return tokens;
}

// Grammar v1.4.3a N4: apostrophe, U+2019 and U+02BC.
const SR_APOS = "['’ʼ]";
// sr_prefix = "SR" | "S.R." | ( "Speaker" | "Speakers" ) [APOS] ["s"] _ ( "ruling" | "rulings" ) | "Ruling" | "Rulings"
const SR_PREFIX = String.raw`(?:s\.r\.|sr(?![a-z])|(?:speakers|speaker)${SR_APOS}?s?\s+rulings?|rulings?)`;

/**
 * Bare ruling body for one token, or null when the token is not a ruling.
 * A bare N/M is a ruling (G-MIXED). An SO prefix directly before a slash is not (G-NOSLASH).
 * "SR Speakers' ruling N/M" is the form labelBareRulings writes; the long form is the ruling.
 */
export function rulingLabelBody(token) {
  let text = String(token ?? "").trim().replace(/\s+/g, " ");
  if (!text) return null;
  const doubled = text.match(new RegExp(String.raw`^(?:s\.r\.|sr)\s+((?:speakers|speaker)${SR_APOS}?s?\s+rulings?\s+\d+\s*/\s*\d+.*)$`, "i"));
  if (doubled) text = doubled[1];
  if (/^(?:standing\s+orders?|s\.?\s*o\.?s?|sos?)\b/i.test(text)) return null;
  const prefixed = text.match(new RegExp(String.raw`^${SR_PREFIX}\s*(\d+\s*/\s*\d+.*)$`, "i"));
  const body = prefixed?.[1] ?? text.match(/^(\d+\s*\/\s*\d+.*)$/)?.[1];
  if (!body) return null;
  return body.replace(/^(\d+)\s*\/\s*(\d+)/, "$1/$2").replace(/\s+(?=\()/g, "");
}

/** Exact citation token. "SO 1" matches "SO 1" and "SO 1(2)", never "SO 12". SR-prefix forms and a bare N/M match the same ruling. */
export function citationTokenMatchesLabel(token, label) {
  const cited = String(token ?? "").trim();
  const expected = String(label ?? "").trim();
  if (!cited || !expected) return false;
  const citedRuling = rulingLabelBody(cited);
  const expectedRuling = rulingLabelBody(expected);
  if (citedRuling && expectedRuling) {
    const left = citedRuling.toLowerCase();
    const right = expectedRuling.toLowerCase();
    if (left === right) return true;
    return left.startsWith(right) && left.slice(right.length).startsWith("(");
  }
  const citedNorm = cited.toLowerCase();
  const expectedNorm = expected.toLowerCase();
  if (citedNorm === expectedNorm) return true;
  return citedNorm.startsWith(expectedNorm) && citedNorm.slice(expectedNorm.length).startsWith("(");
}

/** Match known authority labels as whole citation tokens. No match lists nothing. */
export function authoritiesReferencedByAnswer(answerText, authorities) {
  const pack = authorities ?? [];
  if (pack.length === 0) return [];
  const tokens = citationTokensInBrackets(answerText);
  return pack.filter((authority) => {
    const label = String(authority.citationLabel || "").trim();
    return tokens.some((token) => citationTokenMatchesLabel(token, label));
  });
}

/** Answer-route rule: a successful answer draft, otherwise the last model whose attempt started. */
export function resolveServedModel(answerModel, lastAttemptedModel) {
  return answerModel ?? lastAttemptedModel ?? null;
}

export function negativePowerWitnessScore(input) {
  const source = String(input?.source ?? "").toLowerCase();
  const actorTokens = contentTokens(input?.actor ?? "");
  const actTokens = contentTokens(input?.act ?? "");
  if (!source || actorTokens.length === 0 || actTokens.length === 0) return 0;
  const sourceTokens = contentTokens(source);
  const actorHit = actorTokens.some((token) => sourceTokens.some((item) => item === token || sharesPrefix(item, token)));
  const lacks = /\b(?:cannot|may not|must not|shall not|has no power|no power|not entitled)\b/i.test(source);
  if (!actorHit || !lacks) return 0;
  const found = actTokens.filter((token) => sourceTokens.some((item) => item === token || sharesPrefix(item, token))).length;
  return found === 0 ? 0 : found / actTokens.length;
}

// Admission head: grantee parse for the may-keyed scope guard.
// The guard reads who a source grants a power to and compares that grantee with
// the asking actor (the subject of the question). It is a closing check only: it
// never makes eligible a unit that another gate rejects.
const GRANTEE_DETERMINERS = new Set(["the", "a", "an", "any", "each", "every", "such", "this", "its", "their", "that"]);
const GRANTEE_UNIVERSAL = new Set(["no", "neither"]);
export const GRANTEE_ACTOR_HEADS = new Set([
  "member", "minister", "speaker", "chairperson", "clerk", "committee", "house", "government",
  "leader", "whip", "party", "secretary", "officer", "person", "body", "convener", "petitioner",
]);
// Office words that make a different office. Compared exactly (C11).
const GRANTEE_OFFICE_MODIFIERS = new Set(["deputy", "assistant", "temporary", "acting", "prime", "vice", "under", "associate", "junior", "presiding"]);
const GRANTEE_OFFICE_HEADS = new Set(["speaker", "clerk", "chairperson", "minister", "leader", "whip", "secretary", "officer", "convener"]);
const GRANTEE_ADVERBIAL_LEADS = new Set([
  "in", "at", "on", "with", "by", "if", "unless", "whenever", "when", "where", "after", "before", "subject",
  "except", "despite", "while", "under", "for", "during", "without", "until", "once", "notwithstanding",
  "following", "upon", "so", "although", "though", "because", "since", "having", "being", "provided", "to",
  "that", "whether", "but", "then", "further", "either", "save", "within", "from", "through", "also",
]);
// Post-modifiers that narrow the grantee. Other post-modifiers are manner qualifiers.
const GRANTEE_NARROWING_LEADS = new Set(["who", "whom", "which", "that", "whose", "in", "of", "responsible", "consisting", "appointed", "nominated", "elected", "chosen", "named", "designated"]);
const GRANTEE_QUALIFIER_LEADS = new Set(["through", "at", "with", "by", "during", "for", "on", "from", "under", "to", "when", "where", "while", "if", "unless", "as", "after", "before"]);
const GRANTEE_IRREGULAR_PARTICIPLES = new Set([
  "made", "put", "set", "read", "held", "met", "sent", "kept", "told", "paid", "laid", "brought", "sought",
  "taught", "bought", "done", "shown", "seen", "heard", "left", "let", "cut", "led", "won", "struck", "bound",
  "found", "said", "sat", "spent", "run", "begun", "taken", "given", "chosen", "written", "withdrawn", "drawn",
]);
const GRANTEE_NOT_PARTICIPLE = new Set(["open", "even", "often", "seven", "eleven", "citizen", "between"]);
const GRANTEE_VERB_SKIP = new Set(["also", "only", "then", "still", "again", "nevertheless", "thereafter", "instead", "jointly"]);
const GRANTEE_RESTRICTION_STOP = new Set([
  "who", "whom", "which", "that", "whose", "is", "are", "was", "were", "has", "have", "had", "been", "being",
  "the", "a", "an", "any", "of", "in", "for", "on", "to", "or", "and", "by", "more", "than", "one", "all",
  "consisting", "responsible", "charge", "it", "they", "them", "their", "its", "this", "such", "not",
]);
const GRANTEE_NON_AGENT_BY = /^(?:the\s+)?(?:leave|reason|way|virtue|means|resolution|motion|notice|agreement|consent)\b/;
// Unit-specific guard rules, keyed by the unit label. Each rule is
// { labels: Set, apply({ asked, question, source }) } and returns null to fall
// through to the general guard, or a result { fires, reason, positive?, serve? }.
const GRANTEE_UNIT_RULES = [];
// F-243 (SO 243 only). The asked verb is in a closed disclosure set (discuss,
// talk and mention are not: they can be internal to the committee) and the
// asker is exactly "the committee" or "a member of the committee" (243(2)(a)).
// Any other asker with a disclosure verb is out of scope. Served qualified.
const F243_VERBS = new Set([
  "disclose", "discloses", "disclosed", "disclosing", "disclosure", "reveal", "reveals", "revealed", "revealing",
  "divulge", "divulges", "divulged", "divulging", "release", "releases", "released", "releasing",
  "publish", "publishes", "published", "publishing", "leak", "leaks", "leaked", "leaking",
  "tell", "tells", "told", "telling", "share", "shares", "shared", "sharing",
]);
const F243_ANCHOR = /^(?:the committee|a member of the committee)(?![a-z])/;
GRANTEE_UNIT_RULES.push({
  labels: new Set(["SO 243"]),
  apply({ question, source }) {
    if (!/\bmay be disclosed\b/i.test(source)) return null;
    const raw = String(question).toLowerCase();
    const aux = raw.match(ASKED_AUX);
    if (!aux) return null;
    const after = raw.slice(aux.index + aux[0].length).trim();
    if (!granteeWords(after).some((word) => F243_VERBS.has(word))) return null;
    const anchor = after.match(F243_ANCHOR);
    const next = anchor ? granteeWords(after.slice(anchor[0].length))[0] : undefined;
    const exact = anchor && !(next && (GRANTEE_ACTOR_HEADS.has(granteeFold(next)) || GRANTEE_OFFICE_HEADS.has(granteeFold(next))));
    if (!exact) return { fires: true, reason: "f243-no-anchor" };
    return { fires: false, reason: "f243-anchor", positive: true,
      serve: { role: "qualified", carry: ["SO 243(1)", "SO 243(2)", "SO 243(3)"] } };
  },
});

export function granteeWords(text) {
  return String(text ?? "").toLowerCase().replace(/[\u2019\u2018]/g, "'").replace(/'s\b/g, "")
    .replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
}
export function granteeFold(word) {
  const value = String(word ?? "").toLowerCase();
  if (value.length > 4 && value.endsWith("ies")) return `${value.slice(0, -3)}y`;
  if (value.length > 4 && value.endsWith("s") && !value.endsWith("ss")) return value.slice(0, -1);
  return value;
}
function granteeVerbStem(word) {
  return stem(String(word ?? "").replace(/[^a-z]/gi, ""));
}
// "move" and "moved" stem to "move" and "mov"; "refer" and "referred" to
// "refer" and "referr". Compare with a final "e" and a doubled final consonant dropped.
function granteeVerbBase(value) {
  return value.replace(/e$/, "").replace(/([b-df-hj-np-tv-z])\1$/, "$1");
}
function granteeVerbMatch(left, right) {
  if (!left || !right) return false;
  if (left === right || (left.length >= 3 && right.length >= 3 && granteeVerbBase(left) === granteeVerbBase(right))) return true;
  if (left.length < 3 || right.length < 3) return false;
  return sharesPrefix(left, right);
}
function granteeIsParticiple(word) {
  const w = String(word ?? "").toLowerCase();
  if (GRANTEE_NOT_PARTICIPLE.has(w)) return false;
  return GRANTEE_IRREGULAR_PARTICIPLES.has(w) || (w.length > 3 && /(?:ed|en|wn)$/.test(w));
}
// "may, on being called by the Clerk, nominate" reads as "may nominate" (C10).
function granteeStripParentheticalAfterModal(text) {
  return String(text ?? "").replace(/^\s*,[^,]*,/, " ");
}
function granteeProvisions(source) {
  return String(source ?? "").replace(/\r/g, "")
    .split(/\n\s*(?=\(\d+[A-Za-z]*\)\s)/)
    .map((part) => part.replace(/[\u2014\u2013]/g, " \u2014 ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}
function granteeSentences(provision) {
  return provision.split(/(?<=[.;])\s+(?=[A-Z(\u201c"])/).map((part) => part.trim()).filter(Boolean);
}

function granteeSubjectSegments(region, laterClause) {
  let text = String(region ?? "")
    .replace(/\(\w{1,4}\)/g, " ")
    .replace(/[\u201c\u201d"]/g, " ")
    .replace(/\s*\u2014\s*/g, " , ");
  // A clause-introducing "that" or "whether" (and, for a later modal in the same
  // sentence, a coordinating "and", "or" or "but") starts the grantee clause.
  const cutter = laterClause ? /\b(?:that|whether|but|and|or)\b/gi : /\b(?:that|whether)\b/gi;
  const cuts = [...text.matchAll(cutter)];
  for (let i = cuts.length - 1; i >= 0; i--) {
    const tail = text.slice(cuts[i].index + cuts[i][0].length);
    if (/^\s*(?:the|a|an|any|another|each|every|no|members|ministers)\b/i.test(tail)) {
      text = tail;
      break;
    }
  }
  const segments = text.split(",").map((part) => part.trim()).filter(Boolean);
  const picked = [];
  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i];
    const words = granteeWords(segment);
    if (words.length === 0) continue;
    const coordinated = (words[0] === "or" || words[0] === "and") &&
      words.length > 1 && !GRANTEE_ADVERBIAL_LEADS.has(words[1]);
    const adverbial = !coordinated && (GRANTEE_ADVERBIAL_LEADS.has(words[0]) || words[0] === "or" || words[0] === "and");
    if (adverbial) {
      if (picked.length === 0) continue;
      break;
    }
    const listOpen = picked.some((item) => /^(?:or|and)\b/i.test(item));
    if (picked.length > 0 && !listOpen) break;
    picked.unshift(segment);
  }
  return picked;
}

function granteeConjunct(text) {
  const words = granteeWords(text);
  while (words[0] === "or" || words[0] === "and") words.shift();
  let other = false;
  if (words[0] === "another") { other = true; words.shift(); }
  while (words.length && GRANTEE_DETERMINERS.has(words[0])) words.shift();
  if (words[0] === "other") { other = true; words.shift(); }
  if (words.length === 0) return null;
  let cut = words.findIndex((word, index) => index > 0 && (
    GRANTEE_NARROWING_LEADS.has(word) || GRANTEE_QUALIFIER_LEADS.has(word) ||
    (word.length > 5 && word.endsWith("ing")) ||
    (word.length > 4 && word.endsWith("ed") && !GRANTEE_ACTOR_HEADS.has(granteeFold(word)))
  ));
  if (cut < 0) cut = words.length;
  const headPart = words.slice(0, cut);
  const tail = words.slice(cut);
  const heads = [];
  let group = [];
  for (const word of [...headPart, "or"]) {
    if (word === "or" || word === "and") {
      if (group.length) heads.push({ head: granteeFold(group[group.length - 1]), pre: group.slice(0, -1).map(granteeFold) });
      group = [];
    } else if (word === "other") {
      other = true;
    } else {
      group.push(word);
    }
  }
  if (heads.length === 0) return null;
  let restriction = null;
  const lead = tail[0] ?? "";
  const narrowing = tail.length > 0 && (GRANTEE_NARROWING_LEADS.has(lead) ||
    (lead.length > 5 && lead.endsWith("ing")) || (lead.length > 4 && lead.endsWith("ed")));
  if (narrowing && !(lead === "in" && tail[1] !== "charge")) {
    const phrase = tail.join(" ");
    const negative = /^(?:who|which|that)\s+(?:is|are)\s+not\b/.test(phrase);
    const body = negative ? phrase.replace(/^(?:who|which|that)\s+(?:is|are)\s+not\s+/, "") : phrase;
    const nouns = granteeWords(body)
      .filter((word) => !GRANTEE_RESTRICTION_STOP.has(word) && !(word.length > 5 && word.endsWith("ing")) &&
        !(word.length > 4 && word.endsWith("ed")) && word.length >= 3)
      .map(granteeFold);
    const required = [];
    if (/^in charge\b/.test(phrase)) required.push("charge");
    if (/^responsible\b/.test(phrase)) required.push("responsible");
    restriction = { negative, nouns: [...new Set(nouns)], required };
  }
  return { other, heads, restriction };
}

function granteeParseSubject(region, laterClause) {
  const segments = granteeSubjectSegments(region, laterClause);
  if (segments.length === 0) return null;
  const joined = segments.join(" , ");
  const firstWord = granteeWords(joined)[0] ?? "";
  if (GRANTEE_UNIVERSAL.has(firstWord)) return { universal: true, conjuncts: [] };
  const parts = joined
    .split(/\s*,\s*(?=(?:(?:or|and)\s+)?(?:the|a|an|any|another|each|every|members?\b|ministers?\b))|\s+(?:or|and)\s+(?=(?:the|a|an|any|another|each|every)\b)/i)
    .map((part) => part.trim()).filter(Boolean);
  const conjuncts = parts.map(granteeConjunct).filter(Boolean);
  if (conjuncts.length === 0) return null;
  return { universal: false, conjuncts };
}

// By-actors of a passive: "by <NP>" after the participle, plus coordinated
// ", or by <NP>". Comma parentheticals, "by leave of", "by <gerund>" and
// participial phrases such as "approved by" are qualifiers (C5, C10).
function granteeByActors(afterParticiple) {
  let text = String(afterParticiple ?? "");
  const list = text.match(/^[^.]*?\bby\s*\u2014\s*(.*)$/);
  if (list) {
    return list[1].split(/\(\s*[a-z]\s*\)/)
      .map((item) => item.replace(/[:;.,]\s*$/, "").trim()).filter(Boolean)
      .flatMap((item) => item.split(/\s+(?:or|and)\s+(?=(?:the|a|an|any)\b)/i))
      .map(granteeConjunct).filter(Boolean);
  }
  text = text.split(/[.:;]/)[0];
  let previous;
  do { previous = text; text = text.replace(/,[^,]*,/, " "); } while (text !== previous);
  const conjuncts = [];
  for (const match of text.matchAll(/(^|[\s,]+)((?:or|and)\s+)?by\s+((?:(?!\s(?:or|and)\s+by\b|\sby\s)[^,])+)/gi)) {
    const comma = /,/.test(match[1]);
    if (comma && !match[2]) continue;
    const before = text.slice(0, match.index).trim().split(/\s+/).pop() ?? "";
    if (before && granteeIsParticiple(before)) continue;
    const np = match[3].trim();
    const first = granteeWords(np)[0] ?? "";
    if (GRANTEE_NON_AGENT_BY.test(np.toLowerCase()) || (first.length > 4 && first.endsWith("ing"))) continue;
    const head = np.split(/\s+(?:by|in|on|to|at|for|within|before|after|but|not|either|only|unless|if|when|where|except|with|without|under|from|during|as)\b/i)[0];
    for (const part of head.split(/\s+(?:or|and)\s+(?=(?:the|a|an|any)\b)/i)) {
      const conjunct = granteeConjunct(part);
      if (conjunct) conjuncts.push(conjunct);
    }
  }
  return conjuncts;
}

/** Modal clauses of a unit, in text order. */
export function granteeClauses(source) {
  const clauses = [];
  for (const provision of granteeProvisions(source)) {
    for (const sentence of granteeSentences(provision)) {
      let previousEnd = 0;
      let ordinal = 0;
      for (const match of sentence.matchAll(/\b(may|must|shall)\b/gi)) {
        const before = sentence.slice(0, match.index);
        if (/\b(?:as|that|which|who|whom|whichever|whatever)\s*$/i.test(before)) continue;
        const modal = match[1].toLowerCase() === "may" ? "may" : "must";
        let after = granteeStripParentheticalAfterModal(sentence.slice(match.index + match[0].length));
        const negative = /^\s*(?:not|never)\b/i.test(after);
        after = granteeStripParentheticalAfterModal(after.replace(/^\s*(?:not|never)\b/i, ""));
        const passiveMatch = after.match(/^\s*be\s+([a-z]+)/i);
        let passive = false;
        let copula = false;
        let verb = "";
        let rest = after;
        if (passiveMatch) {
          if (granteeIsParticiple(passiveMatch[1])) {
            passive = true;
            verb = passiveMatch[1].toLowerCase();
            rest = after.slice(passiveMatch.index + passiveMatch[0].length);
          } else {
            copula = true;
            verb = "be";
          }
        } else {
          const words = granteeWords(after.split(/[.;]/)[0]);
          verb = words.find((word) => !GRANTEE_VERB_SKIP.has(word) && !(word.length > 4 && word.endsWith("ly"))) ?? "";
        }
        const region = sentence.slice(previousEnd, match.index);
        const subject = passive ? null : granteeParseSubject(region, ordinal > 0);
        const subjectFirst = granteeWords(granteeSubjectSegments(region, ordinal > 0).join(" "))[0] ?? "";
        // "No member ... may" is a negative (C6) that binds every actor.
        const universal = GRANTEE_UNIVERSAL.has(subjectFirst) || Boolean(subject?.universal);
        clauses.push({
          modal, negative: negative || universal, passive, copula, verb, verbStem: granteeVerbStem(verb),
          subject,
          universal,
          byActors: passive ? granteeByActors(rest) : [],
          after: after.split(/[.;]/)[0],
          sentence,
        });
        previousEnd = match.index + match[0].length;
        ordinal++;
      }
    }
  }
  return clauses;
}

const ASKED_AUX = /\b(?:can|may|could|might|must|shall|should|will|would|does|do|did|is|are|has|have)\s+/i;
export function granteeAskedActor(text) {
  const raw = String(text ?? "");
  const aux = raw.match(ASKED_AUX);
  const words = granteeWords(aux ? raw.slice(aux.index + aux[0].length) : raw);
  let index = 0;
  while (index < words.length && (GRANTEE_DETERMINERS.has(words[index]) || words[index] === "another")) index++;
  let headIndex = -1;
  for (let i = index; i < Math.min(words.length, index + 6); i++) {
    if (GRANTEE_ACTOR_HEADS.has(granteeFold(words[i]))) {
      headIndex = i;
      while (headIndex + 1 < words.length && GRANTEE_ACTOR_HEADS.has(granteeFold(words[headIndex + 1]))) headIndex++;
      break;
    }
  }
  if (headIndex < 0) return null;
  return {
    head: granteeFold(words[headIndex]),
    pre: words.slice(index, headIndex).map(granteeFold),
    words: words.slice(headIndex + 1),
  };
}

// The asking actor phrase runs from the head to the asked verb (C7).
function granteeAskedPhrase(asked, verbStem) {
  const phrase = [];
  for (const word of asked?.words ?? []) {
    const stemmed = granteeVerbStem(word);
    // Strict here: "amendment" is a noun in the actor phrase, not the verb "amend".
    const verbLike = stemmed === verbStem || ((stemmed.startsWith(verbStem) || verbStem.startsWith(stemmed)) &&
      Math.abs(stemmed.length - verbStem.length) <= 3);
    if (!(word.length > 5 && word.endsWith("ing")) && verbStem && verbLike) break;
    phrase.push(granteeFold(word));
  }
  return phrase;
}

// C11: exact office. "The presiding officer" is not matched to a named office
// (Speaker, chairperson); a class rule would admit a unit outside its forum.
export function granteeHeadMatches(grantee, asked) {
  if (grantee.head !== asked.head) return false;
  const granteeOffice = grantee.pre.filter((word) => GRANTEE_OFFICE_MODIFIERS.has(word)).sort().join(" ");
  const askedOffice = asked.pre.filter((word) => GRANTEE_OFFICE_MODIFIERS.has(word)).sort().join(" ");
  if (granteeOffice !== askedOffice) return false;
  // Bodies: a named grantee body must be the asked body. An unnamed "the
  // committee" refers back to the body the unit is about.
  return grantee.pre.filter((word) => !GRANTEE_OFFICE_MODIFIERS.has(word)).every((word) => asked.pre.includes(word));
}

function granteeConjunctMatches(conjunct, asked, askedPhrase) {
  if (!conjunct || conjunct.other) return false;
  return conjunct.heads.some((grantee) => {
    if (!granteeHeadMatches(grantee, asked)) return false;
    const restriction = conjunct.restriction;
    if (!restriction) return true;
    if (restriction.negative) {
      // "who is not a Minister": fires when the asking actor is the excluded office,
      // unless the asking actor is itself stated with the same exclusion.
      const offices = new Set([asked.head, ...asked.pre]);
      askedPhrase.forEach((word, index) => {
        if (!askedPhrase.slice(Math.max(0, index - 2), index).some((item) => item === "not" || item === "non")) offices.add(word);
      });
      return !restriction.nouns.some((noun) => offices.has(noun));
    }
    const phrase = new Set(askedPhrase);
    return restriction.required.every((word) => phrase.has(word)) &&
      restriction.nouns.every((noun) => phrase.has(noun));
  });
}

export function granteeClauseGrantees(clause) {
  if (clause.passive) return clause.byActors.length ? clause.byActors : null;
  return clause.subject && !clause.subject.universal ? clause.subject.conjuncts : null;
}

/** The clause whose verb is the earliest asked verb after the asking actor; ties by overlap. */
export function granteeSelectClause(clauses, question) {
  const words = granteeWords(question);
  const asked = granteeAskedActor(question);
  const start = asked ? words.length - asked.words.length : 0;
  const questionTokens = new Set(words.map(granteeVerbStem));
  let best = null;
  for (const clause of clauses) {
    if (clause.copula || !clause.verbStem) continue;
    let position = -1;
    for (let i = start; i < words.length; i++) {
      const word = words[i];
      if (word.length > 5 && word.endsWith("ing")) continue;
      if (granteeVerbMatch(granteeVerbStem(word), clause.verbStem)) { position = i; break; }
    }
    if (position < 0) continue;
    const overlap = granteeWords(clause.after).map(granteeVerbStem).filter((token) => questionTokens.has(token)).length;
    if (!best || position < best.position || (position === best.position && overlap > best.overlap)) {
      best = { clause, position, overlap };
    }
  }
  return best?.clause ?? null;
}

function granteeClauseFires(clause, asked) {
  if (clause.modal !== "may") return { fires: false, reason: "duty-clause" };
  const askedPhrase = granteeAskedPhrase(asked, clause.verbStem);
  if (clause.negative) {
    // C9: a negative with a definite body subject binds only that body.
    if (clause.universal) return { fires: false, reason: "universal-negative" };
    const grantees = granteeClauseGrantees(clause);
    if (!grantees) return { fires: false, reason: "subjectless-negative" };
    const actorSubject = grantees.some((conjunct) => conjunct.heads.some((grantee) => GRANTEE_ACTOR_HEADS.has(grantee.head)));
    if (!actorSubject) return { fires: false, reason: "non-actor-negative" };
    return grantees.some((conjunct) => granteeConjunctMatches(conjunct, asked, askedPhrase))
      ? { fires: false, reason: "negative-same-body" }
      : { fires: true, reason: "negative-different-body" };
  }
  const grantees = granteeClauseGrantees(clause);
  if (!grantees) {
    if (clause.passive && /\bonly\b/i.test(clause.after.split(/\u2014|\(\s*[a-z]\s*\)/)[0])) return { fires: false, reason: "limiting-passive" };
    return { fires: true, reason: "unparseable" };
  }
  return grantees.some((conjunct) => granteeConjunctMatches(conjunct, asked, askedPhrase))
    ? { fires: false, reason: "same-body" }
    : { fires: true, reason: "different-body" };
}

/** Grantee-scope guard with its reason. `options.label` is the unit label for unit rules. `fires` true means the unit is out of scope for the asking actor. */
export function granteeGuard(askedBody, source, options = {}) {
  const question = String(options.question ?? "");
  const asked = granteeAskedActor(question) ?? granteeAskedActor(askedBody);
  if (!asked) return { fires: false, reason: "no-asked-actor", clause: null };
  const label = String(options.label ?? "");
  for (const rule of GRANTEE_UNIT_RULES) {
    if (!rule.labels.has(label)) continue;
    const ruled = rule.apply({ asked, question: question || String(askedBody ?? ""), source: String(source ?? "") });
    if (ruled) return { clause: null, ...ruled };
  }
  const clauses = granteeClauses(source).filter((clause) => !clause.copula);
  if (!clauses.some((clause) => clause.modal === "may")) return { fires: false, reason: "no-may", clause: null };
  // The asked power is read from the "may" clauses only: a duty on the asking
  // actor in the same unit is not a power granted to it (AP-51).
  const selected = granteeSelectClause(clauses.filter((clause) => clause.modal === "may"), question || String(askedBody ?? ""));
  if (selected) return { ...granteeClauseFires(selected, asked), clause: selected };
  // C8: no verb match. There is no first-"may" fallback. The unit passes only
  // when every "may" clause, definite-body negatives included (C9), reaches the
  // asking actor. Universal and subjectless negatives bind every actor.
  const mayClauses = clauses.filter((clause) => clause.modal === "may");
  // A unit whose only "may" clauses are prohibitions never passes on an
  // unmatched verb: a prohibition about another act does not govern the asked
  // act (SO 116 for a "speak twice" question).
  if (!mayClauses.some((clause) => !clause.negative)) return { fires: true, reason: "unmatched-negative-only", clause: null };
  const all = mayClauses.every((clause) => !granteeClauseFires(clause, asked).fires);
  return { fires: !all, reason: all ? "unmatched-all-same" : "unmatched-verb", clause: null };
}

// F-43: the guard fired because the asked office is a qualified form of the
// granted office (C11), e.g. a Deputy Speaker asking about a bare "Speaker" power.
export function granteeOfficeExclusion(source, question, label = "") {
  const asked = granteeAskedActor(question);
  const result = granteeGuard("", source, { question, label });
  if (!asked || !result.fires || !result.clause) return false;
  const office = (pre) => pre.filter((word) => GRANTEE_OFFICE_MODIFIERS.has(word)).sort().join(" ");
  const grantees = granteeClauseGrantees(result.clause) ?? [];
  return grantees.some((conjunct) => conjunct.heads.some((head) =>
    head.head === asked.head && office(head.pre) !== office(asked.pre)));
}
// F-43: a positive pass, a verb-matched clause whose grantee (or limiting
// passive) covers the asking actor. "No may clause" or an unmatched verb is not one.
const GRANTEE_POSITIVE_REASONS = new Set(["same-body", "negative-same-body", "limiting-passive"]);
export function granteePositivePass(source, question, label = "") {
  const result = granteeGuard("", source, { question, label });
  return result.positive === true || GRANTEE_POSITIVE_REASONS.has(result.reason);
}

// Holder check for a served unit. A unit governs the asked power for the asking actor only when its own
// verb-matched clause names that actor, office included (C11), as the holder: a Deputy Speaker, Assistant
// Speaker or Deputy Chairperson is not the Speaker or the Chairperson, and the House is not the Speaker.
// A clause that opens "Subject to" other provisions is a companion: its holder comes from the provisions it
// names, so it is never a grant on its own.
const GRANTEE_COMPANION_LEAD = /^(?:\(\w{1,4}\)\s*)?subject to\b/i;
/** The word that opens the companion lead. Other adverbial leads are not included. */
export const GRANTEE_SUBJECT_LEAD = new Set(
  [...GRANTEE_ADVERBIAL_LEADS].filter((lead) => GRANTEE_COMPANION_LEAD.test(`${lead} to`)),
);
export function granteeHolder(source, question, label = "") {
  if (!granteeAskedActor(question)) return "no-asked-actor";
  const result = granteeGuard("", source, { question, label });
  if (result.clause && GRANTEE_COMPANION_LEAD.test(String(result.clause.sentence ?? "").trim())) return "companion";
  if (result.positive === true || GRANTEE_POSITIVE_REASONS.has(result.reason)) return "holder";
  if (result.clause && (result.reason === "different-body" || result.reason === "negative-different-body")) return "other-holder";
  return "none";
}

// Slate holder check. A role restriction on the asked office, or a generic individual,
// does not make the clause's grantee another holder.
const GRANTEE_GENERIC_INDIVIDUAL = new Set(["person"]);
const GRANTEE_INDIVIDUAL_HEADS = new Set([
  "member", "minister", "speaker", "chairperson", "clerk", "leader", "whip", "secretary", "officer", "convener", "petitioner", "person",
]);
export function granteeSlateCovers(source, question, label = "") {
  const asked = granteeAskedActor(question);
  if (!asked) return false;
  const result = granteeGuard("", source, { question, label });
  if (!result.clause || result.reason !== "different-body") return false;
  const office = (pre) => pre.filter((word) => GRANTEE_OFFICE_MODIFIERS.has(word)).sort().join(" ");
  const grantees = granteeClauseGrantees(result.clause) ?? [];
  return grantees.some((conjunct) => {
    if (conjunct.restriction?.negative) return false;
    return conjunct.heads.some((head) => {
      if (head.head === asked.head && office(head.pre) === office(asked.pre)) return true;
      return GRANTEE_GENERIC_INDIVIDUAL.has(head.head) && GRANTEE_INDIVIDUAL_HEADS.has(asked.head);
    });
  });
}

export function powerGrantedToDifferentBody(askedBody, source, options = {}) {
  return granteeGuard(askedBody, source, options).fires;
}

export function dutyVersusDiscretion(text) {
  const duty = /\b(?:must|shall|required to|is to)\b/i.test(text);
  const discretion = /\b(?:\bmay\b|discretion)\b/i.test(text);
  if (duty && discretion) return "either";
  if (duty) return "duty";
  if (discretion) return "discretion";
  return "unspecified";
}

export function exceptionNamesAuthorisingBody(clause) {
  return /\b(?:except|unless|provided that|subject to)\b/i.test(clause)
    && /\b(?:the|a)\s+[a-z]+(?:\s+[a-z]+){0,3}\b/i.test(clause)
    && /\b(?:authoris|approv|consent|leave|permit|direct)\w*/i.test(clause);
}

export function usableSourceAnchor(anchor) {
  if (typeof anchor !== "string") return null;
  const trimmed = anchor.trim();
  if (!trimmed || /^none$/i.test(trimmed)) return null;
  return trimmed;
}

export function isStructuredTableRow(line) {
  const text = String(line ?? "").trim();
  if (text.length < 8 || text.length > 420) return false;
  if (text.includes("|") || text.includes("\t")) return true;
  if (/\S+\s{2,}\S+/.test(text)) return true;
  return /^[^:]{2,80}:\s+\S/.test(text);
}

export function isStructuredTableSection(content) {
  return String(content ?? "").split(/\n/).some(isStructuredTableRow);
}

export function tableVocabularyCovers(query, heading, path, content) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).map((word) => word.replace(/[^a-z0-9]/g, "")).filter((word) => word.length >= 4);
  if (words.length < 2 || !isStructuredTableSection(content)) return false;
  const hay = `${heading ?? ""} ${(path ?? []).join(" ")} ${content ?? ""}`.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length >= 4);
  const strong = (word) => hay.some((token) => token === word || token.startsWith(word.slice(0, 4)) || word.startsWith(token.slice(0, 4)) || stem(token) === stem(word));
  const weak = (word) => hay.some((token) => token.slice(0, 3) === word.slice(0, 3));
  const strongHits = words.filter(strong).length;
  return strongHits === words.length || (strongHits >= words.length - 1 && words.some((word) => !strong(word) && weak(word)));
}

const UNCERTAINTY_CLASSES = new Set([
  "coverage_gap",
  "retrieval_uncertainty",
  "interpretive_uncertainty",
  "authority_conflict",
  "higher_law_tension",
  "facts_incomplete",
]);
const SETTLEMENT_RANK = { supported: 1, partial: 2, not_answered: 3 };

function trailerPlain(line) {
  return String(line ?? "").trim()
    .replace(/^>\s*/, "")
    .replace(/^[-*]\s+/, "")
    .replace(/[*`]+/g, "")
    .replace(/(^|\s)_([^_\n]+)_(\s|$)/g, "$1$2$3")
    .trim();
}

function settlementValue(raw) {
  const value = String(raw ?? "").toLowerCase();
  if (value === "supported" || value === "settled") return "supported";
  if (value === "partial" || value === "partly_settled") return "partial";
  if (value === "not_answered" || value === "insufficient") return "not_answered";
  return null;
}

// WD-0000 R7 interim test method: apparent silence is retrieval uncertainty until a
// coverage statement declares a source class that is not held. This batch has no
// coverage statement, so corpus_silence and coverage_gap both map to retrieval_uncertainty.
function uncertaintyClass(raw) {
  const value = String(raw ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (value === "corpus_silence" || value === "coverage_gap") return "retrieval_uncertainty";
  return UNCERTAINTY_CLASSES.has(value) ? value : null;
}

function uncertaintyFacet(raw) {
  const facet = String(raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 _:-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48)
    .trim();
  if (facet.length < 2 || facet.split(" ").length > 6) return null;
  if (/\b(?:verified|validated|authoritative|official|exhaustive|complete)\b/.test(facet)) return null;
  if (!/^[a-z0-9][a-z0-9 _:-]*$/.test(facet)) return null;
  return facet;
}

/** Trailer only. A missing line stays null so it cannot be read as supported. */
export function parseSettlement(answerText) {
  const lines = String(answerText ?? "").split("\n");
  const nonEmpty = [];
  lines.forEach((line, index) => { if (line.trim()) nonEmpty.push(index); });
  const trailer = new Set(nonEmpty.slice(-6));
  let settlement = null;
  const uncertainty = [];
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!trailer.has(index)) { kept.push(lines[index]); continue; }
    const plain = trailerPlain(lines[index]);
    if (/^Settlement:/i.test(plain)) {
      const settled = plain.match(/^Settlement:\s*(supported|partial|not_answered|settled|partly_settled|insufficient)\s*$/i);
      const value = settled ? settlementValue(settled[1]) : null;
      if (value && (SETTLEMENT_RANK[value] ?? 0) > (SETTLEMENT_RANK[settlement] ?? 0)) settlement = value;
      continue;
    }
    const open = plain.match(/^Unresolved:\s*(.*)$/i);
    if (open) {
      const parts = open[1].split(";").map((part) => part.trim()).filter(Boolean);
      const parsed = [];
      let grammar = parts.length > 0;
      for (const item of parts) {
        const match = item.match(/^(coverage_gap|retrieval_uncertainty|interpretive_uncertainty|authority_conflict|higher_law_tension|facts_incomplete|corpus_silence)\s*[:\s]\s*(.+)$/i);
        const uncertaintyClassName = match ? uncertaintyClass(match[1]) : null;
        const facet = match ? uncertaintyFacet(match[2]) : null;
        if (!uncertaintyClassName || !facet) { grammar = false; continue; }
        parsed.push({ class: uncertaintyClassName, facet });
      }
      for (const row of parsed) {
        if (uncertainty.length >= 6) break;
        if (uncertainty.some((item) => item.class === row.class && item.facet === row.facet)) continue;
        uncertainty.push(row);
      }
      if (grammar) continue;
    }
    kept.push(lines[index]);
  }
  return { text: kept.join("\n").replace(/\n{3,}/g, "\n\n").trim(), settlement, uncertainty };
}

const OPERATOR_WORD = /(?:subject to|except as provided in|despite|notwithstanding|in accordance with|within the meaning of|as defined in)/gi;

function readOperatorTarget(rest) {
  const text = String(rest ?? "").replace(/^\s*(?:the\s+)?/i, "");
  let match = /^(?:standing orders?|so)\s+(\d+[a-z]*)\b/i.exec(text);
  if (match) return { kind: "standing_order", key: `SO ${match[1].toUpperCase()}` };
  match = /^(\d+)\s*\/\s*(\d+)\b/.exec(text);
  if (match) return { kind: "ruling", key: `${match[1]}/${match[2]}` };
  match = /^appendix\s+([a-z])\s+(?:clause|cl\.?)\s+(\d+[a-z]*)\b/i.exec(text);
  if (match) return { kind: "clause", key: `APPENDIX ${match[1].toUpperCase()} CL ${match[2].toUpperCase()}` };
  match = /^(?:clause|cl\.?)\s+(\d+[a-z]*)(?:\s+of\s+appendix\s+([a-z]))?\b/i.exec(text);
  if (match) {
    const key = match[2]
      ? `APPENDIX ${match[2].toUpperCase()} CL ${match[1].toUpperCase()}`
      : `CLAUSE ${match[1].toUpperCase()}`;
    return { kind: "clause", key };
  }
  return null;
}

export function canonicalCitationLabel(label) {
  const text = String(label ?? "").trim();
  const standing = text.match(/^(?:standing orders?|so)\s*(\d+[a-z]*)$/i);
  if (standing) return `SO ${standing[1].toUpperCase()}`;
  const ratio = text.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (ratio) return `${ratio[1]}/${ratio[2]}`;
  const appendix = text.match(/^appendix\s+([a-z])\s+(?:clause|cl\.?)\s*(\d+[a-z]*)$/i);
  if (appendix) return `APPENDIX ${appendix[1].toUpperCase()} CL ${appendix[2].toUpperCase()}`;
  const clause = text.match(/^(?:clause|cl\.?)\s*(\d+[a-z]*)$/i);
  if (clause) return `CLAUSE ${clause[1].toUpperCase()}`;
  return text.toUpperCase();
}

function referenceIdentity(section) {
  const key = canonicalCitationLabel(section?.citationLabel);
  const instrument = String(section?.documentSlug || section?.documentId || section?.documentCorpus || "");
  if (/^SO \d+[A-Z]*$/i.test(key)) return { kind: "standing_order", key: key.toUpperCase().replace(/^SO/, "SO"), instrument };
  if (/^\d+\/\d+$/.test(key)) return { kind: "ruling", key, instrument };
  if (/^(?:APPENDIX [A-Z] CL |CLAUSE )\d+[A-Z]*$/i.test(key)) return { kind: "clause", key: key.toUpperCase(), instrument };
  return null;
}

export function operatorCitations(text) {
  const source = String(text ?? "");
  const found = [];
  for (const match of source.matchAll(OPERATOR_WORD)) {
    const before = source.slice(Math.max(0, match.index - 24), match.index);
    if (/see also\s*$/i.test(before)) continue;
    const target = readOperatorTarget(source.slice(match.index + match[0].length));
    if (!target) continue;
    if (found.some((item) => item.kind === target.kind && item.key === target.key)) continue;
    found.push(target);
  }
  return found;
}

export function isDeclaredDefinitionUnit(section) {
  const hay = `${section?.heading ?? ""} ${(section?.path ?? []).join(" ")}`;
  return /\b(?:definitions?|interpretation)\b/i.test(hay);
}

/** Explicit instrument operators only, three hops, plus definition units those operators name. */
export function followOperatorChain(input) {
  const pool = input?.pool ?? [];
  const admitted = input?.admitted ?? [];
  const maxHops = 3;
  const visited = new Set(admitted.map((item) => item?.sectionId).filter(Boolean));
  let frontier = [...admitted];
  const found = [];
  let truncated = false;
  const sameUnit = (ref, source, candidate) => {
    const citing = referenceIdentity(source);
    const target = referenceIdentity(candidate);
    if (!target || target.kind !== ref.kind || target.key !== ref.key) return false;
    const instrument = citing?.instrument || String(source?.documentSlug || source?.documentId || source?.documentCorpus || "");
    return !instrument || !target.instrument || instrument === target.instrument;
  };
  for (let hop = 1; hop <= maxHops; hop += 1) {
    const next = [];
    for (const source of frontier) {
      for (const ref of operatorCitations(source?.sectionContent)) {
        const target = pool.find((item) => !visited.has(item?.sectionId) && sameUnit(ref, source, item));
        if (!target) {
          const already = pool.find((item) => visited.has(item?.sectionId) && sameUnit(ref, source, item));
          if (!already) truncated = true;
          continue;
        }
        if (hop === maxHops && operatorCitations(target.sectionContent).some((nextRef) => {
          const further = pool.find((item) => item?.sectionId !== target.sectionId && !visited.has(item?.sectionId) && sameUnit(nextRef, target, item));
          return Boolean(further);
        })) truncated = true;
        visited.add(target.sectionId);
        found.push(target);
        next.push(target);
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }
  return { candidates: found, truncated };
}

/**
 * supported only when the trailer says so and nothing was withheld, missing,
 * edited, repaired, or left uncertain. A model trailer can lower supported to
 * partial. not_answered comes only from abstention or a fallback, not from the trailer.
 */
export function deriveAnswerState(state) {
  const fallback = String(state?.fallbackReason ?? state?.fallbackCode ?? "none").trim();
  if (state?.abstained === true || fallback !== "none") return "not_answered";
  const partial = state?.partial ?? [];
  const blocked = partial.length > 0
    || (state?.uncertainty ?? []).length > 0
    || (state?.answerEdits ?? []).length > 0
    || state?.pruned === true
    || state?.rewritten === true
    || state?.repairAccepted === true
    || state?.settlement === "partial"
    || state?.settlement === "not_answered"
    || state?.settlement == null;
  if (blocked) return "partial";
  if (state?.settlement === "supported") return "supported";
  return "partial";
}

export function deriveDisplayStatus({ answerState, fallbackCode, uncertainty, editionFacts, adjudicationOutage, hierarchyCaps }) {
  const facets = new Set((uncertainty ?? []).map((item) => item?.facet));
  if (!editionFacts || editionFacts.ok !== true) return "not_verified";
  if (adjudicationOutage === true) return "not_verified";
  if (String(fallbackCode ?? "none").trim() !== "none") return "not_verified";
  if (facets.has("adjudication unavailable") || facets.has("no retrieved source body")) return "not_verified";
  if (answerState === "supported" && (hierarchyCaps ?? []).length === 0) return "supported";
  if (answerState === "supported" || answerState === "partial") return "partial";
  return "not_verified";
}

export function insufficiencyFacets(answerText) {
  const facets = [];
  const text = String(answerText ?? "");
  if (/^evidence gaps?:/im.test(text)) facets.push("evidence_gap");
  const sentences = text.split(/(?<=[.?!])\s+/);
  const structural = /\b(?:retrieved (?:material|sources|authorities)|selected sources|the sources|the authorities|the evidence)\b[^.?!]{0,80}\b(?:do not|does not|cannot|can't|insufficient|not sufficient|do not establish|does not establish|do not settle|does not settle)\b/i;
  const direct = /\b(?:evidence|sources|authorities)\b[^.?!]{0,40}\b(?:is|are)\s+insufficient\b/i;
  if (sentences.some((sentence) => structural.test(sentence) || direct.test(sentence))) {
    facets.push("sources_do_not_settle");
  }
  return facets;
}

export function obligationPartialFacets(details) {
  return (details ?? []).flatMap((detail, index) => detail?.complete ? [] : [`obligation:${index + 1}:coverage=${Number(detail?.coverage ?? 0)}`]);
}

const BODY_SECTIONS = new Set(["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"]);

export function answerSections(answerText) {
  const sections = [];
  let current = { heading: "", lines: [] };
  for (const line of String(answerText ?? "").split("\n")) {
    const trimmed = line.trim();
    if (/^[A-Z][^:\n]{0,80}:$/.test(trimmed) || BODY_SECTIONS.has(trimmed) || trimmed === "Best authorities to inspect or cite:") {
      sections.push(current);
      current = { heading: trimmed, lines: [] };
    } else current.lines.push(line);
  }
  sections.push(current);
  return sections;
}

export function citationLabelsIn(text) {
  const labels = new Set();
  for (const match of String(text ?? "").matchAll(/\[([^\]]+)\]/g)) {
    for (const part of match[1].split(/[;,]/)) {
      const label = part.trim();
      if (!label) continue;
      labels.add(label);
      const appendixPin = /^(appendix\s+[a-f]\s+cl(?:ause)?\.?\s+\d+[a-z]*)(?:\([^)]+\))+$/i.exec(label);
      if (appendixPin) labels.add(appendixPin[1].replace(/\s+/g, " "));
    }
  }
  for (const match of String(text ?? "").matchAll(/\b(?:SO|Standing Order)\s+(\d+[A-Za-z]*)\b/g)) {
    labels.add(`SO ${match[1].toUpperCase()}`);
  }
  for (const match of String(text ?? "").matchAll(/\b(\d+\/\d+)\b/g)) labels.add(match[1]);
  return [...labels];
}

export function dropUnreferencedCitationEntries(answerText) {
  const sections = answerSections(answerText);
  const body = sections.filter((section) => section.heading !== "Best authorities to inspect or cite:").map((section) => section.lines.join("\n")).join("\n");
  const referenced = new Set(citationLabelsIn(body).map((label) => label.toLowerCase()));
  const dropped = [];
  const next = sections.map((section) => {
    if (section.heading !== "Best authorities to inspect or cite:") return section;
    const lines = section.lines.filter((line) => {
      const labels = citationLabelsIn(line);
      if (labels.length === 0) return true;
      const keep = labels.some((label) => referenced.has(label.toLowerCase()));
      if (!keep) dropped.push(...labels);
      return keep;
    });
    return { ...section, lines };
  });
  const text = next.flatMap((section) => section.heading ? [section.heading, ...section.lines] : section.lines).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { text, dropped: [...new Set(dropped)] };
}

export function labelBareRulings(text, authorities = []) {
  const labels = new Set((authorities ?? [])
    .filter((authority) => authority?.documentCorpus === "speakers_rulings")
    .map((authority) => authority.citationLabel));
  if (labels.size === 0) return String(text ?? "");
  return String(text ?? "").replace(/(^|[^\][A-Za-z0-9/])(\d+\/\d+)(?![A-Za-z0-9/])/g, (match, prefix, label, offset, whole) => {
    if (!labels.has(label)) return match;
    const before = whole.slice(Math.max(0, offset - 24), offset + prefix.length);
    if (/ruling/i.test(before)) return match;
    // An SR cue is already a ruling label; adding the long form doubled it ("SR Speakers' ruling 48/2").
    if (/(?:^|[^A-Za-z.])(?:SR|S\.R\.|R)\s+$/.test(before)) return match;
    const after = whole.slice(offset + match.length);
    if (/^\s+[A-Za-z]/.test(after)) return match;
    return `${prefix}Speakers' ruling ${label}`;
  });
}

export function describesStandingOrdersAsStatute(text) {
  return /\bstanding orders?\b/i.test(text) && /\b(?:statute|enactment|act of parliament)\b/i.test(text);
}

export function overHedgesSettledDuty(answerText, sources) {
  const bodies = (sources ?? []).map((source) => source.sectionContent ?? "").filter(Boolean);
  if (bodies.length === 0) return false;
  const settled = bodies.every((body) => dutyVersusDiscretion(body) === "duty");
  const bottom = String(answerText ?? "").split("\n").slice(0, 6).join(" ");
  return settled && /\b(?:unclear|uncertain|it is not clear|might or might not)\b/i.test(bottom);
}

export function conditionalSubIssueGaps(answerText) {
  const bottom = answerSections(answerText).find((section) => section.heading === "Bottom line:");
  const prose = bottom ? bottom.lines.join(" ") : "";
  if (!/\bif\b/i.test(prose)) return [];
  const whole = String(answerText ?? "");
  const gaps = [];
  if (!/\b(?:decides|determines|decision-maker|presiding)\b/i.test(whole)) gaps.push("who_decides");
  if (!/\b(?:discretion|may|must)\b/i.test(whole)) gaps.push("discretion");
  if (!/\b(?:consequence|result|effect|then|otherwise)\b/i.test(whole)) gaps.push("consequence");
  return gaps;
}

export function actorClassDrift(claim, source) {
  const subject = (text) => {
    const match = String(text ?? "").match(/\b(?:the|a|an)\s+([a-z][a-z-]{3,})\s+(?:may|must|shall|cannot)\b/i);
    return match ? stem(match[1]) : "";
  };
  const claimActor = subject(claim);
  const sourceActor = subject(source);
  if (!claimActor || !sourceActor) return false;
  return claimActor !== sourceActor && !sharesPrefix(claimActor, sourceActor);
}

export function deriveDegraded(outcome) {
  return deriveDegradedReasons(outcome).length > 0;
}

/** Codes only. One code for each condition that makes deriveDegraded true. */
export function deriveDegradedReasons(outcome) {
  const partial = outcome.partial ?? [];
  const reasons = [];
  if (outcome.fallbackReason !== "none") reasons.push(`fallback:${outcome.fallbackReason}`);
  if (outcome.abstained === true) reasons.push("abstained");
  if (partial.includes("evidence_gap")) reasons.push("evidence_gap");
  if (partial.includes("partial")) reasons.push("partial");
  if (outcome.pruned === true) reasons.push("pruned");
  if (outcome.rewritten === true) reasons.push("rewritten");
  return reasons;
}

export function deriveAnswerOutcome(state) {
  const fallbackReason = FALLBACK_REASONS.includes(state.fallbackReason) ? state.fallbackReason : "none";
  const partial = [...new Set(state.partial ?? [])];
  const outcome = {
    route: state.route === "incident_adjudication" ? "incident_adjudication" : "semantic_selector",
    providerRetries: Math.max(0, Number(state.providerRetries) || 0),
    adjudicationRecovery: state.adjudicationRecovery === true,
    evidenceRecovery: state.evidenceRecovery === true,
    repairAttempted: state.repairAttempted === true,
    repairAccepted: state.repairAccepted === true,
    appealAttempted: state.appealAttempted === true,
    appealAccepted: state.appealAccepted === true,
    fallbackReason,
    partial,
    abstained: state.abstained === true,
    allObligationsComplete: state.allObligationsComplete !== false,
    obligationCoverage: Array.isArray(state.obligationCoverage) ? state.obligationCoverage.map(Number) : [],
  };
  return { ...outcome, degraded: deriveDegraded(outcome) };
}

export function freezeFirstDraft(draft) {
  const record = {
    answerText: String(draft?.answerText ?? ""),
    claimVerdicts: (draft?.claimVerdicts ?? []).map((verdict) => ({
      id: String(verdict.id ?? ""),
      supported: verdict.supported === true,
      reason: String(verdict.reason ?? ""),
    })),
    citations: [...new Set(draft?.citations ?? [])].map(String),
  };
  record.claimVerdicts.forEach((verdict) => Object.freeze(verdict));
  Object.freeze(record.claimVerdicts);
  Object.freeze(record.citations);
  return Object.freeze(record);
}

export function reasonFromProviderKind(kind) {
  if (kind === "rate_limited") return "provider_rate_limited";
  if (kind === "unavailable") return "provider_unavailable";
  if (kind === "upstream" || kind === "parse") return "provider_upstream";
  if (kind === "configuration") return "internal";
  return "internal";
}

export function learnSynonymsFromHeadings(headings) {
  const table = new Map();
  for (const heading of headings ?? []) {
    const match = String(heading).match(/^(.{2,60}?)\s+\((.{2,60})\)$/);
    if (!match) continue;
    const left = contentTokens(match[1]);
    const right = contentTokens(match[2]);
    if (left.length !== 1 || right.length !== 1) continue;
    table.set(left[0], right[0]);
    table.set(right[0], left[0]);
  }
  return table;
}

export function conceptsMatchingLabels(concepts, labels) {
  const wanted = new Set((labels ?? []).map((label) => String(label).toLowerCase().trim()).filter(Boolean));
  return (concepts ?? []).filter((concept) => {
    const names = [
      ...(concept.aliases ?? []),
      ...(concept.slots ?? []).flatMap((slot) => slot.headings ?? []),
    ].map((name) => String(name).toLowerCase());
    return names.some((name) => wanted.has(name));
  });
}

export const SEARCH_FOCUS_MAX_CHARS = 120;

const FOCUS_CHARS = /^[\p{L}\p{N} .'/():_&§–—-]{1,120}$/u;

/** Drop a focus that cannot be kept. Never fail the surrounding search. */
export function normaliseSearchFocus(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, SEARCH_FOCUS_MAX_CHARS);
  if (!trimmed || trimmed.includes("..") || /[\u0000-\u001f<>]/.test(trimmed)) return null;
  return FOCUS_CHARS.test(trimmed) ? trimmed : null;
}

export function isBoundedSearchFocus(value) {
  return normaliseSearchFocus(value) === value;
}
