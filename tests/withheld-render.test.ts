// A withheld answer shows its lead notice only: no answer body and no citations, at every point of
// the answer stream. A served answer renders exactly as before. Synthetic labels only. Mocks only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { answerGateFromDone, withheldNotices } from "../lib/open-order/answer-gate";
import { COPY_ANSWER_LABEL } from "../lib/open-order/corrections-wording";
import {
  AI_UNAVAILABLE_NOTICE,
  ANSWER_ERROR_MESSAGE,
  FALLBACK_NOTICE,
  OUTAGE_NOTICE_SECTION,
  SOURCES_ONLY_HEADING,
  WITHHELD_BODY_LEAD,
  WITHHELD_CARD_NOTICE,
  WITHHELD_OUTAGE_NOTICE,
  EDITION_CAVEAT,
  type StatusLine,
} from "../lib/open-order/status-line";
import type { AiAuthority } from "../lib/open-order/types";
import { answerDraft, askRoute, authority, QUOTE } from "./answer-route-harness";
import {
  NOT_VERIFIED,
  SERVED_PIN_CASES,
  SERVED_TEXT,
  SO_990,
  SR_990,
  SUPPORTED,
  WITHHELD_TEXT,
  WITH_DIAGNOSTICS,
  panel,
} from "./withheld-render-fixtures";

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** Nothing of the answer body or its citations is in the markup. */
function assertNoBodyNoCites(html: string, where: string) {
  for (const needle of [
    "990", "Bottom line", "Best authorities", WITHHELD_BODY_LEAD, "What this means",
    "Authorities used", "aiAnswerBody", "aiAuthorityCard", COPY_ANSWER_LABEL, SOURCES_ONLY_HEADING,
  ]) {
    assert.equal(html.includes(needle), false, `${where}: ${needle}`);
  }
}

const noticeCount = (html: string) => html.split("data-notice-box=").length - 1;

test("withheld gate: only a done event that did not abstain and gave an answer is served", () => {
  assert.equal(answerGateFromDone({ abstained: false, answerState: "supported" }), "served");
  assert.equal(answerGateFromDone({ abstained: false, answerState: "partial" }), "served");
  assert.equal(answerGateFromDone({ abstained: true, answerState: "not_answered" }), "withheld");
  assert.equal(answerGateFromDone({ abstained: true, answerState: "partial" }), "withheld");
  assert.equal(answerGateFromDone({ abstained: false, answerState: "not_answered" }), "withheld");
  // Fails closed when the flag is missing or malformed.
  assert.equal(answerGateFromDone({ answerState: "supported" }), "withheld");
  assert.equal(answerGateFromDone({ abstained: "false", answerState: "supported" }), "withheld");
  assert.equal(answerGateFromDone(null), "withheld");
  assert.equal(answerGateFromDone("done"), "withheld");
});

test("withheld notices: lead notices are reused byte for byte, the fallback and outage notices are replaced on the card", () => {
  assert.deepEqual(withheldNotices(WITHHELD_TEXT), [WITHHELD_CARD_NOTICE]);
  assert.deepEqual(withheldNotices(`${OUTAGE_NOTICE_SECTION}\n\nBottom line:\nx [SO 990].`), [WITHHELD_OUTAGE_NOTICE]);
  assert.deepEqual(withheldNotices(AI_UNAVAILABLE_NOTICE), [AI_UNAVAILABLE_NOTICE]);
  // A withheld text with no lead notice shows the withheld card notice, never its body.
  assert.deepEqual(withheldNotices("Bottom line:\nx [SO 990]."), [WITHHELD_CARD_NOTICE]);
  assert.deepEqual(withheldNotices(""), [WITHHELD_CARD_NOTICE]);
});

test("withheld render: the card shows the lead notice only, with no body and no citations", async () => {
  const html = await panel({
    answerGate: "withheld", answerText: WITHHELD_TEXT, authorities: [SO_990, SR_990], statusLine: NOT_VERIFIED,
  });
  assert.ok(html.includes(WITHHELD_CARD_NOTICE));
  assert.equal(html.includes(FALLBACK_NOTICE), false);
  assert.ok(html.includes("data-answer-withheld"));
  assert.equal(noticeCount(html), 1);
  assertNoBodyNoCites(html, "withheld");
});

test("withheld render: outage and provider notices are shown as their own lead notice", async () => {
  const outage = await panel({
    answerGate: "withheld", answerText: `${OUTAGE_NOTICE_SECTION}\n\nBottom line:\n${WITHHELD_BODY_LEAD} [SO 990].`,
    authorities: [SO_990], statusLine: NOT_VERIFIED,
  });
  assert.ok(outage.includes(WITHHELD_OUTAGE_NOTICE));
  assert.equal(outage.includes(OUTAGE_NOTICE_SECTION), false);
  assert.equal(outage.includes(FALLBACK_NOTICE), false);
  assertNoBodyNoCites(outage, "outage");
  const provider = await panel({ answerGate: "withheld", answerText: AI_UNAVAILABLE_NOTICE, statusLine: NOT_VERIFIED });
  assert.ok(provider.includes(AI_UNAVAILABLE_NOTICE));
  assertNoBodyNoCites(provider, "provider");
});

