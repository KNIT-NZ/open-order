/**
 * Governing-act grantee check. In memory only. No model call, no logging of
 * question text, answer text, provision text, operative quotes, or query hashes.
 * The v1 check is active only when OPEN_ORDER_P924_GOVERNING_CHECK is "1", or when
 * a caller passes an explicit boolean. OPEN_ORDER_GOVERNING_CHECK_V2 is read, never
 * written, and honours the deferred clause classes only when it is exactly "1" and
 * the v1 check is enabled. Any other v2 value leaves every output unchanged.
 * OPEN_ORDER_SITE3_UNGUARDED_SPAN is read, never written, and is active only when
 * it is exactly "1" and governing-check v2 is itself active.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import {
  GRANTEE_ACTOR_HEADS,
  granteeAskedActor,
  granteeClauseGrantees,
  granteeClauses,
  granteeFold,
  granteeGuard,
  granteeHeadMatches,
  granteeWords,
  stem,
  type GranteeClause,
  type GranteeHead,
} from "@/lib/procedural-mechanisms.js";
import { parseQuestionAct } from "@/lib/ai/question-act";
import rawParams from "./hybrid-retrieval-params.json";

export const GOVERNING_CHECK_ENV = "OPEN_ORDER_P924_GOVERNING_CHECK";
export const GOVERNING_CHECK_V2_ENV = "OPEN_ORDER_GOVERNING_CHECK_V2";
export const SITE3_UNGUARDED_SPAN_ENV = "OPEN_ORDER_SITE3_UNGUARDED_SPAN";
export const ATTEST_PARAMS_VERSION = "p924-attest-v2";
export const ATTEST_SCHEMA_TAG = "p924-attest-v2";

export type FormEnum =
  | "NAMED_ACTOR_MAY"
  | "NAMED_ACTOR_DUTY"
  | "SUBJECTLESS_PROHIBITION"
  | "PASSIVE_MAY"
  | "TIMING_DEFERRAL"
  | "SUBJECT_TO_COMPANION"
  | "NON_MODAL_OR_AMBIGUOUS";

export const V1_HONOURED_FORMS: ReadonlySet<FormEnum> = new Set<FormEnum>(["NAMED_ACTOR_MAY"]);

const V2_DEFERRED_FORMS: ReadonlySet<FormEnum> = new Set<FormEnum>([
  "NAMED_ACTOR_DUTY",
  "TIMING_DEFERRAL",
  "PASSIVE_MAY",
  "SUBJECTLESS_PROHIBITION",
]);

/** Asked-actor heads bound by a "person" prohibition, and by an agentless negative passive. */
const PERSON_CLASS_HEADS: ReadonlySet<string> = new Set([
  "member",
  "minister",
  "speaker",
  "chairperson",
  "clerk",
  "leader",
  "whip",
  "secretary",
  "officer",
  "convener",
  "petitioner",
]);

export type HybridGuardRejectionEnum =
  | "grantee_guard"
  | "power_granted_to_different_body"
  | "presiding_office"
  | "scope_mismatch"
  | "p924_fail_closed";

export type HybridRetrievalSmokeGuardExtension = {
  readonly guardRejectedCount: number;
  readonly guardReasons: readonly HybridGuardRejectionEnum[];
};

export type GoverningActAttestation = {
  readonly unitId: string;
  readonly clauseLocator: string;
  readonly formEnum: FormEnum;
  readonly predicateInputHash: string;
  readonly requiredQualifiers: readonly string[];
};

export type GranteeAttestationBundle = {
  readonly attestation: GoverningActAttestation;
  readonly clauseText: string;
  readonly paramsVersion: string;
  readonly verifyFields: {
    readonly actorInRule: string;
    readonly actionInRule: string;
    readonly forumInRule: string;
  };
};

export type AttestationUnit = {
  sectionId: string;
  sectionContent: string;
  heading?: string | null;
  path?: readonly string[] | null;
  documentCorpus?: string | null;
  citationLabel?: string | null;
};

export type GoverningCheckCandidate = {
  sectionId: string;
  sectionKey?: string;
  heading?: string | null;
  path?: readonly string[] | null;
  result?: {
    sectionId?: string;
    sectionKey?: string;
    heading?: string | null;
    path?: readonly string[] | null;
    sectionContent?: string;
  };
  sectionContent?: string;
};

export type GoverningCheckAssessment = {
  operativeRuleQuote: string;
  actorInRule: string | null;
  actionInRule: string | null;
  forumInRule: string | null;
  governsDirectly?: boolean;
  scopeMismatchReason?: string | null;
};

export type GoverningCheckParams = {
  schemaVersion: number;
  excerptCandidates?: boolean;
};

const GUARD_REASONS: ReadonlySet<string> = new Set([
  "grantee_guard",
  "power_granted_to_different_body",
  "presiding_office",
  "scope_mismatch",
  "p924_fail_closed",
]);

const SUBJECT_TO_LEAD = /^(?:\(\w{1,4}\)\s*)?subject\s+to\b/i;
const BM_MARKER = /^\(([0-9]+[A-Z]*|[a-z]{1,4})\)\s*/;
const BM_ROMAN = /^(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/;
const ARTICLES = /^(?:a|an|the)\s+/;
const OBJECT_SKIP = new Set([
  "the", "a", "an", "any", "this", "that", "these", "those", "of", "to", "for", "on", "in", "at", "by",
  "and", "or", "be", "is", "are", "its", "their",
]);
const OBJECT_STOP = new Set([
  "if", "unless", "when", "where", "until", "before", "after", "provided", "except", "despite",
  "subject", "with", "without", "only", "whenever", "although", "though", "notwithstanding",
]);
const QUALIFIER_RE = /\b(only\s+if|in\s+the\s+event\s+that|provided\s+that|provided\s+always|with\s+the\s+leave\s+of|with\s+the\s+agreement\s+of|with\s+the\s+consent\s+of|with\s+the\s+concurrence\s+of|with\s+the\s+approval\s+of|by\s+leave|except\s+when|except\s+where|except\s+as|except\s+if|whenever|unless|if|when|where|until|before|after|within|at\s+least|not\s+later\s+than|no\s+later\s+than|not\s+less\s+than|not\s+more\s+than|no\s+more\s+than)\b/gi;
const CONSEQUENCE_RE = /[,;]\s+and\s+(?:the|a|an)\b[^.]{0,120}?\b(?:must|shall|may)\b|[;]\s+(?:the|a|an)\b[^.]{0,120}?\b(?:must|shall|may)\b/i;

export function governingCheckEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[GOVERNING_CHECK_ENV] === "1";
}

/** True only for the exact value "1". Does not by itself enable the governing check. */
export function governingCheckV2Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[GOVERNING_CHECK_V2_ENV] === "1";
}

/** True only for the exact value "1". Does not by itself close an outside span. */
export function site3UnguardedSpanEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[SITE3_UNGUARDED_SPAN_ENV] === "1";
}

function governingCheckV2Active(env: NodeJS.ProcessEnv = process.env): boolean {
  return governingCheckV2Enabled(env) && governingCheckEnabled(env);
}

type V2Option = { v2?: boolean };

function v2On(explicit?: boolean, env: NodeJS.ProcessEnv = process.env): boolean {
  if (explicit === true) return true;
  if (explicit === false) return false;
  return governingCheckV2Active(env);
}

export function p924Normalize(text: string): string {
  return String(text ?? "").normalize("NFC").replace(/\s+/gu, " ").trim();
}

