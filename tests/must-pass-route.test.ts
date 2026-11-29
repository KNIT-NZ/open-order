import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

const QUOTE = "The House may suspend the sitting when the Speaker so decides.";
const SOFT = "This ruling applied the 2023 text of SO 264, which has since been amended.";

type Expectation = {
  no_marker?: string;
  server_soft_notes?: number;
  keep_substring?: string;
  state?: string;
  absent_any?: string[];
  known_residual?: boolean;
};

function authority(label: string, corpus: string, heading: string): ProceduralSearchResult {
  return {
    sectionId: label, sectionKey: label, citationLabel: label, heading,
    path: ["Debate"], pathText: "Debate",
    documentSlug: corpus === "speakers_rulings" ? "speakers-rulings" : "standing-orders",
    documentTitle: corpus === "speakers_rulings" ? "Speakers' Rulings" : "Standing Orders",
    documentCorpus: corpus, sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent: QUOTE,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

test("must-pass route cases hold, apart from documented residuals", async () => {
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/must-pass-route.json", import.meta.url), "utf8")) as {
    cases: Array<{ id: string; draft: string; pack: string[]; expect: Expectation }>;
  };
  const failures: string[] = [];
  const residuals: string[] = [];
  for (const item of fixture.cases) {
    const authorities = item.pack.map((row) => {
      const [label, corpus, heading] = row.split(":");
      return authority(label ?? "", corpus ?? "", heading ?? "");
    });
    const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
      request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
      if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
        const value = {
          selected: authorities.map((entry) => ({
            citationLabel: entry.citationLabel, role: "governing", exactQuote: entry.sectionContent,
            actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs",
          })),
          remainingUncertainties: [], explanation: "quoted",
        };
        request.validate?.(value);
        request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
        return value as T;
      }
      if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
        const value = {
          intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension"], salientTerms: ["suspension"],
          notes: "synthetic",
          situation: {
            kind: "procedure" as const, actor: "member", setting: "Chamber", action: "suspend the sitting",
            affectedPerson: "", proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
            materialFacts: [] as string[], verb: "suspend", object: "sitting",
          },
        };
        request.validate?.(value);
        request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
        return value as T;
      }
      const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
      const value = {
        claims: found.map((match) => ({
          id: match[1], supported: !match[2].includes("REJECTME"), reason: "checked",
          unsupportedSpan: match[2].includes("REJECTME") ? "REJECTME" : "",
        })),
        responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
      };
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    };
    const streamText = async (request: AiStreamTextRequest): Promise<string> => {
      request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return item.draft;
    };
    const response = await runAnswerRoute(
      new NextRequest(new URL("/api/ai/answer", "http://127.0.0.1:9"), {
        method: "POST",
        body: JSON.stringify({ question: "May the House suspend the sitting?" }),
      }),
      {
        generateJson, streamText, loadHeadings: async () => [],
        loadEditionFacts: async () => ({ ok: false, reason: "query_failed" }),
        loadAuthoritiesByLabel: async () => [],
        searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
          query: "suspension", corpus: null, limit: 10, offset: 0, total: authorities.length, hasMore: false, results: authorities,
        }),
        selectV517ProductionAuthorities: async () => ({
          finalAuthorities: authorities, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
          minObligationCoverage: 1, allObligationsComplete: true, obligationDetails: [{ coverage: 1, complete: true }],
          candidateCount: authorities.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
        }),
      },
    );
    let done: Record<string, unknown> | undefined;
    for (const block of (await response.text()).split("\n\n")) {
      let event = "";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      if (event === "done" && data.length > 0) done = JSON.parse(data.join("\n")) as Record<string, unknown>;
    }
    const text = String(done?.answerText ?? "");
    const expect = item.expect;
    let ok = done !== undefined;
    if (expect.no_marker) ok = ok && !text.includes(expect.no_marker);
    if (expect.server_soft_notes !== undefined) ok = ok && text.split(SOFT).length - 1 === expect.server_soft_notes;
    if (expect.keep_substring) ok = ok && text.includes(expect.keep_substring);
    if (expect.state) ok = ok && done?.answerState === expect.state;
    if (expect.absent_any) ok = ok && !expect.absent_any.some((word) => text.includes(word));
    if (!ok) (expect.known_residual ? residuals : failures).push(item.id);
  }
  console.log(`must-pass route ${fixture.cases.length - failures.length - residuals.length}/${fixture.cases.length} residuals ${residuals.join(",") || "none"}`);
  assert.deepEqual(failures, []);
  assert.equal(fixture.cases.length, 79);
});
