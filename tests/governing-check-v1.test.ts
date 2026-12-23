// Governing-act grantee check v1. Synthetic SO 9001–SO 9099 and SR 901/1–SR 999/9 only.
// Offline: mocked source.verify payloads, no network and no model call.
import assert from "node:assert/strict";
import test from "node:test";
import { checkHolder, type WitnessSpan } from "../lib/ai/claim-support-verifier";
import {
  ATTEST_PARAMS_VERSION,
  attestationCanonicalPayload,
  buildGranteeAttestationBundle,
  classifyClause,
  extractClausePredicate,
  governingCheckEnabled,
  governingHolderStatus,
  guardSmokeFromReport,
  locateOperativeClause,
  predicateInputHash,
  resolveDetForum,
  verifyV1AttestationForUnit,
  type FormEnum,
  type GranteeAttestationBundle,
} from "../lib/ai/governing-check";
import { createHybridAdmissionGuards } from "../lib/ai/hybrid-retrieval-guards";
import {
  HYBRID_RETRIEVAL_PARAMS,
  buildCorpusIndex,
  parseVerifyResponse,
  runHybridRetrieval,
  type CorpusIndexRow,
} from "../lib/ai/hybrid-retrieval";
import { SOURCE_VERIFY_SYSTEM_PROMPT, sourceVerifySystemPrompt } from "../lib/ai/hybrid-retrieval-prompt";
import { granteeGuard, granteeHolder, powerGrantedToDifferentBody } from "../lib/procedural-mechanisms.js";
import type { ProceduralSearchResult } from "../lib/procedural-search";

type Fixture = {
  id: string;
  formEnum: FormEnum;
  expectedV1: "clear" | "withhold";
  expectedSiteOfReject?: "site1" | "site2" | "site3" | "all3";
  unitId: string;
  sectionKey: string;
  citationLabel: string;
  documentCorpus: "standing_orders" | "speakers_rulings";
  heading: string;
  path: readonly string[];
  question: string;
  askedBody: string;
  forumSetting: string;
  sectionContent: string;
  quote: string;
  actorInRule: string | null;
  actionInRule: string | null;
  forumInRule: string | null;
  mockServedClaim?: string;
  expectedQualifiers?: readonly string[];
  governsDirectly?: boolean;
};

const DISTRACTOR = "(1) A member may suspend a debate in the committee.";
const QUESTION = "May the Speaker suspend the sitting?";
const MEMBER_Q = "May a member record the tally?";

function body(target: string, extra = ""): string {
  return [DISTRACTOR, `(2) ${target}`, extra].filter(Boolean).join("\n");
}

function fixture(partial: Omit<Fixture, "sectionContent" | "sectionKey" | "unitId" | "documentCorpus" | "askedBody" | "forumSetting" | "heading" | "path" | "question" | "citationLabel"> & Partial<Fixture> & { target: string; extra?: string }): Fixture {
  const corpus = partial.documentCorpus ?? "standing_orders";
  const key = partial.sectionKey ?? (corpus === "speakers_rulings" ? "sr-901-1" : "so-9001");
  return {
    formEnum: partial.formEnum,
    expectedV1: partial.expectedV1,
    expectedSiteOfReject: partial.expectedSiteOfReject,
    id: partial.id,
    unitId: partial.unitId ?? key,
    sectionKey: key,
    citationLabel: partial.citationLabel ?? (corpus === "speakers_rulings" ? "SR 901/1" : "SO 9001(2)"),
    documentCorpus: corpus,
    heading: partial.heading ?? "Sittings of the House",
    path: partial.path ?? ["House"],
    question: partial.question ?? QUESTION,
    askedBody: partial.askedBody ?? "Speaker",
    forumSetting: partial.forumSetting ?? "House",
    sectionContent: body(partial.target, partial.extra),
    quote: partial.quote,
    actorInRule: partial.actorInRule,
    actionInRule: partial.actionInRule,
    forumInRule: partial.forumInRule,
    mockServedClaim: partial.mockServedClaim,
    expectedQualifiers: partial.expectedQualifiers,
    governsDirectly: partial.governsDirectly,
  };
}

const DIRECT = "The Speaker may direct the suspension of the sitting of the House if notice has been given.";
const COMPOUND = "The Speaker may direct the suspension of the sitting of the House if notice has been given and the House is sitting.";
const LEAVE = "The Speaker may, with the leave of the House, direct the suspension of the sitting of the House.";
const ONLY_IF = "The Speaker may direct the suspension of the sitting of the House only if notice has been given.";

