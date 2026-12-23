// Authority recovery is default-off and active only when OPEN_ORDER_AUTHORITY_RECOVERY is exactly "1".
// Synthetic standing orders only. Mocks: no provider, database or network.
import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { classifyCiteTarget, parseActorPowerQuestion } from "../lib/ai/cite-target";
import { quoteAttestsPlannerAct } from "../lib/ai/act-attestation";
import {
  AUTHORITY_RECOVERY_ENV,
  authorityRecoveryEnabled,
  plannerActRecord,
  unitGovernsAskedAct,
  unitGovernsInOtherWords,
  type PlannerActRecord,
} from "../lib/ai/authority-recovery";
import { applyCodeAdmission, type V40Authority, type V40Review } from "../lib/ai/scenario-adjudication";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { quoteAttestsActAndObject } from "../lib/procedural-mechanisms";
import { withheldDiagnostics } from "../lib/open-order/withheld-payload";
import type { ProceduralSearchResponse, ProceduralSearchResult } from "../lib/procedural-search";
import { EF_OK, answerDraft } from "./answer-route-harness";

if (!process.env.DATABASE_URL) process.env.DATABASE_URL = "postgresql://localhost/open_order_route_test?sslmode=disable";

const DIRECTION = "A direction on the debate is given by the Chair after written notice is received.";
const INTERRUPT = "The House may interrupt the sitting for a stated period when the presiding officer agrees.";
const POSTPONE = "The Clerk may postpone the division until notice has been given in writing.";
const CLOSE = "The House may close the sitting for a stated period when the presiding officer agrees.";

const DIRECT = { action: "direct the debate", verb: "direct", object: "debate" };
const SUSPEND = { action: "suspend the sitting", verb: "suspend", object: "sitting" };
const DIRECT_QUESTION = "Who may direct the debate?";
const INTERRUPT_QUESTION = "May the House interrupt the sitting for a stated period?";

function unit(label: string, id: string, body: string): ProceduralSearchResult {
  return {
    sectionId: id, sectionKey: id, citationLabel: label, heading: "Constructed rule",
    path: ["Order in debate"], pathText: "Order in debate", documentSlug: "standing-orders",
    documentTitle: "Standing Orders", documentCorpus: "standing_orders", sourceUrl: null, sourceAnchor: null,
    rank: 1, sectionRank: 1, pathRank: 0, bodyRank: 0, chunkRank: null, clusterSupportCount: 1,
    sectionContent: body,
    matchSignals: { exactSectionKeyMatch: false, exactCitationMatch: false, exactHeadingMatch: false,
      headingPhraseMatch: false, bodyPhraseMatch: false, pathPhraseMatch: false },
  };
}

function envWith(value?: string): NodeJS.ProcessEnv {
  return (value === undefined ? {} : { [AUTHORITY_RECOVERY_ENV]: value }) as NodeJS.ProcessEnv;
}

test("the selector is active only when the variable is exactly 1", () => {
  assert.equal(authorityRecoveryEnabled(envWith()), false);
  assert.equal(authorityRecoveryEnabled(envWith("1")), true);
  for (const value of ["", "0", "true", "yes", "11", " 1"]) {
    assert.equal(authorityRecoveryEnabled(envWith(value)), false, value);
  }
});

test("a unit governs the asked act in another form, and a different act does not", () => {
  assert.equal(quoteAttestsActAndObject(DIRECTION, DIRECT.action, DIRECT.verb, DIRECT.object), false);
  assert.equal(quoteAttestsPlannerAct(DIRECTION, DIRECT.action ?? ""), false);
  assert.equal(unitGovernsAskedAct(DIRECTION, DIRECT, DIRECT_QUESTION), true);
  assert.equal(parseActorPowerQuestion(DIRECT_QUESTION)?.verbStem, "direct");
  assert.equal(classifyCiteTarget(
    { sectionId: "s8801", citationLabel: "SO 8801", sectionContent: DIRECTION },
    parseActorPowerQuestion(DIRECT_QUESTION)!,
  ).class, "other");

  assert.equal(quoteAttestsActAndObject(INTERRUPT, SUSPEND.action, SUSPEND.verb, SUSPEND.object), false);
  assert.equal(unitGovernsAskedAct(INTERRUPT, SUSPEND, INTERRUPT_QUESTION), true);
  assert.equal(unitGovernsAskedAct(POSTPONE, SUSPEND, INTERRUPT_QUESTION), false);
  assert.equal(unitGovernsAskedAct(CLOSE, SUSPEND, INTERRUPT_QUESTION), false);
  assert.equal(unitGovernsAskedAct(POSTPONE, DIRECT, DIRECT_QUESTION), false);
  assert.equal(unitGovernsInOtherWords(DIRECTION, DIRECT, DIRECT_QUESTION), true);
  assert.equal(unitGovernsInOtherWords(
    "A member moves that the panel pause only after the current speaker finishes.",
    { action: "move that the panel pause", verb: "move", object: "pause" },
    "Which member can move that the review panel pause and resume later?",
  ), false);
  assert.deepEqual(plannerActRecord({ action: " direct the debate ", verb: "direct", object: " debate " }), {
    action: "direct the debate", verb: "direct", object: "debate",
  });
});

