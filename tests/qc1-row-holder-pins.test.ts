// Row holder pins: agent phrases, modal forms, the shift reading of served claims, negated conferral, passive
// clauses, each limiter carry, second spans, lead-in lookup, allocation markers, exclusivity shapes, the express
// list, served items, premodifiers, folds, complements and negative forms. Synthetic units; invented labels only.
import assert from "node:assert/strict";
import test from "node:test";
import type { VerifierUnit } from "../lib/ai/claim-support-verifier";
import type { Qc1Draft, Qc1Item, VerifiedDraft } from "../lib/ai/qc1-drafter";
import { EXCLUSIVITY_UNSUPPORTED, HOLDER_SHIFT_NONEXPRESS, HOLDER_WIDENED, LIMITER_DROPPED, rowHolderCode } from "../lib/ai/qc1-row-holder";

const unit = (key: string, content: string): VerifierUnit => ({ sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content });
const U1 = unit("so-950", "(1) Invented rule text.");
const NO_ASKED = "What does the rule provide on this matter?";
const NEUTRAL = "Invented claim about the matter.";
const item = (span: string, claim = NEUTRAL): Qc1Item => ({ claim, unit_id: "so-950", leaf_id: "(1)", evidence_span: span, second: null });
const verifiedAll = (d: Qc1Draft, bad: number[] = []): VerifiedDraft => ({
  items: d.claims.map((_, index) => ({ kind: "claim" as const, index, ok: !bad.includes(index), code: bad.includes(index) ? "verify_no_witness" : null, stage: bad.includes(index) ? ("checks" as const) : null, spans: [] })),
  bottomLine: { ok: true, code: null, via: 0 },
});
const code = (bottom: string, items: Qc1Item[], question = NO_ASKED, pack: VerifierUnit[] = [U1], bad: number[] = []) => {
  const d: Qc1Draft = { bottom_line: bottom, claims: items, qualifications: [], partials: [] };
  return rowHolderCode(d, verifiedAll(d, bad), pack, question);
};
const ASK_DECIDE = "Can a member decide the invented matter?";
const SPEAKER_DECIDES = "The Speaker may decide the invented matter.";

test("named holders: by leave of a body names no agent", () => {
  assert.equal(code(NEUTRAL, [item("A member may table the invented paper by leave of the committee.", "The committee may table the invented paper by leave.")]), HOLDER_WIDENED);
});

test("named holders: is required to and has power to are modal forms", () => {
  const required = "A member is required to sign the invented roll; the Clerk may sign it.";
  assert.equal(code(required, [item("The Clerk may sign the invented roll."), item("A member is required to sign the invented roll.")], "Must a member sign the invented roll?"), null);
  assert.equal(code(NEUTRAL, [item("The Clerk has power to keep the invented roll.", "Any member may keep the invented roll.")]), HOLDER_WIDENED);
});

test("widened: a negated holder in a claim is not served", () => {
  assert.equal(code(NEUTRAL, [item("A member of the committee may disclose the invented report.", "Any member may not disclose the invented report.")]), null);
});

test("widened: unverified items serve no holder", () => {
  const items = [item("A member of the committee may disclose the invented report.", "Any member may disclose the invented report.")];
  assert.equal(code(NEUTRAL, items, NO_ASKED, [U1], [0]), null);
  assert.equal(code(NEUTRAL, items), HOLDER_WIDENED, "control: verified");
});

test("named holders: a two-word premodifier narrows the holder", () => {
  assert.equal(code(NEUTRAL, [item("The finance select committee may decide the invented matter.", "The select committee may decide the invented matter.")]), HOLDER_WIDENED);
});

test("named holders: an MP is a member of Parliament", () => {
  assert.equal(code(NEUTRAL, [item("An MP may sign the invented roll.", "Any member may sign the invented roll.")]), HOLDER_WIDENED);
});

test("named holders: a member of the committee is a member, not the committee", () => {
  assert.equal(code(NEUTRAL, [item("A member of the committee may disclose the invented report.", "The committee may disclose the invented report.")]), HOLDER_WIDENED);
});

test("shift: holders named in served claims count, not only the bottom line", () => {
  const items = [item("The Speaker may rule on the invented matter.", "The Speaker may rule on the invented matter."), item("A member may decide the invented matter.")];
  assert.equal(code("A member may decide the invented matter.", items, ASK_DECIDE), HOLDER_SHIFT_NONEXPRESS);
});

test("shift: a negated span confers nothing on the shifted holder", () => {
  const bottom = "A member may not decide the invented matter; only the Speaker may decide it.";
  assert.equal(code(bottom, [item("The Speaker may not decide the invented matter.")], ASK_DECIDE), HOLDER_SHIFT_NONEXPRESS);
});

