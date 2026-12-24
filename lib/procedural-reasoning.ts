// lib/procedural-reasoning.ts
import { FALLBACK_NOTICE, OUTAGE_DRAFT_MARKER, OUTAGE_NOTICE_SECTION, OUTAGE_OPTIONS_LINE, WITHHELD_BODY_LEAD } from "@/lib/open-order/status-line";
import type { ProceduralSearchResult } from "@/lib/procedural-search";
import { cleanQuery } from "@/lib/search-core";
import { citationTokenMatchesLabel, citationTokensInBrackets, conceptsMatchingLabels, usableSourceAnchor } from "@/lib/procedural-mechanisms";
import {
  CONCEPT_REGISTRY,
  type AuthorityExclusionSpec,
  type AuthoritySlotSpec,
  type ProceduralConcept,
} from "./concept-registry";
import {
  selectV517AuthorityPack,
  type V517SearchFunction,
  type V517SelectionResult,
} from "./v5-17-semantic-selector.js";
import { applyStructuredHedge, assessCitations, countClaimFailure, emissionLabel, isCountOnlyBracket, isNumberRangeBracket, type CountCheckAuthority, type GrammarAuthority } from "@/lib/citations/grammar";
import { PLACEHOLDER_BRACKET, provisionPlaceholder, type PlaceholderSpan } from "@/lib/citations/placeholder";
import { hasDoubtMarker } from "@/lib/citations/bracket-labels";

export type QueryProvenance =
  | "planner"
  | "user_term"
  | "registry_expansion"
  | "corpus_bridge"
  | "recovery";

export type SearchDimension = {
  query: string;
  provenance: QueryProvenance;
};

export type DiscoveredProceduralDimension = {
  conceptId: string;
  query: string;
  provenance: QueryProvenance;
  status: "promoted" | "rejected" | "covered_by_static" | "bound_to_promoted";
  validation: string;
  heading: string | null;
  evidenceCount: number;
  slotKey: string | null;
  bridgeSourceQuery: string | null;
  bridgeSourceCitationLabel: string | null;
};

export type SearchExecution = {
  query: string;
  corpus: string | null;
  provenance?: QueryProvenance;
  bridgeSourceQuery?: string;
  bridgeSourceCitationLabel?: string;
  results: ProceduralSearchResult[];
};

export type AuthorityClass =
  | "governing_rule"
  | "chair_control"
  | "procedural_mechanism"
  | "constraint_or_qualification"
  | "analogy_or_support"
  | "miscellaneous";

export type AuthorityFunction =
  | "rule"
  | "procedure"
  | "constraint"
  | "exception"
  | "application"
  | "effect"
  | "context";

export type AuthorityProfile = {
  pathText: string;
  heading: string;
  isCommitteeOfWhole: boolean;
  isCommitteeStage: boolean;
  isRulesOfDebate: boolean;
  isPersonalReflections: boolean;
  isAgainstMembers: boolean;
  isAllegationsOfRacism: boolean;
  isChairperson: boolean;
  isPointsOfOrder: boolean;
  isRelevancy: boolean;
  isSelectCommitteeChairpersons: boolean;
  isClosure: boolean;
  isAcceptance: boolean;
  isEffect: boolean;
  authorityClass: AuthorityClass;
  authorityFunction: AuthorityFunction;
};

export type ScoredAuthority = {
  result: ProceduralSearchResult;
  query: string;
  queryIndex: number;
  routeBoost: number;
  slotBoost: number;
  preferredTextBoost: number;
  bridgeBoost: number;
  discoveryBoost: number;
  adjustedRank: number;
  matchedSlotKeys: string[];
};

type DerivedFrame = {
  activeConcepts: ProceduralConcept[];
  committeeOfWhole: boolean;
  memberConduct: boolean;
  closure: boolean;
  relevancy: boolean;
  ministerialAccountability: boolean;
  retrospectiveDiscipline: boolean;
};

type SlotMatch = {
  slotKey: string;
  citationLabel: string;
  heading: string | null;
};

export type CorpusBridgeSearchRequest = {
  query: string;
  corpus: "standing_orders" | "speakers_rulings" | null;
  sourceQuery: string;
  sourceProvenance: "planner" | "user_term";
  sourceCitationLabel: string;
};

export type RecoverySearchRequest = {
  slotKey: string;
  query: string;
  corpus: "standing_orders" | "speakers_rulings" | null;
};

export type MissingEvidenceGap = {
  slotKey: string;
  description: string;
};

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function firstWords(text: string, wordCount = 10): string {
  return normalizeWhitespace(text)
    .split(" ")
    .filter(Boolean)
    .slice(0, wordCount)
    .join(" ");
}

export function buildSourceHref(
  result: Pick<
    ProceduralSearchResult,
    "sourceUrl" | "sourceAnchor" | "sectionContent"
  >,
): string | null {
  if (!result.sourceUrl) return null;

  const content = normalizeWhitespace(result.sectionContent);
  const textStart = firstWords(content, 10) || null;
  const baseUrl = result.sourceUrl.split("#")[0];
  if (/\.docx$/i.test(baseUrl)) return baseUrl;
  const anchorValue = usableSourceAnchor(result.sourceAnchor);
  const anchor = anchorValue ? encodeURI(anchorValue) : null;

  if (textStart && anchor) {
    return `${baseUrl}#${anchor}:~:text=${encodeURIComponent(textStart)}`;
  }

  if (textStart) {
    return `${baseUrl}#:~:text=${encodeURIComponent(textStart)}`;
  }

  if (anchor) {
    return `${baseUrl}#${anchor}`;
  }

  return baseUrl;
}

export function buildAuthorityPayload(results: ProceduralSearchResult[]) {
  return results.map((result) => ({
    sectionId: result.sectionId,
    sectionKey: result.sectionKey,
    citationLabel: result.citationLabel,
    heading: result.heading,
    path: result.path,
    documentSlug: result.documentSlug,
    documentTitle: result.documentTitle,
    documentCorpus: result.documentCorpus,
    sourceUrl: result.sourceUrl,
    sourceAnchor: usableSourceAnchor(result.sourceAnchor),
    sourceHref: buildSourceHref(result),
    rank: result.rank,
  }));
}

function normalizeConceptTrigger(text: string): string {
  return cleanQuery(text).toLowerCase();
}

function addPlannerTriggeredConcepts(
  matched: Map<string, ProceduralConcept>,
  plannerQueries: string[],
): void {
  const normalizedQueries = new Set(
    plannerQueries.map(normalizeConceptTrigger).filter(Boolean),
  );

  if (normalizedQueries.size === 0) return;

  for (const concept of CONCEPT_REGISTRY) {
    const triggers = concept.plannerTriggers ?? [];
    if (
      triggers.some((trigger) =>
        normalizedQueries.has(normalizeConceptTrigger(trigger)),
      )
    ) {
      matched.set(concept.id, concept);
    }
  }
}

export function inferConcepts(
  _question: string,
  plannerQueries: string[] = [],
): ProceduralConcept[] {
  const matched = new Map<string, ProceduralConcept>();
  for (const concept of conceptsMatchingLabels(CONCEPT_REGISTRY, plannerQueries) as ProceduralConcept[]) {
    matched.set(concept.id, concept);
  }
  addPlannerTriggeredConcepts(matched, plannerQueries);
  return [...matched.values()];
}

function deriveFrame(
  question: string,
  plannerQueries: string[] = [],
): DerivedFrame {
  const activeConcepts = inferConcepts(question, plannerQueries);
  const ids = new Set(activeConcepts.map((c) => c.id));

  return {
    activeConcepts,
    committeeOfWhole: ids.has("committee_of_whole"),
    memberConduct:
      ids.has("personal_reflection") || ids.has("allegation_of_racism"),
    closure: ids.has("closure_motion"),
    relevancy: ids.has("relevancy"),
    ministerialAccountability: ids.has("ministerial_accountability"),
    retrospectiveDiscipline: ids.has("retrospective_discipline"),
  };
}

// Everyday wording for a member's disagreement being recorded in a select
// committee report. Search ANDs every term, so these phrases never reach the
// standing order's own heading ("Differing views") without an explicit mapping.
const DIFFERING_VIEWS_WORDING =
  /\b(?:minority\s+(?:view|report)s?|dissent(?:s|ing|ed)?)\b/i;

function canonicalizeProceduralQuery(query: string): string[] {
  const q = cleanQuery(query);
  if (!q) return [];
  return DIFFERING_VIEWS_WORDING.test(q) ? [q, "differing views"] : [q];
}

function addSearchDimension(
  output: SearchDimension[],
  seen: Set<string>,
  rawQuery: string,
  provenance: QueryProvenance,
): void {
  const query = cleanQuery(rawQuery);
  if (!query) return;

  const key = query.toLowerCase();
  if (seen.has(key)) return;

  seen.add(key);
  output.push({ query, provenance });
}

function addCanonicalExpansions(
  output: SearchDimension[],
  seen: Set<string>,
  rawQuery: string,
): void {
  const literal = cleanQuery(rawQuery).toLowerCase();

  for (const candidate of canonicalizeProceduralQuery(rawQuery)) {
    const normalized = cleanQuery(candidate);
    if (!normalized || normalized.toLowerCase() === literal) continue;
    addSearchDimension(output, seen, normalized, "registry_expansion");
  }
}

export function derivePostStagePathwayQueries(_question: string): string[] {
  return [];
}

// Map requests about legal recourse for parliamentary speech to the consequence
// expressed in governing authority text; no citation IDs or answer labels here.
export function deriveLegalEffectQueries(_question: string): string[] {
  return [];
}

// Narrowly retrieve the corpus-native procedural error rule when a user asks
// about a second vote because of a disputed count or claimed error. The query
// is not a citation or a positive entitlement; the selector remains decisive.
export function deriveVoteErrorQueries(_question: string): string[] {
  return [];
}

export function buildProceduralQueryPlan(input: {
  question: string;
  plannerQueries: string[];
  salientTerms?: string[];
  effectiveCorpus: string | null;
}): SearchDimension[] {
  const frame = deriveFrame(input.question, input.plannerQueries);
  const conceptQueries = frame.activeConcepts.flatMap((c) => c.preferredQueries);
  const additions: string[] = [];

  if (frame.closure) {
    additions.push("closure motion", "acceptance of closure motion");
  }

  if (frame.memberConduct) {
    additions.push("personal reflections", "against members");
    if (
      frame.activeConcepts.some((c) => c.id === "allegation_of_racism")
    ) {
      additions.push("allegations of racism");
    }
  }

  if (frame.committeeOfWhole) {
    additions.push("chairperson");
  }

  if (frame.relevancy) {
    additions.push("relevancy");
  }

  if (
    frame.activeConcepts.some((c) => c.id === "point_of_order") ||
    frame.closure ||
    frame.committeeOfWhole ||
    frame.ministerialAccountability ||
    frame.retrospectiveDiscipline
  ) {
    additions.push("point of order");
  }

  if (frame.ministerialAccountability) {
    additions.push("accountability to the House", "form of reply");
  }

  if (frame.retrospectiveDiscipline) {
    additions.push("withdrawal", "procedure");
  }

  const output: SearchDimension[] = [];
  const seen = new Set<string>();

  for (const query of input.plannerQueries) {
    addSearchDimension(output, seen, query, "planner");
  }

  for (const term of input.salientTerms ?? []) {
    addSearchDimension(output, seen, term, "user_term");
  }

  for (const query of input.plannerQueries) {
    addCanonicalExpansions(output, seen, query);
  }

  for (const term of input.salientTerms ?? []) {
    addCanonicalExpansions(output, seen, term);
  }

  // The question's own wording counts too, so an empty or unrelated planner
  // reply still reaches the heading. Same matcher, same dedupe.
  addCanonicalExpansions(output, seen, input.question);

  for (const query of [...conceptQueries, ...additions]) {
    addSearchDimension(output, seen, query, "registry_expansion");
  }

  for (const query of derivePostStagePathwayQueries(input.question)) {
    addSearchDimension(output, seen, query, "registry_expansion");
  }

  for (const query of deriveLegalEffectQueries(input.question)) {
    addSearchDimension(output, seen, query, "registry_expansion");
  }

  for (const query of deriveVoteErrorQueries(input.question)) {
    addSearchDimension(output, seen, query, "registry_expansion");
  }

  return output.slice(0, 8);
}

export function expandPlannerQueries(input: {
  question: string;
  plannerQueries: string[];
  salientTerms?: string[];
  effectiveCorpus: string | null;
}): string[] {
  return buildProceduralQueryPlan(input).map((dimension) => dimension.query);
}


export function buildAuthorityProfile(
  result: ProceduralSearchResult,
): AuthorityProfile {
  const pathText = result.path.join(" > ").toLowerCase();
  const heading = (result.heading ?? "").toLowerCase();

  const isCommitteeOfWhole = pathText.includes("committees of the whole house");
  const isCommitteeStage =
    pathText.includes("committee stage") || pathText.includes("amendments");
  const isRulesOfDebate = pathText.includes("rules of debate");
  const isPersonalReflections = pathText.includes("personal reflections");
  const isAgainstMembers = heading === "against members";
  const isAllegationsOfRacism = heading === "allegations of racism";
  const isChairperson = heading === "chairperson";
  const isPointsOfOrder = heading === "points of order" || heading === "point of order";
  const isRelevancy = heading === "relevancy" || pathText.includes("relevancy");
  const isSelectCommitteeChairpersons =
    pathText.includes("chairpersons of select committees") ||
    pathText.includes("questions to other members");
  const isClosure =
    heading.includes("closure") || pathText.includes("closure of debate");
  const isAcceptance =
    heading.includes("acceptance") ||
    pathText.includes("acceptance of closure motion");
  const isEffect =
    heading.includes("effect") || pathText.includes("effect of carrying");

  let authorityClass: AuthorityClass = "miscellaneous";

  if (isPointsOfOrder) {
    authorityClass = "procedural_mechanism";
  } else if (isChairperson) {
    authorityClass = "chair_control";
  } else if (
    isAcceptance ||
    isEffect ||
    heading === "procedure" ||
    heading === "form of reply" ||
    heading === "withdrawal"
  ) {
    authorityClass = "constraint_or_qualification";
  } else if (
    isAgainstMembers ||
    isAllegationsOfRacism ||
    isRelevancy ||
    isClosure ||
    heading === "accountability to the house"
  ) {
    authorityClass = "governing_rule";
  } else if (isRulesOfDebate || isCommitteeStage || isPersonalReflections) {
    authorityClass = "analogy_or_support";
  }

  const content = result.sectionContent.toLowerCase();
  const exceptionSignals = [
    "nothing to prevent",
    "does not prevent",
    "not prohibited",
    "may be made as long as",
    "may be referred to",
    "cannot see that i should rule out",
  ];
  const constraintSignals = [
    "unless ",
    "only if",
    "only where",
    "would have to be",
    "should not be curtailed",
    "depends on",
    "cannot take exception",
  ];
  const ruleSignals = [
    "out of order",
    "not in order",
    "prohibits",
    "must not",
    "may not",
    "is inappropriate",
    "are inappropriate",
    "should not",
  ];

  let authorityFunction: AuthorityFunction = "context";

  if (isPointsOfOrder) {
    authorityFunction = "procedure";
  } else if (exceptionSignals.some((signal) => content.includes(signal))) {
    authorityFunction = "exception";
  } else if (isEffect) {
    authorityFunction = "effect";
  } else if (
    isAcceptance ||
    heading === "form of reply" ||
    heading === "withdrawal" ||
    constraintSignals.some((signal) => content.includes(signal))
  ) {
    authorityFunction = "constraint";
  } else if (heading === "procedure") {
    authorityFunction = "procedure";
  } else if (ruleSignals.some((signal) => content.includes(signal))) {
    authorityFunction = "rule";
  } else if (authorityClass === "governing_rule") {
    authorityFunction = "application";
  }

  return {
    pathText,
    heading,
    isCommitteeOfWhole,
    isCommitteeStage,
    isRulesOfDebate,
    isPersonalReflections,
    isAgainstMembers,
    isAllegationsOfRacism,
    isChairperson,
    isPointsOfOrder,
    isRelevancy,
    isSelectCommitteeChairpersons,
    isClosure,
    isAcceptance,
    isEffect,
    authorityClass,
    authorityFunction,
  };
}

function headingMatches(
  result: ProceduralSearchResult,
  headings?: string[],
): boolean {
  if (!headings || headings.length === 0) return true;
  const heading = (result.heading ?? "").toLowerCase();
  return headings.some((candidate) => heading === candidate.toLowerCase());
}

function pathMatches(
  result: ProceduralSearchResult,
  pathIncludes?: string[],
): boolean {
  if (!pathIncludes || pathIncludes.length === 0) return true;
  const pathText = result.path.join(" > ").toLowerCase();
  return pathIncludes.some((candidate) =>
    pathText.includes(candidate.toLowerCase()),
  );
}

function classMatches(
  result: ProceduralSearchResult,
  classes?: AuthorityClass[],
): boolean {
  if (!classes || classes.length === 0) return true;
  const profile = buildAuthorityProfile(result);
  return classes.includes(profile.authorityClass);
}

function functionMatches(
  result: ProceduralSearchResult,
  functions?: AuthorityFunction[],
): boolean {
  if (!functions || functions.length === 0) return true;
  const profile = buildAuthorityProfile(result);
  return functions.includes(profile.authorityFunction);
}

function corpusMatches(
  result: ProceduralSearchResult,
  preferredCorpora?: Array<"standing_orders" | "speakers_rulings">,
): boolean {
  if (!preferredCorpora || preferredCorpora.length === 0) return true;
  return preferredCorpora.includes(
    result.documentCorpus as "standing_orders" | "speakers_rulings",
  );
}

function requiredTextMatches(
  _result: ProceduralSearchResult,
  _requiredTextIncludes?: string[],
): boolean {
  return true;
}

function matchesSlot(
  result: ProceduralSearchResult,
  slot: AuthoritySlotSpec,
): boolean {
  return (
    headingMatches(result, slot.headings) &&
    pathMatches(result, slot.pathIncludes) &&
    classMatches(result, slot.classes) &&
    functionMatches(result, slot.functions) &&
    corpusMatches(result, slot.preferredCorpora) &&
    requiredTextMatches(result, slot.requiredTextIncludes)
  );
}

function matchesExclusion(
  result: ProceduralSearchResult,
  exclusion: AuthorityExclusionSpec,
): boolean {
  return (
    headingMatches(result, exclusion.headings) &&
    pathMatches(result, exclusion.pathIncludes)
  );
}

function isExcludedByConcepts(
  result: ProceduralSearchResult,
  concepts: ProceduralConcept[],
): boolean {
  return concepts.some((concept) =>
    (concept.exclusions ?? []).some((exclusion) =>
      matchesExclusion(result, exclusion),
    ),
  );
}

function scoreContextualAuthority(input: {
  result: ProceduralSearchResult;
  query: string;
  frame: DerivedFrame;
}): number {
  void input;
  return 0;
}

function dedupeScoredAuthorities(
  results: ScoredAuthority[],
): ScoredAuthority[] {
  const seen = new Set<string>();
  const output: ScoredAuthority[] = [];

  for (const item of results) {
    if (seen.has(item.result.sectionId)) continue;
    seen.add(item.result.sectionId);
    output.push(item);
  }

  return output;
}

const DYNAMIC_DISCOVERY_STOP_QUERIES = new Set([
  "procedure",
  "procedures",
  "rule",
  "rules",
  "house",
  "debate",
  "member",
  "speaker",
  "chair",
]);

const CORPUS_BRIDGE_STOP_HEADINGS = new Set([
  ...DYNAMIC_DISCOVERY_STOP_QUERIES,
  "general",
  "general procedures",
  "maintenance of order",
  "parliament house",
  "questions",
  "motions",
]);

const GENERIC_DISCOVERY_HEADINGS = new Set([
  ...CORPUS_BRIDGE_STOP_HEADINGS,
  "example",
  "examples",
]);

const DISCOVERY_TOKEN_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "at",
  "be",
  "being",
  "by",
  "chamber",
  "for",
  "from",
  "house",
  "in",
  "into",
  "is",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "was",
  "were",
  "with",
]);

function discoveryTokens(text: string): Set<string> {
  const tokens = cleanQuery(text)
    .toLowerCase()
    .match(/[a-z0-9]+/g) ?? [];

  return new Set(
    tokens
      .filter((token) => token.length >= 3)
      .filter((token) => !DISCOVERY_TOKEN_STOP_WORDS.has(token)),
  );
}

