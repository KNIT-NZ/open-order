// Shared helpers for the ruling-guard tests: synthetic units and mocked providers for the answer route.
// Synthetic labels only (SO 990 and up, SR 990/1 and up). No database or network call.
import { answerDraft, authority } from "./answer-route-harness";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";

export type Corpus = "standing_orders" | "speakers_rulings";

export function unit(label: string, heading: string, content: string, corpus: Corpus = "standing_orders") {
  return { ...authority(label, `syn-${label}`, corpus), heading, sectionContent: content };
}

export type Pick = { label: string; quote: string; role?: "governing" | "qualification" };

/** Mocked providers: the planner situation, the adjudicator and recovery picks, and the draft. */
export function providers(opts: { question: string; adjudicate: Pick[]; recover?: Pick[]; draft: string; verb?: string; object?: string }) {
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
          materialFacts: ["an occurrence was recorded"], verb: opts.verb ?? "move", object: opts.object ?? "pause",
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

/** A Bottom line that states the line once per cited label. */
export function draftCiting(line: string, ...cited: string[]): string {
  return answerDraft([["Bottom line", cited.map((label) => `${line} [${label}].`)]]);
}

export const listed = (done: Record<string, unknown>) =>
  ((done.authorities ?? []) as Array<{ citationLabel: string }>).map((item) => item.citationLabel);
