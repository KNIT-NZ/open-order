// Offline answer-fidelity check. Synthetic drafts only. No model call.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { answerFidelityEnabled, checkAnswerFidelity, ANSWER_FIDELITY_ENV } from "../lib/ai/answer-fidelity";
import catalog from "../lib/ai/answer-fidelity-catalog.json";
import { FIDELITY_CASES } from "./answer-fidelity-cases";
import { EDITED_STATUS, NEUTRAL_QUESTION, answerDraft, askRoute, authority } from "./answer-route-harness";

function packFor(source: string, label: string, corpus: "standing_orders" | "speakers_rulings" = "standing_orders") {
  return [{ ...authority(label, label, corpus), sectionContent: source, heading: "Suspension" }];
}

function draftOf(claim: string): string {
  return answerDraft([["Bottom line:", [claim]]]);
}

test("the selector is active only when it is exactly 1", () => {
  assert.equal(ANSWER_FIDELITY_ENV, "OPEN_ORDER_ANSWER_FIDELITY");
  for (const value of [undefined, "", "0", "true", "yes", " 1", "1 "]) {
    const env = { NODE_ENV: "test" } as NodeJS.ProcessEnv;
    if (value !== undefined) env[ANSWER_FIDELITY_ENV] = value;
    assert.equal(answerFidelityEnabled(env), false, JSON.stringify(value));
  }
  assert.equal(answerFidelityEnabled({ NODE_ENV: "test", [ANSWER_FIDELITY_ENV]: "1" }), true);
});

test("each repair keeps a cited claim faithful to duty, condition and exception", () => {
  const repairs = FIDELITY_CASES.filter((item) => item.suite === "repair" || item.suite === "repair2" || item.suite === "repair3" || item.suite === "repair4" || item.suite === "repair5" || item.suite === "repair6" || item.suite === "repair7" || item.suite === "repair8" || item.suite === "repair9" || item.suite === "repair10" || item.suite === "repair11" || item.suite === "repair12" || item.suite === "repair13" || item.suite === "repair14" || item.suite === "repair15" || item.suite === "repair16" || item.suite === "repair17");
  assert.equal(repairs.length >= 9, true);
  for (const item of repairs) {
    const result = checkAnswerFidelity({
      answerText: draftOf(item.claim),
      authorities: packFor(item.source, item.label, item.corpus),
    });
    assert.equal(result.ok, item.expect === "serve", `${item.id} ${result.ok ? "serve" : "withhold"}`);
  }
});

test("synthetic claims keep or drop duty, condition and exception as catalogued", () => {
  for (const item of FIDELITY_CASES) {
    const result = checkAnswerFidelity({
      answerText: draftOf(item.claim),
      authorities: packFor(item.source, item.label, item.corpus),
    });
    assert.equal(result.ok, item.expect === "serve", `${item.id} ${result.ok ? "serve" : "withhold"}`);
  }
});

test("speakers rulings do not treat will as a duty, and a negated marker is not a duty", () => {
  const serve = (source: string, claim: string, corpus: "standing_orders" | "speakers_rulings") => checkAnswerFidelity({
    answerText: draftOf(claim),
    authorities: packFor(source, corpus === "speakers_rulings" ? "SR 4/1" : "SO 1", corpus),
  }).ok;
  assert.equal(serve("The Speaker will suspend the sitting.", "The Speaker suspends the sitting [SR 4/1].", "speakers_rulings"), true);
  assert.equal(serve("The Speaker follows the will of the House.", "The Speaker follows the House [SO 1].", "standing_orders"), true);
  assert.equal(serve("The member must not interrupt the Speaker.", "The member interrupts the Speaker [SO 1].", "standing_orders"), true);
});

test("marker phrases stay in the catalog", () => {
  const source = readFileSync(new URL("../lib/ai/answer-fidelity.ts", import.meta.url), "utf8");
  const markers = [
    ...catalog.dutyPhrases,
    ...catalog.standingOrdersDuty,
    ...catalog.conditionMarkers,
    ...catalog.exceptionMarkers,
    ...catalog.absenceWords,
    ...catalog.carriers,
    ...catalog.clauseJoiners,
    catalog.crossReferenceMarker,
    catalog.unlessMarker,
    catalog.onlyWith,
    catalog.onlyWord,
    catalog.objectRelativeOpener,
  ];
  for (const marker of markers) {
    assert.equal(source.includes(`"${marker}"`), false, marker);
    assert.equal(source.includes(`'${marker}'`), false, marker);
  }
});