function hasMeaningfulHeadingAffinity(query: string, heading: string): boolean {
  if (normalizeConceptTrigger(query) === normalizeHeadingForDiscovery(heading)) {
    return true;
  }

  const queryTokens = discoveryTokens(query);
  const headingTokens = discoveryTokens(heading);

  if (queryTokens.size === 0 || headingTokens.size === 0) return false;

  const sharedTokenCount = [...queryTokens].filter((token) =>
    headingTokens.has(token),
  ).length;

  if (queryTokens.size === 1 && headingTokens.size === 1) {
    return sharedTokenCount === 1;
  }

  return sharedTokenCount >= 2;
}

function normalizedStaticConceptTerms(
  concept: ProceduralConcept,
): Set<string> {
  return new Set(
    [
      ...concept.aliases,
      ...(concept.plannerTriggers ?? []),
      ...concept.preferredQueries,
    ]
      .map(normalizeConceptTrigger)
      .filter(Boolean),
  );
}

function searchDimensionCoveredByStaticConcept(
  search: SearchExecution,
  concepts: ProceduralConcept[],
): boolean {
  const query = normalizeConceptTrigger(search.query);
  if (!query) return false;

  return concepts.some((concept) =>
    normalizedStaticConceptTerms(concept).has(query),
  );
}

function discoveryKey(text: string): string {
  return cleanQuery(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
}

function normalizeHeadingForDiscovery(heading: string): string {
  return normalizeWhitespace(heading).toLowerCase();
}

function strongestEligibleCorpusBreadcrumb(
  search: SearchExecution,
  concepts: ProceduralConcept[],
): ProceduralSearchResult | null {
  return (
    search.results.slice(0, 3).find((result) => {
      const heading = result.heading?.trim();
      if (!heading) return false;

      const normalizedHeading = normalizeHeadingForDiscovery(heading);
      if (GENERIC_DISCOVERY_HEADINGS.has(normalizedHeading)) return false;
      if (normalizedHeading === normalizeConceptTrigger(search.query)) {
        return false;
      }

      const headingSearch: SearchExecution = {
        query: heading,
        corpus: result.documentCorpus,
        provenance: "corpus_bridge",
        results: [],
      };

      return !searchDimensionCoveredByStaticConcept(headingSearch, concepts);
    }) ?? null
  );
}

type HeadingEvidenceGroup = {
  heading: string;
  results: ProceduralSearchResult[];
  exactHeadingCount: number;
  headingPhraseCount: number;
  maxRank: number;
  maxClusterSupportCount: number;
};

function strongestHeadingEvidence(
  results: ProceduralSearchResult[],
): HeadingEvidenceGroup | null {
  const groups = new Map<string, HeadingEvidenceGroup>();

  for (const result of results) {
    const heading = result.heading?.trim();
    if (!heading) continue;
    if (
      !result.matchSignals.exactHeadingMatch &&
      !result.matchSignals.headingPhraseMatch
    ) {
      continue;
    }

    const key = normalizeHeadingForDiscovery(heading);
    const existing = groups.get(key) ?? {
      heading,
      results: [],
      exactHeadingCount: 0,
      headingPhraseCount: 0,
      maxRank: 0,
      maxClusterSupportCount: 0,
    };

    existing.results.push(result);
    if (result.matchSignals.exactHeadingMatch) existing.exactHeadingCount += 1;
    if (result.matchSignals.headingPhraseMatch) existing.headingPhraseCount += 1;
    existing.maxRank = Math.max(existing.maxRank, result.rank);
    existing.maxClusterSupportCount = Math.max(
      existing.maxClusterSupportCount,
      result.clusterSupportCount,
    );
    groups.set(key, existing);
  }

  return [...groups.values()].sort((a, b) => {
    if (b.exactHeadingCount !== a.exactHeadingCount) {
      return b.exactHeadingCount - a.exactHeadingCount;
    }
    if (b.results.length !== a.results.length) {
      return b.results.length - a.results.length;
    }
    return b.maxRank - a.maxRank;
  })[0] ?? null;
}

export function discoverProceduralDimensions(input: {
  searches: SearchExecution[];
  concepts: ProceduralConcept[];
}): DiscoveredProceduralDimension[] {
  const output: DiscoveredProceduralDimension[] = [];

  for (const search of input.searches) {
    const provenance = search.provenance ?? "registry_expansion";
    if (
      provenance !== "planner" &&
      provenance !== "user_term" &&
      provenance !== "corpus_bridge"
    ) {
      continue;
    }

    const query = cleanQuery(search.query);
    const normalizedQuery = query.toLowerCase();
    const bridgeSourceQuery = search.bridgeSourceQuery ?? null;
    const bridgeSourceCitationLabel = search.bridgeSourceCitationLabel ?? null;

    if (searchDimensionCoveredByStaticConcept(search, input.concepts)) {
      output.push({
        conceptId: `static:${discoveryKey(query)}`,
        query,
        provenance,
        status: "covered_by_static",
        validation: "A static registry concept already owns this search dimension.",
        heading: null,
        evidenceCount: 0,
        slotKey: null,
        bridgeSourceQuery,
        bridgeSourceCitationLabel,
      });
      continue;
    }

    if (DYNAMIC_DISCOVERY_STOP_QUERIES.has(normalizedQuery)) {
      output.push({
        conceptId: `rejected:${discoveryKey(query)}`,
        query,
        provenance,
        status: "rejected",
        validation: "The search dimension is too generic to create a runtime procedural concept.",
        heading: null,
        evidenceCount: 0,
        slotKey: null,
        bridgeSourceQuery,
        bridgeSourceCitationLabel,
      });
      continue;
    }

    const evidence = strongestHeadingEvidence(search.results);
    if (!evidence) {
      output.push({
        conceptId: `rejected:${discoveryKey(query)}`,
        query,
        provenance,
        status: "rejected",
        validation: "No heading-level corpus evidence supported promotion.",
        heading: null,
        evidenceCount: 0,
        slotKey: null,
        bridgeSourceQuery,
        bridgeSourceCitationLabel,
      });
      continue;
    }

    const normalizedEvidenceHeading = normalizeHeadingForDiscovery(
      evidence.heading,
    );
    const genericHeading =
      GENERIC_DISCOVERY_HEADINGS.has(normalizedEvidenceHeading);
    const hasHeadingAffinity = hasMeaningfulHeadingAffinity(
      query,
      evidence.heading,
    );

    const promotedByExactHeading =
      !genericHeading &&
      hasHeadingAffinity &&
      evidence.exactHeadingCount >= 1 &&
      (evidence.maxRank >= 120 || evidence.results.length >= 2);
    const promotedByHeadingCluster =
      !genericHeading &&
      hasHeadingAffinity &&
      evidence.headingPhraseCount >= 2 &&
      evidence.maxRank >= 180;

    // A corpus bridge begins with a weak semantic breadcrumb. Searching the
    // breadcrumb heading will necessarily create an exact-heading match, so
    // exactness alone would be circular evidence. Require a coherent
    // multi-authority heading family before a bridge may create a concept.
    const promotedByCorpusBridge =
      !genericHeading &&
      evidence.results.length >= 2 &&
      evidence.maxClusterSupportCount >= 2 &&
      evidence.maxRank >= 180 &&
      (evidence.exactHeadingCount >= 2 || evidence.headingPhraseCount >= 2);

    const promoted =
      provenance === "corpus_bridge"
        ? promotedByCorpusBridge
        : promotedByExactHeading || promotedByHeadingCluster;
    const key = discoveryKey(evidence.heading || query);

    const rejectionReason = genericHeading
      ? `Heading "${evidence.heading}" is structurally generic and cannot create a runtime procedural concept.`
      : provenance !== "corpus_bridge" && !hasHeadingAffinity
        ? `Heading evidence for "${evidence.heading}" lacked enough meaningful lexical affinity to the search dimension "${query}".`
        : provenance === "corpus_bridge"
          ? "The breadcrumb heading did not show enough independent multi-authority corpus support to create a runtime concept."
          : "Heading evidence was present but did not meet the promotion threshold.";

    output.push({
      conceptId: promoted ? `discovered:${key}` : `rejected:${discoveryKey(query)}`,
      query,
      provenance,
      status: promoted ? "promoted" : "rejected",
      validation: promoted
        ? provenance === "corpus_bridge"
          ? `Promoted after corpus-bridge validation: ${evidence.results.length} coherent heading matches with cluster support ${evidence.maxClusterSupportCount}.`
          : evidence.exactHeadingCount > 0
            ? `Promoted from heading-level corpus evidence: ${evidence.exactHeadingCount} exact-heading match(es), ${evidence.results.length} coherent heading match(es).`
            : `Promoted from a coherent heading-phrase cluster of ${evidence.results.length} results with meaningful lexical affinity.`
        : rejectionReason,
      heading: evidence.heading,
      evidenceCount: evidence.results.length,
      slotKey: promoted ? `discovered_${key}` : null,
      bridgeSourceQuery,
      bridgeSourceCitationLabel,
    });
  }

  const promotedByHeading = new Map(
    output
      .filter(
        (dimension) =>
          dimension.status === "promoted" && Boolean(dimension.heading),
      )
      .map((dimension) => [
        normalizeHeadingForDiscovery(dimension.heading ?? ""),
        dimension,
      ]),
  );

  return output.map((dimension) => {
    if (
      dimension.status !== "rejected" ||
      (dimension.provenance !== "planner" &&
        dimension.provenance !== "user_term")
    ) {
      return dimension;
    }

    const sourceSearch = input.searches.find(
      (search) =>
        (search.provenance ?? "registry_expansion") === dimension.provenance &&
        normalizeConceptTrigger(search.query) ===
          normalizeConceptTrigger(dimension.query),
    );
    if (!sourceSearch) return dimension;

    const breadcrumb = strongestEligibleCorpusBreadcrumb(
      sourceSearch,
      input.concepts,
    );
    if (!breadcrumb?.heading) return dimension;

    const promoted = promotedByHeading.get(
      normalizeHeadingForDiscovery(breadcrumb.heading),
    );
    if (!promoted?.heading || !promoted.slotKey) return dimension;

    return {
      ...dimension,
      conceptId: promoted.conceptId,
      status: "bound_to_promoted",
      validation: `Strongest corpus breadcrumb ${breadcrumb.citationLabel} maps to already-promoted heading "${promoted.heading}". Bound to that concept; no additional bridge search is needed.`,
      heading: promoted.heading,
      evidenceCount: 1,
      slotKey: promoted.slotKey,
      bridgeSourceQuery: dimension.query,
      bridgeSourceCitationLabel: breadcrumb.citationLabel,
    };
  });
}

export function buildCorpusBridgeSearchRequests(input: {
  searches: SearchExecution[];
  question: string;
  plannerQueries?: string[];
  maxRequests?: number;
}): CorpusBridgeSearchRequest[] {
  const frame = deriveFrame(input.question, input.plannerQueries ?? []);
  const discoveries = discoverProceduralDimensions({
    searches: input.searches,
    concepts: frame.activeConcepts,
  });
  const discoveryBySearch = new Map(
    discoveries.map((dimension) => [
      `${dimension.provenance}::${normalizeConceptTrigger(dimension.query)}`,
      dimension,
    ]),
  );
  const existingSearchKeys = new Set(
    input.searches.map(
      (search) =>
        `${search.corpus ?? "auto"}::${normalizeConceptTrigger(search.query)}`,
    ),
  );
  const candidates: Array<{
    request: CorpusBridgeSearchRequest;
    sourceRank: number;
    sourcePriority: number;
  }> = [];

  for (const search of input.searches) {
    const provenance = search.provenance ?? "registry_expansion";
    if (provenance !== "planner" && provenance !== "user_term") continue;

    const discovery = discoveryBySearch.get(
      `${provenance}::${normalizeConceptTrigger(search.query)}`,
    );
    if (!discovery || discovery.status !== "rejected") continue;
    if (search.results.length === 0) continue;

    const breadcrumb = strongestEligibleCorpusBreadcrumb(
      search,
      frame.activeConcepts,
    );

    if (!breadcrumb?.heading) continue;

    const corpus =
      breadcrumb.documentCorpus === "standing_orders" ||
      breadcrumb.documentCorpus === "speakers_rulings"
        ? breadcrumb.documentCorpus
        : search.corpus === "standing_orders" ||
            search.corpus === "speakers_rulings"
          ? search.corpus
          : null;

    const headingSearchKey = `${corpus ?? "auto"}::${normalizeConceptTrigger(
      breadcrumb.heading,
    )}`;
    if (existingSearchKeys.has(headingSearchKey)) {
      continue;
    }

    candidates.push({
      request: {
        query: cleanQuery(breadcrumb.heading),
        corpus,
        sourceQuery: cleanQuery(search.query),
        sourceProvenance: provenance,
        sourceCitationLabel: breadcrumb.citationLabel,
      },
      sourceRank: breadcrumb.rank,
      sourcePriority: provenance === "user_term" ? 1 : 0,
    });
  }

  candidates.sort((a, b) => {
    if (b.sourcePriority !== a.sourcePriority) {
      return b.sourcePriority - a.sourcePriority;
    }
    return b.sourceRank - a.sourceRank;
  });

  const maxRequests = Math.max(1, Math.min(input.maxRequests ?? 2, 2));
  const seen = new Set<string>();
  const output: CorpusBridgeSearchRequest[] = [];

  for (const candidate of candidates) {
    const key = `${candidate.request.corpus ?? "auto"}::${normalizeConceptTrigger(candidate.request.query)}`;
    if (seen.has(key)) continue;

    seen.add(key);
    output.push(candidate.request);
    if (output.length >= maxRequests) break;
  }

  return output;
}

function buildDiscoveredSlots(
  discoveries: DiscoveredProceduralDimension[],
  searches: SearchExecution[],
  requirement: "required" | "optional",
): AuthoritySlotSpec[] {
  const seen = new Set<string>();
  const slots: AuthoritySlotSpec[] = [];

  for (const discovery of discoveries) {
    if (
      discovery.status !== "promoted" ||
      !discovery.heading ||
      !discovery.slotKey ||
      seen.has(discovery.slotKey)
    ) {
      continue;
    }

    seen.add(discovery.slotKey);

    const sourceSearch = searches.find(
      (search) =>
        cleanQuery(search.query).toLowerCase() ===
          cleanQuery(discovery.query).toLowerCase() &&
        (search.provenance ?? "registry_expansion") === discovery.provenance,
    );
    const corpus =
      sourceSearch?.corpus === "standing_orders" ||
      sourceSearch?.corpus === "speakers_rulings"
        ? sourceSearch.corpus
        : null;

    const discoveryHeading = normalizeHeadingForDiscovery(discovery.heading);
    const linkedUserTerms = searches
      .filter((search) => search.provenance === "user_term")
      .filter((search) =>
        search.results.some(
          (result) =>
            result.heading &&
            normalizeHeadingForDiscovery(result.heading) === discoveryHeading &&
            result.matchSignals.bodyPhraseMatch,
        ),
      )
      .map((search) => cleanQuery(search.query))
      .filter(Boolean);

    slots.push({
      key: discovery.slotKey,
      requirement,
      headings: [discovery.heading],
      preferredCorpora: corpus ? [corpus] : undefined,
      preferredTextIncludes:
        linkedUserTerms.length > 0 ? linkedUserTerms : undefined,
      maxMatches: 1,
    });
  }

  return slots;
}

function buildBlueprintSlots(
  concepts: ProceduralConcept[],
  discoveredSlots: AuthoritySlotSpec[] = [],
): AuthoritySlotSpec[] {
  const seen = new Set<string>();
  const superseded = new Set(
    concepts.flatMap((concept) => concept.supersedesSlots ?? []),
  );
  const slots: AuthoritySlotSpec[] = [];

  for (const concept of concepts) {
    for (const slot of concept.slots) {
      if (superseded.has(slot.key) || seen.has(slot.key)) continue;
      seen.add(slot.key);
      slots.push(slot);
    }
  }

  for (const slot of discoveredSlots) {
    if (seen.has(slot.key)) continue;
    seen.add(slot.key);
    slots.push(slot);
  }

  return slots;
}

export function buildMissingSlotRecoveryRequests(input: {
  question: string;
  plannerQueries?: string[];
  missingRequiredSlots: string[];
  requestedCorpus?: "standing_orders" | "speakers_rulings" | null;
  maxRequests?: number;
}): RecoverySearchRequest[] {
  const frame = deriveFrame(input.question, input.plannerQueries ?? []);
  const slots = buildBlueprintSlots(frame.activeConcepts);
  const missing = new Set(input.missingRequiredSlots);
  const seen = new Set<string>();
  const output: RecoverySearchRequest[] = [];
  const maxRequests = Math.max(1, Math.min(input.maxRequests ?? 4, 8));

  for (const slot of slots) {
    if (!missing.has(slot.key)) continue;

    const queries =
      slot.recoveryQueries?.length
        ? slot.recoveryQueries
        : slot.requiredTextIncludes ?? [];

    const corpora: Array<"standing_orders" | "speakers_rulings" | null> =
      input.requestedCorpus
        ? [input.requestedCorpus]
        : slot.recoveryCorpora?.length
          ? slot.recoveryCorpora
          : slot.preferredCorpora?.length
            ? slot.preferredCorpora
            : [null];

    for (const query of queries) {
      for (const corpus of corpora) {
        const normalizedQuery = cleanQuery(query);
        if (!normalizedQuery) continue;

        const key = `${slot.key}::${corpus ?? "auto"}::${normalizedQuery.toLowerCase()}`;
        if (seen.has(key)) continue;

        seen.add(key);
        output.push({
          slotKey: slot.key,
          query: normalizedQuery,
          corpus,
        });

        if (output.length >= maxRequests) {
          return output;
        }
      }
    }
  }

  return output;
}

function humanizeSlotKey(slotKey: string): string {
  return slotKey.replace(/_/g, " ");
}

export function describeMissingAuthoritySlots(input: {
  question: string;
  plannerQueries?: string[];
  missingRequiredSlots: string[];
}): MissingEvidenceGap[] {
  const frame = deriveFrame(input.question, input.plannerQueries ?? []);
  const slots = buildBlueprintSlots(frame.activeConcepts);
  const slotByKey = new Map(slots.map((slot) => [slot.key, slot]));

  return input.missingRequiredSlots.map((slotKey) => {
    const slot = slotByKey.get(slotKey);
    return {
      slotKey,
      description:
        slot?.evidenceGapDescription ??
        `the required evidence for ${humanizeSlotKey(slotKey)}`,
    };
  });
}

function isRequiredSlot(slot: AuthoritySlotSpec): boolean {
  return slot.requirement === "required";
}

function scorePreferredText(
  _result: ProceduralSearchResult,
  _slot: AuthoritySlotSpec,
): number {
  return 0;
}

function scoreContextualBridgeText(
  _result: ProceduralSearchResult,
  _slot: AuthoritySlotSpec,
  _activeConceptIds: Set<string>,
): number {
  return 0;
}

function scoreDiscoveryBreadcrumb(
  result: ProceduralSearchResult,
  discoveries: DiscoveredProceduralDimension[],
): number {
  const resultHeading = result.heading
    ? normalizeHeadingForDiscovery(result.heading)
    : null;

  return discoveries.reduce((score, discovery) => {
    const isValidatedBridgeBreadcrumb =
      discovery.status === "promoted" &&
      discovery.provenance === "corpus_bridge";
    const isBoundBreadcrumb =
      discovery.status === "bound_to_promoted" &&
      (discovery.provenance === "planner" ||
        discovery.provenance === "user_term");

    if (
      (!isValidatedBridgeBreadcrumb && !isBoundBreadcrumb) ||
      !discovery.heading ||
      !discovery.bridgeSourceCitationLabel ||
      discovery.bridgeSourceCitationLabel !== result.citationLabel ||
      !resultHeading ||
      resultHeading !== normalizeHeadingForDiscovery(discovery.heading)
    ) {
      return score;
    }

    // Once a heading family is independently validated, prefer the strongest
    // semantic breadcrumb that led the user into that family. Use a fixed
    // affinity rather than stacking duplicate bridge/binding evidence.
    return Math.max(score, 260);
  }, 0);
}

function scoreSlotMatches(
  result: ProceduralSearchResult,
  slots: AuthoritySlotSpec[],
  activeConceptIds: Set<string>,
): {
  matchedSlotKeys: string[];
  slotBoost: number;
  preferredTextBoost: number;
  bridgeBoost: number;
} {
  const matchedSlots = slots.filter((slot) => matchesSlot(result, slot));
  const matchedSlotKeys = matchedSlots.map((slot) => slot.key);

  const slotBoost = matchedSlots.length * 180;
  const preferredTextBoost = matchedSlots.reduce(
    (score, slot) => score + scorePreferredText(result, slot),
    0,
  );
  const bridgeBoost = matchedSlots.reduce(
    (score, slot) =>
      score + scoreContextualBridgeText(result, slot, activeConceptIds),
    0,
  );

  return {
    matchedSlotKeys,
    slotBoost,
    preferredTextBoost,
    bridgeBoost,
  };
}

function profileFamilyKey(item: ScoredAuthority): string {
  const heading = (item.result.heading ?? "none").toLowerCase();
  const pathTail = item.result.path.slice(-2).join(" > ").toLowerCase();
  return `${heading}::${pathTail}`;
}

function slotMaxForItem(
  item: ScoredAuthority,
  slots: AuthoritySlotSpec[],
): number {
  const matched = slots.find((slot) => item.matchedSlotKeys.includes(slot.key));
  return matched?.maxMatches ?? 2;
}

function passesMinimumThreshold(item: ScoredAuthority): boolean {
  if (item.slotBoost > 0) return true;
  if (item.routeBoost > 0) return true;
  if (item.adjustedRank >= 120) return true;
  if (item.result.matchSignals.exactSectionKeyMatch) return true;
  if (item.result.matchSignals.exactCitationMatch) return true;
  if (item.result.matchSignals.exactHeadingMatch) return true;
  if (item.result.matchSignals.headingPhraseMatch) return true;
  if (item.result.matchSignals.pathPhraseMatch) return true;
  return false;
}

export function selectFinalAuthorities(input: {
  searches: SearchExecution[];
  question: string;
  plannerQueries?: string[];
  maxAuthorities?: number;
}): {
  finalAuthorities: ProceduralSearchResult[];
  scoredAuthorities: ScoredAuthority[];
  activeConceptIds: string[];
  blueprintSlots: string[];
  requiredSlots: string[];
  optionalSlots: string[];
  satisfiedSlots: string[];
  missingRequiredSlots: string[];
  blueprintSatisfied: boolean;
  selectedSlotMatches: SlotMatch[];
  discoveredDimensions: DiscoveredProceduralDimension[];
} {
  const frame = deriveFrame(input.question, input.plannerQueries ?? []);
  const discoveredDimensions = discoverProceduralDimensions({
    searches: input.searches,
    concepts: frame.activeConcepts,
  });
  const staticSlots = buildBlueprintSlots(frame.activeConcepts);
  // Dynamic discovery is authoritative only for genuinely discovery-only topics.
  // When a known static concept already supplies a blueprint, discovered dimensions
  // may supplement it but must not become required and displace the static slots.
  const discoveredRequirement =
    staticSlots.length > 0 ? "optional" : "required";
  const discoveredSlots = buildDiscoveredSlots(
    discoveredDimensions,
    input.searches,
    discoveredRequirement,
  );
  const slots = buildBlueprintSlots(frame.activeConcepts, discoveredSlots);
  const promotedConceptIds = discoveredDimensions
    .filter((dimension) => dimension.status === "promoted")
    .map((dimension) => dimension.conceptId);
  const activeConceptIds = new Set([
    ...frame.activeConcepts.map((concept) => concept.id),
    ...promotedConceptIds,
  ]);

  const flattened: ScoredAuthority[] = input.searches.flatMap(
    (search, queryIndex) =>
      search.results.map((result) => {
        const routeBoost = scoreContextualAuthority({
          result,
          query: search.query,
          frame,
        });

        const {
          matchedSlotKeys,
          slotBoost,
          preferredTextBoost,
          bridgeBoost,
        } = scoreSlotMatches(result, slots, activeConceptIds);
        const discoveryBoost = scoreDiscoveryBreadcrumb(
          result,
          discoveredDimensions,
        );

        return {
          result,
          query: search.query,
          queryIndex,
          routeBoost,
          slotBoost,
          preferredTextBoost,
          bridgeBoost,
          discoveryBoost,
          adjustedRank:
            result.rank +
            routeBoost +
            slotBoost +
            preferredTextBoost +
            bridgeBoost +
            discoveryBoost,
          matchedSlotKeys,
        };
      }),
  );

  const sorted = [...flattened].sort((a, b) => {
    if (b.adjustedRank !== a.adjustedRank)
      return b.adjustedRank - a.adjustedRank;
    if (b.discoveryBoost !== a.discoveryBoost)
      return b.discoveryBoost - a.discoveryBoost;
    if (b.bridgeBoost !== a.bridgeBoost) return b.bridgeBoost - a.bridgeBoost;
    if (b.preferredTextBoost !== a.preferredTextBoost)
      return b.preferredTextBoost - a.preferredTextBoost;
    if (b.slotBoost !== a.slotBoost) return b.slotBoost - a.slotBoost;
    if (b.routeBoost !== a.routeBoost) return b.routeBoost - a.routeBoost;
    if (b.result.rank !== a.result.rank) return b.result.rank - a.result.rank;
    return a.result.citationLabel.localeCompare(b.result.citationLabel);
  });

  const deduped = dedupeScoredAuthorities(sorted);
  const selected: ScoredAuthority[] = [];
  const seen = new Set<string>();
  const familyCounts = new Map<string, number>();
  const satisfiedSlotKeys = new Set<string>();
  const selectedSlotMatches: SlotMatch[] = [];

  const requiredSlots = slots
    .filter(isRequiredSlot)
    .map((slot) => slot.key);
  const optionalSlots = slots
    .filter((slot) => !isRequiredSlot(slot))
    .map((slot) => slot.key);

  const staticPackBudget = frame.activeConcepts.reduce((total, concept) => {
    const contributesStaticSlot = concept.slots.some((conceptSlot) =>
      staticSlots.some((staticSlot) => staticSlot.key === conceptSlot.key),
    );

    if (!contributesStaticSlot) return total;

    return total + (concept.defaultPackContribution ?? concept.slots.length);
  }, 0);

  const defaultMaxAuthorities =
    staticSlots.length > 0
      ? Math.max(1, Math.min(staticPackBudget || staticSlots.length, 8))
      : slots.length > 0
        ? Math.max(1, Math.min(slots.length, 8))
        : 4;

  const computedMaxAuthorities = Math.min(
    10,
    Math.max(1, input.maxAuthorities ?? defaultMaxAuthorities),
  );

  function canAdd(item: ScoredAuthority): boolean {
    if (seen.has(item.result.sectionId)) return false;
    if (isExcludedByConcepts(item.result, frame.activeConcepts)) return false;
    if (!passesMinimumThreshold(item)) return false;

    const key = profileFamilyKey(item);
    const count = familyCounts.get(key) ?? 0;
    return count < slotMaxForItem(item, slots);
  }

  function add(item: ScoredAuthority) {
    selected.push(item);
    seen.add(item.result.sectionId);

    const key = profileFamilyKey(item);
    familyCounts.set(key, (familyCounts.get(key) ?? 0) + 1);

    for (const slotKey of item.matchedSlotKeys) {
      if (satisfiedSlotKeys.has(slotKey)) continue;

      satisfiedSlotKeys.add(slotKey);
      selectedSlotMatches.push({
        slotKey,
        citationLabel: item.result.citationLabel,
        heading: item.result.heading,
      });
    }
  }

  const orderedSlots = [...slots].sort((a, b) => {
    const aRequired = isRequiredSlot(a) ? 1 : 0;
    const bRequired = isRequiredSlot(b) ? 1 : 0;
    return bRequired - aRequired;
  });

  for (const slot of orderedSlots) {
    if (selected.length >= computedMaxAuthorities) break;
    if (satisfiedSlotKeys.has(slot.key)) continue;

    const candidate = deduped.find(
      (item) => item.matchedSlotKeys.includes(slot.key) && canAdd(item),
    );

    if (candidate) add(candidate);
  }

  if (slots.length === 0) {
    for (const item of deduped) {
      if (selected.length >= computedMaxAuthorities) break;
      if (!canAdd(item)) continue;
      add(item);
    }
  }

  const satisfiedSlots = slots
    .map((slot) => slot.key)
    .filter((slotKey) => satisfiedSlotKeys.has(slotKey));

  const missingRequiredSlots = requiredSlots.filter(
    (slotKey) => !satisfiedSlotKeys.has(slotKey),
  );

  return {
    finalAuthorities: selected.map((item) => ({
      ...item.result,
      rank: item.adjustedRank,
    })),
    scoredAuthorities: selected,
    activeConceptIds: [...activeConceptIds],
    blueprintSlots: slots.map((slot) => slot.key),
    requiredSlots,
    optionalSlots,
    satisfiedSlots,
    missingRequiredSlots,
    blueprintSatisfied: missingRequiredSlots.length === 0,
    selectedSlotMatches,
    discoveredDimensions,
  };
}


export async function selectV517ProductionAuthorities(input: {
  searches: SearchExecution[];
  question: string;
  searchProceduralAuthorities: V517SearchFunction;
  maxAuthorities?: number;
  plannerRelations?: string[];
  situation?: {
    kind?: "incident" | "procedure";
    actor?: string;
    setting?: string;
    action?: string;
    decisionQuestion?: string;
    materialFacts?: string[];
    subQuestions?: string[];
  };
}): Promise<V517SelectionResult> {
  return selectV517AuthorityPack({
    question: input.question,
    searches: input.searches,
    searchProceduralAuthorities: input.searchProceduralAuthorities,
    maxAuthorities: input.maxAuthorities,
    plannerRelations: input.plannerRelations,
    situation: input.situation,
  });
}

function normalizeCandidateCitationLabel(citation: string): string {
  return normalizeWhitespace(citation).replace(
    /^standing order\s+/i,
    "SO ",
  );
}

function citationParentLabel(
  citation: string,
  allowedLabels: string[],
): string | null {
  const normalized = normalizeCandidateCitationLabel(citation);
  const exact = allowedLabels.find(
    (label) => label.toLowerCase() === normalized.toLowerCase(),
  );
  if (exact) return exact;
  // Pinpoints stay intact so the grammar can grade them. Collapsing
  // [SO 300(4)] to [SO 300] hid revoked and nonexistent subdivisions.
  return null;
}

export function normalizeAnswerCitationLabels(input: {
  answerText: string;
  authorities: Array<{ citationLabel: string; sectionContent?: string | null }>;
}): string {
  const allowedLabels = input.authorities.map(
    (authority) => authority.citationLabel,
  );

  return input.answerText.replace(
    /\[([^\]]+)\]/g,
    (match, inner: string) => {
      const trimmed = inner.trim();
      if (!trimmed) return match;
      if (!/[;,]/.test(trimmed)) {
        const parent = citationParentLabel(trimmed, allowedLabels);
        return parent ? `[${parent}]` : match;
      }
      // A comma or semicolon is a grammar joiner. Splitting a pin continuation,
      // an edition phrase, or an appendix clause made the tail an orphan.
      // A bare ruling number beside a standing order is a different instrument
      // and is split, as is an editorial list whose pieces each grade cleanly.
      // A placeholder mixed into the bracket stays whole and fails closed.
      if (/citation\s+not\s+verified/i.test(trimmed)) return match;
      const assessed = assessCitations(`Noted [${trimmed}].`, input.authorities);
      const mentions = assessed.mentions.filter((item) => item.where === "bracket");
      const mixedInstruments = mentions.some((item) => item.kind === "standing_order")
        && mentions.some((item) => item.kind === "speakers_ruling");
      const splitParts = () => {
        const parts = trimmed.split(/[;,]/).map((part) => part.trim()).filter(Boolean);
        // A bare N/M is always a ruling. A bare whole number continues the SO
        // list, so it stays in that list instead of becoming an orphan residue.
        const bareWhole = /^\d+[A-Za-z]*$/;
        const bareRuling = /^\d+\s*\/\s*\d+(?![A-Za-z0-9/])/;
        const soStart = /^(?:standing\s+orders?|s\.?\s*o\.?s?|sos|so)\b/i;
        const srStart = /^(?:(?:speakers?|speaker)'?s?\s+rulings?|rulings?|s\.?\s*r\.?|sr)\b/i;
        const groups: string[][] = [];
        let open: "so" | "sr" | "other" | null = null;
        for (const part of parts) {
          const kind = bareRuling.test(part) || srStart.test(part)
            ? "sr"
            : soStart.test(part)
              ? "so"
              : bareWhole.test(part)
                ? "num"
                : "other";
          if (kind === "num" && open === "so" && groups.length > 0) {
            groups[groups.length - 1].push(part);
            continue;
          }
          const next = kind === "num" ? "other" : kind;
          if (groups.length > 0 && next === open && next !== "other") groups[groups.length - 1].push(part);
          else {
            groups.push([part]);
            open = next;
          }
        }
        const rewritten = groups.map((group) => {
          const text = group.join(", ");
          return `[${citationParentLabel(text, allowedLabels) ?? text}]`;
        });
        return [...new Set(rewritten)].join(" ");
      };
      if (mixedInstruments) {
        // List and count rule (2) list binding: a year after a mixed list binds every member without its own year.
        // Such a list stays whole, so a split never grounds a bound member in a bracket of its own.
        if (mentions.some((item) => item.code === "ungrounded-edition")) return `[${trimmed}]`;
        // [SO 7; SO 8; 48/2] stays as written. A comma list beside a ruling still splits.
        if (trimmed.includes(";") && !trimmed.includes(",")) return `[${trimmed}]`;
        return splitParts();
      }
      const klass = assessed.brackets[0]?.class;
      if (klass && klass !== "not_citation" && klass !== "ungrounded") return `[${trimmed}]`;
      const split = splitParts();
      const again = assessCitations(`Noted ${split}.`, input.authorities);
      const classes = again.brackets.map((bracket) => bracket.class);
      if (classes.length > 1 && classes.every((item) => item === "grounded" || item === "not_citation") && classes.includes("grounded")) {
        return split;
      }
      return `[${trimmed}]`;
    },
  );
}

/** JavaScript whitespace, the set `\s` matches, checked per code unit. */
function isJsWhitespace(code: number): boolean {
  return code === 0x09 || code === 0x0a || code === 0x0b || code === 0x0c || code === 0x0d
    || code === 0x20 || code === 0xa0 || code === 0x1680
    || (code >= 0x2000 && code <= 0x200a)
    || code === 0x2028 || code === 0x2029 || code === 0x202f
    || code === 0x205f || code === 0x3000 || code === 0xfeff;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

const OUTAGE_PUNCT = new Set([0x3a, 0x2013, 0x2014, 0x2d]);

/** Spaces and tabs immediately before a newline. One pass. Same as `/[ \t]+\n/g` replaced with a newline. */
export function withoutHorizontalSpaceBeforeNewline(text: string): string {
  const parts: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) !== 0x0a) continue;
    let end = index;
    while (end > start) {
      const code = text.charCodeAt(end - 1);
      if (code !== 0x20 && code !== 0x09) break;
      end -= 1;
    }
    parts.push(text.slice(start, end), "\n");
    start = index + 1;
  }
  parts.push(text.slice(start));
  return parts.join("");
}

