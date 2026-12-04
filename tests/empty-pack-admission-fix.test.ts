// Empty-pack fix A1 + A2 + A4 (fix review, sect. (a)). CONSTRUCTED fixtures only:
// providers, search, selector and the database are mocked; no network; zero inference.
// A4: the ADVERSARIAL admit-all adjudicator stub admits every source it is shown, with a
// verbatim quote and every match boolean true. The reject-all stub cannot see this surface.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { adjudicationRouting, v40MustAdjudicate } from "../lib/ai/scenario-adjudication";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

const QUESTION = "May the House suspend the sitting?";
const BODY = "The House may suspend the sitting when the Speaker so decides.";
const SITUATION_EVENT = { materialFacts: ["an occurrence was recorded"] };

function unit(label: string, sectionId: string, sectionContent = BODY): ProceduralSearchResult {
  return {
    sectionId, sectionKey: sectionId, citationLabel: label, heading: "Suspension",
    path: ["Debate"], pathText: "Debate", documentSlug: "standing-orders", documentTitle: "Standing Orders",
    documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null, rank: 1, sectionRank: 1,
    pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1, sectionContent,
    matchSignals: {
      exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false,
    },
  };
}

type Stub = "admit_all" | { selects: string[] } | "select_none_then_admit_all" | { sequence: string[][] };
type Run = {
  kind: "incident" | "procedure";
  codePack: ProceduralSearchResult[];
  retrieved: ProceduralSearchResult[];
  evidenceAdmission: string;
  stub: Stub;
};
type Outcome = {
  done: Record<string, unknown>;
  listed: string[];
  calls: { adjudication: number; recovery: number; total: number };
  shownPerCall: string[][];
};

function sourcesIn(prompt: string): Array<{ citationLabel: string; text: string }> {
  try {
    return (JSON.parse(prompt) as { sources?: Array<{ citationLabel: string; text: string }> }).sources ?? [];
  } catch {
    return [];
  }
}

