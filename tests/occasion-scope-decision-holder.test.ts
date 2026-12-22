// Readings behind the withhold-only route guards, on SYNTHETIC unit text only.
import assert from "node:assert/strict";
import test from "node:test";
import {
  assertedOccasions, bodyNamesOccasion, checkOccasionScope, exclusionUnstated, normaliseSpan, scopeOrExclusionResolved,
} from "../lib/ai/occasion-scope";
import {
  basisPhraseUngrounded, bottomLineGrantsProhibitedAct, bottomLineIsNo, conferralCoversAskedMode, decisionGroundUnshown,
  decisionHolderUnnamed, decisionRuleHolders, decisionRulePack, decisionRuleStatus, limiterDropped, sameAct, sameLabelVariants,
} from "../lib/ai/act-actor";

const PANEL_RULE = "(1) The synthetic panel reaches decisions on the basis of unanimity or, if this is not possible, near-unanimity.\nNear-unanimity means agreement on behalf of the overwhelming majority of members.";
const SCOPED = "(1) The debate on the Synthetic Estimates is held first.\n(2) In the Synthetic Estimates debate, any member may move a motion.\n(3) An amendment is not required to be strictly relevant.\n(4) The Synthetic Budget debate is held later.";
const LONGER = "(1) A debate on the Synthetic Estimates policy statement is held.\n(2) An amendment is not required to be strictly relevant.";

test("occasion: the answer asserts the whole occasion phrase", () => {
  assert.deepEqual(assertedOccasions("No. In the Synthetic Estimates debate, it is not required [SO 968(3)]."), ["synthetic estimates"]);
  assert.deepEqual(assertedOccasions("During the debate on the Synthetic Estimates, it is not required."), ["synthetic estimates"]);
  assert.deepEqual(assertedOccasions("No, an amendment need not be strictly relevant [SO 968(3)]."), []);
});

test("occasion: a body names the occasion only as one whole phrase", () => {
  assert.equal(bodyNamesOccasion("No motion to interrupt the Synthetic Estimates debate may be moved.", "synthetic estimates"), true);
  assert.equal(bodyNamesOccasion("The debate on the Synthetic Estimates is taken first.", "synthetic estimates"), true);
  assert.equal(bodyNamesOccasion("A debate on the Synthetic Estimates policy statement is held.", "synthetic estimates"), false);
  assert.equal(bodyNamesOccasion("The Synthetic Estimates policy statement debate is held.", "synthetic estimates"), false);
  assert.equal(bodyNamesOccasion("The Synthetic Estimates debate motion is put.", "synthetic estimates"), false);
  assert.equal(bodyNamesOccasion("(1) The Synthetic Estimates are presented.\n(2) A debate is then held.", "synthetic estimates"), false);
  assert.equal(bodyNamesOccasion("If the Synthetic Estimates debate is adjourned, the Chair fixes a day.", "synthetic estimates"), false);
  assert.equal(bodyNamesOccasion("Note: the Synthetic Estimates debate is described in the appendix.", "synthetic estimates"), false);
  assert.equal(bodyNamesOccasion("The Synthetic Estimates\u00a0debate is held.", "synthetic estimates"), true);
});

test("occasion: scope comes from the cited subclause or one before it, and another occasion is told apart", () => {
  const unit = { citationLabel: "SO 968", sectionContent: SCOPED };
  assert.deepEqual(checkOccasionScope("No. In the Synthetic Estimates debate, no [SO 968(3)].", [unit]), { ungrounded: false });
  assert.deepEqual(checkOccasionScope("No. In the Synthetic Budget debate, no [SO 968(3)].", [unit]), { ungrounded: true, otherOccasion: true });
  assert.deepEqual(checkOccasionScope("No. In the Synthetic Budget debate, no [SO 968(4)].", [unit]), { ungrounded: false });
  assert.deepEqual(checkOccasionScope("No. In the Synthetic Estimates debate, no [SO 969(2)].", [{ citationLabel: "SO 969", sectionContent: LONGER }]),
    { ungrounded: true, otherOccasion: true });
  assert.deepEqual(checkOccasionScope("No. In the Synthetic Estimates debate, no [SO 970(1)].", [unit]), { ungrounded: true, otherOccasion: false });
});

test("occasion: the one normalisation folds case, whitespace, quotes and dashes only", () => {
  assert.equal(normaliseSpan("  The \u2018Synthetic\u2019\u2014Estimates\n debate "), "the 'synthetic'-estimates debate");
});

