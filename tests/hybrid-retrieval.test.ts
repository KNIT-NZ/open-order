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
import { QUOTE as ROUTE_QUOTE, answerDraft, askRoute, type AskResult } from "./answer-route-harness";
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
  assert.equal(HYBRID_RETRIEVAL_PARAMS.adjacentOrderEdge, true);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.rankCitationNeighborsByBm25, true);
  assert.equal(HYBRID_RETRIEVAL_PARAMS.quoteLengthCapParam, "maxCandidateChars");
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

test("adjacent order links the next standing order and does not bridge a gap", () => {
  const plain = "This synthetic note has no query term in it.";
  const linked = retrieveHybridCandidates({
    question: "alphaquark",
    index: withFillers([
      row({ sectionId: "sec-10", citationLabel: "SO 10", sectionContent: repeat("alphaquark", 4) }),
      row({ sectionId: "sec-10a", citationLabel: "SO 10A", sectionContent: plain }),
      row({ sectionId: "sec-11", citationLabel: "SO 11", sectionContent: plain }),
      row({ sectionId: "sec-12", citationLabel: "SO 12", sectionContent: plain }),
      row({ sectionId: "sec-14", citationLabel: "SO 14", sectionContent: plain }),
    ]),
  });
  assert.deepEqual(linked.citationNeighbors.map((candidate) => candidate.sectionId), ["sec-10a"]);
  const gapped = retrieveHybridCandidates({
    question: "alphaquark",
    index: withFillers([
      row({ sectionId: "sec-10", citationLabel: "SO 10", sectionContent: repeat("alphaquark", 4) }),
      row({ sectionId: "sec-12", citationLabel: "SO 12", sectionContent: plain }),
      row({ sectionId: "sec-14", citationLabel: "SO 14", sectionContent: plain }),
    ]),
  });
  assert.deepEqual(gapped.citationNeighbors.map((candidate) => candidate.sectionId), []);
  const cited = retrieveHybridCandidates({
    question: "alphaquark",
    index: withFillers([
      row({
        sectionId: "sec-note",
        citationLabel: "Item note",
        sectionContent: `${repeat("alphaquark", 3)} Standing Order 14 applies here.`,
      }),
      row({ sectionId: "sec-14", citationLabel: "SO 14", sectionContent: plain }),
    ]),
  });
  assert.deepEqual(cited.citationNeighbors.map((candidate) => candidate.sectionId), ["sec-14"]);
});

test("operative quotes must be verbatim and within the candidate cap", () => {
  const text = "Record  the   tally now. The clerk keeps the roll.";
  assert.equal(verifyOperativeQuote("Record the tally now.", text), true);
  assert.equal(verifyOperativeQuote("The clerk notes the roll.", text), false);
  assert.equal(verifyOperativeQuote("short quote", text), false);
  assert.equal(verifyOperativeQuote("record the tally now.", text), false);
  const long = "b".repeat(1200);
  assert.equal(verifyOperativeQuote(long, long), true);
  assert.equal(verifyOperativeQuote(`${long}b`, `${long}b`), false);
  assert.equal(truncateAtSentenceBoundary("One sentence. Two sentence.", 14), "One sentence.");
});

test("the verify prompt asks for 16 to 400 characters and presents the full section", () => {
  assert.equal(SOURCE_VERIFY_SYSTEM_PROMPT.includes("16 to 400 characters"), true);
  assert.equal(SOURCE_VERIFY_SYSTEM_PROMPT.includes("1200"), false);
  const body = `${"b".repeat(1500)}`;
  const prompt = buildSourceVerifyPrompt("Who keeps the roll?", [{
    id: "sec-01",
    citationLabel: "Item 01",
    heading: "Roll",
    path: ["Synthetic"],
    text: body,
  }]);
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
    baseline: [],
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
  assert.equal(result.authorities.length, 0);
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
    baseline: [],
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
  assert.equal(result.newAdmissions.length, 4);
  assert.deepEqual(result.authorities.map((authority) => authority.sectionId), [
    "sec-b1",
    "sec-b2",
    "sec-seed",
    "sec-n1",
    "sec-n2",
    "sec-n3",
  ]);
  assert.equal(result.report.outcomes.some((outcome) => outcome.reason === "admission_cap"), true);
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
  const retrieved = retrieveHybridCandidates({ question: "alphaquark", index: withFillers(sections, 650) });
  assert.equal(retrieved.clearedFloor, true);
  assert.equal(retrieved.citationNeighbors.length, 1);
  assert.equal(retrieved.hybridCount >= 10, true);
  assert.equal(retrieved.candidates.some((candidate) => candidate.sectionId === "sec-10"), true);
  assert.equal(retrieved.candidates.some((candidate) => candidate.sectionId === "sec-90"), true);
});

