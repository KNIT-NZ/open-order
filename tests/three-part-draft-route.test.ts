// Route coverage for a synthetic three-part draft. No provider, database or network call is made.
import assert from "node:assert/strict";
import test from "node:test";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { extractPart3Answer, hasThreePartHeading, isThreePartDraft, stripPartScratchpad } from "../lib/p807cq/q04-prompt";
import { QUOTE, askRoute, assertWithheldPayload, authority, type AskResult } from "./answer-route-harness";

const PART3_SENTENCE = `${QUOTE} [SO 1]`;
const CONDITION_LINE = "CONDITION 1: a violet lantern vote on the motion | matching sources: [SO 1]";
const PLACEMENT_LINE = "PLACEMENT question_conditions: a violet lantern vote | source_conditions: the Speaker decides [SO 1]";
const QUESTION_ACT_LINE = "QUESTION-ACT ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING debate";
const SCOPE_LINE = "SCOPE Speaker ruling 4/8: source ACTOR the Speaker | ACTION order | OBJECT a seat | PROCEEDING debate || different act | condition the ruling attaches: none";
const SWEEP_LINE = "SWEEP SO 1: LIMBS \"none\" | BEARING 1=whole applies because the sitting may be suspended | ACTS 1 same act";

const SCRATCHPAD_TOKENS = [
  "violet lantern",
  "CONDITION 1:",
  "PLACEMENT question_conditions:",
  "QUESTION-ACT",
  "SCOPE Speaker ruling",
  "SWEEP SO 1:",
  "Part 1, CONDITIONS",
  "Part 2, PLACEMENT",
  "Part 3, ANSWER",
];

function threePart(part3: string): string {
  return [
    "Part 1, CONDITIONS.",
    CONDITION_LINE,
    "",
    "Part 2, PLACEMENT.",
    PLACEMENT_LINE,
    QUESTION_ACT_LINE,
    SCOPE_LINE,
    SWEEP_LINE,
    "",
    "Part 3, ANSWER.",
    part3,
    "",
    "Settlement: supported",
  ].join("\n");
}

function assertNoScratchpad(text: string, where: string): void {
  for (const token of SCRATCHPAD_TOKENS) {
    assert.equal(text.includes(token), false, `${where} includes scratchpad text`);
  }
}

type ValidatorPass = { answer: string | null; claims: string[] };

async function askDraft(draft: string): Promise<{ result: AskResult; passes: ValidatorPass[]; recovered: boolean; recoveryPrompts: string[] }> {
  const pack = [authority("SO 1", "s1")];
  const passes: ValidatorPass[] = [];
  const recoveryPrompts: string[] = [];
  let recovered = false;
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    };
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      return ok({
        selected: [{
          citationLabel: pack[0].citationLabel,
          role: "governing",
          exactQuote: QUOTE,
          actorMatches: true,
          settingMatches: true,
          actionMatches: true,
          stageMatches: true,
          rationale: "governs the sitting",
        }],
        remainingUncertainties: [],
        explanation: "quoted",
      });
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      return ok({
        intent: "admissibility",
        preferredCorpus: null,
        searchQueries: ["suspension of the sitting"],
        salientTerms: ["suspension"],
        notes: "synthetic",
        situation: {
          kind: "procedure",
          actor: "member",
          setting: "Chamber",
          action: "suspend the sitting",
          affectedPerson: "",
          proceduralMoment: "debate",
          decisionQuestion: "May the House suspend the sitting?",
          materialFacts: [],
          verb: "suspend",
          object: "sitting",
        },
      });
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) {
      assert.equal(request.task, "answer.repair");
      recovered = true;
      recoveryPrompts.push(request.prompt);
      return ok({ bottomLine: `${QUOTE} [${pack[0].citationLabel}]` });
    }
    if (request.systemInstruction.includes("strict evidence-entailment validator")) {
      const answer = request.prompt.match(/Full drafted answer for responsiveness review:\n([\s\S]*?)\n\nClaims to validate:/);
      passes.push({
        answer: answer ? answer[1] : null,
        claims: [...request.prompt.matchAll(/^Claim: (.+)$/gm)].map((match) => match[1]),
      });
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return draft;
  };
  const result = await askRoute({
    draft,
    question: "May the House suspend the sitting?",
    providers: { generateJson, streamText },
  });
  return { result, passes, recovered, recoveryPrompts };
}

