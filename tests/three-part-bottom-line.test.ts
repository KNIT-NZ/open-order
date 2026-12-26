// Selector coverage for Bottom line presence on a synthetic three-part draft.
// No provider, database or network call is made. The selector stays off except inside the route cases.
import assert from "node:assert/strict";
import test from "node:test";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import {
  THREE_PART_BOTTOM_LINE_ENV,
  part3BodySatisfiesBottomLine,
  part3BottomLinePresence,
  threePartBottomLineEnabled,
} from "../lib/ai/three-part-bottom-line";
import { FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { QUOTE, askRoute, assertWithheldPayload, authority, type AskResult } from "./answer-route-harness";

const LABEL = "SO 77";
const SENTENCE = `${QUOTE} [${LABEL}]`;
const CONDITION_LINE = "CONDITION 4: an amber spool vote on the motion | matching sources: [SO 77]";
const PLACEMENT_LINE = "PLACEMENT question_conditions: an amber spool vote | source_conditions: the Speaker decides [SO 77]";
const QUESTION_ACT_LINE = "QUESTION-ACT ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING debate";
const SCOPE_LINE = "SCOPE Speaker ruling 4/8: source ACTOR the Speaker | ACTION order | OBJECT a seat | PROCEEDING debate || different act | condition the ruling attaches: none";
const SWEEP_LINE = "SWEEP SO 77: LIMBS \"none\" | BEARING 4=whole applies because the sitting may be suspended | ACTS 4 same act";

const SCRATCHPAD_TOKENS = [
  "amber spool",
  "CONDITION 4:",
  "PLACEMENT question_conditions:",
  "QUESTION-ACT",
  "SCOPE Speaker ruling",
  "SWEEP SO 77:",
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

function envWith(value: string | undefined): NodeJS.ProcessEnv {
  const env = { ...process.env };
  if (value === undefined) delete env[THREE_PART_BOTTOM_LINE_ENV];
  else env[THREE_PART_BOTTOM_LINE_ENV] = value;
  return env;
}

test("the selector is on only when the variable is exactly 1", () => {
  assert.equal(threePartBottomLineEnabled(envWith(undefined)), false);
  for (const value of ["", "0", "true", "yes", "1 ", " 1", "11"]) {
    assert.equal(threePartBottomLineEnabled(envWith(value)), false, value);
  }
  assert.equal(threePartBottomLineEnabled(envWith("1")), true);
});

test("Part 3 body content is presence only for a three-part draft with the selector on", () => {
  const draft = threePart(SENTENCE);
  const on = envWith("1");
  const probes = part3BottomLinePresence(draft, on);
  assert.equal(probes.length > 0, true);
  assert.equal(part3BodySatisfiesBottomLine(SENTENCE, probes), true);
  const inline = "The House may suspend [SO 77] the sitting when the Speaker so decides.";
  const inlineProbes = part3BottomLinePresence(threePart(inline), on);
  assert.equal(inlineProbes.length > 0, true);
  assert.equal(part3BodySatisfiesBottomLine(inline, inlineProbes), true);
  assert.equal(part3BodySatisfiesBottomLine("What this means:\nA different sentence.", probes), false);
  assert.equal(part3BottomLinePresence(draft, envWith(undefined)).length, 0);
  assert.equal(part3BottomLinePresence(draft, envWith("true")).length, 0);
  assert.equal(part3BottomLinePresence(threePart(""), on).length, 0);
  assert.equal(part3BottomLinePresence(threePart("Bottom line:"), on).length, 0);
  assert.equal(part3BottomLinePresence(threePart(`${SWEEP_LINE}\n${SCOPE_LINE}`), on).length, 0);
  const ordinary = `What this means:\n${SENTENCE}`;
  assert.equal(part3BottomLinePresence(ordinary, on).length, 0);
  assert.equal(part3BodySatisfiesBottomLine(SENTENCE, []), false);
});

type RoutePass = { result: AskResult; recovery: number; validator: number };

async function askDraft(draft: string, options?: { reject?: boolean; label?: string }): Promise<RoutePass> {
  const label = options?.label ?? LABEL;
  const pack = [authority(label, "s77")];
  let recovery = 0;
  let validator = 0;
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
      recovery += 1;
      return ok({ bottomLine: `${QUOTE} [${label}]` });
    }
    if (request.systemInstruction.includes("strict evidence-entailment validator")) validator += 1;
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((match) => ({
        id: match[1],
        supported: options?.reject !== true,
        reason: "checked",
      })),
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
    authorities: pack,
    question: "May the House suspend the sitting?",
    providers: { generateJson, streamText },
  });
  return { result, recovery, validator };
}

function assertNoScratchpad(text: string): void {
  for (const token of SCRATCHPAD_TOKENS) {
    assert.equal(text.includes(token), false);
  }
}

async function withSelector(value: string | undefined, run: () => Promise<void>): Promise<void> {
  const previous = process.env[THREE_PART_BOTTOM_LINE_ENV];
  if (value === undefined) delete process.env[THREE_PART_BOTTOM_LINE_ENV];
  else process.env[THREE_PART_BOTTOM_LINE_ENV] = value;
  try {
    await run();
  } finally {
    if (previous === undefined) delete process.env[THREE_PART_BOTTOM_LINE_ENV];
    else process.env[THREE_PART_BOTTOM_LINE_ENV] = previous;
  }
}

