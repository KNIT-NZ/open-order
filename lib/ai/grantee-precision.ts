import {
  granteeAskedActor,
  granteeClauses,
  granteeGuard,
  granteeSelectClause,
} from "@/lib/procedural-mechanisms";

/**
 * Off by default. Set OPEN_ORDER_GRANTEE_PRECISION=1 to stop the grantee guard
 * treating duty, subjectless, and timetable clauses as grants to another body.
 */
export const GRANTEE_PRECISION_ENV = "OPEN_ORDER_GRANTEE_PRECISION";

const TIMETABLE_VERBS = new Set([
  "meet", "sit", "rise", "adjourn", "commence", "resume", "lapse", "expire", "begin", "close", "open",
]);

const QUALIFIER_SENTENCE = /\b(?:provided that|provided always|unless\b|subject to\b|except when\b|except where\b|with the leave\b|by leave\b|\bif\b)\b/i;

type GuardClause = {
  modal?: string;
  negative?: boolean;
  passive?: boolean;
  copula?: boolean;
  verb?: string;
  verbStem?: string;
  after?: string;
  sentence?: string;
  subject?: { universal?: boolean; conjuncts?: unknown[] } | null;
  byActors?: unknown[];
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

function statedSubject(clause: GuardClause | null): boolean {
  if (!clause) return false;
  if (clause.passive) return Array.isArray(clause.byActors) && clause.byActors.length > 0;
  if (!clause.subject) return false;
  if (clause.subject.universal) return true;
  return Array.isArray(clause.subject.conjuncts) && clause.subject.conjuncts.length > 0;
}

function isTimingProcedure(clause: GuardClause | null): boolean {
  if (!clause || clause.negative) return false;
  const stem = String(clause.verbStem || clause.verb || "");
  if (!TIMETABLE_VERBS.has(stem)) return false;
  return /\b(?:at|on|before|after|during|until|from|by|when|once)\b/i.test(String(clause.after ?? ""));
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

function exemption(base: GuardResult, source: string, question: string): string | null {
  if (!base.fires) return null;
  const clauses = (granteeClauses(source) as GuardClause[]).filter((clause) => !clause.copula);
  const questionHasActor = granteeAskedActor(question) !== null;
  if (base.reason === "unmatched-verb") {
    const duty = granteeSelectClause(clauses.filter((clause) => clause.modal === "must"), question);
    if (duty) return "duty-not-power";
    if (!questionHasActor && clauses.some((clause) => clause.modal === "must")) return "duty-not-power";
  }
  if (base.reason === "unparseable" && !statedSubject(base.clause)) return "subjectless-may";
  if (base.reason === "unmatched-negative-only") {
    const mays = clauses.filter((clause) => clause.modal === "may");
    if (mays.length > 0 && mays.every((clause) => clause.negative && !statedSubject(clause))) return "subjectless-prohibition";
  }
  if ((base.reason === "different-body" || base.reason === "negative-different-body") && isTimingProcedure(base.clause)) {
    return "timing-procedure";
  }
  return null;
}

/**
 * Re-read a guard result. The base guard is unchanged; this only runs when the
 * precision selector is on. A pass keeps the whole provision, qualifiers included.
 */
export function refineGranteeDecision(input: {
  question: string;
  source: string;
  label?: string;
  askedBody?: string;
}): PrecisionDecision {
  const source = String(input.source ?? "");
  const question = String(input.question ?? "");
  const base = asResult(granteeGuard(String(input.askedBody ?? ""), source, {
    question,
    label: input.label,
  }));
  const qualifiers = attachedQualifiers(source);
  const servedText = source;
  const reason = exemption(base, source, question);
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
