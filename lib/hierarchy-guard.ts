import { statusEntries } from "@/lib/authority-instrument";
import { SOFT_NOTE_PATTERN } from "@/lib/open-order/authority-strings";

// Approved by the project owner, 29 Nov 2026. Do not edit it.
export const HIERARCHY_FALLBACK_SENTENCE =
  "Speakers' rulings interpret and apply the Standing Orders; they do not override them.";

const ADVERB = String.raw`really|strictly|legally|ever|actually|truly|formally|generally|necessarily|quickly|directly|clearly|at\s+all|in\s+any\s+way|by\s+any\s+means|in\s+practice|strictly\s+speaking|as\s+a\s+matter\s+of\s+law`;
const AUXILIARY = String.raw`be|being|been|are|is|was|were|do|does|did|can|could|will|would|may|might|must|should|have|has|having`;
const NEGATOR = String.raw`\bnot\b|\bnever\b|\bcannot\b|\bcan't\b|\bneither\b|\bnor\b|\bno\s+longer\b|\bnot\s+able\s+to\b|\bnot\s+meant\s+to\b|\bno\s+power\s+to\b|\black\s+any\b|aren't|isn't|wasn't|weren't|don't|doesn't|didn't|won't|shouldn't|couldn't|wouldn't|mustn't|\bnot\s+even(?:\s+speakers?'?)?\s+rulings?\b|\bunable\s+to\b`;
const ASIDE_NOT = /(?:\bor|\bthan|\bas)\s+not$/i;
const OUTER_DENIAL = /\b(?:not true that|n't true that|false that|not the case that|nobody\s+(?:argues|claims)\s+that)\s*$/i;
const SO_REF = String.raw`S\.O\.\s*\d+|S\.O\.s|SO\s*\d+|standing\s+orders?\b|SOs?\b`;
const RULING_REF = String.raw`(?:speakers?[’']?\s+)?rulings?`;
const SUBJECTION = String.raw`subject(?:\s*,?\s*(?:${ADVERB}))*\s*,?\s*to|bound\s+by|subordinate\s+to|governed\s+by`;
const INVERSION_VERB = String.raw`override|overrides|overrode|overridden|prevailed\s+over|prevail(?:s)?\s+over|supersede(?:s|d)?|tak(?:e|es|ing)\s+precedence\s+over|took\s+precedence\s+over|have\s+precedence\s+over|has\s+precedence\s+over|trump(?:s|ed)?|(?:is|are|was|were)\s+binding\s+over|win(?:s)?\s+over|won\s+over|outrank(?:s|ed)?|have\s+priority\s+over|has\s+priority\s+over|tak(?:e|es|ing)\s+priority\s+over|took\s+priority\s+over|beat|beats|rank(?:s)?\s+above|came\s+before|comes\s+before|come\s+before|sat\s+above|sits\s+above|sit\s+above|(?:is|are|was|were)\s+paramount(?:\s+(?:over|to))?|have\s+paramountcy\s+over|has\s+paramountcy\s+over|(?:is|are|was|were)\s+superior\s+to|free\s+of|free\s+from|exempt\s+from|stood\s+above|stands\s+above|stand\s+above`;
const INVERSION_B_VERB = String.raw`(?:are|is)\s+subject\s+to|(?:are|is)\s+subordinate\s+to|(?:are|is)\s+bound\s+by|yield(?:s|ed)?\s+to|give(?:s)?\s+way\s+to|(?:are|is|were|was|be)\s+overridden\s+by|(?:are|is|were|was|be)\s+superseded\s+by|(?:are|is|were|was)\s+trumped\s+by`;
const INVERSION_A_SOURCE = String.raw`\b(?:${RULING_REF})\b[^.\n]{0,80}?\b(?:${INVERSION_VERB})\b[^.\n]{0,80}?\b(?:${SO_REF})`;
const INVERSION_B_SOURCE = String.raw`\b(?:${SO_REF})\b[^.\n]{0,80}?\b(?:${INVERSION_B_VERB})\b[^.\n]{0,40}?\b(?:${RULING_REF})`;
const CONTROL_VERB = String.raw`control(?:s)?`;
const CONTROL_SOURCE = String.raw`\b(?:${RULING_REF})\b[^.\n]{0,40}?\bcontrol(?:s)?\s+(?:the\s+)?(?:${SO_REF})`;
const GIVE_WAY_VERB = String.raw`give(?:s)?\s+way`;
const GIVE_WAY_SOURCE = String.raw`\b(?:standing\s+orders?\b|SOs?\b|S\.O\.s)[^.\n]{0,60}?\bgive(?:s)?\s+way\b`;
const SO_DENIES_VERB = String.raw`override|overrides|prevailed\s+over|prevail(?:s)?\s+over|bind|binds`;
const SO_DENIES_SOURCE = String.raw`\b(?:${SO_REF})\b[^.\n]{0,50}?\b(?:${SO_DENIES_VERB})\b[^.\n]{0,40}?\b(?:${RULING_REF})`;
const RULING_PASSIVE_VERB = String.raw`(?:are|is|were|was|be)\s+overridden\s+by`;
const RULING_PASSIVE_SOURCE = String.raw`\b(?:${RULING_REF})\b[^.\n]{0,40}?\b(?:${RULING_PASSIVE_VERB})\s+(?:the\s+)?(?:${SO_REF})`;
const DIRECT_UNDER = /\b(?:rules?|requirements?|procedure|limit|anything|what\s+is\s+required)\s+(?:under|per)\s+(?:the\s+)?$/i;
const CORE_VERB = String.raw`overrul(?:e|es|ed|ing)|overr(?:ide|ides|ode|idden|iding)|prevail(?:s|ed)?\s+over|(?:take|takes|taking|took|have|has|having)\s+precedence\s+over|precedence\s+over|supersed(?:e|es|ed|ing)|outrank(?:s|ed|ing)?|trump(?:s|ed|ing)?`;
const EPISTEMIC = /\b(?:might|perhaps|arguably|possibly|apparently|seemingly|allegedly)\b|\bit\s+(?:may|could)\s+be\s+that\b|\bsome\s+argue\b/i;
const NEGATION_MARK = /\b(?:not|never|no|none|neither|nor|cannot|can't|false|incorrect|wrong|mistaken|misconception|nobody|nothing|without|lack|unable)\b|n't/i;
const AFFIRMING = /\b(?:there(?:'s| is| can be)\s+)?no\s+(?:doubt|question)(?:\s+that)?\b|\bwithout\s+(?:question|doubt)\b|\b(?:no\s+one|no-one|nobody)\s+(?:disputes|denies|questions)(?:\s+that)?\b/gi;
const ACTOR = String.raw`(?:speakers?'?\s+)?rulings?|precedents?|(?:the\s+)?(?:speaker|speakers|chair)(?:'s|')\s+decisions?|\d{1,4}\/\d{1,4}`;
const PASSIVE_PARTICIPLE = /^(?:superseded|trumped|outranked|overridden)$/i;
const PASSIVE_BY_SO = new RegExp(String.raw`^(?:\s*,\s*by\s+design\s*,)?\s+by\s+(?:the\s+)?(?:${SO_REF})`, "i");

function normalised(line: string): string {
  return line.replace(/[\u2018\u2019\u02BC]/g, "'");
}

function verbIsNegated(line: string, verbAt: number): boolean {
  const window = line.slice(Math.max(0, verbAt - 180), verbAt);
  if (/\b(?:not|never|cannot|can't|no\s+longer|not\s+able\s+to|unable\s+to)\b[^.\n]{0,60}\b(?:or|and)\s*$/i.test(window.replace(/[\s,;]+$/g, ""))) return true;
  let rest = window.replace(/[\s,;]+$/g, "");
  const modifier = new RegExp(String.raw`\b(?:${ADVERB}|${AUXILIARY}|even|or|themselves|itself)\b\s*$`, "i");
  for (let step = 0; step < 16; step += 1) {
    const withoutCommaSet = rest.replace(/,\s*[^,]+,\s*$/, "").replace(/[\s,;]+$/g, "");
    if (withoutCommaSet !== rest) {
      rest = withoutCommaSet;
      continue;
    }
    const next = rest.replace(modifier, "").replace(/[\s,;]+$/g, "");
    if (next === rest) break;
    rest = next;
  }
  if (ASIDE_NOT.test(rest)) return false;
  if (OUTER_DENIAL.test(rest)) return true;
  if (new RegExp(String.raw`(?:${NEGATOR})$`, "i").test(rest)) return true;
  if (/\bno\s+rulings?\s*$/i.test(rest)) return true;
  if (/\bnone\s+of\s+(?:the\s+)?rulings?\s*$/i.test(rest)) return true;
  if (/\bnot\s+a\s+single\s+ruling\s*$/i.test(rest)) return true;
  return /\b(?:nothing|none|no)\b(?:\s+(?:in|of|the|a|an|standing|orders?|order|sos?|so))+\s*$/i.test(rest);
}

function spanBindsNegator(line: string, matchIndex: number, span: string, verbSource: string): boolean {
  const verb = span.match(new RegExp(String.raw`\b(?:${verbSource})\b`, "i"));
  if (!verb || verb.index === undefined) return false;
  return verbIsNegated(line, matchIndex + verb.index);
}

function excludesAsCommittee(line: string, end: number): boolean {
  const rest = line.slice(end);
  const match = /^[\s,]*[-–—(]?\s*([Cc]ommittee)\b(?!-)/.exec(rest);
  if (!match) return false;
  const after = rest.slice(match[0].length);
  if (/^[A-Za-z0-9_]/.test(after)) return false;
  if (/^\s+by\b/i.test(after)) return false;
  return true;
}

function hidesStandingOrder(line: string, at: number): boolean {
  const before = line.slice(Math.max(0, at - 80), at);
  if (/unlike\s+(?:the\s+)?$/i.test(before)) return true;
  if (/(?:^|\s)(?:on|set\s+by)\s+(?:the\s+)?$/i.test(before)) return true;
  if (!/(?:under|per)\s+(?:the\s+)?$/i.test(before)) return false;
  if (DIRECT_UNDER.test(before)) return false;
  return true;
}

type BracketSpan = { start: number; end: number };

function bracketSpans(line: string): BracketSpan[] {
  return [...line.matchAll(/\[[^\]]*\]/g)].map((match) => {
    const start = match.index ?? 0;
    return { start, end: start + match[0].length };
  });
}

function openBrackets(line: string): string {
  return line.replace(/[[\]]/g, " ");
}

function citationCluster(line: string, spans: BracketSpan[], host: BracketSpan): BracketSpan[] {
  const group = [host];
  let grew = true;
  while (grew) {
    grew = false;
    for (const span of spans) {
      if (group.some((item) => item.start === span.start)) continue;
      const joined = group.some((item) => {
        const between = span.start >= item.end ? line.slice(item.end, span.start) : line.slice(span.end, item.start);
        return /^(?:\s|,|;|and\b|or\b)*$/i.test(between);
      });
      if (!joined) continue;
      group.push(span);
      grew = true;
    }
  }
  return group.sort((left, right) => left.start - right.start);
}

function bracketIsTrailingCitation(line: string, host: BracketSpan, spans: BracketSpan[]): boolean {
  const before = line.slice(0, host.start);
  const comma = before.lastIndexOf(",");
  if (comma >= 0 && /[A-Za-z]/.test(before.slice(comma + 1))) return true;
  const cluster = citationCluster(line, spans, host);
  const lead = line.slice(0, (cluster[0] ?? host).start);
  const after = line.slice(cluster[cluster.length - 1]?.end ?? host.end);
  const final = !/[A-Za-z]/.test(after);
  if (final && new RegExp(String.raw`\b(?:${SO_REF})\b`, "i").test(lead)) return true;
  if (final && /[A-Za-z]/.test(lead) && !new RegExp(String.raw`(?:${INVERSION_VERB}|${SUBJECTION}|give(?:s)?\s+way|yield(?:s|ed)?\s+to)$`, "i").test(lead.trim())) return true;
  if (cluster.length < 2 || !/[A-Za-z]/.test(lead)) return false;
  return !new RegExp(String.raw`(?:${INVERSION_VERB}|${SUBJECTION}|give(?:s)?\s+way|yield(?:s|ed)?\s+to)$`, "i").test(lead.trimEnd());
}

function soIsTrailingCitation(original: string, at: number): boolean {
  const spans = bracketSpans(original);
  const host = spans.find((span) => at > span.start && at < span.end - 1);
  return host ? bracketIsTrailingCitation(original, host, spans) : false;
}

function spanCitesStandingOrders(line: string, span: string, spanAt: number, original: string): boolean {
  const pattern = new RegExp(String.raw`\b(?:${SO_REF})`, "gi");
  for (const match of span.matchAll(pattern)) {
    const at = spanAt + (match.index ?? 0);
    const token = match[0];
    if (soIsTrailingCitation(original, at)) continue;
    if (hidesStandingOrder(line, at)) continue;
    if (/^standing\s+orders?\b/i.test(token) && excludesAsCommittee(line, at + token.length)) continue;
    return true;
  }
  return false;
}

function maskCommittee(line: string): string {
  return line.replace(/\bstanding\s+orders?\b/gi, (token: string, offset: number) => {
    return excludesAsCommittee(line, offset + token.length) ? " ".repeat(token.length) : token;
  });
}

function spanQuoted(line: string, start: number, span: string): boolean {
  if (!/\bis\s+(?:wrong|false|incorrect|mistaken)\b/i.test(line)) return false;
  const before = line.slice(Math.max(0, start - 48), start);
  const after = line.slice(start + span.length, start + span.length + 48);
  return /['"“‘]/.test(before) && /['"”’]/.test(after);
}

function soGovernedIn(line: string, start: number, end: number, original: string): boolean {
  const tail = line.slice(start, end);
  const pattern = new RegExp(String.raw`\b(?:${SO_REF})`, "gi");
  for (const match of tail.matchAll(pattern)) {
    const at = start + (match.index ?? 0);
    if (soIsTrailingCitation(original, at)) continue;
    if (hidesStandingOrder(line, at)) continue;
    if (/^standing\s+orders?\b/i.test(match[0]) && excludesAsCommittee(line, at + match[0].length)) continue;
    return true;
  }
  return false;
}

function rulingsUnbound(line: string, original: string): boolean {
  const source = new RegExp(String.raw`\b(?:${RULING_REF})\b[^.\n]{0,140}?\b(?:${SUBJECTION})\b`, "gi");
  for (const match of line.matchAll(source)) {
    const at = match.index ?? 0;
    const verb = /\b(?:subject|bound|subordinate|governed)\b/i.exec(match[0]);
    if (!verb || verb.index === undefined) continue;
    if (!verbIsNegated(line, at + verb.index)) continue;
    const rawTail = line.slice(at + match[0].length, at + match[0].length + 100);
    const cut = rawTail.split(/\bbut\b/i)[0]?.split(/,\s*only\b/i)[0] ?? "";
    if (soGovernedIn(line, at + match[0].length, at + match[0].length + cut.length, original)) return true;
  }
  return false;
}

function blocksPattern(line: string, source: string, verbSource: string, original: string, whenNegated = false): boolean {
  return [...line.matchAll(new RegExp(source, "gi"))].some((match) => {
    const index = match.index ?? 0;
    if (!spanCitesStandingOrders(line, match[0], index, original)) return false;
    if (spanQuoted(line, index, match[0])) return false;
    const wayTail = line.slice(index + match[0].length, index + match[0].length + 16);
    if (/\bgive(?:s)?\s+way\s+to\s+nothing\b/i.test(`${match[0]}${wayTail}`)) return false;
    const negated = spanBindsNegator(line, index, match[0], verbSource) || /\bbinds?\s+no\s+rulings?\b/i.test(match[0]);
    const before = line.slice(0, index);
    if (OUTER_DENIAL.test(before)) return negated;
    return whenNegated ? negated : !negated;
  });
}

function blocksForward(line: string, original: string): boolean {
  const verbRe = new RegExp(String.raw`\b(?:${INVERSION_VERB})\b`, "i");
  return [...line.matchAll(new RegExp(INVERSION_A_SOURCE, "gi"))].some((match) => {
    const index = match.index ?? 0;
    if (!spanCitesStandingOrders(line, match[0], index, original)) return false;
    if (spanQuoted(line, index, match[0])) return false;
    const verb = match[0].match(verbRe);
    if (!verb || verb.index === undefined) return false;
    const verbAt = index + verb.index;
    const after = match[0].slice(verb.index + verb[0].length);
    const passive = PASSIVE_PARTICIPLE.test(verb[0]) && PASSIVE_BY_SO.test(after);
    const negated = clauseNegated(line, verbAt);
    if (insideQuotes(original, verbAt)) return false;
    if (hedged(line, verbAt) && !corePredicate(verb[0])) return false;
    if (OUTER_DENIAL.test(line.slice(0, index))) return negated;
    if (claimCalledWrong(original, verbAt)) return negated;
    if (passive) return negated;
    return !negated;
  });
}

/** r10 lexical patterns. A hit is swapped for the approved sentence; the answer is not withheld. */
export function blocksInversion(line: string): boolean {
  const original = normalised(line);
  const folded = maskCommittee(openBrackets(original));
  return blocksForward(folded, original)
    || blocksPattern(folded, INVERSION_B_SOURCE, INVERSION_B_VERB, original)
    || blocksPattern(folded, CONTROL_SOURCE, CONTROL_VERB, original)
    || blocksPattern(folded, GIVE_WAY_SOURCE, GIVE_WAY_VERB, original)
    || blocksPattern(folded, SO_DENIES_SOURCE, SO_DENIES_VERB, original, true)
    || blocksPattern(folded, RULING_PASSIVE_SOURCE, RULING_PASSIVE_VERB, original, true)
    || rulingsUnbound(folded, original);
}

function quotedRefutation(line: string, verbAt: number): boolean {
  if (!/\bis\s+(?:wrong|false|incorrect|mistaken)\b/i.test(line)) return false;
  const opens = line.slice(0, verbAt).match(/['"“‘]/g)?.length ?? 0;
  return opens % 2 === 1;
}

function actorBefore(line: string, index: number): boolean {
  return new RegExp(String.raw`\b(?:${ACTOR})\b`, "i").test(line.slice(0, index));
}

function soHead(rest: string): number {
  const adjective = String.raw`(?:(?!by\b|of\b|to\b|for\b|from\b|with\b|and\b|or\b|not\b|than\b|over\b|set\b|under\b|per\b)[A-Za-z]+\s+){0,2}`;
  const determiner = String.raw`the|these|those|this|that|its|any|every|all|an|a`;
  const patterns = [
    new RegExp(String.raw`^(?:${determiner})\s+${adjective}standing\s+orders?\b`, "i"),
    new RegExp(String.raw`^${adjective}standing\s+orders?\b`, "i"),
    new RegExp(String.raw`^(?:${determiner})\s+${adjective}SOs?\b`),
    /^SOs?\b/,
    new RegExp(String.raw`^(?:${determiner})\s+S\.O\.s\b`),
    /^S\.O\.s\b/,
    new RegExp(String.raw`^(?:${determiner})\s+S\.O\.\s*\d+\b`),
    /^S\.O\.\s*\d+\b/,
    /^SO\s*\d+\b/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(rest);
    if (match) return match[0].length;
  }
  return 0;
}

function standingOrderObject(after: string): boolean {
  let cursor = after;
  let modifiers = 0;
  for (let step = 0; step < 8; step += 1) {
    cursor = cursor.replace(/^\s+/, "");
    const commaSet = /^,\s*[^,]+,/.exec(cursor);
    if (commaSet) {
      cursor = cursor.slice(commaSet[0].length);
      continue;
    }
    const under = /^(?:under|per)\s+(?:S\.O\.\s*\d+|S\.O\.s\b|SO\s*\d+|SOs?\b)/.exec(cursor);
    if (under) {
      cursor = cursor.slice(under[0].length);
      continue;
    }
    const pronoun = /^(?:them|it|these|those|him|her|this|that)\b/i.exec(cursor);
    if (pronoun) {
      cursor = cursor.slice(pronoun[0].length);
      continue;
    }
    const adverb = new RegExp(String.raw`^(?:${ADVERB})\b`, "i").exec(cursor);
    if (adverb) {
      cursor = cursor.slice(adverb[0].length);
      continue;
    }
    if (modifiers < 3) {
      const short = /^(?:very|quite|rather|just|even|only|also|still|now|simply|merely|always|often|usually|[A-Za-z]+ly)\b/i.exec(cursor);
      if (short) {
        cursor = cursor.slice(short[0].length);
        modifiers += 1;
        continue;
      }
    }
    break;
  }
  const head = soHead(cursor.replace(/^\s+/, ""));
  if (head === 0) return false;
  return !/^\s+committee\b/i.test(cursor.replace(/^\s+/, "").slice(head));
}

function soIsSubject(line: string, verbAt: number): boolean {
  if (actorBefore(line, verbAt)) return false;
  const before = line.slice(0, verbAt).replace(/\bstanding\s+orders?\s+committee\b/gi, " ");
  return new RegExp(String.raw`\b(?:${SO_REF})\b`, "i").test(before);
}

function actorObject(after: string): boolean {
  return new RegExp(String.raw`^\s+(?:a|an|the\s+)?(?:(?:speakers?'?\s+)?rulings?|precedents?|(?:speaker|speakers|chair)(?:'s|')\s+decisions?|\d{1,4}\/\d{1,4})\b`, "i").test(after);
}

function pronounSubject(line: string, index: number): boolean {
  return /\b(?:they|these|those)\b/i.test(line.slice(Math.max(0, index - 40), index));
}

function passiveByActor(after: string): boolean {
  return /^\s+by\s+(?:a|an|the\s+)?(?:(?:speakers?'?\s+)?rulings?|precedents?|(?:speaker|speakers|chair)(?:'s|')\s+decisions?)\b/i.test(after);
}

function insideQuotes(line: string, index: number): boolean {
  const before = line.slice(0, index)
    .replace(/[A-Za-z]['’][A-Za-z]/g, "AaA")
    .replace(/[A-Za-z]['’](?=\s|$)/g, "A");
  const marks = before.match(/['"“”‘’]/g);
  return (marks?.length ?? 0) % 2 === 1;
}

function corePredicate(verb: string): boolean {
  return new RegExp(String.raw`^(?:${CORE_VERB})$`, "i").test(verb);
}

function hedged(line: string, verbAt: number): boolean {
  return EPISTEMIC.test(line.slice(Math.max(0, verbAt - 48), verbAt));
}

function clauseNegated(line: string, verbAt: number): boolean {
  if (verbIsNegated(line, verbAt)) return true;
  const prior = line.slice(0, verbAt);
  const clause = (prior.split(/\b(?:but|although|though|while)\b|[.;]/i).pop() ?? prior)
    .replace(AFFIRMING, " ")
    .replace(/\b(?:or|than|as)\s+not\b/gi, " ")
    .replace(/\bnot true that\b/gi, " ")
    .replace(/\bnobody\s+(?:argues|claims)\s+that\b/gi, " ");
  return /\b(?:not|never|cannot|can't|no|none|neither|nor|n't|without|hardly|scarcely|barely)\b/i.test(clause);
}

function denialBefore(line: string, index: number): boolean {
  return /\b(?:not true that|n't true that|false that|not the case that|nobody\s+(?:argues|claims)\s+that)\b/i.test(line.slice(0, index));
}

function claimCalledWrong(line: string, verbAt: number): boolean {
  return /\b(?:claim|statement)\s+that\b/i.test(line.slice(0, verbAt))
    && /\bis\s+(?:wrong|false|incorrect|mistaken)\b/i.test(line);
}

/**
 * A core hierarchy inversion. Negated forward claims stay. Negated reverse claims,
 * where the Standing Orders are said not to prevail over a ruling, are inversions.
 * Bracket characters are left as written.
 */
const RULING_SUBJECT = String.raw`(?:not\s+even\s+|no\s+)?(?:speakers?'\s+)?(?:(?:a|an|the)\s+)?rulings?`;
const SO_OBJECT = String.raw`(?:(?:the|these|those|current)\s+)?(?:standing\s+orders?|SOs?|S\.O\.(?:s|\s*\d+)|SO\s*\d+)`;
const NEG_SLOT = String.raw`(?:(?:do|does|did|must|should|could|can|will|would|may|might|are|is)\s+)?(?:not|never)|(?:are|is)\s+unable\s+to|cannot(?:\s+and\s+do\s+not)?|can't(?:\s+and\s+do\s+not)?|shouldn't|don't|doesn't|won't|mustn't`;

const CITATION_BRACKET = /^\[(?:SO\s+\d+[A-Z]?(?:\(\d+\))?|\d{1,4}\/\d{1,4})\]$/i;

/** Allowed form, then only a period and genuine SO or ruling citations. */
function allowedBody(line: string): string {
  let text = normalised(withoutMarker(line)).trim();
  let previous = "";
  while (text !== previous) {
    previous = text;
    const bracket = text.match(/\s*(\[[^\]]*\])$/);
    if (bracket && CITATION_BRACKET.test(bracket[1] ?? "")) {
      text = text.slice(0, bracket.index).trimEnd();
      continue;
    }
    if (text.endsWith(".")) text = text.slice(0, -1).trimEnd();
  }
  return text;
}

function citesSo2(line: string): boolean {
  return /\[\s*SO\s*2\s*\]/i.test(line);
}

/** Ruling subject, negation, core verb, Standing Orders, optional trailing citations, and nothing else. */
function allowedRulingNegation(line: string): boolean {
  const bare = allowedBody(line);
  const withNegation = new RegExp(
    String.raw`^(?:${RULING_SUBJECT})\s+(?:${NEG_SLOT})\s+(?:ever\s+|even\s+)?(?:${CORE_VERB})\s+${SO_OBJECT}$`,
    "i",
  );
  if (withNegation.test(bare)) return true;
  const leading = new RegExp(
    String.raw`^(?:not\s+even\s+|no\s+)(?:speakers?'\s+)?rulings?\s+(?:${CORE_VERB})\s+${SO_OBJECT}$`,
    "i",
  );
  return leading.test(bare);
}

/** Standing Orders as subject, a ruling as object, with nothing else on the line. */
function allowedReversed(line: string): boolean {
  const bare = allowedBody(line);
  const positive = new RegExp(
    String.raw`^(?:the\s+)?(?:standing\s+orders?|SOs?|S\.O\.s)\s+(?:${CORE_VERB})\s+(?:(?:the\s+|a\s+|an\s+)?(?:speakers?'\s+)?rulings?|precedents?)$`,
    "i",
  );
  return positive.test(bare);
}

function allowedHierarchyLine(line: string): boolean {
  const body = allowedBody(line);
  const sentence = HIERARCHY_FALLBACK_SENTENCE.replace(/\.$/, "");
  if (body === HIERARCHY_FALLBACK_SENTENCE || body === sentence) return true;
  return allowedRulingNegation(line) || allowedReversed(line);
}

function rulingObject(after: string): boolean {
  return /^\s+(?:by\s+)?(?:(?:a|an|the|speakers?')\s+)?(?:rulings?|precedents?)\b/i.test(after);
}

/** Standing Orders as subject, a negation, and a ruling as object. */
function negatedOrdersGovernRuling(line: string): boolean {
  const text = normalised(line);
  if (!NEGATION_MARK.test(text)) return false;
  const verb = new RegExp(String.raw`\b(?:${CORE_VERB}|subordinat(?:e|es|ed|ing)\s+to)\b`, "gi");
  for (const match of text.matchAll(verb)) {
    const at = match.index ?? 0;
    if (insideQuotes(text, at)) continue;
    const before = text.slice(0, at);
    if (!new RegExp(String.raw`\b(?:standing\s+orders?\b|SOs?\b|S\.O\.s|SO\s*\d+)`, "i").test(before)) continue;
    if (rulingObject(text.slice(at + match[0].length))) return true;
  }
  return false;
}

function soIsObject(after: string): boolean {
  const rest = after.replace(/^\s+(?:to|over|than)\s+/i, " ");
  return standingOrderObject(rest);
}

/** A ruling (not a member, the House, or another ruling) governs the Standing Orders. */
function rulingGovernsOrders(line: string): boolean {
  const text = normalised(line);
  const verb = new RegExp(String.raw`\b(?:${CORE_VERB}|subordinat(?:e|es|ed|ing)\s+to)\b`, "gi");
  for (const match of text.matchAll(verb)) {
    const at = match.index ?? 0;
    if (insideQuotes(text, at)) continue;
    const before = text.slice(0, at);
    if (!new RegExp(String.raw`\b(?:speakers?'\s+)?rulings?\b`, "i").test(before)) continue;
    if (soIsObject(text.slice(at + match[0].length))) return true;
  }
  return false;
}

function ordersGovernRuling(line: string): boolean {
  const text = normalised(line);
  const verb = new RegExp(String.raw`\b(?:${CORE_VERB})\b`, "gi");
  for (const match of text.matchAll(verb)) {
    const at = match.index ?? 0;
    if (insideQuotes(text, at)) continue;
    const before = text.slice(0, at);
    if (!new RegExp(String.raw`\b(?:standing\s+orders?\b|SOs?\b|S\.O\.s)`, "i").test(before)) continue;
    if (new RegExp(String.raw`^\s+(?:(?:speakers?'\s+)?rulings?|a\s+ruling|precedents?)\b`, "i").test(text.slice(at + match[0].length))) return true;
  }
  return false;
}

function outerDenial(line: string): boolean {
  return /\b(?:it\s+is\s+(?:not\s+true|false|incorrect|wrong\s+to\s+say|a\s+misconception|not\s+a\s+misconception)\s+that|not\s+true\s+that)\b/i.test(normalised(line));
}

/** Denial around a ruling-to-Standing-Orders line swaps, except the structural correct forms. */
function polarityFlip(line: string): boolean {
  if (allowedHierarchyLine(line)) return false;
  const text = normalised(withoutMarker(line)).trim();
  if (text.startsWith(HIERARCHY_FALLBACK_SENTENCE) && text.length > HIERARCHY_FALLBACK_SENTENCE.length) return true;
  if (!NEGATION_MARK.test(text)) return false;
  if (rulingGovernsOrders(text)) return true;
  if (outerDenial(text) && ordersGovernRuling(text)) return true;
  return negatedOrdersGovernRuling(text);
}

export function topicRelation(line: string): boolean {
  const text = normalised(line);
  if (polarityFlip(text)) return true;
  const verb = new RegExp(String.raw`\b(?:${CORE_VERB})\b`, "gi");
  for (const match of text.matchAll(verb)) {
    const at = match.index ?? 0;
    if (quotedRefutation(text, at) || insideQuotes(text, at)) continue;
    const after = text.slice(at + match[0].length);
    const negated = clauseNegated(text, at);
    const denied = denialBefore(text, at) || claimCalledWrong(text, at);
    if (denied && !negated) continue;
    const effective = denied ? false : negated;
    const subject = actorBefore(text, at) || pronounSubject(text, at);
    if (subject && standingOrderObject(after) && !effective) return true;
    if (soIsSubject(text, at) && actorObject(after) && effective) return true;
    if (soIsSubject(text, at) && passiveByActor(after) && !effective) return true;
  }
  const authority = /\b(?:primacy|supremacy|(?:higher|superior)\s+authority)\s+(?:over|than|to)\b/gi;
  for (const match of text.matchAll(authority)) {
    const at = match.index ?? 0;
    if (quotedRefutation(text, at) || denialBefore(text, at) || verbIsNegated(text, at)) continue;
    if (actorBefore(text, at) && standingOrderObject(text.slice(at + match[0].length))) return true;
  }
  const ofOver = /\b(?:supremacy|primacy)\s+of\s+(.{1,50}?)\s+over\s+(.{1,40}?)(?=[.,;]|$)/gi;
  for (const match of text.matchAll(ofOver)) {
    const at = match.index ?? 0;
    if (quotedRefutation(text, at) || denialBefore(text, at)) continue;
    const left = match[1] ?? "";
    const right = match[2] ?? "";
    const leftActor = new RegExp(String.raw`\b(?:${ACTOR})\b`, "i").test(left);
    const rightOrder = standingOrderObject(` ${right}`);
    const leftOrder = standingOrderObject(` ${left}`);
    const rightActor = new RegExp(String.raw`\b(?:${ACTOR})\b`, "i").test(right);
    if (leftActor && rightOrder && !verbIsNegated(text, at)) return true;
    if (leftOrder && rightActor && verbIsNegated(text, at)) return true;
  }
  const subordinate = /\bsubordinat(?:e|es|ed|ing)\s+to\b/gi;
  for (const match of text.matchAll(subordinate)) {
    const at = match.index ?? 0;
    if (quotedRefutation(text, at)) continue;
    const after = text.slice(at + match[0].length, at + match[0].length + 48);
    const negated = verbIsNegated(text, at);
    const denied = denialBefore(text, at);
    if (denied && !negated) continue;
    const effective = denied ? false : negated;
    if (soIsSubject(text, at) && /\brulings?\b|\bprecedents?\b/i.test(after) && !effective) return true;
    if ((actorBefore(text, at) || pronounSubject(text, at)) && standingOrderObject(after) && effective) return true;
  }
  if (laterClause(text)) return true;
  return false;
}

/** A later clause can put rulings above the Standing Orders after a semicolon or "and". */
function laterClause(line: string): boolean {
  const parts = line.split(/\s*(?:;|\band\b)\s*/i);
  if (parts.length < 2) return false;
  let ordersNamed = false;
  let actorSeen = false;
  for (const part of parts) {
    const verb = part.match(new RegExp(String.raw`\b(?:${CORE_VERB})\b`, "i"));
    if (verb && verb.index !== undefined) {
      const at = verb.index;
      const after = part.slice(at + verb[0].length);
      const pronounObject = /^\s+(?:them|it)\b/i.test(after);
      const continued = actorSeen && part.slice(0, at).trim() === "";
      if ((standingOrderObject(after) || (ordersNamed && pronounObject))
        && !verbIsNegated(part, at)
        && !quotedRefutation(part, at)
        && (actorBefore(part, at) || pronounSubject(part, at) || continued)) return true;
    }
    if (new RegExp(String.raw`\b(?:${SO_REF})\b`, "i").test(part)) ordersNamed = true;
    if (actorBefore(part, part.length) || pronounSubject(part, part.length)) actorSeen = true;
  }
  return false;
}

/** Join a bracket that splits a word. Citation brackets such as [SO 2] stay in place. */
function joinSplitTokens(line: string): string {
  let text = line;
  let previous = "";
  while (text !== previous) {
    previous = text;
    text = text.replace(/([A-Za-z])\[(?=[A-Za-z])/g, "$1").replace(/([A-Za-z])\](?=[A-Za-z])/g, "$1");
  }
  return text.replace(/([A-Za-z])\](?=\s|$|[.,;:!?])/g, "$1");
}

export function topicRelationFires(line: string): boolean {
  return topicRelation(line) || topicRelation(joinSplitTokens(line));
}

/** List markers, emphasis, case and apostrophes, before a model-note match. */
export function normaliseModelNote(line: string): string {
  let text = line.trim().replace(/[\u2018\u2019\u02BC]/g, "'");
  text = text.replace(/\*\*/g, "");
  text = text.replace(/(^|\s)_([^_\n]+?)_(?=\s|$)/g, "$1$2");
  let previous = "";
  while (text !== previous) {
    previous = text;
    text = text.replace(/^(?:[-*•]\s+|\d+\.\s+)/, "").trim();
  }
  return text;
}

let revokedProvisionPatterns: RegExp[] | null = null;
function mentionsRevokedProvision(text: string): boolean {
  if (!revokedProvisionPatterns) {
    revokedProvisionPatterns = [];
    for (const [label, entry] of Object.entries(statusEntries())) {
      if (entry.status !== "revoked") continue;
      const so = label.match(/^SO\s+(\d+[A-Z]*)/i);
      if (so) revokedProvisionPatterns.push(new RegExp(String.raw`\b(?:so|s\.?\s*o\.?|standing\s+orders?)\s+${so[1]}\b`, "i"));
      else revokedProvisionPatterns.push(new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
    }
  }
  return revokedProvisionPatterns.some((pattern) => pattern.test(text));
}

/** A model line about ruling 111/1, or one that puts a revoked Standing Order back in force. */
export function isModelNoteToDrop(line: string): boolean {
  const normalisedNote = normaliseModelNote(line);
  const prose = normalisedNote.replace(/\[[^\]]*\]/g, " ");
  if (/\b111\/1\b/.test(prose)) return true;
  const folded = normalisedNote.toLowerCase();
  if (/\b(?:continues\s+to\s+apply|has\s+not\s+been\s+revoked|still\s+governs|is\s+still\s+current|remains\s+operative|was\s+never\s+revoked)\b/.test(folded) && mentionsRevokedProvision(folded)) {
    return true;
  }
  if (/\b(?:not|no longer)\s+(?:still\s+)?(?:in\s+force|applies)\b/.test(folded)) return false;
  return /\b(?:still\s+in\s+force|is\s+in\s+force|still\s+applies|remains\s+in\s+force)\b/.test(folded)
    && mentionsRevokedProvision(folded);
}

export function stripModelNotes(text: string): { text: string; removed: string[] } {
  const removed: string[] = [];
  const kept = text.split("\n").filter((line) => {
    const trimmed = line.trim();
    if (!isModelNoteToDrop(trimmed) && !SOFT_NOTE_PATTERN.test(normaliseModelNote(trimmed))) return true;
    removed.push(trimmed);
    return false;
  });
  return { text: kept.join("\n"), removed };
}

function approvedText(line: string): string {
  return `${HIERARCHY_FALLBACK_SENTENCE}${citesSo2(line) ? " [SO 2]" : ""}`;
}

function swappedLine(line: string): string {
  const lead = /^(\s*)([-*•]\s+|\d+\.\s+|\(\d+\)\s+)?/.exec(line);
  return `${lead?.[1] ?? ""}${lead?.[2] ?? ""}${approvedText(line)}`;
}

function withoutMarker(line: string): string {
  return line.replace(/^\s*(?:[-*•]\s+|\d+\.\s+|\(\d+\)\s+)?/, "");
}

function endsSentence(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.endsWith(":")) return true;
  return /[.!?]["'”’]?\s*$/.test(trimmed);
}

function carriesPredicate(line: string): boolean {
  return new RegExp(String.raw`\b(?:${CORE_VERB}|${INVERSION_VERB})\b`, "i").test(withoutMarker(line));
}

function lineFires(line: string, next: string): boolean {
  const checked = /standing\s+orders?\s*$/i.test(line) && /^\s*committee\b/i.test(next) ? `${line} Committee` : line;
  return topicRelationFires(checked) || blocksInversion(checked);
}

function leadingMarker(line: string): string {
  const lead = /^(\s*)([-*•]\s+|\d+\.\s+|\(\d+\)\s+)?/.exec(line);
  return `${lead?.[1] ?? ""}${lead?.[2] ?? ""}`;
}

function capitalise(text: string): string {
  return text.replace(/[A-Za-z]/, (letter) => letter.toUpperCase());
}

function thinRemainder(text: string): boolean {
  const words = text.replace(/\[[^\]]*\]/g, " ").replace(/[^A-Za-z\s]/g, " ").split(/\s+/).filter(Boolean);
  return words.filter((word) => !/^see$/i.test(word)).length === 0;
}

function remainderPasses(line: string): boolean {
  return !topicRelationFires(line) && !blocksInversion(line);
}

function isHierarchyLine(line: string): boolean {
  if (allowedHierarchyLine(line)) return true;
  return topicRelationFires(line) || blocksInversion(line);
}

/** A following line that judges or reasserts the hierarchy claim. A safe remainder is kept. */
function followingRefutation(line: string): { remainder: string } | "drop" | null {
  const marker = leadingMarker(line);
  const body = normalised(line.slice(marker.length)).trim().replace(/^no\s*,\s*/i, "");
  if (/^(?:in\s+(?:practice|fact|truth)|indeed)\s+they\s+do[.!]?$/i.test(body)) return "drop";
  if (/^(?:the\s+)?(?:view|claim|statement|argument)\s+that\b/i.test(body)
    && /\bis\s+(?:wrong|false|incorrect|mistaken|not\s+correct)\b/i.test(body)) return "drop";
  const head = /^(?:that(?:['’])?s|this(?:['’])?s|(?:that|this)\s+(?:(?:statement|view|argument|claim)\s+)?is)\s+(?:(?:really|simply|clearly|quite|just|plainly|only|still|actually|wholly|entirely)\s+)*(?:not\s+correct|only\s+true|wrong|false|incorrect|mistaken|contested|debated|disputed|untrue|erroneous|doubtful|questionable)\b/i.exec(body);
  if (!head) return null;
  const rest = body.slice(head[0].length).replace(/^(?:\s*\[[^\]]*\])+/, "").trim();
  const split = rest.match(/^(?:[:;—–-]|\.(?=\s+\S))\s*([\s\S]*)$/);
  if (!split) return "drop";
  const remainder = capitalise((split[1] ?? "").trim());
  if (remainder === "" || thinRemainder(remainder) || !remainderPasses(`${marker}${remainder}`)) return "drop";
  return { remainder: `${marker}${remainder}` };
}

/** Replace each offending line. A split claim is one swap, marker kept, partner removed. */
export function applyTopicGuard(text: string): { text: string; replaced: string[] } {
  const replaced: string[] = [];
  const source = text.split("\n");
  const drop = new Set<number>();
  const replacement = new Map<number, string>();
  const absorbFollowing = (after: number) => {
    let cursor = after;
    if (drop.has(cursor)) cursor += 1;
    const blanks: number[] = [];
    while (cursor < source.length && !(source[cursor] ?? "").trim()) {
      blanks.push(cursor);
      cursor += 1;
    }
    const line = source[cursor] ?? "";
    if (!line.trim() || drop.has(cursor) || replacement.has(cursor)) return;
    const verdict = followingRefutation(line);
    if (verdict === null) return;
    if (verdict === "drop") {
      drop.add(cursor);
      for (const blank of blanks) drop.add(blank);
      return;
    }
    source[cursor] = verdict.remainder;
  };
  const remember = (index: number, line: string) => {
    if (replacement.has(index) || drop.has(index)) return;
    replacement.set(index, swappedLine(line));
    replaced.push(line.trim());
    absorbFollowing(index + 1);
  };
  for (let index = 0; index < source.length - 1; index += 1) {
    const current = source[index] ?? "";
    const next = source[index + 1] ?? "";
    if (!current.trim() || !next.trim() || endsSentence(current)) continue;
    const joined = `${withoutMarker(current)} ${withoutMarker(next)}`;
    if (!topicRelationFires(joined) && !blocksInversion(joined)) continue;
    if (!carriesPredicate(current) && !carriesPredicate(next)) continue;
    const marker = leadingMarker(current) || leadingMarker(next);
    const cited = citesSo2(current) || citesSo2(next) ? " [SO 2]" : "";
    replacement.set(index, `${marker}${HIERARCHY_FALLBACK_SENTENCE}${cited}`);
    drop.add(index + 1);
    replaced.push(joined.trim());
    absorbFollowing(index + 1);
  }
  for (let index = 0; index < source.length; index += 1) {
    if (drop.has(index) || replacement.has(index)) continue;
    const line = source[index] ?? "";
    if (lineFires(line, source[index + 1] ?? "")) remember(index, line);
  }
  for (let index = 0; index < source.length; index += 1) {
    if (drop.has(index)) continue;
    const line = replacement.get(index) ?? source[index] ?? "";
    if (isHierarchyLine(line)) absorbFollowing(index + 1);
  }
  const lines = source.flatMap((line, index) => {
    if (drop.has(index)) return [];
    return [replacement.get(index) ?? line];
  });
  return { text: lines.join("\n"), replaced };
}
