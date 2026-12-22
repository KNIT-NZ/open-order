/**
 * Governing-act grantee check (v1). In memory only. No model call, no logging of
 * question text, answer text, provision text, operative quotes, or query hashes.
 * Active only when OPEN_ORDER_P924_GOVERNING_CHECK is "1", or when a caller passes
 * an explicit boolean. The flag is read, never written.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import {
  GRANTEE_ACTOR_HEADS,
  granteeAskedActor,
  granteeClauseGrantees,
  granteeClauses,
  granteeFold,
  granteeHeadMatches,
  stem,
  type GranteeClause,
  type GranteeHead,
} from "@/lib/procedural-mechanisms.js";
import rawParams from "./hybrid-retrieval-params.json";

export const GOVERNING_CHECK_ENV = "OPEN_ORDER_P924_GOVERNING_CHECK";
export const ATTEST_PARAMS_VERSION = "p924-attest-v2";
export const ATTEST_SCHEMA_TAG = "p924-attest-v2";

export type FormEnum =
  | "NAMED_ACTOR_MAY"
  | "NAMED_ACTOR_DUTY"
  | "SUBJECTLESS_PROHIBITION"
  | "PASSIVE_MAY"
  | "SUBJECT_TO_COMPANION"
  | "NON_MODAL_OR_AMBIGUOUS";

export const V1_HONOURED_FORMS: ReadonlySet<FormEnum> = new Set<FormEnum>(["NAMED_ACTOR_MAY"]);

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
  const hits = indexClauseSentences(content).filter((sentence) => p924Normalize(sentence.text).includes(needle));
  if (hits.length !== 1) return null;
  const hit = hits[0];
  return { locator: `${sectionKey}#${hit.path}@s${hit.index}`, text: hit.text };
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

export function classifyClause(sentence: string): FormEnum {
  const trimmed = String(sentence ?? "").trim();
  if (!trimmed) return "NON_MODAL_OR_AMBIGUOUS";
  if (SUBJECT_TO_LEAD.test(trimmed) || SUBJECT_TO_LEAD.test(trimmed.replace(BM_MARKER, ""))) return "SUBJECT_TO_COMPANION";
  const primary = primaryText(trimmed);
  const clauses = granteeClauses(primary).filter((clause) => !clause.copula);
  const namedMay = clauses.some(isNamedMay);
  const passive = clauses.some((clause) => clause.modal === "may" && clause.passive);
  const namedDuty = clauses.some((clause) => clause.modal === "must" && !clause.passive && namedActorToken(clause) !== null);
  const copulaDuty = /\b(?:is|are)\s+(?:required\s+to|to)\s+[a-z]/i.test(primary);
  const cannot = /\bcannot\b/i.test(primary) || /\bno\s+[a-z]+\s+may\b/i.test(primary);
  const subjectless = clauses.some(isSubjectlessProhibition) || (cannot && !namedMay && !passive);
  const duty = (namedDuty || copulaDuty) && !namedMay;
  const forms = [namedMay, duty, passive, subjectless].filter(Boolean).length;
  if (namedMay && (passive || namedDuty || copulaDuty)) return "NON_MODAL_OR_AMBIGUOUS";
  if (forms !== 1) return "NON_MODAL_OR_AMBIGUOUS";
  if (namedMay) return "NAMED_ACTOR_MAY";
  if (duty) return "NAMED_ACTOR_DUTY";
  if (passive) return "PASSIVE_MAY";
  if (subjectless) return "SUBJECTLESS_PROHIBITION";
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
): ClauseExtraction | null {
  const formEnum = classifyClause(sentence);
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
    return {
      formEnum,
      detActor: actor ?? "",
      detAction: action?.detAction ?? "",
      detActionVerb: action?.verb ?? "",
      detForum: forum,
      requiredQualifiers: qualifiers,
    };
  }
  if (formEnum === "SUBJECTLESS_PROHIBITION") {
    return { formEnum, detActor: "universal", detAction: "", detActionVerb: "", detForum: forum, requiredQualifiers: qualifiers };
  }
  if (formEnum === "PASSIVE_MAY") {
    const clause = clauses.find((item) => item.modal === "may" && item.passive);
    const verb = clause?.verbStem || stem(clause?.verb ?? "");
    return { formEnum, detActor: "", detAction: verb ? `may:${verb}` : "", detActionVerb: verb, detForum: forum, requiredQualifiers: qualifiers };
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

export function buildGranteeAttestationBundle(input: {
  candidate: GoverningCheckCandidate;
  assessment: GoverningCheckAssessment;
  params: GoverningCheckParams;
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
  const extracted = extractClausePredicate(located.text, parts.path, parts.heading);
  if (!extracted || extracted.formEnum !== "NAMED_ACTOR_MAY" || !agrees(extracted, verify)) return null;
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
    requiredQualifiers: extracted.requiredQualifiers,
  });
  return {
    attestation: {
      unitId: parts.sectionId,
      clauseLocator: located.locator,
      formEnum: "NAMED_ACTOR_MAY",
      predicateInputHash: hash,
      requiredQualifiers: extracted.requiredQualifiers,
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

export function verifyV1AttestationForUnit(
  bundle: GranteeAttestationBundle | null | undefined,
  unit: AttestationUnit,
  question: string,
  setting: string,
): boolean {
  try {
    if (!bundle) return false;
    if (bundle.attestation.unitId !== unit.sectionId) return false;
    if (bundle.paramsVersion !== ATTEST_PARAMS_VERSION) return false;
    const located = sentenceAtLocator(unit.sectionContent, bundle.attestation.clauseLocator);
    if (!located) return false;
    if (p924Normalize(located.text) !== p924Normalize(bundle.clauseText)) return false;
    const sameText = indexClauseSentences(unit.sectionContent).filter((sentence) => p924Normalize(sentence.text) === p924Normalize(bundle.clauseText));
    if (sameText.length !== 1) return false;
    if (sameText[0]?.path !== located.path || sameText[0]?.index !== located.index) return false;
    const extracted = extractClausePredicate(located.text, unit.path ?? [], unit.heading ?? null);
    if (!extracted) return false;
    if (extracted.formEnum !== bundle.attestation.formEnum) return false;
    if (!agrees(extracted, bundle.verifyFields)) return false;
    if (!qualifiersEqual(extracted.requiredQualifiers, bundle.attestation.requiredQualifiers)) return false;
    const recomputed = predicateInputHash({
      schemaVersion: schemaVersionString(),
      unitId: unit.sectionId,
      sectionContent: unit.sectionContent,
      clauseLocator: bundle.attestation.clauseLocator,
      clauseText: located.text,
      formEnum: extracted.formEnum,
      detActor: extracted.detActor,
      detAction: extracted.detAction,
      detForum: extracted.detForum,
      actorInRule: bundle.verifyFields.actorInRule,
      actionInRule: bundle.verifyFields.actionInRule,
      forumInRule: bundle.verifyFields.forumInRule,
      requiredQualifiers: extracted.requiredQualifiers,
    });
    if (!hashesEqual(recomputed, bundle.attestation.predicateInputHash)) return false;
    if (!detActorMatchesAsked(extracted.detActor, question)) return false;
    if (extracted.detForum === "UNSPECIFIED") return false;
    if (p924Normalize(setting).length > 0 && !forumMatchesSetting(extracted.detForum, setting)) return false;
    if (extracted.formEnum !== "NAMED_ACTOR_MAY" || bundle.attestation.formEnum !== "NAMED_ACTOR_MAY") return false;
    if (!V1_HONOURED_FORMS.has(extracted.formEnum) || !V1_HONOURED_FORMS.has(bundle.attestation.formEnum)) return false;
    return true;
  } catch {
    return false;
  }
}

export function spanWithinAttestedClause(spanText: string, content: string, bundle: GranteeAttestationBundle): boolean {
  const located = sentenceAtLocator(content, bundle.attestation.clauseLocator);
  if (!located) return false;
  if (p924Normalize(located.text) !== p924Normalize(bundle.clauseText)) return false;
  const span = p924Normalize(spanText);
  const clause = p924Normalize(located.text);
  if (!span || !clause) return false;
  return span === clause || clause.includes(span);
}

export function servedClaimHonoursQualifiers(claim: string, content: string, bundle: GranteeAttestationBundle): boolean {
  const located = sentenceAtLocator(content, bundle.attestation.clauseLocator);
  if (!located) return false;
  const recomputed = requiredQualifierSpans(located.text);
  if (!qualifiersEqual(recomputed, bundle.attestation.requiredQualifiers)) return false;
  const normalizedClaim = p924Normalize(claim);
  if (!recomputed.every((span) => normalizedClaim.includes(p924Normalize(span)))) return false;
  const claimOnly = /\bonly\b/i.test(normalizedClaim);
  const clauseOnly = /\bonly\b/i.test(p924Normalize(located.text));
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

