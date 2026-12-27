/**
 * Offline answer-fidelity check. Withhold-only: it never edits, drops or adds served text.
 *
 * A cited claim stays faithful to the condition, exception and duty of the source predicate it aligns to.
 * Duty markers and qualifier markers are read from the catalog. The route calls this only when
 * OPEN_ORDER_ANSWER_FIDELITY is exactly "1".
 */
import catalog from "@/lib/ai/answer-fidelity-catalog.json";
import { lemma, normaliseQuoteStrict } from "@/lib/ai/claim-support-verifier";
import { citedSubitemText } from "@/lib/ai/claim-appeal";
import { ADVERBS, ARTICLES, AUXILIARIES, CLOSED_CLASS, COMPLEMENT_PREPOSITIONS, DEMONSTRATIVES, DETERMINERS, MODALS, NUMERALS, PREPOSITIONS, PRONOUNS, QUANTIFIERS, RELATIVES } from "@/lib/closed-class.js";
import { citationTokenMatchesLabel, citationTokensInBrackets } from "@/lib/procedural-mechanisms.js";
import { isStructuralHeading } from "@/lib/procedural-reasoning";

export const ANSWER_FIDELITY_ENV = "OPEN_ORDER_ANSWER_FIDELITY";

export function answerFidelityEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[ANSWER_FIDELITY_ENV] === "1";
}

export type FidelityAuthority = {
  citationLabel?: string | null;
  sectionContent?: string | null;
  documentCorpus?: string | null;
};

export type FidelityCode = "fidelity_unaligned" | "fidelity_duty" | "fidelity_qualifier";

export type FidelityResult =
  | { ok: true; claims: number }
  | { ok: false; claims: number; failedClaims: number; codes: FidelityCode[] };

type Kind = "condition" | "exception" | "crossref" | "carrier";

type Qualifier = {
  kind: Kind;
  marker: string;
  arm: string;
  leadIn: boolean;
  parts: string[];
  exclusive: boolean;
  broken: boolean;
};

type Predicate = {
  text: string;
  verb: string;
  subject: string;
  qualifiers: Qualifier[];
  leadText: string | null;
  dutyText: string;
  fullText: string;
  sentenceText?: string;
  /** False when the predicate was read out of a content clause, not the main clause. */
  embedded: boolean;
  /** Exceptions on a later coordinated clause of the same sentence. */
  tailExceptions?: Qualifier[];
  tailHost?: Predicate;
  /** A condition that opens the next sentence after an adversative joiner. */
  followingConditions?: Qualifier[];
  followingText?: string;
};

type Span = { start: number; end: number; text: string };

const NUMERAL = new Set<string>(NUMERALS);
const MODAL = new Set<string>(MODALS);
const AUX = new Set<string>(AUXILIARIES);
const PREPOSITION = new Set<string>(PREPOSITIONS);
const ADVERB = new Set<string>(ADVERBS);

function phrases(list: readonly string[]): string[] {
  return [...list].sort((left, right) => right.length - left.length);
}

function escapePhrase(phrase: string): string {
  return phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
}

function phraseRegExp(list: readonly string[]): RegExp | null {
  const body = phrases(list).map(escapePhrase);
  if (body.length === 0) return null;
  return new RegExp(`(?<![a-z0-9])(?:${body.join("|")})(?![a-z0-9])`, "gi");
}

function canonical(word: string): string {
  const value = lemma(word);
  return value.length > 3 && value.endsWith("e") ? value.slice(0, -1) : value;
}

function analyse(raw: string): string {
  return normaliseQuoteStrict(raw)
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/['’]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function tokens(text: string): string[] {
  return text.split(/[^a-z0-9]+/).filter(Boolean);
}

function closed(word: string): boolean {
  return CLOSED_CLASS.has(word) || NUMERAL.has(word) || /^\d+$/.test(word);
}

function contentWords(text: string): string[] {
  return tokens(text).filter((word) => !closed(word)).map(canonical);
}

function contentSet(text: string): Set<string> {
  return new Set(contentWords(text));
}

function numbersOf(text: string): string[] {
  return tokens(text).filter((word) => /^\d+$/.test(word) || NUMERAL.has(word));
}

function wordAt(text: string, index: number, direction: -1 | 1): string {
  if (direction > 0) return text.slice(index).match(/^\s*([a-z0-9]+)/)?.[1] ?? "";
  return text.slice(0, index).match(/([a-z0-9]+)\s*$/)?.[1] ?? "";
}

function findSpans(text: string, list: readonly string[]): Span[] {
  const pattern = phraseRegExp(list);
  if (!pattern) return [];
  const found: Span[] = [];
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    found.push({ start, end: start + match[0].length, text: match[0].replace(/\s+/g, " ") });
  }
  return found;
}

function overlaps(list: readonly Span[], start: number, end: number): boolean {
  return list.some((span) => start < span.end && end > span.start);
}

function masked(text: string, start: number, end: number): boolean {
  return findSpans(text, catalog.notDutySpans).some((span) => start < span.end && end > span.start);
}

function dutyLists(standingOrders: boolean): string[] {
  return standingOrders ? [...catalog.dutyPhrases, ...catalog.standingOrdersDuty] : [...catalog.dutyPhrases];
}

function findDutySpans(text: string, standingOrders: boolean): Span[] {
  const taken: Span[] = [];
  const consider = (span: Span) => {
    if (overlaps(taken, span.start, span.end) || masked(text, span.start, span.end)) return;
    if (!dutyMarkerCounts(text, span)) return;
    taken.push(span);
  };
  for (const phrase of phrases(dutyLists(standingOrders))) {
    for (const span of findSpans(text, [phrase])) consider(span);
  }
  const prefix = catalog.dutySlot.prefix;
  const suffix = catalog.dutySlot.suffix;
  const slot = phraseRegExp([prefix]);
  if (slot) {
    for (const match of text.matchAll(slot)) {
      const start = match.index ?? 0;
      const after = text.slice(start + match[0].length);
      const endRel = after.search(new RegExp(`(?<![a-z0-9])${escapePhrase(suffix)}(?![a-z0-9])`));
      if (endRel <= 0) continue;
      const between = after.slice(0, endRel);
      if (/[,;]/.test(between) || !/[a-z0-9]/.test(between)) continue;
      const suffixMatch = after.slice(endRel).match(new RegExp(`^${escapePhrase(suffix)}`));
      const end = start + match[0].length + endRel + (suffixMatch?.[0].length ?? 0);
      consider({ start, end, text: text.slice(start, end).replace(/\s+/g, " ") });
    }
  }
  return taken.sort((left, right) => left.start - right.start);
}

function commaSegment(text: string, index: number): { start: number; end: number } {
  let start = text.lastIndexOf(",", index) + 1;
  const next = text.indexOf(",", index);
  const end = next < 0 ? text.length : next;
  while (start < text.length && text[start] === " ") start += 1;
  return { start, end };
}

function openerBefore(text: string, index: number): boolean {
  const segment = commaSegment(text, index);
  const head = text.slice(segment.start, index);
  const openers = findSpans(head, catalog.subordinateOpeners);
  if (openers.length === 0) return false;
  const words = tokens(text);
  const offsets = wordOffsets(text, words);
  const relative = relativeIndices(words);
  return openers.some((opener) => {
    const at = segment.start + opener.start;
    const token = offsets.findIndex((offset, i) => offset <= at && at < offset + (words[i] ?? "").length);
    if (token < 0 || !relative.has(token)) return true;
    let end = token;
    while (relative.has(end + 1)) end += 1;
    const endAt = (offsets[end] ?? 0) + (words[end] ?? "").length;
    return index < endAt;
  });
}

function dutyMarkerCounts(text: string, span: Span): boolean {
  if (openerBefore(text, span.start)) return false;
  const before = wordAt(text, span.start, -1);
  const after = wordAt(text, span.end, 1);
  if ((catalog.negation as readonly string[]).includes(before) || (catalog.negation as readonly string[]).includes(after)) return false;
  const segment = commaSegment(text, span.start);
  const first = tokens(text.slice(segment.start, span.start))[0] ?? "";
  if ((catalog.negation as readonly string[]).includes(first)) return false;
  return true;
}

function dutyCount(text: string, standingOrders: boolean): number {
  return findDutySpans(analyse(text), standingOrders).length;
}

function verbLike(word: string): boolean {
  if (word.length > 5 && word.endsWith("ing")) return true;
  if (word.length > 4 && word.endsWith("ed")) return true;
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss");
}

function verbLikeAt(words: readonly string[], index: number): boolean {
  const word = words[index] ?? "";
  if (!verbLike(word) || closed(word)) return false;
  if (word.endsWith("ing") && closed(words[index - 1] ?? "")) return false;
  return true;
}

function firstContent(text: string): string {
  return tokens(text).find((word) => !closed(word)) ?? "";
}

function lastContent(text: string): string {
  const list = tokens(text).filter((word) => !closed(word));
  return list[list.length - 1] ?? "";
}

const DET = new Set<string>([...ARTICLES, ...DETERMINERS, ...DEMONSTRATIVES, ...QUANTIFIERS]);
const PRONOUN = new Set<string>(PRONOUNS);
const COMPLEMENT = new Set<string>(COMPLEMENT_PREPOSITIONS);
const REL_OPEN = new Set<string>([...RELATIVES, catalog.objectRelativeOpener, catalog.contentClause]);

function aspectAdverb(word: string): boolean {
  return ADVERB.has(word) || (catalog.aspectAdverbs as readonly string[]).includes(word);
}

function irregularPast(word: string): boolean {
  return (catalog.irregularPasts as readonly string[]).includes(word);
}

function finiteVerb(words: readonly string[], index: number): boolean {
  const word = words[index] ?? "";
  if (!word || closed(word)) return false;
  return verbLikeAt(words, index) || irregularPast(word);
}

/** A plural noun after a determiner is the host's subject or object, not its predicate. */
function relativeHostNoun(words: readonly string[], index: number): boolean {
  const before = words[index - 1] ?? "";
  return DET.has(before) || PREPOSITION.has(before);
}

const CLAUSE_JOINER = new Set<string>([...(catalog.clauseJoiners as readonly string[]).filter((item) => !item.includes(" ")), catalog.conjunction, catalog.disjunction]);

/** A joiner followed by the subject of a new duty opens another clause. */
function joinerOpensDuty(words: readonly string[], at: number): boolean {
  if (!CLAUSE_JOINER.has(words[at] ?? "")) return false;
  let next = at + 1;
  while (next < words.length && DET.has(words[next] ?? "")) next += 1;
  const subject = words[next] ?? "";
  if (!subject || (closed(subject) && !PRONOUN.has(subject))) return false;
  let duty = next + 1;
  while (duty < words.length && !closed(words[duty] ?? "") && !finiteVerb(words, duty)) duty += 1;
  const marker = words[duty] ?? "";
  return MODAL.has(marker) || AUX.has(marker);
}

