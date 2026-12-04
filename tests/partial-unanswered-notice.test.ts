// R4b: the one notice shown beside the partial status when the claim check flagged an
// unanswered facet (the R4 facet-only honest partial). Mocks only; no network call.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnswerStatusLine } from "../components/open-order/AnswerStatusLine";
import type { EditionFacts } from "../lib/edition-facts";
import {
  FORBIDDEN_STATUS_WORDS,
  STATUS_EXPLANATIONS,
  UNANSWERED_PART_NOTICE,
  buildStatusLine,
  parseStatusLine,
  statusLineFromEvents,
} from "../lib/open-order/status-line";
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
  facts?: EditionFacts;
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
      loadEditionFacts: async () => input.facts ?? EF_OK,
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

const NOTICE = "Part of your question was not answered.";
const NOTICE_SPAN = `<span class="aiAnswerStatusNotice">${NOTICE}</span>`;
const D = (bottom: string, meaning: string, trailer = "Settlement: supported") =>
  `Bottom line:\n${bottom}\n\nWhat this means:\n${meaning}\n\n${trailer}`;

function rendered(done: Record<string, unknown>): string {
  const line = statusLineFromEvents([{ event: "done", data: done }]);
  return renderToStaticMarkup(createElement(AnswerStatusLine, { line }));
}

function assertNoNotice(events: Event[], done: Record<string, unknown>, label: string) {
  assert.equal(JSON.stringify(events).includes(NOTICE), false, label);
  assert.equal(Object.prototype.hasOwnProperty.call(done.statusLine ?? {}, "unansweredPart"), false, label);
  assert.equal(rendered(done).includes(NOTICE), false, label);
  assert.equal(rendered(done).includes("aiAnswerStatusNotice"), false, label);
}

test("R4b notice: the one new string is byte-exact, uses no forbidden status word and lives only in status-line.ts", () => {
  assert.equal(UNANSWERED_PART_NOTICE, NOTICE);
  assert.equal(Buffer.byteLength(UNANSWERED_PART_NOTICE, "utf8"), 39);
  for (const pattern of FORBIDDEN_STATUS_WORDS) assert.equal(pattern.test(NOTICE), false);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx|js|mjs)$/.test(entry.name) && !path.endsWith("lib/open-order/status-line.ts")) files.push(path);
    }
  };
  for (const root of ["app", "components", "hooks", "lib"]) walk(root);
  for (const path of files) assert.equal(readFileSync(path, "utf8").includes(NOTICE), false, path);
});

test("R4b notice: the facet-only honest partial shows the notice beside the partial status, and no facet text", async () => {
  const { events, done } = await ask({ unaddressed: [FACET, "second facet"] });
  assert.equal(done.fallbackCode, "none");
  assert.equal(done.answerState, "partial");
  const line = done.statusLine as { status?: string; unansweredPart?: unknown; text?: string };
  assert.equal(line.status, "partial");
  assert.equal(line.unansweredPart, true);
  assert.equal(String(line.text).includes(NOTICE), false);
  const html = rendered(done);
  // Visible text items 1 and 2: the notice sits inside the chip, straight after "Status: partial".
  assert.ok(html.includes(`<strong class="aiAnswerStatusChip" data-status="partial">Status: partial ${NOTICE_SPAN}</strong> <span class="aiAnswerStatusExplanation">${STATUS_EXPLANATIONS.partial}</span>`));
  assert.equal((html.match(/Part of your question was not answered\./g) ?? []).length, 1);
  assert.equal(String(done.answerText).includes(NOTICE), false);
  const blob = JSON.stringify(events);
  assert.equal(blob.includes(FACET), false);
  assert.equal(blob.includes("second facet"), false);
  assert.equal(html.includes(FACET), false);
});

test("R4b notice: absent on the fully responsive control and on every non-facet partial", async () => {
  const pack = [authority("SO 1", "s1"), authority("SO 2", "s2")];
  const cases: Array<[string, Case, string]> = [
    ["fully responsive control", { unaddressed: [] }, "supported"],
    ["claim withheld after checking", { unaddressed: [], reject: ["claim-2"] }, "partial"],
    ["placeholder line", { unaddressed: [], pack, selects: ["SO 1", "SO 2"], draft: D(`${QUOTE} [SO 1].`, `${QUOTE} [SO 1(9)-(12)].`) }, "partial"],
    ["model settlement partial", { unaddressed: [], draft: D(`${QUOTE} [SO 1]`, `${QUOTE} [SO 1]`, "Settlement: partial") }, "partial"],
    ["retrieval partial", { unaddressed: [], draft: D(`${QUOTE} [SO 1]`, `${QUOTE} [SO 1]`, "Settlement: supported\nUnresolved: retrieval_uncertainty: cross-reference chain truncated") }, "partial"],
    ["model trailer naming an unaddressed facet", { unaddressed: [], draft: D(`${QUOTE} [SO 1]`, `${QUOTE} [SO 1]`, "Settlement: partial\nUnresolved: coverage_gap: unaddressed facet") }, "partial"],
  ];
  for (const [label, input, state] of cases) {
    const { events, done } = await ask(input);
    assert.equal(done.fallbackCode, "none", label);
    assert.equal(done.answerState, state, label);
    assertNoNotice(events, done, label);
  }
});

