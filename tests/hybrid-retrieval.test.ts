// Synthetic hybrid retrieval checks. No stored questions, answers, or scoring sets.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { createHybridAdmissionGuards } from "../lib/ai/hybrid-retrieval-guards";
import { resetHybridCorpusIndexCacheForTest } from "../lib/ai/hybrid-retrieval-db";
import { SOURCE_VERIFY_SYSTEM_PROMPT, buildSourceVerifyPrompt } from "../lib/ai/hybrid-retrieval-prompt";
import {
  HYBRID_RETRIEVAL_PARAMS,
  buildCorpusIndex,
  clearsHybridFloor,
  extractPlannerQueries,
  normalizeWhitespace,
  retrieveHybridCandidates,
  runHybridRetrieval,
  tokenizeCorpusText,
  truncateAtSentenceBoundary,
  verifyOperativeQuote,
  type CorpusIndex,
  type CorpusIndexRow,
} from "../lib/ai/hybrid-retrieval";
import type { ProceduralSearchResult } from "../lib/procedural-search";
import { QUOTE as ROUTE_QUOTE, answerDraft, askRoute, authority, type AskResult } from "./answer-route-harness";
import { runAnswerRoute } from "../lib/open-order/answer-route";

const QUOTE = "The clerk may record the tally when the roll is called.";

function row(input: {
  sectionId: string;
  citationLabel: string;
  heading?: string | null;
  path?: string[];
  sectionContent: string;
}): CorpusIndexRow {
  return {
    sectionId: input.sectionId,
    sectionKey: input.sectionId,
    citationLabel: input.citationLabel,
    heading: input.heading ?? "Synthetic note",
    path: input.path ?? ["Synthetic"],
    documentSlug: "synthetic-orders",
    documentTitle: "Synthetic Orders",
    documentCorpus: "standing_orders",
    sourceUrl: null,
    sourceAnchor: null,
    sectionContent: input.sectionContent,
  };
}

function repeat(word: string, count: number): string {
  return Array.from({ length: count }, () => word).join(" ");
}

function withFillers(rows: CorpusIndexRow[], fillerCount = 400): CorpusIndex {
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

function ids(result: { candidates: Array<{ sectionId: string }> }): string[] {
  return result.candidates.map((candidate) => candidate.sectionId);
}

test("frozen retrieval parameters keep the measured caps", () => {
  assert.equal(HYBRID_RETRIEVAL_PARAMS.schemaVersion, 1);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.minTokenLen, 2);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.headingWeight, 2);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.pathWeight, 1.5);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.bodyWeight, 1);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.bm25K1, 1.2);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.bm25B, 0.75);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.minMatchedIdf, 4.811);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.minIdfCoverage, 0.2);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.highIdfFloorBypass, 14);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxPlannerQueries, 8);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.perQueryTopN, 12);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.citationSeedCount, 6);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxCitationNeighborsPerSeed, 4);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxCitationAdded, 4);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxVerifyCandidates, 12);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxCandidateChars, 1200);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.minQuoteChars, 16);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxQuoteChars, 400);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxNewAdmissions, 4);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxExtraRequests, 1);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.verifyTemperature, 0);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.verifyTimeoutMs, 30000);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.minDeadlineReserveMs, 5000);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.perHeadingCap, 3);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.perQuerySeedQuota, 2);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.adjacentOrderEdge, false);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.rankCitationNeighborsByBm25, true);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.quoteLengthCapParam, "maxQuoteChars");
  assert.equal(HYBRID_RETRIEVAL_PARAMS.maxQuoteChars, 400);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.excerptCandidates, false);
});

test("planner queries keep the extraction order, dedupe, and cap", () => {
  const queries = extractPlannerQueries("raw question text alpha", {
    searchQueries: ["one query alpha", "two query beta", "three query gamma", "four query delta"],
    salientTerms: ["termone", "termtwo", "termthree", "termfour", "termfive"],
    situation: {
      action: "record the tally",
      decisionQuestion: "may the clerk record it",
      evidenceQueries: ["evidence one", "evidence two", "evidence three"],
    },
  });
  assert.deepEqual(queries, [
    "one query alpha",
    "two query beta",
    "three query gamma",
    "termone termtwo termthree termfour",
    "record the tally",
    "may the clerk record it",
    "evidence one",
    "evidence two",
  ]);
  const deduped = extractPlannerQueries("alphaquark", { searchQueries: ["alphaquark", "betaquark"] });
  assert.deepEqual(deduped, ["alphaquark", "betaquark"]);
});