/** Indices that belong to a relative clause, including its opener. */
function relativeIndices(words: readonly string[]): Set<number> {
  const inside = new Set<number>();
  let index = 1;
  while (index < words.length) {
    const word = words[index] ?? "";
    const before = words[index - 1] ?? "";
    const host = PREPOSITION.has(before) ? (words[index - 2] ?? "") : before;
    const nominalBefore = !closed(host) || PRONOUN.has(host);
    if (!REL_OPEN.has(word) || !nominalBefore) {
      index += 1;
      continue;
    }
    const contentOpener = word === catalog.contentClause || word === catalog.objectRelativeOpener;
    const afterOpener = words[index + 1] ?? "";
    const pluralHead = before.endsWith("s") && !before.endsWith("ss") && !!afterOpener && !closed(afterOpener);
    if (contentOpener && !pluralHead && (finiteVerb(words, index - 1) || MODAL.has(before) || AUX.has(before))) {
      index += 1;
      continue;
    }
    inside.add(index);
    let at = index + 1;
    const hostPredicated = words.slice(0, index).some((item, before) => MODAL.has(item) || AUX.has(item) || (before > 0 && finiteVerb(words, before) && !relativeHostNoun(words, before)));
    const nounSubject = !!afterOpener && !closed(afterOpener) && (MODAL.has(words[index + 2] ?? "") || AUX.has(words[index + 2] ?? ""));
    const objectRelative = (catalog.objectRelatives as readonly string[]).includes(word)
      || (contentOpener && (DET.has(words[at] ?? "") || PRONOUN.has(words[at] ?? "")))
      || (hostPredicated && nounSubject);
    if (objectRelative) {
      while (at < words.length && DET.has(words[at] ?? "")) {
        inside.add(at);
        at += 1;
      }
      if (at < words.length && (!closed(words[at] ?? "") || PRONOUN.has(words[at] ?? ""))) {
        inside.add(at);
        at += 1;
      }
    }
    while (at < words.length && (MODAL.has(words[at] ?? "") || AUX.has(words[at] ?? "") || aspectAdverb(words[at] ?? ""))) {
      inside.add(at);
      at += 1;
    }
    if (at >= words.length || closed(words[at] ?? "")) {
      index = at;
      continue;
    }
    inside.add(at);
    at += 1;
    let objectTaken = false;
    while (at < words.length) {
      const next = words[at] ?? "";
      if (MODAL.has(next) || AUX.has(next)) break;
      if (next === catalog.conjunction || next === catalog.disjunction) {
        const coord = words[at + 1] ?? "";
        const afterCoord = words[at + 2] ?? "";
        if (MODAL.has(afterCoord) || AUX.has(afterCoord)) break;
        if (coord && !closed(coord) && finiteVerb(words, at + 1) && !objectTaken) {
          inside.add(at);
          inside.add(at + 1);
          at += 2;
          continue;
        }
        break;
      }
      if (joinerOpensDuty(words, at)) break;
      if (PREPOSITION.has(next)) {
        inside.add(at);
        at += 1;
        while (at < words.length && DET.has(words[at] ?? "")) {
          inside.add(at);
          at += 1;
        }
        if (at < words.length && !closed(words[at] ?? "")) {
          inside.add(at);
          at += 1;
          if (at < words.length && (NUMERAL.has(words[at] ?? "") || /^\d+$/.test(words[at] ?? ""))) {
            inside.add(at);
            at += 1;
          }
        }
        objectTaken = true;
        continue;
      }
      if (DET.has(next)) {
        if (objectTaken) break;
        while (at < words.length && DET.has(words[at] ?? "")) {
          inside.add(at);
          at += 1;
        }
        if (at < words.length && !closed(words[at] ?? "")) {
          inside.add(at);
          at += 1;
        }
        objectTaken = true;
        continue;
      }
      if (closed(next)) {
        if (aspectAdverb(next)) {
          inside.add(at);
          at += 1;
          continue;
        }
        break;
      }
      if (objectTaken) break;
      if (finiteVerb(words, at)) break;
      const after = words[at + 1] ?? "";
      if (after && aspectAdverb(after)) break;
      if (!after) break;
      if (DET.has(after) || MODAL.has(after) || AUX.has(after)) break;
      if (!closed(after) && (finiteVerb(words, at + 1) || !closed(words[at + 2] ?? "x"))) {
        inside.add(at);
        at += 1;
        objectTaken = true;
        continue;
      }
      if (!closed(after)) {
        inside.add(at);
        at += 1;
        objectTaken = true;
        continue;
      }
      break;
    }
    index = at;
  }
  return inside;
}

function eventReading(arm: string): { verb: string; subject: string } {
  const words = tokens(analyse(arm));
  let index = 0;
  while (index < words.length && DET.has(words[index] ?? "")) index += 1;
  const subjectWords: string[] = [];
  let subjectHead = "";
  if (index < words.length) {
    subjectHead = words[index] ?? "";
    subjectWords.push(subjectHead);
    index += 1;
  }
  while (index < words.length) {
    const word = words[index] ?? "";
    if (MODAL.has(word) || AUX.has(word)) break;
    if (PREPOSITION.has(word)) {
      const complement = COMPLEMENT.has(word);
      index += 1;
      while (index < words.length && DET.has(words[index] ?? "")) index += 1;
      if (index < words.length && !closed(words[index] ?? "")) {
        if (complement) subjectWords.push(words[index] ?? "");
        index += 1;
      }
      continue;
    }
    if (DET.has(word) || aspectAdverb(word)) {
      index += 1;
      continue;
    }
    if (closed(word)) break;
    const later = words[index + 1] ?? "";
    const pluralNoun = word.endsWith("s") && !word.endsWith("ss");
    const laterBare = !!later && !closed(later) && !finiteVerb(words, index + 1) && !aspectAdverb(later);
    const laterPredicate = !!later && (MODAL.has(later) || AUX.has(later) || finiteVerb(words, index + 1) || laterBare);
    const headPlural = subjectHead.endsWith("s") && !subjectHead.endsWith("ss");
    if (headPlural) break;
    if (!finiteVerb(words, index) && !closed(subjectHead) && laterPredicate && !pluralNoun && later && !closed(later)) {
      subjectWords.push(word);
      subjectHead = word;
      index += 1;
      continue;
    }
    if (pluralNoun && laterBare) {
      subjectWords.push(word);
      subjectHead = word;
      index += 1;
      continue;
    }
    break;
  }
  while (index < words.length && (MODAL.has(words[index] ?? "") || AUX.has(words[index] ?? "") || aspectAdverb(words[index] ?? ""))) index += 1;
  const verb = words[index] ?? "";
  const subject = subjectWords.filter((item) => !closed(item) || PRONOUN.has(item)).map(canonical).join(" ");
  return { verb: verb && !closed(verb) ? canonical(verb) : "", subject };
}

function eventWord(arm: string): string {
  const words = tokens(analyse(arm));
  for (let index = 0; index < words.length; index += 1) {
    if (verbLikeAt(words, index)) return canonical(words[index] ?? "");
  }
  return canonical(lastContent(arm));
}

function contractedModal(word: string): boolean {
  return (catalog.contractedModals as readonly string[]).includes(word) || (catalog.contractedCopulas as readonly string[]).includes(word);
}

/** The whole noun phrase that carries the predicate, including modifiers and a prepositional complement. */
function carrierSubject(text: string, words: readonly string[], relative: Set<number>, end: number): string {
  const offsets = wordOffsets(text, words);
  const broken = (left: number, right: number) => {
    const from = (offsets[left] ?? 0) + (words[left] ?? "").length;
    const to = offsets[right] ?? from;
    return /[,;:()]/.test(text.slice(from, to));
  };
  const modalLike = (word: string) => MODAL.has(word) || AUX.has(word) || contractedModal(word);
  let start = end - 1;
  let probe = start;
  while (probe >= 0 && (relative.has(probe) || AUX.has(words[probe] ?? "") || aspectAdverb(words[probe] ?? ""))) probe -= 1;
  if (probe >= 0 && contractedModal(words[probe] ?? "")) start = probe - 1;
  let head = -1;
  for (let index = start; index >= 0; index -= 1) {
    if (relative.has(index)) continue;
    const word = words[index] ?? "";
    if (modalLike(word)) break;
    if (!closed(word)) { head = index; break; }
    if (index > 0 && broken(index - 1, index)) break;
  }
  if (head < 0) return "";
  const parts = [words[head] ?? ""];
  let at = head - 1;
  while (at >= 0) {
    if (relative.has(at) || broken(at, at + 1)) break;
    const word = words[at] ?? "";
    if (modalLike(word)) break;
    if (DET.has(word)) {
      let back = at;
      while (back >= 0 && DET.has(words[back] ?? "")) back -= 1;
      if (back >= 0 && COMPLEMENT.has(words[back] ?? "") && !relative.has(back)) {
        at = back;
        continue;
      }
      break;
    }
    if (COMPLEMENT.has(word)) {
      let back = at - 1;
      while (back >= 0 && DET.has(words[back] ?? "")) back -= 1;
      const owner = words[back] ?? "";
      if (back < 0 || relative.has(back) || !owner || closed(owner) || modalLike(owner) || broken(back, at)) break;
      parts.unshift(owner);
      at = back - 1;
      continue;
    }
    if (word === catalog.conjunction && at > 0 && !closed(words[at - 1] ?? "") && !relative.has(at - 1) && !broken(at - 1, at)) {
      parts.unshift(words[at - 1] ?? "");
      at -= 2;
      continue;
    }
    if (closed(word)) break;
    if (finiteVerb(words, at) && at > 0 && !DET.has(words[at - 1] ?? "")) break;
    parts.unshift(word);
    at -= 1;
  }
  return parts.map(canonical).join(" ");
}

function hostSubject(text: string, words: readonly string[], relative: Set<number>, offsets: readonly number[], before: number): string {
  let end = words.length;
  for (let index = 0; index < words.length; index += 1) {
    if ((offsets[index] ?? 0) >= before) { end = index; break; }
  }
  return carrierSubject(text, words, relative, end);
}

/** A plural noun inside a compound subject is not the verb when a bare verb follows it. */
function compoundSubjectNoun(words: readonly string[], index: number): boolean {
  const word = words[index] ?? "";
  if (!(word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("es"))) return false;
  const before = words[index - 1] ?? "";
  if (!before || closed(before) || finiteVerb(words, index - 1)) return false;
  const later = words[index + 1] ?? "";
  if (!later || closed(later) || finiteVerb(words, index + 1) || aspectAdverb(later)) return false;
  const after = words[index + 2] ?? "";
  return !after || PREPOSITION.has(after) || DET.has(after) || aspectAdverb(after);
}

function locateVerb(core: string, lead: string | null): { verb: string; subject: string } {
  const coreWords = tokens(core);
  const relative = relativeIndices(coreWords);
  const offsets = wordOffsets(core, coreWords);
  const inRelativeAt = (at: number) => {
    for (const index of relative) {
      const start = offsets[index] ?? -1;
      const end = start + (coreWords[index] ?? "").length;
      if (at >= start && at < end) return true;
    }
    return false;
  };
  const spans = findDutySpans(core, true).filter((span) => !inRelativeAt(span.start));
  if (spans.length > 0) {
    const span = spans[0];
    const verb = firstContent(core.slice(span.end));
    const subject = hostSubject(core, coreWords, relative, offsets, span.start) || (lead ? canonical(lastContent(analyse(lead))) : "");
    return { verb: canonical(verb), subject };
  }
  const words = tokens(core);
  for (let index = 0; index < words.length; index += 1) {
    if (relative.has(index)) continue;
    if (!MODAL.has(words[index]) && !AUX.has(words[index]) && !contractedModal(words[index])) continue;
    const at = core.indexOf(words[index]);
    if (at >= 0 && masked(core, at, at + words[index].length)) continue;
    const verb = firstContent(words.slice(index + 1).join(" "));
    if (!verb) continue;
    const subject = hostSubject(core, words, relative, offsets, at) || (lead ? canonical(lastContent(analyse(lead))) : "");
    return { verb: canonical(verb), subject };
  }
  for (let index = 0; index < words.length; index += 1) {
    if (relative.has(index)) continue;
    const hostBare = relative.has(index - 1) && !closed(words[index] ?? "");
    const afterCompound = index > 0 && compoundSubjectNoun(words, index - 1) && !closed(words[index] ?? "");
    if (!verbLikeAt(words, index) && !hostBare && !afterCompound && !irregularPast(words[index] ?? "")) continue;
    if (!words.slice(0, index).some((word) => !closed(word))) continue;
    if (compoundSubjectNoun(words, index)) continue;
    const subject = carrierSubject(core, words, relative, index);
    return { verb: canonical(words[index]), subject };
  }
  const leadSubject = lead ? canonical(lastContent(analyse(lead))) : "";
  const only = firstContent(core);
  if (only && leadSubject) return { verb: canonical(only), subject: canonical(leadSubject) };
  return { verb: "", subject: "" };
}

function markerKind(marker: string): Kind | null {
  const value = marker.replace(/\s+/g, " ");
  if (value === catalog.crossReferenceMarker) return "crossref";
  if ((catalog.exceptionMarkers as readonly string[]).includes(value)) return "exception";
  if ((catalog.conditionMarkers as readonly string[]).includes(value)) return "condition";
  if ((catalog.clauseConditionMarkers as readonly string[]).includes(value)) return "condition";
  if ((catalog.carriers as readonly string[]).includes(value)) return "carrier";
  if (value === catalog.ingCarrier.word) return "carrier";
  return null;
}

function allMarkers(): string[] {
  return phrases([
    ...catalog.exceptionMarkers,
    ...catalog.conditionMarkers,
    ...catalog.clauseConditionMarkers,
    ...catalog.carriers,
    catalog.crossReferenceMarker,
    catalog.ingCarrier.word,
  ]);
}

function exclusive(marker: string): boolean {
  return (catalog.exclusiveMarkers as readonly string[]).includes(marker.replace(/\s+/g, " "));
}

function finiteClause(part: string): boolean {
  const words = tokens(part);
  if (findDutySpans(part, true).length > 0 || words.some((word, index) => verbLikeAt(words, index))) return true;
  for (let index = 0; index < words.length; index += 1) {
    if (!AUX.has(words[index]) && !MODAL.has(words[index])) continue;
    let nextAt = index + 1;
    if ((catalog.negation as readonly string[]).includes(words[nextAt] ?? "")) nextAt += 1;
    const next = words[nextAt] ?? "";
    if (next && !closed(next)) return true;
  }
  return false;
}

function joinerPattern(): RegExp {
  return new RegExp(`\\s+(?:${escapePhrase(catalog.disjunction)}|${escapePhrase(catalog.conjunction)})\\s+`, "i");
}

function splitParts(arm: string): string[] {
  const pieces = arm.split(joinerPattern()).map((part) => part.trim()).filter((part) => contentWords(part).length > 0);
  return pieces.length >= 2 ? pieces : [arm];
}

function parenthetical(text: string): boolean {
  const words = tokens(text);
  return words.length > 0 && findDutySpans(text, true).length === 0 && !words.some((word, index) => verbLikeAt(words, index));
}

