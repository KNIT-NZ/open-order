// Authority recovery is default-off and active only when OPEN_ORDER_AUTHORITY_RECOVERY is exactly "1".
// Synthetic standing orders only. Mocks: no provider, database or network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { NextRequest } from "next/server";
import { classifyCiteTarget, parseActorPowerQuestion } from "../lib/ai/cite-target";
import {
  AUTHORITY_RECOVERY_ENV,
  authorityRecoveryEnabled,
  plannerActRecord,
  selectedUnitStays,
  unitGovernsAskedAct,
  type PlannerActRecord,
} from "../lib/ai/authority-recovery";
import { askedActId, resolveActId, storedProvisionCount, verbLemma, type OperativeProvision } from "../lib/ai/act-identity";
import { analyzeClause, setClauseReading, type ClauseAnalysis } from "../lib/ai/clause-analysis";
import { actAttributions, sameAct } from "../lib/ai/act-actor";
import { buildOfflineReadingBatch, loadFrozenBodyReading } from "../lib/ai/offline-body-reading";
import { assembleProvisionData, deriveRecord, deriveRow, loadCorpus } from "../lib/ai/provision-derivation";
import { readOperativeSources } from "../scripts/operative-sources";
import provisionData from "../lib/ai/operative-provision-data.json";
import { CLOSED_CLASS } from "../lib/closed-class.js";
import inventory from "../lib/ai/procedural-act-inventory.json";
import seed from "../lib/ai/procedural-act-seed.json";
import storedProvisions from "../lib/ai/operative-provision-data.json";
import authoredProvisions from "../lib/ai/operative-provision-record.json";
import retrievedLabels from "../lib/ai/retrieved-labels.json";
import { applyCodeAdmission, type V40Authority, type V40Review } from "../lib/ai/scenario-adjudication";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { quoteAttestsActAndObject } from "../lib/procedural-mechanisms";
import { withheldDiagnostics } from "../lib/open-order/withheld-payload";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { EF_OK, answerDraft } from "./answer-route-harness";

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

const ADJOURN = "The House may adjourn the sitting for a stated period.";
const PASSIVE = "The sitting may be adjourned.";
const PULL = "A member may pull a notice of motion.";
const PROHIBIT = "The House may not suspend the sitting.";
const CANNOT = "The House cannot suspend the sitting.";
const MAYNT = "The House mayn’t suspend the sitting.";
const NO_MEMBER = "No member may suspend the sitting.";
const PROROGUE = "The House may prorogue the sitting.";
const OPEN = "The Speaker may open the sitting.";
const DEBATE = "A member may debate the sitting.";
const AMEND = "A member may amend a notice of motion.";
const GIVE = "A member may give a notice of motion.";
const REPORT = "The record may note that a member suspends the sitting.";
const LATER = "If the House may sit, a member who suspends the sitting is named.";
const MENTION = "A member who suspends the sitting is named in the record of the debate.";
const POSTPONE = "The Clerk may postpone the division until notice has been given in writing.";
const SPEAK = "(1) A member may not speak twice to a synthetic question if the Chair has called the next item.";

const SUSPEND = { action: "suspend the sitting", verb: "suspend", object: "sitting" };
const WITHDRAW = { action: "withdraw the notice", verb: "withdraw", object: "notice" };
const SPEAK_ACT = { action: "speak twice to a synthetic question", verb: "speak", object: "question" };
const SUSPEND_QUESTION = "May the House suspend the sitting?";
const EXPLAIN_QUESTION = "Explain the rule on suspending the sitting.";
const WITHDRAW_QUESTION = "May a member withdraw a notice of motion?";
const SPEAK_QUESTION = "May a member speak twice to a synthetic question?";

const suspendId = askedActId(SUSPEND, SUSPEND_QUESTION);
const withdrawId = askedActId(WITHDRAW, WITHDRAW_QUESTION);
const speakId = askedActId(SPEAK_ACT, SPEAK_QUESTION);
if (!suspendId || !withdrawId || !speakId) throw new Error("inventory did not resolve the asked acts");
const SUSPEND_ACT: OperativeProvision = { act_id: suspendId, deontic: "may", decides: "suspend the sitting" };
const SUSPEND_BAR: OperativeProvision = { act_id: suspendId, deontic: "may_not", decides: "suspend the sitting" };
const WITHDRAW_ACT: OperativeProvision = { act_id: withdrawId, deontic: "may", decides: "withdraw a notice" };
const PROROGUE_ACT: OperativeProvision = { act_id: "pa-other", deontic: "may" };
const POSTPONE_ACT: OperativeProvision = { act_id: "pa-division", deontic: "may" };

