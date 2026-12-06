// Route-level tests for the cite-target wiring: STOP4, the late pass (2.3(9)), the outage no-swap-in,
// the recovery and qualification-only skips, and the primary the STOP guards judge. Folded in from the
// kill tests. Synthetic labels only (SO 990 to SO 997B, some with a letter suffix, and SR 990/1). Mocked providers; no database or network call.
import test from "node:test";
import assert from "node:assert/strict";
import { answerDraft, askRoute, authority, QUOTE } from "../tests/answer-route-harness";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResult } from "../lib/procedural-search";
import { citeTargetStop, parseActorPowerQuestion } from "../lib/ai/cite-target";

function unit(label: string, heading: string, content: string): ProceduralSearchResult {
  return { ...authority(label, `syn-${label}`), heading, sectionContent: content };
}

const GRANT = "The sponsor of a measure may move that the review panel pause its review and resume it later at the same meeting.";
const SO990_2 = unit("SO 990(2)", "Pause motion", GRANT);
const SR990_1 = unit("SR 990/1", "Repeated pause motions", "Where the panel has rejected a motion to pause, no further pause motion is in order until the panel reaches a new clause.");
const Q = "Which member can move that the review panel pause and resume later at the same meeting?";
const cite = (label: string) => answerDraft([["Bottom line", [`${GRANT.slice(0, -1)} [${label}].`]]]);

type Pick = { label: string; quote: string; role?: "governing" | "qualification" };
function providers(opts: { intent: string; kind: "incident" | "procedure"; verb: string; object: string; action: string; adjudicate: Pick[]; recover?: Pick[]; draft: string; setting?: string }) {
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
        intent: opts.intent, preferredCorpus: null, searchQueries: ["pause motion"], salientTerms: ["pause"], notes: "synthetic",
        situation: {
          kind: opts.kind, actor: "member", setting: opts.setting ?? "Chamber", action: opts.action, affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: Q,
          materialFacts: opts.kind === "incident" ? ["an occurrence was recorded"] : [],
          verb: opts.verb, object: opts.object,
        },
      });
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) return ok({ bottomLine: `${GRANT} [SO 990(2)]` });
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

type Trace = { citeTarget?: Record<string, unknown> };
const listed = (done: Record<string, unknown>) => ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel);

// m32: adjudicated explain_rule route. Adjudication serves only the repeat bar; the rule swaps in the
// conferring unit; the act guard would have withheld the pre-change set, so STOP4 must withhold.
test("kill m32: STOP4 at the route withholds a swap-in the act guard would have withheld", async () => {
  const result = await askRoute({
    question: Q, draft: cite("SO 990(2)"), authorities: [SR990_1, SO990_2],
    providers: providers({
      intent: "explain_rule", kind: "incident", verb: "move", object: "pause", action: "",
      adjudicate: [{ label: "SR 990/1", quote: SR990_1.sectionContent }], draft: cite("SO 990(2)"),
    }),
  });
  const { done } = result;
  // The full monitor stays in server memory; the browser trace of a withheld answer sends each label list empty, with its count.
  const trace = { citeTarget: result.serverCiteTarget ?? undefined } as Trace;
  const browser = (done.trace as Trace).citeTarget;
  assert.deepEqual(browser?.changed, { before: [], after: [], paragraph: null, beforeCount: 1, afterCount: 0 });
  assert.equal(browser?.stop, "stop4_guard_withhold");
  assert.equal(trace.citeTarget?.acted, 1);
  // L1: after the fail-closed the monitor no longer lists the withdrawn swap-in.
  assert.deepEqual(trace.citeTarget?.added, []);
  assert.deepEqual(trace.citeTarget?.changed, { before: ["SR 990/1"], after: [], paragraph: "SO 990(2)" });
  assert.equal(trace.citeTarget?.coServed, 0);
  assert.equal(trace.citeTarget?.stop, "stop4_guard_withhold");
  assert.equal(trace.citeTarget?.servedConferring, 0);
  // L1: the trim of the withdrawn proposal is cleared too.
  assert.deepEqual(trace.citeTarget?.mon5, {});
  assert.deepEqual(listed(done), []);
});

