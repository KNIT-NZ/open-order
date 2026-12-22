import {
  GRANTEE_ACTOR_HEADS,
  contentTokens,
  granteeClauses,
  granteeGuard,
  granteeSelectClause,
  granteeWords,
  type GranteeClause,
} from "@/lib/procedural-mechanisms";

/**
 * Off by default. Set OPEN_ORDER_GRANTEE_PRECISION=1 to admit two shapes the
 * grantee guard otherwise blocks: a duty clause the clause selector matches,
 * and a subjectless negative-only prohibition. Both require the operative
 * clause forum to match the planner setting. A timing clause is admitted only
 * when its own verb and object govern the asked act.
 */
export const GRANTEE_PRECISION_ENV = "OPEN_ORDER_GRANTEE_PRECISION";

const QUALIFIER_CUT = /\b(?:provided that|provided always|unless|subject to|except when|except where|except|with the leave|by leave|if)\b/i;
const OBJECT_CUT = /\b(?:before|after|until|during|while|when|once|provided that|provided always|unless|subject to|except when|except where|except|with the leave|by leave|if)\b/i;
const TEMPORAL = /\b(?:before|after|until|during|while|when|once)\b|\bat\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d)/i;
const SCHEDULING_VERB = /^(?:meet|meets|meeting|met|sit|sits|sitting|sat|rise|rises|rising|rose|adjourn|adjourns|adjourning|adjourned|postpone|postpones|postponing|postponed|defer|defers|deferring|deferred|circulate|circulates|circulating|circulated|waive|waives|waiving|waived)$/i;
const QUALIFIER_SENTENCE = /\b(?:provided that|provided always|unless\b|subject to\b|except when\b|except where\b|with the leave\b|by leave\b|\bif\b)\b/i;
const FORUM_STEMS = new Set(["house", "chamber", "committee", "committees", "subcommittee", "subcommittees"]);

type ForumKind = "chamber" | "subordinate" | "both" | "none";

type GuardResult = ReturnType<typeof granteeGuard>;

export type PrecisionDecision = GuardResult & {
  qualifiers: string[];
  servedText: string;
};

export function granteePrecisionFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[GRANTEE_PRECISION_ENV] === "1";
}

function statedSubject(clause: GranteeClause): boolean {
  if (clause.passive) return clause.byActors.length > 0;
  if (!clause.subject) return false;
  if (clause.subject.universal) return true;
  return clause.subject.conjuncts.length > 0;
}

function cutAt(text: string, pattern: RegExp): string {
  const index = text.search(pattern);
  return index >= 0 ? text.slice(0, index) : text;
}

function forumKind(text: string): ForumKind {
  const words = new Set(granteeWords(text.replace(/\bcommittees?\s+of\s+the\s+whole(?:\s+house)?\b/gi, " chamber ")));
  const chamber = words.has("house") || words.has("chamber");
  const subordinate = ["committee", "committees", "subcommittee", "subcommittees"].some((word) => words.has(word));
  if (chamber && subordinate) return "both";
  if (chamber) return "chamber";
  if (subordinate) return "subordinate";
  return "none";
}

/** Chamber aligns with chamber, and a subordinate body with a subordinate body. Anything else stays blocked. */
function forumsAlign(clauseText: string, setting: string): boolean {
  const clauseForum = forumKind(cutAt(clauseText, QUALIFIER_CUT));
  const settingForum = forumKind(setting);
  return clauseForum !== "none" && clauseForum !== "both" && clauseForum === settingForum;
}

function objectRegion(clause: GranteeClause): string {
  const after = cutAt(String(clause.after ?? ""), OBJECT_CUT);
  if (!clause.passive) return after;
  const sentence = String(clause.sentence ?? "");
  const modalAt = sentence.search(/\b(?:may|must|shall)\b/i);
  const before = modalAt >= 0 ? sentence.slice(0, modalAt) : "";
  return `${before} ${after}`;
}

