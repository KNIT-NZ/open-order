import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import type { ProceduralSearchResult } from "../lib/procedural-search";

function source(label: string, content: string, corpus: "standing_orders" | "speakers_rulings" = "standing_orders"): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading: label,
    path: ["Chapter"], pathText: "Chapter", documentSlug: corpus, documentTitle: corpus,
    documentCorpus: corpus, sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: content,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

const PACK = [
  source("SO 3", "The House sits."),
  source("SO 4", "The House sits."),
  source("SO 5", "The House sits."),
  source("SO 6", "The House sits."),
  source("SO 1", "Standing Orders 1 and 2 apply to the House."),
  source("SO 2", "Standing Orders 1 and 2 apply to the House."),
  source("SO 12", "The House may sit under SO 12."),
  source("SO 55", "(1) first\n(2) second duty of the Speaker in the House\n(3) third\n(4) fourth"),
  source("SO 55(2)", "second duty of the Speaker in the House"),
  source("SO 39", "SO 39 governs the House."),
  source("2/9", "Speakers' ruling 2/9 lets the House sit.", "speakers_rulings"),
  source("2/10", "The Speaker rules on the point.", "speakers_rulings"),
];

const FORBIDDEN = ["[SO 12]", "[SO 55]", "[SO 55(2)]", "[2/9]", "[2/10]"];

async function ask(line: string, authorities: ProceduralSearchResult[] = PACK) {
  const draft = `Bottom line:\n${line}\n\nSettlement: supported`;
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const value = {
        intent: "explain_rule", preferredCorpus: null, searchQueries: ["sitting"],
        salientTerms: ["house"], notes: "synthetic",
        situation: {
          kind: "procedure", actor: "member", setting: "the House", action: "sit",
          affectedPerson: "", proceduralMoment: "debate", decisionQuestion: "May the House sit?",
          materialFacts: [], verb: "sit", object: "House",
        },
      };
      request.validate?.(value);
      return value as T;
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) return { bottomLine: "" } as T;
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      return { selected: [], remainingUncertainties: [], explanation: "none" } as T;
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    const value = {
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    };
    request.validate?.(value);
    return value as T;
  };
  const streamText = async (_request: AiStreamTextRequest): Promise<string> => draft;
  const response = await runAnswerRoute(
    new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: "May the House sit?" }) }),
    {
      generateJson,
      streamText,
      loadHeadings: async () => [],
      loadEditionFacts: async () => ({ ok: false, reason: "query_failed" }),
      searchProceduralAuthorities: async () => ({
        query: "sitting", corpus: "standing_orders", limit: 10, offset: 0, total: authorities.length,
        hasMore: false, results: authorities,
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: authorities,
        prePruneLabels: [], selectedLabels: authorities.map((item) => item.citationLabel),
        prunedRedundant: [], minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: authorities.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const text = await response.text();
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event === "done" && data.length > 0) return JSON.parse(data.join("\n")) as Record<string, unknown>;
  }
  throw new Error("no done event");
}

test("ATN-1 a mismatched prose mention is not given a bracket and is not supported", async () => {
  const triggers = [
    "The House may sit under SO 12 /9.",
    "The House may sit under SO 12\u20449.",
    "The House may sit under SO 12(3).",
    "The House may sit under SO 2/9.",
    "The House may sit under SO 55(2)-.",
    "The House may sit under SO 55(2) to.",
    "The House may sit under SO 55(2)\u2013(4).",
    "The House may sit under SO 12.9.",
  ];
  for (const line of triggers) {
    const done = await ask(line);
    const answer = String(done.answerText);
    assert.notEqual(done.answerState, "supported", line);
    assert.equal(answer.includes(line), false, line);
    for (const bracket of FORBIDDEN) assert.equal(answer.includes(bracket), false, `${line} ${bracket}`);
  }
});

test("ATN-1 a literal placeholder does not gain an admitted bracket", async () => {
  const done = await ask("The House may sit under SO 12. [citation not verified]");
  const answer = String(done.answerText);
  assert.notEqual(done.answerState, "supported");
  assert.equal(answer.includes("[SO 12]"), false);
  assert.equal(/\[citation not verified\][^\n]*\[SO 12\]/.test(answer), false);
});