test("citation neighbors are ordered by the best query score", () => {
  const plain = "This synthetic note has no query term in it.";
  const ranked = [
    row({
      sectionId: "sec-seed",
      citationLabel: "SO 10",
      heading: "Seed topic",
      sectionContent: `${repeat("brassbound", 80)} see SO 30 see SO 31 see SO 32 see SO 33.`,
    }),
    ...Array.from({ length: 11 }, (_, index) => row({
      sectionId: `sec-h${index + 2}`,
      citationLabel: `Item h${index + 2}`,
      heading: `Holder ${index + 2}`,
      sectionContent: repeat("brassbound", 28 - index),
    })),
    row({
      sectionId: "sec-11",
      citationLabel: "SO 11",
      heading: "Adjacent topic",
      sectionContent: repeat("brassbound", 2),
    }),
    ...[30, 31, 32, 33].map((number) => row({
      sectionId: `sec-${number}`,
      citationLabel: `SO ${number}`,
      heading: `Cited ${number}`,
      sectionContent: plain,
    })),
  ];
  const retrieved = retrieveHybridCandidates({ question: "brassbound", index: withFillers(ranked, 700) });
  assert.deepEqual(retrieved.citationNeighbors.map((candidate) => candidate.sectionId), [
    "sec-11", "sec-30", "sec-31", "sec-32",
  ]);
  assert.equal(retrieved.citationNeighbors.some((candidate) => candidate.sectionId === "sec-33"), false);

  const tied = retrieveHybridCandidates({
    question: "brassbound",
    index: withFillers([
      row({
        sectionId: "sec-50",
        citationLabel: "SO 10",
        heading: "Tie seed",
        sectionContent: `${repeat("brassbound", 8)} see SO 30.`,
      }),
      row({ sectionId: "sec-01", citationLabel: "SO 11", heading: "Adjacent tie", sectionContent: plain }),
      row({ sectionId: "sec-90", citationLabel: "SO 30", heading: "Explicit tie", sectionContent: plain }),
    ]),
  });
  assert.deepEqual(tied.citationNeighbors.map((candidate) => candidate.sectionId), ["sec-90", "sec-01"]);

  const laterSeed = retrieveHybridCandidates({
    question: "brassbound",
    index: withFillers([
      row({
        sectionId: "sec-20",
        citationLabel: "SO 10",
        heading: "Earlier seed",
        sectionContent: `${repeat("brassbound", 24)} see SO 40.`,
      }),
      row({
        sectionId: "sec-21",
        citationLabel: "SO 20",
        heading: "Later seed",
        sectionContent: `${repeat("brassbound", 6)} see SO 41.`,
      }),
      row({ sectionId: "sec-80", citationLabel: "SO 40", heading: "Earlier neighbour", sectionContent: plain }),
      row({ sectionId: "sec-10", citationLabel: "SO 41", heading: "Later neighbour", sectionContent: plain }),
    ]),
  });
  assert.deepEqual(laterSeed.citationNeighbors.map((candidate) => candidate.sectionId), ["sec-80", "sec-10"]);

  const alpha = Array.from({ length: 12 }, (_, index) => row({
    sectionId: `sec-a${index}`,
    citationLabel: index === 0 ? "SR 1/1" : `Item a${index}`,
    heading: `Alpha ${index}`,
    sectionContent: `${repeat("alphaquark", index === 0 ? 400 : 20 - index)}${index === 0 ? " see SR 3/1 see SR 3/2 see SR 4/1 see SR 4/2 see SR 4/3." : ""}`,
  }));
  const beta = Array.from({ length: 12 }, (_, index) => row({
    sectionId: `sec-b${index}`,
    citationLabel: `Item b${index}`,
    heading: `Beta ${index}`,
    sectionContent: repeat("betaquark", 20 - index),
  }));
  const across = retrieveHybridCandidates({
    question: "alphaquark",
    plan: { searchQueries: ["alphaquark", "betaquark"] },
    index: withFillers([
      ...alpha,
      ...beta,
      row({ sectionId: "sec-focus", citationLabel: "SR 3/1", heading: "Focused neighbour", sectionContent: repeat("betaquark", 3) }),
      row({ sectionId: "sec-weak", citationLabel: "SR 3/2", heading: "Weak neighbour", sectionContent: repeat("alphaquark", 1) }),
      row({ sectionId: "sec-z1", citationLabel: "SR 4/1", heading: "Zero one", sectionContent: plain }),
      row({ sectionId: "sec-z2", citationLabel: "SR 4/2", heading: "Zero two", sectionContent: plain }),
      row({ sectionId: "sec-z3", citationLabel: "SR 4/3", heading: "Zero three", sectionContent: plain }),
    ], 700),
  });
  assert.equal(across.citationNeighbors[0]?.sectionId, "sec-focus");
  assert.equal(across.candidates.some((candidate) => candidate.sectionId === "sec-focus"), true);
});

test("the full section text is sent when excerpts are off", async () => {
  const body = `${"b".repeat(1500)} ${QUOTE}`;
  const index = withFillers([
    row({ sectionId: "sec-01", citationLabel: "Item 01", heading: "Tally", sectionContent: `alphaquark ${body}` }),
  ]);
  let prompt = "";
  await runHybridRetrieval({
    question: "alphaquark",
    baseline: [],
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

async function withHybridFlag(value: string | undefined, run: () => Promise<AskResult>): Promise<AskResult> {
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
