import {
  GRANTEE_ACTOR_HEADS,
  granteeAskedActor,
  granteeClauses,
  granteeGuard,
  granteeWords,
  stem,
  type GranteeClause,
} from "@/lib/procedural-mechanisms";

/**
 * Off by default. Set OPEN_ORDER_GRANTEE_PRECISION=1 to admit two shapes the
 * grantee guard otherwise blocks: a duty clause whose own verb and object are
 * the asked act, and a subjectless negative-only prohibition of that same act.
 * A forum word vetoes a clear only when the operative clause names one forum
 * and the planner setting names the other. The served text is the whole provision.
 */
export const GRANTEE_PRECISION_ENV = "OPEN_ORDER_GRANTEE_PRECISION";

const QUALIFIER_CUT = /\b(?:provided that|provided always|unless|subject to|except when|except where|except|with the leave|by leave|if)\b/i;
const OBJECT_CUT = /\b(?:before|after|until|during|while|when|once|provided that|provided always|unless|subject to|except when|except where|except|with the leave|by leave|if)\b/i;
const HEAD_STOP = new Set(["before", "after", "until", "during", "while", "when", "once", "unless", "if", "provided", "except", "subject"]);
const LIGHT_VERBS = new Set(["begin", "start", "commence"]);
const DETERMINERS = new Set(["the", "a", "an", "any", "this", "that", "these", "those"]);
const FORUM_WORDS = new Set(["house", "chamber", "committee", "committees", "subcommittee", "subcommittees"]);
const QUALIFIER_SENTENCE = /\b(?:provided that|provided always|unless\b|subject to\b|except when\b|except where\b|with the leave\b|by leave\b|\bif\b)\b/i;

type ForumKind = "chamber" | "subordinate" | "both" | "none";

type GuardResult = ReturnType<typeof granteeGuard>;

type AskedAct = { verb: string; objects: string[] };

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

function actBase(word: string): string {
  return stem(String(word ?? "")).replace(/e$/, "").replace(/([b-df-hj-np-tv-z])\1$/, "$1");
}

function isForumWord(word: string): boolean {
  return FORUM_WORDS.has(word) || FORUM_WORDS.has(stem(word)) || FORUM_WORDS.has(actBase(word));
}

function isActorWord(word: string): boolean {
  return GRANTEE_ACTOR_HEADS.has(word) || GRANTEE_ACTOR_HEADS.has(stem(word)) || GRANTEE_ACTOR_HEADS.has(actBase(word));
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

/**
 * Veto only an explicit mismatch. No forum word, or both forum words, leaves
 * the clear to the shape and the operative act.
 */
function forumVeto(clauseText: string, setting: string): boolean {
  const clauseForum = forumKind(cutAt(clauseText, QUALIFIER_CUT));
  const settingForum = forumKind(setting);
  if (clauseForum !== "chamber" && clauseForum !== "subordinate") return false;
  if (settingForum !== "chamber" && settingForum !== "subordinate") return false;
  return clauseForum !== settingForum;
}

function objectRegion(clause: GranteeClause): string {
  const after = cutAt(String(clause.after ?? ""), OBJECT_CUT);
  if (!clause.passive) return after;
  const sentence = String(clause.sentence ?? "");
  const modalAt = sentence.search(/\b(?:may|must|shall)\b/i);
  const before = modalAt >= 0 ? sentence.slice(0, modalAt) : "";
  return `${before} ${after}`;
}

function objectBases(words: readonly string[], verb: string, skip: ReadonlySet<number> = new Set()): string[] {
  const objects: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    if (skip.has(index)) continue;
    const word = words[index] ?? "";
    if (DETERMINERS.has(word) || isForumWord(word) || isActorWord(word)) continue;
    const base = actBase(word);
    if (base.length < 4 || base === verb || isForumWord(base) || isActorWord(base)) continue;
    if (!objects.includes(base)) objects.push(base);
  }
  return objects;
}

function headWords(question: string): string[] {
  const words = granteeWords(question);
  const actor = granteeAskedActor(question);
  const start = actor ? words.length - actor.words.length : 0;
  const head: string[] = [];
  for (let index = Math.max(0, start); index < words.length; index += 1) {
    const word = words[index] ?? "";
    if (HEAD_STOP.has(word)) break;
    if (DETERMINERS.has(word) || word.length < 3) continue;
    head.push(word);
  }
  return head;
}

/** The asked act is the main verb and its objects, before any time or qualifier tail. */
function askedAct(question: string): AskedAct | null {
  const head = headWords(question);
  if (head.length === 0) return null;
  let verbIndex = 0;
  if (LIGHT_VERBS.has(actBase(head[0] ?? "")) && /(?:ing|ed)$/.test(head[1] ?? "")) verbIndex = 1;
  const verb = actBase(head[verbIndex] ?? "");
  if (verb.length < 3) return null;
  const skip = new Set<number>([verbIndex]);
  if (verbIndex === 1) skip.add(0);
  const objects = objectBases(head, verb, skip);
  if (objects.length === 0) return null;
  return { verb, objects };
}

function sameObjects(left: readonly string[], right: readonly string[]): boolean {
  if (left.length === 0 || left.length !== right.length) return false;
  const have = new Set(right);
  return left.every((token) => have.has(token));
}

/**
 * The clause verb and the objects that belong to that verb. A later time
 * phrase, qualifier, subject, modal, or cross-reference does not govern.
 */
function operativeAct(clause: GranteeClause, question: string): boolean {
  const asked = askedAct(question);
  if (!asked || !clause.verbStem) return false;
  const verb = actBase(clause.verbStem || clause.verb);
  if (!verb || verb !== asked.verb) return false;
  return sameObjects(asked.objects, objectBases(granteeWords(objectRegion(clause)), verb));
}

function dutyExemption(base: GuardResult, clauses: GranteeClause[], question: string, setting: string): string | null {
  if (base.reason !== "unmatched-verb") return null;
  const duty = clauses.find((clause) => clause.modal === "must" && !clause.negative && operativeAct(clause, question));
  if (!duty || forumVeto(String(duty.sentence ?? ""), setting)) return null;
  return "duty-clause";
}

function prohibitionExemption(base: GuardResult, clauses: GranteeClause[], question: string, setting: string): string | null {
  if (base.reason !== "unmatched-negative-only") return null;
  const mays = clauses.filter((clause) => clause.modal === "may");
  if (mays.length === 0 || !mays.every((clause) => clause.negative && !statedSubject(clause))) return null;
  if (!mays.every((clause) => operativeAct(clause, question))) return null;
  if (mays.some((clause) => forumVeto(String(clause.sentence ?? ""), setting))) return null;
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
