// Retrieval slate is default-off and active only when OPEN_ORDER_RETRIEVAL_SLATE is exactly "1".
// Constructed units and questions only. Search and models are mocked. No measurement question is copied here.
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { governingCitations } from "../lib/ai/act-identity";
import { unitGovernsAskedAct } from "../lib/ai/authority-recovery";
import { carryRetrievalSlate, explainRuleKeepsUnit, retrievalSlateEnabled, RETRIEVAL_SLATE_BOUND, RETRIEVAL_SLATE_ENV } from "../lib/ai/retrieval-slate";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { answerDraft, authority, EF_OK } from "./answer-route-harness";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";
}

const MARKER = "What is the rule on the constructed slate marker?";
const MOVE = "May a member move a motion to suspend Standing Orders?";
const NOTE = { action: "note the marker", verb: "note", object: "marker" };
const ATTEST = "The House may note the marker before the record is closed.";
const OTHER = "The House may adjourn the sitting when the Speaker so decides.";

function row(id: string, label: string, body: string): ProceduralSearchResult {
  return { ...authority(label, id), heading: "Constructed rule", sectionContent: body, sectionKey: id };
}

test("the selector is active only when the variable is exactly 1", () => {
  const saved = process.env[RETRIEVAL_SLATE_ENV];
  try {
    delete process.env[RETRIEVAL_SLATE_ENV];
    assert.equal(retrievalSlateEnabled(), false);
    assert.equal(retrievalSlateEnabled({}), false);
    assert.equal(retrievalSlateEnabled({ [RETRIEVAL_SLATE_ENV]: "1" }), true);
    for (const value of ["", "0", "true", "yes", "11", " 1"]) {
      assert.equal(retrievalSlateEnabled({ [RETRIEVAL_SLATE_ENV]: value }), false, value);
    }
  } finally {
    if (saved === undefined) delete process.env[RETRIEVAL_SLATE_ENV];
    else process.env[RETRIEVAL_SLATE_ENV] = saved;
  }
});

test("the carry is two units, grantee-scope first, and does not copy the slate", () => {
  const units = ["a", "b", "c", "d", "e"].map((id) => row(id, `SO ${id}`, ATTEST));
  const admitted = new Set(["a"]);
  const carried = carryRetrievalSlate({
    admittedIds: admitted,
    slate: units,
    granteeScope: [units[4]],
  });
  assert.equal(RETRIEVAL_SLATE_BOUND, 2);
  assert.deepEqual(carried.map((unit) => unit.sectionId), ["e", "b"]);
  assert.equal(carried.some((unit) => admitted.has(unit.sectionId)), false);
  const emptyBody = { ...units[3], sectionContent: "  " };
  assert.deepEqual(carryRetrievalSlate({ admittedIds: new Set(), slate: [emptyBody], granteeScope: [] }), []);
});

test("a slate unit stays when no governing citation was returned, and a unit shown not to govern does not", () => {
  assert.equal(explainRuleKeepsUnit({ slate: true, citationCount: 0, storedStays: false, textAttests: true }), true);
  assert.equal(explainRuleKeepsUnit({ slate: true, citationCount: 0, storedStays: false, textAttests: false }), false);
  assert.equal(explainRuleKeepsUnit({ slate: true, citationCount: 2, storedStays: false, textAttests: true }), false);
  assert.equal(explainRuleKeepsUnit({ slate: false, citationCount: 0, storedStays: false, textAttests: true }), false);
  assert.equal(explainRuleKeepsUnit({ slate: true, citationCount: 1, storedStays: true, textAttests: false }), true);
});

type Silent = { sectionId: string; citationLabel: string; documentCorpus: string; reason: string };

