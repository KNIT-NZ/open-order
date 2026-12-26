// app/api/ai/answer/route.ts
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { clientCheckNote, forumCountCodes } from "@/lib/open-order/client-check-note";
import { CLAIM_ID_MAX_LENGTH, COUNT_DIGITS, FORUM_COUNT_WIDTH, boundedCount } from "@/lib/open-order/emitted-widths";
import { publicScenarioAdjudication } from "@/lib/open-order/public-diagnostics";
import { contentFreeSmokeDiagnostics, smokeDiagnosticsEnabled } from "@/lib/open-order/smoke-diagnostics";
import { publicRetrievals } from "@/lib/open-order/public-search";
import { boundedElapsed, operationalRelease, operationalStage, type OperationalOutcome } from "@/lib/open-order/operational-event";
import { scheduleOperationalEvent } from "@/lib/open-order/operational-writer";
import { z } from "zod";
import { deterministicSearchPlan, repairSearchPlanReply, searchPlanSchema, type PlannerRepair, type SearchPlan } from "@/lib/ai/search-plan-schema";
import { AiProviderError } from "@/lib/ai/errors";
import { generateJson, streamText } from "@/lib/ai";
import { buildCorpusIndex, runHybridRetrieval, type CorpusIndex, type HybridRetrievalReport } from "@/lib/ai/hybrid-retrieval";
import { withholdForUnverifiedGoverningAuthority } from "@/lib/ai/governing-authority-guard";
import { mergeRecallAdmissions, recallSelectionFromEnv } from "@/lib/ai/recall-selectors";
import { askedActPresent, authorityRecoveryEnabled, plannerActRecord, selectedUnitStays, unitGovernsAskedAct, type PlannerActRecord } from "@/lib/ai/authority-recovery";
import { governingCitations, provisionsFor } from "@/lib/ai/act-identity";
import { part3BodySatisfiesBottomLine, part3BottomLinePresence, threePartBottomLineEnabled } from "@/lib/ai/three-part-bottom-line";
import { loadHybridCorpusIndex } from "@/lib/ai/hybrid-retrieval-db";
import { createHybridAdmissionGuards } from "@/lib/ai/hybrid-retrieval-guards";
import { createGroqQuestionBudget } from "@/lib/ai/groq";
import type { AiTask, GroqInputFit } from "@/lib/ai/types";
import {
  ANSWER_STREAM_DEADLINE_MS,
  ANSWER_STREAM_HEARTBEAT_MS,
  openGovernedAnswerStream,
} from "@/lib/open-order/answer-stream";
import {
  actorClassQualificationQuery,
  authoritiesReferencedByAnswer,
  authorisingRuleQueries,
  collectRejectionKeys,
  deriveAnswerOutcome,
  deriveAnswerState,
  deriveDegraded,
  deriveDegradedReasons,
  deriveDisplayStatus,
  dropUnreferencedCitationEntries,
  errorCorrectionQueries,
  followOperatorChain,
  labelBareRulings,
  parseSettlement,
  obligationPartialFacets,
  forumIdentityOutcome,
  granteeClauses,
  granteeHolder,
  presidingOfficerAppealQuery,
  proceedingConsequenceQueries,
  recoverySuppressed,
  relationsFromPlanner,
  reasonFromProviderKind,
  resolveServedModel,
  mayClauseLacksAct,
  quoteAttestsActAndObject,
  selectOverlookedCandidates,
  stageReopeningQueries,
  tallyForumOutcomes,
} from "@/lib/procedural-mechanisms";
import {
  DIFFERENT_ACTOR_CODE, DECISION_RULE_NO_GROUND_CODE, PROHIBITED_ACT_CODE, answerGrantsProhibitedAct, bottomLineGrantsProhibitedAct, bottomLineIsNo,
  shapeProhibitionLeaveLead,
  decisionGroundUnshown, decisionHolderUnnamed, decisionRulePack, dropDifferentActorUnits,
  LABEL_AMBIGUOUS_CODE, QUAL_DROPPED_CODE, limiterDropped, sameLabelVariants,
} from "@/lib/ai/act-actor";
import {
  OCCASION_OTHER_CODES, OCCASION_SCOPE_CODE, checkOccasionScope, exclusionUnstated, scopeOrExclusionResolved,
} from "@/lib/ai/occasion-scope";
import { CONDITION_DROPPED_CODE, conditionalItemDropped } from "@/lib/ai/conditional-item";
import {
  AiOperationFailure,
  failureDiagnostic,
  publicFailureReason,
  runClaimValidationWithRetry,
  type AiOperationPhase,
} from "@/lib/ai/provider-resilience";
import {
  ANSWER_CLAIM_VALIDATOR_SYSTEM_PROMPT,
  ANSWER_CLAIM_APPEAL_SYSTEM_PROMPT,
  ANSWER_BOTTOM_LINE_RECOVERY_SYSTEM_PROMPT,
  buildBottomLineRecoveryPrompt,
  buildAnswerClaimAppealPrompt,
  buildAnswerClaimValidationPrompt,
  buildSearchPlannerPrompt,
  SEARCH_PLANNER_SYSTEM_PROMPT,
  V40_SOURCE_ADJUDICATION_SYSTEM_PROMPT,
  V402_SOURCE_RECOVERY_SYSTEM_PROMPT,
  buildV40SourceAdjudicationPrompt,
  ANSWER_V401_INCIDENT_REPAIR_SYSTEM_PROMPT,
  buildV401IncidentRepairPrompt,
} from "@/lib/ai/prompts";
import { findOmittedSourceQualifications } from "@/lib/ai/qualification-guard";
import { pruneUnattributedClaimSentences } from "@/lib/ai/claim-provision-attribution";
import {
  applyCiteTargetRule, citeTargetCountLateDrops, citeTargetFailClosed, citeTargetGuardStop, citeTargetLatePass, classifyCiteTarget, parseActorPowerQuestion,
  type CiteTargetMonitor,
} from "@/lib/ai/cite-target";
import {
  adjudicationRouting, admitJudgedOverlooked, applyCodeAdmission, buildV40Dossier, recoveryWithinBudget, validateV40Proposal,
  verifiedQualificationUnits,
  v40SourceScopeMismatch,
  v401AcceptIndependentRepair, v402RecoveryCandidates, v402RepairRefusals,
  type V402Disposition, type V40Situation,
} from "@/lib/ai/scenario-adjudication";
import { corroborateClaimAppeal, rejectedBottomLineClaims } from "@/lib/ai/claim-appeal";
import { AI_UNAVAILABLE_NOTICE, OUTAGE_DRAFT_MARKER, OUTAGE_NOTICE_SECTION, OUTAGE_OPTIONS_LINE, buildStatusLine, splitLeadNotices } from "@/lib/open-order/status-line";
import { browserCiteTargetMonitor, isServedAnswer, withheldAnswerText, withheldDiagnostics, withheldDonePayload, withheldTrace } from "@/lib/open-order/withheld-payload";
import { loadEditionFacts, type EditionFacts } from "@/lib/edition-facts";
import { producerView, servedTextVerified, type ProducerView, type VerifierInput, type VerifierResult } from "@/lib/ai/claim-support-verifier";
import { applyP807cq, answerCheckUnavailableReport, p807NeedsRegen, p807Unavailable, textAfterP807, type P807Result } from "@/lib/p807cq/apply";
import { buildP807Exchange, extractPart3Answer, hasThreePartHeading, isThreePartDraft, snapshotScaffoldText, stripPartScratchpad, stripServedDraftLabels, type ScaffoldCarry } from "@/lib/p807cq/q04-prompt";
import { claimSupportRouteLines, verifierUnits } from "@/lib/open-order/claim-support-input";
import { searchProceduralAuthorities } from "@/lib/procedural-search";
import { createRequestSearch, mapOrdered } from "@/lib/request-search.js";
import { canonicalCitationBrackets } from "@/lib/citations/canonical-brackets";
import { stripNonIdentifierBracketLabels } from "@/lib/citations/bracket-labels";
import { ACT_QUALIFICATION, FORUM_QUALIFICATION, applyStructuredHedge, assessCitations, isNumberRangeBracket, rewriteByGrammar } from "@/lib/citations/grammar";
import { broadBottomLineProbes, canonicalizeMarkedHeadings, isDemotedOutage, liftAnswerPart3, prepareLayoutDraft, sentenceProbes } from "@/lib/ai/draft-layouts";
import { applyPlaceholderOnlyCap, mintPlaceholderToken, neutraliseForgedMarkers, realignPlaceholderSpans, removeRecordedPlaceholderBrackets, renderPlaceholderBrackets, type PlaceholderSpan } from "@/lib/citations/placeholder";
import {
  answerSectionHasContent,
  mentionRewriteEdit,
  absenceCitationEdit,
  withholdAbsenceClaimCitations,
  appendEvidenceGapSection,
  leadWithFallbackNotice,
  leadWithOutageNotice,
  placeOutageNotice,
  canonicalOutageDraftHeadings,
  demoteOutageDraft,
  outageOptionLeadText,
  buildAuthorityPayload,
  buildAuthorityProfile,
  buildCorpusBridgeSearchRequests,
  buildFallbackAnswer,
  withholdingStage,
  buildMissingSlotRecoveryRequests,
  buildProceduralQueryPlan,
  describeMissingAuthoritySlots,
  extractAnswerClaims,
  isStructuralHeading,
  inferConcepts,
  normalizeAnswerCitationLabels,
  normalizeAnswerFormatting,
  pruneUnsupportedAnswerClaims,
  removeEmptyAnswerSections,
  retainVerifiedProse,
  splitSentences,
  unverifiedQuotedClaimIds,
  unverifiedCountClaimIds,
  finalCountGate,
  pruneUnverifiedCountSentences,
  pruneValidatedAnswerContent,
  selectFinalAuthorities,
  selectV517ProductionAuthorities,
  type SearchExecution,
} from "@/lib/procedural-reasoning";

/** Internal code: a qualification-only pack has no primary governing witness to ground a scope or exclusion. */
const QUALIFICATION_ONLY_CODE = "withheld_no_primary";
/** Internal code: the cite target rule, run on a recovery serve, found no unit conferring the asked act. */
const RECOVERY_CITE_TARGET_CODE = "cite_target_no_conferring";

const aiAnswerRequestSchema = z.object({
  question: z.string().min(1, "Question is required"),
  corpus: z.enum(["standing_orders", "speakers_rulings"]).nullable().optional(),
});

/**
 * Trim model-written prose to a length the prompt never states instead of
 * failing the whole stage. Never used for citation labels or quotes: a cut
 * label could name another unit and a cut quote could change its meaning.
 */
function trimmedProse(max: number) {
  return z.string().transform((value) => {
    if (value.length <= max) return value;
    const cut = value.slice(0, max);
    // Do not leave half of a surrogate pair at the cut.
    return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
  });
}

/** Keep the first items of a list whose cap the prompt never states. */
function firstItems<T extends z.ZodType>(item: T, max: number) {
  return z.array(item).transform((items) => items.slice(0, max));
}

export const v40SourceAdjudicationSchema = z.object({
  selected: z.array(z.object({
    // Labels are checked against the dossier and quotes verbatim against the
    // source after parsing; both fail rather than being trimmed.
    citationLabel: z.string().min(1).max(48),
    role: z.enum(["governing", "qualification", "implementation"]),
    exactQuote: z.string().min(1).max(1350),
    actorMatches: z.boolean(),
    settingMatches: z.boolean(),
    actionMatches: z.boolean(),
    stageMatches: z.boolean(),
    rationale: trimmedProse(400),
  })).max(10),
  remainingUncertainties: firstItems(trimmedProse(280), 5),
  explanation: trimmedProse(500),
});

export const claimValidationSchema = z.object({
  claims: z.array(
    z.object({
      id: z.string().min(1),
      supported: z.boolean(),
      reason: z.string(),
      unsupportedSpan: trimmedProse(500).optional(),
    }),
  ),
  responsiveness: z.object({
    answersUserQuestion: z.boolean(),
    reason: trimmedProse(500),
    unaddressedParts: firstItems(trimmedProse(180), 5),
  }).optional(),
});

export const bottomLineRecoverySchema = z.object({bottomLine: z.string().max(900)});

export const claimAppealSchema = z.object({
  claims: z.array(z.object({
    id: z.string().min(1),
    supported: z.boolean(),
    reason: z.string(),
    witnesses: firstItems(z.object({
      citationLabel: z.string().min(1),
      exactQuote: z.string(),
    }), 8),
  })).max(2),
});

type AuthorityPayload = ReturnType<typeof buildAuthorityPayload>[number];

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

type AnswerRouteDeps = {
  generateJson?: typeof generateJson;
  streamText?: typeof streamText;
  searchProceduralAuthorities?: typeof searchProceduralAuthorities;
  selectV517ProductionAuthorities?: typeof selectV517ProductionAuthorities;
  runHybridRetrieval?: typeof runHybridRetrieval;
  loadHybridCorpusIndex?: typeof loadHybridCorpusIndex;
  loadHeadings?: () => Promise<string[]>;
  loadEditionFacts?: () => Promise<EditionFacts>;
  /**
   * Claim-support check of the exact text about to be served. Off when absent: no environment variable or
   * setting turns it on, and the app entry passes no dependencies. When present, a failing verdict withholds
   * through the existing withhold render and a served text that was not verified is withheld.
   */
  claimSupportVerifier?: (input: VerifierInput) => VerifierResult;
  /** Test seam for the post-generation check. The real check runs when absent. */
  applyAnswerCheck?: typeof applyP807cq;
  /** Test seam for the stage retry wrapper: clock and backoff wait. The wait is passed the caller signal. */
  retryClock?: { now?: () => number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> };
  /**
   * Test seam: the terminal event as the route built it, before withheld text, unit labels and diagnostics
   * labels are removed from the browser payload. Held in memory only and never persisted.
   */
  observeTerminal?: (terminal: {
    event: "done" | "error";
    answerText: string | null;
    citeTarget: CiteTargetMonitor | null;
    diagnostics: unknown;
    /** The number of authority entries the done event lists, before any field is nulled. A count only. */
    authoritiesLength: number | null;
    /** The uncertainty facets the route recorded, before a withheld answer sends them as a count only. */
    uncertainty: Array<{ class: string; facet: string }>;
    /** Present only when the actor check dropped a unit: an internal code and a count. */
    actorAttribution?: { code: string; dropped: number };
    /**
     * Planner act, verb and object. Held in memory for an offline replay so an empty selection can be
     * attributed to the act check. Not sent on the stream and not written to the operational log.
     */
    plannerAct: PlannerActRecord | null;
  }) => void;
};

/** Shown when the planner fails on a typed transient provider error after its bounded retry. */
const PLANNING_RETRY_LATER_TEXT = AI_UNAVAILABLE_NOTICE;

const MARKDOWN_SECTION_HEADINGS: ReadonlyMap<string, string> = new Map([
  ["bottom line", "Bottom line:"],
  ["what this means", "What this means:"],
  ["your options", "Your options:"],
  ["risks or constraints", "Risks or constraints:"],
  ["best authorities to inspect or cite", "Best authorities to inspect or cite:"],
]);

type MarkdownHeadingReplacement = { canonical: string; original: string };

/** JavaScript whitespace, the set `\s` matches, checked per code unit. */
function isJsWhitespace(code: number): boolean {
  return code === 0x09 || code === 0x0a || code === 0x0b || code === 0x0c || code === 0x0d
    || code === 0x20 || code === 0xa0 || code === 0x1680
    || (code >= 0x2000 && code <= 0x200a)
    || code === 0x2028 || code === 0x2029 || code === 0x202f
    || code === 0x205f || code === 0x3000 || code === 0xfeff;
}

/** Spaces and tabs at the end of a line. One scan from the end. */
export function withoutTrailingHorizontalSpace(line: string): string {
  let end = line.length;
  while (end > 0) {
    const code = line.charCodeAt(end - 1);
    if (code !== 0x20 && code !== 0x09) break;
    end -= 1;
  }
  return end === line.length ? line : line.slice(0, end);
}

/** A trailing colon and the whitespace beside it. One scan from the end. */
export function withoutTrailingColon(value: string): string {
  let end = value.length;
  while (end > 0 && isJsWhitespace(value.charCodeAt(end - 1))) end -= 1;
  if (end === 0 || value.charCodeAt(end - 1) !== 0x3a) return value;
  end -= 1;
  while (end > 0 && isJsWhitespace(value.charCodeAt(end - 1))) end -= 1;
  return value.slice(0, end);
}

/** A line that is only a structural heading written in bold or with leading hash marks. */
function markdownHeadingCanonical(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || isStructuralHeading(trimmed)) return null;
  let bare = trimmed;
  let marked = false;
  for (let step = 0; step < 4; step += 1) {
    const hashed = /^(#{1,6})\s*(.+)$/.exec(bare);
    if (hashed) {
      marked = true;
      bare = hashed[2].trim();
      continue;
    }
    const wrapped = /^(\*\*|__)(.+?)\1(\s*:)?$/.exec(bare);
    if (wrapped) {
      marked = true;
      bare = `${wrapped[2].trim()}${wrapped[3] ?? ""}`.trim();
      continue;
    }
    break;
  }
  if (!marked) return null;
  const key = withoutTrailingColon(bare).replace(/\s+/g, " ").trim().toLowerCase();
  return MARKDOWN_SECTION_HEADINGS.get(key) ?? null;
}

function canonicalizeMarkdownHeadings(text: string): { text: string; replacements: MarkdownHeadingReplacement[] } {
  const replacements: MarkdownHeadingReplacement[] = [];
  const rewritten = text.split("\n").map((line) => {
    const canonical = markdownHeadingCanonical(line);
    if (!canonical) return line;
    replacements.push({ canonical, original: line });
    return canonical;
  }).join("\n");
  return { text: rewritten, replacements };
}

/**
 * The list marker normalizeAnswerFormatting would rewrite, including its indentation,
 * and the line text the sentence check sees after that rewrite and a trim.
 */
function listLine(line: string): { prefix: string; normalized: string } {
  const trimmedRight = withoutTrailingHorizontalSpace(line);
  const match = /^([ \t]*)(\*\*|[*+\-]|\d+[.)])([ \t]+)/.exec(trimmedRight);
  const prefix = match ? `${match[1]}${match[2]}${match[3]}` : "";
  let normalized = trimmedRight.trim();
  if (/^\*\*\s+/.test(trimmedRight)) normalized = `- ${trimmedRight.replace(/^\*\*\s+/, "").replace(/^\s+/, "")}`;
  else if (/^\*\s+/.test(trimmedRight)) normalized = `- ${trimmedRight.replace(/^\*\s+/, "").replace(/^\s+/, "")}`;
  return { prefix, normalized };
}

function withoutListMarker(text: string): string {
  return text.replace(/^(?:\*\*|[*+\-]|\d+[.)])[ \t]+/, "");
}

/**
 * Drop removed sentences from text. Heading lines stay as written. A list marker
 * and its indentation stay when other text on that line remains. A line whose
 * sentences are all removed is dropped.
 */
function exciseRemovedSentences(text: string, sentences: readonly string[]): string {
  const pending = [...sentences];
  const out: string[] = [];
  for (const line of text.split("\n")) {
    if (pending.length === 0 || markdownHeadingCanonical(line) || isStructuralHeading(line.trim())) {
      out.push(line);
      continue;
    }
    const { prefix, normalized } = listLine(line);
    const parts = normalized ? splitSentences(normalized) : [];
    let changed = false;
    const kept: string[] = [];
    for (const part of parts) {
      const index = pending.indexOf(part);
      if (index >= 0) {
        pending.splice(index, 1);
        changed = true;
        continue;
      }
      kept.push(part);
    }
    if (!changed) {
      out.push(line);
      continue;
    }
    if (kept.length === 0) continue;
    const rebuilt = kept.join(" ");
    out.push(prefix ? `${prefix}${withoutListMarker(rebuilt)}` : rebuilt);
  }
  return out.join("\n");
}

function sectionHeadingKind(line: string): string | null {
  const trimmed = line.trim();
  if (isStructuralHeading(trimmed)) return trimmed;
  return markdownHeadingCanonical(line);
}

/**
 * A first Bottom line with no body is reported so the answer can be withheld.
 * Later text is not moved up under it. Any other heading with no body is removed.
 */
function dropEmptiedHeadings(text: string): { text: string; bottomLineEmptied: boolean } {
  const lines = text.split("\n");
  const kinds = lines.map((line) => sectionHeadingKind(line));
  const drop = new Set<number>();
  let seenBottomLine = false;
  let bottomLineEmptied = false;
  let index = 0;
  while (index < lines.length) {
    const kind = kinds[index];
    if (!kind) {
      index += 1;
      continue;
    }
    let next = index + 1;
    while (next < lines.length && !kinds[next]) next += 1;
    const hasBody = lines.slice(index + 1, next).some((line) => line.trim().length > 0);
    if (kind === "Bottom line:") {
      if (!seenBottomLine && !hasBody) bottomLineEmptied = true;
      seenBottomLine = true;
    }
    if (!hasBody) {
      for (let cursor = index; cursor < next; cursor += 1) drop.add(cursor);
    }
    index = next;
  }
  if (drop.size === 0) return { text, bottomLineEmptied };
  const kept = lines.filter((_, lineIndex) => !drop.has(lineIndex));
  let start = 0;
  while (start < kept.length && kept[start]?.trim() === "") start += 1;
  const body = kept.slice(start);
  while (body.length > 0 && body[body.length - 1]?.trim() === "") body.pop();
  return { text: body.join("\n"), bottomLineEmptied };
}

/** True when the first plain Bottom line heading has no body before the next heading. */
function plainBottomLineEmptied(formatted: string): boolean {
  const lines = formatted.split("\n");
  const start = lines.findIndex((line) => line.trim() === "Bottom line:");
  if (start < 0) return false;
  for (let index = start + 1; index < lines.length; index += 1) {
    const trimmed = lines[index]?.trim() ?? "";
    if (isStructuralHeading(trimmed)) return true;
    if (trimmed.length > 0) return false;
  }
  return true;
}

/** True when a Bottom line section is present and none of its lines is a cited claim. */
function bottomLineLacksCitedClaim(answerText: string): boolean {
  const lines = normalizeAnswerFormatting(answerText).split("\n");
  const start = lines.findIndex((line) => line.trim() === "Bottom line:");
  if (start < 0) return false;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (isStructuralHeading(lines[index]?.trim() ?? "")) {
      end = index;
      break;
    }
  }
  return !extractAnswerClaims(answerText).some((claim) => claim.lineIndex > start && claim.lineIndex < end);
}

function abortSignalAny(signals: readonly AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  const abort = () => {
    if (!controller.signal.aborted) controller.abort();
  };
  for (const signal of signals) {
    if (signal.aborted) {
      abort();
      return controller.signal;
    }
    signal.addEventListener("abort", abort, { once: true });
  }
  return controller.signal;
}

function hybridSmokeLabel(value: string): boolean {
  return value.length > 0 && value.length <= 40 && !/[.!?]/.test(value) && value.split(/\s+/).length <= 6;
}

function hybridSmokeCount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(99, Math.max(0, Math.trunc(value)));
}

function hybridRetrievalSmoke(report: HybridRetrievalReport): {
  clearedFloor: boolean;
  queryCount: number;
  hybridCount: number;
  citationCount: number;
  candidateCount: number;
  verifyCalls: number;
  admittedCount: number;
  skippedReason: string | null;
  candidateLabels: string[];
  admittedLabels: string[];
} {
  const skipped = report.skippedReason;
  const code = skipped !== null && /^[a-z0-9_:-]{1,40}$/.test(skipped) ? skipped : null;
  return {
    clearedFloor: report.clearedFloor === true,
    queryCount: hybridSmokeCount(report.queryCount),
    hybridCount: hybridSmokeCount(report.hybridCount),
    citationCount: hybridSmokeCount(report.citationCount),
    candidateCount: hybridSmokeCount(report.candidateCount),
    verifyCalls: hybridSmokeCount(report.verifyCalls),
    admittedCount: hybridSmokeCount(report.admittedCount),
    skippedReason: code,
    candidateLabels: report.candidateLabels.filter(hybridSmokeLabel).slice(0, 12),
    admittedLabels: report.admittedLabels.filter(hybridSmokeLabel).slice(0, 4),
  };
}

/** True when the planner reply was unreadable JSON or failed the plan contract. */
function isPlannerFormatFailure(error: unknown): boolean {
  if (error instanceof AiOperationFailure && error.diagnostic.kind === "validation_format") return true;
  const upstream = error instanceof AiOperationFailure ? error.upstream : error;
  return upstream instanceof AiProviderError && upstream.kind === "parse";
}

const OUTAGE_OPTIONS_ANCHOR = new Set([
  "Bottom line:",
  "What this means:",
  "Your options:",
  "Risks or constraints:",
  "Best authorities to inspect or cite:",
  "Possibly relevant, not confirmed to apply:",
  "Evidence gap:",
  "Qualification:",
]);

