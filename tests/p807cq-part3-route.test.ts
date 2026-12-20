import assert from "node:assert/strict";
import test from "node:test";
import { P807_ABSTAIN_TEXT } from "../lib/p807cq/apply";
import { extractPart3Answer, isThreePartDraft, part3AnswerText } from "../lib/p807cq/q04-prompt";
import { Q04_INSTRUCTION_LINES } from "../lib/p807cq/q04-instructions";
import { extractAnswerClaims, pruneValidatedAnswerContent, unverifiedCountClaimIds } from "../lib/procedural-reasoning";
import { QUOTE, askRoute, authority } from "./answer-route-harness";

const GOOD = `${QUOTE} [SO 1].`;
const UNADMITTED = "The House may also adjourn without a question [SO 99].";
const UNVERIFIED_COUNT = "A committee must report within 30 working days [SO 1].";
const COUNT_ONLY = "A committee reports [30 working days].";

function threePart(answer: string): string {
  return [
    "Part 1, CONDITIONS.",
    "CONDITION 1: suspending the sitting | matching sources: [SO 1]",
    "",
    "Part 2, PLACEMENT.",
    "PLACEMENT question_conditions: suspending the sitting | source_conditions: when the Speaker so decides [SO 1]",
    "QUESTION-ACT ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING a sitting",
    "",
    "Part 3, ANSWER.",
    "",
    answer,
    "",
    "Settlement: supported",
  ].join("\n");
}

function removals(done: Record<string, unknown>): Record<string, number> {
  const trace = done.trace as { claimRemovalCounts?: Record<string, number> } | undefined;
  return trace?.claimRemovalCounts ?? {};
}

test("Part 3 extraction leaves the drafting instructions alone", () => {
  assert.equal(Q04_INSTRUCTION_LINES.some((line) => line.startsWith("Part 3, ANSWER.")), true);
  assert.equal(Q04_INSTRUCTION_LINES.some((line) => line === "Bottom line:"), false);
  const draft = threePart(GOOD);
  assert.equal(isThreePartDraft(draft), true);
  assert.equal(extractPart3Answer(`${draft.replace(/\nSettlement: supported$/, "")}`), GOOD);
  assert.equal(part3AnswerText(GOOD), GOOD);
  assert.equal(part3AnswerText("Part 3, ANSWER.\n"), null);
  assert.equal(part3AnswerText(GOOD), GOOD);
  assert.equal(extractAnswerClaims(GOOD).length, 0);
  assert.equal(extractAnswerClaims(GOOD, { part3: true })[0]?.text, GOOD);
  assert.equal(extractAnswerClaims("A note outside the answer sections. [SO 1]").length, 0);
});

test("a three-part draft is checked raw, then Part 3 is extracted and displayed", async () => {
  const seen: string[] = [];
  const result = await askRoute({
    draft: threePart(GOOD),
    applyAnswerCheck: async ({ answer }) => {
      seen.push(answer);
      return { status: "clean", text: answer };
    },
  });
  assert.equal(seen.length, 1);
  assert.match(seen[0], /Part 1, CONDITIONS\./);
  assert.match(seen[0], /Part 2, PLACEMENT\./);
  assert.match(seen[0], /Part 3, ANSWER\./);
  assert.match(seen[0], /CONDITION 1:/);
  assert.match(seen[0], /QUESTION-ACT /);
  assert.equal(seen[0].includes("Bottom line:"), false);
  assert.ok(result.validatorCalls >= 1, "claim extraction reached the claim check");
  assert.equal(result.done.abstained, false);
  const answer = String(result.done.answerText);
  assert.match(answer, /The House may suspend the sitting when the Speaker so decides/);
  assert.match(answer, /\[SO 1\]/);
  assert.equal(answer.includes("Part 1"), false);
  assert.equal(answer.includes("Part 2"), false);
  assert.equal(answer.includes("Part 3"), false);
  assert.equal(answer.includes("CONDITION"), false);
  assert.equal(answer.includes("PLACEMENT"), false);
  assert.equal(answer.includes("QUESTION-ACT"), false);
  assert.equal(answer.includes("Bottom line:"), false);
  assert.equal(answer.includes("Settlement:"), false);
  assert.equal(result.serverAnswerText, answer);
});

