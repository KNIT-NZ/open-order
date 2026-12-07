// Claim-support verifier: unit vectors. Synthetic units written here; no corpus text and no model call.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  checkPolarity,
  claimModality,
  claimSegments,
  covers,
  lemma,
  normaliseQuoteStrict,
  polarityKinds,
  producerView,
  provisionLeaves,
  qualifierMarkers,
  questionModality,
  quoteOccursStrict,
  servedTextVerified,
  textFingerprint,
  verifyClaimSupport,
  witnessCandidates,
  type VerifierInput,
  type VerifierUnit,
} from "../lib/ai/claim-support-verifier";

const QUOTE = "The House may suspend the sitting when the Speaker so decides.";
const RICH = [
  "(1) The Speaker may suspend the sitting if grave disorder arises in the House.",
  "(2) No member may interrupt the Speaker while the Speaker is on their feet.",
  "(3) A member need not rise when a division is called.",
  "(4) The Speaker may\u2014",
  "(a) name a member; or",
  "(b) order a member to withdraw.",
  "(5) The Clerk must record every suspension of the sitting in the journal.",
  "(6) The Deputy Speaker and the Clerk may jointly sign the record.",
  "(7) A member may give notice of a motion for the nomination of a select committee.",
  "(8) A bill passed by the House must be sent to the Governor-General.",
  "(9) The sitting may be suspended.",
  "(10) Subject to Standing Order 2, a member may speak twice.",
  "(11) Except as otherwise provided, a member may speak once.",
  "(12) The Speaker must announce the adjournment of the House.",
  "(13) A member may speak for 10 minutes.",
  "(14) The sitting may be suspended by resolution of the House.",
  "(15) The Speaker may order the suspending of a sitting.",
  "(16) The Clerk must record the sitting time when the Speaker so directs.",
].join("\n");
const unit = (label: string, id: string, body: string, corpus = "standing_orders", heading = "Order"): VerifierUnit => ({
  sectionId: id, citationLabel: label, documentCorpus: corpus, heading, sectionContent: body,
});
const SO1 = unit("SO 1", "s1", QUOTE, "standing_orders", "Suspension");
const SO2 = unit("SO 2", "s2", "(1) A member may speak twice only with the leave of the House.");
const SO7 = unit("SO 7", "s7", RICH);
const SR = unit("SR 12/3", "r12", "The Speaker has ruled that the House may suspend the sitting when the Speaker so decides.", "speakers_rulings");
const SR_NORM = unit("SR 14/1", "r14", "The House may suspend the sitting when the Speaker so decides.", "speakers_rulings");
const UNITS = [SO1, SO2, SO7, SR, SR_NORM];

function input(question: string, answerText: string, extra: Partial<VerifierInput> = {}): VerifierInput {
  return {
    question, answerText, authorities: UNITS, askedAct: null, corpus: { editionOk: true },
    producerViews: [producerView(UNITS)], routeAuthoredLines: new Set<string>(), ...extra,
  };
}
const BL = (line: string, rest = "") => `Bottom line:\n${line}${rest ? `\n\nWhat this means:\n${rest}` : ""}`;
function codes(question: string, answerText: string, extra: Partial<VerifierInput> = {}): string[] {
  const result = verifyClaimSupport(input(question, answerText, extra));
  return result.ok ? [] : result.codes;
}
const passes = (question: string, answerText: string, extra: Partial<VerifierInput> = {}) =>
  assert.deepEqual(codes(question, answerText, extra), [], answerText);
const fails = (expected: string[], question: string, answerText: string, extra: Partial<VerifierInput> = {}) =>
  assert.deepEqual(codes(question, answerText, extra), expected, answerText);

const HOUSE_Q = "May the House suspend the sitting?";
const SPEAKER_Q = "May the Speaker suspend the sitting?";

