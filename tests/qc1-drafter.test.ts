// Spike drafter: plain-language contract, hidden spans, fail-closed parsing, adapter request shape. Fake callers only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normaliseQuoteStrict } from "../lib/ai/claim-support-verifier";
import { buildDrafterPrompt, DONE_KEYS, draftRow, parseDraft, precheckItem, verifyDraft, WITHHELD_TEXT } from "../lib/ai/qc1-drafter";
import { makeGeminiDraftCaller, qc1GeminiRequest, QC1_MAX_OUTPUT_TOKENS, QC1_RESPONSE_SCHEMA, readGeminiResponse, type DraftCaller } from "../lib/ai/qc1-gemini-adapter";
import { loadUnits } from "../lib/ai/qc1-pack";

const ALL = loadUnits(JSON.parse(readFileSync(new URL("../data/sources/standing-orders-2026-old-pack-sections.json", import.meta.url), "utf8")));
const PACK = ALL.filter((unit) => ["so-4", "so-50", "so-214"].includes(unit.sectionId));
const QUESTION = "Who decides when a suspended sitting resumes?";
const S50_2 = "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting should resume";
const S4_3 = "A suspension motion must state the object of or reason for the proposed suspension";
const S214_2 = "Subject to this Standing Order, any member may attend any meeting of a select committee but may participate in the proceedings only by leave of the committee";
type Wire = { k: string; t: string; u: string; l: string; s: string; u2: string; l2: string; s2: string };
const item = (k: string, t: string, u: string, l: string, s: string, extra: Partial<Wire> = {}): Wire => ({ k, t, u, l, s, u2: "", l2: "", s2: "", ...extra });
const GOOD = {
  bl: "Whenever the Speaker suspends a sitting, the Speaker decides when the sitting resumes.",
  items: [
    item("c", "If the Speaker suspends a sitting, the Speaker decides when it resumes.", "so-50", "(2)", S50_2),
    item("q", "A suspension motion must state its object of or reason for the proposed suspension.", "so-4", "(3)", S4_3),
  ],
};
const replyWith = (...bodies: Array<{ text: string; finishReason: string | null }>): DraftCaller & { calls: number } => {
  const fn = Object.assign(async () => { const body = bodies[Math.min(fn.calls, bodies.length - 1)]; fn.calls += 1; return body; }, { calls: 0 });
  return fn;
};
const ok = (value: unknown) => ({ text: JSON.stringify(value), finishReason: "STOP" });
const FAR = () => Date.now() + 600_000;

test("served: plain claims and qualifications render; evidence spans never appear in the answer or the done payload", async () => {
  const caller = replyWith(ok(GOOD));
  const outcome = await draftRow({ question: QUESTION, pack: PACK, caller, budgetDeadlineAt: FAR() });
  assert.equal(outcome.status, "served", JSON.stringify(outcome.trace));
  assert.equal(caller.calls, 1);
  assert.match(outcome.answerText, /^Bottom line:\n/);
  assert.ok(outcome.answerText.includes("If the Speaker suspends a sitting, the Speaker decides when it resumes. [SO 50(2)]"));
  const payload = JSON.stringify(outcome.donePayload);
  assert.ok(outcome.answerText.includes("- A suspension motion must state its object"), "the qualification is served");
  for (const span of [S50_2, S4_3]) {
    assert.ok(!outcome.answerText.includes(span), "span text is not rendered");
    assert.ok(!payload.includes(span), "span text is not in the done payload");
    assert.ok(!payload.includes(normaliseQuoteStrict(span)));
  }
  assert.ok(!outcome.answerText.includes("should resume"), "the span-only words of the claim span are absent");
  assert.ok(!/evidence_span|"s2?"\s*:/.test(payload));
  assert.ok(!JSON.stringify(outcome.trace).includes(S50_2), "the trace carries offsets and sha256 only");
});

test("the done payload key set equals the served done event at 6fc01c68", async () => {
  const route = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  const at = route.indexOf("answerText: finalAnswer,\n              authorities: shownAuthorities,");
  assert.ok(at > 0);
  const open = route.lastIndexOf("send(markOperationalTerminal(\"done\"), {", at);
  const close = route.indexOf("});", at);
  const keys = [...route.slice(open, close).matchAll(/^\s+([A-Za-z]+)(?:[:,])/gm)].map((match) => match[1]);
  assert.deepEqual(keys, [...DONE_KEYS]);
  const served = await draftRow({ question: QUESTION, pack: PACK, caller: replyWith(ok(GOOD)), budgetDeadlineAt: FAR() });
  const withheld = await draftRow({ question: QUESTION, pack: PACK, caller: replyWith({ text: "nope", finishReason: "STOP" }), budgetDeadlineAt: FAR() });
  assert.deepEqual(Object.keys(served.donePayload), [...DONE_KEYS]);
  assert.deepEqual(Object.keys(withheld.donePayload), [...DONE_KEYS]);
  assert.equal(withheld.answerText, WITHHELD_TEXT);
});