export function normToken(value: string): string {
  let text = p924Normalize(value).toLowerCase();
  let previous = "";
  while (text !== previous) {
    previous = text;
    text = text.replace(ARTICLES, "").trim();
  }
  return text;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function hashesEqual(left: string, right: string): boolean {
  const a = Buffer.from(String(left ?? ""), "utf8");
  const b = Buffer.from(String(right ?? ""), "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

function schemaVersionString(params?: { schemaVersion?: number }): string {
  const version = params?.schemaVersion ?? rawParams.schemaVersion;
  return String(version);
}

export function extractDistinctForumNouns(text: string): Set<"house" | "committee"> {
  const found = new Set<"house" | "committee">();
  const normalized = p924Normalize(text).toLowerCase();
  for (const match of normalized.matchAll(/\b(houses?|committees?)\b/g)) {
    const word = match[1] ?? "";
    if (word.startsWith("house")) found.add("house");
    else if (word.startsWith("committee")) found.add("committee");
  }
  return found;
}

function onlyForum(nouns: ReadonlySet<"house" | "committee">): "house" | "committee" | null {
  if (nouns.size !== 1) return null;
  if (nouns.has("house")) return "house";
  if (nouns.has("committee")) return "committee";
  return null;
}

export function resolveDetForum(
  clause: string,
  path: readonly string[],
  heading: string | null,
): "house" | "committee" | "UNSPECIFIED" {
  const inClause = extractDistinctForumNouns(clause);
  const clauseForum = onlyForum(inClause);
  if (clauseForum) return clauseForum;
  if (inClause.size > 1) return "UNSPECIFIED";
  const inMeta = extractDistinctForumNouns([heading ?? "", ...path].join(" "));
  return onlyForum(inMeta) ?? "UNSPECIFIED";
}

export function normForum(value: string): string {
  const token = normToken(value);
  if (token === "chamber") return "house";
  const nouns = extractDistinctForumNouns(token);
  const forum = onlyForum(nouns);
  if (forum) return forum;
  return token;
}

export function normVerb(value: string): string {
  const token = normToken(value);
  const first = token.split(" ").find((word) => word.length > 0) ?? "";
  return stem(first);
}

function bmMarkerLevel(marker: string, stack: ReadonlyArray<{ level: number }>): number {
  if (/^\d/.test(marker)) return 1;
  if (BM_ROMAN.test(marker) && stack.some((entry) => entry.level === 2)) return 3;
  return 2;
}

function splitOutsideQuotes(line: string): string[] {
  const parts: string[] = [];
  let inQuote = false;
  let start = 0;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === "\"") inQuote = !inQuote;
    else if (char === "\u201C") inQuote = true;
    else if (char === "\u201D") inQuote = false;
    else if (!inQuote && /[.!?]/.test(char) && /\s/.test(line[index + 1] ?? "") && /\S/.test(line.slice(index + 1))) {
      parts.push(line.slice(start, index + 1));
      start = index + 1;
    }
  }
  parts.push(line.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

type IndexedSentence = { path: string; index: number; text: string };

function stackPath(stack: ReadonlyArray<{ marker: string }>): string {
  if (stack.length === 0) return "_root";
  return stack.map((entry) => `(${entry.marker})`).join("");
}

export function indexClauseSentences(content: string): IndexedSentence[] {
  const counters = new Map<string, number>();
  const out: IndexedSentence[] = [];
  let stack: Array<{ level: number; marker: string }> = [];
  let blockPath = "";
  let blockLines: string[] = [];
  const flush = () => {
    if (!blockPath || blockLines.length === 0) return;
    const joined = blockLines.join(" ");
    const sentences = splitOutsideQuotes(joined);
    let next = counters.get(blockPath) ?? 0;
    for (const sentence of sentences) {
      out.push({ path: blockPath, index: next, text: sentence });
      next += 1;
    }
    counters.set(blockPath, next);
    blockLines = [];
  };
  for (const raw of String(content ?? "").replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const marker = BM_MARKER.exec(line);
    if (marker?.[1]) {
      const level = bmMarkerLevel(marker[1], stack);
      stack = [...stack.filter((entry) => entry.level < level), { level, marker: marker[1] }];
    } else if (stack.length === 0) {
      stack = [];
    }
    const path = stack.length === 0 ? "_root" : stackPath(stack);
    if (blockPath && path !== blockPath) flush();
    blockPath = path;
    blockLines.push(line);
  }
  flush();
  return out;
}

export function locateOperativeClause(content: string, quote: string, sectionKey: string): { locator: string; text: string } | null {
  const needle = p924Normalize(quote);
  if (!needle) return null;
  const indexed = indexClauseSentences(content);
  const hits = indexed.filter((sentence) => p924Normalize(sentence.text).includes(needle));
  if (hits.length > 1) return null;
  let hit = hits[0];
  if (leadItemCompositionActive()) {
    if (!hit) {
      const composed = indexed
        .map((sentence) => composeMayLeadItem(content, sentence))
        .filter((sentence): sentence is IndexedSentence => sentence !== null && p924Normalize(sentence.text).includes(needle));
      if (composed.length !== 1) return null;
      hit = composed[0];
    } else {
      hit = composeMayLeadItem(content, hit) ?? hit;
    }
  }
  if (!hit) return null;
  return { locator: `${sectionKey}#${hit.path}@s${hit.index}`, text: hit.text };
}

function leadItemCompositionActive(): boolean {
  return site3UnguardedSpanEnabled() && governingCheckV2Active();
}

function composeMayLeadItem(content: string, sentence: IndexedSentence): IndexedSentence | null {
  const parent = parentMarkerPath(sentence.path);
  if (!parent) return null;
  const lead = indexClauseSentences(content).find((item) => item.path === parent && isMayLead(item.text));
  if (!lead) return null;
  const itemBody = clauseBody(sentence.text);
  if (/\bmay\b/i.test(itemBody)) return null;
  return { path: sentence.path, index: sentence.index, text: `${clauseBody(lead.text)} ${itemBody}` };
}

function sentenceAtLocator(content: string, locator: string): IndexedSentence | null {
  const match = /^(.*)#(.*?)@s(\d+)$/.exec(locator);
  if (!match?.[2] || match[3] === undefined) return null;
  const path = match[2];
  const index = Number(match[3]);
  if (!Number.isInteger(index) || index < 0) return null;
  const hits = indexClauseSentences(content).filter((sentence) => sentence.path === path && sentence.index === index);
  return hits.length === 1 ? hits[0] : null;
}

function primaryText(sentence: string): string {
  const match = CONSEQUENCE_RE.exec(sentence);
  if (!match || match.index === undefined) return sentence.trim();
  return sentence.slice(0, match.index).trim();
}

function namedActorToken(clause: GranteeClause): string | null {
  if (clause.passive || clause.universal || clause.copula) return null;
  const grantees = granteeClauseGrantees(clause);
  if (!grantees || grantees.length !== 1) return null;
  const heads = grantees[0]?.heads ?? [];
  if (heads.length !== 1) return null;
  const head = heads[0];
  if (!head?.head || !GRANTEE_ACTOR_HEADS.has(head.head)) return null;
  const token = normToken([...head.pre, head.head].join(" "));
  return token || null;
}

function objectHead(after: string, verb: string): string {
  const words = p924Normalize(after).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const verbStem = stem(verb);
  let index = words.findIndex((word) => word === verb.toLowerCase() || stem(word) === verbStem);
  index = index < 0 ? 0 : index + 1;
  while (index < words.length && OBJECT_SKIP.has(words[index] ?? "")) index += 1;
  const word = words[index] ?? "";
  if (!word || OBJECT_STOP.has(word)) return "";
  return stem(word);
}

function isNamedMay(clause: GranteeClause): boolean {
  return clause.modal === "may" && !clause.negative && !clause.passive && !clause.copula && namedActorToken(clause) !== null && Boolean(clause.verbStem);
}

function isSubjectlessProhibition(clause: GranteeClause): boolean {
  if (clause.passive || clause.copula) return false;
  if (namedActorToken(clause) !== null) return false;
  if ((clause.byActors?.length ?? 0) > 0) return false;
  if (clause.universal) return true;
  return clause.negative === true && (clause.modal === "may" || clause.modal === "must");
}

function isAgentlessNegativePassive(clause: GranteeClause): boolean {
  return clause.modal === "may" && clause.passive && clause.negative && (clause.byActors?.length ?? 0) === 0;
}

const TIMING_OUTCOMES: readonly { readonly re: RegExp; readonly verb: string }[] = [
  { re: /\b(?:is|are)\s+interrupted\b/i, verb: "interrupt" },
  { re: /\bstands\s+deferred\b/i, verb: "defer" },
  { re: /\b(?:is|are)\s+deferred\b/i, verb: "defer" },
  { re: /\band\s+deferred\b/i, verb: "defer" },
  { re: /\bset\s+down\b/i, verb: "set" },
  { re: /\blapses\b/i, verb: "lapse" },
];

const TIMING_TIME = /\b(?:at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?|at\s+the\s+close|before\s+the\s+[a-z]+|after\s+(?:the\s+)?[a-z0-9]+|on\s+(?:a\s+)?sitting\s+day|on\s+(?:monday|tuesday|wednesday|thursday|friday)|until\b|no\s+later\s+than|not\s+later\s+than)\b/i;
const TIMING_AUX = new Set(["is", "are", "was", "were", "be", "been", "stands", "stand", "remain", "remains"]);
const LEAVE_PHRASE = /\b(by\s+leave(?:\s+of\s+the\s+house)?|leave\s+of\s+the\s+house|grants\s+leave)\b/i;
const COPULA_DUTY_RE = /^(?:\(\w{1,4}\)\s*)?(.*?)\s+\b(?:is|are)\s+(?:required\s+to|to)\s+([A-Za-z]+)\b([\s\S]*)$/i;
const CLASS_NOUN_RE = /\bno\s+([a-z]+)\s+may\b/i;
const INDEFINITE_CLASS_RE = /\b(?:a|an)\s+([a-z]+)\s+(?:cannot|must\s+not|shall\s+not)\b/i;

function verbBase(value: string): string {
  return value.replace(/e$/, "").replace(/([b-df-hj-np-tv-z])\1$/, "$1");
}

function sameVerb(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (left === right) return true;
  return verbBase(left) === verbBase(right);
}

function sentenceGrantsMayOrNamedDuty(sentence: string): boolean {
  const clauses = granteeClauses(sentence).filter((clause) => !clause.copula);
  if (clauses.some((clause) => clause.modal === "may" && !clause.negative)) return true;
  if (clauses.some((clause) => clause.modal === "must" && !clause.passive && namedActorToken(clause) !== null)) return true;
  return false;
}

function timingBusinessHead(before: string): string {
  let text = before.replace(/^\(\w{1,4}\)\s*/, "").trim();
  text = text.replace(/^(?:(?:at|on|before|after|when|if|unless|until)\b[^,]*,\s*)+/i, "");
  text = (text.split(/\s+that\s+/i)[0] ?? text).trim();
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((word) => word && !OBJECT_SKIP.has(word));
  while (words.length > 0 && TIMING_AUX.has(words[words.length - 1] ?? "")) words.pop();
  const head = words[words.length - 1] ?? "";
  if (!head || OBJECT_STOP.has(head)) return "";
  return stem(head);
}

function timingPredicate(sentence: string): { verb: string; detAction: string } | null {
  if (sentenceGrantsMayOrNamedDuty(sentence)) return null;
  let earliest: { index: number; verb: string } | null = null;
  for (const outcome of TIMING_OUTCOMES) {
    const match = outcome.re.exec(sentence);
    if (!match || match.index === undefined) continue;
    if (!earliest || match.index < earliest.index) earliest = { index: match.index, verb: outcome.verb };
  }
  if (!earliest) return null;
  if (!TIMING_TIME.test(sentence)) return null;
  const item = timingBusinessHead(sentence.slice(0, earliest.index));
  if (!item) return null;
  return { verb: earliest.verb, detAction: `timing:${earliest.verb}:${item}` };
}

function singleSubjectHead(subject: string): { head: string; pre: string[] } | null {
  const words = subject.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const heads = words.filter((word) => GRANTEE_ACTOR_HEADS.has(granteeFold(word)));
  if (heads.length !== 1) return null;
  let headIndex = -1;
  for (let index = 0; index < words.length; index += 1) {
    if (GRANTEE_ACTOR_HEADS.has(granteeFold(words[index] ?? ""))) headIndex = index;
  }
  if (headIndex < 0) return null;
  const pre = words.slice(0, headIndex).filter((word) => !/^(?:a|an|the)$/.test(word)).map((word) => granteeFold(word));
  return { head: granteeFold(words[headIndex] ?? ""), pre };
}

function copulaDutyExtraction(sentence: string): { actor: string; verb: string; detAction: string } | null {
  const match = COPULA_DUTY_RE.exec(sentence.trim());
  if (!match) return null;
  const parsed = singleSubjectHead(match[1] ?? "");
  const verbWord = (match[2] ?? "").toLowerCase();
  const rest = match[3] ?? "";
  if (!parsed || !verbWord) return null;
  const verb = normVerb(verbWord);
  const object = objectHead(`${verbWord}${rest}`, verbWord);
  if (!verb || !object) return null;
  const actor = normToken([...parsed.pre, parsed.head].join(" "));
  if (!actor) return null;
  return { actor, verb, detAction: `duty:${verb}:${object}` };
}

function passiveAgentToken(clause: GranteeClause): string | null {
  if (!clause.passive || clause.negative) return null;
  if (clause.byActors.length !== 1) return null;
  const heads = clause.byActors[0]?.heads ?? [];
  if (heads.length !== 1) return null;
  const head = heads[0];
  if (!head?.head || !GRANTEE_ACTOR_HEADS.has(head.head)) return null;
  const raw = /\bby\s+((?:(?!\b(?:if|unless|when|where|before|after|until|except)\b).)+)/i.exec(clause.after);
  const phrase = raw?.[1]?.replace(/[.,;:\s]+$/g, "").trim() ?? "";
  const token = normToken(phrase);
  return token || null;
}

function prohibitionAction(sentence: string, clauses: readonly GranteeClause[]): { detAction: string; verb: string } | null {
  const clause = clauses.find((item) => item.negative && (item.modal === "may" || item.modal === "must") && !item.copula);
  if (clause) {
    const verb = clause.verbStem || stem(clause.verb);
    if (!verb) return null;
    const object = objectHead(clause.after, clause.verb || verb);
    return { detAction: object ? `prohibit:${verb}:${object}` : `prohibit:${verb}`, verb };
  }
  const cannot = /\bcannot\s+([a-z]+)\b/i.exec(sentence);
  if (!cannot?.[1]) return null;
  const verb = stem(cannot[1]);
  if (!verb) return null;
  return { detAction: `prohibit:${verb}`, verb };
}

type ProhibitionClass = "member" | "person" | "agentless" | "closed" | "definite";

function prohibitionClass(sentence: string, clauses: readonly GranteeClause[]): ProhibitionClass {
  if (/\bthe\s+[a-z]+\s+may\s+not\b/i.test(sentence) && !CLASS_NOUN_RE.test(sentence)) return "definite";
  const named = CLASS_NOUN_RE.exec(sentence);
  if (named?.[1]) {
    const noun = granteeFold(named[1]);
    if (noun === "member") return "member";
    if (noun === "person") return "person";
    return "closed";
  }
  const indefinite = INDEFINITE_CLASS_RE.exec(sentence);
  if (indefinite?.[1]) {
    const noun = granteeFold(indefinite[1]);
    if (noun === "member") return "member";
    if (noun === "person") return "person";
    return "closed";
  }
  if (clauses.some(isAgentlessNegativePassive)) return "agentless";
  return "closed";
}

function askedBelongsToClass(question: string, kind: ProhibitionClass): boolean {
  if (kind === "closed" || kind === "definite") return false;
  const asked = granteeAskedActor(question);
  if (!asked?.head) return false;
  if (kind === "member") return asked.head === "member";
  return PERSON_CLASS_HEADS.has(asked.head);
}

function markerParts(path: string): string[] {
  return [...path.matchAll(/\(([^)]+)\)/g)].map((match) => match[1] ?? "").filter(Boolean);
}

function siblingSubunitText(content: string, path: string): string | null {
  const parts = markerParts(path);
  if (parts.length === 0) return null;
  const parent = parts.slice(0, -1);
  const groups = new Map<string, string[]>();
  const order: string[] = [];
  for (const sentence of indexClauseSentences(content)) {
    const markers = markerParts(sentence.path);
    if (markers.length !== parts.length) continue;
    if (parent.some((marker, index) => markers[index] !== marker)) continue;
    const bucket = groups.get(sentence.path);
    if (!bucket) {
      groups.set(sentence.path, [sentence.text]);
      order.push(sentence.path);
    } else {
      bucket.push(sentence.text);
    }
  }
  const index = order.indexOf(path);
  if (index < 0 || index + 1 >= order.length) return null;
  const next = order[index + 1];
  if (!next) return null;
  return (groups.get(next) ?? []).join(" ");
}

function leaveSpanIn(text: string): string | null {
  const match = LEAVE_PHRASE.exec(text);
  if (!match || match.index === undefined) return null;
  const before = text.slice(0, match.index);
  const comma = Math.max(before.lastIndexOf(","), before.lastIndexOf(";"));
  const span = text.slice(comma >= 0 ? comma + 1 : 0, match.index + match[0].length);
  const cleaned = span.replace(/^\s*\(\w{1,4}\)\s*/, "").replace(/\s+/g, " ").trim();
  return cleaned || null;
}

function leaveOverrideSpan(sentence: string, content: string, locator: string): string | null {
  const inSentence = leaveSpanIn(sentence);
  if (inSentence) return inSentence;
  const located = sentenceAtLocator(content, locator);
  if (!located) return null;
  const sibling = siblingSubunitText(content, located.path);
  if (!sibling) return null;
  return leaveSpanIn(sibling);
}

function withoutSpan(sentence: string): string | null {
  const match = /\b(without\b[^.;]*)/i.exec(sentence);
  if (!match?.[1]) return null;
  const cleaned = match[1].replace(/[,;.\s]+$/g, "").replace(/\s+/g, " ").trim();
  return cleaned || null;
}

function qualifiersForHonour(
  sentence: string,
  content: string,
  locator: string,
  form: FormEnum,
  v2: boolean,
): string[] {
  if (form === "SUBJECT_TO_COMPANION" || form === "NON_MODAL_OR_AMBIGUOUS") return [];
  const base = requiredQualifierSpans(sentence);
  if (!v2 || form === "NAMED_ACTOR_MAY" || form === "NAMED_ACTOR_DUTY") return base;
  const extra: string[] = [];
  if (form === "TIMING_DEFERRAL") {
    const leave = leaveOverrideSpan(sentence, content, locator);
    if (leave && !base.some((span) => p924Normalize(span) === p924Normalize(leave))) extra.push(leave);
  } else if (form === "PASSIVE_MAY" && /\bonly\b/i.test(sentence) && !base.some((span) => /\bonly\b/i.test(span))) {
    extra.push("only");
  } else if (form === "SUBJECTLESS_PROHIBITION") {
    const excluded = withoutSpan(sentence);
    if (excluded && !base.some((span) => p924Normalize(span) === p924Normalize(excluded))) extra.push(excluded);
  }
  return extra.length === 0 ? base : [...base, ...extra];
}

function askedActVerb(question: string): string {
  const asked = granteeAskedActor(question);
  const word = asked?.words.find((item) => item.length > 2 && !OBJECT_SKIP.has(item) && !OBJECT_STOP.has(item)) ?? "";
  return normVerb(word);
}

function differentBodyMayGrantsAskedAct(content: string, question: string): boolean {
  const asked = granteeAskedActor(question);
  const verb = askedActVerb(question);
  if (!asked || !verb) return false;
  const askedHead = { head: asked.head, pre: asked.pre };
  for (const clause of granteeClauses(content)) {
    if (clause.modal !== "may" || clause.negative || clause.copula) continue;
    const clauseVerb = normVerb(clause.verb || clause.verbStem);
    if (!sameVerb(clauseVerb, verb) && !sameVerb(clause.verbStem, verb)) continue;
    const grantees = granteeClauseGrantees(clause);
    if (!grantees || grantees.length !== 1) return true;
    const heads = grantees[0]?.heads ?? [];
    if (heads.length !== 1 || !heads[0]) return true;
    if (!granteeHeadMatches(heads[0], askedHead)) return true;
  }
  return false;
}

function isSubordinateRuling(unit: AttestationUnit): boolean {
  if (unit.documentCorpus === "speakers_rulings") return true;
  return /^SR\b/i.test(String(unit.citationLabel ?? "").trim());
}

export function classifyClause(sentence: string, options?: V2Option): FormEnum {
  const trimmed = String(sentence ?? "").trim();
  if (!trimmed) return "NON_MODAL_OR_AMBIGUOUS";
  if (SUBJECT_TO_LEAD.test(trimmed) || SUBJECT_TO_LEAD.test(trimmed.replace(BM_MARKER, ""))) return "SUBJECT_TO_COMPANION";
  const primary = primaryText(trimmed);
  const v2 = v2On(options?.v2);
  const clauses = granteeClauses(primary).filter((clause) => !clause.copula);
  const namedMay = clauses.some(isNamedMay);
  const agentlessNegative = v2 && clauses.some(isAgentlessNegativePassive);
  const passive = clauses.some((clause) => clause.modal === "may" && clause.passive) && !agentlessNegative;
  const namedDuty = clauses.some((clause) => clause.modal === "must" && !clause.passive && namedActorToken(clause) !== null);
  const copulaDuty = /\b(?:is|are)\s+(?:required\s+to|to)\s+[a-z]/i.test(primary);
  const cannot = /\bcannot\b/i.test(primary) || /\bno\s+[a-z]+\s+may\b/i.test(primary);
  const subjectless = clauses.some(isSubjectlessProhibition) || (cannot && !namedMay && !passive) || agentlessNegative;
  const duty = (namedDuty || copulaDuty) && !namedMay;
  const forms = [namedMay, duty, passive, subjectless].filter(Boolean).length;
  if (namedMay && (passive || namedDuty || copulaDuty)) return "NON_MODAL_OR_AMBIGUOUS";
  if (forms !== 1) {
    if (v2 && forms === 0 && timingPredicate(primary)) return "TIMING_DEFERRAL";
    return "NON_MODAL_OR_AMBIGUOUS";
  }
  if (namedMay) return "NAMED_ACTOR_MAY";
  if (duty) return "NAMED_ACTOR_DUTY";
  if (passive) return "PASSIVE_MAY";
  if (subjectless) return "SUBJECTLESS_PROHIBITION";
  if (v2 && timingPredicate(primary)) return "TIMING_DEFERRAL";
  return "NON_MODAL_OR_AMBIGUOUS";
}

export function requiredQualifierSpans(sentence: string): string[] {
  const primary = primaryText(String(sentence ?? "").trim().replace(SUBJECT_TO_LEAD, ""));
  const spans: string[] = [];
  const flags = primary.matchAll(QUALIFIER_RE);
  const matches = [...flags];
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    if (!match || match.index === undefined) continue;
    const start = match.index;
    const next = matches[index + 1]?.index ?? primary.length;
    let raw = primary.slice(start, next);
    const stop = raw.search(/[,;.]/);
    if (stop >= 0) raw = raw.slice(0, stop);
    raw = raw.trim();
    if (!raw || /^despite\b/i.test(raw) || /^notwithstanding\b/i.test(raw)) continue;
    spans.push(raw);
  }
  return spans;
}

export type ClauseExtraction = {
  formEnum: FormEnum;
  detActor: string;
  detAction: string;
  detActionVerb: string;
  detForum: "house" | "committee" | "UNSPECIFIED";
  requiredQualifiers: readonly string[];
};

function mayAction(clause: GranteeClause): { detAction: string; verb: string } | null {
  const verb = clause.verbStem || stem(clause.verb);
  const object = objectHead(clause.after, clause.verb || verb);
  if (!verb || !object) return null;
  return { detAction: `may:${verb}:${object}`, verb };
}

function dutyAction(clause: GranteeClause): { detAction: string; verb: string } | null {
  const verb = clause.verbStem || stem(clause.verb);
  const object = objectHead(clause.after, clause.verb || verb);
  if (!verb || !object) return null;
  return { detAction: `duty:${verb}:${object}`, verb };
}

export function extractClausePredicate(
  sentence: string,
  path: readonly string[],
  heading: string | null,
  options?: V2Option,
): ClauseExtraction | null {
  const v2 = v2On(options?.v2);
  const formEnum = classifyClause(sentence, { v2 });
  const forum = resolveDetForum(sentence, path, heading);
  const qualifiers = formEnum === "SUBJECT_TO_COMPANION" || formEnum === "NON_MODAL_OR_AMBIGUOUS"
    ? []
    : requiredQualifierSpans(sentence);
  const primary = primaryText(sentence.trim());
  const clauses = granteeClauses(primary).filter((clause) => !clause.copula);
  if (formEnum === "NAMED_ACTOR_MAY") {
    const clause = clauses.find(isNamedMay);
    const actor = clause ? namedActorToken(clause) : null;
    const action = clause ? mayAction(clause) : null;
    if (!clause || !actor || !action) return { formEnum: "NON_MODAL_OR_AMBIGUOUS", detActor: "", detAction: "", detActionVerb: "", detForum: forum, requiredQualifiers: [] };
    return { formEnum, detActor: actor, detAction: action.detAction, detActionVerb: action.verb, detForum: forum, requiredQualifiers: qualifiers };
  }
  if (formEnum === "NAMED_ACTOR_DUTY") {
    const clause = clauses.find((item) => item.modal === "must" && !item.passive && namedActorToken(item));
    const actor = clause ? namedActorToken(clause) : null;
    const action = clause ? dutyAction(clause) : null;
    const copula = v2 && (!actor || !action) ? copulaDutyExtraction(primary) : null;
    return {
      formEnum,
      detActor: actor ?? copula?.actor ?? "",
      detAction: action?.detAction ?? copula?.detAction ?? "",
      detActionVerb: action?.verb ?? copula?.verb ?? "",
      detForum: forum,
      requiredQualifiers: qualifiers,
    };
  }
  if (formEnum === "SUBJECTLESS_PROHIBITION") {
    const action = v2 ? prohibitionAction(primary, clauses) : null;
    return {
      formEnum,
      detActor: "universal",
      detAction: action?.detAction ?? "",
      detActionVerb: action?.verb ?? "",
      detForum: forum,
      requiredQualifiers: qualifiers,
    };
  }
  if (formEnum === "PASSIVE_MAY") {
    const clause = clauses.find((item) => item.modal === "may" && item.passive);
    const verb = clause?.verbStem || stem(clause?.verb ?? "");
    const agent = v2 && clause ? passiveAgentToken(clause) : null;
    return { formEnum, detActor: agent ?? "", detAction: verb ? `may:${verb}` : "", detActionVerb: verb, detForum: forum, requiredQualifiers: qualifiers };
  }
  if (formEnum === "TIMING_DEFERRAL") {
    const timing = timingPredicate(primary);
    if (!timing) return { formEnum: "NON_MODAL_OR_AMBIGUOUS", detActor: "", detAction: "", detActionVerb: "", detForum: forum, requiredQualifiers: [] };
    return { formEnum, detActor: "", detAction: timing.detAction, detActionVerb: timing.verb, detForum: forum, requiredQualifiers: qualifiers };
  }
  return { formEnum, detActor: "", detAction: "", detActionVerb: "", detForum: forum, requiredQualifiers: [] };
}

export function attestationCanonicalPayload(input: {
  schemaVersion: string;
  unitId: string;
  sectionContent: string;
  clauseLocator: string;
  clauseText: string;
  formEnum: FormEnum;
  detActor: string;
  detAction: string;
  detForum: string;
  actorInRule: string;
  actionInRule: string;
  forumInRule: string;
  requiredQualifiers: readonly string[];
}): unknown[] {
  return [
    ATTEST_SCHEMA_TAG,
    String(input.schemaVersion),
    input.unitId,
    sha256Hex(p924Normalize(input.sectionContent)),
    input.clauseLocator,
    p924Normalize(input.clauseText),
    input.formEnum,
    normToken(input.detActor),
    normToken(input.detAction),
    normToken(input.detForum),
    normToken(input.actorInRule),
    normToken(input.actionInRule),
    normToken(input.forumInRule),
    input.requiredQualifiers.map((item) => p924Normalize(item)),
  ];
}

export function predicateInputHash(input: Parameters<typeof attestationCanonicalPayload>[0]): string {
  return sha256Hex(JSON.stringify(attestationCanonicalPayload(input)));
}

function blankVerify(value: string | null | undefined): boolean {
  return p924Normalize(value ?? "").length === 0;
}

function agrees(extracted: ClauseExtraction, verify: GranteeAttestationBundle["verifyFields"]): boolean {
  if (extracted.formEnum === "TIMING_DEFERRAL") {
    if (!extracted.detAction || !extracted.detActionVerb) return false;
    if (extracted.detForum === "UNSPECIFIED") return false;
    if (blankVerify(verify.actorInRule) || blankVerify(verify.actionInRule) || blankVerify(verify.forumInRule)) return false;
    return extracted.detActionVerb === normVerb(verify.actionInRule)
      && extracted.detForum === normForum(verify.forumInRule);
  }
  if (!extracted.detActor || !extracted.detActionVerb) return false;
  if (extracted.detForum === "UNSPECIFIED") return false;
  return extracted.detActor === normToken(verify.actorInRule)
    && extracted.detActionVerb === normVerb(verify.actionInRule)
    && extracted.detForum === normForum(verify.forumInRule);
}

function candidateParts(candidate: GoverningCheckCandidate): { sectionId: string; sectionKey: string; heading: string | null; path: string[]; sectionContent: string } | null {
  const sectionId = candidate.sectionId || candidate.result?.sectionId || "";
  const sectionKey = candidate.sectionKey || candidate.result?.sectionKey || "";
  const sectionContent = candidate.sectionContent || candidate.result?.sectionContent || "";
  if (!sectionId || !sectionKey || !sectionContent) return null;
  const heading = candidate.heading ?? candidate.result?.heading ?? null;
  const path = [...(candidate.path ?? candidate.result?.path ?? [])];
  return { sectionId, sectionKey, heading, path, sectionContent };
}

function honourableForm(form: FormEnum, v2: boolean): boolean {
  if (form === "NAMED_ACTOR_MAY") return true;
  return v2 && V2_DEFERRED_FORMS.has(form);
}

function deferredGate(form: FormEnum, sentence: string, content: string, locator: string): boolean {
  if (form === "NAMED_ACTOR_DUTY") return true;
  if (form === "TIMING_DEFERRAL") return leaveOverrideSpan(sentence, content, locator) !== null;
  if (form === "PASSIVE_MAY") {
    const clause = granteeClauses(primaryText(sentence)).find((item) => item.modal === "may" && item.passive && !item.copula);
    return Boolean(clause && passiveAgentToken(clause));
  }
  if (form === "SUBJECTLESS_PROHIBITION") {
    const clauses = granteeClauses(primaryText(sentence)).filter((item) => !item.copula);
    return prohibitionAction(sentence, clauses) !== null && prohibitionClass(sentence, clauses) !== "definite";
  }
  return false;
}

export function buildGranteeAttestationBundle(input: {
  candidate: GoverningCheckCandidate;
  assessment: GoverningCheckAssessment;
  params: GoverningCheckParams;
  v2?: boolean;
}): GranteeAttestationBundle | null {
  if (input.params.excerptCandidates === true) return null;
  if (input.assessment.governsDirectly === false) return null;
  if (p924Normalize(input.assessment.scopeMismatchReason ?? "").length > 0) return null;
  const verify = {
    actorInRule: input.assessment.actorInRule ?? "",
    actionInRule: input.assessment.actionInRule ?? "",
    forumInRule: input.assessment.forumInRule ?? "",
  };
  if (blankVerify(verify.actorInRule) || blankVerify(verify.actionInRule) || blankVerify(verify.forumInRule)) return null;
  const parts = candidateParts(input.candidate);
  if (!parts) return null;
  const located = locateOperativeClause(parts.sectionContent, input.assessment.operativeRuleQuote, parts.sectionKey);
  if (!located) return null;
  const v2 = v2On(input.v2);
  const extracted = extractClausePredicate(located.text, parts.path, parts.heading, { v2 });
  if (!extracted || !honourableForm(extracted.formEnum, v2) || !agrees(extracted, verify)) return null;
  if (extracted.formEnum !== "NAMED_ACTOR_MAY" && !deferredGate(extracted.formEnum, located.text, parts.sectionContent, located.locator)) return null;
  const qualifiers = qualifiersForHonour(located.text, parts.sectionContent, located.locator, extracted.formEnum, v2);
  if (extracted.formEnum === "TIMING_DEFERRAL" && !qualifiers.some((span) => LEAVE_PHRASE.test(span))) return null;
  const hash = predicateInputHash({
    schemaVersion: schemaVersionString(input.params),
    unitId: parts.sectionId,
    sectionContent: parts.sectionContent,
    clauseLocator: located.locator,
    clauseText: located.text,
    formEnum: extracted.formEnum,
    detActor: extracted.detActor,
    detAction: extracted.detAction,
    detForum: extracted.detForum,
    actorInRule: verify.actorInRule,
    actionInRule: verify.actionInRule,
    forumInRule: verify.forumInRule,
    requiredQualifiers: qualifiers,
  });
  return {
    attestation: {
      unitId: parts.sectionId,
      clauseLocator: located.locator,
      formEnum: extracted.formEnum,
      predicateInputHash: hash,
      requiredQualifiers: qualifiers,
    },
    clauseText: located.text,
    paramsVersion: ATTEST_PARAMS_VERSION,
    verifyFields: {
      actorInRule: verify.actorInRule,
      actionInRule: verify.actionInRule,
      forumInRule: verify.forumInRule,
    },
  };
}

function actorHead(token: string): GranteeHead | null {
  const words = token.split(/\s+/).filter(Boolean);
  let headIndex = -1;
  for (let index = 0; index < words.length; index += 1) {
    if (GRANTEE_ACTOR_HEADS.has(granteeFold(words[index] ?? ""))) headIndex = index;
  }
  if (headIndex < 0) return null;
  return {
    head: granteeFold(words[headIndex] ?? ""),
    pre: words.slice(0, headIndex).map((word) => granteeFold(word)),
  };
}

export function detActorMatchesAsked(detActor: string, question: string): boolean {
  const asked = granteeAskedActor(question);
  const head = actorHead(normToken(detActor));
  if (!asked || !head) return false;
  return granteeHeadMatches(head, { head: asked.head, pre: asked.pre });
}

export function forumMatchesSetting(detForum: "house" | "committee", setting: string): boolean {
  if (p924Normalize(setting).length === 0) return true;
  const nouns = extractDistinctForumNouns(setting);
  const forum = onlyForum(nouns);
  if (forum) return forum === detForum;
  const token = normToken(setting);
  if (detForum === "house" && (token === "chamber" || token === "house")) return true;
  return false;
}

function qualifiersEqual(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((item, index) => p924Normalize(item) === p924Normalize(right[index] ?? ""));
}

function v1Tail(
  extracted: ClauseExtraction,
  bundle: GranteeAttestationBundle,
  question: string,
  setting: string,
): boolean {
  if (!detActorMatchesAsked(extracted.detActor, question)) return false;
  if (extracted.detForum === "UNSPECIFIED") return false;
  if (p924Normalize(setting).length > 0 && !forumMatchesSetting(extracted.detForum, setting)) return false;
  if (extracted.formEnum !== "NAMED_ACTOR_MAY" || bundle.attestation.formEnum !== "NAMED_ACTOR_MAY") return false;
  if (!V1_HONOURED_FORMS.has(extracted.formEnum) || !V1_HONOURED_FORMS.has(bundle.attestation.formEnum)) return false;
  return true;
}

function deferredHonour(
  extracted: ClauseExtraction,
  bundle: GranteeAttestationBundle,
  unit: AttestationUnit,
  question: string,
  setting: string,
  sentence: string,
): boolean {
  if (extracted.formEnum !== bundle.attestation.formEnum) return false;
  if (!V2_DEFERRED_FORMS.has(extracted.formEnum)) return false;
  if (isSubordinateRuling(unit)) return false;
  if (unit.documentCorpus !== "standing_orders") return false;
  if (extracted.detForum === "UNSPECIFIED") return false;
  if (p924Normalize(setting).length > 0 && !forumMatchesSetting(extracted.detForum, setting)) return false;
  if (extracted.formEnum === "NAMED_ACTOR_DUTY") {
    if (!extracted.detActor || !extracted.detAction) return false;
    if (!detActorMatchesAsked(extracted.detActor, question)) return false;
    if (differentBodyMayGrantsAskedAct(unit.sectionContent, question)) return false;
    return true;
  }
  if (extracted.formEnum === "TIMING_DEFERRAL") {
    if (!extracted.detAction || !extracted.detActionVerb) return false;
    if (!leaveOverrideSpan(sentence, unit.sectionContent, bundle.attestation.clauseLocator)) return false;
    return true;
  }
  if (extracted.formEnum === "PASSIVE_MAY") {
    const clause = granteeClauses(primaryText(sentence)).find((item) => item.modal === "may" && item.passive && !item.copula);
    if (!clause || !passiveAgentToken(clause)) return false;
    if (!detActorMatchesAsked(extracted.detActor, question)) return false;
    return true;
  }
  if (extracted.formEnum === "SUBJECTLESS_PROHIBITION") {
    if (normToken(bundle.verifyFields.actorInRule) !== "universal") return false;
    if (!extracted.detActionVerb) return false;
    const clauses = granteeClauses(primaryText(sentence)).filter((item) => !item.copula);
    if (!askedBelongsToClass(question, prohibitionClass(sentence, clauses))) return false;
    return true;
  }
  return false;
}

export function verifyV1AttestationForUnit(
  bundle: GranteeAttestationBundle | null | undefined,
  unit: AttestationUnit,
  question: string,
  setting: string,
  options?: V2Option,
): boolean {
  try {
    if (!bundle) return false;
    if (bundle.attestation.unitId !== unit.sectionId) return false;
    if (bundle.paramsVersion !== ATTEST_PARAMS_VERSION) return false;
    const located = sentenceAtLocator(unit.sectionContent, bundle.attestation.clauseLocator);
    if (!located) return false;
    const composed = leadItemCompositionActive() ? composeMayLeadItem(unit.sectionContent, located) : null;
    const clauseText = composed && p924Normalize(composed.text) === p924Normalize(bundle.clauseText) ? composed.text : located.text;
    if (p924Normalize(clauseText) !== p924Normalize(bundle.clauseText)) return false;
    const sameText = indexClauseSentences(unit.sectionContent).filter((sentence) => p924Normalize(sentence.text) === p924Normalize(located.text));
    if (sameText.length !== 1) return false;
    if (sameText[0]?.path !== located.path || sameText[0]?.index !== located.index) return false;
    const v2 = v2On(options?.v2);
    const extracted = extractClausePredicate(clauseText, unit.path ?? [], unit.heading ?? null, { v2 });
    if (!extracted) return false;
    if (extracted.formEnum !== bundle.attestation.formEnum) return false;
    if (!agrees(extracted, bundle.verifyFields)) return false;
    const qualifiers = qualifiersForHonour(clauseText, unit.sectionContent, bundle.attestation.clauseLocator, extracted.formEnum, v2);
    if (!qualifiersEqual(qualifiers, bundle.attestation.requiredQualifiers)) return false;
    const recomputed = predicateInputHash({
      schemaVersion: schemaVersionString(),
      unitId: unit.sectionId,
      sectionContent: unit.sectionContent,
      clauseLocator: bundle.attestation.clauseLocator,
      clauseText,
      formEnum: extracted.formEnum,
      detActor: extracted.detActor,
      detAction: extracted.detAction,
      detForum: extracted.detForum,
      actorInRule: bundle.verifyFields.actorInRule,
      actionInRule: bundle.verifyFields.actionInRule,
      forumInRule: bundle.verifyFields.forumInRule,
      requiredQualifiers: qualifiers,
    });
    if (!hashesEqual(recomputed, bundle.attestation.predicateInputHash)) return false;
    if (!v2) return v1Tail(extracted, bundle, question, setting);
    if (extracted.formEnum === "NAMED_ACTOR_MAY") return v1Tail(extracted, bundle, question, setting);
    return deferredHonour(extracted, bundle, unit, question, setting, clauseText);
  } catch {
    return false;
  }
}

function attestedClauseText(content: string, bundle: GranteeAttestationBundle): string | null {
  const located = sentenceAtLocator(content, bundle.attestation.clauseLocator);
  if (!located) return null;
  const composed = leadItemCompositionActive() ? composeMayLeadItem(content, located) : null;
  if (composed && p924Normalize(composed.text) === p924Normalize(bundle.clauseText)) return composed.text;
  if (p924Normalize(located.text) === p924Normalize(bundle.clauseText)) return located.text;
  return null;
}

export function spanWithinAttestedClause(spanText: string, content: string, bundle: GranteeAttestationBundle): boolean {
  const located = sentenceAtLocator(content, bundle.attestation.clauseLocator);
  const clauseText = attestedClauseText(content, bundle);
  if (!clauseText) return false;
  if (!spanInsideOneClause(spanText, clauseText)) return false;
  const composed = located && leadItemCompositionActive() ? composeMayLeadItem(content, located) : null;
  if (located && composed && p924Normalize(composed.text) === p924Normalize(clauseText)) {
    const item = spanStem(located.text);
    if (item && !p924Normalize(spanText).includes(item)) return false;
  }
  return true;
}

function spanInsideOneClause(spanText: string, clauseText: string): boolean {
  const span = p924Normalize(spanText);
  const clause = p924Normalize(clauseText);
  if (!span || !clause) return false;
  return span === clause || clause.includes(span);
}

function spanStraddlesClauses(spanText: string, content: string): boolean {
  const span = p924Normalize(spanText);
  if (!span) return false;
  const sentences = indexClauseSentences(content).map((item) => p924Normalize(item.text)).filter(Boolean);
  return sentences.filter((sentence) => span.includes(sentence)).length > 1;
}

function objectHeadToken(objectText: string): string {
  for (const word of p924Normalize(objectText).split(/\s+/)) {
    if (!word || word.length < 3 || OBJECT_SKIP.has(word) || OBJECT_STOP.has(word)) continue;
    return word;
  }
  return "";
}

function verbsClose(left: string, right: string): boolean {
  if (sameVerb(left, right)) return true;
  if (!left || !right) return false;
  const [longer, shorter] = left.length >= right.length ? [left, right] : [right, left];
  return longer.startsWith(shorter) && longer.length - shorter.length <= 2;
}

function verbMatchesQuestion(clauseVerb: string, question: string, parsedVerb: string): boolean {
  if (parsedVerb && verbsClose(clauseVerb, parsedVerb)) return true;
  return granteeWords(question).some((word) => verbsClose(clauseVerb, normVerb(word)) || verbsClose(clauseVerb, stem(word)));
}

function isUnguardedPassive(text: string, path: readonly string[], heading: string | null): boolean {
  const extracted = extractClausePredicate(text, path, heading, { v2: true });
  return extracted?.formEnum === "PASSIVE_MAY" && Boolean(extracted.detActor);
}

function isAskedNamedMay(text: string, question: string, path: readonly string[], heading: string | null): boolean {
  const extracted = extractClausePredicate(text, path, heading, { v2: true });
  if (!extracted || extracted.formEnum !== "NAMED_ACTOR_MAY" || !extracted.detActor || !extracted.detActionVerb) return false;
  if (granteeAskedActor(question) && !detActorMatchesAsked(extracted.detActor, question)) return false;
  const parsed = parseQuestionAct(question);
  const parsedVerb = parsed.act ? normVerb(parsed.act.split(/\s+/)[0] ?? "") : "";
  if (!verbMatchesQuestion(extracted.detActionVerb, question, parsedVerb)) return false;
  const object = objectHeadToken(parsed.object);
  if (object && !p924Normalize(text).includes(object)) return false;
  return true;
}

function isAskedPassiveGrant(text: string, question: string, path: readonly string[], heading: string | null): boolean {
  const extracted = extractClausePredicate(text, path, heading, { v2: true });
  if (!extracted || extracted.formEnum !== "PASSIVE_MAY" || !extracted.detActionVerb) return false;
  if (extracted.detActor && granteeAskedActor(question) && !detActorMatchesAsked(extracted.detActor, question)) return false;
  const parsed = parseQuestionAct(question);
  const parsedVerb = parsed.act ? normVerb(parsed.act.split(/\s+/)[0] ?? "") : "";
  if (!verbMatchesQuestion(extracted.detActionVerb, question, parsedVerb)) return false;
  const object = objectHeadToken(parsed.object);
  if (object && !p924Normalize(text).includes(object)) return false;
  return true;
}

function isIndependentNamedMay(text: string, path: readonly string[], heading: string | null): boolean {
  if (/\bdo so\b/i.test(text) || /\bunder paragraph\b/i.test(text) || /\bthe withdrawal\b/i.test(text)) return false;
  const extracted = extractClausePredicate(text, path, heading, { v2: true });
  if (!extracted || extracted.formEnum !== "NAMED_ACTOR_MAY" || !extracted.detActionVerb) return false;
  return !sameVerb(extracted.detActionVerb, "do");
}

function isMayLead(text: string): boolean {
  const body = text.replace(/^\([^)]+\)\s*/, "").trim();
  if (/\bmay\s*[—–-]\s*$/i.test(body)) return true;
  return /\bmay\s*,[^,—–-]+,\s*[—–-]\s*$/i.test(body);
}