test("strict normalisation folds whitespace, quote and dash glyphs and invisible characters only", () => {
  assert.equal(normaliseQuoteStrict("a\u00A0b\u2009c\u202Fd\n e"), "a b c d e");
  assert.equal(normaliseQuoteStrict("\u201Cx\u201D \u2018y\u2019 \u00ABz\u00BB"), "\"x\" 'y' \"z\"");
  assert.equal(normaliseQuoteStrict("a\u2013b\u2014c\u2212d"), "a-b-c-d");
  assert.equal(normaliseQuoteStrict("sus\u00ADpend\u200B"), "suspend");
  assert.equal(normaliseQuoteStrict("The House"), "The House", "no case fold");
  assert.equal(normaliseQuoteStrict("e\u0301"), "\u00E9", "NFC");
});

test("a quote is verbatim inside one item, with no case change, ellipsis or insertion", () => {
  assert.deepEqual(quoteOccursStrict(QUOTE, "The House may suspend the sitting"), { ok: true });
  assert.deepEqual(quoteOccursStrict(QUOTE, "The House may suspend the sitting when the Speaker so decides."), { ok: true });
  assert.deepEqual(quoteOccursStrict(QUOTE, "The\u00A0House may suspend the sitting,"), { ok: true }, "one trailing mark is dropped from the needle");
  assert.deepEqual(quoteOccursStrict(QUOTE, "the house may suspend the sitting"), { ok: false, code: "verify_quote_not_verbatim" });
  assert.deepEqual(quoteOccursStrict(QUOTE, "The House may ... decides"), { ok: false, code: "verify_quote_ellipsis" });
  assert.deepEqual(quoteOccursStrict(QUOTE, "The House may \u2026 decides"), { ok: false, code: "verify_quote_ellipsis" });
  assert.deepEqual(quoteOccursStrict(QUOTE, "The House may [at once] suspend"), { ok: false, code: "verify_quote_insert" });
  assert.deepEqual(quoteOccursStrict(RICH, "if grave disorder arises in the House. (2) No member may"), { ok: false, code: "verify_quote_span" });
  assert.deepEqual(quoteOccursStrict(QUOTE, ""), { ok: false, code: "verify_quote_not_verbatim" });
  assert.deepEqual(quoteOccursStrict(QUOTE, "."), { ok: false, code: "verify_quote_not_verbatim" });
});

test("provision leaves carry their lead-in lines", () => {
  const leaves = provisionLeaves(RICH);
  const item = leaves.find((leaf) => leaf.text.startsWith("(a)"));
  assert.deepEqual(item?.ancestors, ["(4) The Speaker may\u2014"]);
  assert.equal(item?.level, 2);
  const top = leaves.find((leaf) => leaf.text.startsWith("(5)"));
  assert.deepEqual(top?.ancestors, []);
  const roman = provisionLeaves("(1) Lead\u2014\n(a) item\u2014\n(i) sub one\n(ii) sub two\n(h) h\n(i) letter i");
  assert.deepEqual(roman.map((leaf) => leaf.level), [1, 2, 3, 3, 2, 2]);
  const plain = provisionLeaves("Intro line.\nSecond line.");
  assert.deepEqual(plain.map((leaf) => leaf.ancestors.length), [0, 0]);
});

test("witness candidates: sentences, a pinned item with its lead-in, and whole list paragraphs; never the heading", () => {
  const pinned = witnessCandidates(SO7, "SO 7(4)(a)") ?? [];
  assert.deepEqual(pinned.map((span) => span.kind), ["sentence", "item"]);
  assert.equal(pinned[1].text, "The Speaker may\u2014 name a member; or");
  const whole = witnessCandidates(SO7, "SO 7(4)") ?? [];
  const paragraph = whole.find((span) => span.kind === "paragraph");
  assert.deepEqual(paragraph?.listItems, ["name a member; or", "order a member to withdraw."]);
  assert.equal(witnessCandidates(SO7, "SO 7(99)"), null);
  const headed = unit("SO 9", "s9", "Suspension\nThe House may suspend the sitting.", "standing_orders", "Suspension");
  assert.deepEqual((witnessCandidates(headed, "SO 9") ?? []).map((span) => span.text), ["The House may suspend the sitting."]);
});

