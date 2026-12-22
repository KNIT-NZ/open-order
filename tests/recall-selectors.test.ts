import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { SOURCE_VERIFY_SYSTEM_PROMPT, sourceVerifySystemPrompt } from "../lib/ai/hybrid-retrieval-prompt";
import {
  HYBRID_RETRIEVAL_PARAMS,
  buildCorpusIndex,
  collectRecallCandidates,
  retrieveHybridCandidates,
  runHybridRetrieval,
  type CorpusIndexRow,
} from "../lib/ai/hybrid-retrieval";
import { mergeRecallAdmissions, RECALL_OFF, recallSelectionFromEnv, recallSelectionFor } from "../lib/ai/recall-selectors";
import { runRecallHarness } from "../scripts/recall-harness";
import { syntheticRecallCases, syntheticRecallSections } from "../scripts/recall/synthetic-recall-grid";
import type { ProceduralSearchResult } from "../lib/procedural-search";
import { QUOTE as ROUTE_QUOTE, NEUTRAL_QUESTION, answerDraft, askRoute, authority, type AskResult } from "./answer-route-harness";
import { runAnswerRoute } from "../lib/open-order/answer-route";

const QUOTE = "The clerk may record the tally when the roll is called.";
const BANNED_SO = new Set([6, 98, 249, 338, 410]);
const BANNED_SR = new Set(["240/1", "103/5", "229/2", "229/3"]);

function row(input: {
  sectionId: string;
  citationLabel: string;
  heading?: string;
  sectionContent: string;
}): CorpusIndexRow {
  return {
    sectionId: input.sectionId,
    sectionKey: input.sectionId,
    citationLabel: input.citationLabel,
    heading: input.heading ?? "Synthetic note",
    path: ["Synthetic"],
    documentSlug: "synthetic-orders",
    documentTitle: "Synthetic Orders",
    documentCorpus: "standing_orders",
    sourceUrl: null,
    sourceAnchor: null,
    sectionContent: input.sectionContent,
  };
}

function times(word: string, count: number): string {
  return Array.from({ length: count }, () => word).join(" ");
}

function withFillers(rows: CorpusIndexRow[], fillerCount = 120): ReturnType<typeof buildCorpusIndex> {
  const fillers = Array.from({ length: fillerCount }, (_, index) => row({
    sectionId: `fill-${index}`,
    citationLabel: `Note F${index}`,
    heading: `Filler ${index}`,
    sectionContent: `filleritem${index} remains unused in this synthetic note.`,
  }));
  return buildCorpusIndex([...rows, ...fillers]);
}

function searchResult(sectionId: string, citationLabel: string, sectionContent = QUOTE): ProceduralSearchResult {
  return {
    sectionId,
    sectionKey: sectionId,
    citationLabel,
    heading: "Synthetic note",
    path: ["Synthetic"],
    pathText: "Synthetic",
    documentSlug: "synthetic-orders",
    documentTitle: "Synthetic Orders",
    documentCorpus: "standing_orders",
    sourceUrl: null,
    sourceAnchor: null,
    rank: 0,
    sectionRank: 0,
    pathRank: 0,
    bodyRank: 0,
    chunkRank: null,
    clusterSupportCount: 1,
    sectionContent,
    matchSignals: {
      exactSectionKeyMatch: false,
      exactCitationMatch: false,
      exactHeadingMatch: false,
      headingPhraseMatch: false,
      bodyPhraseMatch: false,
      pathPhraseMatch: false,
    },
  };
}

function verified(id: string) {
  return {
    forumCheck: "parliamentary_procedure",
    forumMismatchReason: null,
    assessments: [{
      id,
      operativeRuleQuote: QUOTE,
      actorInRule: null,
      actionInRule: null,
      forumInRule: null,
      governsDirectly: true,
      scopeMismatchReason: null,
    }],
  };
}

