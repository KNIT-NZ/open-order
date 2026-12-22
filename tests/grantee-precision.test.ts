import assert from "node:assert/strict";
import test from "node:test";
import { createHybridAdmissionGuards } from "../lib/ai/hybrid-retrieval-guards";
import {
  GRANTEE_PRECISION_ENV,
  attachedQualifiers,
  evaluateCandidateBody,
  granteePrecisionFromEnv,
  qualifiersPreserved,
  refineGranteeDecision,
} from "../lib/ai/grantee-precision";
import { granteeGuard } from "../lib/procedural-mechanisms.js";
import type { ProceduralSearchResult } from "../lib/procedural-search";

const DUTY = "A member must record the tally when the roll is called, if the roll has been called, unless the House grants leave. Provided that notice has been given. The Speaker may suspend the sitting.";
const SHALL = "A member shall record the tally when the roll is called. The Speaker may suspend the sitting.";
const PASSIVE = "The tally may be recorded when the roll is called.";
const SUBJECTLESS = "May record the tally when the roll is called.";
const SUBJECTLESS_BAN = "The tally may not be recorded before the roll is called.";
const TIMING = "The House may meet at two o'clock.";
const POWER = "The Speaker may suspend the sitting.";
const POWER_TIMED = "The Speaker may suspend the sitting before the vote.";
const PASSIVE_BY = "The tally may be recorded by the Speaker when the roll is called.";
const NAMED_BAN = "A member may not interrupt the Speaker.";

function guard(question: string, source: string, askedBody = "") {
  return granteeGuard(askedBody, source, { question });
}

function precise(question: string, source: string, askedBody = "") {
  return refineGranteeDecision({ question, source, askedBody });
}

test("grantee precision defaults off", () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = env[GRANTEE_PRECISION_ENV];
  delete env[GRANTEE_PRECISION_ENV];
  try {
    assert.equal(granteePrecisionFromEnv(), false);
  } finally {
    if (saved === undefined) delete env[GRANTEE_PRECISION_ENV];
    else env[GRANTEE_PRECISION_ENV] = saved;
  }
});

test("duty clauses are blocked before the selector and pass after it", () => {
  for (const source of [DUTY, SHALL]) {
    const before = guard("Must a member record the tally?", source);
    assert.equal(before.fires, true);
    assert.equal(before.reason, "unmatched-verb");
    const after = precise("Must a member record the tally?", source);
    assert.equal(after.fires, false);
    assert.equal(after.reason, "duty-not-power");
  }
});

test("a duty that does not match the asked verb still blocks", () => {
  const source = "A member must record the tally. The Speaker may adjourn the sitting.";
  const after = precise("May a member suspend the sitting?", source);
  assert.equal(after.fires, true);
  assert.equal(after.reason, "unmatched-verb");
});

test("passive and subjectless may clauses are blocked before the selector and pass after it", () => {
  for (const source of [PASSIVE, SUBJECTLESS]) {
    const before = guard("May a member record the tally?", source);
    assert.equal(before.fires, true);
    assert.equal(before.reason, "unparseable");
    const after = precise("May a member record the tally?", source);
    assert.equal(after.fires, false);
    assert.equal(after.reason, "subjectless-may");
  }
});

test("a subjectless prohibition is blocked before the selector and passes after it", () => {
  const question = "May a member announce the result?";
  const before = guard(question, SUBJECTLESS_BAN);
  assert.equal(before.fires, true);
  assert.equal(before.reason, "unmatched-negative-only");
  const after = precise(question, SUBJECTLESS_BAN);
  assert.equal(after.fires, false);
  assert.equal(after.reason, "subjectless-prohibition");
});

test("a timetable rule is blocked before the selector and passes after it", () => {
  const question = "May a member meet at two o'clock?";
  const before = guard(question, TIMING);
  assert.equal(before.fires, true);
  assert.equal(before.reason, "different-body");
  const after = precise(question, TIMING);
  assert.equal(after.fires, false);
  assert.equal(after.reason, "timing-procedure");
});

test("a power granted to a different identified body still blocks", () => {
  const question = "May a member suspend the sitting?";
  for (const source of [POWER, POWER_TIMED]) {
    const after = precise(question, source);
    assert.equal(after.fires, true, source);
    assert.equal(after.reason, "different-body", source);
  }
  const passiveBy = precise("May a member record the tally?", PASSIVE_BY);
  assert.equal(passiveBy.fires, true);
  assert.equal(passiveBy.reason, "different-body");
  const ban = precise("May the Speaker interrupt the member?", NAMED_BAN);
  assert.equal(ban.fires, true);
  assert.equal(ban.reason, "negative-different-body");
});