async function runRoute(input: {
  slate: "1" | "off";
  question: string;
  pack: ProceduralSearchResult[];
  retrieved: ProceduralSearchResult[];
  silent?: Silent[];
  verb: string;
  object: string;
  action: string;
  cite: string[];
}) {
  const saved = [process.env[RETRIEVAL_SLATE_ENV], process.env.OPEN_ORDER_AUTHORITY_RECOVERY];
  process.env.OPEN_ORDER_AUTHORITY_RECOVERY = "1";
  if (input.slate === "1") process.env[RETRIEVAL_SLATE_ENV] = "1";
  else delete process.env[RETRIEVAL_SLATE_ENV];
  try {
    const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
      request.onProviderAttemptStart?.("mock");
      const ok = (value: unknown): T => {
        request.validate?.(value);
        request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
        return value as T;
      };
      const sys = request.systemInstruction;
      if (sys.includes("ONLY planning targeted retrieval")) {
        return ok({
          intent: "explain_rule", preferredCorpus: null, searchQueries: ["constructed rule"], salientTerms: ["rule"],
          notes: "constructed",
          situation: {
            kind: "procedure", actor: "", setting: "", action: input.action, affectedPerson: "",
            proceduralMoment: "", decisionQuestion: "", materialFacts: [],
            verb: input.verb, object: input.object,
          },
        });
      }
      if (sys.includes("PROCEDURAL SOURCE adjudicator") || sys.includes("fresh bounded review")) {
        return ok({ selected: [], remainingUncertainties: [], explanation: "constructed" });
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
      const lines = input.cite.map((label) => `The constructed rule applies [${label}].`);
      return answerDraft([["Bottom line", lines.length > 0 ? lines : ["The constructed rule applies."]]]);
    };
    const { runAnswerRoute } = await import("../lib/open-order/answer-route");
    const response = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", {
      method: "POST", body: JSON.stringify({ question: input.question }),
    }), {
      generateJson, streamText, loadEditionFacts: async () => EF_OK, loadHeadings: async () => [],
      searchProceduralAuthorities: async (params): Promise<ProceduralSearchResponse> => ({
        query: String(params?.q ?? "q"), corpus: null, limit: 10, offset: 0, total: input.retrieved.length, hasMore: false,
        results: input.retrieved,
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: input.pack,
        prePruneLabels: [],
        selectedLabels: input.pack.map((item) => item.citationLabel),
        prunedRedundant: [],
        minObligationCoverage: 1,
        allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }],
        candidateCount: input.retrieved.length,
        evidenceAdmission: "constructed",
        rejectedAuthorities: [],
        ...(input.silent ? { silentIneligible: input.silent } : {}),
      }),
    });
    const text = await response.text();
    let done: Record<string, unknown> = {};
    for (const block of text.split("\n\n")) {
      let event = "";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      if (event === "done" && data.length) done = JSON.parse(data.join("\n")) as Record<string, unknown>;
    }
    const shown = ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel);
    return { shown, abstained: done.abstained, fallbackCode: done.fallbackCode };
  } finally {
    if (saved[0] === undefined) delete process.env[RETRIEVAL_SLATE_ENV];
    else process.env[RETRIEVAL_SLATE_ENV] = saved[0];
    if (saved[1] === undefined) delete process.env.OPEN_ORDER_AUTHORITY_RECOVERY;
    else process.env.OPEN_ORDER_AUTHORITY_RECOVERY = saved[1];
  }
}

test("selector-off does not carry the slate, and a missing governing citation does not clear a slate unit", async () => {
  assert.equal(governingCitations({ action: NOTE.action, verb: NOTE.verb, object: NOTE.object }, MARKER).length, 0);
  const marker = row("sec-marker", "SO 8801", ATTEST);
  const other = row("sec-other", "SO 8802", OTHER);
  const off = await runRoute({
    slate: "off", question: MARKER, pack: [marker], retrieved: [marker, other],
    ...NOTE, cite: ["SO 8801"],
  });
  assert.deepEqual(off.shown, []);
  const on = await runRoute({
    slate: "1", question: MARKER, pack: [marker], retrieved: [marker, other],
    ...NOTE, cite: ["SO 8801", "SO 8802"],
  });
  assert.equal(on.abstained, false);
  assert.deepEqual(on.shown, ["SO 8801"]);
});

test("a bounded slate passes the selector and includes a grantee-scope unit", async () => {
  const units = [0, 1, 2, 3].map((index) => row(`sec-${index}`, `SO 881${index}`, ATTEST));
  const grantee = units[3];
  const run = await runRoute({
    slate: "1", question: MARKER, pack: [], retrieved: units,
    silent: [{ sectionId: grantee.sectionId, citationLabel: grantee.citationLabel, documentCorpus: grantee.documentCorpus, reason: "grantee-scope" }],
    ...NOTE, cite: units.map((unit) => unit.citationLabel),
  });
  assert.equal(run.abstained, false);
  assert.equal(run.shown.length, RETRIEVAL_SLATE_BOUND);
  assert.equal(run.shown.includes(grantee.citationLabel), true);
  assert.equal(run.shown.includes("SO 8812"), false);
});

test("a unit the stored act shows does not govern is still withheld", async () => {
  const citations = governingCitations({ action: "move a motion", verb: "move", object: "motion" }, MOVE);
  assert.ok(citations.length > 0);
  assert.equal(unitGovernsAskedAct({ sectionId: "so-50" }, { action: "move a motion", verb: "move", object: "motion" }, MOVE), false);
  const wrong = row("so-50", "SO 50", "A member may move a motion to suspend Standing Orders.");
  const run = await runRoute({
    slate: "1", question: MOVE, pack: [], retrieved: [wrong],
    verb: "move", object: "motion", action: "move a motion", cite: ["SO 50"],
  });
  assert.deepEqual(run.shown, []);
});