export function normalizeAnswerFormatting(text: string): string {
  const normalized = withoutHorizontalSpaceBeforeNewline(text
    .replace(/^\*\s+/gm, "- ")
    .replace(/^\*\*\s+/gm, "- ")
    .replace(/^\*\s{2,}/gm, "- "))
    .trim();

  const headingMap: Array<[RegExp, string]> = [
    [/^Bottom line\s*:?$/im, "Bottom line:"],
    [/^What this means\s*:?$/im, "What this means:"],
    [/^Your options\s*:?$/im, "Your options:"],
    [/^Risks(?: or)? constraints\s*:?$/im, "Risks or constraints:"],
    [/^Best authorities to inspect(?: or cite)?\s*:?$/im, "Best authorities to inspect or cite:"],
  ];

  return headingMap.reduce(
    (acc, [pattern, replacement]) => acc.replace(pattern, replacement),
    normalized,
  );
}

export function removeEmptyAnswerSections(answerText: string): string {
  const lines = normalizeAnswerFormatting(answerText).split("\n");
  const output: string[] = [];

  for (let index = 0; index < lines.length; ) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!isStructuralHeading(trimmed)) {
      output.push(line);
      index += 1;
      continue;
    }

    let nextHeadingIndex = index + 1;
    while (
      nextHeadingIndex < lines.length &&
      !isStructuralHeading(lines[nextHeadingIndex].trim())
    ) {
      nextHeadingIndex += 1;
    }

    const sectionBody = lines
      .slice(index + 1, nextHeadingIndex)
      .filter((candidate) => candidate.trim().length > 0);

    if (sectionBody.length > 0) {
      output.push(line, ...lines.slice(index + 1, nextHeadingIndex));
    }

    index = nextHeadingIndex;
  }

  return output
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function answerSectionHasContent(
  answerText: string,
  heading: string,
): boolean {
  const normalizedHeading = heading.trim();
  const lines = normalizeAnswerFormatting(answerText).split("\n");
  const headingIndex = lines.findIndex(
    (line) => line.trim() === normalizedHeading,
  );

  if (headingIndex < 0) return false;

  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (isStructuralHeading(trimmed)) break;
    if (trimmed) return true;
  }

  return false;
}

function isDecorativeCitation(inner: string): boolean {
  return /^(?:\.{3}|…+|\.\s+\.\s+\.)$/.test(inner.trim());
}

export function extractInlineCitations(answerText: string): string[] {
  const citations: string[] = [];
  let quote: "double" | "single" | null = null;
  for (let index = 0; index < answerText.length; index += 1) {
    const char = answerText[index] ?? "";
    if (quote) {
      if ((quote === "double" && isDoubleQuoteChar(char)) || (quote === "single" && isSingleQuoteChar(char) && !isInternalApostrophe(answerText, index))) {
        quote = null;
      }
      if (char === "[") {
        const close = answerText.indexOf("]", index);
        if (close > index) {
          const inner = answerText.slice(index + 1, close).trim();
          if (!isDecorativeCitation(inner) && !/^t$/i.test(inner)) citations.push(inner);
          index = close;
        }
      }
      continue;
    }
    if (isDoubleQuoteChar(char)) {
      quote = "double";
      continue;
    }
    if (isSingleQuoteChar(char) && !skipAsApostrophe(answerText, index)) {
      quote = "single";
      continue;
    }
    if (char !== "[") continue;
    const close = answerText.indexOf("]", index);
    if (close < 0) break;
    const inner = answerText.slice(index + 1, close).trim();
    if (inner && !isDecorativeCitation(inner)) citations.push(inner);
    index = close;
  }
  return citations;
}

function looksLikeEmbeddedAuthorityReference(citation: string): boolean {
  const lower = citation.toLowerCase();

  return (
    lower.includes("mentioned in") ||
    lower.includes("referred to in") ||
    lower.includes("cited in")
  );
}

function isCitationAllowed(cited: string, allowedLabels: Set<string>): boolean {
  if (allowedLabels.has(cited)) return true;

  for (const label of allowedLabels) {
    if (
      cited === label ||
      cited.startsWith(`${label}(`) ||
      cited.startsWith(`${label} `) ||
      cited.startsWith(`${label},`) ||
      cited.startsWith(`${label};`) ||
      cited.startsWith(`${label}:`)
    ) {
      return true;
    }
  }

  return false;
}

function citationParts(cited: string): string[] {
  const parts = cited.split(/\s*(?:,|;|\band\b)\s*/).map((part) => part.trim()).filter(Boolean);
  return parts.length > 0 ? parts : [cited];
}

function citationCandidates(prefix: string, part: string): string[] {
  const direct = `${prefix}${part}`.replace(/\s+/g, " ").trim();
  const forms = [direct];
  if (/^(?:standing orders?|s\.?\s*o\.?s?)\s+$/i.test(prefix)) forms.push(`SO ${part}`);
  return forms;
}

/** A bare "(2)" or "(a)" continues the previous label. A bare "2" continues its prefix. */
function citationPartAllowed(part: string, allowedLabels: Set<string>): boolean {
  if (isCitationAllowed(part, allowedLabels)) return true;
  for (const label of allowedLabels) {
    if (citationTokenMatchesLabel(part, label)) return true;
  }
  return false;
}