test("recall selectors default off and do not move shipped retrieval caps", () => {
  const saved = {
    b1: process.env.OPEN_ORDER_RECALL_B1,
    b2: process.env.OPEN_ORDER_RECALL_B2,
    b3: process.env.OPEN_ORDER_RECALL_B3,
  };
  delete process.env.OPEN_ORDER_RECALL_B1;
  delete process.env.OPEN_ORDER_RECALL_B2;
  delete process.env.OPEN_ORDER_RECALL_B3;
  try {
    assert.deepEqual(recallSelectionFromEnv(), RECALL_OFF);
    assert.deepEqual(recallSelectionFor("off"), RECALL_OFF);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      const name = `OPEN_ORDER_RECALL_${key.toUpperCase()}`;
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxVerifyCandidates, 12);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.adjacentOrderEdge, false);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxExtraRequests, 1);
  assert.equal(sourceVerifySystemPrompt(false), SOURCE_VERIFY_SYSTEM_PROMPT);
  assert.equal(sourceVerifySystemPrompt(true).includes("explicit-edge, or bm25-neighbour"), true);
  assert.equal(sourceVerifySystemPrompt(true).includes("retrievalOrigin is adjacency is context only"), true);
});

test("the invented grid does not reuse the blocked provision numbers", () => {
  const labels = syntheticRecallSections().map((section) => section.citationLabel);
  for (const label of labels) {
    const standing = /^SO (\d+)/.exec(label);
    if (standing?.[1]) assert.equal(BANNED_SO.has(Number(standing[1])), false);
    const ruling = /^SR (\d{1,3}\/\d{1,2})$/.exec(label);
    if (ruling?.[1]) assert.equal(BANNED_SR.has(ruling[1]), false);
  }
  assert.equal(syntheticRecallCases().some((item) => item.id.startsWith("F-")), false);
});

test("selector B2 promotes explicit citations that miss the lexical floor, capped at four", () => {
  const cited = [720, 721, 722, 723, 724, 725].map((number) => row({
    sectionId: `so-${number}`,
    citationLabel: `SO ${number}`,
    heading: `Order ${number}`,
    sectionContent: number === 720 ? `The ledger is sealed. ${QUOTE}` : "The gallery notice is posted.",
  }));
  const index = buildCorpusIndex([
    row({
      sectionId: "sr-1",
      citationLabel: "SR 720/1",
      heading: "Quorum bell",
      sectionContent: "violetquill See Standing Order 720 and Standing Order 721 and Standing Order 722 and Standing Order 723 and Standing Order 724 and Standing Order 725.",
    }),
    ...cited,
  ]);
  const off = retrieveHybridCandidates({ question: "violetquill", index, baselineIds: ["sr-1"] });
  assert.equal(off.candidates.some((candidate) => candidate.sectionId === "so-720"), false);
  const on = retrieveHybridCandidates({
    question: "violetquill",
    index,
    baselineIds: ["sr-1"],
    selection: recallSelectionFor("b2"),
  });
  assert.deepEqual(on.candidates.map((candidate) => candidate.sectionId), ["so-720", "so-721", "so-722", "so-723"]);
  assert.equal(on.candidates.every((candidate) => candidate.origin === "seed" && candidate.explicit), true);
});

