import { rulingNumber } from "@/lib/procedural-mechanisms";
import { pointerBulletFor } from "@/lib/procedural-reasoning";
import { pointerTargetsFor, srFlags, statusEntries } from "@/lib/authority-instrument";
import { SOFT_NOTE_PATTERN } from "@/lib/open-order/authority-strings";

const SUBSTANTIVE = new Set(["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"]);
const BEST = "Best authorities to inspect or cite:";
const SO_REF = String.raw`SO\s*\d+|standing\s+orders?\b|SOs?\b`;
const RULING_REF = String.raw`(?:speakers?[’']?\s+)?rulings?`;
const ADVERB = String.raw`really|strictly|legally|ever|actually|truly|formally|generally|necessarily|at\s+all|in\s+any\s+way|by\s+any\s+means|in\s+practice|as\s+a\s+matter\s+of\s+law`;
const SUBJECTION = String.raw`subject(?:\s*,?\s*(?:${ADVERB}))*\s*,?\s*to|bound\s+by|subordinate\s+to|governed\s+by`;
const INVERSION_VERB = String.raw`override|overrides|overrode|overridden|prevailed\s+over|prevail(?:s)?\s+over|supersede(?:s|d)?|tak(?:e|es|ing)\s+precedence\s+over|took\s+precedence\s+over|have\s+precedence\s+over|has\s+precedence\s+over|trump(?:s|ed)?|(?:is|are|was|were)\s+binding\s+over|win(?:s)?\s+over|won\s+over|outrank(?:s|ed)?|have\s+priority\s+over|has\s+priority\s+over|tak(?:e|es|ing)\s+priority\s+over|took\s+priority\s+over|beat|beats|rank(?:s)?\s+above|came\s+before|comes\s+before|come\s+before|sat\s+above|sits\s+above|sit\s+above|(?:is|are|was|were)\s+paramount(?:\s+(?:over|to))?|have\s+paramountcy\s+over|has\s+paramountcy\s+over|(?:is|are|was|were)\s+superior\s+to|free\s+of|free\s+from|exempt\s+from|stood\s+above|stands\s+above|stand\s+above|displace(?:s|d)?`;
const INVERSION_B_VERB = String.raw`(?:are|is)\s+subject\s+to|(?:are|is)\s+subordinate\s+to|(?:are|is)\s+bound\s+by|yield(?:s|ed)?\s+to|give(?:s)?\s+way\s+to|(?:are|is|were|was|be)\s+overridden\s+by|(?:are|is|were|was|be)\s+superseded\s+by|(?:are|is|were|was)\s+trumped\s+by|(?:are|is|were|was|be)\s+displaced\s+by`;
const INVERSION_A_SOURCE = String.raw`\b(?:${RULING_REF})\b[^.\n]{0,80}?\b(?:${INVERSION_VERB})\b[^.\n]{0,80}?\b(?:${SO_REF})`;
const INVERSION_B_SOURCE = String.raw`\b(?:${SO_REF})\b[^.\n]{0,80}?\b(?:${INVERSION_B_VERB})\b[^.\n]{0,40}?\b(?:${RULING_REF})`;
const CONTROL_VERB = String.raw`control(?:s)?`;
const CONTROL_SOURCE = String.raw`\b(?:${RULING_REF})\b[^.\n]{0,40}?\bcontrol(?:s)?\s+(?:the\s+)?(?:${SO_REF})`;
const GIVE_WAY_VERB = String.raw`give(?:s)?\s+way`;
const GIVE_WAY_SOURCE = String.raw`\b(?:standing\s+orders?\b|SOs?\b)[^.\n]{0,60}?\bgive(?:s)?\s+way\b`;
const SO_DENIES_VERB = String.raw`override|overrides|prevailed\s+over|prevail(?:s)?\s+over|bind|binds`;
const SO_DENIES_SOURCE = String.raw`\b(?:${SO_REF})\b[^.\n]{0,50}?\b(?:${SO_DENIES_VERB})\b[^.\n]{0,40}?\b(?:${RULING_REF})`;
const RULING_PASSIVE_VERB = String.raw`(?:are|is|were|was|be)\s+overridden\s+by`;
const RULING_PASSIVE_SOURCE = String.raw`\b(?:${RULING_REF})\b[^.\n]{0,40}?\b(?:${RULING_PASSIVE_VERB})\b[^.\n]{0,40}?\b(?:${SO_REF})`;
const AUXILIARY = String.raw`be|being|been|are|is|was|were|do|does|did|can|could|will|would|may|might|must|should`;
const NEGATOR = String.raw`\bnot\b|\bnever\b|\bcannot\b|\bcan't\b|\bneither\b|\bnor\b|\bno\b|\b(?:in|by)\s+no\s+[a-z]+\b|\bno\s+longer\b|aren't|isn't|wasn't|weren't|don't|doesn't|didn't|won't|shouldn't|couldn't|wouldn't|mustn't|\bnot\s+even(?:\s+speakers?'?)?\s+rulings?\b|\bunable\s+to\b`;
const OUTER_DENIAL = /\b(?:not true that|n't true that|false that|not the case that)\s*$/i;
const ASIDE_NOT = /(?:\bor|\bthan|\bas)\s+not$/i;
const DIRECT_UNDER = /\b(?:rules?|requirements?|procedure|limit|anything|what\s+is\s+required)\s+(?:under|per)\s+(?:the\s+)?$/i;

const TOPIC_RELATION = /\b(?:overr(?:ide|ides|idden|iding|ode)|bind(?:s|ing)?|bound|govern(?:s|ed|ing)?|control(?:s|led|ling)?|constrain(?:s|ed|ing)?|limit(?:s|ed|ing)?|restrict(?:s|ed|ing)?|prevail(?:s|ed|ing)?|supersed(?:e|es|ed|ing)|displac(?:e|es|ed|ing)|trump(?:s|ed|ing)?|outrank(?:s|ed|ing)?|subject(?:s|ed|ing)?|subordinat(?:e|es|ed|ing)|superior|precedence|priorit(?:y|ies)|paramount|above|before|free|exempt(?:s|ed|ing)?|yield(?:s|ed|ing)?|rank(?:s|ed|ing)?|independent|immune)\b|\bgiv(?:e|es|en)\s+way\b|\bgave\s+way\b|\bneed\s+not\s+follow\b|\bunder\s+no\s+obligation\b/i;

/** Fail closed: a line that names a ruling, the Standing Orders, and a relation is withheld whole. */
export function topicRelation(line: string): boolean {
  const text = line.replace(/[\u2018\u2019\u02BC]/g, "'");
  const ruling = /\brulings?\b/i.test(text) || /\b\d{1,4}\/\d{1,4}\b/.test(text);
  if (!ruling) return false;
  const standingOrder = /\bstanding\s+orders?\b/i.test(text) || /\bSOs?\b/.test(text) || /\bSO\s*\d+/.test(text);
  if (!standingOrder) return false;
  return TOPIC_RELATION.test(text);
}

function verbIsNegated(line: string, verbAt: number): boolean {
  let rest = line.slice(Math.max(0, verbAt - 140), verbAt).replace(/[\s,;]+$/g, "");
  const modifier = new RegExp(String.raw`\b(?:${ADVERB}|${AUXILIARY}|even|or)\b\s*$`, "i");
  for (let step = 0; step < 16; step += 1) {
    const next = rest.replace(modifier, "").replace(/[\s,;]+$/g, "");
    if (next === rest) break;
    rest = next;
  }
  if (ASIDE_NOT.test(rest)) return false;
  if (new RegExp(String.raw`(?:${NEGATOR})$`, "i").test(rest)) return true;
  return /\b(?:nothing|none|no)\b(?:\s+(?:in|of|the|a|an|standing|orders?|order|sos?|so))+\s*$/i.test(rest);
}

function spanBindsNegator(line: string, matchIndex: number, span: string, verbSource: string): boolean {
  const verb = span.match(new RegExp(String.raw`\b(?:${verbSource})\b`, "i"));
  if (!verb || verb.index === undefined) return false;
  return verbIsNegated(line, matchIndex + verb.index);
}

/** A capitalised Committee, or a bare "committee", names the select committee. A hyphen or "by committee" does not. */
function excludesAsCommittee(line: string, end: number): boolean {
  const rest = line.slice(end);
  const match = /^(\s+)([Cc]ommittee)(?!-)/.exec(rest);
  if (!match) return false;
  const after = rest.slice(match[0].length);
  if (/^[A-Za-z0-9_]/.test(after)) return false;
  if (/^\s+by\b/i.test(after)) return false;
  return true;
}

function hidesStandingOrder(line: string, at: number): boolean {
  const before = line.slice(Math.max(0, at - 80), at);
  if (/unlike\s+(?:the\s+)?$/i.test(before)) return true;
  if (!/(?:under|per)\s+(?:the\s+)?$/i.test(before)) return false;
  if (DIRECT_UNDER.test(before)) return false;
  return true;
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

type BracketSpan = { start: number; end: number };

function bracketSpans(line: string): BracketSpan[] {
  return [...line.matchAll(/\[[^\]]*\]/g)].map((match) => {
    const start = match.index ?? 0;
    return { start, end: start + match[0].length };
  });
}

/** Brackets stay in the text. Only the marks become spaces, so a citation is still visible to the match. */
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

/**
 * A bracket is a trailing citation, not the verb's object, when it sits in an
 * adjunct after a comma, in a coordinated citation list after a real complement,
 * or after the clause already named a Standing Order.
 */
function bracketIsTrailingCitation(line: string, host: BracketSpan, spans: BracketSpan[]): boolean {
  const before = line.slice(0, host.start);
  const comma = before.lastIndexOf(",");
  if (comma >= 0 && /[A-Za-z]/.test(before.slice(comma + 1))) return true;
  const cluster = citationCluster(line, spans, host);
  const lead = line.slice(0, (cluster[0] ?? host).start);
  const after = line.slice(cluster[cluster.length - 1]?.end ?? host.end);
  const final = !/[A-Za-z]/.test(after);
  if (final && new RegExp(String.raw`\b(?:${SO_REF})\b`, "i").test(lead)) return true;
  if (cluster.length < 2 || !/[A-Za-z]/.test(lead)) return false;
  return !new RegExp(String.raw`(?:${INVERSION_VERB}|${SUBJECTION}|give(?:s)?\s+way|yield(?:s|ed)?\s+to)$`, "i").test(lead.trimEnd());
}

function soIsTrailingCitation(original: string, at: number): boolean {
  const spans = bracketSpans(original);
  const host = spans.find((span) => at > span.start && at < span.end - 1);
  return host ? bracketIsTrailingCitation(original, host, spans) : false;
}

/** Hide a Standing Orders Committee name so a later real Standing Orders reference can still match. */
function maskCommittee(line: string): string {
  return line.replace(/\bstanding\s+orders?\b/gi, (token: string, offset: number) => {
    return excludesAsCommittee(line, offset + token.length) ? " ".repeat(token.length) : token;
  });
}

function quotedRefutation(line: string, start: number, span: string): boolean {
  if (!/\bis\s+(?:wrong|false|incorrect|mistaken)\b/i.test(line)) return false;
  const before = line.slice(Math.max(0, start - 48), start);
  const after = line.slice(start + span.length, start + span.length + 48);
  return /['"“‘]/.test(before) && /['"”’]/.test(after);
}

const PASSIVE_PARTICIPLE = /^(?:superseded|trumped|outranked|displaced|overridden)$/i;
const PASSIVE_BY_SO = new RegExp(String.raw`^(?:\s*,\s*by\s+design\s*,)?\s+by\s+(?:the\s+)?(?:${SO_REF})`, "i");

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

function blocksPattern(line: string, source: string, verbSource: string, original: string, whenNegated = false, take: (span: string) => boolean = () => true): boolean {
  return [...line.matchAll(new RegExp(source, "gi"))].some((match) => {
    if (!take(match[0])) return false;
    const index = match.index ?? 0;
    if (!spanCitesStandingOrders(line, match[0], index, original)) return false;
    if (quotedRefutation(line, index, match[0])) return false;
    const negated = spanBindsNegator(line, index, match[0], verbSource) || /\bbinds?\s+no\s+rulings?\b/i.test(match[0]);
    const before = line.slice(0, index);
    if (OUTER_DENIAL.test(before)) return negated;
    return whenNegated ? negated : !negated;
  });
}

function blocksInversion(line: string): boolean {
  const original = line.replace(/[\u2018\u2019\u02BC]/g, "'");
  const folded = maskCommittee(openBrackets(original));
  return blocksForward(folded, original)
    || blocksPattern(folded, INVERSION_B_SOURCE, INVERSION_B_VERB, original)
    || blocksPattern(folded, CONTROL_SOURCE, CONTROL_VERB, original)
    || blocksPattern(folded, GIVE_WAY_SOURCE, GIVE_WAY_VERB, original)
    || blocksPattern(folded, SO_DENIES_SOURCE, SO_DENIES_VERB, original, true)
    || blocksPattern(folded, RULING_PASSIVE_SOURCE, RULING_PASSIVE_VERB, original, true)
    || rulingsUnbound(folded, original);
}

function blocksForward(line: string, original: string): boolean {
  const verbRe = new RegExp(String.raw`\b(?:${INVERSION_VERB})\b`, "i");
  return [...line.matchAll(new RegExp(INVERSION_A_SOURCE, "gi"))].some((match) => {
    const index = match.index ?? 0;
    if (!spanCitesStandingOrders(line, match[0], index, original)) return false;
    if (quotedRefutation(line, index, match[0])) return false;
    const verb = match[0].match(verbRe);
    if (!verb || verb.index === undefined) return false;
    const verbAt = index + verb.index;
    const after = match[0].slice(verb.index + verb[0].length);
    const passive = PASSIVE_PARTICIPLE.test(verb[0]) && PASSIVE_BY_SO.test(after);
    const negated = verbIsNegated(line, verbAt);
    if (OUTER_DENIAL.test(line.slice(0, index))) return negated;
    if (passive) return negated;
    return !negated;
  });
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
      if (so) {
        revokedProvisionPatterns.push(new RegExp(String.raw`\b(?:so|s\.?\s*o\.?|standing\s+orders?)\s+${so[1]}\b`, "i"));
      } else {
        revokedProvisionPatterns.push(new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
      }
    }
  }
  return revokedProvisionPatterns.some((pattern) => pattern.test(text));
}

/** A model line about ruling 111/1, or one that puts a revoked Standing Order back in force. */
export function isModelNoteToDrop(line: string): boolean {
  const normalised = normaliseModelNote(line);
  const prose = normalised.replace(/\[[^\]]*\]/g, " ");
  if (/\b111\/1\b/.test(prose)) return true;
  const folded = normalised.toLowerCase();
  if (/\b(?:continues\s+to\s+apply|has\s+not\s+been\s+revoked|still\s+governs|is\s+still\s+current|remains\s+operative|was\s+never\s+revoked)\b/.test(folded) && mentionsRevokedProvision(folded)) {
    return true;
  }
  if (/\b(?:not|no longer)\s+(?:still\s+)?(?:in\s+force|applies)\b/.test(folded)) return false;
  return /\b(?:still\s+in\s+force|is\s+in\s+force|still\s+applies|remains\s+in\s+force)\b/.test(folded)
    && mentionsRevokedProvision(folded);
}
const PARENT_LABEL = /^(SO\s+\d+[A-Z]*|Appendix\s+[A-F]\s+cl\s+\d+[A-Z]*)/i;