function citationIsGrounded(
  cited: string,
  allowedLabels: Set<string>,
  allowedForms: Set<string>,
  authorities: Array<{ citationLabel: string; sectionContent?: string }> = [],
): boolean {
  const supplied: Array<{ citationLabel: string; sectionContent?: string }> = authorities.length > 0
    ? authorities
    : [...allowedLabels].map((citationLabel) => ({ citationLabel }));
  const grammarAuthorities = supplied.map((authority) => ({
    citationLabel: authority.citationLabel,
    sectionContent: authority.sectionContent ?? "",
  }));
  const assessment = assessCitations(`Noted [${cited}].`, grammarAuthorities);
  const bracket = assessment.brackets[0];
  if (bracket?.class === "grounded") return true;
  if (bracket && (bracket.class === "ungrounded" || bracket.class === "partial")) {
    const blocking = assessment.mentions.filter((mention) => mention.where === "bracket" && mention.status === "ungrounded");
    const blocks = blocking.some((mention) => mention.code !== "unknown-tree");
    const hasContent = grammarAuthorities.some((authority) => authority.sectionContent !== "");
    if (blocks && blocking.some((mention) => mention.code === "ambiguous-tree")) return false;
    if (blocks && hasContent) {
      const bare = assessCitations(`Noted [${cited}].`, grammarAuthorities.map((authority) => ({ ...authority, sectionContent: "" })));
      const bareBlocking = bare.mentions.filter((mention) => mention.where === "bracket" && mention.status === "ungrounded");
      if (bareBlocking.some((mention) => mention.code !== "unknown-tree")) return false;
    } else if (blocks) return false;
  }
  const normalized = cited
    .replace(/^(?:standing orders?|s\.?\s*o\.?)\s+/i, "SO ")
    .replace(/,?\s*\((?:1[8-9]\d{2}|20\d{2})\s+(?:edition|edn|revision)\)/i, "")
    .replace(/,\s*(?:1[8-9]\d{2}|20\d{2})\s+(?:edition|edn|revision)\b/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const parts = citationParts(normalized);
  let prefix = "";
  let parent = "";
  let sawLabel = false;
  for (const part of parts) {
    if (/^\([0-9a-z]+\)$/i.test(part)) {
      const continued = parent ? citationCandidates("", `${parent}${part}`) : [];
      const ok = continued.some((item) => isCitationAllowed(item, allowedLabels))
        || (parent !== "" && isCitationAllowed(parent, allowedLabels));
      if (!ok) return false;
      continue;
    }
    // A quantity is not a provision only when it continues a label already admitted.
    if (parent !== "" && QUANTITY_CONTINUATION.test(part)) continue;
    if (/^\d+[a-z]*$/i.test(part)) {
      const resolved = citationCandidates(prefix, part).find((item) => isCitationAllowed(item, allowedLabels));
      if (!resolved) return false;
      parent = resolved.replace(/\(.*/, "");
      sawLabel = true;
      continue;
    }
    if (!citationPartAllowed(part, allowedLabels)) return false;
    const head = part.match(/^(.*?\d+[a-z]*)/i);
    parent = (head?.[1] ?? part).replace(/\(.*/, "");
    const lead = part.match(/^(.*?)(?=\d)/);
    prefix = lead?.[1] ?? prefix;
    sawLabel = true;
  }
  if (!sawLabel) return false;
  return mentionSpans(normalized, allowedForms).every((span) => span.admitted && !span.suffix);
}

function stripBracketedCitations(text: string): string {
  return text.replace(/\[[^\]]+\]/g, " ");
}

function normalizeAuthorityMention(text: string): string {
  return text
    .replace(/^standing order\s+/i, "SO ")
    .replace(/^(appendix\s+[a-f]\s+)cl(?:ause)?\.?\s+/i, "$1cl ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// Any Unicode space, newline, thin space, U+202F, or zero-width mark that can sit inside a name.
const WS_CLASS = String.raw`\s\u00a0\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u2060\u3000\ufeff`;
const WS = `[${WS_CLASS}]*`;
const WS1 = `[${WS_CLASS}]+`;
// All or nothing: a short number cannot stop before another digit or a slash, and a longer number is taken whole.
const SO_NUM = String.raw`(?:\d{7,}(?:/\d{1,6})?(?!\d)|\d{1,6}(?![\d/]))[a-z]{0,4}(?:${WS}\(\d{1,4}[a-z]{0,2}\))?`;
const SO_SEP = String.raw`(?:,${WS}(?:and|or)?${WS}|${WS}(?:and|or|through|to|&)${WS}|${WS}[-–—]${WS})`;
// Units, times, and people counts are followers. Procedural nouns are followers only after "or more/fewer/less".
// A word followed by an apostrophe is not a follower: "Members' bills" still names 99.
const UNIT = String.raw`(?:per${WS1}cent|calendar${WS1}days?|working${WS1}days?|sitting${WS1}days?|members?|mps?|people|persons?|speakers?|parties|party|votes?|times?|percent|days?|hours?|hrs?|minutes?|mins?|seconds?|secs|weeks?|months?|years?|noon|am|pm|o'clock)`;
const PROCEDURAL = String.raw`(?:questions?|bills?|motions?|amendments?|readings?)`;
const QUANTITY = String.raw`(?:or${WS1}(?:more|fewer|less)${WS1}(?:${UNIT}|${PROCEDURAL})|${UNIT})(?!['’])`;
const JOINED = String.raw`${SO_SEP}${SO_NUM}(?!${WS1}(?:${QUANTITY}\b|a\.m\.|p\.m\.)|${WS}%)`;
const QUANTITY_CONTINUATION = new RegExp(String.raw`^\d{1,6}[a-z]{0,4}(?:${WS}\(\d{1,4}[a-z]{0,2}\))?${WS1}(?:${QUANTITY}\b|a\.m\.|p\.m\.|%)$`, "i");
const LIST_SPAN = `${SO_NUM}(?:${JOINED})*`;
const PLURAL_INTRO = String.raw`(?:standing${WS1}orders\b|s\.?${WS}o\.?${WS}s\b)`;
const SINGULAR_INTRO = String.raw`(?:standing(?:${WS}-${WS}|${WS1})order\b|s\.?${WS}o\.?(?!\.?${WS}s\b))(?:${WS}no\.?)?`;
// N/M never starts in the middle of a longer number. A fraction after an SO name takes the name with it.
// (?<!\d) does not change a match the all-or-nothing number already takes whole. It stays so a
// shorter alternative cannot resume on the second digit of "12/9".
const RULING_NUM = String.raw`(?<!\d)\d{1,6}\/\d{1,6}(?!\d)`;
const PROVISION_MENTION = String.raw`\b(?:${PLURAL_INTRO}|${SINGULAR_INTRO})${WS}${RULING_NUM}|\b${PLURAL_INTRO}${WS}${LIST_SPAN}|\b${SINGULAR_INTRO}${WS}${SO_NUM}(?:${JOINED})*|\bappendix${WS1}[a-f]${WS1}(?:cl(?:ause)?\.?${WS}\d{1,6}[a-z]{0,4}|(?:table|part)${WS1}\d{1,6}${WS1}row${WS1}\d{1,6}|note)\b|\bspeaker(?:'s|’s|s'|s’|s)?${WS1}rulings?${WS}${RULING_NUM}|\bs\.?${WS}r\.?${WS}${RULING_NUM}|\b${RULING_NUM}\b`;

let provisionPattern: RegExp | undefined;
function answerMentionPattern(): RegExp {
  provisionPattern ??= new RegExp(PROVISION_MENTION, "gi");
  provisionPattern.lastIndex = 0;
  return provisionPattern;
}

function allowedProvisionForms(label: string): string[] {
  const flat = label.replace(new RegExp(`[${WS_CLASS}]+`, "g"), " ").trim();
  const forms = new Set<string>([normalizeAuthorityMention(flat), flat.toLowerCase()]);
  const ruling = flat.match(/^(?:s\.?\s*r\.?|speakers?'?\s+rulings?)\s*(\d+\/\d+)$/i);
  if (ruling) {
    forms.add(ruling[1]);
    forms.add(`sr ${ruling[1]}`);
  }
  const bare = flat.match(/^(\d+\/\d+)$/);
  if (bare) forms.add(bare[1]);
  const standing = flat.match(/^(?:standing\s+orders?|s\.?\s*o\.?|so)\s*(\d+[a-z]*)$/i);
  if (standing) forms.add(`so ${standing[1].toLowerCase()}`);
  return [...forms];
}

/** Whole tokens. A ruling N/M stays N/M and never collapses to N. A huge range fails closed. */
function standingTokens(mention: string): string[] | null {
  const body = mention.replace(new RegExp(`^(?:${PLURAL_INTRO}|${SINGULAR_INTRO})${WS}`, "i"), "");
  const number = new RegExp(SO_NUM, "gi");
  const found = [...body.matchAll(number)];
  if (found.length === 0) return null;
  const tokens: string[] = [];
  for (let index = 0; index < found.length; index += 1) {
    const token = found[index][0].replace(new RegExp(`[${WS_CLASS}]+`, "g"), "").toLowerCase();
    if (index > 0) {
      const between = body.slice((found[index - 1].index ?? 0) + found[index - 1][0].length, found[index].index);
      if (/(?:to|through|[-–—])/i.test(between)) {
        const start = Number(found[index - 1][0]);
        const end = Number(found[index][0]);
        if (!Number.isInteger(start) || !Number.isInteger(end) || end < start || end - start > 100) return null;
        tokens.pop();
        for (let value = start; value <= end; value += 1) tokens.push(String(value));
        continue;
      }
    }
    tokens.push(token);
  }
  return tokens;
}

function tokenAdmitted(token: string, allowed: Set<string>): boolean {
  const parent = token.replace(/\(\d+[a-z]*\)$/i, "");
  return [token, parent].some((item) => allowed.has(item) || allowed.has(`so ${item}`) || allowed.has(`sr ${item}`));
}

function mentionIsAdmitted(mention: string, allowed: Set<string>): boolean {
  const flat = mention.replace(new RegExp(`[${WS_CLASS}]+`, "g"), " ").trim();
  const ruling = flat.match(/(?<!\d)\d{1,6}\/\d{1,6}(?!\d)/);
  // A long standing-order spelling of a fraction is never that order. Only the short
  // "SO N/M" and "S.O. N/M" spellings can be an admitted ruling.
  if (ruling && /^(?:standing orders?|s\.?\s*o\.?s)\b/i.test(flat)) return false;
  if (ruling && /^(?:s\.?\s*o\.?|so)\b/i.test(flat)) {
    const whole = ruling[0];
    return allowed.has(whole) || allowed.has(`sr ${whole}`) || allowed.has(`so ${whole}`);
  }
  if (ruling && /rulings?|s\.?\s*r\.?|^\d+\/\d+$/i.test(flat)) {
    const whole = ruling[0];
    return allowed.has(whole) || allowed.has(`sr ${whole}`);
  }
  if (/^appendix\b/i.test(mention.trim())) return allowed.has(normalizeAuthorityMention(mention));
  const tokens = standingTokens(mention);
  if (!tokens || tokens.length === 0) return false;
  return tokens.every((token) => tokenAdmitted(token, allowed));
}

function maskBrackets(text: string): string {
  return text.replace(/\[[^\]]*\]/g, (span) => "\u0000".repeat(span.length));
}

type MentionSpan = { start: number; end: number; mention: string; admitted: boolean; suffix: boolean };

/** The check and the rewrite read these spans, so they cannot disagree. */
function mentionSpans(text: string, allowed: Set<string>): MentionSpan[] {
  const masked = maskBrackets(text);
  const suffix = new RegExp(`^${WS}\\(referred to in\\b[^)]*;${WS}not retrieved\\)`, "i");
  const spans: MentionSpan[] = [];
  let coveredUntil = 0;
  for (const match of masked.matchAll(answerMentionPattern())) {
    const start = match.index ?? 0;
    if (start < coveredUntil) continue;
    const mention = match[0];
    const admitted = mentionIsAdmitted(mention, allowed);
    let end = start + mention.length;
    const trailed = text.slice(end).match(suffix);
    if (trailed) end += trailed[0].length;
    spans.push({
      start,
      end,
      mention,
      admitted,
      suffix: Boolean(trailed),
    });
    coveredUntil = end;
  }
  return spans;
}

function allowedSet(authorities: Array<{ citationLabel: string }>): Set<string> {
  return new Set(authorities.flatMap((authority) => allowedProvisionForms(authority.citationLabel)));
}

export function validateAnswerAuthorityMentions(input: {
  answerText: string;
  authorities: Array<{ citationLabel: string }>;
}): { ok: true } | { ok: false; invalidAuthorityMentions: string[] } {
  const allowed = allowedSet(input.authorities);
  const invalid = mentionSpans(input.answerText, allowed)
    .filter((span) => !span.admitted || span.suffix)
    .map((span) => span.mention.replace(new RegExp(`[${WS_CLASS}]+`, "g"), " ").trim());
  if (invalid.length > 0) return { ok: false, invalidAuthorityMentions: [...new Set(invalid)] };
  return { ok: true };
}

const OPEN_TAIL = new RegExp(`^${WS}(?:et${WS}seq\\.?|ff\\.?|and${WS}following)(?![A-Za-z])`, "i");
// The same tail, matched in place at a position (sticky), so no copy of the rest of the text is made per mention.
const OPEN_TAIL_AT = new RegExp(OPEN_TAIL.source.replace(/^\^/, ""), "iy");

function startsSentence(before: string): boolean {
  const line = before.slice(before.lastIndexOf("\n") + 1);
  const lead = line.replace(/[\s"'“”‘’(\[]+$/u, "");
  return lead.length === 0 || /[.!?]$/.test(lead);
}

/** A plural list is one mention. Replace each missing number on its own, and do not leave the list word in front of a placeholder. */
function rewriteUnadmittedList(mention: string, allowed: Set<string>, lead: string): string | null {
  const found = [...mention.matchAll(new RegExp(SO_NUM, "gi"))];
  if (found.length < 2 || /(?:to|through|[-–—])/i.test(mention)) return null;
  let cursor = 0;
  let out = "";
  let replaced = 0;
  for (const match of found) {
    const start = match.index ?? 0;
    const raw = match[0];
    const token = raw.replace(new RegExp(`[${WS_CLASS}]+`, "g"), "").toLowerCase();
    out += mention.slice(cursor, start);
    if (tokenAdmitted(token, allowed)) out += raw;
    else {
      const shaped = provisionPlaceholder(lead + out, mention.slice(start + raw.length));
      if (shaped.consumeBefore > 0) out = out.slice(0, -shaped.consumeBefore);
      out += shaped.text;
      replaced += 1;
    }
    cursor = start + raw.length;
  }
  out += mention.slice(cursor);
  if (replaced === 0) return null;
  if (replaced === found.length) {
    out = out.replace(new RegExp(`^(?:${PLURAL_INTRO}|${SINGULAR_INTRO})${WS}`, "i"), "");
    if (startsSentence(lead)) out = out.replace(/^a provision/, "A provision");
  }
  return out;
}

// How much of the rewritten text before a mention the rewrite keeps to read: far more than the 80 characters
// the placeholder and the 64 the sentence-start check look at.
const REWRITE_TAIL = 4096;

export function rewriteForbiddenAuthorityMentions(input: {
  answerText: string;
  authorities: Array<{ citationLabel: string }>;
}): {
  rewrittenText: string;
  removedMentions: string[];
} {
  const allowed = allowedSet(input.authorities);
  const spans = mentionSpans(input.answerText, allowed).filter((span) => !span.admitted || span.suffix);
  if (spans.length === 0) return { rewrittenText: input.answerText, removedMentions: [] };
  const removed: string[] = [];
  let cursor = 0;
  // The output is kept as parts plus a bounded tail. The placeholder and list rewrites read only the end of the
  // text before a mention, and reading the end of one growing string re-copies it per mention (quadratic).
  const parts: string[] = [];
  let tail = "";
  const push = (text: string) => {
    if (!text) return;
    parts.push(text);
    tail = (tail + text).slice(-REWRITE_TAIL);
  };
  const drop = (count: number) => {
    let left = count;
    while (left > 0 && parts.length > 0) {
      const last = parts[parts.length - 1];
      if (last.length <= left) {
        parts.pop();
        left -= last.length;
      } else {
        parts[parts.length - 1] = last.slice(0, last.length - left);
        left = 0;
      }
    }
    tail = tail.slice(0, Math.max(0, tail.length - count));
  };
  for (const span of spans) {
    push(input.answerText.slice(cursor, span.start));
    let consumed = 0;
    if (span.admitted) push(span.mention);
    else {
      const listed = rewriteUnadmittedList(span.mention, allowed, tail);
      if (listed !== null) push(listed);
      else {
        const shaped = provisionPlaceholder(tail, input.answerText.slice(span.end, span.end + 8));
        if (shaped.consumeBefore > 0) drop(shaped.consumeBefore);
        push(shaped.text);
        consumed = shaped.consumeAfter;
      }
    }
    removed.push(span.mention.replace(new RegExp(`[${WS_CLASS}]+`, "g"), " ").trim());
    OPEN_TAIL_AT.lastIndex = span.end + consumed;
    const openTail = OPEN_TAIL_AT.exec(input.answerText);
    cursor = span.end + consumed + (openTail?.[0].length ?? 0);
  }
  push(input.answerText.slice(cursor));
  return { rewrittenText: parts.join(""), removedMentions: [...new Set(removed)] };
}

export function validateAnswerCitations(input: {
  answerText: string;
  authorities: Array<{ citationLabel: string; sectionContent?: string }>;
}): { ok: true } | { ok: false; invalidCitations: string[] } {
  const cited = extractInlineCitations(input.answerText);
  if (cited.length === 0) {
    return { ok: true };
  }

  const allowedLabels = new Set(
    input.authorities.map((authority) => authority.citationLabel),
  );
  const allowedForms = allowedSet(input.authorities);

  const invalidCitations = [
    ...new Set(
      cited.filter(
        (citation) =>
          !citationIsGrounded(citation, allowedLabels, allowedForms, input.authorities) ||
          looksLikeEmbeddedAuthorityReference(citation),
      ),
    ),
  ];

  if (invalidCitations.length > 0) {
    return {
      ok: false,
      invalidCitations,
    };
  }

  return { ok: true };
}

export function isStructuralHeading(line: string): boolean {
  return [
    "Bottom line:",
    "What this means:",
    "Your options:",
    "Risks or constraints:",
    "Best authorities to inspect or cite:",
  ].includes(line.trim());
}

function isSubstantiveSection(section: string | null): boolean {
  return (
    section === "Bottom line:" ||
    section === "What this means:" ||
    section === "Your options:" ||
    section === "Risks or constraints:"
  );
}

/** A failing range of an admitted instrument stays so the route can placeholder it. An unadmitted range, a date, other junk, or a semicolon or marker residue does not. */
function failingRangeStays(cited: string, authorities: Array<{ citationLabel: string; sectionContent?: string }>): boolean {
  if (!isNumberRangeBracket(cited)) return false;
  const assessed = assessCitations(`Noted [${cited}].`, authorities.map((authority) => ({
    citationLabel: authority.citationLabel,
    sectionContent: authority.sectionContent ?? "",
  })));
  const codes = assessed.ruleCodes.parts;
  if (codes.includes("ungrounded-not-admitted")) return false;
  // A range bracket naming an authority Open Order does not hold is not an admitted range either.
  if (codes.includes("ungrounded-not-held")) return false;
  if (codes.every((code) => code === "ungrounded-residue" || code === "quantity" || code === "neutral")) return false;
  const residueRefs = assessed.mentions
    .filter((mention) => mention.where === "bracket" && mention.code === "ungrounded-residue")
    .map((mention) => mention.ref);
  if (residueRefs.some((ref) => /oo-route-placeholder/i.test(ref))) return false;
  if (cited.includes(";") && residueRefs.length > 0) return false;
  return codes.some((code) => code.startsWith("ungrounded-") || code.startsWith("deferred") || code === "unknown-tree" || code === "ambiguous-tree");
}

function lineHasAllowedCitation(
  line: string,
  allowedLabels: Set<string>,
  allowedForms: Set<string>,
  lineOffset: number,
  placeholderSpans: PlaceholderSpan[],
  placeholderToken?: string,
  authorities: Array<{ citationLabel: string; sectionContent?: string }> = [],
): boolean {
  const matches = [...line.matchAll(/\[[^\]]+\]/g)];
  if (matches.length === 0) return false;
  const tokenBracket = placeholderToken ? `[${placeholderToken}]` : "";
  return matches.every((match) => {
    const bracket = match[0] ?? "";
    const cited = bracket.slice(1, -1).trim();
    const at = lineOffset + (match.index ?? 0);
    const position = placeholderSpans.some((span) => span.start === at && span.end === at + bracket.length);
    const recorded = position && (placeholderToken ? bracket === tokenBracket : bracket === PLACEHOLDER_BRACKET);
    if (isDecorativeCitation(cited) || (cited.trim().toLowerCase() === "t" && quoteWrapsBracket(line, match.index ?? 0))) return true;
    return recorded || citationIsGrounded(cited, allowedLabels, allowedForms, authorities) || failingRangeStays(cited, authorities);
  });
}

function authorityGloss(line: string): string {
  return line.trim().replace(/^-\s*/, "").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * A Best authorities entry is a pointer only when it is citation-led and the
 * gloss is a short label. A procedural sentence in that list is a claim.
 */
function isBestAuthorityPointer(line: string): boolean {
  const trimmed = line.trim();
  if (!/^-\s*\[[^\]]+\]/.test(trimmed)) return false;
  const gloss = authorityGloss(trimmed);
  if (!gloss) return true;
  if (/[.?!]/.test(gloss) || /[,;:]/.test(gloss)) return false;
  if (/["“”«»„‟]|(?:^|\s)['‘’]\S/.test(gloss)) return false;
  if (/\b(?:may|must|shall|cannot|decides?|overrides?|requires?)\b/i.test(gloss)) return false;
  return gloss.split(" ").length <= 8;
}

/** Lines that must take the Bottom line's citation and entailment checks. */
export function lineRequiresClaimVerification(section: string | null, line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || isStructuralHeading(trimmed)) return false;
  if (section === "Best authorities to inspect or cite:") return !isBestAuthorityPointer(trimmed);
  return section === null || isSubstantiveSection(section);
}

function lineCarriesPlaceholder(line: string, placeholderToken?: string): boolean {
  if (line.includes(PLACEHOLDER_BRACKET)) return true;
  return Boolean(placeholderToken) && line.includes(`[${placeholderToken}]`);
}

function mentionMatchesAdmittedLabel(mention: { ref: string; cpk: string | null }, label: string): boolean {
  const cpk = mention.cpk ?? "";
  const ref = mention.ref;
  if (cpk === label || ref === label) return true;
  if (cpk === `R ${label}` || ref === `SR ${label}` || ref === `R ${label}`) return true;
  return cpk.startsWith(`${label}(`);
}

/** A grounded mention is attachable only when the prose stops at that label. "SO 12.9" is not SO 12. */
function mentionIsComplete(line: string, end: number): boolean {
  return !/^\.\d/.test(line.slice(end));
}

/** An ungrounded mention blocks a label only when that mention could be read as the label. */
function mentionBlocksLabel(
  line: string,
  mention: { ref: string; cpk: string | null; start: number; end: number },
  label: string,
): boolean {
  if (mentionMatchesAdmittedLabel(mention, label)) return true;
  const span = line.slice(mention.start, mention.end);
  if (/^SO /i.test(label)) {
    const number = label.slice(3).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:standing\\s+orders?|s\\.?\\s*o\\.?|\\bso)\\s+${number}\\b`, "i").test(span);
  }
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<!\\d)${escaped}(?!\\d)`, "i").test(span);
}

/** "Standing Orders 124 to 131", not a pin range such as SO 55(2)-(4). A dash may have a space on either side, or none. */
function isStandingOrderNumberRange(span: string): boolean {
  if (/\([^)]*\)/.test(span)) return false;
  return /\b(?:standing\s+orders?|s\.?\s*o\.?|so)\b/i.test(span)
    && /\d+(?:\s+(?:to|through)\s+|\s*[-–—]\s*)(?:(?:standing\s+orders?|s\.?\s*o\.?|so)\s*)?\d+/i.test(span);
}

/** A mention names a label when its key is that label, including a neutral instrument title such as "Standing Orders 2026". */
function mentionIsLabel(mention: { cpk: string | null; ref: string }, label: string): boolean {
  if (mention.cpk === label || mention.ref === label) return true;
  const title = /^standing\s+orders\s+(\d{4})$/i.exec(mention.ref.trim());
  return title !== null && label === `SO ${title[1]}`;
}

/** "SO 125..131" grounds every number in the run, including the end that was written without its own prefix. */
function labelInGroundedRun(mention: { status: string; ref: string }, label: string): boolean {
  if (mention.status !== "grounded") return false;
  const run = /^SO (\d+)\.\.(\d+)$/.exec(mention.ref);
  const number = /^SO (\d+)$/.exec(label);
  if (!run || !number) return false;
  const value = Number(number[1]);
  return value >= Number(run[1]) && value <= Number(run[2]);
}

function labelsGrammarAllows(
  line: string,
  allowedLabels: Set<string>,
  authorities: Array<{ citationLabel: string; sectionContent?: string }>,
  placeholderToken?: string,
): string[] {
  if (lineCarriesPlaceholder(line, placeholderToken)) return [];
  const assessed = assessCitations(line, authorities.map((authority) => ({
    citationLabel: authority.citationLabel,
    sectionContent: authority.sectionContent ?? "",
  })));
  const prose = assessed.mentions.filter((mention) => mention.where === "prose");
  const ungrounded = prose.filter((mention) => mention.status === "ungrounded");
  const groups = new Map<string, typeof prose>();
  for (const mention of prose) {
    const key = `${mention.start}:${mention.end}`;
    const group = groups.get(key) ?? [];
    group.push(mention);
    groups.set(key, group);
  }
  const consumedSpans = new Set<string>();
  const blockedLabels = new Set<string>();
  const attached: string[] = [];
  for (const [key, group] of groups) {
    const sample = group[0];
    if (!sample) continue;
    const span = line.slice(sample.start, sample.end).trim();
    if (!isStandingOrderNumberRange(span)) continue;
    consumedSpans.add(key);
    if (group.every((mention) => mention.status === "grounded")) attached.push(span);
  }
  // A written range credits an endpoint only when every endpoint resolves.
  // "to" and "through" stay word separators. A dash may sit against either number.
  const resolved = (label: string) => {
    if (ungrounded.some((mention) => mentionIsLabel(mention, label))) return false;
    return prose.some((mention) =>
      (mention.status === "grounded" && mentionIsLabel(mention, label)) || labelInGroundedRun(mention, label));
  };
  for (const match of line.matchAll(/\b(?:standing\s+orders?|s\.?\s*o\.?|so)\s+(\d+)(\s+(?:to|through)\s+|\s*[-–—]\s*)((?:standing\s+orders?|s\.?\s*o\.?|so)\s+)?(\d+)\b/gi)) {
    const separator = match[2] ?? "";
    const secondPrefix = match[3] ?? "";
    // "SO 39- 40" (a space only after the dash, no second prefix) is the start pin on main.
    // "SO 12—2 members" is a count after an em dash, not a range.
    const spaceOnlyAfter = /^[-–—]\s+$/.test(separator) && secondPrefix === "";
    const emDashCount = separator === "\u2014" && secondPrefix === "";
    if (spaceOnlyAfter || emDashCount) continue;
    const startLabel = `SO ${match[1]}`;
    const endLabel = `SO ${match[4]}`;
    if (!resolved(startLabel) || !resolved(endLabel)) {
      blockedLabels.add(startLabel);
      blockedLabels.add(endLabel);
    }
  }
  const named = admittedLabelsNamedIn(line, allowedLabels);
  for (const label of named) {
    if (blockedLabels.has(label)) continue;
    if (ungrounded.some((mention) => mentionBlocksLabel(line, mention, label))) continue;
    const match = prose.find((mention) =>
      mention.status === "grounded"
      && mentionIsComplete(line, mention.end)
      && mentionMatchesAdmittedLabel(mention, label)
      && !consumedSpans.has(`${mention.start}:${mention.end}`));
    if (match) attached.push(label);
  }
  return attached;
}

function bareCitation(inner: string): boolean {
  if (/\b(?:and|or|the|may|must|speaker|decides|applies|apply|house)\b/i.test(inner)) return false;
  return /^(?:standing\s+orders?|s\.?\s*o\.?|so|speakers?'?\s+rulings?|s\.?\s*r\.?|sr|appendix)\s+[\d/().a-z-]+$/i.test(inner)
    || /^\d+\s*\/\s*\d+$/.test(inner);
}

function unclosedBracketHasTrailingProse(line: string): boolean {
  const open = line.lastIndexOf("[");
  if (open < 0 || line.indexOf("]", open) >= 0) return false;
  if (line.lastIndexOf("[", open - 1) >= 0) return true;
  const inner = line.slice(open + 1).trim();
  return inner.length > 0 && !bareCitation(inner);
}

function closeDanglingBracket(line: string): string {
  const open = line.lastIndexOf("[");
  if (open < 0 || line.indexOf("]", open) >= 0) return line;
  if (line.lastIndexOf("[", open - 1) >= 0) return line;
  const inner = line.slice(open + 1).trim();
  if (!inner || /[\n[]/.test(inner) || !bareCitation(inner)) return line;
  return `${line.slice(0, open)}[${inner}]`;
}

function markerOutsideBrackets(line: string): boolean {
  return /oo-route-placeholder/i.test(line.replace(/\[[^\]]*\]/g, " "));
}

function keepOrRemoveSubstantiveLine(
  rawLine: string,
  line: string,
  trimmed: string,
  allowedLabels: Set<string>,
  allowedForms: Set<string>,
  lineOffset: number,
  placeholderSpans: PlaceholderSpan[],
  placeholderToken?: string,
  attachNamed = true,
  authorities: Array<{ citationLabel: string; sectionContent?: string }> = [],
  part3 = false,
): { keep: string } | { removeCode: ClaimRemovalCode } {
  const closed = closeDanglingBracket(line);
  const closedTrimmed = closed.trim();
  if (unclosedBracketHasTrailingProse(line)) return { removeCode: "citation_not_admitted" };
  // A line carrying the model doubt note ([unverified], [citation needed]) is never counted as supported.
  if (hasDoubtMarker(closed)) return { removeCode: "citation_not_admitted" };
  if (lineHasAllowedCitation(closed, allowedLabels, allowedForms, lineOffset, placeholderSpans, placeholderToken, authorities)) {
    if (markerOutsideBrackets(closed)) return { removeCode: "citation_not_admitted" };
    return { keep: closed };
  }
  const citations = extractInlineCitations(closedTrimmed).filter((citation) =>
    !/^citation not verified$/i.test(citation) && citation !== placeholderToken);
  const named = attachNamed && citations.length === 0
    ? labelsGrammarAllows(closedTrimmed, allowedLabels, authorities, placeholderToken)
    : [];
  if (named.length > 0 && markerOutsideBrackets(closed)) return { removeCode: "citation_not_admitted" };
  if (named.length > 0) return { keep: `${closed} ${named.map((label) => `[${label}]`).join(" ")}` };
  if (part3 && extractInlineCitations(closedTrimmed).length === 0) {
    const prose = explicitAdmittedProseCitation(closedTrimmed, allowedLabels, allowedForms);
    if (prose) return prose;
  }
  return { removeCode: claimRemovalCode(trimmed, allowedLabels) };
}

/** An explicit "Standing Order 387(1)" or "SO 387" names that admitted order, pin included. An unadmitted name does not. */
function explicitAdmittedProseCitation(
  line: string,
  allowedLabels: Set<string>,
  allowedForms: Set<string>,
): { keep: string } | { removeCode: ClaimRemovalCode } | null {
  const spans = mentionSpans(line, allowedForms).filter((span) =>
    /^(?:standing\s+orders?|s\.?\s*o\.?|so|speakers?'?\s+rulings?|s\.?\s*r\.?)\b/i.test(span.mention.trim())
    || /^\d+\s*\/\s*\d+$/.test(span.mention.trim()),
  );
  if (spans.length === 0) return null;
  if (spans.some((span) => !span.admitted || span.suffix)) return { removeCode: "citation_not_admitted" };
  const named = admittedLabelsNamedIn(line, allowedLabels);
  if (named.length === 0) return { removeCode: "citation_not_admitted" };
  return { keep: `${line} ${named.map((label) => `[${label}]`).join(" ")}` };
}

type GlossSource = { citationLabel: string; heading?: string | null; path?: string[] };

function officialAuthorityGloss(authority: GlossSource): string | null {
  const heading = authority.heading?.trim();
  if (heading) return heading;
  const last = authority.path?.[authority.path.length - 1]?.trim();
  return last || null;
}

/** Replace model glosses with the cited section heading. One bullet per label. */
export function rewriteBestAuthorityBullet(
  line: string,
  authorities: readonly GlossSource[],
): { lines: string[]; replaced: boolean } | null {
  const trimmed = line.trim();
  if (!/^-\s*\[[^\]]+\]/.test(trimmed)) return null;
  const tokens = citationTokensInBrackets(trimmed);
  if (tokens.length === 0) return null;
  const rendered: string[] = [];
  for (const token of tokens) {
    const match = authorities.find((authority) => citationTokenMatchesLabel(token, authority.citationLabel));
    const gloss = match ? officialAuthorityGloss(match) : null;
    if (!match || !gloss) return null;
    rendered.push(`- [${emissionLabel(match.citationLabel)}] ${gloss}`); // SR cue on gloss lines
  }
  return { lines: rendered, replaced: rendered.join("\n") !== trimmed };
}

/** Sentences, then a trailing clause after the last citation. Uncited pieces are dropped. */
function verificationUnits(line: string): Array<{ text: string; drop: boolean }> {
  const sentences = splitSentences(line);
  if (sentences.length <= 1) {
    const trailing = splitTrailingClause(line);
    if (!trailing.dropped) return [{ text: line, drop: false }];
    return [
      { text: trailing.kept, drop: false },
      { text: trailing.dropped, drop: true },
    ];
  }
  let seenCitation = false;
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const sentence of sentences) {
    const trailing = splitTrailingClause(sentence);
    const cited = extractInlineCitations(trailing.kept).length > 0;
    if (!seenCitation || cited) {
      kept.push(trailing.kept);
      if (cited) seenCitation = true;
    } else {
      dropped.push(trailing.kept);
    }
    if (trailing.dropped) dropped.push(trailing.dropped);
  }
  const units: Array<{ text: string; drop: boolean }> = [];
  if (kept.length > 0) units.push({ text: kept.join(" "), drop: false });
  for (const text of dropped) units.push({ text, drop: true });
  return units.length > 0 ? units : [{ text: line, drop: false }];
}

export function splitSentences(line: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let quote: "double" | "single" | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? "";
    if (quote) {
      if ((quote === "double" && isDoubleQuoteChar(char)) || (quote === "single" && isSingleQuoteChar(char) && !isInternalApostrophe(line, index))) {
        quote = null;
      }
      continue;
    }
    if (char === "[") {
      depth += 1;
      continue;
    }
    if (char === "]" && depth > 0) {
      depth -= 1;
      continue;
    }
    if (depth > 0) continue;
    if (isDoubleQuoteChar(char)) {
      quote = "double";
      continue;
    }
    if (isSingleQuoteChar(char) && !skipAsApostrophe(line, index)) {
      quote = "single";
      continue;
    }
    if (!/[.?!]/.test(char)) continue;
    const rest = line.slice(index + 1);
    if (!/^\s+[A-Za-z0-9]/.test(rest)) continue;
    parts.push(line.slice(start, index + 1).trim());
    start = index + 1;
    while (line[start] === " ") start += 1;
  }
  const tail = line.slice(start).trim();
  if (tail) parts.push(tail);
  return parts.length > 0 ? parts : [line.trim()].filter(Boolean);
}

function splitTrailingClause(sentence: string): { kept: string; dropped: string | null } {
  const last = sentence.lastIndexOf("]");
  if (last < 0) return { kept: sentence, dropped: null };
  const after = sentence.slice(last + 1);
  if (/^\s*;\s*not retrieved\b/i.test(after)) return { kept: sentence, dropped: null };
  const match = /^(?:,\s*(?:and|but|so|or|which|although|though|unless|while|whereas)\b|;|\s*[—–]|:)\s*([\s\S]+)$/i.exec(after);
  if (!match) return { kept: sentence, dropped: null };
  const words = match[1].trim().split(/\s+/).filter(Boolean);
  if (words.length < 3) return { kept: sentence, dropped: null };
  return { kept: sentence.slice(0, last + 1).trim(), dropped: after.trim() };
}

export type ClaimRemovalCode =
  | "no_citation"
  | "citation_not_admitted"
  | "unsupported_by_passage"
  | "omitted_source_qualification"
  | "unmapped_citation"
  | "gloss_replaced"
  | "unverified_count";

function stripModelCrossReferenceSuffixes(line: string): string {
  return line.replace(/\(\s*referred to in\b[^)]*;\s*not retrieved\s*\)/gi, " ");
}

/** Full "Standing Order N" or uppercase "SO N". Never the word "so", and never a bare fraction. */
function admittedLabelsNamedIn(line: string, allowedLabels: Set<string>): string[] {
  const allowed = allowedSet([...allowedLabels].map((citationLabel) => ({ citationLabel })));
  const visible = stripModelCrossReferenceSuffixes(line);
  const found: string[] = [];
  for (const span of mentionSpans(visible, allowed)) {
    if (!span.admitted || !/^(?:Standing Orders?|SO|S\.O\.s?|Speakers?'? ruling|SR)\b/.test(span.mention)) continue;
    const tokens = standingTokens(span.mention) ?? [];
    const ruling = span.mention.match(/(?<!\d)\d{1,6}\/\d{1,6}(?!\d)/)?.[0] ?? "";
    for (const label of allowedLabels) {
      const forms = new Set(allowedProvisionForms(label));
      const hit = tokens.some((token) => tokenAdmitted(token, forms))
        || (ruling !== "" && (forms.has(ruling) || forms.has(`sr ${ruling}`)));
      if (hit && !found.includes(label)) found.push(label);
    }
  }
  return found;
}

/**
 * Count gloss rule: a citation whose every label is admitted and whose only failing part is a count gloss,
 * such as "SO 1 (20 members)", failed the count check, not admission. A label that is not admitted keeps
 * the citation a citation_not_admitted failure. A percentage, a slash fraction, a clock time or an open-ended
 * count ("2 or more members") is not a count gloss, so such a citation also keeps citation_not_admitted.
 */
const NOT_A_COUNT_GLOSS = new RegExp([
  String.raw`%`,
  String.raw`\bper\s*cent\b`,
  String.raw`\d\s*\/\s*\d`,
  String.raw`\b(?:a|p)\.?m\b\.?`,
  String.raw`\bo(?:\u0027|\u2019|\s)?\s*clock\b`,
  String.raw`\bnoon\b`,
  String.raw`\bmidnight\b`,
  String.raw`\bor\s+(?:more|fewer|less|over|under|above|below)\b`,
].join("|"), "i");

function failsOnlyOnCountGloss(citation: string, authorities: Array<{ citationLabel: string; sectionContent: string }>): boolean {
  const parts = assessCitations(`Noted [${citation}].`, authorities).mentions
    .filter((mention) => mention.where === "bracket" && mention.status !== "not_citation");
  const counts = parts.filter((mention) => mention.kind === "quantity");
  const labels = parts.filter((mention) => mention.kind !== "quantity");
  return counts.length > 0 && labels.length > 0
    && !NOT_A_COUNT_GLOSS.test(citation)
    && counts.every((mention) => mention.status === "ungrounded")
    && labels.every((mention) => mention.status === "grounded");
}

export function claimRemovalCode(line: string, allowedLabels: Set<string>): ClaimRemovalCode {
  const citations = extractInlineCitations(line);
  if (citations.length === 0) return "no_citation";
  const authorities = [...allowedLabels].map((citationLabel) => ({ citationLabel, sectionContent: "" }));
  const failing = citations.filter((citation) => !citationIsGrounded(citation, allowedLabels, allowedSet(authorities), authorities));
  if (failing.length > 0) {
    // Count-only bracket rule: a line dropped only for count brackets with no label ("[40 working days]") says so,
    // and so does a line whose admitted labels failed only on their count gloss.
    return failing.every((citation) => isCountOnlyBracket(citation) || failsOnlyOnCountGloss(citation, authorities))
      ? "unverified_count"
      : "citation_not_admitted";
  }
  return "no_citation";
}

export function pruneValidatedAnswerContent(input: {
  answerText: string;
  authorities: Array<{ citationLabel: string; heading?: string | null; path?: string[]; sectionContent?: string }>;
  placeholderSpans?: PlaceholderSpan[];
  placeholderToken?: string;
  /** Part 3 may treat an explicit prose citation of an admitted source as that sentence's citation. */
  part3?: boolean;
}): {
  prunedText: string;
  removedLines: string[];
  removalCodes: ClaimRemovalCode[];
} {
  const allowedLabels = new Set(
    input.authorities.map((authority) => authority.citationLabel),
  );
  const allowedForms = allowedSet(input.authorities);
  const placeholderSpans = input.placeholderSpans ?? [];
  const source = placeholderSpans.length > 0 ? input.answerText : normalizeAnswerFormatting(input.answerText);
  const lines = source.split("\n");
  const kept: string[] = [];
  const removedLines: string[] = [];
  const removalCodes: ClaimRemovalCode[] = [];
  let currentSection: string | null = null;
  let lineOffset = 0;

  for (const rawLine of lines) {
    const line = rawLine.trimRight();
    const trimmed = line.trim();

    if (!trimmed) {
      kept.push("");
      lineOffset += rawLine.length + 1;
      continue;
    }

    if (isStructuralHeading(trimmed)) {
      currentSection = trimmed;
      kept.push(trimmed);
      lineOffset += rawLine.length + 1;
      continue;
    }

    // A short citation pointer is not a claim. Every other sentence — including
    // prose before "Bottom line:" and a loose authority-list bullet — takes the
    // same citation gate as a Bottom line. An uncited sentence is removed, which
    // downgrades an otherwise supported answer.
    if (currentSection === "Best authorities to inspect or cite:" && /^-\s*\[[^\]]+\]/.test(trimmed)) {
      const rewritten = rewriteBestAuthorityBullet(trimmed, input.authorities);
      if (rewritten) {
        kept.push(...rewritten.lines);
        if (rewritten.replaced) removalCodes.push("gloss_replaced");
      } else {
        const decision = keepOrRemoveSubstantiveLine(
          rawLine, line, trimmed, allowedLabels, allowedForms, lineOffset, placeholderSpans,
          input.placeholderToken,
          false,
          input.authorities,
          input.part3 === true,
        );
        if ("keep" in decision) kept.push(decision.keep);
        else {
          removedLines.push(line);
          removalCodes.push(decision.removeCode);
        }
      }
    } else if (lineRequiresClaimVerification(currentSection, trimmed)) {
      const units = verificationUnits(trimmed);
      for (const unit of units) {
        if (unit.drop) {
          removedLines.push(unit.text);
          removalCodes.push("no_citation");
          continue;
        }
        const within = rawLine.indexOf(unit.text);
        const decision = keepOrRemoveSubstantiveLine(
          unit.text,
          unit.text,
          unit.text,
          allowedLabels,
          allowedForms,
          lineOffset + (within < 0 ? 0 : within),
          placeholderSpans,
          input.placeholderToken,
          currentSection !== "Best authorities to inspect or cite:",
          input.authorities,
          input.part3 === true,
        );
        if ("keep" in decision) kept.push(decision.keep);
        else {
          removedLines.push(unit.text);
          removalCodes.push(decision.removeCode);
        }
      }
    } else {
      removedLines.push(line);
    }
    lineOffset += rawLine.length + 1;
  }

  const prunedText = kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    prunedText,
    removedLines,
    removalCodes,
  };
}

/**
 * Off on every environment, and no flag or setting turns it on: a rejected pre-repair draft must never reach a
 * served payload. The argument is accepted for call-site compatibility and is not read.
 */
export function firstDraftDebugEnabled(env?: {
  OPEN_ORDER_DEBUG_FIRST_DRAFT?: string;
  NODE_ENV?: string;
  VERCEL_ENV?: string;
}): false {
  void env;
  return false;
}

// R5 (Option A): absence claims about the instrument or the pack as a whole. Matched on
// the sentence with bracket contents and quoted spans masked and curly apostrophes folded
// (\x27 is the folded apostrophe). Normative verbs and a singular or numbered Standing
// Order subject are deliberately not matched.
const ABSENCE_CLAIM_PATTERNS: readonly RegExp[] = [
  /\b(?:the\s+)?(?:standing\s+orders|speakers\x27?\s+rulings|(?:retrieved|selected|supplied|available|cited)\s+(?:sources|authorities|provisions|rulings|material)|authority\s+pack)\s+(?:do|does|did)\s*(?:not|n\x27t)\s+(?:expressly\s+|explicitly\s+|specifically\s+|directly\s+)?(?:provide|address|deal\s+with|cover|mention|specify|set\s+out|prescribe|contemplate|regulate|refer\s+to|establish|contain|govern|say|state)\b/i,
  /\b(?:the\s+)?(?:standing\s+orders|speakers\x27?\s+rulings|retrieved\s+(?:sources|authorities))\s+(?:is|are)\s+silent\b/i,
  /\bthere\s+(?:is|are)\s+no\s+(?:express\s+|specific\s+|explicit\s+)?(?:standing\s+order|provision|rule|ruling|procedure|mechanism)s?\s+(?:that|which|for|on|governing|addressing|dealing|providing|allowing|permitting|requiring)\b/i,
  /\bno\s+(?:standing\s+order|provision|speakers\x27?\s+ruling|ruling)s?\s+(?:in\s+the\s+(?:retrieved|selected|supplied)\s+(?:sources|authorities|pack)\s+)?(?:provides?|address(?:es)?|deals?\s+with|covers?|governs?|regulates?|prescribes?|specif(?:y|ies)|sets?\s+out|refers?\s+to|was\s+(?:found|retrieved|identified|located))\b/i,
  /\bnothing\s+in\s+the\s+(?:standing\s+orders|speakers\x27?\s+rulings|(?:retrieved|selected)\s+(?:sources|authorities))\s+(?:expressly\s+|specifically\s+)?(?:provides|addresses|deals\s+with|covers|governs|regulates|prescribes|specifies|sets\s+out|refers\s+to)\b/i,
  /\b(?:is|are)\s+not\s+(?:expressly\s+|specifically\s+)?(?:provided\s+for|addressed|dealt\s+with|covered|mentioned|regulated)\s+(?:by|in)\s+(?:the\s+)?(?:standing\s+orders|speakers\x27?\s+rulings|retrieved|selected|supplied)\b/i,
];

function absenceMatchText(sentence: string): string {
  const chars = sentence.split("");
  for (const span of quoteSpansDetailed(sentence)) {
    for (let index = span.start; index <= Math.min(span.end, chars.length - 1); index += 1) chars[index] = " ";
  }
  return chars.join("")
    .replace(/\[[^\]\n]*\]/g, (match) => " ".repeat(match.length))
    .replace(/[\u2018\u2019\u02bc]/g, "\x27");
}

// R5 v3 (C1): a sentence that names a specific unit outside its brackets is about that
// unit, not the instrument as a whole, and is never caught. Plural "the Standing Orders"
// with no number is not a specific unit. R5 v5 casing: forms that cannot be ordinary
// English match in any case. Bare "SO N" stays upper-case ("so 5" is English); the dotted
// form needs a dot after the s and then matches in any case ("s.o. 98"). "appendix" matches
// in any case but its letter must be upper-case ("appendix a member" is English).
const SPECIFIC_UNIT_PATTERNS: readonly RegExp[] = [
  /\bS\s?O\.?\s*(?:[Nn][Oo]\.?\s*)?\d+/,
  /\bs\.\s?o\.?\s*(?:no\.?\s*)?\d+/i,
  /\bstanding\s+orders?\s+(?:no\.?\s*)?\d+/i,
  /\b(?:this|that|the)\s+standing\s+order\b/i,
  /\bS\.?R\.?\s*\d+\s*\/\s*\d+/i,
  /\b(?:speakers?|speaker\x27s|speakers\x27)?\s*rulings?\s+\d+\s*\/\s*\d+/i,
  /\b[Aa][Pp][Pp][Ee][Nn][Dd][Ii][Xx]\s+[A-Z]\b/,
];

function namesSpecificUnit(sentence: string): boolean {
  const outside = sentence
    .replace(/\[[^\]\n]*\]/g, (match) => " ".repeat(match.length))
    .replace(/[\u2018\u2019\u02bc]/g, "\x27");
  return SPECIFIC_UNIT_PATTERNS.some((pattern) => pattern.test(outside));
}

// V4 (instrument and locus): the C1 specific-unit skip gives way only for the patterns that name the instrument
// itself (the Standing Orders, the rulings or the sources do not provide, are silent,
// nothing in, not provided for by), and only when every named unit sits before the
// absence clause ("Under S.O. 98, the Standing Orders do not provide for ..."). A unit
// named inside or after the clause, or a generic pattern ("there is no provision", "no
// Standing Order deals with"), still skips.
const INSTRUMENT_ABSENCE_PATTERNS: readonly RegExp[] = [0, 1, 4, 5].map((index) => ABSENCE_CLAIM_PATTERNS[index]);

function specificUnitStarts(sentence: string): number[] {
  const outside = sentence
    .replace(/\[[^\]\n]*\]/g, (match) => " ".repeat(match.length))
    .replace(/[\u2018\u2019\u02bc]/g, "\x27");
  return SPECIFIC_UNIT_PATTERNS.flatMap((pattern) =>
    [...outside.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`))].map((match) => match.index ?? 0));
}

export function isAbsenceClaimSentence(sentence: string): boolean {
  const masked = absenceMatchText(sentence);
  if (!ABSENCE_CLAIM_PATTERNS.some((pattern) => pattern.test(masked))) return false;
  if (!namesSpecificUnit(sentence)) return true;
  if (!INSTRUMENT_ABSENCE_PATTERNS.some((pattern) => pattern.test(masked))) return false;
  const start = firstAbsenceStart(sentence);
  return specificUnitStarts(sentence).every((at) => at < start);
}

// R5 v4 (C4): the shared splitter breaks after "S.O.", "No.", "cl.", "e.g." and "i.e.";
// here those fragments are joined again so a unit name such as "S.O. 98" or "Standing
// Order No. 98" stays in the sentence it belongs to. "No." joins only before a number.
// R5 v5: "s.o." (also spaced "s. o.") joins in any case; "SO." joins only upper-case
// ("so." ends English sentences). R5 v6: these unit joins happen only when a number follows
// (optionally after "No."), so "... under the SO. The Standing Orders ..." stays two sentences.
function joinAbbreviationSplits(parts: readonly string[]): string[] {
  const out: string[] = [];
  parts.forEach((part, index) => {
    const previous = out[out.length - 1];
    const rest = parts.slice(index).join(" ");
    const numberNext = /^\s*(?:no\.\s*)?\d/i.test(rest);
    const unitJoin =
      ((/(?:^|[^\w.])s\.\s?o\.$/i.test(previous ?? "") || /\bSO\.$/.test(previous ?? "")) && numberNext) ||
      (/(?:^|[^\w.])s\.$/i.test(previous ?? "") && /^o\.\s*(?:no\.\s*)?\d/i.test(rest));
    if (previous !== undefined && (unitJoin || /(?:^|[^\w.])(?:cl|e\.g|i\.e)\.$/i.test(previous) || (/\bno\.$/i.test(previous) && /^\d/.test(part)))) {
      out[out.length - 1] = `${previous} ${part}`;
    } else {
      out.push(part);
    }
  });
  return out;
}

// R5 v3 (C2): a bracket right after ".", "?" or "!" belongs to the sentence it closes;
// the next sentence starts fresh and keeps its own citations. Quoted spans are not split.
function splitAbsenceSentences(line: string): string[] {
  const out: string[] = [];
  for (const sentence of joinAbbreviationSplits(splitSentences(line).map((part) => part.trim()).filter(Boolean))) {
    const chars = sentence.split("");
    for (const span of quoteSpansDetailed(sentence)) {
      for (let index = span.start; index <= Math.min(span.end, chars.length - 1); index += 1) chars[index] = " ";
    }
    const masked = chars.join("");
    const boundary = /[.?!]\s*(?:\[[^\[\]\n]*\]\s*)+(?=[A-Za-z0-9])/g;
    let start = 0;
    for (const match of masked.matchAll(boundary)) {
      const end = (match.index ?? 0) + match[0].length;
      const part = sentence.slice(start, end).trim();
      if (part) out.push(part);
      start = end;
    }
    const tail = sentence.slice(start).trim();
    if (tail) out.push(tail);
  }
  return out;
}

function withholdSentenceCitations(sentence: string): { text: string; withheld: boolean } {
  const spans: Array<{ start: number; end: number; placeholder: boolean }> = [];
  for (const match of sentence.matchAll(/\[([^\[\]\n]*)\]/g)) {
    const inner = (match[1] ?? "").trim();
    if (!inner || isDecorativeCitation(inner) || /^t$/i.test(inner)) continue;
    const start = match.index ?? 0;
    spans.push({ start, end: start + match[0].length, placeholder: match[0] === PLACEHOLDER_BRACKET });
  }
  if (!spans.some((span) => !span.placeholder)) return { text: sentence, withheld: false };
  let out = "";
  let cursor = 0;
  spans.forEach((span, index) => {
    let before = sentence.slice(cursor, span.start);
    if (index > 0) before = before.replace(/\s+$/, "");
    out += before + (index === 0 ? PLACEHOLDER_BRACKET : "");
    cursor = span.end;
  });
  return { text: out + sentence.slice(cursor), withheld: true };
}

// C3: clause segments. In a caught sentence with two or more citation groups, each group
// ends a segment: the text up to and including it. A group is one or more citation brackets
// separated only by spaces, commas, semicolons, "and" or "or". The existing
// [citation not verified] marker is never a group and is ignored between brackets. Returns
// the end offsets of the groups; text after the last one is the tail.
function citationGroupEnds(sentence: string): number[] {
  const ends: number[] = [];
  let lastEnd = -1;
  for (const match of sentence.matchAll(/\[([^\[\]\n]*)\]/g)) {
    const inner = (match[1] ?? "").trim();
    if (!inner || isDecorativeCitation(inner) || /^t$/i.test(inner)) continue;
    if (match[0] === PLACEHOLDER_BRACKET) continue;
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const between = lastEnd >= 0 ? sentence.slice(lastEnd, start).split(PLACEHOLDER_BRACKET).join(" ") : null;
    if (between !== null && /^(?:[\s,;]|\band\b|\bor\b)*$/i.test(between)) ends[ends.length - 1] = end;
    else ends.push(end);
    lastEnd = end;
  }
  return ends;
}

// C3 v3: where the first absence clause starts. The earliest match of any absence pattern
// on the whole sentence, with bracket contents and quoted spans masked by spaces (same
// length, so offsets are the sentence's own). A claim that spans a bracket ("The Standing
// Orders [SO 2] are silent") therefore starts before that bracket.
function firstAbsenceStart(sentence: string): number {
  const masked = absenceMatchText(sentence);
  let first = -1;
  for (const pattern of ABSENCE_CLAIM_PATTERNS) {
    const match = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`).exec(masked);
    if (match && (first < 0 || match.index < first)) first = match.index;
  }
  return first;
}

