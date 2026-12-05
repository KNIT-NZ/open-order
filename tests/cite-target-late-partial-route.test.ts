// Route test for the wiring of the 2.3(9) late partial label.
// The overlooked step appends a code-admitted unit that was never in the pre-rule serve (it sits past the
// 32-unit adjudication dossier cap, so it has no blocking disposition). It speaks of the act but does not
// confer it, so the late pass drops it and the item must be labelled partial. Synthetic labels only.
import test from "node:test";
import assert from "node:assert/strict";
import { answerDraft, askRoute, authority } from "../tests/answer-route-harness";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import type { ProceduralSearchResult } from "../lib/procedural-search";

function unit(label: string, heading: string, content: string): ProceduralSearchResult {
  return { ...authority(label, `syn-${label}`), heading, sectionContent: content };
}
const GRANT = "The sponsor of a measure may move that the review panel pause its review and resume it later at the same meeting.";
const Q = "Which member can move that the review panel pause and resume later at the same meeting?";
const SO992B = unit("SO 992B", "Pause motion", "Subject to SO 993B, the sponsor of a measure may move that the review panel pause its review and resume it later at the same meeting.");
const SO993B = unit("SO 993B", "Pause motion timing", "A member moves that the panel pause only after the current speaker on the clause finishes.");
const FILL = Array.from({ length: 31 }, (_, i) => authority(`SR 992/${i + 1}`, `syn-fill-${i + 1}`, "speakers_rulings"));
type Pick = { label: string; quote: string };
function providers(calls: Pick[][], draft: string) {
  let n = 0;
  const witness = (picks: Pick[]) => ({
    selected: picks.map((pick) => ({ citationLabel: pick.label, role: "governing", exactQuote: pick.quote,
      actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "synthetic" })),
    remainingUncertainties: [], explanation: "synthetic",
  });
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
    const ok = (value: unknown): T => { request.validate?.(value); request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" }); return value as T; };
    if (request.task === "source.recovery") return ok(witness([]));
    if (request.systemInstruction.includes("PROCEDURAL SOURCE adjudicator")) { const picks = calls[Math.min(n, calls.length - 1)]; n += 1; return ok(witness(picks)); }
    if (request.systemInstruction.includes("ONLY planning targeted retrieval")) {
      return ok({ intent: "admissibility", preferredCorpus: null, searchQueries: ["pause motion"], salientTerms: ["pause"], notes: "synthetic",
        situation: { kind: "incident", actor: "member", setting: "Chamber", action: "move that the review panel pause", affectedPerson: "",
          proceduralMoment: "debate", decisionQuestion: Q, materialFacts: ["an occurrence was recorded"], verb: "move", object: "pause" } });
    }
    if (request.systemInstruction.includes("repair a missing Bottom line")) return ok({ bottomLine: `${GRANT} [SO 992B]` });
    const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
    return ok({ claims: found.map((m) => ({ id: m[1], supported: true, reason: "checked" })),
      responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] } });
  };
  const streamText = async (request: AiStreamTextRequest): Promise<string> => {
    request.onProviderAttemptStart?.("gemini-3.5-flash-lite"); request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" }); return draft;
  };
  return { generateJson, streamText, calls: () => n };
}

test("2.3(9) route: a late-added unit that speaks of the act but does not confer it is dropped and labels the item partial", async () => {
  const draft = answerDraft([["Bottom line", [`${GRANT.slice(0, -1)} [SO 992B].`]]]);
  const pv = providers([[{ label: "SO 992B", quote: SO992B.sectionContent ?? "" }], [{ label: "SO 993B", quote: SO993B.sectionContent ?? "" }]], draft);
  const result = await askRoute({ question: Q, draft, authorities: [SO992B, ...FILL, SO993B], providers: pv });
  const { done } = result;
  // The full monitor stays in server memory; the browser trace keeps the late-dropped entry with its label null.
  const trace = { citeTarget: result.serverCiteTarget ?? undefined } as { citeTarget?: Record<string, unknown> };
  const browser = (done.trace as { citeTarget?: Record<string, unknown> }).citeTarget;
  assert.deepEqual(browser?.mon5, { late_added_dropped: [[null, 1]] });
  assert.equal(JSON.stringify(browser).includes("SO 993B"), false);
  assert.equal(pv.calls(), 2, "the overlooked step judged the late unit");
  assert.equal(trace.citeTarget?.acted, 1);
  assert.equal(trace.citeTarget?.stop, null);
  assert.equal(trace.citeTarget?.changed, null, "the rule kept the pre-rule serve unchanged");
  assert.deepEqual(trace.citeTarget?.flags, {}, "the rule itself raised no partial flag");
  assert.deepEqual(trace.citeTarget?.mon5, { late_added_dropped: { "SO 993B": 1 } });
  assert.deepEqual(((done.authorities ?? []) as Array<{ citationLabel: string }>).map((a) => a.citationLabel), ["SO 992B"]);
  assert.equal(done.answerState, "partial");
});