test("decision rule: the holder, a closed rule and the asked body", () => {
  assert.deepEqual(decisionRuleHolders(PANEL_RULE), ["synthetic panel"]);
  assert.deepEqual(decisionRuleHolders("The synthetic panel may meet by electronic means."), []);
  assert.equal(decisionRuleStatus("What majority does the synthetic board need?", PANEL_RULE), "holder_mismatch");
  assert.equal(decisionRuleStatus("What majority does the synthetic panel need?", PANEL_RULE), "ok");
  assert.equal(decisionRuleStatus("What majority is needed?", PANEL_RULE), "ok");
  assert.equal(decisionRuleStatus("What majority does the synthetic panel need?", "The synthetic panel reaches decisions on the basis of a majority or such other basis as it decides."), "no_ground");
  assert.equal(decisionRuleStatus("What majority does the synthetic panel need?", "Decisions are made on the basis of a majority of members."), "no_ground");
  assert.equal(decisionRuleStatus("What majority is needed?", "Decisions are made on the basis of a majority of members."), "ok");
  assert.equal(decisionRuleStatus("What majority does the synthetic panel need?", "The synthetic panel may meet by electronic means."), "not_rule");
});

test("decision rule: the bottom line and the stated basis", () => {
  assert.equal(bottomLineIsNo("Bottom line:\nNo. The panel decides by unanimity."), true);
  assert.equal(bottomLineIsNo("Bottom line:\nYes. The panel decides by majority."), false);
  assert.equal(basisPhraseUngrounded("No. It reaches decisions on the basis of unanimity or, if this is not possible, near-unanimity [SO 958(1)].", [PANEL_RULE]), false);
  assert.equal(basisPhraseUngrounded("No. It reaches decisions on the basis of unanimity [SO 958(1)].", [PANEL_RULE]), true);
  assert.equal(basisPhraseUngrounded("No. It decides, not on the basis of a vote, but by agreement [SO 958(1)].", [PANEL_RULE]), false);
});

test("qualification-only ground: a scope or exclusion the cited text does not state is a resolution", () => {
  const scoped = [{ citationLabel: "SO 968", sectionContent: SCOPED }];
  const plain = [{ citationLabel: "SO 961", sectionContent: "A synthetic report is presented by the Chair." }];
  const noDuty = [{ citationLabel: "SO 996", sectionContent: "Where a synthetic bill has been withdrawn, a report on the bill need not be presented." }];
  assert.equal(scopeOrExclusionResolved("Bottom line:\nNo. In the Synthetic Estimates debate, no [SO 968(3)].", scoped), false);
  assert.equal(scopeOrExclusionResolved("Bottom line:\nNo. In the Synthetic Budget debate, no [SO 968(3)].", scoped), true);
  assert.equal(scopeOrExclusionResolved("Bottom line:\nNo, a report need not be presented [SO 996].", noDuty), false);
  assert.equal(scopeOrExclusionResolved("Bottom line:\nNo, a synthetic report need not be printed [SO 961].", plain), true);
  assert.equal(scopeOrExclusionResolved("Bottom line:\nThe Chair presents it [SO 961].\n\nIt need not be printed.", plain), false);
});

// ---- Second round readings. ----
const BOARD_Q = "What majority does the synthetic board need to make a determination?";
const PANEL_Q = "What majority does the synthetic panel need to make a determination?";
const RULE_958 = "(1) The synthetic panel reaches decisions on the basis of unanimity or, if this is not possible, near-unanimity.\n(2) Before determining that near-unanimity has been reached, the Chair must be satisfied that the proposed determination is fair.";

test("decision rule: a permissive or open-list rule is not closed", () => {
  for (const rule of [
    "The synthetic panel may reach decisions on the basis of a majority of members.",
    "The synthetic panel reaches decisions on the basis of grounds including a majority of members.",
    "The synthetic panel reaches decisions on the basis of grounds such as a majority of members.",
    "The synthetic panel reaches decisions on the basis of a majority, a ballot, etc.",
    "The synthetic panel reaches decisions on the basis of a majority and other means.",
  ]) assert.equal(decisionRuleStatus(PANEL_Q, `${rule} A proposed determination is recorded.`), "no_ground", rule);
});

test("decision rule: holders are the same body only, read in the subject, in by- and decides-by forms", () => {
  assert.equal(decisionRuleStatus("What majority does the synthetic review panel need to make a determination?",
    "The panel reaches decisions on the basis of unanimity. A determination is recorded."), "holder_mismatch");
  assert.equal(decisionRuleStatus("What majority does the business committee need to make a determination?",
    "The committee reaches decisions on the basis of unanimity. A determination is recorded."), "holder_mismatch");
  assert.equal(decisionRuleStatus(BOARD_Q, "The synthetic committee reaches decisions on the basis of unanimity. A determination is recorded."), "holder_mismatch");
  assert.deepEqual(decisionRuleHolders("The synthetic panel makes its determinations by a majority of members."), ["synthetic panel"]);
  assert.deepEqual(decisionRuleHolders("The synthetic panel decides by a majority of members present."), ["synthetic panel"]);
  assert.equal(decisionRuleHolders("A member of the synthetic board reaches decisions by a majority.").includes("synthetic board"), false);
  assert.equal(decisionRuleStatus("What majority does a committee of the synthetic panel need to make a determination?", RULE_958), "holder_mismatch");
});