// C3 v3: a kept group needs positive evidence that its clause is normative: its segment
// (the text since the previous group, brackets and quoted spans masked) has a normative
// word and no negation or absence word. Anything else ("Proxy voting [SO 2] is not
// provided for", "There is no [SO 2] procedure") is treated as part of the absence claim.
const NORMATIVE_CUE = /\b(?:may|must|shall|should|can|could|will|would|might|requires?|required|entitled|decides?|has to|have to|is to|are to)\b/i;
// C3 v4/v5: words that put a clause in the absence sense even when no absence pattern
// matches ("Proxy voting may be unregulated [SO 1]"). Evidence check only: the absence
// patterns, the sentence gate and R5 are unchanged. A hit withholds the group (the base
// result), so a broad entry can only withhold more, never keep more. v5 closes the classes:
// any un-participle (un, optional hyphen, letters, -ed; "united" and under- words excepted)
// and the un-adjectives; in-/non-/ir- forms; beyond, omission and lacuna words; "remain open".
// v6: "leave/left (up to five words) open", "open question", "fail to". Bare "open" is not a cue.
// v7: the scarcity class: little (not "a little", but "only a little"), minimal, nowhere,
// barely, hardly, scarcely, limited guidance/direction/provision, short of, grey area, thin on,
// passing reference, neglect, overlook. Bare "limited" is not a cue ("limited to in-person
// voting" is a scope rule).
const NEGATION_WORDS = /\b(?:no|not|nothing|none|neither|nor|never|cannot|without)\b|n\x27t\b/i;
const ABSENCE_UN_WORDS = /\bun[-\u2010\u2011]?(?!ited\b|der)[a-z]+ed\b|\bun[-\u2010\u2011]?(?:clear|helpful|certain|known)\b|\bunder[-\u2010\u2011]?(?:specified|determined|regulated|provided)\b/i;
const ABSENCE_SENSE_WORDS = /\b(?:silent|silence|quiet|absent|absence|lacks?|lacking|gaps?|outside|missing|beyond|omits?|omitted|omitting|omissions?|lacunae?|lacunas|vacuum)\b/i;
const ABSENCE_PREFIX_WORDS = /\b(?:inapplicable|inoperative|inexistent|irrelevant|non[-\u2010\u2011]?existent|non[-\u2010\u2011]?applicable)\b/i;
const ABSENCE_SENSE_PHRASES = /\bwould\s+(?:have|need)\s+to\s+provide\b|\b(?:has|have|had|would\s+have|would\s+need)\s+to\s+be\s+inferred\b|\bmust\s+be\s+inferred\b|\b(?:remains?|remained|remaining|leaves?|leaving|left)\b(?:\s+\w+){0,5}\s+open\b|\bopen\s+questions?\b|\bfail(?:s|ed|ing)?\s+to\b/i;
const ABSENCE_SCARCITY_WORDS = /(?<!\ba\s+)\blittle\b|\bonly\s+a\s+little\b|\b(?:minimal|nowhere|barely|hardly|scarcely)\b|\blimited\s+(?:guidance|direction|provision)\b|\bshort\s+of\b|\bgr[ae]y\s+areas?\b|\bthin\s+on\b|\bpassing\s+(?:reference|mention)s?\b|\bneglect(?:s|ed|ing)?\b|\boverlook(?:s|ed|ing)?\b/i;
const NEGATION_CUES: readonly RegExp[] = [NEGATION_WORDS, ABSENCE_UN_WORDS, ABSENCE_SENSE_WORDS, ABSENCE_PREFIX_WORDS, ABSENCE_SENSE_PHRASES, ABSENCE_SCARCITY_WORDS];

