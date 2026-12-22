import {
  GRANTEE_ACTOR_HEADS,
  granteeAskedActor,
  granteeClauses,
  granteeGuard,
  granteeWords,
  stem,
} from "@/lib/procedural-mechanisms";

/**
 * Off by default. Set OPEN_ORDER_GRANTEE_PRECISION=1 to stop the grantee guard
 * treating duty, subjectless, and timetable clauses as grants to another body.
 */
export const GRANTEE_PRECISION_ENV = "OPEN_ORDER_GRANTEE_PRECISION";

const TIMETABLE_VERBS = new Set([
  "meet", "sit", "rise", "adjourn", "commence", "resume", "lapse", "expire", "begin", "close", "open",
]);

const LIGHT_VERBS = new Set(["make", "made", "be", "have", "do", "take", "taken"]);

const ACT_SYNONYMS: readonly (readonly string[])[] = [
  ["record", "enter", "log"],
  ["move", "motion"],
  ["suspend", "suspension"],
  ["postpone", "defer"],
  ["file", "lodge"],
];

const OBJECT_STOP = new Set([
  "when", "before", "after", "until", "while", "where", "once", "if", "unless", "provided",
  "during", "following", "prior", "then",
]);

const SKIP_OBJECT = new Set([
  "the", "a", "an", "any", "this", "that", "these", "those", "be", "is", "are", "was", "were",
  "to", "of", "for", "on", "in", "at", "by", "and", "or",
]);

const QUESTION_SKIP = new Set([
  ...SKIP_OBJECT,
  "when", "what", "who", "whom", "how", "where", "why", "which",
  "do", "does", "did", "been", "being", "can", "could", "may", "might", "must", "shall", "should", "will", "would",
]);

const QUALIFIER_SENTENCE = /\b(?:provided that|provided always|unless\b|subject to\b|except when\b|except where\b|with the leave\b|by leave\b|\bif\b)\b/i;

const TIMING_TEXT = /\b(?:no later than|not later than|not less than|at least|within|notice|before|after|until|during|once|following|prior|o'clock|days)\b|\bat\s+(?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i;

type GuardHead = { head?: string; pre?: string[] };
type GuardConjunct = { heads?: GuardHead[] };
type GuardClause = {
  modal?: string;
  negative?: boolean;
  passive?: boolean;
  copula?: boolean;
  verb?: string;
  verbStem?: string;
  after?: string;
  sentence?: string;
  subject?: { universal?: boolean; conjuncts?: GuardConjunct[] } | null;
  byActors?: GuardConjunct[];
};

type GuardResult = {
  fires: boolean;
  reason: string;
  clause: GuardClause | null;
  positive?: boolean;
  serve?: { role: "qualified" | "limit"; carry: string[] };
};

export type PrecisionDecision = GuardResult & {
  qualifiers: string[];
  servedText: string;
};

export function granteePrecisionFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[GRANTEE_PRECISION_ENV] === "1";
}

function asResult(value: { fires: boolean; reason: string; clause?: unknown; positive?: boolean; serve?: GuardResult["serve"] }): GuardResult {
  const clause = value.clause && typeof value.clause === "object" ? value.clause as GuardClause : null;
  return {
    fires: value.fires,
    reason: value.reason,
    clause,
    positive: value.positive,
    serve: value.serve,
  };
}

function nominalBase(value: string): string {
  return value.replace(/(tion|sion|ment|ance|ence|ing|al)$/, "");
}

function closeAct(left: string, right: string): boolean {
  const a = stem(String(left ?? ""));
  const b = stem(String(right ?? ""));
  if (!a || !b) return false;
  if (a === b) return true;
  const na = nominalBase(a);
  const nb = nominalBase(b);
  if (na.length >= 4 && nb.length >= 4 && (na === nb || na.startsWith(nb) || nb.startsWith(na))) return true;
  return ACT_SYNONYMS.some((group) => group.some((item) => item === a || item === na) && group.some((item) => item === b || item === nb));
}

function contentStems(text: string, stopAtTemporal = false): string[] {
  const out: string[] = [];
  for (const word of granteeWords(text)) {
    if (stopAtTemporal && OBJECT_STOP.has(word)) break;
    if (SKIP_OBJECT.has(word) || word.length < 3) continue;
    out.push(stem(word));
  }
  return out;
}

function clauseObjectStems(clause: GuardClause): string[] {
  const stems: string[] = [];
  if (clause.passive) {
    const before = String(clause.sentence ?? "").split(/\b(?:may|must|shall)\b/i)[0] ?? "";
    stems.push(...contentStems(before, true));
  }
  stems.push(...contentStems(String(clause.after ?? ""), true));
  return stems;
}

function objectMatches(asked: readonly string[], clause: GuardClause): boolean {
  if (asked.length === 0) return true;
  const have = new Set(clauseObjectStems(clause));
  return asked.every((item) => have.has(item));
}