function unit(label: string, id: string, body: string, provisions?: OperativeProvision[]): ProceduralSearchResult {
  return {
    sectionId: id, sectionKey: id, citationLabel: label, heading: "Constructed rule",
    path: ["Order in debate"], pathText: "Order in debate", documentSlug: "standing-orders",
    documentTitle: "Standing Orders", documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null,
    rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1,
    sectionContent: body,
    ...(provisions ? { operativeProvisions: provisions } : {}),
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}

function envWith(value?: string): NodeJS.ProcessEnv {
  return (value === undefined ? {} : { [AUTHORITY_RECOVERY_ENV]: value }) as NodeJS.ProcessEnv;
}

test("the selector is active only when the variable is exactly 1", () => {
  assert.equal(authorityRecoveryEnabled(envWith()), false);
  assert.equal(authorityRecoveryEnabled(envWith("1")), true);
  for (const value of ["", "0", "true", "yes", "11", " 1"]) {
    assert.equal(authorityRecoveryEnabled(envWith(value)), false, value);
  }
});

test("a stored act identity keeps the provision, including other words and a prohibition", () => {
  assert.equal(quoteAttestsActAndObject(ADJOURN, SUSPEND.action, SUSPEND.verb, SUSPEND.object), false);
  assert.ok(storedProvisionCount() > 0);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-50" }, SUSPEND, SUSPEND_QUESTION), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-50" }, SUSPEND, "May the Speaker suspend the sitting in an emergency?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-50" }, { action: "debate the sitting", verb: "debate", object: "sitting" }, "May a member debate the sitting?"), false);
  const MOVE = { action: "move a motion to suspend Standing Orders", verb: "move", object: "motion" };
  assert.equal(unitGovernsAskedAct({ sectionId: "so-4" }, MOVE, "May a member move a motion to suspend Standing Orders?"), true);
  const MEETING = "May the committee suspend the meeting?";
  const noQuorum = "When there is no quorum, may the committee adjourn the meeting?";
  assert.equal(unitGovernsAskedAct({ sectionId: "so-213" }, { action: "suspend the meeting", verb: "suspend", object: "meeting" }, MEETING), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-213" }, { action: "adjourn the meeting", verb: "adjourn", object: "meeting" }, MEETING), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-213" }, { action: "adjourn the meeting", verb: "adjourn", object: "meeting" }, noQuorum), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-41" }, { action: "adjourn the House", verb: "adjourn", object: "house" }, "Does the Speaker adjourn the House?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-41" }, { action: "adjourn the House", verb: "adjourn", object: "house" }, "Where no Minister appears, does the Speaker adjourn the House?"), true);
  const orderedOut = "The Speaker may order a member whose conduct is grossly disorderly to withdraw immediately from the Chamber.";
  const withdrawMember = { action: "withdraw member", verb: "withdraw", object: "member" };
  assert.equal(unitGovernsAskedAct({ sectionContent: orderedOut }, withdrawMember, "Can the Speaker order them out?"), false);
  assert.equal(selectedUnitStays({ sectionContent: orderedOut }, withdrawMember, "Can the Speaker order them out?"), false);
  const same = { operativeProvisions: [SUSPEND_ACT] };
  for (const text of [ADJOURN, PASSIVE, "The House may interrupt the sitting.", "The sitting is adjourned by leave of the House."]) {
    assert.equal(unitGovernsAskedAct({ ...same, sectionContent: text } as { operativeProvisions: OperativeProvision[] }, SUSPEND, SUSPEND_QUESTION), true, text);
  }
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [SUSPEND_BAR] }, SUSPEND, SUSPEND_QUESTION), true);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [WITHDRAW_ACT] }, WITHDRAW, WITHDRAW_QUESTION), true);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: speakId, deontic: "may_not", decides: "speak twice to a question" }] }, SPEAK_ACT, SPEAK_QUESTION), true);
  for (const provisions of [[PROROGUE_ACT], [POSTPONE_ACT], []]) {
    assert.equal(unitGovernsAskedAct({ operativeProvisions: provisions }, SUSPEND, SUSPEND_QUESTION), false);
  }
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: "pa-amend", deontic: "may" }] }, WITHDRAW, WITHDRAW_QUESTION), false);
  const HOUSE = { action: "adjourn the House", verb: "adjourn", object: "the House" };
  assert.equal(askedActId(HOUSE, "Does the House adjourn?"), askedActId(HOUSE, "adjourn the house"));
  assert.notEqual(askedActId(HOUSE, "Does the House adjourn?"), suspendId);
  const noPlanner = { action: null, verb: null, object: null };
  assert.equal(askedActId(noPlanner, "May the House be adjourned?"), askedActId(HOUSE, "adjourn the house"));
  assert.equal(askedActId(noPlanner, "When may the House suspend the sitting?"), suspendId);
  assert.equal(askedActId(noPlanner, "What happens if the House sits on a Sunday?"), askedActId(noPlanner, "sit on a Sunday"));
  assert.equal(askedActId(noPlanner, "Is a closure motion accepted in committee?"), askedActId(noPlanner, "accept a closure motion"));
  assert.equal(askedActId(noPlanner, "Must members attend the House?"), askedActId(noPlanner, "attend the House"));
  assert.equal(askedActId(noPlanner, "Who allocates seats in the Chamber?"), askedActId(noPlanner, "allocate seats in the Chamber"));
  assert.equal(askedActId(noPlanner, "Can the presiding officer comment on tactics?"), askedActId(noPlanner, "comment on tactics in the House"));
  assert.equal(askedActId(noPlanner, "Who decides when a closure is accepted?"), askedActId(noPlanner, "accept a closure motion"));
  assert.equal(askedActId(noPlanner, "Is Hansard edited?"), askedActId(noPlanner, "edit the Hansard report"));
  assert.equal(askedActId({ action: "cast a vote", verb: "cast", object: "vote" }, "May the House sit on a Sunday?"), askedActId(noPlanner, "sit on a Sunday"));
  const speakForAnother = askedActId(noPlanner, "speak on behalf of a member");
  const debatePrinciples = askedActId(noPlanner, "debate the principles of a bill");
  const referBeforeCourt = askedActId(noPlanner, "refer to a matter before a court");
  const swornStatement = askedActId(noPlanner, "make a statement while being sworn in");
  const noticeOfMotion = askedActId(noPlanner, "give a notice of motion");
  const castVote = askedActId(noPlanner, "cast a vote");
  assert.ok(speakForAnother && debatePrinciples && referBeforeCourt && swornStatement && noticeOfMotion && castVote);
  assert.equal(askedActId(noPlanner, "May a member speak?"), null);
  assert.equal(askedActId(noPlanner, "How long may a member speak?"), null);
  assert.equal(askedActId(noPlanner, "Can the House debate a bill?"), null);
  assert.equal(askedActId(noPlanner, "May the Speaker refer a matter?"), null);
  assert.equal(askedActId(noPlanner, "Can members make statements?"), null);
  assert.equal(askedActId(noPlanner, "Does a member need to give notice?"), null);
  assert.notEqual(speakForAnother, null);
  assert.equal(askedActId(noPlanner, "Can a member vote?"), castVote);
  assert.equal(askedActId(noPlanner, "Can a member cast a vote?"), castVote);
  assert.equal(askedActId(noPlanner, "Can a member vote by proxy?"), askedActId(noPlanner, "cast a proxy vote"));
  assert.notEqual(askedActId(noPlanner, "Can a member vote by proxy?"), castVote);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-23" }, HOUSE, "Does the House adjourn?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-23" }, HOUSE, "After electing a Speaker, does the House adjourn?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-49" }, HOUSE, "Does the House adjourn?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-51" }, HOUSE, "Does the House adjourn?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-52" }, HOUSE, "Does the House adjourn?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-213" }, HOUSE, "Does the House adjourn?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-52" }, SUSPEND, SUSPEND_QUESTION), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, { action: "suspend the proceedings", verb: "suspend", object: "proceedings" }, "May the chairperson suspend the proceedings?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "missing", citationLabel: "SO 23" }, HOUSE, "Does the House adjourn?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, { action: "suspend the proceedings", verb: "suspend", object: "proceedings" }, "May the chairperson suspend the proceedings when the House is in committee?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, { action: "suspend the proceedings of the committee", verb: "suspend", object: "proceedings" }, "May the chairperson suspend the proceedings of the committee?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, { action: "suspend the proceedings of the committee", verb: "suspend", object: "proceedings" }, "May the chairperson suspend the proceedings of the committee when the House is in committee?"), true);
  assert.equal(askedActId({ action: "suspend a standing order", verb: "suspend", object: "standing order" }, "May the House suspend a standing order?"), askedActId({ action: "suspend an order of the House", verb: "suspend", object: "order" }, "May an order be suspended?"));
  assert.ok(storedProvisions["Appendix A table 3 row 1"]?.length > 0);
  assert.equal(inventory.some((entry) => entry.act_id.includes("act:")), false);
  assert.equal(inventory.length, seed.length);
  assert.ok(seed.every((entry) => inventory.some((item) => item.act_id === entry.act_id)));
  for (const entry of inventory) {
    for (const term of entry.terms) assert.equal(resolveActId(term), entry.act_id, term);
  }
  const appoint = askedActId({ action: "appoint a Deputy Speaker" }, "May the House appoint a Deputy Speaker?");
  const elect = askedActId({ action: "elect the Speaker" }, "May the House elect the Speaker?");
  const amendBill = askedActId({ action: "amend a bill" }, "May a member amend a bill?");
  const referBill = askedActId({ action: "refer a bill to a committee" }, "May the House refer a bill to a committee?");
  const closure = askedActId({ action: "move a closure motion" }, "May a member move a closure motion?");
  assert.ok(appoint && elect && amendBill && referBill && closure);
  assert.equal(new Set([appoint, elect, amendBill, referBill, closure, suspendId]).size, 6);
  assert.notEqual(closure, askedActId({ action: "move a motion" }, "May a member move a motion?"));
  const termOf = (id: string) => inventory.find((entry) => entry.act_id === id)?.terms[0] ?? "";
  const point = askedActId({ action: "raise a point of order" }, "May a member raise a point of order?");
  const named = askedActId({ action: "name a member", verb: "name", object: "member" }, "May the Speaker name a member?");
  assert.equal(named, askedActId(noPlanner, "May the Speaker name a member whose conduct is grossly disorderly?"));
  const convene = askedActId({ action: "convene the Business Committee" }, "May the Speaker convene the Business Committee?");
  const propose = askedActId({ action: "propose the question" }, "Does the Speaker propose the question?");
  const withdrawAmendment = askedActId({ action: "withdraw an amendment" }, "May a member withdraw an amendment?");
  const giveNotice = askedActId({ action: "give a notice of motion" }, "May a member give a notice of motion?");
  assert.ok(point && named && convene && propose && withdrawAmendment && giveNotice);
  assert.equal(storedProvisions["so-89"].some((row) => row.act_id === point), true);
  assert.equal(storedProvisions["so-91"].some((row) => row.act_id === named), true);
  assert.equal(storedProvisions["so-77"].some((row) => row.act_id === convene), true);
  assert.equal(storedProvisions["so-126"].some((row) => row.act_id === propose), true);
  assert.equal(storedProvisions["so-126"].some((row) => row.act_id === withdrawAmendment && row.deontic === "may_not"), true);
  assert.equal(storedProvisions["so-4"].some((row) => termOf(row.act_id) === "move an amendment to a suspension motion" && row.deontic === "may_not"), true);
  assert.equal(storedProvisions["so-4"].some((row) => termOf(row.act_id) === "move an amendment" && row.deontic === "may_not"), false);
  assert.equal(askedActId(noPlanner, "If it is time to interrupt business but a member is in the middle of a speech or a vote is under way, does the interruption happen straight away?"), askedActId(noPlanner, "interrupt the business"));
  assert.notEqual(askedActId(noPlanner, "If it is time to interrupt business but a member is in the middle of a speech or a vote is under way, does the interruption happen straight away?"), askedActId(noPlanner, "interrupt a member speaking"));
  assert.equal(askedActId(noPlanner, "Does the interruption of business happen straight away to avoid interrupting a member's speech?"), askedActId(noPlanner, "interrupt the business"));
  assert.notEqual(askedActId(noPlanner, "Does the interruption of business happen straight away to avoid interrupting a member's speech?"), askedActId(noPlanner, "interrupt a member speaking"));
  assert.equal(askedActId(noPlanner, "If a member's speech is interrupted, does the interruption of business happen straight away?"), askedActId(noPlanner, "interrupt the business"));
  assert.notEqual(askedActId(noPlanner, "If a member's speech is interrupted, does the interruption of business happen straight away?"), askedActId(noPlanner, "interrupt a member speaking"));
  for (const interruption of [
    "Does the interruption of business happen straight away although a member is in the middle of a speech?",
    "Does the interruption happen straight away even though interrupting a member's speech would follow?",
    "Does the interruption of business happen straight away despite interrupting a member speaking?",
    "Does the interruption happen straight away unless interrupting a member speaking is needed?",
    "Does the interruption of business happen straight away whenever interrupting a member speaking would occur?",
    "Does the interruption happen straight away so long as interrupting a member speaking is avoided?",
  ]) {
    assert.equal(askedActId(noPlanner, interruption), askedActId(noPlanner, "interrupt the business"));
    assert.notEqual(askedActId(noPlanner, interruption), askedActId(noPlanner, "interrupt a member speaking"));
  }
  assert.equal(askedActId(noPlanner, "Does that happen although a member's speech is interrupted?"), null);
  assert.equal(askedActId(noPlanner, "If a member is in the middle of a speech does the interruption of business happen straight away?"), askedActId(noPlanner, "interrupt the business"));
  assert.notEqual(askedActId(noPlanner, "If a member is in the middle of a speech does the interruption of business happen straight away?"), askedActId(noPlanner, "interrupt a member speaking"));
  for (const [question, term] of [
    ["Can a member raise a secret breach of privilege when it becomes known?", "raise a secret breach of privilege when it becomes known"],
    ["May a member make a statement while being sworn in?", "make a statement while being sworn in"],
    ["May a member intervene where a motion is an abuse?", "intervene where a motion is an abuse"],
    ["May a member raise whether a bill is a local bill?", "raise whether a bill is a local bill"],
    ["May a member rise when the Speaker leaves?", "rise when the Speaker leaves"],
    ["May a member intervene when offensive words are used?", "intervene when offensive words are used"],
    ["May a member consider whether a response should be incorporated?", "consider whether a response should be incorporated"],
    ["May a member decide whether a member holds a financial interest?", "decide whether a member holds a financial interest"],
    ["May a member state when a bill comes into force?", "state when a bill comes into force"],
    ["May a member determine if a question of privilege is involved?", "determine if a question of privilege is involved"],
    ["May a member disclose whether a return has been provided?", "disclose whether a return has been provided"],
    ["May a member ask a committee chairperson whether submissions have been called for?", "ask a committee chairperson whether submissions have been called for"],
    ["May a member speak once to a question?", "speak once to a question"],
  ] as const) {
    assert.equal(askedActId(noPlanner, question), askedActId(noPlanner, term));
  }
  assert.equal(askedActId(noPlanner, "May a member elect an acting chairperson while the chairperson is present?"), askedActId(noPlanner, "elect an acting chairperson while the chairperson is present"));
  assert.notEqual(askedActId(noPlanner, "May a member elect an acting chairperson while the chairperson is present?"), askedActId(noPlanner, "elect a chairperson"));
  assert.equal(askedActId(noPlanner, "May a member put a question while the chairperson is present?"), askedActId(noPlanner, "put a question while the chairperson is present"));
  assert.notEqual(askedActId(noPlanner, "May a member put a question while the chairperson is present?"), askedActId(noPlanner, "put the question"));
  assert.equal(askedActId(noPlanner, "Must a Minister give an actual answer when asked an oral question?"), askedActId(noPlanner, "give an answer"));
  assert.notEqual(askedActId(noPlanner, "Must a Minister give an actual answer when asked an oral question?"), askedActId(noPlanner, "ask an oral question"));
  assert.equal(askedActId(noPlanner, "Can a second amendment be moved?"), askedActId(noPlanner, "move a further amendment"));
  assert.notEqual(askedActId(noPlanner, "Can a second amendment be moved?"), askedActId(noPlanner, "move an amendment"));
  assert.equal(askedActId(noPlanner, "May a member ask a Minister for a legal opinion?"), askedActId(noPlanner, "ask for a legal interpretation"));
  assert.notEqual(askedActId(noPlanner, "May a member ask a Minister for a legal opinion?"), askedActId(noPlanner, "ask a question of a Minister"));
  assert.equal(askedActId(noPlanner, "May a member introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.notEqual(askedActId(noPlanner, "May a member introduce a bill?"), askedActId(noPlanner, "introduce a member's bill"));
  assert.equal(askedActId(noPlanner, "What does a member do to introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "How does a member introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "When may a member introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "What is the procedure for a member to introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "What is the process for a member to introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "Is it in order for a member to introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "How is a member able to introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "Is a member able to introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "What happens when a member introduces a bill?"), askedActId(noPlanner, "introduce a bill"));
  for (const question of [
    "When interrupting a member speaking does the interruption of business happen straight away?",
    "When a member is speaking is business interrupted?",
    "Where a member is speaking is business interrupted?",
    "Provided interrupting a member speaking does the interruption of business happen straight away?",
    "Despite a member speaking is business interrupted?",
    "During a member's speech is the interruption of business straight away?",
  ]) {
    assert.equal(askedActId(noPlanner, question), askedActId(noPlanner, "interrupt the business"), question);
  }
  assert.equal(askedActId(noPlanner, "Despite the interruption of business is a member able to introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "During the interruption of business is it in order for a member to introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "Despite a member speaking is a member able to introduce a bill?"), askedActId(noPlanner, "introduce a bill"));
  assert.notEqual(askedActId(noPlanner, "Despite a member speaking is a member able to introduce a bill?"), askedActId(noPlanner, "introduce a member's bill"));
  for (const question of [
    "When a member is in the middle of a speech, what happens to the interruption of business?",
    "After a member has spoken is business interrupted?",
    "Despite a member speaking what interrupts the business?",
    "Despite a member speaking who interrupts the business?",
  ]) {
    assert.equal(askedActId(noPlanner, question), askedActId(noPlanner, "interrupt the business"), question);
    assert.notEqual(askedActId(noPlanner, question), askedActId(noPlanner, "interrupt a member speaking"), question);
  }
  assert.equal(askedActId(noPlanner, "Must the names of members who voted be recorded?"), askedActId(noPlanner, "record the names of members who voted"));
  assert.notEqual(askedActId(noPlanner, "Must the names of members who voted be recorded?"), askedActId(noPlanner, "name a member"));
  assert.equal(askedActId(noPlanner, "Where are the names of members who voted or abstained recorded?"), askedActId(noPlanner, "record the names of members who voted"));
  assert.notEqual(askedActId(noPlanner, "Where are the names of members who voted or abstained recorded?"), askedActId(noPlanner, "name a member"));
  assert.equal(askedActId(noPlanner, "When can a member present a certificate on a bill, and what does that mean for the third reading?"), askedActId(noPlanner, "present a certificate"));
  assert.notEqual(askedActId(noPlanner, "When can a member present a certificate on a bill, and what does that mean for the third reading?"), askedActId(noPlanner, "proceed to the third reading"));
  assert.equal(askedActId(noPlanner, "May a member present a certificate for the third reading?"), askedActId(noPlanner, "present a certificate"));
  assert.notEqual(askedActId(noPlanner, "May a member present a certificate for the third reading?"), askedActId(noPlanner, "proceed to the third reading"));
  assert.equal(askedActId(noPlanner, "When more than one member rises to speak, how does the Speaker decide who gets the call?"), askedActId(noPlanner, "decide whom to call"));
  assert.notEqual(askedActId(noPlanner, "When more than one member rises to speak, how does the Speaker decide who gets the call?"), askedActId(noPlanner, "call a member to speak"));
  assert.equal(askedActId(noPlanner, "May a member record the names of members who voted?"), askedActId(noPlanner, "record the names of members who voted"));
  assert.notEqual(askedActId(noPlanner, "May a member record the names of members who voted?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "After a party vote has been taken, may a member ask for a personal vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.notEqual(askedActId(noPlanner, "After a party vote has been taken, may a member ask for a personal vote?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a Standing Order be changed without a notice of motion being given?"), askedActId(noPlanner, "amend a standing order"));
  assert.notEqual(askedActId(noPlanner, "May a Standing Order be changed without a notice of motion being given?"), askedActId(noPlanner, "give a notice of motion"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-6" }, noPlanner, "May a Standing Order be changed without a notice of motion being given?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-99" }, noPlanner, "May a Standing Order be changed without a notice of motion being given?"), false);
  assert.equal(askedActId(noPlanner, "By when must the debate on the third reading of the main Appropriation Bill be completed, and may that debate be taken together with another bill?"), askedActId(noPlanner, "complete a debate"));
  assert.notEqual(askedActId(noPlanner, "By when must the debate on the third reading of the main Appropriation Bill be completed, and may that debate be taken together with another bill?"), askedActId(noPlanner, "read a bill"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-320" }, noPlanner, "By when must the debate on the third reading of the main Appropriation Bill be completed, and may that debate be taken together with another bill?"), false);
  assert.equal(askedActId(noPlanner, "When a personal vote is being held, may a member vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.notEqual(askedActId(noPlanner, "When a personal vote is being held, may a member vote?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(unitGovernsAskedAct({ citationLabel: "74/2" }, noPlanner, "When a personal vote is being held, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "When a personal vote is being held, may a member vote?"), false);
  assert.equal(askedActId(noPlanner, "May a member vote in an election outside the House?"), null);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-96" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-96" }, noPlanner, "May a member vote while the member is suspended?"), true);
  assert.equal(askedActId(noPlanner, "May a member call for a personal vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.notEqual(askedActId(noPlanner, "May a member call for a personal vote?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member lodge a question for a legal opinion?"), askedActId(noPlanner, "ask for a legal opinion"));
  assert.notEqual(askedActId(noPlanner, "May a member lodge a question for a legal opinion?"), askedActId(noPlanner, "lodge a question"));
  assert.notEqual(askedActId(noPlanner, "What is the procedure for a member to introduce a bill?"), askedActId(noPlanner, "introduce a member's bill"));
  assert.equal(askedActId(noPlanner, "May a member introduce a bill during the interruption of business?"), askedActId(noPlanner, "introduce a bill"));
  assert.notEqual(askedActId(noPlanner, "May a member introduce a bill during the interruption of business?"), askedActId(noPlanner, "interrupt the business"));
  assert.equal(askedActId(noPlanner, "May a member introduce a bill after the interruption of business?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "May a member introduce a bill despite the interruption of business?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(askedActId(noPlanner, "May a member introduce a member's bill?"), askedActId(noPlanner, "introduce a member's bill"));
  assert.notEqual(askedActId(noPlanner, "May a member move a further amendment?"), askedActId(noPlanner, "move an amendment"));
  assert.equal(askedActId(noPlanner, "Despite a member being in the middle of a speech does the interruption of business happen straight away?"), askedActId(noPlanner, "interrupt the business"));
  assert.notEqual(askedActId(noPlanner, "Despite a member being in the middle of a speech does the interruption of business happen straight away?"), askedActId(noPlanner, "interrupt a member speaking"));
  assert.equal(askedActId(noPlanner, "Despite a member being in the middle of a speech, what does the interruption of business do?"), askedActId(noPlanner, "interrupt the business"));
  assert.equal(askedActId(noPlanner, "Can a member be recorded as having voted before taking the Oath?"), askedActId(noPlanner, "be recorded as having voted before taking the oath"));
  assert.notEqual(askedActId(noPlanner, "Can a member be recorded as having voted before taking the Oath?"), castVote);
  assert.equal(askedActId(noPlanner, "Is a suspension motion in order?"), askedActId(noPlanner, "move a suspension motion"));
  const furtherAmendment = askedActId(noPlanner, "move a further amendment")!;
  const generalAmendment = askedActId(noPlanner, "move an amendment")!;
  const secondReadingAmendment = askedActId(noPlanner, "move an amendment to the motion for the second reading")!;
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: furtherAmendment, deontic: "may" }] }, noPlanner, "May a member move an amendment?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: generalAmendment, deontic: "may" }] }, noPlanner, "Can a second amendment be moved?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: secondReadingAmendment, deontic: "may" }] }, noPlanner, "Can a second amendment be moved?"), false);
  const partyVote = askedActId(noPlanner, "cast a party vote")!;
  const proxyVote = askedActId(noPlanner, "cast a proxy vote")!;
  const legalOpinion = askedActId(noPlanner, "ask for a legal interpretation")!;
  const ministerQuestion = askedActId(noPlanner, "ask a question of a Minister")!;
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: partyVote, deontic: "may" }] }, noPlanner, "Can a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: proxyVote, deontic: "may" }] }, noPlanner, "Can a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: partyVote, deontic: "may" }] }, noPlanner, "Can a member vote by proxy?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: castVote!, deontic: "may" }] }, noPlanner, "Can a member vote by proxy?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: legalOpinion, deontic: "may_not" }] }, noPlanner, "May a member ask a question?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: ministerQuestion, deontic: "may" }] }, noPlanner, "May a member ask a Minister for a legal opinion?"), false);
  const recordedVote = askedActId(noPlanner, "be recorded as having voted before taking the oath")!;
  const committeeNaming = askedActId(noPlanner, "name a member in committee of the whole House")!;
  const explainInterruption = askedActId(noPlanner, "interrupt a member to explain a misrepresentation")!;
  const interruptSpeech = askedActId(noPlanner, "interrupt a member speaking")!;
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: recordedVote, deontic: "may_not" }] }, noPlanner, "Can a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: castVote!, deontic: "may" }] }, noPlanner, "Can a member be recorded as having voted before taking the Oath?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: committeeNaming, deontic: "is" }] }, noPlanner, "May the Speaker name a member?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: askedActId(noPlanner, "name a member")!, deontic: "may" }] }, noPlanner, "May a member name a member in committee of the whole House?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: explainInterruption, deontic: "may_not" }] }, noPlanner, "May a member interrupt a member speaking?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: interruptSpeech, deontic: "may" }] }, noPlanner, "May a member interrupt a member to explain a misrepresentation?"), false);
  const proceedings = askedActId(noPlanner, "interrupt the proceedings")!;
  const business = askedActId(noPlanner, "interrupt the business")!;
  const breach = askedActId(noPlanner, "raise a breach of privilege as soon as it occurs")!;
  const secretBreach = askedActId(noPlanner, "raise a secret breach of privilege when it becomes known")!;
  const privilege = askedActId(noPlanner, "raise a matter of privilege")!;
  const remainder = askedActId(noPlanner, "suspend a member for the remainder of the Parliament")!;
  const suspension = askedActId(noPlanner, "suspend a member from the service of the House")!;
  const transcript = askedActId(noPlanner, "table a transcript of evidence")!;
  const document = askedActId(noPlanner, "table a document")!;
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: proceedings, deontic: "may" }] }, noPlanner, "May a member interrupt the business?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: business, deontic: "may" }] }, noPlanner, "May a member interrupt the proceedings?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: breach, deontic: "must" }] }, noPlanner, "May a member raise a matter of privilege?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: secretBreach, deontic: "must" }] }, noPlanner, "May a member raise a matter of privilege?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: privilege, deontic: "may" }] }, noPlanner, "May a member raise a breach of privilege as soon as it occurs?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: remainder, deontic: "may" }] }, noPlanner, "May the Speaker suspend a member from the service of the House?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: suspension, deontic: "may" }] }, noPlanner, "May the Speaker suspend a member for the remainder of the Parliament?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: transcript, deontic: "may" }] }, noPlanner, "May a member table a document?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: document, deontic: "may" }] }, noPlanner, "May a member table a transcript of evidence?"), false);
  assert.equal(storedProvisions["so-93"].some((row) => termOf(row.act_id) === "name a member in committee of the whole House"), true);
  assert.equal(storedProvisions["so-93"].some((row) => termOf(row.act_id) === "suspend the committee"), false);
  assert.equal(storedProvisions["so-53"].some((row) => termOf(row.act_id) === "interrupt the business"), true);
  assert.equal(storedProvisions["so-14"].some((row) => row.act_id === askedActId(noPlanner, "interrupt the business")), false);
  assert.equal(storedProvisions["so-52"].some((row) => row.act_id === askedActId(noPlanner, "interrupt the business")), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-52" }, noPlanner, "May the Speaker interrupt the business?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-53" }, noPlanner, "May the Speaker interrupt the business?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-52" }, noPlanner, "May the chairperson interrupt the business when the House is in committee?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-129" }, noPlanner, "May a member move a further amendment?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-129" }, noPlanner, "May a member who has spoken prior to the member who moved the amendment move a further amendment?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-129" }, noPlanner, "May a member who spoke before the mover of the amendment move a further amendment?"), true);
  assert.equal(storedProvisions["so-390"].some((row) => row.act_id === askedActId(noPlanner, "ask for a legal opinion") && row.deontic === "must_not"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-395" }, noPlanner, "Must a Minister give an answer?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-395" }, noPlanner, "Must a Minister give an answer that addresses the question asked?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "May the Speaker name a member?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "May a member be named in committee of the whole House?"), true);
  assert.equal(askedActId(noPlanner, "During a personal vote, may a member vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "In a personal vote, may a member vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.notEqual(askedActId(noPlanner, "During a personal vote, may a member vote?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "During a party vote, may a member vote?"), askedActId(noPlanner, "hold a party vote"));
  assert.notEqual(askedActId(noPlanner, "During a party vote, may a member vote?"), askedActId(noPlanner, "cast a vote"));
  assert.notEqual(askedActId(noPlanner, "During a party vote, may a member vote?"), askedActId(noPlanner, "cast a party vote"));
  assert.equal(storedProvisions["so-148"].some((row) => row.act_id === askedActId(noPlanner, "hold a personal vote")), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "74/1" }, noPlanner, "After a party vote has been taken, may a member ask for a personal vote?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-147" }, noPlanner, "After a party vote has been taken, may a member ask for a personal vote?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-147" }, noPlanner, "May a member hold a personal vote?"), false);
  const splitParty = "During a party vote, may a party's votes be cast as a split-party vote?";
  assert.equal(unitGovernsAskedAct({ sectionId: "so-145" }, noPlanner, splitParty), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-145" }, noPlanner, "During a party vote, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-145" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-146" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-152" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "69/1" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-146" }, noPlanner, "May a member cast a proxy vote during a party vote?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-152" }, noPlanner, "May a member cast a proxy vote during a personal vote?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "69/1" }, noPlanner, "May a member be recorded as having voted before taking the oath?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "72/1" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "72/1" }, noPlanner, "In a party vote, may a member cast a party vote on behalf of another party?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "68/6" }, noPlanner, "Is the main question put, and are amendments put, when a closure motion is carried?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "68/6" }, noPlanner, "May the Speaker put the question?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "230/1" }, noPlanner, "Does a member have to raise a matter of privilege with the Speaker?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "230/1" }, noPlanner, "May a member raise a matter of privilege?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "230/4" }, noPlanner, "May a member raise a matter of privilege with the Speaker?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "230/4" }, noPlanner, "Once that matter of privilege is before the Speaker, may a member raise a matter of privilege?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/2" }, noPlanner, "What is the presenting member's responsibility for a petition?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/2" }, noPlanner, "May a member present a petition?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-91" }, noPlanner, "May the Speaker name a member whose conduct is grossly disorderly?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-91" }, noPlanner, "May the Speaker name a member?"), false);
  assert.equal(askedActId(noPlanner, "May a member vote in a general election?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in a local election?"), null);
  assert.notEqual(askedActId(noPlanner, "May a member vote on the election of a Speaker?"), null);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-49" }, noPlanner, "May a member vote in a general election?"), false);
  assert.equal(askedActId(noPlanner, "May business be interrupted after a member has spoken?"), askedActId(noPlanner, "interrupt the business"));
  assert.notEqual(askedActId(noPlanner, "May business be interrupted after a member has spoken?"), askedActId(noPlanner, "interrupt a member speaking"));
  assert.equal(askedActId(noPlanner, "Is a member able to record the names of members who voted?"), askedActId(noPlanner, "record the names of members who voted"));
  assert.notEqual(askedActId(noPlanner, "Is a member able to record the names of members who voted?"), askedActId(noPlanner, "cast a vote"));
  const clerk = "During the clerk, may the presiding officer suspend the proceedings?";
  assert.equal(unitGovernsAskedAct({ sectionId: "so-49" }, noPlanner, clerk), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-50" }, noPlanner, clerk), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-51" }, noPlanner, clerk), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-52" }, noPlanner, clerk), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-213" }, noPlanner, clerk), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-49" }, noPlanner, "Does the House adjourn?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "82/5" }, noPlanner, "Must a Minister give an answer?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "143/5" }, noPlanner, "Must a Minister give an answer?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "82/5" }, noPlanner, "When the Minister is in the chair, must a Minister give an answer?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "143/5" }, noPlanner, "In the Estimates debate, must a Minister give an answer?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-51" }, noPlanner, "When the next business would require the House to go into committee within five minutes of the time for the conclusion of a sitting, does the House adjourn?"), true);
  const differently = "During a party vote, can an individual member vote differently from the rest of their party?";
  assert.equal(askedActId(noPlanner, differently), askedActId(noPlanner, "hold a party vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-145" }, noPlanner, differently), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "72/8" }, noPlanner, differently), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "70/5" }, noPlanner, differently), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-145" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "72/8" }, noPlanner, "May a member vote?"), false);
  assert.equal(askedActId(noPlanner, splitParty), askedActId(noPlanner, "cast a split-party vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "During a personal vote, may a member vote?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "74/1" }, noPlanner, "During a personal vote, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-142" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "69/3" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "70/5" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "71/1" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "72/5" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "74/1" }, noPlanner, "May a member vote?"), false);
  const oath = "May a member be recorded as having voted before taking the oath?";
  const oathAndSecret = "May a member be recorded as having voted before taking the oath, and is there any provision for a secret vote?";
  assert.equal(unitGovernsAskedAct({ citationLabel: "69/3" }, noPlanner, oath), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "69/3" }, noPlanner, oathAndSecret), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "69/1" }, noPlanner, oath), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/3" }, noPlanner, "May a member raise a matter of privilege with the Speaker?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/3" }, noPlanner, "When must a member raise a matter of privilege?"), true);
  assert.equal(askedActId(noPlanner, "Does the interruption of business happen straight away provided a member is in the middle of a speech?"), askedActId(noPlanner, "interrupt the business"));
  assert.equal(askedActId(noPlanner, "Does the interruption of business happen straight away in case a member is in the middle of a speech?"), askedActId(noPlanner, "interrupt the business"));
  assert.equal(askedActId(noPlanner, "While a personal vote is under way, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in a parliamentary election?"), null);
  assert.equal(askedActId(noPlanner, "Can electors vote at a local body election?"), null);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-49" }, noPlanner, SUSPEND_QUESTION), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-50" }, noPlanner, "May the Speaker suspend the sitting?"), true);
  const duringParty = "During a party vote, may a member vote?";
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, duringParty), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, duringParty), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "May a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, differently), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, differently), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-146" }, noPlanner, "After a party vote, may a member vote by proxy?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-146" }, noPlanner, "May a member vote by proxy at a party vote?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/2" }, noPlanner, "May a member raise a matter of privilege in the House?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/3" }, noPlanner, "May a member raise a matter of privilege in the House?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/2" }, noPlanner, "Where may a member raise a matter of privilege?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/3" }, noPlanner, "Where may a member raise a matter of privilege?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "What happens if a member is named in committee?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "May a member be named in committee?"), true);
  assert.notEqual(askedActId(noPlanner, "While a party vote is lost, may a member vote?"), askedActId(noPlanner, "hold a party vote"));
  assert.notEqual(askedActId(noPlanner, "When a party vote is finished, may a member vote?"), askedActId(noPlanner, "hold a party vote"));
  assert.notEqual(askedActId(noPlanner, "While a personal vote is pending tomorrow, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.notEqual(askedActId(noPlanner, "While a personal vote is called, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "May a member vote at an election before the Speaker is elected?"), null);
  assert.equal(askedActId(noPlanner, "After an election, may the Speaker vote?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in a general election for the Speaker?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in Speakers' elections?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "After the House has been in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "May the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "May the House suspend the proceedings?"), null);
  assert.notEqual(askedActId(noPlanner, "May the presiding officer suspend the proceedings?"), askedActId(noPlanner, "adjourn the house"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, noPlanner, "After the House has been in committee, may the presiding officer suspend the proceedings?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-112" }, noPlanner, "May a member debate the question on a motion?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-319" }, noPlanner, "May a member debate the question on a motion?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-339" }, noPlanner, "May a member debate the question on a motion?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "157/2" }, noPlanner, "May a member present a petition?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "234/1" }, noPlanner, "How soon does a member have to raise a matter of privilege?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "While a party vote is lost, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "While a party vote is lost, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "When a party vote is finished, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "When a party vote is finished, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is pending tomorrow, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is called, where may members vote?"), false);
  assert.notEqual(askedActId(noPlanner, "While a personal vote is pending, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.notEqual(askedActId(noPlanner, "While a personal vote is ending, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.notEqual(askedActId(noPlanner, "While a personal vote begins, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.notEqual(askedActId(noPlanner, "While a party vote fails, may a member vote?"), askedActId(noPlanner, "hold a party vote"));
  assert.equal(askedActId(noPlanner, "While a personal vote is going on, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "While a personal vote is in session, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "What happens if a member is named in the committee?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "What happens if a member is named in a committee of the House?"), true);
  assert.equal(askedActId(noPlanner, "While the House is sitting in committee, may the presiding officer suspend the proceedings?"), askedActId(noPlanner, "suspend the proceedings of the committee"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, noPlanner, "While the House is sitting in committee, may the presiding officer suspend the proceedings?"), true);
  assert.equal(askedActId(noPlanner, "While the House is meeting in committee, may the chairperson suspend the proceedings?"), askedActId(noPlanner, "suspend the proceedings of the committee"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, noPlanner, "While the House is meeting in committee, may the chairperson suspend the proceedings?"), true);
  assert.equal(askedActId(noPlanner, "During committee of the whole House, may the presiding officer suspend the proceedings?"), askedActId(noPlanner, "suspend the proceedings of the committee"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, noPlanner, "During committee of the whole House, may the presiding officer suspend the proceedings?"), true);
  assert.equal(askedActId(noPlanner, "When the House goes into committee, may the presiding officer suspend the proceedings?"), askedActId(noPlanner, "suspend the proceedings of the committee"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, noPlanner, "When the House goes into committee, may the presiding officer suspend the proceedings?"), true);
  assert.equal(askedActId(noPlanner, "While a select committee is in committee, may the chairperson suspend the proceedings?"), null);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, noPlanner, "While a select committee is in committee, may the chairperson suspend the proceedings?"), false);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of a foreign parliament?"), null);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-127" }, noPlanner, "May a member debate the question on a motion?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-377" }, noPlanner, "May a member present a petition?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-410" }, noPlanner, "May a member raise a matter of privilege with the Speaker?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-130" }, noPlanner, "Can a second amendment be moved?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-130" }, noPlanner, "How can a second amendment be moved?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-53" }, noPlanner, "Does the interruption happen straight away even though interrupting a member's speech would follow?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-53" }, noPlanner, "May business be interrupted?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "During a party vote, may a member who is called vote?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "During a party vote, may a member who is called vote?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "During a party vote, may a member vote if the earlier amendment was lost?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "During a party vote, may a member vote if the earlier amendment was lost?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "During a personal vote, may a member who is called vote?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-146" }, noPlanner, "During a party vote, may a member who is called vote by proxy?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "Can a member have called for a personal vote?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "While a party vote is over, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "While a party vote has concluded, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "While a party vote is deferred, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is deferred, where may members vote?"), false);
  assert.equal(askedActId(noPlanner, "While a personal vote is running, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is running, where may members vote?"), true);
  assert.equal(askedActId(noPlanner, "While a personal vote runs its course, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote runs its course, where may members vote?"), true);
  assert.notEqual(askedActId(noPlanner, "While a personal vote is starting, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is starting, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is ending, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "While a party vote fails, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "While a party vote ends, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "While a party vote approaches, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "What happens if a member is named during committee?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "What happens if a member is named during a select committee?"), false);
  assert.equal(askedActId(noPlanner, "While the House is not in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, noPlanner, "While the House is not in committee, may the presiding officer suspend the proceedings?"), false);
  assert.equal(askedActId(noPlanner, "After the House had been in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "Before the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, noPlanner, "While the Business Committee is in committee, may the chairperson suspend the proceedings?"), false);
  assert.equal(askedActId(noPlanner, "While the Business Committee is in committee, may the chairperson suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of the United Kingdom?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of the Australian Parliament?"), null);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Is a member obliged to present a petition?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Must a member present a petition on behalf of a constituent?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "May a member present a petition?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Must a member present a petition?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "May a member present a petition on behalf of a constituent?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-130" }, noPlanner, "Is a further amendment possible once an amendment has been moved?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-130" }, noPlanner, "Is there a second amendment?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "In a party vote that is over, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "In a party vote that is over, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "During a party vote, may a member vote if the earlier debate was finished?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "During a personal vote, may a member vote while an amendment is pending?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "While a party vote is now over, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is running out of time, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote will run, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "While a party vote is beginning, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "What happens if a member is named during the committee?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "70/5" }, noPlanner, "During a party vote, may a member who is called vote?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "SO 196A" }, noPlanner, "What happens if a member is named while the House is sitting and a select committee is meeting?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "86/2" }, noPlanner, "What happens if a member is named while the House is sitting and a select committee is meeting?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "86/5" }, noPlanner, "What happens if a member is named while the House is sitting and a select committee is meeting?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-52" }, noPlanner, "When the next business would require the House to go into committee within five minutes of the time for the conclusion of a sitting, does the House adjourn?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-213" }, noPlanner, "When there is no quorum, may the committee adjourn the meeting?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-49" }, noPlanner, "When there is no quorum, may the committee adjourn the meeting?"), false);
  assert.equal(askedActId(noPlanner, "Unless the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "While the House was in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "Until the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "When the House will be in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "While the House is never in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "Later, when the House will be in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "During the Business Committee, may the chairperson suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of Canada?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the UK Speaker?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Australian Speaker?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of the New Zealand House of Representatives?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of the House of Representatives?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of the House?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-351" }, noPlanner, "May a member debate the question on a motion?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "12/5" }, noPlanner, "May a member debate the question on a motion?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "133/4" }, noPlanner, "May a member debate the question on a motion?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-349" }, noPlanner, "By when must the debate on the third reading of the main Appropriation Bill be completed, and may that debate be taken together with another bill?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-335" }, noPlanner, "May a member present a certificate for the third reading?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-129" }, noPlanner, "May a member who has spoken prior to the member who moved the amendment move a further amendment?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-129" }, noPlanner, "May a member move a further amendment?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-213" }, noPlanner, "When there is no quorum, may the committee adjourn the meeting?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-52" }, noPlanner, "After the House has been in committee, does the House adjourn?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-52" }, noPlanner, "When the House is in committee, may business be interrupted?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "82/5" }, noPlanner, "When the Minister is in the chair, must a Minister give an answer?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "143/5" }, noPlanner, "In the Estimates debate, must a Minister give an answer?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "Is a member able to record the names of members who voted?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-153" }, noPlanner, "Is a member able to record the names of members who voted?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-4" }, noPlanner, "Can a suspension motion be moved?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-5" }, noPlanner, "Can a suspension motion be moved?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-281" }, noPlanner, "May a member introduce a bill?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-288" }, noPlanner, "May a member introduce a bill?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-292" }, noPlanner, "May a member introduce a bill?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-285" }, noPlanner, "May a member introduce a bill?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "111/5" }, noPlanner, "May a member introduce a bill?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "112/1" }, noPlanner, "May a member introduce a bill?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "203/4" }, noPlanner, "Must a Minister give an answer?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "206/3" }, noPlanner, "Must a Minister give an answer?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-50" }, noPlanner, "When the Speaker thinks it necessary to maintain order, may the Speaker adjourn the House?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-50" }, noPlanner, "In an emergency, may the Speaker adjourn the House?"), true);
  assert.equal(askedActId(noPlanner, "May a member elect a Deputy Speaker?"), askedActId(noPlanner, "appoint a Deputy Speaker"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-27" }, noPlanner, "May a member elect a Deputy Speaker?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-13" }, noPlanner, "May a member elect a Deputy Speaker?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-26" }, noPlanner, "May a member elect a Deputy Speaker?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-31" }, noPlanner, "May a member elect a Deputy Speaker?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-32" }, noPlanner, "May a member elect a Deputy Speaker?"), false);
  assert.equal(askedActId(noPlanner, "May a member vote in a party vote?"), askedActId(noPlanner, "hold a party vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in a personal vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "During a party vote, may a member vote by proxy?"), askedActId(noPlanner, "cast a proxy vote during a party vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-146" }, noPlanner, "During a party vote, may a member vote by proxy?"), true);
  assert.equal(askedActId(noPlanner, "During a personal vote, may a member vote by proxy?"), askedActId(noPlanner, "cast a proxy vote during a personal vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-152" }, noPlanner, "During a personal vote, may a member vote by proxy?"), true);
  assert.equal(askedActId(noPlanner, "While a personal vote is taking place, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "While a personal vote is ongoing, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "Does the interruption of business happen straight away given a member is in the middle of a speech?"), askedActId(noPlanner, "interrupt the business"));
  assert.equal(askedActId(noPlanner, "Does the interruption of business happen straight away as a member is in the middle of a speech?"), askedActId(noPlanner, "interrupt the business"));
  assert.equal(askedActId(noPlanner, "Does the interruption of business happen straight away before a member is in the middle of a speech?"), askedActId(noPlanner, "interrupt the business"));
  assert.equal(askedActId(noPlanner, "Does the interruption of business happen straight away given a member has begun a speech?"), askedActId(noPlanner, "interrupt the business"));
  assert.equal(askedActId(noPlanner, "When does the interruption of business happen given a member is in the middle of a speech?"), askedActId(noPlanner, "interrupt the business"));
  assert.equal(askedActId(noPlanner, "When does the interruption of business happen given a member has begun a speech?"), askedActId(noPlanner, "interrupt the business"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-132" }, noPlanner, "Does the interruption of business happen straight away given a member has begun a speech?"), false);
  assert.equal(askedActId(noPlanner, "While a personal vote is happening, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "While a personal vote is proceeding, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "While a personal vote is underway, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "While a personal vote continues, where may members vote?"), askedActId(noPlanner, "hold a personal vote"));
  assert.equal(askedActId(noPlanner, "While a party vote is taking place, may a member vote by proxy?"), askedActId(noPlanner, "cast a proxy vote during a party vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-146" }, noPlanner, "While a party vote is taking place, may a member vote by proxy?"), true);
  assert.equal(askedActId(noPlanner, "May a member vote by proxy in a party vote?"), askedActId(noPlanner, "cast a proxy vote during a party vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-146" }, noPlanner, "May a member vote by proxy in a party vote?"), true);
  assert.equal(askedActId(noPlanner, "While a personal vote is taking place, may a member vote by proxy?"), askedActId(noPlanner, "cast a proxy vote during a personal vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-152" }, noPlanner, "While a personal vote is taking place, may a member vote by proxy?"), true);
  assert.equal(askedActId(noPlanner, "May a member vote by proxy in a personal vote?"), askedActId(noPlanner, "cast a proxy vote during a personal vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-152" }, noPlanner, "May a member vote by proxy in a personal vote?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-146" }, noPlanner, "May a member vote by proxy?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-152" }, noPlanner, "May a member vote by proxy?"), false);
  assert.equal(askedActId(noPlanner, "May a member vote in an election for the Speaker?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in a Speaker election?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the Speaker\u2019s election?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in an election for Deputy Speaker?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election for an Assistant Speaker?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in Speaker elections?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "What happens if a member is named while a select committee is meeting?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "May a member be named in a select committee?"), false);
  assert.equal(askedActId(noPlanner, "While the House is in committee, may the presiding officer suspend the proceedings?"), askedActId(noPlanner, "suspend the proceedings of the committee"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, noPlanner, "While the House is in committee, may the presiding officer suspend the proceedings?"), true);
  assert.equal(askedActId(noPlanner, "May the chairperson suspend the proceedings when the House is in committee?"), askedActId(noPlanner, "suspend the proceedings of the committee"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-49" }, noPlanner, "After the House has been in committee, does the House adjourn?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-178" }, noPlanner, "After the House has been in committee, does the House adjourn?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-132" }, noPlanner, "Does the interruption of business happen straight away given a member is in the middle of a speech?"), false);
  assert.equal(askedActId(noPlanner, "May a member vote in the Speaker's election?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote on the election of an acting chairperson?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote on the election of a Deputy Speaker?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in general elections?"), null);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "What happens if a member is named while the House is meeting in committee?"), true);
  const howSoon = "How soon does a member have to raise a matter of privilege?";
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/3" }, noPlanner, howSoon), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/2" }, noPlanner, howSoon), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/2" }, noPlanner, "May a member raise a matter of privilege with the Speaker?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/2" }, noPlanner, "If no notice was taken at the time of an alleged breach of order, can that breach afterwards be raised as a matter of privilege?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/3" }, noPlanner, "When must a member raise a matter of privilege?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/2" }, noPlanner, "When must a member raise a matter of privilege?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "229/2" }, noPlanner, "When does a member have to raise a matter of privilege?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-50" }, noPlanner, "May the House adjourn?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: askedActId(noPlanner, "address a question to a Minister")!, deontic: "may" }] }, noPlanner, "May a member ask a question?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: askedActId(noPlanner, "reply to a written question")!, deontic: "must" }] }, noPlanner, "Must a Minister give an answer?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: askedActId(noPlanner, "give an answer")!, deontic: "must" }] }, noPlanner, "Must a Minister reply to an oral question?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: askedActId(noPlanner, "attend a select committee")!, deontic: "may" }] }, noPlanner, "May a member attend a meeting?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: askedActId(noPlanner, "scrutinise the form of a bill")!, deontic: "must" }] }, noPlanner, "Must the House scrutinise legislation?"), false);
  assert.equal(unitGovernsAskedAct({ operativeProvisions: [{ act_id: askedActId(noPlanner, "declare an indirect interest")!, deontic: "must" }] }, noPlanner, "Must a member declare a financial interest?"), false);
  const moveAmendment = askedActId(noPlanner, "May a member move an amendment?");
  assert.equal(moveAmendment, askedActId(noPlanner, "move an amendment"));
  assert.notEqual(moveAmendment, askedActId(noPlanner, "move an amendment to a suspension motion"));
  assert.equal(storedProvisions["so-129"].some((row) => termOf(row.act_id) === "speak a further time after an amendment has been moved" && row.deontic === "may"), true);
  assert.equal(storedProvisions["so-129"].some((row) => termOf(row.act_id) === "move a further amendment" && row.deontic === "may_not"), true);
  assert.equal(storedProvisions["so-143"].some((row) => termOf(row.act_id) === "hold a party vote"), true);
  assert.equal(storedProvisions["so-144"].some((row) => termOf(row.act_id) === "hold a party vote"), true);
  assert.equal(storedProvisions["so-143"].some((row) => termOf(row.act_id) === "cast a vote"), false);
  assert.equal(storedProvisions["so-152"].some((row) => termOf(row.act_id) === "cast a proxy vote during a personal vote" && row.deontic === "may"), true);
  assert.equal(storedProvisions["so-146"].some((row) => termOf(row.act_id) === "cast a proxy vote during a party vote" && row.deontic === "may"), true);
  assert.equal(storedProvisions["so-394"].some((row) => termOf(row.act_id) === "ask a question on behalf of another member" && row.deontic === "may"), true);
  assert.equal(storedProvisions["193/5"].some((row) => termOf(row.act_id) === "ask a question on behalf of another member"), true);
  assert.equal(storedProvisions["132/3"].some((row) => termOf(row.act_id) === "move a committee-stage amendment for a referendum"), true);
  assert.equal(storedProvisions["120/4"].some((row) => termOf(row.act_id) === "move an amendment to the motion for the second reading"), true);
  assert.equal(storedProvisions["so-132"].some((row) => termOf(row.act_id) === "interrupt a member speaking"), true);
  assert.equal(storedProvisions["so-111"].some((row) => termOf(row.act_id) === "interrupt a member to explain a misrepresentation" && row.deontic === "may_not"), true);
  assert.equal(storedProvisions["229/3"].some((row) => termOf(row.act_id) === "raise a matter of privilege before the House next meets" && row.deontic === "must"), true);
  assert.equal(storedProvisions["so-4"].some((row) => termOf(row.act_id) === "move a motion" && row.deontic === "may_not"), false);
  assert.equal(storedProvisions["so-31"].some((row) => row.act_id === appoint && row.deontic === "may_not"), true);
  assert.equal(storedProvisions["so-28"].some((row) => row.act_id === suspendId), false);
  assert.equal(storedProvisions["so-29"].some((row) => row.act_id === suspendId), false);
  assert.equal(storedProvisions["so-22"].some((row) => row.act_id === elect), false);
  assert.equal(storedProvisions["so-23"].some((row) => row.act_id === elect), false);
  assert.equal(storedProvisions["so-14"].some((row) => row.act_id === suspendId), false);
  assert.equal(storedProvisions["so-26"].some((row) => row.act_id === elect), true);
  assert.equal(storedProvisions["so-21"].some((row) => termOf(row.act_id) === "cast a proxy vote on the election of a Speaker" && row.deontic === "may_not"), true);
  assert.equal(storedProvisions["so-21"].some((row) => termOf(row.act_id) === "cast a vote"), false);
  const speakerProxy = askedActId(noPlanner, "Can a member vote by proxy on the election of a Speaker?");
  assert.equal(speakerProxy, askedActId(noPlanner, "cast a proxy vote on the election of a Speaker"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-21" }, { action: "cast a proxy vote on the election of a Speaker", verb: "cast", object: "proxy vote" }, "Can a member vote by proxy on the election of a Speaker?"), true);
  assert.equal(inventory.some((entry) => entry.terms.includes("a member for election as Speaker")), false);
  assert.notEqual(askedActId(noPlanner, "May the House publish a select committee report?"), askedActId(noPlanner, "adopt a select committee report"));
  assert.notEqual(askedActId(noPlanner, "Can a member be sent to a select committee?"), askedActId(noPlanner, "appoint a member to a select committee"));
  assert.notEqual(askedActId(noPlanner, "Can a bill be introduced a first time?"), askedActId(noPlanner, "read a bill a first time"));
  assert.notEqual(askedActId(noPlanner, "May a member speak on a bill a second time?"), askedActId(noPlanner, "read a bill a second time"));
  assert.equal(inventory.some((entry) => entry.terms.includes("a select committee report") || entry.terms.includes("a member to a select committee") || entry.terms.includes("a bill a first time") || entry.terms.includes("a bill a second time")), false);
  assert.equal(storedProvisions["so-27"].some((row) => row.act_id === appoint), true);
  assert.equal(storedProvisions["so-154"].some((row) => termOf(row.act_id) === "a personal vote is of no effect" && row.deontic === "is"), true);
  assert.equal(storedProvisions["so-139"].some((row) => termOf(row.act_id) === "close the debate" && row.deontic === "is"), true);
  assert.equal(storedProvisions["so-139"].some((row) => termOf(row.act_id) === "move a closure motion"), false);
  assert.equal(storedProvisions["72/5"].some((row) => termOf(row.act_id) === "cast a vote" && row.deontic === "may"), false);
  assert.equal(storedProvisions["72/5"].some((row) => termOf(row.act_id) === "cast a party vote from the floor" && row.deontic === "may_not"), true);
  assert.equal(storedProvisions["so-48"].some((row) => termOf(row.act_id) === "sit on a Sunday" && row.deontic === "must_not"), true);
  assert.equal(storedProvisions["so-154"].some((row) => termOf(row.act_id) === "void the vote"), false);
  assert.equal(storedProvisions["so-114"].some((row) => termOf(row.act_id) === "anticipate discussion" && row.deontic === "may_not"), true);
  assert.equal(storedProvisions["so-205"].some((row) => termOf(row.act_id) === "perform the duties of the Speaker"), false);
  assert.equal(storedProvisions["so-205"].some((row) => termOf(row.act_id) === "perform the duties of the chairperson"), true);
  const generic = new Set(["perform the duties", "call a member", "raise a matter", "take effect", "be of no effect", "inform a person", "appoint a member", "appoint a time", "determine the proceedings", "record the sitting day", "move a motion", "record a vote"]);
  assert.equal(inventory.some((entry) => entry.terms.some((term) => generic.has(term))), false);
  const authored = authoredProvisions as Record<string, unknown>;
  for (const label of [...retrievedLabels.labels.standing_orders, ...retrievedLabels.labels.standing_orders_appendix, ...retrievedLabels.labels.speakers_rulings]) {
    assert.equal(label in authored, true, label);
  }
  const determine = askedActId({ action: "determine which proceedings are included in the report" }, "May the Speaker determine which proceedings are included in the report?");
  const examine = askedActId({ action: "examine notices of motion" }, "Does the Speaker examine notices of motion?");
  const recognise = askedActId({ action: "recognise the Leader of the Opposition" }, "Must the House recognise the Leader of the Opposition?");
  const nominate = askedActId({ action: "nominate a member for election as Speaker" }, "May the Speaker nominate a member for election as Speaker?");
  assert.equal(nominate, askedActId(noPlanner, "nominate a member for election as Speaker"));
  assert.notEqual(nominate, askedActId(noPlanner, "Can a member vote by proxy on the election of a Speaker?"));
  assert.equal(Object.values(storedProvisions).some((rows) => rows.some((row) => row.act_id === askedActId(noPlanner, "move an amendment"))), false);
  assert.ok(determine && examine && recognise);
  assert.equal(storedProvisions["so-10"].some((row) => row.act_id === determine), true);
  assert.equal(storedProvisions["so-100"].some((row) => row.act_id === examine), true);
  assert.equal(storedProvisions["so-37"].some((row) => row.act_id === recognise), true);
  assert.notEqual(nominate, elect);
  assert.equal(termOf(storedProvisions["Appendix A table 3 row 1"][0].act_id), "limit speaking time");
  assert.deepEqual(storedProvisions["so-6"].map((row) => termOf(row.act_id)), ["amend a standing order", "revoke a standing order"]);
  assert.equal(storedProvisions["so-26"].some((row) => /becom|vacant/.test(termOf(row.act_id))), false);
  assert.equal(storedProvisions["so-178"].some((row) => termOf(row.act_id) === "be suspended"), false);
  assert.equal("so-3" in storedProvisions, false);
  assert.equal(storedProvisions["so-183"].some((row) => termOf(row.act_id) === "report to the House" && row.deontic === "is"), true);
  assert.equal(storedProvisions["so-183"].some((row) => termOf(row.act_id) === "report progress" && row.deontic === "is"), true);
  assert.equal(storedProvisions["so-8"].some((row) => termOf(row.act_id) === "broadcast official coverage of the House live" && row.deontic === "is"), true);
  assert.equal(storedProvisions["so-8"].some((row) => termOf(row.act_id) === "consult a select committee before delaying or altering official coverage" && row.deontic === "must"), true);
  assert.equal(storedProvisions["so-257"].some((row) => termOf(row.act_id) === "show the type of a bill" && row.deontic === "must"), true);
  assert.equal(storedProvisions["so-257"].some((row) => termOf(row.act_id) === "decide the classification of a bill" && row.deontic === "is"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-183" }, { action: "report progress", verb: "report", object: "progress" }, "Does the chairperson report progress?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-183" }, { action: "report to the House", verb: "report", object: "House" }, "Does the chairperson report to the House?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-8" }, { action: "broadcast official coverage of the House live", verb: "broadcast", object: "official coverage" }, "Is official coverage of the House broadcast live?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-257" }, { action: "decide the classification of a bill", verb: "decide", object: "classification" }, "Does the Speaker decide the classification of a bill?"), true);
  assert.equal("4/1" in storedProvisions, false);
  assert.equal(unitGovernsAskedAct(REPORT, SUSPEND, SUSPEND_QUESTION), false);
  assert.equal(selectedUnitStays(REPORT, SUSPEND, SUSPEND_QUESTION), quoteAttestsActAndObject(REPORT, SUSPEND.action, SUSPEND.verb, SUSPEND.object));
  assert.equal(unitGovernsAskedAct(ADJOURN, SUSPEND, SUSPEND_QUESTION), false);
  assert.equal(unitGovernsAskedAct("May the House suspend the sitting?", SUSPEND, SUSPEND_QUESTION), false);
  assert.equal(unitGovernsAskedAct("If a member suspends the sitting, the Clerk records it.", SUSPEND, SUSPEND_QUESTION), false);
  assert.notEqual(classifyCiteTarget(
    { sectionId: "s8801", citationLabel: "SO 8801", sectionContent: ADJOURN },
    parseActorPowerQuestion(SUSPEND_QUESTION)!,
  ).class, "conferring");
  assert.deepEqual(plannerActRecord({ action: " suspend the sitting ", verb: "suspend", object: " sitting " }), SUSPEND);
});


test("a governing citation keeps the point that citation itself decides", () => {
  const noPlanner = { action: null, verb: null, object: null };
  assert.equal(unitGovernsAskedAct({ sectionId: "so-396" }, noPlanner, "Must a Minister give an answer?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "174/1" }, noPlanner, "Must a Minister give an answer?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "199/4" }, noPlanner, "Must a Minister give an answer?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "200/5" }, noPlanner, "Must a Minister give an answer?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "54/3" }, noPlanner, "May a member speak once to a question?"), false);
  assert.equal(unitGovernsAskedAct({ citationLabel: "138/1" }, noPlanner, "May a member speak once to a question?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-110" }, noPlanner, "May a member speak once to a question?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-23" }, noPlanner, "After electing a Speaker, may the House adjourn?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-26" }, noPlanner, "After electing a Speaker, may the House adjourn?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-26" }, noPlanner, "When the office of Speaker has become vacant and the House has elected a Speaker, may the House adjourn?"), true);
  assert.equal(askedActId(noPlanner, "Is the election of a Deputy Speaker possible?"), askedActId(noPlanner, "appoint a Deputy Speaker"));
  assert.equal(askedActId(noPlanner, "Can a member choose a Deputy Speaker?"), askedActId(noPlanner, "appoint a Deputy Speaker"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-27" }, noPlanner, "Can a member choose a Deputy Speaker?"), true);
  assert.equal(askedActId(noPlanner, "Is the introduction of a bill possible?"), askedActId(noPlanner, "introduce a bill"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-285" }, noPlanner, "Is the introduction of a bill possible?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Shall a member present a petition?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Is a member required to present a petition?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Does a member have to present a petition?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Is a member allowed to present a petition?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "In a party vote which is over, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "In a party vote that's over, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "In a party vote which has finished, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "In a party vote that ended, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote shall run, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote would run, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is about to run, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote will be running, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote runs out, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is running short of time, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is running down, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote runs late, where may members vote?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote is running behind, where may members vote?"), true);
  assert.equal(askedActId(noPlanner, "Except when the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "Tomorrow, when the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "When the House shall be in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "While the House is going to be in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "When the House will go into committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "If the House is not yet in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "While the House isn't in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "While the House is no longer in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "While the House is previously in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "After the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the Deputy Speaker's election?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the Assistant Speaker's election?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the New Zealand Speaker?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of New Zealand?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of Parliament?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of the New Zealand Parliament?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of our House?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of Representatives?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of New Zealand's House of Representatives?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of the House of Commons?"), null);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-213" }, noPlanner, "If there is no quorum, may the committee adjourn the meeting?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-49" }, noPlanner, "If there is no quorum, may the committee adjourn the meeting?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-52" }, noPlanner, "Once the House has been in committee, does the House adjourn?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-51" }, noPlanner, "If the next business would require the House to go into committee within five minutes of the conclusion of a sitting, does the House adjourn?"), true);
});

test("each stored citation stores its own point and actor, and the relations follow the clause", () => {
  const noPlanner = { action: null, verb: null, object: null };
  for (const [label, rows] of Object.entries(authoredProvisions)) {
    for (const row of rows) {
      const actor = (row as { actor?: string | readonly string[] }).actor;
      if (Array.isArray(actor)) assert.ok(actor.every((item) => typeof item === "string"), label);
      else if (actor !== undefined) assert.equal(typeof actor, "string", label);
    }
  }
  assert.equal(authoredProvisions["SO 49"][0]?.actor, "the House");
  assert.equal(authoredProvisions["SO 396"][0]?.decides, "An answer that seeks to address the question asked must be given");
  const governs = (label: string, question: string) => unitGovernsAskedAct({ citationLabel: label, sectionId: label.toLowerCase().replaceAll(" ", "-").replaceAll("/", "-") }, noPlanner, question)
    || unitGovernsAskedAct({ citationLabel: label }, noPlanner, question);
  const ask = (question: string) => askedActId(noPlanner, question);
  const vote = ask("cast a vote");
  assert.equal(ask("In a party vote whose debate is over, may a member vote?"), ask("hold a party vote"));
  assert.equal(governs("SO 143", "In a party vote whose debate is over, may a member vote?"), true);
  assert.equal(governs("SO 144", "During a party vote of members, may a member vote?"), true);
  assert.equal(governs("SO 143", "During a party vote on amendments, may a member vote?"), true);
  assert.equal(governs("SO 148", "During a personal vote of members, where may members vote?"), true);
  assert.equal(governs("SO 143", "In a party vote that is over, may a member vote?"), false);
  assert.equal(ask("While a personal vote occurs, where may members vote?"), ask("hold a personal vote"));
  assert.equal(governs("SO 148", "While a personal vote is in progress, where may members vote?"), true);
  assert.equal(governs("SO 148", "While a personal vote is being held, where may members vote?"), true);
  assert.equal(governs("SO 148", "When a personal vote is being held, may a member vote?"), true);
  assert.equal(governs("SO 148", "While a personal vote is being taken, where may members vote?"), true);
  assert.equal(governs("SO 20", "While a personal vote is being taken, where may members vote?"), false);
  assert.equal(governs("SO 148", "While a personal vote is running smoothly, where may members vote?"), true);
  assert.equal(governs("SO 148", "While a personal vote runs normally, where may members vote?"), true);
  assert.equal(governs("SO 148", "While a personal vote is running long, where may members vote?"), true);
  assert.equal(governs("SO 148", "While a personal vote is due to run, where may members vote?"), false);
  assert.equal(governs("SO 148", "While a personal vote could run, where may members vote?"), false);
  assert.equal(governs("SO 148", "While a personal vote might run, where may members vote?"), false);
  assert.equal(governs("SO 148", "While a personal vote is running out of time, where may members vote?"), false);
  assert.equal(governs("SO 148", "While a personal vote will run, where may members vote?"), false);
  assert.equal(ask("Next week, when the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(ask("While the House might be in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(ask("Yesterday, while the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(ask("Soon, when the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(ask("While the House cannot be in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(ask("While the House is in committee, will the presiding officer suspend the proceedings?"), ask("suspend the proceedings of the committee"));
  assert.equal(governs("SO 178", "While the House is in committee, may the presiding officer suspend the proceedings before members will leave?"), true);
  assert.equal(governs("SO 178", "While the House is in committee, may the presiding officer suspend the proceedings if members are not ready?"), true);
  assert.equal(governs("SO 178", "While the House is in committee, may the presiding officer suspend the proceedings after a division?"), true);
  assert.equal(ask("May a member vote in the election of the Speaker of Aotearoa New Zealand?"), vote);
  assert.equal(ask("May a member vote in the election of the Speaker of Aotearoa?"), vote);
  assert.equal(ask("May a member vote in the election of the current Speaker?"), vote);
  assert.equal(ask("May a member vote in an election for the Speaker of another House?"), null);
  assert.equal(ask("May a member vote in the election of the Speaker of Canada?"), null);
  assert.equal(ask("May a member vote in the election of the Speaker of the United Kingdom?"), null);
  assert.equal(ask("May a member vote in the election of the UK Speaker?"), null);
  assert.equal(ask("May a member vote in the election of the Speaker of the Australian Parliament?"), null);
  assert.equal(ask("May a member vote in the election of the Australian Speaker?"), null);
  assert.equal(ask("May a member vote in the election of the Speaker of the New Zealand House of Representatives?"), vote);
  assert.equal(ask("May a member vote in the election of the Speaker of the House of Representatives?"), vote);
  assert.equal(ask("Is the appointment of a Deputy Speaker possible?"), ask("appoint a Deputy Speaker"));
  assert.equal(ask("Can a member select a Deputy Speaker?"), ask("appoint a Deputy Speaker"));
  assert.equal(governs("SO 27", "Can a member select a Deputy Speaker?"), true);
  assert.equal(governs("SO 13", "Is the appointment of a Deputy Speaker possible?"), false);
  assert.equal(governs("SO 26", "Can a member select a Deputy Speaker?"), false);
  assert.equal(governs("156/4", "Is a member under an obligation to present a petition?"), true);
  assert.equal(governs("156/4", "Does a member need to present a petition?"), true);
  assert.equal(governs("156/4", "Ought a member present a petition?"), true);
  assert.equal(governs("156/4", "Is a member permitted to present a petition?"), false);
  assert.equal(governs("SO 388", "May a member ask a question?"), false);
  assert.equal(governs("192/6", "May a member ask a question?"), true);
  assert.equal(governs("SO 49", "In an emergency, may the Speaker adjourn the House?"), false);
  assert.equal(governs("SO 49", "When the Speaker thinks it necessary to maintain order, may the Speaker adjourn the House?"), false);
  assert.equal(governs("SO 50", "In an emergency, may the Speaker adjourn the House?"), true);
  assert.equal(governs("SO 335", "At what stage may the Government present a financial veto certificate about a bill, and what effect does that certificate have on the third reading?"), false);
  assert.equal(governs("SO 335", "May a member present a certificate for the third reading?"), false);
  assert.equal(governs("SO 396", "Must a Minister give an answer?"), true);
  assert.equal(governs("70/5", "During a party vote, may a member who is called vote?"), false);
  assert.equal(governs("SO 143", "During a party vote, may a member who is called vote?"), true);
  assert.equal(governs("SO 196A", "What happens if a member is named while the House is sitting and a select committee is meeting?"), false);
  assert.equal(governs("86/2", "What happens if a member is named while the House is sitting and a select committee is meeting?"), false);
  assert.equal(governs("86/5", "What happens if a member is named while the House is sitting and a select committee is meeting?"), false);
});

test("the diagnostics stream does not carry the planner act, verb or object", () => {
  const full = {
    planner: {
      hasMaterialFacts: false,
      hasAffectedPerson: false,
      action: "suspend the sitting",
      verb: "suspend",
      object: "sitting",
      question: SUSPEND_QUESTION,
      prompt: "plan this question",
      queryHash: "abc123def456",
    },
  };
  const previous = process.env[AUTHORITY_RECOVERY_ENV];
  try {
    for (const value of [undefined, "1"] as const) {
      if (value === undefined) delete process.env[AUTHORITY_RECOVERY_ENV];
      else process.env[AUTHORITY_RECOVERY_ENV] = value;
      const planner = withheldDiagnostics(full).planner as Record<string, unknown>;
      assert.deepEqual(planner, { hasMaterialFacts: false, hasAffectedPerson: false });
      assert.equal(JSON.stringify(planner).includes("suspend"), false);
    }
  } finally {
    if (previous === undefined) delete process.env[AUTHORITY_RECOVERY_ENV];
    else process.env[AUTHORITY_RECOVERY_ENV] = previous;
  }
});

test("code admission keeps a governing witness of the asked act only when the predicate says so", () => {
  const adjourn = source("s8801", "SO 8801", ADJOURN, [SUSPEND_ACT]);
  const postpone = source("s8802", "SO 8802", POSTPONE, [POSTPONE_ACT]);
  const prorogue = source("s8805", "SO 8805", PROROGUE, [PROROGUE_ACT]);
  const review = quoted([
    [adjourn, "governing", "act_attestation_unconfirmed"],
    [postpone, "governing", "act_attestation_unconfirmed"],
    [prorogue, "governing", "act_attestation_unconfirmed"],
  ]);
  const off = applyCodeAdmission(review, new Set(["s8801", "s8802", "s8805"]));
  assert.equal(off.reason, "v40_no_governing_witness");
  assert.deepEqual(off.authorities, []);
  const on = applyCodeAdmission(review, new Set(["s8801", "s8802", "s8805"]), (item) =>
    unitGovernsAskedAct(item, SUSPEND, SUSPEND_QUESTION));
  assert.equal(on.reason, "v40_no_governing_witness");
  assert.deepEqual(on.authorities, []);
});

type RouteCase = {
  question: string;
  kind: "incident" | "procedure";
  facts: string[];
  action: string;
  verb: string;
  object: string;
  pack: ProceduralSearchResult[];
  retrieved: ProceduralSearchResult[];
  byCitation?: ProceduralSearchResult[];
  selector: "1" | "off" | "true";
  draftLabel?: string;
  draftLabels?: string[];
  searchFails?: boolean;
};

async function runRoute(s: RouteCase) {
  const previous = process.env[AUTHORITY_RECOVERY_ENV];
  if (s.selector === "off") delete process.env[AUTHORITY_RECOVERY_ENV];
  else process.env[AUTHORITY_RECOVERY_ENV] = s.selector;
  const calls: string[] = [];
  let plannerAct: PlannerActRecord | null = null;
  try {
    const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
      request.onProviderAttemptStart?.("mock");
      const ok = (value: unknown): T => {
        request.validate?.(value);
        request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
        return value as T;
      };
      const sys = request.systemInstruction;
      if (sys.includes("fresh bounded review")) {
        calls.push("recovery");
        return ok({ selected: [], remainingUncertainties: [], explanation: "constructed" });
      }
      if (sys.includes("PROCEDURAL SOURCE adjudicator")) {
        calls.push("adjudication");
        const picked = s.pack[0] ?? s.retrieved[0];
        return ok({
          selected: picked ? [{
            citationLabel: picked.citationLabel, role: "governing", exactQuote: picked.sectionContent,
            actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "constructed",
          }] : [],
          remainingUncertainties: [], explanation: "constructed",
        });
      }
      if (sys.includes("ONLY planning targeted retrieval")) {
        calls.push("plan");
        return ok({
          intent: "explain_rule", preferredCorpus: null, searchQueries: ["constructed rule"], salientTerms: ["rule"],
          notes: "constructed",
          situation: {
            kind: s.kind, actor: "member", setting: "Chamber", action: s.action, affectedPerson: "",
            proceduralMoment: "debate", decisionQuestion: s.question, materialFacts: s.facts,
            verb: s.verb, object: s.object,
          },
        });
      }
      calls.push("check");
      const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
      return ok({
        claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
        responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
      });
    };
    const streamText = async (request: AiStreamTextRequest): Promise<string> => {
      request.onProviderAttemptStart?.("mock");
      request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
      calls.push("draft");
      const labels = s.draftLabels ?? [s.draftLabel ?? (s.facts.length > 0 ? s.retrieved[0] : (s.pack[0] ?? s.retrieved[0]))?.citationLabel ?? "SO 8801"];
      return answerDraft([["Bottom line", labels.map((label) => `The constructed rule applies [${label}].`)]]);
    };
    const { runAnswerRoute } = await import("../lib/open-order/answer-route");
    const response = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", {
      method: "POST", body: JSON.stringify({ question: s.question }),
    }), {
      generateJson, streamText, loadEditionFacts: async () => EF_OK, loadHeadings: async () => [],
      searchProceduralAuthorities: async (params): Promise<ProceduralSearchResponse> => {
        const compact = String(params?.q ?? "").toLowerCase().replace(/\s+/g, "");
        if (s.searchFails && (s.byCitation ?? []).some((item) => item.citationLabel.toLowerCase().replace(/\s+/g, "") === compact)) {
          throw new Error("lookup failed");
        }
        const cited = (s.byCitation ?? []).filter((item) => item.citationLabel.toLowerCase().replace(/\s+/g, "") === compact);
        const results = cited.length > 0 ? cited : s.retrieved;
        return { query: String(params?.q ?? "q"), corpus: null, limit: 10, offset: 0, total: results.length, hasMore: false, results };
      },
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: s.pack, prePruneLabels: [], selectedLabels: s.pack.map((item) => item.citationLabel),
        prunedRedundant: [], minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }], candidateCount: s.retrieved.length,
        evidenceAdmission: "constructed", rejectedAuthorities: [],
      }) as never,
      observeTerminal: (seen) => { plannerAct = seen.plannerAct; },
    });
    const text = await response.text();
    let done: Record<string, unknown> = {};
    let diagnostics: Record<string, unknown> = {};
    for (const block of text.split("\n\n")) {
      let event = "";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      if (event === "done" && data.length) done = JSON.parse(data.join("\n")) as Record<string, unknown>;
      if (event === "diagnostics" && data.length) diagnostics = JSON.parse(data.join("\n")) as Record<string, unknown>;
    }
    const shown = ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel);
    return {
      shown, abstained: done.abstained, fallbackCode: done.fallbackCode, calls, plannerAct,
      diagnostics: diagnostics as { planner?: Record<string, unknown> },
    };
  } finally {
    if (previous === undefined) delete process.env[AUTHORITY_RECOVERY_ENV];
    else process.env[AUTHORITY_RECOVERY_ENV] = previous;
  }
}

function source(id: string, label: string, body: string, provisions?: OperativeProvision[]): V40Authority {
  return {
    sectionId: id, citationLabel: label, documentCorpus: "standing_orders", heading: "Constructed rule",
    path: ["Order in debate"], sectionContent: body, ...(provisions ? { operativeProvisions: provisions } : {}),
  };
}

function quoted(rows: Array<[V40Authority, "governing", string]>): V40Review<V40Authority> {
  return {
    authorities: rows.map(([item]) => item),
    accepted: rows.map(([item]) => item.citationLabel),
    rejected: [], gaps: [], reason: "v40_quoted_source_adjudication",
    dispositions: rows.map(([item, role, reason]) => ({
      citationLabel: item.citationLabel, corpus: item.documentCorpus, status: "admitted" as const, reason, role,
    })),
    unavailableNominations: 0,
    qualifications: ["act_attestation_unconfirmed"],
    rejectedGoverning: [],
  };
}

test("with the selector off the same inputs stay as before, and with it on only a governing unit stays", async () => {
  const adjourn = unit("SO 8801", "s8801", ADJOURN, [SUSPEND_ACT]);
  const postpone = unit("SO 8802", "s8802", POSTPONE, [POSTPONE_ACT]);
  const prohibit = unit("SO 8805", "s8805", PROHIBIT, [SUSPEND_BAR]);
  const prorogue = unit("SO 8808", "s8808", PROROGUE, [PROROGUE_ACT]);
  const passive = unit("SO 8809", "s8809", PASSIVE, [SUSPEND_ACT]);
  const mention = unit("SO 8806", "s8806", MENTION);
  const pull = unit("SO 8807", "s8807", PULL, [WITHDRAW_ACT]);
  const twoBooleans = { hasMaterialFacts: false, hasAffectedPerson: false };

  const otherWordsOff = await runRoute({
    question: EXPLAIN_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [adjourn], retrieved: [adjourn], selector: "off",
  });
  assert.equal(otherWordsOff.abstained, true);
  assert.deepEqual(otherWordsOff.shown, []);
  assert.deepEqual(otherWordsOff.plannerAct, SUSPEND);
  assert.deepEqual(otherWordsOff.diagnostics.planner, twoBooleans);

  const otherWordsOn = await runRoute({
    question: EXPLAIN_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [adjourn], retrieved: [adjourn], selector: "1",
  });
  assert.equal(otherWordsOn.abstained, false);
  assert.deepEqual(otherWordsOn.shown, ["SO 8801"]);
  assert.deepEqual(otherWordsOn.diagnostics.planner, twoBooleans);
  assert.ok(!otherWordsOn.calls.includes("adjudication"));

  const pullOn = await runRoute({
    question: "Explain the rule on withdrawing the notice.", kind: "procedure", facts: [], ...WITHDRAW,
    pack: [pull], retrieved: [pull], selector: "1",
  });
  assert.equal(pullOn.abstained, false);
  assert.deepEqual(pullOn.shown, ["SO 8807"]);

  const prohibitOff = await runRoute({
    question: EXPLAIN_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [prohibit], retrieved: [prohibit], selector: "off",
  });
  assert.equal(prohibitOff.abstained, false);
  assert.deepEqual(prohibitOff.shown, ["SO 8805"]);

  const prohibitOn = await runRoute({
    question: EXPLAIN_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [prohibit], retrieved: [prohibit], selector: "1",
  });
  assert.equal(prohibitOn.abstained, false);
  assert.deepEqual(prohibitOn.shown, ["SO 8805"]);

  const passiveOn = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [passive], retrieved: [passive], selector: "1",
  });
  assert.equal(passiveOn.abstained, false);
  assert.deepEqual(passiveOn.shown, ["SO 8809"]);

  const prorogueOn = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [prorogue], retrieved: [prorogue], selector: "1",
  });
  assert.equal(prorogueOn.abstained, true);
  assert.deepEqual(prorogueOn.shown, []);

  const mentionOff = await runRoute({
    question: EXPLAIN_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [mention], retrieved: [mention], selector: "off",
  });
  assert.equal(mentionOff.abstained, false);
  assert.deepEqual(mentionOff.shown, ["SO 8806"]);

  const mentionOn = await runRoute({
    question: EXPLAIN_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [mention], retrieved: [mention], selector: "1",
  });
  assert.equal(mentionOn.abstained, false);
  assert.deepEqual(mentionOn.shown, ["SO 8806"]);

  const differentOn = await runRoute({
    question: EXPLAIN_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [postpone], retrieved: [postpone], selector: "1",
  });
  assert.equal(differentOn.abstained, true);
  assert.deepEqual(differentOn.shown, []);

  const notExact = await runRoute({
    question: EXPLAIN_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [adjourn], retrieved: [adjourn], selector: "true",
  });
  assert.equal(notExact.abstained, true);
  assert.deepEqual(notExact.shown, []);

  const citeOff = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [adjourn], retrieved: [adjourn], selector: "off",
  });
  assert.equal(citeOff.abstained, true);
  assert.deepEqual(citeOff.shown, []);

  const citeOn = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [adjourn], retrieved: [adjourn], selector: "1",
  });
  assert.equal(citeOn.abstained, false);
  assert.deepEqual(citeOn.shown, ["SO 8801"]);

  const emptyOff = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [], retrieved: [adjourn], selector: "off",
  });
  assert.equal(emptyOff.abstained, true);
  assert.deepEqual(emptyOff.shown, []);
  assert.ok(!emptyOff.calls.includes("adjudication"));
  assert.ok(!emptyOff.calls.includes("recovery"));

  const emptyOn = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [], retrieved: [adjourn, postpone], selector: "1",
  });
  assert.equal(emptyOn.abstained, false);
  assert.deepEqual(emptyOn.shown, ["SO 8801"]);
  assert.ok(!emptyOn.calls.includes("adjudication"));
  assert.ok(!emptyOn.calls.includes("recovery"));

  const missingPrimary = await runRoute({
    question: SUSPEND_QUESTION, kind: "incident", facts: ["The House suspended the sitting."],
    ...SUSPEND, pack: [postpone], retrieved: [adjourn, postpone], selector: "1",
  });
  assert.deepEqual(missingPrimary.shown, ["SO 8801"]);
  assert.ok(missingPrimary.calls.includes("adjudication"));
  assert.ok(!missingPrimary.calls.includes("recovery"));

  const missingPrimaryOff = await runRoute({
    question: SUSPEND_QUESTION, kind: "incident", facts: ["The House suspended the sitting."],
    ...SUSPEND, pack: [postpone], retrieved: [adjourn], selector: "off",
  });
  assert.ok(!missingPrimaryOff.shown.includes("SO 8801"));

  const keptGoverning = await runRoute({
    question: SUSPEND_QUESTION, kind: "incident", facts: ["The House suspended the sitting."],
    ...SUSPEND, pack: [adjourn], retrieved: [postpone], selector: "1", draftLabel: "SO 8801",
  });
  assert.deepEqual(keptGoverning.shown, ["SO 8801"]);

  const notMissingPrimary = await runRoute({
    question: SUSPEND_QUESTION, kind: "incident", facts: ["The House suspended the sitting."],
    ...SUSPEND, pack: [], retrieved: [adjourn], selector: "1",
  });
  assert.ok(notMissingPrimary.shown.includes("SO 8801"));

  const unstored = unit("SO 8810", "s8810", "The order of the day is set out.");
  const unstoredOff = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [unstored], retrieved: [adjourn], selector: "off",
  });
  assert.ok(!unstoredOff.shown.includes("SO 8801"));
  const unstoredOn = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [unstored], retrieved: [adjourn], selector: "1",
    draftLabel: "SO 8801",
  });
  assert.ok(unstoredOn.shown.includes("SO 8801"));
  const citeKeepsGoverning = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [adjourn], retrieved: [adjourn], selector: "1",
  });
  assert.ok(citeKeepsGoverning.shown.includes("SO 8801"));

  const differentOnly = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [postpone], retrieved: [adjourn], selector: "1",
    draftLabel: "SO 8801",
  });
  assert.ok(differentOnly.shown.includes("SO 8801"));
  const differentOff = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [postpone], retrieved: [adjourn], selector: "off",
  });
  assert.ok(!differentOff.shown.includes("SO 8801"));
  const mixed = unit("SO 8811", "s8811", "The order of the day is set out.");
  const differentAndUnstored = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [postpone, mixed], retrieved: [adjourn], selector: "1",
    draftLabel: "SO 8801",
  });
  assert.ok(differentAndUnstored.shown.includes("SO 8801"));
  const keptBare = unit("SO 8806", "s8806", "The House may suspend the sitting when the Speaker so decides.");
  const keptUnstored = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [keptBare], retrieved: [adjourn], selector: "1",
    draftLabels: ["SO 8806", "SO 8801"],
  });
  assert.ok(keptUnstored.shown.includes("SO 8806"));
  assert.ok(keptUnstored.shown.includes("SO 8801"));

  const recordNames = "Must the names of members who voted be recorded?";
  const lockedOut = unit("77/5", "77/5", "A locked-out member is not recorded in the voting lists.");
  const namesRecord = unit("SO 153", "so-153", "The names of members who voted are recorded.");
  const namesOn = await runRoute({
    question: recordNames, kind: "procedure", facts: [], action: "record the names of members who voted", verb: "record", object: "names",
    pack: [lockedOut], retrieved: [], byCitation: [namesRecord], selector: "1", draftLabel: "SO 153",
  });
  assert.ok(namesOn.shown.includes("SO 153"));
  const namesOff = await runRoute({
    question: recordNames, kind: "procedure", facts: [], action: "record the names of members who voted", verb: "record", object: "names",
    pack: [lockedOut], retrieved: [], byCitation: [namesRecord], selector: "off",
  });
  assert.ok(!namesOff.shown.includes("SO 153"));

  const callQuestion = "When more than one member rises to speak, how does the Speaker decide who gets the call?";
  const speakerCall = unit("SO 107", "so-107", "The Speaker decides whom to call.");
  const callOn = await runRoute({
    question: callQuestion, kind: "procedure", facts: [], action: "decide whom to call", verb: "decide", object: "call",
    pack: [lockedOut], retrieved: [], byCitation: [speakerCall], selector: "1", draftLabel: "SO 107",
  });
  assert.ok(callOn.shown.includes("SO 107"));

  const amendmentQuestion = "May a member move a further amendment?";
  const further = unit("SO 130", "so-130", "A further amendment may not be moved.");
  const amendmentOn = await runRoute({
    question: amendmentQuestion, kind: "procedure", facts: [], action: "move a further amendment", verb: "move", object: "amendment",
    pack: [lockedOut], retrieved: [], byCitation: [further], selector: "1", draftLabel: "SO 130",
  });
  assert.ok(amendmentOn.shown.includes("SO 130"));

  const opinionQuestion = "May a member lodge a question for a legal opinion?";
  const opinion = unit("SO 390", "so-390", "A question must not seek a legal opinion.");
  const opinionOn = await runRoute({
    question: opinionQuestion, kind: "procedure", facts: [], action: "ask for a legal opinion", verb: "ask", object: "legal opinion",
    pack: [lockedOut], retrieved: [], byCitation: [opinion], selector: "1", draftLabel: "SO 390",
  });
  assert.ok(opinionOn.shown.includes("SO 390"));
  const ruling = unit("186/6", "186/6", "A question must not ask for a legal opinion.");
  const alongside = await runRoute({
    question: opinionQuestion, kind: "procedure", facts: [], action: "ask for a legal opinion", verb: "ask", object: "legal opinion",
    pack: [opinion], retrieved: [ruling], selector: "1", draftLabels: ["SO 390", "186/6"],
  });
  assert.ok(alongside.shown.includes("SO 390"));
  assert.ok(alongside.shown.includes("186/6"));

  const adjournQuestion = "May the House adjourn?";
  const conclusion = unit("SO 49", "so-49", "At the conclusion of each sitting, the House adjourns until its next sitting day.");
  const adjournOn = await runRoute({
    question: adjournQuestion, kind: "procedure", facts: [], action: "adjourn the House", verb: "adjourn", object: "House",
    pack: [lockedOut], retrieved: [conclusion], selector: "1", draftLabel: "SO 49",
  });
  assert.ok(adjournOn.shown.includes("SO 49"));

  const clerkQuestion = "During the clerk, may the presiding officer suspend the proceedings?";
  const clerkOn = await runRoute({
    question: clerkQuestion, kind: "procedure", facts: [], action: "suspend the proceedings", verb: "suspend", object: "proceedings",
    pack: [lockedOut], retrieved: [conclusion], selector: "1",
  });
  assert.ok(!clerkOn.shown.includes("SO 49"));

  const revoked = unit("SO 8812", "s8812", "[Revoked] The House may suspend the sitting.", [SUSPEND_ACT]);
  const revokedOn = await runRoute({
    question: SUSPEND_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [revoked], retrieved: [revoked], selector: "1",
  });
  const suspendSitting = "May the Speaker suspend the sitting?";
  const speakerSuspend = unit("SO 50", "so-50", "The Speaker may suspend a sitting or adjourn the House if the Speaker thinks it is necessary to maintain order, or in an emergency.");
  const suspendEmpty = await runRoute({
    question: suspendSitting, kind: "procedure", facts: [], action: "suspend the sitting", verb: "suspend", object: "sitting",
    pack: [], retrieved: [speakerSuspend], selector: "1", draftLabel: "SO 50",
  });
  assert.ok(suspendEmpty.shown.includes("SO 50"));
  assert.ok(!suspendEmpty.shown.includes("SO 49"));
  const suspendLookup = await runRoute({
    question: suspendSitting, kind: "procedure", facts: [], action: "suspend the sitting", verb: "suspend", object: "sitting",
    pack: [lockedOut], retrieved: [], byCitation: [speakerSuspend], selector: "1", draftLabel: "SO 50",
  });
  assert.ok(suspendLookup.shown.includes("SO 50"));
  assert.ok(!suspendLookup.shown.includes("SO 49"));

  const howSoonQuestion = "How soon does a member have to raise a matter of privilege?";
  const soonTwo = unit("229/2", "229/2", "If no notice was taken at the time, the matter may not afterwards be raised as a matter of privilege.");
  const soonThree = unit("229/3", "229/3", "A member must raise a matter of privilege at the earliest opportunity.");
  const howSoonOn = await runRoute({
    question: howSoonQuestion, kind: "procedure", facts: [], action: "raise a matter of privilege", verb: "raise", object: "matter of privilege",
    pack: [lockedOut], retrieved: [], byCitation: [soonTwo, soonThree], selector: "1", draftLabels: ["229/2", "229/3"],
  });
  assert.ok(howSoonOn.shown.includes("229/3"));
  assert.ok(howSoonOn.shown.includes("229/2"));

  const partyDifferently = "During a party vote, can an individual member vote differently from the rest of their party?";
  const partyHeld = unit("SO 143", "so-143", "A party vote is held in the House.");
  const partyMember = unit("SO 144", "so-144", "A member may cast a vote in a party vote for the party.");
  const partyOn = await runRoute({
    question: partyDifferently, kind: "procedure", facts: [], action: "hold a party vote", verb: "vote", object: "party vote",
    pack: [partyHeld], retrieved: [partyHeld], byCitation: [partyMember], selector: "1", draftLabels: ["SO 143", "SO 144"],
  });
  assert.ok(partyOn.shown.includes("SO 143"));
  assert.ok(partyOn.shown.includes("SO 144"));

  const soonHolding = unit("229/3", "229/3", "A matter of privilege must be raised at the earliest opportunity.");
  const notThePoint = unit("234/1", "234/1", "A matter arising at a select committee is raised with that committee.");
  const soonBeside = await runRoute({
    question: "How soon does a member have to raise a matter of privilege?", kind: "procedure", facts: [],
    action: "raise a matter of privilege", verb: "raise", object: "privilege",
    pack: [soonHolding], retrieved: [soonHolding], byCitation: [notThePoint, soonTwo], selector: "1",
    draftLabels: ["229/3", "229/2"],
  });
  assert.ok(soonBeside.shown.includes("229/3"));
  assert.ok(soonBeside.shown.includes("229/2"));
  assert.ok(!soonBeside.shown.includes("234/1"));

  const debateQuestion = "May a member debate the question on a motion?";
  const debateHeld = unit("SO 107", "so-107", "The Speaker decides whom to call.");
  const debateOthers = [
    unit("SO 112", "so-112", "Debate must be relevant to the question before the House."),
    unit("SO 319", "so-319", "There is no debate on the question for recommittal."),
    unit("SO 339", "so-339", "There is no debate on the question for the third reading of an imprest supply bill."),
  ];
  const debateOn = await runRoute({
    question: debateQuestion, kind: "procedure", facts: [], action: "debate the question", verb: "debate", object: "question",
    pack: [debateHeld], retrieved: [debateHeld], byCitation: debateOthers, selector: "1", draftLabel: "SO 107",
  });
  assert.ok(!debateOn.shown.includes("SO 112"));
  assert.ok(!debateOn.shown.includes("SO 319"));
  assert.ok(!debateOn.shown.includes("SO 339"));

  const petitionHeld = unit("SO 370", "so-370", "A member may present a petition.");
  const petitionPoint = unit("157/2", "157/2", "A petition relating to a bill before a select committee may be presented.");
  const petitionOn = await runRoute({
    question: "May a member present a petition?", kind: "procedure", facts: [], action: "present a petition", verb: "present", object: "petition",
    pack: [petitionHeld], retrieved: [petitionHeld], byCitation: [petitionPoint], selector: "1", draftLabel: "SO 370",
  });
  assert.ok(!petitionOn.shown.includes("157/2"));

  const debateGeneral = unit("SO 127", "so-127", "The question on a motion is debated.");
  const debateNot = [
    unit("SO 351", "so-351", "There is no debate on that question."),
    unit("12/5", "12/5", "Debate on that question was not the general rule."),
    unit("133/4", "133/4", "There was no debate on the question."),
  ];
  const debateLookup = await runRoute({
    question: "May a member debate the question on a motion?", kind: "procedure", facts: [],
    action: "debate the question", verb: "debate", object: "question",
    pack: [debateGeneral], retrieved: [debateGeneral], byCitation: debateNot, selector: "1", draftLabel: "SO 127",
  });
  assert.ok(debateLookup.shown.includes("SO 127"));
  assert.ok(!debateLookup.shown.includes("SO 351"));
  const debateRetrieved = await runRoute({
    question: "May a member debate the question on a motion?", kind: "procedure", facts: [],
    action: "debate the question", verb: "debate", object: "question",
    pack: [debateGeneral, ...debateNot], retrieved: [debateGeneral, ...debateNot], selector: "1", draftLabel: "SO 127",
  });
  assert.ok(debateRetrieved.shown.includes("SO 127"));
  assert.ok(!debateRetrieved.shown.includes("SO 351"));
  assert.ok(!debateRetrieved.shown.includes("12/5"));
  assert.ok(!debateRetrieved.shown.includes("133/4"));
  assert.ok(!debateLookup.shown.includes("12/5"));
  assert.ok(!debateLookup.shown.includes("133/4"));

  const petitionGeneral = unit("SO 377", "so-377", "A member may present a petition.");
  const petitionOther = unit("156/4", "156/4", "A petition may be presented in a particular case.");
  const petitionLookup = await runRoute({
    question: "May a member present a petition?", kind: "procedure", facts: [],
    action: "present a petition", verb: "present", object: "petition",
    pack: [petitionGeneral], retrieved: [petitionGeneral], byCitation: [petitionOther], selector: "1", draftLabel: "SO 377",
  });
  assert.ok(petitionLookup.shown.includes("SO 377"));
  assert.ok(!petitionLookup.shown.includes("156/4"));
  const petitionRetrieved = await runRoute({
    question: "May a member present a petition?", kind: "procedure", facts: [],
    action: "present a petition", verb: "present", object: "petition",
    pack: [petitionGeneral, petitionOther], retrieved: [petitionGeneral, petitionOther], selector: "1", draftLabel: "SO 377",
  });
  assert.ok(petitionRetrieved.shown.includes("SO 377"));
  assert.ok(!petitionRetrieved.shown.includes("156/4"));

  const privilegeHeld = unit("230/1", "230/1", "A member raises a matter of privilege with the Speaker.");
  const privilegeGeneral = unit("SO 410", "so-410", "A member may raise a matter of privilege.");
  const privilegeLookup = await runRoute({
    question: "May a member raise a matter of privilege with the Speaker?", kind: "procedure", facts: [],
    action: "raise a matter of privilege", verb: "raise", object: "privilege",
    pack: [privilegeHeld], retrieved: [privilegeHeld], byCitation: [privilegeGeneral], selector: "1",
    draftLabels: ["230/1", "SO 410"],
  });
  assert.ok(privilegeLookup.shown.includes("230/1"));
  assert.ok(privilegeLookup.shown.includes("SO 410"));
  const privilegeBoth = await runRoute({
    question: "May a member raise a matter of privilege with the Speaker?", kind: "procedure", facts: [],
    action: "raise a matter of privilege", verb: "raise", object: "privilege",
    pack: [privilegeHeld, privilegeGeneral], retrieved: [privilegeHeld, privilegeGeneral], selector: "1",
    draftLabels: ["230/1", "SO 410"],
  });
  assert.ok(privilegeBoth.shown.includes("230/1"));
  assert.ok(privilegeBoth.shown.includes("SO 410"));
  assert.ok(!privilegeLookup.shown.includes("229/2"));
  assert.ok(!privilegeLookup.shown.includes("229/3"));

  const revokedCompanion = unit("SO 8808 (Revoked)", "s8808", "The order of the day is set out (Revoked).", [SUSPEND_ACT]);
  const revokedBeside = await runRoute({
    question: suspendSitting, kind: "procedure", facts: [], action: "suspend the sitting", verb: "suspend", object: "sitting",
    pack: [revokedCompanion], retrieved: [speakerSuspend], selector: "1", draftLabel: "SO 50",
  });
  assert.ok(revokedBeside.shown.includes("SO 50"));
  assert.ok(!revokedBeside.shown.some((label) => /revoked/i.test(label)));

  const lookupFails = await runRoute({
    question: "During a party vote, may a member vote?", kind: "procedure", facts: [], action: "hold a party vote", verb: "vote", object: "party vote",
    pack: [partyHeld], retrieved: [partyHeld], byCitation: [partyMember], selector: "1", draftLabel: "SO 143",
    searchFails: true,
  });
  assert.ok(lookupFails.shown.includes("SO 143"));
  assert.equal(lookupFails.fallbackCode, "none");

  const companion = unit("SO 8804", "s8804", "The order of the day is set out.", [SUSPEND_ACT]);
  const withCompanion = await runRoute({
    question: suspendSitting, kind: "procedure", facts: [], action: "suspend the sitting", verb: "suspend", object: "sitting",
    pack: [companion], retrieved: [speakerSuspend], selector: "1", draftLabels: ["SO 50", "SO 8804"],
  });
  assert.ok(withCompanion.shown.includes("SO 50"));
  assert.ok(!withCompanion.shown.includes("SO 49"));

  assert.ok(!revokedOn.shown.includes("SO 8812"));
  assert.equal(classifyCiteTarget(
    { sectionId: "s8801", citationLabel: "SO 8801", sectionContent: ADJOURN },
    parseActorPowerQuestion(SUSPEND_QUESTION)!,
  ).reason !== "revoked", true);
});

