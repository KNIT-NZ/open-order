// A Speakers ruling that only regulates a power is not governing without the unit that confers the
// power. On an actor-power question the rule never serves a ruling without its conferring unit; when
// that unit cannot be selected the item is withheld. Synthetic labels only (SO 990 and SR 990/1 to
// SR 991/1); bodies and questions are invented. Mocked providers; no database or network call.
import test from "node:test";
import assert from "node:assert/strict";
import {
  applyCiteTargetRule,
  citeTargetLatePass,
  citeTargetStop,
  classifyCiteTarget,
  hasConferringNonRuling,
  isRulingUnit,
  parseActorPowerQuestion,
  RULING_WITHOUT_CONFERRING,
  type ActorPowerAct,
  type CiteTargetMonitor,
} from "../lib/ai/cite-target";
import { rulingConferringGuard } from "../lib/ai/ruling-guard";
import { answerDraft, askRoute, authority } from "./answer-route-harness";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";

type Corpus = "standing_orders" | "speakers_rulings";
function unit(label: string, heading: string, content: string, corpus: Corpus = "standing_orders") {
  return { ...authority(label, `syn-${label}`, corpus), heading, sectionContent: content };
}

const SO990 = unit("SO 990", "Pause motion",
  "(1) A member may move that the review panel pause its review. On the motion being agreed to, the review resumes at the next meeting.\n\n"
  + "(2) The sponsor of a measure may move that the review panel pause its review and resume later at the same meeting.\n\n"
  + "(3) There is no amendment or debate on a motion to pause.");
// Regulates how the pause power is used; its wording reads like a grant.
const SR990_1 = unit("SR 990/1", "Pause motion",
  "A member may move that the review panel pause its review only once on each clause, and the chair may decline a repeated motion to pause as an abuse of the rules.",
  "speakers_rulings");
// Regulates the same power with no grant wording.
const SR990_2 = unit("SR 990/2", "Repeated pause motions",
  "Where the panel has rejected a motion to pause, no further pause motion is in order until the panel reaches a new clause.",
  "speakers_rulings");
// A ruling by corpus whose label does not look like a ruling label.
const RULING_BY_CORPUS = { ...SR990_1, sectionId: "syn-ruling-corpus", citationLabel: "Ruling 991" };
// A ruling by label, carried with the wrong corpus.
const RULING_BY_LABEL = { ...SR990_1, sectionId: "syn-ruling-label", citationLabel: "SR 991/1", documentCorpus: "standing_orders" as const };

const Q = "Can a member move that the review panel pause its review?";
const labels = (list: ReadonlyArray<{ citationLabel: string }>) => list.map((item) => item.citationLabel);

function act(question: string): ActorPowerAct {
  const parsed = parseActorPowerQuestion(question);
  assert.ok(parsed, "an actor-power question");
  return parsed;
}

test("a ruling is recognised by its corpus or by its label, and a Standing Order is not", () => {
  assert.equal(isRulingUnit(SR990_1), true);
  assert.equal(isRulingUnit(RULING_BY_CORPUS), true);
  assert.equal(isRulingUnit(RULING_BY_LABEL), true);
  assert.equal(isRulingUnit(SO990), false);
});

test("the regulating ruling reads as a grant to the classifier, so only the ruling check can stop it", () => {
  assert.equal(classifyCiteTarget(SR990_1, act(Q)).class, "conferring");
  assert.equal(classifyCiteTarget(SO990, act(Q)).class, "conferring");
  assert.equal(hasConferringNonRuling([SR990_1], act(Q)), false);
  assert.equal(hasConferringNonRuling([SR990_1, SO990], act(Q)), true);
});

test("rule: a ruling served alone with no conferring unit to select is withheld with the ruling STOP code", () => {
  const result = applyCiteTargetRule({ question: Q, served: [SR990_1], candidates: [SR990_1] });
  assert.equal(result.applies, true);
  assert.deepEqual(result.authorities, []);
  assert.equal(result.label, "withheld");
  assert.equal(result.monitor?.stop, "stop8_ruling_without_conferring");
  assert.equal(result.monitor?.withheldNoConferring, 0);
  assert.deepEqual(result.monitor?.mon5, { [RULING_WITHOUT_CONFERRING]: { "SR 990/1": 1 } });
});

test("rule: a ruling by corpus alone, or by label alone, is never served without its conferring unit", () => {
  for (const ruling of [RULING_BY_CORPUS, RULING_BY_LABEL]) {
    const result = applyCiteTargetRule({ question: Q, served: [ruling], candidates: [ruling] });
    assert.deepEqual(result.authorities, [], ruling.citationLabel);
    assert.equal(result.monitor?.stop, "stop8_ruling_without_conferring", ruling.citationLabel);
  }
});