test("decision rule: the asked act and object must be shown by the rule unit", () => {
  assert.equal(decisionRuleStatus(PANEL_Q, RULE_958), "ok");
  assert.equal(decisionRuleStatus("What majority does the synthetic panel need to adjourn a sitting?", RULE_958), "no_ground");
});

test("decision rule pack: a non-rule companion, two rules and mixed rules; a conferral counts only for the asked mode", () => {
  const confers = (text: string) => text.split(/(?<=\.)\s+|\n/).filter((sentence) => /\bmay\b(?!\s+not\b)/.test(sentence));
  const options = { permissionRelation: true, conferring: confers };
  const unit = (sectionContent: string) => ({ sectionContent });
  const RULE_955 = "(1) The synthetic review panel reaches determinations on the basis of an overwhelming majority of members.";
  const MEETS = "(1) The synthetic panel may meet by electronic means.";
  const QUORUM = "(1) The synthetic board may meet by electronic means to make a determination, and a majority of members is a quorum.";
  const CONVENES = "(1) The Chair convenes the synthetic board to make a determination, and a majority of members is a quorum.";
  const DEFINITION = "(1) In this Part, determination means a decision of the synthetic board, and majority means a majority of members present.";
  const CONFERS = "(1) The synthetic board may make a determination by ordinary majority of the members present.";
  assert.deepEqual(decisionRulePack(BOARD_Q, [unit(`${RULE_958}\n${MEETS}`)], options), { ground: true, withhold: "verify_holder_mismatch" });
  assert.deepEqual(decisionRulePack(BOARD_Q, [unit(RULE_958), unit(QUORUM)], options), { ground: true, withhold: "verify_holder_mismatch" });
  assert.deepEqual(decisionRulePack(BOARD_Q, [unit(RULE_958), unit(CONVENES)], options), { ground: true, withhold: "verify_holder_mismatch" });
  assert.deepEqual(decisionRulePack(BOARD_Q, [unit(RULE_958), unit(DEFINITION)], options), { ground: true, withhold: "verify_holder_mismatch" });
  assert.deepEqual(decisionRulePack(BOARD_Q, [unit(RULE_958), unit(RULE_955)], options), { ground: true, withhold: "verify_holder_mismatch" });
  assert.deepEqual(decisionRulePack(PANEL_Q, [unit(RULE_958), unit(RULE_955)], options), { ground: true, withhold: "verify_no_ground" });
  assert.deepEqual(decisionRulePack(PANEL_Q, [unit(RULE_958), unit("(1) The synthetic panel meets in the Chamber.")], options), { ground: true, withhold: null });
  assert.deepEqual(decisionRulePack(BOARD_Q, [unit(RULE_958), unit(CONFERS)], options), { ground: false, withhold: null });
  assert.deepEqual(decisionRulePack("Who chairs the synthetic board?", [unit(RULE_958)], { ...options, permissionRelation: false }), { ground: false, withhold: null });
  assert.deepEqual(decisionRulePack("Can the synthetic board make a determination by electronic means?", [unit(RULE_958)], { ...options, permissionRelation: false }),
    { ground: true, withhold: "verify_holder_mismatch" });
  assert.equal(conferralCoversAskedMode(BOARD_Q, "The synthetic board may meet by electronic means, and a majority of members is a quorum."), false);
  assert.equal(conferralCoversAskedMode(BOARD_Q, "The synthetic board may make a determination by ordinary majority."), true);
  assert.equal(conferralCoversAskedMode("Can the synthetic board meet by electronic means?", "The synthetic board may meet by electronic means."), true);
});

test("decision rule answer: basis in the cited rule only, denied values modified, the holder named when none is asked", () => {
  const rule = { citationLabel: "SO 953", sectionContent: "(1) The synthetic review panel reaches determinations on the basis of an overwhelming majority of members." };
  const other = { citationLabel: "SO 952", sectionContent: "(1) In this Part, agreement on the basis of consensus is recorded by the Chair." };
  assert.equal(decisionGroundUnshown("No. It reaches determinations on the basis of an overwhelming majority of members, not by ordinary majority [SO 953(1)].", [rule]), false);
  assert.equal(decisionGroundUnshown("No. It decides by a majority of members [SO 953(1)].", [rule]), true);
  assert.equal(decisionGroundUnshown("No. It reaches determinations on the basis of an overwhelming majority of members, not by majority [SO 953(1)].", [rule]), true);
  assert.equal(decisionGroundUnshown("No. It reaches determinations on the basis of consensus [SO 953(1)] [SO 952(1)].", [rule, other]), true);
  assert.equal(decisionGroundUnshown("No. It reaches determinations, not by an overwhelming majority of members [SO 953(1)].", [rule]), true);
  assert.equal(decisionGroundUnshown("No. It reaches determinations on the basis of an overwhelming majority of members.", [rule]), true);
  const panel = { citationLabel: "SO 958", sectionContent: RULE_958 };
  const noBody = "Can a synthetic determination be made by ordinary majority?";
  assert.equal(decisionHolderUnnamed(noBody, "No. Determinations are made on the basis of unanimity [SO 958(1)].", [panel]), true);
  assert.equal(decisionHolderUnnamed(noBody, "No. The synthetic panel reaches decisions on the basis of unanimity [SO 958(1)].", [panel]), false);
  assert.equal(decisionHolderUnnamed(PANEL_Q, "No. Determinations are made on the basis of unanimity [SO 958(1)].", [panel]), false);
});