test("a residual three-part draft abstains before claim extraction", async () => {
  let checks = 0;
  const result = await askRoute({
    draft: threePart(GOOD),
    applyAnswerCheck: async () => {
      checks += 1;
      return { status: "residual", text: "still residual" };
    },
  });
  assert.equal(checks, 3);
  assert.equal(result.validatorCalls, 0);
  assert.equal(result.done.answerText, P807_ABSTAIN_TEXT);
  assert.equal(result.serverAnswerText, P807_ABSTAIN_TEXT);
});

test("unadmitted citations and unverified counts in Part 3 are still rejected", async () => {
  const source = [{ citationLabel: "SO 1", sectionContent: QUOTE }];
  const unadmittedPrune = pruneValidatedAnswerContent({ answerText: UNADMITTED, authorities: source });
  assert.deepEqual(unadmittedPrune.removalCodes, ["citation_not_admitted"]);
  const countClaims = extractAnswerClaims(UNVERIFIED_COUNT, { part3: true });
  assert.deepEqual(
    unverifiedCountClaimIds({ claims: countClaims, authorities: source }),
    [countClaims[0]?.id],
  );
  const countOnly = pruneValidatedAnswerContent({ answerText: COUNT_ONLY, authorities: source });
  assert.deepEqual(countOnly.removalCodes, ["unverified_count"]);

  const pass = async ({ answer }: { answer: string }) => ({ status: "clean" as const, text: answer });
  const admitted = authority("SO 1", "s1");

  const unadmitted = await askRoute({
    draft: threePart(`${GOOD}\n${UNADMITTED}`),
    authorities: [admitted],
    applyAnswerCheck: pass,
  });
  assert.ok(unadmitted.validatorCalls >= 1);
  assert.equal(unadmitted.done.abstained, false);
  const unadmittedAnswer = String(unadmitted.done.answerText);
  assert.match(unadmittedAnswer, /\[SO 1\]/);
  assert.equal(unadmittedAnswer.includes("SO 99"), false);
  assert.equal(unadmittedAnswer.includes("adjourn"), false);
  assert.ok((removals(unadmitted.done).citation_not_admitted ?? 0) >= 1);

  const onlyUnadmitted = await askRoute({
    draft: threePart(UNADMITTED),
    authorities: [admitted],
    applyAnswerCheck: pass,
  });
  assert.equal(onlyUnadmitted.done.abstained, true);
  assert.equal(String(onlyUnadmitted.done.answerText).includes("SO 99"), false);
  assert.equal(String(onlyUnadmitted.serverAnswerText).includes("SO 99"), false);
  assert.ok((removals(onlyUnadmitted.done).citation_not_admitted ?? 0) >= 1);

  const counted = await askRoute({
    draft: threePart(`${GOOD}\n${UNVERIFIED_COUNT}\n${COUNT_ONLY}`),
    authorities: [admitted],
    applyAnswerCheck: pass,
  });
  assert.ok(counted.validatorCalls >= 1);
  assert.equal(counted.done.abstained, false);
  const countedAnswer = String(counted.done.answerText);
  assert.match(countedAnswer, /\[SO 1\]/);
  assert.equal(countedAnswer.includes("30 working days"), false);
  assert.equal(countedAnswer.includes("committee"), false);
  assert.ok((removals(counted.done).unverified_count ?? 0) >= 1);

  const onlyCount = await askRoute({
    draft: threePart(UNVERIFIED_COUNT),
    authorities: [admitted],
    applyAnswerCheck: pass,
  });
  assert.ok(onlyCount.validatorCalls >= 1, "the unverified count was extracted before it was rejected");
  assert.equal(onlyCount.done.abstained, true);
  assert.equal(String(onlyCount.done.answerText).includes("30 working days"), false);
  assert.equal(String(onlyCount.serverAnswerText).includes("30 working days"), false);
  assert.ok((removals(onlyCount.done).unverified_count ?? 0) >= 1);

  const uncited = await askRoute({
    draft: threePart("The House may suspend the sitting when the Speaker so decides."),
    authorities: [admitted],
    applyAnswerCheck: pass,
  });
  assert.equal(uncited.validatorCalls, 0);
  assert.equal(uncited.done.abstained, true);
  assert.ok((removals(uncited.done).no_citation ?? 0) >= 1);
  assert.equal(String(uncited.done.answerText).includes("suspend the sitting"), false);
});
