import assert from "node:assert/strict";
import test from "node:test";
import { createHybridAdmissionGuards } from "../lib/ai/hybrid-retrieval-guards";
import {
  GRANTEE_PRECISION_ENV,
  attachedQualifiers,
  granteePrecisionFromEnv,
  qualifiersPreserved,
  refineGranteeDecision,
} from "../lib/ai/grantee-precision";
import { granteeGuard } from "../lib/procedural-mechanisms.js";
import type { ProceduralSearchResult } from "../lib/procedural-search";

const HOUSE = "the House";
const COMMITTEE = "a select committee";
const WHOLE = "Committee of the whole House";

function duty(forum: "House" | "committee", verb = "record", object = "tally"): string {
  const place = forum === "House" ? "the House" : "committee";
  const body = forum === "House" ? "the House" : "the committee";
  return `A member must ${verb} the ${object} in ${place}, if the roll has been called, unless ${body} grants leave. Provided that notice has been given. The Speaker may suspend the sitting. See the companion note.`;
}

function ban(forum: "House" | "committee", verb = "published", object = "tally"): string {
  const place = forum === "House" ? "the House" : "committee";
  const body = forum === "House" ? "the House" : "the committee";
  return `The ${object} may not be ${verb} in ${place}, unless ${body} grants leave. Provided that notice has been given. See the companion note.`;
}

const DUTY_HOUSE = duty("House");
const DUTY_COMMITTEE = duty("committee");
const SHALL_HOUSE = "A member shall record the tally in the House, if the roll has been called, unless the House grants leave. Provided that notice has been given. The Speaker may suspend the sitting. See the companion note.";
const BAN_HOUSE = ban("House");
const BAN_COMMITTEE = ban("committee");
const DUTY_QUESTION = "Must a member record the tally in the House?";
const BAN_QUESTION = "May a member record the tally in the House?";
const TIMING_DUTY = "A member must meet at two o'clock in the House, unless the House grants leave. Provided that notice has been given. The Speaker may suspend the sitting. See the companion note.";
const TIMING_BAN = "The sitting may not be postponed in the House before noon, unless the House grants leave. Provided that notice has been given. See the companion note.";
const TIMING_OVERLAP = "The House may meet at two o'clock before the tally is recorded, unless the House grants leave. Provided that notice has been given. See the companion note.";
const TIMING_DUTY_OVERLAP = "A member must postpone the sitting in the House before a member records the tally, unless the House grants leave. Provided that notice has been given. The Speaker may adjourn the sitting. See the companion note.";
const NAMED_BAN = "A member may not publish the tally in the House, unless the House grants leave. Provided that notice has been given. See the companion note.";
const SUBJECTLESS_MAY = "The tally may be recorded in the House, unless the House grants leave. Provided that notice has been given. See the companion note.";
const OTHER_BODY = "The Speaker may suspend the sitting in the House, unless the House grants leave. Provided that notice has been given. See the companion note.";
const SAME_BODY = "A member may record the tally in the House, unless the House grants leave. Provided that notice has been given. See the companion note.";

function precise(question: string, source: string, setting = HOUSE, askedBody = "") {
  return refineGranteeDecision({ question, source, setting, askedBody });
}

function base(question: string, source: string, askedBody = "") {
  return granteeGuard(askedBody, source, { question });
}

test("grantee precision defaults off", () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = env[GRANTEE_PRECISION_ENV];
  try {
    delete env[GRANTEE_PRECISION_ENV];
    assert.equal(granteePrecisionFromEnv(), false);
    for (const value of ["", "0", "true", "yes"]) {
      env[GRANTEE_PRECISION_ENV] = value;
      assert.equal(granteePrecisionFromEnv(), false, value);
    }
    env[GRANTEE_PRECISION_ENV] = "1";
    assert.equal(granteePrecisionFromEnv(), true);
  } finally {
    if (saved === undefined) delete env[GRANTEE_PRECISION_ENV];
    else env[GRANTEE_PRECISION_ENV] = saved;
  }
});

test("a matching duty clause clears and keeps the whole provision", () => {
  for (const source of [DUTY_HOUSE, SHALL_HOUSE]) {
    const before = base(DUTY_QUESTION, source);
    assert.equal(before.fires, true, source);
    assert.equal(before.reason, "unmatched-verb", source);
    const after = precise(DUTY_QUESTION, source, HOUSE);
    assert.equal(after.fires, false, source);
    assert.equal(after.reason, "duty-clause", source);
    assert.equal(after.servedText, source);
    assert.equal(qualifiersPreserved(after.servedText, source), true);
  }
  const committeeQuestion = "Must a member record the tally in committee?";
  const committee = precise(committeeQuestion, DUTY_COMMITTEE, COMMITTEE);
  assert.equal(base(committeeQuestion, DUTY_COMMITTEE).reason, "unmatched-verb");
  assert.equal(committee.fires, false);
  assert.equal(committee.reason, "duty-clause");
  assert.equal(committee.servedText, DUTY_COMMITTEE);
  const wholeHouse = precise(DUTY_QUESTION, DUTY_HOUSE, WHOLE);
  assert.equal(wholeHouse.fires, false);
  assert.equal(wholeHouse.reason, "duty-clause");
  const chamber = precise(DUTY_QUESTION, DUTY_HOUSE, "Chamber");
  assert.equal(chamber.fires, false);
});

