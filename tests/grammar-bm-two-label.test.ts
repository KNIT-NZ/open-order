import assert from "node:assert/strict";
import test from "node:test";
import { countClaimFailure } from "../lib/citations/grammar";

// Two unit labels in one clause (a prose mention and a bracket citation) count as one authority only when
// one is an ancestor of the other. The claim then resolves to the most specific unit, and that unit own
// text must hold the count, for any count claim. Otherwise they are two authorities and no count claim is
// made. All inputs are CONSTRUCTED; none is row text.

type Authority = { citationLabel: string; sectionContent: string };
const so = (n: string, body: string): Authority => ({ citationLabel: `SO ${n}`, sectionContent: body });

const CHILD = [so("11", "(1) A reply is due within 5 sitting days after notice.\n(2) A motion lapses on the day it is reached.")];
const SIBLING = [so("11", "(1) A motion lapses on the day it is reached.\n(2) A reply is due within 5 sitting days after notice.")];
const LEAD = [so("11", "A reply is due within 5 sitting days after notice.\n(1) A motion lapses on the day it is reached.\n(2) The Clerk records each reply.")];
const PLAIN = "SO 11(1) requires a reply within 5 sitting days after notice [SO 11].";

const BOUND_CHILD = [so("9", "(1) The Government must, not more than 60 working days after a committee report is presented, present a response to the House.\n\n(2) No response is required for reports on the Estimates.")];
const BOUND_SIBLING = [so("9", "(1) No response is required for reports on the Estimates.\n\n(2) The Government must, not more than 60 working days after a committee report is presented, present a response to the House.")];
const BOUND = "SO 9(1) requires the Government, not more than 60 working days after a committee report is presented, to present a response to the House [SO 9].";

test("Two labels CONSTRUCTED: a parent and child pair resolves to the child, served when the child own text holds the count", () => {
  assert.equal(countClaimFailure(PLAIN, CHILD), null);
  assert.equal(countClaimFailure(BOUND, BOUND_CHILD), null);
});

test("Two labels CONSTRUCTED: a parent and child pair with the count outside the child own text is withheld", () => {
  // The count is in a sibling sub-unit, or in lead text of the parent, but not in the cited child.
  assert.equal(countClaimFailure(PLAIN, SIBLING), "no_match");
  assert.equal(countClaimFailure(PLAIN, LEAD), "no_match");
  assert.equal(countClaimFailure(BOUND, BOUND_SIBLING), "no_match");
  // Control: the parent alone is checked against all of its text and serves.
  assert.equal(countClaimFailure(PLAIN.replace("SO 11(1)", "SO 11"), SIBLING), null);
});

test("Two labels CONSTRUCTED: a pair that is not an ancestor chain makes no count claim", () => {
  const other = so("12", "(1) A reply is due within 5 sitting days after notice.");
  assert.equal(countClaimFailure("SO 12(1) requires a reply within 5 sitting days after notice [SO 11].", [...CHILD, other]), "no_label");
  // A shared prefix is not an ancestor: SO 1 is not the parent of SO 11 or SO 11(1).
  const one = so("1", "(1) A reply is due within 5 sitting days after notice.");
  assert.equal(countClaimFailure("SO 1(1) requires a reply within 5 sitting days after notice [SO 11].", [...CHILD, one]), "no_label");
  assert.equal(countClaimFailure("SO 11 requires a reply within 5 sitting days after notice [SO 1].", [...CHILD, one]), "no_label");
  assert.equal(countClaimFailure(BOUND.replace("SO 9(1)", "SO 10(1)"), [...BOUND_CHILD, so("10", "(1) A paper is presented.")]), "no_label");
});

test("Two labels CONSTRUCTED: a single pinned label keeps its outcome for a plain count", () => {
  assert.equal(countClaimFailure("A reply is due within 5 sitting days after notice [SO 11(1)].", CHILD), "pinned");
});

