// Governing-act grantee check v2. Synthetic SO 9000–SO 9099 and SR 900/1–SR 999/9 only.
// Offline: mocked source.verify payloads, no network and no model call.
import assert from "node:assert/strict";
import test from "node:test";
import { checkHolder, type WitnessSpan } from "../lib/ai/claim-support-verifier";
import {
  GOVERNING_CHECK_ENV,
  GOVERNING_CHECK_V2_ENV,
  buildGranteeAttestationBundle,
  classifyClause,
  extractClausePredicate,
  governingCheckEnabled,
  governingCheckV2Enabled,
  governingHolderStatus,
  locateOperativeClause,
  verifyV1AttestationForUnit,
  type GranteeAttestationBundle,
} from "../lib/ai/governing-check";
import { withholdForUnverifiedGoverningAuthority } from "../lib/ai/governing-authority-guard";
import { createHybridAdmissionGuards } from "../lib/ai/hybrid-retrieval-guards";
import { HYBRID_RETRIEVAL_PARAMS } from "../lib/ai/hybrid-retrieval";
import { SOURCE_VERIFY_SYSTEM_PROMPT, sourceVerifySystemPrompt } from "../lib/ai/hybrid-retrieval-prompt";
import { granteeGuard, granteeHolder } from "../lib/procedural-mechanisms.js";
import type { ProceduralSearchResult } from "../lib/procedural-search";

const V1 = GOVERNING_CHECK_ENV;
const V2 = GOVERNING_CHECK_V2_ENV;

type Shape = {
  id: string;
  sectionKey: string;
  citationLabel: string;
  documentCorpus: "standing_orders" | "speakers_rulings";
  heading: string;
  path: readonly string[];
  forumSetting: string;
  question: string;
  askedBody: string;
  sectionContent: string;
  quote: string;
  actorInRule: string | null;
  actionInRule: string | null;
  forumInRule: string | null;
  governsDirectly?: boolean;
  scopeMismatchReason?: string | null;
  servedClaim?: string;
};

function withFlags(v1: string | undefined, v2: string | undefined, run: () => void): void {
  const previousV1 = process.env[V1];
  const previousV2 = process.env[V2];
  if (v1 === undefined) delete process.env[V1];
  else process.env[V1] = v1;
  if (v2 === undefined) delete process.env[V2];
  else process.env[V2] = v2;
  try {
    run();
  } finally {
    if (previousV1 === undefined) delete process.env[V1];
    else process.env[V1] = previousV1;
    if (previousV2 === undefined) delete process.env[V2];
    else process.env[V2] = previousV2;
  }
}

function on(run: () => void): void {
  withFlags("1", "1", run);
}

function shape(partial: Shape): Shape {
  return partial;
}

const DUTY_LODGE = shape({
  id: "duty-lodge",
  sectionKey: "so-9001",
  citationLabel: "SO 9001(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a member lodge a petition before presenting it?",
  askedBody: "member",
  sectionContent: [
    "(1) Before presenting a petition, a member must lodge the petition with the Clerk at least one sitting day in advance.",
    "(2) The Clerk may return an unsigned petition.",
  ].join("\n"),
  quote: "Before presenting a petition, a member must lodge the petition with the Clerk at least one sitting day in advance.",
  actorInRule: "member",
  actionInRule: "lodge",
  forumInRule: "house",
});

const DUTY_TABLE = shape({
  id: "duty-table",
  sectionKey: "so-9002",
  citationLabel: "SO 9002(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a Minister table an annual compliance report?",
  askedBody: "Minister",
  sectionContent: [
    "(1) A Minister must table an annual compliance report within ten sitting days of receipt.",
    "(2) The Speaker may extend the tabling period in writing.",
  ].join("\n"),
  quote: "A Minister must table an annual compliance report within ten sitting days of receipt.",
  actorInRule: "Minister",
  actionInRule: "table",
  forumInRule: "house",
});

const DUTY_SIGN = shape({
  id: "duty-sign",
  sectionKey: "so-9003",
  citationLabel: "SO 9003(2)",
  documentCorpus: "standing_orders",
  heading: "Committee minutes",
  path: ["Committee"],
  forumSetting: "Committee",
  question: "Can a select committee chairperson sign the draft minutes?",
  askedBody: "select committee chairperson",
  sectionContent: [
    "(1) The committee may authorise electronic distribution.",
    "(2) A select committee chairperson must sign the draft minutes before the next meeting.",
  ].join("\n"),
  quote: "A select committee chairperson must sign the draft minutes before the next meeting.",
  actorInRule: "select committee chairperson",
  actionInRule: "sign",
  forumInRule: "committee",
});

const DUTY_DEPUTY = shape({
  id: "duty-deputy",
  sectionKey: "so-9004",
  citationLabel: "SO 9004(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can the Deputy Speaker certify a procedural certificate?",
  askedBody: "Deputy Speaker",
  sectionContent: "(1) The Speaker must certify a procedural certificate before recess.",
  quote: "The Speaker must certify a procedural certificate before recess.",
  actorInRule: "Speaker",
  actionInRule: "certify",
  forumInRule: "house",
});

const DUTY_PUBLISH = shape({
  id: "duty-publish",
  sectionKey: "so-9005",
  citationLabel: "SO 9005(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a member publish the register?",
  askedBody: "member",
  sectionContent: [
    "(1) A member must register a financial interest within twenty days.",
    "(2) The Speaker may publish the register.",
  ].join("\n"),
  quote: "A member must register a financial interest within twenty days.",
  actorInRule: "member",
  actionInRule: "register",
  forumInRule: "house",
});

const TIMING_INTERRUPT = shape({
  id: "timing-interrupt",
  sectionKey: "so-9011",
  citationLabel: "SO 9011(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a member continue a private notice item past 6 pm?",
  askedBody: "",
  sectionContent: [
    "(1) At 6 pm on a sitting day, debate on a private notice item is interrupted and stands deferred to the next sitting day.",
    "(2) Unless the House otherwise orders by leave, no further speeches are taken after 6 pm.",
  ].join("\n"),
  quote: "At 6 pm on a sitting day, debate on a private notice item is interrupted and stands deferred to the next sitting day.",
  actorInRule: "member",
  actionInRule: "interrupt",
  forumInRule: "house",
});

const TIMING_SET = shape({
  id: "timing-set",
  sectionKey: "so-9012",
  citationLabel: "SO 9012(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "What happens if a Minister's deferred bill is not reached before the adjournment on Wednesday?",
  askedBody: "",
  sectionContent: [
    "(1) If a deferred bill is not reached before the adjournment on Wednesday, the bill is set down for the following Tuesday.",
    "(2) The House may vary this order by leave.",
  ].join("\n"),
  quote: "If a deferred bill is not reached before the adjournment on Wednesday, the bill is set down for the following Tuesday.",
  actorInRule: "house",
  actionInRule: "set",
  forumInRule: "house",
});