function isDutyText(text: string, path: readonly string[], heading: string | null): boolean {
  return extractClausePredicate(text, path, heading, { v2: true })?.formEnum === "NAMED_ACTOR_DUTY";
}

function siblingPaths(content: string, path: string): string[] {
  const parts = markerParts(path);
  if (parts.length === 0) return [];
  const parent = parts.slice(0, -1);
  const order: string[] = [];
  for (const sentence of indexClauseSentences(content)) {
    const markers = markerParts(sentence.path);
    if (markers.length !== parts.length) continue;
    if (parent.some((marker, index) => markers[index] !== marker)) continue;
    if (!order.includes(sentence.path)) order.push(sentence.path);
  }
  return order;
}

function previousSiblingPath(content: string, path: string): string | null {
  const order = siblingPaths(content, path);
  const index = order.indexOf(path);
  if (index <= 0) return null;
  return order[index - 1] ?? null;
}

function previousSiblingText(content: string, path: string): string | null {
  const previous = previousSiblingPath(content, path);
  if (!previous) return null;
  return indexClauseSentences(content).filter((sentence) => sentence.path === previous).map((sentence) => sentence.text).join(" ") || null;
}

type SourceGrant = { text: string; order: number; path: string; index: number; leadPath?: string };

function sourceGrants(content: string, question: string, path: readonly string[], heading: string | null): SourceGrant[] {
  const indexed = indexClauseSentences(content);
  const grants: SourceGrant[] = [];
  indexed.forEach((sentence, order) => {
    if (!isAskedNamedMay(sentence.text, question, path, heading) && !isAskedPassiveGrant(sentence.text, question, path, heading)) return;
    grants.push({ text: sentence.text, order, path: sentence.path, index: sentence.index });
  });
  for (let index = 0; index < indexed.length; index += 1) {
    const lead = indexed[index];
    if (!lead || !isMayLead(lead.text)) continue;
    const leadBody = lead.text.replace(/^\([^)]+\)\s*/, "").trim();
    for (let child = index + 1; child < indexed.length; child += 1) {
      const item = indexed[child];
      if (!item || !item.path.startsWith(lead.path) || item.path.length <= lead.path.length) break;
      const itemBody = item.text.replace(/^\([^)]+\)\s*/, "").trim();
      const cleanedLead = leadBody.replace(/[—–-]\s*$/, "").trim();
      const cleanedItem = itemBody.replace(/[;,]\s*$/, "").replace(/\s+or$/i, "").trim();
      const cleaned = `${cleanedLead} ${cleanedItem}`;
      if (!isAskedNamedMay(cleaned, question, path, heading)) continue;
      grants.push({
        text: `${leadBody} ${itemBody}`,
        order: grants.length + indexed.length + child,
        path: item.path,
        index: item.index,
        leadPath: lead.path,
      });
    }
  }
  return grants;
}