export type HierarchyEdit = { kind: "hierarchy_inversion" | "revoked_basis" | "model_note_removed"; line: string };

export function stripModelNotes(text: string): { text: string; edits: HierarchyEdit[] } {
  const edits: HierarchyEdit[] = [];
  const kept = text.split("\n").filter((line) => {
    const trimmed = line.trim();
    if (!isModelNoteToDrop(trimmed) && !SOFT_NOTE_PATTERN.test(normaliseModelNote(trimmed))) return true;
    edits.push({ kind: "model_note_removed", line: trimmed });
    return false;
  });
  return { text: kept.join("\n"), edits };
}
export type HierarchyCap = "hierarchy_inversion" | "sr_only_basis" | "revoked_basis";

type GuardAuthority = { citationLabel: string; documentCorpus: string; heading?: string | null; path?: string[] };

function brackets(line: string): string[] {
  return [...line.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1].trim());
}

function rulingLabels(line: string): string[] {
  const labels: string[] = [];
  for (const token of brackets(line)) {
    const ruling = rulingNumber(token);
    if (ruling && !labels.includes(ruling)) labels.push(ruling);
  }
  return labels;
}

function isPointerBullet(line: string): boolean {
  return /^-\s*\[[^\]]+\]/.test(line.trim());
}

function citesParent(line: string, target: string): boolean {
  const wanted = target.match(PARENT_LABEL)?.[1] ?? target;
  return brackets(line).some((token) => {
    const parent = token.match(PARENT_LABEL)?.[1];
    return parent?.toLowerCase() === wanted.toLowerCase() || token.toLowerCase() === target.toLowerCase();
  });
}

