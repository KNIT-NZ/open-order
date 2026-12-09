// Governing-cite fixture: an answer citing SO 115 alone, where the asked point is governed by another unit in the
// pack, withholds at the row gate. The span and claim are taken from the pack at run time, so no rule text is
// written here; the question is an invented label. Neutral fixture id only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { draftRow, WITHHELD_TEXT } from "../lib/ai/qc1-drafter";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { loadUnits } from "../lib/ai/qc1-pack";
import { XUNIT_GOVERNING_UNCITED } from "../lib/ai/qc1-xunit";

const ALL = loadUnits(JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")));
const pick = (key: string) => {
  const found = ALL.find((unit) => unit.sectionId === key);
  assert.ok(found, `${key} in the pack`);
  return found;
};
const SRC = pick("so-115");
const GOVERNING = [pick("so-243"), pick("so-244")];
const SPAN = SRC.sectionContent.replace(/^\(\d+\)\s*/, "").split(/(?<=\.)\s+/)[0].replace(/\.$/, "");
const QUESTION = "What applies to the invented matter here?";
const ONLY_SRC = { bl: `${SPAN}.`, items: [{ k: "c", t: `${SPAN}.`, u: "so-115", l: "", s: SPAN, u2: "", l2: "", s2: "" }] };
const replyWith = (body: unknown): DraftCaller => async () => ({ text: JSON.stringify(body), finishReason: "STOP" });
const FAR = () => Date.now() + 600_000;

test("fx-g-01: an answer citing SO 115 alone withholds when the governing unit is packed", async () => {
  assert.ok(SPAN.split(/\s+/).length >= 6, "a span of at least six words");
  const outcome = await draftRow({ question: QUESTION, pack: [SRC, ...GOVERNING], caller: replyWith(ONLY_SRC), budgetDeadlineAt: FAR() });
  assert.deepEqual(outcome.trace.items.map((entry) => entry.ok), [true], "the claim itself verifies");
  assert.equal(outcome.trace.bottomLine.ok, true, "the Bottom line itself verifies");
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.code, XUNIT_GOVERNING_UNCITED);
  assert.equal(outcome.answerText, WITHHELD_TEXT);
});

test("fx-g-01 control: with no governing unit packed the same answer is served", async () => {
  const outcome = await draftRow({ question: QUESTION, pack: [SRC], caller: replyWith(ONLY_SRC), budgetDeadlineAt: FAR() });
  assert.equal(outcome.status, "served", JSON.stringify(outcome.trace));
  assert.equal(outcome.code, null);
});