function cutIndex(arm: string): number {
  for (let index = 1; index < arm.length; index += 1) {
    if (/[a-z0-9]/.test(arm[index - 1] ?? "")) continue;
    if (!takeMatch(arm, index)) continue;
    const joiner = new RegExp(`(?:^|\\s)(?:${escapePhrase(catalog.disjunction)}|${escapePhrase(catalog.conjunction)})\\s+$`, "i");
    if (joiner.test(arm.slice(0, index))) continue;
    return index;
  }
  return arm.length;
}

function cutBeforeMainClause(arm: string): string {
  const duty = findDutySpans(arm, true)[0];
  if (!duty) return arm;
  const head = arm.slice(0, duty.start).trimEnd();
  const words = head.split(/\s+/).filter(Boolean);
  let end = words.length;
  if (end > 0 && !closed(words[end - 1].replace(/[^a-z0-9]/g, ""))) {
    end -= 1;
    while (end > 0 && closed(words[end - 1].replace(/[^a-z0-9]/g, ""))) end -= 1;
  }
  const kept = words.slice(0, end).join(" ").trim();
  return kept.length > 0 ? kept : head.trim();
}

function takeMatch(text: string, start: number): { marker: string; end: number } | null {
  const slice = text.slice(start);
  for (const marker of allMarkers()) {
    const pattern = new RegExp(`^(?:${escapePhrase(marker)})(?![a-z0-9])`, "i");
    const match = slice.match(pattern);
    if (!match) continue;
    if (marker === catalog.ingCarrier.word) {
      const rest = slice.slice(match[0].length);
      const words = tokens(rest);
      const head = words.find((word) => !closed(word)) ?? "";
      if (!head.endsWith(catalog.ingCarrier.suffix)) continue;
      return { marker, end: start + match[0].length };
    }
    return { marker, end: start + match[0].length };
  }
  return null;
}

function alternativeContinues(text: string): boolean {
  const pattern = new RegExp(`^\\s*(?:${escapePhrase(catalog.disjunction)}|${escapePhrase(catalog.conjunction)})\\s+`, "i");
  const match = text.match(pattern);
  if (!match) return false;
  return takeMatch(text.slice(match[0].length), 0) !== null;
}

function armLimit(text: string, cursor: number): number {
  let from = cursor;
  while (from < text.length) {
    const relative = text.slice(from).search(/[,;.]/);
    if (relative < 0) return text.length;
    const at = from + relative;
    if (text[at] === "," && alternativeContinues(text.slice(at + 1))) {
      from = at + 1;
      continue;
    }
    if (text[at] === "." && /[a-z]$/.test(text.slice(from, at)) && /^[a-z]/.test(text.slice(at + 1))) {
      from = at + 1;
      continue;
    }
    return at;
  }
  return text.length;
}

function cutBeforeMainVerb(arm: string): string {
  const words = tokens(arm);
  let searchFrom = 0;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? "";
    const at = arm.indexOf(word, searchFrom);
    if (at < 0) continue;
    const previous = words[index - 1] ?? "";
    if (index >= 4 && (AUX.has(word) || MODAL.has(word)) && !closed(previous)) return arm.slice(0, at).trim();
    searchFrom = at + word.length;
  }
  return arm;
}

function armOf(text: string, end: number, kind: Kind): { arm: string; broken: boolean; armEnd: number } {
  let cursor = end;
  let broken = false;
  const comma = text.slice(cursor).match(/^\s*,\s*/);
  if (comma) {
    const after = cursor + comma[0].length;
    if (/^;/.test(text.slice(after).trim())) return { arm: "", broken: true, armEnd: after };
    const close = text.slice(after).indexOf(",");
    const inner = close >= 0 ? text.slice(after, after + close) : "";
    if (close >= 0 && (parenthetical(inner) || findSpans(inner, catalog.opinionFrames).length > 0)) {
      const next = after + close + 1;
      const rest = text.slice(next).replace(/^[\s\u2014\u2013-]+/, "").trim();
      if (!rest) return { arm: inner.trim(), broken: false, armEnd: next };
      cursor = next;
      while (text[cursor] === " ") cursor += 1;
    } else {
      broken = true;
      cursor = after;
    }
  }
  const limit = armLimit(text, cursor);
  const raw = text.slice(cursor, limit);
  const cutAt = cutIndex(raw);
  let slice = raw.slice(0, cutAt);
  let stopAt = cutAt;
  const shorten = (next: string) => {
    const head = next.trim();
    if (head.length >= slice.trim().length) return;
    const at = slice.indexOf(head);
    stopAt = at >= 0 ? at + head.length : head.length;
    slice = slice.slice(0, stopAt);
  };
  shorten(trimArmBeforeDuty(slice));
  if (kind === "carrier") shorten(cutBeforeMainClause(slice));
  const clauseBounded = text[limit] === ",";
  if (kind === "exception" || kind === "condition") shorten(cutBeforeMainVerb(slice));
  return { arm: slice.trim().replace(/[^a-z0-9]+$/g, "").trim(), broken, armEnd: clauseBounded ? limit : cursor + stopAt };
}

function trimArmBeforeDuty(arm: string): string {
  const parts = arm.split(joinerPattern());
  if (parts.length < 2) return arm.trim();
  const separators = arm.match(new RegExp(joinerPattern().source, "gi")) ?? [];
  let kept = parts[0] ?? "";
  for (let index = 1; index < parts.length; index += 1) {
    if (findDutySpans(parts[index] ?? "", true).length > 0) break;
    kept += `${separators[index - 1] ?? " "}${parts[index] ?? ""}`;
  }
  return kept.trim();
}

function qualifierFrom(text: string, start: number, leadIn: boolean): { qualifier: Qualifier; end: number; armEnd: number } | null {
  const taken = takeMatch(text, start);
  if (!taken) return null;
  const kind = markerKind(taken.marker);
  if (!kind) return null;
  const arm = armOf(text, taken.end, kind);
  const marker = taken.marker.replace(/\s+/g, " ");
  return {
    end: taken.end,
    armEnd: arm.armEnd,
    qualifier: {
      kind,
      marker,
      arm: arm.arm,
      leadIn,
      parts: splitParts(arm.arm),
      exclusive: exclusive(marker),
      broken: arm.broken,
    },
  };
}

function frontedQualifier(chunk: string): { qualifier: Qualifier; core: string } | null {
  const built = qualifierFrom(chunk, 0, true);
  if (!built) return null;
  const comma = chunk.indexOf(",");
  if (built.qualifier.broken) {
    const core = comma >= 0 ? chunk.slice(comma + 1).trim() : chunk.slice(built.end).trim();
    return core ? { qualifier: built.qualifier, core } : null;
  }
  if (comma < 0 && built.qualifier.parts.length < 2) return null;
  const core = chunk.slice(built.armEnd).replace(/^[\s,;]+/, "");
  if (!core || core === chunk) return null;
  return { qualifier: built.qualifier, core };
}

function trailingQualifiers(core: string, verbAt: number): Qualifier[] {
  const found: Qualifier[] = [];
  const occupied: Span[] = [];
  for (let index = 0; index < core.length; index += 1) {
    if (index > 0 && /[a-z0-9]/.test(core[index - 1] ?? "")) continue;
    const built = qualifierFrom(core, index, false);
    if (!built) continue;
    if (overlaps(occupied, index, built.end)) continue;
    const marker = built.qualifier.marker;
    const clauseMarker = (catalog.clauseConditionMarkers as readonly string[]).includes(marker);
    if (clauseMarker && index < verbAt) continue;
    if (built.qualifier.kind === "carrier" && index < verbAt && marker !== catalog.crossReferenceMarker) continue;
    found.push(built.qualifier);
    occupied.push({ start: index, end: built.end + built.qualifier.arm.length, text: marker });
    index = built.end - 1;
  }
  return found;
}

function verbOffset(core: string, verb: string): number {
  if (!verb) return 0;
  const words = tokens(core);
  for (let index = 0; index < words.length; index += 1) {
    if (canonical(words[index]) !== verb && lemma(words[index]) !== verb) continue;
    return core.indexOf(words[index]);
  }
  return 0;
}

function blankQualifiers(core: string, qualifiers: readonly Qualifier[]): string {
  let value = core;
  for (const qualifier of qualifiers) {
    const span = `${qualifier.marker} ${qualifier.arm}`.trim();
    value = value.replace(span, " ");
  }
  return value.replace(/\s+/g, " ").trim();
}

function buildPredicate(chunk: string, lead: string | null): Predicate | null {
  const front = frontedQualifier(chunk);
  const core = front ? front.core : chunk;
  if (!core) return null;
  const located = locateVerb(core, lead);
  const trailing = trailingQualifiers(core, located.verb ? verbOffset(core, located.verb) : 0);
  const qualifiers = [...(front ? [front.qualifier] : []), ...trailing];
  const dutyText = blankQualifiers(core, trailing);
  if (!located.verb && dutyCount(dutyText, true) === 0 && qualifiers.length === 0) return null;
  return {
    text: chunk,
    verb: located.verb,
    subject: located.subject,
    qualifiers,
    leadText: lead,
    dutyText,
    fullText: `${lead ?? ""} ${chunk}`.trim(),
    embedded: false,
  };
}

function peelJoinedLead(text: string): { qualifier: Qualifier | null; rest: string } {
  if (!/^[a-z]/.test(text)) return { qualifier: null, rest: text };
  const built = qualifierFrom(text, 0, true);
  if (!built || built.qualifier.parts.length < 2 || built.qualifier.broken) return { qualifier: null, rest: text };
  const rest = text.slice(built.armEnd).replace(/^[\s,;]+/, "");
  return { qualifier: { ...built.qualifier, leadIn: true }, rest };
}

function peelTrailingJoined(text: string): { qualifier: Qualifier | null; rest: string } {
  let found: { qualifier: Qualifier; start: number; armEnd: number } | null = null;
  for (let index = 1; index < text.length; index += 1) {
    if (/[a-z0-9]/.test(text[index - 1] ?? "")) continue;
    const built = qualifierFrom(text, index, false);
    if (!built || built.qualifier.parts.length < 2 || built.qualifier.broken) continue;
    found = { qualifier: built.qualifier, start: index, armEnd: built.armEnd };
  }
  if (!found) return { qualifier: null, rest: text };
  const rest = `${text.slice(0, found.start)} ${text.slice(found.armEnd)}`.replace(/\s+/g, " ").trim();
  return { qualifier: { ...found.qualifier, leadIn: false }, rest };
}

const RELATIVE = new Set<string>([...RELATIVES, ...DETERMINERS.filter((word) => word.startsWith("wh")), catalog.contentClause]);

/** A part that ends on its relative clause cannot borrow the duty of a later joined clause. */
function relativeEndsPart(before: string, after: string): boolean {
  const words = tokens(analyse(before));
  if (words.length === 0) return false;
  const relative = relativeIndices(words);
  if (!relative.has(words.length - 1)) return false;
  const joined = tokens(analyse(after));
  const dutyAt = joined.findIndex((word) => MODAL.has(word) || AUX.has(word));
  if (dutyAt <= 0) return false;
  return joined.slice(0, dutyAt).some((word) => !closed(word));
}

function ownPredicate(part: string): boolean {
  const words = tokens(part);
  const relative = relativeIndices(words);
  if (relative.size > 0) {
    const host = words.map((word, index) => relative.has(index) ? "" : word);
    for (let index = 0; index < host.length; index += 1) {
      const word = host[index] ?? "";
      if (!word) continue;
      if (MODAL.has(word) || AUX.has(word)) return true;
      const afterRelative = relative.has(index - 1) && !closed(word) && (finiteVerb(words, index) || !PREPOSITION.has(word));
      if (!afterRelative && !finiteVerb(words, index)) continue;
      if (closed(word)) continue;
      if (!words.slice(0, index).some((item, at) => !relative.has(at) && !closed(item))) continue;
      if (!words[index + 1] && !afterRelative) continue;
      return true;
    }
  }
  if (findDutySpans(part, true).length > 0) return true;
  let inPrep = false;
  let complement = false;
  let inRelative = false;
  let relativeVerb = false;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? "";
    if (RELATIVE.has(word)) {
      inRelative = true;
      relativeVerb = false;
      continue;
    }
    if (PREPOSITION.has(word)) {
      inPrep = true;
      complement = false;
      continue;
    }
    if (inPrep) {
      if (closed(word)) continue;
      if (!complement) {
        complement = true;
        continue;
      }
      inPrep = false;
    }
    if (inRelative) {
      const previous = words[index - 1] ?? "";
      if (!relativeVerb) {
        if (MODAL.has(word) || AUX.has(word) || verbLikeAt(words, index)) relativeVerb = true;
        continue;
      }
      if ((AUX.has(previous) || MODAL.has(previous)) && (verbLikeAt(words, index) || AUX.has(word) || MODAL.has(word))) continue;
      if (!verbLikeAt(words, index) && !MODAL.has(word) && !AUX.has(word)) continue;
      inRelative = false;
    }
    if (MODAL.has(word) || AUX.has(word)) {
      if (!inPrep) return true;
      continue;
    }
    if (!verbLikeAt(words, index)) continue;
    if (!words.slice(0, index).some((item) => !closed(item))) continue;
    const next = words[index + 1] ?? "";
    if (!next) continue;
    if (word.endsWith("s") && !word.endsWith("ss") && !closed(next) && index + 2 >= words.length) continue;
    return true;
  }
  return false;
}