test("a heading contributes at most three candidates", () => {
  const shared = "Shared topic";
  const built = [
    ["sec-h1", 10],
    ["sec-h2", 9],
    ["sec-h3", 8],
    ["sec-h4", 7],
    ["sec-h5", 6],
  ].map(([sectionId, count]) => row({
    sectionId: String(sectionId),
    citationLabel: `Item ${sectionId}`,
    heading: shared,
    sectionContent: repeat("alphaquark", Number(count)),
  }));
  built.push(row({
    sectionId: "sec-o1",
    citationLabel: "Item o1",
    heading: "Other topic one",
    sectionContent: repeat("alphaquark", 5),
  }));
  built.push(row({
    sectionId: "sec-o2",
    citationLabel: "Item o2",
    heading: "Other topic two",
    sectionContent: repeat("alphaquark", 4),
  }));
  const retrieved = retrieveHybridCandidates({
    question: "alphaquark",
    index: withFillers(built),
  });
  assert.equal(retrieved.clearedFloor, true);
  assert.deepEqual(ids(retrieved), ["sec-h1", "sec-h2", "sec-h3", "sec-o1", "sec-o2"]);
  const sharedCount = retrieved.candidates.filter((candidate) => candidate.heading === shared).length;
  assert.equal(sharedCount, 3);
});

test("each query seeds two candidates before the round robin fill", () => {
  const section = (sectionId: string, term: string, count: number) => row({
    sectionId,
    citationLabel: `Item ${sectionId}`,
    heading: sectionId,
    sectionContent: repeat(term, count),
  });
  const retrieved = retrieveHybridCandidates({
    question: "alphaquark",
    plan: { searchQueries: ["alphaquark", "betaquark"] },
    index: withFillers([
      section("sec-a1", "alphaquark", 9),
      section("sec-a2", "alphaquark", 6),
      section("sec-a3", "alphaquark", 3),
      section("sec-b1", "betaquark", 8),
      section("sec-b2", "betaquark", 5),
      section("sec-b3", "betaquark", 2),
    ]),
  });
  assert.equal(retrieved.seedKept, 4);
  assert.deepEqual(ids(retrieved), ["sec-a1", "sec-b1", "sec-a2", "sec-b2", "sec-a3", "sec-b3"]);
});

test("citation edges are directed, adjacency is off, and a ruling needs its prefix", () => {
  const directed = buildCorpusIndex([
    row({ sectionId: "sec-a", citationLabel: "Item A", sectionContent: "see SR 12/3 and Standing Order 14." }),
    row({ sectionId: "sec-sr", citationLabel: "SR 12/3", sectionContent: "The ruling explains the order." }),
    row({ sectionId: "sec-so", citationLabel: "SO 14", sectionContent: "The order stands as written." }),
    row({ sectionId: "sec-bare", citationLabel: "SR 9/1", sectionContent: "The ratio 9/1 is not a citation." }),
    row({ sectionId: "sec-named", citationLabel: "Item named", sectionContent: "See Speakers' Rulings 8/2 for the explanation." }),
    row({ sectionId: "sec-82", citationLabel: "SR 8/2", sectionContent: "The explanation is short." }),
  ]);
  assert.deepEqual(directed.byId.get("sec-a")?.explicitNeighborIds, ["sec-sr", "sec-so"]);
  assert.deepEqual(directed.byId.get("sec-sr")?.explicitNeighborIds, []);
  assert.deepEqual(directed.byId.get("sec-so")?.explicitNeighborIds, []);
  assert.deepEqual(directed.byId.get("sec-bare")?.explicitNeighborIds, []);
  assert.deepEqual(directed.byId.get("sec-named")?.explicitNeighborIds, ["sec-82"]);
  const cross = buildCorpusIndex([
    row({
      sectionId: "sec-page",
      citationLabel: "Item page",
      sectionContent: "The paper cites 12/3 without naming the rulings series.",
    }),
    row({
      sectionId: "sec-ruling",
      citationLabel: "SR 12/3",
      sectionContent: "This ruling stands in a different unit from the reference.",
    }),
  ]);
  assert.deepEqual(cross.byId.get("sec-page")?.explicitNeighborIds, []);
  assert.equal(cross.byId.get("sec-page")?.explicitNeighborIds.includes("sec-ruling"), false);
  assert.deepEqual(cross.byId.get("sec-ruling")?.explicitNeighborIds, []);
  const orders = [
    row({ sectionId: "sec-10", citationLabel: "SO 10", sectionContent: "alphaquark stands here." }),
    row({ sectionId: "sec-10a", citationLabel: "SO 10A", sectionContent: "The lettered order sits beside it." }),
    row({ sectionId: "sec-11", citationLabel: "SO 11", sectionContent: "The next order follows." }),
    row({ sectionId: "sec-12", citationLabel: "SO 12", sectionContent: "Another order follows." }),
    row({ sectionId: "sec-14", citationLabel: "SO 14", sectionContent: "A later order is separate." }),
  ];
  const off = buildCorpusIndex(orders);
  assert.deepEqual(off.byId.get("sec-10")?.adjacentNeighborIds, []);
  const on = buildCorpusIndex(orders, { ...HYBRID_RETRIEVAL_PARAMS, adjacentOrderEdge: true });
  assert.deepEqual(on.byId.get("sec-10")?.adjacentNeighborIds, ["sec-10a"]);
  assert.equal(on.byId.get("sec-10")?.adjacentNeighborIds.includes("sec-11"), false);
  assert.deepEqual(on.byId.get("sec-12")?.adjacentNeighborIds, ["sec-11"]);
  assert.equal(on.byId.get("sec-12")?.adjacentNeighborIds.includes("sec-14"), false);
});

