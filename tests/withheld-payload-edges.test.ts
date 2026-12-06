// Edge cases of the browser payload for withheld and served answers: several lead notices, a paragraph
// label of a unit that was not served, and free text in a field that carries a closed code. Synthetic
// labels only; no route call.
import assert from "node:assert/strict";
import test from "node:test";
import type { CiteTargetMonitor } from "../lib/ai/cite-target";
import { AI_UNAVAILABLE_NOTICE, FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { browserCiteTargetMonitor, withheldAnswerText, withheldDiagnostics, withheldDonePayload } from "../lib/open-order/withheld-payload";
import { QUOTE } from "./answer-route-harness";

test("withheld text: every lead notice is kept, in order and joined as sent", () => {
  const lead = [AI_UNAVAILABLE_NOTICE, FALLBACK_NOTICE];
  const text = [...lead, "Bottom line:\n" + QUOTE + " [SO 990]"].join("\n\n");
  const shown = withheldAnswerText(text);
  assert.equal(shown, lead.join("\n\n"));
  assert.equal(text.startsWith(shown + "\n\n"), true, "the notices are sent exactly as they led the answer");
  assert.equal(shown.includes("SO 990"), false);
});

const MONITOR: CiteTargetMonitor = {
  actorPower: 1, acted: 1, servedConferring: 1, withheldNoConferring: 0, notServedBefore: 0,
  demoted: {},
  changed: { before: ["SO 990", "SO 991"], after: ["SO 990"], paragraph: "SO 991" },
  coServed: 1, added: [], flags: {}, stop: null,
  mon5: {},
};

test("cite target: on a served answer, the paragraph label of a unit that was not served is null", () => {
  const shown = browserCiteTargetMonitor(MONITOR, true);
  assert.deepEqual(shown.changed, { before: ["SO 990", null], after: ["SO 990"], paragraph: null });
  const served = browserCiteTargetMonitor({ ...MONITOR, changed: { ...MONITOR.changed!, paragraph: "SO 990" } }, true);
  assert.equal(served.changed?.paragraph, "SO 990", "the paragraph label of a served unit stays");
  assert.equal(MONITOR.changed?.paragraph, "SO 991", "the server monitor is not changed");
});

test("withheld diagnostics: free text in a code field is sent as other", () => {
  const shown = withheldDiagnostics({
    effectiveCorpus: "Suspension of SO 990",
    retrievals: [{ query: "suspend SO 990", corpus: "SO 990 text", provenance: "Suspension heading", resultCount: 1, topResults: [] }],
  });
  assert.equal(shown.effectiveCorpus, "other");
  const retrieval = (shown.retrievals as Array<Record<string, unknown>>)[0];
  assert.equal(retrieval.corpus, "other");
  assert.equal(retrieval.provenance, "other");
  assert.equal(JSON.stringify(shown).includes("SO 990"), false);
  assert.equal(JSON.stringify(shown).includes("Suspension"), false);
  const closed = withheldDiagnostics({ effectiveCorpus: "standing_orders", retrievals: [{ corpus: "speakers_rulings", provenance: "user_term" }] });
  assert.equal(closed.effectiveCorpus, "standing_orders", "a closed code stays");
  assert.deepEqual(
    [(closed.retrievals as Array<Record<string, unknown>>)[0].corpus, (closed.retrievals as Array<Record<string, unknown>>)[0].provenance],
    ["speakers_rulings", "user_term"],
  );
});

test("withheld done: the first-draft debug record is never sent", () => {
  const firstDraft = { answerText: "Bottom line:\n" + QUOTE + " [SO 990]", claimVerdicts: [], citations: ["SO 990"] };
  const done = { answerText: FALLBACK_NOTICE, authorities: [], abstained: true, answerState: "not_answered", firstDraft };
  const shown = withheldDonePayload(done, 1);
  assert.equal("firstDraft" in shown, false);
  assert.equal(JSON.stringify(shown).includes("SO 990"), false);
  assert.equal(JSON.stringify(shown).includes(QUOTE), false);
  assert.equal(done.firstDraft, firstDraft, "the server payload is not changed");
});
