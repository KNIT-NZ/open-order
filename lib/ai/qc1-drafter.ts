/**
 * Spike drafter with a plain-language contract and hidden evidence spans. Provider-agnostic: the model call is an
 * injected DraftCaller. Planner off, no model check: one draft per row plus at most one repair attempt.
 *
 * Contract (after mapping the flat wire form): { bottom_line, claims[], qualifications[], partials[] }; each item is
 * { claim | text (plain language), unit_id, leaf_id, evidence_span } with an optional second span only for a
 * qualifier or cross-reference that the first span invokes. evidence_span is INTERNAL: it is never rendered, never
 * put in the done payload and never written by the runner. Any parse, schema, length or finish failure withholds.
 */
import { createHash } from "node:crypto";
import { verifyEvidenceClaim, type EvidenceRef, type VerifierUnit } from "./claim-support-verifier";
import { finishReasonCode, QC1_MAX_ITEMS, type DraftCaller, type DraftTransportResult, type UsageCounts } from "./qc1-gemini-adapter";
import { runTimed, type CallLogEntry, type TimedAttempt, type TimerClock } from "./qc1-timeouts";
import { loadXunitTable, xunitGate, XUNIT_TABLE_CODE, XUNIT_UNPARSED, type XunitGateResult, type XunitProposal, type XunitTable } from "./qc1-xunit";

export type Qc1Item = { claim: string; unit_id: string; leaf_id: string; evidence_span: string; second: EvidenceRef | null };
export type Qc1Draft = { bottom_line: string; claims: Qc1Item[]; qualifications: Qc1Item[]; partials: Qc1Item[] };
export type Qc1ItemKind = "claim" | "qualification" | "partial";
export type Qc1ItemVerdict = {
  kind: Qc1ItemKind;
  index: number;
  ok: boolean;
  code: string | null;
  stage: "precheck" | "span" | "coverage" | "checks" | null;
  /** Offsets into the normalised leaf text and sha256 of the normalised span, computed in code. */
  spans: Array<{ unit_id: string; citation: string; start: number; end: number; sha256: string }>;
};
/** One provider attempt in the trace: timer outcome plus finishReason (code) and token counts (numbers) when it answered. */
export type Qc1AttemptTrace = TimedAttempt & { finishReason: string | null; usage: UsageCounts | null };
export type Qc1Outcome = {
  status: "served" | "withheld";
  code: string | null;
  answerText: string;
  donePayload: Record<string, unknown>;
  trace: {
    draft: { attempts: Qc1AttemptTrace[]; code: string | null };
    repair: { state: "repair_none" | "repaired_ok" | "repaired_failed" | "repair_skipped_budget"; attempts: Qc1AttemptTrace[]; code: string | null };
    items: Qc1ItemVerdict[];
    bottomLine: { ok: boolean; code: string | null };
    /** Present only when the cross-unit gate proposes table rows: unit keys only, never question or draft text. */
    xunit?: { proposed: XunitProposal[] };
  };
  /** Present only with keepDrafts: every attempt, draft and repair, served or withheld. */
  drafts?: Qc1KeptDraft[];
};

/**
 * One provider attempt kept for review when keepDrafts is set: the parsed draft (claims and evidence spans), or the
 * reply text when it did not parse. Never put in the trace, the answer or the done payload.
 */
export type Qc1KeptDraft = { task: "draft" | "repair"; code: string | null; draft: Qc1Draft | null; reply: string | null };

export const QC1_SPAN_MIN_WORDS = 6;
export const QC1_SPAN_MAX_WORDS = 60;
export const QC1_TEXT_MAX_CHARS = 600;
export const QC1_KEY_MAX_CHARS = 64;
export const QC1_LEAF_MAX_CHARS = 32;
export const QC1_REPAIR_FLOOR_MS = 75_000 + 1_000 + 5_000;
export const WITHHELD_TEXT = "Open Order could not verify an answer to this question against the cited sources, so no answer is shown.";
/** The served done payload key set at 6fc01c68 (answer-route.ts, the final served done event). */
export const DONE_KEYS = [
  "ok", "degraded", "question", "corpus", "latencyMs", "answerText", "authorities", "rewriteNote", "pruneNote",
  "claimValidationNote", "recoveryAttempts", "evidenceGaps", "missingRequiredSlots",
] as const;