test("lemmas fold inflection and the closed derivational endings", () => {
  for (const [a, b] of [["suspension", "suspend"], ["suspended", "suspend"], ["suspending", "suspend"], ["adjournment", "adjourn"],
    ["nomination", "nominate"], ["election", "elect"], ["decision", "decides"], ["decided", "decide"], ["sittings", "sitting"],
    ["committed", "commit"], ["applies", "applied"], ["speakers", "speaker"], ["consideration", "considered"]]) {
    assert.equal(lemma(a), lemma(b), `${a} ~ ${b}`);
  }
  for (const [a, b] of [["motion", "move"], ["permit", "require"], ["speaker", "speak"]]) assert.notEqual(lemma(a), lemma(b), `${a} !~ ${b}`);
  assert.equal(lemma("ab"), "ab");
});

test("coverage needs every content lemma and every number of the claim in the span", () => {
  assert.equal(covers({ proposition: "The House may suspend the sitting." }, { text: QUOTE }), true);
  assert.equal(covers({ proposition: "The House may pause the sitting." }, { text: QUOTE }), false);
  assert.equal(covers({ proposition: "A member may speak for 10 minutes." }, { text: "A member may speak for 10 minutes." }), true);
  assert.equal(covers({ proposition: "A member may speak for 15 minutes." }, { text: "A member may speak for 10 minutes." }), false);
  assert.equal(covers({ proposition: "A member may speak for ten minutes." }, { text: "A member may speak for 10 minutes." }), false);
  assert.equal(covers({ proposition: "The House is entitled to suspend the sitting." }, { text: QUOTE }), true);
  assert.equal(covers({ proposition: "the may" }, { text: QUOTE }), false, "a claim with no content word is never covered");
});

test("negation kinds: prohibition, no duty and plain negative are told apart", () => {
  assert.deepEqual([...polarityKinds("No member may interrupt the Speaker.")], ["prohibition"]);
  assert.deepEqual([...polarityKinds("A member need not rise.")], ["no_duty"]);
  assert.deepEqual([...polarityKinds("A member is not required to rise.")], ["no_duty"]);
  assert.deepEqual([...polarityKinds("A member must not rise.")], ["prohibition"]);
  assert.deepEqual([...polarityKinds("A member cannot rise.")], ["prohibition"]);
  assert.deepEqual([...polarityKinds("A member is not permitted to rise.")], ["prohibition"]);
  assert.deepEqual([...polarityKinds("The motion is not debated.")], ["negative"]);
  assert.deepEqual([...polarityKinds("Notice is given not later than 10 am.")], []);
  assert.deepEqual([...polarityKinds("The House may suspend the sitting.")], []);
  assert.equal(checkPolarity({ proposition: "A member must not rise." }, { scope: "A member need not rise." }), "verify_negation");
  assert.equal(checkPolarity({ proposition: "A member need not rise." }, { scope: "A member need not rise." }), null);
  assert.equal(checkPolarity({ proposition: "A member may rise." }, { scope: "No member may rise." }), "verify_negation");
  assert.equal(checkPolarity({ proposition: "No member may rise and nothing is said." }, { scope: "No member may rise." }), "verify_negation");
});