test("a subjectless prohibition clears and keeps the whole provision", () => {
  const before = base(BAN_QUESTION, BAN_HOUSE);
  assert.equal(before.fires, true);
  assert.equal(before.reason, "unmatched-negative-only");
  const after = precise(BAN_QUESTION, BAN_HOUSE, HOUSE);
  assert.equal(after.fires, false);
  assert.equal(after.reason, "subjectless-prohibition");
  assert.equal(after.servedText, BAN_HOUSE);
  assert.equal(qualifiersPreserved(after.servedText, BAN_HOUSE), true);
  const qualifiers = attachedQualifiers(BAN_HOUSE);
  assert.equal(qualifiers.some((sentence) => sentence.includes("unless the House grants leave")), true);
  assert.equal(qualifiers.some((sentence) => sentence.includes("Provided that notice has been given")), true);
  const committee = precise("May a member record the tally in committee?", BAN_COMMITTEE, COMMITTEE);
  assert.equal(committee.fires, false);
  assert.equal(committee.reason, "subjectless-prohibition");
  assert.equal(committee.servedText, BAN_COMMITTEE);
});

test("the same duty or prohibition shape stays blocked in a different forum", () => {
  const cases: Array<[string, string, string, string]> = [
    [DUTY_QUESTION, DUTY_COMMITTEE, HOUSE, "unmatched-verb"],
    ["Must a member record the tally in committee?", DUTY_HOUSE, COMMITTEE, "unmatched-verb"],
    [DUTY_QUESTION, DUTY_HOUSE, COMMITTEE, "unmatched-verb"],
    [BAN_QUESTION, BAN_COMMITTEE, HOUSE, "unmatched-negative-only"],
    ["May a member record the tally in committee?", BAN_HOUSE, COMMITTEE, "unmatched-negative-only"],
    [DUTY_QUESTION, DUTY_HOUSE, "", "unmatched-verb"],
    [BAN_QUESTION, BAN_HOUSE, "", "unmatched-negative-only"],
    [DUTY_QUESTION, duty("House").replace(" in the House", ""), HOUSE, "unmatched-verb"],
  ];
  for (const [question, source, setting, reason] of cases) {
    const before = base(question, source);
    const after = precise(question, source, setting);
    assert.equal(before.fires, true, source);
    assert.equal(before.reason, reason, source);
    assert.equal(after.fires, true, `${setting} :: ${source}`);
    assert.equal(after.reason, before.reason, source);
    assert.equal(after.servedText, source);
  }
});

test("a timing clause stays blocked unless its own verb and object govern the asked act", () => {
  const blocked: Array<[string, string, string]> = [
    [BAN_QUESTION, TIMING_BAN, "unmatched-negative-only"],
    [DUTY_QUESTION, TIMING_OVERLAP, "unmatched-verb"],
    [DUTY_QUESTION, TIMING_DUTY_OVERLAP, "unmatched-verb"],
    ["Must a member record the tally in committee?", TIMING_OVERLAP.replaceAll("the House", "the committee").replace("House grants", "committee grants"), "unmatched-verb"],
    [DUTY_QUESTION, duty("House", "record", "minute"), "unmatched-verb"],
  ];
  for (const [question, source, reason] of blocked) {
    const before = base(question, source);
    const after = precise(question, source, source.includes("committee") && !source.includes("the House") ? COMMITTEE : HOUSE);
    assert.equal(before.fires, true, source);
    assert.equal(before.reason, reason, source);
    assert.equal(after.fires, true, source);
    assert.equal(after.reason, before.reason, source);
    assert.equal(after.servedText, source);
  }
  const timingQuestion = "Must a member meet at two o'clock in the House?";
  const before = base(timingQuestion, TIMING_DUTY);
  assert.equal(before.fires, true);
  assert.equal(before.reason, "unmatched-verb");
  const after = precise(timingQuestion, TIMING_DUTY, HOUSE);
  assert.equal(after.fires, false);
  assert.equal(after.reason, "duty-clause");
  assert.equal(after.servedText, TIMING_DUTY);
  const otherAct = precise(DUTY_QUESTION, TIMING_DUTY, HOUSE);
  assert.equal(otherAct.fires, true);
  assert.equal(otherAct.reason, "unmatched-verb");
});

