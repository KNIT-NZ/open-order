// The withheld card drops the source-list wording from its not-verified status explanation and from the
// outage notice, because it lists no sources. Served rows and every other surface keep the wording as written.
// Synthetic labels only. Mocks only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnswerStatusLine } from "../components/open-order/AnswerStatusLine";
import { withheldNotices } from "../lib/open-order/answer-gate";
import {
  OUTAGE_NOTICE_SECTION,
  STATUS_EXPLANATIONS,
  WITHHELD_BODY_LEAD,
  WITHHELD_CARD_NOTICE,
  WITHHELD_NOT_VERIFIED_EXPLANATION,
  WITHHELD_OUTAGE_NOTICE,
} from "../lib/open-order/status-line";
import { NOT_VERIFIED, SERVED_OUTAGE_DRAFT_TEXT, SERVED_PIN_CASES, SO_990, SUPPORTED, WITHHELD_TEXT, panel } from "./withheld-render-fixtures";

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const STATUS_CLAUSE = "; treat listed sources as starting points only";
const OUTAGE_SENTENCE = " Open Order could not check whether the listed sources apply to your question.";
const explanationSpan = (text: string) => `<span class="aiAnswerStatusExplanation">${text}</span>`;

test("withheld wording pins: both card strings are byte-exact and are pure deletions of the served wording", () => {
  assert.equal(WITHHELD_NOT_VERIFIED_EXPLANATION, "Checks did not run, did not finish or did not pass.");
  assert.equal(Buffer.byteLength(WITHHELD_NOT_VERIFIED_EXPLANATION, "utf8"), 51);
  assert.equal(sha(WITHHELD_NOT_VERIFIED_EXPLANATION), "066511838e954e588a4c927112f435e85af31ff1145bb384bd137bc08637d90b");
  assert.equal(WITHHELD_OUTAGE_NOTICE, "No answer to quote.");
  assert.equal(Buffer.byteLength(WITHHELD_OUTAGE_NOTICE, "utf8"), 19);
  assert.equal(sha(WITHHELD_OUTAGE_NOTICE), "8a0f4b7a5dd7389c7911c1b87e4d048069d680737d24167d3a5b6d74f21d599b");
  // Each is the served string with one part cut out and nothing added: a clause of the status
  // explanation, and the second sentence of the outage notice with the space before it.
  assert.equal(STATUS_EXPLANATIONS.not_verified.split(STATUS_CLAUSE).join(""), WITHHELD_NOT_VERIFIED_EXPLANATION);
  assert.equal(OUTAGE_NOTICE_SECTION.split(OUTAGE_SENTENCE).join(""), WITHHELD_OUTAGE_NOTICE);
  for (const value of [WITHHELD_NOT_VERIFIED_EXPLANATION, WITHHELD_OUTAGE_NOTICE]) {
    assert.equal(/listed|sources|starting points/i.test(value), false, value);
    assert.equal(/\s{2}|\s[.;,]|[;,]\.|^\s|\s$/.test(value), false, value);
  }
});

test("withheld card notice pin: byte-exact, and a pure deletion from the earlier card notice", () => {
  assert.equal(WITHHELD_CARD_NOTICE, "No checked answer, so no answer or sources are shown.");
  assert.equal(Buffer.byteLength(WITHHELD_CARD_NOTICE, "utf8"), 53);
  assert.equal(sha(WITHHELD_CARD_NOTICE), "e766819c5d7820af38a3b1a8e51baaa59529e3f685e9be4fd36f742347dc754a");
  const earlier = "No checked answer. The draft did not pass the checks, so no answer or sources are shown.";
  assert.equal(earlier.split(". The draft did not pass the checks").join(""), WITHHELD_CARD_NOTICE);
});

test("withheld card: the status line and the outage notice carry no source-list wording", async () => {
  const withheld = await panel({ answerGate: "withheld", answerText: WITHHELD_TEXT, authorities: [SO_990], statusLine: NOT_VERIFIED });
  assert.ok(withheld.includes(explanationSpan(WITHHELD_NOT_VERIFIED_EXPLANATION)));
  assert.equal(withheld.includes(STATUS_EXPLANATIONS.not_verified), false);
  assert.equal(/listed sources|starting points/i.test(withheld), false);
  const outage = await panel({
    answerGate: "withheld", answerText: `${OUTAGE_NOTICE_SECTION}\n\nBottom line:\n${WITHHELD_BODY_LEAD} [SO 990].`,
    authorities: [SO_990], statusLine: NOT_VERIFIED,
  });
  assert.equal(outage.split(WITHHELD_OUTAGE_NOTICE).length - 1, 1);
  assert.equal(outage.includes(OUTAGE_NOTICE_SECTION), false);
  assert.ok(outage.includes(explanationSpan(WITHHELD_NOT_VERIFIED_EXPLANATION)));
  assert.equal(/listed sources|starting points/i.test(outage), false);
  assert.deepEqual(withheldNotices(OUTAGE_NOTICE_SECTION), [WITHHELD_OUTAGE_NOTICE]);
  // A withheld card with another status keeps that status explanation as written.
  const supported = await panel({ answerGate: "withheld", answerText: WITHHELD_TEXT, statusLine: SUPPORTED });
  assert.ok(supported.includes(explanationSpan(STATUS_EXPLANATIONS.supported.replace(/\u0027/g, "&#x27;"))));
});

test("served rows and the plain status line keep the source-list wording, byte for byte", async () => {
  // The status line outside the withheld card is unchanged.
  const plain = renderToStaticMarkup(createElement(AnswerStatusLine, { line: NOT_VERIFIED }));
  assert.ok(plain.includes(explanationSpan(STATUS_EXPLANATIONS.not_verified)));
  assert.equal(plain.includes(explanationSpan(WITHHELD_NOT_VERIFIED_EXPLANATION)), false);
  assert.equal(renderToStaticMarkup(createElement(AnswerStatusLine, { line: NOT_VERIFIED, withheld: false })), plain);
  // The served outage draft keeps the outage notice and the full explanation; its bytes are pinned in withheld-render.test.ts.
  const servedOutage = await panel(SERVED_PIN_CASES.outageDraft);
  assert.ok(SERVED_OUTAGE_DRAFT_TEXT.startsWith(OUTAGE_NOTICE_SECTION));
  assert.ok(servedOutage.includes(OUTAGE_NOTICE_SECTION));
  assert.ok(servedOutage.includes(explanationSpan(STATUS_EXPLANATIONS.not_verified)));
  for (const [name, over] of Object.entries(SERVED_PIN_CASES)) {
    const html = await panel(over);
    assert.equal(html.includes(`${WITHHELD_OUTAGE_NOTICE}<`), false, name);
    assert.equal(html.includes(explanationSpan(WITHHELD_NOT_VERIFIED_EXPLANATION)), false, name);
  }
});