test("finishReason other than STOP fails closed with a distinct code before parsing", async () => {
  const outcome = await draftRow({ question: QUESTION, pack: PACK, caller: replyWith({ text: JSON.stringify(GOOD), finishReason: "MAX_TOKENS" }), budgetDeadlineAt: FAR() });
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.trace.draft.code, "draft_finish_max_tokens");
  const missing = await draftRow({ question: QUESTION, pack: PACK, caller: replyWith({ text: JSON.stringify(GOOD), finishReason: null }), budgetDeadlineAt: FAR() });
  assert.equal(missing.trace.draft.code, "draft_finish_missing");
});

test("parse and schema failures fail closed: bad JSON, extra or missing keys, wrong types, model-supplied offsets", () => {
  assert.deepEqual(parseDraft("{"), { ok: false, code: "draft_parse" });
  assert.deepEqual(parseDraft("```json\n{}\n```"), { ok: false, code: "draft_parse" });
  assert.deepEqual(parseDraft(JSON.stringify({ bl: "x" })), { ok: false, code: "draft_schema" });
  assert.deepEqual(parseDraft(JSON.stringify({ ...GOOD, extra: 1 })), { ok: false, code: "draft_schema" });
  assert.deepEqual(parseDraft(JSON.stringify({ bl: "x", items: [{ ...GOOD.items[0], sha: "abc" }] })), { ok: false, code: "draft_schema" });
  assert.deepEqual(parseDraft(JSON.stringify({ bl: "x", items: [{ ...GOOD.items[0], k: "z" }] })), { ok: false, code: "draft_schema" });
  assert.deepEqual(parseDraft(JSON.stringify({ bl: "x", items: [{ ...GOOD.items[0], s: "" }] })), { ok: false, code: "draft_span_missing" });
  assert.deepEqual(parseDraft(JSON.stringify({ bl: "x", items: [GOOD.items[1]] })), { ok: false, code: "draft_no_claims" });
  assert.deepEqual(parseDraft(JSON.stringify({ bl: "x".repeat(601), items: GOOD.items })), { ok: false, code: "draft_field_length" });
  assert.deepEqual(parseDraft(JSON.stringify({ bl: "x", items: [{ ...GOOD.items[0], t: "y".repeat(601) }] })), { ok: false, code: "draft_field_length" });
});

test("claims are capped at 16: a 17th item fails closed", () => {
  const items = Array.from({ length: 17 }, () => GOOD.items[0]);
  assert.deepEqual(parseDraft(JSON.stringify({ bl: GOOD.bl, items })), { ok: false, code: "draft_too_many_claims" });
  assert.equal(parseDraft(JSON.stringify({ bl: GOOD.bl, items: items.slice(0, 16) })).ok, true);
});

test("span checks before VR-1: unit in the pack, 6-60 words, one span plus an invoked second, qualifier truncation", () => {
  const draft = (value: unknown) => { const parsed = parseDraft(JSON.stringify(value)); assert.ok(parsed.ok); return parsed.draft; };
  const notInPack = draft({ bl: GOOD.bl, items: [item("c", "x claim words here", "so-51", "(1)", S50_2)] });
  assert.equal(precheckItem(notInPack.claims[0], PACK), "span_unit_not_in_pack");
  const short = draft({ bl: GOOD.bl, items: [item("c", "x", "so-50", "(2)", "the Speaker decides when")] });
  assert.equal(precheckItem(short.claims[0], PACK), "span_length");
  const long = draft({ bl: GOOD.bl, items: [item("c", "x", "so-50", "(2)", Array.from({ length: 61 }, () => "word").join(" "))] });
  assert.equal(precheckItem(long.claims[0], PACK), "span_length");
  const shortSecond = draft({ bl: GOOD.bl, items: [item("c", "x", "so-214", "(2)", S214_2, { u2: "so-214", l2: "(5)", s2: "may not vote" })] });
  assert.equal(precheckItem(shortSecond.claims[0], PACK), "span_length");
  const uninvoked = draft({ bl: GOOD.bl, items: [item("c", GOOD.items[0].t, "so-50", "(2)", S50_2, { u2: "so-4", l2: "(3)", s2: S4_3 })] });
  assert.equal(verifyDraft(uninvoked, PACK, QUESTION).items[0].code, "verify_xref_uninvoked");
  const truncated = draft({ bl: GOOD.bl, items: [item("c", "The Speaker may suspend a sitting or adjourn the House.", "so-50", "(1)", "The Speaker may suspend a sitting or adjourn the House")] });
  assert.equal(verifyDraft(truncated, PACK, QUESTION).items[0].code, "verify_span_truncated_qualifier");
});

