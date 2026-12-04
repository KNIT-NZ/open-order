import assert from "node:assert/strict";
import test from "node:test";
import { countClaimFailure } from "../lib/citations/grammar";

// Count check, dates and ruling numbers. N/M is a date, not a fraction, only on date evidence: a D/M/Y
// triple, a four-digit second number, or "on" or "dated" just before it. A bare N/M with no such evidence
// is still a fraction. A ruling number whose own text does not hold the count is not a label for that
// count while another label remains. Real counts are checked as before. All inputs are CONSTRUCTED.

type Authority = { citationLabel: string; sectionContent: string; documentCorpus?: string };
const so = (n: string, body: string): Authority => ({ citationLabel: `SO ${n}`, sectionContent: body });
const ruling = (n: string, body = ""): Authority => ({ citationLabel: n, sectionContent: body, documentCorpus: "speakers_rulings" });
const A = [so("11", "A reply is due within 5 sitting days after notice."), so("12", "A quorum is 3 members.")];

test("Dates CONSTRUCTED: an N/M with on or dated before it is a date and the claim has no count", () => {
  const sources = [so("39", "The Speaker may act."), ruling("2/10")];
  for (const text of [
    "The order took effect on 2/10 [SO 39].",
    "On 2/10, the Speaker may act [SO 39].",
    "The House rose on 2 / 10 [SO 39].",
    "The order dated 2/10 applies [SO 39].",
  ]) assert.equal(countClaimFailure(text, sources), null, text);
});

test("Dates CONSTRUCTED: an N/M with no date evidence is still a fraction", () => {
  const sources = [so("39", "The Speaker may act."), ruling("2/10")];
  for (const text of ["The order took effect from 2/10 [SO 39].", "Under 2/10 the Speaker may act [SO 39]."]) {
    assert.equal(countClaimFailure(text, sources), "fraction", text);
  }
});

test("Dates and ruling numbers CONSTRUCTED: the probe table", () => {
  const table: Array<[string, string | null]> = [
    ["The House rose on 5/12 [SO 11].", null],
    ["On 5/12/2026 the House sat [SO 11].", null],
    ["A quorum is 3 members, see 5/12 [SO 12].", "fraction"],
    ["The order dated 12/2026 applies [SO 11].", null],
    ["Ruling 151/4 applies [SO 11].", null],
    ["Speakers ruling 151/4 applies [SO 11].", null],
    ["SR 12/3 applies [SO 11].", null],
    ["See 74/2 [SO 11].", null],
    ["See rulings 74/2 and 151/4 [SO 11].", null],
    ["As in 74/2, a reply is due within 5 sitting days after notice [SO 11].", null],
    ["A reply is due within 5 sitting days after notice, as noted on 5/12 [SO 11].", null],
    ["On 5/12 a quorum is 3 members [SO 12].", null],
    ["In 12/2026 a quorum is 3 members [SO 12].", null],
  ];
  for (const [text, expected] of table) assert.equal(countClaimFailure(text, A), expected, text);
});

test("Dates and ruling numbers CONSTRUCTED: a real count beside a date or a ruling number is still checked", () => {
  const table: Array<[string, string]> = [
    ["As in 74/2, a reply is due within 6 sitting days after notice [SO 11].", "no_match"],
    ["A reply is due within 6 sitting days after notice, as noted on 5/12 [SO 11].", "no_match"],
    ["On 5/12 a quorum is 4 members [SO 12].", "no_match"],
    ["On 5/12/2026 a quorum is 4 members [SO 12].", "no_match"],
    ["A quorum is 4 members [SO 12].", "no_match"],
    ["A motion needs 2/3 of members [SO 12].", "fraction"],
    ["A motion needs two-thirds of members [SO 12].", "fraction"],
    ["Speakers ruling 12/3 says a reply is due within 5 sitting days after notice.", "sr"],
  ];
  for (const [text, expected] of table) assert.equal(countClaimFailure(text, A), expected, text);
});

test("Ruling numbers CONSTRUCTED: a ruling whose own text holds the count stays a second label", () => {
  const sources = [...A, ruling("12/3", "A reply is due within 5 sitting days after notice.")];
  assert.equal(countClaimFailure("As in SR 12/3, a reply is due within 5 sitting days after notice [SO 11].", sources), "no_label");
  // The same ruling with no count in its text, or with another value, is not a label for the count.
  assert.equal(countClaimFailure("As in SR 12/3, a reply is due within 5 sitting days after notice [SO 11].", [...A, ruling("12/3")]), null);
  const other = ruling("12/3", "A reply is due within 7 sitting days after notice.");
  assert.equal(countClaimFailure("As in SR 12/3, a reply is due within 5 sitting days after notice [SO 11].", [...A, other]), null);
});