const SYSTEM_INSTRUCTION = [
  "You answer questions about the New Zealand House of Representatives Standing Orders and Speakers Rulings using ONLY the units given.",
  "Reply with one JSON object: {\"bl\": string, \"items\": [{\"k\", \"t\", \"u\", \"l\", \"s\", \"u2\", \"l2\", \"s2\"}]}.",
  "bl: the Bottom line, one plain-language sentence.",
  "k: c for a claim, q for a qualification (condition, exception, limit), p for a partial answer.",
  "t: the claim in plain language. Use the words of the source where you can; do not add any word the source does not support.",
  "u: the section_key of the one unit that supports t. l: the paragraph pin inside that unit, such as (2) or (1)(a), or empty for the whole unit.",
  "s: an exact copy of 6 to 60 consecutive words from that paragraph that support t. Copy it character for character. Include every condition or exception in the same sentence.",
  "u2, l2, s2: empty strings, unless s itself refers to another provision for a qualifier; then the same three fields for that provision.",
  "At most 16 items. Never combine words from different paragraphs into one claim.",
].join("\n");

/** Compact per-unit header: section_key | citation | heading, then the unit text. */
export function buildDrafterPrompt(question: string, pack: readonly VerifierUnit[]): string {
  const units = pack.map((unit) => `${unit.sectionId} | ${unit.citationLabel} | ${unit.heading ?? ""}\n${unit.sectionContent}`);
  return `Question:\n${question}\n\nUnits:\n${units.join("\n\n")}`;
}

export function drafterSystemInstruction(): string {
  return SYSTEM_INSTRUCTION;
}