const TIMING_LAPSE = shape({
  id: "timing-lapse",
  sectionKey: "so-9013",
  citationLabel: "SO 9013(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Does a member's notice of motion lapse after fifteen sitting days?",
  askedBody: "",
  sectionContent: "(1) A notice of motion that remains uncalled after fifteen sitting days lapses at the close of the fifteenth day, except by leave of the House.",
  quote: "A notice of motion that remains uncalled after fifteen sitting days lapses at the close of the fifteenth day, except by leave of the House.",
  actorInRule: "house",
  actionInRule: "lapse",
  forumInRule: "house",
});

const TIMING_ADJOURN = shape({
  id: "timing-adjourn",
  sectionKey: "so-9014",
  citationLabel: "SO 9014(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a member adjourn the sitting before 6 pm?",
  askedBody: "member",
  sectionContent: "(1) The Speaker may adjourn the sitting before 6 pm if disorder arises.",
  quote: "The Speaker may adjourn the sitting before 6 pm if disorder arises.",
  actorInRule: "Speaker",
  actionInRule: "adjourn",
  forumInRule: "house",
});

const TIMING_LOCAL = shape({
  id: "timing-local",
  sectionKey: "so-9015",
  citationLabel: "SO 9015(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a member continue debate on an estimates appropriation past 10 pm?",
  askedBody: "",
  sectionContent: "(1) At 10 pm, consideration of local bills is interrupted and deferred.",
  quote: "At 10 pm, consideration of local bills is interrupted and deferred.",
  actorInRule: "member",
  actionInRule: "interrupt",
  forumInRule: "house",
  governsDirectly: false,
  scopeMismatchReason: "different business item",
});

const PASSIVE_MOVE = shape({
  id: "passive-move",
  sectionKey: "so-9031",
  citationLabel: "SO 9031(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a Minister move a motion for urgent allocation?",
  askedBody: "Minister",
  sectionContent: "(1) A motion for urgent allocation may be moved only by a Minister.",
  quote: "A motion for urgent allocation may be moved only by a Minister.",
  actorInRule: "Minister",
  actionInRule: "moved",
  forumInRule: "house",
});

const PASSIVE_FINANCE = shape({
  id: "passive-finance",
  sectionKey: "so-9032",
  citationLabel: "SO 9032(2)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can the Minister of Finance table a certificate of financial veto?",
  askedBody: "Minister of Finance",
  sectionContent: "(1) A certificate of financial veto may be tabled only by the Minister of Finance.",
  quote: "A certificate of financial veto may be tabled only by the Minister of Finance.",
  actorInRule: "Minister of Finance",
  actionInRule: "tabled",
  forumInRule: "house",
});

const PASSIVE_SPEAKER = shape({
  id: "passive-speaker",
  sectionKey: "so-9033",
  citationLabel: "SO 9033(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can the Speaker issue a direction to clear the galleries?",
  askedBody: "Speaker",
  sectionContent: "(1) A direction to clear the galleries may be issued only by the Speaker.",
  quote: "A direction to clear the galleries may be issued only by the Speaker.",
  actorInRule: "Speaker",
  actionInRule: "issued",
  forumInRule: "house",
});

const PASSIVE_RECOMMIT = shape({
  id: "passive-recommit",
  sectionKey: "so-9034",
  citationLabel: "SO 9034(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a Minister move a motion to suspend Standing Orders?",
  askedBody: "Minister",
  sectionContent: "(1) Despite any earlier resolution, a motion to recommit a bill may be moved only by a Minister.",
  quote: "Despite any earlier resolution, a motion to recommit a bill may be moved only by a Minister.",
  actorInRule: "Minister",
  actionInRule: "moved",
  forumInRule: "house",
  governsDirectly: false,
  scopeMismatchReason: "different motion",
});

const PASSIVE_AGENTLESS = shape({
  id: "passive-agentless",
  sectionKey: "so-9035",
  citationLabel: "SO 9035(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can the Speaker suspend the sitting?",
  askedBody: "Speaker",
  sectionContent: "(1) The sitting of the House may be suspended.",
  quote: "The sitting of the House may be suspended.",
  actorInRule: "Speaker",
  actionInRule: "suspended",
  forumInRule: "house",
});

const BAN_PROP = shape({
  id: "ban-prop",
  sectionKey: "so-9041",
  citationLabel: "SO 9041(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a member display a visual prop during oral questions?",
  askedBody: "",
  sectionContent: "(1) No member may display a visual prop during oral questions without the prior approval of the Speaker.",
  quote: "No member may display a visual prop during oral questions without the prior approval of the Speaker.",
  actorInRule: "universal",
  actionInRule: "display",
  forumInRule: "house",
});

const BAN_MOVED = shape({
  id: "ban-moved",
  sectionKey: "so-9042",
  citationLabel: "SO 9042(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a Minister move a negatived motion again during the same session?",
  askedBody: "",
  sectionContent: "(1) A motion that has been negatived may not be moved again during the same session.",
  quote: "A motion that has been negatived may not be moved again during the same session.",
  actorInRule: "universal",
  actionInRule: "moved",
  forumInRule: "house",
});

const BAN_RECORD = shape({
  id: "ban-record",
  sectionKey: "so-9043",
  citationLabel: "SO 9043(1)",
  documentCorpus: "standing_orders",
  heading: "Closed meetings",
  path: ["Committee"],
  forumSetting: "Committee",
  question: "Can a member record a closed committee meeting?",
  askedBody: "",
  sectionContent: "(1) No person may record a closed committee meeting unless the committee resolves otherwise.",
  quote: "No person may record a closed committee meeting unless the committee resolves otherwise.",
  actorInRule: "universal",
  actionInRule: "record",
  forumInRule: "committee",
});

const BAN_NEWSPAPER = shape({
  id: "ban-newspaper",
  sectionKey: "so-9044",
  citationLabel: "SO 9044(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a member speak twice on the same amendment?",
  askedBody: "member",
  sectionContent: "(1) No member may read a newspaper in the Chamber.",
  quote: "No member may read a newspaper in the Chamber.",
  actorInRule: "universal",
  actionInRule: "read",
  forumInRule: "house",
  governsDirectly: false,
  scopeMismatchReason: "different act",
  servedClaim: "A member may speak twice on the same amendment.",
});

const BAN_CLERK = shape({
  id: "ban-clerk",
  sectionKey: "so-9045",
  citationLabel: "SO 9045(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a member alter the order paper?",
  askedBody: "member",
  sectionContent: "(1) The Clerk may not alter the order paper without a resolution of the House.",
  quote: "The Clerk may not alter the order paper without a resolution of the House.",
  actorInRule: "Clerk",
  actionInRule: "alter",
  forumInRule: "house",
});

