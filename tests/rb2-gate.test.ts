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

const SO7 = "(1) first duty of the Speaker\n(2) second duty of the Speaker";

async function ask(draft: string, authorities: ProceduralSearchResult[]) {
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      const value = {
        intent: "admissibility", preferredCorpus: null, searchQueries: ["sitting"],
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
  const response = await runAnswerRoute(
    new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: "May the House sit?" }) }),
    {
      generateJson,
      streamText: async (_request: AiStreamTextRequest) => draft,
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

test("a failing range joined to a marker is cut, and a plain failing range stays the placeholder", async () => {
  const authorities = [source("SO 7", SO7)];
  const marker = "oo-route-placeholder";
  for (const form of [
    `[SO 7(1)-(9); ${marker}]`,
    `[SO 7(1)\u2013(9); ${marker}]`,
    `[SO 7(1) to (9); ${marker}]`,
    `[SO 7(1)-(9); banana]`,
    `[SO 7(1)\u2013(9), ${marker}]`,
    `[SO 7(1)-(9) and ${marker}]`,
    `[SO 7(1)-(9), see ${marker}]`,
  ]) {
    const done = await ask(`Bottom line:\nThe House may sit ${form}.\n\nSettlement: supported`, authorities);
    const answer = String(done.answerText);
    assert.equal(done.answerState, "not_answered", form);
    assert.equal(answer.includes("citation not verified"), false, form);
    assert.equal(answer.includes(marker), false, form);
    assert.equal(answer.includes("(9)"), false, form);
  }
  const kept = await ask("Bottom line:\nThe House may sit [SO 7(1)-(9)].\n\nSettlement: supported", authorities);
  const keptAnswer = String(kept.answerText);
  assert.notEqual(kept.answerState, "not_answered");
  assert.match(keptAnswer, /\[citation not verified\]/);
  assert.equal(keptAnswer.includes("(9)"), false);
  const withResidue = await ask("Bottom line:\nThe House may sit [SO 7(1)-(9) (see also SO 8)].\n\nSettlement: supported", authorities);
  const residueAnswer = String(withResidue.answerText);
  assert.notEqual(withResidue.answerState, "not_answered");
  assert.match(residueAnswer, /\[citation not verified\]/);
  assert.equal(residueAnswer.includes("(9)"), false);
  assert.equal(residueAnswer.includes("see also"), false);
});

test("an unadmitted range is withheld, not served behind the placeholder", async () => {
  const authorities = [source("SO 1", "The House sits.")];
  for (const form of ["[SO 900\u2013905]", "[SO 900-905]", "[SO 900 to 905]", "[SO 55(2)\u2013(9)]", "[SO 1\u20133]", "[SO 1-3]"]) {
    const done = await ask(`Bottom line:\nThe House may sit ${form}.\n\nSettlement: supported`, authorities);
    const answer = String(done.answerText);
    assert.equal(done.answerState, "not_answered", form);
    assert.equal(answer.includes("citation not verified"), false, form);
  }
  const junk = await ask("Bottom line:\nThe House may sit [11111111-2222-3333-4444-555555555555].\n\nSettlement: supported", authorities);
  const uuid = await ask("Bottom line:\nThe House may sit [123e4567-e89b-12d3-a456-426614174000].\n\nSettlement: supported", authorities);
  assert.equal(uuid.answerState, "not_answered");
  assert.equal(String(uuid.answerText).includes("citation not verified"), false);
  assert.equal(junk.answerState, "not_answered");
  assert.equal(String(junk.answerText).includes("citation not verified"), false);
});

test("a comma or and gloss is not supported, and a deferred ruling range keeps the placeholder", async () => {
  const so = [source("SO 7", SO7)];
  const marker = "oo-route-placeholder";
  for (const form of [
    "[SO 7, banana]",
    "[SO 7 and banana]",
    "[SO 7, banana split]",
    "[SO 7 and banana split]",
    "[SO 7, see banana]",
    `[SO 7, ${marker}]`,
    `[SO 7 and ${marker}]`,
    "[SO 7; banana]",
    "[banana; SO 7]",
    "[SO 7; see note]",
    "[SO 7; quorum]",
    "[SO 7; (2026)]",
  ]) {
    const done = await ask(`Bottom line:\nThe House may sit ${form}.\n\nSettlement: supported`, so);
    assert.notEqual(done.answerState, "supported", form);
    assert.equal(String(done.answerText).includes(form), false, form);
  }
  const rulings = [
    source("48/2", "The Speaker rules on the point.", "speakers_rulings"),
    source("48/5", "The Speaker rules on the later point.", "speakers_rulings"),
  ];
  for (const form of [`[48/2-48/5, ${marker}]`, `[48/2-48/5 and ${marker}]`, `[48/2\u201348/5, see ${marker}]`]) {
    const done = await ask(`Bottom line:\nThe Speaker rules ${form}.\n\nSettlement: supported`, rulings);
    const answer = String(done.answerText);
    assert.equal(done.answerState, "not_answered", form);
    assert.equal(answer.includes("citation not verified"), false, form);
    assert.equal(answer.includes(marker), false, form);
  }
  for (const draft of [
    "Bottom line:\nThe Speaker rules [48/2-48/5].\n\nSettlement: supported",
    "Bottom line:\nThe House may sit [SO 7] [48/2-48/5].\n\nSettlement: supported",
  ]) {
    const range = await ask(draft, [...so, ...rulings]);
    const answer = String(range.answerText);
    assert.notEqual(range.answerState, "not_answered", draft);
    assert.match(answer, /\[citation not verified\]/);
    assert.equal(answer.includes("48/2-48/5"), false);
  }
});
