// The authority-guard outcome is on the debug record (trace) of every row: a served row, a withheld
// row, a row on each serve path, a question that is not about a power, and a row whose draft failed.
// The record holds codes only: no question, answer or source text and no unit label.
// Synthetic labels only (SO 990, SR 990/1). Mocked providers; no database or network call.
import test from "node:test";
import assert from "node:assert/strict";
import { askRoute } from "./answer-route-harness";
import { draftCiting, providers, unit } from "./ruling-guard-harness";
import { AUTHORITY_GUARD_NOT_REACHED, authorityGuardRecord } from "../lib/ai/ruling-guard";
import { maskStream } from "./headD/identity-capture";

const SO990 = unit("SO 990", "Pause motion",
  "(1) A member may move that the review panel pause its review. On the motion being agreed to, the review resumes at the next meeting.\n\n"
  + "(2) The sponsor of a measure may move that the review panel pause its review and resume later at the same meeting.");
const SR990_1 = unit("SR 990/1", "Pause motion",
  "A member may move that the review panel pause its review only once on each clause, and the chair may decline a repeated motion to pause as an abuse of the rules.",
  "speakers_rulings");
const Q = "Can a member move that the review panel pause its review?";
const LINE = "A member may move that the review panel pause its review";

const OUTCOMES = new Set(["not_reached", "not_actor_power", "not_served", "no_ruling", "ruling_with_conferring", "withheld_ruling_without_conferring"]);
const PATHS = new Set(["cite_target", "recovery", "qualification_only", "none"]);
const STOP_CODE = /^[a-z0-9_]{1,40}$/;

type Guard = { outcome: string; path: string; stop: string | null };
function guardOf(done: Record<string, unknown>, question: string): Guard {
  const trace = done.trace as { authorityGuard?: Guard };
  const guard = trace.authorityGuard;
  assert.ok(guard, "every row carries the authority-guard outcome");
  assert.deepEqual(Object.keys(guard).sort(), ["outcome", "path", "stop"]);
  assert.ok(OUTCOMES.has(guard.outcome), guard.outcome);
  assert.ok(PATHS.has(guard.path), guard.path);
  assert.ok(guard.stop === null || STOP_CODE.test(guard.stop));
  // Value-free: no question words, no source words and no unit label.
  const text = JSON.stringify(guard);
  for (const word of [question, "review panel", "SO 990", "SR 990", "abuse", "member"]) assert.equal(text.includes(word), false, word);
  return guard;
}

test("record: a withhold by the rule is named as a withhold, not as an empty serve", () => {
  assert.deepEqual(authorityGuardRecord({ outcome: "not_served", path: "cite_target", stop: "stop8_ruling_without_conferring" }),
    { outcome: "withheld_ruling_without_conferring", path: "cite_target", stop: "stop8_ruling_without_conferring" });
  assert.deepEqual(authorityGuardRecord({ outcome: "not_served", path: "cite_target", stop: "stop1_different_aspect" }),
    { outcome: "not_served", path: "cite_target", stop: "stop1_different_aspect" });
  assert.deepEqual(authorityGuardRecord({ outcome: "no_ruling", path: "none", stop: undefined }), { outcome: "no_ruling", path: "none", stop: null });
  assert.deepEqual(AUTHORITY_GUARD_NOT_REACHED, { outcome: "not_reached", path: "none", stop: null });
});

test("row: served with the conferring unit beside the ruling", async () => {
  const draft = draftCiting(LINE, "SO 990", "SR 990/1");
  const { done } = await askRoute({
    question: Q, draft, authorities: [SO990, SR990_1], selected: [SO990, SR990_1],
    providers: providers({ question: Q, adjudicate: [{ label: "SR 990/1", quote: SR990_1.sectionContent }], draft }),
  });
  assert.deepEqual(guardOf(done, Q), { outcome: "ruling_with_conferring", path: "cite_target", stop: null });
});

test("row: withheld by the rule when the conferring unit is not in the admitted set", async () => {
  const draft = draftCiting(LINE, "SR 990/1");
  const { done } = await askRoute({
    question: Q, draft, authorities: [SO990, SR990_1], selected: [SR990_1],
    providers: providers({ question: Q, adjudicate: [{ label: "SR 990/1", quote: SR990_1.sectionContent }], draft }),
  });
  assert.deepEqual(guardOf(done, Q), { outcome: "withheld_ruling_without_conferring", path: "cite_target", stop: "stop8_ruling_without_conferring" });
});

test("row: withheld by the guard on a qualification-only pack", async () => {
  const draft = draftCiting(LINE, "SR 990/1");
  const { done } = await askRoute({
    question: Q, draft, authorities: [SR990_1, SO990],
    providers: providers({ question: Q, adjudicate: [{ label: "SR 990/1", quote: SR990_1.sectionContent, role: "qualification" }], recover: [], draft }),
  });
  assert.deepEqual(guardOf(done, Q), { outcome: "withheld_ruling_without_conferring", path: "qualification_only", stop: null });
});

test("row: a recovery serve with the conferring unit", async () => {
  const draft = draftCiting(LINE, "SO 990", "SR 990/1");
  const { done } = await askRoute({
    question: Q, draft, authorities: [SR990_1, SO990],
    providers: providers({
      question: Q, adjudicate: [],
      recover: [{ label: "SO 990", quote: "A member may move that the review panel pause its review." }, { label: "SR 990/1", quote: SR990_1.sectionContent, role: "qualification" }],
      draft,
    }),
  });
  assert.deepEqual(guardOf(done, Q), { outcome: "ruling_with_conferring", path: "recovery", stop: null });
});

test("row: a Standing Order only serve records no ruling", async () => {
  const draft = draftCiting(LINE, "SO 990");
  const { done } = await askRoute({
    question: Q, draft, authorities: [SO990], selected: [SO990],
    providers: providers({ question: Q, adjudicate: [{ label: "SO 990", quote: "A member may move that the review panel pause its review." }], draft }),
  });
  assert.deepEqual(guardOf(done, Q), { outcome: "no_ruling", path: "cite_target", stop: null });
});

test("row: a question that is not about a power records not_actor_power", async () => {
  const question = "What happens after the review panel pauses its review?";
  const draft = draftCiting(LINE, "SR 990/1");
  const { done } = await askRoute({
    question, draft, authorities: [SR990_1], selected: [SR990_1],
    providers: providers({ question, adjudicate: [{ label: "SR 990/1", quote: SR990_1.sectionContent }], draft }),
  });
  assert.equal(guardOf(done, question).outcome, "not_actor_power");
});

test("row: a failed draft still carries the record", async () => {
  const { done } = await askRoute({ question: Q, draft: draftCiting(LINE, "SO 990"), authorities: [SO990], drafter: "throw" });
  guardOf(done, Q);
});

test("identity digest: leaves out only the authority-guard record and keeps every other trace key", () => {
  const line = (trace: Record<string, unknown>) => `data: ${JSON.stringify({ type: "done", trace })}`;
  const withRecord = line({ citeTarget: { stop: null }, authorityGuard: { outcome: "no_ruling", path: "none", stop: null }, ok: 1 });
  const without = line({ citeTarget: { stop: null }, ok: 1 });
  assert.equal(maskStream(withRecord), maskStream(without));
  assert.notEqual(maskStream(line({ citeTarget: { stop: "x" }, ok: 1 })), maskStream(without));
  assert.match(maskStream(line({ requestId: "r", ok: 1 })), /"requestId":"<masked>"/);
});
