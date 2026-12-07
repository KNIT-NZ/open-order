// Head-noun withholding: a body or office that only shares the grantee's head noun is not the grantee.
// Pins three parts of the rule: the act-actor key and cover check, the cite-target grantee cover check, and the
// holder check for office heads. Every label is synthetic (SO 995(1)); bodies and questions are invented.
// No provider, database or network call is made.
import test from "node:test";
import assert from "node:assert/strict";
import { actAttributions, unitGivesActToOtherActor } from "../lib/ai/act-actor";
import { classifyCiteTarget, parseActorPowerQuestion, type CiteTargetUnit } from "../lib/ai/cite-target";
import { granteeHeadMatches, granteeHolder } from "../lib/procedural-mechanisms.js";
import { answerDraft, askRoute, authority } from "./answer-route-harness";

const LABEL = "SO 995(1)";
const BOARD_GRANT = "The Management Board may set the order of business for a sitting day.";
const BOARD_GRANT_CAN = "The Management Board can set the order of business for a sitting day.";
const MINISTER_GRANT = "The Minister can adjourn the meeting to a later time.";
const WHIP_LIST_GRANT = "The House, the Clerk or the Government whip may set the order of business for a sitting day.";

function unit(content: string): CiteTargetUnit & ReturnType<typeof authority> {
  return { ...authority(LABEL, "syn-head-noun"), heading: "Granted power", sectionContent: content };
}

async function ask(question: string, grant: string) {
  const draft = answerDraft([["Bottom line", [grant.replace(/\.$/, "") + " [" + LABEL + "]."]]]);
  const { done } = await askRoute({ question, draft, authorities: [unit(grant)] });
  const listed = ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((entry) => entry.citationLabel);
  return { fallbackCode: String(done.fallbackCode ?? "none"), answerState: done.answerState, listed };
}

const read = (text: string) => actAttributions(text).map((item) => item.actor + ":" + item.act);

// Act-actor key and cover check.

test("act-actor: the actor key keeps every modifier, so two boards are two actors", () => {
  assert.deepEqual(read("Can the standards board set the order of business?"), ["standards board:set"]);
  assert.deepEqual(read(BOARD_GRANT), ["management board:set"]);
  assert.equal(unitGivesActToOtherActor("Can the standards board set the order of business?", BOARD_GRANT), true);
  assert.equal(unitGivesActToOtherActor("Shall the standards board set the order of business?", BOARD_GRANT_CAN), true);
});

test("act-actor: two named committees with the same head are two actors", () => {
  assert.equal(unitGivesActToOtherActor("Can the Business Committee set the order of business?", "The select committee may set the order of business for a sitting day."), true);
  assert.equal(unitGivesActToOtherActor("Can the Business Committee set the order of business?", "The Business Committee may set the order of business for a sitting day."), false);
});

test("act-actor: a compound head stays in the key, so a bare committee is not the House committee", () => {
  assert.deepEqual(read("The House committee may set the order of business for a sitting day."), ["house committee:set"]);
  assert.equal(unitGivesActToOtherActor("Can the committee set the order of business?", "The House committee may set the order of business for a sitting day."), true);
});

test("act-actor: a bare grantee head still covers a modified ask of the same head", () => {
  assert.equal(unitGivesActToOtherActor("Can the standards board set the order of business?", "The board may set the order of business for a sitting day."), false);
  assert.equal(unitGivesActToOtherActor("Can the review panel set the order of business?", "The panel may set the order of business for a sitting day."), false);
});

test("act-actor: a have-power question is read as the act after power to", () => {
  assert.deepEqual(read("Does the Associate Minister have power to adjourn the meeting?"), ["associate minister:adjourn"]);
  assert.equal(unitGivesActToOtherActor("Does the Associate Minister have power to adjourn the meeting?", MINISTER_GRANT), true);
  assert.equal(unitGivesActToOtherActor("Does the Minister have power to adjourn the meeting?", MINISTER_GRANT), false);
});

