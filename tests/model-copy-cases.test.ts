import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { isModelNoteToDrop, normaliseModelNote } from "../lib/hierarchy-guard";
import { SOFT_NOTE_PATTERN } from "../lib/open-order/authority-strings";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

const QUOTE = "The House may suspend the sitting when the Speaker so decides.";
const fixtureUrl = new URL("../tests/fixtures/model-copy-cases.json", import.meta.url);
const fixtureBytes = readFileSync(fixtureUrl);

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

async function ask(draft: string, authorities: ProceduralSearchResult[]): Promise<Record<string, unknown>> {
  const { runAnswerRoute } = await import("../lib/open-order/answer-route");
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      const value = {
        selected: authorities.map((item) => ({
          citationLabel: item.citationLabel, role: "governing", exactQuote: item.sectionContent,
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
    return draft;
  };
  const response = await runAnswerRoute(
    new NextRequest("http://localhost/api/ai/answer", {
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
  assert.ok(done);
  return done;
}

test("MODEL-COPY-CASES a revoked copy is stripped and a 107/3 note stays", async () => {
  assert.equal(createHash("sha256").update(fixtureBytes).digest("hex"), "8c8405b370169fcfd59d5f51e161d685a679208974a60c6b71fcfd0f67d7aa99");
  const fixture = JSON.parse(fixtureBytes.toString("utf8")) as {
    cases: Array<{ id: string; draft: string; pack: string[]; expected: string }>;
  };
  for (const item of fixture.cases) {
    const authorities = item.pack.map((row) => {
      const [label, corpus, heading] = row.split(":");
      return authority(label ?? "", corpus ?? "", heading ?? "");
    });
    const done = await ask(item.draft, authorities);
    const text = String(done.answerText);
    const edits = done.answerEdits as string[];
    const serverNotes = text.split("applied SO 265").length - 1;
    if (item.expected.startsWith("keep")) {
      assert.equal(text.includes("Note:"), true, item.id);
      assert.equal(edits.includes("model_note_removed"), false, item.id);
      continue;
    }
    const copies = item.draft.split("\n").filter((line) => isModelNoteToDrop(line) || SOFT_NOTE_PATTERN.test(normaliseModelNote(line)));
    for (const line of copies) {
      if (line.startsWith("Note: Speakers") && line.includes("which is revoked. The current provision is SO 263A.") && !line.includes("[")) continue;
      assert.equal(text.includes(line), false, `${item.id} ${line}`);
    }
    if (item.expected.includes("1 server note")) assert.equal(serverNotes, 1, item.id);
    if (item.expected.includes("model_note_removed")) assert.ok(edits.includes("model_note_removed"), item.id);
    if (item.expected.includes("soft note")) {
      assert.equal(text.split("This ruling applied the 2023 text of SO 264").length - 1, 1, item.id);
      assert.equal(text.includes("overrule"), false, item.id);
    }
  }
});
