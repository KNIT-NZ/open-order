// A failed qualification triggers repair; a repaired draft must verify whole; an unverified qualification is never
// dropped from a served answer. Fake callers only, no provider.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { draftRow, WITHHELD_TEXT } from "../lib/ai/qc1-drafter";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { loadUnits } from "../lib/ai/qc1-pack";

const ALL = loadUnits(JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")));
const PACK = ALL.filter((unit) => ["so-4", "so-50"].includes(unit.sectionId));
const QUESTION = "Can an amendment be moved to a suspension motion?";
const S4_4 = "An amendment may not be moved to a suspension motion";
const S50_2 = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";
const item = (k: string, t: string, u: string, l: string, s: string) => ({ k, t, u, l, s, u2: "", l2: "", s2: "" });
const CLAIM = item("c", "An amendment may not be moved to a suspension motion.", "so-4", "(4)", S4_4);
const QUAL = item("q", "This applies only if the Speaker agrees in advance.", "so-4", "(4)", S4_4);
const BL = "An amendment may not be moved to a suspension motion.";
const ok = (value: unknown) => ({ text: JSON.stringify(value), finishReason: "STOP" });
const replyWith = (...bodies: Array<{ text: string; finishReason: string | null }>): DraftCaller & { calls: number; tasks: string[] } => {
  const fn = Object.assign(async (request: { task: string }) => { fn.tasks.push(request.task); const body = bodies[Math.min(fn.calls, bodies.length - 1)]; fn.calls += 1; return body; }, { calls: 0, tasks: [] as string[] });
  return fn as DraftCaller & { calls: number; tasks: string[] };
};
const FAR = () => Date.now() + 600_000;

test("an unverified qualification triggers repair and, still unverified after repair, withholds (never served without it)", async () => {
  const caller = replyWith(ok({ bl: BL, items: [CLAIM, QUAL] }));
  const outcome = await draftRow({ question: QUESTION, pack: PACK, caller, budgetDeadlineAt: FAR() });
  assert.deepEqual(caller.tasks, ["answer.generate", "answer.repair"], "the failed qualification triggered one repair");
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.code, "draft_qualification_unverified");
  assert.equal(outcome.answerText, WITHHELD_TEXT);
  assert.equal(outcome.trace.repair.state, "repaired_failed");
  assert.equal(outcome.trace.repair.code, "draft_qualification_unverified");
  assert.equal(outcome.trace.bottomLine.ok, true, "the Bottom line alone verified; that is not enough");
  assert.equal(outcome.donePayload.answerText, WITHHELD_TEXT);
});

test("control: the same draft without the qualification serves on the first call", async () => {
  const caller = replyWith(ok({ bl: BL, items: [CLAIM] }));
  const outcome = await draftRow({ question: QUESTION, pack: PACK, caller, budgetDeadlineAt: FAR() });
  assert.equal(outcome.status, "served", JSON.stringify(outcome.trace));
  assert.equal(outcome.code, null);
  assert.equal(caller.calls, 1);
  assert.ok(outcome.answerText.includes("- An amendment may not be moved to a suspension motion. [SO 4(4)]"));
});

test("a repair that fixes the qualification serves the repaired draft whole", async () => {
  const fixed = item("q", "An amendment may not be moved to a suspension motion.", "so-4", "(4)", S4_4);
  const caller = replyWith(ok({ bl: BL, items: [CLAIM, QUAL] }), ok({ bl: BL, items: [CLAIM, fixed] }));
  const outcome = await draftRow({ question: QUESTION, pack: PACK, caller, budgetDeadlineAt: FAR() });
  assert.equal(outcome.status, "served", JSON.stringify(outcome.trace));
  assert.equal(outcome.trace.repair.state, "repaired_ok");
  assert.ok(outcome.trace.items.every((verdict) => verdict.ok));
});

test("a repaired draft with an unverified claim withholds even when its Bottom line verifies", async () => {
  const badSpan = item("c", "The Speaker decides everything about amendments.", "so-4", "(4)", "This span text is not in the cited paragraph at all");
  const wrongClaim = item("c", "Whenever the Speaker suspends a sitting, the Speaker may cancel the session.", "so-50", "(2)", S50_2);
  const caller = replyWith(ok({ bl: BL, items: [CLAIM, badSpan] }), ok({ bl: BL, items: [CLAIM, wrongClaim] }));
  const outcome = await draftRow({ question: QUESTION, pack: PACK, caller, budgetDeadlineAt: FAR() });
  assert.equal(caller.calls, 2);
  assert.equal(outcome.status, "withheld", JSON.stringify(outcome.trace));
  assert.equal(outcome.code, "draft_claim_unverified");
  assert.equal(outcome.answerText, WITHHELD_TEXT);
});

test("an unverified qualification with repair skipped for budget still withholds", async () => {
  const caller = replyWith(ok({ bl: BL, items: [CLAIM, QUAL] }));
  const outcome = await draftRow({ question: QUESTION, pack: PACK, caller, budgetDeadlineAt: Date.now() + 10_000 });
  assert.equal(caller.calls, 1);
  assert.equal(outcome.trace.repair.state, "repair_skipped_budget");
  assert.equal(outcome.code, "draft_qualification_unverified");
  assert.equal(outcome.answerText, WITHHELD_TEXT);
});
