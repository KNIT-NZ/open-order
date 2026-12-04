import assert from "node:assert/strict";
import test from "node:test";
import { countClaimFailure } from "../lib/citations/grammar";

// Pins for the comparator bounds in the count check. Each test pins current behaviour at one
// edge of the rule, so a change to the threshold, the bound phrases or the unit kinds turns a
// test red. All inputs are CONSTRUCTED; none is row text.

type Authority = { citationLabel: string; sectionContent: string | null };
const so = (n: string, body: string): Authority => ({ citationLabel: `SO ${n}`, sectionContent: body });

test("Comparator bound pin: a restatement just below the 60 percent threshold is not a missing limit", () => {
  // Nine content words once the bound and its count are set aside: clerk after vote publish written notice listing amendments promptly.
  const s = [so("2", "(1) The Clerk must, not later than 10 sitting days after the vote, publish written notice listing amendments promptly.")];
  // Five of nine (about 56 percent) stays below the threshold.
  assert.equal(countClaimFailure("The Clerk must publish notice listing amendments [SO 2].", s), null);
  // Six of nine (about 67 percent) is a restatement that drops the limit.
  assert.equal(countClaimFailure("The Clerk must publish written notice listing amendments [SO 2].", s), "missing_limit");
});

test("Comparator bound pin: an extra word inside a bound phrase keeps its not as a negation", () => {
  for (const phrase of ["not much more than", "not more even than"]) {
    const s = [so("4", `(1) The report must be presented ${phrase} 15 working days after referral.`)];
    assert.equal(countClaimFailure(`The report must be presented ${phrase} 15 working days after referral [SO 4].`, s), "negated", phrase);
    assert.equal(countClaimFailure(`The report must be presented ${phrase} 15 working days after referral [SO 4(1)].`, s), "negated", phrase);
  }
});

test("Comparator bound pin: Appendix clause units are read for pinned bounds and missing limits", () => {
  const app = [{ citationLabel: "Appendix C cl 20", sectionContent: "(1) The report must be presented not more than 15 working days after referral.\n(2) The Clerk records each report." }];
  assert.equal(countClaimFailure("The report must be presented after referral [Appendix C cl 20].", app), "missing_limit");
  assert.equal(countClaimFailure("The report must be presented not more than 15 working days after referral [Appendix C cl 20(1)].", app), null);
  assert.equal(countClaimFailure("The report must be presented within 15 working days after referral [Appendix C cl 20(1)].", app), "pinned");
});

test("Comparator bound pin: not greater than and not fewer than are not bound phrases", () => {
  for (const phrase of ["not greater than", "not fewer than"]) {
    const s = [so("4", `(1) The report must be presented ${phrase} 15 working days after referral.`)];
    assert.equal(countClaimFailure(`The report must be presented ${phrase} 15 working days after referral [SO 4].`, s), "negated", phrase);
    assert.equal(countClaimFailure(`The report must be presented ${phrase} 15 working days after referral [SO 4(1)].`, s), "negated", phrase);
  }
  // Control: the same sentence with a listed bound phrase serves.
  const s = [so("4", "(1) The report must be presented not more than 15 working days after referral.")];
  assert.equal(countClaimFailure("The report must be presented not more than 15 working days after referral [SO 4].", s), null);
});