test("plain No: the whole bottom line is read, and an instead-leg for the asked act is not a plain No", () => {
  const asked = "May a member refer to a synthetic matter awaiting decision?";
  assert.equal(bottomLineIsNo("Bottom line:\nYes, a member may refer to it.\nNo, not in a statement.", asked), false);
  assert.equal(bottomLineIsNo("Bottom line:\n\nYes. A member may refer to it.", asked), false);
  assert.equal(bottomLineIsNo("Bottom line:\nNo, but a member may refer to it with leave.", asked), false);
  assert.equal(bottomLineIsNo("Bottom line:\nNo; however, a member may refer to it once the Chair agrees.", asked), false);
  assert.equal(bottomLineIsNo("Bottom line:\nNo. A member may not refer to it.", asked), true);
  assert.equal(bottomLineIsNo("Bottom line:\nNo. A member may not interject; a point of order may be raised instead.", "May a member interject during a synthetic statement?"), true);
  assert.equal(bottomLineIsNo("Bottom line:\nNo, but it may be done with leave."), false);
  assert.equal(bottomLineIsNo("Bottom line:\nNo. No further motion may be moved.", "May a further motion be moved?"), true);
});

test("prohibited act: a bottom line granting what the cited units only prohibit", () => {
  const clauses = (text: string) => [...text.matchAll(/\bmay (not )?(?:be )?([a-z]+)/g)].map((match) => ({ verb: match[2], negative: Boolean(match[1]), modal: "may" }));
  const ban = { citationLabel: "SO 963", sectionContent: "A member may not refer to a synthetic matter awaiting decision." };
  const both = { citationLabel: "SO 937", sectionContent: "(1) A member may not refer to it.\n(2) It may be referred to with the leave of the Chair." };
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes. It may be referred to in debate [SO 963].", [ban], clauses), true);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes. It may be referred to with leave [SO 937(2)].", [both], clauses), false);
  const leaveBan = { citationLabel: "SO 901", sectionContent: "The Speaker may not suspend a sitting of the House without leave." };
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes, the Speaker may suspend a sitting of the House with leave [SO 901].", [leaveBan], clauses), false);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes, the Speaker may suspend a sitting of the House only with leave [SO 901].", [leaveBan], clauses), false);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes, the Speaker may suspend a sitting of the House [SO 901].", [leaveBan], clauses), true);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes, the Speaker may suspend a sitting of the House not with leave [SO 901].", [leaveBan], clauses), true);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nNo. A member may not refer to it [SO 963].", [ban], clauses), false);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes. It may be referred to in debate [SO 999].", [ban], clauses), false);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nNo further reference may be made, and no member may refer to it [SO 963].", [ban], clauses), false);
});

test("occasion: the answer side reads names by the body rule, with every lead and case", () => {
  assert.deepEqual(assertedOccasions("No. In the synthetic estimates debate, no."), ["synthetic estimates"]);
  assert.deepEqual(assertedOccasions("No. At the Synthetic Estimates debate, no."), ["synthetic estimates"]);
  assert.deepEqual(assertedOccasions("No. On the Synthetic Estimates debate, no."), ["synthetic estimates"]);
  assert.deepEqual(assertedOccasions("No. For the Synthetic Estimates debate, no."), ["synthetic estimates"]);
  assert.deepEqual(assertedOccasions("No. During the Synthetic Estimates debate, no."), ["synthetic estimates"]);
  assert.deepEqual(assertedOccasions("No. For the Synthetic Estimates, no."), ["synthetic estimates"]);
  assert.deepEqual(assertedOccasions("No. During the debate on the Budget policy statement, no."), ["budget policy statement"]);
  assert.deepEqual(assertedOccasions("No. In the relevant debate, no."), []);
});

test("occasion: unless and when clauses, longer names and a second occasion", () => {
  assert.equal(bodyNamesOccasion("Unless the Synthetic Estimates debate is adjourned, a member may speak.", "synthetic estimates"), false);
  assert.equal(bodyNamesOccasion("When the Synthetic Estimates debate is adjourned, a member may speak.", "synthetic estimates"), false);
  assert.equal(bodyNamesOccasion("The Main Synthetic Estimates debate is held.", "synthetic estimates"), false);
  assert.equal(bodyNamesOccasion("The debate on the Budget is held.", "budget policy statement"), false);
  assert.equal(bodyNamesOccasion("In the general debate, a member may speak.", "general"), true);
  const unit = { citationLabel: "SO 968", sectionContent: SCOPED };
  assert.deepEqual(checkOccasionScope("No. In the Synthetic Estimates debate and in the Synthetic Budget debate, no [SO 968(3)].", [unit]),
    { ungrounded: true, otherOccasion: false });
  const inline = { citationLabel: "SO 945", sectionContent: "(1) In the debate on the Synthetic Estimates policy statement, no. (2) The Synthetic Estimates debate is held later." };
  assert.equal(checkOccasionScope("No. In the Synthetic Estimates debate, no [SO 945(1)].", [inline]).ungrounded, true);
  assert.equal(checkOccasionScope("No. In the Synthetic Estimates debate, no [SO 945(2)].", [inline]).ungrounded, false);
  assert.equal(checkOccasionScope("No. In the Synthetic Estimates debate, no [SO 968(9)].", [unit]).ungrounded, true);
});