test("modality classes, and the question's modality", () => {
  assert.equal(claimModality("The House may suspend the sitting."), "permission");
  assert.equal(claimModality("The House is entitled to suspend the sitting."), "permission");
  assert.equal(claimModality("The Clerk must record it."), "duty");
  assert.equal(claimModality("The Clerk shall record it."), "duty");
  assert.equal(claimModality("The Clerk is required to record it."), "duty");
  assert.equal(claimModality("The Clerk records it."), "declarative");
  assert.equal(claimModality("No member may rise."), "prohibition");
  assert.equal(claimModality("A member need not rise."), "no_duty");
  assert.equal(claimModality("The Speaker has ruled that the House may sit."), "practice");
  assert.equal(claimModality("The Speaker may sit and must report."), "unknown");
  assert.equal(claimModality("No member may rise and a member need not sit."), "unknown");
  assert.equal(questionModality("Must the Clerk record a suspension?"), "duty");
  assert.equal(questionModality("Is the Clerk required to record it?"), "duty");
  assert.equal(questionModality("Does the Clerk have to record it?"), "duty");
  assert.equal(questionModality("May the House suspend the sitting?"), "permission");
  assert.equal(questionModality("Is a member allowed to speak?"), "permission");
  assert.equal(questionModality("Who may suspend the sitting?"), "permission");
  assert.equal(questionModality("What does the provision say?"), "other");
});

test("qualifier markers are read with their arms", () => {
  assert.deepEqual(qualifierMarkers("A member may speak twice only with the leave of the House."), [
    { group: "only", member: "only", arm: "" },
    { group: "consent", member: "with the leave of", arm: "the House" },
  ]);
  assert.deepEqual(qualifierMarkers("The Speaker may act only if asked, unless the House objects."), [
    { group: "only_if", member: "only if", arm: "asked" },
    { group: "exception", member: "unless", arm: "the House objects" },
  ]);
});

test("segments: headings, cite-after-stop, Yes merged, pieces split at each citation, route-written text skipped", () => {
  const { segments, uncited } = claimSegments([
    "No checked answer. Treat the listed sources as starting points only.",
    "Bottom line:",
    "Yes. The House may suspend the sitting. [SO 1] It is common.",
    "",
    "What this means:",
    "- The House may suspend [SO 1] and the Speaker decides [SO 7(1)]. [SO 2] has not been confirmed to govern the specific act asked about.",
  ].join("\n"), new Set(["No checked answer. Treat the listed sources as starting points only.", "[SO 2] has not been confirmed to govern the specific act asked about."]));
  assert.deepEqual(segments.map((segment) => [segment.proposition, segment.citations, segment.isBottomLine, segment.isFirstBottomLine, segment.answerPolarity]), [
    ["The House may suspend the sitting.", ["SO 1"], true, true, "yes"],
    ["The House may suspend", ["SO 1"], false, false, null],
    ["the Speaker decides.", ["SO 7(1)"], false, false, null],
  ]);
  assert.deepEqual(uncited, ["It is common."]);
  const quoted = claimSegments("Bottom line:\nIt says \"a. b\" [SO 1].", new Set());
  assert.deepEqual(quoted.segments.map((segment) => segment.quotes), [["a. b"]]);
  const framed = claimSegments("Bottom line:\nUnder SO 7(1), the Speaker may suspend the sitting [SO 7(1)].", new Set());
  assert.equal(framed.segments[0].proposition, "the Speaker may suspend the sitting.");
  const noLead = claimSegments("Bottom line:\nNo member may interrupt the Speaker [SO 7(2)].", new Set());
  assert.equal(noLead.segments[0].answerPolarity, null, "a leading No that is a determiner is not an answer word");
});