test("a citation inside the Part 3 sentence satisfies Bottom line presence", async () => {
  const inline = "The House may suspend [SO 77] the sitting when the Speaker so decides.";
  await withSelector("1", async () => {
    const inlinePass = await askDraft(threePart(inline));
    assert.equal(inlinePass.recovery, 0);
    assert.equal(inlinePass.validator > 0, true);
    assert.equal(String(inlinePass.result.done.claimValidationNote ?? "").includes("bottom_line_recovery="), false);
    assert.equal(inlinePass.result.done.answerState === "not_answered", false);
    const served = String(inlinePass.result.done.answerText);
    assert.equal(served.includes("The House may suspend"), true);
    assert.equal(served.includes("[SO 77]"), true);
    assert.equal(served.includes("the sitting when the Speaker so decides."), true);
    assert.equal(served.includes("Bottom line:"), false);
    assertNoScratchpad(served);
  });
});

test("Bottom line presence follows the selector for a three-part draft and still checks claims", async () => {
  await withSelector(undefined, async () => {
    const off = await askDraft(threePart(SENTENCE));
    assert.equal(off.recovery, 1);
    assert.equal(off.validator > 0, true);
    assert.equal(String(off.result.done.claimValidationNote ?? "").includes("bottom_line_recovery="), true);
    const served = String(off.result.done.answerText);
    assert.equal(served.includes("Bottom line:"), true);
    assert.equal(served.includes(QUOTE), true);
    assertNoScratchpad(served);
  });

  await withSelector("true", async () => {
    const near = await askDraft(threePart(SENTENCE));
    assert.equal(near.recovery, 1);
    assert.equal(String(near.result.done.answerText).includes("Bottom line:"), true);
  });

  await withSelector("1", async () => {
    const on = await askDraft(threePart(SENTENCE));
    assert.equal(on.recovery, 0);
    assert.equal(on.validator > 0, true);
    assert.equal(String(on.result.done.claimValidationNote ?? "").includes("bottom_line_recovery="), false);
    assert.equal(on.result.done.answerState === "not_answered", false);
    const served = String(on.result.done.answerText);
    assert.equal(served.includes(QUOTE), true);
    assert.equal(served.includes("Bottom line:"), false);
    assertNoScratchpad(served);
    assertNoScratchpad(String(on.result.serverAnswerText));
    assertNoScratchpad(on.result.text);

    const headed = ["Bottom line:", SENTENCE, "", "What this means:", SENTENCE].join("\n");
    const kept = await askDraft(threePart(headed));
    assert.equal(kept.recovery, 0);
    assert.equal(kept.validator > 0, true);
    assert.equal(String(kept.result.done.answerText).includes("Bottom line:"), true);
    assert.equal(String(kept.result.done.answerText).includes(QUOTE), true);
    assertNoScratchpad(String(kept.result.done.answerText));

    const ordinary = ["What this means:", SENTENCE].join("\n");
    const stillNeedsHeading = await askDraft(ordinary);
    assert.equal(stillNeedsHeading.recovery, 1);
    assert.equal(String(stillNeedsHeading.result.done.answerText).includes("Bottom line:"), true);

    const bare = await askDraft(SENTENCE);
    assert.equal(bare.recovery, 0);
    assert.equal(bare.validator > 0, true);
    assert.equal(bare.result.done.answerState === "not_answered", false);
    assert.equal(String(bare.result.done.answerText).includes(QUOTE), true);
    assert.equal(String(bare.result.done.answerText).includes("Bottom line:"), false);

    const empty = await askDraft(threePart(`${SWEEP_LINE}\n${SCOPE_LINE}`));
    assert.equal(empty.recovery, 0);
    assert.equal(empty.validator, 0);
    assert.equal(empty.result.done.fallbackCode, "empty_draft");
    assertWithheldPayload(empty.result, [FALLBACK_NOTICE]);
    assertNoScratchpad(String(empty.result.done.answerText));

    const uncited = await askDraft(threePart("The sitting ends at the time the Speaker names."));
    assert.equal(uncited.recovery, 0);
    assert.equal(uncited.validator, 0);
    assert.equal(uncited.result.done.fallbackCode, "prune_emptied_draft");
    assertWithheldPayload(uncited.result, [FALLBACK_NOTICE]);

    const rejected = await askDraft(threePart(SENTENCE), { reject: true });
    assert.equal(rejected.recovery, 0);
    assert.equal(rejected.validator > 0, true);
    assert.equal(rejected.result.done.fallbackCode, "bottom_line_lost");
    assertWithheldPayload(rejected.result, [FALLBACK_NOTICE]);
    assert.equal(String(rejected.result.done.answerText).includes(QUOTE), false);

    const uncitedLabel = await askDraft(threePart(`${QUOTE} [SO 99]`));
    assert.equal(uncitedLabel.recovery, 0);
    assert.equal(uncitedLabel.validator, 0);
    assert.equal(uncitedLabel.result.done.fallbackCode, "prune_emptied_draft");
    assertWithheldPayload(uncitedLabel.result, [FALLBACK_NOTICE]);
    assert.equal(String(uncitedLabel.result.done.answerText).includes(QUOTE), false);
  });
});