test("selector B2 spends one verify call and no second call", async () => {
  let calls = 0;
  const index = buildCorpusIndex([
    row({
      sectionId: "sr-1",
      citationLabel: "SR 720/1",
      sectionContent: "violetquill See Standing Order 720.",
    }),
    row({
      sectionId: "so-720",
      citationLabel: "SO 720",
      sectionContent: QUOTE,
    }),
  ]);
  const result = await runHybridRetrieval({
    question: "violetquill",
    baseline: [searchResult("sr-1", "SR 720/1")],
    index,
    selection: recallSelectionFor("b2"),
    guards: () => null,
    callModel: async () => {
      calls += 1;
      return verified("so-720");
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.report.verifyCalls, 1);
  assert.deepEqual(result.newAdmissions.map((authority) => authority.sectionId), ["so-720"]);
});

test("selector B1 admits a verified neighbour and refills an empty baseline with one verify", async () => {
  const seeds = Array.from({ length: 12 }, (_, index) => row({
    sectionId: `sec-s${index}`,
    citationLabel: index === 0 ? "SO 10" : `Item s${index}`,
    heading: `Seed ${index}`,
    sectionContent: `${times("brassbound", 20 - index)} ${QUOTE}${index === 0 ? " see SO 30." : ""}`,
  }));
  const neighbour = row({
    sectionId: "sec-30",
    citationLabel: "SO 30",
    heading: "Neighbour",
    sectionContent: `brassbound ${QUOTE}`,
  });
  const index = withFillers([...seeds, neighbour], 900);
  let calls = 0;
  const admitted = await runHybridRetrieval({
    question: "brassbound",
    baseline: [searchResult("sec-base", "Item base")],
    index,
    selection: recallSelectionFor("b1"),
    guards: () => null,
    callModel: async (request) => {
      calls += 1;
      assert.equal(request.systemInstruction.includes("explicit-edge, or bm25-neighbour"), true);
      assert.equal(request.prompt.includes("retrievalOrigin: bm25-neighbour"), true);
      return verified("sec-30");
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual(admitted.newAdmissions.map((item) => item.sectionId), ["sec-30"]);

  let emptyCalls = 0;
  const lexical = withFillers([
    row({ sectionId: "sec-01", citationLabel: "Item 01", heading: "Tally", sectionContent: `alphaquark ${QUOTE}` }),
  ]);
  const skipped = await runHybridRetrieval({
    question: "alphaquark",
    baseline: [],
    index: lexical,
    guards: () => null,
    callModel: async () => {
      emptyCalls += 1;
      return verified("sec-01");
    },
  });
  assert.equal(emptyCalls, 0);
  assert.equal(skipped.report.skippedReason, "empty_baseline");
  const filled = await runHybridRetrieval({
    question: "alphaquark",
    baseline: [],
    index: lexical,
    selection: recallSelectionFor("b1"),
    guards: () => null,
    callModel: async () => {
      emptyCalls += 1;
      return verified("sec-01");
    },
  });
  assert.equal(emptyCalls, 1);
  assert.equal(filled.report.verifyCalls, 1);
  assert.deepEqual(filled.newAdmissions.map((item) => item.sectionId), ["sec-01"]);
});

test("selector B3 adds a concept query, an adjacent order, and still verifies once", async () => {
  const conceptIndex = withFillers([
    row({
      sectionId: "so-770",
      citationLabel: "SO 770",
      heading: "closure motion",
      sectionContent: "The question is put at once.",
    }),
  ]);
  const plan = { situation: { setting: "closure motion" } };
  const question = "may debate finish early";
  const off = retrieveHybridCandidates({ question, plan, index: conceptIndex, baselineIds: ["fill-0"] });
  const on = retrieveHybridCandidates({
    question,
    plan,
    index: conceptIndex,
    baselineIds: ["fill-0"],
    selection: recallSelectionFor("b3"),
  });
  assert.equal(off.candidates.some((candidate) => candidate.sectionId === "so-770"), false);
  assert.equal(on.queries.some((query) => query.toLowerCase() === "closure motion"), true);
  assert.equal(on.candidates.some((candidate) => candidate.sectionId === "so-770"), true);

  const pair = (count: number) => `${times("quartzvine", count)} ${times("pelicant", count)}`;
  const adjacentIndex = withFillers([
    ...Array.from({ length: 12 }, (_, index) => row({
      sectionId: `adj-${index}`,
      citationLabel: `Item AD${index}`,
      heading: `Side note ${index}`,
      sectionContent: pair(30 - index),
    })),
    row({ sectionId: "so-800", citationLabel: "SO 800", heading: "Quartz rule", sectionContent: pair(48) }),
    row({ sectionId: "so-801", citationLabel: "SO 801", heading: "Neighbouring note", sectionContent: `${pair(1)} ${times("paddingtoken", 30)}` }),
  ], 160);
  const adjacentOff = retrieveHybridCandidates({ question: "quartzvine pelicant", index: adjacentIndex });
  const adjacentOn = retrieveHybridCandidates({
    question: "quartzvine pelicant",
    index: adjacentIndex,
    selection: recallSelectionFor("b3"),
  });
  assert.equal(adjacentOff.candidates.some((candidate) => candidate.sectionId === "so-801"), false);
  assert.equal(adjacentOn.candidates.some((candidate) => candidate.sectionId === "so-801"), true);
  assert.equal(adjacentOn.candidates.length <= 18, true);
  assert.equal(adjacentOn.candidates.length > adjacentOff.candidates.length, true);

  let calls = 0;
  const verifiedRun = await runHybridRetrieval({
    question: "quartzvine pelicant",
    baseline: [searchResult("fill-0", "Note F0", "filleritem0 remains unused in this synthetic note.")],
    index: adjacentIndex,
    selection: recallSelectionFor("b3"),
    guards: () => null,
    callModel: async () => {
      calls += 1;
      return { forumCheck: "non_procedural", forumMismatchReason: "synthetic", assessments: [] };
    },
  });
  assert.equal(calls, 1);
  assert.equal(verifiedRun.report.verifyCalls, 1);
  assert.equal(verifiedRun.newAdmissions.length, 0);
});

test("an empty baseline stays empty for every selector except B1", () => {
  const index = withFillers([
    row({ sectionId: "sec-01", citationLabel: "Item 01", sectionContent: "alphaquark stays in the note." }),
  ]);
  for (const name of ["off", "b2", "b3"] as const) {
    const retrieved = collectRecallCandidates({ question: "alphaquark", index, baselineIds: [], selection: recallSelectionFor(name) });
    assert.equal(retrieved.candidates.length, 0);
  }
  const filled = collectRecallCandidates({
    question: "alphaquark",
    index,
    baselineIds: [],
    selection: recallSelectionFor("b1"),
  });
  assert.equal(filled.candidates.some((candidate) => candidate.sectionId === "sec-01"), true);
});

test("merge copies admissions into a new pack and leaves the base pack in place", () => {
  const base = searchResult("s1", "SO 1");
  const extra = searchResult("s2", "SO 2");
  const selection = { finalAuthorities: [base], selectedLabels: ["SO 1"], candidateCount: 1 };
  const merged = mergeRecallAdmissions(selection, [extra, base]);
  assert.deepEqual(selection.finalAuthorities.map((item) => item.sectionId), ["s1"]);
  assert.deepEqual(merged.finalAuthorities.map((item) => item.sectionId), ["s1", "s2"]);
  assert.deepEqual(merged.selectedLabels, ["SO 1", "SO 2"]);
  assert.equal(merged.candidateCount, 2);
});

async function withRecall<T>(name: "b1" | "b2" | "b3" | "off", run: () => Promise<T>): Promise<T> {
  const env = process.env as Record<string, string | undefined>;
  const saved = {
    b1: env.OPEN_ORDER_RECALL_B1,
    b2: env.OPEN_ORDER_RECALL_B2,
    b3: env.OPEN_ORDER_RECALL_B3,
    flag: env.OPEN_ORDER_HYBRID_RETRIEVAL,
    smoke: env.OPEN_ORDER_SMOKE,
    vercel: env.VERCEL_ENV,
    node: env.NODE_ENV,
  };
  delete env.OPEN_ORDER_RECALL_B1;
  delete env.OPEN_ORDER_RECALL_B2;
  delete env.OPEN_ORDER_RECALL_B3;
  if (name !== "off") env[`OPEN_ORDER_RECALL_${name.toUpperCase()}`] = "1";
  env.OPEN_ORDER_HYBRID_RETRIEVAL = "1";
  env.OPEN_ORDER_SMOKE = "1";
  delete env.VERCEL_ENV;
  env.NODE_ENV = "test";
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries({
      OPEN_ORDER_RECALL_B1: saved.b1,
      OPEN_ORDER_RECALL_B2: saved.b2,
      OPEN_ORDER_RECALL_B3: saved.b3,
      OPEN_ORDER_HYBRID_RETRIEVAL: saved.flag,
      OPEN_ORDER_SMOKE: saved.smoke,
      VERCEL_ENV: saved.vercel,
      NODE_ENV: saved.node,
    })) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
  }
}

test("selector B1 copies a hybrid admission into the pack and refills an empty baseline", async () => {
  const extra = authority("SO 99", "s99");
  const so1 = authority("SO 1", "s1");
  const onlyExtra = answerDraft([["Bottom line:", [`${ROUTE_QUOTE} [SO 99]`]]]);
  const both = answerDraft([["Bottom line:", [`${ROUTE_QUOTE} [SO 1] ${ROUTE_QUOTE} [SO 99]`]]]);
  let runs = 0;
  const route = (request: NextRequest, deps?: Parameters<typeof runAnswerRoute>[1]) => runAnswerRoute(request, {
    ...deps,
    loadHybridCorpusIndex: async () => buildCorpusIndex([]),
    runHybridRetrieval: async () => {
      runs += 1;
      return {
        authorities: [so1, extra],
        newAdmissions: [extra],
        report: {
          clearedFloor: true, queryCount: 1, hybridCount: 1, citationCount: 0, candidateCount: 1,
          verifyCalls: 1, admittedCount: 1, skippedReason: null, verifyStatus: "completed", candidateLabels: ["SO 99"], admittedLabels: ["SO 99"],
          outcomes: [],
        },
      };
    },
  });
  const labels = (result: AskResult) => ((result.done.authorities ?? []) as Array<{ citationLabel?: string }>).map((item) => item.citationLabel);
  const ask = (input: { draft: string; authorities: ProceduralSearchResult[]; selected: ProceduralSearchResult[]; incident: boolean }) => askRoute({
    draft: input.draft,
    question: NEUTRAL_QUESTION,
    authorities: input.authorities,
    selected: input.selected,
    incident: input.incident,
    adjudicatorSelects: ["SO 1", "SO 99"],
    route,
  });
  await withRecall("off", async () => {
    runs = 0;
    const empty = await ask({ draft: onlyExtra, authorities: [], selected: [], incident: false });
    assert.equal(runs, 0);
    assert.equal(labels(empty).includes("SO 99"), false);
    const filled = await ask({ draft: both, authorities: [so1, extra], selected: [so1], incident: true });
    assert.equal(runs, 1);
    assert.equal(labels(filled).includes("SO 99"), false);
  });
  await withRecall("b1", async () => {
    runs = 0;
    const empty = await ask({ draft: onlyExtra, authorities: [], selected: [], incident: false });
    assert.equal(runs, 1);
    assert.equal(labels(empty).includes("SO 99"), true);
    const filled = await ask({ draft: both, authorities: [so1, extra], selected: [so1], incident: true });
    assert.equal(labels(filled).includes("SO 99"), true);
  });
});

test("the harness reports content-free counts and spends no model calls", () => {
  const reports = (["off", "b1", "b2", "b3"] as const).map((selector) => runRecallHarness(selector));
  const byName = new Map(reports.map((report) => [report.selector, report]));
  const grid = (name: "off" | "b1" | "b2" | "b3") => byName.get(name)?.corpora.find((corpus) => corpus.corpus === "synthetic_grid");
  const off = grid("off");
  const b1 = grid("b1");
  const b2 = grid("b2");
  const b3 = grid("b3");
  assert.ok(off && b1 && b2 && b3);
  assert.equal(off.questions, syntheticRecallCases().length);
  assert.equal(off.inCands, 1);
  assert.equal(b1.inCands, 2);
  assert.equal(b2.inCands, 2);
  assert.equal(b3.inCands, 3);
  assert.equal(off.relatedNotGoverning, 0);
  assert.equal(b1.relatedNotGoverning, 1);
  assert.equal(b2.relatedNotGoverning, 1);
  assert.equal(b3.relatedNotGoverning, 1);
  assert.equal(b3.candidateSetSizeMax, 18);
  assert.equal(off.candidateSetSizeMax, 12);
  for (const report of reports) {
    assert.equal(report.modelCalls, 0);
    assert.equal(report.verifyCallCap, 1);
    const encoded = JSON.stringify(report);
    assert.equal(encoded.includes("violetquill"), false);
    assert.equal(encoded.includes("?"), false);
    assert.equal(encoded.includes("closure"), false);
  }
  assert.equal(byName.get("b2")?.extraModelCallsPerQuestion, 0);
  assert.equal(byName.get("b3")?.extraModelCallsPerQuestion, 0);
  assert.equal(byName.get("b1")?.extraModelCallsPerQuestion, 1);
  assert.equal(byName.get("off")?.extraModelCallsPerQuestion, 0);
  const orders = (name: "off" | "b1" | "b2" | "b3") => byName.get(name)?.corpora.find((corpus) => corpus.corpus === "standing_orders");
  const rulings = (name: "off" | "b1" | "b2" | "b3") => byName.get(name)?.corpora.find((corpus) => corpus.corpus === "speakers_rulings");
  assert.equal(orders("off")?.sections, 561);
  assert.equal(orders("off")?.questions, 48);
  assert.equal(orders("off")?.inCands, 24);
  assert.equal(orders("b1")?.inCands, 24);
  assert.equal(orders("b2")?.inCands, 48);
  assert.equal(orders("b2")?.relatedNotGoverning, 30);
  assert.equal(orders("b3")?.inCands, 24);
  assert.equal(orders("b3")?.candidateSetSizeMax, 18);
  assert.equal(rulings("off")?.sections, 1);
  assert.equal(rulings("off")?.inCands, 0);
  assert.equal(rulings("b2")?.inCands, 1);
  assert.equal(rulings("b2")?.relatedNotGoverning, 1);
  assert.equal(rulings("b1")?.inCands, 0);
  assert.equal(rulings("b3")?.inCands, 0);
});
