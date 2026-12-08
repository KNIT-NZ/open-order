// Row holder checks: the ruled check order, the A1 sub-conditions and fail closed, lead-in holders, each express term
// of the fixed list, and clause-level exclusivity. Synthetic units with invented text; invented labels only.
import assert from "node:assert/strict";
import test from "node:test";
import type { VerifierUnit } from "../lib/ai/claim-support-verifier";
import type { Qc1Draft, Qc1Item, VerifiedDraft } from "../lib/ai/qc1-drafter";
import { EXCLUSIVITY_UNSUPPORTED, HOLDER_SHIFT_NONEXPRESS, HOLDER_WIDENED, LIMITER_DROPPED, rowHolderCode } from "../lib/ai/qc1-row-holder";

const unit = (key: string, content: string): VerifierUnit => ({ sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content });
const U1 = unit("so-950", "(1) Invented rule text.");
const NO_ASKED = "What does the rule provide on this matter?";
const NEUTRAL = "Invented claim about the matter.";
const item = (span: string, claim = NEUTRAL, leaf = "(1)", unitId = "so-950"): Qc1Item => ({ claim, unit_id: unitId, leaf_id: leaf, evidence_span: span, second: null });
const allVerified = (d: Qc1Draft): VerifiedDraft => ({
  items: [...d.claims.map((_, index) => ({ kind: "claim" as const, index })), ...d.qualifications.map((_, index) => ({ kind: "qualification" as const, index }))]
    .map((entry) => ({ ...entry, ok: true, code: null, stage: null, spans: [] })),
  bottomLine: { ok: true, code: null, via: 0 },
});
const code = (bottom: string, items: Qc1Item[], question = NO_ASKED, pack: VerifierUnit[] = [U1]) => {
  const d: Qc1Draft = { bottom_line: bottom, claims: items, qualifications: [], partials: [] };
  return rowHolderCode(d, allVerified(d), pack, question);
};

test("check order: holder_widened comes before holder_shift_nonexpress and limiter_dropped when all three fire", () => {
  const span = "A member of the committee may disclose the invented report until the sitting ends.";
  const asked = "Can the Speaker disclose the invented report?";
  assert.equal(code("Any member may disclose the invented report.", [item(span, "Any member may disclose the invented report.")], asked), HOLDER_WIDENED);
  assert.equal(code("Any member may disclose the invented report.", [item(span, "Any member may disclose the invented report.")]), HOLDER_WIDENED, "widened and limiter only");
});

test("check order: holder_shift_nonexpress comes before limiter_dropped when both fire", () => {
  const span = "A member of the committee may disclose the invented report until the sitting ends.";
  const narrow = "A member of the committee may disclose the invented report.";
  assert.equal(code(narrow, [item(span, narrow)], "Can the Speaker disclose the invented report?"), HOLDER_SHIFT_NONEXPRESS);
  assert.equal(code(narrow, [item(span, narrow)]), LIMITER_DROPPED, "with no asked holder only the limiter fires");
});

test("check order: limiter_dropped comes before exclusivity_unsupported when both fire", () => {
  const span = "The Speaker may decide the invented matter until the sitting ends.";
  assert.equal(code("Only the Speaker may decide the invented matter.", [item(span)]), LIMITER_DROPPED);
  assert.equal(code("Only the Speaker may decide the invented matter until the sitting ends.", [item(span)]), EXCLUSIVITY_UNSUPPORTED, "limiter carried: exclusivity fires alone");
});

test("A1 fail closed: an asked holder with an unreadable act withholds when a served holder differs", () => {
  const span = "The Speaker may decide the invented matter.";
  assert.equal(code("The Speaker may decide the invented matter.", [item(span)], "Can a member?"), HOLDER_SHIFT_NONEXPRESS);
  assert.equal(code("The Speaker may decide the invented matter.", [item(span)], "Can the Speaker decide the invented matter?"), null, "same holder: no shift");
});

test("A1(i): the shifted holder must be conferred the asked act by a verified span", () => {
  const asked = "Can a member decide the invented matter?";
  const bottom = "A member may not decide the invented matter; only the Speaker may decide it.";
  assert.equal(code(bottom, [item("The Speaker may rule on the invented matter.")], asked), HOLDER_SHIFT_NONEXPRESS);
  assert.equal(code(bottom, [item("Only the Speaker may decide the invented matter.")], asked), null, "a span conferring the act clears the shift");
});

test("A1(ii): the express answer for the asked holder must use the asked act verb", () => {
  const asked = "Can a member decide the invented matter?";
  const items = [item("The Speaker may decide the invented matter."), item("A member may ask about the invented matter.")];
  assert.equal(code("A member may ask about the invented matter; the Speaker may decide it.", items, asked), HOLDER_SHIFT_NONEXPRESS);
});

test("holder_widened reads the lead-in paragraph holders of a sub-item pin", () => {
  const pack = [unit("so-951", "(1) Invented.\n(2) The Clerk may do any of the following:\n(a) keep the invented record;\n(b) close the invented file.")];
  const leaf = (claim: string) => [item("keep the invented record", claim, "(2)(a)", "so-951")];
  assert.equal(code("Invented bottom line about the record.", leaf("Any member may keep the invented record."), NO_ASKED, pack), HOLDER_WIDENED);
  assert.equal(code("Invented bottom line about the record.", leaf("The Clerk may keep the invented record."), NO_ASKED, pack), null);
});

const BASE = item("The Speaker may decide the invented matter.");
const ONLY_SPEAKER = "Only the Speaker may decide the invented matter.";
const EXPRESS_SPANS: Array<[string, string]> = [
  ["only", "The power to decide the invented matter is held by the Speaker only."],
  ["solely", "The power to decide the invented matter rests solely with the Speaker."],
  ["exclusively", "The power to decide the invented matter rests exclusively with the Speaker."],
  ["no other", "No other person than the Speaker decides the invented matter."],
  ["may not", "The Speaker may not delegate the invented matter."],
  ["must not", "The Speaker must not delegate the invented matter."],
  ["shall not", "The Speaker shall not delegate the invented matter."],
  ["cannot", "The Speaker cannot delegate the invented matter."],
  ["no ... may", "No member may overrule the Speaker on the invented matter."],
  ["not ... unless", "The invented matter is not settled unless the Speaker agrees."],
  ["except", "The Speaker settles every invented matter except the record."],
];

test("exclusivity: an allocation with no express term in any verified span withholds", () => {
  assert.equal(code(ONLY_SPEAKER, [BASE]), EXCLUSIVITY_UNSUPPORTED);
  assert.equal(code(ONLY_SPEAKER, [BASE, item("The Speaker settles the invented matter.")]), EXCLUSIVITY_UNSUPPORTED);
});

for (const [term, span] of EXPRESS_SPANS) {
  test(`exclusivity: the express term "${term}" in the clause holding the allocated holder supports the allocation`, () => {
    assert.equal(code(ONLY_SPEAKER, [BASE, item(span)]), null);
  });
}

test("exclusivity is matched at clause level: an express term in another clause of the span does not count", () => {
  for (const span of [
    "The Speaker decides the invented matter; a member may not speak twice.",
    "The Speaker decides the invented matter: a member may not speak twice.",
    "The Speaker decides the invented matter. A member may not speak twice.",
  ]) assert.equal(code(ONLY_SPEAKER, [BASE, item(span)]), EXCLUSIVITY_UNSUPPORTED, span);
  assert.equal(code(ONLY_SPEAKER, [BASE, item("A member may speak twice; the Speaker may not delegate the invented matter.")]), null, "same clause");
});
