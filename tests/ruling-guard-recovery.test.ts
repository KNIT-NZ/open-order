// A recovery serve is not ruled by the cite-target rule, so the ruling guard alone decides it: a
// recovery serve that holds only a Speakers ruling is withheld. And in the rule itself a ruling never
// ranks as the primary, even when its grant wording reads closer to the question than the unit that
// confers the power. Synthetic labels only (SO 990, SO 995, SR 990/1, SR 995/1); bodies and questions
// are invented. Mocked providers; no database or network call.
import test from "node:test";
import assert from "node:assert/strict";
import { applyCiteTargetRule, classifyCiteTarget, parseActorPowerQuestion } from "../lib/ai/cite-target";
import { askRoute } from "./answer-route-harness";
import { draftCiting, listed, providers, unit } from "./ruling-guard-harness";

const SO990 = unit("SO 990", "Pause motion",
  "(1) A member may move that the review panel pause its review. On the motion being agreed to, the review resumes at the next meeting.\n\n"
  + "(2) The sponsor of a measure may move that the review panel pause its review and resume later at the same meeting.");
const SR990_1 = unit("SR 990/1", "Pause motion",
  "A member may move that the review panel pause its review only once on each clause, and the chair may decline a repeated motion to pause as an abuse of the rules.",
  "speakers_rulings");
const Q = "Can a member move that the review panel pause its review?";
const LINE = "A member may move that the review panel pause its review";

type Guard = { outcome: string; path: string; stop: string | null };
type Trace = { authorityGuard?: Guard; citeTarget?: unknown };

test("route row: a recovery serve that holds only the ruling is withheld by the guard", async () => {
  const draft = draftCiting(LINE, "SR 990/1");
  const { done } = await askRoute({
    question: Q, draft, authorities: [SR990_1, SO990],
    providers: providers({
      question: Q, adjudicate: [],
      recover: [{ label: "SR 990/1", quote: SR990_1.sectionContent }],
      draft,
    }),
  });
  const trace = done.trace as Trace;
  assert.equal("citeTarget" in trace, false, "the cite-target rule does not run on a recovery serve");
  assert.deepEqual(listed(done), []);
  assert.deepEqual(done.authorities ?? [], []);
  assert.equal(done.answerState, "not_answered");
  assert.deepEqual(trace.authorityGuard, { outcome: "withheld_ruling_without_conferring", path: "recovery", stop: null });
});

// The ruling grant clause is the bare act; the Standing Order grant clause carries extra words.
const SO995 = unit("SO 995", "Pause motion",
  "(1) A member may move at any time during the meeting that the review panel pause its review for the rest of the meeting.\n\n"
  + "(2) There is no amendment or debate on a motion to pause.");
const SR995_1 = unit("SR 995/1", "Pause motion",
  "A member may move that the review panel pause its review. The chair may decline a repeated motion to pause.",
  "speakers_rulings");

test("rank row: a ruling whose grant clause reads closer to the question is still never the primary", () => {
  const act = parseActorPowerQuestion(Q);
  assert.ok(act, "an actor-power question");
  const ruling = classifyCiteTarget(SR995_1, act);
  const conferring = classifyCiteTarget(SO995, act);
  assert.equal(ruling.class, "conferring");
  assert.equal(conferring.class, "conferring");
  assert.equal(ruling.sentenceCover, conferring.sentenceCover);
  assert.ok(ruling.extras < conferring.extras, "the ruling would rank first on its wording alone");
  for (const order of [[SO995, SR995_1], [SR995_1, SO995]]) {
    const result = applyCiteTargetRule({ question: Q, served: order, candidates: order });
    const labels = order.map((item) => item.citationLabel).join(",");
    assert.equal(result.primaryId, SO995.sectionId, labels);
    assert.deepEqual(result.authorities.map((item) => item.citationLabel), order.map((item) => item.citationLabel), labels);
    assert.equal(result.monitor?.stop, null, labels);
    assert.equal(result.monitor?.servedConferring, 1, labels);
  }
  const swapped = applyCiteTargetRule({ question: Q, served: [SR995_1], candidates: [SR995_1, SO995] });
  assert.equal(swapped.primaryId, SO995.sectionId);
  assert.deepEqual(swapped.authorities.map((item) => item.citationLabel), ["SO 995", "SR 995/1"]);
  assert.equal(swapped.monitor?.stop, null);
});