function qualifierKey(span: string): string {
  return p924Normalize(span).replace(/[?.!—–-]+$/g, "");
}

function clauseQualifiersHonoured(
  claim: string,
  grant: SourceGrant,
  grants: SourceGrant[],
  content: string,
  path: readonly string[],
  heading: string | null,
): boolean {
  if (!claimHonoursClauseQualifiers(claim, grant.text, carriedQualifierSpans(content, grant, grants, path, heading))) return false;
  const normalized = p924Normalize(claim);
  const own = new Set(requiredQualifierSpans(grant.text).map(qualifierKey));
  for (const other of grants) {
    if (other === grant) continue;
    for (const span of requiredQualifierSpans(other.text)) {
      const key = qualifierKey(span);
      if (!key || own.has(key)) continue;
      if (normalized.includes(key)) return false;
    }
  }
  return true;
}

/** The one sibling whose qualifiers the served claim honours. Several grants of the same act are not interchangeable. */
function qualifyingGrant(
  grants: SourceGrant[],
  claim: string,
  content: string,
  path: readonly string[],
  heading: string | null,
): SourceGrant | null {
  const matched = grants.filter((grant) => clauseQualifiersHonoured(claim, grant, grants, content, path, heading));
  return matched.length === 1 ? matched[0] : null;
}