function sentenceHasAct(text: string, verb: string, objects: readonly string[]): boolean {
  const words = granteeWords(text);
  const verbOk = words.some((word) => closeAct(word, verb));
  if (!verbOk) return false;
  if (objects.length === 0) return true;
  const stems = new Set(words.map((word) => stem(word)));
  return objects.every((item) => stems.has(item));
}

function operativeAct(clause: GuardClause, verb: string): boolean {
  if (closeAct(String(clause.verbStem || clause.verb || ""), verb)) return true;
  if (!LIGHT_VERBS.has(String(clause.verbStem || ""))) return false;
  return granteeWords(String(clause.sentence ?? "")).some((word) => word !== clause.verb && closeAct(word, verb));
}

function actorHeads(clause: GuardClause): string[] {
  const heads: string[] = [];
  const take = (conjuncts: GuardConjunct[] | undefined) => {
    for (const conjunct of conjuncts ?? []) {
      for (const head of conjunct.heads ?? []) {
        const name = String(head.head ?? "");
        if (GRANTEE_ACTOR_HEADS.has(name)) heads.push(name);
      }
    }
  };
  if (!clause.passive) take(clause.subject?.conjuncts);
  take(clause.byActors);
  return heads;
}

function explicitActor(clause: GuardClause): boolean {
  return actorHeads(clause).length > 0;
}

function differentBodyGovernsAct(clauses: readonly GuardClause[], askedHead: string | null, verb: string, objects: readonly string[]): boolean {
  for (const clause of clauses) {
    if (!operativeAct(clause, verb) || !objectMatches(objects, clause)) continue;
    const heads = actorHeads(clause);
    if (heads.length === 0 || !askedHead) continue;
    if (TIMETABLE_VERBS.has(String(clause.verbStem || "")) && TIMING_TEXT.test(`${clause.sentence ?? ""} ${clause.after ?? ""}`)) continue;
    if (heads.some((head) => head !== askedHead)) return true;
  }
  return false;
}

function subjectlessMatch(clauses: readonly GuardClause[], verb: string, objects: readonly string[]): GuardClause | null {
  for (const clause of clauses) {
    if (clause.modal !== "may") continue;
    if (explicitActor(clause)) continue;
    if (!operativeAct(clause, verb) || !objectMatches(objects, clause)) continue;
    return clause;
  }
  return null;
}

function equivalentClause(clauses: readonly GuardClause[], verb: string, objects: readonly string[], askedHead: string | null): GuardClause | null {
  for (const clause of clauses) {
    if (!operativeAct(clause, verb) || !objectMatches(objects, clause)) continue;
    const heads = actorHeads(clause);
    if (askedHead && heads.some((head) => head !== askedHead)) continue;
    return clause;
  }
  return null;
}

function timingClause(clauses: readonly GuardClause[], verb: string, objects: readonly string[], askedHead: string | null): GuardClause | null {
  for (const clause of clauses) {
    const text = `${clause.sentence ?? ""} ${clause.after ?? ""}`;
    if (!TIMING_TEXT.test(text) || !sentenceHasAct(text, verb, objects)) continue;
    if (operativeAct(clause, verb) && askedHead && actorHeads(clause).some((head) => head !== askedHead)) {
      if (!TIMETABLE_VERBS.has(String(clause.verbStem || ""))) continue;
    }
    return clause;
  }
  return null;
}

function actFromWords(words: readonly string[], verbFirst: boolean): { verb: string; objects: string[] } {
  const kept = words.filter((word) => !QUESTION_SKIP.has(word) && word.length >= 3 && !OBJECT_STOP.has(word));
  const last = kept[kept.length - 1] ?? "";
  const trailingVerb = !verbFirst && /(?:ed|ing|en)$/.test(last) && kept.length > 1;
  if (trailingVerb) {
    return { verb: stem(last), objects: kept.slice(0, -1).map((word) => stem(word)) };
  }
  return { verb: stem(kept[0] ?? ""), objects: kept.slice(1).map((word) => stem(word)) };
}

function parseAskedAct(question: string, askedBody: string): { head: string | null; verb: string; objects: string[] } {
  const asked = granteeAskedActor(question) ?? granteeAskedActor(askedBody);
  const parsed = asked?.words?.length ? actFromWords(asked.words, true) : actFromWords(granteeWords(question), false);
  return { head: asked?.head ?? null, verb: parsed.verb, objects: parsed.objects };
}

