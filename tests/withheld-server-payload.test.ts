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
import { browserCiteTargetMonitor, isServedAnswer, withheldAnswerText, withheldDonePayload, withheldTrace } from "../lib/open-order/withheld-payload";
import { answerDraft, askRoute, assertWithheldPayload, authority, eventPayloads, QUOTE } from "./answer-route-harness";

// A withheld answer sends no answer body to the browser: no answer text event, no body or cite list in the
// done event, no authorities event, and an empty authority list with its count. Served answers are unchanged. Mocks only.
const SO = authority("SO 990", "s990");
const SR = authority("990/5", "r990", "speakers_rulings");
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [SO 990]`]],
]);
const CITES_SR = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [990/5]`]],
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
  const body = "Bottom line:\nSources were retrieved [SO 990].\n\nPossibly relevant, not confirmed to apply:\n- [SO 991] has not been confirmed.";
  assert.equal(withheldAnswerText(`${FALLBACK_NOTICE}\n\n${body}`), FALLBACK_NOTICE);
  assert.equal(withheldAnswerText(`${OUTAGE_NOTICE_SECTION}\n\n${body}`), OUTAGE_NOTICE_SECTION);
  assert.equal(withheldAnswerText(AI_UNAVAILABLE_NOTICE), AI_UNAVAILABLE_NOTICE);
  assert.equal(withheldAnswerText(body), "");
  assert.equal(withheldAnswerText(""), "");
});

test("withheld text: an unchecked-draft lead never reaches a withheld answer", () => {
  const text = `${OUTAGE_NOTICE_SECTION}\n\n${OUTAGE_DRAFT_MARKER}\n\nThe House may sit [SO 990].`;
  assert.equal(withheldAnswerText(text), OUTAGE_NOTICE_SECTION);
  assert.equal(withheldAnswerText(`${OUTAGE_DRAFT_MARKER}\n\nThe House may sit [SO 990].`), "");
  assert.equal(withheldAnswerText(text).includes(OUTAGE_DRAFT_MARKER), false);
});

test("route: a rejected draft is withheld with no answer text event, body or cite list", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO], reject: ["claim-1", "claim-2"] });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.match(String(result.serverAnswerText), /Bottom line:/, "the route still built a fallback in memory");
  assert.equal(result.text.includes("Bottom line:"), false);
  assert.equal(result.text.includes("[SO 990]"), false);
  assert.equal(result.events.includes("authorities"), false, "no authorities event");
});

test("route: the possibly-relevant cite list of a withheld answer is never sent", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO], incident: true, adjudicator: "throw", validator: "throw" });
  assert.match(String(result.serverAnswerText), /Possibly relevant, not confirmed to apply:\n- \[SO 990\]/);
  assertWithheldPayload(result, [OUTAGE_NOTICE_SECTION]);
  assert.equal(result.text.includes("Possibly relevant"), false);
  assert.equal(result.text.includes("has not been confirmed to govern"), false);
  assert.equal(result.text.includes("[SO 990]"), false);
});

test("route: a drafting failure is withheld with its lead notice only", async () => {
  const result = await askRoute({ draft: DRAFT, authorities: [SO], drafter: "throw" });
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.equal(result.text.includes("Answer generation did not complete"), false);
});