test("rule: the conferring unit in the admitted set is selected and the ruling is served beside it", () => {
  const result = applyCiteTargetRule({ question: Q, served: [SR990_1], candidates: [SR990_1, SO990] });
  assert.equal(result.primaryId, SO990.sectionId);
  assert.deepEqual(labels(result.authorities), ["SO 990", "SR 990/1"]);
  assert.equal(result.monitor?.stop, null);
  assert.equal(result.monitor?.servedConferring, 1);
  assert.deepEqual(result.monitor?.added, ["SO 990"]);
});

test("rule: with both served the conferring unit is the primary, never the ruling", () => {
  const result = applyCiteTargetRule({ question: Q, served: [SR990_1, SO990], candidates: [SR990_1, SO990] });
  assert.equal(result.primaryId, SO990.sectionId);
  assert.deepEqual(labels(result.authorities), ["SR 990/1", "SO 990"]);
  assert.equal(result.monitor?.stop, null);
});

test("rule: with no swap-in allowed the ruling alone is withheld even when the conferring unit was admitted", () => {
  const result = applyCiteTargetRule({ question: Q, served: [SR990_1], candidates: [SR990_1, SO990], allowSwapIn: false });
  assert.deepEqual(result.authorities, []);
  assert.equal(result.monitor?.stop, "stop8_ruling_without_conferring");
});

test("STOP guard: a proposal led by a ruling stops; the same set led by the conferring unit passes", () => {
  const a = act(Q);
  const pack = [SR990_1, SO990];
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SR990_1, SO990], primaryId: SR990_1.sectionId }), "stop8_ruling_without_conferring");
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SR990_1] }), "stop8_ruling_without_conferring");
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SR990_1, SO990], primaryId: SO990.sectionId }), null);
});

test("late pass: a ruling left alone after the conferring unit is removed is withheld", () => {
  const a = act(Q);
  const late = citeTargetLatePass({ act: a, before: [SR990_1], ruled: [SO990], candidates: [SO990, SR990_1], after: [SR990_1], primaryId: SO990.sectionId });
  assert.deepEqual(late.authorities, []);
  assert.equal(late.stop, "stop8_ruling_without_conferring");
});

test("guard: outcome codes for each case, and a withhold only ever removes units", () => {
  assert.equal(rulingConferringGuard({ question: "What does the pause rule provide?", served: [SR990_1] }).outcome, "not_actor_power");
  assert.equal(rulingConferringGuard({ question: Q, served: [] }).outcome, "not_served");
  assert.equal(rulingConferringGuard({ question: Q, served: [SO990] }).outcome, "no_ruling");
  const both = rulingConferringGuard({ question: Q, served: [SR990_1, SO990] });
  assert.equal(both.outcome, "ruling_with_conferring");
  assert.deepEqual(labels(both.authorities), ["SR 990/1", "SO 990"]);
  for (const served of [[SR990_1], [SR990_2], [SR990_1, SR990_2]]) {
    const alone = rulingConferringGuard({ question: Q, served });
    assert.equal(alone.outcome, "withheld_ruling_without_conferring");
    assert.equal(alone.withheld, true);
    assert.equal(alone.reason, RULING_WITHOUT_CONFERRING);
    assert.deepEqual(alone.authorities, []);
  }
  // A ruling beside a unit that does not confer the asked act is still withheld.
  const other = unit("SO 991", "Adjourning a meeting", "Any member may move that the sitting be adjourned.");
  assert.equal(rulingConferringGuard({ question: Q, served: [SR990_1, other] }).outcome, "withheld_ruling_without_conferring");
});

test("guard: a withhold fails the cite-target monitor closed with the ruling STOP code and counts the units", () => {
  const ruled = applyCiteTargetRule({ question: Q, served: [SR990_1, SO990], candidates: [SR990_1, SO990] });
  const monitor = ruled.monitor as CiteTargetMonitor;
  assert.equal(monitor.servedConferring, 1);
  const guard = rulingConferringGuard({ question: Q, served: [SR990_1], monitor });
  assert.equal(guard.withheld, true);
  assert.equal(monitor.stop, "stop8_ruling_without_conferring");
  assert.equal(monitor.servedConferring, 0);
  assert.deepEqual(monitor.mon5[RULING_WITHOUT_CONFERRING], { "SR 990/1": 1 });
  const passed = applyCiteTargetRule({ question: Q, served: [SR990_1, SO990], candidates: [SR990_1, SO990] });
  rulingConferringGuard({ question: Q, served: [SR990_1, SO990], monitor: passed.monitor });
  assert.equal(passed.monitor?.stop, null);
  assert.equal(passed.monitor?.servedConferring, 1);
});