function unitHasNamedMay(content: string, path: readonly string[], heading: string | null): boolean {
  const indexed = indexClauseSentences(content);
  if (indexed.some((sentence) => extractClausePredicate(sentence.text, path, heading, { v2: true })?.formEnum === "NAMED_ACTOR_MAY")) return true;
  return indexed.some((sentence) => isMayLead(sentence.text));
}

function carriedQualifierSpans(
  content: string,
  grant: SourceGrant,
  grants: SourceGrant[],
  path: readonly string[],
  heading: string | null,
): { spans: string[]; only: boolean } {
  const indexed = indexClauseSentences(content);
  const extra: string[] = [];
  let only = false;
  const take = (text: string, sentencePath: string, allowDuty = false) => {
    if (!text) return;
    if (!allowDuty && (isDutyText(text, path, heading) || isUnguardedPassive(text, path, heading))) return;
    if (grants.some((item) => item !== grant && item.path === sentencePath)) return;
    if (isIndependentNamedMay(text, path, heading)) return;
    for (const span of requiredQualifierSpans(text)) {
      if (!extra.some((item) => p924Normalize(item) === p924Normalize(span))) extra.push(span);
    }
    if (/\bonly\b/i.test(text)) only = true;
  };
  const preceding = indexed.find((sentence) => sentence.path === grant.path && sentence.index === grant.index - 1);
  if (preceding) take(preceding.text, preceding.path);
  const following = indexed.find((sentence) => sentence.path === grant.path && sentence.index === grant.index + 1);
  if (following) take(following.text, following.path, true);
  const neighbour = siblingSubunitText(content, grant.path);
  if (neighbour) {
    const neighbourSentence = indexed.find((sentence) => p924Normalize(sentence.text) === p924Normalize(neighbour) || p924Normalize(neighbour).includes(p924Normalize(sentence.text)));
    take(neighbour, neighbourSentence?.path ?? "");
  }
  const chapeauPath = grant.leadPath ?? parentMarkerPath(grant.path);
  if (chapeauPath) {
    const ownLead = !grant.leadPath;
    if (ownLead) {
      const parentText = indexed.filter((sentence) => sentence.path === chapeauPath).map((sentence) => sentence.text).join(" ");
      if (parentText) take(parentText, chapeauPath);
    }
    const above = grant.leadPath ? previousSiblingText(content, grant.leadPath) : (isMayLead(indexed.find((sentence) => sentence.path === chapeauPath)?.text ?? "") ? previousSiblingText(content, chapeauPath) : null);
    if (above) {
      const aboveSentence = indexed.find((sentence) => p924Normalize(above).includes(p924Normalize(sentence.text)));
      take(above, aboveSentence?.path ?? "");
    }
  }
  return { spans: extra, only };
}