test("ATN-1 an ungrounded mention blocks only the label it could be", async () => {
  for (const line of [
    "The House may sit under SO 12 / SO 13.",
    "The House may sit under SO 12 and SO 2/9.",
  ]) {
    const done = await ask(line);
    const answer = String(done.answerText);
    assert.match(answer, /\[SO 12\]/, line);
    assert.match(answer, /\[citation not verified\]/, line);
    assert.equal(answer.includes("[SO 13]"), false, line);
    assert.equal(answer.includes("[2/9]"), false, line);
  }
});

test("ATN-T9 a ruling date does not block the grounded standing order", async () => {
  const done = await ask("Speakers' ruling 2/10/2026 applied and SO 39 governs.");
  const answer = String(done.answerText);
  assert.match(answer, /A provision \[citation not verified\] applied and SO 39 governs\. \[SO 39\]/);
  assert.equal(answer.includes("[2/10]"), false);
});

test("ATN-1-RANGE an admitted range is attached as written and a partial range is withheld", async () => {
  const admitted = Array.from({ length: 8 }, (_, index) => source(`SO ${124 + index}`, "The standing order applies."));
  const kept = await ask("Standing Orders 124 to 131 apply.", admitted);
  const keptLine = String(kept.answerText).match(/Bottom line:\n([^\n]*)/)?.[1] ?? "";
  assert.equal(keptLine, "Standing Orders 124 to 131 apply. [Standing Orders 124 to 131]");
  const partial = await ask("Standing Orders 124 to 131 apply.", [source("SO 124", "The standing order applies.")]);
  assert.equal(partial.answerState, "not_answered");
  assert.equal(String(partial.answerText).includes("Standing Orders 124 to 131 apply."), false);
});

test("ATN-1 a year in the end-pin slot does not attach the start pin", async () => {
  for (const form of [
    "under SO 55(2)-(2026).",
    "under SO 55(2)\u2013(2026).",
    "under SO 55(2) to (2026).",
    "under SO 55(2)-(2019).",
    "under SO 55(2)-(2025).",
  ]) {
    const done = await ask(`The House may sit ${form}`);
    const answer = String(done.answerText);
    assert.notEqual(done.answerState, "supported", form);
    assert.equal(answer.includes("[SO 55]"), false, form);
    assert.equal(answer.includes("[SO 55(2)]"), false, form);
  }
});

test("ATN-1 a grounded pin serves the parent and the pin", async () => {
  const done = await ask("The House may sit under SO 55(2).");
  const answer = String(done.answerText);
  assert.equal(done.answerState, "supported");
  assert.match(answer, /\[SO 55\]/);
  assert.match(answer, /\[SO 55\(2\)\]/);
});

test("R01 a marker left beside a rewritten range is not served", async () => {
  const done = await ask("The House may sit under SO 7 and the note SO 7(1)-(9), oo-route-placeholder is wrong.", [
    source("SO 7", "(1) first duty\n(2) second duty"),
  ]);
  const answer = String(done.answerText);
  assert.equal(answer.includes("oo-route-placeholder"), false);
  assert.equal(answer.includes("(9)"), false);
  assert.notEqual(done.answerState, "supported");
});

test("ATN-1 a grounded prose mention still receives its bracket", async () => {
  const twelve = await ask("The House may sit under SO 12.");
  assert.equal(twelve.answerState, "supported");
  assert.match(String(twelve.answerText), /\[SO 12\]/);
  const orders = await ask("Standing Orders 1 and 2 apply.");
  assert.equal(orders.answerState, "supported");
  assert.match(String(orders.answerText), /\[SO 1\]/);
  assert.match(String(orders.answerText), /\[SO 2\]/);
  const ruling = await ask("Speakers' ruling 2/9 lets the House sit.");
  assert.equal(ruling.answerState, "supported");
  assert.match(String(ruling.answerText), /\[2\/9\]/);
});
