/**
 * Row-level holder, limiter and exclusivity checks for the QC1 drafter, run by the cross-unit gate after the
 * governing checks and only on a row every existing check would serve. They can only withhold. In order (the
 * existing item-level holder codes have already run inside the verifier):
 * 1. verify_holder_widened: an affirmative served holder lies outside the holder or agent set named in the span or
 *    its lead-in (modal subjects and by-agents; recipients and by-leave grantors are not holders). An agentless span
 *    is left to the existing path. A holder under negation is not a widened holder.
 * 2. verify_holder_shift_nonexpress: the question names a holder, and a served holder differs from it, unless a
 *    verified span confers the asked act on that holder AND the Bottom line expressly answers the asked holder (a
 *    modal or polarity term on the asked act; a leading Yes or No alone is not express). Fail closed.
 * 3. verify_limiter_dropped: a listed limiter in a verified span appears in no served text of the row.
 * 4. verify_exclusivity_unsupported: a Bottom line saying the act belongs to another holder (a negative modal on
 *    the asked holder with a second holder, or "only H may") needs a verified span with an express term from the
 *    fixed list in the same clause as the allocated holder or the act verb. Allocation alone withholds.
 * Holders are read by a small deterministic phrase reader: an actor head with its pre-modifiers and of-complement.
 */
import { GRANTEE_ACTOR_HEADS, granteeFold } from "@/lib/procedural-mechanisms.js";
import type { VerifierUnit } from "./claim-support-verifier";
import type { Qc1Draft, Qc1Item, Qc1ItemKind, VerifiedDraft } from "./qc1-drafter";

export const HOLDER_WIDENED = "verify_holder_widened";
export const HOLDER_SHIFT_NONEXPRESS = "verify_holder_shift_nonexpress";
export const LIMITER_DROPPED = "verify_limiter_dropped";
export const EXCLUSIVITY_UNSUPPORTED = "verify_exclusivity_unsupported";

export type HolderPhrase = { head: string; mods: string[] };
type Token = { word: string; punct: boolean };

const DETERMINERS = new Set(["the", "a", "an", "any", "each", "every", "no", "another", "other", "its", "their", "his", "her", "only", "solely", "exclusively", "all", "that", "this", "such", "either", "neither", "both"]);
const STOP_MODS = new Set([...DETERMINERS, "and", "or", "of", "to", "by", "in", "on", "for", "with", "at", "from", "not", "may", "must", "shall", "can", "cannot", "is", "are", "be", "has", "have"]);
const COMPLEMENT_ENDS = new Set(["parliament", "house", "committee", "committees", "government", "crown"]);
const NOT_AGENT = new Set(["leave", "motion", "resolution", "virtue", "notice", "means", "way", "reason"]);
const SEPARATORS = new Set([";", ":", ".", "\u2014"]);

function tokens(text: string): Token[] {
  return [...String(text ?? "").replace(/[\u2018\u2019]/g, "\u0027").matchAll(/[A-Za-z][A-Za-z\u0027-]*|[,;:.()\u2014]/g)]
    .map((match) => /^[A-Za-z]/.test(match[0]) ? { word: match[0].toLowerCase().replace(/\u0027s$/, ""), punct: false } : { word: match[0], punct: true });
}

/** Clauses of a text: token runs between ; : . or a dash. */
function clauses(text: string): Token[][] {
  const out: Token[][] = [[]];
  for (const token of tokens(text)) {
    if (token.punct && SEPARATORS.has(token.word)) { if (out[out.length - 1].length > 0) out.push([]); continue; }
    out[out.length - 1].push(token);
  }
  return out.filter((clause) => clause.length > 0);
}

function headOf(word: string): string | null {
  if (word === "mp" || word === "mps") return "member";
  const folded = granteeFold(word);
  return GRANTEE_ACTOR_HEADS.has(folded) ? folded : null;
}