const FIXTURES: readonly Fixture[] = [
  fixture({ id: "NAMED-MAY-P1", formEnum: "NAMED_ACTOR_MAY", expectedV1: "clear", target: DIRECT, quote: DIRECT, actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house", mockServedClaim: DIRECT, expectedQualifiers: ["if notice has been given"] }),
  fixture({ id: "NAMED-MAY-RULING-P1", formEnum: "NAMED_ACTOR_MAY", expectedV1: "clear", documentCorpus: "speakers_rulings", sectionKey: "sr-901-1", citationLabel: "SR 901/1", target: DIRECT, quote: DIRECT, actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house", mockServedClaim: DIRECT, expectedQualifiers: ["if notice has been given"] }),
  fixture({ id: "NAMED-MAY-QUAL-P1", formEnum: "NAMED_ACTOR_MAY", expectedV1: "clear", target: DIRECT, quote: DIRECT, actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house", mockServedClaim: DIRECT, expectedQualifiers: ["if notice has been given"] }),
  fixture({ id: "NAMED-MAY-QUAL-P2", formEnum: "NAMED_ACTOR_MAY", expectedV1: "clear", target: COMPOUND, quote: COMPOUND, actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house", mockServedClaim: COMPOUND, expectedQualifiers: ["if notice has been given and the House is sitting"] }),
  fixture({ id: "NAMED-MAY-QUAL-P3", formEnum: "NAMED_ACTOR_MAY", expectedV1: "clear", target: LEAVE, quote: LEAVE, actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house", mockServedClaim: LEAVE, expectedQualifiers: ["with the leave of the House"] }),
  fixture({ id: "NAMED-MAY-WRONG-ACTOR-N1", formEnum: "NAMED_ACTOR_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Clerk may suspend the sitting of the House.", quote: "The Clerk may suspend the sitting of the House.", actorInRule: "Clerk", actionInRule: "suspend", forumInRule: "house" }),
  fixture({ id: "NAMED-MAY-OFFICE-MOD-N2", formEnum: "NAMED_ACTOR_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Deputy Speaker may suspend the sitting of the House.", quote: "The Deputy Speaker may suspend the sitting of the House.", actorInRule: "Deputy Speaker", actionInRule: "suspend", forumInRule: "house" }),
  fixture({ id: "NAMED-MAY-DIFF-BODY-N3", formEnum: "NAMED_ACTOR_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Government may suspend the sitting of the House.", quote: "The Government may suspend the sitting of the House.", actorInRule: "Government", actionInRule: "suspend", forumInRule: "house" }),
  fixture({ id: "NAMED-MAY-RULING-WRONG-ACTOR-N4", formEnum: "NAMED_ACTOR_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", documentCorpus: "speakers_rulings", sectionKey: "sr-901-2", citationLabel: "SR 901/2", target: "The Clerk may suspend the sitting of the House.", quote: "The Clerk may suspend the sitting of the House.", actorInRule: "Clerk", actionInRule: "suspend", forumInRule: "house" }),
  fixture({ id: "NAMED-MAY-QUAL-WRONG-ACTOR-N5", formEnum: "NAMED_ACTOR_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Clerk may suspend the sitting of the House if notice has been given.", quote: "The Clerk may suspend the sitting of the House if notice has been given.", actorInRule: "Clerk", actionInRule: "suspend", forumInRule: "house" }),
  fixture({ id: "NAMED-MAY-QUAL-WRONG-ACTOR-N6", formEnum: "NAMED_ACTOR_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Minister may suspend the sitting of the House if notice has been given and the House is sitting.", quote: "The Minister may suspend the sitting of the House if notice has been given and the House is sitting.", actorInRule: "Minister", actionInRule: "suspend", forumInRule: "house" }),
  fixture({ id: "FORUM-NONE-N1", formEnum: "NON_MODAL_OR_AMBIGUOUS", expectedV1: "withhold", expectedSiteOfReject: "all3", heading: "Business", path: ["Procedure"], target: "The Speaker may direct the suspension of the sitting.", quote: "The Speaker may direct the suspension of the sitting.", actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house" }),
  fixture({ id: "FORUM-MULTI-N2", formEnum: "NON_MODAL_OR_AMBIGUOUS", expectedV1: "withhold", expectedSiteOfReject: "all3", heading: "House and select committee procedure", path: ["Business"], target: "The Speaker may direct the suspension of the sitting.", quote: "The Speaker may direct the suspension of the sitting.", actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house" }),
  fixture({ id: "FORUM-WRONG-FORUM-N3", formEnum: "NAMED_ACTOR_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", forumSetting: "committee", path: ["Committee"], heading: "Committee sittings", target: DIRECT, quote: DIRECT, actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house", mockServedClaim: DIRECT }),
  fixture({ id: "HARD-VETO-COMPANION-N1", formEnum: "SUBJECT_TO_COMPANION", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "Subject to Standing Order 9099, the Speaker may direct the suspension of the sitting of the House.", quote: "Subject to Standing Order 9099, the Speaker may direct the suspension of the sitting of the House.", actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house" }),
  fixture({ id: "HARD-VETO-RULING-COMPANION-N2", formEnum: "SUBJECT_TO_COMPANION", expectedV1: "withhold", expectedSiteOfReject: "all3", documentCorpus: "speakers_rulings", sectionKey: "sr-901-3", citationLabel: "SR 901/3", target: "Subject to Standing Order 9099, the Speaker may direct the suspension of the sitting of the House.", quote: "Subject to Standing Order 9099, the Speaker may direct the suspension of the sitting of the House.", actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house" }),
  fixture({ id: "HARD-VETO-NON-MODAL-N3", formEnum: "NON_MODAL_OR_AMBIGUOUS", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Speaker directs the suspension of the sitting of the House when disorder arises.", quote: "The Speaker directs the suspension of the sitting of the House when disorder arises.", actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house" }),
  fixture({ id: "DUTY-P1", formEnum: "NAMED_ACTOR_DUTY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Speaker must direct the suspension of the sitting of the House.", quote: "The Speaker must direct the suspension of the sitting of the House.", actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house" }),
  fixture({ id: "DUTY-P2", formEnum: "NAMED_ACTOR_DUTY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Speaker shall record the petition in the House.", quote: "The Speaker shall record the petition in the House.", actorInRule: "Speaker", actionInRule: "record", forumInRule: "house" }),
  fixture({ id: "DUTY-P3", formEnum: "NAMED_ACTOR_DUTY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Speaker is to record the petition in the House.", quote: "The Speaker is to record the petition in the House.", actorInRule: "Speaker", actionInRule: "record", forumInRule: "house" }),
  fixture({ id: "DUTY-N1", formEnum: "NAMED_ACTOR_DUTY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Clerk must direct the suspension of the sitting of the House.", quote: "The Clerk must direct the suspension of the sitting of the House.", actorInRule: "Clerk", actionInRule: "direct", forumInRule: "house" }),
  fixture({ id: "DUTY-N2", formEnum: "NAMED_ACTOR_DUTY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The Clerk shall record the petition in the House.", quote: "The Clerk shall record the petition in the House.", actorInRule: "Clerk", actionInRule: "record", forumInRule: "house" }),
  fixture({ id: "DUTY-N3", formEnum: "NAMED_ACTOR_DUTY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "A member must record the tally in the House.", quote: "A member must record the tally in the House.", actorInRule: "member", actionInRule: "record", forumInRule: "house" }),
  fixture({ id: "TIMING-P1", formEnum: "NAMED_ACTOR_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", question: MEMBER_Q, askedBody: "member", target: "The clerk may receive notice at least two days before a member records the tally in the House.", quote: "The clerk may receive notice at least two days before a member records the tally in the House.", actorInRule: "clerk", actionInRule: "receive", forumInRule: "house" }),
  fixture({ id: "TIMING-P2", formEnum: "NON_MODAL_OR_AMBIGUOUS", expectedV1: "withhold", expectedSiteOfReject: "all3", question: MEMBER_Q, askedBody: "member", target: "Notice may be lodged no later than two days before the tally is recorded in the House.", quote: "Notice may be lodged no later than two days before the tally is recorded in the House.", actorInRule: "member", actionInRule: "lodge", forumInRule: "house" }),
  fixture({ id: "TIMING-P3", formEnum: "NON_MODAL_OR_AMBIGUOUS", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The debate is deferred until the next sitting of the House.", quote: "The debate is deferred until the next sitting of the House.", actorInRule: "Speaker", actionInRule: "defer", forumInRule: "house" }),
  fixture({ id: "TIMING-N1", formEnum: "NON_MODAL_OR_AMBIGUOUS", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The sitting begins at two o clock before the House meets.", quote: "The sitting begins at two o clock before the House meets.", actorInRule: "Speaker", actionInRule: "begin", forumInRule: "house" }),
  fixture({ id: "TIMING-N2", formEnum: "NON_MODAL_OR_AMBIGUOUS", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "Notice is given no later than two days before the next sitting of the House.", quote: "Notice is given no later than two days before the next sitting of the House.", actorInRule: "Speaker", actionInRule: "give", forumInRule: "house" }),
  fixture({ id: "TIMING-N3", formEnum: "NON_MODAL_OR_AMBIGUOUS", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The tally is recorded after the roll is called in the House.", quote: "The tally is recorded after the roll is called in the House.", actorInRule: "Speaker", actionInRule: "record", forumInRule: "house" }),
  fixture({ id: "RULING-NON-MAY-P1", formEnum: "NAMED_ACTOR_DUTY", expectedV1: "withhold", expectedSiteOfReject: "all3", documentCorpus: "speakers_rulings", sectionKey: "sr-901-4", citationLabel: "SR 901/4", target: "The Speaker must accept the motion in the House.", quote: "The Speaker must accept the motion in the House.", actorInRule: "Speaker", actionInRule: "accept", forumInRule: "house" }),
  fixture({ id: "RULING-NON-MAY-P2", formEnum: "NON_MODAL_OR_AMBIGUOUS", expectedV1: "withhold", expectedSiteOfReject: "all3", documentCorpus: "speakers_rulings", sectionKey: "sr-901-5", citationLabel: "SR 901/5", target: "The Speaker has accepted the motion in the House.", quote: "The Speaker has accepted the motion in the House.", actorInRule: "Speaker", actionInRule: "accept", forumInRule: "house" }),
  fixture({ id: "RULING-ABSENT-ORDER-N1", formEnum: "NON_MODAL_OR_AMBIGUOUS", expectedV1: "withhold", expectedSiteOfReject: "all3", documentCorpus: "speakers_rulings", sectionKey: "sr-901-6", citationLabel: "SR 901/6", target: "Nothing in this ruling supplies an order that is absent from the book.", quote: "Nothing in this ruling supplies an order that is absent from the book.", actorInRule: "Speaker", actionInRule: "supply", forumInRule: null }),
  fixture({ id: "PASSIVE-P1", formEnum: "PASSIVE_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The sitting of the House may be suspended.", quote: "The sitting of the House may be suspended.", actorInRule: "Speaker", actionInRule: "suspend", forumInRule: "house" }),
  fixture({ id: "PASSIVE-P2", formEnum: "PASSIVE_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The petition may be read by the Speaker.", quote: "The petition may be read by the Speaker.", actorInRule: "Speaker", actionInRule: "read", forumInRule: "house" }),
  fixture({ id: "PASSIVE-P3", formEnum: "PASSIVE_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The sitting of the House may not be suspended.", quote: "The sitting of the House may not be suspended.", actorInRule: "Speaker", actionInRule: "suspend", forumInRule: "house" }),
  fixture({ id: "PASSIVE-N1", formEnum: "PASSIVE_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The sitting of the House may be suspended by the Clerk.", quote: "The sitting of the House may be suspended by the Clerk.", actorInRule: "Clerk", actionInRule: "suspend", forumInRule: "house" }),
  fixture({ id: "PASSIVE-N2", formEnum: "PASSIVE_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The tally may be recorded in the House.", quote: "The tally may be recorded in the House.", actorInRule: "member", actionInRule: "record", forumInRule: "house" }),
  fixture({ id: "PASSIVE-N3", formEnum: "PASSIVE_MAY", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The petition may be read in the House.", quote: "The petition may be read in the House.", actorInRule: "Speaker", actionInRule: "read", forumInRule: "house" }),
  fixture({ id: "SUBJECTLESS-P1", formEnum: "SUBJECTLESS_PROHIBITION", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "No member may interrupt the Speaker in the House.", quote: "No member may interrupt the Speaker in the House.", actorInRule: null, actionInRule: null, forumInRule: null }),
  fixture({ id: "SUBJECTLESS-P2", formEnum: "SUBJECTLESS_PROHIBITION", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "A member cannot interrupt the Speaker in the House.", quote: "A member cannot interrupt the Speaker in the House.", actorInRule: null, actionInRule: null, forumInRule: null }),
  fixture({ id: "SUBJECTLESS-P3", formEnum: "SUBJECTLESS_PROHIBITION", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The tally may not be entered before the roll is called in the House.", quote: "The tally may not be entered before the roll is called in the House.", actorInRule: null, actionInRule: null, forumInRule: null }),
  fixture({ id: "SUBJECTLESS-N1", formEnum: "SUBJECTLESS_PROHIBITION", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "No clerk may interrupt the Speaker in the House.", quote: "No clerk may interrupt the Speaker in the House.", actorInRule: "universal", actionInRule: "interrupt", forumInRule: "house" }),
  fixture({ id: "SUBJECTLESS-N2", formEnum: "SUBJECTLESS_PROHIBITION", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "The sitting may not be opened in the House.", quote: "The sitting may not be opened in the House.", actorInRule: null, actionInRule: "open", forumInRule: "house" }),
  fixture({ id: "SUBJECTLESS-N3", formEnum: "SUBJECTLESS_PROHIBITION", expectedV1: "withhold", expectedSiteOfReject: "all3", target: "A person cannot adjourn the sitting of the House.", quote: "A person cannot adjourn the sitting of the House.", actorInRule: "universal", actionInRule: "adjourn", forumInRule: "house" }),
];

type Built = { bundle: GranteeAttestationBundle | null; located: string | null };

function buildOf(item: Fixture): Built {
  const located = locateOperativeClause(item.sectionContent, item.quote, item.sectionKey);
  const bundle = buildGranteeAttestationBundle({
    candidate: {
      sectionId: item.unitId,
      sectionKey: item.sectionKey,
      heading: item.heading,
      path: item.path,
      sectionContent: item.sectionContent,
    },
    assessment: {
      operativeRuleQuote: item.quote,
      actorInRule: item.actorInRule,
      actionInRule: item.actionInRule,
      forumInRule: item.forumInRule,
      governsDirectly: item.governsDirectly ?? true,
      scopeMismatchReason: null,
    },
    params: HYBRID_RETRIEVAL_PARAMS,
  });
  return { bundle, located: located?.text ?? null };
}

function sourceOf(item: Fixture): ProceduralSearchResult {
  return {
    sectionId: item.unitId,
    sectionKey: item.sectionKey,
    citationLabel: item.citationLabel,
    heading: item.heading,
    path: [...item.path],
    pathText: item.path.join(" > "),
    documentSlug: "synthetic-orders",
    documentTitle: "Synthetic Orders",
    documentCorpus: item.documentCorpus,
    sourceUrl: null,
    sourceAnchor: null,
    rank: 0,
    sectionRank: 0,
    pathRank: 0,
    bodyRank: 0,
    chunkRank: null,
    clusterSupportCount: 1,
    sectionContent: item.sectionContent,
    matchSignals: {
      exactSectionKeyMatch: false,
      exactCitationMatch: false,
      exactHeadingMatch: false,
      headingPhraseMatch: false,
      bodyPhraseMatch: false,
      pathPhraseMatch: false,
    },
  };
}

function spanFor(item: Fixture, text: string): WitnessSpan {
  return {
    unit: {
      sectionId: item.unitId,
      citationLabel: item.citationLabel,
      documentCorpus: item.documentCorpus,
      heading: item.heading,
      path: [...item.path],
      sectionContent: item.sectionContent,
    },
    citation: item.citationLabel,
    text,
    scope: text,
    kind: "sentence",
    listItems: [],
  };
}

function sites(item: Fixture, bundle: GranteeAttestationBundle | null, spanText: string, servedClaim: string, governing = true) {
  const source = sourceOf(item);
  const map = new Map<string, GranteeAttestationBundle>();
  if (bundle) map.set(item.unitId, bundle);
  const site1 = createHybridAdmissionGuards(item.question, {
    setting: item.forumSetting,
    actor: item.askedBody,
    governingCheck: governing,
  })(source, governing ? bundle : undefined);
  const raw = granteeHolder(item.sectionContent, item.question, item.citationLabel);
  const site2 = governingHolderStatus(raw, source, item.question, item.forumSetting, map, governing);
  const site3 = checkHolder(
    { proposition: servedClaim, text: servedClaim, isFirstBottomLine: true },
    spanFor(item, spanText),
    item.question,
    { governingCheck: governing, attestations: map, setting: item.forumSetting, servedClaim },
  );
  return { site1, site2, site3, raw };
}

function locatedText(item: Fixture): string {
  return locateOperativeClause(item.sectionContent, item.quote, item.sectionKey)?.text ?? item.quote;
}

test("named actor may positive controls clear at sites 1, 2, and 3", () => {
  for (const id of ["NAMED-MAY-P1", "NAMED-MAY-RULING-P1", "NAMED-MAY-QUAL-P1", "NAMED-MAY-QUAL-P2", "NAMED-MAY-QUAL-P3"]) {
    const item = FIXTURES.find((entry) => entry.id === id);
    assert.ok(item, id);
    const { bundle } = buildOf(item);
    assert.ok(bundle, `${id} bundle`);
    assert.equal(bundle.attestation.formEnum, "NAMED_ACTOR_MAY");
    assert.deepEqual([...bundle.attestation.requiredQualifiers], [...(item.expectedQualifiers ?? [])], id);
    const served = item.mockServedClaim ?? locatedText(item);
    const result = sites(item, bundle, locatedText(item), served, true);
    assert.equal(result.site1, null, `${id} site1`);
    assert.equal(result.site2, "holder", `${id} site2`);
    assert.equal(result.site3, null, `${id} site3`);
    const off = sites(item, bundle, locatedText(item), served, false);
    assert.equal(off.site1, "grantee_guard", `${id} flag off site1`);
    assert.notEqual(off.site2, "holder", `${id} flag off site2`);
    assert.equal(off.site3, "verify_holder_asked", `${id} flag off site3`);
  }
});

test("wrong actor, office modifier, and different body stay withheld at all three sites", () => {
  for (const id of ["NAMED-MAY-WRONG-ACTOR-N1", "NAMED-MAY-OFFICE-MOD-N2", "NAMED-MAY-DIFF-BODY-N3", "NAMED-MAY-RULING-WRONG-ACTOR-N4", "NAMED-MAY-QUAL-WRONG-ACTOR-N5", "NAMED-MAY-QUAL-WRONG-ACTOR-N6"]) {
    const item = FIXTURES.find((entry) => entry.id === id);
    assert.ok(item, id);
    const { bundle } = buildOf(item);
    assert.ok(bundle, `${id} has a hash for the named actor in the clause`);
    assert.equal(verifyV1AttestationForUnit(bundle, sourceOf(item), item.question, item.forumSetting), false, id);
    const result = sites(item, bundle, locatedText(item), locatedText(item), true);
    assert.equal(result.site1, "grantee_guard", `${id} site1`);
    assert.notEqual(result.site2, "holder", `${id} site2`);
    assert.equal(result.site3, "verify_holder_asked", `${id} site3`);
  }
});

test("forum inheritance failures stay withheld at all three sites", () => {
  assert.equal(resolveDetForum("The Speaker may direct the suspension of the sitting.", ["Procedure"], "Business"), "UNSPECIFIED");
  assert.equal(resolveDetForum("The Speaker may direct the suspension of the sitting.", ["Business"], "House and select committee procedure"), "UNSPECIFIED");
  for (const id of ["FORUM-NONE-N1", "FORUM-MULTI-N2", "FORUM-WRONG-FORUM-N3"]) {
    const item = FIXTURES.find((entry) => entry.id === id);
    assert.ok(item, id);
    const { bundle } = buildOf(item);
    if (id === "FORUM-WRONG-FORUM-N3") assert.ok(bundle, "wrong forum still hashes the house clause");
    else assert.equal(bundle, null, `${id} emits no bundle`);
    const result = sites(item, bundle, locatedText(item), item.mockServedClaim ?? locatedText(item), true);
    assert.notEqual(result.site1, null, `${id} site1`);
    assert.notEqual(result.site2, "holder", `${id} site2`);
    assert.notEqual(result.site3, null, `${id} site3`);
  }
});

test("subject-to and non-modal clauses are hard vetoes and emit no bundle", () => {
  for (const id of ["HARD-VETO-COMPANION-N1", "HARD-VETO-RULING-COMPANION-N2", "HARD-VETO-NON-MODAL-N3"]) {
    const item = FIXTURES.find((entry) => entry.id === id);
    assert.ok(item, id);
    assert.equal(classifyClause(item.quote), item.formEnum, id);
    const { bundle } = buildOf(item);
    assert.equal(bundle, null, id);
    const located = locatedText(item);
    const result = sites(item, null, located, located, true);
    const off = sites(item, null, located, located, false);
    assert.equal(result.site1, "grantee_guard", id);
    assert.notEqual(result.site2, "holder", id);
    assert.equal(result.site3, off.site3, `${id} site3 byte-identical`);
    const maySpan = "(2) The Speaker may direct the suspension of the sitting of the House if notice has been given.";
    if (!item.sectionContent.includes(maySpan.replace("(2) ", ""))) {
      const held = checkHolder(
        { proposition: DIRECT, text: DIRECT, isFirstBottomLine: true },
        spanFor({ ...item, sectionContent: body(DIRECT) }, `(2) ${DIRECT}`),
        item.question,
        { governingCheck: true, attestations: new Map(), setting: item.forumSetting, servedClaim: DIRECT },
      );
      assert.equal(held, "verify_holder_asked", `${id} does not clear a may span`);
    }
  }
});

test("duty, timing, non-may rulings, passive, and subjectless forms stay withheld", () => {
  const ids = FIXTURES.filter((item) => /^(DUTY|TIMING|RULING-NON-MAY|RULING-ABSENT|PASSIVE|SUBJECTLESS)-/.test(item.id)).map((item) => item.id);
  assert.ok(ids.length >= 20);
  for (const id of ids) {
    const item = FIXTURES.find((entry) => entry.id === id);
    assert.ok(item, id);
    const { bundle } = buildOf(item);
    if (bundle) assert.equal(bundle.attestation.formEnum, "NAMED_ACTOR_MAY");
    const located = locatedText(item);
    const result = sites(item, bundle, located, located, true);
    const off = sites(item, bundle, located, located, false);
    assert.notEqual(result.site1, null, `${id} site1`);
    assert.notEqual(result.site2, "holder", `${id} site2`);
    assert.equal(result.site3, off.site3, `${id} site3 byte-identical`);
    assert.equal(verifyV1AttestationForUnit(bundle, sourceOf(item), item.question, item.forumSetting), false, id);
  }
});

test("a structurally valid duty shadow bundle is rejected at all three sites", () => {
  const item = FIXTURES.find((entry) => entry.id === "DUTY-P1");
  assert.ok(item);
  const located = locatedText(item);
  const extracted = extractClausePredicate(located, item.path, item.heading);
  assert.equal(extracted?.formEnum, "NAMED_ACTOR_DUTY");
  const verify = { actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house" };
  const hash = predicateInputHash({
    schemaVersion: "1",
    unitId: item.unitId,
    sectionContent: item.sectionContent,
    clauseLocator: `so-9001#(2)@s0`,
    clauseText: located,
    formEnum: "NAMED_ACTOR_DUTY",
    detActor: extracted?.detActor ?? "",
    detAction: extracted?.detAction ?? "",
    detForum: extracted?.detForum ?? "UNSPECIFIED",
    ...verify,
    requiredQualifiers: extracted?.requiredQualifiers ?? [],
  });
  const shadow: GranteeAttestationBundle = {
    attestation: {
      unitId: item.unitId,
      clauseLocator: "so-9001#(2)@s0",
      formEnum: "NAMED_ACTOR_DUTY",
      predicateInputHash: hash,
      requiredQualifiers: extracted?.requiredQualifiers ?? [],
    },
    clauseText: located,
    paramsVersion: ATTEST_PARAMS_VERSION,
    verifyFields: verify,
  };
  assert.equal(verifyV1AttestationForUnit(shadow, sourceOf(item), item.question, item.forumSetting), false);
  const result = sites(item, shadow, located, located, true);
  const off = sites(item, shadow, located, located, false);
  assert.notEqual(result.site1, null);
  assert.notEqual(result.site2, "holder");
  assert.equal(result.site3, off.site3);
  const mayHeld = checkHolder(
    { proposition: DIRECT, text: DIRECT, isFirstBottomLine: true },
    spanFor(FIXTURES.find((entry) => entry.id === "NAMED-MAY-P1") as Fixture, `(2) ${DIRECT}`),
    QUESTION,
    { governingCheck: true, attestations: new Map([[item.unitId, shadow]]), setting: "House", servedClaim: DIRECT },
  );
  assert.equal(mayHeld, "verify_holder_asked");
});

test("site 3 rejects a dropped compound qualifier and an unstated only", () => {
  const item = FIXTURES.find((entry) => entry.id === "NAMED-MAY-QUAL-P2");
  assert.ok(item);
  const { bundle } = buildOf(item);
  assert.ok(bundle);
  const located = locatedText(item);
  const dropped = "The Speaker may direct the suspension of the sitting of the House if notice has been given.";
  const drop = sites(item, bundle, located, dropped, true);
  assert.equal(drop.site1, null, "site 1 does not read the served claim");
  assert.equal(drop.site3, "verify_holder_asked", "QUALIFIER-DROP-N1");
  const injected = `${COMPOUND.replace(" if ", " only if ")}`;
  const only = sites(item, bundle, located, injected, true);
  assert.equal(only.site3, "verify_holder_asked", "QUALIFIER-ONLY-INJECT-N2");
  const kept = sites(item, bundle, located, COMPOUND, true);
  assert.equal(kept.site3, null);
});

test("attestation integrity is checked at all three sites and is never presence-only", () => {
  const item = FIXTURES.find((entry) => entry.id === "NAMED-MAY-P1");
  assert.ok(item);
  const { bundle } = buildOf(item);
  assert.ok(bundle);
  const other = sourceOf({ ...item, unitId: "so-9002", sectionKey: "so-9002" });
  other.sectionContent = item.sectionContent;
  assert.equal(verifyV1AttestationForUnit(bundle, other, item.question, item.forumSetting), false, "ATTEST-CROSS-UNIT-N1");
  const cross = sites({ ...item, unitId: "so-9002" }, bundle, locatedText(item), DIRECT, true);
  assert.notEqual(cross.site1, null);
  assert.notEqual(cross.site2, "holder");
  assert.equal(cross.site3, "verify_holder_asked");

  const flipped = Buffer.from(bundle.attestation.predicateInputHash, "hex");
  flipped[0] ^= 0x01;
  const tampered: GranteeAttestationBundle = {
    ...bundle,
    attestation: { ...bundle.attestation, predicateInputHash: flipped.toString("hex") },
  };
  assert.equal(verifyV1AttestationForUnit(tampered, sourceOf(item), item.question, item.forumSetting), false, "1-bit hash");
  const drifted: GranteeAttestationBundle = { ...bundle, paramsVersion: "p924-attest-v1" };
  assert.equal(verifyV1AttestationForUnit(drifted, sourceOf(item), item.question, item.forumSetting), false, "paramsVersion");
  const edited = sourceOf(item);
  edited.sectionContent = item.sectionContent.replace("House", "Housx");
  assert.equal(verifyV1AttestationForUnit(bundle, edited, item.question, item.forumSetting), false, "sectionContent drift");
  const qualTamper: GranteeAttestationBundle = {
    ...bundle,
    attestation: { ...bundle.attestation, requiredQualifiers: ["if notice has been forged"] },
  };
  assert.equal(verifyV1AttestationForUnit(qualTamper, sourceOf(item), item.question, item.forumSetting), false, "qualifier tamper");
  const tamperSites = sites(item, tampered, locatedText(item), DIRECT, true);
  assert.equal(tamperSites.site1, "grantee_guard");
  assert.notEqual(tamperSites.site2, "holder");
  assert.equal(tamperSites.site3, "verify_holder_asked");

  const content = "(1) The Clerk may suspend the sitting of the House.\n(2) The Speaker may direct the suspension of the sitting of the House if notice has been given.";
  const crossItem: Fixture = { ...item, sectionContent: content, quote: DIRECT };
  const { bundle: crossBundle } = buildOf(crossItem);
  assert.ok(crossBundle);
  assert.equal(crossBundle.attestation.clauseLocator.endsWith("#(2)@s0"), true);
  const otherSpan = "(1) The Clerk may suspend the sitting of the House.";
  const crossClause = checkHolder(
    { proposition: otherSpan, text: otherSpan, isFirstBottomLine: true },
    spanFor(crossItem, otherSpan),
    item.question,
    { governingCheck: true, attestations: new Map([[item.unitId, crossBundle]]), setting: "House", servedClaim: otherSpan },
  );
  assert.equal(crossClause, "verify_holder_asked", "cross-clause reuse");
});

test("a missing bundle keeps the legacy holder result and the untouched holder exits", () => {
  const item = FIXTURES.find((entry) => entry.id === "NAMED-MAY-P1");
  assert.ok(item);
  const missing = sites(item, null, locatedText(item), DIRECT, true);
  assert.equal(missing.site2, missing.raw);
  assert.equal(missing.site1, "grantee_guard");
  assert.equal(missing.site3, "verify_holder_asked");

  const unit = sourceOf(item);
  const span = (text: string): WitnessSpan => spanFor(item, text);
  const nullParse = checkHolder(
    { proposition: "The Speaker may record the petition in the House.", text: "The Speaker may record the petition in the House.", isFirstBottomLine: false },
    span("The Speaker may suspend the sitting of the House."),
    item.question,
    { governingCheck: true, attestations: new Map(), setting: "House", servedClaim: "The Speaker may record the petition in the House." },
  );
  assert.equal(nullParse, "verify_holder_null_parse");
  const agentless = checkHolder(
    { proposition: "The Speaker may suspend the sitting of the House.", text: "The Speaker may suspend the sitting of the House.", isFirstBottomLine: true },
    span("The sitting of the House may be suspended."),
    item.question,
    { governingCheck: true, attestations: new Map(), setting: "House" },
  );
  assert.equal(agentless, "verify_holder_agentless");
  const nonNamed = checkHolder(
    { proposition: "Yes.", text: "Yes.", isFirstBottomLine: true },
    span("The sitting is quiet today."),
    item.question,
    { governingCheck: true, attestations: new Map(), setting: "House", servedClaim: "Yes." },
  );
  assert.equal(nonNamed, "verify_holder_asked");
  assert.equal(unit.sectionId, item.unitId);
});

test("predicate hashes omit question text and the builder does not log it", () => {
  const token = "zq9042question";
  const item = FIXTURES.find((entry) => entry.id === "NAMED-MAY-P1");
  assert.ok(item);
  const question = `${item.question} ${token}`;
  const printed: string[] = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const original = methods.map((name) => console[name]);
  methods.forEach((name) => { console[name] = (...args: unknown[]) => { printed.push(args.map(String).join(" ")); }; });
  try {
    const { bundle } = buildOf(item);
    assert.ok(bundle);
    const extracted = extractClausePredicate(bundle.clauseText, item.path, item.heading);
    assert.ok(extracted);
    const payload = JSON.stringify(attestationCanonicalPayload({
      schemaVersion: "1",
      unitId: item.unitId,
      sectionContent: item.sectionContent,
      clauseLocator: bundle.attestation.clauseLocator,
      clauseText: bundle.clauseText,
      formEnum: extracted.formEnum,
      detActor: extracted.detActor,
      detAction: extracted.detAction,
      detForum: extracted.detForum,
      actorInRule: bundle.verifyFields.actorInRule,
      actionInRule: bundle.verifyFields.actionInRule,
      forumInRule: bundle.verifyFields.forumInRule,
      requiredQualifiers: extracted.requiredQualifiers,
    }));
    assert.equal(payload.includes(token), false);
    assert.equal(payload.includes(question), false);
    assert.equal(JSON.stringify(bundle).includes(token), false);
    assert.equal(bundle.attestation.predicateInputHash.includes(token), false);
    verifyV1AttestationForUnit(bundle, sourceOf(item), question, item.forumSetting);
  } finally {
    methods.forEach((name, index) => { console[name] = original[index]; });
  }
  assert.deepEqual(printed, []);
});

test("verify failures, empty fields, and duplicate sentences keep the base block", () => {
  const duplicate = "(1) The Speaker may direct the suspension of the sitting of the House.\n(2) The Speaker may direct the suspension of the sitting of the House.";
  const quote = "The Speaker may direct the suspension of the sitting of the House.";
  assert.equal(locateOperativeClause(duplicate, quote, "so-9008"), null);
  const empty = buildGranteeAttestationBundle({
    candidate: { sectionId: "so-9008", sectionKey: "so-9008", heading: "Sittings of the House", path: ["House"], sectionContent: body(DIRECT) },
    assessment: { operativeRuleQuote: DIRECT, actorInRule: "  ", actionInRule: "direct", forumInRule: "house", governsDirectly: true, scopeMismatchReason: null },
    params: HYBRID_RETRIEVAL_PARAMS,
  });
  assert.equal(empty, null);
  const disagreed = buildGranteeAttestationBundle({
    candidate: { sectionId: "so-9008", sectionKey: "so-9008", heading: "Sittings of the House", path: ["House"], sectionContent: body(DIRECT) },
    assessment: { operativeRuleQuote: DIRECT, actorInRule: "Clerk", actionInRule: "direct", forumInRule: "house", governsDirectly: true, scopeMismatchReason: null },
    params: HYBRID_RETRIEVAL_PARAMS,
  });
  assert.equal(disagreed, null);
  assert.equal(parseVerifyResponse({
    forumCheck: "parliamentary_procedure",
    forumMismatchReason: null,
    assessments: [{ id: "so-9001", operativeRuleQuote: DIRECT, governsDirectly: true, scopeMismatchReason: null, actorInRule: 5, actionInRule: "direct", forumInRule: "house" }],
  }, true), null);
  assert.equal(parseVerifyResponse({
    forumCheck: "parliamentary_procedure",
    forumMismatchReason: null,
    assessments: [{ id: "so-9001", operativeRuleQuote: DIRECT, governsDirectly: true, scopeMismatchReason: null, actorInRule: "Speaker", actionInRule: "direct", forumInRule: "house" }],
  }, false)?.assessments[0]?.actorInRule, null);
});

function row(input: { sectionId: string; citationLabel: string; heading?: string; path?: string[]; sectionContent: string; sectionKey?: string }): CorpusIndexRow {
  return {
    sectionId: input.sectionId,
    sectionKey: input.sectionKey ?? input.sectionId,
    citationLabel: input.citationLabel,
    heading: input.heading ?? "Sittings of the House",
    path: input.path ?? ["House"],
    documentSlug: "synthetic-orders",
    documentTitle: "Synthetic Orders",
    documentCorpus: "standing_orders",
    sourceUrl: null,
    sourceAnchor: null,
    sectionContent: input.sectionContent,
  };
}

function fillerIndex(rows: CorpusIndexRow[]) {
  const fillers = Array.from({ length: 400 }, (_, index) => row({
    sectionId: `fill-${index}`,
    citationLabel: `Note F${index}`,
    heading: `Filler ${index}`,
    path: ["Synthetic"],
    sectionContent: `filleritem${index} remains unused in this synthetic note.`,
  }));
  return buildCorpusIndex([...rows, ...fillers]);
}

test("source.verify transport and parse failures admit nothing", async () => {
  const content = `alphaquark\n${body(DIRECT)}`;
  const index = fillerIndex([row({ sectionId: "so-9001", sectionKey: "so-9001", citationLabel: "SO 9001", sectionContent: content })]);
  const baseline = [sourceOf(FIXTURES[0])];
  baseline[0].sectionId = "so-base";
  const run = (callModel: () => Promise<unknown>) => runHybridRetrieval({
    question: "alphaquark",
    baseline,
    index,
    governingCheck: true,
    guards: createHybridAdmissionGuards(QUESTION, { setting: "House", governingCheck: true }),
    callModel,
  });
  for (const statusCode of [429, 503]) {
    const failed = await run(async () => { throw Object.assign(new Error("synthetic"), { statusCode }); });
    assert.equal(failed.report.outcomes[0]?.reason, "verify_failed", String(statusCode));
    assert.equal(failed.attestations?.size ?? 0, 0, String(statusCode));
    assert.equal(failed.newAdmissions.length, 0);
  }
  const malformed = await run(async () => ({ forumCheck: "parliamentary_procedure", assessments: [{ id: "so-9001", operativeRuleQuote: DIRECT, governsDirectly: "yes" }] }));
  assert.equal(malformed.report.outcomes[0]?.reason, "verify_parse");
  assert.equal(malformed.newAdmissions.length, 0);
  const forum = await run(async () => ({ forumCheck: "other_body", forumMismatchReason: "other", assessments: [] }));
  assert.equal(forum.report.outcomes[0]?.reason, "forum");
});

test("enum-only smoke drops free text, maps scope, and caps reasons", () => {
  const question = "May the Speaker suspend the sitting zq9042question?";
  const quote = DIRECT;
  const report = guardSmokeFromReport({
    candidateCount: 8,
    outcomes: [
      { reason: "guard:grantee_guard" },
      { reason: "guard:power_granted_to_different_body" },
      { reason: "guard:scope:forum_mismatch" },
      { reason: `guard:free_text_leak ${question} ${quote}` },
      { reason: "guard:presiding_office" },
      { reason: "guard:p924_fail_closed" },
      { reason: "guard:grantee_guard" },
      { reason: "verify_failed" },
    ],
  });
  assert.deepEqual(report.guardReasons, ["grantee_guard", "power_granted_to_different_body", "scope_mismatch", "presiding_office", "p924_fail_closed"]);
  assert.equal(report.guardReasons.length <= 5, true);
  assert.equal(report.guardRejectedCount, 7);
  assert.equal(JSON.stringify(report).includes(question), false);
  assert.equal(JSON.stringify(report).includes(quote), false);
  assert.equal(JSON.stringify(report).includes("free_text_leak"), false);
  const capped = guardSmokeFromReport({
    candidateCount: 2,
    outcomes: [
      { reason: "guard:grantee_guard" },
      { reason: "guard:presiding_office" },
      { reason: "guard:p924_fail_closed" },
    ],
  });
  assert.equal(capped.guardRejectedCount, 2);
  assert.ok(capped.guardReasons.length <= 5);
});

test("flag default-off is byte-identical at the prompt, parser, guards, and sites", () => {
  assert.equal(process.env.OPEN_ORDER_P924_GOVERNING_CHECK === "1", false);
  assert.equal(governingCheckEnabled(), false);
  assert.equal(sourceVerifySystemPrompt(), SOURCE_VERIFY_SYSTEM_PROMPT);
  assert.equal(sourceVerifySystemPrompt(false), SOURCE_VERIFY_SYSTEM_PROMPT);
  assert.equal(sourceVerifySystemPrompt(false, true).includes("are unused"), false);
  const item = FIXTURES.find((entry) => entry.id === "NAMED-MAY-P1");
  assert.ok(item);
  const source = sourceOf(item);
  const base = (actor = "") => {
    const bodyText = source.sectionContent;
    const label = source.citationLabel;
    if (granteeGuard("", bodyText, { question: item.question, label }).fires) return "grantee_guard";
    if (actor && powerGrantedToDifferentBody(actor, bodyText, { question: item.question, label })) return "power_granted_to_different_body";
    return createHybridAdmissionGuards(item.question, { setting: item.forumSetting, actor, governingCheck: false })(source);
  };
  assert.equal(createHybridAdmissionGuards(item.question, { setting: item.forumSetting, actor: item.askedBody })(source), "grantee_guard");
  assert.equal(createHybridAdmissionGuards(item.question, { setting: item.forumSetting, actor: "", governingCheck: false })(source), base(""));
  const { bundle } = buildOf(item);
  const off = sites(item, bundle, locatedText(item), DIRECT, false);
  const unset = checkHolder(
    { proposition: DIRECT, text: DIRECT, isFirstBottomLine: true },
    spanFor(item, locatedText(item)),
    item.question,
  );
  const empty = checkHolder(
    { proposition: DIRECT, text: DIRECT, isFirstBottomLine: true },
    spanFor(item, locatedText(item)),
    item.question,
    { attestations: new Map(), setting: item.forumSetting, servedClaim: DIRECT },
  );
  assert.equal(unset, "verify_holder_asked");
  assert.equal(empty, "verify_holder_asked");
  assert.equal(off.site3, "verify_holder_asked");
  assert.equal(off.site2, off.raw);
});

test("a mixed may and must or shall sentence is vetoed as non-modal and withheld at all three sites", () => {
  for (const modal of ["must", "shall"] as const) {
    const sentence = `The Speaker may direct the suspension of the sitting of the House and the Clerk ${modal} record the petition.`;
    const item = fixture({
      id: `MIXED-${modal}`,
      formEnum: "NON_MODAL_OR_AMBIGUOUS",
      expectedV1: "withhold",
      sectionKey: "so-9098",
      unitId: "so-9098",
      citationLabel: "SO 9098",
      target: sentence,
      quote: sentence,
      actorInRule: "Speaker",
      actionInRule: "direct",
      forumInRule: "house",
    });
    assert.equal(classifyClause(sentence), "NON_MODAL_OR_AMBIGUOUS", modal);
    assert.equal(classifyClause(locatedText(item)), "NON_MODAL_OR_AMBIGUOUS", modal);
    const { bundle } = buildOf(item);
    assert.equal(bundle, null, modal);
    const located = locatedText(item);
    const result = sites(item, bundle, located, located, true);
    assert.equal(result.site1, "grantee_guard", `${modal} site1`);
    assert.notEqual(result.site2, "holder", `${modal} site2`);
    assert.equal(result.site3, "verify_holder_asked", `${modal} site3`);
  }
});

test("site 3 does not clear a span from a different sentence of the attested unit", () => {
  const attested = "The Speaker may direct the suspension of the sitting of the House.";
  const other = "The Speaker may accept the motion in the House.";
  const item = fixture({
    id: "CROSS-SENTENCE-N1",
    formEnum: "NAMED_ACTOR_MAY",
    expectedV1: "withhold",
    sectionKey: "so-9099",
    unitId: "so-9099",
    citationLabel: "SO 9099",
    target: attested,
    quote: attested,
    extra: "",
    actorInRule: "Speaker",
    actionInRule: "direct",
    forumInRule: "house",
  });
  item.sectionContent = `(1) ${other}\n(2) ${attested}`;
  const { bundle } = buildOf(item);
  assert.ok(bundle);
  assert.equal(bundle.attestation.formEnum, "NAMED_ACTOR_MAY");
  assert.equal(bundle.attestation.clauseLocator, "so-9099#(2)@s0");
  assert.deepEqual([...bundle.attestation.requiredQualifiers], []);
  const source = sourceOf(item);
  assert.equal(verifyV1AttestationForUnit(bundle, source, item.question, item.forumSetting), true);
  const otherSpan = `(1) ${other}`;
  const attestedSpan = `(2) ${attested}`;
  const map = new Map([[item.unitId, bundle]]);
  const held = checkHolder(
    { proposition: otherSpan, text: otherSpan, isFirstBottomLine: true },
    spanFor(item, otherSpan),
    item.question,
    { governingCheck: true, attestations: map, setting: item.forumSetting, servedClaim: attested },
  );
  assert.equal(held, "verify_holder_asked");
  const cleared = checkHolder(
    { proposition: attestedSpan, text: attestedSpan, isFirstBottomLine: true },
    spanFor(item, attestedSpan),
    item.question,
    { governingCheck: true, attestations: map, setting: item.forumSetting, servedClaim: attested },
  );
  assert.equal(cleared, null);
});

test("scope still runs after a v1 grantee clear", () => {
  const item = FIXTURES.find((entry) => entry.id === "NAMED-MAY-P1");
  assert.ok(item);
  const scoped: Fixture = { ...item, heading: "Suspending a debate" };
  const { bundle } = buildOf(scoped);
  assert.ok(bundle);
  const site1 = createHybridAdmissionGuards(scoped.question, { setting: scoped.forumSetting, governingCheck: true })(sourceOf(scoped), bundle);
  assert.equal(site1, "scope:procedure-homonym");
});

test("mutation: removing the named-may allowlist, actor check, vetoes, forum rule, verify agreement, shared verifier, or qualifier check changes these results", () => {
  const positive = FIXTURES.find((entry) => entry.id === "NAMED-MAY-P1");
  const duty = FIXTURES.find((entry) => entry.id === "DUTY-P1");
  const office = FIXTURES.find((entry) => entry.id === "NAMED-MAY-OFFICE-MOD-N2");
  const veto = FIXTURES.find((entry) => entry.id === "HARD-VETO-COMPANION-N1");
  const multi = FIXTURES.find((entry) => entry.id === "FORUM-MULTI-N2");
  const wrongForum = FIXTURES.find((entry) => entry.id === "FORUM-WRONG-FORUM-N3");
  assert.ok(positive && duty && office && veto && multi && wrongForum);
  assert.equal(buildOf(veto).bundle, null, "hard veto");
  assert.equal(buildOf(multi).bundle, null, "cardinality");
  assert.equal(verifyV1AttestationForUnit(buildOf(office).bundle, sourceOf(office), office.question, office.forumSetting), false, "office modifier");
  assert.equal(verifyV1AttestationForUnit(buildOf(wrongForum).bundle, sourceOf(wrongForum), wrongForum.question, wrongForum.forumSetting), false, "forum setting");
  assert.equal(buildOf(fixture({
    id: "agree",
    formEnum: "NAMED_ACTOR_MAY",
    expectedV1: "withhold",
    target: DIRECT,
    quote: DIRECT,
    actorInRule: "Clerk",
    actionInRule: "direct",
    forumInRule: "house",
  })).bundle, null, "verify agreement");
  const qual = sites(FIXTURES.find((entry) => entry.id === "NAMED-MAY-QUAL-P2") as Fixture, buildOf(FIXTURES.find((entry) => entry.id === "NAMED-MAY-QUAL-P2") as Fixture).bundle, locatedText(FIXTURES.find((entry) => entry.id === "NAMED-MAY-QUAL-P2") as Fixture), "The Speaker may direct the suspension of the sitting of the House.", true);
  assert.equal(qual.site3, "verify_holder_asked", "qualifier and only");
  assert.equal(buildOf(positive).bundle?.attestation.formEnum, "NAMED_ACTOR_MAY");
  assert.notEqual(buildOf(duty).bundle?.attestation.formEnum, "NAMED_ACTOR_MAY");
});