function nounPhraseAlternative(after: string): boolean {
  const words = tokens(after);
  const dutyAt = words.findIndex((word) => MODAL.has(word) || AUX.has(word));
  if (dutyAt <= 0) return false;
  const between = words.slice(0, dutyAt);
  return between.some((word) => PREPOSITION.has(word));
}

function splitJoiners(text: string): string[] {
  const ranked = [
    ...phrases(catalog.clauseJoiners).map((joiner) => ({ joiner, clause: true })),
    ...phrases(catalog.predicateJoiners).map((joiner) => ({ joiner, clause: false })),
  ].sort((left, right) => right.joiner.length - left.joiner.length);
  for (let index = 1; index < text.length; index += 1) {
    if (/[a-z0-9]/.test(text[index - 1] ?? "")) continue;
    for (const { joiner, clause } of ranked) {
      const pattern = new RegExp(`^${escapePhrase(joiner)}(?![a-z0-9])`, "i");
      if (!pattern.test(text.slice(index))) continue;
      const before = text.slice(0, index).trim();
      const after = text.slice(index + joiner.length).trim();
      if (!before || !after || !finiteClause(after)) continue;
      if (clause) {
        if (!finiteClause(before) || dutyCount(after, true) === 0) continue;
        const beforeVerb = tokens(before).some((word, index, words) => !word.endsWith("ing") && (verbLikeAt(words, index) || AUX.has(word) || MODAL.has(word)));
        if (!beforeVerb) continue;
        const head = tokens(after)[0] ?? "";
        const narrow = joiner === catalog.disjunction || joiner === catalog.clauseJoiners[3];
        if (narrow && !ownPredicate(before) && !relativeEndsPart(before, after)) continue;
        if (narrow && nounPhraseAlternative(after)) continue;
        if (!narrow && head && !closed(head) && !AUX.has(head) && !MODAL.has(head) && !relativeEndsPart(before, after)) continue;
        const subject = firstContent(before);
        const nextSubject = firstContent(after);
        if (!narrow && subject && nextSubject && subject === nextSubject) continue;
      } else if (!finiteClause(before)) continue;
      return [before, ...splitJoiners(after)];
    }
  }
  return [text];
}

function expandContent(text: string): string[] {
  const pattern = phraseRegExp([catalog.contentClause]);
  const parts = [text];
  if (!pattern) return parts;
  for (const match of text.matchAll(pattern)) {
    const inner = text.slice((match.index ?? 0) + match[0].length).replace(/^[, ]+/, "").trim();
    if (inner) parts.push(inner);
  }
  return parts;
}

function predicatesInText(text: string, lead: string | null): Predicate[] {
  const analysed = analyse(text);
  if (!analysed) return [];
  const peeled = peelJoinedLead(analysed);
  const base = peeled.rest.trim() || (peeled.qualifier ? "" : analysed);
  const out: Predicate[] = [];
  let detached: Qualifier | null = null;
  for (const sentence of base.split(/[;]/)) {
    const piece = sentence.trim();
    if (!piece) continue;
    const outStart = out.length;
    const opened = qualifierFrom(piece, 0, true);
    const markerOnly = Boolean(opened?.qualifier.broken) && contentWords(piece).length === 0;
    const trailing = peelTrailingJoined(piece);
    const hosts: Predicate[] = [];
    for (const chunk of splitJoiners(trailing.rest || piece)) {
      const clauses = expandContent(chunk);
      for (const clause of clauses) {
        const predicate = buildPredicate(clause, lead);
        if (!predicate || !predicate.verb) continue;
        predicate.embedded = clause !== chunk;
        if (peeled.qualifier && !predicate.embedded && !predicate.qualifiers.some((qualifier) => qualifier.marker === peeled.qualifier?.marker && qualifier.arm === peeled.qualifier?.arm)) {
          predicate.qualifiers = [{ ...peeled.qualifier }, ...predicate.qualifiers];
        }
        if (detached && !predicate.embedded) predicate.qualifiers = [...predicate.qualifiers, detached];
        out.push(predicate);
        if (!predicate.embedded) hosts.push(predicate);
      }
    }
    const first = hosts[0];
    if (first && hosts.length > 1) {
      const verbAt = first.verb ? first.text.toLowerCase().indexOf(first.verb) : -1;
      const shared = first.qualifiers.filter((qualifier) => {
        if (!inScope(qualifier)) return false;
        const at = first.text.toLowerCase().indexOf(qualifier.marker);
        return at >= 0 && (verbAt < 0 || at < verbAt);
      });
      for (const predicate of hosts.slice(1)) {
        if (predicate.qualifiers.some((qualifier) => inScope(qualifier))) continue;
        predicate.qualifiers = [...shared.map((qualifier) => ({ ...qualifier })), ...predicate.qualifiers];
      }
    }
    const bare = hosts.length === 0 ? (peeled.qualifier && inScope(peeled.qualifier) ? peeled.qualifier : opened?.qualifier && inScope(opened.qualifier) ? opened.qualifier : null) : null;
    if (bare) {
      out.push({
        text: piece,
        verb: "",
        subject: "",
        qualifiers: [bare],
        leadText: lead,
        dutyText: "",
        fullText: piece,
        embedded: false,
      });
    }
    const host = hosts[hosts.length - 1];
    const peeledTail = trailing.qualifier;
    const leftover = peeledTail && host ? host.qualifiers.findIndex((qualifier) => qualifier.kind === "exception" && !qualifier.arm.trim() && (catalog.exceptionMarkers as readonly string[]).includes(qualifier.marker + " " + peeledTail.marker)) : -1;
    if (peeledTail && host && leftover >= 0) {
      const marker = (host.qualifiers[leftover]?.marker ?? "") + " " + peeledTail.marker;
      host.qualifiers = host.qualifiers.map((qualifier, index) => (index === leftover ? { ...peeledTail, kind: "exception" as Kind, marker, exclusive: exclusive(marker) } : qualifier));
    } else if (peeledTail && host && !host.qualifiers.some((qualifier) => inScope(qualifier))) {
      host.qualifiers = [...host.qualifiers, peeledTail];
    }
    if (host && hosts.length > 1) {
      const tailExceptions = host.qualifiers.filter((qualifier) => qualifier.kind === "exception" && inScope(qualifier) && !qualifier.leadIn);
      if (tailExceptions.length > 0) {
        for (const earlier of hosts.slice(0, -1)) {
          if (earlier.qualifiers.some((qualifier) => qualifier.kind === "exception" && inScope(qualifier))) continue;
          earlier.tailExceptions = tailExceptions.map((qualifier) => ({ ...qualifier }));
          earlier.tailHost = host;
        }
      }
    }
    detached = markerOnly && opened ? { ...opened.qualifier, arm: "", parts: [], broken: true } : null;
    for (let at = outStart; at < out.length; at += 1) out[at].sentenceText = `${lead ?? ""} ${base}`.trim();
  }
  return out;
}