type OutageOptionsPlace = {
  heading: string | null;
  /** Non-blank lines before the options line. */
  prefix: string[];
  blanksBefore: number;
  blanksAfter: number;
};

/** The heading after marked-heading canonicalisation, compared without a trailing colon. */
function sectionHeadingKey(line: string): string {
  return canonicalizeMarkedHeadings(line).trim().replace(/\s*:\s*$/, "").replace(/\s+/g, " ").toLowerCase();
}

function sameSectionHeading(line: string, heading: string): boolean {
  const key = sectionHeadingKey(line);
  return key !== "" && key === sectionHeadingKey(heading);
}

/** Blank lines around the options line, and the section heading that followed it. */
function outageOptionsAnchor(beforeBody: string): OutageOptionsPlace | null {
  const lines = beforeBody.split("\n");
  const at = lines.findIndex((line) => line.trim() === OUTAGE_OPTIONS_LINE);
  if (at < 0) return null;
  const prefix = lines.slice(0, at).map((line) => line.trim()).filter(Boolean);
  let blanksBefore = 0;
  for (let index = at - 1; index >= 0 && lines[index].trim() === ""; index -= 1) blanksBefore += 1;
  let blanksAfter = 0;
  let heading: string | null = null;
  let index = at + 1;
  for (; index < lines.length; index += 1) {
    if (lines[index].trim() === "") {
      blanksAfter += 1;
      continue;
    }
    if (OUTAGE_OPTIONS_ANCHOR.has(lines[index].trim())) heading = lines[index].trim();
    break;
  }
  return { heading, prefix, blanksBefore, blanksAfter };
}

function outageOptionsBlock(blanksBefore: number, blanksAfter: number): string[] {
  return [
    ...Array.from({ length: blanksBefore }, () => ""),
    OUTAGE_OPTIONS_LINE,
    ...Array.from({ length: blanksAfter }, () => ""),
  ];
}

/**
 * Where the following section's content now stands. Lines that stood before the options line
 * are matched in order, and a line the replacement added or dropped before that point is skipped.
 * The next remaining line is that section's content, reworded or not.
 */
function followingSectionContent(lines: string[], prefix: string[]): number {
  let cursor = 0;
  for (const expected of prefix) {
    let found = -1;
    for (let index = cursor; index < lines.length; index += 1) {
      if (lines[index].trim() === expected) {
        found = index;
        break;
      }
    }
    if (found < 0) continue;
    cursor = found + 1;
  }
  for (let index = cursor; index < lines.length; index += 1) {
    if (lines[index].trim()) return index;
  }
  return -1;
}

function isSectionBoundary(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (trimmed === OUTAGE_OPTIONS_LINE) return true;
  return [...OUTAGE_OPTIONS_ANCHOR].some((heading) => sameSectionHeading(line, heading));
}

/** One blank line before a section heading or the options line, and no extra blank there. */
function withSectionSpacing(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (!isSectionBoundary(line)) {
      out.push(line);
      continue;
    }
    while (out.length > 0 && out[out.length - 1].trim() === "") out.pop();
    if (out.length > 0) out.push("");
    out.push(line);
  }
  return out;
}

function placeOutageOptions(lines: string[], at: number, place: OutageOptionsPlace): string {
  let start = at;
  while (start > 0 && lines[start - 1].trim() === "") start -= 1;
  // A block at the start of the body would add a blank the notice join also adds.
  const placed = outageOptionsBlock(start === 0 ? 0 : place.blanksBefore, place.blanksAfter);
  lines.splice(start, at - start, ...placed);
  return lines.join("\n");
}

/**
 * The answer check sees the outage draft with the fixed options line removed.
 * Put that line back once, immediately before the section heading that followed it.
 * A bold or colon-less form of that heading still anchors it. When the heading is
 * gone, the line stands before the content that now follows the lines that stood
 * before it, reworded or not, or at the end when nothing follows. The blank lines
 * around the line stay.
 */
function restoredOutageOptionsLine(beforeBody: string, replacement: string): string {
  const place = outageOptionsAnchor(beforeBody);
  if (!place) return replacement;
  const lines = replacement.split("\n").filter((line) => line.trim() !== OUTAGE_OPTIONS_LINE);
  if (place.heading) {
    const headingAt = lines.findIndex((line) => sameSectionHeading(line, place.heading ?? ""));
    if (headingAt >= 0) return placeOutageOptions(lines, headingAt, place);
    const contentAt = followingSectionContent(lines, place.prefix);
    if (contentAt >= 0) return placeOutageOptions(lines, contentAt, place);
  }
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  lines.push(...outageOptionsBlock(place.blanksBefore, place.blanksAfter));
  return lines.join("\n");
}