// Route level.
type Pick = { label: string; quote: string; role?: "governing" | "qualification" };
function providers(opts: { question: string; adjudicate: Pick[]; recover?: Pick[]; draft: string }) {
  const witness = (picks: Pick[]) => ({
    selected: picks.map((pick) => ({
      citationLabel: pick.label, role: pick.role ?? "governing", exactQuote: pick.quote,
      actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "synthetic",
    })),
    remainingUncertainties: [], explanation: "synthetic",
  });
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    const ok = (value: unknown): T => {
      request.validate?.(value);
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return value as T;
    };
    if (request.task === "source.recovery") return ok(witness(opts.recover ?? []));
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) return ok(witness(opts.adjudicate));
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      return ok({
        intent: "admissibility", preferredCorpus: null, searchQueries: ["pause motion"], salientTerms: ["pause"], notes: "synthetic",
        situation: {
          kind: "incident", actor: "member", setting: "Chamber", action: "", affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: opts.question,
          materialFacts: ["an occurrence was recorded"], verb: "move", object: "pause",
        },
      });
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) return ok({ bottomLine: opts.draft.split("\n")[1] ?? "" });
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({
      claims: found.map((match) => ({ id: match[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
    });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
    return opts.draft;
  };
  return { generateJson, streamText };
}

const GRANT_LINE = "A member may move that the review panel pause its review";
const draftCiting = (...cited: string[]) => answerDraft([["Bottom line", cited.map((label) => `${GRANT_LINE} [${label}].`)]]);
type Trace = { citeTarget?: Record<string, unknown> };
const listed = (done: Record<string, unknown>) => ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel);

test("route: the selector dropped the conferring unit, adjudication serves the ruling alone, and the item is withheld", async () => {
  const draft = draftCiting("SR 990/1");
  const { done } = await askRoute({
    question: Q, draft, authorities: [SO990, SR990_1], selected: [SR990_1],
    providers: providers({ question: Q, adjudicate: [{ label: "SR 990/1", quote: SR990_1.sectionContent }], draft }),
  });
  const trace = done.trace as Trace;
  assert.deepEqual(listed(done), []);
  assert.equal(done.answerState, "not_answered");
  assert.equal(trace.citeTarget?.stop, "stop8_ruling_without_conferring");
  assert.deepEqual(trace.citeTarget?.mon5, { [RULING_WITHOUT_CONFERRING]: { "SR 990/1": 1 } });
});

test("route: the conferring unit is admitted, so it is selected and the ruling is served beside it", async () => {
  const draft = draftCiting("SO 990", "SR 990/1");
  const { done } = await askRoute({
    question: Q, draft, authorities: [SO990, SR990_1], selected: [SO990, SR990_1],
    providers: providers({ question: Q, adjudicate: [{ label: "SR 990/1", quote: SR990_1.sectionContent }], draft }),
  });
  const trace = done.trace as Trace;
  assert.deepEqual(listed(done), ["SO 990", "SR 990/1"]);
  assert.equal(trace.citeTarget?.stop, null);
  assert.equal(trace.citeTarget?.servedConferring, 1);
});

test("route: a qualification-only pack holding only a ruling is withheld by the guard", async () => {
  const draft = draftCiting("SR 990/1");
  const { done } = await askRoute({
    question: Q, draft, authorities: [SR990_1, SO990],
    providers: providers({ question: Q, adjudicate: [{ label: "SR 990/1", quote: SR990_1.sectionContent, role: "qualification" }], recover: [], draft }),
  });
  const trace = done.trace as Trace;
  assert.equal("citeTarget" in trace, false);
  assert.deepEqual(listed(done), []);
  assert.equal(done.answerState, "not_answered");
});

test("route: a recovery serve that holds the conferring unit keeps the ruling beside it", async () => {
  const draft = draftCiting("SO 990", "SR 990/1");
  const { done } = await askRoute({
    question: Q, draft, authorities: [SR990_1, SO990],
    providers: providers({
      question: Q, adjudicate: [],
      recover: [{ label: "SO 990", quote: SO990.sectionContent.split("\n")[0].slice(4) }, { label: "SR 990/1", quote: SR990_1.sectionContent, role: "qualification" }],
      draft,
    }),
  });
  const trace = done.trace as Trace;
  assert.equal("citeTarget" in trace, false);
  assert.deepEqual([...listed(done)].sort(), ["SO 990", "SR 990/1"]);
});