test("verbatim-supported claims pass, in every claim form the check reads", () => {
  passes(HOUSE_Q, BL(`${QUOTE} [SO 1]`));
  passes(HOUSE_Q, BL("The House may suspend the sitting when the Speaker so decides. [SO 1]"));
  passes(HOUSE_Q, BL(`"The House may suspend the sitting when the Speaker so decides" [SO 1].`));
  passes(SPEAKER_Q, BL("The Speaker may suspend the sitting if grave disorder arises in the House [SO 7(1)]."));
  passes(SPEAKER_Q, BL("The sitting may be suspended by the Speaker if grave disorder arises in the House [SO 7(1)].")); // passive
  passes("Must a bill be sent to the Governor-General?", BL("A bill that the House has passed must be sent to the Governor-General [SO 7(8)].")); // participle
  passes("May a member give notice?", BL("A member may give notice of a motion to nominate a select committee [SO 7(7)].")); // -ation
  passes("Must the Speaker announce it?", BL("The Speaker must announce that the House is adjourned [SO 7(12)].")); // -ment
  passes("Must the Clerk record a suspension?", BL("The Clerk must record every suspended sitting in the journal [SO 7(5)].")); // -sion to participle
  passes("Must the Clerk record a suspension?", BL("The Clerk records every suspension of the sitting in the journal [SO 7(5)].")); // declarative from duty
  passes("May a member interrupt the Speaker?", BL("No member may interrupt the Speaker while the Speaker is on their feet [SO 7(2)]."));
  passes("May a member interrupt the Speaker?", BL("No. No member may interrupt the Speaker while the Speaker is on their feet [SO 7(2)]."));
  passes("Must a member rise when a division is called?", BL("A member need not rise when a division is called [SO 7(3)]."));
  passes("May the Speaker name a member?", BL("The Speaker may name a member [SO 7(4)(a)]."));
  passes("May the Speaker name a member?", BL("The Speaker may name a member or order a member to withdraw [SO 7(4)]."));
  passes("Who may sign the record?", BL("The Deputy Speaker and the Clerk may jointly sign the record [SO 7(6)]."));
  passes(HOUSE_Q, BL("The Speaker has ruled that the House may suspend the sitting when the Speaker so decides [SR 12/3]."));
  passes(HOUSE_Q, BL(`${QUOTE} [SO 1]`, "A member may speak for 10 minutes [SO 7(13)]."));
});

test("the deterministic cases the existing checks miss are withheld", () => {
  fails(["verify_quote_not_verbatim"], HOUSE_Q, BL(`The rule reads "the house may suspend the sitting when the speaker so decides" [SO 1].`));
  fails(["verify_quote_not_verbatim"], HOUSE_Q, BL(`The rule says "the House may adjourn at any time" [SO 1].`));
  fails(["verify_no_witness"], HOUSE_Q, BL("The House can pause the sitting whenever it likes [SO 1]."));
  fails(["verify_qual_dropped"], SPEAKER_Q, BL("Yes. The Speaker may suspend the sitting [SO 7(1)]."));
  fails(["verify_modality"], HOUSE_Q, BL("The House must suspend the sitting when the Speaker so decides [SO 1]."));
  fails(["verify_quote_span"], SPEAKER_Q, BL(`The text says "if grave disorder arises in the House. (2) No member may" [SO 7].`));
});

test("claim forms that change the source are withheld", () => {
  fails(["verify_holder_agentless"], SPEAKER_Q, BL("The sitting may be suspended if grave disorder arises in the House [SO 7(1)]."));
  fails(["verify_holder_agentless"], "What does the rule say?", BL("The House may suspend the sitting by resolution [SO 7(14)]."));
  fails(["verify_no_witness"], SPEAKER_Q, BL("The Speaker may suspend the sitting [SO 7(9)]."));
  fails(["verify_no_witness"], SPEAKER_Q, BL("Suspending the sitting is a power the Speaker may use if grave disorder arises in the House [SO 7(1)]."));
  fails(["verify_no_witness"], SPEAKER_Q, BL("The Speaker may order a suspension of the sitting if grave disorder arises in the House [SO 7(1)]."));
  fails(["verify_negation"], "May a member interrupt the Speaker?", BL("It is not the case that a member may interrupt the Speaker while the Speaker is on their feet [SO 7(2)]."));
  fails(["verify_negation"], SPEAKER_Q, BL("The Speaker may not suspend the sitting if grave disorder arises in the House [SO 7(1)]."));
  fails(["verify_negation"], "Must a member rise when a division is called?", BL("No. A member must not rise when a division is called [SO 7(3)]."));
  fails(["verify_negation"], "May a member interrupt the Speaker?", BL("A member may interrupt the Speaker while the Speaker is on their feet [SO 7(2)]."));
});