function qualifiersOf(text: string, keepOpinionLead = false): Qualifier[] {
  const body = text.replace(/^\([0-9a-z]+\)\s*/i, "");
  const analysed = analyse(body);
  const peeled = peelJoinedLead(analysed);
  const front = qualifierFrom(analysed, 0, true);
  const found = predicatesInText(body, null).flatMap((predicate) => predicate.qualifiers);
  const extra = [peeled.qualifier, front?.qualifier].filter((qualifier): qualifier is Qualifier => Boolean(qualifier));
  const keep = (qualifier: Qualifier) => inScope(qualifier) || (keepOpinionLead && !qualifier.broken && (qualifier.kind === "condition" || qualifier.kind === "exception") && findSpans(`${qualifier.marker} ${qualifier.arm}`, catalog.opinionFrames).length > 0);
  const all = [...extra, ...found].filter(keep);
  const seen = new Set<string>();
  return all.filter((qualifier) => {
    const key = `${qualifier.marker}:${qualifier.arm}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function inherit(predicates: Predicate[], extra: readonly Qualifier[]): Predicate[] {
  if (extra.length === 0) return predicates;
  return predicates.map((predicate) => {
    if (predicate.qualifiers.some((qualifier) => inScope(qualifier))) return predicate;
    return { ...predicate, qualifiers: [...extra.map((qualifier) => ({ ...qualifier, leadIn: true })), ...predicate.qualifiers] };
  });
}

function contentAfterVerb(predicate: Predicate): boolean {
  const text = analyse(predicate.dutyText || predicate.text);
  const words = tokens(text);
  const index = words.findIndex((word) => canonical(word) === predicate.verb || lemma(word) === predicate.verb);
  if (index < 0) return false;
  return words.slice(index + 1).some((word) => !closed(word) && word.length > 5);
}

function governingLead(predicates: readonly Predicate[]): Qualifier[] {
  const qualifiers = predicates.filter((predicate) => predicate.verb).flatMap((predicate) => predicate.qualifiers.filter((qualifier) => inScope(qualifier) && !predicate.embedded));
  const acted = predicates.some((predicate) => !predicate.embedded && dutyCount(predicate.dutyText, true) > 0);
  if (qualifiers.length === 0) return [];
  if (acted) return qualifiers;
  return qualifiers;
}

function readDocument(text: string): Predicate[] {
  const lines = String(text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const predicates: Predicate[] = [];
  const leadStack: { line: string; depth: number }[] = [];
  let carriedLead: Qualifier[] = [];
  let carriedFromDuty = false;
  const activeLead = () => leadStack[leadStack.length - 1]?.line ?? null;
  for (const line of lines) {
    const item = line.match(/^\([0-9a-z]+\)\s*(.*)$/i);
    const endsLead = /[,:;\u2014\u2013-]\s*$/.test(line);
    const leadLine = endsLead && !item;
    const depth = itemDepth(lineLabel(line));
    if (leadLine || (item && endsLead)) {
      while (leadStack.length > 0 && (leadStack[leadStack.length - 1]?.depth ?? -2) >= depth) leadStack.pop();
      const parent = leadStack[leadStack.length - 1]?.line ?? null;
      leadStack.push({ line, depth: item ? depth : -1 });
      carriedLead = qualifiersOf(line, true);
      let next = predicatesInText(item ? item[1] : line, null);
      if (item && parent) next = inherit(next, qualifiersOf(parent, true));
      predicates.push(...next);
      continue;
    }
    while (leadStack.length > 0 && leadStack[leadStack.length - 1].depth >= (item ? depth : 0)) leadStack.pop();
    const listLead = activeLead();
    const body = item ? item[1] : line;
    const sentences = body.split(/(?<=[.?!])\s+/).map((sentence) => sentence.trim()).filter(Boolean);
    let sentenceStart = -1;
    for (const sentence of sentences) {
      let next = predicatesInText(sentence, item ? listLead : null);
      const practiceOnly = isPracticeOnly(sentence, next);
      const operative = next.some((predicate) => !predicate.embedded && (predicateDuty(predicate, true) > 0 || contentAfterVerb(predicate)));
      const listQualifiers = item && listLead ? qualifiersOf(listLead, true) : [];
      const ownQualifier = next.some((predicate) => predicate.qualifiers.some((qualifier) => inScope(qualifier)));
      const distant = practiceOnly || ownQualifier ? [] : operative || carriedFromDuty ? carriedLead : carriedLead.filter((qualifier) => qualifier.leadIn);
      const incoming = [...distant, ...listQualifiers];
      next = inherit(next, incoming);
      if (next.length === 0) {
        const bare = qualifiersOf(sentence);
        if (bare.length > 0) {
          carriedLead = bare;
          carriedFromDuty = false;
        }
        continue;
      }
      if (!(item || practiceOnly)) {
        carriedLead = governingLead(next);
        carriedFromDuty = next.some((predicate) => !predicate.embedded && dutyCount(predicate.dutyText, true) > 0);
      }
      const previous = predicates.slice(sentenceStart);
      predicates.push(...next);
      if (previous.length > 0 && sentenceStart >= 0) attachFollowing(previous, next, sentence);
      sentenceStart = predicates.length - next.length;
    }
    if (!item && !leadLine) leadStack.splice(0, leadStack.length);
  }
  return predicates;
}

/** A next sentence that opens with an adversative joiner and a condition limits the sentence before it. */
function attachFollowing(previous: Predicate[], next: readonly Predicate[], sentence: string): void {
  const analysed = analyse(sentence);
  const opener = (catalog.adversativeJoiners as readonly string[]).find((joiner) => analysed.startsWith(joiner + " "));
  if (!opener) return;
  const rest = analysed.slice(opener.length).trim();
  const opened = qualifierFrom(rest, 0, true);
  if (!opened || !inScope(opened.qualifier)) return;
  const conditions = next.flatMap((predicate) => predicate.qualifiers.filter((qualifier) => inScope(qualifier) && qualifier.marker === opened.qualifier.marker));
  const chosen = conditions[0] ?? opened.qualifier;
  for (const predicate of previous) {
    if (predicate.embedded) continue;
    predicate.followingConditions = [{ ...chosen, leadIn: false }];
    predicate.followingText = analysed;
  }
}

function standingOrders(corpus: string): boolean {
  return (catalog.standingOrdersCorpora as readonly string[]).includes(corpus);
}

function predicateDuty(predicate: Predicate, standing: boolean): number {
  const text = analyse(predicate.dutyText);
  const verbAt = predicate.verb ? verbOffset(text, predicate.verb) : -1;
  const own = findDutySpans(text, standing).filter((span) => {
    if (verbAt > 0 && span.start > verbAt) return false;
    const verb = firstContent(text.slice(span.end));
    return !predicate.verb || !verb || canonical(verb) === predicate.verb;
  }).length;
  if (own > 0 || !predicate.leadText || /:\s*$/.test(predicate.leadText.trim())) return own;
  return dutyCount(predicate.leadText, standing);
}

function isPracticeOnly(text: string, predicates: readonly Predicate[]): boolean {
  if (findSpans(analyse(text), catalog.practiceFrames).length === 0) return false;
  return !predicates.some((predicate) => !predicate.embedded && predicateDuty(predicate, true) > 0);
}

function frameOnly(text: string): boolean {
  const frames = findSpans(text, [...catalog.opinionFrames, ...catalog.discretionFrames]);
  if (frames.length === 0) return false;
  let rest = text;
  for (const span of [...frames].sort((left, right) => right.start - left.start)) {
    rest = `${rest.slice(0, span.start)} ${rest.slice(span.end)}`;
  }
  const words = tokens(rest);
  return !words.some((word, index) => {
    if (!verbLikeAt(words, index)) return false;
    const previous = words[index - 1] ?? "";
    return !(word.endsWith("s") && !word.endsWith("ss") && closed(previous));
  });
}

function inScope(qualifier: Qualifier): boolean {
  if (qualifier.broken) return false;
  if (qualifier.kind !== "condition" && qualifier.kind !== "exception" && qualifier.kind !== "crossref") return false;
  if (frameOnly(qualifier.arm)) return qualifier.leadIn;
  return true;
}

function hasScope(predicates: readonly Predicate[], standing: boolean): { duty: boolean; qualifier: boolean } {
  const main = predicates.filter((predicate) => !predicate.embedded);
  return {
    duty: main.some((predicate) => predicateDuty(predicate, standing) > 0),
    qualifier: main.some((predicate) => predicate.qualifiers.some((qualifier) => inScope(qualifier))),
  };
}

function withoutLaterFinite(text: string): string {
  const pattern = new RegExp(`\\s+(?:${escapePhrase(catalog.disjunction)}|${escapePhrase(catalog.conjunction)})\\s+`, "i");
  const pieces = text.split(pattern);
  if (pieces.length < 2 || !pieces.slice(1).some(finiteClause)) return text;
  return pieces[0] ?? text;
}

function numbersHeld(need: string, have: string): boolean {
  const got = new Set(numbersOf(have));
  return numbersOf(need).every((token) => got.has(token));
}

function held(need: string, have: string): boolean {
  const got = contentSet(have);
  return contentWords(need).every((word) => got.has(word));
}

function stripFrames(text: string): string {
  const frames = findSpans(text, [...catalog.opinionFrames, ...catalog.discretionFrames]);
  let rest = text;
  for (const span of [...frames].sort((left, right) => right.start - left.start)) {
    rest = `${rest.slice(0, span.start)} ${rest.slice(span.end)}`;
  }
  return rest.replace(/\s+/g, " ").trim();
}

function firstConditionClause(arm: string, single = false): string {
  const pattern = new RegExp(`\\s+(?:${escapePhrase(catalog.disjunction)}|${escapePhrase(catalog.conjunction)})\\s+`, "gi");
  for (const match of arm.matchAll(pattern)) {
    const after = arm.slice((match.index ?? 0) + match[0].length);
    const taken = takeMatch(after, 0);
    const kind = taken ? markerKind(taken.marker) : null;
    const laterClause = single && finiteClause(after) && !/^[0-9(]/.test(after.trim());
    if (kind !== "condition" && kind !== "exception" && !laterClause) continue;
    const head = arm.slice(0, match.index).trim();
    if (contentWords(head).length === 0) continue;
    return head;
  }
  return arm;
}

function halfHeld(need: string, have: string): boolean {
  const requiredText = stripFrames(need.split(joinerPattern())[0] ?? need);
  const haveText = stripFrames(firstConditionClause(have, splitParts(need).length < 2));
  const required = contentWords(requiredText);
  if (required.length === 0) return numbersHeld(requiredText, haveText);
  const got = contentSet(haveText);
  const kept = required.filter((word) => got.has(word)).length;
  const softened = findSpans(need, catalog.opinionFrames).length > 0;
  const enough = softened ? kept * 5 >= required.length * 2 : kept * 2 >= required.length;
  if (droppedFrame(need, have)) return false;
  return enough && numbersHeld(requiredText, haveText);
}

function droppedFrame(need: string, have: string): boolean {
  const frames = findSpans(need, catalog.opinionFrames);
  if (frames.length === 0) return false;
  if (frames.some((frame) => have.toLowerCase().includes(frame.text.toLowerCase()))) return false;
  let rest = need;
  for (const span of [...frames].sort((left, right) => right.start - left.start)) {
    const before = rest.slice(0, span.start).replace(/\b(?:the|a|an)\s+\S+\s*$/i, " ");
    rest = `${before} ${rest.slice(span.end)}`;
  }
  const required = contentWords(rest);
  if (required.length < 5) return false;
  const got = contentWords(have);
  for (let start = 0; start + 5 <= required.length; start += 1) {
    const window = required.slice(start, start + 5);
    let at = 0;
    for (const word of got) {
      if (word === window[at]) at += 1;
      if (at === window.length) return true;
    }
  }
  return false;
}

function nounPhraseStart(duty: string, openerAt: number): number {
  const before = duty.slice(0, openerAt).trimEnd();
  const words = tokens(before);
  const last = words[words.length - 1] ?? "";
  const lexicalVerb = (word: string) => (word.length > 4 && word.endsWith("ed")) || (word.length > 5 && word.endsWith("ing"));
  if (!last || closed(last) || lexicalVerb(last)) return openerAt;
  let start = words.length;
  for (let index = words.length - 1; index >= 0; index -= 1) {
    const word = words[index] ?? "";
    if (lexicalVerb(word) || AUX.has(word) || MODAL.has(word)) break;
    if (closed(word)) break;
    start = index;
  }
  if (start >= words.length) return openerAt;
  const head = words[start] ?? "";
  const at = before.lastIndexOf(head);
  return at >= 0 ? at : openerAt;
}

function claimSubordinate(claim: Predicate): string {
  const marked = claim.qualifiers.filter((qualifier) => !qualifier.broken && qualifier.kind !== "exception").map((qualifier) => `${qualifier.marker} ${qualifier.arm}`);
  const duty = analyse(claim.dutyText || claim.text);
  const spans: string[] = [...marked];
  const taken = new Set<string>([...catalog.conditionMarkers, ...catalog.clauseConditionMarkers, ...catalog.exceptionMarkers, ...catalog.carriers, catalog.contentClause, catalog.crossReferenceMarker]);
  const openers = phrases((catalog.subordinateOpeners as readonly string[]).filter((marker) => !taken.has(marker)));
  const occupied: { start: number; end: number }[] = [];
  for (let index = 0; index < duty.length; index += 1) {
    if (index > 0 && /[a-z0-9]/.test(duty[index - 1] ?? "")) continue;
    if (occupied.some((span) => index >= span.start && index < span.end)) continue;
    for (const opener of openers) {
      const pattern = new RegExp(`^${escapePhrase(opener)}(?![a-z0-9])`, "i");
      const match = duty.slice(index).match(pattern);
      if (!match) continue;
      const after = duty.slice(index + match[0].length);
      if (!finiteClause(after)) break;
      const comma = after.search(/[,;]/);
      const end = comma >= 0 ? index + match[0].length + comma : duty.length;
      const start = nounPhraseStart(duty, index);
      const span = duty.slice(start, end).trim();
      if (span.length > opener.length) {
        spans.push(span);
        occupied.push({ start, end });
      }
      break;
    }
  }
  spans.push(...participleSpans(duty, claim.verb));
  return spans.join(" ");
}

function wordOffsets(duty: string, words: readonly string[]): number[] {
  const offsets: number[] = [];
  let search = 0;
  for (const word of words) {
    const at = duty.indexOf(word, search);
    offsets.push(at);
    if (at >= 0) search = at + word.length;
  }
  return offsets;
}

function contentAt(words: readonly string[], index: number, direction: -1 | 1): number {
  for (let at = index + direction; at >= 0 && at < words.length; at += direction) {
    if (!closed(words[at] ?? "")) return at;
  }
  return -1;
}

function participleSpans(duty: string, verb: string): string[] {
  const words = tokens(duty);
  const verbWord = words.findIndex((word) => canonical(word) === verb || lemma(word) === verb);
  if (verbWord < 0) return [];
  const offsets = wordOffsets(duty, words);
  const verbOffsetAt = offsets[verbWord] ?? 0;
  const commaAt = duty.indexOf(",", verbOffsetAt);
  let objectEnd = verbWord;
  for (let index = verbWord + 1; index < words.length; index += 1) {
    if (PREPOSITION.has(words[index] ?? "")) break;
    if (commaAt >= 0 && (offsets[index] ?? 0) > commaAt) break;
    objectEnd = index;
  }
  let objectHead = -1;
  for (let index = objectEnd; index > verbWord; index -= 1) {
    if (!closed(words[index] ?? "") || PRONOUN.has(words[index] ?? "")) {
      objectHead = index;
      break;
    }
  }
  const spans: string[] = [];
  const ing = (word: string) => word.length > 5 && word.endsWith("ing");
  const ed = (word: string) => word.length > 4 && word.endsWith("ed");
  for (let index = Math.max(verbWord, objectHead) + 1; index < words.length; index += 1) {
    const word = words[index] ?? "";
    let looked = index + 1;
    while (looked < words.length && (AUX.has(words[looked] ?? "") || aspectAdverb(words[looked] ?? ""))) looked += 1;
    const afterPerfect = words[looked] ?? "";
    const perfectAuxiliaries = catalog.perfectAuxiliaries as readonly string[];
    const perfectAux = perfectAuxiliaries.includes(word);
    const shortEd = afterPerfect.length >= 4 && afterPerfect.endsWith("ed") && !(catalog.edNouns as readonly string[]).includes(afterPerfect);
    const participleAfter = !!afterPerfect && !closed(afterPerfect) && (
      shortEd
      || (catalog.irregularParticiples as readonly string[]).includes(afterPerfect)
      || (word === catalog.progressiveAuxiliary && ing(afterPerfect))
    );
    const perfect = commaAt >= 0 && (offsets[index] ?? -1) > commaAt && perfectAux && participleAfter;
    if ((ing(word) && !closed(word)) || perfect) {
      const following = words[index + 1] ?? "";
      if (following && !closed(following) && !perfect) continue;
      let start = index;
      let foundPrep = false;
      for (let back = index - 1; back > objectHead; back -= 1) {
        if (!PREPOSITION.has(words[back] ?? "")) continue;
        start = back;
        foundPrep = true;
        break;
      }
      if (foundPrep && commaAt >= 0 && (offsets[index] ?? -1) > commaAt) {
        const prevComma = duty.lastIndexOf(",", offsets[index] ?? 0);
        while (start < index && (offsets[start] ?? 0) < prevComma) start += 1;
      }
      if (!foundPrep && commaAt >= 0 && objectHead >= 0) {
        start = objectHead + 1;
        const prevComma = duty.lastIndexOf(",", offsets[index] ?? 0);
        if (prevComma > commaAt) {
          while (start < index && (offsets[start] ?? 0) < prevComma) start += 1;
        }
      }
      const at = offsets[start] ?? -1;
      const nextComma = duty.indexOf(",", offsets[index] ?? 0);
      if (at >= 0) spans.push(nextComma >= 0 && commaAt >= 0 && (offsets[index] ?? -1) > commaAt ? duty.slice(at, nextComma) : duty.slice(at));
      continue;
    }
    if (!ed(word)) continue;
    const nounAt = contentAt(words, index, -1);
    if (nounAt <= objectHead || ing(words[nounAt] ?? "") || ed(words[nounAt] ?? "")) continue;
    if (!words.slice(verbWord + 1, nounAt).some((item) => PREPOSITION.has(item))) continue;
    const at = offsets[nounAt] ?? -1;
    if (at >= 0) spans.push(duty.slice(at));
  }
  return spans;
}

function threeFifths(qualifier: Qualifier, sourceDuty: string, region: string): boolean {
  const armWords = new Set(contentWords(qualifier.arm));
  const main = new Set(contentWords(sourceDuty).filter((word) => !armWords.has(word)));
  const distinctive = contentWords(stripFrames(qualifier.arm)).filter((word) => !main.has(word));
  if (distinctive.length === 0) return false;
  const got = contentSet(stripFrames(region));
  const kept = distinctive.filter((word) => got.has(word)).length;
  return kept * 5 >= distinctive.length * 3 && numbersHeld(qualifier.arm, region);
}

function loosenRefs(text: string): string {
  return analyse(text).replace(/([a-z])(\d)/g, "$1 $2").replace(/\s+/g, " ").trim();
}

function unitPairs(text: string): string[] {
  const pairs: string[] = [];
  const words = tokens(loosenRefs(text));
  for (let index = 0; index < words.length - 1; index += 1) {
    if (!/^[a-z]{1,12}$/.test(words[index]) || !/^\d+(?:\/\d+)?$/.test(words[index + 1])) continue;
    pairs.push(`${words[index]} ${words[index + 1]}`);
  }
  return pairs;
}

function contiguous(region: string, qualifier: Qualifier): boolean {
  const span = `${qualifier.marker} ${qualifier.arm}`.replace(/\s+/g, " ").trim();
  if (!span) return false;
  const pattern = new RegExp(`(?<![a-z0-9])${escapePhrase(span)}(?![a-z0-9])`, "gi");
  for (const match of region.matchAll(pattern)) {
    const before = wordAt(region, match.index ?? 0, -1);
    if (before === catalog.onlyWord && !qualifier.exclusive) continue;
    return true;
  }
  return false;
}

function sameKind(source: Qualifier, claim: Qualifier): boolean {
  if (claim.broken) return false;
  if (source.kind === "condition" && (claim.kind === "condition" || claim.kind === "carrier")) return true;
  return source.kind === claim.kind;
}

function exclusiveAgrees(source: Qualifier, claim: Qualifier): boolean {
  if (source.exclusive) return claim.exclusive;
  return !claim.exclusive;
}

function groupCarried(source: Qualifier, region: string): boolean {
  if (source.parts.length < 2) return false;
  const shown = stripFrames(region);
  const seen = new Set(tokens(shown));
  return source.parts.every((part, index) => {
    const others = new Set(contentWords(source.parts.filter((_, at) => at !== index).join(" ")));
    const distinctive = contentWords(part).filter((word) => !others.has(word));
    const withoutNumeral = tokens(part).filter((word) => !NUMERAL.has(word)).join(" ");
    if (distinctive.length > 0 && distinctive.length <= 2) return distinctive.every((word) => contentSet(shown).has(word));
    if (distinctive.length > 0) return halfHeld(withoutNumeral, shown);
    const negation = tokens(part).filter((word) => (catalog.negation as readonly string[]).includes(word));
    if (negation.length > 0) return negation.every((word) => seen.has(word));
    return halfHeld(withoutNumeral, shown);
  });
}

function prohibition(text: string): boolean {
  return findSpans(analyse(text), catalog.prohibitionPhrases).length > 0;
}

function permissionWithOnly(region: string): boolean {
  const permission = phraseRegExp(catalog.permissionWords);
  const onlyWith = phraseRegExp([catalog.onlyWith]);
  return Boolean(permission?.test(region) && onlyWith?.test(region));
}

function carried(source: Qualifier, claim: Predicate, region: string, sourceText: string, sourceDuty: string): boolean {
  if (!inScope(source)) return true;
  if (frameOnly(source.arm)) return claim.qualifiers.some((qualifier) => sameKind(source, qualifier) && !qualifier.broken);
  if (source.kind === "crossref" && loosenRefs(region).includes(loosenRefs(`${source.marker} ${source.arm}`))) return true;
  const laterClause = claim.qualifiers.some((qualifier) => {
    const first = firstConditionClause(`${qualifier.marker} ${qualifier.arm}`, source.parts.length < 2);
    return first !== `${qualifier.marker} ${qualifier.arm}`.replace(/\s+/g, " ").trim() && !halfHeld(source.arm, first);
  });
  if (contiguous(region, source) && !laterClause) return true;
  if (source.kind === "crossref") {
    const named = unitPairs(source.arm);
    if (named.length === 0) return false;
    const claimNames = unitPairs(region);
    const same = named.every((pair) => claimNames.includes(pair));
    return same && claim.qualifiers.some((qualifier) => qualifier.kind === "exception" && !qualifier.broken);
  }
  if (source.marker === catalog.unlessMarker && prohibition(sourceText) && permissionWithOnly(region) && halfHeld(source.arm, region)) {
    return true;
  }
  const frameInSource = findSpans(source.arm, catalog.opinionFrames).length > 0;
  for (const qualifier of claim.qualifiers) {
    if (!sameKind(source, qualifier) || !exclusiveAgrees(source, qualifier)) continue;
    if (frameInSource && qualifier.kind === "carrier" && findSpans(qualifier.arm, catalog.opinionFrames).length === 0) continue;
    const clause = `${qualifier.marker} ${qualifier.arm}`;
    const brokenLead = claim.qualifiers.some((qualifier) => qualifier.broken && (qualifier.kind === source.kind || (source.kind === "condition" && qualifier.kind === "carrier")));
    if (source.parts.length >= 2 && !brokenLead) {
      const shown = firstConditionClause(clause);
      if (groupCarried(source, shown) && exclusiveHeld(source, shown) && !droppedFrame(source.arm, shown)) return true;
      const whole = firstConditionClause(`${claim.dutyText} ${claim.qualifiers.map((item) => item.arm).join(" ")}`);
      if (groupCarried(source, whole) && exclusiveHeld(source, whole) && !droppedFrame(source.arm, whole)) return true;
      continue;
    }
    if (qualifier.kind === "carrier" && source.kind === "condition" && source.arm.trim()) {
      const full = analyse(claim.sentenceText || claim.fullText || claim.text);
      const clause = `${qualifier.marker} ${qualifier.arm}`.replace(/\s+/g, " ").trim();
      const at = full.indexOf(clause);
      const before = at >= 0 ? full.slice(0, at) : "";
      const after = at >= 0 ? full.slice(at + clause.length) : "";
      const opensSegment = /,\s*$/.test(before);
      const later = after.match(/^\s*[,;]\s*([^,;]+)/);
      if (opensSegment && later) {
        const segment = (later[1] ?? "").trim();
        const marked = claim.qualifiers.some((other) => other !== qualifier && !other.broken && segment.startsWith(other.marker));
        const carrierReading = eventReading(qualifier.arm);
        const sourceReading = eventReading(source.arm);
        const carrierEvent = carrierReading.verb;
        const sourceEvent = sourceReading.verb;
        const sameSubject = !carrierReading.subject || !sourceReading.subject || carrierReading.subject === sourceReading.subject;
        const sameEvent = !!carrierEvent && !!sourceEvent && carrierEvent === sourceEvent && sameSubject;
        if (segment && !marked && !sameEvent) continue;
      }
    }
    if (halfHeld(source.arm, qualifier.arm) && !droppedFrame(source.arm, qualifier.arm)) return true;
  }
  const broken = claim.qualifiers.some((qualifier) => qualifier.broken);
  const marked = claim.qualifiers.some((qualifier) => sameKind(source, qualifier) && !qualifier.broken);
  const subordinate = claimSubordinate(claim);
  if (!broken && !marked && source.kind === "condition" && !source.exclusive && source.parts.length < 2 && threeFifths(source, sourceDuty, subordinate)) {
    return true;
  }
  return false;
}

function exclusiveHeld(source: Qualifier, region: string): boolean {
  const present = findSpans(region, catalog.exclusiveMarkers).length > 0;
  return source.exclusive ? present : !present;
}

function sentenceList(text: string): string[] {
  const out: string[] = [];
  for (const line of String(text ?? "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || isStructuralHeading(trimmed)) continue;
    for (const sentence of trimmed.split(/(?<=[.?!])\s+/)) {
      if (sentence.trim()) out.push(sentence.trim());
    }
  }
  return out;
}

function skipped(sentence: string, skipLines: ReadonlySet<string>): boolean {
  const trimmed = sentence.trim();
  if (skipLines.has(trimmed)) return true;
  const flat = trimmed.replace(/\s+/g, " ");
  for (const line of skipLines) {
    if (line.replace(/\s+/g, " ") === flat) return true;
  }
  return false;
}

function itemDepth(label: string): number {
  if (/^[0-9]+$/.test(label)) return 0;
  if (/^(?:i{1,3}|iv|vi{0,3}|ix|x)$/.test(label)) return 2;
  return 1;
}

function pinLabels(token: string): string[] {
  return [...token.matchAll(/\(([0-9a-z]+)\)/gi)].map((match) => match[1].toLowerCase());
}

function lineLabel(line: string): string {
  return line.trim().match(/^\(([0-9a-z]+)\)/i)?.[1]?.toLowerCase() ?? "";
}

/** Labels written one after another at the start of a line, as in a parent label followed by its child. */
function inlineLabels(line: string): string[] {
  const match = line.trim().match(/^((?:\([0-9a-z]+\)\s*){2,})/i);
  if (!match) return [];
  return [...(match[1] ?? "").matchAll(/\(([0-9a-z]+)\)/gi)].map((item) => (item[1] ?? "").toLowerCase());
}

function locatePin(lines: readonly string[], labels: readonly string[]): number {
  if (labels.length === 0) return -1;
  const last = labels[labels.length - 1];
  for (let index = 0; index < lines.length; index += 1) {
    const inline = inlineLabels(lines[index] ?? "");
    if (inline.length > 1 && inline.join(" ") === labels.slice(labels.length - inline.length).join(" ")) {
      const outer = labels.slice(0, labels.length - inline.length);
      if (outer.length === 0) return index;
      let cursor = index;
      let found = true;
      for (let parent = outer.length - 1; parent >= 0; parent -= 1) {
        let at = -1;
        for (let previous = cursor - 1; previous >= 0; previous -= 1) {
          if (itemLabel(lines[previous] ?? "") === outer[parent]) { at = previous; break; }
        }
        if (at < 0) { found = false; break; }
        cursor = at;
      }
      if (found) return index;
    }
    if (itemLabel(lines[index] ?? "") !== last) continue;
    let cursor = index;
    let found = true;
    for (let parent = labels.length - 2; parent >= 0; parent -= 1) {
      let at = -1;
      for (let previous = cursor - 1; previous >= 0; previous -= 1) {
        if (itemLabel(lines[previous] ?? "") === labels[parent]) {
          at = previous;
          break;
        }
      }
      if (at < 0) {
        found = false;
        break;
      }
      cursor = at;
    }
    if (found) return index;
  }
  return -1;
}

const ITEM_LINE = /^(?:(?:\([0-9a-z]+\)|[0-9]+[.)]|[a-z][.)])\s+|[-*\u2013\u2014]\s+)(.*)$/i;
const BULLET_LINE = /^[-*\u2013\u2014]\s+/;
const PAREN_ITEM = /^\([0-9a-z]+\)\s+/i;
const NUMBERED_ITEM = /^[0-9]+[.)]\s+/;
const LETTERED_ITEM = /^[a-z][.)]\s+/i;
/** Two labelled lines are siblings when they share a label form and a label depth. */
function sameSibling(left: string, right: string): boolean {
  const form = (line: string) => (PAREN_ITEM.test(line) ? 0 : NUMBERED_ITEM.test(line) ? 1 : LETTERED_ITEM.test(line) ? 2 : -1);
  const a = itemLabel(left);
  const b = itemLabel(right);
  if (!a || !b || form(left) < 0 || form(left) !== form(right)) return false;
  return itemDepth(a) === itemDepth(b);
}

function labelledItem(line: string): boolean {
  return PAREN_ITEM.test(line) || NUMBERED_ITEM.test(line) || LETTERED_ITEM.test(line);
}

/** A labelled line ends a bullet list unless that list already began, or the line opens a nested list. */
function endsBulletList(line: string, bulletList: boolean): boolean {
  if (!labelledItem(line)) return false;
  if (/:\s*$/.test(line)) return false;
  return !bulletList;
}

function bulletListEnded(lines: readonly string[]): boolean {
  let bulletList = false;
  let ended = false;
  for (const line of lines) {
    if (labelledItem(line)) {
      if (/:\s*$/.test(line)) ended = false;
      else if (endsBulletList(line, bulletList)) ended = true;
      continue;
    }
    if (BULLET_LINE.test(line) && !ended) bulletList = true;
  }
  return ended;
}

function citedRegion(unit: FidelityAuthority, token: string): string {
  const content = String(unit.sectionContent ?? "");
  const pinned = /\([^)]+\)/.test(token);
  const sub = citedSubitemText(content, token);
  const lines = content.split("\n");
  const labels = pinLabels(token);
  const index = locatePin(lines, labels);
  const pinnedText = index >= 0 ? lines[index]?.trim() ?? "" : "";
  if (!sub && !pinnedText) return pinned ? "" : content;
  const body = pinnedText || sub || "";
  const pinDepth = itemDepth(labels[labels.length - 1] ?? "");
  if (index > 0 && pinnedText) {
    for (let at = index - 1; at >= 0; at -= 1) {
      const line = lines[at]?.trim() ?? "";
      if (!line) continue;
      const label = itemLabel(line);
      const lead = /[,:;\u2014\u2013-]\s*$/.test(line);
      const found = qualifiersOf(line, true);
      const qualifies = found.some((qualifier) => qualifier.kind === "condition" || qualifier.kind === "exception" || qualifier.kind === "crossref");
      const itemDuty = dutyCount(body.replace(/^\([0-9a-z]+\)\s*/i, ""), true) > 0;
      const colonDuty = /:\s*$/.test(line) && dutyCount(line, true) > 0 && !itemDuty;
      const suppliesDuty = dutyCount(line, true) > 0 && !/:\s*$/.test(line);
      if (lead && (qualifies || suppliesDuty || colonDuty) && (!label || itemDepth(label) < pinDepth)) return `${line}\n${body}`;
      if (label && itemDepth(label) >= pinDepth) continue;
      if (!label) break;
    }
  }
  if (index >= 0 && /:\s*$/.test(body)) {
    const following: string[] = [];
    for (let at = index + 1; at < lines.length; at += 1) {
      const line = lines[at]?.trim() ?? "";
      if (!line) continue;
      if (!ITEM_LINE.test(line)) break;
      if (BULLET_LINE.test(line) && !labelledItem(body) && bulletListEnded(following)) break;
      following.push(line);
    }
    if (following.length > 0) return [body, ...following].join("\n");
  }
  return body;
}

function alignScore(claim: Predicate, source: Predicate, standing: boolean): number {
  const claimWords = `${claim.dutyText} ${claim.qualifiers.map((qualifier) => qualifier.arm).join(" ")}`;
  const sourceWords = `${source.dutyText} ${source.qualifiers.map((qualifier) => qualifier.arm).join(" ")}`;
  const left = contentSet(stripFrames(claimWords));
  const right = contentSet(stripFrames(sourceWords));
  const shared = [...left].filter((word) => right.has(word));
  if (claim.embedded && !source.embedded) return 0;
  if (!claim.embedded && source.embedded && predicateDuty(source, true) === 0 && !source.qualifiers.some((qualifier) => inScope(qualifier))) return 0;
  const verb = claim.verb && claim.verb === source.verb;
  const subject = claim.subject && source.subject && claim.subject === source.subject;
  if (!verb && (shared.length < 2 || shared.length * 2 < Math.min(left.size, right.size))) return 0;
  const dutyGap = verb && predicateDuty(source, standing) > predicateDuty(claim, standing) ? 3 : 0;
  return (verb ? 10 : 0) + (subject ? 5 : 0) + shared.length + (source.embedded ? 0 : 3) + dutyGap;
}

/** The claim restates the following adversative condition through a concessive marker. */
function followingParaphrased(source: Qualifier, claim: Predicate, from: Predicate): boolean {
  const full = analyse(claim.sentenceText || claim.fullText || claim.text);
  const markers = [...(catalog.adversativeJoiners as readonly string[]), ...(catalog.concessiveMarkers as readonly string[])];
  const spans = findSpans(full, markers);
  if (spans.length === 0) return false;
  const after = full.slice(spans[0]?.end ?? 0);
  const have = contentSet(after);
  const need = contentSet(from.followingText || source.arm);
  const shared = [...need].filter((word) => have.has(word)).length;
  return shared >= 2;
}

/** The claim restates a trailing exception in its own words, keeping part of that exception's content. */
function tailParaphrased(source: Qualifier, claim: Predicate): boolean {
  const need = contentSet(source.arm);
  if (need.size === 0) return false;
  const full = analyse(claim.sentenceText || claim.fullText || claim.text);
  for (const qualifier of claim.qualifiers) {
    if (qualifier.broken) continue;
    const exceptionLike = qualifier.kind === "exception" || (qualifier.kind === "condition" && (catalog.exceptionMarkers as readonly string[]).some((marker) => marker.endsWith(" " + qualifier.marker) && full.includes(marker)));
    if (!exceptionLike) continue;
    const have = contentSet(qualifier.arm);
    const shared = [...need].filter((word) => have.has(word)).length;
    if (shared >= 1 && have.size >= 2) return true;
  }
  return false;
}

/** The claim's later coordinated clause restates the source's later coordinated clause. */
function continuesTail(claimTail: Predicate, sourceTail: Predicate): boolean {
  const claimWords = contentSet(analyse(claimTail.dutyText || claimTail.text));
  const sourceWords = contentSet(analyse(sourceTail.dutyText || sourceTail.text));
  if (claimWords.size === 0) return false;
  const shared = [...claimWords].filter((word) => sourceWords.has(word)).length;
  return shared * 2 >= claimWords.size;
}

function tailCounts(next: string, source: Qualifier): boolean {
  const text = analyse(next);
  if (!text) return false;
  const refers = tokens(text).some((word) => (catalog.backReference as readonly string[]).includes(word));
  const opens = qualifierFrom(text, 0, false) !== null;
  if (refers || opens) return true;
  const at = text.indexOf(source.marker);
  if (at > 0 && finiteClause(text.slice(0, at))) return false;
  return contiguous(text, source);
}

function attachment(claim: Predicate, next: string, source: Qualifier): string {
  const own = claim.qualifiers.filter((qualifier) => inScope(qualifier)).map((qualifier) => `${qualifier.marker} ${qualifier.arm}`).join(" ");
  const follow = next && tailCounts(next, source) && !isPracticeOnly(next, predicatesInText(next, null));
  return analyse(`${claim.dutyText} ${own} ${follow ? next : ""}`);
}

function dutyVerb(text: string): string {
  const analysed = analyse(text);
  const span = findDutySpans(analysed, true)[0];
  if (!span) return "";
  return canonical(firstContent(analysed.slice(span.end)));
}

type ListedItem = { text: string; presentational: boolean };

function itemLabel(line: string): string {
  const paren = lineLabel(line);
  if (paren) return paren;
  return line.trim().match(/^([0-9]+|[a-z])[.)]\s+/i)?.[1]?.toLowerCase() ?? "";
}

/** Lines of the region that a citation in the sentence pins as the listed item itself. */
function pinnedItemLines(sentence: string, lines: readonly string[]): Set<number> {
  const pinned = new Set<number>();
  for (const token of citationTokensInBrackets(sentence)) {
    const labels = pinLabels(token);
    if (labels.length === 0) continue;
    const at = locatePin(lines, labels);
    if (at >= 0) {
      pinned.add(at);
      continue;
    }
    const last = labels[labels.length - 1] ?? "";
    const matches = lines.map((line, index) => (itemLabel(line) === last ? index : -1)).filter((index) => index >= 0);
    if (matches.length === 1) pinned.add(matches[0] ?? -1);
  }
  return pinned;
}

function listedItemRecords(region: string, sentence: string): ListedItem[] {
  const items: ListedItem[] = [];
  let parenthesised = false;
  let bulletList = false;
  let siblingInsideBullets = false;
  const earlierSiblings: string[] = [];
  let colonSibling = false;
  const regionLines = String(region ?? "").split("\n").map((raw) => raw.trim()).filter(Boolean);
  const opening = regionLines[0] ?? "";
  const pinned = pinnedItemLines(sentence, regionLines);
  for (let at = 0; at < regionLines.length; at += 1) {
    const line = regionLines[at] ?? "";
    const item = line.match(ITEM_LINE);
    if (!item) continue;
    if (labelledItem(line)) {
      if (line !== opening) {
        if (/:\s*$/.test(line)) parenthesised = false;
        else if (endsBulletList(line, bulletList)) parenthesised = true;
        if (bulletList) siblingInsideBullets = true;
      }
      if (/:\s*$/.test(line) && earlierSiblings.some((earlier) => sameSibling(earlier, line))) colonSibling = true;
      earlierSiblings.push(line);
    }
    if (parenthesised && BULLET_LINE.test(line)) continue;
    if (BULLET_LINE.test(line)) bulletList = true;
    if (/:\s*$/.test(line)) continue;
    const detached = BULLET_LINE.test(line) && (siblingInsideBullets || colonSibling);
    items.push({ text: analyse(item[1] ?? ""), presentational: !detached || pinned.has(at) });
  }
  return items;
}

function listedItems(region: string): string[] {
  return listedItemRecords(region, "").map((item) => item.text);
}

function presentational(word: string): boolean {
  const listed = catalog.presentationalPredicates as readonly string[];
  return listed.some((item) => canonical(item) === word);
}

function passiveRestatement(claimWords: readonly string[], extraAt: number, extra: string): boolean {
  if (extraAt <= 0) return false;
  const restated = (catalog.passiveRestatement as readonly string[]).some((item) => canonical(item) === extra);
  const copula = (catalog.copulas as readonly string[]).includes(claimWords[extraAt - 1] ?? "");
  return restated && copula;
}

function claimStatesItem(sentence: string, region: string): boolean {
  const claim = analyse(sentence);
  const claimWords = tokens(claim);
  const claimContent = contentWords(claim);
  if (claimContent.length === 0) return false;
  return listedItemRecords(region, sentence).some((record) => {
    const item = record.text;
    const itemContent = contentWords(item);
    if (itemContent.length === 0) return false;
    const head = itemContent[0] ?? "";
    if (!claimContent.includes(head)) return false;
    if (claimContent[0] !== head) return false;
    const itemSet = new Set(itemContent);
    const extra = claimContent.filter((word) => !itemSet.has(word));
    if (extra.length === 0) return true;
    if (extra.length !== 1) return false;
    if (!record.presentational) return false;
    const extraAt = claimWords.findIndex((word) => canonical(word) === extra[0] && !closed(word));
    if (extraAt < 0) return false;
    const after = claimWords.slice(extraAt + 1).filter((word) => !closed(word));
    return after.length === 0 && (presentational(extra[0] ?? "") || passiveRestatement(claimWords, extraAt, extra[0] ?? ""));
  });
}

function claimAddsOutsideItem(sentence: string, region: string): boolean {
  const claim = analyse(sentence);
  const claimContent = contentWords(claim);
  const records = listedItemRecords(region, sentence);
  const items = records.map((record) => record.text);
  if (items.length === 0 || claimContent.length === 0) return false;
  const parent = String(region ?? "").split("\n").map((line) => line.trim()).find((line) => /:\s*$/.test(line));
  if (parent) {
    const parentVerb = dutyVerb(parent);
    if (parentVerb && claimContent.includes(parentVerb)) {
      const parentSet = contentSet(analyse(parent));
      const outside = claimContent.filter((word) => !parentSet.has(word) && !items.some((item) => contentSet(item).has(word)));
      if (outside.length === 0) return false;
    }
  }
  return records.every((record) => {
    const item = record.text;
    const itemContent = contentWords(item);
    if (itemContent.length === 0) return true;
    const itemSet = new Set(itemContent);
    const extra = claimContent.filter((word) => !itemSet.has(word));
    if (extra.length === 0) return false;
    if (claimContent[0] !== itemContent[0]) return true;
    if (extra.length !== 1) return true;
    if (!record.presentational) return true;
    const claimWords = tokens(claim);
    const extraAt = claimWords.findIndex((word) => canonical(word) === extra[0] && !closed(word));
    const after = claimWords.slice(extraAt + 1).filter((word) => !closed(word));
    return after.length > 0 || !(presentational(extra[0] ?? "") || passiveRestatement(claimWords, extraAt, extra[0] ?? ""));
  });
}

function droppedParentDuty(sentence: string, sources: readonly Predicate[], standing: boolean): boolean {
  const claimWords = new Set(tokens(analyse(sentence)).map((word) => canonical(word)));
  const claimDuty = dutyCount(analyse(sentence), standing);
  return sources.some((source) => {
    if (!/:\s*$/.test(source.text.trim())) return false;
    const verb = dutyVerb(source.text);
    if (!verb || !claimWords.has(verb) || claimDuty >= dutyCount(source.text, standing)) return false;
    return !sources.some((item) => item !== source && tokens(analyse(item.text)).some((word) => canonical(word) === verb));
  });
}

function droppedPermission(source: Predicate, claim: Predicate): boolean {
  if (!claim.verb || !source.verb) return false;
  const sourceWords = tokens(analyse(source.dutyText || source.text));
  const claimWords = tokens(analyse(claim.dutyText || claim.text));
  const permissions = catalog.permissionWords as readonly string[];
  if (claimWords.some((word) => permissions.includes(word) || MODAL.has(word))) return false;
  const sourceVerbAt = sourceWords.findIndex((word) => canonical(word) === source.verb || lemma(word) === source.verb);
  if (sourceVerbAt < 0) return false;
  const permitted = sourceWords.slice(0, sourceVerbAt).some((word) => permissions.includes(word));
  if (!permitted) return false;
  for (let index = sourceVerbAt + 1; index < sourceWords.length - 1; index += 1) {
    if (sourceWords[index] !== catalog.infinitiveMarker) continue;
    const complement = sourceWords[index + 1] ?? "";
    if (complement && canonical(complement) === claim.verb) return true;
  }
  return false;
}

/** A bare finite predicate with no modal or auxiliary still carries its subject. */
function bareSourcePredicate(source: Predicate): boolean {
  const words = tokens(analyse(source.dutyText || source.text));
  const relative = relativeIndices(words);
  const verbAt = words.findIndex((word) => canonical(word) === source.verb || lemma(word) === source.verb);
  if (verbAt <= 0) return false;
  for (let index = 0; index < verbAt; index += 1) {
    if (relative.has(index)) continue;
    const word = words[index] ?? "";
    if (MODAL.has(word) || AUX.has(word) || contractedModal(word)) return false;
  }
  return true;
}

/** The head noun of a carrier subject: the first content word when a complement follows it, otherwise the last. */
function subjectHead(predicate: Predicate, parts: readonly string[]): string {
  const words = tokens(analyse(predicate.dutyText || predicate.text));
  const first = parts[0] ?? "";
  const at = words.findIndex((word) => canonical(word) === first);
  if (at >= 0) {
    let next = at + 1;
    while (next < words.length && !closed(words[next] ?? "")) next += 1;
    if (COMPLEMENT.has(words[next] ?? "") && parts.length > 1) {
      const owner = parts[parts.length - 1] ?? "";
      const ownerAt = words.findIndex((word, index) => index > next && canonical(word) === owner);
      if (ownerAt > next) return first;
    }
  }
  return parts[parts.length - 1] ?? "";
}

/** The claim's subject keeps the head of the source subject noun phrase. */
function sameSubjectHead(source: Predicate, left: readonly string[], claim: Predicate, right: readonly string[]): boolean {
  if (left[left.length - 1] === right[right.length - 1]) return true;
  const a = subjectHead(source, left);
  const b = subjectHead(claim, right);
  return Boolean(a) && a === b;
}

/** The claim's carrier subject keeps the source head but changes the rest of that noun phrase. */
/** A contracted modal before the source verb carries the duty of that predicate. */
function contractedSourceDuty(source: Predicate): boolean {
  const words = tokens(analyse(source.dutyText || source.text));
  const relative = relativeIndices(words);
  let verbAt = words.findIndex((word) => canonical(word) === source.verb || lemma(word) === source.verb);
  if (verbAt < 0) verbAt = words.length;
  for (let index = 0; index < verbAt; index += 1) {
    if (!relative.has(index) && contractedModal(words[index] ?? "")) return true;
  }
  return false;
}

function subjectChanged(source: Predicate, claim: Predicate, standing: boolean): boolean {
  if (predicateDuty(source, standing) === 0 && !contractedSourceDuty(source) && !bareSourcePredicate(source)) return false;
  if (!source.verb || source.verb !== claim.verb) return false;
  if (!source.subject || !claim.subject || source.subject === claim.subject) return false;
  const left = source.subject.split(" ");
  const right = claim.subject.split(" ");
  if (left.length < 2 || right.length < 2) return false;
  if (!sameSubjectHead(source, left, claim, right)) return false;
  const dropped = left.filter((word) => !right.includes(word));
  const added = right.filter((word) => !left.includes(word));
  if (dropped.length === 0 || added.length === 0) return false;
  const claimWords = new Set(contentWords(analyse(claim.fullText || claim.text)));
  return dropped.every((word) => !claimWords.has(word));
}

/** A bare finite source predicate is not restated as a permission. */
function relaxedBare(source: Predicate, claim: Predicate): boolean {
  if (!source.verb || source.verb !== claim.verb) return false;
  const permissions = catalog.permissionWords as readonly string[];
  const claimWords = tokens(analyse(claim.dutyText || claim.text));
  const claimAt = claimWords.findIndex((word) => canonical(word) === claim.verb || lemma(word) === claim.verb);
  if (claimAt <= 0) return false;
  let before = claimAt - 1;
  if ((catalog.negation as readonly string[]).includes(claimWords[before] ?? "")) before -= 1;
  if (!permissions.includes(claimWords[before] ?? "")) return false;
  const sourceWords = tokens(analyse(source.dutyText || source.text));
  const sourceAt = sourceWords.findIndex((word) => canonical(word) === source.verb || lemma(word) === source.verb);
  if (sourceAt <= 0) return false;
  const verb = sourceWords[sourceAt] ?? "";
  if (!verb.endsWith("s") || verb.endsWith("ss") || closed(verb)) return false;
  const prior = sourceWords.slice(0, sourceAt);
  if (prior.some((word) => permissions.includes(word) || MODAL.has(word) || AUX.has(word))) return false;
  return true;
}

function checkSentence(
  sentence: string,
  next: string,
  units: readonly { unit: FidelityAuthority; region: string; unlocated?: boolean }[],
): FidelityCode | null {
  const claimPredicates = predicatesInText(sentence, null);
  for (const { unit, region, unlocated } of units) {
    if (unlocated) return "fidelity_unaligned";
    if (pinnedSiblingOmits(sentence, unit)) return "fidelity_unaligned";
    const standing = standingOrders(String(unit.documentCorpus ?? ""));
    const sourcePredicates = readDocument(region);
    const scope = hasScope(sourcePredicates, standing);
    const aligned = claimPredicates.flatMap((claim) => {
      let best: { source: Predicate; score: number } | null = null;
      for (const source of sourcePredicates) {
        const score = alignScore(claim, source, standing);
        if (!best || score > best.score) best = { source, score };
      }
      return best && best.score > 0 ? [{ claim, source: best.source }] : [];
    });
    if (aligned.length === 0) {
      const practice = findSpans(analyse(region), catalog.practiceFrames).length > 0;
      const colonOnly = sourcePredicates.some((source) => /:\s*$/.test(source.text.trim())) && !sourcePredicates.some((source) => !/:\s*$/.test(source.text.trim()) && (predicateDuty(source, standing) > 0 || source.qualifiers.some((qualifier) => inScope(qualifier))));
      if (colonOnly && claimStatesItem(sentence, region) && !droppedParentDuty(sentence, sourcePredicates, standing)) continue;
      if (!(practice && !scope.qualifier && !scope.duty) && (scope.duty || scope.qualifier)) return "fidelity_unaligned";
      continue;
    }
    const colonParentOnly = sourcePredicates.some((source) => /:\s*$/.test(source.text.trim())) && !sourcePredicates.some((source) => !/:\s*$/.test(source.text.trim()) && (predicateDuty(source, standing) > 0 || source.qualifiers.some((qualifier) => inScope(qualifier))));
    if (colonParentOnly && aligned.length > 0 && claimAddsOutsideItem(sentence, region)) return "fidelity_unaligned";
    for (const pair of aligned) {
      if (droppedPermission(pair.source, pair.claim)) return "fidelity_duty";
      if (relaxedBare(pair.source, pair.claim)) return "fidelity_duty";
      if (subjectChanged(pair.source, pair.claim, standing)) return "fidelity_unaligned";
      const sourceDuty = predicateDuty(pair.source, standing);
      const claimDuty = predicateDuty(pair.claim, standing);
      const colonParent = /:\s*$/.test(pair.source.text.trim());
      if (sourceDuty > claimDuty && !(colonParent && pair.claim.verb && pair.claim.verb !== pair.source.verb)) return "fidelity_duty";
      if (droppedParentDuty(sentence, sourcePredicates, standing)) return "fidelity_duty";
      const sourceText = analyse(pair.source.dutyText);
      const relaxes = findSpans(sourceText, catalog.absenceWords).length > 0 && findSpans(sourceText, catalog.negation).length > 0 && !prohibition(pair.source.dutyText);
      if (relaxes && prohibition(pair.claim.dutyText)) return "fidelity_duty";
      for (const qualifier of pair.source.qualifiers.filter((qualifier) => inScope(qualifier))) {
        const regionText = attachment(pair.claim, next, qualifier);
        if (!carried(qualifier, pair.claim, regionText, pair.source.fullText, pair.source.dutyText)) return "fidelity_qualifier";
      }
      for (const qualifier of pair.source.followingConditions ?? []) {
        const regionText = attachment(pair.claim, next, qualifier);
        if (carried(qualifier, pair.claim, regionText, pair.source.fullText, pair.source.dutyText)) continue;
        if (followingParaphrased(qualifier, pair.claim, pair.source)) continue;
        return "fidelity_qualifier";
      }
      for (const qualifier of pair.source.tailExceptions ?? []) {
        const regionText = attachment(pair.claim, next, qualifier);
        if (carried(qualifier, pair.claim, regionText, pair.source.fullText, pair.source.dutyText)) continue;
        if (tailParaphrased(qualifier, pair.claim)) continue;
        const claimTail = pair.claim.tailHost;
        const sourceTail = pair.source.tailHost;
        if (claimTail && sourceTail && continuesTail(claimTail, sourceTail)) {
          const tailRegion = attachment(claimTail, next, qualifier);
          if (carried(qualifier, claimTail, tailRegion, pair.source.fullText, pair.source.dutyText)) continue;
        }
        return "fidelity_qualifier";
      }
    }
  }
  return null;
}

/** A pinned citation whose label is not found in the unit leaves the claim unchecked. */
function pinUnlocated(unit: FidelityAuthority, token: string): boolean {
  const content = String(unit.sectionContent ?? "");
  if (!/\([^)]+\)/.test(token)) return false;
  if (citedSubitemText(content, token)) return false;
  return locatePin(content.split("\n"), pinLabels(token)) < 0;
}

/**
 * A pin on a labelled sibling that does not open a nested list does not license a presentational
 * restatement of a later bullet that the pinned sibling does not state.
 */
function pinnedSiblingOmits(sentence: string, unit: FidelityAuthority): boolean {
  const lines = String(unit.sectionContent ?? "").split("\n").map((raw) => raw.trim()).filter(Boolean);
  const claim = analyse(sentence);
  const claimWords = tokens(claim);
  const claimContent = contentWords(claim);
  if (claimContent.length === 0) return false;
  for (const token of citationTokensInBrackets(sentence)) {
    const labels = pinLabels(token);
    if (labels.length === 0) continue;
    const at = locatePin(lines, labels);
    if (at < 0) continue;
    const sibling = lines[at] ?? "";
    if (!labelledItem(sibling) || /:\s*$/.test(sibling)) continue;
    const siblingSet = contentSet(analyse(sibling.replace(ITEM_LINE, "$1")));
    for (let later = at + 1; later < lines.length; later += 1) {
      const line = lines[later] ?? "";
      if (!BULLET_LINE.test(line)) break;
      const itemContent = contentWords(analyse(line.replace(ITEM_LINE, "$1")));
      if (itemContent.length === 0 || claimContent[0] !== itemContent[0]) continue;
      const itemSet = new Set(itemContent);
      if (itemContent.every((word) => siblingSet.has(word))) continue;
      const extra = claimContent.filter((word) => !itemSet.has(word));
      if (extra.length !== 1) continue;
      const extraAt = claimWords.findIndex((word) => canonical(word) === extra[0] && !closed(word));
      if (extraAt < 0) continue;
      const after = claimWords.slice(extraAt + 1).filter((word) => !closed(word));
      if (after.length === 0 && (presentational(extra[0] ?? "") || passiveRestatement(claimWords, extraAt, extra[0] ?? ""))) return true;
    }
  }
  return false;
}

function authoritiesFor(sentence: string, authorities: readonly FidelityAuthority[]): { unit: FidelityAuthority; region: string; unlocated?: boolean }[] {
  const found: { unit: FidelityAuthority; region: string; unlocated?: boolean }[] = [];
  const seen = new Set<string>();
  for (const token of citationTokensInBrackets(sentence)) {
    for (const unit of authorities) {
      const label = String(unit.citationLabel ?? "");
      if (!label || !citationTokenMatchesLabel(token, label)) continue;
      const key = `${label}:${token}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ unit, region: citedRegion(unit, token), unlocated: pinUnlocated(unit, token) });
    }
  }
  return found;
}

/** Withhold when a cited claim drops a source duty, condition or exception. The text is not edited. */
export function checkAnswerFidelity(input: {
  answerText: string;
  authorities: readonly FidelityAuthority[];
  skipLines?: ReadonlySet<string>;
}): FidelityResult {
  const skipLines = input.skipLines ?? new Set<string>();
  const sentences = sentenceList(input.answerText);
  const codes: FidelityCode[] = [];
  let claims = 0;
  let failedClaims = 0;
  sentences.forEach((sentence, index) => {
    if (skipped(sentence, skipLines)) return;
    const units = authoritiesFor(sentence, input.authorities);
    if (units.length === 0) return;
    claims += 1;
    const code = checkSentence(sentence, sentences[index + 1] ?? "", units);
    if (!code) return;
    failedClaims += 1;
    if (!codes.includes(code)) codes.push(code);
  });
  if (failedClaims === 0) return { ok: true, claims };
  return { ok: false, claims, failedClaims, codes };
}

