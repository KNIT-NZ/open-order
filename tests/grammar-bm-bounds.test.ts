import assert from "node:assert/strict";
import test from "node:test";
import { countClaimFailure } from "../lib/citations/grammar";

// Comparator bounds in the count check: "not later than", "not earlier than", "not more than" and "not less than"
// written before a count are bounds, not negations. Such a sentence serves only when the comparator, number, unit
// and anchor match the cited unit; a claim that restates a bounded sentence without its limit withholds. Appendix
// single-row witnesses stay withheld. All inputs are CONSTRUCTED; none is row text.

const so = (n: string, body: string) => ({ citationLabel: `SO ${n}`, sectionContent: body });
const S9 = so("9", "(1) The Government must, not more than 60 working days after a committee report is presented, present a response to the House.\n\n(2) No response is required for reports on the Estimates.");
const check = (claim: string, authorities = [S9]) => countClaimFailure(claim, authorities);
const BOUND = "The Government must, not more than 60 working days after a committee report is presented, present a response to the House";

test("Comparator bound CONSTRUCTED: a bound copied with its number, unit and anchor serves, pinned or not", () => {
  assert.equal(check("SO 9(1) requires the Government, not more than 60 working days after a committee report is presented, to present a response to the House [SO 9(1)]."), null);
  assert.equal(check(`${BOUND} [SO 9].`), null);
  assert.equal(check(`${BOUND} [SO 9(1)].`), null);
  assert.equal(check(`${BOUND.replace("60", "sixty")} [SO 9].`), null);
});

test("Comparator bound CONSTRUCTED: a wrong number, unit, comparator or anchor, or an extra negation, withholds", () => {
  for (const claim of [
    BOUND.replace("60", "50"),
    BOUND.replace("60", "90"),
    BOUND.replace("working days", "days"),
    BOUND.replace("not more than", "not less than"),
    BOUND.replace("after a committee report is presented", "after the bill is introduced"),
    BOUND.replace("The Government must,", "The Government need not respond, but must,"),
  ]) {
    assert.notEqual(check(`${claim} [SO 9].`), null, claim);
    assert.notEqual(check(`${claim} [SO 9(1)].`), null, claim);
  }
});

test("Comparator bound CONSTRUCTED: a claim that drops the limit of a bounded sentence withholds", () => {
  assert.equal(check("SO 9(1) requires the Government to present a response to a committee report to the House [SO 9(1)]."), "missing_limit");
  assert.equal(check("The Government must present a response to the House after a committee report is presented [SO 9]."), "missing_limit");
  // Narrow: a claim that restates the unbounded sentence, or a unit with no bound, is not caught.
  assert.equal(check("No response is required for reports on the Estimates [SO 9]."), null);
  assert.equal(check("SO 9(2) exempts reports on the Estimates from the response requirement [SO 9(2)]."), null);
  assert.equal(check("The Government must present a response to the House [SO 3].", [so("3", "(1) The Government must present a response to the House.")]), null);
  // Narrow: a sentence of the same unit without a bound that matches the claim better is the one restated.
  const two = [so("14", "(1) A reply is due not more than 5 sitting days after notice of the question is given.\n(2) A reply to the question is given after notice by the Minister.")];
  assert.equal(check("A reply to the question is given after notice by the Minister [SO 14].", two), null);
});

test("Comparator bound CONSTRUCTED: the restatement threshold is fixed at 60 percent of the content words", () => {
  // Ten content words once the bound and its count are set aside: clerk after vote publish written notice listing amendments agreed members.
  const s = [so("2", "(1) The Clerk must, not later than 10 sitting days after the vote, publish written notice listing amendments agreed by members.")];
  assert.equal(check("The Clerk must publish notice listing amendments after it [SO 2].", s), "missing_limit");
  assert.equal(check("The Clerk must publish notice listing amendments [SO 2].", s), null);
});