test("shift: a passive clause on the asked holder is not express", () => {
  const bottom = "A member may be removed from the invented roll; the Speaker may remove the invented item.";
  assert.equal(code(bottom, [item("The Speaker may remove the invented item.")], "Can a member remove the invented item?"), HOLDER_SHIFT_NONEXPRESS);
});

test("limiters: each limiter in a span must be carried", () => {
  assert.equal(code("The Clerk may release the invented paper to the committee.", [item("The Clerk may release the invented paper with the consent of the committee.")]), LIMITER_DROPPED, "agreement");
  assert.equal(code("A member may table the invented paper.", [item("A member may table the invented paper by leave.")]), LIMITER_DROPPED, "leave");
  assert.equal(code("A member may move the invented motion.", [item("A member may move the invented motion on notice.")]), LIMITER_DROPPED, "notice");
  assert.equal(code("A member may move the invented motion.", [item("Subject to the invented rule, a member may move the invented motion.")]), LIMITER_DROPPED, "subject to");
  assert.equal(code("A member may speak once on the invented motion.", [item("A member may speak only once on the invented motion.")]), LIMITER_DROPPED, "only");
});

test("limiters: a limiter in a second span must be carried", () => {
  const two: Qc1Item = { ...item("A member may move the invented motion."), second: { unit_id: "so-950", leaf_id: "(1)", evidence_span: "A member may move the invented motion until the sitting ends." } };
  assert.equal(code("A member may move the invented motion.", [two]), LIMITER_DROPPED);
});

test("lead-in: a served unit missing from the pack fails closed", () => {
  assert.throws(() => code("A member may move the invented motion.", [item("A member may move the invented motion.")], NO_ASKED, []));
});

test("exclusivity: each allocation marker shapes the bottom line", () => {
  const span = [item("The Speaker may rule on the invented matter.")];
  assert.equal(code("A member may not decide the invented matter; it belongs to the Speaker.", span, ASK_DECIDE), EXCLUSIVITY_UNSUPPORTED, "belongs to");
  assert.equal(code("A member may not decide the invented matter; the Speaker decides it instead.", span, ASK_DECIDE), EXCLUSIVITY_UNSUPPORTED, "instead");
  assert.equal(code("A member may not decide the invented matter; it is decided by the committee itself.", span, ASK_DECIDE), EXCLUSIVITY_UNSUPPORTED, "by the body itself");
});

test("exclusivity: solely fronting a holder shapes the bottom line", () => {
  assert.equal(code("Solely the Speaker may decide the invented matter.", [item(SPEAKER_DECIDES)]), EXCLUSIVITY_UNSUPPORTED);
});

test("exclusivity: an affirmative or passive clause on the asked holder does not shape", () => {
  const both = [item(SPEAKER_DECIDES), item("A member may decide the invented matter.")];
  assert.equal(code("A member may decide the invented matter; the Speaker may decide it too.", both, ASK_DECIDE), null, "affirmative");
  const passive = [item("The Speaker may remove the invented item."), item("A member may remove the invented item.")];
  assert.equal(code("A member may remove the invented item; a member may not be removed by the Speaker.", passive, "Can a member remove the invented item?"), null, "passive");
});

test("exclusivity: is for is not an express term", () => {
  assert.equal(code("Only the Speaker may decide the invented matter.", [item("The invented matter is for the Speaker.")]), EXCLUSIVITY_UNSUPPORTED);
});

test("exclusivity: a holder named only by an allocation marker is allocated", () => {
  const bottom = "A member may not decide the invented matter; the Speaker may rule on it, and it belongs to the Clerk.";
  assert.equal(code(bottom, [item(SPEAKER_DECIDES), item("No other person than the Clerk settles the invented matter.")], ASK_DECIDE), null);
});

test("exclusivity: an express clause with the act verb supports the allocation", () => {
  const bottom = "A member may not decide the invented matter; the Speaker may decide it.";
  assert.equal(code(bottom, [item(SPEAKER_DECIDES), item("No person may decide the invented matter at the sitting.")], ASK_DECIDE), null);
});

test("exclusivity: is not entitled to and has no power to are negative forms", () => {
  assert.equal(code("A member is not entitled to decide the invented matter; the Speaker may decide it.", [item(SPEAKER_DECIDES)], ASK_DECIDE), EXCLUSIVITY_UNSUPPORTED);
  assert.equal(code("A member has no power to decide the invented matter; the Speaker may decide it.", [item(SPEAKER_DECIDES)], ASK_DECIDE), EXCLUSIVITY_UNSUPPORTED);
});