test("a three-part draft without a Bottom line heading recovers from Part 3", async () => {
  const draft = threePart(PART3_SENTENCE);
  assert.equal(isThreePartDraft(draft), true);
  assert.equal(extractPart3Answer(draft)?.includes(PART3_SENTENCE), true);
  assert.equal(stripPartScratchpad(extractPart3Answer(draft) ?? "").includes("violet lantern"), false);

  const { result, passes, recovered } = await askDraft(draft);
  assert.equal(recovered, true);
  assert.match(String(result.done.claimValidationNote), /bottom_line_recovery=/);
  assert.ok(passes.length >= 1);
  const first = passes[0];
  assert.equal(first.answer?.includes(PART3_SENTENCE), true);
  assert.equal(first.answer?.includes("Bottom line:"), false);
  assert.equal(first.claims.some((claim) => claim.includes(PART3_SENTENCE)), true);
  for (const pass of passes) {
    assertNoScratchpad(pass.answer ?? "", "claim check answer");
    for (const claim of pass.claims) assertNoScratchpad(claim, "claim");
  }
  const served = String(result.done.answerText);
  assert.equal(result.done.answerState === "not_answered", false);
  assert.match(served, /Bottom line:/);
  assert.match(served, /The House may suspend the sitting when the Speaker so decides/);
  assertNoScratchpad(served, "served answer");
  assertNoScratchpad(String(result.serverAnswerText), "server answer");
  assertNoScratchpad(result.text, "event stream");
});

test("a three-part draft that already has a Bottom line heading keeps Part 3", async () => {
  const part3 = ["Bottom line:", PART3_SENTENCE, "", "What this means:", PART3_SENTENCE].join("\n");
  const { result, passes, recovered } = await askDraft(threePart(part3));
  assert.equal(recovered, false);
  assert.equal(String(result.done.claimValidationNote ?? "").includes("bottom_line_recovery="), false);
  assert.ok(passes.length >= 1);
  assert.equal(passes[0].answer?.includes("Bottom line:"), true);
  assert.equal(passes[0].claims.some((claim) => claim.includes(PART3_SENTENCE)), true);
  for (const pass of passes) {
    assertNoScratchpad(pass.answer ?? "", "claim check answer");
    for (const claim of pass.claims) assertNoScratchpad(claim, "claim");
  }
  const served = String(result.done.answerText);
  assert.equal(result.done.answerState === "not_answered", false);
  assert.match(served, /Bottom line:/);
  assert.match(served, /The House may suspend the sitting when the Speaker so decides/);
  assertNoScratchpad(served, "served answer");
  assertNoScratchpad(String(result.serverAnswerText), "server answer");
  assertNoScratchpad(result.text, "event stream");
});

test("bottom-line recovery is prompted with the Part 3 body and no Part 1 or Part 2 lines", async () => {
  const { recoveryPrompts } = await askDraft(threePart(PART3_SENTENCE));
  assert.equal(recoveryPrompts.length, 1);
  const prompt = recoveryPrompts[0] ?? "";
  assert.equal(prompt.includes(PART3_SENTENCE), true);
  for (const token of ["CONDITION", "SCOPE", "SWEEP", "Part 1,", "Part 2,"]) {
    assert.equal(prompt.includes(token), false, token);
  }
});

test("a draft with only a Part 2 heading is emptied and withheld", async () => {
  const draft = [
    "Part 2, PLACEMENT.",
    PLACEMENT_LINE,
    "the quill continues without a prefix.",
    QUESTION_ACT_LINE,
    SWEEP_LINE,
  ].join("\n");
  assert.equal(hasThreePartHeading(draft), true);
  assert.equal(isThreePartDraft(draft), false);
  assert.equal(extractPart3Answer(draft), null);
  const { result, passes, recovered } = await askDraft(draft);
  assert.equal(recovered, false);
  assert.equal(passes.length, 0);
  assert.equal(result.done.fallbackCode, "empty_draft");
  assertWithheldPayload(result, [FALLBACK_NOTICE]);
  assertNoScratchpad(String(result.done.answerText), "browser answer");
  assertNoScratchpad(String(result.serverAnswerText), "server answer");
  assertNoScratchpad(result.text, "event stream");
  assert.equal(String(result.serverAnswerText).includes("quill continues"), false);
});