async function run(input: Run): Promise<Outcome> {
  const calls = { adjudication: 0, recovery: 0, total: 0 };
  const shownPerCall: string[][] = [];
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("mock-model");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "mock-model", outcome: "ok" });
      return value as T;
    };
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      calls.total += 1;
      if (request.task === "source.recovery") calls.recovery += 1; else calls.adjudication += 1;
      const shown = sourcesIn(request.prompt);
      shownPerCall.push(shown.map((source) => source.citationLabel));
      const admitAll = input.stub === "admit_all"
        || (input.stub === "select_none_then_admit_all" && request.task === "source.recovery");
      const labels = admitAll ? shown.map((source) => source.citationLabel)
        : typeof input.stub === "object" && "sequence" in input.stub
          ? input.stub.sequence[Math.min(calls.total - 1, input.stub.sequence.length - 1)]
          : typeof input.stub === "object" ? input.stub.selects : [];
      return ok({
        selected: labels.map((citationLabel) => ({
          citationLabel, role: "governing", exactQuote: BODY,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "admit",
        })),
        remainingUncertainties: [], explanation: "stub",
      });
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      return ok({
        intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension of the sitting"],
        salientTerms: ["suspension"], notes: "constructed",
        situation: {
          kind: input.kind, actor: "member", setting: "Chamber", action: "suspend the sitting", affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: QUESTION,
          materialFacts: input.kind === "incident" ? SITUATION_EVENT.materialFacts : [],
          verb: "suspend", object: "sitting",
        },
      });
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) {
      return ok({ bottomLine: `${BODY} [${input.codePack[0]?.citationLabel ?? "SO 1"}]` });
    }
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("mock-model");
    request.onProviderAttempt?.({ model: "mock-model", outcome: "ok" });
    const labels = input.retrieved.map((item) => `[${item.citationLabel}]`).join(" ");
    return `Bottom line:\n${BODY} ${labels}\n\nSettlement: supported`;
  };
  const search = async (): Promise<ProceduralSearchResponse> => ({
    query: "suspension", corpus: null, limit: 10, offset: 0, total: input.retrieved.length, hasMore: false,
    results: input.retrieved.map((item) => ({ ...item })),
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("network disabled in this test"); }) as typeof fetch;
  try {
    const { runAnswerRoute } = await import("../lib/open-order/answer-route");
    const response = await runAnswerRoute(
      new NextRequest("http://localhost/api/ai/answer", { method: "POST", body: JSON.stringify({ question: QUESTION }) }),
      {
        generateJson, streamText, searchProceduralAuthorities: search, loadHeadings: async () => [],
        loadEditionFacts: async () => ({ ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" }),
        selectV517ProductionAuthorities: async () => ({
          finalAuthorities: input.codePack.map((item) => ({ ...item })), prePruneLabels: [], selectedLabels: [],
          prunedRedundant: [], minObligationCoverage: input.codePack.length ? 1 : 0,
          allObligationsComplete: input.codePack.length > 0,
          obligationDetails: [{ coverage: input.codePack.length ? 1 : 0, complete: input.codePack.length > 0 }],
          candidateCount: input.retrieved.length, evidenceAdmission: input.evidenceAdmission, rejectedAuthorities: [],
        }),
      },
    );
    const text = await response.text();
    let done: Record<string, unknown> | undefined;
    const listed = new Set<string>();
    for (const block of text.split("\n\n")) {
      let event = "";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      if (data.length === 0) continue;
      const parsed = JSON.parse(data.join("\n")) as Record<string, unknown>;
      if (event === "done") done = parsed;
      if (event === "authorities" || event === "done") {
        for (const item of (parsed.authorities ?? []) as Array<{ citationLabel?: string }>) {
          if (item.citationLabel) listed.add(item.citationLabel);
        }
      }
    }
    assert.ok(done, "the route sent a done event");
    for (const label of (done.recoveredAuthorities ?? []) as string[]) listed.add(label);
    return { done, listed: [...listed], calls, shownPerCall };
  } finally {
    globalThis.fetch = realFetch;
  }
}

const A = unit("SO 1", "s1");
const B = unit("SO 2", "s2");

function assertWithheld(out: Outcome) {
  assert.equal(out.done.fallbackCode, "no_authority_selected");
  assert.equal(out.done.abstained, true);
  assert.deepEqual(out.listed, []);
}

// ---- A1 at the routing function ----
test("A1: an empty code pack never routes to adjudication, whatever the kind or recorded event", () => {
  for (const kind of ["incident", "procedure", undefined]) {
    const route = adjudicationRouting(QUESTION, kind, false, SITUATION_EVENT);
    assert.equal(route.adjudicate, false);
    assert.equal(route.reason, "no_legacy_pack");
    assert.equal(v40MustAdjudicate(QUESTION, kind as never, false, SITUATION_EVENT), false);
  }
  assert.equal(adjudicationRouting(QUESTION, "incident", true, SITUATION_EVENT).adjudicate, true);
});

// ---- Review probe 1: a v39 tie (pack emptied with ambiguous_operative_witness), admit-all ----
test("Review probe 1: a tie-emptied pack is withheld with no_authority_selected and 0 stub calls", async () => {
  for (const kind of ["incident", "procedure"] as const) {
    const out = await run({ kind, codePack: [], retrieved: [A, B], evidenceAdmission: "ambiguous_operative_witness", stub: "admit_all" });
    assertWithheld(out);
    assert.equal(out.calls.total, 0, kind);
  }
});

// ---- Review probe 2: no_operative_witness pack, admit-all on adjudication, recovery and overlooked ----
test("Review probe 2: a no-witness pack stays empty with 0 admissions and 0 calls on every model task", async () => {
  for (const kind of ["incident", "procedure"] as const) {
    const out = await run({ kind, codePack: [], retrieved: [A, B], evidenceAdmission: "no_operative_witness", stub: "admit_all" });
    assertWithheld(out);
    assert.deepEqual(out.calls, { adjudication: 0, recovery: 0, total: 0 }, kind);
    assert.equal(out.done.evidenceRecovery ?? false, false);
  }
});

// ---- Review probe 3: code pack {A} on the incident route; the stub proposes {B} or {A, B} ----
test("Review probe 3: incident-route output is a subset of the code-admitted pack (no swap, no add)", async () => {
  for (const selects of [["SO 2"], ["SO 1", "SO 2"]]) {
    const out = await run({ kind: "incident", codePack: [A], retrieved: [A, B], evidenceAdmission: "v39_unique_operative_source", stub: { selects } });
    assert.ok(out.calls.adjudication > 0, "the model still runs on a non-empty code pack");
    assert.ok(out.listed.every((label) => label === "SO 1"), selects.join("+"));
  }
});

test("A2 (review probe 3, admit-all): incident adjudication admits nothing outside the code pack", async () => {
  const out = await run({ kind: "incident", codePack: [A], retrieved: [A, B], evidenceAdmission: "v39_unique_operative_source", stub: "admit_all" });
  assert.ok(out.listed.every((label) => label === "SO 1"));
});

test("A2 at source.recovery: a recovery pick outside the code pack is not admitted", async () => {
  const out = await run({ kind: "incident", codePack: [A], retrieved: [A, B], evidenceAdmission: "v39_unique_operative_source", stub: "select_none_then_admit_all" });
  assert.ok(out.calls.recovery > 0, "the recovery path is exercised");
  assert.ok(out.listed.every((label) => label === "SO 1"));
});

test("A2 at admitJudgedOverlooked: a chained unit judged by the model is not appended", async () => {
  const primary = unit("SO 1", "s1", `${BODY} subject to SO 2.`);
  const out = await run({ kind: "procedure", codePack: [primary], retrieved: [primary, B], evidenceAdmission: "v39_unique_operative_source", stub: "admit_all" });
  assert.ok(out.calls.adjudication > 0, "the overlooked judge is exercised");
  assert.ok(out.listed.every((label) => label === "SO 1"));
  assert.equal(out.done.evidenceRecovery ?? false, false);
});

// ---- N5 (review note N5): CURRENT behaviour, recorded, no code change ----
// The overlooked append computes "present" from the selected pack, not from the adjudicated set.
// The review inferred that a code-pack unit the adjudicator rejected could come back this way.
// This records what the code does today: the adjudicator's dispositions feed collectRejectionKeys,
// and selectOverlookedCandidates drops the rejected unit before the overlooked judge is called.
test("N5 (current behaviour): a code-pack unit the adjudicator rejected is not re-added by the overlooked append", async () => {
  const primary = unit("SO 1", "s1", `${BODY} subject to SO 2.`);
  const out = await run({
    kind: "incident", codePack: [primary, B], retrieved: [primary, B],
    evidenceAdmission: "v39_unique_operative_source", stub: { sequence: [["SO 1"], ["SO 2"]] },
  });
  assert.deepEqual(out.shownPerCall[0], ["SO 1", "SO 2"], "the adjudicator saw both code-pack units");
  assert.equal(out.calls.total, 1, "the overlooked judge is never called: no eligible candidate remains");
  assert.deepEqual(out.done.recoveredAuthorities ?? [], []);
  assert.equal(out.done.evidenceRecovery ?? false, false);
  assert.ok(!out.listed.includes("SO 2"), "the unit the adjudicator did not admit is not listed again");
});
