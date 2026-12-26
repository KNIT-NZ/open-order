// Card layout for an outside reader. Synthetic cards only. The selector is off unless a test sets it.
import assert from "node:assert/strict";
import test from "node:test";
import { CARD_LAYOUT_ENV } from "../lib/open-order/card-layout";
import { OUTAGE_OPTIONS_LINE, TRACE_PANEL_HINT, TRACE_PANEL_SUMMARY, WITHHELD_CARD_NOTICE, WITHHELD_NOT_VERIFIED_EXPLANATION } from "../lib/open-order/status-line";
import type { AiTerminalValidation } from "../lib/open-order/types";
import {
  DIAGNOSTICS_WITH_TRACE,
  NOT_VERIFIED,
  SO_990,
  SUPPORTED,
  WITHHELD_TEXT,
  panel,
} from "./withheld-render-fixtures";

const ONE_ITEM = "Bottom line:\n(1) Any member may raise a point of order. [SO 990]";
const TWO_ITEMS = "Bottom line:\n(1) Any member may raise a point of order.\n(2) The Chair may rule on it. [SO 990]";
const OUTSIDE_QUESTION = "What does the Cabinet Manual say about the point of order?";
const HANSARD_QUESTION = "What does Hansard record about that ruling?";

function validation(fallbackReason: string): AiTerminalValidation {
  return {
    degraded: true,
    fallbackReason,
    rewriteNote: null,
    pruneNote: null,
    claimValidationNote: null,
    invalidCitations: [],
  };
}

async function withCard<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const previous = process.env[CARD_LAYOUT_ENV];
  if (value === undefined) delete process.env[CARD_LAYOUT_ENV];
  else process.env[CARD_LAYOUT_ENV] = value;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env[CARD_LAYOUT_ENV];
    else process.env[CARD_LAYOUT_ENV] = previous;
  }
}

test("the debug snapshot control is hidden on the ordinary card when the selector is on", async () => {
  await withCard("1", async () => {
    const html = await panel({
      answerGate: "served",
      answerText: ONE_ITEM,
      authorities: [SO_990],
      statusLine: SUPPORTED,
      hasDebugSnapshot: true,
      debugSnapshot: "synthetic snapshot",
    });
    assert.equal(html.includes("Copy debug snapshot"), false);
    assert.equal(html.includes("Ask Assistant"), true);
  });
});

test("a lone list marker is dropped and markers stay when the body has more than one item", async () => {
  await withCard("1", async () => {
    const one = await panel({ answerGate: "served", answerText: ONE_ITEM, authorities: [SO_990], statusLine: SUPPORTED });
    assert.equal(one.includes("(1)"), false);
    assert.equal(one.includes("Any member may raise a point of order."), true);
    const two = await panel({ answerGate: "served", answerText: TWO_ITEMS, authorities: [SO_990], statusLine: SUPPORTED });
    assert.equal(two.includes("(1)"), true);
    assert.equal(two.includes("(2)"), true);
  });
});

test("the finished progress card is removed once the result is shown", async () => {
  await withCard("1", async () => {
    const served = await panel({
      answerGate: "served",
      answerText: ONE_ITEM,
      authorities: [SO_990],
      statusLine: SUPPORTED,
      stageLabel: "Done",
      progressValue: 100,
      isLoading: false,
    });
    assert.equal(served.includes("aiProgressCard"), false);
    assert.equal(served.includes("Processing"), false);
    const withheld = await panel({
      answerGate: "withheld",
      answerText: WITHHELD_TEXT,
      statusLine: NOT_VERIFIED,
      stageLabel: "Done",
      progressValue: 100,
      isLoading: false,
    });
    assert.equal(withheld.includes("aiProgressCard"), false);
    const loading = await panel({
      answerGate: "served",
      answerText: ONE_ITEM,
      authorities: [SO_990],
      statusLine: SUPPORTED,
      stageLabel: "Checking the answer against the rules…",
      progressValue: 40,
      isLoading: true,
    });
    assert.equal(loading.includes("aiProgressCard"), true);
  });
});

test("ranked retrieval diagnostics stay in the closed section and are labelled as diagnostics", async () => {
  await withCard("1", async () => {
    const html = await panel({
      answerGate: "served",
      answerText: ONE_ITEM,
      authorities: [SO_990],
      statusLine: SUPPORTED,
      diagnostics: DIAGNOSTICS_WITH_TRACE,
      plan: { intent: "admissibility", preferredCorpus: null, searchQueries: ["synthetic suspension"], notes: "synthetic" },
    });
    const detailsAt = html.indexOf("<details");
    const details = html.slice(detailsAt, html.indexOf("</details>", detailsAt));
    const authorities = html.slice(html.indexOf("Authorities used"), detailsAt);
    assert.equal(details.includes("Diagnostics, not authorities."), true);
    assert.equal(details.includes("SO 998"), true);
    assert.equal(details.includes("rank 0.91"), true);
    assert.equal(authorities.includes("SO 998"), false);
    assert.equal(authorities.includes("Diagnostics, not authorities."), false);
    assert.equal(html.includes('open=""') || html.includes("<details open"), false);
  });
});