test("the withheld diagnosis carries the planner act only while authority recovery is on", () => {
  const full = {
    planner: {
      hasMaterialFacts: false,
      hasAffectedPerson: false,
      action: "direct the debate",
      verb: "direct",
      object: "debate",
      question: "Who may direct the debate?",
      prompt: "plan this question",
      queryHash: "abc123def456",
    },
  };
  const previous = process.env[AUTHORITY_RECOVERY_ENV];
  delete process.env[AUTHORITY_RECOVERY_ENV];
  try {
    const off = withheldDiagnostics(full).planner as Record<string, unknown>;
    assert.deepEqual(off, { hasMaterialFacts: false, hasAffectedPerson: false });
    process.env[AUTHORITY_RECOVERY_ENV] = "1";
    const on = withheldDiagnostics(full).planner as Record<string, unknown>;
    assert.deepEqual(on, {
      hasMaterialFacts: false,
      hasAffectedPerson: false,
      action: "direct the debate",
      verb: "direct",
      object: "debate",
    });
    assert.equal("question" in on, false);
    assert.equal("prompt" in on, false);
    assert.equal("queryHash" in on, false);
  } finally {
    if (previous === undefined) delete process.env[AUTHORITY_RECOVERY_ENV];
    else process.env[AUTHORITY_RECOVERY_ENV] = previous;
  }
});

test("code admission keeps a governing witness of the asked act only when the predicate says so", () => {
  const direction = source("s8801", "SO 8801", DIRECTION);
  const postpone = source("s8802", "SO 8802", POSTPONE);
  const review = quoted([
    [direction, "governing", "act_attestation_unconfirmed"],
    [postpone, "governing", "act_attestation_unconfirmed"],
  ]);
  const off = applyCodeAdmission(review, new Set(["s8801", "s8802"]));
  assert.equal(off.reason, "v40_no_governing_witness");
  assert.deepEqual(off.authorities, []);
  const on = applyCodeAdmission(review, new Set(["s8801", "s8802"]), (item) =>
    unitGovernsAskedAct(item.sectionContent, DIRECT, DIRECT_QUESTION));
  assert.equal(on.reason, "v40_quoted_source_adjudication");
  assert.deepEqual(on.authorities.map((item) => item.citationLabel), ["SO 8801"]);
  assert.equal(on.dispositions.find((row) => row.citationLabel === "SO 8801")?.reason, "verified_source_witness");
  assert.equal(on.dispositions.find((row) => row.citationLabel === "SO 8802")?.status, "rejected");
  assert.deepEqual(on.qualifications, ["act_attestation_unconfirmed"]);
  const only = applyCodeAdmission(quoted([[direction, "governing", "act_attestation_unconfirmed"]]), new Set(["s8801"]), (item) =>
    unitGovernsAskedAct(item.sectionContent, DIRECT, DIRECT_QUESTION));
  assert.deepEqual(only.authorities.map((item) => item.citationLabel), ["SO 8801"]);
  assert.deepEqual(only.qualifications, []);
});

type RouteCase = {
  question: string;
  kind: "incident" | "procedure";
  facts: string[];
  action: string;
  verb: string;
  object: string;
  pack: ProceduralSearchResult[];
  retrieved: ProceduralSearchResult[];
  selector: "1" | "off" | "true";
};