test("occasion: NFC folds composed and decomposed forms", () => {
  assert.equal(normaliseSpan("Cafe\u0301 debate"), normaliseSpan("Caf\u00e9 debate"));
  assert.equal(bodyNamesOccasion("The Cafe\u0301 debate is held.", "caf\u00e9"), true);
});

test("exclusion: the cited text must state the no-duty term, not a note, heading or uncited unit", () => {
  const plain = { citationLabel: "SO 961", sectionContent: "(1) A synthetic report is presented by the Chair.\n(2) The report is printed for the House." };
  const noted = { citationLabel: "SO 944", sectionContent: "(1) A synthetic report is presented by the Chair.\n(2) The report is printed.\nNote: a summary is not required." };
  const stated = { citationLabel: "SO 940", sectionContent: "(1) A synthetic report is presented.\n(2) A synthetic report need not be printed." };
  assert.equal(exclusionUnstated("Bottom line:\nNo, it is not required to be printed [SO 961(2)].", [plain]), true);
  assert.equal(exclusionUnstated("Bottom line:\nNo, it need not be printed [SO 944(2)].", [noted]), true);
  assert.equal(exclusionUnstated("Bottom line:\nNo, it need not be printed [SO 961(2)].", [plain, stated]), true);
  assert.equal(exclusionUnstated("Bottom line:\nIt is presented [SO 961(1)].\nNo, it need not be printed [SO 961(2)].", [plain]), true);
  assert.equal(exclusionUnstated("Bottom line:\nNo, it need not be printed [SO 940(2)].", [stated]), false);
  assert.equal(scopeOrExclusionResolved("Bottom line:\nIt is presented [SO 961(1)].\nNo, it need not be printed [SO 961(2)].", [plain]), true);
});

// ---- Third round: a negator counts only when it governs the modal; trigger, holder, prohibition and boundary forms. ----

test("negated clause: only a negator that governs the modal hides a grant", () => {
  const asked = "May a member refer to a synthetic matter awaiting decision?";
  const clauses = (text: string) => [...text.matchAll(/\bmay (not )?(?:be )?([a-z]+)/g)].map((match) => ({ verb: match[2], negative: Boolean(match[1]), modal: "may" }));
  const ban = { citationLabel: "SO 963", sectionContent: "A member may not refer to a synthetic matter awaiting decision." };
  for (const line of [
    "No. No member other than the Chair may refer to a synthetic matter awaiting decision [SO 963].",
    "No. Where no member objects a member may refer to a synthetic matter awaiting decision [SO 963].",
    "No. Not the member but the Chair may refer to a synthetic matter awaiting decision [SO 963].",
    "No. None except the Chair may refer to a synthetic matter awaiting decision [SO 963].",
    "No the Chair may refer to a synthetic matter awaiting decision [SO 963].",
    "No. The Chair and not the member may refer to a synthetic matter awaiting decision [SO 963].",
    "No. Not if the Chair objects a member may refer to a synthetic matter awaiting decision [SO 963].",
  ]) {
    assert.equal(bottomLineIsNo(`Bottom line:\n${line}`, asked), false, line);
    assert.equal(bottomLineGrantsProhibitedAct(`Bottom line:\n${line}`, [ban], clauses), true, line);
  }
  assert.equal(bottomLineIsNo("Bottom line:\nNo. No member may refer to a synthetic matter awaiting decision [SO 963].", asked), true);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nNo. No member may refer to a synthetic matter awaiting decision [SO 963].", [ban], clauses), false);
  assert.equal(bottomLineIsNo("Bottom line:\nNo. No further motion may be moved.", "May a further motion be moved?"), true);
  assert.equal(bottomLineIsNo("Bottom line:\nNo, and no further such motion may be moved.", "May a further motion be moved?"), true);
  // The window is the clause before the modal: an earlier negated sentence does not hide a later grant.
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nNot in a statement. It may be referred to in a written question [SO 963].", [ban], clauses), true);
  assert.equal(bottomLineIsNo("Bottom line:\nNo. Not in a statement. A member may refer to it in a written question.", asked), false);
});

