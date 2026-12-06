import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnswerStatusLine } from "../components/open-order/AnswerStatusLine";
import { FALLBACK_NOTICE, STATUS_EXPLANATIONS, type StatusLine } from "../lib/open-order/status-line";
import { answerDraft, askRoute, assertWithheldPayload, QUOTE } from "./answer-route-harness";

// B-2: a withheld answer and its status explanation say the same thing. Mocks only.
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 1]`]],
]);

test("withheld: a checked-and-rejected draft says no answer is given, and the explanation agrees", async () => {
  const result = await askRoute({ draft: DRAFT, reject: ["claim-1", "claim-2"] });
  const { done } = result;
  // The route still builds the withheld text in memory; the browser gets its lead notice only.
  const answer = String(result.serverAnswerText);
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(done.answerState, "not_answered");
  assert.equal(
    answer.startsWith(`${FALLBACK_NOTICE}\n\nBottom line:\nRelevant sources were found, but the draft answer did not pass the checks, so no answer is given [SO 1].\n`),
    true,
  );
  const line = done.statusLine as StatusLine;
  assert.equal(line.status, "not_verified");
  const html = renderToStaticMarkup(createElement(AnswerStatusLine, { line }));
  assert.ok(html.includes("Checks did not run, did not finish or did not pass; treat listed sources as starting points only."));
  assert.match(STATUS_EXPLANATIONS.not_verified, /did not pass/);
  assert.equal(answer.includes("Relevant authorities were retrieved, but the drafted answer"), false);
});

test("withheld: a draft that did not finish keeps its own Bottom line and the widened explanation", async () => {
  const result = await askRoute({ draft: DRAFT, validator: "throw" });
  const { done } = result;
  const answer = String(result.serverAnswerText);
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(done.fallbackCode, "validation_unavailable");
  assert.equal(answer.includes("so no answer is given"), false);
  assert.equal((done.statusLine as StatusLine).status, "not_verified");
});