test("streaming race: a withheld answer shows nothing of its body or citations before, at or after done", async () => {
  // answer_delta has arrived, done has not: the gate is still pending.
  const afterDelta = await panel({ answerGate: "pending", isLoading: true, stageLabel: "Checking", answerText: WITHHELD_TEXT });
  assertNoBodyNoCites(afterDelta, "after answer_delta");
  assert.equal(afterDelta.includes(FALLBACK_NOTICE), false);
  assert.equal(afterDelta.includes(WITHHELD_CARD_NOTICE), false);
  // The authorities event has arrived, done has not.
  const afterAuthorities = await panel({
    answerGate: "pending", isLoading: true, stageLabel: "Checking", answerText: WITHHELD_TEXT, authorities: [SO_990, SR_990],
  });
  assertNoBodyNoCites(afterAuthorities, "after authorities");
  // done has arrived and says withheld.
  const afterDone = await panel({
    answerGate: "withheld", answerText: WITHHELD_TEXT, authorities: [SO_990, SR_990], statusLine: NOT_VERIFIED,
  });
  assertNoBodyNoCites(afterDone, "after done");
  assert.ok(afterDone.includes(WITHHELD_CARD_NOTICE));
});

test("streaming race: a stream that ends before done shows the error and no body or citations", async () => {
  const ended = await panel({
    answerGate: "pending", isLoading: false, error: ANSWER_ERROR_MESSAGE, answerText: WITHHELD_TEXT, authorities: [SO_990, SR_990],
  });
  assert.ok(ended.includes("Please try again"));
  assertNoBodyNoCites(ended, "ended early");
});

test("streaming race: a served answer is held back until done, then shown in full", async () => {
  const pending = await panel({
    answerGate: "pending", isLoading: true, stageLabel: "Checking", answerText: SERVED_TEXT, authorities: [SO_990, SR_990],
  });
  assertNoBodyNoCites(pending, "served before done");
  const served = await panel({ answerGate: "served", answerText: SERVED_TEXT, authorities: [SO_990, SR_990], statusLine: SUPPORTED });
  assert.ok(served.includes("aiAnswerBody"));
  assert.ok(served.includes("SO 990"));
  assert.ok(served.includes("Authorities used"));
  assert.ok(served.includes(COPY_ANSWER_LABEL));
  assert.equal(served.includes("data-answer-withheld"), false);
});

test("served render: output is byte-identical to its render before the withheld-answer change", async () => {
  // Pins taken from the unchanged panel with the same fixtures.
  const pins: Record<string, [number, string]> = {
    supported: [3782, "96728c7ff95e29b847b00eebf973c9edb0b0ac6f243825de0711e4fd2732084a"],
    outageDraft: [4397, "ab56ed80d45c1237198237b608e9c4ab7466350a0fd22585a3004dd83200ecd3"],
    withDiagnostics: [5008, "efee30d2492929b06e349292da84bad29d9f5c5c958e719fe6e70e6417002c3e"],
    debugCopied: [4227, "d15013b1d47f694b39fbb118d0afcf940e1157a83727b3ddfcf97f061c065fed"],
  };
  assert.deepEqual(Object.keys(SERVED_PIN_CASES).sort(), Object.keys(pins).sort());
  for (const [name, over] of Object.entries(SERVED_PIN_CASES)) {
    const html = await panel(over);
    assert.deepEqual([html.length, sha(html)], pins[name], name);
  }
});