// m33: the overlooked-evidence step after the rule re-adds a code-admitted unit that does not confer the act.
// 2.3(9): the late pass drops that unit and the item stays served on the conferring primary.
const SO995B = unit("SO 995B", "Pause motion", `Subject to SO 997B, ${GRANT.charAt(0).toLowerCase()}${GRANT.slice(1)}`);
const SO997B = unit("SO 997B", "Suspension", QUOTE);
test("kill m33: the late pass drops a non-conferring unit re-added after the rule and keeps the item", async () => {
  const result = await askRoute({
    question: Q, draft: cite("SO 995B"), authorities: [SO995B, SR990_1, SO997B], adjudicatorSelects: ["SO 997B"],
  });
  const { done } = result;
  // The full monitor stays in server memory; the browser trace keeps the served unit label and nulls the others in place.
  const trace = { citeTarget: result.serverCiteTarget ?? undefined } as Trace;
  const browser = (done.trace as Trace).citeTarget;
  assert.deepEqual(browser?.changed, { before: ["SO 995B", null, null], after: ["SO 995B"], paragraph: "SO 995B" });
  const nulled = (map: Record<string, number> | undefined) => Object.values(map ?? {}).map((count) => [null, count]);
  const serverMon5 = (trace.citeTarget?.mon5 ?? {}) as Record<string, Record<string, number>>;
  assert.ok(Object.keys(serverMon5).length > 0, "the server monitor recorded trimmed units");
  assert.deepEqual(browser?.mon5, Object.fromEntries(Object.entries(serverMon5).map(([reason, map]) => [reason, nulled(map)])));
  assert.deepEqual(browser?.demoted, nulled(trace.citeTarget?.demoted as Record<string, number> | undefined));
  assert.equal(JSON.stringify(browser).includes("SR 990/1"), false);
  assert.equal(JSON.stringify(browser).includes("SO 997B"), false);
  assert.equal(trace.citeTarget?.acted, 1);
  assert.deepEqual(trace.citeTarget?.changed, { before: ["SO 995B", "SR 990/1", "SO 997B"], after: ["SO 995B"], paragraph: "SO 995B" });
  assert.equal(trace.citeTarget?.stop, null);
  assert.equal(trace.citeTarget?.servedConferring, 1);
  assert.deepEqual(trace.citeTarget?.mon5, { trimmed_to_conferring: { "SR 990/1": 1, "SO 997B": 1 }, late_added_dropped: { "SO 997B": 1 } });
  assert.deepEqual(listed(done), ["SO 995B"]);
});

// m33 (2.3(9)): the dropped late unit is not served even when the draft cites it; the item stays served.
test("kill m33 (route list): a late-dropped unit is not listed when the draft cites it, and the conferring unit stays", async () => {
  const draft = answerDraft([["Bottom line", [`${GRANT.slice(0, -1)} [SO 995B].`, `${QUOTE.slice(0, -1)} [SO 997B].`]]]);
  const { done } = await askRoute({ question: Q, draft, authorities: [SO995B, SR990_1, SO997B], adjudicatorSelects: ["SO 997B"] });
  const trace = done.trace as Trace;
  assert.equal(trace.citeTarget?.stop, null);
  assert.equal(listed(done).includes("SO 997B"), false);
  assert.equal(listed(done).includes("SO 995B"), true);
});

// m34: adjudication outage. The conferring unit is dropped by the outage scope filter (procedure homonym
// heading), so it is in the code-admitted set but not in the outage serve. It must never be swapped in.
const SO993A_HOMONYM = unit("SO 993A", "Pausing a recess", GRANT);
test("kill m34: no swap-in on an outage serve, even from the code-admitted set", async () => {
  const { done } = await askRoute({
    question: Q, draft: cite("SO 993A"), incident: true, adjudicator: "throw", authorities: [SR990_1, SO993A_HOMONYM],
  });
  const trace = done.trace as Trace;
  assert.equal(trace.citeTarget?.acted, 1);
  assert.deepEqual(trace.citeTarget?.added, []);
  assert.equal(trace.citeTarget?.withheldNoConferring, 1);
  assert.equal(listed(done).includes("SO 993A"), false);
  assert.deepEqual(listed(done), []);
});

