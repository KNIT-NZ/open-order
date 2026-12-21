import assert from "node:assert/strict";
import test from "node:test";
import { P807_ABSTAIN_TEXT } from "../lib/p807cq/apply";
import { extractPart3Answer, isThreePartDraft, part3AnswerText } from "../lib/p807cq/q04-prompt";
import { Q04_INSTRUCTION_LINES } from "../lib/p807cq/q04-instructions";
import { part3LaterChanged } from "../lib/open-order/answer-route";
import { deriveAnswerState } from "../lib/procedural-mechanisms";
import { extractAnswerClaims, pruneValidatedAnswerContent, unverifiedCountClaimIds } from "../lib/procedural-reasoning";
import { QUOTE, askRoute, authority } from "./answer-route-harness";

const GOOD = `${QUOTE} [SO 1].`;
const UNADMITTED = "The House may also adjourn without a question [SO 99].";
const UNVERIFIED_COUNT = "A committee must report within 30 working days [SO 1].";
const COUNT_ONLY = "A committee reports [30 working days].";

function threePart(answer: string, settlement?: string): string {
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
    ...(settlement ? ["", `Settlement: ${settlement}`] : []),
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

test("Part 3 keeps an explicit prose citation of an admitted order, including a subparagraph", async () => {
  const source = "The House may suspend the sitting when the Speaker so decides.";
  const admitted = { ...authority("SO 387", "s387"), sectionContent: source };
  const pass = async ({ answer }: { answer: string }) => ({ status: "clean" as const, text: answer });
  const sentences = [
    "Under Standing Order 387(1), The House may suspend the sitting when the Speaker so decides.",
    "Under Standing Order 387, The House may suspend the sitting when the Speaker so decides.",
    "Under SO 387(1), The House may suspend the sitting when the Speaker so decides.",
  ];
  for (const sentence of sentences) {
    const served = await askRoute({
      draft: threePart(sentence),
      authorities: [admitted],
      question: "May the House suspend the sitting?",
      applyAnswerCheck: pass,
    });
    const answer = String(served.done.answerText);
    assert.equal(served.done.abstained, false, sentence);
    assert.equal(answer.includes(sentence), true, answer);
    assert.equal(answer.includes("citation not verified"), false, answer);
    const servedTrace = (served.done.trace as { p807cq: { part3ChangedLater: boolean; part3Withheld: boolean } }).p807cq;
    assert.equal(servedTrace.part3ChangedLater, false, answer);
    assert.equal(servedTrace.part3Withheld, false, answer);
  }

  const unadmitted = await askRoute({
    draft: threePart("Under Standing Order 99, The House may suspend the sitting when the Speaker so decides."),
    authorities: [admitted],
    question: "May the House suspend the sitting?",
    applyAnswerCheck: pass,
  });
  assert.equal(unadmitted.done.abstained, true);
  assert.equal(String(unadmitted.done.answerText).includes("Standing Order 99"), false);
  assert.equal(String(unadmitted.serverAnswerText).includes("Standing Order 99"), false);
  assert.ok((removals(unadmitted.done).citation_not_admitted ?? 0) >= 1);
  const withheldTrace = (unadmitted.done.trace as { p807cq: { part3ChangedLater: boolean; part3Withheld: boolean } }).p807cq;
  assert.equal(withheldTrace.part3Withheld, true);
  assert.equal(withheldTrace.part3ChangedLater, false);
  assert.equal(JSON.stringify(unadmitted.done.trace).includes("Standing Order 99"), false);
  assert.equal(JSON.stringify(unadmitted.done.trace).includes("May the House suspend the sitting?"), false);

  const counted = await askRoute({
    draft: threePart("Under Standing Order 387(1), a committee must report within 30 working days."),
    authorities: [admitted],
    question: "May the House suspend the sitting?",
    applyAnswerCheck: pass,
  });
  assert.equal(counted.done.abstained, true);
  assert.equal(String(counted.done.answerText).includes("30 working days"), false);
  assert.equal(String(counted.serverAnswerText).includes("30 working days"), false);
  assert.ok((removals(counted.done).unverified_count ?? 0) >= 1);
});

test("a three-part draft with no Settlement line is not partial for that reason alone", async () => {
  assert.equal(deriveAnswerState({ settlement: null }), "partial");
  assert.equal(deriveAnswerState({
    settlement: "supported",
    uncertainty: [{ class: "retrieval_uncertainty", facet: "claim withheld after checking" }],
  }), "partial");
  const pass = async ({ answer }: { answer: string }) => ({ status: "clean" as const, text: answer });
  const clean = await askRoute({ draft: threePart(GOOD), applyAnswerCheck: pass });
  assert.equal(clean.done.abstained, false);
  assert.equal(clean.done.answerState, "supported");
  const uncertainty = (clean.done.uncertainty ?? []) as Array<{ facet?: string }>;
  assert.equal(uncertainty.length, 0);

  const stated = await askRoute({ draft: threePart(GOOD, "partial"), applyAnswerCheck: pass });
  assert.equal(stated.done.answerState, "partial");

  const coverage = await askRoute({
    draft: threePart(GOOD),
    obligationsComplete: false,
    applyAnswerCheck: pass,
  });
  assert.equal(coverage.done.abstained, false);
  assert.equal(coverage.done.answerState, "partial");
  assert.ok((coverage.done.partial as string[]).some((item) => item.startsWith("obligation:")));

  const facet = await askRoute({
    draft: threePart(`${GOOD}\n${UNADMITTED}`),
    applyAnswerCheck: pass,
  });
  assert.equal(facet.done.abstained, false);
  assert.equal(facet.done.answerState, "partial");
  assert.ok(((facet.done.uncertainty ?? []) as Array<{ facet?: string }>).some((item) => item.facet === "claim withheld after checking"));
});

test("only an appended citation label is ignored when Part 3 is compared", () => {
  const sentence = "The House may suspend the sitting when the Speaker so decides.";
  const risks = `${sentence}\n\nRisks or constraints:\nThe sitting may resume.`;
  assert.equal(part3LaterChanged(`${sentence} [side note]`, `${sentence} [other note]`), true);
  assert.equal(part3LaterChanged(risks, `${sentence} [SO 387]\n\nRisks or constraints:\nThe sitting may resume.`), false);
  assert.equal(part3LaterChanged(sentence, `${sentence} [SO 387]`), false);
  assert.equal(part3LaterChanged(sentence, `${sentence} [SO 387] [SR 48/2]`), false);
  assert.equal(part3LaterChanged(`${sentence}\nThe committee must report.`, sentence), true);
});

test("the trace records only content-free condition-check metadata", async () => {
  const marker = "UNIQUE-DRAFT-MARKER";
  const question = "May the House suspend the sitting?";
  const pass = async ({ answer }: { answer: string }) => ({ status: "clean" as const, text: answer });
  const clean = await askRoute({
    question,
    draft: threePart(GOOD).replace("CONDITION 1: suspending the sitting", `CONDITION 1: suspending the sitting ${marker}`),
    applyAnswerCheck: pass,
  });
  const trace = clean.done.trace as {
    p807cq?: { ran: boolean; status: string; regenerations: number; part3Changed: boolean };
  };
  assert.deepEqual(trace.p807cq, { ran: true, status: "clean", regenerations: 0, part3Changed: false, part3ChangedLater: false, part3Withheld: false });
  assert.equal(JSON.stringify(trace.p807cq).includes(question), false);
  assert.equal(JSON.stringify(trace.p807cq).includes(marker), false);
  assert.equal(JSON.stringify(trace.p807cq).includes("CONDITION"), false);

  const edited = await askRoute({
    question,
    draft: threePart(GOOD),
    applyAnswerCheck: async () => ({
      status: "g1v28_edited",
      text: threePart(`${GOOD}\n${GOOD}`),
    }),
  });
  const editedTrace = (edited.done.trace as { p807cq: { status: string; part3Changed: boolean; part3ChangedLater: boolean; regenerations: number } }).p807cq;
  assert.equal(editedTrace.status, "g1v28_edited");
  assert.equal(editedTrace.part3Changed, true, "the check itself changed Part 3");
  assert.equal(editedTrace.part3ChangedLater, false, "nothing after the check changed Part 3");
  assert.equal(editedTrace.regenerations, 0);
  assert.equal(edited.done.abstained, false);

  const later = await askRoute({
    question,
    draft: threePart(`${GOOD}\n${UNADMITTED}`),
    applyAnswerCheck: pass,
  });
  const laterTrace = (later.done.trace as { p807cq: { part3Changed: boolean; part3ChangedLater: boolean; part3Withheld: boolean; status: string } }).p807cq;
  assert.equal(laterTrace.status, "clean");
  assert.equal(laterTrace.part3Changed, false, "the check returned the draft unchanged");
  assert.equal(laterTrace.part3ChangedLater, true, "pruning removed a sentence after the check");
  assert.equal(laterTrace.part3Withheld, false);
  assert.equal(String(later.done.answerText).includes("SO 99"), false);
  assert.equal(JSON.stringify(later.done.trace).includes(question), false);
  assert.equal(JSON.stringify(later.done.trace).includes("SO 99"), false);

  let checks = 0;
  const residual = await askRoute({
    question,
    draft: threePart(`${GOOD} ${marker}`),
    applyAnswerCheck: async () => {
      checks += 1;
      return { status: "residual", text: `still residual ${marker}` };
    },
  });
  const residualTrace = (residual.done.trace as { p807cq: { ran: boolean; status: string; regenerations: number; part3Changed: boolean } }).p807cq;
  assert.equal(checks, 3);
  assert.deepEqual(residualTrace, { ran: true, status: "residual", regenerations: 2, part3Changed: false, part3ChangedLater: false, part3Withheld: true });
  assert.equal(JSON.stringify(residual.done.trace).includes(marker), false);
  assert.equal(JSON.stringify(residual.done.trace).includes(question), false);
  assert.equal(String(residual.done.answerText).includes(marker), false);
});