test("R4b notice: absent on every decline path, including a facet with a failing claim, and on a not verified status", async () => {
  const cases: Array<[string, Case, string]> = [
    ["does not answer, with facet", { answers: false, unaddressed: [FACET] }, "not_responsive"],
    ["does not answer, no facet", { answers: false, unaddressed: [] }, "not_responsive"],
    ["facet with a rejected claim", { unaddressed: [FACET], reject: ["claim-2"] }, "not_responsive"],
    ["facet with a count veto", { unaddressed: [FACET], draft: D(`${QUOTE} [SO 1].`, "The House needs 25 members to sit [SO 1].") }, "not_responsive"],
    ["facet without a Bottom line", { unaddressed: [FACET], draft: `What this means:\n${QUOTE} [SO 1]\n\nSettlement: supported` }, "not_responsive"],
    ["invalid citations", { unaddressed: [FACET], draft: D(`${QUOTE} [SO 1 (2019)].`, `${QUOTE} [SO 1]`) }, "invalid_citations"],
    ["no grounded claims", { unaddressed: [FACET], draft: "A note outside the answer sections. [SO 1]" }, "no_grounded_claims"],
    ["prune emptied draft", { unaddressed: [FACET], draft: `Bottom line:\n${QUOTE} [SO 1; SO 999]\n\nSettlement: supported` }, "prune_emptied_draft"],
    ["no authority", { unaddressed: [FACET], pack: [] }, "no_authority_selected"],
    // F3 (held): a verified qualification-only pack is now an honest partial; an implementation-only pack still withholds.
    ["no governing witness", { unaddressed: [FACET], role: "implementation" }, "no_authority_selected"],
    ["bottom line lost", { unaddressed: [], reject: ["claim-1", "claim-2"] }, "bottom_line_lost"],
  ];
  for (const [label, input, code] of cases) {
    const { events, done } = await ask(input);
    assert.equal(done.fallbackCode, code, label);
    assert.equal((done.statusLine as { status?: string }).status, "not_verified", label);
    assertNoNotice(events, done, label);
  }
  // The facet-only partial under an unverified edition: the status is not verified, so the notice is not shown.
  const unverified = await ask({ unaddressed: [FACET], facts: { ok: false, reason: "query_failed" } });
  assert.equal(unverified.done.fallbackCode, "none");
  assert.equal((unverified.done.statusLine as { status?: string }).status, "not_verified");
  assertNoNotice(unverified.events, unverified.done, "unverified edition");
  assert.equal(JSON.stringify(unverified.events).includes(FACET), false);
});

test("R4b notice: the status component renders it only on a partial line that carries the flag", () => {
  const EF = { ok: true, edition: "2026", inForce: "2 Oct 2026", asAt: "29 Nov 2026", corpusId: "34b59245" } as const;
  const flagged = buildStatusLine({ editionFacts: EF, displayStatus: "partial", unansweredPart: true });
  assert.equal(flagged.unansweredPart, true);
  const html = renderToStaticMarkup(createElement(AnswerStatusLine, { line: flagged }));
  assert.equal(/\stitle=/.test(html), false);
  assert.ok(html.includes(`>Status: partial ${NOTICE_SPAN}</strong>`));
  for (const status of ["supported", "not_verified"] as const) {
    const line = buildStatusLine({ editionFacts: EF, displayStatus: status, unansweredPart: true });
    assert.equal(Object.prototype.hasOwnProperty.call(line, "unansweredPart"), false, status);
    assert.equal(renderToStaticMarkup(createElement(AnswerStatusLine, { line })).includes(NOTICE), false, status);
  }
  const plain = buildStatusLine({ editionFacts: EF, displayStatus: "partial" });
  assert.equal(Object.prototype.hasOwnProperty.call(plain, "unansweredPart"), false);
  assert.equal(renderToStaticMarkup(createElement(AnswerStatusLine, { line: plain })).includes(NOTICE), false);
  const forced = buildStatusLine({ editionFacts: { ok: false, reason: "query_failed" }, displayStatus: "partial", unansweredPart: true });
  assert.equal(forced.status, "not_verified");
  assert.equal(Object.prototype.hasOwnProperty.call(forced, "unansweredPart"), false);
  const hand = { text: "Status: supported", status: "supported", tooltip: "x", unansweredPart: true } as unknown as Parameters<typeof AnswerStatusLine>[0]["line"];
  assert.equal(renderToStaticMarkup(createElement(AnswerStatusLine, { line: hand })).includes(NOTICE), false);
});

test("R4b notice: the client parser keeps the flag only as true on a partial line", () => {
  const base = { text: "Status: partial", status: "partial", tooltip: "t" };
  assert.equal(parseStatusLine({ ...base, unansweredPart: true }).unansweredPart, true);
  for (const value of ["true", 1, false, null, FACET]) {
    assert.equal(Object.prototype.hasOwnProperty.call(parseStatusLine({ ...base, unansweredPart: value }), "unansweredPart"), false, String(value));
  }
  for (const status of ["supported", "not_verified"]) {
    assert.equal(Object.prototype.hasOwnProperty.call(parseStatusLine({ ...base, status, unansweredPart: true }), "unansweredPart"), false, status);
  }
  assert.equal(Object.prototype.hasOwnProperty.call(parseStatusLine(null), "unansweredPart"), false);
});
