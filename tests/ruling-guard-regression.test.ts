// Fixed regression rows: a power question where the unit that confers the power and a Speakers ruling
// that regulates its use are both in play. The rows follow only the public structure of the sources: a
// Standing Order in numbered paragraphs (a general grant, a sponsor variant, a no-debate rule) and a
// ruling that limits how the power is used. Every label is synthetic (SO 992 to SO 994, SR 992/1 to
// SR 993/1); bodies and questions are invented. Mocked providers; no database or network call.
//
// Shape A: "Can <actor> <act>?" with the whole numbered unit as the conferring unit.
// Shape B: "Who may <act>?" with one numbered paragraph (a pinpoint label) as the conferring unit.
// Positive rows: the conferring unit is selected and the ruling is served beside it.
// Negative rows: the conferring unit is unavailable, so the item is withheld.
import test from "node:test";
import assert from "node:assert/strict";
import { applyCiteTargetRule, RULING_WITHOUT_CONFERRING } from "../lib/ai/cite-target";
import { rulingConferringGuard } from "../lib/ai/ruling-guard";
import { askRoute } from "./answer-route-harness";
import { draftCiting, listed, providers, unit } from "./ruling-guard-harness";

const SO992_TEXT = "(1) A member may move that the panel defer the measure. On the motion being agreed to, the measure is set down for the next meeting.\n\n"
  + "(2) The sponsor of a measure may move that the panel defer the measure and take it up again later at the same meeting. On the motion being agreed to, the measure is taken up again later in the meeting.\n\n"
  + "(3) There is no amendment or debate on a motion to defer.";
const SO992 = unit("SO 992", "Motion to defer a measure", SO992_TEXT);
const SO992_3 = unit("SO 992(3)", "Motion to defer a measure", SO992_TEXT);
const SR992_1 = unit("SR 992/1", "Motion to defer a measure",
  "A member may move that the panel defer the measure, but the chair may refuse to accept the motion where it is moved to obstruct the business of the panel.",
  "speakers_rulings");
const SR992_2 = unit("SR 992/2", "Motion to defer a measure",
  "A motion to defer a measure is not in order while a division on the measure is being taken.",
  "speakers_rulings");
const Q_A = "Can a member move that the panel defer the measure?";
const LINE_A = "A member may move that the panel defer the measure";

const SO993_TEXT = "(1) A member may move that the debate on the measure be adjourned.\n\n"
  + "(2) The sponsor of a measure may move that the question on the measure be now put.\n\n"
  + "(3) There is no amendment or debate on a motion that the question be now put.";
const SO993_2 = unit("SO 993(2)", "Closing a debate", SO993_TEXT);
const SR993_1 = unit("SR 993/1", "Closing a debate",
  "The sponsor may move that the question on the measure be now put only after the measure has been debated for a reasonable time; the chair decides whether that time has passed.",
  "speakers_rulings");
const SO994 = unit("SO 994", "Adjourning a sitting", "Any member may move that the sitting be adjourned.");
const Q_B = "Who may move that the question on the measure be now put?";
const LINE_B = "The sponsor of a measure may move that the question on the measure be now put";

type Unit = ReturnType<typeof unit>;
type Row = {
  id: string;
  question: string;
  served: Unit[];
  admitted: Unit[];
  allowSwapIn?: boolean;
  /** Labels served after the rule and the guard; empty means withheld. */
  expect: string[];
  stop: string | null;
};

const ROWS: Row[] = [
  // Shape A, positive.
  { id: "A-P1 ruling served, conferring unit admitted: swapped in, ruling beside it", question: Q_A, served: [SR992_1], admitted: [SR992_1, SO992], expect: ["SO 992", "SR 992/1"], stop: null },
  { id: "A-P2 both served: the conferring unit is the primary", question: Q_A, served: [SR992_1, SO992], admitted: [SR992_1, SO992], expect: ["SR 992/1", "SO 992"], stop: null },
  // Shape A, negative.
  { id: "A-N1 conferring unit retrieved but not admitted: withheld", question: Q_A, served: [SR992_1], admitted: [SR992_1], expect: [], stop: "stop8_ruling_without_conferring" },
  { id: "A-N2 conferring unit admitted but no swap-in allowed: withheld", question: Q_A, served: [SR992_1], admitted: [SR992_1, SO992], allowSwapIn: false, expect: [], stop: "stop8_ruling_without_conferring" },
  { id: "A-N3 only the no-debate paragraph admitted: withheld", question: Q_A, served: [SR992_1], admitted: [SR992_1, SO992_3], expect: [], stop: "stop8_ruling_without_conferring" },
  { id: "A-N4 two rulings and no conferring unit: withheld", question: Q_A, served: [SR992_1, SR992_2], admitted: [SR992_1, SR992_2], expect: [], stop: "stop8_ruling_without_conferring" },
  { id: "A-N5 a ruling with no grant wording alone: withheld", question: Q_A, served: [SR992_2], admitted: [SR992_2], expect: [], stop: null },
  // Shape B, positive.
  { id: "B-P1 ruling served, pinpoint conferring paragraph admitted: swapped in, ruling beside it", question: Q_B, served: [SR993_1], admitted: [SR993_1, SO993_2], expect: ["SO 993(2)", "SR 993/1"], stop: null },
  { id: "B-P2 both served", question: Q_B, served: [SO993_2, SR993_1], admitted: [SO993_2, SR993_1], expect: ["SO 993(2)", "SR 993/1"], stop: null },
  // Shape B, negative.
  { id: "B-N1 conferring paragraph not admitted: withheld", question: Q_B, served: [SR993_1], admitted: [SR993_1], expect: [], stop: "stop8_ruling_without_conferring" },
  { id: "B-N2 ruling beside a unit that grants another act: withheld", question: Q_B, served: [SR993_1, SO994], admitted: [SR993_1, SO994], expect: [], stop: "stop8_ruling_without_conferring" },
];