type WireItem = { k: string; t: string; u: string; l: string; s: string; u2: string; l2: string; s2: string };
const WIRE_KEYS = ["k", "t", "u", "l", "s", "u2", "l2", "s2"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parse and validate the flat wire form. Fails closed with a distinct code; never repairs the text. */
export function parseDraft(text: string): { ok: true; draft: Qc1Draft } | { ok: false; code: string } {
  let value: unknown;
  try {
    value = JSON.parse(String(text ?? "").trim());
  } catch {
    return { ok: false, code: "draft_parse" };
  }
  if (!isRecord(value)) return { ok: false, code: "draft_schema" };
  const keys = Object.keys(value).sort();
  if (keys.join(",") !== "bl,items") return { ok: false, code: "draft_schema" };
  if (typeof value.bl !== "string" || !Array.isArray(value.items)) return { ok: false, code: "draft_schema" };
  if (value.items.length > QC1_MAX_ITEMS) return { ok: false, code: "draft_too_many_claims" };
  const bl = value.bl.trim();
  if (!bl || bl.length > QC1_TEXT_MAX_CHARS) return { ok: false, code: "draft_field_length" };
  const draft: Qc1Draft = { bottom_line: bl, claims: [], qualifications: [], partials: [] };
  for (const raw of value.items) {
    if (!isRecord(raw)) return { ok: false, code: "draft_schema" };
    if (Object.keys(raw).sort().join(",") !== [...WIRE_KEYS].sort().join(",")) return { ok: false, code: "draft_schema" };
    if (WIRE_KEYS.some((key) => typeof raw[key] !== "string")) return { ok: false, code: "draft_schema" };
    const item = raw as WireItem;
    if (!["c", "q", "p"].includes(item.k)) return { ok: false, code: "draft_schema" };
    const t = item.t.trim();
    if (!t || t.length > QC1_TEXT_MAX_CHARS) return { ok: false, code: "draft_field_length" };
    if (!item.u.trim() || item.u.length > QC1_KEY_MAX_CHARS || item.l.length > QC1_LEAF_MAX_CHARS) return { ok: false, code: "draft_field_length" };
    if (!item.s.trim()) return { ok: false, code: "draft_span_missing" };
    const secondUsed = Boolean(item.u2.trim() || item.l2.trim() || item.s2.trim());
    if (secondUsed && (!item.u2.trim() || !item.s2.trim() || item.u2.length > QC1_KEY_MAX_CHARS || item.l2.length > QC1_LEAF_MAX_CHARS)) {
      return { ok: false, code: "draft_field_length" };
    }
    const parsed: Qc1Item = {
      claim: t, unit_id: item.u.trim(), leaf_id: item.l.trim(), evidence_span: item.s,
      second: secondUsed ? { unit_id: item.u2.trim(), leaf_id: item.l2.trim(), evidence_span: item.s2 } : null,
    };
    if (item.k === "c") draft.claims.push(parsed);
    else if (item.k === "q") draft.qualifications.push(parsed);
    else draft.partials.push(parsed);
  }
  if (draft.claims.length === 0) return { ok: false, code: "draft_no_claims" };
  return { ok: true, draft };
}

function wordCount(text: string): number {
  return String(text ?? "").trim().split(/\s+/).filter(Boolean).length;
}

/** Code-side span checks that run before VR-1: unit in the pack, 6-60 words, for each span. */
export function precheckItem(item: Qc1Item, pack: readonly VerifierUnit[]): string | null {
  const keys = new Set(pack.map((unit) => unit.sectionId));
  for (const ref of [{ unit_id: item.unit_id, evidence_span: item.evidence_span }, ...(item.second ? [item.second] : [])]) {
    if (!keys.has(ref.unit_id)) return "span_unit_not_in_pack";
    const count = wordCount(ref.evidence_span);
    if (count < QC1_SPAN_MIN_WORDS || count > QC1_SPAN_MAX_WORDS) return "span_length";
  }
  return null;
}

function itemRef(item: Qc1Item): EvidenceRef {
  return { unit_id: item.unit_id, leaf_id: item.leaf_id, evidence_span: item.evidence_span };
}

/** support: the verified claims whose spans together carry the Bottom line, when no single claim span does. */
export type VerifiedDraft = { items: Qc1ItemVerdict[]; bottomLine: { ok: boolean; code: string | null; via: number | null; support?: number[]; qualSupport?: number[] } };

/** Verify every item and the Bottom line. Pure: no call, no I/O. Any exception withholds everything. */
export function verifyDraft(draft: Qc1Draft, pack: readonly VerifierUnit[], question: string): VerifiedDraft {
  try {
    const verdicts: Qc1ItemVerdict[] = [];
    const lists: Array<[Qc1ItemKind, Qc1Item[]]> = [["claim", draft.claims], ["qualification", draft.qualifications], ["partial", draft.partials]];
    for (const [kind, list] of lists) {
      list.forEach((item, index) => {
        const pre = precheckItem(item, pack);
        if (pre) { verdicts.push({ kind, index, ok: false, code: pre, stage: "precheck", spans: [] }); return; }
        const verdict = verifyEvidenceClaim({ question, claim: item.claim, primary: itemRef(item), second: item.second, authorities: pack });
        if (!verdict.ok) { verdicts.push({ kind, index, ok: false, code: verdict.code, stage: verdict.stage, spans: [] }); return; }
        verdicts.push({ kind, index, ok: true, code: null, stage: null, spans: verdict.located.map((located) => ({
          unit_id: located.unit.sectionId, citation: located.citation, start: located.start, end: located.end, sha256: located.sha256,
        })) });
      });
    }
    let bottomLine: VerifiedDraft["bottomLine"] = { ok: false, code: "bottom_line_unsupported", via: null };
    for (const verdict of verdicts.filter((item) => item.kind === "claim" && item.ok)) {
      const item = draft.claims[verdict.index];
      const check = verifyEvidenceClaim({ question, claim: draft.bottom_line, primary: itemRef(item), second: item.second, authorities: pack, bottomLine: true });
      if (check.ok) { bottomLine = { ok: true, code: null, via: verdict.index }; break; }
      if (bottomLine.code === "bottom_line_unsupported") bottomLine = { ok: false, code: check.code, via: null };
    }
    // No single verified claim span carries the whole Bottom line: a Bottom line of several sentences is carried when
    // every sentence is carried by some verified claim span (with its own invoked second span), so the union of the
    // verified claim spans supports it. Each sentence keeps every check on its own span: words are never pooled across
    // spans, and spans of withheld or unverified claims never count.
    const okClaims = verdicts.filter((item) => item.kind === "claim" && item.ok).map((item) => item.index);
    const parts = compoundParts(bottomLineParts(draft.bottom_line));
    if (!bottomLine.ok && okClaims.length > 1 && parts.length > 1) {
      const carriedBy = (part: string) => okClaims.find((index) => {
        const item = draft.claims[index];
        return verifyEvidenceClaim({ question, claim: part, primary: itemRef(item), second: item.second, authorities: pack, bottomLine: true }).ok;
      });
      const anchors = parts.map(carriedBy);
      if (anchors.every((anchor) => anchor !== undefined)) {
        const support = okClaims.filter((index) => anchors.includes(index));
        if (support.length > 1) bottomLine = { ok: true, code: null, via: support[0], support };
      }
    }
    // QC1-LOOSENING:qual_union: verified qualification spans may also carry a Bottom line sentence in the union, with
    // the same per-sentence checks; at least one sentence must still rest on a verified claim. Unverified items never count.
    const okQuals = verdicts.filter((item) => item.kind === "qualification" && item.ok).map((item) => item.index);
    if (!bottomLine.ok && okClaims.length > 0 && okQuals.length > 0 && parts.length > 1) {
      const pool: Array<{ kind: "claim" | "qualification"; index: number }> = [
        ...okClaims.map((index) => ({ kind: "claim" as const, index })), ...okQuals.map((index) => ({ kind: "qualification" as const, index })),
      ];
      const carries = (part: string, anchor: { kind: "claim" | "qualification"; index: number }) => {
        const item = anchor.kind === "claim" ? draft.claims[anchor.index] : draft.qualifications[anchor.index];
        return verifyEvidenceClaim({ question, claim: part, primary: itemRef(item), second: item.second, authorities: pack, bottomLine: true }).ok;
      };
      const anchors = parts.map((part) => pool.find((anchor) => carries(part, anchor)));
      if (anchors.every((anchor) => anchor !== undefined)) {
        const support = okClaims.filter((index) => anchors.some((anchor) => anchor?.kind === "claim" && anchor.index === index));
        const qualSupport = okQuals.filter((index) => anchors.some((anchor) => anchor?.kind === "qualification" && anchor.index === index));
        if (support.length > 0 && support.length + qualSupport.length > 1) bottomLine = { ok: true, code: null, via: support[0], support, qualSupport };
      }
    }
    return { items: verdicts, bottomLine };
  } catch {
    return { items: [], bottomLine: { ok: false, code: "verify_unparsed", via: null } };
  }
}

function citeOf(item: Qc1Item, pack: readonly VerifierUnit[]): string {
  const label = (key: string, leaf: string) => `${pack.find((unit) => unit.sectionId === key)?.citationLabel ?? key}${leaf.replace(/\s+/g, "")}`;
  const cites = [label(item.unit_id, item.leaf_id), ...(item.second ? [label(item.second.unit_id, item.second.leaf_id)] : [])];
  return `[${cites.join("; ")}]`;
}

/** The sentences of a Bottom line: split after a full stop followed by a capital letter, or after a semicolon. */
export function bottomLineParts(text: string): string[] {
  return text.split(/(?<=\.)\s+(?=[A-Z])|(?<=;)\s+/).map((part) => part.trim().replace(/;$/, ".")).filter((part) => part.length > 0);
}

// QC1-LOOSENING:compound_split: a single-sentence Bottom line joining two clauses, each with its own subject and verb,
// by "and" or "but" is split into those clauses for the union, so each clause must be carried by its own verified span.
const COMPOUND_JOIN = /,?\s+(?:and|but)\s+(?=(?:[A-Za-z\u0027-]+\s+){1,4}?(?:may|must|shall|can|cannot|is|are|has|have|does|do|will)\b)/;
const CLAUSE_VERB = /\b(?:may|must|shall|can|cannot|is|are|has|have|does|do|will|decides?|applies|apply)\b/;

/** The parts of a Bottom line for the union: the sentences, or for one compound sentence its clauses (two or three). */
export function compoundParts(parts: string[]): string[] {
  if (parts.length !== 1) return parts;
  const pieces = parts[0].split(COMPOUND_JOIN).map((piece) => piece.trim().replace(/[.;,]+$/, "")).filter((piece) => piece.length > 0);
  if (pieces.length < 2 || pieces.length > 3 || !pieces.every((piece) => CLAUSE_VERB.test(piece))) return parts;
  return pieces.map((piece) => `${piece.charAt(0).toUpperCase()}${piece.slice(1)}.`);
}

/** One bracket with every distinct cite of the given items, in order. */
function unionCite(items: Qc1Item[], pack: readonly VerifierUnit[]): string {
  const cites = items.flatMap((item) => citeOf(item, pack).slice(1, -1).split("; "));
  return `[${[...new Set(cites)].join("; ")}]`;
}

/** Render served text from plain-language fields and cites only. evidence_span is never read here. */
export function renderAnswer(draft: Qc1Draft, verified: VerifiedDraft, pack: readonly VerifierUnit[]): string {
  const okIndex = (kind: Qc1ItemKind) => new Set(verified.items.filter((item) => item.kind === kind && item.ok).map((item) => item.index));
  const claims = okIndex("claim");
  const quals = okIndex("qualification");
  const partials = okIndex("partial");
  const via = verified.bottomLine.via === null ? null : draft.claims[verified.bottomLine.via];
  const support = verified.bottomLine.support;
  const qualSupport = verified.bottomLine.qualSupport ?? [];
  const bottomCite = support && support.length > 0
    ? unionCite([...support.map((index) => draft.claims[index]), ...qualSupport.map((index) => draft.qualifications[index])], pack)
    : via ? citeOf(via, pack) : "";
  const lines: string[] = ["Bottom line:", `${draft.bottom_line} ${bottomCite}`.trim()];
  const block = (heading: string, list: Qc1Item[], keep: Set<number>) => {
    const kept = list.filter((_, index) => keep.has(index));
    if (kept.length === 0) return;
    lines.push("", heading, ...kept.map((item) => `- ${item.claim} ${citeOf(item, pack)}`));
  };
  block("What this means:", draft.claims, claims);
  block("Risks or constraints:", draft.qualifications, quals);
  block("Evidence gap:", draft.partials, partials);
  return lines.join("\n");
}

/** Done payload with exactly the served key set of 6fc01c68. No span, offset or sha is placed here. */
export function buildDonePayload(input: { question: string; answerText: string; served: boolean; latencyMs: number; authorities: readonly VerifierUnit[]; withheldCount: number }): Record<string, unknown> {
  return {
    ok: true,
    degraded: !input.served,
    question: input.question,
    corpus: "standing_orders",
    latencyMs: input.latencyMs,
    answerText: input.answerText,
    authorities: input.authorities.map((unit) => ({ sectionId: unit.sectionId, citationLabel: unit.citationLabel, heading: unit.heading })),
    rewriteNote: null,
    pruneNote: null,
    claimValidationNote: input.served ? null : `withheld_items=${input.withheldCount}`,
    recoveryAttempts: 0,
    evidenceGaps: [],
    missingRequiredSlots: [],
  };
}

function repairPrompt(prompt: string, codes: string[]): string {
  return `${prompt}\n\nYour previous reply could not be verified (codes: ${codes.join(", ")}). Reply again under the same rules. Copy each s exactly from the cited paragraph.`;
}

type AttemptResult = { ok: true; draft: Qc1Draft } | { ok: false; code: string };

async function attemptDraft(caller: DraftCaller, prompt: string, task: "answer.generate" | "answer.repair", log: Qc1AttemptTrace[], options: DraftRowOptions, kept?: Qc1KeptDraft[]): Promise<AttemptResult> {
  const result = await attemptDraftInner(caller, prompt, task, log, options);
  if (kept) {
    const label = task === "answer.generate" ? "draft" : "repair";
    kept.push(result.ok ? { task: label, code: null, draft: result.draft, reply: null } : { task: label, code: result.code, draft: null, reply: result.reply });
  }
  return result.ok ? { ok: true, draft: result.draft } : { ok: false, code: result.code };
}

async function attemptDraftInner(caller: DraftCaller, prompt: string, task: "answer.generate" | "answer.repair", log: Qc1AttemptTrace[], options: DraftRowOptions): Promise<{ ok: true; draft: Qc1Draft } | { ok: false; code: string; reply: string | null }> {
  const timed: TimedAttempt[] = [];
  let answered: DraftTransportResult | null = null;
  // Only the attempt whose reply runTimed returned has a finishReason and usage; a timed-out reply is discarded.
  const record = () => {
    for (const [index, attempt] of timed.entries()) {
      const last = answered !== null && attempt.outcome === "ok" && index === timed.length - 1;
      log.push({ ...attempt, finishReason: last ? finishReasonCode(answered?.finishReason) : null, usage: last ? answered?.usage ?? null : null });
    }
  };
  try {
    const result = await runTimed({
      task, callerSignal: options.signal, budgetDeadlineAt: options.budgetDeadlineAt, clock: options.clock, attempts: timed, gate: options.gate,
      retry503: options.retry503 ?? true, random: options.random,
      onCall: options.onCall ? (entry) => options.onCall?.({ task, ...entry }) : undefined,
      attempt: (signal) => caller({ systemInstruction: SYSTEM_INSTRUCTION, prompt, signal, task }),
    });
    answered = result;
    record();
    const finish = finishReasonCode(result.finishReason);
    const reply = typeof result.text === "string" ? result.text : null;
    if (finish !== "STOP") return { ok: false, code: `draft_finish_${String(finish ?? "missing").toLowerCase()}`, reply };
    const parsed = parseDraft(result.text);
    return parsed.ok ? parsed : { ok: false, code: parsed.code, reply };
  } catch (error) {
    if (answered === null) record();
    if (error instanceof Error && error.name === "AbortError") return { ok: false, code: "draft_caller_abort", reply: null };
    if (error instanceof Error && (error as { rawMessage?: string }).rawMessage === "gemini_timeout") return { ok: false, code: "draft_timeout", reply: null };
    return { ok: false, code: "draft_provider_error", reply: null };
  }
}

export type DraftRowOptions = {
  question: string;
  pack: readonly VerifierUnit[];
  caller: DraftCaller;
  clock?: TimerClock;
  budgetDeadlineAt?: number | null;
  signal?: AbortSignal;
  /** Pacing gate before each call start (see qc1-pacing.ts); pass the pacer clock as clock so waits stay off budget. */
  gate?: (signal?: AbortSignal) => Promise<unknown>;
  /** HTTP 503 retry on the draft and repair calls (see runTimed). On by default; always off in zero-billed-test mode. */
  retry503?: boolean;
  /** Jitter source for the 503 wait (tests). */
  random?: () => number;
  /** Per provider call while the 503 retry is on: task, attempt number, start time and status. Never any text. */
  onCall?: (entry: { task: "answer.generate" | "answer.repair" } & CallLogEntry) => void;
  /** Keep every attempt draft (claims and evidence spans) in outcome.drafts for the custody file. */
  keepDrafts?: boolean;
  /** Cross-unit table source, for tests; defaults to the checked-in pinned table. A throw withholds the row. */
  xunitTable?: () => XunitTable;
};

let checkedInXunitTable: XunitTable | null = null;

/** The checked-in table, read and pin-checked once per process; a failure is not cached and throws each time. */
function defaultXunitTable(): XunitTable {
  if (!checkedInXunitTable) checkedInXunitTable = loadXunitTable();
  return checkedInXunitTable;
}

/**
 * Why a verified draft may not be served, or null: the Bottom line code, then any unverified qualification, then (for
 * a repaired draft) any unverified claim.
 */
function unverifiedCode(check: VerifiedDraft, repaired: boolean): string | null {
  if (!check.bottomLine.ok) return String(check.bottomLine.code);
  if (check.items.some((item) => item.kind === "qualification" && !item.ok)) return "draft_qualification_unverified";
  if (repaired && check.items.some((item) => item.kind === "claim" && !item.ok)) return "draft_claim_unverified";
  return null;
}

/** One row: draft, verify, at most one repair, assemble. Withholds on any failure. */
export async function draftRow(options: DraftRowOptions): Promise<Qc1Outcome> {
  const now = options.clock?.now ?? (() => Date.now());
  const started = now();
  const prompt = buildDrafterPrompt(options.question, options.pack);
  const draftLog: Qc1AttemptTrace[] = [];
  const repairLog: Qc1AttemptTrace[] = [];
  let repairState: Qc1Outcome["trace"]["repair"]["state"] = "repair_none";
  let repairCode: string | null = null;
  const kept: Qc1KeptDraft[] | undefined = options.keepDrafts ? [] : undefined;
  // A missing, unparsable or off-pin cross-unit table withholds the row before any call is made.
  let table: XunitTable;
  try {
    table = (options.xunitTable ?? defaultXunitTable)();
  } catch {
    return {
      status: "withheld",
      code: XUNIT_TABLE_CODE,
      answerText: WITHHELD_TEXT,
      donePayload: buildDonePayload({ question: options.question, answerText: WITHHELD_TEXT, served: false, latencyMs: now() - started, authorities: options.pack, withheldCount: 0 }),
      trace: { draft: { attempts: [], code: null }, repair: { state: "repair_none", attempts: [], code: null }, items: [], bottomLine: { ok: false, code: null } },
      ...(kept ? { drafts: kept } : {}),
    };
  }
  const first = await attemptDraft(options.caller, prompt, "answer.generate", draftLog, options, kept);
  let current: AttemptResult = first;
  let verified: VerifiedDraft | null = first.ok ? verifyDraft(first.draft, options.pack, options.question) : null;
  // A failed qualification at any stage triggers repair, as do precheck and span failures of any item.
  const needsRepair = (result: AttemptResult, check: VerifiedDraft | null) =>
    !result.ok ? (result.code === "draft_caller_abort" ? false : true)
      : !check || !check.bottomLine.ok || check.items.some((item) => !item.ok && (item.kind === "qualification" || item.stage === "precheck" || item.stage === "span"));
  if (needsRepair(first, verified)) {
    const remaining = options.budgetDeadlineAt === undefined || options.budgetDeadlineAt === null ? Infinity : options.budgetDeadlineAt - now();
    if (remaining < QC1_REPAIR_FLOOR_MS) {
      repairState = "repair_skipped_budget";
    } else {
      const codes = !first.ok ? [first.code] : [
        ...(verified && !verified.bottomLine.ok ? [String(verified.bottomLine.code)] : []),
        ...(verified?.items.filter((item) => !item.ok).map((item) => `${item.kind}${item.index}:${item.code}`) ?? []),
      ];
      const second = await attemptDraft(options.caller, repairPrompt(prompt, codes), "answer.repair", repairLog, options, kept);
      if (second.ok) {
        // A repaired draft is used whole: every claim and qualification must verify, not only the Bottom line.
        const check = verifyDraft(second.draft, options.pack, options.question);
        current = second;
        verified = check;
        const gap = unverifiedCode(check, true);
        if (gap === null) repairState = "repaired_ok";
        else { repairState = "repaired_failed"; repairCode = gap; }
      } else {
        repairState = "repaired_failed";
        repairCode = second.code;
      }
    }
  }
  // Never serve with a qualification dropped; after a repair, never serve with any claim dropped either.
  const gap = current.ok && verified ? unverifiedCode(verified, repairState === "repaired_ok" || repairState === "repaired_failed") : null;
  // The cross-unit gate runs only on a row every existing check would serve, and can only withhold.
  let xunit: XunitGateResult | null = null;
  if (gap === null && current.ok && verified) {
    try {
      xunit = xunitGate(current.draft, verified, options.pack, options.question, table);
    } catch {
      xunit = { code: XUNIT_UNPARSED, proposed: [] };
    }
  }
  const rowGap = gap ?? xunit?.code ?? null;
  const served = current.ok && verified !== null && rowGap === null;
  const answerText = served && current.ok && verified ? renderAnswer(current.draft, verified, options.pack) : WITHHELD_TEXT;
  const withheldCount = verified ? verified.items.filter((item) => !item.ok).length : 0;
  const code = served ? null : !current.ok ? current.code : String(rowGap ?? "withheld");
  return {
    status: served ? "served" : "withheld",
    code,
    answerText,
    donePayload: buildDonePayload({ question: options.question, answerText, served, latencyMs: now() - started, authorities: options.pack, withheldCount }),
    trace: {
      draft: { attempts: draftLog, code: first.ok ? null : first.code },
      repair: { state: repairState, attempts: repairLog, code: repairCode },
      items: verified?.items ?? [],
      bottomLine: { ok: Boolean(verified?.bottomLine.ok), code: verified?.bottomLine.code ?? null },
      ...(xunit && xunit.proposed.length > 0 ? { xunit: { proposed: xunit.proposed } } : {}),
    },
    ...(kept ? { drafts: kept } : {}),
  };
}

/** sha256 of a text, for codes-only records. */
export function sha256Hex(text: string): string {
  return createHash("sha256").update(String(text ?? ""), "utf8").digest("hex");
}