const BAN_CLERK_CLASS = shape({
  id: "ban-clerk-class",
  sectionKey: "so-9046",
  citationLabel: "SO 9046(1)",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a member bring a banner into the Chamber?",
  askedBody: "member",
  sectionContent: "(1) No clerk may bring a banner into the Chamber.",
  quote: "No clerk may bring a banner into the Chamber.",
  actorInRule: "universal",
  actionInRule: "bring",
  forumInRule: "house",
});

const RULING_PASSIVE = shape({
  id: "ruling-passive",
  sectionKey: "sr-902-1",
  citationLabel: "SR 902/1",
  documentCorpus: "speakers_rulings",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Can a member raise a procedural objection?",
  askedBody: "member",
  sectionContent: "(1) A procedural objection may be raised only by a member who is present in the Chamber.",
  quote: "A procedural objection may be raised only by a member who is present in the Chamber.",
  actorInRule: "member",
  actionInRule: "raised",
  forumInRule: "house",
});

const RULING_LAPSE = shape({
  id: "ruling-lapse",
  sectionKey: "sr-903-1",
  citationLabel: "SR 903/1",
  documentCorpus: "speakers_rulings",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: "Does a member's unfinished supplementary question lapse when the bell rings?",
  askedBody: "",
  sectionContent: "(1) When the bell rings at the close of a sitting, an unfinished supplementary question lapses unless the House grants leave.",
  quote: "When the bell rings at the close of a sitting, an unfinished supplementary question lapses unless the House grants leave.",
  actorInRule: "house",
  actionInRule: "lapse",
  forumInRule: "house",
});

function buildOf(item: Shape): GranteeAttestationBundle | null {
  return buildGranteeAttestationBundle({
    candidate: {
      sectionId: item.sectionKey,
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
      scopeMismatchReason: item.scopeMismatchReason ?? null,
    },
    params: HYBRID_RETRIEVAL_PARAMS,
  });
}