test("units outside the two shapes keep the current guard result", () => {
  const cases: Array<[string, string, string]> = [
    [BAN_QUESTION, SUBJECTLESS_MAY, "unparseable"],
    [BAN_QUESTION, NAMED_BAN, "unmatched-negative-only"],
    ["May the Speaker publish the tally in the House?", NAMED_BAN, "negative-different-body"],
    ["May a member publish the tally in the House?", NAMED_BAN, "negative-same-body"],
    ["May a member suspend the sitting in the House?", OTHER_BODY, "different-body"],
    [BAN_QUESTION, SAME_BODY, "same-body"],
    ["May a member record the tally in the House?", "May record the tally in the House.", "unparseable"],
  ];
  for (const [question, source, reason] of cases) {
    const before = base(question, source);
    const after = precise(question, source, HOUSE);
    assert.equal(before.reason, reason, source);
    assert.equal(after.fires, before.fires, source);
    assert.equal(after.reason, before.reason, source);
    assert.equal(after.servedText, source);
  }
  const kept = precise(DUTY_QUESTION, DUTY_HOUSE, HOUSE);
  assert.equal(qualifiersPreserved("A member must record the tally in the House.", DUTY_HOUSE), false);
  assert.equal(kept.servedText.includes("unless the House grants leave"), true);
  assert.equal(kept.servedText.includes("Provided that notice has been given"), true);
  assert.equal(kept.servedText.includes("See the companion note."), true);
  assert.equal(kept.servedText.includes("The Speaker may suspend the sitting."), true);
});

function source(label: string, sectionContent: string): ProceduralSearchResult {
  return {
    sectionId: label,
    sectionKey: label,
    citationLabel: label,
    heading: "Synthetic",
    path: ["Synthetic"],
    pathText: "Synthetic",
    documentSlug: "synthetic-orders",
    documentTitle: "Synthetic Orders",
    documentCorpus: "standing_orders",
    sourceUrl: null,
    sourceAnchor: null,
    rank: 0,
    sectionRank: 0,
    pathRank: 0,
    bodyRank: 0,
    chunkRank: null,
    clusterSupportCount: 1,
    sectionContent,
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

test("the admission guard changes only while the selector is on", () => {
  const dutySource = source("note-duty", DUTY_HOUSE);
  const banSource = source("note-ban", BAN_HOUSE);
  const otherSource = source("note-other", OTHER_BODY);
  const sameSource = source("note-same", SAME_BODY);
  const timingSource = source("note-timing", TIMING_OVERLAP);
  const off = createHybridAdmissionGuards(DUTY_QUESTION, { setting: HOUSE, granteePrecision: false });
  const unset = createHybridAdmissionGuards(DUTY_QUESTION, { setting: HOUSE });
  const on = createHybridAdmissionGuards(DUTY_QUESTION, { setting: HOUSE, actor: "member", granteePrecision: true });
  assert.equal(off(dutySource), "grantee_guard");
  assert.equal(unset(dutySource), off(dutySource));
  assert.equal(on(dutySource), null);
  const banOff = createHybridAdmissionGuards(BAN_QUESTION, { setting: HOUSE, granteePrecision: false });
  const banOn = createHybridAdmissionGuards(BAN_QUESTION, { setting: HOUSE, actor: "member", granteePrecision: true });
  assert.equal(banOff(banSource), "grantee_guard");
  assert.equal(banOn(banSource), null);
  const stillOff = createHybridAdmissionGuards("May a member suspend the sitting in the House?", { setting: HOUSE, granteePrecision: false });
  const stillOn = createHybridAdmissionGuards("May a member suspend the sitting in the House?", { setting: HOUSE, actor: "member", granteePrecision: true });
  assert.equal(stillOff(otherSource), "grantee_guard");
  assert.equal(stillOn(otherSource), stillOff(otherSource));
  const sameOff = createHybridAdmissionGuards(BAN_QUESTION, { setting: HOUSE, granteePrecision: false });
  const sameOn = createHybridAdmissionGuards(BAN_QUESTION, { setting: HOUSE, granteePrecision: true });
  assert.equal(sameOff(sameSource), null);
  assert.equal(sameOn(sameSource), null);
  const timingOff = createHybridAdmissionGuards(DUTY_QUESTION, { setting: HOUSE, granteePrecision: false });
  const timingOn = createHybridAdmissionGuards(DUTY_QUESTION, { setting: HOUSE, granteePrecision: true });
  assert.equal(timingOff(timingSource), "grantee_guard");
  assert.equal(timingOn(timingSource), timingOff(timingSource));
  const crossOn = createHybridAdmissionGuards(DUTY_QUESTION, { setting: COMMITTEE, granteePrecision: true });
  assert.equal(crossOn(dutySource), "grantee_guard");
});
