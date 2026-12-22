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

const DUTY_QUESTION = "Must a member record the tally?";
const BAN_QUESTION = "May a member begin recording the tally?";

function dutyTail(verb: string, object: string, forum: string): string {
  const place = forum ? ` ${forum}` : "";
  return `A member must ${verb} the ${object}${place}, if the roll has been called, unless the House grants leave. Provided that notice has been given. The Speaker may suspend the sitting. See the companion note.`;
}

function banTail(participle: string, object: string, forum: string): string {
  const place = forum ? ` ${forum}` : "";
  return `The ${object} may not be ${participle}${place}, if the roll has been called, unless the House grants leave. Provided that notice has been given. See the companion note.`;
}

const DUTY_NONE = dutyTail("record", "tally", "");
const DUTY_BOTH = dutyTail("record", "tally", "in the House and in committee");
const DUTY_COMMITTEE_ONLY = dutyTail("record", "tally", "in committee");
const DUTY_OTHER_ACT = "A member must adjourn the sitting in the House before a member records the tally, if the roll has been called, unless the House grants leave. Provided that notice has been given. The Speaker may suspend the sitting. See the companion note.";
const DUTY_OTHER_OBJECT = dutyTail("record", "minute", "in the House");
const SHALL_NONE = "A member shall record the tally, if the roll has been called, unless the House grants leave. Provided that notice has been given. The Speaker may suspend the sitting. See the companion note.";

const BAN_NONE = banTail("recorded", "tally", "");
const BAN_BOTH = banTail("recorded", "tally", "in the House and in committee");
const BAN_COMMITTEE_ONLY = banTail("recorded", "tally", "in committee");
const BAN_OTHER_ACT = "The sitting may not be postponed in the House before a member records the tally, if the roll has been called, unless the House grants leave. Provided that notice has been given. See the companion note.";
const BAN_OTHER_OBJECT = banTail("recorded", "minute", "in the House");

const NAMED_BAN = "A member may not publish the tally in the House, unless the House grants leave. Provided that notice has been given. See the companion note.";
const SUBJECTLESS_MAY = "The tally may be recorded in the House, unless the House grants leave. Provided that notice has been given. See the companion note.";
const OTHER_BODY = "The Speaker may suspend the sitting in the House, unless the House grants leave. Provided that notice has been given. See the companion note.";
const SAME_BODY = "A member may record the tally in the House, unless the House grants leave. Provided that notice has been given. See the companion note.";

function precise(question: string, source: string, setting = HOUSE) {
  return refineGranteeDecision({ question, source, setting });
}

function base(question: string, source: string) {
  return granteeGuard("", source, { question });
}