/** The holder phrase whose head is at index: pre-modifiers back to a determiner, and an of-complement. */
function phraseAt(list: Token[], at: number): HolderPhrase {
  const head = headOf(list[at].word) as string;
  const mods: string[] = [];
  if (list[at].word === "mp" || list[at].word === "mps") mods.push("parliament");
  for (let back = at - 1; back >= 0 && at - back <= 2; back--) {
    const token = list[back];
    if (token.punct || STOP_MODS.has(token.word) || headOf(token.word)) break;
    mods.push(token.word);
  }
  if (list[at + 1]?.word === "of") {
    let index = at + 2;
    if (list[index]?.word === "the") index++;
    const words: string[] = [];
    for (; index < list.length && words.length < 3 && !list[index].punct; index++) {
      words.push(list[index].word);
      if (COMPLEMENT_ENDS.has(list[index].word) || headOf(list[index].word)) break;
    }
    if (words.length > 0 && (COMPLEMENT_ENDS.has(words[words.length - 1]) || headOf(words[words.length - 1]))) mods.push(...words);
  }
  return { head, mods: [...new Set(mods.map((mod) => headOf(mod) ?? mod))].sort() };
}

/** Same actor: same head, and the same modifiers or none on one side. */
export function sameHolder(left: HolderPhrase, right: HolderPhrase): boolean {
  if (left.head !== right.head) return false;
  if (left.mods.length === 0 || right.mods.length === 0) return true;
  return left.mods.join(" ") === right.mods.join(" ");
}

/** A served holder stays inside a named holder when heads match and every span modifier is carried. */
function within(served: HolderPhrase, named: HolderPhrase): boolean {
  return served.head === named.head && named.mods.every((mod) => served.mods.includes(mod));
}

type ModalHit = { index: number; negative: boolean; passive: boolean; verb: string | null; subject: HolderPhrase | null };
const MODAL = new Set(["may", "must", "shall", "can", "cannot"]);
const ABLE = new Set(["entitled", "able", "permitted", "allowed", "required", "obliged"]);

/** Modal or polarity terms of a clause, with their subject holder (nearest actor head before it) and act verb. */
function modalHits(list: Token[]): ModalHit[] {
  const hits: ModalHit[] = [];
  for (let index = 0; index < list.length; index++) {
    const word = list[index].word;
    let after = -1;
    let negative = false;
    if (MODAL.has(word)) {
      after = index + 1;
      negative = word === "cannot";
      if (list[after]?.word === "not" || list[after]?.word === "never") { negative = true; after++; }
    } else if ((word === "is" || word === "are") && (ABLE.has(list[index + 1]?.word ?? "") || (list[index + 1]?.word === "not" && ABLE.has(list[index + 2]?.word ?? "")))) {
      negative = list[index + 1].word === "not";
      after = index + (negative ? 3 : 2);
      if (list[after]?.word === "to") after++;
    } else if ((word === "has" || word === "have") && (list[index + 1]?.word === "no" || list[index + 1]?.word === "the" || list[index + 1]?.word === "power") ) {
      const at = list.slice(index + 1, index + 4).findIndex((token) => token.word === "power");
      if (at < 0 || list[index + 2 + at]?.word !== "to") continue;
      negative = list[index + 1].word === "no";
      after = index + 3 + at;
    } else continue;
    while (list[after] && ["only", "also", "then", "not", "never"].includes(list[after].word)) { if (list[after].word !== "only" && list[after].word !== "also" && list[after].word !== "then") negative = true; after++; }
    let passive = false;
    if (list[after]?.word === "be" && /(?:ed|en|wn|ne|t)$/.test(list[after + 1]?.word ?? "")) { passive = true; after++; }
    const verb = list[after] && !list[after].punct ? list[after].word : null;
    let subject: HolderPhrase | null = null;
    for (let back = index - 1; back >= 0 && index - back <= 8; back--) {
      if (list[back].punct && list[back].word !== "(" && list[back].word !== ")") { if (list[back].word === ",") continue; break; }
      if (headOf(list[back].word)) {
        // Inside an of-complement, the governing head is the subject (member of the committee may).
        let at = back;
        for (let probe = back - 1; probe >= 0 && back - probe <= 4; probe--) {
          if (list[probe].word === "of" && probe > 0) {
            for (let inner = probe - 1; inner >= 0 && probe - inner <= 2; inner--) if (headOf(list[inner].word)) { at = inner; break; }
            break;
          }
          if (list[probe].punct) break;
        }
        subject = phraseAt(list, at);
        break;
      }
    }
    hits.push({ index, negative, passive, verb, subject });
  }
  return hits;
}