function isNormativeSegment(segment: string): boolean {
  const masked = absenceMatchText(segment);
  return NORMATIVE_CUE.test(masked) && !NEGATION_CUES.some((cue) => cue.test(masked));
}

// C3 v3: keep only the citation groups that end before the first absence clause starts.
// Gated on the whole sentence being caught (so the specific-unit skip stays sentence-level,
// as the scope rule says). Everything from the first group that is not wholly before the
// clause start on (later groups and the tail) is withheld as one span, exactly as the
// whole-sentence rule does, so neither a continuation ("nor for pairing [SO 3]") nor a
// bracket inside the claim ("The Standing Orders [SO 2] are silent") can keep a pill. If
// every group ends before the clause (the claim is in the tail), the last group is withheld
// too, unless the tail already carries the marker (then the groups are kept, which keeps
// the step idempotent). Every kept group must also pass isNormativeSegment; the first one
// that does not moves the cut back to its start.
function withholdClauseCitations(sentence: string): { text: string; withheld: number } {
  if (!isAbsenceClaimSentence(sentence)) return { text: sentence, withheld: 0 };
  const ends = citationGroupEnds(sentence);
  if (ends.length === 0) return { text: sentence, withheld: 0 };
  const start = Math.max(0, firstAbsenceStart(sentence));
  let kept = ends.filter((end) => end <= start).length;
  const markedTail = kept === ends.length && sentence.slice(ends[ends.length - 1]).includes(PLACEHOLDER_BRACKET);
  if (kept === ends.length && !markedTail) kept -= 1;
  const normative = ends.slice(0, kept).findIndex((end, index) => !isNormativeSegment(sentence.slice(index === 0 ? 0 : ends[index - 1], end)));
  if (normative >= 0) kept = normative;
  else if (markedTail) return { text: sentence, withheld: 0 };
  const cut = kept === 0 ? 0 : ends[kept - 1];
  const result = withholdSentenceCitations(sentence.slice(cut));
  return { text: sentence.slice(0, cut) + result.text, withheld: result.withheld ? 1 : 0 };
}

/**
 * R5 (Option A): a sentence that claims the Standing Orders, the rulings or the pack are
 * silent cannot take its support from a cited unit. In the substantive sections each such
 * sentence keeps its words, loses every citation bracket and carries one existing
 * [citation not verified] marker where the first bracket was. Best authorities pointers,
 * other sentences and lines are untouched. Pure and idempotent.
 */
export function withholdAbsenceClaimCitations(answerText: string): { text: string; withheld: number } {
  const lines = String(answerText ?? "").split("\n");
  let section: string | null = null;
  let withheld = 0;
  const out = lines.map((line) => {
    const trimmed = line.trim();
    if (isStructuralHeading(trimmed)) {
      section = trimmed;
      return line;
    }
    if (!trimmed || !isSubstantiveSection(section)) return line;
    const sentences = splitAbsenceSentences(trimmed);
    let changed = false;
    const next = sentences.map((sentence) => {
      const result = withholdClauseCitations(sentence);
      if (!result.withheld) return sentence;
      changed = true;
      withheld += result.withheld;
      return result.text;
    });
    if (!changed) return line;
    const indent = line.slice(0, line.length - line.trimStart().length);
    return `${indent}${next.join(" ")}`;
  });
  return { text: out.join("\n"), withheld };
}

/** One answerEdits entry for withheld absence citations, capped like removed_mentions. */
export function absenceCitationEdit(count: number): string | null {
  if (!Number.isInteger(count) || count < 1) return null;
  return `withheld_absence_citations=${Math.min(count, 99)}`;
}

/** A count only. Above 99 the reported count saturates at 99 and is not dropped. */
export function mentionRewriteEdit(count: number): string | null {
  if (!Number.isInteger(count) || count < 1) return null;
  return `removed_mentions=${Math.min(count, 99)}`;
}