function staysBlocked(question: string, source: string, setting: string, reason: string) {
  const before = base(question, source);
  const after = precise(question, source, setting);
  assert.equal(before.fires, true, source);
  assert.equal(before.reason, reason, source);
  assert.equal(after.fires, true, source);
  assert.equal(after.reason, before.reason, source);
  assert.equal(after.servedText, source);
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

test("each target shape clears with no forum word and with both forum words", () => {
  for (const source of [DUTY_NONE, DUTY_BOTH, SHALL_NONE]) {
    const before = base(DUTY_QUESTION, source);
    assert.equal(before.fires, true, source);
    assert.equal(before.reason, "unmatched-verb", source);
    const after = precise(DUTY_QUESTION, source, HOUSE);
    assert.equal(after.fires, false, source);
    assert.equal(after.reason, "duty-clause", source);
    assert.equal(after.servedText, source);
    assert.equal(qualifiersPreserved(after.servedText, source), true);
  }
  for (const source of [BAN_NONE, BAN_BOTH]) {
    const before = base(BAN_QUESTION, source);
    assert.equal(before.fires, true, source);
    assert.equal(before.reason, "unmatched-negative-only", source);
    const after = precise(BAN_QUESTION, source, HOUSE);
    assert.equal(after.fires, false, source);
    assert.equal(after.reason, "subjectless-prohibition", source);
    assert.equal(after.servedText, source);
    assert.equal(qualifiersPreserved(after.servedText, source), true);
  }
  const qualifiers = attachedQualifiers(DUTY_NONE);
  assert.equal(qualifiers.some((sentence) => sentence.includes("unless the House grants leave")), true);
  assert.equal(qualifiers.some((sentence) => sentence.includes("Provided that notice has been given")), true);
  assert.equal(precise(DUTY_QUESTION, DUTY_NONE, "").fires, false);
  assert.equal(precise(DUTY_QUESTION, DUTY_BOTH, COMMITTEE).fires, false);
  assert.equal(qualifiersPreserved("A member must record the tally.", DUTY_NONE), false);
});

test("an explicit cross-forum clause stays blocked", () => {
  staysBlocked(DUTY_QUESTION, DUTY_COMMITTEE_ONLY, HOUSE, "unmatched-verb");
  staysBlocked(BAN_QUESTION, BAN_COMMITTEE_ONLY, HOUSE, "unmatched-negative-only");
  staysBlocked("Must a member record the tally?", dutyTail("record", "tally", "in the House"), COMMITTEE, "unmatched-verb");
});

test("a same-forum clause with a different operative act stays blocked", () => {
  staysBlocked(DUTY_QUESTION, DUTY_OTHER_ACT, HOUSE, "unmatched-verb");
  staysBlocked(BAN_QUESTION, BAN_OTHER_ACT, HOUSE, "unmatched-negative-only");
});

test("the same subject and modal with a different object stays blocked", () => {
  staysBlocked(DUTY_QUESTION, DUTY_OTHER_OBJECT, HOUSE, "unmatched-verb");
  staysBlocked(BAN_QUESTION, BAN_OTHER_OBJECT, HOUSE, "unmatched-negative-only");
});

test("units outside the two shapes keep the current guard result", () => {
  const cases: Array<[string, string, string]> = [
    ["May a member record the tally?", SUBJECTLESS_MAY, "unparseable"],
    [BAN_QUESTION, NAMED_BAN, "unmatched-negative-only"],
    ["May the Speaker publish the tally in the House?", NAMED_BAN, "negative-different-body"],
    ["May a member publish the tally in the House?", NAMED_BAN, "negative-same-body"],
    ["May a member suspend the sitting in the House?", OTHER_BODY, "different-body"],
    ["May a member record the tally?", SAME_BODY, "same-body"],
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
});

function sourceOf(label: string, sectionContent: string): ProceduralSearchResult {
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

test("the selector off gives no change", () => {
  const dutySource = sourceOf("note-duty", DUTY_NONE);
  const bothSource = sourceOf("note-both", DUTY_BOTH);
  const banSource = sourceOf("note-ban", BAN_NONE);
  const otherAct = sourceOf("note-other-act", DUTY_OTHER_ACT);
  const otherObject = sourceOf("note-other-object", DUTY_OTHER_OBJECT);
  const cross = sourceOf("note-cross", DUTY_COMMITTEE_ONLY);
  const off = createHybridAdmissionGuards(DUTY_QUESTION, { setting: HOUSE, granteePrecision: false });
  const unset = createHybridAdmissionGuards(DUTY_QUESTION, { setting: HOUSE });
  const on = createHybridAdmissionGuards(DUTY_QUESTION, { setting: HOUSE, actor: "member", granteePrecision: true });
  assert.equal(off(dutySource), "grantee_guard");
  assert.equal(unset(dutySource), off(dutySource));
  assert.equal(on(dutySource), null);
  assert.equal(on(bothSource), null);
  assert.equal(off(bothSource), "grantee_guard");
  const banOff = createHybridAdmissionGuards(BAN_QUESTION, { setting: HOUSE, granteePrecision: false });
  const banOn = createHybridAdmissionGuards(BAN_QUESTION, { setting: HOUSE, actor: "member", granteePrecision: true });
  assert.equal(banOff(banSource), "grantee_guard");
  assert.equal(banOn(banSource), null);
  assert.equal(on(otherAct), "grantee_guard");
  assert.equal(off(otherAct), on(otherAct));
  assert.equal(on(otherObject), "grantee_guard");
  assert.equal(off(otherObject), on(otherObject));
  assert.equal(on(cross), "grantee_guard");
  assert.equal(off(cross), on(cross));
});