test("prohibited act: can and could grants, cited units only", () => {
  const clauses = (text: string) => [...text.matchAll(/\bmay (not )?(?:be )?([a-z]+)/g)].map((match) => ({ verb: match[2], negative: Boolean(match[1]), modal: "may" }));
  const ban = { citationLabel: "SO 963", sectionContent: "A member may not refer to a synthetic matter awaiting decision." };
  const permit = { citationLabel: "SO 938", sectionContent: "(1) A member may refer to a synthetic matter awaiting decision with the leave of the Chair." };
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes. A member can refer to it [SO 963].", [ban], clauses), true);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes. A member could refer to it [SO 963].", [ban], clauses), true);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes. A member may refer to it [SO 963].", [ban, permit], clauses), true);
  assert.equal(bottomLineGrantsProhibitedAct("Bottom line:\nYes. A member may refer to it [SO 963] [SO 938(1)].", [ban, permit], clauses), false);
});

test("plain No: entitlement and power instead-legs are read", () => {
  const asked = "May a member refer to a synthetic matter awaiting decision?";
  assert.equal(bottomLineIsNo("Bottom line:\nNo, but a member is entitled to refer to it with leave.", asked), false);
  assert.equal(bottomLineIsNo("Bottom line:\nNo, but a member is permitted to refer to it with leave.", asked), false);
  assert.equal(bottomLineIsNo("Bottom line:\nNo, but the Chair has power to refer to it.", asked), false);
});

test("decision rule trigger: relation, mode word, decision word and permission wording each read alone", () => {
  const options = { permissionRelation: false, conferring: () => [] as string[] };
  const unit = (sectionContent: string) => ({ sectionContent });
  const mismatch = { ground: true, withhold: "verify_holder_mismatch" };
  assert.deepEqual(decisionRulePack("What does the synthetic board need to settle a matter?", [unit(RULE_958)], { ...options, permissionRelation: true }), mismatch);
  assert.deepEqual(decisionRulePack("What does the synthetic board need to settle a matter?", [unit(RULE_958)], options), { ground: false, withhold: null });
  assert.deepEqual(decisionRulePack("What majority does the synthetic board need to settle a matter?", [unit(RULE_958)], options), mismatch);
  assert.deepEqual(decisionRulePack("How does the synthetic board reach a determination on a matter?", [unit(RULE_958)], options), mismatch);
  assert.deepEqual(decisionRulePack("How does the synthetic board decide a matter?", [unit(RULE_958)], options), mismatch);
  assert.deepEqual(decisionRulePack("May the synthetic board settle the matter by a show of hands?", [unit(RULE_958)], options), mismatch);
  assert.deepEqual(decisionRulePack("Is the synthetic board allowed to settle the matter by a show of hands?", [unit(RULE_958)], options), mismatch);
});

test("decision rule answer: the holder named is the cited holder, read from cited rules only", () => {
  const rule = { citationLabel: "SO 953", sectionContent: "(1) The synthetic review panel reaches determinations on the basis of an overwhelming majority of members." };
  const board = { citationLabel: "SO 933", sectionContent: "(1) The synthetic board reaches decisions on the basis of unanimity." };
  const noBody = "Can a synthetic determination be made by ordinary majority?";
  assert.equal(decisionHolderUnnamed(noBody, "No. The synthetic board reaches determinations on the basis of an overwhelming majority of members [SO 953(1)].", [rule]), true);
  assert.equal(decisionHolderUnnamed(noBody, "No. The synthetic board reaches determinations on the basis of an overwhelming majority of members [SO 953(1)].", [rule, board]), true);
  assert.equal(decisionHolderUnnamed(noBody, "No. The synthetic review panel reaches determinations on the basis of an overwhelming majority of members [SO 953(1)].", [rule, board]), false);
});

test("decision rule answer: a basis that is the start of a longer rule phrase is not stated", () => {
  const rule = { citationLabel: "SO 955", sectionContent: "(1) The synthetic review panel reaches decisions on the basis of an overwhelming majority of members." };
  assert.equal(decisionGroundUnshown("No. The synthetic review panel reaches decisions on the basis of an overwhelming majority, not by ordinary majority [SO 955(1)].", [rule]), true);
  assert.equal(decisionGroundUnshown("No. The synthetic review panel reaches decisions on the basis of an overwhelming majority of members, not by ordinary majority [SO 955(1)].", [rule]), false);
});

test("occasion: a bare For the lead is grounded only by the whole name, not a longer one", () => {
  assert.equal(bodyNamesOccasion("(1) In the Synthetic Estimates Review, any member may move a motion.", "Synthetic Estimates", true), false);
  assert.equal(bodyNamesOccasion("(1) For the Synthetic Estimates, any member may move a motion.", "Synthetic Estimates", true), true);
});

// ---- Fourth round: closed exceptive and contrast forms, exceptions and negative verbs after a governed modal, a
// dropped limiter, shared citation labels, bare denied values and the barred act merges. ----

