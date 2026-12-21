// Claim-support check in the answer route: dormant by default, withhold-only when a caller injects it.
// Mocked providers only; no database, network or model call.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { verifyClaimSupport } from "../lib/ai/claim-support-verifier";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { answerDraft, askRoute, assertWithheldPayload, authority, eventPayloads, QUOTE, type AskInput } from "./answer-route-harness";

type Deps = NonNullable<Parameters<typeof runAnswerRoute>[1]>;
const verifying: AskInput["route"] = (request, deps?: Deps) => runAnswerRoute(request, { ...deps, claimSupportVerifier: verifyClaimSupport });
const on = (input: AskInput) => askRoute({ ...input, route: verifying });
const draft = (bottomLine: string[], body: string[] = []) =>
  answerDraft(body.length > 0 ? [["Bottom line:", bottomLine], ["What this means:", body]] : [["Bottom line:", bottomLine]]);
const RICH = { ...authority("SO 7", "s7"), sectionContent: "(1) The Speaker may suspend the sitting if grave disorder arises in the House.\n(2) No member may interrupt the Speaker while the Speaker is on their feet.\n(3) A member need not rise when a division is called." };
const trace = (done: Record<string, unknown>) => (done.trace as { claimRemovalCounts?: Record<string, number> }).claimRemovalCounts ?? {};
const stable = (text: string) => text
  .replace(/"(budgetDeadlineAt|elapsedMs|latencyMs|startedAt|durationMs|at|ms)":\s*-?\d+(\.\d+)?/g, "\"$1\":0")
  .replace(/"requestId":"[^"]*"/g, "\"requestId\":\"x\"")
  .replace(/"atMs":\d+/g, "\"atMs\":0")
  .replace(/"buildCommit":(?:null|"[^"]*")/g, "\"buildCommit\":null");
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