test("Two labels CONSTRUCTED: siblings, or a chain with another unit, make no count claim", () => {
  const twelve = so("12", "(1) The Clerk counts.\n(2) A quorum is 3 members.");
  // Two sibling sub-units: neither is an ancestor of the other.
  assert.equal(countClaimFailure("SO 11(1) and SO 11(2) require a reply within 5 sitting days after notice.", CHILD), "no_label");
  // Siblings and their parent: each sibling has an ancestor in the set, but neither holds the other.
  assert.equal(countClaimFailure("SO 11(1) and SO 11(2) require a reply within 5 sitting days after notice [SO 11].", CHILD), "no_label");
  // A chain plus an unrelated unit, or plus a ruling, is more than one authority.
  assert.equal(countClaimFailure("SO 11(1) requires a reply within 5 sitting days after notice [SO 11; SO 12].", [...CHILD, twelve]), "no_label");
  const ruling = { citationLabel: "SR 12/3", sectionContent: "A reply is due within 5 sitting days after notice.", documentCorpus: "speakers_rulings" };
  assert.equal(countClaimFailure("SO 11(1) requires a reply within 5 sitting days after notice [SO 11; SR 12/3].", [...CHILD, ruling]), "no_label");
});

test("Two labels CONSTRUCTED: the chain is found again for each count", () => {
  const twelve = so("12", "(1) The Clerk counts.\n(2) A quorum is 3 members.");
  const first = "SO 11(1) requires a reply within 5 sitting days after notice [SO 11]";
  // Control: the chained first count serves on its own.
  assert.equal(countClaimFailure(`${first}.`, [...CHILD, twelve]), null);
  // The second count has a single pinned label, so the first count chain does not carry over to it.
  assert.equal(countClaimFailure(`${first}; SO 12(2) sets a quorum of 3 members.`, [...CHILD, twelve]), "pinned");
});

test("Two labels CONSTRUCTED: a chain across two clauses of one sentence resolves to the child", () => {
  const across = "SO 11(1) applies; so does SO 11: a reply is due within 5 sitting days after notice.";
  // The count is in the child own text: served, as for the chain in one clause.
  assert.equal(countClaimFailure(across, CHILD), null);
  // The count is in the parent but not in the child own text: withheld, as for the chain in one clause.
  assert.equal(countClaimFailure(across, SIBLING), "no_match");
  assert.equal(countClaimFailure(across, LEAD), "no_match");
});

test("Two labels CONSTRUCTED: the count clause cites the parent alone, so a child cited in another clause does not narrow it", () => {
  // The label comes from the count clause first: the parent whole text serves.
  assert.equal(countClaimFailure("SO 11(1) applies; SO 11 requires a reply within 5 sitting days after notice.", SIBLING), null);
});

test("Two labels CONSTRUCTED: the count clause cites the child alone, so a parent cited in another clause makes no chain", () => {
  // A single pinned label in the count clause keeps its outcome for a plain count.
  assert.equal(countClaimFailure("SO 11 applies; SO 11(1) requires a reply within 5 sitting days after notice.", CHILD), "pinned");
});

test("Two labels CONSTRUCTED: a parent cited first in the clause still resolves to the child (Under SO 11, SO 11(1) ...)", () => {
  const claim = "Under SO 11, SO 11(1) requires a reply within 5 sitting days after notice.";
  // The count is only in a sibling of the child: withheld, not served from the whole parent text.
  assert.equal(countClaimFailure(claim, SIBLING), "no_match");
  // The count is in the child own text: served.
  assert.equal(countClaimFailure(claim, CHILD), null);
});

test("Two labels CONSTRUCTED: a parent and child joined by and, parent first, resolves to the child", () => {
  const claim = "SO 11 and SO 11(1) require a reply within 5 sitting days after notice.";
  assert.equal(countClaimFailure(claim, SIBLING), "no_match");
  assert.equal(countClaimFailure(claim, CHILD), null);
});