const ASKED_REFER = "May a member refer to a synthetic matter awaiting decision?";
const BAN_963 = { citationLabel: "SO 963", sectionContent: "A member may not refer to a synthetic matter awaiting decision." };
const BAN_936 = { citationLabel: "SO 936", sectionContent: "A member may not refer to a synthetic matter awaiting decision unless the Chair agrees." };
const mayClauses = (text: string) => [...text.matchAll(/\bmay (not )?(?:be )?([a-z]+)/g)].map((match) => ({ verb: match[2], negative: Boolean(match[1]), modal: "may" }));
const grants = (line: string, units = [BAN_963]) => bottomLineGrantsProhibitedAct(`Bottom line:\n${line}`, units, mayClauses);
const plainNo = (line: string, units: Array<{ citationLabel: string; sectionContent: string }> = []) => bottomLineIsNo(`Bottom line:\n${line}`, ASKED_REFER, units);

test("negated clause: closed exceptive, contrast and absolute forms leave a grant", () => {
  for (const line of [
    "No. No member with the exception of the Chair may refer to a synthetic matter awaiting decision [SO 963].",
    "No. No member bar the Chair may refer to a synthetic matter awaiting decision [SO 963].",
    "No. No member aside from the Chair may refer to a synthetic matter awaiting decision [SO 963].",
    "No. No objection being taken the Chair may refer to a synthetic matter awaiting decision [SO 963].",
    "No. Not the member yet the Chair may refer to a synthetic matter awaiting decision [SO 963].",
  ]) {
    assert.equal(plainNo(line), false, line);
    assert.equal(grants(line), true, line);
  }
  // A participle phrase on the subject with no new subject after it: the negator still governs the modal.
  const named = "No. No member having been named by the Chair may refer to a synthetic matter awaiting decision [SO 963].";
  assert.equal(plainNo(named), true);
  assert.equal(grants(named), false);
});

test("governed modal: an exception or a negative verb after it grants the act", () => {
  for (const line of [
    "No. No member may refer to a synthetic matter awaiting decision unless the Chair agrees [SO 963].",
    "No. No member may refer to a synthetic matter awaiting decision except in a written question [SO 963].",
    "No. No member may refer to a synthetic matter awaiting decision other than in a written question [SO 963].",
    "No. No member may refer to a synthetic matter awaiting decision save in a written question [SO 963].",
    "No. No member may refer to a synthetic matter awaiting decision without the leave of the Chair [SO 963].",
    "No. No member may refer to a synthetic matter awaiting decision with leave [SO 963].",
    "No. No member may refer to a synthetic matter awaiting decision only if the Chair agrees [SO 963].",
    "No. No member may refer to a synthetic matter awaiting decision subject to the ruling of the Chair [SO 963].",
    "No. No member may be prevented from referring to a synthetic matter awaiting decision [SO 963].",
    "No. No member may be denied the right to refer to a synthetic matter awaiting decision [SO 963].",
    "No. No member may be refused the opportunity to refer to a synthetic matter awaiting decision [SO 963].",
  ]) {
    assert.equal(plainNo(line), false, line);
    assert.equal(grants(line), true, line);
  }
  // The same exception stated whole by the cited clause: read as the cited rule, a plain No.
  const stated = "No. No member may refer to a synthetic matter awaiting decision unless the Chair agrees [SO 936].";
  assert.equal(plainNo(stated, [BAN_936]), true);
  assert.equal(grants(stated, [BAN_936]), false);
  // An uncited unit does not state it.
  assert.equal(plainNo(stated.replace("SO 936", "SO 963"), [BAN_936]), false);
});

test("negated clause: a second modal after but, neither and nor, and nobody except (lock-in)", () => {
  for (const line of [
    "No. No member may refer to a synthetic matter awaiting decision, but the Chair may refer to it [SO 963].",
    "No. No member may refer to a synthetic matter awaiting decision but the Chair may refer to it [SO 963].",
    "No. Nobody except the Chair may refer to a synthetic matter awaiting decision [SO 963].",
  ]) {
    assert.equal(plainNo(line), false, line);
    assert.equal(grants(line), true, line);
  }
  // Neither ... nor: a prohibition for both, no power asserted (control).
  const neither = "No. Neither the member nor the Clerk may refer to a synthetic matter awaiting decision [SO 963].";
  assert.equal(plainNo(neither), true);
  assert.equal(grants(neither), false);
});