test("offsets and sha256 of each span are computed in code", () => {
  const parsed = parseDraft(JSON.stringify(GOOD));
  assert.ok(parsed.ok);
  const verified = verifyDraft(parsed.draft, PACK, QUESTION);
  const span = verified.items[0].spans[0];
  assert.equal(span.sha256, createHash("sha256").update(S50_2, "utf8").digest("hex"));
  assert.equal(span.start, 0);
  assert.equal(span.end, S50_2.length);
  assert.equal(span.citation, "SO 50(2)");
});

test("an unsupported Bottom line withholds the whole answer", async () => {
  const outcome = await draftRow({ question: QUESTION, pack: PACK, caller: replyWith(ok({ ...GOOD, bl: "The Clerk decides everything." })), budgetDeadlineAt: FAR() });
  assert.equal(outcome.status, "withheld");
  assert.equal(outcome.answerText, WITHHELD_TEXT);
});

test("one draft plus at most one repair", async () => {
  const repaired = replyWith({ text: "not json", finishReason: "STOP" }, ok(GOOD));
  const first = await draftRow({ question: QUESTION, pack: PACK, caller: repaired, budgetDeadlineAt: FAR() });
  assert.equal(first.status, "served");
  assert.equal(first.trace.repair.state, "repaired_ok");
  assert.equal(repaired.calls, 2);
  const broken = replyWith({ text: "not json", finishReason: "STOP" });
  const second = await draftRow({ question: QUESTION, pack: PACK, caller: broken, budgetDeadlineAt: FAR() });
  assert.equal(second.status, "withheld");
  assert.equal(second.trace.repair.state, "repaired_failed");
  assert.equal(broken.calls, 2, "never a third call");
  const clean = replyWith(ok(GOOD));
  await draftRow({ question: QUESTION, pack: PACK, caller: clean, budgetDeadlineAt: FAR() });
  assert.equal(clean.calls, 1, "no repair when the draft verifies");
});

test("compact per-unit header: section_key | citation | heading", () => {
  const prompt = buildDrafterPrompt(QUESTION, PACK.filter((unit) => unit.sectionId === "so-50"));
  const lines = prompt.split("\n");
  assert.ok(lines.includes("so-50 | SO 50 | Speaker may suspend sitting or adjourn the House"));
  const header = lines.find((line) => line.startsWith("so-50 |")) ?? "";
  assert.ok(header.length < 80);
  assert.ok(!/Authority|sourceUrl|https?:/.test(prompt));
});

test("adapter request: maxOutputTokens 8192, thinkingLevel MINIMAL, JSON mime type, flat schema with every field required", async () => {
  const signal = new AbortController().signal;
  const body = qc1GeminiRequest("gemini-3.5-flash-lite", { systemInstruction: "S", prompt: "P", signal }) as { config: Record<string, unknown> };
  assert.equal(body.config.maxOutputTokens, QC1_MAX_OUTPUT_TOKENS);
  assert.equal(QC1_MAX_OUTPUT_TOKENS, 8192);
  assert.deepEqual(body.config.thinkingConfig, { thinkingLevel: "MINIMAL" });
  assert.equal(body.config.responseMimeType, "application/json");
  assert.equal(body.config.responseJsonSchema, QC1_RESPONSE_SCHEMA);
  assert.equal(body.config.abortSignal, signal);
  assert.deepEqual(QC1_RESPONSE_SCHEMA.required, ["bl", "items"]);
  assert.deepEqual(QC1_RESPONSE_SCHEMA.properties.items.items.required, ["k", "t", "u", "l", "s", "u2", "l2", "s2"]);
  for (const value of Object.values(QC1_RESPONSE_SCHEMA.properties.items.items.properties)) assert.equal(value.type, "string", "flat: strings only");
  const seen: Array<Record<string, unknown>> = [];
  const caller = makeGeminiDraftCaller({ model: "gemini-3.5-flash-lite", client: async () => ({ models: { generateContent: async (request) => { seen.push(request); return { text: "{}", candidates: [{ finishReason: "SAFETY" }] }; } } }) });
  assert.deepEqual(await caller({ systemInstruction: "S", prompt: "P", signal, task: "answer.generate" }), { text: "{}", finishReason: "SAFETY", usage: null });
  assert.equal(seen.length, 1);
  assert.deepEqual(readGeminiResponse(null), { text: "", finishReason: null, usage: null });
});

test("the main prompt module is untouched by the spike", () => {
  const source = readFileSync(new URL("../lib/ai/prompts.ts", import.meta.url), "utf8");
  assert.ok(!source.includes("qc1"));
  const gemini = readFileSync(new URL("../lib/ai/gemini.ts", import.meta.url), "utf8");
  assert.ok(!gemini.includes("responseJsonSchema") && !gemini.includes("thinkingLevel"));
});