/** By-agents of a clause (by the committee; by a member of the committee); by leave or by motion are not agents. */
function byAgents(list: Token[]): HolderPhrase[] {
  const out: HolderPhrase[] = [];
  list.forEach((token, index) => {
    if (token.word !== "by") return;
    if (NOT_AGENT.has(list[index + 1]?.word ?? "")) return;
    for (let probe = index + 1; probe < list.length && probe - index <= 4; probe++) {
      if (list[probe].punct || list[probe].word === "of" && probe === index + 1) break;
      if (headOf(list[probe].word)) { out.push(phraseAt(list, probe)); break; }
    }
  });
  return out;
}

/** Holders and agents a span names: modal subjects of active clauses and by-agents. */
export function namedHolders(text: string): HolderPhrase[] {
  return clauses(text).flatMap((list) => [
    ...modalHits(list).filter((hit) => !hit.passive && hit.subject).map((hit) => hit.subject as HolderPhrase),
    ...byAgents(list),
  ]);
}

/** Holders of affirmative clauses in served text: active modal subjects and passive by-agents, not under negation. */
export function affirmativeHolders(text: string): HolderPhrase[] {
  return clauses(text).flatMap((list) => modalHits(list).filter((hit) => !hit.negative).flatMap((hit) => hit.passive ? byAgents(list) : hit.subject ? [hit.subject] : []));
}

/** Every served holder of modal clauses, affirmative or negated. */
function servedHolders(text: string): HolderPhrase[] {
  return clauses(text).flatMap((list) => modalHits(list).flatMap((hit) => hit.passive ? byAgents(list) : hit.subject ? [hit.subject] : []));
}

/** A crude verb stem shared by inflections: remove, removed, removing; refer, referred. */
export function verbStem(word: string): string {
  let value = String(word ?? "").toLowerCase();
  value = value.replace(/(?:ing|ed|es|s)$/, "");
  if (/([b-df-hj-np-tv-z])\1$/.test(value)) value = value.slice(0, -1);
  return value.replace(/e$/, "");
}

function clauseHasVerb(list: Token[], stem: string): boolean {
  return list.some((token) => !token.punct && verbStem(token.word) === stem);
}

/** The holder and act verb a question asks about (Can a member ...? May the committee of the whole House ...?). */
export function askedHolderAct(question: string): { holder: HolderPhrase | null; act: string | null } {
  const list = tokens(question);
  if (!["can", "may", "could", "might", "does", "do", "did", "is", "are", "must", "should", "will", "would", "shall"].includes(list[0]?.word ?? "")) return { holder: null, act: null };
  for (let index = 1; index < Math.min(list.length, 7); index++) {
    if (list[index].punct) break;
    if (!headOf(list[index].word)) continue;
    const holder = phraseAt(list, index);
    let after = index + 1;
    if (list[after]?.word === "of") {
      after++;
      while (after < list.length && after - index <= 5 && !list[after].punct) {
        const word = list[after].word;
        after++;
        if (COMPLEMENT_ENDS.has(word) || headOf(word)) break;
      }
    }
    while (list[after] && ["be", "able", "entitled", "permitted", "allowed", "to", "ever", "also"].includes(list[after].word)) {
      if (list[after].word === "be" && /(?:ed|en)$/.test(list[after + 1]?.word ?? "")) return { holder: null, act: null };
      after++;
    }
    const act = list[after] && !list[after].punct ? list[after].word : null;
    return { holder, act };
  }
  return { holder: null, act: null };
}

type Served = { kind: Qc1ItemKind; index: number; item: Qc1Item };

function itemList(draft: Qc1Draft, kind: Qc1ItemKind): Qc1Item[] {
  return kind === "claim" ? draft.claims : kind === "qualification" ? draft.qualifications : draft.partials;
}