test("dropped limiter: a restatement of a cited restriction must carry its closed-list limiter", () => {
  const unit = { citationLabel: "SO 935", sectionContent: "(1) A synthetic motion to adjourn the debate having been defeated, a further such motion may not be moved while the debate continues on the same question." };
  const lead = "Bottom line:\nNo. Once a synthetic motion to adjourn the debate has been defeated, ";
  assert.equal(limiterDropped(`${lead}no further such motion may be moved [SO 935(1)].`, [unit]), true);
  assert.equal(limiterDropped(`${lead}no further such motion may be moved while the debate continues on the same question [SO 935(1)].`, [unit]), false);
  // A referent the clause states (further, such) is a limiter too.
  assert.equal(limiterDropped(`${lead}no motion may be moved while the debate continues on the same question [SO 935(1)].`, [unit]), true);
  // Cited units only, and the same act only.
  assert.equal(limiterDropped(`${lead}no further such motion may be moved [SO 999].`, [unit]), false);
  assert.equal(limiterDropped(`${lead}no further such motion may be debated [SO 935(1)].`, [unit]), false);
  // The arm carried in other words.
  const gallery = { citationLabel: "SO 931", sectionContent: "A member cannot remain in a synthetic gallery if the member has been ordered to withdraw from the Chamber." };
  assert.equal(limiterDropped("Bottom line:\nA member who has been ordered to withdraw from the Chamber cannot remain in a synthetic gallery [SO 931].", [gallery]), false);
  assert.equal(limiterDropped("Bottom line:\nA member cannot remain in a synthetic gallery [SO 931].", [gallery]), true);
  const division = { citationLabel: "SO 929", sectionContent: "The House may not adjourn the synthetic sitting while a division is being held." };
  assert.equal(limiterDropped("Bottom line:\nThe House may not adjourn the synthetic sitting during a division [SO 929].", [division]), false);
  assert.equal(limiterDropped("Bottom line:\nThe House may not adjourn the synthetic sitting [SO 929].", [division]), true);
  // A permission is not a restriction: not read.
  const permit = { citationLabel: "SO 928", sectionContent: "A member may speak twice to a synthetic question if the Chair agrees." };
  assert.equal(limiterDropped("Bottom line:\nYes. A member may speak twice to a synthetic question [SO 928].", [permit]), false);
});

test("shared citation label: one pack per unit, only when the bodies differ", () => {
  const a = { citationLabel: "SO 946", sectionContent: "(1) The report is printed." };
  const b = { citationLabel: "SO 946", sectionContent: "(1) The report need not be printed." };
  const c = { citationLabel: "SO 947", sectionContent: "(1) Another unit." };
  assert.deepEqual(sameLabelVariants([a, b, c]), [[a, c], [b, c]]);
  assert.deepEqual(sameLabelVariants([a, { ...a }, c]), []);
  assert.deepEqual(sameLabelVariants([a, c]), []);
});

test("decision rule answer: every bare denied value is a denial the rule does not state (lock-in)", () => {
  const unit = { citationLabel: "SO 955", sectionContent: "(1) The synthetic review panel reaches decisions on the basis of an overwhelming majority of members." };
  for (const value of ["majority", "a majority", "the majority", "majority vote", "vote", "a vote", "ballot", "unanimity", "consensus"]) {
    const answer = `No. The synthetic review panel reaches decisions on the basis of an overwhelming majority of members, not by ${value} [SO 955(1)].`;
    assert.equal(decisionGroundUnshown(answer, [unit]), true, value);
  }
});

// Fifteen act pairs that must never be merged: no form of one side shares an
// act with a form of the other. Where both sides use one verb, the words that tell them apart are compared.
const BARRED_MERGES: Array<[string, string[], string[]]> = [
  ["adjourn the House / suspend the sitting", ["adjourn", "adjourns", "adjourned", "adjournment"], ["suspend", "suspends", "suspended", "suspension"]],
  ["withdraw from the House / expel", ["withdraw", "withdraws", "withdrawn", "withdrawal"], ["expel", "expels", "expelled", "expulsion"]],
  ["name a member / suspend a member", ["name", "names", "named", "naming"], ["suspend", "suspends", "suspended", "suspension"]],
  ["suspend a member / suspend the sitting", ["member", "members"], ["sitting", "sittings"]],
  ["adjourn the House / adjourn the debate", ["house"], ["debate", "debates"]],
  ["a member ordered to withdraw / strangers ordered to withdraw, withdraw a motion", ["member", "members", "house"], ["strangers", "stranger", "motion", "motions"]],
  ["leave of the House / leave to introduce", ["house"], ["introduce", "introduced", "introduction"]],
  ["division / voice vote", ["division", "divisions"], ["voice", "voices"]],
  ["personal vote / party vote", ["personal"], ["party"]],
  ["refer / report", ["refer", "refers", "referred", "referral"], ["report", "reports", "reported"]],
  ["amend / replace", ["amend", "amends", "amended", "amending", "amendment"], ["replace", "replaces", "replaced", "substitute", "substitution"]],
  ["table / present", ["table", "tables", "tabled"], ["present", "presents", "presented", "presentation"]],
  ["move / second", ["move", "moves", "moved", "moving", "motion", "mover"], ["second", "seconds", "seconded", "seconder"]],
  ["point of order / ruling", ["point", "order"], ["ruling", "ruled"]],
  ["closure / adjourn the House", ["closure", "closures"], ["adjourn", "adjourns", "adjourned", "adjournment"]],
];
test("act matcher: the 15 barred merges stay distinct (lock-in)", () => {
  assert.equal(BARRED_MERGES.length, 15);
  for (const [name, left, right] of BARRED_MERGES) {
    const merged = left.flatMap((l) => right.filter((r) => sameAct(l, r) || sameAct(r, l)).map((r) => `${l}=${r}`));
    assert.deepEqual(merged, [], name);
  }
});
