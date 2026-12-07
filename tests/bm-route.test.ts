// B-match route hooks. CONSTRUCTED fixture after LIVE-ANSWER-1: providers, search and the database are mocked,
// and the source bodies, drafts and model replies are constructed. None is row text.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { EF_OK } from "./answer-route-harness";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

const QUESTION = "Can any backbench MP move a motion to suspend Standing Orders without notice?";
const SO4_BODY = "A motion to suspend one or more Standing Orders may be moved without notice.";
const SO5_BODY = "A suspension of Standing Orders has effect only for the purpose stated in the motion.";
const TRUE_SO4 = "A motion to suspend one or more Standing Orders may be moved without notice [SO 4].";
const TRUE_SO5 = "A suspension of Standing Orders has effect only for the purpose stated in the motion [SO 5].";
const FALSE_COUNT = "A motion to suspend Standing Orders needs 60 members present [SO 4].";
const ACT = "has not been confirmed to govern the specific act asked about.";

function authority(label: string, sectionId: string, sectionContent: string): ProceduralSearchResult {
  return {
    sectionId, sectionKey: sectionId, citationLabel: label, heading: "Suspension of Standing Orders",
    path: ["Chapter 1", "General provisions"], pathText: "General provisions",
    documentSlug: "standing-orders", documentTitle: "Standing Orders", documentCorpus: "standing_orders",
    sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null,
    clusterSupportCount: 1, sectionContent,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

function claimsIn(prompt: string): Array<{ id: string; text: string }> {
  return [...prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)].map((match) => ({ id: match[1], text: match[2] }));
}

type Scenario = {
  drafts: string[];
  rejectClaim?: (text: string) => boolean;
  firstUnresponsive?: boolean;
  recoveryLine?: string;
};

async function ask(scenario: Scenario): Promise<{ done: Record<string, unknown>; validated: string[] }> {
  const pack = [authority("SO 4", "s4", SO4_BODY), authority("SO 5", "s5", SO5_BODY)];
  const model = "mock-model";
  const validated: string[] = [];
  let validations = 0;
  let texts = 0;
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.(model);
    let value: unknown;
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      value = {
        selected: [
          { citationLabel: "SO 4", role: "governing", exactQuote: SO4_BODY, actorMatches: true, settingMatches: true,
            actionMatches: true, stageMatches: true, rationale: "governs suspension" },
          { citationLabel: "SO 5", role: "qualification", exactQuote: SO5_BODY, actorMatches: true, settingMatches: true,
            actionMatches: true, stageMatches: true, rationale: "limits suspension" },
        ],
        remainingUncertainties: [],
        explanation: "quoted",
      };
    } else if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      value = {
        intent: "admissibility", preferredCorpus: null, searchQueries: ["suspension of Standing Orders"],
        salientTerms: ["suspension"], notes: "constructed",
        situation: {
          kind: "incident", actor: "backbench member", setting: "House",
          action: "move a motion to suspend Standing Orders without notice", affectedPerson: "",
          proceduralMoment: "sitting", decisionQuestion: "May a backbench member move it without notice?",
          materialFacts: ["a motion was moved"],
          verb: "move", object: "motion to suspend Standing Orders",
        },
      };
    } else if (request.systemInstruction.includes("repair a missing Bottom line")) {
      value = { bottomLine: scenario.recoveryLine ?? TRUE_SO4 };
    } else {
      validations += 1;
      const claims = claimsIn(request.prompt);
      validated.push(...claims.map((claim) => claim.text));
      const unresponsive = scenario.firstUnresponsive === true && validations === 1;
      value = {
        claims: claims.map((claim) => ({ id: claim.id, supported: !(scenario.rejectClaim?.(claim.text) ?? false), reason: "checked" })),
        responsiveness: unresponsive
          ? { answersUserQuestion: false, reason: "misses the decision", unaddressedParts: ["the decision"] }
          : { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
      };
    }
    request.validate?.(value);
    request.onProviderAttempt?.({ model, outcome: "ok" });
    return value as T;
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.(model);
    request.onProviderAttempt?.({ model, outcome: "ok" });
    const draft = scenario.drafts[Math.min(texts, scenario.drafts.length - 1)];
    texts += 1;
    return draft;
  };
  const search = async (): Promise<ProceduralSearchResponse> => ({
    query: "suspension", corpus: null, limit: 10, offset: 0, total: pack.length, hasMore: false, results: pack,
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("network disabled in this test"); }) as typeof fetch;
  try {
    const { runAnswerRoute } = await import("../lib/open-order/answer-route");
    const response = await runAnswerRoute(
      new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: QUESTION }) }),
      {
        generateJson, streamText, searchProceduralAuthorities: search, loadHeadings: async () => [],
        // Harness fixture: edition facts come from the shared harness, never from a database.
        loadEditionFacts: async () => EF_OK,
        // A1/A2 (review finding (a)): the code pack must hold SO 4/SO 5; an empty pack no longer reaches the model.
        selectV517ProductionAuthorities: async () => ({
          finalAuthorities: pack, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
          minObligationCoverage: 0, allObligationsComplete: false, obligationDetails: [{ coverage: 0, complete: false }],
          candidateCount: pack.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
        }),
      },
    );
    const text = await response.text();
    let done: Record<string, unknown> = {};
    for (const block of text.split("\n\n")) {
      const lines = block.split("\n");
      if (lines.some((line) => line === "event: done")) {
        done = JSON.parse(lines.filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("\n")) as Record<string, unknown>;
      }
    }
    return { done, validated };
  } finally {
    globalThis.fetch = realFetch;
  }
}

