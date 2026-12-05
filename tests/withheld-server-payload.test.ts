import assert from "node:assert/strict";
import test from "node:test";
import type { CiteTargetMonitor } from "../lib/ai/cite-target";
import {
  FALLBACK_NOTICE,
  OUTAGE_DRAFT_MARKER,
  OUTAGE_NOTICE_SECTION,
  SR_SEGMENT,
  AI_UNAVAILABLE_NOTICE,
  type StatusLine,
} from "../lib/open-order/status-line";
import { browserCiteTargetMonitor, isServedAnswer, withheldAnswerText, withheldAuthority } from "../lib/open-order/withheld-payload";
import { answerDraft, askRoute, assertWithheldPayload, authority, eventPayloads, QUOTE } from "./answer-route-harness";

// A withheld answer sends no answer body to the browser: no answer text event, no body or cite list in the
// done event, no authorities. Served answers are unchanged. Mocks only.
const SO = authority("SO 1", "s1");
const SR = authority("49/5", "r1", "speakers_rulings");
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 1]`]],
]);
const CITES_SR = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [49/5]`]],
]);

test("gate: served only when not abstained and answered; everything else is withheld", () => {
  assert.equal(isServedAnswer({ abstained: false, answerState: "supported" }), true);
  assert.equal(isServedAnswer({ abstained: false, answerState: "partial" }), true);
  assert.equal(isServedAnswer({ abstained: false, answerState: "not_answered" }), false);
  assert.equal(isServedAnswer({ abstained: true, answerState: "supported" }), false);
  assert.equal(isServedAnswer({ abstained: undefined, answerState: "supported" }), false);
  assert.equal(isServedAnswer({ abstained: "false", answerState: "supported" }), false);
});

test("withheld text: lead notices only, never the body or the cite list", () => {
  const body = "Bottom line:\nSources were retrieved [SO 1].\n\nPossibly relevant, not confirmed to apply:\n- [SO 2] has not been confirmed.";
  assert.equal(withheldAnswerText(`${FALLBACK_NOTICE}\n\n${body}`), FALLBACK_NOTICE);
  assert.equal(withheldAnswerText(`${OUTAGE_NOTICE_SECTION}\n\n${body}`), OUTAGE_NOTICE_SECTION);
  assert.equal(withheldAnswerText(AI_UNAVAILABLE_NOTICE), AI_UNAVAILABLE_NOTICE);
  assert.equal(withheldAnswerText(body), "");
  assert.equal(withheldAnswerText(""), "");
});

test("withheld text: an unchecked-draft lead never reaches a withheld answer", () => {
  const text = `${OUTAGE_NOTICE_SECTION}\n\n${OUTAGE_DRAFT_MARKER}\n\nThe House may sit [SO 1].`;
  assert.equal(withheldAnswerText(text), OUTAGE_NOTICE_SECTION);
  assert.equal(withheldAnswerText(`${OUTAGE_DRAFT_MARKER}\n\nThe House may sit [SO 1].`), "");
  assert.equal(withheldAnswerText(text).includes(OUTAGE_DRAFT_MARKER), false);
});

test("route: a rejected draft is withheld with no answer text event, body or cite list", async () => {
  const result = await askRoute({ draft: DRAFT, reject: ["claim-1", "claim-2"] });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.match(String(result.serverAnswerText), /Bottom line:/, "the route still built a fallback in memory");
  assert.equal(result.text.includes("Bottom line:"), false);
  assert.equal(result.text.includes("[SO 1]"), false);
  assert.equal(result.events.indexOf("authorities") < result.events.indexOf("done"), true);
});

test("route: the possibly-relevant cite list of a withheld answer is never sent", async () => {
  const result = await askRoute({ draft: DRAFT, incident: true, adjudicator: "throw", validator: "throw" });
  assert.match(String(result.serverAnswerText), /Possibly relevant, not confirmed to apply:\n- \[SO 1\]/);
  assertWithheldPayload(result, [OUTAGE_NOTICE_SECTION]);
  assert.equal(result.text.includes("Possibly relevant"), false);
  assert.equal(result.text.includes("has not been confirmed to govern"), false);
  assert.equal(result.text.includes("[SO 1]"), false);
});

test("route: a drafting failure is withheld with its lead notice only", async () => {
  const result = await askRoute({ draft: DRAFT, drafter: "throw" });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(result.text.includes("Answer generation did not complete"), false);
});

test("route: a withheld answer with no sources carries no Speakers Rulings clause", async () => {
  const result = await askRoute({ draft: CITES_SR, authorities: [SO, SR], validator: "throw" });
  assert.equal(result.done.fallbackCode, "validation_unavailable");
  assert.match(String(result.serverAnswerText), /\[SR 49\/5\]/, "the fallback the route built names the ruling");
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  const listed = result.done.authorities as Array<{ documentCorpus: string }>;
  assert.equal(listed.some((item) => item.documentCorpus === "speakers_rulings"), true, "the ruling entry is kept, its label null");
  const line = result.done.statusLine as StatusLine;
  assert.equal(line.text.includes(SR_SEGMENT), false);
  assert.equal(result.text.includes(SR_SEGMENT), false);
});