async function runRoute(s: RouteCase) {
  const previous = process.env[AUTHORITY_RECOVERY_ENV];
  if (s.selector === "off") delete process.env[AUTHORITY_RECOVERY_ENV];
  else process.env[AUTHORITY_RECOVERY_ENV] = s.selector;
  const calls: string[] = [];
  let plannerAct: PlannerActRecord | null = null;
  try {
    const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
      request.onProviderAttemptStart?.("mock");
      const ok = (value: unknown): T => {
        request.validate?.(value);
        request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
        return value as T;
      };
      const sys = request.systemInstruction;
      if (sys.includes("fresh bounded review")) {
        calls.push("recovery");
        return ok({ selected: [], remainingUncertainties: [], explanation: "constructed" });
      }
      if (sys.includes("PROCEDURAL SOURCE adjudicator")) {
        calls.push("adjudication");
        const picked = s.pack[0] ?? s.retrieved[0];
        return ok({
          selected: picked ? [{
            citationLabel: picked.citationLabel, role: "governing", exactQuote: picked.sectionContent,
            actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "constructed",
          }] : [],
          remainingUncertainties: [], explanation: "constructed",
        });
      }
      if (sys.includes("ONLY planning targeted retrieval")) {
        calls.push("plan");
        return ok({
          intent: "explain_rule", preferredCorpus: null, searchQueries: ["constructed rule"], salientTerms: ["rule"],
          notes: "constructed",
          situation: {
            kind: s.kind, actor: "member", setting: "Chamber", action: s.action, affectedPerson: "",
            proceduralMoment: "debate", decisionQuestion: s.question, materialFacts: s.facts,
            verb: s.verb, object: s.object,
          },
        });
      }
      calls.push("check");
      const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
      return ok({
        claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
        responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
      });
    };
    const streamText = async (request: AiStreamTextRequest): Promise<string> => {
      request.onProviderAttemptStart?.("mock");
      request.onProviderAttempt?.({ model: "mock", outcome: "ok" });
      calls.push("draft");
      const label = (s.pack[0] ?? s.retrieved[0])?.citationLabel ?? "SO 8801";
      return answerDraft([["Bottom line", [`The constructed rule applies [${label}].`]]]);
    };
    const { runAnswerRoute } = await import("../lib/open-order/answer-route");
    const response = await runAnswerRoute(new NextRequest("http://localhost/api/ai/answer", {
      method: "POST", body: JSON.stringify({ question: s.question }),
    }), {
      generateJson, streamText, loadEditionFacts: async () => EF_OK, loadHeadings: async () => [],
      searchProceduralAuthorities: async (): Promise<ProceduralSearchResponse> => ({
        query: "q", corpus: null, limit: 10, offset: 0, total: s.retrieved.length, hasMore: false, results: s.retrieved,
      }),
      selectV517ProductionAuthorities: async () => ({
        finalAuthorities: s.pack, prePruneLabels: [], selectedLabels: s.pack.map((item) => item.citationLabel),
        prunedRedundant: [], minObligationCoverage: 1, allObligationsComplete: true,
        obligationDetails: [{ coverage: 1, complete: true }], candidateCount: s.retrieved.length,
        evidenceAdmission: "constructed", rejectedAuthorities: [],
      }) as never,
      observeTerminal: (seen) => { plannerAct = seen.plannerAct; },
    });
    const text = await response.text();
    let done: Record<string, unknown> = {};
    let diagnostics: Record<string, unknown> = {};
    for (const block of text.split("\n\n")) {
      let event = "";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      if (event === "done" && data.length) done = JSON.parse(data.join("\n")) as Record<string, unknown>;
      if (event === "diagnostics" && data.length) diagnostics = JSON.parse(data.join("\n")) as Record<string, unknown>;
    }
    const shown = ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel);
    return {
      shown, abstained: done.abstained, fallbackCode: done.fallbackCode, calls, plannerAct,
      diagnostics: diagnostics as { planner?: Record<string, unknown> },
    };
  } finally {
    if (previous === undefined) delete process.env[AUTHORITY_RECOVERY_ENV];
    else process.env[AUTHORITY_RECOVERY_ENV] = previous;
  }
}

function source(id: string, label: string, body: string): V40Authority {
  return {
    sectionId: id, citationLabel: label, documentCorpus: "standing_orders", heading: "Constructed rule",
    path: ["Order in debate"], sectionContent: body,
  };
}

function quoted(rows: Array<[V40Authority, "governing", string]>): V40Review<V40Authority> {
  return {
    authorities: rows.map(([item]) => item),
    accepted: rows.map(([item]) => item.citationLabel),
    rejected: [], gaps: [], reason: "v40_quoted_source_adjudication",
    dispositions: rows.map(([item, role, reason]) => ({
      citationLabel: item.citationLabel, corpus: item.documentCorpus, status: "admitted" as const, reason, role,
    })),
    unavailableNominations: 0,
    qualifications: ["act_attestation_unconfirmed"],
    rejectedGoverning: [],
  };
}