test("holder: same words, different holder; office modifiers; joint grantees; asked actor", () => {
  fails(["verify_holder_other"], HOUSE_Q, BL("The Speaker may suspend the sitting when the House so decides [SO 1]."));
  fails(["verify_holder_other"], "Who may sign the record?", BL("The Clerk may jointly sign the record [SO 7(6)]."));
  fails(["verify_holder_other"], "Who may sign the record?", BL("The Speaker and the Clerk may jointly sign the record [SO 7(6)]."));
  fails(["verify_holder_asked"], "May the Clerk suspend the sitting?", BL(`${QUOTE} [SO 1]`));
  fails(["verify_holder_null_parse"], SPEAKER_Q, BL("The Speaker may suspend a sitting [SO 7(15)]."));
  fails(["verify_no_witness"], SPEAKER_Q, BL("The Speaker may name a member [SO 7(4)(b)]."));
  const deputy = unit("SO 8", "s8", "The Deputy Speaker may suspend the sitting.");
  fails(["verify_holder_other"], "What may happen?", BL("The Speaker may suspend the sitting [SO 8]."), { authorities: [...UNITS, deputy], producerViews: [producerView([...UNITS, deputy])] });
  fails(["verify_holder_asked"], "May the Speaker suspend the sitting?", BL("The Deputy Speaker may suspend the sitting [SO 8]."), { authorities: [...UNITS, deputy], producerViews: [producerView([...UNITS, deputy])] });
});

test("qualification: every closed-list qualifier is carried; cross-references are checked one hop", () => {
  // One span from one unit: words taken from the referenced unit are not in the referencing span.
  fails(["verify_no_witness"], "What does the rule say?", BL("Subject to Standing Order 2, a member may speak twice only with the leave of the House [SO 7(10); SO 2(1)]."));
  passes("What does the rule say?", BL("A member may speak twice only with the leave of the House [SO 2(1)]."));
  fails(["verify_holder_asked"], "May a member speak twice?", BL("Subject to Standing Order 2, a member may speak twice [SO 7(10); SO 2(1)]."));
  fails(["verify_qual_dropped"], "May a member speak twice?", BL("A member may speak twice [SO 2(1)]."));
  fails(["verify_qual_dropped"], "May a member speak twice?", BL("A member may speak twice only [SO 2(1)]."));
  fails(["verify_qual_dropped"], "What does the rule say?", BL("Subject to Standing Order 2, a member may speak twice [SO 7(10); SO 2(1)]."));
  fails(["verify_xref_unchecked"], "What does the rule say?", BL("Subject to Standing Order 2, a member may speak twice [SO 7(10)]."));
  fails(["verify_qual_dropped"], "What does the rule say?", BL("A member may speak twice [SO 7(10); SO 2(1)]."));
  fails(["verify_xref_unchecked"], "May a member speak once?", BL("Except as otherwise provided, a member may speak once [SO 7(11)]."));
  fails(["verify_qual_dropped"], "May the Speaker name a member?", BL("The Speaker may name a member [SO 7(4)]."));
  fails(["verify_qual_dropped"], HOUSE_Q, BL("The House may suspend the sitting [SO 1]."));
});

