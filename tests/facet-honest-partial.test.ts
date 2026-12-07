// R4 (6b): a single unaddressed facet on an incident answer that the validator says
// answers the question, with every claim passing, is served as an honest partial.
// Mocks only. No provider, database or network call is made.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { EF_OK, QUOTE, authority } from "./answer-route-harness";

type RunAnswerRoute = typeof import("../lib/open-order/answer-route").runAnswerRoute;
let runAnswerRoute: RunAnswerRoute | undefined;
async function loadAnswerRoute(): Promise<RunAnswerRoute> {
  runAnswerRoute ??= (await import("../lib/open-order/answer-route")).runAnswerRoute;
  return runAnswerRoute;
}

// Model-written facet text. It must never reach any streamed event.
const FACET = "Zephyr facet about the quorum bell";
const CITED = `Bottom line:\n${QUOTE} [SO 1]\n\nWhat this means:\n${QUOTE} [SO 1]\n\nSettlement: supported`;

type Case = {
  draft?: string;
  answers?: boolean;
  unaddressed?: string[];
  reject?: string[];
  pack?: ProceduralSearchResult[];
  selects?: string[];
  role?: string;
};
type Event = { event: string; data: Record<string, unknown> };

async function ask(input: Case): Promise<{ events: Event[]; done: Record<string, unknown>; validatorCalls: number }> {
  const pack = input.pack ?? [authority("SO 1", "s1")];
  const draft = input.draft ?? CITED;
  let validatorCalls = 0;
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    };
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) {
      return ok({
        selected: (input.selects ?? [pack[0].citationLabel]).map((citationLabel) => ({
          citationLabel, role: input.role ?? "governing", exactQuote: QUOTE,
          actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs the sitting",
        })),
        remainingUncertainties: [], explanation: "quoted",
      });
    }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      return ok({
        intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension of the sitting"],
        salientTerms: ["suspension"], notes: "synthetic",
        situation: {
          kind: "incident", actor: "member", setting: "Chamber", action: "suspend the sitting", affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
          materialFacts: ["an occurrence was recorded"], verb: "suspend", object: "sitting",
        },
      });
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) return ok({ bottomLine: "" });
    if (request.systemInstruction.includes("strict evidence-entailment validator")) validatorCalls += 1;
    const rejected = new Set(input.reject ?? []);
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((match) => ({ id: match[1], supported: !rejected.has(match[1]), reason: "checked" })),
      responsiveness: {
        answersUserQuestion: input.answers ?? true,
        reason: "fits",
        unaddressedParts: input.unaddressed ?? [],
      },
    });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return draft;
  };
  const response = await (await loadAnswerRoute())(
    new NextRequest("http://localhost/api/ai/answer", {
      method: "POST",
      body: JSON.stringify({ question: "May the House suspend the sitting?" }),
    }),
    {
      generateJson,
      streamText,
      loadEditionFacts: async () => EF_OK,
      searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
        query: "suspension", corpus: null, limit: 10, offset: 0, total: pack.length, hasMore: false, results: pack,
      }),
      loadHeadings: async () => [],
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: pack, prePruneLabels: [], selectedLabels: [], prunedRedundant: [],
        minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: pack.length, evidenceAdmission: "synthetic", rejectedAuthorities: [],
      }),
    },
  );
  const text = await response.text();
  const events: Event[] = [];
  for (const block of text.split("\n\n")) {
    let event = "";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7).trim();
      else if (line.startsWith("data: ")) data.push(line.slice(6));
    }
    if (event && data.length > 0) events.push({ event, data: JSON.parse(data.join("\n")) as Record<string, unknown> });
  }
  const done = events.find((item) => item.event === "done")?.data;
  assert.ok(done, "the route sent a done event");
  return { events, done, validatorCalls };
}

const statusOf = (done: Record<string, unknown>) => (done.statusLine as { status?: string; tooltip?: string } | undefined);
const labels = (done: Record<string, unknown>) =>
  ((done.authorities ?? []) as Array<{ citationLabel?: string }>).map((item) => item.citationLabel).sort();

test("R4 6b: one unaddressed facet with every claim passing is served as an honest partial", async () => {
  const { done } = await ask({ unaddressed: [FACET] });
  assert.equal(done.fallbackCode, "none");
  assert.equal(done.abstained, false);
  assert.equal(done.answerState, "partial");
  assert.equal(statusOf(done)?.status, "partial");
  assert.equal(statusOf(done)?.tooltip, "Some lines were removed, rewritten or not fully checked.");
  assert.ok((done.partial as string[]).includes("partial"));
  assert.deepEqual(
    (done.uncertainty as Array<{ class: string; facet: string }>).filter((row) => row.facet === "unaddressed facet"),
    [{ class: "retrieval_uncertainty", facet: "unaddressed facet" }],
  );
  assert.match(String(done.answerText), /^Bottom line:\n/);
  assert.match(String(done.answerText), /\[SO 1\]/);
  assert.match(String(done.claimValidationNote), /(^|;)responsiveness=partial;incident_repair=refused:unaddressed_parts(;|$)/);
  assert.deepEqual(labels(done), ["SO 1"]);
});