function servedItems(draft: Qc1Draft, verified: VerifiedDraft): Served[] {
  return verified.items.filter((verdict) => verdict.ok).map((verdict) => {
    const item = itemList(draft, verdict.kind)[verdict.index];
    if (!item) throw new Error("item_missing");
    return { kind: verdict.kind, index: verdict.index, item };
  });
}

function spans(item: Qc1Item): string[] {
  return [item.evidence_span, ...(item.second ? [item.second.evidence_span] : [])];
}

/** Lead-in paragraphs of a pin: for (2)(a), the text of paragraph (2) up to its first sub-item. */
function leadIn(unit: VerifierUnit | undefined, pin: string): string {
  if (!unit || typeof unit.sectionContent !== "string") throw new Error("unit_text_missing");
  const groups = String(pin ?? "").replace(/\s+/g, "").match(/\([0-9A-Za-z]{1,6}\)/g) ?? [];
  if (groups.length < 2) return "";
  const lines = unit.sectionContent.split("\n").map((line) => line.trim()).filter(Boolean);
  const out: string[] = [];
  let from = 0;
  for (const group of groups.slice(0, -1)) {
    const at = lines.findIndex((line, index) => index >= from && line.startsWith(group));
    if (at < 0) break;
    out.push(lines[at]);
    from = at + 1;
  }
  return out.join("\n");
}

const LIMITERS: ReadonlyArray<{ name: string; span: RegExp; carry: RegExp }> = [
  { name: "course_of_duties", span: /\bin the course of (?:their|his|her|its) duties\b/i, carry: /\bcourse of (?:their|his|her|its) duties\b|\bin (?:performing|carrying out|the performance of) (?:their|his|her|its) duties\b/i },
  { name: "agreement_of_committee", span: /\bwith the (?:agreement|consent) of the committee\b/i, carry: /\b(?:agreement|consent) of the committee\b|\bcommittee\u0027?s? (?:agreement|consent)\b|\bif the committee agrees\b/i },
  { name: "by_leave", span: /\bby leave\b/i, carry: /\bleave\b/i },
  { name: "notice", span: /\bnotice\b/i, carry: /\bnotice\b/i },
  { name: "subject_to", span: /\bsubject (?:always )?to\b/i, carry: /\bsubject (?:always )?to\b/i },
  { name: "only", span: /\bonly\b/i, carry: /\b(?:only|solely|exclusively)\b/i },
  { name: "until", span: /\buntil\b/i, carry: /\buntil\b/i },
];

const EXPRESS = /\b(?:only|solely|exclusively|no other)\b|\b(?:may|must|shall)\s+not\b|\bcannot\b|\bno\s+(?:[a-z]+\s+){1,3}may\b|\bnot\b[^.;:]*\bunless\b|\bexcept\b/i;
const ALLOCATION = /\bbelongs?\s+to\b|\breserved\s+for\b|\brather\b|\binstead\b|\b(?:is|are)\s+for\b|\b(?:is|are)\s+a\s+matter\s+for\b|\bby\s+the\s+[a-z]+(?:\s+[a-z]+)?\s+itself\b/i;
const ONLY_FRONT = /\b(?:only|solely|exclusively)\s+((?:the|a|an)\s+)?([a-z][a-z\u0027-]*(?:\s+[a-z][a-z\u0027-]*){0,4}?)\s+(?:may|can|must|shall|is\s+able\s+to|has\s+the\s+power\s+to)\b/gi;