function exemption(base: GuardResult, source: string, question: string, askedBody: string): string | null {
  if (!base.fires) return null;
  const clauses = (granteeClauses(source) as GuardClause[]).filter((clause) => !clause.copula);
  const asked = parseAskedAct(question, askedBody);
  if (!asked.verb) return null;
  if (differentBodyGovernsAct(clauses, asked.head, asked.verb, asked.objects)) return null;
  const subjectless = subjectlessMatch(clauses, asked.verb, asked.objects);
  if (subjectless && (base.reason === "unparseable" || base.reason === "different-body" || base.reason === "unmatched-verb" || base.reason === "unmatched-negative-only")) {
    return subjectless.negative ? "subjectless-prohibition" : "subjectless-may";
  }
  if (base.reason === "unmatched-verb") {
    const hit = equivalentClause(clauses, asked.verb, asked.objects, asked.head);
    if (hit) return hit.modal === "must" ? "duty-not-power" : "act-equivalent";
  }
  if ((base.reason === "different-body" || base.reason === "negative-different-body" || base.reason === "unmatched-verb" || base.reason === "unparseable")
    && timingClause(clauses, asked.verb, asked.objects, asked.head)) {
    return "timing-procedure";
  }
  return null;
}

/** Sentences in the same provision that a served grant has to keep. */
export function attachedQualifiers(source: string): string[] {
  return String(source ?? "")
    .split(/(?<=[.;])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0 && QUALIFIER_SENTENCE.test(sentence));
}

/** True when every condition, leave override, and proviso sentence is still in the served text. */
export function qualifiersPreserved(served: string, source: string): boolean {
  const qualifiers = attachedQualifiers(source);
  if (qualifiers.length === 0) return true;
  const text = String(served ?? "");
  return qualifiers.every((sentence) => text.includes(sentence));
}

/**
 * Re-read a guard result. The base guard is unchanged; this only runs when the
 * precision selector is on. A pass keeps the whole provision, qualifiers included.
 * A unit that does not govern the asked act is never cleared.
 */
export function refineGranteeDecision(input: {
  question: string;
  source: string;
  label?: string;
  askedBody?: string;
}): PrecisionDecision {
  const source = String(input.source ?? "");
  const question = String(input.question ?? "");
  const askedBody = String(input.askedBody ?? "");
  const base = asResult(granteeGuard(askedBody, source, {
    question,
    label: input.label,
  }));
  const qualifiers = attachedQualifiers(source);
  const servedText = source;
  const reason = exemption(base, source, question, askedBody);
  if (!reason) return { ...base, qualifiers, servedText };
  return { ...base, fires: false, reason, qualifiers, servedText };
}

export type CandidateBodyStatus = "fixture" | "corpus" | "absent";

export type CandidateBody = {
  status: CandidateBodyStatus;
  body: string | null;
};

type CorpusSection = { citationLabel: string; sectionContent: string };

function paragraph(whole: string, marker: string): string | null {
  const found = whole.split(/\n\s*(?=\(\d+[A-Za-z]*\)\s)/).find((part) => part.trim().startsWith(marker));
  return found ? found.trim() : null;
}

/**
 * Fixture text wins. A label that is only in the corpus, including a numbered
 * paragraph of a corpus section, is still evaluated. Absence is not a recovery failure.
 */
export function lookupCandidateBody(
  label: string,
  input: { fixtures: ReadonlyMap<string, string>; corpus: readonly CorpusSection[] },
): CandidateBody {
  const key = String(label ?? "").trim();
  if (!key) return { status: "absent", body: null };
  const fromFixture = input.fixtures.get(key);
  if (fromFixture) return { status: "fixture", body: fromFixture };
  const fromCorpus = input.corpus.find((row) => row.citationLabel === key)?.sectionContent;
  if (fromCorpus) return { status: "corpus", body: fromCorpus };
  const parent = /^(.*)\(([^)]+)\)$/.exec(key);
  if (!parent?.[1] || !parent[2]) return { status: "absent", body: null };
  const parentLabel = parent[1].trim();
  const marker = `(${parent[2]})`;
  const parentFixture = input.fixtures.get(parentLabel);
  if (parentFixture) {
    const part = paragraph(parentFixture, marker);
    return part ? { status: "fixture", body: part } : { status: "absent", body: null };
  }
  const parentCorpus = input.corpus.find((row) => row.citationLabel === parentLabel)?.sectionContent;
  if (!parentCorpus) return { status: "absent", body: null };
  const part = paragraph(parentCorpus, marker);
  return part ? { status: "corpus", body: part } : { status: "absent", body: null };
}

export function evaluateCandidateBody(input: {
  label: string;
  question: string;
  fixtures: ReadonlyMap<string, string>;
  corpus: readonly CorpusSection[];
  precision: boolean;
  askedBody?: string;
}): { status: CandidateBodyStatus; fires: boolean | null; reason: string } {
  const found = lookupCandidateBody(input.label, input);
  if (!found.body) return { status: "absent", fires: null, reason: "absent" };
  if (!input.precision) {
    const base = granteeGuard(String(input.askedBody ?? ""), found.body, { question: input.question, label: input.label });
    return { status: found.status, fires: base.fires, reason: base.reason };
  }
  const refined = refineGranteeDecision({
    question: input.question,
    source: found.body,
    label: input.label,
    askedBody: input.askedBody,
  });
  return { status: found.status, fires: refined.fires, reason: refined.reason };
}
