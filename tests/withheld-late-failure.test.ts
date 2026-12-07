// A failure after the answer text is built and before the terminal event is sent ends the stream with an
// error event only: no answer text event, no authorities event, no body and no cite. The failure is injected
// through the terminal test seam, which runs first when the done event is sent. Synthetic labels; mocks only.
import assert from "node:assert/strict";
import test from "node:test";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { answerDraft, askRoute, authority, EF_OK, eventPayloads, QUOTE, type AskInput } from "./answer-route-harness";

const SO = authority("SO 990", "s990");
const SR = authority("SR 990/1", "r990", "speakers_rulings");
const DRAFT = answerDraft([
  ["Bottom line:", [QUOTE + " [SO 990]"]],
  ["What this means:", [QUOTE + " [SR 990/1]"]],
]);

type Deps = NonNullable<Parameters<typeof runAnswerRoute>[1]>;

async function lateFailure(input: AskInput): Promise<string> {
  let text = "";
  await assert.rejects(
    askRoute({
      ...input,
      route: async (request, deps?: Deps) => {
        const response = await runAnswerRoute(request, {
          // Harness fixture: edition facts come from the shared harness, never from a database. The harness deps, spread next, keep any facts a case sets.
          loadEditionFacts: async () => EF_OK,
          ...deps,
          observeTerminal: (seen) => {
            deps?.observeTerminal?.(seen);
            if (seen.event === "done") throw new Error("synthetic late failure");
          },
        });
        text = await response.clone().text();
        return response;
      },
    }),
    /done event/,
  );
  return text;
}

function eventNames(text: string): string[] {
  return text.split("\n\n").flatMap((block) => block.split("\n").filter((line) => line.startsWith("event: ")).map((line) => line.slice(7).trim()));
}

for (const [name, input] of [
  ["an answer that would be served", { draft: DRAFT, authorities: [SO, SR] }],
  ["a withheld answer", { draft: DRAFT, authorities: [SO, SR], reject: ["claim-1", "claim-2"] }],
] as Array<[string, AskInput]>) {
  test("late failure: " + name + " sends an error event and no answer text", async () => {
    const text = await lateFailure(input);
    const events = eventNames(text);
    assert.equal(events.at(-1), "error", "the stream ends with an error event");
    assert.equal(events.includes("done"), false);
    assert.equal(events.includes("answer_delta"), false, "no answer text event");
    assert.equal(events.includes("authorities"), false, "no authorities event");
    for (const needle of [QUOTE, "SO 990", "SR 990/1"]) assert.equal(text.includes(needle), false, "stream: " + needle);
    for (const diagnostics of eventPayloads(text, "diagnostics") as Array<{ selectorSummary?: { selectedLabels?: unknown } }>) {
      assert.deepEqual(diagnostics.selectorSummary?.selectedLabels ?? [], [], "a failed answer sends codes and counts only");
    }
  });
}