/** Object stems of the operative clause, excluding its verb, forum, and actor. The temporal tail is not included. */
function objectStems(clause: GranteeClause): string[] {
  const verb = clause.verbStem || clause.verb;
  return contentTokens(objectRegion(clause)).filter((token) =>
    token !== verb && !FORUM_STEMS.has(token) && !GRANTEE_ACTOR_HEADS.has(token));
}

function objectAligned(clause: GranteeClause, question: string): boolean {
  const objects = objectStems(clause);
  if (objects.length === 0) return false;
  const asked = new Set(contentTokens(question));
  return objects.some((token) => asked.has(token));
}

function isTimingClause(clause: GranteeClause): boolean {
  if (!SCHEDULING_VERB.test(clause.verb)) return false;
  return TEMPORAL.test(`${clause.sentence ?? ""} ${clause.after ?? ""}`);
}

/**
 * The clause's own verb must be the one clause selection matched, and its object
 * must sit in the clause rather than in a later time phrase. Generic time words
 * and sentence-wide overlap do not count.
 */
function operativeAct(clause: GranteeClause, question: string): boolean {
  if (!clause.verbStem) return false;
  return granteeSelectClause([clause], question) === clause && objectAligned(clause, question);
}

function dutyExemption(base: GuardResult, clauses: GranteeClause[], question: string, setting: string): string | null {
  if (base.reason !== "unmatched-verb") return null;
  const duty = granteeSelectClause(clauses.filter((clause) => clause.modal === "must"), question);
  if (!duty || !objectAligned(duty, question)) return null;
  if (isTimingClause(duty) && !operativeAct(duty, question)) return null;
  if (!forumsAlign(String(duty.sentence ?? ""), setting)) return null;
  return "duty-clause";
}

function prohibitionExemption(base: GuardResult, clauses: GranteeClause[], question: string, setting: string): string | null {
  if (base.reason !== "unmatched-negative-only") return null;
  const mays = clauses.filter((clause) => clause.modal === "may");
  if (mays.length === 0 || !mays.every((clause) => clause.negative && !statedSubject(clause))) return null;
  if (mays.some((clause) => isTimingClause(clause) && !operativeAct(clause, question))) return null;
  if (!mays.every((clause) => forumsAlign(String(clause.sentence ?? ""), setting))) return null;
  return "subjectless-prohibition";
}

function exemption(base: GuardResult, source: string, question: string, setting: string): string | null {
  if (!base.fires) return null;
  const clauses = granteeClauses(source).filter((clause) => !clause.copula);
  return dutyExemption(base, clauses, question, setting)
    ?? prohibitionExemption(base, clauses, question, setting);
}

/** Qualifier sentences that stay with a served provision. */
export function attachedQualifiers(source: string): string[] {
  return String(source ?? "")
    .split(/(?<=[.;])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0 && QUALIFIER_SENTENCE.test(sentence));
}

/** True when every qualifier sentence is still present in the served text. */
export function qualifiersPreserved(served: string, source: string): boolean {
  const qualifiers = attachedQualifiers(source);
  if (qualifiers.length === 0) return true;
  const text = String(served ?? "");
  return qualifiers.every((sentence) => text.includes(sentence));
}

/**
 * Re-read a firing guard result. The base guard is unchanged. A pass keeps the
 * whole provision. A unit that is not one of the two shapes stays blocked.
 */
export function refineGranteeDecision(input: {
  question: string;
  source: string;
  label?: string;
  askedBody?: string;
  setting?: string;
}): PrecisionDecision {
  const source = String(input.source ?? "");
  const question = String(input.question ?? "");
  const base = granteeGuard(String(input.askedBody ?? ""), source, {
    question,
    label: input.label,
  });
  const qualifiers = attachedQualifiers(source);
  const servedText = source;
  const reason = exemption(base, source, question, String(input.setting ?? ""));
  if (!reason) return { ...base, qualifiers, servedText };
  return { ...base, fires: false, reason, qualifiers, servedText };
}
