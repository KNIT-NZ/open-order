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
import { AUXILIARIES, CLOSED_CLASS, MODALS, NUMERALS } from "@/lib/closed-class.js";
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
};

type Span = { start: number; end: number; text: string };

const NUMERAL = new Set<string>(NUMERALS);
const MODAL = new Set<string>(MODALS);
const AUX = new Set<string>(AUXILIARIES);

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
  return dropParentheticals(normaliseQuoteStrict(raw)
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/['’]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()).replace(/\s+/g, " ").trim();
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

function dropParentheticals(text: string): string {
  return text.replace(/,\s*([^,]+),/g, (full, inner: string) => {
    const words = tokens(inner);
    if (words.some((word, index) => verbLikeAt(words, index))) return full;
    return " ";
  });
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
  return findSpans(head, catalog.subordinateOpeners).length > 0;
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

function locateVerb(core: string, lead: string | null): { verb: string; subject: string } {
  const spans = findDutySpans(core, true);
  if (spans.length > 0) {
    const span = spans[0];
    const verb = firstContent(core.slice(span.end));
    const subject = lastContent(core.slice(0, span.start)) || (lead ? lastContent(analyse(lead)) : "");
    return { verb: canonical(verb), subject: canonical(subject) };
  }
  const words = tokens(core);
  for (let index = 0; index < words.length; index += 1) {
    if (!MODAL.has(words[index]) && !AUX.has(words[index])) continue;
    const at = core.indexOf(words[index]);
    if (at >= 0 && masked(core, at, at + words[index].length)) continue;
    const verb = firstContent(words.slice(index + 1).join(" "));
    if (!verb) continue;
    const subject = lastContent(words.slice(0, index).join(" ")) || (lead ? lastContent(analyse(lead)) : "");
    return { verb: canonical(verb), subject: canonical(subject) };
  }
  for (let index = 0; index < words.length; index += 1) {
    if (!verbLikeAt(words, index)) continue;
    if (!words.slice(0, index).some((word) => !closed(word))) continue;
    const subject = [...words.slice(0, index)].reverse().find((word) => !closed(word)) ?? "";
    return { verb: canonical(words[index]), subject: canonical(subject) };
  }
  const leadSubject = lead ? lastContent(analyse(lead)) : "";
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

function splitParts(arm: string, leadIn: boolean): string[] {
  if (!leadIn) return [arm];
  const pattern = new RegExp(`\\s+(?:${escapePhrase(catalog.disjunction)}|${escapePhrase(catalog.conjunction)})\\s+`, "i");
  const pieces = arm.split(pattern).map((part) => part.trim()).filter((part) => contentWords(part).length > 0);
  return pieces.length >= 2 ? pieces : [arm];
}

function takeMatch(text: string, start: number): { marker: string; end: number } | null {
  const slice = text.slice(start);
  for (const marker of allMarkers()) {
    const pattern = new RegExp(`^(?:${escapePhrase(marker)})(?![a-z0-9])`, "i");
    const match = slice.match(pattern);
    if (!match) continue;
    if (marker === catalog.ingCarrier.word) {
      const rest = slice.slice(match[0].length);
      const next = rest.match(/^\s+([a-z0-9]+)/);
      if (!next || !next[1].endsWith(catalog.ingCarrier.suffix)) continue;
      return { marker, end: start + match[0].length };
    }
    return { marker, end: start + match[0].length };
  }
  return null;
}

function armOf(text: string, end: number): { arm: string; broken: boolean } {
  const rest = text.slice(end);
  if (/^\s*,/.test(rest)) {
    const after = rest.replace(/^\s*,\s*/, "");
    const stop = after.search(/[,;]/);
    return { arm: (stop < 0 ? after : after.slice(0, stop)).trim(), broken: true };
  }
  const stop = rest.search(/[,;]/);
  return { arm: (stop < 0 ? rest : rest.slice(0, stop)).trim(), broken: false };
}

function qualifierFrom(text: string, start: number, leadIn: boolean): { qualifier: Qualifier; end: number } | null {
  const taken = takeMatch(text, start);
  if (!taken) return null;
  const kind = markerKind(taken.marker);
  if (!kind) return null;
  const arm = armOf(text, taken.end);
  const marker = taken.marker.replace(/\s+/g, " ");
  return {
    end: taken.end,
    qualifier: {
      kind,
      marker,
      arm: arm.arm,
      leadIn,
      parts: splitParts(arm.arm, leadIn),
      exclusive: exclusive(marker),
      broken: arm.broken,
    },
  };
}

function frontedQualifier(chunk: string): { qualifier: Qualifier; core: string } | null {
  const comma = chunk.indexOf(",");
  if (comma < 0) return null;
  const head = chunk.slice(0, comma).trim();
  const match = head.match(/^[a-z0-9]+/);
  if (!match) return null;
  const built = qualifierFrom(head, 0, true);
  if (!built) return null;
  return { qualifier: built.qualifier, core: chunk.slice(comma + 1).trim() };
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

function stripTrailingMarkers(core: string): string {
  let cut = core.length;
  for (let index = 1; index < core.length; index += 1) {
    if (/[a-z0-9]/.test(core[index - 1] ?? "")) continue;
    const built = qualifierFrom(core, index, false);
    if (!built) continue;
    if ((catalog.clauseConditionMarkers as readonly string[]).includes(built.qualifier.marker)) continue;
    if (contentWords(core.slice(0, index)).length === 0) continue;
    cut = Math.min(cut, index);
  }
  return core.slice(0, cut).trim();
}

function buildPredicate(chunk: string, lead: string | null): Predicate | null {
  const front = frontedQualifier(chunk);
  const core = front ? front.core : chunk;
  if (!core) return null;
  const located = locateVerb(stripTrailingMarkers(core), lead);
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
  };
}

function splitJoiners(text: string): string[] {
  const pattern = new RegExp(`\\s+(?:${catalog.predicateJoiners.map(escapePhrase).join("|")})\\s+`, "i");
  const pieces = text.split(pattern).map((part) => part.trim()).filter(Boolean);
  if (pieces.length < 2) return [text];
  const finite = (part: string) => findDutySpans(part, true).length > 0 || tokens(part).some((word) => verbLike(word) && !closed(word));
  if (!pieces.every(finite)) return [text];
  const rights = pieces.slice(1);
  if (!rights.every((part) => closed(tokens(part)[0] ?? ""))) return [text];
  return pieces;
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
  const out: Predicate[] = [];
  for (const sentence of analysed.split(/[;]/)) {
    for (const chunk of splitJoiners(sentence.trim())) {
      for (const clause of expandContent(chunk)) {
        const predicate = buildPredicate(clause, lead);
        if (predicate && predicate.verb) out.push(predicate);
      }
    }
  }
  return out;
}

function readDocument(text: string): Predicate[] {
  const lines = String(text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const predicates: Predicate[] = [];
  let lead: string | null = null;
  for (const line of lines) {
    const item = line.match(/^\([0-9a-z]+\)\s*(.*)$/i);
    if (item) {
      predicates.push(...predicatesInText(item[1], lead));
      continue;
    }
    if (/[:\u2014\u2013-]\s*$/.test(line)) lead = line;
    else lead = null;
    predicates.push(...predicatesInText(line, null));
  }
  return predicates;
}

function standingOrders(corpus: string): boolean {
  return (catalog.standingOrdersCorpora as readonly string[]).includes(corpus);
}

function predicateDuty(predicate: Predicate, standing: boolean): number {
  const own = dutyCount(predicate.dutyText, standing);
  if (own > 0 || !predicate.leadText) return own;
  return dutyCount(predicate.leadText, standing);
}

function inScope(qualifier: Qualifier): boolean {
  return qualifier.kind === "condition" || qualifier.kind === "exception" || qualifier.kind === "crossref";
}

function hasScope(predicates: readonly Predicate[], standing: boolean): { duty: boolean; qualifier: boolean } {
  return {
    duty: predicates.some((predicate) => predicateDuty(predicate, standing) > 0),
    qualifier: predicates.some((predicate) => predicate.qualifiers.some(inScope)),
  };
}

function numbersHeld(need: string, have: string): boolean {
  const got = new Set(numbersOf(have));
  return numbersOf(need).every((token) => got.has(token));
}

function held(need: string, have: string): boolean {
  const got = contentSet(have);
  return contentWords(need).every((word) => got.has(word));
}

function halfHeld(need: string, have: string): boolean {
  const required = contentWords(need);
  if (required.length === 0) return numbersHeld(need, have);
  const got = contentSet(have);
  const kept = required.filter((word) => got.has(word)).length;
  return kept * 2 >= required.length && numbersHeld(need, have);
}

function threeFifths(qualifier: Qualifier, predicate: Predicate, region: string): boolean {
  const skip = new Set([predicate.subject, predicate.verb]);
  const distinctive = contentWords(qualifier.arm).filter((word) => !skip.has(word));
  const required = distinctive.length > 0 ? distinctive : contentWords(qualifier.arm);
  if (required.length === 0) return false;
  const got = contentSet(region);
  const kept = required.filter((word) => got.has(word)).length;
  return kept * 5 >= required.length * 3 && numbersHeld(qualifier.arm, region);
}

function unitPairs(text: string): string[] {
  const pairs: string[] = [];
  const words = tokens(text);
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
  return source.parts.every((part) => held(part, region) && numbersHeld(part, region));
}

function prohibition(text: string): boolean {
  return findSpans(analyse(text), catalog.prohibitionPhrases).length > 0;
}

function permissionWithOnly(region: string): boolean {
  const permission = phraseRegExp(catalog.permissionWords);
  const onlyWith = phraseRegExp([catalog.onlyWith]);
  return Boolean(permission?.test(region) && onlyWith?.test(region));
}

function carried(source: Qualifier, claim: Predicate, region: string, standingSource: string): boolean {
  if (contiguous(region, source)) return true;
  if (source.leadIn && groupCarried(source, region) && exclusiveHeld(source, region)) return true;
  if (source.kind === "crossref") {
    const named = unitPairs(source.arm);
    const claimNames = unitPairs(region);
    const same = named.length > 0 && named.every((pair) => claimNames.includes(pair));
    return same && claim.qualifiers.some((qualifier) => qualifier.kind === "exception" && !qualifier.broken);
  }
  if (source.marker === catalog.unlessMarker && prohibition(standingSource) && permissionWithOnly(region) && halfHeld(source.arm, region)) {
    return true;
  }
  for (const qualifier of claim.qualifiers) {
    if (!sameKind(source, qualifier) || !exclusiveAgrees(source, qualifier)) continue;
    const local = `${qualifier.marker} ${qualifier.arm} ${region}`;
    if (source.parts.length >= 2) {
      if (groupCarried(source, local)) return true;
      continue;
    }
    if (halfHeld(source.arm, qualifier.arm) || halfHeld(source.arm, local)) return true;
  }
  const broken = claim.qualifiers.some((qualifier) => qualifier.broken);
  const marked = claim.qualifiers.some((qualifier) => sameKind(source, qualifier) && !qualifier.broken);
  if (!broken && !marked && source.kind === "condition" && !source.exclusive && source.parts.length < 2 && threeFifths(source, claim, region)) {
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

function citedRegion(unit: FidelityAuthority, token: string): string {
  const content = String(unit.sectionContent ?? "");
  const sub = citedSubitemText(content, token);
  if (!sub) return content;
  const first = sub.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
  const lines = content.split("\n");
  const index = lines.findIndex((line) => line.trim() === first);
  if (index > 0 && /^\(/.test(first)) {
    const previous = lines[index - 1]?.trim() ?? "";
    if (previous) return `${previous}\n${sub}`;
  }
  return sub;
}

function aligns(claim: Predicate, source: Predicate): boolean {
  if (!claim.verb || claim.verb !== source.verb) return false;
  if (claim.subject && source.subject) return claim.subject === source.subject;
  return true;
}

function tailCounts(next: string, source: Qualifier): boolean {
  const text = analyse(next);
  if (!text) return false;
  const refers = tokens(text).some((word) => (catalog.backReference as readonly string[]).includes(word));
  const opens = qualifierFrom(text, 0, false) !== null;
  if (refers || opens) return true;
  return contiguous(text, source);
}

function attachment(claim: Predicate, sentencePredicates: readonly Predicate[], next: string, source: Qualifier): string {
  const own = analyse(claim.text);
  const useNext = next && tailCounts(next, source);
  const extra = sentencePredicates.filter((predicate) => predicate !== claim).map((predicate) => predicate.text).join(" ");
  return analyse(`${own} ${useNext ? next : ""}`.replace(extra, " "));
}

function checkSentence(
  sentence: string,
  next: string,
  units: readonly { unit: FidelityAuthority; region: string }[],
): FidelityCode | null {
  const claimPredicates = predicatesInText(sentence, null);
  if (claimPredicates.length === 0) return null;
  for (const { unit, region } of units) {
    const standing = standingOrders(String(unit.documentCorpus ?? ""));
    const sourcePredicates = readDocument(region);
    const scope = hasScope(sourcePredicates, standing);
    const aligned = claimPredicates.flatMap((claim) => {
      const matches = sourcePredicates.filter((source) => aligns(claim, source));
      return matches.map((source) => ({ claim, source }));
    });
    if (aligned.length === 0) {
      if (scope.duty || scope.qualifier) return "fidelity_unaligned";
      continue;
    }
    for (const pair of aligned) {
      const sourceDuty = predicateDuty(pair.source, standing);
      const claimDuty = predicateDuty(pair.claim, standing);
      if (sourceDuty > claimDuty) return "fidelity_duty";
      for (const qualifier of pair.source.qualifiers.filter(inScope)) {
        const regionText = attachment(pair.claim, claimPredicates, next, qualifier);
        if (!carried(qualifier, pair.claim, regionText, pair.source.fullText)) return "fidelity_qualifier";
      }
    }
  }
  return null;
}

function authoritiesFor(sentence: string, authorities: readonly FidelityAuthority[]): { unit: FidelityAuthority; region: string }[] {
  const found: { unit: FidelityAuthority; region: string }[] = [];
  const seen = new Set<string>();
  for (const token of citationTokensInBrackets(sentence)) {
    for (const unit of authorities) {
      const label = String(unit.citationLabel ?? "");
      if (!label || !citationTokenMatchesLabel(token, label)) continue;
      const key = `${label}:${token}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ unit, region: citedRegion(unit, token) });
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