test("act-actor: a unit that has the power to act gives that act to its holder", () => {
  const given = "The Privileges Committee has the power to send for persons and papers.";
  assert.deepEqual(read(given), ["privileges committee:send"]);
  assert.equal(unitGivesActToOtherActor("Can the select committee send for persons and papers?", given), true);
  assert.equal(unitGivesActToOtherActor("Can the Privileges Committee send for persons and papers?", given), false);
});

test("route: a head-noun-only body is withheld on a non-actor-power shape", async () => {
  const result = await ask("Shall the standards board set the order of business?", BOARD_GRANT_CAN);
  assert.equal(result.fallbackCode, "no_authority_selected");
  assert.deepEqual(result.listed, []);
});

test("route: an associate office asked in the have-power shape is withheld when only the office holder is granted", async () => {
  const result = await ask("Does the Associate Minister have power to adjourn the meeting?", MINISTER_GRANT);
  assert.equal(result.fallbackCode, "no_authority_selected");
  assert.deepEqual(result.listed, []);
});

// Cite-target grantee cover check.

test("cite-target: a grantee that only shares the head noun is not a grantee match", () => {
  const act = parseActorPowerQuestion("Can the standards board set the order of business?");
  assert.ok(act);
  const result = classifyCiteTarget(unit(BOARD_GRANT), act);
  assert.equal(result.class, "conferring");
  assert.equal(result.granteeMatch, false);
});

test("cite-target: the named grantee and a bare grantee head still match", () => {
  const exact = parseActorPowerQuestion("Can the Management Board set the order of business?");
  assert.ok(exact);
  assert.equal(classifyCiteTarget(unit(BOARD_GRANT), exact).granteeMatch, true);
  const bare = parseActorPowerQuestion("Can the review panel set the order of business?");
  assert.ok(bare);
  assert.equal(classifyCiteTarget(unit("The panel may set the order of business for a sitting day."), bare).granteeMatch, true);
});

test("cite-target: an office-modified grantee does not match a different office of the same head", () => {
  const act = parseActorPowerQuestion("Can the Associate Minister adjourn the meeting?");
  assert.ok(act);
  assert.equal(classifyCiteTarget(unit("The Deputy Minister can adjourn the meeting to a later time."), act).granteeMatch, false);
});

test("route: a head-noun-only body asked in the can shape is served partial, not supported", async () => {
  const result = await ask("Can the standards board set the order of business?", BOARD_GRANT);
  assert.equal(result.fallbackCode, "none");
  assert.equal(result.answerState, "partial");
  assert.deepEqual(result.listed, [LABEL]);
});

test("route: the named grantee is still served supported", async () => {
  const result = await ask("Can the Management Board set the order of business?", BOARD_GRANT);
  assert.equal(result.fallbackCode, "none");
  assert.equal(result.answerState, "supported");
  assert.deepEqual(result.listed, [LABEL]);
});

// Holder check for office heads.

test("holder: an office head with a different body word is not the asked office", () => {
  assert.equal(granteeHeadMatches({ head: "whip", pre: ["government"] }, { head: "whip", pre: ["opposition"] }), false);
  assert.equal(granteeHeadMatches({ head: "whip", pre: ["government"] }, { head: "whip", pre: ["government"] }), true);
  assert.equal(granteeHeadMatches({ head: "speaker", pre: [] }, { head: "speaker", pre: [] }), true);
});

test("holder: the Opposition whip is not the holder of a Government whip grant", () => {
  assert.equal(granteeHolder(WHIP_LIST_GRANT, "Can the Opposition whip set the order of business?", LABEL), "other-holder");
  assert.equal(granteeHolder("The Government whip may set the order of business for a sitting day.", "Can the Opposition whip set the order of business?", LABEL), "other-holder");
  assert.equal(granteeHolder("The Government whip may set the order of business for a sitting day.", "Can the Government whip set the order of business?", LABEL), "holder");
});

test("route: the Opposition whip is withheld when the unit grants the Government whip", async () => {
  const result = await ask("Can the Opposition whip set the order of business?", WHIP_LIST_GRANT);
  assert.equal(result.fallbackCode, "no_authority_selected");
  assert.deepEqual(result.listed, []);
});