test("a withheld card names the check outcome, a next step, and does not say an answer was built", async () => {
  await withCard("1", async () => {
    const cases = [
      ["no_authority_selected", "Checks did not run."],
      ["validation_unavailable", "Checks did not finish."],
      ["validation_rejected", "Checks did not pass."],
    ] as const;
    for (const [code, sentence] of cases) {
      const html = await panel({
        answerGate: "withheld",
        answerText: WITHHELD_TEXT,
        statusLine: NOT_VERIFIED,
        question: "May the House suspend the sitting?",
        diagnostics: { ...DIAGNOSTICS_WITH_TRACE, terminalValidation: validation(code), retrievals: [{ query: "synthetic", corpus: null, resultCount: 0, matchedRow: false, topResults: [] }] },
      });
      assert.equal(html.includes(WITHHELD_CARD_NOTICE), true, code);
      assert.equal(html.includes(sentence), true, code);
      assert.equal(html.includes(WITHHELD_NOT_VERIFIED_EXPLANATION), false, code);
      assert.equal(html.includes(OUTAGE_OPTIONS_LINE.slice(OUTAGE_OPTIONS_LINE.indexOf("Check the official Standing Orders"))), true, code);
      assert.equal(html.includes(TRACE_PANEL_SUMMARY), false, code);
      assert.equal(html.includes(TRACE_PANEL_HINT), true, code);
      assert.equal(html.includes("The asked-for source is outside what Open Order holds."), false, code);
    }
  });
});

test("a withheld card says when the asked source is outside what Open Order holds", async () => {
  await withCard("1", async () => {
    for (const question of [OUTSIDE_QUESTION, HANSARD_QUESTION]) {
      const html = await panel({
        answerGate: "withheld",
        answerText: WITHHELD_TEXT,
        statusLine: NOT_VERIFIED,
        question,
        diagnostics: { ...DIAGNOSTICS_WITH_TRACE, terminalValidation: validation("no_authority_selected"), retrievals: [] },
      });
      assert.equal(html.includes("The asked-for source is outside what Open Order holds."), true, question);
      assert.equal(html.includes("Checks did not run."), true, question);
      assert.equal(html.includes(WITHHELD_CARD_NOTICE), true, question);
    }
  });
});

test("with the selector off the served, withheld and outside-corpus cards are unchanged", async () => {
  await withCard(undefined, async () => {
    const served = await panel({
      answerGate: "served",
      answerText: ONE_ITEM,
      authorities: [SO_990],
      statusLine: SUPPORTED,
      stageLabel: "Done",
      progressValue: 100,
      hasDebugSnapshot: true,
      debugSnapshot: "synthetic snapshot",
      diagnostics: DIAGNOSTICS_WITH_TRACE,
      plan: { intent: "admissibility", preferredCorpus: null, searchQueries: ["synthetic suspension"], notes: "synthetic" },
    });
    assert.equal(served.includes("Copy debug snapshot"), true);
    assert.equal(served.includes("(1)"), true);
    assert.equal(served.includes("aiProgressCard"), true);
    assert.equal(served.includes("Processing"), true);
    assert.equal(served.includes("Diagnostics, not authorities."), false);
    assert.equal(served.includes(TRACE_PANEL_SUMMARY), true);
    const withheld = await panel({
      answerGate: "withheld",
      answerText: WITHHELD_TEXT,
      statusLine: NOT_VERIFIED,
      question: OUTSIDE_QUESTION,
      stageLabel: "Done",
      progressValue: 100,
      diagnostics: { ...DIAGNOSTICS_WITH_TRACE, terminalValidation: validation("validation_rejected"), retrievals: [{ query: "synthetic", corpus: null, resultCount: 0, matchedRow: false, topResults: [] }] },
    });
    assert.equal(withheld.includes(WITHHELD_NOT_VERIFIED_EXPLANATION), true);
    assert.equal(withheld.includes("Checks did not pass."), false);
    assert.equal(withheld.includes("The asked-for source is outside what Open Order holds."), false);
    assert.equal(withheld.includes(TRACE_PANEL_SUMMARY), true);
    assert.equal(withheld.includes("aiProgressCard"), true);
    assert.equal(withheld.includes("Copy debug snapshot"), false);
  });
});