test("Bottom line: required, single conferring unit, open conditions, question modality", () => {
  fails(["verify_bottom_line_missing"], HOUSE_Q, `What this means:\n${QUOTE} [SO 1]`);
  fails(["verify_bottom_line_open_condition"], SPEAKER_Q, BL("Yes. The Speaker may suspend the sitting if grave disorder arises in the House [SO 7(1)]."));
  fails(["verify_holder_asked"], "May the Speaker adjourn the House?", BL("Yes. The Speaker may name a member [SO 7(4)(a)]."));
  fails(["verify_modality_question"], "Must the Speaker name a member?", BL("Yes. The Speaker may name a member [SO 7(4)(a)]."));
  passes("May the Speaker name a member?", BL("Yes. The Speaker may name a member [SO 7(4)(a)]."));
  passes("May the Speaker name a member?", BL("Yes. The Speaker may name a member [SO 7(4)(a)]."), { askedAct: { action: "name a member", verb: "name", object: "member" } });
  fails(["verify_bottom_line_composite"], "May the Speaker name a member?", BL("Yes. The Speaker may name a member [SO 7(4)(a)]."), { askedAct: { action: "suspend the sitting", verb: "suspend", object: "sitting" } });
  fails(["verify_unparsed"], "What happens next?", BL("Yes. The Speaker may name a member [SO 7(4)(a)]."));
  fails(["verify_holder_asked"], "May the Speaker name a member?", BL("Yes. The Speaker may name a member [SO 7(4)(a)]."), { unconfirmedLabels: ["SO 7"] });
  fails(["verify_negation"], "May the Speaker name a member?", BL("No. The Speaker may name a member [SO 7(4)(a)]."));
  const rise = { action: "rise", verb: "rise", object: "division" };
  const record = { action: "record a suspension", verb: "record", object: "suspension" };
  // The "when" condition stays open, so a yes or no Bottom line on it is withheld.
  fails(["verify_bottom_line_open_condition"], "Must a member rise when a division is called?", BL("No. A member need not rise when a division is called [SO 7(3)]."), { askedAct: rise });
  passes("Must a member rise when a division is called?", BL("A member need not rise when a division is called [SO 7(3)]."), { askedAct: rise });
  fails(["verify_unparsed"], "Must a member rise when a division is called?", BL("No. A member need not rise when a division is called [SO 7(3)]."));
  fails(["verify_bottom_line_open_condition"], "Must the Clerk record the sitting time?", BL("Yes. The Clerk must record the sitting time when the Speaker so directs [SO 7(16)]."), { askedAct: { action: "record the sitting time", verb: "record", object: "sitting time" } });
  fails(["verify_modality_question"], "May the Clerk record a suspension?", BL("Yes. The Clerk must record every suspension of the sitting in the journal [SO 7(5)]."));
  passes("Must the Clerk record a suspension?", BL("Yes. The Clerk must record every suspension of the sitting in the journal [SO 7(5)]."), { askedAct: record });
  fails(["verify_unparsed"], "Must the Clerk record a suspension?", BL("Yes. The Clerk must record every suspension of the sitting in the journal [SO 7(5)]."));
});

test("citations, rulings, corpus version and the producer's text view", () => {
  fails(["verify_uncited_sentence"], HOUSE_Q, BL(`${QUOTE} [SO 1] This is common practice.`));
  fails(["verify_cite_unresolved"], HOUSE_Q, BL(`${QUOTE} [SO 1]`, "The Standing Orders do not provide any other way [citation not verified]."));
  fails(["verify_cite_unresolved"], HOUSE_Q, BL(`${QUOTE} [SO 99]`));
  fails(["verify_cite_pin"], HOUSE_Q, BL(`${QUOTE} [SO 7(99)]`));
  fails(["verify_regulating_only"], HOUSE_Q, BL("The House may suspend the sitting when the Speaker so decides [SR 14/1]."));
  passes(HOUSE_Q, BL("The House may suspend the sitting when the Speaker so decides [SO 1; SR 14/1]."));
  passes(HOUSE_Q, BL("The House may suspend the sitting when the Speaker so decides [SR 14/1; SO 1]."));
  fails(["verify_corpus_version"], HOUSE_Q, BL(`${QUOTE} [SO 1]`), { corpus: { editionOk: false } });
  passes(HOUSE_Q, BL("The Speaker has ruled that the House may suspend the sitting when the Speaker so decides [SR 12/3]."), { corpus: { editionOk: false } });
  fails(["verify_text_view"], HOUSE_Q, BL(`${QUOTE} [SO 1]`), { producerViews: [] });
  fails(["verify_text_view"], HOUSE_Q, BL(`${QUOTE} [SO 1]`), { producerViews: [producerView(UNITS), producerView(UNITS, { slice: 10 })] });
  fails(["verify_text_view"], HOUSE_Q, BL(`${QUOTE} [SO 1]`), { producerViews: [producerView(UNITS.slice(1))] });
  passes(HOUSE_Q, BL(`${QUOTE} [SO 1]`), { producerViews: [producerView(UNITS), producerView(UNITS, { limit: 1, slice: 4000 })] });
  const result = verifyClaimSupport(input(HOUSE_Q, BL(`${QUOTE} [SO 1] Extra.`, "The House can pause [SO 1].")));
  assert.deepEqual(result, { ok: false, claims: 2, failedClaims: 2, codes: ["verify_uncited_sentence", "verify_no_witness"] });
  assert.deepEqual(verifyClaimSupport(input(HOUSE_Q, BL(`${QUOTE} [SO 1]`))), { ok: true, claims: 1 });
});