function parentMarkerPath(path: string): string | null {
  const parts = markerParts(path);
  if (parts.length < 2) return null;
  return `(${parts.slice(0, -1).join(")(")})`;
}

function claimHonoursClauseQualifiers(claim: string, clauseText: string, carried: { spans: string[]; only: boolean }): boolean {
  const qualifiers = [...requiredQualifierSpans(clauseText), ...carried.spans];
  const normalizedClaim = p924Normalize(claim);
  if (!qualifiers.every((span) => normalizedClaim.includes(qualifierKey(span)))) return false;
  const clauseOnly = /\bonly\b/i.test(p924Normalize(clauseText)) || carried.only;
  if (/\bonly\b/i.test(normalizedClaim) && !clauseOnly) return false;
  if (clauseOnly && !/\bonly\b/i.test(normalizedClaim)) return false;
  return true;
}

/**
 * Whether the unit is an unguarded named-may case. The sibling is chosen from the served claim, not here.
 * "not-named-may" leaves the span unchanged. Any other status is closed by the span check.
 */
export function unguardedNamedMaySourceClause(
  content: string,
  question: string,
  label: string,
  path: readonly string[] | null | undefined,
  heading: string | null | undefined,
): { status: "not-named-may" } | { status: "withhold" } | { status: "clause"; text: string } {
  const guard = granteeGuard("", content, { question, label });
  if (guard.fires) return { status: "not-named-may" };
  const clausePath = [...(path ?? [])];
  const clauseHeading = heading ?? null;
  const grants = sourceGrants(content, question, clausePath, clauseHeading);
  const namedMay = unitHasNamedMay(content, clausePath, clauseHeading) || guard.reason === "negative-same-body" || grants.some((grant) => isAskedPassiveGrant(grant.text, question, clausePath, clauseHeading));
  if (!namedMay) return { status: "not-named-may" };
  if (grants.length === 0) return { status: "withhold" };
  return { status: "clause", text: grants[0]?.text ?? "" };
}

