// A withheld answer (abstained or declined) and an error event send no fallbackReason field: no screen shows it,
// and the route builds it from internal reason text and codes. Every withheld done event keeps fallbackCode, from
// which the client derives the answer state and names the reason in its copy-debug snapshot. A served done event
// keeps the field. Synthetic questions and units; mocks only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AiProviderError } from "../lib/ai/errors";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { answerDraft, askRoute, eventPayloads, QUOTE, type AskInput } from "./answer-route-harness";

type Deps = NonNullable<Parameters<typeof runAnswerRoute>[1]>;

const ASKED = "May the House suspend the sitting?";
const SERVED_DRAFT = answerDraft([["Bottom line", [`${QUOTE} [SO 1]`]]]);

function assertNoFallbackReason(done: Record<string, unknown>, text: string, code: string) {
  assert.equal(done.abstained, true, "the answer is withheld");
  assert.equal(done.answerState, "not_answered");
  assert.equal("fallbackReason" in done, false, "the withheld done event has no fallbackReason field");
  assert.equal(done.fallbackCode, code, "its fallbackCode stays");
  assert.equal(text.includes("fallbackReason"), false, "no event in the stream names a fallback reason");
}

const WITHHELD: Array<[string, AskInput, string]> = [
  ["no unit is retrieved", { question: ASKED, draft: SERVED_DRAFT, authorities: [] }, "no_authority_selected"],
  ["the draft is empty", { question: ASKED, draft: "" }, "empty_draft"],
  ["drafting fails", { question: ASKED, draft: "", drafter: "throw" }, "drafting_unavailable"],
  ["the claim check is unavailable", { draft: SERVED_DRAFT, validator: "throw" }, "validation_unavailable"],
];

for (const [name, input, code] of WITHHELD) {
  test(`withheld done (${name}): no fallbackReason field; fallbackCode ${code} stays`, async () => {
    const result = await askRoute(input);
    assertNoFallbackReason(result.done, result.text, code);
  });
}

test("withheld done (planning unavailable): no fallbackReason field; fallbackCode planning_unavailable stays", async () => {
  const result = await askRoute({
    question: ASKED,
    draft: SERVED_DRAFT,
    retryClock: { now: () => Date.now(), sleep: async () => undefined },
    route: (request, deps?: Deps) => runAnswerRoute(request, {
      ...deps,
      generateJson: async <T,>(request: Parameters<NonNullable<Deps["generateJson"]>>[0]): Promise<T> => {
        if (request.task === "query.plan") {
          // A transient provider outage on every planner attempt: the retry-later outcome.
          throw new AiProviderError({ message: "synthetic planner outage", kind: "upstream", statusCode: 503, retryable: true, provider: "gemini" });
        }
        return deps!.generateJson!<T>(request);
      },
    }),
  });
  assertNoFallbackReason(result.done, result.text, "planning_unavailable");
});

test("served done: the fallbackReason field stays, null", async () => {
  const result = await askRoute({ draft: SERVED_DRAFT });
  assert.equal(result.done.abstained, false, "the answer is served");
  assert.equal(result.done.fallbackReason, null);
  assert.equal(result.done.fallbackCode, "none");
});

// A failure after the answer was built ends with an error event, which sends no fallbackReason either.
async function errorEvent(deps: (base: Deps) => Partial<Deps>): Promise<{ text: string; error: Record<string, unknown> }> {
  let text = "";
  await assert.rejects(askRoute({
    draft: SERVED_DRAFT,
    route: async (request, base?: Deps) => {
      const response = await runAnswerRoute(request, { ...base, ...deps(base!) });
      text = await response.clone().text();
      return response;
    },
  }), /done event/);
  const errors = eventPayloads(text, "error") as Array<Record<string, unknown>>;
  assert.equal(errors.length, 1, "one error event");
  return { text, error: errors[0] };
}

test("error event (late failure at done): no fallbackReason field", async () => {
  const { text, error } = await errorEvent((base) => ({
    observeTerminal: (seen) => {
      base.observeTerminal?.(seen);
      if (seen.event === "done") throw new Error("synthetic late failure");
    },
  }));
  assert.equal("fallbackReason" in error, false);
  assert.equal(text.includes("fallbackReason"), false);
});

test("error event (edition facts failure): no fallbackReason field", async () => {
  const { text, error } = await errorEvent(() => ({
    loadEditionFacts: async () => { throw new Error("synthetic edition facts failure"); },
  }));
  assert.equal("fallbackReason" in error, false);
  assert.equal(text.includes("fallbackReason"), false);
});

// The client copy-debug snapshot names the reason from fallbackCode when the done event has no fallbackReason,
// so the snapshot text of a withheld answer is unchanged.
test("client: the copy-debug fallback reason falls back to a non-none fallbackCode", () => {
  const hook = readFileSync(new URL("../hooks/useOpenOrderAssistant.ts", import.meta.url), "utf8");
  assert.ok(hook.includes("fallbackReason: payload.fallbackReason\n                  ?? (typeof payload.fallbackCode === \"string\" && payload.fallbackCode !== \"none\" ? payload.fallbackCode : null),"));
});