const ACT_QUALIFICATION = "has not been confirmed to govern the specific act asked about.";
const FORUM_QUALIFICATION = "has not been confirmed to be the body the question is about.";

function lineCitesLabel(line: string, label: string): boolean {
  return citationTokensInBrackets(line).some((token) => citationTokenMatchesLabel(token, label));
}

/** Put a real uncertainty on the claim it qualifies. Do not brand a settled provision. */
export function attachClaimQualifications(answerText: string, input: {
  actLabels?: string[];
  forumLabels?: string[];
}): string {
  const actLabels = [...new Set((input.actLabels ?? []).map((label) => label.trim()).filter(Boolean))];
  const forumLabels = [...new Set((input.forumLabels ?? []).map((label) => label.trim()).filter(Boolean))];
  if (actLabels.length === 0 && forumLabels.length === 0) return answerText;
  const substantive = new Set(["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"]);
  const lines = String(answerText ?? "").split("\n");
  let section: string | null = null;
  const claimIndexes: number[] = [];
  const bottomLineClaims = new Set<number>();
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (substantive.has(trimmed) || trimmed === "Best authorities to inspect or cite:" || trimmed === "Possibly relevant, not confirmed to apply:") {
      section = trimmed;
      return;
    }
    if (section && substantive.has(section) && trimmed) {
      claimIndexes.push(index);
      if (section === "Bottom line:") bottomLineClaims.add(index);
    }
  });
  const citing = (label: string): number[] =>
    claimIndexes.filter((index) => lineCitesLabel(lines[index] ?? "", label));
  // At most two copies per rule: the first citing Bottom line claim and the first citing body claim.
  // Each region checks only its own claims for an existing copy, so re-running adds nothing
  // and a copy carried in one region never suppresses the other.
  const append = (indexes: number[], sentence: string) => {
    for (const bottom of [true, false]) {
      const region = claimIndexes.filter((index) => bottomLineClaims.has(index) === bottom);
      const first = indexes.find((index) => bottomLineClaims.has(index) === bottom);
      if (first === undefined || region.some((index) => lines[index].includes(sentence))) continue;
      lines[first] = `${lines[first]} ${sentence}`;
    }
  };
  const qualificationSection: string[] = [];
  for (const label of actLabels) {
    const sentence = `[${emissionLabel(label)}] ${ACT_QUALIFICATION}`; // SR cue on the qualification line
    const hits = citing(label);
    if (hits.length > 0) append(hits, sentence);
    else if (!answerText.includes(sentence)) qualificationSection.push(sentence);
  }
  for (const label of forumLabels) {
    const sentence = `[${emissionLabel(label)}] ${FORUM_QUALIFICATION}`; // SR cue on the qualification line
    const hits = citing(label);
    if (hits.length > 0) append(hits, sentence);
    else if (!answerText.includes(sentence)) qualificationSection.push(sentence);
  }
  if (qualificationSection.length > 0) lines.push("", "Qualification:", ...qualificationSection);
  return lines.join("\n");
}

export type AnswerClaim = {
  id: string;
  lineIndex: number;
  text: string;
  citations: string[];
};

export function extractAnswerClaims(answerText: string, options?: { part3?: boolean }): AnswerClaim[] {
  const lines = normalizeAnswerFormatting(answerText).split("\n");
  // A cited sentence with no Bottom line is not an answer. Leave it for the
  // existing no-grounded-claims withhold. Once a Bottom line exists, that
  // sentence is a claim and cannot bypass entailment. Part 3 of a three-part
  // draft has no Bottom line heading; part3 reads its cited sentences anyway.
  const hasBottomLine = lines.some((line) => line.trim() === "Bottom line:");
  const part3 = options?.part3 === true;
  const claims: AnswerClaim[] = [];
  let currentSection: string | null = null;
  let claimNumber = 0;

  for (const [lineIndex, rawLine] of lines.entries()) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (isStructuralHeading(trimmed)) {
      currentSection = trimmed;
      continue;
    }

    if (currentSection === null && !hasBottomLine && !part3) continue;

    if (!lineRequiresClaimVerification(currentSection, trimmed)) continue;

    for (const unit of verificationUnits(trimmed)) {
      if (unit.drop) continue;
      const citations = extractInlineCitations(unit.text);
      if (citations.length === 0) continue;
      claimNumber += 1;
      claims.push({
        id: `claim-${claimNumber}`,
        lineIndex,
        text: unit.text,
        citations,
      });
    }
  }

  return claims;
}

export function pruneUnsupportedAnswerClaims(input: {
  answerText: string;
  claims: AnswerClaim[];
  unsupportedClaimIds: string[];
}): {
  prunedText: string;
  removedClaims: AnswerClaim[];
} {
  const unsupported = new Set(input.unsupportedClaimIds);
  const removedClaims = input.claims.filter((claim) =>
    unsupported.has(claim.id),
  );

  if (removedClaims.length === 0) {
    return {
      prunedText: normalizeAnswerFormatting(input.answerText),
      removedClaims: [],
    };
  }

  const removedLineIndexes = new Set(
    removedClaims.map((claim) => claim.lineIndex),
  );

  const lines = normalizeAnswerFormatting(input.answerText).split("\n");
  const prunedText = lines
    .filter((_, lineIndex) => !removedLineIndexes.has(lineIndex))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    prunedText,
    removedClaims,
  };
}

/**
 * Drop any line that is not a heading, a short authority pointer, or a claim
 * the entailment check has already accepted. Unverified prose does not ship.
 */
export function retainVerifiedProse(
  answerText: string,
  verifiedClaimTexts: readonly string[],
  authorities: readonly GlossSource[] = [],
): {
  text: string;
  removed: string[];
  glossReplacements: number;
} {
  const verified = new Set(verifiedClaimTexts.map((text) => text.normalize("NFC").trim()).filter(Boolean));
  const lines = normalizeAnswerFormatting(answerText).split("\n");
  const kept: string[] = [];
  const removed: string[] = [];
  let glossReplacements = 0;
  let section: string | null = null;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      kept.push("");
      continue;
    }
    if (isStructuralHeading(trimmed)) {
      section = trimmed;
      kept.push(trimmed);
      continue;
    }
    if (section === "Best authorities to inspect or cite:" && /^-\s*\[[^\]]+\]/.test(trimmed)) {
      const rewritten = rewriteBestAuthorityBullet(trimmed, authorities);
      if (rewritten) {
        kept.push(...rewritten.lines);
        if (rewritten.replaced) glossReplacements += 1;
        continue;
      }
    }
    if (verified.has(trimmed.normalize("NFC"))) {
      kept.push(rawLine.trimEnd());
      continue;
    }
    removed.push(trimmed);
  }
  return {
    text: kept.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
    removed,
    glossReplacements,
  };
}

/** Whitespace collapses and quote glyphs fold to straight quotes. Comparison folds case separately. */
export function normaliseAuthorityQuotation(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2034\u2036\u00AB\u00BB\uFF02\u301D\u301E\u02BA\u02DD\u275D\u275E\u05F4\u3003]/g, "\"")
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035\u0060\u00B4\uFF07\u02BB\u02BC\u275B\u275C]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function isDoubleQuoteChar(char: string): boolean {
  return "\"“”«»„‟″‶＂〝〞‹›「」『』`′‵‴ʺ˝❝❞״〃".includes(char);
}

function isApostropheCandidate(char: string): boolean {
  return char === "'" || char === "\u2019";
}

function isSingleQuoteChar(char: string): boolean {
  return isApostropheCandidate(char) || char === "\u2018" || char === "\u201A" || char === "\u201B" || char === "\u2032" || char === "\uFF07" || char === "\u02BB" || char === "\u02BC" || char === "\u275B" || char === "\u275C";
}

function isInternalApostrophe(text: string, index: number): boolean {
  const prev = text[index - 1] ?? "";
  const next = text[index + 1] ?? "";
  return /[A-Za-z]/.test(prev) && /[A-Za-z]/.test(next);
}

let apostropheText: string | null = null;
let apostropheCloser: Int32Array | null = null;
let apostropheWords: Int32Array | null = null;

function apostropheTables(text: string): { closer: Int32Array; words: Int32Array } {
  if (text === apostropheText && apostropheCloser && apostropheWords) return { closer: apostropheCloser, words: apostropheWords };
  const closer = new Int32Array(text.length + 1);
  const words = new Int32Array(text.length + 1);
  closer[text.length] = -1;
  let count = 0;
  let inWord = false;
  for (let index = text.length - 1; index >= 0; index -= 1) {
    const ch = text[index];
    const closes = ch === "\n" || ((ch === "'" || ch === "\u2019") && !isInternalApostrophe(text, index));
    if (closes) {
      closer[index] = ch === "\n" ? -1 : index;
      count = 0;
      inWord = false;
      words[index] = 0;
      continue;
    }
    closer[index] = closer[index + 1];
    if (isJsWhitespace(text.charCodeAt(index))) inWord = false;
    else if (!inWord) {
      count += 1;
      inWord = true;
    }
    words[index] = count;
  }
  apostropheText = text;
  apostropheCloser = closer;
  apostropheWords = words;
  return { closer, words };
}

function longApostropheQuote(text: string, index: number): boolean {
  const tables = apostropheTables(text);
  const end = tables.closer[index + 1] ?? -1;
  if (end < 0) return false;
  return tables.words[index + 1] >= 3;
}

function skipAsApostrophe(text: string, index: number): boolean {
  if (!isApostropheCandidate(text[index] ?? "")) return false;
  const prev = text[index - 1] ?? "";
  if (/[0-9\]]/.test(prev)) return true;
  if (/[A-Za-z]/.test(prev)) return !longApostropheQuote(text, index);
  return isInternalApostrophe(text, index);
}

function quoteWrapsBracket(line: string, index: number): boolean {
  return quoteSpansDetailed(line).some((span) => index > span.start && index < span.end);
}

type QuoteSpan = { text: string; start: number; end: number; unclosed: boolean };

function quoteSpansDetailed(text: string): QuoteSpan[] {
  const spans: QuoteSpan[] = [];
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (char === "[") {
      depth += 1;
      continue;
    }
    if (char === "]" && depth > 0) {
      depth -= 1;
      continue;
    }
    if (depth > 0) continue;
    const double = isDoubleQuoteChar(char);
    const single = isSingleQuoteChar(char);
    if (!double && !single) continue;
    if (skipAsApostrophe(text, index)) continue;
    let end = -1;
    for (let cursor = index + 1; cursor < text.length; cursor += 1) {
      const next = text[cursor] ?? "";
      if (next === "\n") break;
      if (next === "[") {
        const close = text.indexOf("]", cursor);
        if (close < 0) break;
        cursor = close;
        continue;
      }
      if (double && isDoubleQuoteChar(next)) {
        end = cursor;
        break;
      }
      if (single && isSingleQuoteChar(next) && !isInternalApostrophe(text, cursor)) {
        end = cursor;
        break;
      }
    }
    if (end < 0) {
      spans.push({ text: text.slice(index + 1), start: index, end: text.length, unclosed: true });
      break;
    }
    spans.push({ text: text.slice(index + 1, end), start: index, end, unclosed: false });
    index = end;
  }
  return spans;
}

/** Closed quotations. An apostrophe inside a word, as in Speaker's, is not one. */
export function quotedSpansIn(text: string): string[] {
  return quoteSpansDetailed(text).filter((span) => !span.unclosed).map((span) => span.text);
}

function sentenceAround(text: string, index: number): { start: number; end: number } {
  const parts = splitSentences(text);
  let cursor = 0;
  for (const part of parts) {
    const at = text.indexOf(part, cursor);
    const start = at < 0 ? cursor : at;
    const end = start + part.length;
    if (index >= start && index <= end) return { start, end };
    cursor = end;
  }
  return { start: 0, end: text.length };
}

function soLabelFromName(raw: string): string {
  const match = /^(?:standing orders?|so)\s+(\d+[a-z]*)$/i.exec(raw.trim());
  return match ? `SO ${match[1].toUpperCase()}` : raw.trim();
}

function authorityByLabel<T extends { citationLabel: string }>(label: string, authorities: readonly T[]): T | undefined {
  const wanted = soLabelFromName(label);
  return authorities.find((authority) =>
    citationTokenMatchesLabel(wanted, authority.citationLabel)
    || citationTokenMatchesLabel(label, authority.citationLabel));
}

function textsForSpan(
  line: string,
  span: QuoteSpan,
  authorities: Array<{ citationLabel: string; sectionContent?: string | null }>,
): string[] | null {
  const sentence = sentenceAround(line, span.start);
  const before = line.slice(sentence.start, span.start);
  const named = [...before.matchAll(/\b((?:Standing Orders?|SO)\s+\d+[A-Za-z]*)\s+(?:provides|states|says|reads)\b/gi)];
  const lastNamed = named[named.length - 1];
  if (lastNamed) {
    const match = authorityByLabel(lastNamed[1] ?? "", authorities);
    if (match) return [String(match.sectionContent ?? "")];
  }
  const after = line.slice(span.end, sentence.end);
  const bracket = /\[([^\]]+)\]/.exec(after);
  if (bracket) {
    const token = bracket[1].split(/[;,]/)[0]?.trim() ?? "";
    const match = authorities.find((authority) => citationTokenMatchesLabel(token, authority.citationLabel));
    if (match) return [String(match.sectionContent ?? "")];
  }
  const tokens = citationTokensInBrackets(line);
  const matched = authorities.filter((authority) =>
    tokens.some((token) => citationTokenMatchesLabel(token, authority.citationLabel)));
  if (matched.length === 0) {
    const labels = admittedLabelsNamedIn(line, new Set(authorities.map((authority) => authority.citationLabel)));
    const namedAuthorities = authorities.filter((authority) => labels.includes(authority.citationLabel));
    if (namedAuthorities.length === 0) return null;
    return namedAuthorities.map((authority) => String(authority.sectionContent ?? ""));
  }
  return matched.map((authority) => String(authority.sectionContent ?? ""));
}

function quotationOccurs(haystack: string, needle: string): boolean {
  const fold = (value: string, stripTail: boolean) => {
    const flat = normaliseAuthorityQuotation(value).replace(/[‐‑‒–—−]/g, "-").toLowerCase();
    return stripTail ? flat.replace(/[.,;:!?]+$/g, "") : flat;
  };
  const left = fold(haystack, false);
  const right = fold(needle, true);
  return right.length > 0 && /[0-9a-z]/i.test(right) && left.includes(right);
}

function ellipsisInverts(line: string, spans: QuoteSpan[], authorities: Array<{ citationLabel: string; sectionContent?: string | null }>): boolean {
  const closed = spans.filter((span) => !span.unclosed);
  const fold = (value: string) => normaliseAuthorityQuotation(value).replace(/[‐‑‒–—−]/g, "-").replace(/[.,;:!?]+$/g, "").toLowerCase();
  for (let left = 0; left < closed.length; left += 1) {
    for (let right = left + 1; right < closed.length; right += 1) {
      const previous = closed[left];
      const current = closed[right];
      if (!previous || !current) continue;
      const leftTexts = textsForSpan(line, previous, authorities) ?? [];
      const rightTexts = textsForSpan(line, current, authorities) ?? [];
      const shared = leftTexts.filter((text) => rightTexts.includes(text));
      for (const source of shared) {
        const hay = fold(source);
        const first = fold(previous.text);
        const second = fold(current.text);
        if (!first || !second) continue;
        const at = hay.indexOf(first);
        if (at < 0) continue;
        const next = hay.indexOf(second, at + first.length);
        if (next < 0) return true;
        const gap = hay.slice(at + first.length, next);
        const words = gap.trim().split(/\s+/).filter(Boolean);
        if (words.length > 12 || /\b(?:not|no|never|unless|except|without|only|subject to)\b/i.test(gap)) return true;
      }
    }
  }
  return false;
}

/**
 * A quoted span must occur in the authority it is bound to.
 * Binding is the SO named just before the span, otherwise the next citation.
 */
export function unverifiedQuotedClaimIds(input: {
  claims: Array<{ id: string; text: string }>;
  authorities: Array<{ citationLabel: string; sectionContent?: string | null }>;
}): string[] {
  const ids: string[] = [];
  for (const claim of input.claims) {
    const spans = quoteSpansDetailed(claim.text);
    if (spans.some((span) => span.unclosed)) {
      ids.push(claim.id);
      continue;
    }
    if (spans.length === 0) continue;
    if (ellipsisInverts(claim.text, spans, input.authorities)) {
      ids.push(claim.id);
      continue;
    }
    const missing = spans.some((span) => {
      const texts = textsForSpan(claim.text, span, input.authorities);
      if (texts === null) return false;
      return !texts.some((text) => quotationOccurs(text, span.text));
    });
    if (missing) ids.push(claim.id);
  }
  return ids;
}

/**
 * B-match: claims whose counts the cited section text does not state, sentence by sentence (see
 * countClaimFailure). The veto is deterministic, so appeal cannot restore it.
 */
export function unverifiedCountClaimIds(input: {
  claims: Array<{ id: string; text: string }>;
  authorities: CountCheckAuthority[];
}): string[] {
  return input.claims.filter((claim) => countClaimFailure(claim.text, input.authorities) !== null).map((claim) => claim.id);
}

/**
 * B-match (L-14, partial): in a checked line, drop only the sentences whose counts fail, when the rest of the line
 * still passes and still carries a citation. A line where every sentence fails, or where nothing cited would
 * remain, is left whole for the claim veto.
 */
export function pruneUnverifiedCountSentences(input: {
  answerText: string;
  authorities: CountCheckAuthority[];
}): { prunedText: string; removedSentences: string[] } {
  const lines = normalizeAnswerFormatting(input.answerText).split("\n");
  const removedSentences: string[] = [];
  let section: string | null = null;
  const out = lines.map((rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return rawLine;
    if (isStructuralHeading(trimmed)) {
      section = trimmed;
      return rawLine;
    }
    if (!lineRequiresClaimVerification(section, trimmed)) return rawLine;
    const sentences = splitSentences(trimmed);
    if (sentences.length < 2) return rawLine;
    const failing = sentences.map((sentence) => countClaimFailure(sentence, input.authorities) !== null);
    if (!failing.some(Boolean) || failing.every(Boolean)) return rawLine;
    const kept = sentences.filter((_, index) => !failing[index]);
    if (!kept.some((sentence) => extractInlineCitations(sentence).length > 0)) return rawLine;
    if (countClaimFailure(kept.join(" "), input.authorities) !== null) return rawLine;
    removedSentences.push(...sentences.filter((_, index) => failing[index]));
    return kept.join(" ");
  });
  return { prunedText: out.join("\n"), removedSentences };
}

/**
 * Fail-closed rule: the fail-closed count gate run on the text about to be sent. Every claim whose counts fail is
 * removed. `failing` is true when a failing claim, or any checked line with an unverified count, is still in
 * the text after that, so the caller must not serve it; the caller then takes its existing fallback.
 */
export function finalCountGate(input: {
  answerText: string;
  authorities: CountCheckAuthority[];
}): { text: string; removedClaimIds: string[]; failing: boolean } {
  const claims = extractAnswerClaims(input.answerText);
  const removedClaimIds = unverifiedCountClaimIds({ claims, authorities: input.authorities });
  const text = removedClaimIds.length > 0
    ? pruneUnsupportedAnswerClaims({ answerText: input.answerText, claims, unsupportedClaimIds: removedClaimIds }).prunedText
    : input.answerText;
  const failing = unverifiedCountClaimIds({ claims: extractAnswerClaims(text), authorities: input.authorities }).length > 0
    || checkedLinesWithFailingCounts(text, input.authorities) > 0;
  return { text, removedClaimIds, failing };
}

/** Checked lines (claim sections, as the prune reads them) that still hold a count B-match does not verify. */
function checkedLinesWithFailingCounts(answerText: string, authorities: CountCheckAuthority[]): number {
  let section: string | null = null;
  let failing = 0;
  for (const rawLine of normalizeAnswerFormatting(answerText).split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (isStructuralHeading(trimmed)) {
      section = trimmed;
      continue;
    }
    if (lineRequiresClaimVerification(section, trimmed) && countClaimFailure(trimmed, authorities) !== null) failing += 1;
  }
  return failing;
}

/** One fixed outage section. A second call does not append it again. */
export function appendOutageNotice(answerText: string): string {
  const normalized = normalizeAnswerFormatting(answerText);
  if (!normalized) return OUTAGE_NOTICE_SECTION;
  if (normalized.includes(OUTAGE_NOTICE_SECTION)) return normalized;
  return `${normalized}\n\n${OUTAGE_NOTICE_SECTION}`;
}

/** Where the outage section sits in a served draft. "lead" puts it ahead of the Bottom line. */
export const OUTAGE_NOTICE_PLACEMENT: "lead" | "end" = "lead";

