// The rule-explanation act check follows the question's act. A planner paraphrase does not drop a source
// about that act, and a source about a different act still cannot support the answer. Other routes keep
// the previous check. Mocked, constructed inputs only.
import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { EF_OK, answerDraft } from "./answer-route-harness";

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

const SUSPEND = "The House may suspend the sitting when the Speaker so decides.";
const AMEND = "A member may move an amendment to the motion.";
const QUESTION = "May the House suspend the sitting?";

function unit(label: string, body: string): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading: "Constructed rule",
    path: ["Sittings"], pathText: "Sittings", documentSlug: "standing-orders",
    documentTitle: "Standing Orders", documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null,
    rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1,
    sectionContent: body,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

type Run = {
  intent: string;
  kind?: "incident" | "procedure";
  facts?: string[];
  body: string;
  label: string;
  verb: string;
  object: string;
  question?: string;
};

async function run(input: Run) {
  const source = unit(input.label, input.body);
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("mock");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
      return value as T;
    };
    const sys = request.systemInstruction;
    if (sys.includes("fresh bounded review")) return ok({ selected: [], remainingUncertainties: [], explanation: "constructed" });
    if (sys.includes("PROCEDURAL SOURCE adjudicator")) {
      return ok({
        selected: [{
          citationLabel: input.label, role: "governing", exactQuote: input.body,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "constructed",
        }],
        remainingUncertainties: [], explanation: "constructed",
      });
    }
    if (sys.includes("ONLY planning targeted retrieval")) {
      return ok({
        intent: input.intent, preferredCorpus: null, searchQueries: ["constructed"], salientTerms: ["rule"], notes: "constructed",
        situation: {
          kind: input.kind ?? "procedure", actor: "house", setting: "Chamber",
          action: `${input.verb} the ${input.object}`, affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: input.question ?? QUESTION,
          materialFacts: input.facts ?? [],
          verb: input.verb, object: input.object,
        },
      });
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("mock");
    request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
    return answerDraft([["Bottom line", [`${input.body} [${input.label}].`]]]);
  };
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const response = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", {
    method: "POST", body: JSON.stringify({ question: input.question ?? QUESTION }),
  }), {
    generateJson, streamText, loadEditionFacts: async () => EF_OK, loadHeadings: async () => [],
    applyAnswerCheck: async ({ answer }) => ({ status: "clean", text: answer }),
    searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
      query: "q", corpus: null, limit: 10, offset: 0, total: 1, hasMore: false, results: [source],
    }),
    selectV517ProductionAuthorities: async () => ({
      finalAuthorities: [source], prePruneLabels: [], selectedLabels: [input.label], prunedRedundant: [],
      minObligationCoverage: 1, allObligationsComplete: true,
      obligationDetails: [{ coverage: 1, complete: true }], candidateCount: 1,
      evidenceAdmission: "constructed", rejectedAuthorities: [],
    }) as never,
  });
  const text = await response.text();
  let done: Record<string, unknown> = {};
  let diag: Record<string, unknown> = {};
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event === "done" && data.length) done = JSON.parse(data.join("\n"));
    if (event === "diagnostics" && data.length) diag = JSON.parse(data.join("\n"));
  }
  const shown = ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel);
  return {
    fallbackCode: done.fallbackCode as string,
    abstained: done.abstained as boolean,
    shown,
    answerText: String(done.answerText ?? ""),
    routingReason: diag.routingReason as string,
  };
}

test("planner_explain_rule keeps a source about the question's act when the planner uses other words", async () => {
  const served = await run({
    intent: "explain_rule", kind: "procedure", body: SUSPEND, label: "SO 1", verb: "pause", object: "meeting",
  });
  assert.equal(served.routingReason, "planner_explain_rule");
  assert.equal(served.abstained, false);
  assert.deepEqual(served.shown, ["SO 1"]);
  assert.match(served.answerText, /suspend the sitting/);
});

test("an incident explain_rule question still drops that source when the planner words do not attest it", async () => {
  const withheld = await run({
    intent: "explain_rule", kind: "incident", facts: ["the House was sitting"],
    body: SUSPEND, label: "SO 1", verb: "pause", object: "meeting",
  });
  assert.equal(withheld.routingReason, "incident_corroborated");
  assert.equal(withheld.abstained, true);
  assert.deepEqual(withheld.shown, []);
  assert.equal(withheld.answerText.includes("[SO 1]"), false);
  assert.equal(withheld.answerText.includes("suspend the sitting"), false);
});

test("planner_explain_rule does not let a different procedural act support the answer", async () => {
  const withheld = await run({
    intent: "explain_rule", kind: "procedure", body: AMEND, label: "SO 2", verb: "move", object: "amendment",
  });
  assert.equal(withheld.routingReason, "planner_explain_rule");
  assert.equal(withheld.abstained, true);
  assert.deepEqual(withheld.shown, []);
  assert.equal(withheld.answerText.includes("SO 2"), false);
  assert.equal(withheld.answerText.includes("amendment"), false);
});

test("another route is unchanged: a planner paraphrase does not invoke the rule-explanation act check", async () => {
  const served = await run({
    intent: "admissibility", kind: "procedure", body: SUSPEND, label: "SO 1", verb: "pause", object: "meeting",
  });
  assert.equal(served.routingReason, "planner_procedure");
  assert.equal(served.abstained, false);
  assert.deepEqual(served.shown, ["SO 1"]);
});