test("with the selector off the same inputs stay empty, and with it on a governing unit stays", async () => {
  const direction = unit("SO 8801", "s8801", DIRECTION);
  const postpone = unit("SO 8802", "s8802", POSTPONE);
  const interrupt = unit("SO 8803", "s8803", INTERRUPT);

  const explainOff = await runRoute({
    question: INTERRUPT_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [interrupt], retrieved: [interrupt], selector: "off",
  });
  assert.equal(explainOff.abstained, true);
  assert.deepEqual(explainOff.shown, []);
  assert.equal(explainOff.fallbackCode, "no_authority_selected");
  assert.deepEqual(explainOff.plannerAct, { action: SUSPEND.action, verb: SUSPEND.verb, object: SUSPEND.object });
  assert.deepEqual(explainOff.diagnostics.planner, { hasMaterialFacts: false, hasAffectedPerson: false });

  const explainOn = await runRoute({
    question: INTERRUPT_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [interrupt], retrieved: [interrupt], selector: "1",
  });
  assert.equal(explainOn.abstained, false);
  assert.deepEqual(explainOn.shown, ["SO 8803"]);
  assert.ok(!explainOn.calls.includes("adjudication"));

  const explainOther = await runRoute({
    question: INTERRUPT_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [unit("SO 8804", "s8804", CLOSE)], retrieved: [unit("SO 8804", "s8804", CLOSE)], selector: "1",
  });
  assert.equal(explainOther.abstained, true);
  assert.deepEqual(explainOther.shown, []);
  assert.deepEqual(explainOther.diagnostics.planner, {
    hasMaterialFacts: false,
    hasAffectedPerson: false,
    action: SUSPEND.action,
    verb: SUSPEND.verb,
    object: SUSPEND.object,
  });

  const notExact = await runRoute({
    question: INTERRUPT_QUESTION, kind: "procedure", facts: [], ...SUSPEND, pack: [interrupt], retrieved: [interrupt], selector: "true",
  });
  assert.equal(notExact.abstained, true);
  assert.deepEqual(notExact.shown, []);

  const incidentOff = await runRoute({
    question: INTERRUPT_QUESTION, kind: "incident", facts: ["a sitting is under way"], ...SUSPEND,
    pack: [interrupt], retrieved: [interrupt], selector: "off",
  });
  assert.equal(incidentOff.abstained, true);
  assert.deepEqual(incidentOff.shown, []);
  assert.ok(incidentOff.calls.includes("adjudication"));

  const incidentOn = await runRoute({
    question: INTERRUPT_QUESTION, kind: "incident", facts: ["a sitting is under way"], ...SUSPEND,
    pack: [interrupt], retrieved: [interrupt], selector: "1",
  });
  assert.equal(incidentOn.abstained, false);
  assert.deepEqual(incidentOn.shown, ["SO 8803"]);

  const incidentOther = await runRoute({
    question: INTERRUPT_QUESTION, kind: "incident", facts: ["a sitting is under way"], ...SUSPEND,
    pack: [postpone], retrieved: [postpone], selector: "1",
  });
  assert.equal(incidentOther.abstained, true);
  assert.deepEqual(incidentOther.shown, []);

  const emptyOff = await runRoute({
    question: DIRECT_QUESTION, kind: "procedure", facts: [], ...DIRECT, pack: [], retrieved: [direction], selector: "off",
  });
  assert.equal(emptyOff.abstained, true);
  assert.deepEqual(emptyOff.shown, []);
  assert.ok(!emptyOff.calls.includes("adjudication"));

  const emptyOn = await runRoute({
    question: DIRECT_QUESTION, kind: "procedure", facts: [], ...DIRECT, pack: [], retrieved: [direction, postpone], selector: "1",
  });
  assert.equal(emptyOn.abstained, false);
  assert.deepEqual(emptyOn.shown, ["SO 8801"]);
  assert.ok(!emptyOn.calls.includes("adjudication"));
  assert.ok(!emptyOn.calls.includes("recovery"));

  const citeOff = await runRoute({
    question: DIRECT_QUESTION, kind: "procedure", facts: [], ...DIRECT, pack: [direction], retrieved: [direction], selector: "off",
  });
  assert.equal(citeOff.abstained, true);
  assert.deepEqual(citeOff.shown, []);

  const citeOn = await runRoute({
    question: DIRECT_QUESTION, kind: "procedure", facts: [], ...DIRECT, pack: [direction], retrieved: [direction], selector: "1",
  });
  assert.equal(citeOn.abstained, false);
  assert.deepEqual(citeOn.shown, ["SO 8801"]);

  const citeOther = await runRoute({
    question: DIRECT_QUESTION, kind: "procedure", facts: [], ...DIRECT, pack: [postpone], retrieved: [postpone], selector: "1",
  });
  assert.equal(citeOther.abstained, true);
  assert.deepEqual(citeOther.shown, []);
});