test("the app entry builds the route with default dependencies, which never turn the check on", () => {
  const entry = readFileSync(new URL("../app/api/ai/answer/route.ts", import.meta.url), "utf8");
  assert.match(entry, /return runAnswerRoute\(request\);/);
  assert.equal(/runAnswerRoute\(request,/.test(entry), false);
  const route = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  assert.deepEqual([...route.matchAll(/deps\.claimSupportVerifier[^;\n]*/g)].map((match) => match[0]), ["deps.claimSupportVerifier"]);
  assert.equal(/claimSupportVerifier\s*(?:\?\?|\|\|)/.test(route), false, "no fallback value");
  assert.equal(/\bverifyClaimSupport\b/.test(route), false, "the route never imports the verifier itself");
  assert.equal(/process\.env\.[A-Z_]*(?:VERIF|CLAIM_SUPPORT)/.test(route), false, "no environment switch");
  for (const path of ["../lib/open-order/claim-support-input.ts", "../lib/ai/claim-support-verifier.ts"]) {
    assert.equal(/process\.env/.test(readFileSync(new URL(path, import.meta.url), "utf8")), false, path);
  }
});

test("with default dependencies a draft the check would withhold is served unchanged", async () => {
  const paraphrase = draft(["The House can pause the sitting whenever it likes [SO 1]."]);
  const off = await askRoute({ draft: paraphrase });
  assert.equal(off.done.abstained, false);
  assert.equal(off.done.answerText, "Bottom line:\nThe House can pause the sitting whenever it likes [SO 1].");
  const withheld = await on({ draft: paraphrase });
  assert.equal(withheld.done.abstained, true);
});

test("with the check off the route output is byte-identical to the output before the check existed", async () => {
  // Captured from the route before the check was added, with the same mocks and the same field normalisation.
  const cells: Array<[string, AskInput, string]> = [
    ["verbatim", { draft: draft([`${QUOTE} [SO 1]`]) }, "432fe6b4ad0426b736703f50e58946d11b5be3089c8ccf229a023d06cc0d64cf"],
    ["paraphrase", { draft: draft(["The House can pause the sitting whenever it likes [SO 1]."]) }, "f8b3a0be30a129e4a5dd0b4f91ada0ba8a596bcb65f32c73cd5ff5e64cad4a36"],
    ["unbound quote", { draft: draft([`The rule says "the House may adjourn at any time" [SO 1].`]) }, "3af9dd217ba414f4c96331b0fac8e6445cc1bc6a38968a658f8b8e793eb99dfa"],
    ["may to must", { draft: draft(["The House must suspend the sitting when the Speaker so decides [SO 1]."]) }, "0de9641a25bddba23f60353f74879c8c24f4fa5bd75e6bcdea4c445666870dac"],
    ["validator outage", { draft: draft([`${QUOTE} [SO 1]`]), validator: "throw" }, "a65b6ead63b84b89f9dc33570798dbf96dc33232cfef9fe533e85d302b0e98d3"],
    ["edition query failed", { draft: draft([`${QUOTE} [SO 1]`]), facts: { ok: false, reason: "query_failed" } }, "fcb57054df5c9324e77d4a11eb50fc90ee3d0fec0dcd4261c43e137ee3497916"],
    ["absence claim", { draft: draft([`${QUOTE} [SO 1]`], ["The Standing Orders do not provide any other way to suspend the sitting [SO 1]."]) }, "e5cea0c39569a1f8dce0b67d8c5116901b6f1094541c15f0beb8758dd3c8c45d"],
  ];
  for (const [name, input, expected] of cells) {
    const result = await askRoute(input);
    assert.equal(sha(stable(result.text)), expected, name);
  }
});

test("with the check on, a verbatim-supported answer is served byte-identical to the check-off output", async () => {
  for (const input of [{ draft: draft([`${QUOTE} [SO 1]`]) }, { draft: draft([`${QUOTE} [SO 1]`], [`${QUOTE} [SO 1]`]) }]) {
    const off = await askRoute(input);
    const checked = await on(input);
    assert.equal(checked.done.abstained, false);
    assert.equal(stable(checked.text), stable(off.text));
  }
});

test("with the check on, the deterministic cases the existing checks miss are withheld through the existing render", async () => {
  const cases: Array<[AskInput, string]> = [
    [{ draft: draft([`The rule reads "the house may suspend the sitting when the speaker so decides" [SO 1].`]) }, "verify_quote_not_verbatim"],
    [{ draft: draft(["The House can pause the sitting whenever it likes [SO 1]."]) }, "verify_no_witness"],
    [{ draft: draft(["The House must suspend the sitting when the Speaker so decides [SO 1]."]) }, "verify_modality"],
    [{ question: "May the Speaker suspend the sitting?", authorities: [RICH], draft: draft(["Yes. The Speaker may suspend the sitting [SO 7(1)]."]) }, "verify_qual_dropped"],
    [{ question: "May the Speaker suspend the sitting?", authorities: [RICH], draft: draft([`The text says "if grave disorder arises in the House. (2) No member may interrupt" [SO 7].`]) }, "verify_quote_span"],
    [{ draft: draft([`${QUOTE} [SO 1] This is common practice.`]) }, "verify_uncited_sentence"],
  ];
  for (const [input, code] of cases) {
    const result = await on(input);
    assertWithheldPayload(result, [FALLBACK_NOTICE]);
    assert.equal(result.done.fallbackCode, "validation_rejected", code);
    assert.equal(trace(result.done)[code], 1, code);
    const drafted = input.draft.split("\n").filter((line) => line.includes("["));
    for (const line of drafted) assert.equal(result.text.includes(line.replace(/\s*\[[^\]]*\]\.?$/, "")), false, `no draft text in the stream: ${line}`);
  }
  // "must not rise" is not the prohibition in "need not rise", so the attribution check
  // removes that sentence before the optional verifier runs. Nothing grounded remains.
  const negation = await on({
    question: "Must a member rise when a division is called?",
    authorities: [RICH],
    draft: draft(["No. A member must not rise when a division is called [SO 7(3)]."]),
  });
  assertWithheldPayload(negation, [FALLBACK_NOTICE]);
  assert.equal(negation.done.fallbackCode, "prune_emptied_draft");
  assert.equal(trace(negation.done).unattributed_prohibition, 1);
});

