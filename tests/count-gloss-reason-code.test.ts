import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { claimRemovalCode, pruneValidatedAnswerContent } from "../lib/procedural-reasoning";

// Count gloss rule. A claim whose cited unit is admitted, and whose only failing part is the count gloss in its
// bracket, is withheld with the reason unverified_count. A claim whose cited unit is not admitted keeps
// citation_not_admitted. The claims and the quoted unit texts are CONSTRUCTED, except the bells claim, whose
// unit text is the 2026 pack section. The two fixture-only claims cite fixture text and are not scored as
// authority: they pin the reason code only.

const pack = JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")) as {
  sections: Array<{ heading: string; content: string }>;
};
const packText = (heading: string) => {
  const content = pack.sections.find((section) => section.heading === heading)?.content;
  assert.ok(content, heading);
  return content;
};

type Pin = { name: string; claim: string; unit: string; text: () => string; fixtureOnly?: boolean };

const quorum = (text: string) => () => text;
const pins: Pin[] = [
  { name: "bounded count, and more", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is 20 members and more.") },
  { name: "bounded count, at least", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is 20 members at least.") },
  { name: "bounded count, at most", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is 20 members at most.") },
  { name: "bounded count, at a minimum", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is 20 members at a minimum.") },
  { name: "bounded count, as a minimum", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is 20 members as a minimum.") },
  { name: "bounded count, or thereabouts", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is 20 members or thereabouts.") },
  { name: "bounded count, or so", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is 20 members or so.") },
  { name: "count with a tail", claim: "Noted [SO 990 (3 days)].", unit: "SO 990", text: quorum("A reply is due 3 days or such longer period as the Speaker allows.") },
  { name: "range, N to M", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is 10 to 20 members.") },
  { name: "range, from N to M", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is from 10 to 20 members.") },
  { name: "range, N - M", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is 10 - 20 members.") },
  { name: "alternative, N or M", claim: "Noted [SO 990 (20 members)].", unit: "SO 990", text: quorum("A quorum is 10 or 20 members.") },
  { name: "count with a qualification in the pack unit", claim: "The bells are rung [SO 993 (7 minutes)].", unit: "SO 993", text: () => packText("Ringing of bells for vote") },
  { name: "fixture-only, another number in the unit", claim: "Noted [SO 990 (20 members present)].", unit: "SO 990", text: quorum("A quorum is 20 members present, and a committee has 10 members."), fixtureOnly: true },
  { name: "fixture-only, another number in the unit, word count", claim: "Noted [SO 990 (two members)].", unit: "SO 990", text: quorum("Two members may second the motion in a House of 120."), fixtureOnly: true },
];

test("Count gloss rule: 15 pinned claims, 2 of them fixture-only", () => {
  assert.equal(pins.length, 15);
  assert.equal(pins.filter((pin) => pin.fixtureOnly).length, 2);
});

for (const pin of pins) {
  test(`Count gloss rule CONSTRUCTED: ${pin.name} is withheld as unverified_count${pin.fixtureOnly ? " (fixture-only, not scored as authority)" : ""}`, () => {
    const authorities = [{ citationLabel: pin.unit, sectionContent: pin.text() }];
    const pruned = pruneValidatedAnswerContent({ answerText: pin.claim, authorities });
    assert.equal(pruned.prunedText.trim(), "", pin.claim);
    assert.deepEqual(pruned.removedLines, [pin.claim]);
    assert.deepEqual(pruned.removalCodes, ["unverified_count"]);
    assert.equal(claimRemovalCode(pin.claim, new Set([pin.unit])), "unverified_count");
  });
}

test("Count gloss rule: a unit that is not admitted keeps citation_not_admitted", () => {
  const allowed = new Set(["SO 990"]);
  assert.equal(claimRemovalCode("Noted [SO 991 (20 members)].", allowed), "citation_not_admitted");
  assert.equal(claimRemovalCode("Noted [SO 990(1) (20 members)].", allowed), "citation_not_admitted");
  assert.equal(claimRemovalCode("Noted [SO 990 (20 members); SO 991].", allowed), "citation_not_admitted");
  assert.equal(claimRemovalCode("Noted [SO 990 (20 members)] [SO 991].", allowed), "citation_not_admitted");
  assert.equal(claimRemovalCode("Noted [SO 990, 40 members, SO 991].", allowed), "citation_not_admitted");
  assert.equal(claimRemovalCode("Noted [SO 991, 40 members, SO 990].", allowed), "citation_not_admitted");
  const pruned = pruneValidatedAnswerContent({
    answerText: "Noted [SO 991 (20 members)].",
    authorities: [{ citationLabel: "SO 990", sectionContent: "A quorum is 20 members." }],
  });
  assert.deepEqual(pruned.removalCodes, ["citation_not_admitted"]);
});

test("Count gloss rule: a gloss that is not read as a count keeps citation_not_admitted", () => {
  const allowed = new Set(["SO 990"]);
  assert.equal(claimRemovalCode("Noted [SO 990 (2 or more members)].", allowed), "citation_not_admitted");
  assert.equal(claimRemovalCode("Noted [SO 990 (fifth member)].", allowed), "citation_not_admitted");
});

test("Count gloss rule: a percentage, a fraction, a clock time or an open-ended count is not a count gloss", () => {
  const one = new Set(["SO 990"]);
  for (const line of [
    "Noted [SO 990 (five pm)].",
    "Noted [SO 990 (ten o clock)].",
    "Noted [SO 990 (ten o\u0027clock)].",
    "Noted [SO 990 (ten o\u2019clock)].",
    "Noted [SO 990 (five per cent)].",
    "Noted [SO 990 (5%)].",
    "Noted [SO 990 (five %)].",
    "Noted [SO 990, 5%].",
    "Noted [SO 990 (ten percent)].",
    "Noted [SO 990, 2 or more members].",
    "Noted [SO 990 (2 or more members)].",
    "Noted [SO 990, 12 noon].",
    "Noted [SO 990 (twelve noon)].",
    "Noted [SO 990 (twelve midnight)].",
  ]) {
    assert.equal(claimRemovalCode(line, one), "citation_not_admitted", line);
  }
  assert.equal(claimRemovalCode("Noted [SO 995 (twenty-five per cent)].", new Set(["SO 995"])), "citation_not_admitted");
  assert.equal(claimRemovalCode("Noted [SO 994, 2/3 majority].", new Set(["SO 994"])), "citation_not_admitted");
  const pruned = pruneValidatedAnswerContent({
    answerText: "Noted [SO 990 (five pm)].",
    authorities: [{ citationLabel: "SO 990", sectionContent: "A quorum is 20 members." }],
  });
  assert.equal(pruned.prunedText.trim(), "");
  assert.deepEqual(pruned.removalCodes, ["citation_not_admitted"]);
  assert.equal(claimRemovalCode("Noted [SO 990, 40 members].", one), "unverified_count");
  assert.equal(claimRemovalCode("Noted [SO 990 (five minutes)].", one), "unverified_count");
});

test("Count gloss rule: a count bracket with no label is still unverified_count, and an admitted bare label is kept", () => {
  const allowed = new Set(["SO 990"]);
  assert.equal(claimRemovalCode("Noted [40 working days].", allowed), "unverified_count");
  assert.equal(claimRemovalCode("Noted [SO 990, 40 members].", allowed), "unverified_count");
  const kept = pruneValidatedAnswerContent({
    answerText: "Noted [SO 990].",
    authorities: [{ citationLabel: "SO 990", sectionContent: "A quorum is 20 members." }],
  });
  assert.deepEqual(kept.removalCodes, []);
  assert.equal(kept.prunedText.trim(), "Noted [SO 990].");
});
