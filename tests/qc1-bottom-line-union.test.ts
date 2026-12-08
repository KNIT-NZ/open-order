// Bottom line over the union of verified claim spans: a Bottom line of several sentences is carried when every sentence
// is carried by some verified claim span, even when no claim span carries all of it. Words are never pooled across
// spans, and spans of withheld or unverified claims never count. Synthetic drafts on the old pack; fake callers only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bottomLineParts, draftRow, parseDraft, verifyDraft, WITHHELD_TEXT } from "../lib/ai/qc1-drafter";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { loadUnits } from "../lib/ai/qc1-pack";

const ALL = loadUnits(JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")));
const PACK = ALL.filter((unit) => ["so-4", "so-50", "so-214"].includes(unit.sectionId));
const QUESTION = "What must a suspension motion state?";
const S4_3 = "A suspension motion must state the object of or reason for the proposed suspension";
const S4_4 = "An amendment may not be moved to a suspension motion";
const S50_2 = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";
const S214_4 = "One member from any party not represented in the membership of a committee may participate in the proceedings of the committee";
const item = (t: string, u: string, l: string, s: string) => ({ k: "c", t, u, l, s, u2: "", l2: "", s2: "" });
const C = {
  motion: item("A suspension motion must state the object of or reason for the proposed suspension.", "so-4", "(3)", S4_3),
  amend: item("An amendment may not be moved to a suspension motion.", "so-4", "(4)", S4_4),
  amendWrong: item("An amendment may be moved to a suspension motion.", "so-4", "(4)", S4_4),
  resume: item("If the Speaker suspends a sitting, the Speaker decides when it resumes.", "so-50", "(2)", S50_2),
  party: item("One member from any party not represented in the membership of a committee may participate in the proceedings of the committee.", "so-214", "(4)", S214_4),
};
const BOTH = "A suspension motion must state the object of or reason for the proposed suspension. An amendment may not be moved to a suspension motion.";
const verify = (bl: string, items: Array<ReturnType<typeof item>>, question = QUESTION) => {
  const parsed = parseDraft(JSON.stringify({ bl, items }));
  assert.ok(parsed.ok, "the synthetic draft parses");
  return verifyDraft(parsed.draft, PACK, question);
};

test("sentences: split after a full stop before a capital, or after a semicolon; one sentence stays whole", () => {
  assert.deepEqual(bottomLineParts(BOTH), [`${S4_3}.`, `${S4_4}.`]);
  assert.deepEqual(bottomLineParts(`${S4_3}; an amendment may not be moved to it.`), [`${S4_3}.`, "an amendment may not be moved to it."]);
  assert.deepEqual(bottomLineParts("Under SO 4(3) a motion must state its reason."), ["Under SO 4(3) a motion must state its reason."]);
});

test("passes: a Bottom line carried only by claims 2 and 3 together, and by claims 1 and 2 together", () => {
  const later = verify(BOTH, [C.party, C.motion, C.amend]);
  assert.ok(later.items.every((verdict) => verdict.ok));
  assert.deepEqual(later.bottomLine, { ok: true, code: null, via: 1, support: [1, 2] });
  const first = verify(BOTH, [C.motion, C.amend]);
  assert.deepEqual(first.bottomLine, { ok: true, code: null, via: 0, support: [0, 1] });
  const semicolon = verify(`${S4_3}; an amendment may not be moved to a suspension motion.`, [C.party, C.amend, C.motion]);
  assert.deepEqual(semicolon.bottomLine, { ok: true, code: null, via: 1, support: [1, 2] });
});

test("withholds: no one claim span carries it and no other verified span carries the rest", () => {
  assert.equal(verify(BOTH, [C.motion]).bottomLine.ok, false);
  assert.equal(verify(BOTH, [C.amend]).bottomLine.ok, false);
  assert.equal(verify(BOTH, [C.party, C.motion]).bottomLine.ok, false);
  const extra = `${BOTH} The Clerk decides when a suspended sitting resumes.`;
  assert.equal(verify(extra, [C.motion, C.amend, C.resume]).bottomLine.ok, false, "a sentence with the wrong holder is carried by no span");
  assert.equal(verify(`${S4_3}. An amendment may be moved to a suspension motion.`, [C.motion, C.amend]).bottomLine.ok, false, "a contradicted sentence");
  const right = `${BOTH} The Speaker decides when a suspended sitting resumes.`;
  assert.deepEqual(verify(right, [C.motion, C.amend, C.resume]).bottomLine.support, [0, 1, 2], "control: the right holder is carried");
});

test("withholds: the span of a withheld claim never counts, though the same span carries the sentence when its claim verifies", () => {
  const wrong = verify(BOTH, [C.motion, C.amendWrong]);
  assert.equal(wrong.items[1].ok, false);
  assert.equal(wrong.items[1].code, "verify_negation");
  assert.equal(wrong.bottomLine.ok, false);
  assert.equal(verify(BOTH, [C.amendWrong, C.motion]).bottomLine.ok, false);
  assert.equal(verify(BOTH, [C.motion, C.amend]).bottomLine.ok, true, "control");
});

test("withholds: words are never pooled across spans into one sentence", () => {
  for (const bl of [
    "A suspension motion must state when the sitting should resume.",
    "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes and states the reason for the proposed suspension.",
    "The Speaker decides when the sitting resumes after a suspension motion states its reason.",
  ]) {
    assert.equal(verify(bl, [C.resume, C.motion], "Who decides when a suspended sitting resumes?").bottomLine.ok, false, bl);
    assert.equal(verify(bl, [C.motion, C.resume], "Who decides when a suspended sitting resumes?").bottomLine.ok, false, bl);
  }
});

test("single-claim Bottom lines are unchanged: carried by claim 2 alone, no union support recorded", () => {
  const bl = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes.";
  const verified = verify(bl, [C.party, C.resume], "Who decides when a suspended sitting resumes?");
  assert.deepEqual(verified.bottomLine, { ok: true, code: null, via: 1 });
});

test("served: the Bottom line cites every supporting claim once; a withheld Bottom line withholds the row; zero model calls", async () => {
  const caller = (body: unknown): DraftCaller & { calls: number } => {
    const fn = Object.assign(async () => { fn.calls += 1; return { text: JSON.stringify(body), finishReason: "STOP" }; }, { calls: 0 });
    return fn;
  };
  const good = caller({ bl: BOTH, items: [C.party, C.motion, C.amend] });
  const served = await draftRow({ question: QUESTION, pack: PACK, caller: good, budgetDeadlineAt: Date.now() + 600_000 });
  assert.equal(served.status, "served", JSON.stringify(served.trace));
  assert.equal(good.calls, 1, "one fake reply, no model");
  assert.ok(served.answerText.startsWith(`Bottom line:\n${BOTH} [SO 4(3); SO 4(4)]\n`), served.answerText);
  const bad = caller({ bl: BOTH, items: [C.party, C.motion, C.amendWrong] });
  const withheld = await draftRow({ question: QUESTION, pack: PACK, caller: bad, budgetDeadlineAt: Date.now() + 600_000 });
  assert.equal(withheld.status, "withheld");
  assert.equal(withheld.answerText, WITHHELD_TEXT);
});