/** Holder, limiter and exclusivity checks in order; the first failure is returned, or null. Throws on unreadable input. */
export function rowHolderCode(draft: Qc1Draft, verified: VerifiedDraft, pack: readonly VerifierUnit[], question: string): string | null {
  const byKey = new Map(pack.map((unit) => [unit.sectionId, unit]));
  const served = servedItems(draft, verified);
  const bottom = draft.bottom_line;
  const servedText = [bottom, ...served.map((entry) => entry.item.claim)].join("\n");

  // 1. Widened: affirmative served holders must stay inside the holder or agent set of the span and its lead-in.
  const union: HolderPhrase[] = [];
  for (const entry of served) {
    const named = [...spans(entry.item), leadIn(byKey.get(entry.item.unit_id), entry.item.leaf_id)].flatMap(namedHolders);
    if (named.length === 0) continue;
    union.push(...named);
    for (const holder of affirmativeHolders(entry.item.claim)) if (!named.some((other) => within(holder, other))) return HOLDER_WIDENED;
  }
  if (union.length > 0) for (const holder of affirmativeHolders(bottom)) if (!union.some((other) => within(holder, other))) return HOLDER_WIDENED;

  // 2. Shift: a served holder other than the asked holder needs (i) a span conferring the asked act on it and
  // (ii) an express answer for the asked holder in the Bottom line.
  const asked = askedHolderAct(question);
  if (asked.holder) {
    const shifted = [bottom, ...served.map((entry) => entry.item.claim)].flatMap(servedHolders).filter((holder) => !sameHolder(holder, asked.holder as HolderPhrase));
    if (shifted.length > 0) {
      if (!asked.act) return HOLDER_SHIFT_NONEXPRESS;
      const stem = verbStem(asked.act);
      const spanClauses = served.flatMap((entry) => spans(entry.item)).flatMap(clauses);
      const confers = (holder: HolderPhrase) => spanClauses.some((list) => clauseHasVerb(list, stem) && modalHits(list).some((hit) => !hit.negative &&
        (hit.passive ? byAgents(list).some((agent) => sameHolder(agent, holder)) : hit.subject !== null && sameHolder(hit.subject, holder))));
      const express = clauses(bottom).some((list) => modalHits(list).some((hit) => hit.subject !== null && !hit.passive && sameHolder(hit.subject, asked.holder as HolderPhrase) && hit.verb !== null && verbStem(hit.verb) === stem));
      if (!express || !shifted.every(confers)) return HOLDER_SHIFT_NONEXPRESS;
    }
  }

  // 3. Limiters: each listed limiter in a verified span must appear in some served text of the row.
  const spanText = served.flatMap((entry) => spans(entry.item)).join("\n");
  for (const limiter of LIMITERS) if (limiter.span.test(spanText) && !limiter.carry.test(servedText)) return LIMITER_DROPPED;

  // 4. Exclusivity: an allocation-negative or only-H Bottom line needs an express term in a verified span clause
  // that holds the allocated holder or the act verb.
  const allocated: HolderPhrase[] = [];
  let actStem: string | null = asked.act ? verbStem(asked.act) : null;
  let shaped = false;
  if (asked.holder) {
    for (const list of clauses(bottom)) {
      for (const hit of modalHits(list)) {
        if (!hit.negative || hit.passive || !hit.subject || !sameHolder(hit.subject, asked.holder)) continue;
        if (!actStem && hit.verb) actStem = verbStem(hit.verb);
        const others = servedHolders(bottom).filter((holder) => !sameHolder(holder, asked.holder as HolderPhrase));
        const mentioned = clauses(bottom).flatMap((inner) => inner.map((token, index) => headOf(token.word) ? phraseAt(inner, index) : null)).filter((holder): holder is HolderPhrase => holder !== null && !sameHolder(holder, asked.holder as HolderPhrase));
        if (others.length > 0 || (ALLOCATION.test(bottom) && mentioned.length > 0)) { shaped = true; allocated.push(...others, ...(ALLOCATION.test(bottom) ? mentioned : [])); }
      }
    }
  }
  for (const match of bottom.matchAll(ONLY_FRONT)) {
    const list = tokens(match[2]);
    let at = -1;
    list.forEach((token, index) => { if (headOf(token.word)) at = index; });
    if (at < 0) continue;
    shaped = true;
    allocated.push(phraseAt(list, at));
  }
  if (shaped) {
    const spanClauses = served.flatMap((entry) => spans(entry.item)).flatMap((text) => text.split(/(?<=[.;:])\s+|\n+/));
    const supported = spanClauses.some((clause) => {
      if (!EXPRESS.test(clause)) return false;
      const list = tokens(clause);
      const holds = list.some((token, index) => headOf(token.word) !== null && allocated.some((holder) => sameHolder(phraseAt(list, index), holder)));
      return holds || (actStem !== null && clauseHasVerb(list, actStem));
    });
    if (!supported) return EXCLUSIVITY_UNSUPPORTED;
  }
  return null;
}