test("route-written text is exempt only when it is exactly the route's own string", () => {
  const notice = "No checked answer. Treat the listed sources as starting points only.";
  passes(HOUSE_Q, `${notice}\n\n${BL(`${QUOTE} [SO 1]`)}`, { routeAuthoredLines: new Set([notice]) });
  fails(["verify_uncited_sentence"], HOUSE_Q, `${notice}!\n\n${BL(`${QUOTE} [SO 1]`)}`, { routeAuthoredLines: new Set([notice]) });
  const hedge = "[SO 1] has not been confirmed to govern the specific act asked about.";
  passes(HOUSE_Q, BL(`${QUOTE} [SO 1] ${hedge}`), { routeAuthoredLines: new Set([hedge]) });
  assert.notDeepEqual(codes(HOUSE_Q, BL(`${QUOTE} [SO 1] ${hedge}`)), []);
});

test("fingerprints, producer views and the serve backstop", () => {
  assert.deepEqual(textFingerprint("abc"), { length: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" });
  const view = producerView([{ sectionId: "a", sectionContent: "12345" }, { sectionId: "b", sectionContent: "x" }], { limit: 1, slice: 2 });
  assert.deepEqual([...view.keys()], ["a"]);
  assert.deepEqual(view.get("a"), textFingerprint("12"));
  assert.equal(servedTextVerified(null, "x"), false);
  assert.equal(servedTextVerified(undefined, "x"), false);
  assert.equal(servedTextVerified("x", "x "), false);
  assert.equal(servedTextVerified("x", "x"), true);
});

test("the verifier fails closed on input it cannot read", () => {
  const broken = { ...input(HOUSE_Q, BL(`${QUOTE} [SO 1]`)), producerViews: null } as unknown as VerifierInput;
  assert.deepEqual(verifyClaimSupport(broken), { ok: false, claims: 0, failedClaims: 0, codes: ["verify_unparsed"] });
});

test("every code fits the trace counter charset", () => {
  const source = readFileSync(new URL("../lib/ai/claim-support-verifier.ts", import.meta.url), "utf8");
  const found = [...source.matchAll(/"(verify_[a-z_]+)"/g)].map((match) => match[1]);
  assert.ok(found.length >= 25);
  for (const code of found) assert.match(code, /^[a-z0-9_]{1,40}$/);
});

test("the module is pure: no environment read, no console, no file or network access, no await, no model call", () => {
  const source = readFileSync(new URL("../lib/ai/claim-support-verifier.ts", import.meta.url), "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const pattern of [/process\.env/, /\bconsole\./, /\bawait\b/, /\basync\b/, /node:fs/, /node:net/, /node:http/, /\bfetch\(/, /@\/lib\/ai\/(?:index|gemini|groq|openai|cloudflare|provider)/]) {
    assert.equal(pattern.test(code), false, String(pattern));
  }
});