test("a dropped duty is withheld on the route only when the selector is exactly 1", async () => {
  const item = FIDELITY_CASES.find((row) => row.id === "duty-must");
  assert.ok(item);
  const input = {
    draft: draftOf(item.claim),
    question: NEUTRAL_QUESTION,
    authorities: packFor(item.source, item.label),
  };
  const saved = process.env[ANSWER_FIDELITY_ENV];
  try {
    delete process.env[ANSWER_FIDELITY_ENV];
    const off = await askRoute(input);
    assert.equal(off.done.abstained, false);
    process.env[ANSWER_FIDELITY_ENV] = "true";
    const other = await askRoute(input);
    assert.equal(other.done.abstained, false);
    assert.equal(other.done.answerText, off.done.answerText);
    process.env[ANSWER_FIDELITY_ENV] = "1";
    const on = await askRoute(input);
    assert.equal(on.done.abstained, true);
    assert.equal(on.done.fallbackCode, "validation_rejected");
    const trace = (on.done.trace as { claimRemovalCounts?: Record<string, number> }).claimRemovalCounts ?? {};
    assert.equal(trace.fidelity_duty, 1);
    assert.equal(String(on.done.answerText).includes("suspends the sitting"), false);
  } finally {
    if (saved === undefined) delete process.env[ANSWER_FIDELITY_ENV];
    else process.env[ANSWER_FIDELITY_ENV] = saved;
  }
});

test("a post-check edit is checked again", async () => {
  const source = "The Speaker must suspend the sitting if grave disorder arises.";
  const faithful = "Bottom line:\nThe Speaker must suspend the sitting if grave disorder arises [SO 1].";
  const dropped = "Bottom line:\nThe Speaker must suspend the sitting [SO 1].";
  const saved = process.env[ANSWER_FIDELITY_ENV];
  process.env[ANSWER_FIDELITY_ENV] = "1";
  let edits = 0;
  try {
    const edited = await askRoute({
      draft: `${faithful}\n`,
      question: NEUTRAL_QUESTION,
      authorities: packFor(source, "SO 1"),
      applyAnswerCheck: async () => {
        edits += 1;
        return { status: EDITED_STATUS, text: dropped };
      },
    });
    assert.equal(edits, 1);
    assert.equal(edited.done.abstained, true);
    assert.equal(edited.done.fallbackCode, "validation_rejected");
    const trace = (edited.done.trace as { claimRemovalCounts?: Record<string, number> }).claimRemovalCounts ?? {};
    assert.equal(trace.fidelity_qualifier, 1);
    assert.equal(String(edited.done.answerText).includes("must suspend the sitting [SO 1]"), false);

    edits = 0;
    const blocked = await askRoute({
      draft: `${dropped}\n`,
      question: NEUTRAL_QUESTION,
      authorities: packFor(source, "SO 1"),
      applyAnswerCheck: async () => {
        edits += 1;
        return { status: EDITED_STATUS, text: faithful };
      },
    });
    assert.equal(edits, 0);
    assert.equal(blocked.done.abstained, true);
    assert.equal(blocked.done.fallbackCode, "validation_rejected");
  } finally {
    if (saved === undefined) delete process.env[ANSWER_FIDELITY_ENV];
    else process.env[ANSWER_FIDELITY_ENV] = saved;
  }
});

test("with the selector off a later edit is served as before", async () => {
  const source = "The Speaker must suspend the sitting if grave disorder arises.";
  const dropped = "Bottom line:\nThe Speaker suspends the sitting if grave disorder arises [SO 1].";
  const saved = process.env[ANSWER_FIDELITY_ENV];
  delete process.env[ANSWER_FIDELITY_ENV];
  try {
    const result = await askRoute({
      draft: "Bottom line:\nThe Speaker must suspend the sitting if grave disorder arises [SO 1].\n",
      question: NEUTRAL_QUESTION,
      authorities: packFor(source, "SO 1"),
      applyAnswerCheck: async () => ({ status: EDITED_STATUS, text: dropped }),
    });
    assert.equal(result.done.abstained, false);
    assert.equal(result.done.answerText, dropped);
  } finally {
    if (saved === undefined) delete process.env[ANSWER_FIDELITY_ENV];
    else process.env[ANSWER_FIDELITY_ENV] = saved;
  }
});