test("operative quotes must be verbatim and within the candidate cap", () => {
  const text = "Record  the   tally now. The clerk keeps the roll.";
  assert.equal(verifyOperativeQuote("Record the tally now.", text), true);
  assert.equal(verifyOperativeQuote("The clerk notes the roll.", text), false);
  assert.equal(verifyOperativeQuote("short quote", text), false);
  assert.equal(verifyOperativeQuote("record the tally now.", text), false);
  const capped = "b".repeat(400);
  assert.equal(verifyOperativeQuote(capped, capped), true);
  assert.equal(verifyOperativeQuote(`${capped}b`, `${capped}b`), false);
  assert.equal(truncateAtSentenceBoundary("One sentence. Two sentence.", 14), "One sentence.");
});

test("the verify prompt asks for 16 to 400 characters and presents the full section", () => {
  assert.equal(SOURCE_VERIFY_SYSTEM_PROMPT.includes("16 to 400 characters"), true);
  assert.equal(SOURCE_VERIFY_SYSTEM_PROMPT.includes("1200"), false);
  assert.equal(SOURCE_VERIFY_SYSTEM_PROMPT.includes("Standing Orders bind"), true);
  assert.equal(SOURCE_VERIFY_SYSTEM_PROMPT.includes("Speakers' Rulings interpret"), true);
  assert.equal(SOURCE_VERIFY_SYSTEM_PROMPT.includes("Keep every qualifier"), true);
  const body = `${"b".repeat(1500)}`;
  const prompt = buildSourceVerifyPrompt("Who keeps the roll?", [{
    id: "sec-01",
    citationLabel: "Item 01",
    documentCorpus: "standing_orders",
    retrievalOrigin: "seed",
    heading: "Roll",
    path: ["Synthetic"],
    text: body,
  }]);
  assert.equal(prompt.includes("documentCorpus: standing_orders"), true);
  assert.equal(prompt.includes("retrievalOrigin: seed"), true);
  assert.equal(prompt.includes(body), true);
  assert.equal(prompt.includes("Who keeps the roll?"), true);
  assert.equal(normalizeWhitespace(prompt).includes("sec-01"), true);
});

