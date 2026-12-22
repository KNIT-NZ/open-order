// Route coverage for the merged withhold guard and the B1 recall selector.
// No provider, database or network call is made. B1 stays off except inside one test.
import assert from "node:assert/strict";
import test from "node:test";
import type { HybridRetrievalReport } from "../lib/ai/hybrid-retrieval";
import { recallSelectionFromEnv } from "../lib/ai/recall-selectors";
import { FALLBACK_NOTICE } from "../lib/open-order/status-line";
import { QUOTE, askRoute, assertWithheldPayload, authority } from "./answer-route-harness";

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

function verificationReport(admittedLabels: string[]): HybridRetrievalReport {
  return {
    clearedFloor: true,
    queryCount: 1,
    hybridCount: admittedLabels.length,
    citationCount: 0,
    candidateCount: admittedLabels.length,
    verifyCalls: 1,
    admittedCount: admittedLabels.length,
    skippedReason: null,
    verifyStatus: "completed",
    candidateLabels: admittedLabels,
    admittedLabels,
    outcomes: admittedLabels.map((citationLabel) => ({
      sectionId: citationLabel,
      citationLabel,
      admitted: true,
      reason: "direct",
    })),
  };
}

async function askWithVerification(draft: string, admittedLabels: string[], newAdmissions = [] as ReturnType<typeof authority>[]) {
  return askRoute({
    draft,
    question: "May the House suspend the sitting?",
    route: async (request, deps) => {
      const { runAnswerRoute } = await import("../lib/open-order/answer-route");
      const { buildCorpusIndex } = await import("../lib/ai/hybrid-retrieval");
      return runAnswerRoute(request, {
        ...deps,
        loadHybridCorpusIndex: async () => buildCorpusIndex([]),
        runHybridRetrieval: async () => ({
          authorities: [],
          newAdmissions,
          report: verificationReport(admittedLabels),
        }),
      });
    },
  });
}

test("an unheaded three-part draft passes the governing-authority withhold guard", async () => {
  const draft = threePart(PART3_SENTENCE);

  const withheld = await askWithVerification(draft, ["SO 844"]);
  assert.equal(withheld.done.fallbackCode, "no_authority_selected");
  assert.equal(withheld.validatorCalls, 0);
  assertWithheldPayload(withheld, [FALLBACK_NOTICE]);
  assertNoScratchpad(String(withheld.done.answerText), "withheld browser answer");
  assertNoScratchpad(String(withheld.serverAnswerText), "withheld server answer");
  assertNoScratchpad(withheld.text, "withheld event stream");

  const served = await askWithVerification(draft, ["SO 1"]);
  assert.equal(served.done.answerState === "not_answered", false);
  assert.ok(served.validatorCalls >= 1);
  assert.match(String(served.done.claimValidationNote), /bottom_line_recovery=/);
  const answer = String(served.done.answerText);
  assert.match(answer, /Bottom line:/);
  assert.match(answer, /The House may suspend the sitting when the Speaker so decides/);
  assertNoScratchpad(answer, "served answer");
  assertNoScratchpad(String(served.serverAnswerText), "served server answer");
  assertNoScratchpad(served.text, "served event stream");
});

test("selector B1 stays off by default and, when set, admits a recalled unit into an unheaded Part 3", async () => {
  const bare = { ...process.env };
  delete bare.OPEN_ORDER_RECALL_B1;
  delete bare.OPEN_ORDER_RECALL_B2;
  delete bare.OPEN_ORDER_RECALL_B3;
  const defaults = recallSelectionFromEnv(bare);
  assert.equal(defaults.b1, false);
  assert.equal(defaults.b2, false);
  assert.equal(defaults.b3, false);
  const previous = process.env.OPEN_ORDER_RECALL_B1;
  process.env.OPEN_ORDER_RECALL_B1 = "1";
  try {
    const recalled = authority("SO 2", "s2");
    const sentence = `${QUOTE} [SO 2]`;
    const result = await askWithVerification(threePart(sentence), ["SO 2"], [recalled]);
    assert.equal(result.done.answerState === "not_answered", false);
    const answer = String(result.done.answerText);
    assert.match(answer, /\[SO 2\]/);
    assert.match(answer, /The House may suspend the sitting when the Speaker so decides/);
    assertNoScratchpad(answer, "B1 served answer");
    assertNoScratchpad(String(result.serverAnswerText), "B1 server answer");
    assertNoScratchpad(result.text, "B1 event stream");
  } finally {
    if (previous === undefined) delete process.env.OPEN_ORDER_RECALL_B1;
    else process.env.OPEN_ORDER_RECALL_B1 = previous;
  }
});
