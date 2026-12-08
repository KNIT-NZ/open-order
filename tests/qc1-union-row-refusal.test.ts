// Qualification union at row level: verified qualifications that carry every Bottom line sentence never serve a row
// on their own. With no verified claim, or with a verified claim that carries no sentence, the row is withheld with
// the Bottom line refusal code. Synthetic units with invented text; invented labels only.
import assert from "node:assert/strict";
import test from "node:test";
import type { VerifierUnit } from "../lib/ai/claim-support-verifier";
import { draftRow, WITHHELD_TEXT } from "../lib/ai/qc1-drafter";
import type { DraftCaller } from "../lib/ai/qc1-gemini-adapter";

const unit = (key: string, content: string): VerifierUnit => ({ sectionId: key, citationLabel: key.toUpperCase(), documentCorpus: "standing_orders", heading: "Invented heading", sectionContent: content });
const JOURNAL = "The Clerk must keep the invented journal of the House";
const PAPER = "The Clerk must print the invented order paper each day";
const RETURNS = "The Clerk must file the invented returns each week";
const PACK = [unit("so-960", `(1) ${JOURNAL}.`), unit("so-961", `(1) ${PAPER}.`), unit("so-962", `(1) ${RETURNS}.`)];
const QUESTION = "What must the Clerk do?";
const wire = (k: string, text: string, key: string, span = text) => ({ k, t: `${text}.`, u: key, l: "(1)", s: span, u2: "", l2: "", s2: "" });
const replyWith = (body: unknown): DraftCaller => async () => ({ text: JSON.stringify(body), finishReason: "STOP" });
const FAR = () => Date.now() + 600_000;
const BOTTOM = `${PAPER}. ${RETURNS}.`;
const QUALS = [wire("q", PAPER, "so-961"), wire("q", RETURNS, "so-962")];

test("union row: with no verified claim, verified qualifications carrying every sentence are refused and the row is withheld", async () => {
  const items = [wire("c", "The Clerk must sweep the invented floor", "so-960", JOURNAL), ...QUALS];
  const outcome = await draftRow({ question: QUESTION, pack: PACK, caller: replyWith({ bl: BOTTOM, items }), budgetDeadlineAt: FAR() });
  assert.deepEqual(outcome.trace.items.map((entry) => [entry.kind, entry.ok]), [["claim", false], ["qualification", true], ["qualification", true]]);
  assert.equal(outcome.trace.bottomLine.ok, false);
  assert.equal(outcome.status, "withheld");
  assert.equal(String(outcome.status) === "served", false, "served is false");
  assert.equal(outcome.code, "bottom_line_unsupported");
  assert.equal(outcome.answerText, WITHHELD_TEXT);
});

test("union row: a verified claim that carries no sentence leaves the union refused and the row withheld", async () => {
  const items = [wire("c", JOURNAL, "so-960"), ...QUALS];
  const outcome = await draftRow({ question: QUESTION, pack: PACK, caller: replyWith({ bl: BOTTOM, items }), budgetDeadlineAt: FAR() });
  assert.deepEqual(outcome.trace.items.map((entry) => entry.ok), [true, true, true]);
  assert.equal(outcome.trace.bottomLine.ok, false);
  assert.equal(outcome.status, "withheld");
  assert.equal(String(outcome.status) === "served", false, "served is false");
  assert.equal(outcome.code, "verify_no_witness");
  assert.equal(outcome.answerText, WITHHELD_TEXT);
});