for (const row of ROWS) {
  test(`regression row ${row.id}`, () => {
    const ruled = applyCiteTargetRule({ question: row.question, served: row.served, candidates: row.admitted, allowSwapIn: row.allowSwapIn });
    const guard = rulingConferringGuard({ question: row.question, served: ruled.authorities, monitor: ruled.monitor });
    assert.deepEqual(guard.authorities.map((item) => item.citationLabel), row.expect);
    assert.equal(ruled.monitor?.stop ?? null, row.stop);
    if (row.expect.length > 0) {
      assert.equal(guard.outcome, "ruling_with_conferring");
      assert.equal(ruled.monitor?.servedConferring, 1);
    } else {
      assert.equal(guard.withheld || ruled.authorities.length === 0, true);
      if (row.stop === "stop8_ruling_without_conferring") {
        assert.deepEqual(Object.keys(ruled.monitor?.mon5[RULING_WITHOUT_CONFERRING] ?? {}).sort(), row.served.map((item) => item.citationLabel).sort());
      }
    }
  });
}

test("regression rows: every negative row is also withheld by the final guard alone", () => {
  for (const row of ROWS.filter((item) => item.expect.length === 0)) {
    const guard = rulingConferringGuard({ question: row.question, served: row.served });
    assert.equal(guard.outcome, "withheld_ruling_without_conferring", row.id);
    assert.deepEqual(guard.authorities, [], row.id);
  }
});

// Route rows: the same shapes through the answer route.
type Guard = { outcome: string; path: string; stop: string | null };
const guardOf = (done: Record<string, unknown>) => (done.trace as { authorityGuard: Guard }).authorityGuard;

test("route row A-P1: the conferring unit is selected and the ruling is served beside it", async () => {
  const draft = draftCiting(LINE_A, "SO 992", "SR 992/1");
  const { done } = await askRoute({
    question: Q_A, draft, authorities: [SO992, SR992_1], selected: [SO992, SR992_1],
    providers: providers({ question: Q_A, verb: "move", object: "defer", adjudicate: [{ label: "SR 992/1", quote: SR992_1.sectionContent }], draft }),
  });
  assert.deepEqual(listed(done), ["SO 992", "SR 992/1"]);
  assert.deepEqual(guardOf(done), { outcome: "ruling_with_conferring", path: "cite_target", stop: null });
});

test("route row A-N1: the selector dropped the conferring unit, so the item is withheld", async () => {
  const draft = draftCiting(LINE_A, "SR 992/1");
  const { done } = await askRoute({
    question: Q_A, draft, authorities: [SO992, SR992_1], selected: [SR992_1],
    providers: providers({ question: Q_A, verb: "move", object: "defer", adjudicate: [{ label: "SR 992/1", quote: SR992_1.sectionContent }], draft }),
  });
  assert.deepEqual(listed(done), []);
  assert.equal(done.answerState, "not_answered");
  assert.deepEqual(guardOf(done), { outcome: "withheld_ruling_without_conferring", path: "cite_target", stop: "stop8_ruling_without_conferring" });
});

test("route row B-P1: the pinpoint conferring paragraph is selected and the ruling is served beside it", async () => {
  const draft = draftCiting(LINE_B, "SO 993(2)", "SR 993/1");
  const { done } = await askRoute({
    question: Q_B, draft, authorities: [SO993_2, SR993_1], selected: [SO993_2, SR993_1],
    providers: providers({ question: Q_B, verb: "move", object: "question", adjudicate: [{ label: "SR 993/1", quote: SR993_1.sectionContent }], draft }),
  });
  assert.deepEqual(listed(done), ["SO 993(2)", "SR 993/1"]);
  assert.deepEqual(guardOf(done), { outcome: "ruling_with_conferring", path: "cite_target", stop: null });
});

test("route row B-N1: the conferring paragraph is unavailable, so the item is withheld", async () => {
  const draft = draftCiting(LINE_B, "SR 993/1");
  const { done } = await askRoute({
    question: Q_B, draft, authorities: [SO993_2, SR993_1], selected: [SR993_1],
    providers: providers({ question: Q_B, verb: "move", object: "question", adjudicate: [{ label: "SR 993/1", quote: SR993_1.sectionContent }], draft }),
  });
  assert.deepEqual(listed(done), []);
  assert.equal(done.answerState, "not_answered");
  assert.deepEqual(guardOf(done), { outcome: "withheld_ruling_without_conferring", path: "cite_target", stop: "stop8_ruling_without_conferring" });
});

test("route row B-N3: a qualification-only ruling pack on the same shape is withheld by the guard", async () => {
  const draft = draftCiting(LINE_B, "SR 993/1");
  const { done } = await askRoute({
    question: Q_B, draft, authorities: [SR993_1, SO993_2],
    providers: providers({ question: Q_B, verb: "move", object: "question", adjudicate: [{ label: "SR 993/1", quote: SR993_1.sectionContent, role: "qualification" }], recover: [], draft }),
  });
  assert.deepEqual(listed(done), []);
  assert.deepEqual(guardOf(done), { outcome: "withheld_ruling_without_conferring", path: "qualification_only", stop: null });
});