test("a non procedural forum check admits nothing", async () => {
  let calls = 0;
  const index = withFillers([
    row({ sectionId: "sec-01", citationLabel: "Item 01", heading: "Tally", sectionContent: `alphaquark ${QUOTE}` }),
  ]);
  const result = await runHybridRetrieval({
    question: "alphaquark",
    baseline: [searchResult("sec-base", "Item base")],
    index,
    guards: createHybridAdmissionGuards("What tally is recorded?"),
    callModel: async () => {
      calls += 1;
      return {
        forumCheck: "other_body",
        forumMismatchReason: "different forum",
        assessments: [{
          id: "sec-01",
          operativeRuleQuote: QUOTE,
          actorInRule: null,
          actionInRule: null,
          forumInRule: null,
          governsDirectly: true,
          scopeMismatchReason: null,
        }],
      };
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.newAdmissions.length, 0);
  assert.deepEqual(result.authorities.map((authority) => authority.sectionId), ["sec-base"]);
  assert.deepEqual(result.report.outcomes.map((outcome) => outcome.reason), ["forum"]);
});

test("the verify call is skipped when the remaining budget is under five seconds", async () => {
  let calls = 0;
  const index = withFillers([
    row({ sectionId: "sec-01", citationLabel: "Item 01", heading: "Tally", sectionContent: `alphaquark ${QUOTE}` }),
  ]);
  const now = () => 10_000;
  const run = (deadlineAt: number) => runHybridRetrieval({
    question: "alphaquark",
    baseline: [searchResult("sec-base", "Item base")],
    index,
    deadlineAt,
    now,
    guards: () => null,
    callModel: async () => {
      calls += 1;
      return { forumCheck: "parliamentary_procedure", forumMismatchReason: null, assessments: [] };
    },
  });
  const skipped = await run(10_000 + 4999);
  assert.equal(calls, 0);
  assert.equal(skipped.report.skippedReason, "deadline");
  assert.equal(skipped.newAdmissions.length, 0);
  const allowed = await run(10_000 + 5000);
  assert.equal(calls, 1);
  assert.equal(allowed.report.skippedReason, null);
  assert.equal(allowed.report.verifyCalls, 1);
});

test("one verify call admits at most four new authorities and keeps baseline order", async () => {
  const sentence = (name: string) => `The clerk may record the ${name} when the roll is called.`;
  const neighbors = ["2/1", "2/2", "2/3", "2/4", "2/5"].map((label, index) => row({
    sectionId: `sec-n${index + 1}`,
    citationLabel: `SR ${label}`,
    heading: `Neighbor ${index + 1}`,
    sectionContent: sentence(`item${index + 1}`),
  }));
  const index = withFillers([
    row({
      sectionId: "sec-seed",
      citationLabel: "SR 1/1",
      heading: "Tally",
      sectionContent: `alphaquark see SR 2/1 see SR 2/2 see SR 2/3 see SR 2/4 see SR 2/5. ${QUOTE}`,
    }),
    ...neighbors,
  ]);
  let calls = 0;
  const baseline = [searchResult("sec-b1", "Item B1"), searchResult("sec-b2", "Item B2")];
  const result = await runHybridRetrieval({
    question: "alphaquark",
    baseline,
    index,
    guards: createHybridAdmissionGuards("What tally is recorded?"),
    callModel: async (request) => {
      calls += 1;
      assert.equal(request.task, "source.verify");
      assert.equal(request.temperature, 0);
      assert.equal(request.prompt.includes("retrievalOrigin: seed"), true);
      assert.equal(request.prompt.includes("documentCorpus: standing_orders"), true);
      assert.equal(request.prompt.includes("b".repeat(20)), false);
      const assessments = [
        { id: "sec-seed", quote: QUOTE },
        ...neighbors.slice(0, 4).map((neighbor, index) => ({ id: neighbor.sectionId, quote: sentence(`item${index + 1}`) })),
      ];
      return {
        forumCheck: "parliamentary_procedure",
        forumMismatchReason: null,
        assessments: assessments.map((item) => ({
          id: item.id,
          operativeRuleQuote: item.quote,
          actorInRule: "clerk",
          actionInRule: "record",
          forumInRule: "chamber",
          governsDirectly: true,
          scopeMismatchReason: null,
        })),
      };
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.report.verifyCalls, 1);
  assert.deepEqual(result.newAdmissions.map((authority) => authority.sectionId), ["sec-seed"]);
  assert.deepEqual(result.authorities.map((authority) => authority.sectionId), ["sec-b1", "sec-b2", "sec-seed"]);
  assert.equal(result.report.outcomes.some((outcome) => outcome.reason === "non_seed"), false);
  assert.deepEqual(baseline.map((authority) => authority.sectionId), ["sec-b1", "sec-b2"]);
});

test("scope and office guards reject a source before admission", () => {
  const homonym = searchResult("sec-01", "Item 01", "The member may suspend the sitting when the clerk records the call.");
  homonym.heading = "Suspending a debate";
  const guard = createHybridAdmissionGuards("Who may suspend the sitting?");
  assert.equal(guard(homonym), "scope:procedure-homonym");
  const benign = searchResult("sec-02", "Item 02", QUOTE);
  benign.heading = "Tally";
  assert.equal(createHybridAdmissionGuards("What tally is recorded?")(benign), null);
});

test("a rare term match clears the floor when coverage is below the ratio", () => {
  const matched = ["zephyrwick", "quorntail", "blimshaw"];
  const unmatched = [
    "cinderplow", "waxmallow", "flintgrove", "nimbuskey", "tornhollow", "velvetarc", "copperlane",
    "brindlefox", "yarrowmint", "spindleoak", "marlowick", "pebbledune", "ambercoil",
  ];
  const highQuery = [...matched, ...unmatched].join(" ");
  assert.equal(tokenizeCorpusText(highQuery).length, 16);
  const high = retrieveHybridCandidates({
    question: highQuery,
    index: withFillers([
      row({
        sectionId: "sec-gov",
        citationLabel: "Item gov",
        heading: "Governing note",
        sectionContent: `${matched.join(" ")} ${QUOTE}`,
      }),
    ], 119),
  });
  const governing = high.candidates.find((candidate) => candidate.sectionId === "sec-gov");
  assert.equal(high.clearedFloor, true);
  assert.ok(governing);
  assert.equal(governing.matchedIdf >= 14, true);
  assert.equal(governing.idfCoverage < 0.2, true);

  const lowTokens = ["clerkship", ...unmatched, "glintbark", "mossridge"];
  assert.equal(lowTokens.length, 16);
  const lowRows = [
    row({
      sectionId: "sec-low",
      citationLabel: "Item low",
      heading: "Common note",
      sectionContent: `clerkship ${QUOTE}`,
    }),
    ...Array.from({ length: 119 }, (_, index) => row({
      sectionId: `low-fill-${index}`,
      citationLabel: `Note L${index}`,
      heading: `Low filler ${index}`,
      sectionContent: `clerkship filleritem${index} remains unused in this synthetic note.`,
    })),
  ];
  const low = retrieveHybridCandidates({ question: lowTokens.join(" "), index: buildCorpusIndex(lowRows) });
  const weak = low.candidates.find((candidate) => candidate.sectionId === "sec-low");
  assert.equal(low.clearedFloor, false);
  assert.equal(weak, undefined);
});

test("a tenth ranked section fills a slot the citation list does not use", () => {
  const sections = Array.from({ length: 12 }, (_, index) => {
    const number = index + 1;
    const sectionId = `sec-${String(number).padStart(2, "0")}`;
    return row({
      sectionId,
      citationLabel: `SO ${number}`,
      heading: `Topic ${number}`,
      sectionContent: `${repeat("alphaquark", number === 1 ? 80 : 40 - number)}${number === 1 ? " see SO 90." : ""}`,
    });
  });
  sections.push(row({
    sectionId: "sec-90",
    citationLabel: "SO 90",
    heading: "Outside topic",
    sectionContent: "This synthetic note has no query term in it.",
  }));
  const index = withFillers(sections, 650);
  const retrieved = retrieveHybridCandidates({ question: "alphaquark", index });
  assert.equal(retrieved.clearedFloor, true);
  assert.equal(index.byId.get("sec-01")?.explicitNeighborIds.includes("sec-90"), true);
  assert.equal(index.byId.get("sec-90")?.explicitNeighborIds.includes("sec-01"), false);
  assert.equal(retrieved.citationNeighbors.some((candidate) => candidate.sectionId === "sec-90"), false);
  assert.equal(retrieved.hybridCount >= 10, true);
  assert.equal(retrieved.candidates.some((candidate) => candidate.sectionId === "sec-10"), true);
});

test("ranked neighbours keep the floor, the per-seed cap and the heading cap", () => {
  const seeds = Array.from({ length: 12 }, (_, index) => row({
    sectionId: `sec-s${index}`,
    citationLabel: index === 0 ? "SO 10" : `Item s${index}`,
    heading: `Seed ${index}`,
    sectionContent: `${repeat("brassbound", index === 0 ? 80 : 30 - index)}${index === 0 ? " see SO 30 see SO 31 see SO 32 see SO 33 see SO 34 see SO 35." : ""}`,
  }));
  const cited = [30, 31, 32, 33, 34, 35].map((number, index) => row({
    sectionId: `sec-${number}`,
    citationLabel: `SO ${number}`,
    heading: number === 35 ? "Shared neighbour" : `Cited ${number}`,
    sectionContent: repeat("brassbound", 6 - index),
  }));
  cited.push(row({
    sectionId: "sec-zero",
    citationLabel: "SO 80",
    heading: "Unmatched",
    sectionContent: "This synthetic note has no query term in it.",
  }));
  const seeded = seeds[0];
  if (!seeded) throw new Error("missing seed");
  seeded.sectionContent += " see SO 80.";
  const retrieved = retrieveHybridCandidates({
    question: "brassbound",
    index: withFillers([...seeds, ...cited], 900),
  });
  const neighborIds = retrieved.citationNeighbors.map((candidate) => candidate.sectionId);
  assert.equal(neighborIds.includes("sec-zero"), false);
  assert.equal(neighborIds.length <= 4, true);
  assert.deepEqual(neighborIds, ["sec-30", "sec-31", "sec-32", "sec-33"]);
  assert.equal(retrieved.citationNeighbors.every((candidate) => candidate.origin === "bm25-neighbour"), true);

  const shared = Array.from({ length: 12 }, (_, index) => row({
    sectionId: `sec-q${index}`,
    citationLabel: index === 0 ? "SO 50" : `Item q${index}`,
    heading: `Quota ${index}`,
    sectionContent: `${repeat("brassbound", index === 0 ? 40 : 20 - index)}${index === 0 ? " see SO 60 see SO 61 see SO 62 see SO 63 see SO 64." : ""}`,
  }));
  const sameHeading = [60, 61, 62, 63, 64].map((number) => row({
    sectionId: `sec-${number}`,
    citationLabel: `SO ${number}`,
    heading: "Same heading",
    sectionContent: repeat("brassbound", 3),
  }));
  const capped = retrieveHybridCandidates({
    question: "brassbound",
    index: withFillers([...shared, ...sameHeading], 900),
  });
  assert.equal(capped.citationNeighbors.length, 3);
  assert.equal(capped.citationNeighbors.every((candidate) => candidate.heading === "Same heading"), true);
});

test("a non-seed unit is not admitted as governing authority", async () => {
  const seeds = Array.from({ length: 12 }, (_, index) => row({
    sectionId: `sec-s${index}`,
    citationLabel: index === 0 ? "SO 10" : `Item s${index}`,
    heading: `Seed ${index}`,
    sectionContent: `${repeat("brassbound", 20 - index)} ${QUOTE}${index === 0 ? " see SO 30." : ""}`,
  }));
  const neighbour = row({
    sectionId: "sec-30",
    citationLabel: "SO 30",
    heading: "Neighbour",
    sectionContent: `brassbound ${QUOTE}`,
  });
  const index = withFillers([...seeds, neighbour], 900);
  let origin = "";
  const result = await runHybridRetrieval({
    question: "brassbound",
    baseline: [searchResult("sec-base", "Item base")],
    index,
    guards: () => null,
    callModel: async (request) => {
      origin = request.prompt.includes("retrievalOrigin: bm25-neighbour") ? "bm25-neighbour" : "";
      return {
        forumCheck: "parliamentary_procedure",
        forumMismatchReason: null,
        assessments: [{
          id: "sec-30",
          operativeRuleQuote: QUOTE,
          actorInRule: "not in the unit",
          actionInRule: "not in the unit",
          forumInRule: "not in the unit",
          governsDirectly: true,
          scopeMismatchReason: null,
        }],
      };
    },
  });
  assert.equal(origin, "bm25-neighbour");
  assert.equal(result.newAdmissions.some((authority) => authority.sectionId === "sec-30"), false);
  assert.equal(result.report.outcomes.find((outcome) => outcome.sectionId === "sec-30")?.reason, "non_seed");
});

test("the full section text is sent when excerpts are off", async () => {
  const body = `${"b".repeat(1500)} ${QUOTE}`;
  const index = withFillers([
    row({ sectionId: "sec-01", citationLabel: "Item 01", heading: "Tally", sectionContent: `alphaquark ${body}` }),
  ]);
  let prompt = "";
  await runHybridRetrieval({
    question: "alphaquark",
    baseline: [searchResult("sec-base", "Item base")],
    index,
    guards: () => null,
    callModel: async (request) => {
      prompt = request.prompt;
      return { forumCheck: "non_procedural", forumMismatchReason: null, assessments: [] };
    },
  });
  assert.equal(prompt.includes("b".repeat(1500)), true);
});

function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === "requestId" || key === "atMs" || key === "latencyMs" || key === "elapsedMs") continue;
    output[key] = scrub(item);
  }
  return output;
}

async function withHybridFlag<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const env = process.env as Record<string, string | undefined>;
  const saved = {
    flag: env.OPEN_ORDER_HYBRID_RETRIEVAL,
    smoke: env.OPEN_ORDER_SMOKE,
    vercel: env.VERCEL_ENV,
    node: env.NODE_ENV,
  };
  if (value === undefined) delete env.OPEN_ORDER_HYBRID_RETRIEVAL;
  else env.OPEN_ORDER_HYBRID_RETRIEVAL = value;
  env.OPEN_ORDER_SMOKE = "1";
  delete env.VERCEL_ENV;
  env.NODE_ENV = "test";
  try {
    return await run();
  } finally {
    if (saved.flag === undefined) delete env.OPEN_ORDER_HYBRID_RETRIEVAL;
    else env.OPEN_ORDER_HYBRID_RETRIEVAL = saved.flag;
    if (saved.smoke === undefined) delete env.OPEN_ORDER_SMOKE;
    else env.OPEN_ORDER_SMOKE = saved.smoke;
    if (saved.vercel === undefined) delete env.VERCEL_ENV;
    else env.VERCEL_ENV = saved.vercel;
    if (saved.node === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = saved.node;
  }
}

test("a single matched term does not use the high idf bypass", () => {
  assert.equal(clearsHybridFloor({ matchedIdf: 14, idfCoverage: 0.05, matchedTerms: 1 }), false);
  assert.equal(clearsHybridFloor({ matchedIdf: 14, idfCoverage: 0.05, matchedTerms: 2 }), true);
  assert.equal(clearsHybridFloor({ matchedIdf: 4.811, idfCoverage: 0.2, matchedTerms: 1 }), true);
  const lone = ["zephyrwick", "cinderplow", "waxmallow", "flintgrove", "nimbuskey", "tornhollow", "velvetarc", "copperlane", "brindlefox", "yarrowmint", "spindleoak", "marlowick", "pebbledune", "ambercoil", "glintbark", "mossridge"];
  assert.equal(lone.length, 16);
  const retrieved = retrieveHybridCandidates({
    question: lone.join(" "),
    index: withFillers([
      row({ sectionId: "sec-one", citationLabel: "Item one", heading: "One term", sectionContent: `zephyrwick ${QUOTE}` }),
    ], 119),
  });
  assert.equal(retrieved.clearedFloor, false);
  assert.equal(retrieved.candidates.length, 0);
});

test("a malformed or duplicate verify response admits nothing", async () => {
  const index = withFillers([
    row({ sectionId: "sec-01", citationLabel: "Item 01", heading: "Tally", sectionContent: `alphaquark ${QUOTE}` }),
  ]);
  const baseline = [searchResult("sec-base", "Item base")];
  const run = (payload: unknown) => runHybridRetrieval({
    question: "alphaquark",
    baseline,
    index,
    guards: () => null,
    callModel: async () => payload,
  });
  const duplicate = await run({
    forumCheck: "parliamentary_procedure",
    forumMismatchReason: null,
    assessments: [
      { id: "sec-01", operativeRuleQuote: QUOTE, governsDirectly: true, scopeMismatchReason: null, actorInRule: "clerk" },
      { id: "sec-01", operativeRuleQuote: QUOTE, governsDirectly: true, scopeMismatchReason: null },
    ],
  });
  assert.equal(duplicate.newAdmissions.length, 0);
  assert.equal(duplicate.report.outcomes[0]?.reason, "verify_parse");
  const malformed = await run({
    forumCheck: "parliamentary_procedure",
    forumMismatchReason: null,
    assessments: [{ id: "sec-01", operativeRuleQuote: QUOTE, governsDirectly: "yes" }],
  });
  assert.equal(malformed.newAdmissions.length, 0);
  assert.equal(malformed.report.skippedReason, null);
  assert.equal(malformed.report.outcomes[0]?.reason, "verify_parse");
  const dropped = await run({
    forumCheck: "parliamentary_procedure",
    forumMismatchReason: null,
    assessments: [{
      id: "sec-01",
      operativeRuleQuote: "not the presented sentence",
      actorInRule: "clerk",
      actionInRule: "record",
      forumInRule: "chamber",
      governsDirectly: true,
      scopeMismatchReason: null,
    }],
  });
  assert.equal(dropped.newAdmissions.length, 0);
  const quoteOutcome = dropped.report.outcomes[0] as {
    reason?: string;
    actorInRule?: string | null;
    actionInRule?: string | null;
    forumInRule?: string | null;
  };
  assert.equal(quoteOutcome?.reason, "quote");
  assert.equal(quoteOutcome?.actorInRule ?? null, null);
  assert.equal(quoteOutcome?.actionInRule ?? null, null);
  assert.equal(quoteOutcome?.forumInRule ?? null, null);
  const mixed = await run({
    forumCheck: "parliamentary_procedure",
    forumMismatchReason: null,
    assessments: [
      {
        id: "sec-01",
        operativeRuleQuote: QUOTE,
        governsDirectly: true,
        scopeMismatchReason: null,
        actorInRule: "clerk",
        actionInRule: "record",
        forumInRule: "chamber",
      },
      { id: "sec-02", operativeRuleQuote: QUOTE, actorInRule: "clerk" },
      "not-an-assessment",
    ],
  });
  assert.equal(mixed.newAdmissions.length, 0);
  assert.equal(mixed.report.outcomes[0]?.reason, "verify_parse");
  const mixedOutcome = mixed.report.outcomes[0] as {
    actorInRule?: string | null;
    actionInRule?: string | null;
    forumInRule?: string | null;
  };
  assert.equal(mixedOutcome?.actorInRule ?? null, null);
  assert.equal(mixedOutcome?.actionInRule ?? null, null);
  assert.equal(mixedOutcome?.forumInRule ?? null, null);
});

test("runHybridRetrieval with an empty baseline admits nothing and does not verify", async () => {
  let calls = 0;
  const index = withFillers([
    row({ sectionId: "sec-01", citationLabel: "Item 01", heading: "Tally", sectionContent: `alphaquark ${QUOTE}` }),
  ]);
  const result = await runHybridRetrieval({
    question: "alphaquark",
    baseline: [],
    index,
    guards: () => null,
    callModel: async () => {
      calls += 1;
      return {
        forumCheck: "parliamentary_procedure",
        forumMismatchReason: null,
        assessments: [{
          id: "sec-01",
          operativeRuleQuote: QUOTE,
          governsDirectly: true,
          scopeMismatchReason: null,
          actorInRule: "clerk",
          actionInRule: "record",
          forumInRule: "chamber",
        }],
      };
    },
  });
  assert.equal(calls, 0);
  assert.equal(result.report.verifyCalls, 0);
  assert.deepEqual(result.newAdmissions, []);
  assert.deepEqual(result.authorities, []);
  assert.equal(result.report.admittedCount, 0);
  assert.equal(result.report.skippedReason, "empty_baseline");
  assert.equal(result.report.verifyStatus, "skipped");
});

test("a thrown verify call is a failed attempt and leaves the baseline pack", async () => {
  const index = withFillers([
    row({ sectionId: "sec-01", citationLabel: "Item 01", heading: "Tally", sectionContent: `alphaquark ${QUOTE}` }),
  ]);
  const baseline = [searchResult("sec-base", "Item base")];
  const result = await runHybridRetrieval({
    question: "alphaquark",
    baseline,
    index,
    guards: () => null,
    callModel: async () => {
      throw Object.assign(new Error("synthetic"), { statusCode: 503 });
    },
  });
  assert.equal(result.report.verifyStatus, "failed");
  assert.equal(result.report.verifyCalls, 1);
  assert.equal(result.report.skippedReason, null);
  assert.equal(result.report.admittedCount, 0);
  assert.deepEqual(result.authorities, baseline);
});

test("an empty baseline is not refilled and a hybrid unit stays outside the admitted pack", async () => {
  const draft = answerDraft([["Bottom line:", [`${ROUTE_QUOTE} [SO 1]`]]]);
  const extra = searchResult("sec-99", "SO 99");
  let runs = 0;
  let loads = 0;
  const injecting = (request: NextRequest, deps?: Parameters<typeof runAnswerRoute>[1]) => runAnswerRoute(request, {
    ...deps,
    loadHybridCorpusIndex: async () => {
      loads += 1;
      return buildCorpusIndex([]);
    },
    runHybridRetrieval: async () => {
      runs += 1;
      return {
        authorities: [extra],
        newAdmissions: [extra],
        report: {
          clearedFloor: true, queryCount: 1, hybridCount: 1, citationCount: 0, candidateCount: 1,
          verifyCalls: 1, admittedCount: 1, skippedReason: null, verifyStatus: "completed", candidateLabels: ["SO 99"], admittedLabels: ["SO 99"], outcomes: [],
        },
      };
    },
  });
  const labels = (result: AskResult) => ((result.done.authorities ?? []) as Array<{ citationLabel?: string }>).map((item) => item.citationLabel);
  await withHybridFlag("1", async () => {
    const empty = await askRoute({ draft, authorities: [], selected: [], route: injecting });
    assert.equal(runs, 0);
    assert.equal(loads, 0);
    assert.equal(labels(empty).includes("SO 99"), false);
    const off = await withHybridFlag(undefined, () => askRoute({ draft, authorities: [], selected: [] }));
    assert.deepEqual(labels(empty), labels(off));
    const filled = await askRoute({
      draft,
      authorities: [searchResult("s1", "SO 1"), extra],
      selected: [searchResult("s1", "SO 1")],
      incident: true,
      adjudicatorSelects: ["SO 99"],
      route: injecting,
    });
    assert.equal(runs, 1);
    assert.equal(labels(filled).includes("SO 99"), false);
  });
});

test("a draft citation outside the baseline is not code-admitted", async () => {
  const so1 = authority("SO 1", "s1");
  const so99 = authority("SO 99", "s99");
  const draft = answerDraft([["Bottom line:", [`${ROUTE_QUOTE} [SO 1] ${ROUTE_QUOTE} [SO 99]`]]]);
  const route = (request: NextRequest, deps?: Parameters<typeof runAnswerRoute>[1]) => runAnswerRoute(request, {
    ...deps,
    loadHybridCorpusIndex: async () => buildCorpusIndex([]),
    runHybridRetrieval: async () => ({
      authorities: [so1, so99],
      newAdmissions: [so99],
      report: {
        clearedFloor: true, queryCount: 1, hybridCount: 1, citationCount: 0, candidateCount: 1,
        verifyCalls: 1, admittedCount: 1, skippedReason: null, verifyStatus: "completed", candidateLabels: ["SO 99"], admittedLabels: ["SO 99"],
        outcomes: [],
      },
    }),
  });
  const result = await withHybridFlag("1", () => askRoute({
    draft,
    authorities: [so1, so99],
    selected: [so1],
    incident: true,
    adjudicatorSelects: ["SO 1", "SO 99"],
    route,
  }));
  const labels = ((result.done.authorities ?? []) as Array<{ citationLabel?: string }>).map((item) => item.citationLabel);
  assert.equal(labels.includes("SO 99"), false);
  assert.equal(String(result.done.answerText ?? "").includes("[SO 99]"), false);
  assert.equal(result.serverAnswerText?.includes("[SO 99]") === true && result.done.abstained === false, false);
});

test("flag off does not load or run hybrid retrieval and keeps the baseline diagnostics", async () => {
  resetHybridCorpusIndexCacheForTest();
  let loads = 0;
  const loadHybridCorpusIndex = async () => {
    loads += 1;
    return buildCorpusIndex([]);
  };
  const route = (request: NextRequest, deps?: Parameters<typeof runAnswerRoute>[1]) => runAnswerRoute(request, {
    ...deps,
    loadHybridCorpusIndex,
  });
  const draft = answerDraft([["Bottom line:", [`${ROUTE_QUOTE} [SO 1]`]]]);
  const baseline = await withHybridFlag(undefined, () => askRoute({ draft }));
  const unset = await withHybridFlag(undefined, () => askRoute({ draft, route }));
  const disabled = await withHybridFlag("0", () => askRoute({ draft, route }));
  assert.equal(loads, 0);
  assert.deepEqual(scrub(unset.done), scrub(baseline.done));
  assert.deepEqual(scrub(disabled.done), scrub(baseline.done));
  assert.deepEqual(scrub(unset.serverDiagnostics), scrub(baseline.serverDiagnostics));
  assert.deepEqual(scrub(disabled.serverDiagnostics), scrub(baseline.serverDiagnostics));
  const smoke = unset.done.smoke as Record<string, unknown>;
  assert.deepEqual(Object.keys(smoke).sort(), ["claimCheckTrace", "claimRemovalCounts", "officeFiltered", "selectedLabels"]);
  assert.equal(JSON.stringify(unset.serverDiagnostics).includes("hybridRetrieval"), false);
  assert.equal(JSON.stringify(disabled.done).includes("hybridRetrieval"), false);
  const selected = (unset.serverDiagnostics as { selectorSummary?: { selectedLabels?: string[] } } | null)?.selectorSummary?.selectedLabels;
  const baselineSelected = (baseline.serverDiagnostics as { selectorSummary?: { selectedLabels?: string[] } } | null)?.selectorSummary?.selectedLabels;
  assert.deepEqual(selected, baselineSelected);
});