test("with the check on: edition query failure, absence claims, open conditions and a lost Bottom line withhold", async () => {
  const edition = await on({ draft: draft([`${QUOTE} [SO 1]`]), facts: { ok: false, reason: "query_failed" } });
  assertWithheldPayload(edition, [FALLBACK_NOTICE]);
  assert.equal(trace(edition.done).verify_corpus_version, 1);
  const absence = await on({ draft: draft([`${QUOTE} [SO 1]`], ["The Standing Orders do not provide any other way to suspend the sitting [SO 1]."]) });
  assertWithheldPayload(absence, [FALLBACK_NOTICE]);
  assert.equal(trace(absence.done).verify_cite_unresolved, 1);
  const open = await on({ question: "May the Speaker suspend the sitting?", authorities: [RICH], draft: draft(["Yes. The Speaker may suspend the sitting if grave disorder arises in the House [SO 7(1)]."]) });
  assertWithheldPayload(open, [FALLBACK_NOTICE]);
  assert.equal(trace(open.done).verify_bottom_line_open_condition, 1);
  // The checked-lines path: the Bottom line claim is rejected and its rebuild fails, so only body lines remain.
  const checkedLines: AskInput = { draft: draft([`${QUOTE} [SO 1]`], [`${QUOTE} [SO 1]`]), reject: ["claim-1"], recoveryThrow: true };
  const offLines = await askRoute(checkedLines);
  const onLines = await on(checkedLines);
  assert.equal(offLines.done.abstained, false, "with the check off the checked lines are served");
  assert.equal(String(offLines.done.answerText).includes("Bottom line:"), false, "the checked-lines path serves no Bottom line");
  assertWithheldPayload(onLines, [FALLBACK_NOTICE]);
  assert.equal(trace(onLines.done).verify_bottom_line_missing, 1);
});

test("with the check on, an accepted repair is checked after the repair", async () => {
  const before = answerDraft([["What this means:", [`${QUOTE} [SO 1]`]]]);
  const supported = await on({ draft: before, incident: true, repair: draft([`${QUOTE} [SO 1]`], [`${QUOTE} [SO 1]`]) });
  assert.equal(supported.done.abstained, false);
  const paraphrased = await on({ draft: before, incident: true, repair: draft(["The House can pause the sitting whenever it likes [SO 1]."]) });
  assertWithheldPayload(paraphrased, [FALLBACK_NOTICE]);
  assert.equal(trace(paraphrased.done).verify_no_witness, 1);
});

test("with the check on, a demoted outage draft is checked like any other text", async () => {
  const input: AskInput = { draft: draft([`${QUOTE} [SO 1]`], [`${QUOTE} [SO 1]`]), incident: true, adjudicator: "throw" };
  const off = await askRoute(input);
  const checked = await on(input);
  assert.equal(off.done.abstained, false, "with the check off the demoted draft is served");
  assert.equal(String(off.done.answerText).includes("Unchecked draft"), true);
  // Demotion removes the Bottom line heading, so the check withholds.
  assert.equal(checked.done.abstained, true);
  assert.equal(trace(checked.done).verify_bottom_line_missing, 1);
  assert.equal(checked.events.includes("answer_delta"), false);
});

test("the drafter and repair calls never stream, and nothing is printed during a run", async () => {
  const seen: Array<{ task: string; onChunk: boolean }> = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const original = methods.map((name) => console[name]);
  const printed: string[] = [];
  methods.forEach((name) => { console[name] = (...args: unknown[]) => { printed.push(args.map(String).join(" ")); }; });
  try {
    const route: AskInput["route"] = (request, deps?: Deps) => runAnswerRoute(request, {
      ...deps,
      claimSupportVerifier: verifyClaimSupport,
      streamText: async (request) => {
        seen.push({ task: String((request as { task?: string }).task ?? request.systemInstruction.slice(0, 20)), onChunk: typeof request.onChunk === "function" });
        return deps!.streamText!(request);
      },
    });
    const before = answerDraft([["What this means:", [`${QUOTE} [SO 1]`]]]);
    await askRoute({ draft: before, incident: true, repair: draft(["The House can pause the sitting whenever it likes [SO 1]."]), route });
    await askRoute({ draft: draft(["The House can pause the sitting whenever it likes [SO 1]."]), route });
  } finally {
    methods.forEach((name, index) => { console[name] = original[index]; });
  }
  assert.ok(seen.length >= 3);
  assert.equal(seen.every((call) => call.onChunk === false), true);
  assert.deepEqual(printed, []);
});

test("a withheld answer carries no first-draft record and no raw provider message", async () => {
  const result = await on({ draft: draft(["The House can pause the sitting whenever it likes [SO 1]."]) });
  assert.equal("firstDraft" in result.done, false);
  assert.equal(result.text.includes("rawMessage"), false);
  for (const payload of eventPayloads(result.text, "done") as Array<Record<string, unknown>>) assert.equal("firstDraft" in payload, false);
});
