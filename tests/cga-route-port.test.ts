import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { runAnswerRoute } from "../lib/open-order/answer-route";
import { readFileSync } from "node:fs";
import type { ProceduralSearchResult } from "../lib/procedural-search";
import { EF_OK } from "./answer-route-harness";

function source(label: string, content: string): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading: label,
    path: ["Chapter"], pathText: "Chapter", documentSlug: "standing-orders",
    documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0,
    chunkRank: null, clusterSupportCount: 1, sectionContent: content,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

async function ask(input: {
  draft: string;
  recovery: string;
  authorities: ProceduralSearchResult[];
  support?: (claim: string) => boolean;
}) {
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
    if (request.systemInstruction.includes("repair a missing Bottom line")) {
      const value = { bottomLine: input.recovery };
      request.validate?.(value);
      return value as T;
    }
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      return { selected: [], remainingUncertainties: [], explanation: "none" } as T;
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    const value = {
      claims: found.map((match) => ({
        id: match[1],
        supported: input.support ? input.support(match[2]) : true,
        reason: "checked",
      })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    };
    request.validate?.(value);
    return value as T;
  };
  const streamText = async (_request: AiStreamTextRequest): Promise<string> => input.draft;
  const response = await runAnswerRoute(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: "May the House sit?" }),
    }),
    {
      generateJson,
      streamText,
      loadHeadings: async () => [],
      // Harness fixture: edition facts come from the shared harness, never from a database.
      loadEditionFacts: async () => EF_OK,
      searchProceduralAuthorities: async () => ({
        query: "sitting", corpus: "standing_orders", limit: 10, offset: 0, total: input.authorities.length,
        hasMore: false, results: input.authorities,
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: input.authorities,
        prePruneLabels: [], selectedLabels: input.authorities.map((item) => item.citationLabel),
        prunedRedundant: [], minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: input.authorities.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const done = (await response.text()).split("\n\n").map((block) => {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    return event && data.length ? { event, data: JSON.parse(data.join("\n")) as Record<string, unknown> } : null;
  }).find((item) => item?.event === "done");
  assert.ok(done);
  return done.data;
}

test("an unmapped veto is counted as unmapped_citation and kept on the recovery fallback", async () => {
  const done = await ask({
    draft: "Bottom line:\nThe member must never speak during the division [SO 39].\n\nWhat this means:\nThe House may sit [SO 1].\n\nSettlement: supported",
    recovery: "The Speaker must decide this point now [SO 39].",
    authorities: [
      source("SO 1", "The House may sit when the Speaker so decides in the usual way."),
      source("SO 39", ""),
    ],
    support: () => true,
  });
  const trace = done.trace as { claimRemovalCounts?: Record<string, number> };
  assert.ok((trace.claimRemovalCounts?.unmapped_citation ?? 0) >= 1);
  assert.match(String(done.claimValidationNote), /bottom_line_recovery=rejected_unmapped/);
  assert.equal(done.fallbackCode, "bottom_line_lost");
});

test("bottom-line recovery normalises a standing-order citation before it is checked", async () => {
  const done = await ask({
    draft: "Bottom line:\nA member must leave the chamber immediately [SO 1].\n\nWhat this means:\nThe House may sit [SO 1].\n\nSettlement: supported",
    recovery: "The House may sit when the Speaker decides [Standing Order 1].",
    authorities: [source("SO 1", "The House may sit when the Speaker so decides in the usual way.")],
    support: (claim) => !claim.includes("must leave"),
  });
  assert.match(String(done.answerText), /\[SO 1\]/);
  assert.equal(String(done.answerText).includes("[Standing Order 1]"), false);
  assert.equal(String(done.answerText).includes("must leave"), false);
});

const SO39 = (JSON.parse(readFileSync(new URL("./fixtures/so-pack.json", import.meta.url), "utf8")) as {
  sections: Array<{ citation_label: string; content: string }>;
}).sections.find((section) => section.citation_label === "SO 39")?.content ?? "";
const RULING = "The Speaker rules on every point of order raised during debate and states the decision to the House.";

// SO 39 grants a power (a may-clause) that does not contain the planner act (sit), and the question names no act,
// so the procedure route removes it. Every draft cites it, so each item is withheld.
test("M1-M6 a standing order and a ruling in one bracket: the may-clause standing order without the planner act is withheld", async () => {
  const authorities = [
    source("SO 39", SO39),
    { ...source("48/2", RULING), documentCorpus: "speakers_rulings", documentTitle: "Speakers' Rulings" },
  ];
  const cases = [
    ["M1", "SO 39(2), 48/2", true],
    ["M2", "48/2, SO 39(2)", true],
    ["M3", "SO 39(2); 48/2", false],
    ["M4", "SO 39(1), SO 39(2)", false],
    ["M5", "SO 39(2) and 48/2", false],
    ["M6", "SO 39(2), Speakers' ruling 48/2", true],
  ] as const;
  for (const [id, bracket] of cases) {
    const done = await ask({
      draft: `Bottom line:\nA leader may grant a member permission to be absent from the House [${bracket}].\n\nSettlement: supported`,
      recovery: "",
      authorities,
    });
    assert.equal(done.fallbackCode, "no_authority_selected", id);
    assert.equal(done.abstained, true, id);
    assert.equal(done.answerState, "not_answered", id);
    assert.equal(String(done.answerText ?? "").includes("SO 39"), false, id);
  }
});

// Served control for the bracket split: a synthetic standing order whose may-clause contains the planner act (sit),
// so the procedure act check keeps it and the split of a standing order beside a ruling is still served.
const SO990_SIT = "(1) The House may sit on any day the Business Committee sets.\n(2) The House may sit beyond the usual hours on a motion without notice.";
const RULING_990 = "The Speaker rules on every point of order raised during a sitting and states the decision to the House.";

test("served control: a may-clause standing order that contains the planner act and a ruling in one bracket stay supported", async () => {
  const authorities = [
    source("SO 990", SO990_SIT),
    { ...source("990/1", RULING_990), documentCorpus: "speakers_rulings", documentTitle: "Speakers' Rulings" },
  ];
  const cases = [
    ["M1", "SO 990(2), 990/1", true],
    ["M2", "990/1, SO 990(2)", true],
    ["M3", "SO 990(2); 990/1", false],
    ["M4", "SO 990(1), SO 990(2)", false],
    ["M5", "SO 990(2) and 990/1", false],
    ["M6", "SO 990(2), Speakers' ruling 990/1", true],
  ] as const;
  for (const [id, bracket, split] of cases) {
    const done = await ask({
      draft: `Bottom line:\nThe House may sit beyond the usual hours on a motion without notice [${bracket}].\n\nSettlement: supported`,
      recovery: "",
      authorities,
    });
    assert.equal(done.fallbackCode ?? "none", "none", id);
    assert.equal(done.abstained, false, id);
    assert.match(String(done.answerText), /sit beyond the usual hours/, id);
    if (split) {
      assert.equal(String(done.answerText).includes(`[${bracket}]`), false, id);
      assert.match(String(done.answerText), /\[SO 990\(2\)\]/, id);
      assert.match(String(done.answerText), /\[SR 990\/1\]/, id);
    }
  }
});