test("R4 6b: the partial serves the same text and sources as the fully responsive draft, and no facet text", async () => {
  const control = await ask({ unaddressed: [] });
  const partial = await ask({ unaddressed: [FACET, "second facet"] });
  assert.equal(control.done.fallbackCode, "none");
  assert.equal(control.done.answerState, "supported");
  assert.equal(partial.done.answerText, control.done.answerText);
  assert.deepEqual(partial.done.authorities, control.done.authorities);
  const blob = JSON.stringify(partial.events);
  assert.equal(blob.includes(FACET), false);
  assert.equal(blob.includes("second facet"), false);
  assert.equal(blob.includes("did not demonstrably answer"), false);
});

test("R4 6b: a validator that says the draft does not answer still withholds as not_responsive", async () => {
  const { done } = await ask({ answers: false, unaddressed: [FACET] });
  assert.equal(done.fallbackCode, "not_responsive");
  assert.equal(done.answerState, "not_answered");
  assert.equal(statusOf(done)?.status, "not_verified");
  assert.equal(done.fallbackReason, undefined, "a withheld answer sends no fallback reason");
  assert.equal(String(done.answerText).includes(`${QUOTE} [SO 1]\n\nWhat this means`), false);
  const none = await ask({ answers: false, unaddressed: [] });
  assert.equal(none.done.fallbackCode, "not_responsive");
});

test("R4 6b: a facet gap with any failing claim keeps the not_responsive verdict and serves no drafted line", async () => {
  for (const reject of [["claim-1"], ["claim-2"], ["claim-1", "claim-2"]]) {
    const { done, validatorCalls } = await ask({ unaddressed: [FACET], reject });
    assert.equal(done.fallbackCode, "not_responsive", reject.join(","));
    assert.equal(done.answerState, "not_answered", reject.join(","));
    assert.equal(String(done.claimValidationNote).includes("responsiveness=withheld"), true, reject.join(","));
    assert.equal(String(done.answerText).includes("What this means:\n" + QUOTE), false, reject.join(","));
    // Initial check plus the existing incident-repair recheck; no appeal or rebuild call.
    assert.equal(validatorCalls, 2, reject.join(","));
  }
});

test("R4 6b: a facet gap without a Bottom line still withholds as not_responsive", async () => {
  const { done } = await ask({
    unaddressed: [FACET],
    draft: `What this means:\n${QUOTE} [SO 1]\n\nSettlement: supported`,
  });
  assert.equal(done.fallbackCode, "not_responsive");
  assert.equal(done.answerState, "not_answered");
});

test("R4 6b: earlier withholding paths are unchanged when the validator also reports a facet", async () => {
  const sites: Array<{ code: string; name: string; input: Case }> = [
    {
      code: "invalid_citations", name: "invalid_citations",
      input: { draft: `Bottom line:\n${QUOTE} [SO 1 (2019)].\n\nWhat this means:\n${QUOTE} [SO 1]\n\nSettlement: supported` },
    },
    { code: "no_grounded_claims", name: "no_grounded_claims", input: { draft: "A note outside the answer sections. [SO 1]" } },
    { code: "prune_emptied_draft", name: "prune_emptied_draft", input: { draft: `Bottom line:\n${QUOTE} [SO 1; SO 999]\n\nSettlement: supported` } },
    { code: "no_authority_selected", name: "no_authority_selected", input: { pack: [] } },
    // F3 (held): a verified qualification-only pack is now an honest partial; an implementation-only pack still withholds.
    { code: "no_authority_selected", name: "no_governing_witness", input: { role: "implementation" } },
  ];
  for (const site of sites) {
    for (const unaddressed of [[], [FACET]]) {
      const { done, validatorCalls } = await ask({ ...site.input, unaddressed });
      const label = `${site.name} facets=${unaddressed.length}`;
      assert.equal(done.fallbackCode, site.code, label);
      assert.equal(done.answerState, "not_answered", label);
      assert.equal(validatorCalls, 0, label);
      assert.equal(JSON.stringify(done).includes(FACET), false, label);
    }
  }
});