test("Comparator bound CONSTRUCTED: each bound phrase serves its match and withholds a mismatch, on either side", () => {
  const cases: Array<[string, string, string]> = [
    ["not later than", "10 sitting days", "12 sitting days"],
    ["not earlier than", "3 working days", "3 days"],
    ["not more than", "60 working days", "61 working days"],
    ["not less than", "15 working days", "15 sitting days"],
  ];
  for (const [phrase, count, wrong] of cases) {
    const s = [so("4", `(1) The report must be presented ${phrase} ${count} after referral.`)];
    assert.equal(check(`The report must be presented ${phrase} ${count} after referral [SO 4].`, s), null, phrase);
    assert.notEqual(check(`The report must be presented ${phrase} ${wrong} after referral [SO 4].`, s), null, phrase);
    assert.notEqual(check(`The report must be presented within ${count} after referral [SO 4].`, s), null, phrase);
  }
});

test("Comparator bound CONSTRUCTED: plain negation still withholds, on either side", () => {
  assert.equal(check(`${BOUND.replace("must,", "does not,")} [SO 9].`), "negated");
  assert.equal(check(`${BOUND.replace("must,", "must not,")} [SO 9].`), "negated");
  assert.equal(check("A report must not be presented within 40 working days [SO 6].", [so("6", "(1) A report must not be presented within 40 working days.")]), "negated");
  const neighbour = [so("7", "(1) Unless the House decides, a reply is due not more than 5 sitting days after notice.")];
  assert.equal(check("Unless the House decides, a reply is due not more than 5 sitting days after notice [SO 7].", neighbour), "negated");
  // A bound phrase not written before a count keeps its "not" as a negation.
  assert.equal(check("A reply is not more than a formality, due within 5 sitting days [SO 8].", [so("8", "(1) A reply is due within 5 sitting days.")]), "negated");
});

test("Comparator bound CONSTRUCTED: a pinpoint serves only a bound found once in the own text of the pinned sub-unit", () => {
  assert.notEqual(check(`${BOUND} [SO 9(2)].`), null);
  const twice = [so("10", "(1) A reply is due not more than 5 sitting days after notice.\n(a) A reply is due not more than 5 sitting days after notice.")];
  assert.notEqual(check("A reply is due not more than 5 sitting days after notice [SO 10(1)].", twice), null);
  // Every other count under a pinned label stays withheld, including a bound phrase with a bound written after the count.
  const trail = [so("15", "(1) A reply is due not more than 5 sitting days or thereabouts after notice.")];
  assert.equal(check("A reply is due not more than 5 sitting days or thereabouts after notice [SO 15(1)].", trail), "pinned");
  assert.equal(check("A reply is due within 5 sitting days after notice [SO 11(1)].", [so("11", "(1) A reply is due within 5 sitting days after notice.")]), "pinned");
});

test("Comparator bound CONSTRUCTED: a count outside the pinned sub-unit never serves under the pinpoint", () => {
  const claim = "A reply is due not more than 10 sitting days after notice";
  // A continuation line of a later sub-unit carries the count.
  const continuation = [so("16", "(1) A reply is due as set out below.\n(2) A motion lapses on the day it is reached.\nA reply is due not more than 10 sitting days after notice.")];
  assert.notEqual(check(`${claim} [SO 16(1)].`, continuation), null);
  // Lead text before the first sub-unit carries the count.
  const lead = [so("17", "A reply is due not more than 10 sitting days after notice.\n(1) The Clerk records each reply.\n(2) A motion lapses on the day it is reached.")];
  assert.notEqual(check(`${claim} [SO 17(1)].`, lead), null);
  // The same claim citing the whole unit is checked against all of its text and serves.
  assert.equal(check(`${claim} [SO 17].`, lead), null);
});

test("Comparator bound CONSTRUCTED: clock times and unitless bounds keep their outcomes", () => {
  assert.equal(check("A paper may be presented not later than 1 pm [SO 12].", [so("12", "(1) A paper may be presented not later than 1 pm on a sitting day.")]), "clock");
  assert.equal(check("Process proceedings may be disclosed only within the three limits [SO 13].", [so("13", "(3) Process proceedings may be disclosed only within the three limits.")]), "unitless");
});

test("Comparator bound CONSTRUCTED: an Appendix single-row witness is still withheld", () => {
  const row = [{ citationLabel: "Appendix A table 2 row 10", sectionContent: null }];
  assert.notEqual(countClaimFailure("Each member may speak for not more than 10 minutes [Appendix A table 2 row 10].", row), null);
  assert.equal(countClaimFailure("Each member may speak for 10 minutes [Appendix A table 2 row 10].", row), "no_source");
});