test("route: a served answer citing a ruling keeps the clause and its sources", async () => {
  const result = await askRoute({ draft: CITES_SR, authorities: [SO, SR] });
  assert.equal(result.done.abstained, false);
  assert.equal((result.done.statusLine as StatusLine).text.includes(SR_SEGMENT), true);
  assert.equal((result.done.authorities as unknown[]).length, 2);
});

test("route: a served answer sends its answer text, authorities and done as before", async () => {
  const result = await askRoute({ draft: DRAFT });
  assert.equal(result.done.abstained, false);
  assert.notEqual(result.done.answerState, "not_answered");
  const deltas = eventPayloads(result.text, "answer_delta") as Array<{ text: string }>;
  assert.equal(deltas.length, 1);
  assert.equal(deltas[0].text, result.done.answerText);
  assert.equal(result.serverAnswerText, result.done.answerText);
  assert.deepEqual((eventPayloads(result.text, "authorities")[0] as { authorities: unknown[] }).authorities, result.done.authorities);
  assert.deepEqual(result.events.slice(-3), ["answer_delta", "authorities", "done"]);
  assert.match(String(result.done.answerText), /\[SO 1\]/);
});

const MONITOR: CiteTargetMonitor = {
  actorPower: 1, acted: 1, servedConferring: 1, withheldNoConferring: 0, notServedBefore: 0,
  demoted: { "SR 990/1": 1 },
  changed: { before: ["SO 995B", "SR 990/1", "SO 997B"], after: ["SO 995B"], paragraph: "SO 995B" },
  coServed: 1, added: ["SO 998"], flags: { condition_in_unit: 1 }, stop: null,
  mon5: { trimmed_to_conferring: { "SR 990/1": 1, "SO 997B": 1 }, late_added_dropped: { "SO 997B": 1 } },
};

test("cite target: a served answer keeps served unit labels and nulls withheld and trimmed ones in place", () => {
  const shown = browserCiteTargetMonitor(MONITOR, true);
  assert.deepEqual(shown, {
    actorPower: 1, acted: 1, servedConferring: 1, withheldNoConferring: 0, notServedBefore: 0,
    demoted: [[null, 1]],
    changed: { before: ["SO 995B", null, null], after: ["SO 995B"], paragraph: "SO 995B" },
    coServed: 1, added: ["SO 998"], flags: { condition_in_unit: 1 }, stop: null,
    mon5: { trimmed_to_conferring: [[null, 1], [null, 1]], late_added_dropped: [[null, 1]] },
  });
  assert.deepEqual(Object.keys(shown), Object.keys(MONITOR), "same fields in the same order");
  assert.equal(MONITOR.mon5.late_added_dropped?.["SO 997B"], 1, "the server monitor is not changed");
});

test("cite target: a withheld answer keeps every entry with its label null", () => {
  const shown = browserCiteTargetMonitor(MONITOR, false);
  assert.deepEqual(shown.changed, { before: [null, null, null], after: [null], paragraph: null });
  assert.deepEqual(shown.added, [null]);
  assert.deepEqual(shown.demoted, [[null, 1]]);
  assert.deepEqual(shown.mon5, { trimmed_to_conferring: [[null, 1], [null, 1]], late_added_dropped: [[null, 1]] });
  for (const label of ["SO 995B", "SR 990/1", "SO 997B", "SO 998"]) assert.equal(JSON.stringify(shown).includes(label), false, label);
  assert.equal(shown.coServed, 1, "counts and codes stay");
  assert.deepEqual(shown.flags, { condition_in_unit: 1 });
});

test("cite target: a monitor with no withheld or trimmed label is sent unchanged", () => {
  const clean: CiteTargetMonitor = { ...MONITOR, demoted: {}, changed: null, added: [], mon5: {} };
  assert.equal(JSON.stringify(browserCiteTargetMonitor(clean, true)), JSON.stringify(clean));
  const served: CiteTargetMonitor = { ...MONITOR, demoted: {}, mon5: {}, changed: { before: ["SO 995B"], after: ["SO 995B"], paragraph: "SO 995B" } };
  assert.equal(JSON.stringify(browserCiteTargetMonitor(served, true)), JSON.stringify(served));
});

test("withheld authority: same keys in the same order, labels and text null, closed codes kept", () => {
  const entry = {
    sectionId: "s990", sectionKey: "s990", citationLabel: "SO 990", heading: "Suspension", path: ["Debate", "Suspension"],
    documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: "https://example.invalid/so-990", sourceAnchor: "so-990", sourceHref: "https://example.invalid/so-990#so-990",
    rank: 1, unconfirmed: true,
  };
  const shown = withheldAuthority(entry);
  assert.deepEqual(Object.keys(shown), Object.keys(entry));
  assert.deepEqual(shown, {
    sectionId: null, sectionKey: null, citationLabel: null, heading: null, path: [null, null],
    documentSlug: "standing-orders", documentTitle: null, documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, sourceHref: null, rank: 1, unconfirmed: true,
  });
  assert.equal(entry.citationLabel, "SO 990", "the server entry is not changed");
});