test("R4 6b: claim-check withholding is unchanged, and with a facet keeps the base not_responsive verdict", async () => {
  const rows: Array<{ name: string; input: Case }> = [
    { name: "all rejected after a rewrite", input: { draft: `Bottom line:\nStanding Order 39 lets the House sit [SO 1].\n\nWhat this means:\n${QUOTE} [SO 1].\n\nSettlement: supported`, reject: ["claim-1", "claim-2"] } },
    { name: "deterministic count veto on the Bottom line", input: { draft: `Bottom line:\nThe House needs 25 members to sit [SO 1].\n\nWhat this means:\n${QUOTE} [SO 1].\n\nSettlement: supported` } },
    { name: "only claim rejected", input: { draft: `Bottom line:\n${QUOTE} [SO 1]\n\nSettlement: supported`, reject: ["claim-1"] } },
  ];
  for (const row of rows) {
    const plain = await ask({ ...row.input, unaddressed: [] });
    assert.equal(plain.done.fallbackCode, "bottom_line_lost", row.name);
    const facet = await ask({ ...row.input, unaddressed: [FACET] });
    assert.equal(facet.done.fallbackCode, "not_responsive", row.name);
    assert.equal(facet.done.answerState, "not_answered", row.name);
  }
  // A deterministic count veto off the Bottom line: no facet prunes and serves; a facet keeps not_responsive.
  const offBottom = { draft: `Bottom line:\n${QUOTE} [SO 1].\n\nWhat this means:\nThe House needs 25 members to sit [SO 1].\n\nSettlement: supported` };
  assert.equal((await ask({ ...offBottom, unaddressed: [] })).done.fallbackCode, "none");
  assert.equal((await ask({ ...offBottom, unaddressed: [FACET] })).done.fallbackCode, "not_responsive");
});

test("R4 6b: call order keeps every withholding site and runs the partial through the normal served path", () => {
  const source = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
  const at = (needle: string) => {
    const index = source.indexOf(needle);
    assert.ok(index >= 0, needle);
    return index;
  };
  const firstValidate = at("task: \"answer.validate\"");
  for (const code of ["no_authority_selected", "invalid_citations", "ungrounded_mentions", "no_grounded_claims"]) {
    assert.ok(at(`fallbackCode = "${code}"`) < firstValidate, code);
  }
  const facetGate = at("const facetOnlyGap");
  const facetCheck = at("if (facetOnlyGap || qualificationOnlyPack) {");
  const lost = [...source.matchAll(/fallbackCode = ![A-Za-z]+ \? "bottom_line_lost" : "validation_rejected"/g)].map((match) => match.index ?? -1);
  assert.equal(lost.length, 2);
  for (const index of lost) assert.ok(index > facetCheck);
  // No separate served return: the partial reaches the one normal done, after the canonicaliser and the hedge.
  const canonical = at("finalAnswer = canonicalCitationBrackets(finalAnswer, grammarAuthorities);");
  const hedge = at("finalAnswer = applyStructuredHedge(finalAnswer, assessCitations(finalAnswer, grammarAuthorities)");
  const served = at("authorities: shownAuthorities,");
  assert.ok(facetGate < facetCheck && facetCheck < canonical && canonical < hedge && hedge < served);
  const facetBlock = source.slice(facetCheck, source.indexOf("const initialPruned", facetCheck));
  assert.equal((facetBlock.match(/return;/g) ?? []).length, 1);
  assert.equal(facetBlock.includes("withholdNotResponsive();"), true);
  assert.equal(facetBlock.includes("send("), false);
  assert.equal(facetBlock.includes("unaddressedParts.join"), false);
});

test("R4 6b: the citation canonicaliser and the [citation not verified] marker apply on the partial path as on the normal path", async () => {
  const pack = [authority("SO 1", "s1"), authority("SO 2", "s2"), authority("48/2", "r48", "speakers_rulings")];
  const draft = [
    "Bottom line:",
    `${QUOTE} [SO 1, 2].`,
    "",
    "What this means:",
    `${QUOTE} [48/2].`,
    `${QUOTE} [SO 1(9)-(12)].`,
    "",
    "Settlement: supported",
  ].join("\n");
  const base = { pack, draft, selects: ["SO 1", "SO 2", "48/2"] };
  const control = await ask({ ...base, unaddressed: [] });
  const partial = await ask({ ...base, unaddressed: [FACET] });
  assert.equal(control.done.fallbackCode, "none");
  assert.equal(partial.done.fallbackCode, "none");
  assert.equal(partial.done.answerState, "partial");
  assert.equal(partial.done.answerText, control.done.answerText);
  const answer = String(partial.done.answerText);
  assert.match(answer, /\[SO 1\] \[SO 2\]\./);
  assert.match(answer, /\[SR 48\/2\]\./);
  assert.equal(answer.includes("[SO 1, 2]"), false);
  assert.equal(answer.includes("[48/2]"), false);
  assert.match(answer, /\[citation not verified\]/);
  assert.deepEqual(partial.done.authorities, control.done.authorities);
});