test("an empty asked actor does not turn these shapes into a block, and a real grant still blocks", () => {
  const duty = "A member must record the tally when the roll is called. The Speaker may suspend the sitting.";
  const noActor = "When is the tally recorded?";
  assert.equal(guard(noActor, duty).fires, false);
  assert.equal(guard(noActor, duty).reason, "no-asked-actor");
  assert.equal(guard(noActor, duty, "member").fires, true);
  assert.equal(precise(noActor, duty, "member").fires, false);
  assert.equal(precise(noActor, duty, "member").reason, "duty-not-power");
  assert.equal(precise("When is the sitting suspended?", POWER, "member").fires, true);
  assert.equal(precise("When is the sitting suspended?", POWER, "member").reason, "different-body");
});

test("a pass keeps conditions, leave overrides, and provisos attached to the served text", () => {
  const after = precise("Must a member record the tally?", DUTY);
  assert.equal(after.fires, false);
  assert.equal(after.servedText, DUTY);
  assert.equal(qualifiersPreserved(after.servedText, DUTY), true);
  const qualifiers = attachedQualifiers(DUTY);
  assert.equal(qualifiers.some((sentence) => sentence.includes("unless the House grants leave")), true);
  assert.equal(qualifiers.some((sentence) => sentence.includes("Provided that notice has been given")), true);
  assert.equal(qualifiers.some((sentence) => sentence.includes("if the roll has been called")), true);
  assert.equal(qualifiersPreserved("A member must record the tally.", DUTY), false);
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

test("the admission guard blocks these shapes only when the selector is off", () => {
  const duty = source("qx-duty", DUTY);
  const power = source("qx-power", POWER);
  const off = createHybridAdmissionGuards("Must a member record the tally?", { granteePrecision: false });
  assert.equal(off(duty), "grantee_guard");
  const on = createHybridAdmissionGuards("Must a member record the tally?", { granteePrecision: true });
  assert.equal(on(duty), null);
  const still = createHybridAdmissionGuards("May a member suspend the sitting?", { granteePrecision: true });
  assert.equal(still(power), "grantee_guard");
  const fallback = createHybridAdmissionGuards("When is the tally recorded?", { actor: "member", granteePrecision: true });
  assert.equal(fallback(duty), null);
  const fallbackPower = createHybridAdmissionGuards("When is the sitting suspended?", { actor: "member", granteePrecision: true });
  assert.equal(fallbackPower(power), "power_granted_to_different_body");
});

test("a corpus body missing from fixtures is evaluated, and a missing body is absent", () => {
  const body = "A member must record the tally when the roll is called. The Speaker may suspend the sitting.";
  const fixtures = new Map<string, string>();
  const corpus = [{
    citationLabel: "QX 1",
    sectionContent: "(1) A filler sentence stays here.\n(2) A member must record the tally when the roll is called. The Speaker may suspend the sitting.",
  }];
  const fromCorpus = evaluateCandidateBody({
    label: "QX 1(2)",
    question: "Must a member record the tally?",
    fixtures,
    corpus,
    precision: true,
  });
  assert.equal(fromCorpus.status, "corpus");
  assert.equal(fromCorpus.fires, false);
  assert.equal(fromCorpus.reason, "duty-not-power");
  const whole = evaluateCandidateBody({
    label: "QX 9",
    question: "Must a member record the tally?",
    fixtures,
    corpus: [{ citationLabel: "QX 9", sectionContent: body }],
    precision: false,
  });
  assert.equal(whole.status, "corpus");
  assert.equal(whole.fires, true);
  assert.equal(whole.reason, "unmatched-verb");
  const missing = evaluateCandidateBody({
    label: "QX 404",
    question: "Must a member record the tally?",
    fixtures,
    corpus,
    precision: true,
  });
  assert.equal(missing.status, "absent");
  assert.equal(missing.fires, null);
  assert.equal(missing.reason, "absent");
  assert.equal(JSON.stringify(missing).includes("not_recoverable"), false);
  assert.equal(JSON.stringify(fromCorpus).includes(body), false);
});