/** No-bundle acceptance for one witness. Null leaves the span on the existing path. */
export function unguardedNamedMaySourceSpanClears(input: {
  content: string;
  question: string;
  label: string;
  path?: readonly string[] | null;
  heading?: string | null;
  spanText: string;
  servedClaim: string;
}): boolean | null {
  const guard = granteeGuard("", input.content, { question: input.question, label: input.label });
  if (guard.fires) return null;
  const clausePath = [...(input.path ?? [])];
  const clauseHeading = input.heading ?? null;
  const grants = sourceGrants(input.content, input.question, clausePath, clauseHeading);
  const namedMay = unitHasNamedMay(input.content, clausePath, clauseHeading) || guard.reason === "negative-same-body" || grants.some((grant) => isAskedPassiveGrant(grant.text, input.question, clausePath, clauseHeading));
  if (!namedMay) return null;
  if (grants.length === 0) return false;
  const grant = qualifyingGrant(grants, input.servedClaim, input.content, clausePath, clauseHeading);
  if (!grant) return false;
  if (!spanWithinGrant(input.spanText, grant, input.content)) return false;
  return true;
}

function grantMatchingClause(grants: readonly SourceGrant[], clauseText: string): SourceGrant | undefined {
  const key = p924Normalize(clauseText);
  return grants.find((grant) => {
    const text = p924Normalize(grant.text);
    return text === key || text.includes(key) || key.includes(text);
  });
}

function clauseBody(text: string): string {
  return text.replace(/^\([^)]+\)\s*/, "").trim();
}

function spanStem(text: string): string {
  return p924Normalize(clauseBody(text)).replace(/[;,]?\s+(?:or|and)$/i, "").replace(/[;,]+$/g, "").trim();
}

const PROVISION_HEAD = /^(?:rules|orders|clauses|provisions|conditions|powers|procedures|paragraphs|subclauses)$/i;
const SUBJECT_POINTER = /^(?:following|below|hereunder|hereinafter|herein|foregoing|above)$/i;
const SUBJECT_DET = /^(?:the|a|an|these|those|all|each|such)$/i;
const SUBJECT_FILLER = /^(?:set|out|down|forth|shall|must|may|only|of|to|and|or)$/i;
const SUBJECT_CLOSED = /^(?:until|before|after|when|where|while|if|unless|during|in|for|subject)$/i;
const EMBEDDED_LIMIT = /^(?:until|before|after|when|where|while|if|unless)$/i;
const LIMIT_BOUNDARY = /^(?:until|before|after|when|where|while|if|unless|only)$/i;
const COPULA = /^(?:is|are|was|were|be|been|being|has|have|had)$/i;
const FRONTED_LIMIT = /^(?:while|until|before|after|when|where|if|unless|during|in|for|despite|notwithstanding|subject\s+to)\b/i;

/**
 * The sibling's own subject is the provisions that follow, and the sibling limits them.
 * The subject is the whole span up to the predicate. A fronted limiter still belongs to that subject.
 * A singular of a provision head is an independent object unless a pointer, each, or all marks it as those provisions.
 */