function officialPointer(line: string, authorities: readonly GuardAuthority[]): boolean {
  const trimmed = line.trim();
  return authorities.some((authority) => pointerBulletFor(authority) === trimmed);
}

export function applyHierarchyGuard(input: {
  text: string;
  authorities: readonly GuardAuthority[];
  question: string;
}): { text: string; edits: HierarchyEdit[]; caps: HierarchyCap[] } {
  void input.question;
  const edits: HierarchyEdit[] = [];
  const caps: HierarchyCap[] = [];
  const kept: string[] = [];
  let section = "";
  const hasGoverning = input.authorities.some((authority) => authority.documentCorpus !== "speakers_rulings");
  for (const line of input.text.split("\n")) {
    const trimmed = line.trim();
    if (
      trimmed === "Bottom line:" || trimmed === "What this means:" || trimmed === "Your options:"
      || trimmed === "Risks or constraints:" || trimmed === BEST
    ) {
      section = trimmed;
      kept.push(line);
      continue;
    }
    if (officialPointer(line, input.authorities)) {
      kept.push(line);
      continue;
    }
    if (isModelNoteToDrop(trimmed) || SOFT_NOTE_PATTERN.test(normaliseModelNote(trimmed))) {
      edits.push({ kind: "model_note_removed", line: trimmed });
      continue;
    }
    if (topicRelation(line) || blocksInversion(line)) {
      edits.push({ kind: "hierarchy_inversion", line: trimmed });
      if (!caps.includes("hierarchy_inversion")) caps.push("hierarchy_inversion");
      continue;
    }
    const substantive = SUBSTANTIVE.has(section) || section === BEST;
    if (substantive && section !== "" && !(isPointerBullet(trimmed) && rulingLabels(trimmed).length === 0)) {
      let removed = false;
      for (const ruling of rulingLabels(line)) {
        const flags = srFlags(ruling);
        if (flags.length === 0) continue;
        const targets = pointerTargetsFor(ruling);
        const covered = flags.every((flag) => flag.kind === "revoked_no_pointer")
          ? false
          : flags.every((flag) => flag.kind === "revoked" && targets.some((target) => citesParent(line, target)));
        if (!covered) {
          edits.push({ kind: "revoked_basis", line: trimmed });
          if (!caps.includes("revoked_basis")) caps.push("revoked_basis");
          removed = true;
          break;
        }
      }
      if (removed) continue;
    }
    if ((section === "Bottom line:" || section === "What this means:") && hasGoverning) {
      const rulings = rulingLabels(line);
      const cited = brackets(line);
      if (rulings.length > 0 && cited.length === rulings.length && !caps.includes("sr_only_basis")) {
        caps.push("sr_only_basis");
      }
    }
    kept.push(line);
  }
  return { text: kept.join("\n"), edits, caps };
}