/** The outage section ahead of the answer. A second call does not add it again. */
export function leadWithOutageNotice(answerText: string): string {
  const normalized = normalizeAnswerFormatting(answerText);
  if (!normalized) return OUTAGE_NOTICE_SECTION;
  if (normalized.includes(OUTAGE_NOTICE_SECTION)) return normalized;
  return `${OUTAGE_NOTICE_SECTION}\n\n${normalized}`;
}

/** The fallback notice ahead of a fallback answer. A second call does not add it again. */
export function leadWithFallbackNotice(answerText: string): string {
  const normalized = normalizeAnswerFormatting(answerText);
  if (!normalized) return FALLBACK_NOTICE;
  if (normalized.includes(FALLBACK_NOTICE)) return normalized;
  return `${FALLBACK_NOTICE}\n\n${normalized}`;
}

export function placeOutageNotice(answerText: string, placement: "lead" | "end" = OUTAGE_NOTICE_PLACEMENT): string {
  return placement === "lead" ? leadWithOutageNotice(answerText) : appendOutageNotice(answerText);
}

/**
 * Heading forms an outage draft may use for a section, by folded text: paired emphasis marks
 * (**x**, __x__, *x*, _x_), leading # marks, letter case and a trailing colon or dash are ignored.
 * Bottom line forms are not listed, and a draft without a plain Bottom line is left as it is.
 */
const OUTAGE_DRAFT_HEADING_FORMS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["What this means:", ["what this means"]],
  ["Your options:", [
    "your options", "options", "your options include", "your options are", "your option",
    "your procedural options", "next steps", "your next steps", "what you can do",
  ]],
  ["Risks or constraints:", ["risks or constraints", "risks and constraints", "risks", "constraints"]],
  ["Best authorities to inspect or cite:", ["best authorities to inspect or cite", "best authorities to inspect"]],
];
const OUTAGE_INLINE_HEADINGS = new Set(["Your options:", "Risks or constraints:"]);

/** Removes emphasis marks only where they pair up around text, so a star bullet is left alone. */
function stripPairedEmphasis(line: string): string {
  let out = line;
  for (let previous = ""; previous !== out;) {
    previous = out;
    out = out.replace(/(\*\*|__|\*|_)(?=\S)(.*?\S)\1/g, "$2");
  }
  return out;
}

function outageHeadingFor(words: string): string | null {
  const folded = words.toLowerCase().replace(/\s+/g, " ").trim();
  for (const [heading, forms] of OUTAGE_DRAFT_HEADING_FORMS) if (forms.includes(folded)) return heading;
  return null;
}

/**
 * The raw draft of an adjudication outage, before any pruning: a section heading written in another
 * form becomes its plain heading, so the section survives the prune and its lines keep their section.
 * An options or risks heading that carries text on the same line becomes the heading, then the text.
 * Other lines are unchanged. Used only when the adjudication is unavailable, and only for a draft
 * that already has a Bottom line heading the answer pipeline reads; any other draft is returned as it
 * is, so its pruning, claim check and fallback stay as they were.
 */
/** Words of a line that is only a heading, as `/^([A-Za-z][A-Za-z ]*?)\s*[:\u2013\u2014-]?$/` captures them. */
export function outageWholeHeadingWords(bare: string): string | null {
  if (!bare) return null;
  let end = bare.length;
  const last = bare.charCodeAt(end - 1);
  if (OUTAGE_PUNCT.has(last)) end -= 1;
  while (end > 0 && isJsWhitespace(bare.charCodeAt(end - 1))) end -= 1;
  if (end === 0 || !isAsciiLetter(bare.charCodeAt(0))) return null;
  for (let index = 0; index < end; index += 1) {
    const code = bare.charCodeAt(index);
    if (code !== 0x20 && !isAsciiLetter(code)) return null;
  }
  return bare.slice(0, end);
}

function outageEmphasisEnds(line: string, index: number): number[] {
  const ends: number[] = [];
  if (line.startsWith("**", index)) ends.push(index + 2);
  if (line.startsWith("__", index)) ends.push(index + 2);
  if (line.startsWith("*", index)) ends.push(index + 1);
  ends.push(index);
  return ends;
}

function skipJsWhitespace(line: string, index: number): number {
  while (index < line.length && isJsWhitespace(line.charCodeAt(index))) index += 1;
  return index;
}

const OUTAGE_LINE_END = /[\n\r\u2028\u2029]/;

/**
 * The heading words and the text after the colon or dash, as the inline heading pattern captures them.
 * One pass over punctuation marks. The pattern is
 * `/^\s*(?:#{1,6}\s*)?(?:\*\*|__|\*)?\s*([A-Za-z][A-Za-z ]*?)\s*(?:\*\*|__|\*)?\s*[:\u2013\u2014-]\s*(?:\*\*|__|\*)?\s*(\S.*)$/`.
 */
function inlineHeadingAt(line: string, wordsAt: number): { words: string; rest: string } | null {
  if (wordsAt >= line.length || !isAsciiLetter(line.charCodeAt(wordsAt))) return null;
  let scan = wordsAt + 1;
  while (scan < line.length) {
    const code = line.charCodeAt(scan);
    if (code !== 0x20 && !isAsciiLetter(code)) break;
    scan += 1;
  }
  let pos = scan;
  while (pos > wordsAt && line.charCodeAt(pos - 1) === 0x20) pos -= 1;
  pos = skipJsWhitespace(line, pos);
  for (const afterEm of outageEmphasisEnds(line, pos)) {
    const punctAt = skipJsWhitespace(line, afterEm);
    if (punctAt >= line.length || !OUTAGE_PUNCT.has(line.charCodeAt(punctAt))) continue;
    const words = outageWordsBeforePunct(line, wordsAt, punctAt, afterEm !== pos);
    if (words === null) continue;
    const rest = outageRestAfterPunct(line, punctAt + 1);
    if (rest === null) continue;
    return { words, rest };
  }
  return null;
}

export function outageInlineHeadingParts(line: string): { words: string; rest: string } | null {
  const start = skipJsWhitespace(line, 0);
  const afterHashes: number[] = [];
  if (line[start] === "#") {
    let count = 0;
    while (start + count < line.length && line[start + count] === "#" && count < 6) count += 1;
    for (let taken = count; taken >= 1; taken -= 1) afterHashes.push(start + taken);
  }
  afterHashes.push(start);
  for (const afterHash of afterHashes) {
    const afterHashSpace = skipJsWhitespace(line, afterHash);
    for (const afterMark of outageEmphasisEnds(line, afterHashSpace)) {
      const found = inlineHeadingAt(line, skipJsWhitespace(line, afterMark));
      if (found) return found;
    }
  }
  return null;
}

function outageWordsBeforePunct(line: string, wordsAt: number, punct: number, takeClosing: boolean): string | null {
  let end = punct;
  while (end > wordsAt && isJsWhitespace(line.charCodeAt(end - 1))) end -= 1;
  if (takeClosing) {
    let cut = -1;
    if (end - wordsAt >= 2 && (line.startsWith("**", end - 2) || line.startsWith("__", end - 2))) cut = end - 2;
    else if (end - wordsAt >= 1 && line[end - 1] === "*") cut = end - 1;
    if (cut < 0) return null;
    end = cut;
    while (end > wordsAt && isJsWhitespace(line.charCodeAt(end - 1))) end -= 1;
  }
  if (end <= wordsAt || !isAsciiLetter(line.charCodeAt(wordsAt))) return null;
  for (let index = wordsAt; index < end; index += 1) {
    const code = line.charCodeAt(index);
    if (code !== 0x20 && !isAsciiLetter(code)) return null;
  }
  return line.slice(wordsAt, end);
}

function outageRestAfterPunct(line: string, index: number): string | null {
  const afterSpace = skipJsWhitespace(line, index);
  for (const afterMark of outageEmphasisEnds(line, afterSpace)) {
    const restAt = skipJsWhitespace(line, afterMark);
    if (restAt >= line.length || isJsWhitespace(line.charCodeAt(restAt))) continue;
    const rest = line.slice(restAt);
    if (OUTAGE_LINE_END.test(rest)) continue;
    return rest;
  }
  return null;
}

export function canonicalOutageDraftHeadings(answerText: string): string {
  const text = String(answerText ?? "");
  if (!normalizeAnswerFormatting(text).split("\n").some((line) => line.trim() === "Bottom line:")) return text;
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const bare = stripPairedEmphasis(line).trim().replace(/^#{1,6}\s*/, "");
    const words = outageWholeHeadingWords(bare);
    const heading = words ? outageHeadingFor(words) : null;
    if (heading) {
      out.push(heading);
      continue;
    }
    const inline = outageInlineHeadingParts(line);
    const inlineHeading = inline ? outageHeadingFor(inline.words) : null;
    if (inline && inlineHeading && OUTAGE_INLINE_HEADINGS.has(inlineHeading)) {
      out.push(inlineHeading, inline.rest);
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

/** Headings that end a draft "Your options" section. */
const OUTAGE_OPTIONS_SECTION_ENDS = new Set([
  "Bottom line:",
  "What this means:",
  "Risks or constraints:",
  "Best authorities to inspect or cite:",
  "Possibly relevant, not confirmed to apply:",
  "Evidence gap:",
  "Qualification:",
]);

/** A list item line: a bullet (-, *, +, \u2022) or a number or letter marker, then a space and text. */
const OUTAGE_OPTION_ITEM = /^\s*(?:[-*+\u2022]|\d{1,3}[.)]|\(\d{1,3}\)|\(?[A-Za-z]\)|\(?[ivxIVX]{1,4}\))\s+\S/;

/** A heading line by its form: a listed section end, a # heading, or a line wholly in bold marks. */
function isOutageMarkedHeading(trimmed: string): boolean {
  return OUTAGE_OPTIONS_SECTION_ENDS.has(trimmed) || /^#{1,6}\s/.test(trimmed) || /^(\*\*|__)[^*_\s].*\1\s*:?$/.test(trimmed);
}

/** A heading-like line, listed or not: a marked heading or a short line ending in a colon. */
function isOutageHeadingLike(trimmed: string): boolean {
  return isOutageMarkedHeading(trimmed) || /^[A-Za-z][^.!?[\]]{0,60}:$/.test(trimmed);
}

/** The match key of a line for option text: its words before the first bracket, folded. */
function optionLeadKey(line: string): string {
  const head = line.split("[")[0];
  return (head.trim() ? head : line).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Text directly under each "Your options" heading of a draft, before any list item, blank line or
 * heading, as match keys: the text a draft writes on or right under its options heading. Read from the
 * draft before any prune, so a paragraph that sat after option items the claim check later removed is
 * not taken for option text.
 */
export function outageOptionLeadText(answerText: string): string[] {
  const leads: string[] = [];
  let open = false;
  for (const line of String(answerText ?? "").split("\n")) {
    const trimmed = line.trim();
    if (/^(?:\*\*)?Your options\s*:?(?:\*\*)?$/i.test(trimmed)) {
      open = true;
    } else if (open && trimmed && !isOutageHeadingLike(trimmed) && !OUTAGE_OPTION_ITEM.test(line)) {
      const key = optionLeadKey(trimmed);
      if (key) leads.push(key);
    } else {
      open = false;
    }
  }
  return leads;
}

/** Text directly under an options heading introduces the option list only when list items follow it. */
function introducesOptionList(lines: string[], index: number): boolean {
  let next = index + 1;
  while (next < lines.length && lines[next].trim() && !isOutageMarkedHeading(lines[next].trim()) && !OUTAGE_OPTION_ITEM.test(lines[next])) next += 1;
  while (next < lines.length && !lines[next].trim()) next += 1;
  return next < lines.length && !isOutageHeadingLike(lines[next].trim()) && OUTAGE_OPTION_ITEM.test(lines[next]);
}

/**
 * Every "Your options" section is dropped; the fixed options line stands once where the first one was.
 * The section is the heading, text directly under it that introduces the option list or that the draft
 * itself wrote there (optionLeads, read before the prune), the list items and their indented continuation lines. It ends at the
 * first blank line followed by text that is not a list item, at any other line that is not a list item,
 * and at any heading-like line, listed or not, so a paragraph or a section after the options list stays
 * visible.
 */
function replaceOutageOptions(lines: string[], optionLeads: ReadonlySet<string>): string[] {
  const out: string[] = [];
  let inOptions = false;
  let sawItem = false;
  let sawBlank = false;
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (/^(?:\*\*)?Your options\s*:?(?:\*\*)?$/i.test(trimmed)) {
      if (!out.includes(OUTAGE_OPTIONS_LINE)) out.push(OUTAGE_OPTIONS_LINE);
      inOptions = true;
      sawItem = false;
      sawBlank = false;
      return;
    }
    if (inOptions) {
      if (!trimmed) {
        sawBlank = true;
        out.push(line);
        return;
      }
      const headingLike = isOutageHeadingLike(trimmed);
      if (!headingLike && OUTAGE_OPTION_ITEM.test(line)) {
        sawItem = true;
        sawBlank = false;
        return;
      }
      if (!headingLike && sawItem && /^\s/.test(line)) return;
      if (!isOutageMarkedHeading(trimmed) && !sawItem && !sawBlank && (introducesOptionList(lines, index) || optionLeads.has(optionLeadKey(trimmed)))) return;
      inOptions = false;
    }
    out.push(line);
  });
  return out;
}

/** Act and forum qualifications to place again once the options section is gone. */
export type OutageDraftHedge = {
  authorities: GrammarAuthority[];
  actLabels?: string[];
  forumLabels?: string[];
  /** Option text of the draft before the prune, from outageOptionLeadText. */
  optionLeads?: string[];
};

/**
 * A served draft after an adjudication outage: the Bottom line heading is removed, so no line is
 * presented as the answer, and the do-not-quote marker sits once under the leading outage notice,
 * ahead of every draft section. The "Your options" section is replaced by the fixed options line;
 * every other draft line stays visible. Without a Bottom line only the options are replaced.
 * With a hedge, the act and forum qualifications are placed again, so a qualification that sat on a
 * dropped option line moves to the first remaining claim that cites the same source.
 */
export function demoteOutageDraft(answerText: string, hedge?: OutageDraftHedge): string {
  const demoted = demoteOutageDraftText(answerText, new Set(hedge?.optionLeads ?? []));
  const actLabels = hedge?.actLabels ?? [];
  const forumLabels = hedge?.forumLabels ?? [];
  if (!hedge || !demoted.trim() || (actLabels.length === 0 && forumLabels.length === 0)) return demoted;
  return applyStructuredHedge(demoted, assessCitations(demoted, hedge.authorities), { actLabels, forumLabels });
}

function demoteOutageDraftText(answerText: string, optionLeads: ReadonlySet<string> = new Set()): string {
  const lines = replaceOutageOptions(answerText.split("\n"), optionLeads);
  if (!lines.some((line) => line.trim() === "Bottom line:")) return lines.join("\n");
  // A marker line already in the draft is dropped, so the one marker always sits under the notice.
  const kept = lines.filter((line) => line.trim() !== "Bottom line:" && line.trim() !== OUTAGE_DRAFT_MARKER);
  const body = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const rest = body.startsWith(OUTAGE_NOTICE_SECTION) ? body.slice(OUTAGE_NOTICE_SECTION.length).trim() : body;
  return [OUTAGE_NOTICE_SECTION, OUTAGE_DRAFT_MARKER, rest].filter(Boolean).join("\n\n");
}

export function appendEvidenceGapSection(
  answerText: string,
  evidenceGaps: string[],
): string {
  const gaps = evidenceGaps
    .map((gap) => normalizeWhitespace(gap))
    .filter(Boolean);

  if (gaps.length === 0) {
    return normalizeAnswerFormatting(answerText);
  }

  const rendered = gaps.map(
    (gap) =>
      `- Open Order did not retrieve authority establishing ${gap}. That unresolved point should not be treated as proved either way.`,
  );

  return [
    normalizeAnswerFormatting(answerText),
    "",
    "Evidence gap:",
    ...rendered,
  ]
    .join("\n")
    .trim();
}

/** The stage word follows the stage that actually ran. A deadline before recovery is adjudication. */
export function withholdingStage(input: {
  adjudicated: boolean;
  recoveryRan: boolean;
  recoveryStatus?: string;
}): "selection" | "adjudication" | "recovery" {
  if (!input.adjudicated) return "selection";
  if (input.recoveryRan || input.recoveryStatus === "v40_no_governing_witness") return "recovery";
  return "adjudication";
}

export function buildFallbackAnswer(input: {
  question: string;
  planIntent: string;
  authorities: ProceduralSearchResult[];
  effectiveCorpus: string | null;
  fallbackReason: string;
  // v38: describe the actual failure boundary; do not claim that retrieved
  // evidence was absent merely because selection rejected every candidate.
  failureClass?: "selection" | "provider" | "validation" | "drafting_unavailable" | "validation_unavailable";
  retrievedEvidenceCount?: number;
  unconfirmedAuthorities?: ProceduralSearchResult[];
  withheldStage?: "selection" | "adjudication" | "recovery";
}): string {
  const best = input.authorities.slice(0, 4);
  // A ruling is shown with the SR cue; the decline path stays unit-level.
  const citations = best.map((authority) => `[${emissionLabel(authority.citationLabel)}]`);
  const foundButRejected = input.failureClass === "selection" &&
    (input.retrievedEvidenceCount ?? 0) > 0;
  const providerFailure = input.failureClass === "provider";
  const draftingUnavailable = input.failureClass === "drafting_unavailable";
  const validationUnavailable = input.failureClass === "validation_unavailable";

  const unconfirmed = input.unconfirmedAuthorities ?? [];
  const unconfirmedOnly = unconfirmed.length > 0 && best.length === 0;
  const withheldStage = input.withheldStage ?? "selection";
  // An operation that did not complete is named first, even when no source was confirmed.
  const bottomLine = draftingUnavailable
    ? (best.length > 0
      ? `Answer generation did not complete; the selected authorities are available for inspection ${citations.join(" ")}.`
      : "Answer generation did not complete.")
    : validationUnavailable
      ? (best.length > 0
        ? `The claim check did not complete; the selected authorities are available for inspection ${citations.join(" ")}.`
        : "The claim check did not complete.")
    : unconfirmedOnly
      ? "Sources were retrieved, but none was confirmed to govern the act asked about."
      : providerFailure
        ? (best.length > 0
          ? `The AI provider could not complete an answer; the selected authorities are available below for inspection ${citations.join(" ")}.`
          : "The AI provider could not complete an answer.")
        : foundButRejected
          ? "Retrieval found possible authorities, but none passed source-grounded selection; no procedural conclusion can be made from this result."
          : best.length > 0
            ? `${WITHHELD_BODY_LEAD} ${citations.join(" ")}.`
            : "No sufficiently relevant authority was retrieved to support a procedural conclusion.";

  const whatThisMeans = foundButRejected
    ? "The retrieval candidates and the final authority selection are separate checks; the latter was inconclusive."
    : best.length > 0
      ? `Treat the authorities below as inspection points rather than as a synthesised answer ${citations[0]}.`
      : "A narrower search or additional authority is needed before giving procedural advice.";

  const inspect =
    best.length > 0
      ? best
          .map((authority) => {
            const why =
              authority.heading?.trim() ||
              authority.path[authority.path.length - 1] ||
              "Relevant authority";

            return `- [${emissionLabel(authority.citationLabel)}] ${why}`;
          })
          .join("\n")
      : unconfirmedOnly
        ? "- Sources were retrieved, but none was confirmed to govern the act asked about."
        : foundButRejected
          ? `- Retrieved candidates were withheld at ${withheldStage}.`
          : "- No authorities were retrieved.";

  const unconfirmedList = unconfirmed;
  const unconfirmedText = unconfirmedList.length > 0
    ? [
      "Possibly relevant, not confirmed to apply:",
      ...unconfirmedList.map((authority) =>
        `- [${emissionLabel(authority.citationLabel)}] has not been confirmed to govern the specific act asked about. Check that it applies before relying on it.`),
    ].join("\n")
    : "";

  return [
    "Bottom line:",
    bottomLine,
    "",
    "What this means:",
    whatThisMeans,
    "",
    "Risks or constraints:",
    `- A substantive answer was withheld because ${
      input.failureClass === "drafting_unavailable" ? "answer generation did not complete" :
      input.failureClass === "validation_unavailable" ? "the claim check did not complete" :
      input.failureClass === "provider" ? "an answer could not be completed" :
      input.failureClass === "selection" ? "no source was confirmed to govern this question" :
      "the drafted answer could not be grounded in the retrieved sources"
    }.`,
    "",
    "Best authorities to inspect or cite:",
    inspect,
    ...(unconfirmedText ? ["", unconfirmedText] : []),
  ].join("\n");
}