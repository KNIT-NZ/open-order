// A failure after an answer would have been served ends with an error event whose request trace sends no unit
// labels: the office rejection labels are an empty list with their count, and every cite-target label list is
// empty with its count. A served done event of the same request keeps them. Synthetic labels; mocks only.
import assert from "node:assert/strict";
import test from "node:test";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { answerDraft, askRoute, authority, eventPayloads, QUOTE, type AskInput, type AskResult } from "./answer-route-harness";

type Deps = NonNullable<Parameters<typeof runAnswerRoute>[1]>;
type Trace = { officeRejections?: unknown; officeRejectionCount?: unknown; citeTarget?: Record<string, unknown> };

const GRANT = "The sponsor of a measure may move that the review panel pause its review and resume it later at the same meeting.";
const unit = (label: string, heading: string, content: string) => ({ ...authority(label, `syn-${label}`), heading, sectionContent: content });
const SO995B = unit("SO 995B", "Pause motion", `Subject to SO 997B, ${GRANT.charAt(0).toLowerCase()}${GRANT.slice(1)}`);
const SR990_1 = unit("SR 990/1", "Repeated pause motions", "Where the panel has rejected a motion to pause, no further pause motion is in order until the panel reaches a new clause.");
const SO997B = unit("SO 997B", "Suspension", QUOTE);
const Q = "Which member can move that the review panel pause and resume later at the same meeting?";
// A served request whose cite-target rule changes the list (so its monitor holds unit labels), plus a selector
// office rejection of a unit that is never served.
const INPUT: AskInput = {
  question: Q,
  draft: answerDraft([["Bottom line", [`${GRANT.slice(0, -1)} [SO 995B].`]]]),
  authorities: [SO995B, SR990_1, SO997B],
  adjudicatorSelects: ["SO 997B"],
};
const OFFICE_REJECTED = "SO 996";

function withOfficeRejection(input: AskInput, failLate: boolean): AskInput {
  return {
    ...input,
    route: (request, deps?: Deps) => runAnswerRoute(request, {
      ...deps,
      selectV517ProductionAuthorities: async (...args) => ({
        ...(await deps!.selectV517ProductionAuthorities!(...args)),
        rejectedAuthorities: [{ citationLabel: OFFICE_REJECTED, reason: "office-mismatch" }],
      }) as Awaited<ReturnType<NonNullable<Deps["selectV517ProductionAuthorities"]>>>,
      observeTerminal: (seen) => {
        deps?.observeTerminal?.(seen);
        if (failLate && seen.event === "done") throw new Error("synthetic late failure");
      },
    }),
  };
}

async function lateFailure(): Promise<{ text: string; error: Record<string, unknown> }> {
  let text = "";
  const input = withOfficeRejection(INPUT, true);
  await assert.rejects(askRoute({
    ...input,
    route: async (request, deps) => {
      const response = await input.route!(request, deps);
      text = await response.clone().text();
      return response;
    },
  }), /done event/);
  const errors = eventPayloads(text, "error") as Array<Record<string, unknown>>;
  assert.equal(errors.length, 1, "one error event");
  return { text, error: errors[0] };
}

test("served done: the same request records the office rejection and served cite-target labels", async () => {
  const result: AskResult = await askRoute(withOfficeRejection(INPUT, false));
  assert.equal(result.done.abstained, false, "the answer is served");
  const trace = result.done.trace as Trace;
  assert.deepEqual(trace.officeRejections, [OFFICE_REJECTED], "a served answer keeps the office rejection label");
  assert.deepEqual((trace.citeTarget?.changed as Record<string, unknown>).after, ["SO 995B"], "and its served unit label");
});

test("error event: office rejection labels are an empty list with their count", async () => {
  const { text, error } = await lateFailure();
  const trace = error.trace as Trace;
  assert.deepEqual(trace.officeRejections, [], "trace.officeRejections is empty");
  assert.equal(trace.officeRejectionCount, 1, "with its count");
  assert.equal(text.includes(OFFICE_REJECTED), false, "the rejected unit is not named anywhere in the stream");
});

test("error event: every cite-target label list is empty with its count, even for units that would have been served", async () => {
  const { text, error } = await lateFailure();
  const cite = (error.trace as Trace).citeTarget;
  assert.ok(cite, "the error trace carries the cite-target monitor");
  assert.deepEqual(cite.changed, { before: [], after: [], paragraph: null, beforeCount: 3, afterCount: 1 });
  assert.deepEqual([cite.added, cite.demoted], [[], []]);
  assert.equal(typeof cite.demotedCount, "number");
  for (const value of Object.values(cite.mon5 as Record<string, unknown>)) assert.deepEqual(value, []);
  for (const label of ["SO 995B", "SO 997B", "SR 990/1"]) assert.equal(text.includes(label), false, `stream: ${label}`);
});

// A failure the inner fallback does not catch: the edition facts load fails after the answer was built and the
// served test still holds. The error event must still send no unit labels: the served trace is for a done
// event only, never for an error event.
async function servedStateFailure(): Promise<{ text: string; error: Record<string, unknown>; events: string[] }> {
  let text = "";
  const input = withOfficeRejection(INPUT, false);
  await assert.rejects(askRoute({
    ...input,
    route: async (request, deps) => {
      const response = await input.route!(request, {
        ...deps,
        loadEditionFacts: async () => { throw new Error("synthetic edition facts failure"); },
      });
      text = await response.clone().text();
      return response;
    },
  }), /done event/);
  const errors = eventPayloads(text, "error") as Array<Record<string, unknown>>;
  assert.equal(errors.length, 1, "one error event");
  const events = text.split("\n").filter((line) => line.startsWith("event: ")).map((line) => line.slice(7).trim());
  return { text, error: errors[0], events };
}

test("error event while the answer would be served: no office rejection label, only its count", async () => {
  const { text, error, events } = await servedStateFailure();
  assert.equal(events.includes("done"), false, "no done event");
  assert.equal(events.includes("answer_delta"), false, "no answer text");
  const trace = error.trace as Trace;
  assert.deepEqual(trace.officeRejections, [], "trace.officeRejections is empty");
  assert.equal(trace.officeRejectionCount, 1, "with its count");
  assert.equal(text.includes(OFFICE_REJECTED), false, "the rejected unit is not named anywhere in the stream");
});

test("error event while the answer would be served: every cite-target label list is empty with its count", async () => {
  const { text, error } = await servedStateFailure();
  const cite = (error.trace as Trace).citeTarget;
  assert.ok(cite, "the error trace carries the cite-target monitor");
  assert.deepEqual(cite.changed, { before: [], after: [], paragraph: null, beforeCount: 3, afterCount: 1 });
  assert.deepEqual([cite.added, cite.demoted], [[], []]);
  for (const value of Object.values(cite.mon5 as Record<string, unknown>)) assert.deepEqual(value, []);
  for (const label of ["SO 995B", "SO 997B", "SR 990/1"]) assert.equal(text.includes(label), false, `stream: ${label}`);
});
