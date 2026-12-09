// Row holder form pins: by motion names no agent, is permitted to is a modal form, passive participles beyond -ed and
// -en, a subject read across commas, a possessive by-agent, reserved for as an allocation marker, exclusively fronting
// a holder, and verb stems of -sses words. Synthetic units with invented text; invented labels only.
import assert from "node:assert/strict";
import test from "node:test";
import type { VerifierUnit } from "../lib/ai/claim-support-verifier";
import type { Qc1Draft, Qc1Item, VerifiedDraft } from "../lib/ai/qc1-drafter";
import { EXCLUSIVITY_UNSUPPORTED, HOLDER_WIDENED, rowHolderCode, verbStem } from "../lib/ai/qc1-row-holder";

const unit = (key: string, content: string): VerifierUnit => ({ sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content });
const U1 = unit("so-950", "(1) Invented rule text.");
const NO_ASKED = "What does the rule provide on this matter?";
const NEUTRAL = "Invented claim about the matter.";
const item = (span: string, claim = NEUTRAL): Qc1Item => ({ claim, unit_id: "so-950", leaf_id: "(1)", evidence_span: span, second: null });
const verifiedAll = (d: Qc1Draft): VerifiedDraft => ({
  items: d.claims.map((_, index) => ({ kind: "claim" as const, index, ok: true, code: null, stage: null, spans: [] })),
  bottomLine: { ok: true, code: null, via: 0 },
});
const code = (bottom: string, items: Qc1Item[], question = NO_ASKED) => {
  const d: Qc1Draft = { bottom_line: bottom, claims: items, qualifications: [], partials: [] };
  return rowHolderCode(d, verifiedAll(d), [U1], question);
};
const ASK_DECIDE = "Can a member decide the invented matter?";
const SPEAKER_DECIDES = "The Speaker may decide the invented matter.";

test("named holders: by motion of a body names no agent", () => {
  assert.equal(code(NEUTRAL, [item("A member may table the invented paper by motion of the House.", "The House may table the invented paper.")]), HOLDER_WIDENED);
  assert.equal(code(NEUTRAL, [item("A member may table the invented paper by motion of the House.", "A member may table the invented paper.")]), null, "control: the named member");
});

test("named holders: is permitted to is a modal form", () => {
  assert.equal(code(NEUTRAL, [item("The Clerk is permitted to keep the invented roll.", "Any member may keep the invented roll.")]), HOLDER_WIDENED);
  assert.equal(code(NEUTRAL, [item("The Clerk is permitted to keep the invented roll.", "The Clerk may keep the invented roll.")]), null, "control: the named holder");
});

test("widened: passive participles ending in -t, -wn and -ne read their by-agent", () => {
  const span = "The Clerk may send the invented paper.";
  assert.equal(code(NEUTRAL, [item(span, "The invented paper may be sent by a member.")]), HOLDER_WIDENED, "sent");
  assert.equal(code(NEUTRAL, [item(span, "The invented paper may be shown by a member.")]), HOLDER_WIDENED, "shown");
  assert.equal(code(NEUTRAL, [item(span, "The invented paper may be done by a member.")]), HOLDER_WIDENED, "done");
  assert.equal(code(NEUTRAL, [item(span, "The invented paper may be sent by the Clerk.")]), null, "control: the named agent");
});

test("named holders: the subject search reads across commas", () => {
  assert.equal(code(NEUTRAL, [item("The Clerk, at any sitting, may sign the invented roll.", "Any member may sign the invented roll.")]), HOLDER_WIDENED);
  assert.equal(code(NEUTRAL, [item("The Clerk, at any sitting, may sign the invented roll.", "The Clerk may sign the invented roll.")]), null, "control: the named holder");
});

test("named holders: a possessive by-agent names the body", () => {
  assert.equal(code(NEUTRAL, [item("The invented paper may be released by the committee\u0027s decision.", "The Clerk may release the invented paper.")]), HOLDER_WIDENED);
  assert.equal(code(NEUTRAL, [item("The invented paper may be released by the committee\u0027s decision.", "The committee may release the invented paper.")]), null, "control: the named body");
});

test("exclusivity: reserved for is an allocation marker", () => {
  const span = [item("The Speaker may rule on the invented matter.")];
  assert.equal(code("A member may not decide the invented matter; it is reserved for the Speaker.", span, ASK_DECIDE), EXCLUSIVITY_UNSUPPORTED);
  assert.equal(code("A member may not decide the invented matter; it is reserved for the Speaker.", [item("No other person than the Speaker may rule on the invented matter.")], ASK_DECIDE), null, "control: an express term");
});

test("exclusivity: exclusively fronting a holder shapes the bottom line", () => {
  assert.equal(code("Exclusively the Speaker may decide the invented matter.", [item(SPEAKER_DECIDES)]), EXCLUSIVITY_UNSUPPORTED);
  assert.equal(code("Exclusively the Speaker may decide the invented matter.", [item("Only the Speaker may decide the invented matter.")]), null, "control: an express term");
});

test("verb stems: an -sses form shares the stem of its base verb", () => {
  assert.equal(verbStem("passes"), verbStem("pass"));
  assert.equal(verbStem("addresses"), verbStem("address"));
  const bottom = "A member may not pass the invented paper; the Speaker may pass it.";
  const spans = [item("The Speaker may pass the invented paper."), item("No person passes the invented paper except at a sitting.")];
  assert.equal(code(bottom, spans, "Can a member pass the invented paper?"), null);
  assert.equal(code(bottom, [item("The Speaker may pass the invented paper.")], "Can a member pass the invented paper?"), EXCLUSIVITY_UNSUPPORTED, "control: no express clause");
});