const caveats = (text: string) => text.split(`[SO 4] ${ACT}`).length - 1;
// A2: every listed authority is within the code-admitted pack {s4, s5}.
// A withheld answer keeps its entries with null labels; a null label serves nothing.
const withheld = (done: Record<string, unknown>) => done.abstained !== false || done.answerState === "not_answered";
const withinPack = (done: Record<string, unknown>) =>
  ((done.authorities ?? []) as Array<{ sectionId?: string | null; citationLabel?: string | null }>)
    .every((item) => (item.citationLabel === null ? withheld(done) : ["SO 4", "SO 5"].includes(String(item.citationLabel))));

// A1/A2 (review finding (a)): runs on a code-admitted pack; output stays within it.
test("B-match route: a model-approved false count is pruned at the claim stage and never appealed", async () => {
  const draft = ["Bottom line:", TRUE_SO4, "", "What this means:", FALSE_COUNT, TRUE_SO4, TRUE_SO5, "", "Settlement: supported"].join("\n");
  const { done } = await ask({ drafts: [draft] });
  const answer = String(done.answerText);
  assert.equal(answer.includes("60 members"), false, answer);
  assert.equal(done.fallbackReason ?? null, null);
  const note = String(done.claimValidationNote ?? "");
  assert.match(note, /pruned_unsupported_claims=1/);
  assert.match(note, /claim_ids=claim-2(?:;|$)/);
  assert.notEqual(done.answerState, "supported");
  // Count-only bracket rule: the removal is counted under the one approved internal code.
  const trace = done.trace as { claimRemovalCounts?: Record<string, number> };
  assert.equal(trace.claimRemovalCounts?.unverified_count, 1);
  assert.ok(withinPack(done));
});

// A1/A2 (review finding (a)): runs on a code-admitted pack; output stays within it.
test("B-match route (L-14): only the failing count sentence of a checked line is dropped; the cited sentence serves", async () => {
  const mixed = `${TRUE_SO5} It needs 60 members present [SO 5].`;
  const draft = ["Bottom line:", TRUE_SO4, "", "What this means:", mixed, "", "Settlement: supported"].join("\n");
  const { done } = await ask({ drafts: [draft] });
  const answer = String(done.answerText);
  assert.equal(answer.includes("60 members"), false, answer);
  assert.equal(done.fallbackReason ?? null, null);
  assert.ok(answer.includes(TRUE_SO5.slice(0, -1)), answer);
  const trace = done.trace as { claimRemovalCounts?: Record<string, number> };
  assert.ok((trace.claimRemovalCounts?.unverified_count ?? 0) >= 1, JSON.stringify(trace.claimRemovalCounts));
  assert.ok(withinPack(done));
});

test("B-match route (M-BR4): after the veto the act qualification sits on the next citing body claim, at most twice", async () => {
  const draft = ["Bottom line:", TRUE_SO4, "", "What this means:", FALSE_COUNT, TRUE_SO4, TRUE_SO5, "", "Settlement: supported"].join("\n");
  const { done } = await ask({ drafts: [draft] });
  const text = String(done.answerText);
  const qualified = ((done.uncertainty ?? []) as Array<{ facet?: string }>).some((item) => item.facet === "act_attestation_unconfirmed");
  assert.ok(caveats(text) <= 2);
  assert.equal(caveats(text), qualified ? 2 : 0);
  if (qualified) {
    const lines = text.split("\n");
    const body = lines.findIndex((line) => line.trim() === "What this means:");
    assert.ok(lines[body + 1].startsWith(TRUE_SO4) && lines[body + 1].includes(`[SO 4] ${ACT}`), lines[body + 1]);
  }
});

// A1/A2 (review finding (a)): runs on a code-admitted pack; output stays within it.
test("B-match route: an incident repair whose claims carry a false count is refused before it is re-checked", async () => {
  const draft = ["Bottom line:", TRUE_SO4, "", "Settlement: supported"].join("\n");
  const repair = ["Bottom line:", FALSE_COUNT, "", "What this means:", TRUE_SO5].join("\n");
  const refused = await ask({ drafts: [draft, repair], firstUnresponsive: true });
  assert.match(String(refused.done.claimValidationNote ?? ""), /incident_repair=refused:[a-z_,]*unsupported_claim/);
  assert.equal(String(refused.done.answerText).includes("60 members"), false);
  assert.equal(refused.validated.some((text) => text.includes("60 members")), false, "the repair never reaches the model check");
  const control = await ask({ drafts: [draft, ["Bottom line:", TRUE_SO4, "", "What this means:", TRUE_SO5].join("\n")], firstUnresponsive: true });
  assert.doesNotMatch(String(control.done.claimValidationNote ?? ""), /unsupported_claim/);
  assert.ok(withinPack(refused.done) && withinPack(control.done));
});

// A1/A2 (review finding (a)): runs on a code-admitted pack; output stays within it.
test("B-match route (M-BR6): a rebuilt Bottom line with a false count is rejected without a model check", async () => {
  const lost = "A backbench member may always move it without notice [SO 4].";
  const draft = ["Bottom line:", lost, "", "What this means:", TRUE_SO4, TRUE_SO5, "", "Settlement: supported"].join("\n");
  const { done, validated } = await ask({ drafts: [draft], rejectClaim: (text) => text.includes("always move it"), recoveryLine: FALSE_COUNT });
  assert.equal(String(done.answerText).includes("60 members"), false);
  assert.equal(validated.some((text) => text.includes("60 members")), false, "the rebuilt line never reaches the model check");
  const control = await ask({ drafts: [draft], rejectClaim: (text) => text.includes("always move it"), recoveryLine: TRUE_SO4 });
  assert.equal(control.validated.filter((text) => text === TRUE_SO4).length >= 2, true, "a clean rebuilt line is re-checked");
  assert.ok(withinPack(done) && withinPack(control.done));
});
