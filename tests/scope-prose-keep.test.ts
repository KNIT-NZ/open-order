// Synthetic scratchpad lines only. No provider, database, or network call is made.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { Q04_INSTRUCTION_LINES } from "../lib/p807cq/q04-instructions";
import {
  SCOPE_PROSE_KEEP_ENV,
  extractPart3Answer,
  scopeProseKeepFromEnv,
  scopeProseLineKept,
  stripPartScratchpad,
} from "../lib/p807cq/q04-prompt";
import { QUOTE, askRoute, authority } from "./answer-route-harness";

/** Line test and joiner from 4b55d1763ebbefaeea5f939b8b6c0ceab7b26134. */
function stripPartScratchpadAtBase(text: string): string {
  const scratchpadLine = /^\s*(?:part\s+[12]\s*,|part\s+3\s*,\s*answer\b|condition\s+\d+\s*:|placement\s+question_conditions\b|question-act\s+|scope\s+|sweep\s+)/i;
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !scratchpadLine.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const DIFFERENT_ACT = "SCOPE <Speaker ruling label>: source ACTOR <...> | ACTION <...> | OBJECT <...> | PROCEEDING <...> || different act | condition the ruling attaches: none";
const UNKNOWN_ACT = "SCOPE <Speaker ruling label>: source ACTOR <...> | ACTION <...> | OBJECT <...> | PROCEEDING <...> || ACTOR match <yes or no> | ACTION match <yes or no> || <same act or different act; if the words differ and you write same act, add one clause why they are the same act in substance> | condition the ruling attaches: <the condition, or none>";
const SPEAKER_RULING = "SCOPE Speaker ruling 4/8: source ACTOR the Speaker | ACTION order | OBJECT a seat | PROCEEDING debate || different act | condition the ruling attaches: none";
const CHAMBER = "Scope of the sitting is in the Chamber.";

const PROSE = [
  CHAMBER,
  `   ${CHAMBER}`,
  ` ${CHAMBER}`,
  `${CHAMBER} `,
  "Scope of the sitting is in the Chamber [SO 1].",
  "Scope of the sitting is in the Chamber [Speaker ruling 20/1].",
  "Scope of the sitting, once called, is in the Chamber.",
  "Scope of the sitting; the House is seated.",
  "Scope of the rule: the sitting may be suspended.",
  "Scope of the decision-making Chamber is wide.",
  "Scope of the \"sitting\" is in the Chamber.",
  "Scope of the sitting... is in the Chamber.",
  "Scope of the M\u0101ori Affairs debate is in the Chamber.",
  "Scope Of the sitting is in the Chamber.",
  "SCOPE of the sitting is in the Chamber.",
  "scope of the sitting is in the Chamber.",
  "Scope of the division is 2/3 of the House.",
  "Scope 2/3 of the House agrees.",
  "Scope 2/3 of the House agrees [SO 1].",
  "Scope of the rule allows any member to object [SO 1].",
  "Scope Parliament applies [SO 1].",
  "Scope of the rule allows any member to object [SO 9001].",
  "Scope Parliament applies [SO 9001].",
  "Scope 3 members may object [SO 9001].",
  "Scope of the sitting is in the Chamber [SO 9001]. The scope of the debate is narrow.",
  "Scope of the ruling is narrow [SO 9001]. Scope of the sitting is in the Chamber [SO 9001].",
  "Scope and purpose of the Standing Order differ [SO 9001].",
  "Scope rulings on this point are few [SO 9001].",
  "Scope is limited to the Chamber [SO 9001].",
  "Scope matters when a Speaker ruling is cited [SO 9001].",
  "Scope series remains open [SO 9001].",
  "Scope covers the action and the object of the motion [SO 9001].",
  "Scope is narrow; the rule still applies [SO 9001].",
  "Scope is narrow. The rule applies [SO 9001].",
  "Scope of this Standing Order is narrow [SO 9001].",
  "Scope differs between committees [SO 9001].",
  "Scope is about the committee [SO 9001].",
  "Scope is the subject of the debate [SO 9001].",
  "Scope is a matter for the committee [SO 9001].",
  "Scope of the ruling is limited to the Chamber [SO 9001].",
  "Scope of the sitting is about the committee [SO 9001].",
  "Scope of the ruling is between committees [SO 9001].",
  "Scope of the ruling is during the debate [SO 9001].",
  "Scope of the ruling is restricted to the debate [SO 9001].",
  "Scope of the ruling is within the debate [SO 9001].",
  "Scope of the ruling is in the Chamber [SO 9001].",
  "Scope of the ruling covers the debate [SO 9001].",
  "Scope of the ruling concerns the committee [SO 9001].",
  "Scope of the debate is the subject of the sitting [SO 9001].",
  "Scope of the ruling is on the committee [SO 9001].",
  "Scope of the ruling is in Parliament [SO 9001].",
  "Scope of the ruling is in the House of Representatives [SO 9001].",
  "Scope of the ruling is during question time [SO 9001].",
  "Scope of the ruling is during the second reading [SO 9001].",
  "Scope of the ruling is within the select committee [SO 9001].",
  "Scope of the ruling is at the committee [SO 9001].",
  "Scope of the ruling is under this standing order [SO 9001].",
  "Scope of the ruling is about the motion [SO 9001].",
  "Scope of the ruling is on the floor [SO 9001].",
  "Scope of the ruling is in the lobby [SO 9001].",
  "Scope of the ruling is limited to question time [SO 9001].",
  "Scope of the ruling is limited to the adjournment [SO 9001].",
  "Scope of the ruling is broad across Parliament [SO 9001].",
  "Scope of the ruling covers the motion [SO 9001].",
  "Scope of the ruling concerns the House [SO 9001].",
  "Scope of the debate is the subject of the sitting [SO 9001].",
  "Scope of the ruling is in the committee's lobby [SO 9001].",
  "Scope of the ruling is in the committee\u2019s lobby [SO 9001].",
  "Scope of the ruling is during the committee's sitting [SO 9001].",
  "Scope of the ruling is about the House's procedure [SO 9001].",
  "Scope of the ruling is the matter of the debate [SO 9001].",
  "Scope of the ruling is the question of the sitting [SO 9001].",
  "Scope of the ruling is a subject of the sitting [SO 9001].",
  "Scope of the ruling is about the bill [SO 9001].",
  "Scope of the ruling is about the amendment [SO 9001].",
  "Scope of the ruling is about petitions [SO 9001].",
  "Scope of the ruling is about the Speaker [SO 9001].",
  "Scope of the ruling is about supply [SO 9001].",
  "Scope of the ruling is about urgency [SO 9001].",
  "Scope of the ruling is about the House [SO 9001].",
  "Scope of the ruling is in the House [SO 9001].",
  "Scope of the ruling is in the urgent debate [SO 9001].",
  "Scope of the ruling is in the next sitting [SO 9001].",
  "Scope of the ruling is in the early sitting [SO 9001].",
  "Scope of the ruling is in the late sitting [SO 9001].",
  "Scope of the ruling is in the morning sitting [SO 9001].",
  "Scope of the ruling is in the weekend sitting [SO 9001].",
  "Scope of the ruling is in the daytime sitting [SO 9001].",
  "Scope of the ruling is in the overnight sitting [SO 9001].",
  "Scope of the ruling is in the lunchtime sitting [SO 9001].",
  "Scope of the ruling is in the winter sitting [SO 9001].",
  "Scope of the ruling is in the summer sitting [SO 9001].",
  "Scope of the ruling is in the recess sitting [SO 9001].",
  "Scope of the ruling is in the twilight sitting [SO 9001].",
  "Scope of the ruling is in the dawn sitting [SO 9001].",
  "Scope of the ruling is in the dusk sitting [SO 9001].",
  "Scope of the ruling is in the sunrise sitting [SO 9001].",
  "Scope of the ruling is in the sunset sitting [SO 9001].",
  "Scope of the ruling is in the breakfast sitting [SO 9001].",
  "Scope of the ruling is in the lunch sitting [SO 9001].",
  "Scope of the ruling is in the supper sitting [SO 9001].",
  "Scope of the ruling is in the dinner sitting [SO 9001].",
  "Scope of the ruling encompasses the debate [SO 9001].",
  "Scope of the ruling embraces the debate [SO 9001].",
  "Scope of the ruling is confined to the debate [SO 9001].",
  "Scope of the ruling lies with the debate [SO 9001].",
  "Scope of the ruling rests with the House [SO 9001].",
  "Scope of the ruling permits any member to object [SO 9001].",
  "Scope of the ruling extends to the debate [SO 9001].",
  "Scope of the ruling reaches the debate [SO 9001].",
  "Scope of the ruling governs the debate [SO 9001].",
  "Scope of the ruling includes the debate [SO 9001].",
  "Scope of the ruling spans the debate [SO 9001].",
  "Scope of the ruling sits in the debate [SO 9001].",
  "Scope of the ruling lies in the debate [SO 9001].",
  "Scope of the ruling falls within the debate [SO 9001].",
  "Scope of the ruling measures the debate [SO 9001].",
  "Scope of the ruling occupies the debate [SO 9001].",
  "Scope of the ruling comprises the debate [SO 9001].",
  "Scope of the ruling fills the debate [SO 9001].",
  "Scope of the ruling holds the debate [SO 9001].",
  "Scope of the ruling limits the debate [SO 9001].",
  "Scope of the ruling runs to the debate [SO 9001].",
  "Scope of the ruling is bounded by the debate [SO 9001].",
  "Scope of the ruling is contained in the debate [SO 9001].",
  "Scope of the ruling is placed in the debate [SO 9001].",
  "Scope of the ruling is based in the debate [SO 9001].",
  "Scope of the ruling is situated in the debate [SO 9001].",
  "Scope of the ruling is centred on the debate [SO 9001].",
  "Scope of the ruling is focused on the debate [SO 9001].",
  "Scope of the ruling is housed in the debate [SO 9001].",
  "Scope of the ruling restricts the debate [SO 9001].",
  "Scope of the ruling is about taxes [SO 9001].",
  "Scope of the ruling is in the oral questions [SO 9001].",
  "Scope of the ruling is during oral questions [SO 9001].",
  "Scope of the ruling is in the committee of the whole House [SO 9001].",
  "Scope of the ruling is in the Speaker's office [SO 9001].",
  "Scope of the ruling is in the debating chamber [SO 9001].",
  "Scope of the ruling is in the public gallery [SO 9001].",
  "Scope of the ruling is in committee stage [SO 9001].",
  "Scope of the ruling is about the oral questions [SO 9001].",
  "Scope of the ruling is about committee stage [SO 9001].",
  "Scope of the ruling is about the debating chamber [SO 9001].",
];

const LABEL_LINES = [
  DIFFERENT_ACT,
  UNKNOWN_ACT,
  SPEAKER_RULING,
  "SCOPE [Speaker ruling 20/1]: source ACTOR the member | ACTION move | OBJECT the motion | PROCEEDING question time || ACTOR match yes | ACTION match no || different act | condition the ruling attaches: leave",
  "SCOPE Speaker ruling 20/1: source ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING debate || same act | condition the ruling attaches: leave of the House",
  "SCOPE [Speaker ruling 20/1]: same act",
  `   ${SPEAKER_RULING}`,
  SPEAKER_RULING.toLowerCase(),
  "SCOPE placemat: none",
  "SCOPE other: the sitting may be suspended",
  "SCOPE custom: source ACTOR the House | ACTION suspend",
  "SCOPE custom: PROCEEDING debate | OBJECT the sitting | ACTION suspend | source ACTOR the House",
  "SCOPE (Speaker ruling 20/1): different act",
  "SCOPE {Speaker ruling 20/1}: different act",
  "SCOPE **Speaker ruling 20/1**: same act",
  "SCOPE [Speaker ruling 20/1: different act",
  "SCOPE Speaker-ruling 20/1: different act",
  "SCOPE S.R. 20/1: different act",
  "SCOPE Sp. ruling 4/8: different act",
  "SCOPE SO 85: applies",
  "SCOPE Standing Order 85: applies",
  "SCOPE [SO 1]: whole",
  "SCOPE 20/1",
  "SCOPE 4/8: different act",
  "SCOPE \uFF3BSpeaker ruling 20/1\uFF3D\uFF1A different act",
  "SCOPE Speaker ruling 20/1\uFF1A source ACTOR the Speaker | ACTION order | OBJECT a seat | PROCEEDING debate",
  "SCOPE",
  "SCOPE ",
  "   SCOPE",
  "Scope",
  "Scope custom label same act.",
  "Scope same act.",
  "Scope different act.",
  "Scope the ruling different act.",
  "SCOPE ACTOR the House ACTION order OBJECT a seat PROCEEDING debate",
  "SCOPE 20/1: the sitting is the Chamber.",
  "Scope of the source ACTOR is the member | ACTION suspend | OBJECT the sitting | PROCEEDING debate.",
  "Scope of the sitting is the Chamber | the gallery.",
  "SCOPE Speaker ruling 20/1 applies",
  "SCOPE Standing Order 85 applies",
  "SCOPE SO 85 applies",
  "scope source actor the house action order object a seat proceeding debate",
  "SCOPE of custom source ACTOR the House ACTION suspend OBJECT the sitting PROCEEDING debate",
  "SCOPE verdict for this ruling",
  "Scope note for the draft.",
  "Scope 20/1 is cited.",
  "Scope of ruling 20/1 is the Chamber.",
  "SCOPE 20/1 - the House may suspend the sitting when the Speaker so decides.",
  "SCOPE of 20/1 is the same act.",
  "SCOPE the Speaker ruling 20/1 is the same act.",
  "SCOPE of SO 85 is applied.",
  "SCOPE of custom is the same act.",
  "SCOPE of the ruling is the same act.",
  "Scope same act is recorded [SO 9001].",
  "SCOPE of custom is actor the House action suspend object the sitting proceeding debate [SO 9001].",
  "SCOPE of \uFF19\uFF10\uFF11/\uFF11 is narrow [SO 9001].",
  "SCOPE of the ruling records the same act [SO 9001].",
  "SCOPE of the ruling remains the same act [SO 9001].",
  "SCOPE of the ruling is the same-act [SO 9001].",
  "SCOPE of the ruling is the same acts [SO 9001].",
  "SCOPE of the ruling is not the same act.",
  "SCOPE of the ruling is different.",
  "SCOPE verdict for this ruling is different.",
  "SCOPE orders applies [SO 9001].",
  "SCOPE Standing Orders 9001 applies [SO 9001].",
  "SCOPE of SO9001 is applied [SO 9001].",
  "SCOPE [901/1] - the House may suspend the sitting when the Speaker so decides. [SO 9001]",
  "SCOPE of the ruling [901/1] is narrow.",
  "SCOPE of the custom ruling: condition the ruling attaches: leave.",
  "Scope applies.",
  "SCOPE of the ruling appears different [SO 9001].",
  "SCOPE of the ruling seems different [SO 9001].",
  "SCOPE of the ruling looks the same [SO 9001].",
  "SCOPE of the ruling counts as different [SO 9001].",
  "SCOPE of the ruling is identical act [SO 9001].",
  "SCOPE of the ruling is actor the House action suspend [SO 9001].",
  "SCOPE of the ruling is actors the House actions suspend objects the sitting proceedings debate [SO 9001].",
  "SCOPE of S.O. 9001 is applied [SO 9001].",
  "SCOPE [SO 9001] applies.",
  "SCOPE [SO 9001] - the House may suspend the sitting when the Speaker so decides. [SO 9001]",
  "SCOPE of [SO 9001] is applied.",
  "SCOPE members rules applies [SO 9001].",
  "SCOPE of the custom ruling: conditions the ruling attaches: leave [SO 9001].",
  "SCOPE of the ruling turns out different [SO 9001].",
  "SCOPE of the ruling is analogous [SO 9001].",
  "SCOPE of the ruling is comparable [SO 9001].",
  "SCOPE of the ruling is coincident [SO 9001].",
  "SCOPE of the ruling is the same thing [SO 9001].",
  "SCOPE of the ruling is different here [SO 9001].",
  "SCOPE of the ruling is on all fours [SO 9001].",
  "SCOPE of the ruling is who the House does suspend [SO 9001].",
  "SCOPE of the ruling is the actor the House the action suspend [SO 9001].",
  "SCOPE of the ruling is the same one [SO 9001].",
  "SCOPE of the ruling is the same\u2010act [SO 9001].",
  "SCOPE of the ruling is the same\u2013act [SO 9001].",
  "SCOPE of the ruling is the same in substance [SO 9001].",
  "SCOPE of the ruling is different in substance [SO 9001].",
  "SCOPE of the ruling is the sameact [SO 9001].",
  "SCOPE of the custom ruling: conditions attached: leave [SO 9001].",
  "SCOPE of the custom ruling: limit the ruling attaches: leave [SO 9001].",
  "SCOPE of the ruling is analogous to the House [SO 9001].",
  "SCOPE of the ruling is the counterpart of the ruling [SO 9001].",
  "SCOPE of the ruling is the twin [SO 9001].",
  "SCOPE of the ruling may be analogous [SO 9001].",
  "SCOPE of the ruling may be comparable [SO 9001].",
  "SCOPE of the ruling may be on all fours [SO 9001].",
  "SCOPE of the ruling may be who the House does suspend [SO 9001].",
  "SCOPE of the ruling is the actor of the House [SO 9001].",
  "SCOPE of the ruling is considered the counterpart [SO 9001].",
  "SCOPE of the ruling is regarded as the counterpart [SO 9001].",
  "SCOPE of the ruling is duplicated [SO 9001].",
  "SCOPE of the ruling is mirrored [SO 9001].",
  "SCOPE of the ruling is the ruling [SO 9001].",
  "SCOPE of the ruling mirrors the earlier ruling [SO 9001].",
  "SCOPE of the ruling is the counterpart of the House [SO 9001].",
  "SCOPE of the sitting is the counterpart [SO 9001].",
  "SCOPE of the sitting mirrors the earlier sitting [SO 9001].",
  "SCOPE of the ruling: the counterpart is analogous [SO 9001].",
  "SCOPE of the ruling is the replica [SO 9001].",
  "SCOPE of the ruling is the replica of the House [SO 9001].",
  "SCOPE of the ruling is the likeness [SO 9001].",
  "SCOPE of the ruling is the analogue [SO 9001].",
  "SCOPE of the ruling is the similar of the House [SO 9001].",
  "SCOPE of the ruling is treated as the replica [SO 9001].",
  "SCOPE of the ruling is the chamber [SO 9001].",
  "SCOPE of the ruling is the vote [SO 9001].",
  "SCOPE of the ruling is the subject of the House [SO 9001].",
  "SCOPE of the ruling is the matter of the House [SO 9001].",
  "SCOPE of the ruling is the object of the vote [SO 9001].",
  "Scope of the sitting is the Chamber.",
  "Scope of the action is the object of the vote.",
  "Scope of the sitting (the Chamber) is the vote.",
  "Scope of the sitting \u2014 the Chamber \u2014 is the vote.",
  "SCOPE of the ruling may be duplicated [SO 9001].",
  "SCOPE of the ruling can be duplicated [SO 9001].",
  "SCOPE of the ruling may be mirrored [SO 9001].",
  "SCOPE of the ruling may be copied [SO 9001].",
  "SCOPE of the ruling may be equated [SO 9001].",
  "SCOPE of the ruling is about the replica [SO 9001].",
  "SCOPE of the ruling is in the replica [SO 9001].",
  "SCOPE of the ruling is within the replica [SO 9001].",
  "SCOPE of the ruling is between the replica [SO 9001].",
  "SCOPE of the ruling is for the replica [SO 9001].",
  "SCOPE of the ruling is limited to the replica [SO 9001].",
  "SCOPE of the ruling is limited to the House [SO 9001].",
  "SCOPE of the ruling is narrow like the House [SO 9001].",
  "SCOPE of the ruling is open to the House [SO 9001].",
  "SCOPE of the ruling resembles the replica [SO 9001].",
  "SCOPE of the ruling mirrors the House [SO 9001].",
  "SCOPE of the ruling is about the counterpart [SO 9001].",
  "SCOPE of the ruling is in the counterpart [SO 9001].",
  "SCOPE of the ruling is about the corresponding [SO 9001].",
  "SCOPE of the ruling is limited to the counterpart [SO 9001].",
  "SCOPE of the ruling is limited beside the replica [SO 9001].",
  "SCOPE of the ruling is limited under the replica [SO 9001].",
  "SCOPE of the ruling is limited against the replica [SO 9001].",
  "SCOPE of the ruling is limited beyond the replica [SO 9001].",
  "SCOPE of the ruling is limited with the replica [SO 9001].",
  "SCOPE of the ruling is limited from the replica [SO 9001].",
  "SCOPE of the ruling is limited at the replica [SO 9001].",
  "SCOPE of the ruling is limited by the replica [SO 9001].",
  "SCOPE of the ruling is limited throughout the replica [SO 9001].",
  "SCOPE of the ruling is limited over the replica [SO 9001].",
  "SCOPE of the ruling is limited upon the replica [SO 9001].",
  "SCOPE of the ruling is limited toward the replica [SO 9001].",
  "SCOPE of the ruling is limited around the replica [SO 9001].",
  "SCOPE of the ruling is limited alongside the replica [SO 9001].",
  "SCOPE of the ruling is limited via the replica [SO 9001].",
  "SCOPE of the ruling is limited before the replica [SO 9001].",
  "SCOPE of the ruling is limited after the replica [SO 9001].",
  "SCOPE of the ruling is limited regarding the replica [SO 9001].",
  "SCOPE of the ruling is about the committee's replica [SO 9001].",
  "SCOPE of the ruling resembles the replica of the House [SO 9001].",
  "SCOPE of the ruling resembles closely the replica [SO 9001].",
  "SCOPE of the ruling corresponds to the replica [SO 9001].",
  "SCOPE of the ruling corresponds with the replica [SO 9001].",
  "SCOPE of the ruling equates with the replica [SO 9001].",
  "SCOPE of the ruling matches up with the replica [SO 9001].",
  "SCOPE of the ruling stands for the replica [SO 9001].",
  "SCOPE of the ruling serves as the replica [SO 9001].",
  "SCOPE of the ruling is about the analogue [SO 9001].",
  "SCOPE of the ruling is about the likeness [SO 9001].",
  "SCOPE of the ruling is about the duplicate [SO 9001].",
  "SCOPE of the ruling is about the copy [SO 9001].",
  "SCOPE of the ruling is about the twin [SO 9001].",
  "SCOPE of the ruling is about the equivalent [SO 9001].",
  "SCOPE of the ruling is about the substitute [SO 9001].",
  "SCOPE of the ruling is limited beside the analogue [SO 9001].",
  "SCOPE of the ruling is very limited beside the replica [SO 9001].",
  "SCOPE of the ruling is still limited beside the replica [SO 9001].",
  "SCOPE of the ruling is about the committee\u2019s replica [SO 9001].",
  "SCOPE of the ruling is about the committee of the replica [SO 9001].",
  "SCOPE of the ruling is the subject of the replica [SO 9001].",
  "SCOPE of the ruling imitates the replica [SO 9001].",
  "SCOPE of the ruling shadows the replica [SO 9001].",
  "SCOPE of the ruling reflects the replica [SO 9001].",
  "SCOPE of the ruling doubles as the replica [SO 9001].",
  "SCOPE of the ruling passes for the replica [SO 9001].",
  "SCOPE of the ruling coincides with the replica [SO 9001].",
  "SCOPE of the ruling overlaps the replica [SO 9001].",
  "SCOPE of the ruling tracks the replica [SO 9001].",
  "SCOPE of the ruling follows the replica [SO 9001].",
  "SCOPE of the ruling becomes the replica [SO 9001].",
  "SCOPE of the ruling amounts to the replica [SO 9001].",
  "SCOPE of the ruling imitates the House [SO 9001].",
  "SCOPE of the ruling is about the analogue of the debate [SO 9001].",
  "SCOPE of the ruling is in the facsimile [SO 9001].",
  "SCOPE of the ruling is limited to the facsimile [SO 9001].",
  "SCOPE of the ruling is limited in the facsimile [SO 9001].",
  "SCOPE of the ruling is limited to the surrogate [SO 9001].",
  "SCOPE of the ruling is under the surrogate [SO 9001].",
  "SCOPE of the ruling is limited throughout the surrogate [SO 9001].",
  "SCOPE of the ruling is limited beyond the surrogate [SO 9001].",
  "SCOPE of the ruling is limited to the committee\u2019s surrogate [SO 9001].",
  "SCOPE of the ruling is limited to the committee of the surrogate [SO 9001].",
  "SCOPE of the ruling is limited to the surrogate of the debate [SO 9001].",
  "Scope of the ruling is in facsimile debate [SO 9001].",
  "Scope of the ruling is in twin debate [SO 9001].",
  "Scope of the ruling is in identical proceeding [SO 9001].",
  "Scope of the ruling is in surrogate motion [SO 9001].",
  "Scope of the ruling is in analogue debate [SO 9001].",
  "Scope of the ruling is in imitation debate [SO 9001].",
  "Scope of the ruling is in reflection debate [SO 9001].",
  "Scope of the ruling is in coincidence debate [SO 9001].",
  "Scope of the ruling is in proxy debate [SO 9001].",
  "Scope of the ruling is in mirror debate [SO 9001].",
  "Scope of the ruling is in facsimile of debate [SO 9001].",
  "Scope of the ruling is in facsimile for debate [SO 9001].",
  "Scope of the ruling is about facsimile debate [SO 9001].",
  "Scope of the ruling is in the facsimile's debate [SO 9001].",
  "Scope of the ruling matches the debate [SO 9001].",
  "Scope of the ruling coincides with the debate [SO 9001].",
  "Scope of the ruling replaces the debate [SO 9001].",
  "Scope of the ruling reflects the debate [SO 9001].",
  "Scope of the ruling imitates the debate [SO 9001].",
  "Scope of the ruling allows the facsimile [SO 9001].",
  "Scope of the ruling covers the facsimile [SO 9001].",
  "Scope of the ruling concerns the facsimile [SO 9001].",
  "Scope of the ruling covers the facsimile debate [SO 9001].",
  "Scope of the ruling mimics the debate [SO 9001].",
  "Scope of the ruling apes the debate [SO 9001].",
  "Scope of the ruling shadows the debate [SO 9001].",
  "Scope of the ruling simulates the debate [SO 9001].",
  "Scope of the ruling emulates the debate [SO 9001].",
  "Scope of the ruling replicates the debate [SO 9001].",
  "Scope of the ruling supplants the debate [SO 9001].",
  "Scope of the ruling supersedes the debate [SO 9001].",
  "Scope of the ruling equals the debate [SO 9001].",
  "Scope of the ruling allows any member to mimic the debate [SO 9001].",
  "Scope of the ruling covers any member to imitate the debate [SO 9001].",
  "Scope of the ruling mimics in the debate [SO 9001].",
  "Scope of the ruling simulates in the debate [SO 9001].",
  "Scope of the ruling is mimicked in the debate [SO 9001].",
  "Scope of the ruling is simulated in the debate [SO 9001].",
  "Scope of the ruling is copied in the debate [SO 9001].",
  "Scope of the ruling is mirrored in the debate [SO 9001].",
  "Scope of the ruling is substituted for the debate [SO 9001].",
  "Scope of the ruling is equated with the debate [SO 9001].",
  "Scope of the ruling is modelled on the debate [SO 9001].",
  "Scope of the ruling is likened to the debate [SO 9001].",
  "Scope of the ruling is compared to the debate [SO 9001].",
  "Scope of the ruling follows the debate [SO 9001].",
  "Scope of the ruling is in the fake sitting [SO 9001].",
  "Scope of the ruling is in the sham sitting [SO 9001].",
  "Scope of the ruling is in the mock sitting [SO 9001].",
  "Scope of the ruling is in the facsimile sitting [SO 9001].",
  "Scope of the ruling is in the pretended sitting [SO 9001].",
  "Scope of the ruling is in the counterfeit sitting [SO 9001].",
  "Scope of the ruling is in the duplicate sitting [SO 9001].",
  "Scope of the ruling restores the debate [SO 9001].",
  "Scope of the ruling applauds the debate [SO 9001].",
  "Scope of the ruling lies about the debate [SO 9001].",
  "Scope of the ruling is identified with the debate [SO 9001].",
  "Scope of the ruling is passed for the debate [SO 9001].",
  "Scope of the ruling takes the debate [SO 9001].",
  "Scope of the ruling is with the debate [SO 9001].",
  "Scope of the ruling is for the committee [SO 9001].",
  "Scope of the ruling is for members [SO 9001].",
  "Scope of the ruling is for the chamber [SO 9001].",
  "Scope of the ruling is associated with the debate [SO 9001].",
  "Scope of the ruling stands in for the debate [SO 9001].",
  "Scope of the ruling is identified in the debate [SO 9001].",
  "Scope of the ruling is passed in the debate [SO 9001].",
  "Scope of the ruling is associated in the debate [SO 9001].",
  "Scope of the ruling is debated in the debate [SO 9001].",
  "Scope of the ruling is voted in the debate [SO 9001].",
  "Scope of the ruling is amended in the debate [SO 9001].",
  "Scope of the ruling is in the sundry sitting [SO 9001].",
  "Scope of the ruling is in the sunken sitting [SO 9001].",
  "Scope of the ruling is in the steadfast sitting [SO 9001].",
];

const UNCHANGED_LINES = [
  "This falls within the SCOPE of the rule.",
  "SCOPE-VERDICT [Speaker ruling 20/1]: same act",
  "Scope: the sitting may be suspended.",
  "Scoped to the Chamber.",
  "The sentence stays. [SO 1]",
  "Part 1, CONDITIONS.",
  "Part 2, PLACEMENT.",
  "Part 3, ANSWER.",
  "Part 3, ANSWER. The inline sentence stays. [SO 1]",
  "CONDITION 1: a violet lantern vote | matching sources: [SO 1]",
  "PLACEMENT question_conditions: a violet lantern | source_conditions: the Speaker decides [SO 1]",
  "QUESTION-ACT ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING debate",
  "SWEEP SO 1: LIMBS \"none\" | BEARING 1=whole applies | ACTS 1 same act",
  "  sweep so 2: limbs none",
  "",
  "   ",
];

const OFF_VALUES: (string | undefined)[] = [
  undefined,
  "",
  "0",
  "false",
  "true",
  "TRUE",
  "yes",
  "on",
  "1 ",
  " 1",
  "01",
  "11",
  "2",
];

function selectorEnv(value: string | undefined): NodeJS.ProcessEnv {
  const env = { ...process.env };
  if (value === undefined) delete env[SCOPE_PROSE_KEEP_ENV];
  else env[SCOPE_PROSE_KEEP_ENV] = value;
  return env;
}

function withSelector(value: string | undefined, run: () => void): void {
  const saved = process.env[SCOPE_PROSE_KEEP_ENV];
  if (value === undefined) delete process.env[SCOPE_PROSE_KEEP_ENV];
  else process.env[SCOPE_PROSE_KEEP_ENV] = value;
  try {
    run();
  } finally {
    if (saved === undefined) delete process.env[SCOPE_PROSE_KEEP_ENV];
    else process.env[SCOPE_PROSE_KEEP_ENV] = saved;
  }
}

function promptScopeLines(): string[] {
  return Q04_INSTRUCTION_LINES.flatMap((line) => {
    const at = line.indexOf("SCOPE <Speaker ruling label>:");
    return at < 0 ? [] : [line.slice(at)];
  });
}

function decisionSource(): string {
  const source = readFileSync(new URL("../lib/p807cq/q04-prompt.ts", import.meta.url), "utf8");
  const start = source.indexOf("export function scopeProseLineKept");
  const end = source.indexOf("function scratchpadLine");
  assert.equal(start > 0 && end > start, true);
  return source.slice(start, end);
}

describe("scope prose keep", { concurrency: 1 }, () => {
  test("the selector is active only for the exact value 1", () => {
    assert.equal(SCOPE_PROSE_KEEP_ENV, "OPEN_ORDER_SCOPE_PROSE_KEEP");
    assert.equal(scopeProseKeepFromEnv(selectorEnv(undefined)), false);
    assert.equal(scopeProseKeepFromEnv(selectorEnv("1")), true);
    for (const value of OFF_VALUES) {
      assert.equal(scopeProseKeepFromEnv(selectorEnv(value)), false, String(value));
    }
  });

  test("the off line test is the scratchpad pattern from 4b55d176", () => {
    const source = readFileSync(new URL("../lib/p807cq/q04-prompt.ts", import.meta.url), "utf8");
    const pattern = "const SCRATCHPAD_LINE = /^\\s*(?:part\\s+[12]\\s*,|part\\s+3\\s*,\\s*answer\\b|condition\\s+\\d+\\s*:|placement\\s+question_conditions\\b|question-act\\s+|scope\\s+|sweep\\s+)/i;";
    assert.equal(source.includes(pattern), true);
  });

  test("the ruling-id prefix and the slot body are both applied", () => {
    const source = readFileSync(new URL("../lib/p807cq/q04-prompt.ts", import.meta.url), "utf8");
    const decision = decisionSource();
    assert.equal(decision.includes("RULING_ID_PREFIX.test(line)"), true);
    assert.equal(decision.includes("SCOPE_SLOT_BODY.test(line)"), true);
    assert.equal(
      source.includes("const RULING_ID_PREFIX = /^\\s*scope\\s+(?:(?!of\\b)\\S+\\s+){0,6}\\d+\\/\\d+\\b\\s*(?::|$)/i;"),
      true,
    );
    assert.equal(
      source.includes("const SCOPE_SLOT_BODY = /\\|[\\s\\S]*\\b(?:[Ss]ource\\s+[Aa]ctor|[Aa]ction|[Oo]bject|[Pp]roceeding)\\b|\\b(?:[Ss]ource\\s+[Aa]ctor|[Aa]ction|[Oo]bject|[Pp]roceeding)\\b[\\s\\S]*\\||\\b(?:ACTOR|ACTION|OBJECT|PROCEEDING)\\b[\\s\\S]*\\b(?:ACTOR|ACTION|OBJECT|PROCEEDING)\\b/;"),
      true,
    );
    const rulingSentence = "SCOPE 20/1: the sitting is the Chamber.";
    const slotSentence = "Scope of the source ACTOR is the member | ACTION suspend | OBJECT the sitting | PROCEEDING debate.";
    assert.equal(scopeProseLineKept(rulingSentence), false);
    assert.equal(scopeProseLineKept(slotSentence), false);
    assert.equal(scopeProseLineKept("Scope of the division is 2/3 of the House."), true);
  });

  test("off stripping matches 4b55d176", () => {
    const samples = [
      ...PROSE,
      ...LABEL_LINES,
      ...UNCHANGED_LINES,
      [CHAMBER, SPEAKER_RULING, "This falls within the SCOPE of the rule.", "", "", "", "Kept sentence."].join("\n"),
      ["Part 3, ANSWER.", CHAMBER, SPEAKER_RULING, "The House may suspend the sitting. [SO 1]"].join("\r\n"),
      "Kept.\n\n\n\nAlso kept.",
    ];
    let compared = 0;
    let identity = "";
    for (const value of OFF_VALUES) {
      withSelector(value, () => {
        const digest = createHash("sha256");
        for (const sample of samples) {
          const actual = stripPartScratchpad(sample);
          const expected = stripPartScratchpadAtBase(sample);
          assert.equal(actual, expected, sample);
          digest.update(expected);
          digest.update("\0");
          compared += 1;
        }
        const hex = digest.digest("hex");
        if (identity === "") identity = hex;
        assert.equal(hex, identity);
      });
    }
    assert.equal(compared, samples.length * OFF_VALUES.length);
    assert.equal(identity, "b157c8ae369671b17d2b0cf917c3ea1fd6c51ccb1b6c7c51800075aeee8d663b");
  });

  test("on keeps ordinary Scope prose and strips labels and ambiguous lines", () => {
    const written = promptScopeLines();
    assert.deepEqual(written, [DIFFERENT_ACT, UNKNOWN_ACT]);

    withSelector("1", () => {
      for (const line of PROSE) {
        assert.equal(stripPartScratchpad(line), line.trim(), line);
      }
      for (const line of LABEL_LINES) {
        assert.equal(stripPartScratchpad(line), "", line);
      }
      for (const line of UNCHANGED_LINES) {
        assert.equal(stripPartScratchpad(line), stripPartScratchpadAtBase(line), line);
      }

      const mixed = [
        "Kept sentence.",
        `   ${CHAMBER}`,
        "SCOPE placemat: none",
        "SCOPE (Speaker ruling 20/1): different act",
        "SCOPE custom: PROCEEDING debate | ACTION suspend | source ACTOR the House | OBJECT the sitting",
        "SCOPE",
        "This falls within the SCOPE of the rule.",
        "SWEEP SO 1: LIMBS \"none\"",
      ].join("\n");
      assert.equal(stripPartScratchpad(mixed), [
        "Kept sentence.",
        `   ${CHAMBER}`,
        "This falls within the SCOPE of the rule.",
      ].join("\n"));

      const draft = [
        "Part 1, CONDITIONS.",
        "CONDITION 1: a violet lantern vote | matching sources: [SO 1]",
        "Part 3, ANSWER.",
        CHAMBER,
        "SCOPE placemat: none",
        "SCOPE {Speaker ruling 20/1}: different act",
        "SCOPE Speaker-ruling 4/8: different act",
        "SCOPE 20/1",
        "SCOPE SO 85: applies",
        "SCOPE \uFF3BSpeaker ruling 20/1\uFF3D\uFF1A different act",
        SPEAKER_RULING,
        "The House may suspend the sitting. [SO 1]",
      ].join("\n");
      const body = stripPartScratchpad(extractPart3Answer(draft) ?? "");
      assert.equal(body, [
        CHAMBER,
        "The House may suspend the sitting. [SO 1]",
      ].join("\n"));
      assert.equal(body.includes("placemat"), false);
      assert.equal(body.includes("SO 85"), false);
      assert.equal(
        stripPartScratchpad("Scope of the sitting is in the Chamber [SO 9001]. SWEEP: SO 9001 CONDITION 1: a vote"),
        "Scope of the sitting is in the Chamber [SO 9001].",
      );
      assert.equal(
        stripPartScratchpad("Scope of the sitting is in the Chamber [SO 9001]. SCOPE of 901/1 is the same act."),
        "Scope of the sitting is in the Chamber [SO 9001].",
      );
      assert.equal(
        stripPartScratchpad("Scope of the sitting is in the Chamber [SO 9001]. The scope of the debate is narrow."),
        "Scope of the sitting is in the Chamber [SO 9001]. The scope of the debate is narrow.",
      );
      assert.equal(
        stripPartScratchpad("Scope of the sitting is in the Chamber [SO 9001]. SCOPE [SO 9001] applies."),
        "Scope of the sitting is in the Chamber [SO 9001].",
      );
      assert.equal(
        stripPartScratchpad("Scope of the sitting is in the Chamber [SO 9001]. SCOPE of the ruling is analogous [SO 9001]."),
        "Scope of the sitting is in the Chamber [SO 9001].",
      );
      assert.equal(
        stripPartScratchpad("Scope of the sitting is in the Chamber [SO 9001]. SCOPE of the ruling turns out different [SO 9001]."),
        "Scope of the sitting is in the Chamber [SO 9001].",
      );
    });
  });

  test("a same-act or different-act label is stripped", () => {
    const source = readFileSync(new URL("../lib/p807cq/q04-prompt.ts", import.meta.url), "utf8");
    const reader = source.slice(source.indexOf("function readsAsScopeProse"), source.indexOf("export function scopeProseLineKept"));
    assert.equal(reader.includes("sameOrDifferentActLabel(bare)"), true);
    assert.equal(source.includes("const SCOPE_SENTENCE_MIN_WORDS = 3;"), true);
    assert.equal(reader.includes("SCOPE_SENTENCE_MIN_WORDS"), true);
    for (const line of [
      "SCOPE of 20/1 is the same act.",
      "SCOPE of custom is the same act.",
      "SCOPE of the ruling is the same act.",
      "SCOPE the Speaker ruling 20/1 is the same act.",
      "SCOPE of the ruling is a different act.",
    ]) {
      assert.equal(scopeProseLineKept(line), false, line);
      assert.equal(stripPartScratchpad(line), "", line);
    }
  });

  test("the route does not exempt a Scope sentence from citation or count checks", () => {
    const source = readFileSync(new URL("../lib/procedural-reasoning.ts", import.meta.url), "utf8");
    assert.equal(source.includes("scopeProseLineKept"), false);
    assert.equal(source.includes("scopeProseKeepFromEnv"), false);
    assert.equal(source.includes("fractionInKeptScopeProse"), false);
    const prune = source.slice(source.indexOf("export function pruneValidatedAnswerContent"));
    assert.equal(prune.includes("scopeProse"), false);
    assert.equal(prune.includes("SCOPE_PROSE"), false);
    assert.equal(/if\s*\([^)]*\bscope\b/i.test(prune), false);
  });

  test("a verified Scope sentence is served and an uncited one is not exempt", async () => {
    const uncited = "Scope of the sitting is in the Chamber.";
    const cited = "Scope of the rule allows any member to object [SO 1].";
    const parliament = "Scope Parliament applies [SO 1].";
    const fraction = "Scope 2/3 of the House agrees [SO 1].";
    const withScratchpad = `${cited} SWEEP: SO 1 SCOPE of 20/1 is the same act.`;
    const base = [
      "Part 1, CONDITIONS.",
      "CONDITION 1: a violet lantern vote | matching sources: [SO 1]",
      "Part 3, ANSWER.",
      "Bottom line:",
      withScratchpad,
      parliament,
      `${QUOTE} [SO 1]`,
      "",
      "What this means:",
      `${QUOTE} [SO 1]`,
      "",
      "Best authorities to inspect or cite:",
      "- [SO 1] Suspension",
      "",
      "Settlement: supported",
    ];
    const previous = process.env[SCOPE_PROSE_KEEP_ENV];
    process.env[SCOPE_PROSE_KEEP_ENV] = "1";
    try {
      const result = await askRoute({
        draft: base.join("\n"),
        question: "May the House suspend the sitting?",
        authorities: [authority("SO 1", "s1")],
      });
      const served = String(result.done.answerText);
      const lines = served.split("\n").map((line) => line.trim());
      assert.equal(lines.includes(cited), true);
      assert.equal(lines.includes(parliament), true);
      assert.equal(served.includes("SWEEP"), false);
      assert.equal(served.includes("same act"), false);
      assert.equal(result.done.answerState, "supported");
      const withFraction = await askRoute({
        draft: base.join("\n").replace(parliament, `${parliament}\n${fraction}`),
        question: "May the House suspend the sitting?",
        authorities: [authority("SO 1", "s1")],
      });
      const fractionLines = String(withFraction.done.answerText).split("\n").map((line) => line.trim());
      assert.equal(fractionLines.includes(fraction), false);
      assert.equal(fractionLines.includes(parliament), true);
      assert.notEqual(withFraction.done.answerState, "not_answered");
      const withUncited = await askRoute({
        draft: [base[0], base[1], base[2], uncited, ...base.slice(3)].join("\n"),
        question: "May the House suspend the sitting?",
        authorities: [authority("SO 1", "s1")],
      });
      const uncitedLines = String(withUncited.done.answerText).split("\n").map((line) => line.trim());
      assert.equal(uncitedLines.includes(uncited), false);
      assert.notEqual(withUncited.done.answerState, "not_answered");
    } finally {
      if (previous === undefined) delete process.env[SCOPE_PROSE_KEEP_ENV];
      else process.env[SCOPE_PROSE_KEEP_ENV] = previous;
    }
  });
});