// Item 7: the rule never runs on a recovery serve.
test("recovery serve: the rule does not run and records no monitor", async () => {
  const { done } = await askRoute({
    question: Q, draft: cite("SO 990(2)"), authorities: [SR990_1, SO990_2],
    providers: providers({
      intent: "admissibility", kind: "incident", verb: "move", object: "pause", action: "",
      adjudicate: [],
      recover: [{ label: "SO 990(2)", quote: GRANT }, { label: "SR 990/1", quote: SR990_1.sectionContent, role: "qualification" }],
      draft: cite("SO 990(2)"),
    }),
  });
  const trace = done.trace as Trace & { adjudication?: unknown };
  assert.equal("citeTarget" in trace, false);
});

// Item 7: the rule never runs on a qualification-only pack (it would otherwise swap in the conferring unit).
test("qualification-only pack: the rule does not run and records no monitor", async () => {
  const { done } = await askRoute({
    question: Q, draft: cite("SR 990/1"), authorities: [SR990_1, SO990_2],
    providers: providers({
      intent: "admissibility", kind: "incident", verb: "move", object: "pause", action: "",
      adjudicate: [{ label: "SR 990/1", quote: SR990_1.sectionContent, role: "qualification" }], recover: [],
      draft: cite("SR 990/1"),
    }),
  });
  const trace = done.trace as Trace;
  assert.equal("citeTarget" in trace, false);
  assert.equal(listed(done).includes("SO 990(2)"), false);
});

// c06 (mutant): the STOP guards must judge the named primary, not the first listed unit.
const SO996 = unit("SO 996", "Adjourning a meeting", "Any member may move that the sitting be adjourned.");
test("kill c06: STOP2 judges the named primary even when it is not listed first", () => {
  const a = parseActorPowerQuestion(Q);
  assert.ok(a);
  const pack = [SO996, SO990_2];
  assert.equal(citeTargetStop({ act: a, before: pack, candidates: pack, after: [SO990_2, SO996], primaryId: SO996.sectionId }), "stop2_verb_without_object");
});

// c20 (L3): the late pass runs on a final list of one unit. The overlooked step follows the cross-reference in
// SO 995B and re-adds SO 997B; the forum filter then removes the conferring primary, so the only unit left is the
// re-added one, which does not confer the act. The late pass drops it and the item is withheld.
const SO995B_ELSEWHERE = { ...SO995B, path: ["Business Committee"], pathText: "Business Committee" };
test("kill c20: the late pass runs on a one-unit final list and drops a late non-conferring unit", async () => {
  const { done } = await askRoute({
    question: Q, draft: cite("SO 995B"), authorities: [SO995B_ELSEWHERE, SR990_1, SO997B],
    providers: providers({
      intent: "admissibility", kind: "procedure", verb: "suspend", object: "sitting", action: "suspend the sitting", setting: "committee of the whole House",
      adjudicate: [{ label: "SO 995B", quote: SO995B.sectionContent ?? "" }, { label: "SO 997B", quote: QUOTE }], draft: cite("SO 995B"),
    }),
  });
  assert.equal(listed(done).includes("SO 997B"), false);
  assert.deepEqual(listed(done), []);
  // The late pass ran on the one-unit list, dropped the late unit and withheld the item.
  const trace = done.trace as Trace;
  assert.equal(trace.citeTarget?.stop, "primary_not_conferring");
  assert.equal(trace.citeTarget?.servedConferring, 0);
  // L1: the fail-closed clears the trims and late drops of the withdrawn proposal from MON5.
  assert.deepEqual(trace.citeTarget?.mon5, {});
});