function sourceOf(item: Shape, sectionId = item.sectionKey): ProceduralSearchResult {
  return {
    sectionId,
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

function locatedText(item: Shape): string {
  return locateOperativeClause(item.sectionContent, item.quote, item.sectionKey)?.text ?? item.quote;
}

function servedText(item: Shape, bundle: GranteeAttestationBundle | null): string {
  if (item.servedClaim) return item.servedClaim;
  const clause = locatedText(item);
  const qualifiers = bundle?.attestation.requiredQualifiers ?? [];
  const missing = qualifiers.filter((span) => !clause.includes(span));
  return [clause, ...missing].join(" ");
}

function spanFor(item: Shape, text: string): WitnessSpan {
  return {
    unit: {
      sectionId: item.sectionKey,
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

function sites(
  item: Shape,
  bundle: GranteeAttestationBundle | null,
  spanText: string,
  servedClaim: string,
  proposition = spanText,
) {
  const source = sourceOf(item);
  const map = new Map<string, GranteeAttestationBundle>();
  if (bundle) map.set(item.sectionKey, bundle);
  const site1 = createHybridAdmissionGuards(item.question, {
    setting: item.forumSetting,
    actor: item.askedBody,
    governingCheck: true,
  })(source, bundle);
  const site2 = governingHolderStatus("none", source, item.question, item.forumSetting, map, true);
  const site3 = checkHolder(
    { proposition, text: servedClaim, isFirstBottomLine: true },
    spanFor(item, spanText),
    item.question,
    { governingCheck: true, attestations: map, setting: item.forumSetting, servedClaim },
  );
  return { site1, site2, site3 };
}

function assertClears(item: Shape): GranteeAttestationBundle {
  const bundle = buildOf(item);
  assert.ok(bundle, `${item.id} bundle`);
  const served = servedText(item, bundle);
  const result = sites(item, bundle, locatedText(item), served);
  assert.equal(result.site1, null, `${item.id} site1`);
  assert.equal(result.site2, "holder", `${item.id} site2`);
  assert.equal(result.site3, null, `${item.id} site3`);
  assert.equal(verifyV1AttestationForUnit(bundle, sourceOf(item), item.question, item.forumSetting), true, `${item.id} verifier`);
  return bundle;
}

function assertWithholds(item: Shape): void {
  const bundle = buildOf(item);
  const served = item.servedClaim ?? locatedText(item);
  const result = sites(item, bundle, locatedText(item), served);
  assert.notEqual(result.site1, null, `${item.id} site1`);
  assert.notEqual(result.site2, "holder", `${item.id} site2`);
  assert.notEqual(result.site3, null, `${item.id} site3`);
  assert.equal(verifyV1AttestationForUnit(bundle, sourceOf(item), item.question, item.forumSetting), false, `${item.id} verifier`);
}

test("named-actor duties clear at all three sites when both flags are on", () => {
  on(() => {
    const lodge = assertClears(DUTY_LODGE);
    assert.equal(lodge.attestation.formEnum, "NAMED_ACTOR_DUTY");
    assert.ok(lodge.attestation.requiredQualifiers.some((span) => span.includes("at least one sitting day")));
    const table = assertClears(DUTY_TABLE);
    assert.equal(table.attestation.formEnum, "NAMED_ACTOR_DUTY");
    const sign = assertClears(DUTY_SIGN);
    assert.equal(sign.attestation.formEnum, "NAMED_ACTOR_DUTY");
    const copula = "The Speaker is to record the petition in the House.";
    const extracted = extractClausePredicate(copula, ["House"], "Sittings of the House");
    assert.equal(extracted?.detActor, "speaker");
    assert.equal(extracted?.detActionVerb, "record");
    const copulaItem = shape({
      ...DUTY_LODGE,
      id: "duty-copula",
      sectionKey: "so-9006",
      citationLabel: "SO 9006(1)",
      sectionContent: `(1) ${copula}`,
      quote: copula,
      question: "Can the Speaker record the petition?",
      askedBody: "Speaker",
      actorInRule: "Speaker",
      actionInRule: "record",
    });
    assertClears(copulaItem);
  });
});

test("duty mismatches, a different-body may, and a disagreed verify stay withheld", () => {
  on(() => {
    const deputyBundle = buildOf(DUTY_DEPUTY);
    assert.ok(deputyBundle);
    assert.equal(verifyV1AttestationForUnit(deputyBundle, sourceOf(DUTY_DEPUTY), DUTY_DEPUTY.question, DUTY_DEPUTY.forumSetting), false);
    const deputy = sites(DUTY_DEPUTY, deputyBundle, locatedText(DUTY_DEPUTY), servedText(DUTY_DEPUTY, deputyBundle));
    assert.equal(deputy.site1, null, "a duty with no may-grant raises no grantee rejection");
    assert.notEqual(deputy.site2, "holder");
    assert.equal(deputy.site3, "verify_holder_asked");
    assertWithholds(DUTY_PUBLISH);
    const clerk = buildOf({ ...DUTY_LODGE, actorInRule: "the Clerk" });
    assert.equal(clerk, null, "disagreed actor");
    const missing = sites(DUTY_LODGE, null, locatedText(DUTY_LODGE), locatedText(DUTY_LODGE));
    assert.notEqual(missing.site1, null);
    assert.notEqual(missing.site2, "holder");
    const empty = buildOf({ ...DUTY_LODGE, actorInRule: null, actionInRule: null, forumInRule: null });
    assert.equal(empty, null, "empty verify fields");
    const uncertain = "It is to record the petition in the House.";
    assert.equal(extractClausePredicate(uncertain, ["House"], "Sittings of the House")?.detActor, "");
    assert.equal(buildOf({
      ...DUTY_LODGE,
      sectionKey: "so-9007",
      sectionContent: `(1) ${uncertain}`,
      quote: uncertain,
      actorInRule: "Speaker",
      actionInRule: "record",
    }), null);
  });
});

test("timing and deferral clauses clear only with the leave-override on the served claim", () => {
  on(() => {
    const interrupt = assertClears(TIMING_INTERRUPT);
    assert.equal(interrupt.attestation.formEnum, "TIMING_DEFERRAL");
    assert.ok(interrupt.attestation.requiredQualifiers.some((span) => span === "Unless the House otherwise orders by leave"));
    const setDown = assertClears(TIMING_SET);
    assert.equal(setDown.attestation.formEnum, "TIMING_DEFERRAL");
    assert.ok(setDown.attestation.requiredQualifiers.some((span) => span.includes("by leave")));
    const lapse = assertClears(TIMING_LAPSE);
    assert.equal(lapse.attestation.formEnum, "TIMING_DEFERRAL");
    assert.ok(lapse.attestation.requiredQualifiers.some((span) => /leave of the House/i.test(span)));
    const dropped = sites(TIMING_INTERRUPT, interrupt, locatedText(TIMING_INTERRUPT), locatedText(TIMING_INTERRUPT));
    assert.equal(dropped.site3, "verify_holder_asked", "dropped leave-override");
    assert.equal(classifyClause(TIMING_ADJOURN.quote), "NAMED_ACTOR_MAY");
    assertWithholds(TIMING_ADJOURN);
    assert.equal(buildOf(TIMING_LOCAL), null, "different business item is not confirmed");
    const local = sites(TIMING_LOCAL, null, locatedText(TIMING_LOCAL), locatedText(TIMING_LOCAL));
    assert.notEqual(local.site2, "holder");
    assert.notEqual(local.site3, null);
  });
});

test("passive permission with one explicit agent clears, and agentless or mismatched agents withhold", () => {
  on(() => {
    for (const item of [PASSIVE_MOVE, PASSIVE_FINANCE, PASSIVE_SPEAKER]) {
      const bundle = assertClears(item);
      assert.equal(bundle.attestation.formEnum, "PASSIVE_MAY");
      assert.ok(bundle.attestation.requiredQualifiers.includes("only"), item.id);
    }
    const backbench = { ...PASSIVE_MOVE, id: "passive-backbench", question: "Can a backbench member move a motion for urgent allocation?", askedBody: "backbench member" };
    assertWithholds(backbench);
    const assistant = { ...PASSIVE_SPEAKER, id: "passive-assistant", question: "Can an Assistant Speaker issue a direction to clear the galleries?", askedBody: "Assistant Speaker" };
    assertWithholds(assistant);
    assert.equal(buildOf(PASSIVE_RECOMMIT), null, "source.verify does not confirm a different motion");
    assert.equal(buildOf(PASSIVE_AGENTLESS), null, "agentless positive passive");
    assertWithholds(PASSIVE_AGENTLESS);
    const twoAgents = "A motion for urgent allocation may be moved by a Minister or by the Speaker.";
    assert.equal(buildOf({
      ...PASSIVE_MOVE,
      sectionKey: "so-9036",
      sectionContent: `(1) ${twoAgents}`,
      quote: twoAgents,
    }), null, "more than one agent");
    const move = buildOf(PASSIVE_MOVE);
    assert.ok(move);
    const droppedOnly = "A motion for urgent allocation may be moved by a Minister.";
    const withoutOnly = sites(PASSIVE_MOVE, move, locatedText(PASSIVE_MOVE), droppedOnly);
    assert.equal(withoutOnly.site3, "verify_holder_asked", "dropped only");
  });
});

test("subjectless prohibitions clear for a closed class and withhold otherwise", () => {
  on(() => {
    const prop = assertClears(BAN_PROP);
    assert.equal(prop.attestation.formEnum, "SUBJECTLESS_PROHIBITION");
    assert.ok(prop.attestation.requiredQualifiers.some((span) => span.includes("without the prior approval of the Speaker")));
    const moved = assertClears(BAN_MOVED);
    assert.equal(moved.attestation.formEnum, "SUBJECTLESS_PROHIBITION");
    const record = assertClears(BAN_RECORD);
    assert.equal(record.attestation.formEnum, "SUBJECTLESS_PROHIBITION");
    assert.equal(classifyClause(BAN_MOVED.quote), "SUBJECTLESS_PROHIBITION");
    const speak = sites(
      BAN_NEWSPAPER,
      null,
      locatedText(BAN_NEWSPAPER),
      BAN_NEWSPAPER.servedClaim ?? "",
      BAN_NEWSPAPER.servedClaim,
    );
    assert.notEqual(speak.site1, null, "newspaper site1");
    assert.notEqual(speak.site2, "holder", "newspaper site2");
    assert.notEqual(speak.site3, null, "newspaper site3");
    assert.equal(classifyClause(BAN_CLERK.quote), "NON_MODAL_OR_AMBIGUOUS");
    assert.equal(buildOf(BAN_CLERK), null);
    assertWithholds(BAN_CLERK);
    const outside = buildOf(BAN_CLERK_CLASS);
    assert.equal(verifyV1AttestationForUnit(outside, sourceOf(BAN_CLERK_CLASS), BAN_CLERK_CLASS.question, BAN_CLERK_CLASS.forumSetting), false, "class outside the table");
    const outsideSites = sites(BAN_CLERK_CLASS, outside, locatedText(BAN_CLERK_CLASS), locatedText(BAN_CLERK_CLASS));
    assert.notEqual(outsideSites.site2, "holder");
    assert.notEqual(outsideSites.site3, null);
    const dropped = prop.attestation.requiredQualifiers.reduce((text, span) => text.replace(span, ""), locatedText(BAN_PROP));
    const qualifier = sites(BAN_PROP, prop, locatedText(BAN_PROP), dropped);
    assert.equal(qualifier.site3, "verify_holder_asked", "dropped prohibition qualifier");
    const injected = `${locatedText(BAN_PROP)} only`;
    const only = sites(BAN_PROP, prop, locatedText(BAN_PROP), injected);
    assert.equal(only.site3, "verify_holder_asked", "unstated only");
  });
});

test("subordinate rulings do not take a deferred class and the absent-order stop still withholds", () => {
  on(() => {
    assert.equal(withholdForUnverifiedGoverningAuthority({
      nominationCount: 0,
      evidenceRecovery: false,
      actAttestationUnconfirmed: false,
      authorities: [{
        documentCorpus: "speakers_rulings",
        citationLabel: "SR 904/1",
        sectionContent: "Under SO 9029, a member may lodge an amendment in writing.",
      }],
      verification: null,
    }), true);
    const passive = buildOf(RULING_PASSIVE);
    assert.equal(verifyV1AttestationForUnit(passive, sourceOf(RULING_PASSIVE), RULING_PASSIVE.question, RULING_PASSIVE.forumSetting), false, "ruling passive");
    const passiveSites = sites(RULING_PASSIVE, passive, locatedText(RULING_PASSIVE), servedText(RULING_PASSIVE, passive));
    assert.equal(passiveSites.site3, "verify_holder_asked");
    const lapse = buildOf(RULING_LAPSE);
    assert.equal(verifyV1AttestationForUnit(lapse, sourceOf(RULING_LAPSE), RULING_LAPSE.question, RULING_LAPSE.forumSetting), false, "ruling timing");
    const lapseSites = sites(RULING_LAPSE, lapse, locatedText(RULING_LAPSE), servedText(RULING_LAPSE, lapse));
    assert.notEqual(lapseSites.site2, "holder");
    assert.notEqual(lapseSites.site3, null);
  });
});

test("cross-unit reuse, a tampered hash, and a missing bundle stay fail-closed", () => {
  on(() => {
    const bundle = buildOf(DUTY_LODGE);
    assert.ok(bundle);
    const other = sourceOf(DUTY_LODGE, "so-9090");
    assert.equal(verifyV1AttestationForUnit(bundle, other, DUTY_LODGE.question, DUTY_LODGE.forumSetting), false, "cross-unit");
    const flipped = Buffer.from(bundle.attestation.predicateInputHash, "hex");
    flipped[0] ^= 0x01;
    const tampered: GranteeAttestationBundle = {
      ...bundle,
      attestation: { ...bundle.attestation, predicateInputHash: flipped.toString("hex") },
    };
    const tamperSites = sites(DUTY_LODGE, tampered, locatedText(DUTY_LODGE), servedText(DUTY_LODGE, bundle));
    assert.notEqual(tamperSites.site1, null);
    assert.notEqual(tamperSites.site2, "holder");
    assert.equal(tamperSites.site3, "verify_holder_asked");
    const missing = sites(DUTY_LODGE, null, locatedText(DUTY_LODGE), servedText(DUTY_LODGE, bundle));
    assert.notEqual(missing.site1, null);
    assert.notEqual(missing.site2, "holder");
    assert.equal(missing.site3, "verify_holder_asked", "missing bundle fails closed when the guard withholds");
  });
});

test("the v2 flag is inert unless it is exactly 1 and the governing check is enabled", () => {
  const timing = TIMING_INTERRUPT.quote;
  const passive = BAN_MOVED.quote;
  const copula = "The Speaker is to record the petition in the House.";
  withFlags(undefined, undefined, () => {
    assert.equal(governingCheckEnabled(), false);
    assert.equal(governingCheckV2Enabled(), false);
    assert.equal(classifyClause(timing), "NON_MODAL_OR_AMBIGUOUS");
    assert.equal(classifyClause(passive), "PASSIVE_MAY");
    assert.equal(extractClausePredicate(copula, ["House"], "Sittings of the House")?.detActor, "");
    assert.equal(extractClausePredicate(PASSIVE_MOVE.quote, ["House"], "Sittings of the House")?.detActor, "");
    assert.equal(buildOf(DUTY_LODGE), null);
    assert.equal(sourceVerifySystemPrompt(), SOURCE_VERIFY_SYSTEM_PROMPT);
  });
  for (const value of ["0", "true", "yes", "2", ""]) {
    withFlags("1", value, () => {
      assert.equal(governingCheckV2Enabled(), false, value);
      assert.equal(classifyClause(timing), "NON_MODAL_OR_AMBIGUOUS", value);
      assert.equal(classifyClause(passive), "PASSIVE_MAY", value);
      assert.equal(buildOf(DUTY_LODGE), null, value);
      const legacy = sites(DUTY_LODGE, null, locatedText(DUTY_LODGE), locatedText(DUTY_LODGE));
      assert.notEqual(legacy.site2, "holder", value);
    });
  }
  withFlags(undefined, "1", () => {
    assert.equal(governingCheckV2Enabled(), true);
    assert.equal(governingCheckEnabled(), false);
    assert.equal(classifyClause(timing), "NON_MODAL_OR_AMBIGUOUS");
    assert.equal(buildOf(DUTY_LODGE), null, "v2 alone does not build a duty bundle");
    assert.equal(sourceVerifySystemPrompt(), SOURCE_VERIFY_SYSTEM_PROMPT);
  });
  on(() => {
    assert.equal(classifyClause(timing), "TIMING_DEFERRAL");
    assert.equal(classifyClause(passive), "SUBJECTLESS_PROHIBITION");
    assert.equal(classifyClause(timing, { v2: false }), "NON_MODAL_OR_AMBIGUOUS");
  });
});

test("changing only the question does not change the hash, and build plus verify stay silent", () => {
  on(() => {
    const token = "zq9042question";
    const item = { ...DUTY_LODGE, question: `${DUTY_LODGE.question} ${token}` };
    const printed: string[] = [];
    const methods = ["log", "info", "warn", "error", "debug"] as const;
    const original = methods.map((name) => console[name]);
    methods.forEach((name) => {
      console[name] = (...args: unknown[]) => {
        printed.push(args.map(String).join(" "));
      };
    });
    try {
      const first = buildOf(DUTY_LODGE);
      const second = buildOf(item);
      assert.ok(first && second);
      assert.equal(first.attestation.predicateInputHash, second.attestation.predicateInputHash);
      assert.equal(JSON.stringify(first).includes(token), false);
      assert.equal(first.attestation.predicateInputHash.includes(token), false);
      verifyV1AttestationForUnit(first, sourceOf(DUTY_LODGE), item.question, item.forumSetting);
      verifyV1AttestationForUnit(first, sourceOf(DUTY_LODGE), "Can a Minister lodge a petition before presenting it?", item.forumSetting);
      assert.equal(first.attestation.predicateInputHash, second.attestation.predicateInputHash);
    } finally {
      methods.forEach((name, index) => {
        console[name] = original[index];
      });
    }
    assert.deepEqual(printed, []);
  });
});

test("flag-off site results for the deferred shapes match a governing check without v2", () => {
  const items = [DUTY_LODGE, DUTY_TABLE, DUTY_SIGN, TIMING_INTERRUPT, TIMING_SET, TIMING_LAPSE, PASSIVE_MOVE, PASSIVE_FINANCE, PASSIVE_SPEAKER, BAN_PROP, BAN_MOVED, BAN_RECORD];
  withFlags("1", undefined, () => {
    for (const item of items) {
      assert.equal(buildOf(item), null, `${item.id} bundle`);
      const result = sites(item, null, locatedText(item), locatedText(item));
      assert.notEqual(result.site2, "holder", `${item.id} is not promoted`);
    }
    assert.equal(classifyClause(TIMING_INTERRUPT.quote), "NON_MODAL_OR_AMBIGUOUS");
    assert.equal(classifyClause(BAN_MOVED.quote), "PASSIVE_MAY");
    assert.equal(extractClausePredicate("The Speaker is to record the petition in the House.", ["House"], "Sittings of the House")?.detActor, "");
  });
});

const HOLDER_QUESTION = "May the Speaker suspend the sitting?";
const HOLDER_OUTSIDE = "(3) The Speaker may suspend proceedings.";
const HOLDER_SPAN_UNIT = shape({
  id: "holder-span",
  sectionKey: "so-9071",
  citationLabel: "SO 9071",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: HOLDER_QUESTION,
  askedBody: "Speaker",
  sectionContent: [
    "(1) The Clerk may suspend the sitting of the House.",
    "(2) The Speaker may suspend the sitting of the House.",
    HOLDER_OUTSIDE,
  ].join("\n"),
  quote: "The Speaker may suspend the sitting of the House.",
  actorInRule: "Speaker",
  actionInRule: "suspend",
  forumInRule: "house",
});

test("a holder-reading span is rechecked when the base grantee guard would withhold the unit", () => {
  on(() => {
    const span = locatedText(HOLDER_SPAN_UNIT);
    assert.equal(granteeHolder(span, HOLDER_QUESTION, ""), "holder");
    assert.equal(granteeGuard("", HOLDER_SPAN_UNIT.sectionContent, { question: HOLDER_QUESTION, label: HOLDER_SPAN_UNIT.citationLabel }).fires, true);
    const bundle = buildOf(HOLDER_SPAN_UNIT);
    assert.ok(bundle);
    assert.equal(bundle.attestation.formEnum, "NAMED_ACTOR_MAY");
    const outside = HOLDER_SPAN_UNIT.sectionContent.split("\n")[2] ?? "";
    assert.equal(granteeHolder(outside, HOLDER_QUESTION, ""), "holder");

    const missing = sites(HOLDER_SPAN_UNIT, null, span, span);
    assert.equal(missing.site3, "verify_holder_asked", "missing bundle");

    const flipped = Buffer.from(bundle.attestation.predicateInputHash, "hex");
    flipped[0] ^= 0x01;
    const tampered: GranteeAttestationBundle = {
      ...bundle,
      attestation: { ...bundle.attestation, predicateInputHash: flipped.toString("hex") },
    };
    const tamper = sites(HOLDER_SPAN_UNIT, tampered, span, span);
    assert.equal(tamper.site3, "verify_holder_asked", "tampered bundle");

    const otherUnit = { ...HOLDER_SPAN_UNIT, sectionKey: "so-9072", id: "holder-span-other" };
    const wrongUnit = sites(otherUnit, bundle, span, span);
    assert.equal(wrongUnit.site3, "verify_holder_asked", "wrong unit");

    const ambiguousContent = [
      "(1) The Clerk may suspend the sitting of the House.",
      "(2) The Speaker may suspend the sitting of the House.",
      "(3) The Speaker may suspend the sitting of the House.",
    ].join("\n");
    const ambiguousItem = { ...HOLDER_SPAN_UNIT, sectionContent: ambiguousContent };
    const ambiguous = sites(ambiguousItem, bundle, span, span);
    assert.equal(ambiguous.site3, "verify_holder_asked", "ambiguous clause");

    const outsideResult = sites(HOLDER_SPAN_UNIT, bundle, outside, outside);
    assert.equal(outsideResult.site3, "verify_holder_asked", "span outside the attested clause");

    const valid = sites(HOLDER_SPAN_UNIT, bundle, span, span);
    assert.equal(valid.site1, null, "valid site1");
    assert.equal(valid.site2, "holder", "valid site2");
    assert.equal(valid.site3, null, "valid bundle still passes");

    const allowed = shape({
      ...HOLDER_SPAN_UNIT,
      id: "holder-span-allowed",
      sectionKey: "so-9073",
      sectionContent: "(1) The Speaker may suspend the sitting of the House.",
      quote: "The Speaker may suspend the sitting of the House.",
    });
    const allowedSpan = locatedText(allowed);
    assert.equal(granteeGuard("", allowed.sectionContent, { question: HOLDER_QUESTION, label: allowed.citationLabel }).fires, false);
    const allowedMissing = sites(allowed, null, allowedSpan, allowedSpan);
    assert.equal(allowedMissing.site3, null, "a unit the guard would not withhold keeps the current result");

    const passiveContent = [
      "(1) The Clerk may move a motion for urgent allocation in the House.",
      "(2) A motion for urgent allocation may be moved only by a Minister.",
    ].join("\n");
    const passive = shape({
      ...PASSIVE_MOVE,
      id: "holder-span-passive",
      sectionKey: "so-9074",
      citationLabel: "SO 9074(2)",
      sectionContent: passiveContent,
      question: "Can a Minister move a motion for urgent allocation?",
    });
    const passiveSpan = locatedText(passive);
    assert.equal(granteeHolder(passiveSpan, passive.question, ""), "holder");
    assert.equal(granteeGuard("", passive.sectionContent, { question: passive.question, label: passive.citationLabel }).fires, true);
    assert.equal(sites(passive, null, passiveSpan, servedText(passive, buildOf(passive))).site3, "verify_holder_asked", "passive missing bundle");
    const passiveBundle = buildOf(passive);
    assert.ok(passiveBundle);
    assert.equal(passiveBundle.attestation.formEnum, "PASSIVE_MAY");
    assert.equal(sites(passive, passiveBundle, passiveSpan, servedText(passive, passiveBundle)).site3, null, "passive valid bundle");
  });
  withFlags("1", undefined, () => {
    const span = locatedText(HOLDER_SPAN_UNIT);
    const off = sites(HOLDER_SPAN_UNIT, null, span, span);
    assert.equal(off.site3, null, "v2 off still accepts the holder-reading span");
  });
});

const OUTSIDE_QUESTION = "May the Speaker suspend the sitting?";
const OUTSIDE_CLERK = "(1) The Clerk may suspend the sitting of the House.";
const OUTSIDE_SPEAKER = "(2) The Speaker may suspend the sitting of the House.";
const OUTSIDE_DUTY = "(3) The Speaker must record the petition in the House.";
const OUTSIDE_UNIT = shape({
  id: "outside-span",
  sectionKey: "so-9081",
  citationLabel: "SO 9081",
  documentCorpus: "standing_orders",
  heading: "Sittings of the House",
  path: ["House"],
  forumSetting: "House",
  question: OUTSIDE_QUESTION,
  askedBody: "Speaker",
  sectionContent: [OUTSIDE_CLERK, OUTSIDE_SPEAKER, OUTSIDE_DUTY].join("\n"),
  quote: "The Speaker may suspend the sitting of the House.",
  actorInRule: "Speaker",
  actionInRule: "suspend",
  forumInRule: "house",
});

function site3At(
  item: Shape,
  bundle: GranteeAttestationBundle | null,
  spanText: string,
  proposition: string,
  firstBottomLine: boolean,
  kind: WitnessSpan["kind"] = "sentence",
) {
  const map = new Map<string, GranteeAttestationBundle>();
  if (bundle) map.set(item.sectionKey, bundle);
  const span = spanFor(item, spanText);
  span.kind = kind;
  return checkHolder(
    { proposition, text: proposition, isFirstBottomLine: firstBottomLine },
    span,
    item.question,
    { governingCheck: true, attestations: map, setting: item.forumSetting, servedClaim: proposition },
  );
}

test("every span of a withheld unit is rechecked, including secondary lines and non-may clauses", () => {
  on(() => {
    assert.equal(granteeGuard("", OUTSIDE_UNIT.sectionContent, { question: OUTSIDE_QUESTION, label: OUTSIDE_UNIT.citationLabel }).fires, true);
    const bundle = buildOf(OUTSIDE_UNIT);
    assert.ok(bundle);
    assert.equal(bundle.attestation.formEnum, "NAMED_ACTOR_MAY");
    const speaker = locatedText(OUTSIDE_UNIT);
    const clerk = locateOperativeClause(OUTSIDE_UNIT.sectionContent, "The Clerk may suspend the sitting of the House.", OUTSIDE_UNIT.sectionKey)?.text ?? "";
    const duty = locateOperativeClause(OUTSIDE_UNIT.sectionContent, "The Speaker must record the petition in the House.", OUTSIDE_UNIT.sectionKey)?.text ?? "";
    assert.ok(clerk && duty);

    assert.equal(site3At(OUTSIDE_UNIT, bundle, duty, duty, true), "verify_holder_asked", "bottom line outside the attested clause");
    for (const kind of ["sentence", "item", "paragraph"] as const) {
      assert.equal(site3At(OUTSIDE_UNIT, bundle, clerk, clerk, false, kind), "verify_holder_asked", `secondary line names another body (${kind})`);
    }
    assert.equal(site3At(OUTSIDE_UNIT, null, duty, duty, false), "verify_holder_asked", "non-may clause with a missing bundle");

    const dutyItem = shape({
      ...OUTSIDE_UNIT,
      id: "outside-duty",
      sectionKey: "so-9082",
      citationLabel: "SO 9082",
      question: "Can the Speaker record the petition?",
      sectionContent: [
        "(1) The Clerk may adjourn the sitting of the House.",
        "(2) The Speaker must record the petition in the House.",
      ].join("\n"),
      quote: "The Speaker must record the petition in the House.",
      actionInRule: "record",
    });
    assert.equal(granteeGuard("", dutyItem.sectionContent, { question: dutyItem.question, label: dutyItem.citationLabel }).fires, true);
    const dutyBundle = buildOf(dutyItem);
    assert.ok(dutyBundle);
    assert.equal(dutyBundle.attestation.formEnum, "NAMED_ACTOR_DUTY");
    const dutySpan = locatedText(dutyItem);
    const clerkAdjourn = locateOperativeClause(dutyItem.sectionContent, "The Clerk may adjourn the sitting of the House.", dutyItem.sectionKey)?.text ?? "";
    assert.equal(site3At(dutyItem, dutyBundle, dutySpan, dutySpan, true), null, "non-may clause inside the attested clause passes");
    assert.equal(site3At(dutyItem, dutyBundle, clerkAdjourn, clerkAdjourn, false), "verify_holder_asked", "non-may bundle rejects another body's span");

    assert.equal(site3At(OUTSIDE_UNIT, bundle, speaker, speaker, true), null, "bottom line inside the attested clause passes");
    assert.equal(site3At(OUTSIDE_UNIT, bundle, speaker, speaker, false), null, "secondary line inside the attested clause passes");

    const flipped = Buffer.from(bundle.attestation.predicateInputHash, "hex");
    flipped[0] ^= 0x01;
    const tampered: GranteeAttestationBundle = { ...bundle, attestation: { ...bundle.attestation, predicateInputHash: flipped.toString("hex") } };
    assert.equal(site3At(OUTSIDE_UNIT, tampered, speaker, speaker, false), "verify_holder_asked", "secondary line rejects a tampered bundle");
    const other = { ...OUTSIDE_UNIT, sectionKey: "so-9083" };
    assert.equal(site3At(other, bundle, speaker, speaker, false), "verify_holder_asked", "secondary line rejects a wrong unit");
    const ambiguous = {
      ...OUTSIDE_UNIT,
      sectionContent: [
        OUTSIDE_CLERK,
        OUTSIDE_SPEAKER,
        "(3) The Speaker may suspend the sitting of the House.",
      ].join("\n"),
    };
    assert.equal(site3At(ambiguous, bundle, speaker, speaker, false), "verify_holder_asked", "secondary line rejects an ambiguous clause");

    assert.equal(
      site3At(OUTSIDE_UNIT, bundle, speaker, clerk, true),
      "verify_holder_other",
      "an existing holder rejection stays a rejection",
    );

    const noActor = { ...OUTSIDE_UNIT, question: "What is lodged before the sitting?" };
    assert.equal(granteeGuard("", noActor.sectionContent, { question: noActor.question, label: noActor.citationLabel }).fires, false);
    assert.equal(site3At(noActor, null, clerk, clerk, false), null, "no asked actor and no guard withhold keeps the current result");
  });
  withFlags("1", undefined, () => {
    const bundle = buildOf(OUTSIDE_UNIT);
    const clerk = locateOperativeClause(OUTSIDE_UNIT.sectionContent, "The Clerk may suspend the sitting of the House.", OUTSIDE_UNIT.sectionKey)?.text ?? "";
    const duty = locateOperativeClause(OUTSIDE_UNIT.sectionContent, "The Speaker must record the petition in the House.", OUTSIDE_UNIT.sectionKey)?.text ?? "";
    assert.equal(site3At(OUTSIDE_UNIT, bundle, duty, duty, true), null, "v2 off bottom line outside span");
    assert.equal(site3At(OUTSIDE_UNIT, bundle, clerk, clerk, false), null, "v2 off secondary line");
  });
});

const LEAVE_STEM = "At 6 pm on a sitting day, debate on a private notice item is interrupted and stands deferred to the next sitting day";

function leaveItem(id: string, sectionKey: string, sectionContent: string, quote: string): Shape {
  return shape({
    id,
    sectionKey,
    citationLabel: `SO ${sectionKey.slice(3)}(1)`,
    documentCorpus: "standing_orders",
    heading: "Sittings of the House",
    path: ["House"],
    forumSetting: "House",
    question: "Can a member continue a private notice item past 6 pm?",
    askedBody: "",
    sectionContent,
    quote,
    actorInRule: "member",
    actionInRule: "interrupt",
    forumInRule: "house",
  });
}

function withoutQualifiers(item: Shape, bundle: GranteeAttestationBundle): string {
  const spans = [...bundle.attestation.requiredQualifiers].sort((left, right) => right.length - left.length);
  let text = servedText(item, bundle);
  for (const span of spans) text = text.split(span).join("");
  return text.replace(/\s+/g, " ").trim();
}

test("timing leave overrides require an accepted phrase on the served claim", () => {
  on(() => {
    const accepted: Array<{ id: string; sectionKey: string; sentence: string; qualifiers: string[] }> = [
      {
        id: "leave-by",
        sectionKey: "so-9021",
        sentence: `${LEAVE_STEM}, except by leave.`,
        qualifiers: ["by leave", "except by leave"],
      },
      {
        id: "leave-grants",
        sectionKey: "so-9022",
        sentence: `${LEAVE_STEM}, unless the House grants leave.`,
        qualifiers: ["unless the House grants leave"],
      },
      {
        id: "leave-of-house",
        sectionKey: "so-9023",
        sentence: `${LEAVE_STEM}, except on leave of the House.`,
        qualifiers: ["except on leave of the House"],
      },
      {
        id: "leave-by-house",
        sectionKey: "so-9024",
        sentence: `${LEAVE_STEM}, except by leave of the house.`,
        qualifiers: ["by leave of the house", "except by leave of the house"],
      },
    ];
    for (const row of accepted) {
      const item = leaveItem(row.id, row.sectionKey, `(1) ${row.sentence}`, row.sentence);
      const bundle = assertClears(item);
      assert.equal(bundle.attestation.formEnum, "TIMING_DEFERRAL", row.id);
      assert.deepEqual(bundle.attestation.requiredQualifiers, row.qualifiers, row.id);
      const dropped = sites(item, bundle, locatedText(item), withoutQualifiers(item, bundle));
      assert.equal(dropped.site3, "verify_holder_asked", row.id);
    }

    const sibling = leaveItem(
      "leave-sibling",
      "so-9025",
      [
        `(1) ${LEAVE_STEM}.`,
        "(2) Unless the House otherwise orders by leave, debate stops.",
      ].join("\n"),
      `${LEAVE_STEM}.`,
    );
    const siblingBundle = assertClears(sibling);
    assert.deepEqual(siblingBundle.attestation.requiredQualifiers, ["Unless the House otherwise orders by leave"]);
    const siblingDropped = sites(sibling, siblingBundle, locatedText(sibling), locatedText(sibling));
    assert.equal(siblingDropped.site3, "verify_holder_asked", "sibling leave dropped from the served claim");

    const later = leaveItem(
      "leave-later",
      "so-9026",
      [
        `(1) ${LEAVE_STEM}.`,
        "(2) Debate stops for the day.",
        "(3) The House grants leave to continue.",
      ].join("\n"),
      `${LEAVE_STEM}.`,
    );
    assert.equal(buildOf(later), null, "leave in a later subunit is not the next sibling");

    const previous = leaveItem(
      "leave-previous",
      "so-9027",
      [
        "(1) The House grants leave to continue.",
        `(2) ${LEAVE_STEM}.`,
      ].join("\n"),
      `${LEAVE_STEM}.`,
    );
    assert.equal(buildOf(previous), null, "leave in a previous subunit does not count");

    for (const row of [
      { id: "leave-with", sectionKey: "so-9028", sentence: `${LEAVE_STEM}, except with leave.` },
      { id: "leave-permission", sectionKey: "so-9029", sentence: `${LEAVE_STEM}, except by permission.` },
      { id: "leave-none", sectionKey: "so-9030", sentence: `${LEAVE_STEM}.` },
    ]) {
      const item = leaveItem(row.id, row.sectionKey, `(1) ${row.sentence}`, row.sentence);
      assert.equal(classifyClause(row.sentence), "TIMING_DEFERRAL", row.id);
      assert.equal(buildOf(item), null, row.id);
    }
  });
});

test("a class outside the closed deferred table is rejected, including a companion order", () => {
  on(() => {
    const sentence = "Subject to Standing Order 9099, the Speaker may direct the suspension of the sitting of the House.";
    assert.equal(classifyClause(sentence), "SUBJECT_TO_COMPANION");
    assert.equal(classifyClause(sentence, { v2: true }), "SUBJECT_TO_COMPANION");
    assert.equal(classifyClause(sentence, { v2: false }), "SUBJECT_TO_COMPANION");
    const extracted = extractClausePredicate(sentence, ["House"], "Sittings of the House", { v2: true });
    assert.equal(extracted?.formEnum, "SUBJECT_TO_COMPANION");
    assert.equal(extracted?.detActor, "");
    assert.equal(extracted?.detAction, "");
    assert.deepEqual(extracted?.requiredQualifiers, []);
    const companion = shape({
      id: "companion-outside",
      sectionKey: "so-9051",
      citationLabel: "SO 9051(1)",
      documentCorpus: "standing_orders",
      heading: "Sittings of the House",
      path: ["House"],
      forumSetting: "House",
      question: "Can the Speaker direct the suspension of the sitting?",
      askedBody: "Speaker",
      sectionContent: `(1) ${sentence}`,
      quote: sentence,
      actorInRule: "Speaker",
      actionInRule: "direct",
      forumInRule: "house",
    });
    assert.equal(buildOf(companion), null, "companion bundle");
    const result = sites(companion, null, locatedText(companion), locatedText(companion));
    assert.notEqual(result.site2, "holder", "companion is not a deferred holder");
    assert.equal(result.site3, "verify_holder_asked", "companion site3");
    assert.equal(verifyV1AttestationForUnit(null, sourceOf(companion), companion.question, companion.forumSetting), false);

    const plain = "The sitting continues.";
    assert.equal(classifyClause(plain, { v2: true }), "NON_MODAL_OR_AMBIGUOUS");
    const ambiguous = leaveItem("outside-ambiguous", "so-9052", `(1) ${plain}`, plain);
    assert.equal(buildOf(ambiguous), null, "non-modal bundle");
    const ambiguousSites = sites(ambiguous, null, locatedText(ambiguous), locatedText(ambiguous));
    assert.notEqual(ambiguousSites.site2, "holder");
    assert.equal(verifyV1AttestationForUnit(null, sourceOf(ambiguous), ambiguous.question, ambiguous.forumSetting), false);
  });
});