test("route: a withheld answer with no sources carries no Speakers Rulings clause", async () => {
  const result = await askRoute({ draft: CITES_SR, authorities: [SO, SR], validator: "throw" });
  assert.equal(result.done.fallbackCode, "validation_unavailable");
  assert.match(String(result.serverAnswerText), /\[SR 990\/5\]/, "the fallback the route built names the ruling");
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assert.deepEqual(result.done.authorities, [], "no entry is sent");
  assert.equal(result.done.withheldAuthorityCount, 2, "both listed entries are counted");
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
  const result = await askRoute({ draft: DRAFT, authorities: [SO] });
  assert.equal(result.done.abstained, false);
  assert.notEqual(result.done.answerState, "not_answered");
  const deltas = eventPayloads(result.text, "answer_delta") as Array<{ text: string }>;
  assert.equal(deltas.length, 1);
  assert.equal(deltas[0].text, result.done.answerText);
  assert.equal(result.serverAnswerText, result.done.answerText);
  assert.deepEqual((eventPayloads(result.text, "authorities")[0] as { authorities: unknown[] }).authorities, result.done.authorities);
  assert.deepEqual(result.events.slice(-3), ["answer_delta", "authorities", "done"]);
  assert.match(String(result.done.answerText), /\[SO 990\]/);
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

test("cite target: a withheld answer sends every label list empty, each with its count", () => {
  const shown = browserCiteTargetMonitor(MONITOR, false);
  assert.deepEqual(shown.changed, { before: [], after: [], paragraph: null, beforeCount: 3, afterCount: 1 });
  assert.deepEqual(shown.added, []);
  assert.equal(shown.addedCount, 1);
  assert.deepEqual(shown.demoted, []);
  assert.equal(shown.demotedCount, 1);
  assert.deepEqual(shown.mon5, { trimmed_to_conferring: [], late_added_dropped: [] });
  assert.deepEqual(shown.mon5Counts, { trimmed_to_conferring: 2, late_added_dropped: 1 });
  for (const label of ["SO 995B", "SR 990/1", "SO 997B", "SO 998"]) assert.equal(JSON.stringify(shown).includes(label), false, label);
  assert.equal(/[[,]null/.test(JSON.stringify(shown)), false, "no nulled entries");
  assert.equal(shown.coServed, 1, "counts and codes stay");
  assert.deepEqual(shown.flags, { condition_in_unit: 1 });
  assert.equal(MONITOR.added[0], "SO 998", "the server monitor is not changed");
});

test("cite target: a served answer whose paragraph names a unit that was not served sends exactly this monitor", () => {
  const monitor: CiteTargetMonitor = {
    actorPower: 1, acted: 1, servedConferring: 1, withheldNoConferring: 0, notServedBefore: 0,
    demoted: {},
    changed: { before: ["SO 995B", "SO 996"], after: ["SO 995B"], paragraph: "SO 996" },
    coServed: 1, added: [], flags: {}, stop: null,
    mon5: {},
  };
  assert.deepEqual(browserCiteTargetMonitor(monitor, true), {
    actorPower: 1, acted: 1, servedConferring: 1, withheldNoConferring: 0, notServedBefore: 0,
    demoted: {},
    changed: { before: ["SO 995B", null], after: ["SO 995B"], paragraph: null },
    coServed: 1, added: [], flags: {}, stop: null,
    mon5: {},
  });
  assert.equal(monitor.changed?.paragraph, "SO 996", "the server monitor is not changed");
});

test("cite target: a monitor with no withheld or trimmed label is sent unchanged", () => {
  const clean: CiteTargetMonitor = { ...MONITOR, demoted: {}, changed: null, added: [], mon5: {} };
  assert.equal(JSON.stringify(browserCiteTargetMonitor(clean, true)), JSON.stringify(clean));
  const served: CiteTargetMonitor = { ...MONITOR, demoted: {}, mon5: {}, changed: { before: ["SO 995B"], after: ["SO 995B"], paragraph: "SO 995B" } };
  assert.equal(JSON.stringify(browserCiteTargetMonitor(served, true)), JSON.stringify(served));
});

test("withheld done: the authority list is present and empty with its count, and every label list is empty with its count", () => {
  const done = {
    answerText: "", authorities: [{ citationLabel: "SO 990" }], recoveredAuthorities: ["SO 991", "SR 990/2"],
    answerEdits: ["SO 992"], invalidCitations: ["[SO 993]"], recoveryAttempts: [{ slotKey: "x", query: "SO 994" }],
    evidenceGaps: ["SO 995"], abstained: true,
  };
  const shown = withheldDonePayload(done, 1);
  assert.deepEqual(shown.authorities, []);
  assert.equal(shown.withheldAuthorityCount, 1);
  assert.deepEqual([shown.recoveredAuthorities, shown.recoveredAuthorityCount], [[], 2]);
  assert.deepEqual([shown.answerEdits, shown.answerEditCount], [[], 1]);
  assert.deepEqual([shown.invalidCitations, shown.invalidCitationCount], [[], 1]);
  assert.deepEqual([shown.recoveryAttempts, shown.recoveryAttemptCount], [[], 1]);
  assert.deepEqual([shown.evidenceGaps, shown.evidenceGapCount], [[], 1]);
  assert.equal(/SO 99\d|SR 990/.test(JSON.stringify(shown)), false);
  const bare = withheldDonePayload({ answerText: "" }, 0);
  assert.deepEqual([bare.authorities, bare.invalidCitations, bare.invalidCitationCount], [[], [], 0], "absent lists are still sent, empty");
  assert.equal(done.recoveredAuthorities.length, 2, "the server payload is not changed");
});

test("withheld trace: office rejection labels are empty with their count; dossier outcome codes stay", () => {
  const trace = { officeRejections: ["SO 990", "SO 991"], adjudication: { nominationCount: 2, dossierOutcomes: ["admitted:verified_source_witness", "rejected:other_reason"] } };
  const shown = withheldTrace(trace);
  assert.deepEqual([shown.officeRejections, shown.officeRejectionCount], [[], 2]);
  assert.deepEqual(shown.adjudication, trace.adjudication, "process codes only, unchanged");
  assert.equal(trace.officeRejections.length, 2, "the server trace is not changed");
});
