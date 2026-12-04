import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { countClaimFailure } from "../lib/citations/grammar";

// Count check, claim twins that state a count the cited unit does state, and are still withheld. Each runs as
// a todo naming the remaining cause, which is outside the date and ruling-number rules. The claim text is
// the claim alone with its cite; the unit text is the 2026 pack section (Appendix D clause 7(2) is given
// as its own text). When a todo starts to pass, make it a plain test.

const pack = JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")) as {
  sections: Array<{ citation_label: string; content: string }>;
};
const unit = (label: string) => {
  const content = pack.sections.find((section) => section.citation_label === label)?.content;
  assert.ok(content, label);
  return [{ citationLabel: label, sectionContent: content }];
};
const APPENDIX_D_7_2 = [{ citationLabel: "Appendix D", sectionContent: "(2) Subject to any special arrangements made under paragraph (5), when a question of privilege is referred under this clause, the Privileges Committee’s consideration of that question must commence within 2 working days of the question being referred." }];

const twins: Array<{ claim: string; sources: () => Array<{ citationLabel: string; sectionContent: string }>; cause: string; code: string }> = [
  { claim: "A committee given a notice of motion under this Standing Order must report to the House on it no later than 10 sitting days after the day on which the notice of motion was lodged, unless paragraph (3) applies [SO 331(2)].", sources: () => unit("SO 331"), cause: "the claim sentence reads as negated (unless)", code: "negated" },
  { claim: "The Finance and Expenditure Committee must report on the Budget policy statement within 40 working days of the presentation of that statement to the House [SO 340(2)].", sources: () => unit("SO 340"), cause: "a plain count under a single pinned label", code: "pinned" },
  { claim: "The Finance and Expenditure Committee must report on the statement on the long-term fiscal position within six months of the presentation of that statement [SO 344(3)].", sources: () => unit("SO 344"), cause: "a plain count under a single pinned label", code: "pinned" },
  { claim: "A select committee meeting is adjourned if there is no quorum present within 10 minutes of the time for a meeting to commence [SO 213(3)].", sources: () => unit("SO 213"), cause: "the claim sentence reads as negated (no quorum)", code: "negated" },
  { claim: "All committees must report to the House on their examinations of the Estimates within ten weeks of the delivery of the Budget [SO 346(3)].", sources: () => unit("SO 346"), cause: "a plain count under a single pinned label", code: "pinned" },
  { claim: "An electronic petition can be presented only if it is presented within 6 months of the closing date for signatures [SO 377(7)].", sources: () => unit("SO 377"), cause: "the claim sentence reads as negated (only if)", code: "negated" },
  { claim: "When the Petitions Committee refers a petition to a Minister for response, the Minister must respond to the petition within 60 working days [SO 380(4)].", sources: () => unit("SO 380"), cause: "a plain count under a single pinned label", code: "pinned" },
  { claim: "The relevant Minister must present secondary legislation to the House as soon as practicable, and in any case within 20 working days after the day on which the secondary legislation is made [SO 325A].", sources: () => unit("SO 325A"), cause: "the source sentence holds another number", code: "other_number" },
  { claim: "A member may withdraw support for a member's bill at any time until 1 pm on the sitting day on which the bill is to be introduced [SO 288(4)].", sources: () => unit("SO 288"), cause: "the claim holds a clock time", code: "clock" },
  { claim: "Subject to any special arrangements made under paragraph (5), the Privileges Committee's consideration of a referred question of privilege must commence within 2 working days of the question being referred [Appendix D cl 7(2)].", sources: () => APPENDIX_D_7_2, cause: "the claim sentence reads as negated (subject to)", code: "negated" },
];

test("Claim twins CONSTRUCTED: each todo below is still withheld for its named cause", () => {
  for (const twin of twins) assert.equal(countClaimFailure(twin.claim, twin.sources()), twin.code, twin.claim);
});

for (const twin of twins) {
  const cite = /\[([^\]]+)\]\.$/.exec(twin.claim)?.[1] ?? "";
  test(`Claim twin CONSTRUCTED: ${cite} with its count is served`, { todo: `withheld: ${twin.cause}` }, () => {
    assert.equal(countClaimFailure(twin.claim, twin.sources()), null);
  });
}