test("every stored row's decides and actor are the point and actor its own body gives", () => {
  const pack = JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as { sections: Array<{ citation_label: string; content?: string; heading?: string; path?: string[] }> };
  const rulings = JSON.parse(readFileSync(new URL("./fixtures/sr-operative-corpus.json", import.meta.url), "utf8")) as Record<string, string>;
  const bodyOf = new Map<string, string>();
  for (const section of pack.sections) {
    const part = (section.path ?? []).filter((item) => item !== section.citation_label && item !== section.heading).join(" ");
    bodyOf.set(section.citation_label, `${section.heading ?? ""}\n${part}\n${section.content ?? ""}`);
  }
  for (const [label, body] of Object.entries(rulings)) if (!bodyOf.has(label)) bodyOf.set(label, body);
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const row = node as { authority_label?: unknown; unit_text?: unknown; provision_excerpt?: unknown };
    const label = typeof row.authority_label === "string" ? row.authority_label : "";
    const text = typeof row.unit_text === "string" ? row.unit_text : typeof row.provision_excerpt === "string" ? row.provision_excerpt : "";
    if (/^\d+\/\d+$/.test(label) && text.trim() && !bodyOf.has(label)) bodyOf.set(label, text);
    for (const value of Object.values(row)) walk(value);
  };
  for (const name of readdirSync(new URL("./fixtures/", import.meta.url))) {
    if (!name.endsWith(".json") || name === "sr-operative-corpus.json") continue;
    walk(JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")));
  }
  const terms = new Map(inventory.map((entry) => [entry.act_id, entry.terms.map((term) => term.toLowerCase())]));
  const content = (value: string) => value.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 2 && !CLOSED_CLASS.has(word)).map((word) => verbLemma(word));
  const headOf = (actor: string) => actor.toLowerCase().replace(/^(?:the|a|an)\s+/, "").split(/\s+/).pop() ?? "";
  let termDecides = 0;
  let termWithoutAct = 0;
  let badActors = 0;
  let rows = 0;
  for (const [label, list] of Object.entries(authoredProvisions)) {
    const body = bodyOf.get(label) ?? "";
    const have = new Set(content(body));
    for (const row of list) {
      rows += 1;
      const stored = row as { act_id?: string; decides?: string | readonly string[]; actor?: string };
      const named = terms.get(stored.act_id ?? "") ?? [];
      const points = (Array.isArray(stored.decides) ? stored.decides : [stored.decides ?? ""]).map(String);
      const bare = points.filter((point) => named.includes(point.toLowerCase()));
      const longer = points.filter((point) => point.length > 0 && !named.includes(point.toLowerCase()));
      if (bare.length > 0 && longer.length > 0) termWithoutAct += 1;
      termDecides += bare.length;
      const actor = String(stored.actor ?? "");
      if (!actor) continue;
      const head = headOf(actor);
      const verbs = new Set(content(points.join(" ")));
      const namedInBody = head.length > 0 && new RegExp(`\\b${head.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?\\b`, "i").test(body);
      const given = namedInBody && (actAttributions(body).some((item) => {
        const actorHead = item.actor.toLowerCase().split(/\s+/).pop() ?? "";
        if (actorHead !== head) return false;
        const act = verbLemma(item.act.toLowerCase().split(/[^a-z]+/)[0] ?? "");
        return verbs.size === 0 || [...verbs].some((verb) => act.startsWith(verb) || verb.startsWith(act) || act.slice(0, 4) === verb.slice(0, 4));
      }) || new RegExp(`\\b${head.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?\\b[\\s\\S]{0,160}\\b(?:may|must|shall|should|will|${[...verbs].map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "i").test(body));
      if (!given) badActors += 1;
    }
  }
  assert.equal(termWithoutAct, 0, `decides copies an inventory term the body does not decide (${termDecides} term rows, ${termWithoutAct} unsupported)`);
  assert.equal(badActors, 0, `actors the body does not give that act to: ${badActors}; decides still equal to an inventory term: ${termDecides}`);
  const actorGaps = (file: Record<string, readonly { act_id?: string; decides?: string | readonly string[]; actor?: string | readonly string[] }[]>) => {
    let missing = 0;
    let omitted = 0;
    for (const [label, list] of Object.entries(file)) {
      const given = actAttributions(bodyOf.get(label) ?? "");
      for (const row of list) {
        const point = (Array.isArray(row.decides) ? row.decides[0] : row.decides) ?? "";
        const verb = verbLemma(String(point).toLowerCase().split(/[^a-z]+/)[0] ?? "");
        const actors = [...new Set(given.filter((item) => verb && sameAct(item.act, verb)).map((item) => item.actor.toLowerCase()))];
        const stored = String(row.actor ?? "").toLowerCase();
        if (!stored && actors.length > 0) missing += 1;
        if (actors.length > 1 && actors.some((actor) => !stored.includes(actor.split(/\s+/).pop() ?? actor))) omitted += 1;
      }
    }
    return { missing, omitted };
  };
  assert.deepEqual(actorGaps(authoredProvisions as unknown as Record<string, { act_id?: string; decides?: string | readonly string[]; actor?: string | readonly string[] }[]>), { missing: 0, omitted: 0 });
  const cited = Object.fromEntries(Object.entries(provisionData).filter(([label]) => label in authoredProvisions));
  assert.deepEqual(actorGaps(cited as unknown as Record<string, { act_id?: string; decides?: string | readonly string[]; actor?: string | readonly string[] }[]>), { missing: 0, omitted: 0 });
  const noPlanner = { action: null, verb: null, object: null };
  assert.equal(governingLabel("SO 49", "May the House adjourn?"), true);
  assert.equal(governingLabel("SO 49", "In an emergency, may the Speaker adjourn the House?"), false);
  assert.equal(governingLabel("SO 335", "May a member present a certificate for the third reading?"), false);
  assert.equal(governingLabel("SO 336", "When can the Government present a financial veto certificate on a bill, and what does it mean for the third reading?"), true);
  assert.equal(governingLabel("SO 336", "At what stage may the Government present a financial veto certificate about a bill, and what effect does that certificate have on the third reading?"), true);
  assert.equal(governingLabel("192/6", "May questions be put to a member?"), true);
  assert.equal(governingLabel("SO 388", "May questions be put to a member?"), false);
  assert.equal(askedActId(noPlanner, "Can a member nominate a Deputy Speaker?"), askedActId(noPlanner, "appoint a Deputy Speaker"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of Te Whare Māngai?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of their House?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the former Speaker?"), null);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Is a member bound to present a petition?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Is it incumbent upon a member to present a petition?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "What happens if a member is named in the committee of finance?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote may run, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-148" }, noPlanner, "While a personal vote takes place, where may members vote?"), true);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-20" }, noPlanner, "While a personal vote takes place, where may members vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "In a party vote who is over, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-144" }, noPlanner, "In a party vote who is over, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "In a party vote whose outcome is known, may a member vote?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "In a party vote whose result is settled, may a member vote?"), false);
  assert.equal(askedActId(noPlanner, "Later today the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "While the House is in committee, may the presiding officer suspend the proceedings tomorrow?"), null);
  const provision = (label: string) => (authoredProvisions as unknown as Record<string, OperativeProvision[]>)[label];
  assert.equal(provision("SO 148").find((row) => row.act_id === "pa-55")?.actor, "a member");
  assert.equal(provision("199/4")[0]?.actor, "a Minister");
  assert.equal(provision("200/5")[0]?.actor, "a Minister");
  assert.equal(provision("SO 388")[0]?.actor, "a member");
  assert.match(String(provision("SO 53").find((row) => row.act_id === "pa-27")?.actor), /speaker/i);
  assert.match(String(provision("SO 53").find((row) => row.act_id === "pa-27")?.actor), /chairperson/i);
  const authored = authoredProvisions as unknown as Record<string, OperativeProvision[]>;
  const strip = (source: Record<string, OperativeProvision[]>) => Object.fromEntries(Object.entries(source).map(([label, rows]) => [label, rows.map((row) => ({ act_id: row.act_id, deontic: row.deontic }))]));
  const junk = (source: Record<string, OperativeProvision[]>) => Object.fromEntries(Object.entries(source).map(([label, rows]) => [label, rows.map((row) => ({ ...row, decides: "unrelated point", setting: "nowhere in particular", actor: "a stranger" }))]));
  const sources = readOperativeSources();
  const corpus = loadCorpus(sources);
  const batch = buildOfflineReadingBatch(authored, corpus);
  const rowCount = Object.values(authored).reduce((sum, rows) => sum + rows.length, 0);
  assert.equal(batch.format, "offline-body-reading-request");
  assert.equal(batch.requests.length, rowCount);
  assert.equal(new Set(batch.requests.map((request) => request.id)).size, rowCount);
  const sample = batch.requests.find((request) => request.id === "SO 335#0");
  assert.ok(sample);
  assert.equal(sample.act_id, "pa-70");
  const sampleUnit = corpus.get("SO 335");
  assert.equal(sample.body, `${sampleUnit?.part ?? ""}\n${sampleUnit?.text ?? ""}`.trim());
  const sampleDeontic = authored["SO 335"][0].deontic;
  const trial = deriveRow(
    { act_id: sample.act_id, deontic: sampleDeontic, decides: "unrelated point", setting: "nowhere in particular", actor: "a stranger" },
    { id: sample.id, label: sample.label, index: sample.index, act_id: sample.act_id, deontic: sampleDeontic, decides: "what a financial veto certificate must state", actor: "the Government" },
  );
  assert.deepEqual(trial, { act_id: "pa-70", deontic: sampleDeontic, decides: "what a financial veto certificate must state", actor: "the Government" });
  const several = deriveRow(
    { act_id: "pa-27", deontic: "may" },
    { id: "SO 53#0", label: "SO 53", index: 0, act_id: "pa-27", deontic: "may", actor: ["the Speaker", "the chairperson", "the House", "a committee of the whole House"] },
  );
  assert.deepEqual(several.actor, ["the Speaker", "the chairperson", "the House", "a committee of the whole House"]);
  const frozen = loadFrozenBodyReading();
  if (frozen) {
    assert.equal(frozen.format, "offline-body-reading");
    assert.deepEqual(deriveRecord(strip(authored), corpus), authored);
    assert.deepEqual(deriveRecord(junk(authored), corpus), authored);
    assert.deepEqual(assembleProvisionData(deriveRecord(strip(authored), corpus), sources), provisionData);
  }
  assert.deepEqual(assembleProvisionData(authored, sources), provisionData);
  assert.equal(governingLabel("SO 26", "Once the office of Speaker is vacant and a Speaker has been elected, may the House adjourn?"), true);
  assert.equal(governingLabel("SO 26", "If the office of Speaker has fallen vacant and the House has elected a Speaker, may the House adjourn?"), true);
  assert.equal(governingLabel("SO 26", "If the office of Speaker is vacant and the House elects a Speaker, may the House adjourn?"), true);
  assert.equal(governingLabel("SO 26", "After electing a Speaker, may the House adjourn?"), false);
  assert.equal(governingLabel("SO 336", "May a member present a certificate for the third reading?"), true);
  assert.equal(governingLabel("SO 335", "May a member present a certificate for the third reading?"), false);
  assert.equal(governingLabel("SO 53", "When the House is in committee, may the chairperson interrupt the business?"), true);
  assert.equal(governingLabel("SO 52", "When the House is in committee, may the chairperson interrupt the business?"), true);
  assert.equal(governingLabel("199/4", "In the Estimates debate, must the Speaker give an answer?"), false);
  assert.equal(governingLabel("200/5", "In the Estimates debate, must the Speaker give an answer?"), false);
  assert.equal(askedActId(noPlanner, "Can a member propose a Deputy Speaker?"), askedActId(noPlanner, "appoint a Deputy Speaker"));
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Is it a member's duty to present a petition?"), true);
  assert.equal(unitGovernsAskedAct({ citationLabel: "156/4" }, noPlanner, "Is a member compelled to present a petition?"), true);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of my House?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of Te Whare Māngai o Aotearoa?"), askedActId(noPlanner, "cast a vote"));
  assert.equal(unitGovernsAskedAct({ sectionId: "so-93" }, noPlanner, "What happens if a member is named in the committee for finance?"), false);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-143" }, noPlanner, "In a party vote whose tally is final, may a member vote?"), false);
  assert.equal(askedActId(noPlanner, "While the House is in committee, may the presiding officer suspend the proceedings if the vote is tomorrow?"), askedActId(noPlanner, "suspend the proceedings of the committee"));
  assert.equal(askedActId(noPlanner, "Assuming the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "While the House ought to be in committee, may the presiding officer suspend the proceedings?"), null);
  const vacancy = "If there is a vacancy in the office of Speaker and a Speaker has been elected, may the House adjourn?";
  assert.equal(askedActId(noPlanner, vacancy), askedActId(noPlanner, "adjourn the House"));
  assert.notEqual(askedActId(noPlanner, vacancy), askedActId(noPlanner, "elect the Speaker"));
  assert.equal(governingLabel("SO 26", vacancy), true);
  assert.equal(governingLabel("SO 23", vacancy), false);
  assert.equal(governingLabel("SO 49", vacancy), false);
  assert.equal(governingLabel("SO 13", vacancy), false);
  assert.equal(governingLabel("74/2", "May a member vote?"), false);
  const duringPartyVote = "During a party vote, may a member vote?";
  assert.equal(governingLabel("SO 143", duringPartyVote), true);
  assert.equal(governingLabel("SO 144", duringPartyVote), true);
  assert.equal(governingLabel("SO 142", duringPartyVote), false);
  assert.equal(governingLabel("71/1", duringPartyVote), false);
  assert.equal(governingLabel("72/1", duringPartyVote), false);
  assert.equal(governingLabel("185/2", "May a member ask a committee chairperson whether submissions have been called for?"), true);
  assert.equal(governingLabel("194/7", "May the Speaker call a member to speak?"), true);
  assert.equal(governingLabel("SO 148", "In a party vote the count of which is final, may a member vote?"), false);
  assert.equal(governingLabel("SO 148", "In a personal vote the bells of which are over, where may members vote?"), true);
  assert.equal(governingLabel("SO 148", "While a personal vote is capable of running, where may members vote?"), false);
  assert.equal(governingLabel("SO 148", "While a personal vote is liable to take place, where may members vote?"), false);
  assert.equal(governingLabel("SO 148", "While a personal vote has started, where may members vote?"), true);
  assert.equal(governingLabel("SO 148", "While a personal vote is being carried out, where may members vote?"), true);
  assert.equal(governingLabel("SO 148", "While a personal vote is occurring, where may members vote?"), true);
  assert.equal(askedActId(noPlanner, "Once the House is in committee, may the presiding officer suspend the proceedings?"), askedActId(noPlanner, "suspend the proceedings of the committee"));
  assert.equal(governingLabel("SO 178", "Once the House is in committee, may the presiding officer suspend the proceedings?"), true);
  assert.equal(askedActId(noPlanner, "Were the House in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(governingLabel("SO 178", "Were the House in committee, may the presiding officer suspend the proceedings?"), false);
  assert.equal(askedActId(noPlanner, "While the House is in committee, may the presiding officer suspend the proceedings should the vote be tomorrow?"), askedActId(noPlanner, "suspend the proceedings of the committee"));
  assert.equal(governingLabel("SO 178", "While the House is in committee, may the presiding officer suspend the proceedings should the vote be tomorrow?"), true);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker with Canada?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker attached to Canada?"), null);
  assert.equal(governingLabel("156/4", "Is it expected of a member to present a petition?"), true);
  assert.equal(askedActId(noPlanner, "Is the naming of a Deputy Speaker possible?"), askedActId(noPlanner, "appoint a Deputy Speaker"));
  assert.equal(governingLabel("SO 27", "Is the naming of a Deputy Speaker possible?"), true);
  assert.notEqual(askedActId(noPlanner, "Can a member put a question to a Minister?"), askedActId(noPlanner, "put the question"));
  assert.equal(governingLabel("199/4", "In the Estimates debate, must the Clerk give an answer?"), false);
  assert.equal(governingLabel("200/5", "In the Estimates debate, must the Clerk give an answer?"), false);
  assert.equal(governingLabel("199/4", "In the Estimates debate, must a Minister give an answer?"), true);
  assert.equal(governingLabel("200/5", "In the Estimates debate, must a Minister give an answer?"), true);
  assert.equal(governingLabel("199/4", "In the Estimates debate, must the chairperson give an answer?"), false);
  assert.equal(governingLabel("200/5", "In the Estimates debate, must the chairperson give an answer?"), false);
  assert.equal(governingLabel("156/4", "Is a member expected to present a petition?"), true);
  assert.equal(governingLabel("156/4", "Is a member at liberty to present a petition?"), false);
  assert.equal(askedActId(noPlanner, "May a member put forward a Deputy Speaker?"), askedActId(noPlanner, "appoint a Deputy Speaker"));
  assert.equal(governingLabel("SO 27", "Is a proposal for a Deputy Speaker possible?"), true);
  assert.equal(governingLabel("SO 13", "Can a member name a Deputy Speaker?"), false);
  assert.equal(governingLabel("SO 26", "Can a member name a Deputy Speaker?"), false);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker of your House?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker for Canada?"), null);
  assert.equal(askedActId(noPlanner, "May a member vote in the election of the Speaker belonging to Canada?"), null);
  assert.equal(governingLabel("SO 148", "While a personal vote has begun, where may members vote?"), true);
  assert.equal(governingLabel("SO 143", "In a party vote having concluded, may a member vote?"), false);
  assert.equal(governingLabel("SO 144", "In a party vote whose count is final, may a member vote?"), false);
  assert.equal(governingLabel("SO 148", "In a party vote whose count is final, may a member vote?"), false);
  assert.equal(governingLabel("SO 143", "In a party vote the tally of which is final, may a member vote?"), false);
  assert.equal(governingLabel("SO 148", "In a personal vote whose bells are over, where may members vote?"), true);
  assert.equal(governingLabel("SO 148", "While a personal vote could take place, where may members vote?"), false);
  assert.equal(governingLabel("SO 20", "While a personal vote could take place, where may members vote?"), false);
  assert.equal(governingLabel("SO 148", "While a personal vote is able to run, where may members vote?"), false);
  assert.equal(askedActId(noPlanner, "If the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "Provided that the House is in committee, may the presiding officer suspend the proceedings?"), null);
  assert.equal(askedActId(noPlanner, "While the House may be in committee, may the presiding officer suspend the proceedings?"), null);
  function governingLabel(label: string, question: string) {
    return unitGovernsAskedAct({ citationLabel: label, sectionId: label.toLowerCase().replaceAll(" ", "-") }, noPlanner, question);
  }
  const occurring = analyzeClause("While a personal vote is occurring");
  const bells = analyzeClause("the bells of which are over");
  const office = analyzeClause("Is the naming of a Deputy Speaker possible?");
  assert.ok(occurring.complement !== undefined);
  assert.equal(bells.complement?.role, "other");
  assert.equal(office.complement?.role, "office");
});

test("each remaining grammatical check follows the analyzeClause field it reads", () => {
  const noPlanner = { action: null, verb: null, object: null };
  const governs = (label: string, question: string) => unitGovernsAskedAct(
    { citationLabel: label, sectionId: label.toLowerCase().replaceAll(" ", "-") },
    noPlanner,
    question,
  );
  const fieldChanges = (name: string, question: string, alter: (reading: ClauseAnalysis) => ClauseAnalysis, decide: (question: string) => unknown) => {
    const before = decide(question);
    setClauseReading((_text, reading) => alter(reading));
    let after: unknown;
    try {
      after = decide(question);
    } finally {
      setClauseReading(null);
    }
    assert.equal(before, after, `${name} still follows analyzeClause`);
  };
  fieldChanges("occurringNow", "In a party vote which is over, may a member vote?", (reading) => ({
    ...reading,
    circumstance: reading.circumstance ? { ...reading.circumstance, occurringNow: true } : reading.circumstance,
  }), (question) => governs("SO 143", question));
});

test("selector-on resolution and the recovery decision do not match raw text", () => {
  const identity = readFileSync(new URL("../lib/ai/act-identity.ts", import.meta.url), "utf8");
  const structured = readFileSync(new URL("../lib/ai/structured-authority.ts", import.meta.url), "utf8");
  const names = ["governingCitations", "provisionGovernsAskedAct", "selectorAskedAct", "selectorAskedActs", "actFromReading", "selectorAliases", "selectorWords", "termHead", "covered", "placedInCommitteeNow", "pointsMatch", "furtherMatter", "sharedWord", "holdsTogether", "sameCondition", "placesRestriction", "performerAllows", "conductClosed", "rowEligible", "rowDecidesAskedAct", "decisionWords", "fieldWords", "near", "splitTerm", "termBare", "joinPhrases", "isKindOf", "phrasesOf"];
  const grammatical = new Set(["whether", "when", "where", "follows", "content", "whole", "other", "active", "passive", "possibility", "obligation", "actual", "prospective", "affirmative", "negative", "occurrence", "phase", "state", "result", "body", "recipient", "further", "modifier", "true", "false", "null", "undefined", "past", "present", "future", "with", "from", "that", "this", "have", "these", "those", "each", "every", "their", "string", "number", "boolean", "object", "circumstances", "none", "permission", "prohibition", "general", "nominal", "positive", "infinitive", "gerund", "main", "even", "though", "once", "does", "were", "there", "whose", "which", "whereof", "about", "although", "before", "without", "while", "whom", "during", "after", "until", "unless", "cannot", "whilst", "whenever", "except", "provided", "providing", "supposing", "assuming", "what", "following", "being", "been", "manner", "nsubj", "nsubjpass", "dobj", "attr", "expl", "xcomp", "ccomp", "prep", "pobj", "pcomp", "aux", "auxpass", "amod", "compound", "advmod", "advcl", "relcl", "acomp", "mark", "conj", "poss", "nummod", "nmod", "punct", "neg", "appos", "prt", "acl", "npadvmod", "oprd", "numeral", "adjective", "possessive", "existential", "must", "shall", "should", "ought", "will", "would", "could", "might", "expect", "oblige", "require", "bind", "compel", "need", "duty", "incumbent", "able", "possible", "permit", "allow", "liberty", "conclude", "cease", "complete", "close", "fail", "approach", "despite", "stop", "down", "into", "leave", "end", "tion", "sion", "ment", "behalf", "acted", "performs", "agent"]);
  const literals = (source: string) => {
    const found: string[] = [];
    let index = 0;
    while (index < source.length) {
      const char = source[index] ?? "";
      if (char === "/" && source[index + 1] === "/") {
        index = source.indexOf("\n", index);
        if (index < 0) break;
        continue;
      }
      if (char === "/" && source[index + 1] === "*") {
        index = source.indexOf("*/", index + 2);
        if (index < 0) break;
        index += 2;
        continue;
      }
      if (char === "'" || char === "\"" || char === "`") {
        const quote = char;
        let cursor = index + 1;
        let body = "";
        while (cursor < source.length && source[cursor] !== quote) {
          if (source[cursor] === "\\") {
            body += source[cursor + 1] ?? "";
            cursor += 2;
            continue;
          }
          if (quote === "`" && source[cursor] === "$" && source[cursor + 1] === "{") {
            let depth = 1;
            cursor += 2;
            while (cursor < source.length && depth > 0) {
              if (source[cursor] === "{") depth += 1;
              else if (source[cursor] === "}") depth -= 1;
              cursor += 1;
            }
            continue;
          }
          body += source[cursor] ?? "";
          cursor += 1;
        }
        found.push(body);
        index = cursor + 1;
        continue;
      }
      const predecessor = source[index - 1] ?? "";
      const lead = source.slice(Math.max(0, index - 6), index);
      if (char === "/" && source[index + 1] !== "/" && source[index + 1] !== "*" && (/[\s=(,]/.test(predecessor) || lead === "return")) {
        assert.equal(false, true, "regex literal");
      }
      index += 1;
    }
    return found;
  };
  const wordsOf = (body: string) => [...body.matchAll(/[a-z]{4,}/g)].map((item) => item[0] ?? "");
  const occurrence = ["happening", "proceeding", "continuing", "place", "underway", "ongoing", "occur", "running", "run", "progress", "session", "course", "way"];
  const catchesOccurrence = (body: string, where: string) => {
    for (const word of occurrence) if (new RegExp(`\\b${word}\\b`).test(body)) assert.equal(false, true, `${where} ${word}`);
  };
  const knownFile = (body: string) => ["procedural-act-inventory.json", "structured-authority.json", "question-dependencies.json", "ordinary-complement.json", "role-markers.json", "inflections.json", "nominal-forms.json", "office-links.json", "responsibility.json", "procedural-actors.json", "forum-places.json"].some((name) => body === name || body.endsWith(`/${name}`));
  if (structured.includes("fromCharCode") || structured.includes("fromCodePoint") || identity.includes("fromCodePoint")) assert.equal(false, true, "character codes");
  for (const body of literals(structured)) {
    if (knownFile(body)) continue;
    if (body.includes(".")) assert.equal(false, true, "quoted dot");
    if (body.includes(":") || body.includes("/")) continue;
    catchesOccurrence(body, "structured");
    for (const word of wordsOf(body)) {
      if (grammatical.has(word)) continue;
      assert.equal(false, true, `structured ${word}`);
    }
  }
  const bodyOf = (source: string, name: string) => {
    const start = source.indexOf(`function ${name}`);
    if (start < 0) return "";
    const open = source.indexOf("{", start);
    let depth = 0;
    for (let cursor = open; cursor < source.length; cursor += 1) {
      const char = source[cursor];
      if (char === "{") depth += 1;
      else if (char === "}") {
        depth -= 1;
        if (depth === 0) return source.slice(start, cursor + 1);
      }
    }
    return source.slice(start);
  };
  for (const name of names) {
    for (const literal of literals(bodyOf(identity, name))) {
      if (literal.includes(".") || literal.includes(":") || literal.includes("/")) continue;
      catchesOccurrence(literal, name);
      for (const word of wordsOf(literal)) assert.equal(grammatical.has(word), true, `${name} ${word}`);
    }
  }
});