export async function runAnswerRoute(request: NextRequest, deps: AnswerRouteDeps = {}) {
  const generate = deps.generateJson ?? generateJson;
  const streamAnswer = deps.streamText ?? streamText;
  // Request-scoped: identical searches within this request share one call.
  const searchAuthorities = createRequestSearch(deps.searchProceduralAuthorities ?? searchProceduralAuthorities);
  const selectAuthorities = deps.selectV517ProductionAuthorities ?? selectV517ProductionAuthorities;
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return new Response(sseEvent("error", { message: "Invalid JSON body", reason: "invalid_request", retryable: false, kind: "validation" }), {
      status: 400,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "private, no-store, no-transform",
        "Referrer-Policy": "no-referrer",
      },
    });
  }

  const parsed = aiAnswerRequestSchema.safeParse(body);

  if (!parsed.success) {
    return new Response(
      sseEvent("error", {
        message: "Invalid request body",
        reason: "invalid_request",
        retryable: false,
        kind: "validation",
        details: parsed.error.flatten(),
      }),
      {
        status: 400,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "private, no-store, no-transform",
          "Referrer-Policy": "no-referrer",
        },
      },
    );
  }

  const { question, corpus = null } = parsed.data;
  const startedAt = Date.now();
      const requestId = randomUUID();
      // Vercel supplies the public deployment commit when available.
      const buildCommit = process.env.VERCEL_GIT_COMMIT_SHA ?? null;
      const stageTimeline: Array<{ key: string; label: string; atMs: number }> = [];
      let incidentRepair: string | null = null;
      // Set when the planner reply was unusable and the fixed plan was searched.
      let plannerFallbackUsed = false;
      // On the fixed plan: whether it asks the act the question names ("question") or no act ("none"). Null
      // when the planner plan was used. A code only: the question and its act are never put in the trace.
      let plannerFallbackAct: "question" | "none" | null = null;
      // The format repairs made to a planner reply that was then used as the plan. Codes only.
      let plannerRepairs: PlannerRepair[] = [];
      // Capture only a closed, content-free projection of the existing stream lifecycle.
      let opsOutcome: OperationalOutcome = "incomplete";
      let opsElapsed: number | null = null;
      const markOperationalTerminal = <T extends "done" | "error">(event: T): T => {
        if (opsOutcome === "incomplete") {
          opsOutcome = event === "done" ? "completed" : "failed";
          opsElapsed = boundedElapsed(startedAt);
        }
        return event;
      };
      scheduleOperationalEvent(() => ({ schemaVersion: 1, requestId, route: "ai_answer",
        outcome: opsOutcome, elapsedMs: opsElapsed ?? boundedElapsed(startedAt), resultCount: null,
        stageCount: Math.min(stageTimeline.length, 1000),
        lastStage: stageTimeline.length ? operationalStage(stageTimeline[stageTimeline.length - 1]?.key) : "none",
        releaseSha: operationalRelease(process.env.VERCEL_GIT_COMMIT_SHA) }));
      const outcomeState = {
        route: "semantic_selector" as "incident_adjudication" | "semantic_selector",
        providerRetries: 0,
        adjudicationRecovery: false,
        evidenceRecovery: false,
        repairAttempted: false,
        repairAccepted: false,
        appealAttempted: false,
        appealAccepted: false,
        fallbackCode: "none",
        partial: [] as string[],
        abstained: false,
        allObligationsComplete: true,
        obligationCoverage: [] as number[],
        settlement: null as "supported" | "partial" | "not_answered" | null,
        uncertainty: [] as Array<{ class: string; facet: string }>,
        recoveredAuthorities: [] as string[],
        pruned: false,
        rewritten: false,
        adjudicationOutage: false,
        // R4b: set only by the facet-only honest partial below; never read from model text.
        unansweredFacet: false,
      };
      let answerEdits: string[] = [];
      const claimSupportVerifier = deps.claimSupportVerifier;
      // The final pack, kept for the occasion-scope backstop on the served answer. Withhold only.
      let scopeCheckPack: Array<{ citationLabel?: string | null; sectionContent?: string | null }> = [];
      // One pack per unit for a citation label two final-pack units share with different bodies. Withhold only.
      let labelVariantPacks: Array<Array<{ citationLabel?: string | null; sectionContent?: string | null }>> = [];
      // Set when the final pack is decision rules only, for a majority or permission question.
      let decisionRuleGround = false;
      // Set when the final pack is a qualification-only pack.
      let qualificationOnlyGround = false;
      // Set when the cite target rule, run on a recovery serve or a qualification-only pack, finds no conferring unit.
      let skippedRuleNoConferring = false;
      // What each producer of the served text saw, by unit. Fingerprints in memory only; recorded only when the
      // claim-support check is on.
      const producerViews: ProducerView[] = [];
      let verifiedServeText: string | null = null;
      let mentionRewrites = 0;
      const claimRemovalCounts: Record<string, number> = {};
      const claimCheckTrace: string[] = [];
      let smokeSelectedLabels: string[] = [];
      let officeRejectionTrace: string[] = [];
      let smokeOfficeFiltered: string[] = [];
      // Changes 3 and 5: debug-only admission fields. Ids, labels and codes only.
      // Set only when the smoke switch is on, never placed in the trace object.
      let admissionDebugTrace: {
        packSource: string;
        directAdmission: string;
        operativeAdmission: string;
        tieResolution: string | null;
        silentIneligible: Array<{ sectionId: string; citationLabel: string; documentCorpus: string; reason: string }>;
        recoveryGateElapsedMs: number | null;
        recoveryRan: boolean;
      } | null = null;
      let hybridRetrievalReport: HybridRetrievalReport | null = null;
      const noteClaimRemovals = (codes: readonly string[]) => {
        for (const code of codes) {
          if (!/^[a-z0-9_]{1,40}$/.test(code)) continue;
          claimRemovalCounts[code] = (claimRemovalCounts[code] ?? 0) + 1;
          if (claimCheckTrace.length < 40) claimCheckTrace.push(code);
        }
      };
      let adjudicationTrace: {
        nominationCount: number;
        unavailableNominations: number;
        dossierOutcomes: string[];
      } = { nominationCount: 0, unavailableNominations: 0, dossierOutcomes: [] };
      // Groq adjudication input fit for the main adjudication call, as counts and a reason class only. Other providers
      // never report it, so their trace carries no fit fields and is unchanged.
      const groqAdjudicationFit: { reported: boolean; trimmedUnits: number; refusalClass: "input_budget" | null } = {
        reported: false, trimmedUnits: 0, refusalClass: null,
      };
      // Cite-target monitors for actor-power questions: counts, codes and unit labels only.
      let citeTargetTrace: CiteTargetMonitor | null = null;
      // Actor check: the internal code and the count of units dropped for giving the asked act to another actor.
      let actorAttributionTrace: { code: string; dropped: number } | null = null;
      // `other` is a failed attempt that was not a 429, a 5xx, or a timeout.
      const providerAttempts: Array<{ model: string; outcome: "ok" | "429" | "5xx" | "timeout" | "other" }> = [];
      const stageModels: Array<{ task: string; model: string; outcome: "ok" | "429" | "5xx" | "timeout" | "other" }> = [];
      let openAttemptIndex: number | null = null;
      let lastAttemptedModel: string | null = null;
      let answerModel: string | null = null;
      let repairModel: string | null = null;
      let activeSignal: AbortSignal | undefined;
        const noteRetry = () => { outcomeState.providerRetries += 1; };
        const noteCheckedWithholding = () => {
          if (!outcomeState.partial.includes("partial")) outcomeState.partial.push("partial");
          if (outcomeState.uncertainty.length < 6 && !outcomeState.uncertainty.some((item) => item.facet === "claim withheld after checking")) {
            outcomeState.uncertainty.push({ class: "retrieval_uncertainty", facet: "claim withheld after checking" });
          }
        };
        const noteEvidenceGap = (facet: string) => {
          if (!outcomeState.partial.includes("evidence_gap")) outcomeState.partial.push("evidence_gap");
          if (outcomeState.uncertainty.length < 6 && !outcomeState.uncertainty.some((item) => item.facet === facet)) {
            outcomeState.uncertainty.push({ class: "retrieval_uncertainty", facet });
          }
        };
      const beginAttempt = (model: string) => {
        lastAttemptedModel = model;
        providerAttempts.push({ model, outcome: "timeout" });
        openAttemptIndex = providerAttempts.length - 1;
      };
      const recordAttempt = (task: string, attempt: { model: string; outcome: "ok" | "429" | "5xx" | "timeout" | "other" }) => {
        if (openAttemptIndex !== null && providerAttempts[openAttemptIndex]?.model === attempt.model) {
          providerAttempts[openAttemptIndex] = { model: attempt.model, outcome: attempt.outcome };
          openAttemptIndex = null;
        } else {
          providerAttempts.push({ model: attempt.model, outcome: attempt.outcome });
        }
        lastAttemptedModel = attempt.model;
        if (task === "query.plan" || task === "scenario.adjudication" || task === "source.recovery"
          || task === "answer.generate" || task === "answer.validate" || task === "answer.repair"
          || task === "source.verify") {
          stageModels.push({ task, model: attempt.model, outcome: attempt.outcome });
        }
        if (task === "answer.generate" && attempt.outcome === "ok") answerModel = attempt.model;
        if (task === "answer.repair" && attempt.outcome === "ok") repairModel = attempt.model;
      };
      // Only models that actually served a stage. A failed attempt does not count.
      const mixedModels = () => new Set(stageModels.filter((attempt) => attempt.outcome === "ok").map((attempt) => attempt.model)).size > 1;
      // Last model whose attempt started. This does not mean the attempt succeeded;
      // read providerAttempts for each outcome.
      const servedModel = () => resolveServedModel(answerModel, lastAttemptedModel);
      // Same fields as the done payload below: abstained and answerState.
      const answerServed = () => isServedAnswer({
        abstained: deriveAnswerOutcome({ ...outcomeState, fallbackReason: outcomeState.fallbackCode }).abstained,
        answerState: deriveAnswerState({ ...outcomeState, fallbackReason: outcomeState.fallbackCode, answerEdits }),
      });
      const decorate = (event: string, data: unknown) => {
        if (event === "stage" && data && typeof data === "object") {
          const stage = data as { key?: unknown; label?: unknown };
          if (typeof stage.key === "string" && typeof stage.label === "string" && stageTimeline.length < 32) {
            stageTimeline.push({ key: stage.key, label: stage.label, atMs: Math.max(0, Date.now() - startedAt) });
          }
        }
        if (!(data && typeof data === "object")) return data;
        const record = data as Record<string, unknown>;
        const shown = event === "done" && Array.isArray(record.authorities)
          ? record.authorities as Array<{ unconfirmed?: boolean; documentCorpus?: unknown }>
          : [];
        // Any Speakers' Rulings entry in the final served list, confirmed or not. A withheld answer serves none.
        const srCited = shown.some((item) => item?.documentCorpus === "speakers_rulings") && answerServed();
        const trace = {
          schemaVersion: 2,
          requestId,
          buildCommit,
          stageTimeline,
          incidentRepair,
          ...(plannerFallbackUsed ? { plannerFallback: true } : {}),
          ...(plannerFallbackAct ? { plannerFallbackAct } : {}),
          ...(plannerRepairs.length > 0 ? { plannerRepair: plannerRepairs.slice() } : {}),
          claimRemovalCounts: { ...claimRemovalCounts },
          officeRejections: officeRejectionTrace.slice(),
          adjudication: {
            nominationCount: adjudicationTrace.nominationCount,
            unavailableNominations: adjudicationTrace.unavailableNominations,
            dossierOutcomes: adjudicationTrace.dossierOutcomes.slice(),
            ...(groqAdjudicationFit.reported
              ? { groqTrimmedUnits: groqAdjudicationFit.trimmedUnits, groqRefusalClass: groqAdjudicationFit.refusalClass }
              : {}),
          },
          ...(citeTargetTrace ? { citeTarget: browserCiteTargetMonitor(citeTargetTrace, event === "done" && answerServed()) } : {}),
          shownAuthorities: {
            count: shown.length,
            unconfirmed: shown.filter((item) => item?.unconfirmed === true).length,
          },
        };
        // A withheld or failed answer sends no office rejection labels, only their count.
        const browserTrace = event === "done" && answerServed() ? trace : withheldTrace(trace);
        if (event === "error") {
          const reason = typeof record.reason === "string"
            ? record.reason
            : reasonFromProviderKind(typeof record.kind === "string" ? record.kind : undefined);
          return {
            message: record.message,
            retryable: record.retryable === true,
            kind: record.kind ?? "unknown",
            reason,
            servedModel: servedModel(),
            mixedModels: mixedModels(),
            stageModels: stageModels.slice(),
            providerAttempts,
            trace: browserTrace,
          };
        }
        if (event === "done") {
          const outcome = deriveAnswerOutcome({ ...outcomeState, fallbackReason: outcomeState.fallbackCode });
          const displayAnswerState = deriveAnswerState({
            ...outcomeState,
            fallbackReason: outcomeState.fallbackCode,
            answerEdits,
          });
          // Same expression as the served degraded flag below, so a degraded answer always names why.
          const servedDegraded = outcomeState.adjudicationOutage === true || outcome.degraded;
          const degradedReasons = servedDegraded ? [
            ...deriveDegradedReasons(outcome),
            ...(outcomeState.adjudicationOutage === true ? ["adjudication_outage"] : []),
          ] : [];
          const traceWithEdition = editionFacts.ok && editionFacts.warning
            ? { ...browserTrace, editionWarning: editionFacts.warning }
            : browserTrace;
          return {
            ...record,
            route: outcome.route,
            providerRetries: outcome.providerRetries,
            adjudicationRecovery: outcome.adjudicationRecovery,
            evidenceRecovery: outcome.evidenceRecovery,
            repairAttempted: outcome.repairAttempted,
            repairAccepted: outcome.repairAccepted,
            appealAttempted: outcome.appealAttempted,
            appealAccepted: outcome.appealAccepted,
            fallbackReason: outcome.fallbackReason === "none" ? null : outcome.fallbackReason,
            degradedReasons,
            fallbackCode: outcome.fallbackReason,
            partial: outcome.partial,
            abstained: outcome.abstained,
            allObligationsComplete: outcome.allObligationsComplete,
            obligationCoverage: outcome.obligationCoverage,
            degraded: outcomeState.adjudicationOutage === true || outcome.degraded,
            answerState: displayAnswerState,
            statusLine: buildStatusLine({
              editionFacts,
              displayStatus: deriveDisplayStatus({
                answerState: displayAnswerState,
                fallbackCode: outcomeState.fallbackCode,
                uncertainty: outcomeState.uncertainty,
                editionFacts,
                adjudicationOutage: outcomeState.adjudicationOutage === true,
              }),
              srCited,
              unansweredPart: outcomeState.unansweredFacet === true,
            }),
            uncertainty: outcomeState.uncertainty,
            recoveredAuthorities: outcomeState.recoveredAuthorities,
            servedModel: servedModel(),
            mixedModels: mixedModels(),
            stageModels: stageModels.slice(),
            providerAttempts,
            answerEdits,
            trace: traceWithEdition,
            ...(smokeDiagnosticsEnabled() ? {
              smoke: {
                ...contentFreeSmokeDiagnostics({
                  claimCheckTrace,
                  claimRemovalCounts,
                  selectedLabels: smokeSelectedLabels,
                  officeFiltered: smokeOfficeFiltered,
                }),
                ...(hybridRetrievalReport ? { hybridRetrieval: hybridRetrievalSmoke(hybridRetrievalReport) } : {}),
              },
              ...(admissionDebugTrace ? { admissionDebug: { ...admissionDebugTrace, silentIneligible: admissionDebugTrace.silentIneligible.slice() } } : {}),
            } : {}),
          };
        }
        return data;
      };

      let send = (_event: string, _data?: unknown) => { void _event; void _data; };
      // Spans of the route-inserted placeholder, in the text they were recorded against.
      const servedPlaceholders: { anchor: string; spans: PlaceholderSpan[] } = { anchor: "", spans: [] };
      const servedScaffold: { carry: ScaffoldCarry | null } = { carry: null };
      const servedAnswerText = (text: string) => {
        const spans = servedPlaceholders.anchor
          ? realignPlaceholderSpans(servedPlaceholders.anchor, text, servedPlaceholders.spans)
          : servedPlaceholders.spans;
        const served = stripServedDraftLabels(text, spans, servedScaffold.carry);
        if (servedPlaceholders.spans.length > 0) {
          servedPlaceholders.spans = [];
          servedPlaceholders.anchor = "";
        }
        return served;
      };
      // Set once the plan exists. Memory only: observeTerminal reads it, the stream does not.
      let offlinePlannerAct: PlannerActRecord | null = null;
      let citationList = (_answerText: string): Array<{ citationLabel?: string; unconfirmed?: boolean }> => [];
      let editionFacts: EditionFacts = { ok: false, reason: "query_failed" };
      const run = async () => {
        const started = startedAt;
        const authorityRecovery = authorityRecoveryEnabled();
        const groqQuestionBudget = createGroqQuestionBudget();
        const editionFactsPromise = (deps.loadEditionFacts ?? loadEditionFacts)();
        const releaseDegraded = (gapCount = 0) =>
          outcomeState.adjudicationOutage === true
          || gapCount > 0
          || deriveDegraded(deriveAnswerOutcome({ ...outcomeState, fallbackReason: outcomeState.fallbackCode }));
        const budgetDeadlineAt = started + ANSWER_STREAM_DEADLINE_MS;
        const callJson = <T,>(request: { task: AiTask; systemInstruction: string; prompt: string; temperature?: number; validate?: (value: unknown) => void; retryOwned?: boolean; onGroqInputFit?: (fit: GroqInputFit) => void }) =>
          generate<T>({
            ...request,
            signal: activeSignal,
            budgetDeadlineAt,
            groqQuestionBudget,
            onProviderRetry: noteRetry,
            onProviderAttempt: (attempt) => recordAttempt(request.task, attempt),
            onProviderAttemptStart: beginAttempt,
          });
        const callText = (request: { task: AiTask; systemInstruction: string; prompt: string; temperature?: number }) =>
          streamAnswer({
            ...request,
            signal: activeSignal,
            budgetDeadlineAt,
            groqQuestionBudget,
            onProviderRetry: noteRetry,
            onProviderAttempt: (attempt) => recordAttempt(request.task, attempt),
            onProviderAttemptStart: beginAttempt,
          });

        try {
          send("stage", {
            key: "planning",
            label: "Planning retrieval",
          });

          let headingLabels: string[] = [];
          if (deps.loadHeadings) {
            headingLabels = await deps.loadHeadings();
          } else {
            try {
              const { corpusHeadingLabels } = await import("@/lib/corpus-headings");
              headingLabels = await corpusHeadingLabels();
            } catch {
              headingLabels = [];
            }
          }
          // The planner shares the single retry: one retry on HTTP 500, 502, 503
          // or 504 only, never on 429, a parse, or a schema failure.
          let rawPlan: unknown;
          let plannerFallback = false;
          try {
            rawPlan = (await runClaimValidationWithRetry({
              phase: "planning",
              requestStartedAt: started,
              deadlineAt: budgetDeadlineAt,
              now: deps.retryClock?.now,
              sleep: deps.retryClock?.sleep,
              signal: activeSignal,
              onRetry: () => {
                send("stage", {
                  key: "planning",
                  label: "The AI service was busy, trying again\u2026",
                });
              },
              invoke: () => callJson<unknown>({
                task: "query.plan",
                systemInstruction: SEARCH_PLANNER_SYSTEM_PROMPT,
                prompt: buildSearchPlannerPrompt({
                  question,
                  corpus,
                  headingLabels,
                }),
                temperature: 0.1,
                // The same deterministic repair as below, so a repairable reply is not failed by the provider.
                validate: (value) => { searchPlanSchema.parse(repairSearchPlanReply(value).value); },
                retryOwned: true,
              }),
            })).value;
          } catch (planError) {
            if (planError instanceof AiOperationFailure && planError.diagnostic.kind === "provider_transient") {
              // Retry-later outcome: a terminal done event, no answer and no authorities.
              outcomeState.fallbackCode = "planning_unavailable";
              outcomeState.abstained = true;
              const planFailure = planError.diagnostic;
              send("answer_delta", { text: PLANNING_RETRY_LATER_TEXT });
              send(markOperationalTerminal("done"), {
                ok: true,
                degraded: true,
                retryable: true,
                question,
                corpus,
                latencyMs: Date.now() - started,
                answerText: PLANNING_RETRY_LATER_TEXT,
                authorities: [],
                fallbackReason: "planning_unavailable",
                claimValidationNote: clientCheckNote([
                  `operation=${planFailure.phase}`,
                  `kind=${planFailure.kind}`,
                  `status=${planFailure.httpStatus ?? "none"}`,
                  `code=${planFailure.code ?? "none"}`,
                  `provider=${planFailure.provider ?? "none"}`,
                  `retryable=${planFailure.retryable}`,
                  `attempts=${boundedCount(planFailure.attempts, COUNT_DIGITS)}`,
                ]),
                operationFailure: planFailure,
              });
              return;
            }
            // An unreadable or off-contract plan falls back to a fixed plan with no
            // further model call. Anything else keeps the existing terminal error path.
            if (!isPlannerFormatFailure(planError)) {
              throw planError instanceof AiOperationFailure && planError.upstream !== undefined
                ? planError.upstream
                : planError;
            }
            plannerFallback = true;
          }

          // Common planner format failures are repaired deterministically before the contract check: no
          // retry and no model call. A reply the repair cannot bring onto the contract still falls back.
          const repairedPlan = plannerFallback ? undefined : repairSearchPlanReply(rawPlan);
          const parsedPlan = repairedPlan ? searchPlanSchema.safeParse(repairedPlan.value) : undefined;
          if (parsedPlan && !parsedPlan.success) plannerFallback = true;
          const plan: SearchPlan = parsedPlan?.success ? parsedPlan.data : deterministicSearchPlan(question);
          plannerFallbackUsed = plannerFallback;
          plannerRepairs = parsedPlan?.success ? repairedPlan?.repairs ?? [] : [];
          // The fallback keeps fallbackCode none: no existing code names a plan-parse fallback that still
          // answers, and a code other than none would turn every such answer into not_answered.
          if (plannerFallback) plannerFallbackAct = plan.situation?.action ? "question" : "none";
          offlinePlannerAct = plannerActRecord(plan.situation);
          // On the fallback the act read from the question (deterministicSearchPlan) feeds the act checks
          // only. Retrieval and selection see no situation, as before: the fixed plan searches the question
          // as asked.
          const retrievalSituation = plannerFallback ? undefined : plan.situation;
          // Only an explicit user corpus request may hard-filter retrieval.
          // The planner's preferredCorpus remains advisory metadata in the plan.
          const effectiveCorpus = corpus ?? null;
          const inferredConcepts = inferConcepts(question, plan.searchQueries);

          send("stage", {
            key: "retrieving",
            label: "Retrieving authorities",
          });

          // Permission to use equipment or be present is not authorisation for a
          // separately regulated act. Other expansions are relation-driven.
          const relationQueries = [
            ...authorisingRuleQueries(retrievalSituation),
            ...stageReopeningQueries(retrievalSituation),
            ...proceedingConsequenceQueries(retrievalSituation),
            ...errorCorrectionQueries(retrievalSituation),
            ...[presidingOfficerAppealQuery(retrievalSituation), actorClassQualificationQuery(retrievalSituation?.actor ?? "")]
              .filter((query): query is string => Boolean(query)),
          ];
          const scenarioFacets = [
            ...(retrievalSituation?.kind === "incident" ? retrievalSituation.evidenceQueries : []),
            ...relationQueries,
          ];
          const additionalScenarioQueries = scenarioFacets.filter((value, index, all) =>
              !plan.searchQueries.some((prior) => prior.toLowerCase() === value.toLowerCase()) &&
              all.findIndex((prior) => prior.toLowerCase() === value.toLowerCase()) === index,
            ).slice(0, 4);
          const queryPlan = buildProceduralQueryPlan({
            question,
            plannerQueries: [...plan.searchQueries, ...additionalScenarioQueries],
            salientTerms: plan.salientTerms,
            effectiveCorpus,
          });
          const expandedQueries = queryPlan.map((dimension) => dimension.query);

          const searches: SearchExecution[] = [];

          // The legacy query-plan utility may cap planned queries at three.
          // Run the two distinct incident facets independently if omitted;
          // never pretend they were included merely because the planner named them.
          // The skip decision reads query strings only, so planned and extra
          // searches run as one ordered batch and are recorded in plan order.
          const searchedQueries = new Set(queryPlan.map((dimension) => dimension.query.toLowerCase()));
          const extraQueries: string[] = [];
          for (const query of additionalScenarioQueries) {
            if (searchedQueries.has(query.toLowerCase())) continue;
            searchedQueries.add(query.toLowerCase());
            extraQueries.push(query);
          }
          const plannedResponses = await mapOrdered(
            [...queryPlan.map((dimension) => dimension.query), ...extraQueries],
            (query) => searchAuthorities({ q: query, corpus: effectiveCorpus, limit: 10, offset: 0 }),
          );

          queryPlan.forEach((dimension, index) => {
            searches.push({
              query: dimension.query,
              corpus: effectiveCorpus,
              provenance: dimension.provenance,
              results: plannedResponses[index].results,
            });
          });
          extraQueries.forEach((query, index) => {
            searches.push({
              query, corpus: effectiveCorpus, provenance: "planner",
              results: plannedResponses[queryPlan.length + index].results,
            });
            expandedQueries.push(query);
          });

          let selected = selectFinalAuthorities({
            searches,
            question,
            plannerQueries: plan.searchQueries,
          });

          const bridgeRequests = buildCorpusBridgeSearchRequests({
            searches,
            question,
            plannerQueries: plan.searchQueries,
            maxRequests: 2,
          });

          if (bridgeRequests.length > 0) {
            send("stage", {
              key: "retrieving",
              label: "Following corpus-native procedural breadcrumbs",
            });

            const existingBridgeSearchKeys = new Set(
              searches.map(
                (search) =>
                  `${search.corpus ?? "auto"}::${search.query.toLowerCase()}`,
              ),
            );
            let bridgeSearchCount = 0;

            const keptBridges: typeof bridgeRequests = [];
            for (const bridge of bridgeRequests) {
              const searchKey = `${bridge.corpus ?? "auto"}::${bridge.query.toLowerCase()}`;
              if (existingBridgeSearchKeys.has(searchKey)) continue;
              existingBridgeSearchKeys.add(searchKey);
              keptBridges.push(bridge);
            }
            const bridgeResponses = await mapOrdered(keptBridges, (bridge) =>
              searchAuthorities({
                q: bridge.query,
                corpus: bridge.corpus,
                limit: 10,
                offset: 0,
              }),
            );

            keptBridges.forEach((bridge, index) => {
              searches.push({
                query: bridge.query,
                corpus: bridge.corpus,
                provenance: "corpus_bridge",
                bridgeSourceQuery: bridge.sourceQuery,
                bridgeSourceCitationLabel: bridge.sourceCitationLabel,
                results: bridgeResponses[index].results,
              });
              bridgeSearchCount += 1;
            });

            if (bridgeSearchCount > 0) {
              selected = selectFinalAuthorities({
                searches,
                question,
                plannerQueries: plan.searchQueries,
              });
            }
          }

          const recoveryAttempts: Array<{
            slotKey: string;
            query: string;
            corpus: string | null;
            resultCount: number;
          }> = [];

          if (!selected.blueprintSatisfied) {
            send("stage", {
              key: "retrieving",
              label: "Recovering missing authority evidence",
            });

            const recoveryRequests = buildMissingSlotRecoveryRequests({
              question,
              plannerQueries: plan.searchQueries,
              missingRequiredSlots: selected.missingRequiredSlots,
              requestedCorpus: corpus,
              maxRequests: 4,
            });

            const existingSearchKeys = new Set(
              searches.map(
                (search) =>
                  `${search.corpus ?? "auto"}::${search.query.toLowerCase()}`,
              ),
            );

            const keptRecoveries: typeof recoveryRequests = [];
            for (const recovery of recoveryRequests) {
              const searchKey = `${recovery.corpus ?? "auto"}::${recovery.query.toLowerCase()}`;
              if (existingSearchKeys.has(searchKey)) continue;
              existingSearchKeys.add(searchKey);
              keptRecoveries.push(recovery);
            }
            const recoveryResponses = await mapOrdered(keptRecoveries, (recovery) =>
              searchAuthorities({
                q: recovery.query,
                corpus: recovery.corpus,
                limit: 10,
                offset: 0,
              }),
            );

            keptRecoveries.forEach((recovery, index) => {
              const searchResponse = recoveryResponses[index];
              searches.push({
                query: recovery.query,
                corpus: recovery.corpus,
                provenance: "recovery",
                results: searchResponse.results,
              });

              recoveryAttempts.push({
                slotKey: recovery.slotKey,
                query: recovery.query,
                corpus: recovery.corpus,
                resultCount: searchResponse.results.length,
              });
            });

            if (recoveryAttempts.length > 0) {
              selected = selectFinalAuthorities({
                searches,
                question,
                plannerQueries: plan.searchQueries,
              });
            }
          }

          // v5.18 is authoritative for the final evidence pack. The existing
          // concept/slot selector remains in place for bridge/recovery planning
          // and diagnostics, but it no longer determines the answer authority set.
          send("stage", { key: "selecting", label: "Qualifying procedural evidence" });
          const plannerRelations = relationsFromPlanner({ intent: plan.intent, situation: retrievalSituation });
          const v517BaseSelection = await selectAuthorities({
            searches,
            question,
            searchProceduralAuthorities: searchAuthorities,
            plannerRelations,
            situation: retrievalSituation,
          });
          let v517Selection = v517BaseSelection;
          // The loader and verifier stay idle unless this flag is exactly "1", or a test injects the runner.
          // With every recall selector off, an empty baseline is not refilled and hybrid admissions stay out of the pack.
          const recallSelection = recallSelectionFromEnv();
          const hybridRequested = process.env.OPEN_ORDER_HYBRID_RETRIEVAL === "1" || Boolean(deps.runHybridRetrieval);
          if (hybridRequested && (v517BaseSelection.finalAuthorities.length > 0 || recallSelection.b1)) {
            try {
              const loadIndex = deps.loadHybridCorpusIndex ?? loadHybridCorpusIndex;
              let index: CorpusIndex;
              try {
                index = await loadIndex();
              } catch {
                index = buildCorpusIndex([]);
              }
              const retrieve = deps.runHybridRetrieval ?? runHybridRetrieval;
              const hybrid = await retrieve({
                question,
                plan: {
                  searchQueries: plan.searchQueries,
                  salientTerms: plan.salientTerms,
                  situation: retrievalSituation,
                },
                baseline: v517BaseSelection.finalAuthorities,
                index,
                callModel: (request) => {
                  const timeoutSignal = AbortSignal.timeout(request.timeoutMs);
                  const signal = activeSignal ? abortSignalAny([activeSignal, timeoutSignal]) : timeoutSignal;
                  const invoke = () => generate({
                    task: request.task,
                    systemInstruction: request.systemInstruction,
                    prompt: request.prompt,
                    temperature: request.temperature,
                    signal,
                    retryOwned: true,
                    budgetDeadlineAt,
                    groqQuestionBudget,
                    onProviderRetry: noteRetry,
                    onProviderAttempt: (attempt) => recordAttempt(request.task, attempt),
                    onProviderAttemptStart: beginAttempt,
                  });
                  if (request.task !== "source.verify") return invoke();
                  return runClaimValidationWithRetry({
                    sourceVerification: true,
                    requestStartedAt: started,
                    deadlineAt: budgetDeadlineAt,
                    now: deps.retryClock?.now,
                    sleep: deps.retryClock?.sleep,
                    signal: activeSignal,
                    invoke,
                    onRetry: () => send("stage", {
                      key: "selecting",
                      label: "Retrying source verification after a transient AI-service error",
                    }),
                  }).then((result) => result.value);
                },
                guards: createHybridAdmissionGuards(question, {
                  setting: retrievalSituation?.setting,
                  actor: retrievalSituation?.actor,
                }),
                deadlineAt: budgetDeadlineAt,
                now: deps.retryClock?.now,
                selection: recallSelection,
              });
              hybridRetrievalReport = hybrid.report;
              if (recallSelection.b1 && hybrid.newAdmissions.length > 0) {
                v517Selection = mergeRecallAdmissions(v517BaseSelection, hybrid.newAdmissions);
              }
            } catch (error) {
              if (error instanceof DOMException && error.name === "AbortError") throw error;
              v517Selection = v517BaseSelection;
              hybridRetrievalReport = null;
            }
          }
          smokeSelectedLabels = v517Selection.selectedLabels.slice();
          smokeOfficeFiltered = Array.isArray(v517Selection.officeFiltered) ? v517Selection.officeFiltered.slice() : [];
          admissionDebugTrace = smokeDiagnosticsEnabled() && v517Selection.admissionDebug
            ? {
                packSource: v517Selection.admissionDebug.packSource,
                directAdmission: v517Selection.admissionDebug.directAdmission,
                operativeAdmission: v517Selection.admissionDebug.operativeAdmission,
                tieResolution: v517Selection.admissionDebug.tieResolution,
                silentIneligible: v517Selection.admissionDebug.silentIneligible.map((item) => ({
                  sectionId: item.sectionId, citationLabel: item.citationLabel, documentCorpus: item.documentCorpus, reason: item.reason,
                })),
                recoveryGateElapsedMs: null,
                recoveryRan: false,
              }
            : null;
          officeRejectionTrace = (v517Selection.rejectedAuthorities ?? [])
            .filter((item) => item.reason === "office-mismatch")
            .map((item) => String(item.citationLabel ?? ""))
            .filter((label) => label.length > 0 && label.length <= 40 && !/[.!?]/.test(label))
            .slice(0, 8);

          // V40: preserve the established selector for procedure-first queries;
          // for natural incidents, adjudicate actual source-body evidence across
          // different actors/forums/stages. A model citation is never trusted
          // without a retrieved source and a verbatim supporting quotation.
          outcomeState.allObligationsComplete = v517Selection.allObligationsComplete;
          outcomeState.obligationCoverage = v517Selection.obligationDetails.map((detail) => detail.coverage);
          outcomeState.partial.push(...obligationPartialFacets(v517Selection.obligationDetails));
          const adjudicationRoute = adjudicationRouting(
            question, plan.situation?.kind, v517Selection.finalAuthorities.length > 0, plan.situation, plan.intent,
          );
          const v40IncidentGate = adjudicationRoute.adjudicate;
          outcomeState.route = v40IncidentGate ? "incident_adjudication" : "semantic_selector";
          const actLabels = new Set<string>();
          const forumLabels = new Set<string>();
          const outageLabels = new Set<string>();
          // F3 (held): a qualification served without a governing witness is listed as unconfirmed.
          const qualificationLabels = new Set<string>();
          let qualificationOnlyPack = false;
          const remember = (target: Set<string>, labels: string[]) => {
            for (const label of labels) {
              const text = String(label ?? "").trim();
              if (text) target.add(text);
            }
          };
          // The act facet is recorded whenever a unit is withheld for an unattested act, so the answer is
          // capped to partial. Only rows still admitted are labelled; a withheld unit is never named.
          const noteActFacet = () => {
            if (!outcomeState.uncertainty.some((item) => item.facet === "act_attestation_unconfirmed")) {
              outcomeState.uncertainty.push({ class: "retrieval_uncertainty", facet: "act_attestation_unconfirmed" });
            }
          };
          const noteActRows = (rows: V402Disposition[]) => {
            const act = rows.filter((row) => row.reason === "act_attestation_unconfirmed");
            if (act.length > 0) noteActFacet();
            noteActQualification(act.filter((row) => row.status === "admitted").map((row) => row.citationLabel));
          };
          const noteActQualification = (labels: string[]) => {
            remember(actLabels, labels);
            if (actLabels.size === 0) return;
            noteActFacet();
          };
          const noteForumQualification = (labels: string[]) => {
            remember(forumLabels, labels);
            if (forumLabels.size === 0) return;
            if (!outcomeState.uncertainty.some((item) => item.facet === "forum_identity_unconfirmed")) {
              outcomeState.uncertainty.push({ class: "retrieval_uncertainty", facet: "forum_identity_unconfirmed" });
            }
          };
          const hiddenLabel = (label: string) => {
            const text = String(label ?? "");
            const has = (set: Set<string>) => set.has(text) || [...set].some((item) => item.toLowerCase() === text.toLowerCase());
            return has(actLabels) || has(forumLabels) || has(outageLabels) || has(qualificationLabels);
          };
          // Every admitted source stays in the citation list. A qualified admission is labelled.
          const listedAuthorities = <T extends { citationLabel?: string }>(list: T[]) =>
            list.map((item) => ({
              ...item,
              unconfirmed: hiddenLabel(String(item.citationLabel ?? "")),
            }));
          const groundedFallback = (input: Parameters<typeof buildFallbackAnswer>[0]) => {
            const authorities = input.authorities ?? [];
            const unconfirmed = authorities.filter((item) => hiddenLabel(item.citationLabel));
            const confirmed = authorities.filter((item) => !hiddenLabel(item.citationLabel));
            const answer = buildFallbackAnswer({ ...input, authorities: confirmed, unconfirmedAuthorities: unconfirmed });
            // Every fallback leads with a notice: the outage notice after an adjudication outage, otherwise the fallback notice.
            return outcomeState.adjudicationOutage ? leadWithOutageNotice(answer) : leadWithFallbackNotice(answer);
          };
          let v40AuthoritySet = [...v517Selection.finalAuthorities];
          // A2: model output may reject, rank or phrase within the code-admitted set; it never adds or swaps a unit.
          // The set is the selector pack. Selector B1 is the only writer that copies hybrid admissions into it, and it defaults off.
          const codeAdmittedById = new Map(v517Selection.finalAuthorities.map((authority) => [authority.sectionId, authority]));
          const codeAdmittedIds: ReadonlySet<string> = new Set(codeAdmittedById.keys());
          const withinCodeAdmitted = (list: Array<{ sectionId: string }>) =>
            list.flatMap((item) => {
              const own = codeAdmittedById.get(item.sectionId);
              return own ? [own] : [];
            });
          let v40Diagnostic: {
            status: string; candidateCount: number; selected: string[];
            rejected: string[]; gaps: string[]; providerAttempts: number;
            dossier: string[]; retrievedOutsideDossier: string[];
            dispositions: V402Disposition[]; unavailableNominations: number;
            recovery: { status: string; candidates: string[]; dispositions: V402Disposition[]; unavailableNominations: number; selected: string[]; rejected: string[] };
            qualifications: string[];
            rejectedGoverning: Array<{ id: string; inDossier: boolean }>;
          } = {
            status: "not_invoked", candidateCount: 0, selected: [], rejected: [], gaps: [], providerAttempts: 0,
            dossier: [], retrievedOutsideDossier: [], dispositions: [], unavailableNominations: 0,
            qualifications: [],
            rejectedGoverning: [],
            recovery: { status: "not_needed", candidates: [], dispositions: [], unavailableNominations: 0, selected: [], rejected: [] },
          };
          let recoveryRan = false;
          let overlookedRecords: Array<{ sectionId?: string; citationLabel?: string; heading?: string | null; path?: string[] }> = [];
          // A1: an empty pack with no retrieved source bodies keeps its diagnostic status and evidence-gap facet.
          const markNoSourceBodies = () => {
            v40AuthoritySet = [];
            v40Diagnostic.status = "no_retrieved_source_bodies";
            noteEvidenceGap("no retrieved source body");
          };
          // A unit with no section body cannot be quoted or checked. On the adjudicated route a selected or retrieved
          // unit without one withholds the item, and it is never served.
          const bodiless = (authority: { sectionContent?: string | null }) => String(authority?.sectionContent ?? "").trim().length === 0;
          if (v40IncidentGate && (v40AuthoritySet.some(bodiless) || searches.some((search) => search.results.some(bodiless)))) {
            markNoSourceBodies();
          } else if (v40IncidentGate) {
            const dossier = buildV40Dossier({
              question, searches, legacySelected: v40AuthoritySet,
            });
            v40Diagnostic.candidateCount = dossier.length;
            const dossierIds = new Set(dossier.map((source) => source.sectionId));
            v40Diagnostic.dossier = dossier.map((source) => `${source.documentCorpus}:${source.citationLabel}`);
            v40Diagnostic.retrievedOutsideDossier = [...new Set(searches.flatMap((search) => search.results)
              .filter((source) => !dossierIds.has(source.sectionId))
              .map((source) => `${source.documentCorpus}:${source.citationLabel}`))].slice(0, 200);
            if (dossier.length > 0) {
              send("stage", {
                key: "selecting", label: "Adjudicating source scope and operative evidence",
              });
              try {
                const v40Provider = await runClaimValidationWithRetry({
                  requestStartedAt: started,
                  deadlineAt: budgetDeadlineAt,
                  now: deps.retryClock?.now,
                  sleep: deps.retryClock?.sleep,
                  signal: activeSignal,
                  invoke: () => callJson<unknown>({
                    task: "scenario.adjudication",
                    systemInstruction: V40_SOURCE_ADJUDICATION_SYSTEM_PROMPT,
                    prompt: buildV40SourceAdjudicationPrompt({
                      question, situation: plan.situation as V40Situation | undefined,
                      candidates: dossier, legacySelected: v40AuthoritySet,
                    }),
                    temperature: 0,
                    validate: (value) => { v40SourceAdjudicationSchema.parse(value); },
                    retryOwned: true,
                    // Counts only: candidateCount reports the units actually sent after a Groq trim.
                    onGroqInputFit: (fit) => {
                      groqAdjudicationFit.reported = true;
                      groqAdjudicationFit.trimmedUnits = fit.droppedUnits;
                      if (fit.refused) groqAdjudicationFit.refusalClass = "input_budget";
                      v40Diagnostic.candidateCount = dossier.length - fit.droppedUnits;
                    },
                  }),
                  onRetry: () => send("stage", {
                    key: "selecting", label: "Retrying source adjudication after a transient provider error",
                  }),
                });
                const v40Parsed = v40SourceAdjudicationSchema.parse(v40Provider.value);
                // F2: A2 code admission, then the primary-witness rule again on what is left.
                const v40Review = applyCodeAdmission(validateV40Proposal({
                  question, candidates: dossier, proposal: v40Parsed,
                  setting: plan.situation?.setting, action: plan.situation?.action,
                }), codeAdmittedIds, authorityRecovery
                  ? (source) => unitGovernsAskedAct(source, offlinePlannerAct ?? plannerActRecord(null), question)
                  : undefined);
                v40AuthoritySet = withinCodeAdmitted(v40Review.authorities);
                noteActRows(v40Review.dispositions);
                v40Diagnostic = {
                  ...v40Diagnostic,
                  status: v40Review.reason,
                  candidateCount: dossier.length - groqAdjudicationFit.trimmedUnits,
                  selected: v40Review.accepted,
                  rejected: v40Review.rejected,
                  gaps: v40Review.gaps,
                  providerAttempts: v40Provider.attempts,
                  dispositions: v40Review.dispositions,
                  unavailableNominations: v40Review.unavailableNominations,
                  qualifications: v40Review.qualifications,
                  rejectedGoverning: v40Review.rejectedGoverning,
                };
                if (v40Review.reason === "v40_no_governing_witness") {
                  // F2: recovery reviews code-admitted candidates only.
                  const candidates = v402RecoveryCandidates({ question, candidates: dossier, review: v40Review })
                    .filter((source) => codeAdmittedById.has(source.sectionId));
                  v40Diagnostic.recovery.candidates = candidates.map((source) => `${source.documentCorpus}:${source.citationLabel}`);
                  v40Diagnostic.recovery.status = candidates.length === 0 ? "no_eligible_sources" : "time_budget_exhausted";
                  // The deadline status is set before recovery runs. Only entering this block counts as recovery.
                  if (admissionDebugTrace) admissionDebugTrace.recoveryGateElapsedMs = Date.now() - started;
                  // A1: recovery never runs without a code-admitted pack.
                  // F1: the remaining request budget, less the recovery call and the drafting reserve.
                  if (codeAdmittedById.size > 0 && candidates.length > 0 && recoveryWithinBudget(Date.now(), budgetDeadlineAt)) {
                    recoveryRan = true;
                    if (admissionDebugTrace) admissionDebugTrace.recoveryRan = true;
                    send("stage", { key: "selecting", label: "Reviewing eligible governing evidence again" });
                    v40Diagnostic.recovery.status = "provider_unavailable";
                    try {
                      const rawRecovery = await callJson<unknown>({
                        task: "source.recovery", systemInstruction: V402_SOURCE_RECOVERY_SYSTEM_PROMPT,
                        prompt: buildV40SourceAdjudicationPrompt({ question,
                          situation: plan.situation as V40Situation | undefined,
                          candidates, legacySelected: [] }), temperature: 0,
                        validate: (value) => { v40SourceAdjudicationSchema.parse(value); },
                      });
                      v40Diagnostic.recovery.status = "invalid_structured_result";
                      const proposal = v40SourceAdjudicationSchema.parse(rawRecovery);
                      // Only quotations from the presented text can establish a
                      // recovery witness. Restore full original bodies after checking.
                      const review = validateV40Proposal({ question,
                        candidates: candidates.map((source) => ({ ...source, sectionContent: source.sectionContent.slice(0, 1350) })),
                        proposal, setting: plan.situation?.setting, action: plan.situation?.action });
                      // F2: the recovered pack needs an admitted governing witness inside the code pack.
                      const admittedRecovery = applyCodeAdmission(review, codeAdmittedIds, authorityRecovery
                        ? (source) => unitGovernsAskedAct(source, offlinePlannerAct ?? plannerActRecord(null), question)
                        : undefined);
                      v40Diagnostic.recovery.dispositions = admittedRecovery.dispositions;
                      v40Diagnostic.recovery.unavailableNominations = admittedRecovery.unavailableNominations;
                      v40Diagnostic.recovery.selected = admittedRecovery.accepted;
                      v40Diagnostic.recovery.rejected = admittedRecovery.rejected;
                      v40Diagnostic.recovery.status = admittedRecovery.reason;
                      noteActRows(admittedRecovery.dispositions);
                      v40Diagnostic.qualifications = [...new Set([...v40Diagnostic.qualifications, ...admittedRecovery.qualifications])];
                      v40Diagnostic.rejectedGoverning = [...v40Diagnostic.rejectedGoverning, ...admittedRecovery.rejectedGoverning]
                        .filter((row, index, all) => all.findIndex((item) => item.id === row.id) === index);
                      if (admittedRecovery.authorities.length > 0) {
                        const fullById = new Map(candidates.map((source) => [source.sectionId, source]));
                        const restored = admittedRecovery.authorities.flatMap((source) => {
                          const full = fullById.get(source.sectionId);
                          return full ? [full] : [];
                        });
                        const kept = withinCodeAdmitted(restored);
                        if (restored.length === admittedRecovery.authorities.length && kept.length > 0) {
                          v40AuthoritySet = kept;
                          outcomeState.adjudicationRecovery = true;
                          v40Diagnostic.status = "v402_recheck_governing_recovery";
                          v40Diagnostic.selected = admittedRecovery.accepted;
                          v40Diagnostic.gaps = admittedRecovery.gaps;
                          v40Diagnostic.recovery.status = "accepted_source_witness";
                        }
                      }
                    } catch { /* Preserve the empty pack. No raw provider error is exposed. */ }
                  }
                }
                // F3 (held): no governing witness survived code admission and recovery.
                // In-pack verified qualification witnesses are served as an honest partial,
                // each listed as unconfirmed. Nothing outside the code pack, nothing unverified.
                if (v40AuthoritySet.length === 0) {
                  const qualificationUnits = withinCodeAdmitted(verifiedQualificationUnits({
                    dispositions: [...v40Diagnostic.dispositions, ...v40Diagnostic.recovery.dispositions],
                    candidates: dossier, admittedIds: codeAdmittedIds,
                  }));
                  if (qualificationUnits.length > 0) {
                    v40AuthoritySet = qualificationUnits;
                    qualificationOnlyPack = true;
                    remember(qualificationLabels, qualificationUnits.map((source) => source.citationLabel));
                  }
                }
              } catch (adjudicationError) {
                // Provider failure cannot be mistaken for a source judgment.
                // A source-scope-compatible baseline is preferable to an
                // unscreened new source; otherwise decline to answer.
                v40AuthoritySet = v40AuthoritySet.filter((authority) =>
                  !v40SourceScopeMismatch(question, authority),
                );
                for (const authority of v40AuthoritySet) outageLabels.add(authority.citationLabel);
                outcomeState.adjudicationOutage = true;
                const failure = failureDiagnostic(adjudicationError, "claim_validation", 1, Date.now() - started);
                v40Diagnostic.status = `adjudication_unavailable:${failure.kind}`;
                v40Diagnostic.selected = v40AuthoritySet.map((authority) => authority.citationLabel);
                noteEvidenceGap("adjudication unavailable");
              }
            } else {
              markNoSourceBodies();
            }
          } else if (v40AuthoritySet.length === 0
            && buildV40Dossier({ question, searches, legacySelected: v40AuthoritySet }).length === 0) {
            markNoSourceBodies();
          }
          // With authority recovery on, when no unit already selected stores the asked act, a
          // retrieved unit whose stored operative provision governs that act is placed. The same
          // placement obtains a governing provision by its stored citation when search did not
          // retrieve it, from the corpus the route already searches, and only that citation.
          // This is not confined to an empty selection or a missing-primary incident. A unit
          // already selected whose stored act is the asked act is not replaced. A unit the
          // selector-off act check already keeps is not removed. Later model admission does not refill it.
          let authorityRecoveryFilled = false;
          const recoveryPlanner = offlinePlannerAct;
          if (authorityRecovery && recoveryPlanner && askedActPresent(recoveryPlanner, question)) {
            const seen = new Set<string>();
            const admitted: typeof v40AuthoritySet = [];
            const carriesStoredProvision = (result: { operativeProvisions?: readonly { act_id: string }[] | null; sectionKey?: string; sectionId?: string }) => {
              if (result.operativeProvisions && result.operativeProvisions.length > 0) return true;
              return [result.sectionKey, result.sectionId].some((key) => Boolean(key) && provisionsFor({ sectionKey: key }).length > 0);
            };
            const consider = (result: (typeof v40AuthoritySet)[number]) => {
              if (!result.sectionId || seen.has(result.sectionId) || bodiless(result)) return;
              if (!carriesStoredProvision(result) || !unitGovernsAskedAct(result, recoveryPlanner, question)) return;
              seen.add(result.sectionId);
              admitted.push(result);
            };
            for (const search of searches) {
              for (const result of search.results) {
                consider(result);
              }
            }
            const retrievedLabels = new Set(searches.flatMap((search) => search.results.map((result) => result.citationLabel.toLowerCase().replace(/\s+/g, ""))));
            for (const citation of governingCitations(recoveryPlanner, question)) {
              const compact = citation.toLowerCase().replace(/\s+/g, "");
              if (retrievedLabels.has(compact)) continue;
              let found: { results: typeof searches[number]["results"] };
              try {
                found = await searchAuthorities({ q: citation, corpus: null, limit: 4, offset: 0 });
              } catch {
                // A failed lookup keeps the units already admitted.
                continue;
              }
              for (const result of found.results) {
                if (result.citationLabel.toLowerCase().replace(/\s+/g, "") !== compact) continue;
                consider(result);
              }
            }
            if (admitted.length > 0) {
              const kept = v40AuthoritySet.filter((unit) => selectedUnitStays(unit, recoveryPlanner, question));
              const keptIds = new Set(kept.map((unit) => unit.sectionId));
              const extra = admitted.filter((unit) => !keptIds.has(unit.sectionId));
              if (extra.length > 0 || kept.length !== v40AuthoritySet.length) {
                v40AuthoritySet = [...kept, ...extra];
                if (extra.length > 0) {
                  authorityRecoveryFilled = true;
                  qualificationOnlyPack = false;
                }
              }
            }
          }
          // Cite target: on an actor-power question an already-served item keeps, swaps in or co-serves only
          // units whose own text confers the asked act, all from the code-admitted selector pack, or it is withheld.
          // A unit confers only when its body has a modal grant whose verb stem equals the asked verb stem and
          // whose clause covers an asked object stem. It does not run on recovery serves or on a qualification-only
          // pack, and never on a non-serve. The candidate pool is not widened.
          const preCiteTargetSet = v40AuthoritySet;
          const citeTarget = outcomeState.adjudicationRecovery || qualificationOnlyPack
            ? null
            : applyCiteTargetRule({
                question,
                served: v40AuthoritySet,
                candidates: [...codeAdmittedById.values()],
                allowSwapIn: outcomeState.adjudicationOutage !== true,
              });
          if (citeTarget?.monitor) citeTargetTrace = citeTarget.monitor;
          if (citeTarget?.applies) {
            v40AuthoritySet = citeTarget.authorities;
            if (citeTarget.label === "partial" && !outcomeState.partial.includes("partial")) outcomeState.partial.push("partial");
          }
          // Cite-target clearing: a selected unit that itself governs the asked act stays, including when it
          // states that act in other words. A unit cite-target classified revoked stays cleared. A unit that
          // governs a different act stays cleared. A unit admission adds later is not put back.
          const recoverableUnit = (unit: { sectionId: string; citationLabel: string; heading?: string | null; sectionContent?: string | null }) => {
            if (!authorityRecovery || !offlinePlannerAct) return false;
            if (!unitGovernsAskedAct(unit, offlinePlannerAct, question)) return false;
            if (!citeTarget?.act) return true;
            return classifyCiteTarget(unit, citeTarget.act).reason !== "revoked";
          };
          if (authorityRecovery && citeTarget?.applies) {
            const keptIds = new Set(v40AuthoritySet.map((unit) => unit.sectionId));
            const restored = preCiteTargetSet.filter((unit) => !keptIds.has(unit.sectionId) && recoverableUnit(unit));
            if (restored.length > 0) v40AuthoritySet = [...v40AuthoritySet, ...restored];
          }
          // L1: a route fail-closed also clears the withdrawn proposal from the monitor.
          const citeTargetWithhold = (stop: NonNullable<CiteTargetMonitor["stop"]>) => {
            if (citeTargetTrace) citeTargetFailClosed(citeTargetTrace, stop);
          };
          // A rule explanation serves only units whose text attests the asked act and object. On the adjudicated
          // path this runs after adjudication and only removes units, so it never serves what adjudication withheld.
          // The same check runs after an adjudication outage when only the planner reads the asked act (the question
          // names none): no adjudicator judged the act, so the unit text must attest it.
          const plannerReadsAct = parseActorPowerQuestion(question) === null
            && [plan.situation?.action, plan.situation?.verb, plan.situation?.object].some((value) => String(value ?? "").trim().length > 0);
          const plannerOnlyAct = plannerReadsAct && v40IncidentGate && outcomeState.adjudicationOutage === true;
          // On the procedure route nothing judges the act either. When only the planner reads it, a unit that grants
          // a power (a positive may-clause) serves only if its text attests that act; other units are left as they were.
          const procedurePlannerOnlyAct = plannerReadsAct && adjudicationRoute.reason === "planner_procedure";
          const fullActCheck = adjudicationRoute.reason === "planner_explain_rule" || (v40IncidentGate && plan.intent === "explain_rule") || plannerOnlyAct;
          if (fullActCheck || procedurePlannerOnlyAct) {
            const attestsAct = (authority: (typeof v40AuthoritySet)[number]) => {
              if (authorityRecovery && offlinePlannerAct) {
                return selectedUnitStays(authority, offlinePlannerAct, question);
              }
              return quoteAttestsActAndObject(
                authority.sectionContent ?? "", plan.situation?.action, plan.situation?.verb, plan.situation?.object,
              );
            };
            const attests = fullActCheck
              ? attestsAct
              : (authority: (typeof v40AuthoritySet)[number]) => !mayClauseLacksAct(
                authority.sectionContent, plan.situation?.action, plan.situation?.verb, plan.situation?.object,
              );
            const kept = v40AuthoritySet.filter(attests);
            if (kept.length < v40AuthoritySet.length) noteActFacet();
            v40AuthoritySet = kept;
            // STOP4: a withhold by this guard on the pre-change set is never turned into a serve.
            const guardStop = citeTarget?.applies
              ? citeTargetGuardStop({ before: preCiteTargetSet, guardedAfter: kept, keep: attests })
              : null;
            if (guardStop) {
              v40AuthoritySet = [];
              citeTargetWithhold(guardStop);
            } else if (citeTarget?.applies && citeTarget.authorities.length > 0 && kept.length === 0
              && !preCiteTargetSet.some(attests)) {
              // The guard removed every unit the rule kept, and it withholds the pre-change set too: the item is
              // withheld by this guard, so the monitor records the stop and drops its proposal (trace only).
              citeTargetWithhold("stop4_guard_withhold");
            }
          }
          {
            const knownStatus = new Set(["not_nominated", "rejected", "admitted", "withheld_no_primary", "not_reviewed_limit"]);
            const rows = v40Diagnostic.dispositions ?? [];
            adjudicationTrace = {
              nominationCount: rows.filter((row) => row.status !== "not_nominated").length,
              unavailableNominations: Number(v40Diagnostic.unavailableNominations) || 0,
              dossierOutcomes: rows.map((row) => {
                const status = knownStatus.has(row.status) ? row.status : "other";
                const reason = /^[a-z0-9_:,-]{1,80}$/i.test(String(row.reason ?? "")) ? String(row.reason) : "other_reason";
                return `${status}:${reason}`;
              }),
            };
          }
          selected = {
            ...selected,
            finalAuthorities: v40AuthoritySet,
          };

          const legacyEvidenceGaps = describeMissingAuthoritySlots({
            question,
            plannerQueries: [],
            missingRequiredSlots: selected.missingRequiredSlots,
          });
          // The legacy slot blueprint controls recovery and diagnostics, not the
          // authoritative semantic evidence pack. A missing legacy slot must
          // not add a contradictory user-facing gap to a grounded answer.
          const evidenceGaps = v40AuthoritySet.length > 0
            ? []
            : legacyEvidenceGaps;

          const rejectionKeys = collectRejectionKeys({
            dispositions: v40Diagnostic.dispositions,
            recoveryDispositions: v40Diagnostic.recovery?.dispositions,
            selectorRejections: v517Selection.rejectedAuthorities,
          });
          const askedAct = [plan.situation?.action, plan.situation?.verb, plan.situation?.object]
            .some((value) => String(value ?? "").trim().length > 0);
          // A1: an empty pack is never refilled from retrieval by a model judgment.
          // The plan-parse fallback adds no model call: its act, read from the question, feeds the act checks
          // only, so overlooked recovery (a model judgment) stays off on that path, as before.
          if (!recoverySuppressed(v40Diagnostic) && askedAct && !plannerFallbackUsed && !authorityRecoveryFilled && selected.finalAuthorities.length > 0) {
            const retrieved = searches.flatMap((search) => search.results);
            const chain = followOperatorChain({
              admitted: selected.finalAuthorities,
              pool: retrieved,
            });
            if (chain.truncated) {
              outcomeState.uncertainty.push({ class: "retrieval_uncertainty", facet: "cross-reference chain truncated" });
              if (!outcomeState.partial.includes("partial")) outcomeState.partial.push("partial");
            }
            const recoveryPool = selected.finalAuthorities.length === 0 ? retrieved : chain.candidates;
            overlookedRecords = recoveryPool;
            const eligible = selectOverlookedCandidates({
              pool: recoveryPool,
              admittedIds: selected.finalAuthorities.map((item) => item.sectionId),
              rejectedKeys: rejectionKeys,
              action: plan.situation?.action,
              verb: plan.situation?.verb,
              objectText: plan.situation?.object,
            });
            const recoveryActForOverlooked = offlinePlannerAct;
            const overlookedHead = eligible.slice(0, 4);
            const overlookedIds = new Set(overlookedHead.map((unit) => unit.sectionId));
            const overlookedGoverning = authorityRecovery && recoveryActForOverlooked
              ? eligible.filter((unit) => !overlookedIds.has(unit.sectionId) && unitGovernsAskedAct(unit, recoveryActForOverlooked, question))
              : [];
            const overlooked = overlookedGoverning.length > 0 ? [...overlookedHead, ...overlookedGoverning] : overlookedHead;
            if (eligible.length > overlooked.length && !outcomeState.uncertainty.some((item) => item.facet === "cross-reference chain truncated")) {
              outcomeState.uncertainty.push({ class: "retrieval_uncertainty", facet: "cross-reference chain truncated" });
              if (!outcomeState.partial.includes("partial")) outcomeState.partial.push("partial");
            }
            const judged = await admitJudgedOverlooked({
              question,
              setting: plan.situation?.setting,
              action: plan.situation?.action,
              candidates: overlooked,
              judge: async () => {
                if (activeSignal?.aborted) throw new DOMException("The answer deadline elapsed.", "AbortError");
                const raw = await callJson<unknown>({
                  task: "scenario.adjudication",
                  systemInstruction: V40_SOURCE_ADJUDICATION_SYSTEM_PROMPT,
                  prompt: buildV40SourceAdjudicationPrompt({
                    question,
                    situation: plan.situation as V40Situation | undefined,
                    candidates: overlooked,
                    legacySelected: [],
                  }),
                  temperature: 0,
                  validate: (value) => { v40SourceAdjudicationSchema.parse(value); },
                });
                return v40SourceAdjudicationSchema.parse(raw);
              },
            });
            if (judged.unavailable) {
              outcomeState.uncertainty.push({ class: "retrieval_uncertainty", facet: "overlooked_adjudication_unavailable" });
              if (!outcomeState.partial.includes("evidence_gap")) outcomeState.partial.push("evidence_gap");
            } else {
              // A2: only code-admitted units not already in the pack may be appended.
              const present = new Set(selected.finalAuthorities.map((item) => item.sectionId));
              const added = withinCodeAdmitted(judged.authorities).filter((item) => !present.has(item.sectionId));
              if (added.length > 0) {
                selected = { ...selected, finalAuthorities: [...selected.finalAuthorities, ...added] };
                outcomeState.evidenceRecovery = true;
                outcomeState.recoveredAuthorities = added.map((item) => item.citationLabel);
              }
              // Units added here are attested (unattested ones were withheld), so none is labelled. A unit
              // withheld here still records the act facet, whether or not another unit was added.
              if (judged.qualifications.includes("act_attestation_unconfirmed")) noteActFacet();
              const dropped = judged.nominated.filter((item) => !codeAdmittedById.has(item.sectionId));
              if (dropped.length > 0 && !outcomeState.uncertainty.some((item) => item.facet === "cross-reference chain truncated")) {
                outcomeState.uncertainty.push({ class: "retrieval_uncertainty", facet: "cross-reference chain truncated" });
                if (!outcomeState.partial.includes("partial")) outcomeState.partial.push("partial");
              }
            }
          }
          // A related pack is not drafted when nothing nominated or recovered a governing witness.
          // Clearing the pack here uses the existing no-authority fallback and never restores a unit.
          if (withholdForUnverifiedGoverningAuthority({
            nominationCount: adjudicationTrace.nominationCount,
            evidenceRecovery: outcomeState.evidenceRecovery === true,
            actAttestationUnconfirmed: outcomeState.uncertainty.some((item) => item.facet === "act_attestation_unconfirmed"),
            authorities: selected.finalAuthorities,
            verification: hybridRetrievalReport,
            packGovernsAskedAct: authorityRecovery && recoveryPlanner != null
              && selected.finalAuthorities.some((unit) => unitGovernsAskedAct(unit, recoveryPlanner, question)),
          })) {
            selected = { ...selected, finalAuthorities: [] };
          }
          const admittedBeforeForumFilter = selected.finalAuthorities.length;
          const forumSetting = plan.situation?.setting ?? "";
          const forumKept = [];
          let selectorForumWithheld = 0;
          for (const authority of selected.finalAuthorities) {
            const outcome = forumIdentityOutcome(forumSetting, authority.path ?? []);
            if (outcome === "reject") {
              if (!v40IncidentGate) selectorForumWithheld += 1;
              continue;
            }
            if (outcome === "uncertain") noteForumQualification([authority.citationLabel]);
            forumKept.push(authority);
          }
          // Cite-target late pass (2.3(9)) on the final list, after every later step that can add a unit:
          // a late unit that does not confer the act is dropped and the item kept; a failing primary or
          // CONFERRING unit withholds the item.
          if (citeTarget?.applies && citeTarget.act && forumKept.length > 0) {
            const late = citeTargetLatePass({
              act: citeTarget.act,
              before: preCiteTargetSet,
              ruled: citeTarget.authorities,
              candidates: [...codeAdmittedById.values()],
              after: forumKept,
              primaryId: citeTarget.primaryId,
            });
            const selectedBeforeCite = new Set(preCiteTargetSet.map((unit) => unit.sectionId));
            const restored = authorityRecovery
              ? late.dropped.filter((unit) => selectedBeforeCite.has(unit.sectionId) && recoverableUnit(unit))
              : [];
            // Every unit admitted because its stored provision governs stays through this pass,
            // including beside a restored companion and when the late list is empty. A unit
            // cite-target classified revoked stays out.
            const base = restored.length > 0 ? [...late.authorities, ...restored] : [...late.authorities];
            const keptIds = new Set(base.map((unit) => unit.sectionId));
            const recoveredGoverning = authorityRecovery
              ? forumKept.filter((unit) => !keptIds.has(unit.sectionId) && recoverableUnit(unit))
              : [];
            const stayed = new Set([...restored, ...recoveredGoverning].map((unit) => unit.sectionId));
            if (citeTargetTrace) citeTargetCountLateDrops(citeTargetTrace, late.dropped.filter((unit) => !stayed.has(unit.sectionId)));
            const lateAuthorities = [...base, ...recoveredGoverning];
            forumKept.splice(0, forumKept.length, ...lateAuthorities);
            if (lateAuthorities.length === 0) {
              if (late.stop) citeTargetWithhold(late.stop);
              else citeTargetWithhold("primary_not_conferring");
            } else if (restored.length === 0 && recoveredGoverning.length === 0 && late.partial
              && !outcomeState.partial.includes("partial")) outcomeState.partial.push("partial");
          }
          // Holder check on the final list, every route: when the question asks whether a named actor may do the
          // act, a unit that grants it to another holder is dropped, and the item is withheld unless a unit names
          // the asked actor as the holder. A "Subject to" companion clause is not a grant on its own. A unit with
          // no named holder stays when its stored act is the asked act, or when the selector-off act check already
          // keeps it beside a unit that names the holder.
          if (parseActorPowerQuestion(question)?.namedActorStem && forumKept.length > 0) {
            const holders = forumKept.map((authority) =>
              granteeHolder(String(authority.sectionContent ?? ""), question, String(authority.citationLabel ?? "")));
            if (!holders.includes("no-asked-actor")) {
              const plannerAct = offlinePlannerAct;
              const kept = authorityRecovery && plannerAct
                ? forumKept.filter((authority, index) => holders[index] === "holder"
                  || unitGovernsAskedAct(authority, plannerAct, question)
                  || (holders[index] === "none" && holders.includes("holder") && quoteAttestsActAndObject(
                    authority.sectionContent ?? "", plannerAct.action ?? "", plannerAct.verb ?? "", plannerAct.object ?? "",
                  )))
                : (holders.includes("holder") ? forumKept.filter((_, index) => holders[index] !== "other-holder") : []);
              if (kept.length === 0 && citeTarget?.applies) citeTargetWithhold("stop4_guard_withhold");
              else if (kept.length < forumKept.length && !outcomeState.partial.includes("partial")) outcomeState.partial.push("partial");
              forumKept.splice(0, forumKept.length, ...kept);
            }
          }
          // Actor check on the final list, every route and every question shape: when the question gives the act to
          // a named actor and a unit gives that act only to a different actor (by an agent phrase, a participle or a
          // subject), the unit is dropped, and the item is withheld when no unit remains. It only removes units.
          // Where the cite target rule ran on an actor-power question, that rule and the holder check above already
          // judged the grantee of every unit (a non-grantee serve keeps its existing partial label), so this check
          // runs on every other served item: any other question shape, and recovery or qualification-only packs.
          if (forumKept.length > 0 && !citeTarget?.applies) {
            const actorChecked = dropDifferentActorUnits(question, forumKept);
            const recoveryAct = offlinePlannerAct;
            let keptAfterActor = actorChecked.kept;
            if (authorityRecovery && recoveryAct) {
              const keptIds = new Set(keptAfterActor.map((unit) => unit.sectionId));
              const restored = forumKept.filter((unit) => !keptIds.has(unit.sectionId) && unitGovernsAskedAct(unit, recoveryAct, question));
              if (restored.length > 0) keptAfterActor = [...keptAfterActor, ...restored];
            }
            const actorDropped = forumKept.length - keptAfterActor.length;
            if (actorDropped > 0) {
              actorAttributionTrace = { code: DIFFERENT_ACTOR_CODE, dropped: actorDropped };
              // A unit the draft cited is then an invalid citation and the draft is checked as before; a unit it did
              // not cite leaves the answer as it was, so no label is added here.
              forumKept.splice(0, forumKept.length, ...keptAfterActor);
            }
          }
          // A qualification-only pack has no governing witness: it is marked here, and an answer on it whose bottom line
          // rests on a scope or an exclusion resolved from outside the cited text is withheld when the answer is done.
          qualificationOnlyGround = qualificationOnlyPack && forumKept.length > 0;
          // A recovery serve and a qualification-only pack skipped the cite target rule. The rule runs on them here,
          // inside the served units with no swap-in, and its finding is kept for the done check: an answer the rule
          // would withhold is served only as a plain No, which claims no power. The served pack, its labels and its
          // trace are left as they were, so the qualification-only partial is served as before on any other answer.
          if (forumKept.length > 0 && (outcomeState.adjudicationRecovery || qualificationOnlyPack) && !citeTarget) {
            const rechecked = applyCiteTargetRule({ question, served: forumKept, candidates: forumKept, allowSwapIn: false });
            skippedRuleNoConferring = rechecked.applies && rechecked.authorities.length === 0;
          }
          // Decision rule ground, on every route mode. For a question about a decision, when no unit confers the asked
          // mode and some unit fixes the basis of a decision, every such rule must be closed, name the asked body and
          // show the asked act and object; otherwise the item is withheld. The answer is checked when it is done.
          const decisionPack = decisionRulePack(question, forumKept, {
            permissionRelation: plannerRelations.includes("permission"),
            conferring: (text) => granteeClauses(text)
              .filter((clause) => clause.modal === "may" && !clause.negative && !clause.copula).map((clause) => clause.sentence),
          });
          if (decisionPack.ground) {
            decisionRuleGround = true;
            if (decisionPack.withhold) {
              actorAttributionTrace = { code: decisionPack.withhold, dropped: forumKept.length };
              noteClaimRemovals([decisionPack.withhold]);
              forumKept.splice(0, forumKept.length);
            }
          }
          selected = { ...selected, finalAuthorities: forumKept };
          const finalAuthorities = forumKept;
          scopeCheckPack = finalAuthorities;
          labelVariantPacks = sameLabelVariants(finalAuthorities);
          const forumCodes = [
            ...forumCountCodes("selector_forum", tallyForumOutcomes(searches.flatMap((search) => search.results), forumSetting)),
            ...forumCountCodes("overlooked_forum", tallyForumOutcomes(overlookedRecords, forumSetting)),
            ...clientCheckNote([`selector_forum_withheld=forum-identity:${boundedCount(selectorForumWithheld, FORUM_COUNT_WIDTH)}`])?.split(";") ?? [],
          ];
          const authorityPayload: AuthorityPayload[] =
            buildAuthorityPayload(finalAuthorities);
          const pruneAuthorities = finalAuthorities.map((authority) => ({
            citationLabel: authority.citationLabel,
            heading: authority.heading,
            path: authority.path,
            sectionContent: authority.sectionContent,
          }));

          const finalAuthorityCorpora = [
            ...new Set(finalAuthorities.map((authority) => authority.documentCorpus)),
          ];
          const finalAuthorityCorpus =
            finalAuthorityCorpora.length === 1
              ? finalAuthorityCorpora[0]
              : null;

          const shownAuthorities = listedAuthorities(authorityPayload);
          const shownLabels = new Set(shownAuthorities.map((authority) => authority.citationLabel.toLowerCase()));
          const shownResults = finalAuthorities.filter((authority) => shownLabels.has(authority.citationLabel.toLowerCase()));
          citationList = (answerText: string) => {
            const cited = listedAuthorities(authoritiesReferencedByAnswer(answerText, authorityPayload));
            const fallback = String(outcomeState.fallbackCode ?? "none").trim();
            const declined = outcomeState.abstained === true || fallback !== "none";
            return declined ? cited.filter((item) => !item.unconfirmed) : cited;
          };
          const grammarAuthorities = finalAuthorities.map((authority) => ({
            citationLabel: authority.citationLabel,
            sectionContent: authority.sectionContent,
          }));
          const citeCheck = (answerText: string) => {
            const assessed = assessCitations(answerText, grammarAuthorities);
            const invalid = assessed.brackets.filter((bracket) => bracket.class === "ungrounded" || bracket.class === "partial");
            return invalid.length === 0
              ? { ok: true as const }
              : { ok: false as const, invalidCitations: invalid.map((bracket) => bracket.text) };
          };
          const checkMentions = (answerText: string) => {
            const assessed = assessCitations(answerText, grammarAuthorities);
            const invalid = assessed.mentions.filter((mention) => mention.where === "prose" && mention.status === "ungrounded");
            if (invalid.length === 0 && assessed.stripSpans.length === 0) return { ok: true as const };
            return { ok: false as const, invalidAuthorityMentions: invalid.map((mention) => mention.ref) };
          };
          const placeholderToken = mintPlaceholderToken();
          const rewriteDraft = (answerText: string, priorSpans: PlaceholderSpan[] = []) => {
            const assessed = assessCitations(answerText, grammarAuthorities);
            const rewrite = rewriteByGrammar(answerText, assessed, placeholderToken, priorSpans);
            if (rewrite.text === answerText) return { text: answerText, removed: 0, placeholderSpans: priorSpans };
            const text = normalizeAnswerFormatting(rewrite.text);
            return {
              text,
              removed: rewrite.removed,
              placeholderSpans: realignPlaceholderSpans(rewrite.text, text, rewrite.placeholderSpans),
            };
          };
          const commitRewrites = (removed: number) => {
            if (removed <= 0) return;
            mentionRewrites += removed;
            outcomeState.rewritten = true;
          };

          const diagnosticConcepts = [
            ...new Set([
              ...inferredConcepts.map((concept) => concept.id),
              ...selected.discoveredDimensions
                .filter((dimension) => dimension.status === "promoted")
                .map((dimension) => dimension.conceptId),
            ]),
          ];

          send("diagnostics", {
            effectiveCorpus,
            // These are the semantic selector's own measured coverage results,
            // not legacy blueprint coverage or inferred confidence scores.
            selectorSummary: {
              candidateCount: v517Selection.candidateCount,
              minObligationCoverage: v517Selection.minObligationCoverage,
              allObligationsComplete: v517Selection.allObligationsComplete,
              obligationDetails: v517Selection.obligationDetails,
              prePruneCount: v517Selection.prePruneLabels.length,
              // Which stage chose the final authorities. Coverage and pre-pruning counts above
              // belong to the lexical selector; on the adjudication route they did not choose the pack.
              finalAuthoritySource: v40IncidentGate ? "incident_adjudication" : "semantic_selector",
              adjudicatedAdmissionCount: v40IncidentGate ? admittedBeforeForumFilter : undefined,
              selectedLabels: shownResults.map((authority) => authority.citationLabel),
              legacySelectedCount: v517Selection.selectedLabels.length,
              // These coverage scores belong to the lexical v5.18 selector,
              // not the incident adjudicator. Do not misstate them as v40 scores.
              evidenceAdmission: v40IncidentGate
                ? v40Diagnostic.status : v517Selection.evidenceAdmission,
              legacyEvidenceAdmission: v517Selection.evidenceAdmission,
              // Counts and reason codes only. Labels stay off the streamed object.
              scenarioAdjudication: publicScenarioAdjudication(v40Diagnostic),
              forumCodes,
            },
            planner: {
              hasMaterialFacts: (plan.situation?.materialFacts ?? []).some((item) => String(item ?? "").trim().length > 0),
              hasAffectedPerson: String(plan.situation?.affectedPerson ?? "").trim().length > 0,
            },
            routingReason: adjudicationRoute.reason,
            inferredConcepts: diagnosticConcepts,
            activeConcepts: selected.activeConceptIds,
            blueprintSlots: selected.blueprintSlots,
            requiredSlots: selected.requiredSlots,
            optionalSlots: selected.optionalSlots,
            satisfiedSlots: selected.satisfiedSlots,
            missingRequiredSlots: selected.missingRequiredSlots,
            blueprintSatisfied: selected.blueprintSatisfied,
            expandedQueries: [],
            expandedQueryCount: expandedQueries.length,
            recoveryAttempts,
            evidenceGaps,
            retrievals: publicRetrievals(searches.map((search) => {
              const discovery = selected.discoveredDimensions.find(
                (dimension) =>
                  dimension.query.toLowerCase() === search.query.toLowerCase() &&
                  dimension.provenance ===
                    (search.provenance ?? "registry_expansion"),
              );

              return {
                query: search.query,
                corpus: search.corpus,
                provenance: search.provenance ?? "registry_expansion",
                discovery,
                resultCount: search.results.length,
                topResults: search.results.slice(0, 6).map((result) => ({
                sectionId: result.sectionId,
                sectionKey: result.sectionKey,
                citationLabel: result.citationLabel,
                heading: result.heading,
                documentTitle: result.documentTitle,
                documentCorpus: result.documentCorpus,
                rank: result.rank,
                sectionRank: result.sectionRank,
                pathRank: result.pathRank,
                bodyRank: result.bodyRank,
                chunkRank: result.chunkRank,
                clusterSupportCount: result.clusterSupportCount,
                  matchSignals: result.matchSignals,
                })),
              };
            })),
            // The final selection diagnostic must describe the semantic pack
            // actually supplied to drafting, not the earlier legacy ranking.
            finalAuthoritySelection: shownResults.map((result) => ({
              query: v40IncidentGate
                ? "scenario_source_adjudication" : "semantic_authority_pack",
              citationLabel: result.citationLabel,
              heading: result.heading,
              documentCorpus: result.documentCorpus,
              baseRank: result.rank,
              routeBoost: 0,
              slotBoost: 0,
              preferredTextBoost: 0,
              bridgeBoost: 0,
              discoveryBoost: 0,
              adjustedRank: result.rank,
              matchedSlots: [],
              authorityFunction: buildAuthorityProfile(result).authorityFunction,
              path: result.path,
            })),
            selectedSlotMatches: selected.selectedSlotMatches,
          });
            editionFacts = await editionFactsPromise;

            if (finalAuthorities.length === 0) {
            outcomeState.fallbackCode = "no_authority_selected";
            outcomeState.abstained = true;
            const noAuthorityReason = searches.some((search) => search.results.length > 0)
              ? "Retrieved evidence did not satisfy the semantic authority-selection requirements."
              : "No relevant authorities were retrieved.";
            const withheldStage = withholdingStage({
              adjudicated: v40IncidentGate,
              recoveryRan,
              recoveryStatus: v40Diagnostic.recovery.status,
            });
            const selectionAnswer = groundedFallback({
              question,
              planIntent: plan.intent,
              authorities: finalAuthorities,
              effectiveCorpus,
              fallbackReason: noAuthorityReason,
              failureClass: "selection",
              withheldStage,
              retrievedEvidenceCount: searches.reduce((count, search) => count + search.results.length, 0),
            });
            const fallbackAnswer = selectionAnswer;

            send("stage", {
              key: "answering",
              label: "No authorities selected; returning grounded fallback",
            });

            send("answer_delta", { text: fallbackAnswer });

            send(markOperationalTerminal("done"), {
              ok: true,
              degraded: releaseDegraded(),
              question,
              corpus: effectiveCorpus,
              latencyMs: Date.now() - started,
              answerText: fallbackAnswer,
              authorities: listedAuthorities(authorityPayload),
              fallbackReason: noAuthorityReason,
            });

            return;
          }

          send("stage", {
            key: "answering",
            label: "Drafting answer",
          });

          let activeAiOperation: AiOperationPhase = "drafting";
          const aiOperationStartedAt = Date.now();
          let claimValidationAttempts = 0;
          try {
            if (claimSupportVerifier) producerViews.push(producerView(finalAuthorities));
            const p807Exchange = buildP807Exchange({ question, authorities: finalAuthorities });
            const applyAnswerCheck = deps.applyAnswerCheck ?? applyP807cq;
            const draftedAnswer = await callText({
              task: "answer.generate",
              systemInstruction: p807Exchange.systemInstruction,
              prompt: p807Exchange.prompt,
              temperature: 0.2,
            });

            let finalAnswer = stripNonIdentifierBracketLabels(neutraliseForgedMarkers(normalizeAnswerFormatting(
              normalizeAnswerCitationLabels({
                // Outage only: headings in another form are made plain before any prune, so the
                // options section is found and the risks lines keep their section.
                answerText: outcomeState.adjudicationOutage ? canonicalOutageDraftHeadings(draftedAnswer) : draftedAnswer,
                authorities: authorityPayload,
              }),
            )).split(`[${placeholderToken}]`).join("[citation not verified]"));
            // Outage only: the option text the draft wrote under its options heading, read before the prune.
            let outageOptionLeads = outcomeState.adjudicationOutage ? outageOptionLeadText(canonicalOutageDraftHeadings(draftedAnswer)) : [];
            let routePlaceholderSpans: PlaceholderSpan[] = [];
            // A three-part draft's answer is Part 3. Part 1 and Part 2 lines are
            // removed before settlement, pruning, claim checks and the answer check.
            // A partial draft that has a part heading but no Part 3 body is emptied
            // so the existing empty-draft withhold runs and the scratchpad is not served.
            let part3Answer = false;
            // Read before Part 3 is lifted out. With the selector off this is empty,
            // so every later presence check stays on the Bottom line heading.
            // A part heading the strict reader misses still supplies probes when the
            // three-part selector is on, and only then.
            const threePartOn = threePartBottomLineEnabled();
            const strictThree = isThreePartDraft(finalAnswer) || hasThreePartHeading(finalAnswer);
            let part3Probes = part3BottomLinePresence(finalAnswer);
            if (part3Probes.length === 0 && threePartOn) {
              const broadProbes = broadBottomLineProbes(finalAnswer);
              if (broadProbes.length > 0) part3Probes = broadProbes;
            }
            if (strictThree) {
              const body = stripPartScratchpad(extractPart3Answer(finalAnswer) ?? "");
              finalAnswer = body;
              part3Answer = body.trim().length > 0;
            } else if (threePartOn) {
              const lifted = liftAnswerPart3(finalAnswer);
              if (lifted !== null) {
                finalAnswer = lifted;
                part3Answer = lifted.trim().length > 0;
              }
            }
            if (threePartOn) finalAnswer = canonicalizeMarkedHeadings(finalAnswer);
            let layoutRecognised = strictThree || part3Answer;
            if (threePartOn) {
              const prepared = prepareLayoutDraft(finalAnswer);
              if (prepared.layout !== "unrecognised") {
                layoutRecognised = true;
                finalAnswer = prepared.text;
                if (prepared.part3 && prepared.text.trim()) part3Answer = true;
                if (part3Probes.length === 0 && prepared.layout === "answer") {
                  const probes = sentenceProbes(prepared.text);
                  if (probes.length > 0) part3Probes = probes;
                }
              }
            }
            const bottomLinePresent = (text: string) =>
              answerSectionHasContent(text, "Bottom line:") || part3BodySatisfiesBottomLine(text, part3Probes);
            const readClaims = (text: string) => extractAnswerClaims(
              text,
              threePartOn ? { part3: part3Answer, layouts: true } : (part3Answer ? { part3: true } : undefined),
            );
            const draftedSettlement = parseSettlement(finalAnswer);
            finalAnswer = draftedSettlement.text;
            outcomeState.settlement = draftedSettlement.settlement;
            for (const item of draftedSettlement.uncertainty) outcomeState.uncertainty.push(item);
            if (draftedSettlement.settlement !== "supported" && !outcomeState.partial.includes("partial")) {
              outcomeState.partial.push("partial");
            }
            let rewriteNote: string | null = null;
            let pruneNote: string | null = null;
            let claimValidationNote: string | null = null;

            if (!finalAnswer.trim()) {
              outcomeState.fallbackCode = "empty_draft";
              outcomeState.abstained = true;
              const fallbackReason = "The AI draft was empty.";

              const fallbackAnswer = groundedFallback({
                question,
                planIntent: plan.intent,
                authorities: finalAuthorities,
                effectiveCorpus,
                fallbackReason,
              });

              send("stage", {
                key: "validating",
                label: "Empty draft; returning grounded fallback",
              });

              send("answer_delta", { text: fallbackAnswer });

              send(markOperationalTerminal("done"), {
                ok: true,
                degraded: releaseDegraded(),
                question,
                corpus: effectiveCorpus,
                latencyMs: Date.now() - started,
                answerText: fallbackAnswer,
                authorities: listedAuthorities(authorityPayload),
                fallbackReason,
              });

              return;
            }

            if (threePartOn && !layoutRecognised) {
              outcomeState.fallbackCode = "unrecognised_layout";
              outcomeState.abstained = true;
              const fallbackReason = "The AI draft contained no substantive grounded claims after deterministic validation.";
              const fallbackAnswer = groundedFallback({
                question,
                planIntent: plan.intent,
                authorities: finalAuthorities,
                effectiveCorpus,
                fallbackReason,
              });
              send("stage", {
                key: "validating",
                label: "No grounded claims remained; returning fallback",
              });
              send("answer_delta", { text: fallbackAnswer });
              send(markOperationalTerminal("done"), {
                ok: true,
                degraded: releaseDegraded(),
                question,
                corpus: effectiveCorpus,
                latencyMs: Date.now() - started,
                answerText: fallbackAnswer,
                authorities: listedAuthorities(authorityPayload),
                fallbackReason,
              });
              return;
            }

            send("stage", {
              key: "validating",
              label: "Checking claims against cited sources",
            });
            activeAiOperation = "post_validation";

            const prePruneCitations = citeCheck(finalAnswer);
            const initialPrune = pruneValidatedAnswerContent({
              answerText: finalAnswer,
              authorities: pruneAuthorities,
            });

            finalAnswer = removeEmptyAnswerSections(normalizeAnswerFormatting(initialPrune.prunedText));
            noteClaimRemovals(initialPrune.removalCodes);
            // B-match (L-14): drop only the sentences whose counts fail when the rest of the line still serves.
            // The scaffold span list is taken from this text, before that removal, and mapped onto the shortened line.
            servedScaffold.carry = snapshotScaffoldText(finalAnswer);
            const countSentencePrune = pruneUnverifiedCountSentences({ answerText: finalAnswer, authorities: finalAuthorities });
            if (countSentencePrune.removedSentences.length > 0) {
              finalAnswer = removeEmptyAnswerSections(normalizeAnswerFormatting(countSentencePrune.prunedText));
              noteClaimRemovals(countSentencePrune.removedSentences.map(() => "unverified_count"));
              outcomeState.pruned = true;
              noteCheckedWithholding();
            }
            // A cited prohibition is kept only when that provision's own clause
            // governs the same main verb. This runs on the Part 3 body when the
            // draft was three-part; Part 1 and Part 2 lines are already gone.
            // The same removal runs again after the post-generation guard, which can replace this text.
            const dropUnattributedProhibitions = (text: string, readMarkdownHeadings = false): string => {
              const noteRemoved = (codes: readonly string[]) => {
                if (codes.length === 0) return;
                noteClaimRemovals(codes);
                outcomeState.pruned = true;
                noteCheckedWithholding();
              };
              const plain = pruneUnattributedClaimSentences({
                answerText: text,
                authorities: finalAuthorities,
              });
              // Normalized even when nothing was removed. Callers that excise in that case
              // pass the original text, so a list marker is not rewritten.
              const plainFormatted = normalizeAnswerFormatting(plain.prunedText);
              const plainPruned = removeEmptyAnswerSections(plainFormatted);
              // Same decision the route made before marked headings were read. A marked
              // heading can add a removal or a withhold. It cannot turn this withhold into a served answer.
              // A Bottom line left with no body is withheld. The following section is not served in its place.
              const plainWithholds = plain.removedSentences.length > 0 && (
                readClaims(plainPruned).length === 0
                || bottomLineLacksCitedClaim(plainPruned)
                || plainBottomLineEmptied(plainFormatted)
              );
              const withoutEmptiedHeadings = (value: string): string => {
                const cleaned = dropEmptiedHeadings(value);
                return cleaned.bottomLineEmptied ? "" : cleaned.text;
              };
              if (plainWithholds) {
                noteRemoved(plain.removedSentences.map((item) => item.code));
                return "";
              }
              if (!readMarkdownHeadings) {
                if (plain.removedSentences.length === 0) return text;
                noteRemoved(plain.removedSentences.map((item) => item.code));
                return withoutEmptiedHeadings(plainPruned);
              }
              const prepared = canonicalizeMarkdownHeadings(text);
              if (prepared.replacements.length === 0) {
                if (plain.removedSentences.length === 0) return text;
                noteRemoved(plain.removedSentences.map((item) => item.code));
                return withoutEmptiedHeadings(plainPruned);
              }
              const marked = pruneUnattributedClaimSentences({
                answerText: prepared.text,
                authorities: finalAuthorities,
              });
              const alreadyRemoved = new Set(plain.removedSentences.map((item) => item.sentence));
              const extra = marked.removedSentences.filter((item) => !alreadyRemoved.has(item.sentence));
              if (extra.length === 0) {
                if (plain.removedSentences.length === 0) return text;
                noteRemoved(plain.removedSentences.map((item) => item.code));
                return withoutEmptiedHeadings(plainPruned);
              }
              noteRemoved([
                ...plain.removedSentences.map((item) => item.code),
                ...extra.map((item) => item.code),
              ]);
              const excised = exciseRemovedSentences(
                plain.removedSentences.length === 0 ? text : plainPruned,
                extra.map((item) => item.sentence),
              );
              const visible = removeEmptyAnswerSections(
                normalizeAnswerFormatting(canonicalizeMarkdownHeadings(excised).text),
              );
              if (readClaims(visible).length === 0 || bottomLineLacksCitedClaim(visible)) return "";
              return withoutEmptiedHeadings(excised);
            };
            finalAnswer = dropUnattributedProhibitions(finalAnswer);
            if (initialPrune.removedLines.length > 0) {
              pruneNote = clientCheckNote([`pruned_lines=${boundedCount(initialPrune.removedLines.length, COUNT_DIGITS)}`]);
              outcomeState.pruned = true;
              noteCheckedWithholding();
            }

            if (!finalAnswer.trim()) {
              outcomeState.fallbackCode = "prune_emptied_draft";
              outcomeState.abstained = true;
              const fallbackReason =
                "The AI draft could not be checked against its sources after pruning unsupported content.";

              const fallbackAnswer = groundedFallback({
                question,
                planIntent: plan.intent,
                authorities: finalAuthorities,
                effectiveCorpus,
                fallbackReason,
              });

              send("stage", {
                key: "validating",
                label: "Draft empty after pruning; returning grounded fallback",
              });

              send("answer_delta", { text: fallbackAnswer });

              send(markOperationalTerminal("done"), {
                ok: true,
                degraded: releaseDegraded(),
                question,
                corpus: effectiveCorpus,
                latencyMs: Date.now() - started,
                answerText: fallbackAnswer,
                authorities: listedAuthorities(authorityPayload),
                fallbackReason,
              });

              return;
            }

            let citationValidation = citeCheck(finalAnswer);
            const prunedEdition = prePruneCitations.ok === false
              && prePruneCitations.invalidCitations.some((item) => /\((?:1[8-9]\d{2}|20\d{2})\)/.test(item))
              && !prePruneCitations.invalidCitations.every((item) => isNumberRangeBracket(item));
            if (citationValidation.ok && prunedEdition) citationValidation = prePruneCitations;
            const flatRange = (value: string) => value.replace(/--|[‐‑‒–—−-]/g, "-").replace(/\s*-\s*/g, "-").replace(/\s+/g, " ").trim();
            const downgradeNumberRanges = (answerText: string, invalid: string[]): { text: string; placeholderSpans: PlaceholderSpan[] } | null => {
              if (invalid.length === 0 || !invalid.every((item) => isNumberRangeBracket(item))) return null;
              const wanted = new Set(invalid.map((item) => flatRange(item)));
              const bracket = `[${placeholderToken}]`;
              let next = "";
              let placeholderSpans: PlaceholderSpan[] = [];
              for (let index = 0; index < answerText.length; index += 1) {
                if (answerText[index] !== "[") {
                  next += answerText[index];
                  continue;
                }
                const close = answerText.indexOf("]", index);
                if (close < 0) {
                  next += answerText.slice(index);
                  break;
                }
                const inner = answerText.slice(index + 1, close);
                if (!wanted.has(flatRange(inner))) {
                  next += answerText.slice(index, close + 1);
                  index = close;
                  continue;
                }
                const before = next.slice(-1);
                const after = answerText[close + 1] ?? "";
                if (before && /[A-Za-z0-9\]]/.test(before)) next += " ";
                const at = next.length;
                next += bracket;
                placeholderSpans.push({ start: at, end: at + bracket.length });
                if (after && !/[\s.,;:!?\])]/.test(after)) next += " ";
                index = close;
              }
              const collapsed = next.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([.,;:!?\])])/g, "$1");
              placeholderSpans = realignPlaceholderSpans(next, collapsed, placeholderSpans);
              const normalized = normalizeAnswerFormatting(collapsed);
              placeholderSpans = realignPlaceholderSpans(collapsed, normalized, placeholderSpans);
              const cleaned = removeEmptyAnswerSections(normalized);
              placeholderSpans = realignPlaceholderSpans(normalized, cleaned, placeholderSpans);
              if (!cleaned.trim() || !citeCheck(cleaned).ok) return null;
              return { text: cleaned, placeholderSpans };
            };

            if (!citationValidation.ok) {
              const onlyRanges = citationValidation.invalidCitations.every((item) => isNumberRangeBracket(item));
              const kept = onlyRanges
                ? downgradeNumberRanges(finalAnswer, citationValidation.invalidCitations)
                : null;
              if (kept) {
                finalAnswer = kept.text;
                routePlaceholderSpans = kept.placeholderSpans;
                outcomeState.pruned = true;
                noteCheckedWithholding();
              } else if (!onlyRanges || checkMentions(finalAnswer).ok) {
              outcomeState.fallbackCode = "invalid_citations";
              outcomeState.abstained = true;
              // Count only: the unretrieved labels stay off the client payload.
              const fallbackReason = "The AI draft cited authorities that were not retrieved.";
              claimValidationNote = clientCheckNote([
                `invalid_citations=${boundedCount(citationValidation.invalidCitations.length, COUNT_DIGITS)}`,
              ]);

              const fallbackAnswer = groundedFallback({
                question,
                planIntent: plan.intent,
                authorities: finalAuthorities,
                effectiveCorpus,
                fallbackReason,
              });

              send("stage", {
                key: "validating",
                label: "Draft rejected; returning grounded fallback",
              });

              send("answer_delta", { text: fallbackAnswer });

              send(markOperationalTerminal("done"), {
                ok: true,
                degraded: releaseDegraded(),
                question,
                corpus: effectiveCorpus,
                latencyMs: Date.now() - started,
                answerText: fallbackAnswer,
                authorities: listedAuthorities(authorityPayload),
                fallbackReason,
                claimValidationNote,
                invalidCitations: [],
              });

              return;
              }
            }

            if (!checkMentions(finalAnswer).ok) {
              const rewrittenDraft = rewriteDraft(finalAnswer, routePlaceholderSpans);
              finalAnswer = rewrittenDraft.text;
              routePlaceholderSpans = rewrittenDraft.placeholderSpans;
              const removedCount = rewrittenDraft.removed;
              commitRewrites(removedCount);

              const secondPrune = pruneValidatedAnswerContent({
                answerText: finalAnswer,
                authorities: pruneAuthorities,
                placeholderSpans: routePlaceholderSpans,
                placeholderToken,
              });

              finalAnswer = removeEmptyAnswerSections(normalizeAnswerFormatting(secondPrune.prunedText));
              noteClaimRemovals(secondPrune.removalCodes);

              rewriteNote = clientCheckNote([
                `rewritten_mentions=${boundedCount(Math.min(removedCount, 99), COUNT_DIGITS)}`,
                secondPrune.removedLines.length > 0
                  ? `pruned_lines=${boundedCount(secondPrune.removedLines.length, COUNT_DIGITS)}`
                  : null,
              ]);
              if (removedCount > 0) outcomeState.rewritten = true;
              if (secondPrune.removedLines.length > 0) outcomeState.pruned = true;
              if (removedCount > 0 || secondPrune.removedLines.length > 0) noteCheckedWithholding();

              const recheckMentions = checkMentions(finalAnswer);

              const recheckCitations = citeCheck(finalAnswer);

              const keptRanges = recheckCitations.ok ? null : downgradeNumberRanges(finalAnswer, recheckCitations.invalidCitations);
              if (keptRanges && checkMentions(keptRanges.text).ok) {
                finalAnswer = keptRanges.text;
                routePlaceholderSpans = keptRanges.placeholderSpans;
                outcomeState.pruned = true;
                noteCheckedWithholding();
              } else if (!recheckMentions.ok || !recheckCitations.ok || !finalAnswer) {
                outcomeState.fallbackCode = "ungrounded_mentions";
                outcomeState.abstained = true;
                const fallbackReason = "The AI draft mentioned or cited authorities that could not be grounded.";
                claimValidationNote = clientCheckNote([
                  recheckMentions.ok ? null : `ungrounded_mentions=${boundedCount(recheckMentions.invalidAuthorityMentions.length, COUNT_DIGITS)}`,
                  recheckCitations.ok ? null : `invalid_citations=${boundedCount(recheckCitations.invalidCitations.length, COUNT_DIGITS)}`,
                ]);

                const fallbackAnswer = groundedFallback({
                  question,
                  planIntent: plan.intent,
                  authorities: finalAuthorities,
                  effectiveCorpus,
                  fallbackReason,
                });

                send("stage", {
                  key: "validating",
                  label: "Draft rejected; returning grounded fallback",
                });

                send("answer_delta", { text: fallbackAnswer });

                send(markOperationalTerminal("done"), {
                  ok: true,
                  degraded: releaseDegraded(),
                  question,
                  corpus: effectiveCorpus,
                  latencyMs: Date.now() - started,
                  answerText: fallbackAnswer,
                  authorities: listedAuthorities(authorityPayload),
                  fallbackReason,
                  claimValidationNote,
                });

                return;
              }
            }

            const renderedPlaceholders = renderPlaceholderBrackets(finalAnswer, placeholderToken, routePlaceholderSpans);
            finalAnswer = renderedPlaceholders.text;
            routePlaceholderSpans = renderedPlaceholders.spans;
            servedPlaceholders.anchor = finalAnswer;
            servedPlaceholders.spans = routePlaceholderSpans;
            let answerClaims = readClaims(finalAnswer);

            if (answerClaims.length === 0) {
              outcomeState.fallbackCode = threePartOn && prepareLayoutDraft(finalAnswer).layout === "unrecognised"
                ? "unrecognised_layout"
                : "no_grounded_claims";
              outcomeState.abstained = true;
              const fallbackReason =
                "The AI draft contained no substantive grounded claims after deterministic validation.";

              const fallbackAnswer = groundedFallback({
                question,
                planIntent: plan.intent,
                authorities: finalAuthorities,
                effectiveCorpus,
                fallbackReason,
              });

              send("stage", {
                key: "validating",
                label: "No grounded claims remained; returning fallback",
              });

              send("answer_delta", { text: fallbackAnswer });

              send(markOperationalTerminal("done"), {
                ok: true,
                degraded: releaseDegraded(),
                question,
                corpus: effectiveCorpus,
                latencyMs: Date.now() - started,
                answerText: fallbackAnswer,
                authorities: listedAuthorities(authorityPayload),
                fallbackReason,
              });

              return;
            }

            // One retry, and only for HTTP 500, 502, 503 or 504 from claim
            // validation, including the zero-billed tester lane. A successful
            // draft must never be regenerated.
            activeAiOperation = "claim_validation";
            const validationResult = await runClaimValidationWithRetry({
              phase: "claim_validation",
              answerValidation: true,
              requestStartedAt: started,
              deadlineAt: budgetDeadlineAt,
              now: deps.retryClock?.now,
              sleep: deps.retryClock?.sleep,
              signal: activeSignal,
              invoke: () => callJson<unknown>({
                task: "answer.validate",
                systemInstruction: ANSWER_CLAIM_VALIDATOR_SYSTEM_PROMPT,
                prompt: buildAnswerClaimValidationPrompt({
                  claims: answerClaims,
                  authorities: finalAuthorities,
                  question,
                  answerText: finalAnswer,
                }),
                temperature: 0,
                validate: (value) => { claimValidationSchema.parse(value); },
                retryOwned: true,
              }),
              onRetry: () => {
                send("stage", {
                  key: "validating",
                  label: "Retrying the claim check after a transient AI-service error",
                });
              },
            });
            claimValidationAttempts = validationResult.attempts;
            let claimValidation =
              claimValidationSchema.parse(validationResult.value);
            activeAiOperation = "post_validation";
            if (claimValidationAttempts > 1) {
              claimValidationNote = clientCheckNote([
                claimValidationNote,
                `claim_check_attempts=${boundedCount(claimValidationAttempts, COUNT_DIGITS)}`,
              ]);
            }
            // V40.1: one bounded repair of an incident answer that omitted the
            // question's decision or its required Bottom line. Never accept a
            // replacement until ALL its claims and responsiveness are validated
            // independently against the same selected authority pack.
            const v401NeedsRepair = v40IncidentGate && (
              !bottomLinePresent(finalAnswer) ||
              claimValidation.responsiveness?.answersUserQuestion !== true ||
              (claimValidation.responsiveness?.unaddressedParts.length ?? 0) > 0
            );
            let v401RepairDiagnostic = "not_needed";
            let repairPhase = "generation";
            if (v401NeedsRepair) {
              outcomeState.repairAttempted = true;
              v401RepairDiagnostic = "not_admitted";
              send("stage", {key:"validating", label:"Repairing the missing incident decision"});
              try {
                const proposedRepair = await callText({
                  task: "answer.repair",
                  systemInstruction: ANSWER_V401_INCIDENT_REPAIR_SYSTEM_PROMPT,
                  prompt: buildV401IncidentRepairPrompt({
                    question, currentAnswer: finalAnswer,
                    missingParts: [
                      ...(!bottomLinePresent(finalAnswer)
                        ? ["A substantive Bottom line directly answering the question"] : []),
                      ...(claimValidation.responsiveness?.unaddressedParts ?? []),
                      ...(claimValidation.responsiveness?.reason
                        ? [claimValidation.responsiveness.reason] : []),
                    ],
                    authorities: finalAuthorities,
                  }),
                  temperature: 0.1,
                });
                repairPhase = "deterministic_checks";
                let repairedAnswer = stripNonIdentifierBracketLabels(neutraliseForgedMarkers(normalizeAnswerFormatting(
                  normalizeAnswerCitationLabels({
                    answerText: outcomeState.adjudicationOutage ? canonicalOutageDraftHeadings(proposedRepair) : proposedRepair,
                    authorities: authorityPayload,
                  }),
                )).split(`[${placeholderToken}]`).join("[citation not verified]"));
                if (threePartOn) {
                  const liftedRepair = liftAnswerPart3(repairedAnswer);
                  if (liftedRepair !== null) {
                    repairedAnswer = liftedRepair;
                    if (liftedRepair.trim() && !answerSectionHasContent(liftedRepair, "Bottom line:")) {
                      part3Answer = true;
                      const probes = sentenceProbes(liftedRepair);
                      if (probes.length > 0) part3Probes = probes;
                    }
                  }
                  repairedAnswer = canonicalizeMarkedHeadings(repairedAnswer);
                }
                const repairedPrune = pruneValidatedAnswerContent({
                  answerText: repairedAnswer, authorities: pruneAuthorities,
                });
                repairedAnswer = removeEmptyAnswerSections(
                  normalizeAnswerFormatting(repairedPrune.prunedText),
                );
                const repairedRewrite = rewriteDraft(repairedAnswer);
                const repairedRendered = renderPlaceholderBrackets(repairedRewrite.text, placeholderToken, repairedRewrite.placeholderSpans);
                repairedAnswer = removeRecordedPlaceholderBrackets(repairedRendered.text, repairedRendered.spans);
                noteClaimRemovals(repairedPrune.removalCodes);
                const repairedClaims = readClaims(repairedAnswer);
                const repairedCitations = citeCheck(repairedAnswer);
                const repairedMentions = checkMentions(repairedAnswer);
                const qualificationVetoes = findOmittedSourceQualifications({
                  claims: repairedClaims, authorities: finalAuthorities,
                });
                const repairedQuoteVetoes = unverifiedQuotedClaimIds({
                  claims: repairedClaims, authorities: finalAuthorities,
                });
                // B-match: a repaired claim whose counts the cited text does not state is refused like a bad quote.
                const repairedCountVetoes = unverifiedCountClaimIds({
                  claims: repairedClaims, authorities: finalAuthorities,
                });
                const preliminaryRefusals = [
                  !repairedAnswer.trim() && "empty_repair",
                  !repairedClaims.length && "no_claims",
                  !repairedCitations.ok && "invalid_citations",
                  !repairedMentions.ok && "invalid_authority_mentions",
                  qualificationVetoes.length > 0 && "qualification_veto",
                  repairedQuoteVetoes.length > 0 && "unsupported_claim",
                  // B-match: a count veto refuses with the same existing reason, written once.
                  repairedCountVetoes.length > 0 && repairedQuoteVetoes.length === 0 && "unsupported_claim",
                  !(answerSectionHasContent(repairedAnswer, "Bottom line:") || (threePartOn && repairedClaims.length > 0)) && "missing_bottom_line",
                ].filter(Boolean);
                v401RepairDiagnostic = preliminaryRefusals.length ? `refused:${preliminaryRefusals.join(",")}` : "recheck_review_pending";
                const repairHasAnswer = answerSectionHasContent(repairedAnswer, "Bottom line:") || (threePartOn && repairedClaims.length > 0);
                if (repairedClaims.length > 0 && repairedCitations.ok &&
                    repairedMentions.ok && qualificationVetoes.length === 0 &&
                    repairedQuoteVetoes.length === 0 && repairedCountVetoes.length === 0 &&
                    repairHasAnswer) {
                  repairPhase = "recheck_validation";
                  const repairedReview = await runClaimValidationWithRetry({
                    phase: "claim_validation",
                    answerValidation: true,
                    requestStartedAt: started,
                    deadlineAt: budgetDeadlineAt,
                    now: deps.retryClock?.now,
                    sleep: deps.retryClock?.sleep,
                    signal: activeSignal,
                    invoke: () => callJson<unknown>({
                      task: "answer.validate",
                      systemInstruction: ANSWER_CLAIM_VALIDATOR_SYSTEM_PROMPT,
                      prompt: buildAnswerClaimValidationPrompt({
                        claims: repairedClaims, authorities: finalAuthorities,
                        question, answerText: repairedAnswer,
                      }),
                      temperature: 0,
                      validate: (value) => { claimValidationSchema.parse(value); },
                      retryOwned: true,
                    }),
                    onRetry: () => send("stage", {
                      key:"validating", label:"Retrying the incident-repair check",
                    }),
                  });
                  claimValidationAttempts += repairedReview.attempts;
                  repairPhase = "recheck_verdict_schema";
                  const reviewedRepair = claimValidationSchema.parse(repairedReview.value);
                  const repairAdmission = {
                    claimIds: repairedClaims.map((claim) => claim.id),
                    validatedClaims: reviewedRepair.claims,
                    responsive: reviewedRepair.responsiveness?.answersUserQuestion === true,
                    unaddressedParts: reviewedRepair.responsiveness?.unaddressedParts ?? ["missing verdict"],
                    hasBottomLine: answerSectionHasContent(repairedAnswer, "Bottom line:"),
                    citationValid: repairedCitations.ok,
                    mentionValid: repairedMentions.ok,
                    sourceQualificationVetoes: qualificationVetoes.length,
                  };
                  const refusals = v402RepairRefusals(repairAdmission);
                  v401RepairDiagnostic = refusals.length ? `refused:${refusals.join(",")}` : "recheck_gate_refused";
                  if (v401AcceptIndependentRepair(repairAdmission)) {
                    outcomeState.repairAccepted = true;
                    // The repair prompt lists the first four units, each cut to 4,000 characters.
                    if (claimSupportVerifier) producerViews.push(producerView(finalAuthorities, { limit: 4, slice: 4000 }));
                    outcomeState.settlement = null;
                    if (repairModel) answerModel = repairModel;
                    commitRewrites(repairedRewrite.removed);
                    if (repairedRewrite.removed > 0) {
                      rewriteNote = clientCheckNote([
                        rewriteNote,
                        `rewritten_mentions=${boundedCount(Math.min(repairedRewrite.removed, 99), COUNT_DIGITS)}`,
                      ]);
                    }
                    noteCheckedWithholding();
                    finalAnswer = repairedAnswer;
                    servedPlaceholders.anchor = finalAnswer;
                    servedPlaceholders.spans = [];
                    if (outcomeState.adjudicationOutage) outageOptionLeads = outageOptionLeadText(canonicalOutageDraftHeadings(proposedRepair));
                    answerClaims = repairedClaims;
                    claimValidation = reviewedRepair;
                    v401RepairDiagnostic = "accepted_after_recheck";
                    claimValidationNote = clientCheckNote([
                      claimValidationNote,
                      "repair=accepted",
                      `repair_attempts=${boundedCount(claimValidationAttempts, COUNT_DIGITS)}`,
                    ]);
                  }
                }
              } catch (repairError) {
                // A failed rewrite or provider call must NEVER bypass an
                // initial grounding, citation, or responsiveness rejection.
                const failure = failureDiagnostic(repairError, "post_validation", 1, Date.now() - started);
                v401RepairDiagnostic = `unavailable:${repairPhase}:${failure.kind}`;
              }
              incidentRepair = v401RepairDiagnostic;
              send("stage", {key:"validating", label:
                v401RepairDiagnostic === "accepted_after_recheck"
                  ? "Incident answer repaired and checked again against sources"
                  : "Incident repair not admitted; preserving safety verdict"});
            }
            const validationById = new Map(
              claimValidation.claims.map((claim) => [claim.id, claim]),
            );
            // R4 (6b): the validator says the draft answers the question and a Bottom
            // line remains, but it left one or more facets unaddressed. That alone no
            // longer withholds: the draft may be served as an honest partial, but only
            // when every drafted claim passes below. The facet strings are never served.
            const facetOnlyGap = v40IncidentGate &&
              claimValidation.responsiveness?.answersUserQuestion === true &&
              bottomLinePresent(finalAnswer) &&
              (claimValidation.responsiveness?.unaddressedParts.length ?? 0) > 0;
            const withholdNotResponsive = () => {
              outcomeState.fallbackCode = "not_responsive";
              outcomeState.abstained = true;
              const fallbackReason =
                "The cited draft did not demonstrably answer the question asked.";
              const fallbackAnswer = groundedFallback({
                question, planIntent: plan.intent, authorities: finalAuthorities,
                effectiveCorpus, fallbackReason,
              });
              send("stage", {
                key: "validating", label: "Answer failed incident-responsiveness gate",
              });
              send("answer_delta", {text: fallbackAnswer});
              send(markOperationalTerminal("done"), {
                ok: true, degraded: releaseDegraded(), question, corpus: effectiveCorpus,
                latencyMs: Date.now() - started, answerText: fallbackAnswer,
                authorities: listedAuthorities(authorityPayload), fallbackReason,
                claimValidationNote: clientCheckNote([
                  "responsiveness=withheld",
                  `incident_repair=${v401RepairDiagnostic}`,
                ]),
              });
            };
            if (v40IncidentGate && !facetOnlyGap && (
                claimValidation.responsiveness?.answersUserQuestion !== true ||
                !bottomLinePresent(finalAnswer) ||
                (claimValidation.responsiveness?.unaddressedParts.length ?? 0) > 0)) {
              withholdNotResponsive();
              return;
            }

            // v34: independently check source-stated exceptions in the same
            // operative subsection. A model validator cannot silently approve
            // a categorical restriction that removes an express exception.
            const qualificationRejections = findOmittedSourceQualifications({
              claims: answerClaims,
              authorities: finalAuthorities,
            });
            const qualificationById = new Map(
              qualificationRejections.map((rejection) => [rejection.claimId, rejection]),
            );
            // A quoted span the retrieved section does not contain is unsupported
            // even when the model checker approved the claim. Appeal cannot restore it.
            const quoteVetoIds = new Set(unverifiedQuotedClaimIds({
              claims: answerClaims,
              authorities: finalAuthorities,
            }));
            // v36: one bounded, independent source-quotation review ONLY when
            // model rejections would erase the entire Bottom line. A v35
            // deterministic qualification veto is never reconsidered.
            // B-match: a count the cited section text does not state. Deterministic, so never appealed.
            const countVetoIds = new Set(unverifiedCountClaimIds({
              claims: answerClaims,
              authorities: finalAuthorities,
            }));
            const qualificationVetoIds = new Set(qualificationRejections.map((item) => item.claimId));
            const nonAppealableIds = new Set<string>([...qualificationVetoIds, ...quoteVetoIds, ...countVetoIds]);
            const modelRejected = (id: string) => {
              const verdict = validationById.get(id);
              if (verdict?.supported !== true) return true;
              return typeof verdict.unsupportedSpan === "string" && verdict.unsupportedSpan.trim().length > 0;
            };
            const initialUnsupported = new Set(answerClaims
              .filter((claim) => modelRejected(claim.id) || nonAppealableIds.has(claim.id))
              .map((claim) => claim.id));
            // F3 (held): a qualification-only pack takes the same strict partial path.
            if (facetOnlyGap || qualificationOnlyPack) {
              // R4 (6b): any claim that fails the model or deterministic checks keeps
              // the base verdict. No prune, appeal or rebuild is tried for a facet gap.
              if (answerClaims.length === 0 || initialUnsupported.size > 0) {
                withholdNotResponsive();
                return;
              }
              // Served through the normal path below, so every later check, the
              // citation canonicaliser and the [citation not verified] marker still apply.
              if (!outcomeState.partial.includes("partial")) outcomeState.partial.push("partial");
              if (outcomeState.settlement !== "not_answered") outcomeState.settlement = "partial";
              outcomeState.unansweredFacet = true;
              if (outcomeState.uncertainty.length < 6 && !outcomeState.uncertainty.some((item) => item.facet === "unaddressed facet")) {
                outcomeState.uncertainty.push({ class: "retrieval_uncertainty", facet: "unaddressed facet" });
              }
              claimValidationNote = clientCheckNote([
                claimValidationNote,
                "responsiveness=partial",
                `incident_repair=${v401RepairDiagnostic}`,
              ]);
            }
            const initialPruned = pruneUnsupportedAnswerClaims({
              answerText: finalAnswer,
              claims: answerClaims,
              unsupportedClaimIds: [...initialUnsupported],
            });
            const acceptedAppeals = new Set<string>();
            let appealDiagnostic: string | null = null;
            if (bottomLinePresent(finalAnswer) &&
                !bottomLinePresent(initialPruned.prunedText)) {
              const disputed = rejectedBottomLineClaims({
                answerText: finalAnswer,
                claims: answerClaims,
                rejectedIds: initialUnsupported,
                qualificationVetoIds: nonAppealableIds,
              }).slice(0, 2);
              if (disputed.length > 0) {
                send("stage", { key: "validating", label: "Checking disputed source support again" });
                try {
                  const appealReview = await runClaimValidationWithRetry({
                    phase: "claim_validation",
                    answerValidation: true,
                    requestStartedAt: started,
                    deadlineAt: budgetDeadlineAt,
                    now: deps.retryClock?.now,
                    sleep: deps.retryClock?.sleep,
                    signal: activeSignal,
                    invoke: () => callJson<unknown>({
                      task: "answer.validate",
                      systemInstruction: ANSWER_CLAIM_APPEAL_SYSTEM_PROMPT,
                      prompt: buildAnswerClaimAppealPrompt({
                        claims: disputed.map((claim) => ({
                          id: claim.id,
                          text: claim.text,
                          citations: claim.citations,
                          originalReason: validationById.get(claim.id)?.reason ?? "Unspecified rejection",
                        })),
                        authorities: finalAuthorities,
                      }),
                      temperature: 0,
                      validate: (value) => { claimAppealSchema.parse(value); },
                      retryOwned: true,
                    }),
                    onRetry: () => send("stage", {
                      key: "validating",
                      label: "Retrying the claim check after a transient AI-service error",
                    }),
                  });
                  const reviewed = claimAppealSchema.parse(appealReview.value);
                  for (const claim of disputed) {
                    const verdict = reviewed.claims.find((item) => item.id === claim.id);
                    if (!verdict || nonAppealableIds.has(claim.id)) continue;
                    const attestation = corroborateClaimAppeal({
                      claim,
                      verdict,
                      authorities: finalAuthorities,
                    });
                    if (attestation.accepted) acceptedAppeals.add(claim.id);
                  }
                  outcomeState.appealAttempted = true;
                  outcomeState.appealAccepted = acceptedAppeals.size > 0;
                  appealDiagnostic = `appeal_attempted=${boundedCount(disputed.length, COUNT_DIGITS)};appeal_corroborated=${boundedCount(acceptedAppeals.size, COUNT_DIGITS)}`;
                } catch {
                  // Reviewer errors, malformed JSON, missing or fake quotations
                  // are not a reason to waive the original rejection.
                  appealDiagnostic = `appeal_unavailable=${boundedCount(1, COUNT_DIGITS)}`;
                }
              }
            }
            const unsupportedClaimIds = answerClaims
              .filter((claim) => nonAppealableIds.has(claim.id) ||
                (modelRejected(claim.id) && !acceptedAppeals.has(claim.id)))
              .map((claim) => claim.id);

            // v29: diagnostics only. Preserve the exact pre-prune bottom-line state.
            const ooV29BottomLineBeforeSemanticPrune = bottomLinePresent(finalAnswer);
            // Rejected claims that all sit in the Bottom line, read before the semantic prune.
            const bottomLineOnlyRejected = unsupportedClaimIds.length > 0 && rejectedBottomLineClaims({
              answerText: finalAnswer,
              claims: answerClaims,
              rejectedIds: new Set(unsupportedClaimIds),
              qualificationVetoIds: new Set<string>(),
            }).length === unsupportedClaimIds.length;
            if (unsupportedClaimIds.length > 0) {
              const semanticPrune = pruneUnsupportedAnswerClaims({
                answerText: finalAnswer,
                claims: answerClaims,
                unsupportedClaimIds,
              });

              finalAnswer = removeEmptyAnswerSections(
                normalizeAnswerFormatting(semanticPrune.prunedText),
              );

              const claimIds = semanticPrune.removedClaims
                .map((claim) => claim.id)
                .filter((id) => id.length >= 1 && id.length <= CLAIM_ID_MAX_LENGTH && /^[a-z0-9_.:-]+$/i.test(id));
              claimValidationNote = clientCheckNote([
                `pruned_unsupported_claims=${boundedCount(semanticPrune.removedClaims.length, COUNT_DIGITS)}`,
                claimIds.length > 0 ? `claim_ids=${claimIds.join(",")}` : null,
                appealDiagnostic,
              ]);
              outcomeState.pruned = true;
              noteCheckedWithholding();
              noteClaimRemovals(semanticPrune.removedClaims.map((claim) => {
                if (quoteVetoIds.has(claim.id)) return "unverified_quote";
                if (countVetoIds.has(claim.id)) return "unverified_count";
                if (!qualificationVetoIds.has(claim.id)) return "unsupported_by_passage";
                return qualificationById.get(claim.id)?.code === "unmapped_citation"
                  ? "unmapped_citation"
                  : "omitted_source_qualification";
              }));
            } else {
              finalAnswer = removeEmptyAnswerSections(finalAnswer);
              if (appealDiagnostic) claimValidationNote = clientCheckNote([appealDiagnostic]);
            }

            let remainingClaims = readClaims(finalAnswer);
            let finalCitationValidation = citeCheck(finalAnswer);
            let finalMentionValidation = checkMentions(finalAnswer);

            let hasBottomLine = bottomLinePresent(finalAnswer);
            // v38: one bounded fresh rewrite when a correctly rejected Bottom
            // line leaves other source-supported claims intact. This is NOT an
            // appeal of the old claim and never overrides the qualification veto.
            // The new line must independently pass citation, mention, semantic
            // entailment and deterministic exception checks or we fail closed.
            let reconstructionDiagnostic = "not_needed";
            if (!hasBottomLine && remainingClaims.length > 0 &&
                finalCitationValidation.ok && finalMentionValidation.ok) {
              send("stage", {key:"validating",label:"Reconstructing a grounded Bottom line"});
              reconstructionDiagnostic = "attempted_rejected";
              try {
                const rawRecovery = await callJson<unknown>({
                  task: "answer.repair",
                  systemInstruction: ANSWER_BOTTOM_LINE_RECOVERY_SYSTEM_PROMPT,
                  prompt: buildBottomLineRecoveryPrompt({
                    question,
                    survivingAnswer: finalAnswer,
                    authorities: finalAuthorities,
                    rejectedClaims: answerClaims
                      .filter((claim) => unsupportedClaimIds.includes(claim.id))
                      .slice(0, 2)
                      .map((claim) => ({
                        text: claim.text,
                        reason: qualificationById.get(claim.id)?.reason ??
                          validationById.get(claim.id)?.reason ?? "Unsupported claim",
                      })),
                  }),
                  temperature: 0,
                  validate: (value) => { bottomLineRecoverySchema.parse(value); },
                });
                const recovery = bottomLineRecoverySchema.parse(rawRecovery);
                const rawLine = recovery.bottomLine.trim();
                const singleLine = rawLine.length >= 20 && !rawLine.includes("\n") && /\[[^\]]+\]/.test(rawLine);
                const recoveredSource = stripNonIdentifierBracketLabels(neutraliseForgedMarkers(normalizeAnswerCitationLabels({
                  answerText: rawLine,
                  authorities: authorityPayload,
                })).split(`[${placeholderToken}]`).join("[citation not verified]"));
                const recoveredRewrite = singleLine ? rewriteDraft(recoveredSource) : { text: recoveredSource, removed: 0, placeholderSpans: [] as PlaceholderSpan[] };
                const recoveredRendered = renderPlaceholderBrackets(recoveredRewrite.text, placeholderToken, recoveredRewrite.placeholderSpans);
                const line = removeRecordedPlaceholderBrackets(recoveredRendered.text, recoveredRendered.spans).trim();
                if (singleLine && line.length >= 20 && !line.includes("\n") &&
                    /\[[^\]]+\]/.test(line)) {
                  const candidate = normalizeAnswerFormatting(`Bottom line:\n${line}\n\n${finalAnswer}`);
                  const candidateClaims = readClaims(`Bottom line:\n${line}`);
                  const citationOK = citeCheck(candidate).ok;
                  const mentionOK = checkMentions(candidate).ok;
                  const recoveryRejections = findOmittedSourceQualifications({
                    claims: candidateClaims,
                    authorities: finalAuthorities,
                  });
                  const qualificationOK = recoveryRejections.length === 0;
                  if (!qualificationOK && citationOK && mentionOK && recoveryRejections.every((item) => item.code === "unmapped_citation")) {
                    reconstructionDiagnostic = "rejected_unmapped";
                  }
                  const quoteOK = unverifiedQuotedClaimIds({
                    claims: candidateClaims,
                    authorities: finalAuthorities,
                  }).length === 0;
                  // B-match (M-BR6): a rebuilt Bottom line passes the same count veto.
                  const countOK = unverifiedCountClaimIds({
                    claims: candidateClaims,
                    authorities: finalAuthorities,
                  }).length === 0;
                  if (candidateClaims.length === 1 && citationOK && mentionOK && qualificationOK && quoteOK && countOK) {
                    const lineReview = await runClaimValidationWithRetry({
                      phase: "claim_validation",
                      answerValidation: true,
                      requestStartedAt: started,
                      deadlineAt: budgetDeadlineAt,
                      now: deps.retryClock?.now,
                      sleep: deps.retryClock?.sleep,
                      signal: activeSignal,
                      invoke: () => callJson<unknown>({
                        task: "answer.validate",
                        systemInstruction: ANSWER_CLAIM_VALIDATOR_SYSTEM_PROMPT,
                        prompt: buildAnswerClaimValidationPrompt({
                          claims: candidateClaims,
                          authorities: finalAuthorities,
                        }),
                        temperature: 0,
                        validate: (value) => { claimValidationSchema.parse(value); },
                        retryOwned: true,
                      }),
                      onRetry: () => send("stage", {
                        key: "validating",
                        label: "Retrying the claim check after a transient AI-service error",
                      }),
                    });
                    const decisions = claimValidationSchema.parse(lineReview.value);
                    // Require one complete and unambiguous fresh judgement.
                    // Duplicate/extra claim IDs do not constitute validation.
                    if (decisions.claims.length === 1 &&
                        decisions.claims[0].id === candidateClaims[0].id &&
                        decisions.claims[0].supported === true) {
                      finalAnswer = removeEmptyAnswerSections(candidate);
                      remainingClaims = readClaims(finalAnswer);
                      finalCitationValidation = citeCheck(finalAnswer);
                      finalMentionValidation = checkMentions(finalAnswer);
                      hasBottomLine = bottomLinePresent(finalAnswer);
                      reconstructionDiagnostic = "accepted_after_recheck";
                      outcomeState.repairAccepted = true;
                      outcomeState.settlement = null;
                      noteCheckedWithholding();
                      // The rebuild prompt lists the first four units in full.
                      if (claimSupportVerifier) producerViews.push(producerView(finalAuthorities, { limit: 4 }));
                      if (repairModel) answerModel = repairModel;
                      commitRewrites(recoveredRewrite.removed);
                      if (recoveredRewrite.removed > 0) {
                        rewriteNote = clientCheckNote([
                          rewriteNote,
                          `rewritten_mentions=${boundedCount(Math.min(recoveredRewrite.removed, 99), COUNT_DIGITS)}`,
                        ]);
                      }
                    }
                  }
                }
              } catch {
                reconstructionDiagnostic = "unavailable_original_rejection_preserved";
              }
              claimValidationNote = clientCheckNote([
                claimValidationNote,
                `bottom_line_recovery=${reconstructionDiagnostic}`,
              ]);
            }

            const retainedProse = retainVerifiedProse(
              finalAnswer,
              remainingClaims.map((claim) => claim.text),
              finalAuthorities,
            );
            if (retainedProse.glossReplacements > 0) {
              noteClaimRemovals(Array.from({ length: retainedProse.glossReplacements }, () => "gloss_replaced"));
            }
            if (retainedProse.removed.length > 0) {
              finalAnswer = removeEmptyAnswerSections(retainedProse.text);
              remainingClaims = readClaims(finalAnswer);
              finalCitationValidation = citeCheck(finalAnswer);
              finalMentionValidation = checkMentions(finalAnswer);
              hasBottomLine = bottomLinePresent(finalAnswer);
              outcomeState.pruned = true;
              noteCheckedWithholding();
              noteClaimRemovals(retainedProse.removed.map(() => "unsupported_by_passage"));
            }

            // Only the Bottom line was rejected and its rebuild hit a provider failure:
            // serve the lines that passed the claim check. Never for incidents. The semantic
            // prune above already marked the answer partial (pruned, claim withheld).
            const serveCheckedLines = !v40IncidentGate &&
              bottomLineOnlyRejected &&
              reconstructionDiagnostic === "unavailable_original_rejection_preserved" &&
              !hasBottomLine &&
              remainingClaims.length > 0 &&
              finalCitationValidation.ok &&
              finalMentionValidation.ok &&
              // B-match (M-BR5): checked lines are served only when every count in them is verified.
              unverifiedCountClaimIds({ claims: remainingClaims, authorities: finalAuthorities }).length === 0;
            if (
              !serveCheckedLines && (
                remainingClaims.length === 0 ||
                !hasBottomLine ||
                !finalCitationValidation.ok ||
                !finalMentionValidation.ok
              )
            ) {
              const rejectedIds = unsupportedClaimIds
                .filter((id) => new RegExp(`^[a-z0-9_.:-]{1,${CLAIM_ID_MAX_LENGTH}}$`, "i").test(id))
                .slice(0, 8);
              const ooV29FailureTrace = clientCheckNote([
                "v29_semantic_fallback",
                `bottom_line_before=${ooV29BottomLineBeforeSemanticPrune}`,
                `bottom_line_after=${hasBottomLine}`,
                `draft_claims=${boundedCount(answerClaims.length, COUNT_DIGITS)}`,
                `rejected_claims=${boundedCount(unsupportedClaimIds.length, COUNT_DIGITS)}`,
                `remaining_claims=${boundedCount(remainingClaims.length, COUNT_DIGITS)}`,
                `citations_valid=${finalCitationValidation.ok}`,
                `mentions_valid=${finalMentionValidation.ok}`,
                rejectedIds.length > 0 ? `claim_ids=${rejectedIds.join(",")}` : "claim_ids=none",
                appealDiagnostic ?? "appeal=not_attempted",
                reconstructionDiagnostic === "rejected_unmapped" ? "bottom_line_recovery=rejected_unmapped" : null,
              ]);
              outcomeState.fallbackCode = !hasBottomLine ? "bottom_line_lost" : "validation_rejected";
              outcomeState.abstained = true;
              const rejectionEdit = mentionRewriteEdit(mentionRewrites);
              if (rejectionEdit) answerEdits = [rejectionEdit];
              const fallbackReason = !hasBottomLine
                ? "The AI draft lost its grounded Bottom line during semantic entailment validation."
                : "The AI draft could not retain a valid set of grounded claims after semantic entailment validation.";

              const fallbackAnswer = groundedFallback({
                question,
                planIntent: plan.intent,
                authorities: finalAuthorities,
                effectiveCorpus,
                fallbackReason,
              });

              send("stage", {
                key: "validating",
                label: "Claim check rejected the draft; returning fallback",
              });

              send("answer_delta", { text: fallbackAnswer });

              send(markOperationalTerminal("done"), {
                ok: true,
                degraded: releaseDegraded(),
                question,
                corpus: effectiveCorpus,
                latencyMs: Date.now() - started,
                answerText: fallbackAnswer,
                authorities: listedAuthorities(authorityPayload),
                fallbackReason,
                // v29: existing debug-snapshot field, only for this failure path.
                claimValidationNote: ooV29FailureTrace,
              });

              return;
            }

            const validatedAnswer = finalAnswer;
            const claimSentence = (value: string) => value
              .replaceAll(` ${ACT_QUALIFICATION}`, "")
              .replaceAll(` ${FORUM_QUALIFICATION}`, "")
              .replace(/\s+/g, " ")
              .trim();
            const claimKey = (value: string) => readClaims(value).map((claim) => claimSentence(claim.text)).join("\n");
            const validatedClaimKey = claimKey(validatedAnswer);

            if (evidenceGaps.length > 0) {
              finalAnswer = appendEvidenceGapSection(
                finalAnswer,
                evidenceGaps.map((gap) => gap.description),
              );
            }
            if (outcomeState.adjudicationOutage) finalAnswer = placeOutageNotice(finalAnswer);

            if (claimValidationAttempts > 1 &&
                !(claimValidationNote ?? "").includes("claim_check_attempts=")) {
              claimValidationNote = clientCheckNote([
                claimValidationNote,
                `claim_check_attempts=${boundedCount(claimValidationAttempts, COUNT_DIGITS)}`,
              ]);
            }
            const trailingSettlement = parseSettlement(finalAnswer);
            finalAnswer = trailingSettlement.text;
            const settlementRank = { supported: 1, partial: 2, not_answered: 3 } as const;
            if ((settlementRank[trailingSettlement.settlement ?? "supported"] ?? 0) > (settlementRank[outcomeState.settlement ?? "supported"] ?? 0)
                && trailingSettlement.settlement) {
              outcomeState.settlement = trailingSettlement.settlement;
            }
            for (const item of trailingSettlement.uncertainty) {
              if (!outcomeState.uncertainty.some((row) => row.class === item.class && row.facet === item.facet)) {
                outcomeState.uncertainty.push(item);
              }
            }
            // R5 (Option A): an absence claim keeps its words but not an off-topic citation.
            // After validation and the prose prune, before the citation list is rebuilt.
            const absenceWithheld = withholdAbsenceClaimCitations(finalAnswer);
            finalAnswer = absenceWithheld.text;
            finalAnswer = labelBareRulings(finalAnswer, finalAuthorities);
            finalAnswer = canonicalCitationBrackets(finalAnswer, grammarAuthorities);
            const cited = dropUnreferencedCitationEntries(finalAnswer);
            finalAnswer = cited.text;
            finalAnswer = applyStructuredHedge(finalAnswer, assessCitations(finalAnswer, grammarAuthorities), {
              actLabels: [...actLabels],
              forumLabels: [...forumLabels],
            });
            // Fail-closed rule: fail closed on the text about to be sent. A claim whose counts fail is removed and the
            // hedge is placed again; if the Bottom line goes or a failing claim remains, the existing fallback runs.
            const countGate = finalCountGate({
              answerText: finalAnswer,
              authorities: finalAuthorities,
              ...(threePartOn ? { claimOptions: { part3: part3Answer } } : {}),
            });
            if (countGate.removedClaimIds.length > 0) {
              finalAnswer = removeEmptyAnswerSections(normalizeAnswerFormatting(countGate.text));
              noteClaimRemovals(countGate.removedClaimIds.map(() => "unverified_count"));
              outcomeState.pruned = true;
              noteCheckedWithholding();
              if (finalAnswer.trim()) {
                finalAnswer = applyStructuredHedge(finalAnswer, assessCitations(finalAnswer, grammarAuthorities), {
                  actLabels: [...actLabels],
                  forumLabels: [...forumLabels],
                });
              }
            }
            const gateBottomLine = bottomLinePresent(finalAnswer);
            if (countGate.failing || !finalAnswer.trim() || (countGate.removedClaimIds.length > 0 && !gateBottomLine)) {
              outcomeState.fallbackCode = !gateBottomLine ? "bottom_line_lost" : "validation_rejected";
              outcomeState.abstained = true;
              const fallbackReason = !gateBottomLine
                ? "The AI draft lost its grounded Bottom line during semantic entailment validation."
                : "The AI draft could not retain a valid set of grounded claims after semantic entailment validation.";
              const fallbackAnswer = groundedFallback({
                question,
                planIntent: plan.intent,
                authorities: finalAuthorities,
                effectiveCorpus,
                fallbackReason,
              });
              send("stage", {
                key: "validating",
                label: "Claim check rejected the draft; returning fallback",
              });
              send("answer_delta", { text: fallbackAnswer });
              send(markOperationalTerminal("done"), {
                ok: true,
                degraded: releaseDegraded(),
                question,
                corpus: effectiveCorpus,
                latencyMs: Date.now() - started,
                answerText: fallbackAnswer,
                authorities: listedAuthorities(authorityPayload),
                fallbackReason,
                claimValidationNote: clientCheckNote([
                  "v29_semantic_fallback",
                  `bottom_line_after=${gateBottomLine}`,
                  `rejected_claims=${boundedCount(countGate.removedClaimIds.length, COUNT_DIGITS)}`,
                ]),
              });
              return;
            }
            const mentionEdit = mentionRewriteEdit(mentionRewrites);
            const absenceEdit = absenceCitationEdit(absenceWithheld.withheld);
            answerEdits = [...cited.dropped, ...(mentionEdit ? [mentionEdit] : []), ...(absenceEdit ? [absenceEdit] : [])];
            const capped = applyPlaceholderOnlyCap(outcomeState, finalAnswer);
            outcomeState.partial = capped.partial;
            outcomeState.settlement = capped.settlement;
            if (answerEdits.length > 0) noteCheckedWithholding();
            if (evidenceGaps.length > 0) outcomeState.partial.push("evidence_gap");
            if (claimValidationAttempts > 1) {
              outcomeState.providerRetries = Math.max(outcomeState.providerRetries, claimValidationAttempts - 1);
            }
            // After the hedge and the placeholder cap, so caveats and the settlement read the undemoted draft.
            if (outcomeState.adjudicationOutage) {
              finalAnswer = demoteOutageDraft(finalAnswer, {
                authorities: grammarAuthorities,
                actLabels: [...actLabels],
                forumLabels: [...forumLabels],
                optionLeads: outageOptionLeads,
              });
            }
            // Claim-support check on the exact text about to be served, after every text change. Withhold-only.
            // Internal draft labels are already off this text, so the check and the later backstop see what is served.
            finalAnswer = servedAnswerText(finalAnswer);
            if (claimSupportVerifier) {
              const verdict = claimSupportVerifier({
                question,
                answerText: finalAnswer,
                authorities: verifierUnits(finalAuthorities),
                askedAct: { action: plan.situation?.action ?? null, verb: plan.situation?.verb ?? null, object: plan.situation?.object ?? null },
                corpus: { editionOk: editionFacts.ok === true },
                producerViews,
                routeAuthoredLines: claimSupportRouteLines({
                  actLabels: [...actLabels],
                  forumLabels: [...forumLabels],
                  evidenceGaps: evidenceGaps.map((gap) => gap.description),
                  authorities: finalAuthorities,
                }),
                unconfirmedLabels: [...actLabels, ...forumLabels, ...outageLabels, ...qualificationLabels],
              });
              if (!verdict.ok) {
                noteClaimRemovals(verdict.codes);
                outcomeState.fallbackCode = "validation_rejected";
                outcomeState.abstained = true;
                const fallbackReason = "The AI draft could not retain a valid set of grounded claims after semantic entailment validation.";
                const fallbackAnswer = groundedFallback({
                  question,
                  planIntent: plan.intent,
                  authorities: finalAuthorities,
                  effectiveCorpus,
                  fallbackReason,
                });
                send("stage", {
                  key: "validating",
                  label: "Claim check rejected the draft; returning fallback",
                });
                send("answer_delta", { text: fallbackAnswer });
                send(markOperationalTerminal("done"), {
                  ok: true,
                  degraded: releaseDegraded(),
                  question,
                  corpus: effectiveCorpus,
                  latencyMs: Date.now() - started,
                  answerText: fallbackAnswer,
                  authorities: listedAuthorities(authorityPayload),
                  fallbackReason,
                  claimValidationNote: clientCheckNote([
                    "v29_semantic_fallback",
                    `bottom_line_after=${bottomLinePresent(finalAnswer)}`,
                    `rejected_claims=${boundedCount(verdict.failedClaims, COUNT_DIGITS)}`,
                  ]),
                });
                return;
              }
              verifiedServeText = finalAnswer;
            }
            // Same withhold checks as the done-event backstop, recording only the first
            // code. Used when a residual draft is replaced by the abstain sentence, so
            // the sentence stays visible and the code is still reported.
            const notePriorWithhold = (answerText: string) => {
              let withheld = false;
              const stillServed = () => !withheld && answerServed();
              const hit = (codes: readonly string[]) => {
                withheld = true;
                noteClaimRemovals(codes);
              };
              if (stillServed() && decisionRuleGround && (!bottomLineIsNo(answerText, question, scopeCheckPack)
                || decisionGroundUnshown(answerText, scopeCheckPack)
                || decisionHolderUnnamed(question, answerText, scopeCheckPack))) {
                hit([DECISION_RULE_NO_GROUND_CODE]);
              }
              if (stillServed() && (bottomLineGrantsProhibitedAct(answerText, scopeCheckPack, (text) => granteeClauses(text)
                .map((clause) => ({ verb: `${clause.verb} ${clause.verbStem}`, negative: clause.negative, modal: clause.modal })))
                || answerGrantsProhibitedAct(answerText, scopeCheckPack))) {
                hit([PROHIBITED_ACT_CODE]);
              }
              if (stillServed() && skippedRuleNoConferring && !bottomLineIsNo(answerText, question, scopeCheckPack)) {
                hit([RECOVERY_CITE_TARGET_CODE]);
              }
              if (stillServed() && qualificationOnlyGround && scopeOrExclusionResolved(answerText, scopeCheckPack)) {
                hit([QUALIFICATION_ONLY_CODE]);
              }
              const occasionScope = stillServed() ? checkOccasionScope(answerText, scopeCheckPack) : null;
              if (occasionScope?.ungrounded) {
                hit(occasionScope.otherOccasion ? [...OCCASION_OTHER_CODES] : [OCCASION_SCOPE_CODE]);
              }
              if (stillServed() && exclusionUnstated(answerText, scopeCheckPack)) hit([OCCASION_SCOPE_CODE]);
              if (stillServed() && limiterDropped(answerText, scopeCheckPack)) hit([QUAL_DROPPED_CODE]);
              if (stillServed() && conditionalItemDropped(answerText, scopeCheckPack)) hit([CONDITION_DROPPED_CODE]);
              if (stillServed() && labelVariantPacks.some((pack) => (decisionRuleGround && (!bottomLineIsNo(answerText, question, pack)
                  || decisionGroundUnshown(answerText, pack) || decisionHolderUnnamed(question, answerText, pack)))
                || bottomLineGrantsProhibitedAct(answerText, pack, (text) => granteeClauses(text)
                  .map((clause) => ({ verb: `${clause.verb} ${clause.verbStem}`, negative: clause.negative, modal: clause.modal })))
                || answerGrantsProhibitedAct(answerText, pack)
                || (skippedRuleNoConferring && !bottomLineIsNo(answerText, question, pack))
                || (qualificationOnlyGround && scopeOrExclusionResolved(answerText, pack))
                || checkOccasionScope(answerText, pack).ungrounded
                || exclusionUnstated(answerText, pack)
                || limiterDropped(answerText, pack))) {
                hit([LABEL_AMBIGUOUS_CODE]);
              }
            };
            // Post-generation check on the text about to be sent, then up to two
            // regenerations on the same prompt. A residual is not served unchanged:
            // each regeneration is checked the same way, and the frozen abstain
            // sentence follows the second residual. An edited result is served. The
            // claim-support verifier does not get a second veto of that edit.
            const routeLines = claimSupportRouteLines({
              actLabels: [...actLabels],
              forumLabels: [...forumLabels],
              evidenceGaps: evidenceGaps.map((gap) => gap.description),
              authorities: finalAuthorities,
            });
            const substantiveAnswer = (text: string) => text
              .split("\n")
              .filter((line) => !routeLines.has(line.trim()))
              .join("\n");
            // Settlement is route metadata, already removed from the text about to be
            // served. A regeneration comes back as model text, so the same removal
            // runs before it is checked. Leaving it on made the last claim a body
            // sentence and a residual answer look clean.
            const textForGuard = (text: string) => {
              const noticed = splitLeadNotices(parseSettlement(text).text);
              return substantiveAnswer(noticed.body);
            };
            const beforeGuard = finalAnswer;
            const lead = splitLeadNotices(beforeGuard);
            let guardAnswer = textForGuard(beforeGuard);
            const originalSubstantive = guardAnswer;
            let regensUsed = 0;
            let guarded: P807Result;
            try {
              guarded = await applyAnswerCheck({
                answer: guardAnswer,
                body: p807Exchange.body,
                rowVerdicts: p807Exchange.verdicts,
              });
              while (p807NeedsRegen(guarded.status, regensUsed)) {
                regensUsed += 1;
                guardAnswer = textForGuard(await callText({
                  task: "answer.generate",
                  systemInstruction: p807Exchange.systemInstruction,
                  prompt: p807Exchange.prompt,
                  temperature: 0.2,
                }));
                guarded = await applyAnswerCheck({
                  answer: guardAnswer,
                  body: p807Exchange.body,
                  rowVerdicts: p807Exchange.verdicts,
                });
              }
            } catch (error) {
              if (!p807Unavailable(error)) throw error;
              outcomeState.abstained = true;
              outcomeState.fallbackCode = "answer_check_unavailable";
              send("stage", { key: "validating", label: "Answer check could not run" });
              send(markOperationalTerminal("error"), answerCheckUnavailableReport());
              return;
            }
            if (guarded.status === "residual") {
              // The abstain sentence replaces the draft. Record the withhold the
              // draft would have had, without hiding the abstain sentence.
              notePriorWithhold(beforeGuard);
              outcomeState.settlement = "not_answered";
            }
            let guardedText = textAfterP807(guarded);
            const unchanged = regensUsed === 0 && guarded.status === "clean" && guarded.text.trim() === originalSubstantive.trim();
            if (!unchanged) {
              // The check is given the outage draft without the fixed options line. A replacement
              // would otherwise come back without it. Put that line back once, immediately before
              // the section heading that followed it, or at the end when it was last.
              if (threePartOn && outcomeState.adjudicationOutage && guarded.status !== "residual") {
                guardedText = restoredOutageOptionsLine(lead.body, guardedText);
              }
              const keptNotices = regensUsed === 0 ? lead.notices : [];
              finalAnswer = keptNotices.length > 0 ? `${keptNotices.join("\n\n")}\n\n${guardedText}` : guardedText;
            }
            // The guard can replace the draft. Read bold and hash headings so a prohibition
            // under them can be removed. That can only remove sentences or withhold. A result
            // the plain headings would withhold stays withheld. A kept heading keeps its marks.
            finalAnswer = dropUnattributedProhibitions(finalAnswer, true);
            if (!finalAnswer.trim()) {
              outcomeState.fallbackCode = "prune_emptied_draft";
              outcomeState.abstained = true;
              const fallbackReason =
                "The AI draft could not be checked against its sources after pruning unsupported content.";
              const fallbackAnswer = groundedFallback({
                question,
                planIntent: plan.intent,
                authorities: finalAuthorities,
                effectiveCorpus,
                fallbackReason,
              });
              send("stage", {
                key: "validating",
                label: "Draft empty after pruning; returning grounded fallback",
              });
              send("answer_delta", { text: fallbackAnswer });
              send(markOperationalTerminal("done"), {
                ok: true,
                degraded: releaseDegraded(),
                question,
                corpus: effectiveCorpus,
                latencyMs: Date.now() - started,
                answerText: fallbackAnswer,
                authorities: listedAuthorities(authorityPayload),
                fallbackReason,
              });
              return;
            }
            // The claim-support check already ran on the pre-guard text. It does not
            // get a second rejection of the guard's edit, so this is the text it may serve.
            finalAnswer = shapeProhibitionLeaveLead(finalAnswer, question, scopeCheckPack);
            if (threePartOn && finalAnswer !== validatedAnswer) {
              const lead = splitLeadNotices(finalAnswer);
              let body = lead.body;
              const liftedBody = liftAnswerPart3(body);
              if (liftedBody !== null) body = liftedBody;
              body = canonicalizeMarkedHeadings(body);
              const bodyPart3 = part3Answer || liftedBody !== null || isDemotedOutage(finalAnswer) || prepareLayoutDraft(body).part3;
              const readBody = (value: string) => extractAnswerClaims(value, bodyPart3 ? { part3: true } : undefined);
              const lostBottomLine = "The AI draft lost its grounded Bottom line during semantic entailment validation.";
              const lostClaims = "The AI draft could not retain a valid set of grounded claims after semantic entailment validation.";
              let withheld: { code: string; reason: string } | null = null;
              let next = body;
              let settled = false;
              for (let pass = 0; pass < 3 && !withheld; pass += 1) {
                const prepared = prepareLayoutDraft(next);
                if (prepared.layout !== "unrecognised" && prepared.layout !== "outage" && prepared.text.trim() !== next.trim()) next = prepared.text;
                const pruned = pruneValidatedAnswerContent({ answerText: next, authorities: pruneAuthorities });
                const routeOutageLine = (line: string) => {
                  const trimmed = line.trim();
                  return trimmed === OUTAGE_OPTIONS_LINE || trimmed === OUTAGE_NOTICE_SECTION || trimmed === OUTAGE_DRAFT_MARKER;
                };
                const removedProse = pruned.removedLines.filter((line) => !routeOutageLine(line));
                if (removedProse.length > 0) {
                  const withoutOwned = next.split("\n").filter((line) => !routeOutageLine(line)).join("\n");
                  const prosePrune = pruneValidatedAnswerContent({ answerText: withoutOwned, authorities: pruneAuthorities });
                  const prunedBody = removeEmptyAnswerSections(normalizeAnswerFormatting(prosePrune.prunedText));
                  const restored: string[] = [];
                  const prunedLines = prunedBody.split("\n");
                  const sourceLines = next.split("\n");
                  let cursor = 0;
                  sourceLines.forEach((line) => {
                    if (routeOutageLine(line)) {
                      restored.push(line);
                      return;
                    }
                    // Blank lines between sections stay, including those around the options line.
                    if (!line.trim()) {
                      restored.push(line);
                      return;
                    }
                    while (cursor < prunedLines.length && !prunedLines[cursor].trim()) cursor += 1;
                    const prunedTrim = prunedLines[cursor]?.trim() ?? "";
                    if (prunedTrim === line.trim() || (line.trim() !== "" && prunedTrim.startsWith(line.trim()))) {
                      restored.push(prunedLines[cursor]);
                      cursor += 1;
                    }
                  });
                  while (cursor < prunedLines.length) {
                    restored.push(prunedLines[cursor]);
                    cursor += 1;
                  }
                  const prunedText = withSectionSpacing(restored).join("\n").trim();
                  if (prunedText !== next.trim()) {
                    next = prunedText;
                    noteClaimRemovals(prosePrune.removalCodes);
                    outcomeState.pruned = true;
                    noteCheckedWithholding();
                    continue;
                  }
                }
                const claims = readBody(next);
                const key = claims.map((claim) => claimSentence(claim.text)).join("\n");
                if (claims.length === 0) {
                  withheld = {
                    code: validatedClaimKey ? "bottom_line_lost" : "no_grounded_claims",
                    reason: validatedClaimKey ? lostBottomLine : "The AI draft contained no substantive grounded claims after deterministic validation.",
                  };
                  break;
                }
                const quoteIds = unverifiedQuotedClaimIds({ claims, authorities: finalAuthorities });
                if (quoteIds.length > 0) {
                  next = pruneUnsupportedAnswerClaims({ answerText: next, claims, unsupportedClaimIds: quoteIds }).prunedText;
                  noteClaimRemovals(quoteIds.map(() => "unverified_quote"));
                  outcomeState.pruned = true;
                  noteCheckedWithholding();
                  continue;
                }
                const citationsOk = citeCheck(next).ok;
                const mentionsOk = checkMentions(next).ok;
                if (!citationsOk || !mentionsOk) {
                  const rewritten = rewriteDraft(next);
                  if (rewritten.text !== next) {
                    next = rewritten.text;
                    if (rewritten.removed > 0) noteCheckedWithholding();
                    continue;
                  }
                  withheld = {
                    code: citationsOk ? "ungrounded_mentions" : "invalid_citations",
                    reason: citationsOk
                      ? "The AI draft mentioned or cited authorities that could not be grounded."
                      : "The AI draft cited authorities that were not retrieved.",
                  };
                  break;
                }
                if (key !== validatedClaimKey) {
                  try {
                    const reviewed = await runClaimValidationWithRetry({
                      phase: "claim_validation",
                      answerValidation: true,
                      requestStartedAt: started,
                      deadlineAt: budgetDeadlineAt,
                      now: deps.retryClock?.now,
                      sleep: deps.retryClock?.sleep,
                      signal: activeSignal,
                      invoke: () => callJson<unknown>({
                        task: "answer.validate",
                        systemInstruction: ANSWER_CLAIM_VALIDATOR_SYSTEM_PROMPT,
                        prompt: buildAnswerClaimValidationPrompt({
                          claims,
                          authorities: finalAuthorities,
                          question,
                          answerText: next,
                        }),
                        temperature: 0,
                        validate: (value) => { claimValidationSchema.parse(value); },
                        retryOwned: true,
                      }),
                      onRetry: () => send("stage", {
                        key: "validating",
                        label: "Retrying the claim check after a transient AI-service error",
                      }),
                    });
                    const decisions = claimValidationSchema.parse(reviewed.value);
                    const unsupported = claims.filter((claim) => {
                      const verdict = decisions.claims.find((item) => item.id === claim.id);
                      return !verdict || verdict.supported !== true
                        || (typeof verdict.unsupportedSpan === "string" && verdict.unsupportedSpan.trim().length > 0);
                    }).map((claim) => claim.id);
                    if (unsupported.length > 0) {
                      next = pruneUnsupportedAnswerClaims({ answerText: next, claims, unsupportedClaimIds: unsupported }).prunedText;
                      noteClaimRemovals(unsupported.map(() => "unsupported_by_passage"));
                      outcomeState.pruned = true;
                      noteCheckedWithholding();
                      continue;
                    }
                  } catch (error) {
                    const failure = failureDiagnostic(error, "post_validation", 1, Date.now() - started);
                    withheld = { code: "validation_unavailable", reason: publicFailureReason(failure) };
                    break;
                  }
                }
                const recounted = finalCountGate({
                  answerText: next,
                  authorities: finalAuthorities,
                  claimOptions: { part3: bodyPart3 },
                });
                if (recounted.removedClaimIds.length > 0) {
                  next = recounted.text;
                  noteClaimRemovals(recounted.removedClaimIds.map(() => "unverified_count"));
                  outcomeState.pruned = true;
                  noteCheckedWithholding();
                  continue;
                }
                const bottomGone = !bottomLinePresent(next) && !isDemotedOutage(finalAnswer);
                if (recounted.failing || !next.trim()) {
                  withheld = { code: bottomGone ? "bottom_line_lost" : "validation_rejected", reason: bottomGone ? lostBottomLine : lostClaims };
                  break;
                }
                if (next.trim() !== lead.body.trim()) {
                  finalAnswer = lead.notices.length > 0 ? `${lead.notices.join("\n\n")}\n\n${next.trim()}` : next.trim();
                }
                settled = true;
                break;
              }
              if (!settled && !withheld) {
                withheld = { code: "validation_rejected", reason: lostClaims };
              }
              if (withheld) {
                outcomeState.fallbackCode = withheld.code;
                outcomeState.abstained = true;
                const fallbackAnswer = groundedFallback({
                  question,
                  planIntent: plan.intent,
                  authorities: finalAuthorities,
                  effectiveCorpus,
                  fallbackReason: withheld.reason,
                });
                send("stage", {
                  key: "validating",
                  label: "Claim check rejected the draft; returning fallback",
                });
                send("answer_delta", { text: fallbackAnswer });
                send(markOperationalTerminal("done"), {
                  ok: true,
                  degraded: releaseDegraded(),
                  question,
                  corpus: effectiveCorpus,
                  latencyMs: Date.now() - started,
                  answerText: fallbackAnswer,
                  authorities: listedAuthorities(authorityPayload),
                  fallbackReason: withheld.reason,
                  claimValidationNote: clientCheckNote([
                    "v29_semantic_fallback",
                    `bottom_line_after=${bottomLinePresent(finalAnswer)}`,
                  ]),
                });
                return;
              }
            }
            finalAnswer = servedAnswerText(finalAnswer);
            verifiedServeText = finalAnswer;
            send("answer_delta", { text: finalAnswer });

            send(markOperationalTerminal("done"), {
              ok: true,
              degraded: releaseDegraded(evidenceGaps.length),
              question,
              corpus: effectiveCorpus,
              latencyMs: Date.now() - started,
              answerText: finalAnswer,
              authorities: shownAuthorities,
              rewriteNote,
              pruneNote,
              claimValidationNote,
              recoveryAttempts,
              evidenceGaps,
              missingRequiredSlots: selected.missingRequiredSlots,
            });

            return;
          } catch (operationError) {
            // v38.1: the original try includes drafting AND validation. Never
            // misreport a validator/schema exception as a drafting failure.
            const operationFailure = failureDiagnostic(
              operationError,
              activeAiOperation,
              claimValidationAttempts || 1,
              Date.now() - aiOperationStartedAt,
            );
            const isDraftFailure = activeAiOperation === "drafting";
            outcomeState.fallbackCode = isDraftFailure ? "drafting_unavailable" : "validation_unavailable";
            outcomeState.abstained = true;
            const fallbackReason = publicFailureReason(operationFailure);
            const sourceOnlyAnswer = groundedFallback({
              question,
              planIntent: plan.intent,
              authorities: finalAuthorities,
              effectiveCorpus,
              fallbackReason,
              failureClass: isDraftFailure ? "drafting_unavailable" : "validation_unavailable",
            });
            const fallbackAnswer = sourceOnlyAnswer;

            send("stage", {
              key: isDraftFailure ? "answering" : "validating",
              label: isDraftFailure
                ? "Answer drafting failed; returning source-only fallback"
                : "Answer validation failed; returning source-only fallback",
            });
            send("answer_delta", { text: fallbackAnswer });
            send(markOperationalTerminal("done"), {
              ok: true,
              degraded: releaseDegraded(),
              question,
              corpus: effectiveCorpus,
              latencyMs: Date.now() - started,
              answerText: fallbackAnswer,
              authorities: listedAuthorities(authorityPayload),
              fallbackReason,
              claimValidationNote: clientCheckNote([
                `operation=${operationFailure.phase}`,
                `kind=${operationFailure.kind}`,
                `status=${operationFailure.httpStatus ?? "none"}`,
                `code=${operationFailure.code ?? "none"}`,
                `provider=${operationFailure.provider ?? "none"}`,
                `retryable=${operationFailure.retryable}`,
                `attempts=${boundedCount(operationFailure.attempts, COUNT_DIGITS)}`,
              ]),
              operationFailure,
            });

            return;
          }
        } catch (error) {
          // Never expose raw provider payloads or Zod errors to the browser.
          // The request ID in trace still permits internal correlation.
          send(markOperationalTerminal("error"), {
            message: "The parliamentary answer request could not complete. Please try again.",
            retryable:
              typeof error === "object" &&
              error !== null &&
              "retryable" in error &&
              typeof (error as { retryable?: unknown }).retryable === "boolean"
                ? (error as { retryable: boolean }).retryable
                : false,
            kind:
              typeof error === "object" &&
              error !== null &&
              "kind" in error &&
              typeof (error as { kind?: unknown }).kind === "string"
                ? (error as { kind: string }).kind
                : "unknown",
          });
        }
      };

      const stream = openGovernedAnswerStream({
        deadlineMs: ANSWER_STREAM_DEADLINE_MS,
        heartbeatMs: ANSWER_STREAM_HEARTBEAT_MS,
        bindSend(rawSend) {
          // From the first answer text on, events wait for the terminal event. A withheld answer sends no answer
          // text, no cite list and no authorities event; a served answer sends the waiting events as they were.
          let held: Array<{ event: string; data: unknown }> | null = null;
          // The diagnostics event waits for the served or withheld decision. It is copied as it would have
          // been sent; a withheld or failed answer sends codes and counts only. Memory only, never persisted.
          const heldDiagnostics: unknown[] = [];
          const releaseDiagnostics = (served: boolean) => {
            for (const full of heldDiagnostics.splice(0)) {
              rawSend("diagnostics", served ? full : withheldDiagnostics(full));
            }
          };
          const release = (served: boolean) => {
            releaseDiagnostics(served);
            for (const item of held ?? []) {
              if (!served && item.event === "answer_delta") continue;
              if (served && item.event === "answer_delta" && item.data && typeof item.data === "object" && typeof (item.data as { text?: unknown }).text === "string") {
                const record = item.data as { text: string };
                rawSend(item.event, { ...record, text: servedAnswerText(record.text) });
                continue;
              }
              rawSend(item.event, item.data);
            }
            held = null;
          };
          send = (event, data) => {
            if (event === "done" || event === "error") {
              markOperationalTerminal(event);
              const rawObserved = (data as { answerText?: unknown } | undefined)?.answerText;
              const answerText = event === "done" && typeof rawObserved === "string" ? servedAnswerText(rawObserved) : rawObserved;
              deps.observeTerminal?.({
                event,
                answerText: typeof answerText === "string" ? answerText : null,
                citeTarget: citeTargetTrace ? structuredClone(citeTargetTrace) : null,
                diagnostics: heldDiagnostics.length > 0 ? structuredClone(heldDiagnostics[0]) : null,
                authoritiesLength: event === "done" ? citationList(typeof answerText === "string" ? answerText : "").length : null,
                uncertainty: structuredClone(outcomeState.uncertainty),
                ...(actorAttributionTrace ? { actorAttribution: { ...actorAttributionTrace } } : {}),
                plannerAct: offlinePlannerAct ? { ...offlinePlannerAct } : null,
              });
            }
            if (event === "diagnostics") {
              heldDiagnostics.push(JSON.parse(JSON.stringify(decorate(event, data) ?? {})));
              return;
            }
            if (event === "answer_delta" && held === null) held = [];
            if (held !== null && event !== "done" && event !== "error") {
              held.push({ event, data: decorate(event, data) });
              return;
            }
            if (event === "done" && data && typeof data === "object") {
              const record = data as { answerText?: unknown };
              const rawAnswer = typeof record.answerText === "string" ? record.answerText : "";
              const answerText = servedAnswerText(rawAnswer);
              const verifiedAnswer = typeof verifiedServeText === "string" ? servedAnswerText(verifiedServeText) : verifiedServeText;
              // Backstop: with the claim-support check on, a served text must be the text it passed.
              if (claimSupportVerifier && answerServed() && !servedTextVerified(verifiedAnswer, answerText)) {
                outcomeState.abstained = true;
                outcomeState.fallbackCode = "validation_rejected";
                noteClaimRemovals(["verify_unverified_serve"]);
              }
              // Decision rule ground: a bottom line resting on decision rules serves only as a plain No, with every basis
              // it states found whole in the rule it cites, every denied value modified and not a basis that rule
              // states, and, when the question names no body, the holder the cited rule names named in the answer.
              if (answerServed() && decisionRuleGround && (!bottomLineIsNo(answerText, question, scopeCheckPack)
                || decisionGroundUnshown(answerText, scopeCheckPack)
                || decisionHolderUnnamed(question, answerText, scopeCheckPack))) {
                outcomeState.abstained = true;
                outcomeState.fallbackCode = "validation_rejected";
                noteClaimRemovals([DECISION_RULE_NO_GROUND_CODE]);
              }
              // A permission the cited units only prohibit is withheld, on every serve path, including a demoted outage draft.
              if (answerServed() && (bottomLineGrantsProhibitedAct(answerText, scopeCheckPack, (text) => granteeClauses(text)
                .map((clause) => ({ verb: `${clause.verb} ${clause.verbStem}`, negative: clause.negative, modal: clause.modal })))
                || answerGrantsProhibitedAct(answerText, scopeCheckPack))) {
                outcomeState.abstained = true;
                outcomeState.fallbackCode = "validation_rejected";
                noteClaimRemovals([PROHIBITED_ACT_CODE]);
              }
              // Cite target rule on a recovery serve or a qualification-only pack: with no conferring unit, only a plain
              // No is served.
              if (answerServed() && skippedRuleNoConferring && !bottomLineIsNo(answerText, question, scopeCheckPack)) {
                outcomeState.abstained = true;
                outcomeState.fallbackCode = "validation_rejected";
                noteClaimRemovals([RECOVERY_CITE_TARGET_CODE]);
              }
              // A qualification-only pack has no governing witness to resolve a scope or exclusion: a bottom line that
              // rests on one the cited units do not state themselves is withheld.
              if (answerServed() && qualificationOnlyGround && scopeOrExclusionResolved(answerText, scopeCheckPack)) {
                outcomeState.abstained = true;
                outcomeState.fallbackCode = "validation_rejected";
                noteClaimRemovals([QUALIFICATION_ONLY_CODE]);
              }
              // Backstop on every serve path, the qualification-only pack included: an answer that limits itself to a
              // named debate is served only when a cited unit body names that occasion as one whole phrase.
              const occasionScope = answerServed() ? checkOccasionScope(answerText, scopeCheckPack) : null;
              if (occasionScope?.ungrounded) {
                outcomeState.abstained = true;
                outcomeState.fallbackCode = "validation_rejected";
                noteClaimRemovals(occasionScope.otherOccasion ? [...OCCASION_OTHER_CODES] : [OCCASION_SCOPE_CODE]);
              }
              // On every serve path: a bottom line that states an express no-duty term is served only when a cited unit
              // states one in the text the citation reaches, note lines aside.
              if (answerServed() && exclusionUnstated(answerText, scopeCheckPack)) {
                outcomeState.abstained = true;
                outcomeState.fallbackCode = "validation_rejected";
                noteClaimRemovals([OCCASION_SCOPE_CODE]);
              }
              // On every serve path: a bottom line that restates a restriction of a cited clause and drops a limiter
              // from the closed list that the clause or its lead-in states is withheld.
              if (answerServed() && limiterDropped(answerText, scopeCheckPack)) {
                outcomeState.abstained = true;
                outcomeState.fallbackCode = "validation_rejected";
                noteClaimRemovals([QUAL_DROPPED_CODE]);
              }
              // On every serve path, the qualification-only pack included: a plain No that restates a list item of a cited
              // witness unit and drops the condition its lead-in sets is withheld (conditional-item witness table).
              if (answerServed() && conditionalItemDropped(answerText, scopeCheckPack)) {
                outcomeState.abstained = true;
                outcomeState.fallbackCode = "validation_rejected";
                noteClaimRemovals([CONDITION_DROPPED_CODE]);
              }
              // A citation label two final-pack units share: the pack checks above run again with each of those units
              // alone under the label, and the answer is served only when it passes them all.
              if (answerServed() && labelVariantPacks.some((pack) => (decisionRuleGround && (!bottomLineIsNo(answerText, question, pack)
                  || decisionGroundUnshown(answerText, pack) || decisionHolderUnnamed(question, answerText, pack)))
                || bottomLineGrantsProhibitedAct(answerText, pack, (text) => granteeClauses(text)
                  .map((clause) => ({ verb: `${clause.verb} ${clause.verbStem}`, negative: clause.negative, modal: clause.modal })))
                || answerGrantsProhibitedAct(answerText, pack)
                || (skippedRuleNoConferring && !bottomLineIsNo(answerText, question, pack))
                || (qualificationOnlyGround && scopeOrExclusionResolved(answerText, pack))
                || checkOccasionScope(answerText, pack).ungrounded
                || exclusionUnstated(answerText, pack)
                || limiterDropped(answerText, pack))) {
                outcomeState.abstained = true;
                outcomeState.fallbackCode = "validation_rejected";
                noteClaimRemovals([LABEL_AMBIGUOUS_CODE]);
              }
              if (!answerServed()) {
                // No authorities event: a browser still running an earlier client renders any entry it is sent.
                // The done list is always present and empty, so no earlier list is shown in its place; the count
                // of entries the route listed goes with it.
                const withheldAuthorityCount = citationList(answerText).length;
                release(false);
                rawSend(event, withheldDonePayload(
                  decorate(event, { ...data, answerText: withheldAnswerText(answerText), authorities: [] }) as Record<string, unknown>,
                  withheldAuthorityCount,
                ));
                return;
              }
              release(true);
              const authorities = citationList(answerText);
              rawSend("authorities", decorate("authorities", { authorities }));
              rawSend(event, decorate(event, { ...data, answerText, authorities }));
              return;
            }
            if (event === "done" || event === "error") release(false);
            rawSend(event, decorate(event, data));
          };
          return send;
        },
        work: async (_send, signal) => {
          activeSignal = signal;
          await run();
        },
      });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      "Referrer-Policy": "no-referrer",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}