const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [SO 990]`]],
]);

test("route to render: a withheld row from the route renders its notice only", async () => {
  const { done } = await askRoute({ draft: DRAFT, authorities: [authority("SO 990")], reject: ["claim-1", "claim-2"] });
  assert.equal(done.answerState, "not_answered");
  assert.equal(answerGateFromDone(done), "withheld");
  // The route sends the lead notice only, with an empty authority list and its count.
  assert.equal(String(done.answerText).includes("[SO 990]"), false);
  assert.deepEqual(done.authorities, []);
  assert.equal(done.withheldAuthorityCount, 1);
  const html = await panel({
    answerGate: answerGateFromDone(done),
    answerText: String(done.answerText),
    authorities: (done.authorities as AiAuthority[]) ?? [],
    statusLine: done.statusLine as StatusLine,
  });
  assert.ok(String(done.answerText).startsWith(FALLBACK_NOTICE));
  assert.ok(html.includes(WITHHELD_CARD_NOTICE));
  assert.equal(html.includes(FALLBACK_NOTICE), false);
  assertNoBodyNoCites(html, "route withheld");
});

test("route to render: a served row from the route renders its body and citations", async () => {
  const { done } = await askRoute({ draft: DRAFT, authorities: [authority("SO 990")] });
  assert.equal(done.abstained, false);
  assert.equal(answerGateFromDone(done), "served");
  const html = await panel({
    answerGate: answerGateFromDone(done),
    answerText: String(done.answerText),
    authorities: (done.authorities as AiAuthority[]) ?? [],
    statusLine: done.statusLine as StatusLine,
  });
  assert.ok(html.includes("aiAnswerBody"));
  assert.ok(html.includes("SO 990"));
});

test("hook wiring: the gate resets on each ask and is set only from the done event", () => {
  const hook = src("hooks/useOpenOrderAssistant.ts");
  assert.ok(hook.includes("useState<AnswerGate>(\"pending\")"));
  assert.equal(hook.split("setAnswerGate(\"pending\");").length - 1, 1);
  assert.equal(hook.split("setAnswerGate(answerGateFromDone(data));").length - 1, 1);
  assert.equal(hook.split("setAnswerGate(").length - 1, 2);
  const doneAt = hook.indexOf("eventName === \"done\"");
  const errorAt = hook.indexOf("eventName === \"error\"");
  const setAt = hook.indexOf("setAnswerGate(answerGateFromDone(data));");
  assert.ok(doneAt > 0 && setAt > doneAt && setAt < errorAt);
});

test("withheld card wording: the exact new notice is on the withheld card and on no served row", async () => {
  assert.equal(WITHHELD_CARD_NOTICE, "No checked answer, so no answer or sources are shown.");
  const STALE = "Treat the listed sources as starting points only.";
  const withheld = await panel({
    answerGate: "withheld", answerText: WITHHELD_TEXT, authorities: [SO_990, SR_990], statusLine: NOT_VERIFIED,
  });
  assert.equal(withheld.split(WITHHELD_CARD_NOTICE).length - 1, 1);
  assert.equal(withheld.includes(STALE), false);
  // The status line, with its edition caveat, stays on the withheld card.
  assert.ok(withheld.includes("aiAnswerStatus"));
  assert.ok(withheld.includes(EDITION_CAVEAT));
  for (const [name, over] of Object.entries(SERVED_PIN_CASES)) {
    assert.equal((await panel(over)).includes(WITHHELD_CARD_NOTICE), false, name);
  }
  // A served row that leads with the fallback notice keeps the fallback notice as written.
  const servedFallback = await panel({ answerGate: "served", answerText: WITHHELD_TEXT, authorities: [SO_990], statusLine: NOT_VERIFIED });
  assert.ok(servedFallback.includes(FALLBACK_NOTICE));
  assert.equal(servedFallback.includes(WITHHELD_CARD_NOTICE), false);
  // The route still leads a withheld answer with the fallback notice; only the card replaces it.
  assert.ok(WITHHELD_TEXT.startsWith(FALLBACK_NOTICE));
});

test("withheld diagnostics: no debug copy, no candidate labels, no authority count, no synthetic label anywhere", async () => {
  for (const [name, over] of Object.entries({
    withheld: { answerGate: "withheld" as const, statusLine: NOT_VERIFIED },
    pending: { answerGate: "pending" as const, isLoading: true, stageLabel: "Checking" },
    endedEarly: { answerGate: "pending" as const, error: ANSWER_ERROR_MESSAGE },
  })) {
    const html = await panel({ answerText: WITHHELD_TEXT, authorities: [SO_990, SR_990], ...WITH_DIAGNOSTICS, ...over });
    assert.equal(/SO 99\d|99\d\/\d/.test(html), false, `${name}: synthetic label`);
    assert.equal(html.includes("debug snapshot"), false, `${name}: debug copy control`);
    assert.equal(html.includes("Debug copied"), false, `${name}: debug copied label`);
    assert.equal(html.includes("Final authorities"), false, `${name}: authority count`);
    assert.equal(html.includes("Synthetic candidate"), false, `${name}: candidate headings`);
    assert.equal(html.includes("rank 0."), false, `${name}: candidate ranks`);
    // The trace panel itself stays, without the candidate lines.
    assert.ok(html.includes("How this answer was built"), `${name}: trace panel`);
    assert.ok(html.includes("Query 1"), `${name}: trace query row`);
  }
  const served = await panel(SERVED_PIN_CASES.withDiagnostics);
  assert.ok(served.includes("Copy debug snapshot"));
  assert.ok(served.includes("Final authorities"));
  assert.ok(served.includes("SO 998 · Synthetic candidate 998"));
});