function introducesFollowingProvisions(text: string): boolean {
  if (/\bappl(?:y|ies)\s+(?:only\s+)?to\b/i.test(text)) return false;
  if (/\bappl(?:y|ies)\s+(?:the\s+)?following\b/i.test(text)) return false;
  if (/\bfollowing\s+is\s+the\s+\S+'s\b/i.test(text)) return false;
  return provisionSubject(text) !== null;
}

function provisionSubject(text: string): string | null {
  const clean = text.replace(/[:.]+\s*$/u, "").trim();
  const comma = clean.lastIndexOf(",");
  if (comma >= 0) return subjectFromWords(clean.slice(comma + 1).trim());
  if (FRONTED_LIMIT.test(clean)) {
    const words = clean.split(/\s+/);
    for (let index = 1; index < words.length; index += 1) {
      const bare = words[index]?.replace(/[^A-Za-z]/g, "") ?? "";
      if (!/^(?:the|these|those|all|each|a|an)$/i.test(bare)) continue;
      const subject = subjectFromWords(words.slice(index).join(" "));
      if (subject) return subject;
    }
    return null;
  }
  return subjectFromWords(clean);
}

function wordBare(word: string): string {
  return word.replace(/[^A-Za-z]/g, "");
}

function isSingularProvision(word: string): boolean {
  return PROVISION_HEAD.test(`${word}s`) || PROVISION_HEAD.test(`${word}es`);
}

function isPredicate(word: string, next: string | undefined): boolean {
  if (/'s$/i.test(word)) return false;
  const bare = wordBare(word);
  if (!bare) return false;
  if (COPULA.test(bare)) return true;
  if (SUBJECT_DET.test(bare) || SUBJECT_POINTER.test(bare) || SUBJECT_FILLER.test(bare) || SUBJECT_CLOSED.test(bare) || PROVISION_HEAD.test(bare)) return false;
  if (/(?:ie)?s$/i.test(bare) && bare.length > 3) return true;
  const nextBare = wordBare(next ?? "");
  return !nextBare || LIMIT_BOUNDARY.test(nextBare);
}

function subjectFromWords(text: string): string | null {
  const words = text.split(/\s+/).filter(Boolean);
  let embedded = false;
  for (let end = 1; end < words.length; end += 1) {
    const word = words[end] ?? "";
    const bare = wordBare(word);
    if (embedded) {
      if (/ed$/i.test(bare)) embedded = false;
      continue;
    }
    if (EMBEDDED_LIMIT.test(bare)) {
      embedded = true;
      continue;
    }
    if (!isPredicate(word, words[end + 1])) continue;
    const subject = words.slice(0, end).join(" ");
    const rest = words.slice(end).join(" ");
    if (acceptProvisionSubject(subject, rest)) return subject;
  }
  return null;
}

function acceptProvisionSubject(subject: string, rest: string): boolean {
  if (/'s\b/i.test(subject) || /\bof the\b/i.test(subject)) return false;
  if (/\b(?:below|following|hereunder|above)\s+(?:the|a|an|this|that|those|these)\b/i.test(subject)) return false;
  const asFollows = /^(?:is|are)\s+as\s+follows\b/i.test(rest);
  return subjectIsFollowingProvisions(subject, asFollows);
}

function subjectIsFollowingProvisions(subject: string, asFollows: boolean): boolean {
  const qual = subject.search(/\b(?:until|before|after|when|where|while|if|unless)\b/i);
  const core = (qual > 0 ? subject.slice(0, qual) : subject).trim();
  const words = core.split(/\s+/).map((word) => wordBare(word)).filter(Boolean);
  const content = words.filter((word) => !SUBJECT_DET.test(word) && !SUBJECT_POINTER.test(word) && !SUBJECT_FILLER.test(word) && !SUBJECT_CLOSED.test(word));
  if (content.length === 0) return words.some((word) => SUBJECT_POINTER.test(word) || /^(?:these|those|all|each)$/i.test(word));
  const licensed = asFollows || /\b(?:each|all)\b/i.test(subject) || words.some((word) => SUBJECT_POINTER.test(word));
  return content.every((word) => PROVISION_HEAD.test(word) || (licensed && isSingularProvision(word)));
}

function limitsThoseProvisions(body: string): boolean {
  if (requiredQualifierSpans(body).length > 0 || /\bonly\b/i.test(body)) return true;
  if (FRONTED_LIMIT.test(body.trim())) return true;
  const intro = body.search(/\b(?:following|below|these|those|as follows)\b/i);
  return intro > 0 && body.slice(0, intro).includes(",");
}

function isLimitingChapeau(text: string): boolean {
  const form = classifyClause(text, { v2: true });
  if (form === "NAMED_ACTOR_MAY" || form === "NAMED_ACTOR_DUTY" || form === "PASSIVE_MAY" || form === "SUBJECTLESS_PROHIBITION") return false;
  const body = clauseBody(text);
  if (!limitsThoseProvisions(body)) return false;
  return introducesFollowingProvisions(body);
}

function spanWithinGrant(spanText: string, grant: SourceGrant, content: string): boolean {
  const parent = grant.leadPath ?? parentMarkerPath(grant.path);
  const above = grant.leadPath ? previousSiblingPath(content, grant.leadPath) : null;
  const aboveText = above ? indexClauseSentences(content).filter((sentence) => sentence.path === above).map((sentence) => sentence.text).join(" ") : "";
  const aboveLead = above && aboveText && isLimitingChapeau(aboveText) ? above : null;
  const span = p924Normalize(spanText);
  const covered = indexClauseSentences(content).filter((sentence) => {
    const body = spanStem(sentence.text);
    return body.length > 0 && span.includes(body);
  });
  if (covered.length > 0) {
    const hasGrant = covered.some((sentence) => sentence.path === grant.path && sentence.index === grant.index);
    const allowed = covered.every((sentence) =>
      (sentence.path === grant.path && sentence.index === grant.index)
      || (parent !== null && sentence.path === parent)
      || (aboveLead !== null && sentence.path === aboveLead));
    return hasGrant && allowed;
  }
  if (!spanInsideOneClause(spanText, grant.text)) return false;
  if (!grant.leadPath) return true;
  const item = indexClauseSentences(content).find((sentence) => sentence.path === grant.path && sentence.index === grant.index);
  const itemBody = item ? spanStem(item.text) : "";
  return itemBody.length > 0 && span.includes(itemBody);
}

/** Carried-qualifier check for the clause a verified named-may bundle already chose. */
export function attestedNamedMayClaimHonoured(input: {
  content: string;
  question: string;
  path?: readonly string[] | null;
  heading?: string | null;
  clauseText: string;
  servedClaim: string;
}): boolean {
  const clausePath = [...(input.path ?? [])];
  const clauseHeading = input.heading ?? null;
  const grants = sourceGrants(input.content, input.question, clausePath, clauseHeading);
  const grant = grantMatchingClause(grants, input.clauseText);
  if (!grant) return claimHonoursClauseQualifiers(input.servedClaim, input.clauseText, { spans: [], only: false });
  return claimHonoursClauseQualifiers(input.servedClaim, grant.text, carriedQualifierSpans(input.content, grant, grants, clausePath, clauseHeading));
}

export function spanWithinAttestedGrant(input: {
  content: string;
  question: string;
  path?: readonly string[] | null;
  heading?: string | null;
  clauseText: string;
  spanText: string;
  bundle: GranteeAttestationBundle;
}): boolean {
  if (spanWithinAttestedClause(input.spanText, input.content, input.bundle)) return true;
  const grants = sourceGrants(input.content, input.question, [...(input.path ?? [])], input.heading ?? null);
  const grant = grantMatchingClause(grants, input.clauseText);
  if (!grant) return false;
  return spanWithinGrant(input.spanText, grant, input.content);
}

export function servedClaimHonoursQualifiers(claim: string, content: string, bundle: GranteeAttestationBundle): boolean {
  const clauseText = attestedClauseText(content, bundle);
  if (!clauseText) return false;
  const recomputed = governingCheckV2Active()
    ? qualifiersForHonour(clauseText, content, bundle.attestation.clauseLocator, bundle.attestation.formEnum, true)
    : requiredQualifierSpans(clauseText);
  if (!qualifiersEqual(recomputed, bundle.attestation.requiredQualifiers)) return false;
  const normalizedClaim = p924Normalize(claim);
  if (!recomputed.every((span) => normalizedClaim.includes(p924Normalize(span)))) return false;
  const claimOnly = /\bonly\b/i.test(normalizedClaim);
  const clauseOnly = /\bonly\b/i.test(p924Normalize(clauseText));
  if (claimOnly && !clauseOnly) return false;
  return true;
}

export function governingCheckClearsHolder(input: {
  governingCheck: boolean;
  bundle: GranteeAttestationBundle | null | undefined;
  unit: AttestationUnit;
  question: string;
  setting: string;
  spanText: string;
  servedClaim: string;
}): boolean {
  if (input.governingCheck !== true) return false;
  if (!verifyV1AttestationForUnit(input.bundle, input.unit, input.question, input.setting)) return false;
  if (!input.bundle) return false;
  if (!spanWithinAttestedClause(input.spanText, input.unit.sectionContent, input.bundle)) return false;
  if (!servedClaimHonoursQualifiers(input.servedClaim, input.unit.sectionContent, input.bundle)) return false;
  return true;
}

export function governingHolderStatus<T extends string>(
  raw: T,
  authority: AttestationUnit,
  question: string,
  setting: string,
  attestations: ReadonlyMap<string, GranteeAttestationBundle> | undefined,
  governingCheck: boolean,
): T | "holder" {
  if (governingCheck !== true || raw === "holder") return raw;
  const bundle = attestations?.get(authority.sectionId);
  if (verifyV1AttestationForUnit(bundle, authority, question, setting)) return "holder";
  return raw;
}

export function guardSmokeFromReport(
  report: { candidateCount: number; outcomes: readonly { reason: string }[] },
  candidateCap = report.candidateCount,
): HybridRetrievalSmokeGuardExtension {
  const reasons: HybridGuardRejectionEnum[] = [];
  let guardRejectedCount = 0;
  for (const outcome of report.outcomes) {
    const reason = String(outcome.reason ?? "");
    if (!reason.startsWith("guard:")) continue;
    guardRejectedCount += 1;
    let code = reason.slice("guard:".length);
    if (code.startsWith("scope:")) code = "scope_mismatch";
    if (!GUARD_REASONS.has(code)) continue;
    const typed = code as HybridGuardRejectionEnum;
    if (!reasons.includes(typed) && reasons.length < 5) reasons.push(typed);
  }
  const cap = Number.isFinite(candidateCap) ? Math.max(0, Math.trunc(candidateCap)) : 0;
  const count = Math.min(Math.max(0, guardRejectedCount), cap);
  return { guardRejectedCount: count, guardReasons: reasons };
}