test("Part 3 before Part 1 or Part 2 keeps only Part 3 body lines", () => {
  const draft = [
    "Part 3, ANSWER.",
    PART3_SENTENCE,
    "The Speaker returns the member to the debate.",
    "",
    "Part 1, CONDITIONS.",
    CONDITION_LINE,
    "the indigo bell continues without a label.",
    "",
    "Part 2, PLACEMENT.",
    PLACEMENT_LINE,
    "a quill continuation without a prefix.",
    "",
    "Part 3, ANSWER.",
    "A later part three sentence remains. [SO 1]",
  ].join("\n");
  const extracted = stripPartScratchpad(extractPart3Answer(draft) ?? "");
  assert.match(extracted, /The Speaker returns the member to the debate\./);
  assert.match(extracted, /A later part three sentence remains\. \[SO 1\]/);
  assert.equal(extracted.includes(PART3_SENTENCE), true);
  assert.equal(extracted.includes("Part 3, ANSWER"), false);
  assert.equal(extracted.includes("Part 1,"), false);
  assert.equal(extracted.includes("Part 2,"), false);
  assert.equal(extracted.includes("indigo bell"), false);
  assert.equal(extracted.includes("quill continuation"), false);
  assert.equal(extracted.includes("CONDITION"), false);
  assert.equal(extracted.includes("SCOPE"), false);
  assert.equal(extracted.includes("SWEEP"), false);
  assert.equal(stripPartScratchpad("Part 3, ANSWER.\nThe sentence stays. [SO 1]").includes("Part 3, ANSWER"), false);
  assert.equal(stripPartScratchpad("Part 3, ANSWER.\nThe sentence stays. [SO 1]").includes("The sentence stays. [SO 1]"), true);
});

test("prose, numbered lists, and quoted headings are not part headings", () => {
  const samples = [
    "Part 3 of the Standing Orders explains the sitting. [SO 1]",
    "1. Part 2, PLACEMENT is only a list label.",
    "2. Part 1, CONDITIONS appears inside a numbered item.",
    'The note quotes "Part 1, CONDITIONS." and "Part 3, ANSWER." inside the sentence.',
    "Bottom line:\nThe House may suspend the sitting when the Speaker so decides. [SO 1]",
  ];
  for (const sample of samples) {
    assert.equal(hasThreePartHeading(sample), false, sample);
    assert.equal(isThreePartDraft(sample), false, sample);
    assert.equal(extractPart3Answer(sample), null, sample);
  }
});

test("a malformed or partial three-part draft withholds and does not serve Part 1 or Part 2", async () => {
  const malformed = [
    "Part 1, CONDITIONS.",
    CONDITION_LINE,
    "",
    "Part 2, PLACEMENT.",
    PLACEMENT_LINE,
    SWEEP_LINE,
    SCOPE_LINE,
    "",
    "Part 3, ANSWER.",
    SWEEP_LINE,
    SCOPE_LINE,
  ].join("\n");
  const partial = [
    "Part 1, CONDITIONS.",
    CONDITION_LINE,
    "",
    "Part 2, PLACEMENT.",
    SWEEP_LINE,
    "",
    "Bottom line:",
    PART3_SENTENCE,
  ].join("\n");
  assert.equal(isThreePartDraft(malformed), true);
  assert.equal(stripPartScratchpad(extractPart3Answer(malformed) ?? ""), "");
  assert.equal(isThreePartDraft(partial), false);

  for (const draft of [malformed, partial]) {
    const { result, passes, recovered } = await askDraft(draft);
    assert.equal(recovered, false, "recovery does not run on a scratchpad with no Part 3 body");
    assert.equal(passes.length, 0, "no claims are extracted from Part 1 or Part 2");
    assert.equal(result.done.fallbackCode, "empty_draft");
    assertWithheldPayload(result, [FALLBACK_NOTICE]);
    assertNoScratchpad(String(result.done.answerText), "browser answer");
    assertNoScratchpad(String(result.serverAnswerText), "server answer");
    assertNoScratchpad(result.text, "event stream");
  }
});

test("a scratchpad line that begins with Scope is stripped and a mid-sentence SCOPE is kept", () => {
  const scopeLine = "Scope note for the draft.";
  const indentedScopeLine = "   Scope note for the draft.";
  const embeddedScope = "This falls within the SCOPE of the rule.";

  assert.equal(stripPartScratchpad(scopeLine), "");
  assert.equal(stripPartScratchpad(indentedScopeLine), "");
  assert.equal(stripPartScratchpad(` ${scopeLine}`), "");
  assert.equal(stripPartScratchpad(embeddedScope), embeddedScope);

  const combined = [indentedScopeLine, scopeLine, embeddedScope].join("\n");
  const stripped = stripPartScratchpad(combined);
  assert.equal(stripped, embeddedScope);
  assert.equal(stripped.includes(scopeLine), false);
  assert.equal(stripped.includes("SCOPE"), true);
});
