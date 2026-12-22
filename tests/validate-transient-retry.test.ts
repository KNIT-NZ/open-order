// Answer-validation retry. Mocked providers only: no model or network call.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { AiProviderError } from "../lib/ai/errors";
import {
  AiOperationFailure,
  runClaimValidationWithRetry,
  STAGE_RETRY_DELAY_MAX_MS,
  STAGE_RETRY_RESERVE_MS,
} from "../lib/ai/provider-resilience";
import type { AiGenerateJsonRequest, AiStreamTextRequest } from "../lib/ai/types";
import { ANSWER_STREAM_DEADLINE_MS } from "../lib/open-order/answer-stream";
import { isServedAnswer } from "../lib/open-order/withheld-payload";
import { answerDraft, askRoute, eventPayloads, QUOTE, type AskResult } from "./answer-route-harness";

const START = 1_000_000;
const DEADLINE = START + ANSWER_STREAM_DEADLINE_MS;
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 1]`]],
  ["What this means:", [`${QUOTE} [SO 1]`]],
]);
const RETRY_LABEL = "Retrying the claim check after a transient AI-service error";

type Phase = "planning" | "drafting" | "claim_validation" | "post_validation";
type Mode = "production" | "zero-billed-test";
type Site = "plan" | "adjudication" | "validate" | "appeal" | "repair";

function statusError(status: number): AiProviderError {
  return new AiProviderError({
    message: "synthetic",
    kind: status === 429 ? "rate_limited" : status >= 500 ? "unavailable" : "upstream",
    statusCode: status,
    retryable: status === 429 || status === 500 || status === 502 || status === 503 || status === 504,
    provider: "gemini",
  });
}

async function invoke(input: {
  mode: Mode;
  failures: Array<number | "timeout" | "deadline">;
  answerValidation?: boolean;
  phase?: Phase;
  at?: number;
  signal?: AbortSignal;
  emitted?: () => boolean;
}): Promise<{ calls: number; outcome: unknown }> {
  let calls = 0;
  const outcome = await runClaimValidationWithRetry({
    phase: input.phase,
    answerValidation: input.answerValidation,
    testerLane: input.mode === "zero-billed-test",
    requestStartedAt: START,
    deadlineAt: DEADLINE,
    now: () => input.at ?? START,
    sleep: async () => undefined,
    signal: input.signal,
    emitted: input.emitted,
    invoke: async () => {
      calls += 1;
      if (calls > 4) throw new Error("runaway retry");
      const fault = input.failures[calls - 1];
      if (fault === undefined) return "ok";
      if (fault === "timeout") {
        const error = new Error("synthetic timeout");
        error.name = "AbortError";
        throw error;
      }
      if (fault === "deadline") throw Object.assign(new Error("synthetic deadline"), { code: "DEADLINE_EXCEEDED" });
      throw statusError(fault);
    },
  }).catch((error: unknown) => error);
  return { calls, outcome };
}

function plan(kind: "incident" | "procedure") {
  return {
    intent: "explain_rule", preferredCorpus: null, searchQueries: ["suspension of the sitting"],
    salientTerms: ["suspension"], notes: "synthetic",
    situation: {
      kind, actor: "member", setting: "Chamber", action: "suspend the sitting", affectedPerson: "",
      proceduralMoment: "debate", decisionQuestion: "May the House suspend the sitting?",
      materialFacts: kind === "incident" ? ["an occurrence was recorded"] : [],
      verb: "suspend", object: "sitting",
    },
  };
}

function siteOf(system: string): Site | "other" {
  if (system.includes("ONLY planning targeted retrieval")) return "plan";
  if (system.includes("PROCEDURAL SOURCE adjudicator")) return "adjudication";
  if (system.includes("independent evidence-entailment reviewer")) return "appeal";
  if (system.includes("repair a missing Bottom line")) return "repair";
  if (system.includes("strict evidence-entailment validator")) return "validate";
  return "other";
}

type Fault = { site: Site; status: number; failures: number };

async function routeCase(input: {
  fault?: Fault;
  incident?: boolean;
  reject?: string[];
}): Promise<AskResult & { counts: Record<string, number> }> {
  const counts: Record<string, number> = {};
  const seen = new Map<string, number>();
  const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
      request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
      const site = siteOf(request.systemInstruction);
      counts[site] = (counts[site] ?? 0) + 1;
      const nth = (seen.get(site) ?? 0) + 1;
      seen.set(site, nth);
      if (input.fault && input.fault.site === site && nth <= input.fault.failures) throw statusError(input.fault.status);
      const ok = (value: unknown): T => {
        request.validate?.(value);
        request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
        return value as T;
      };
      if (site === "plan") return ok(plan(input.incident ? "incident" : "procedure"));
      if (site === "adjudication") {
        return ok({
          selected: [{
            citationLabel: "SO 1", role: "governing", exactQuote: QUOTE,
            actorMatches: true, settingMatches: true, actionMatches: true, stageMatches: true, rationale: "governs the sitting",
          }],
          remainingUncertainties: [], explanation: "quoted",
        });
      }
      if (site === "repair") return ok({ bottomLine: `${QUOTE} [SO 1]` });
      const rejected = new Set(input.reject ?? []);
      const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
      return ok({
        claims: found.map((match) => ({
          id: match[1], supported: !rejected.has(match[1]), reason: "checked",
          ...(site === "appeal" ? { quotation: QUOTE, citationLabel: "SO 1" } : {}),
        })),
        responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
      });
    };
    const streamText = async (request: AiStreamTextRequest): Promise<string> => {
      request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      counts.draft = (counts.draft ?? 0) + 1;
      return DRAFT;
    };
  const result = await askRoute({
    draft: DRAFT,
    incident: input.incident,
    reject: input.reject,
    retryClock: { sleep: async () => undefined },
    providers: { generateJson, streamText },
  });
  return { ...result, counts };
}

function retryLabels(result: AskResult): string[] {
  return eventPayloads(result.text, "stage")
    .map((item) => (item as { label?: unknown }).label)
    .filter((label): label is string => typeof label === "string" && label.startsWith("Retrying"));
}

function failureOf(done: Record<string, unknown>): { attempts?: number; httpStatus?: number; phase?: string; retryable?: boolean } {
  return done.operationFailure as { attempts?: number; httpStatus?: number; phase?: string; retryable?: boolean };
}

function served(done: Record<string, unknown>): boolean {
  return isServedAnswer({ abstained: done.abstained, answerState: done.answerState });
}

describe("answer validation transient retry", { concurrency: 1 }, () => {
  test("every answer.validate call uses the single retry wrapper", () => {
    const source = readFileSync(new URL("../lib/open-order/answer-route.ts", import.meta.url), "utf8");
    const needle = 'task: "answer.validate"';
    const sites: number[] = [];
    for (let from = 0; ; ) {
      const at = source.indexOf(needle, from);
      if (at < 0) break;
      sites.push(at);
      from = at + needle.length;
    }
    assert.equal(sites.length, 4);
    for (const at of sites) {
      const wrapperAt = source.lastIndexOf("runClaimValidationWithRetry(", at);
      const callAt = source.lastIndexOf("callJson<", at);
      assert.ok(wrapperAt >= 0 && callAt > wrapperAt);
      const head = source.slice(wrapperAt, at);
      assert.match(head, /phase: "claim_validation"/);
      assert.match(head, /answerValidation: true/);
      assert.match(head, /deadlineAt: budgetDeadlineAt/);
      assert.match(head, /signal: activeSignal/);
      const owned = source.indexOf("retryOwned: true", at);
      const nextWrapper = source.indexOf("runClaimValidationWithRetry(", at);
      assert.ok(owned > at && (nextWrapper < 0 || owned < nextWrapper));
    }
    assert.equal(source.split("answerValidation: true").length - 1, 4);
  });

  test("a 5xx then success is one retry in the tester lane and in production", async () => {
    for (const mode of ["zero-billed-test", "production"] as const) {
      for (const status of [500, 502, 503, 504]) {
        const result = await invoke({ mode, failures: [status], answerValidation: true, phase: "claim_validation" });
        assert.equal(result.calls, 2, `${mode} ${status}`);
        assert.deepEqual(result.outcome, { value: "ok", attempts: 2 }, `${mode} ${status}`);
      }
    }
  });

  test("a second 5xx fails closed and never makes a third attempt", async () => {
    for (const mode of ["zero-billed-test", "production"] as const) {
      const result = await invoke({ mode, failures: [503, 503, 503], answerValidation: true, phase: "claim_validation" });
      assert.equal(result.calls, 2, mode);
      assert.ok(result.outcome instanceof AiOperationFailure, mode);
      assert.equal(result.outcome.diagnostic.httpStatus, 503, mode);
      assert.equal(result.outcome.diagnostic.attempts, 2, mode);
      assert.equal(result.outcome.diagnostic.phase, "claim_validation", mode);
    }
  });

  test("429, 4xx, 501 and timeouts are not retried", async () => {
    for (const mode of ["zero-billed-test", "production"] as const) {
      for (const fault of [429, 400, 403, 404, 501, 520, "timeout", "deadline"] as const) {
        const result = await invoke({
          mode, failures: [fault, 503], answerValidation: true, phase: "claim_validation",
        });
        assert.equal(result.calls, 1, `${mode} ${fault}`);
        assert.ok(result.outcome instanceof AiOperationFailure, `${mode} ${fault}`);
        assert.equal(result.outcome.diagnostic.attempts, 1, `${mode} ${fault}`);
      }
    }
  });

  test("an aborted signal, sent text, or a deadline inside the reserve skips the retry", async () => {
    const aborted = new AbortController();
    aborted.abort();
    const signal = await invoke({
      mode: "zero-billed-test", failures: [503, 503], answerValidation: true, phase: "claim_validation", signal: aborted.signal,
    });
    assert.equal(signal.calls, 1);
    assert.ok(signal.outcome instanceof DOMException);
    assert.equal(signal.outcome.name, "AbortError");

    const emitted = await invoke({
      mode: "zero-billed-test", failures: [503, 503], answerValidation: true, phase: "claim_validation", emitted: () => true,
    });
    assert.equal(emitted.calls, 1);
    assert.ok(emitted.outcome instanceof AiOperationFailure);

    const late = START + ANSWER_STREAM_DEADLINE_MS - STAGE_RETRY_DELAY_MAX_MS - STAGE_RETRY_RESERVE_MS;
    const inside = await invoke({
      mode: "zero-billed-test", failures: [503], answerValidation: true, phase: "claim_validation", at: late,
    });
    assert.equal(inside.calls, 1);
    const room = await invoke({
      mode: "zero-billed-test", failures: [503], answerValidation: true, phase: "claim_validation", at: late - 1,
    });
    assert.equal(room.calls, 2);
  });

  test("other steps keep their existing retry behaviour", async () => {
    for (const phase of ["planning", "drafting", "post_validation"] as const) {
      const production = await invoke({ mode: "production", failures: [503, 503, 503], phase });
      const tester = await invoke({ mode: "zero-billed-test", failures: [503, 503, 503], phase });
      assert.equal(production.calls, 2, phase);
      assert.equal(tester.calls, 1, phase);
    }
    const sharedPhase = await invoke({
      mode: "zero-billed-test", failures: [503, 503], phase: "claim_validation",
    });
    assert.equal(sharedPhase.calls, 1);
    const flaggedOtherPhase = await invoke({
      mode: "zero-billed-test", failures: [503, 503], phase: "planning", answerValidation: true,
    });
    assert.equal(flaggedOtherPhase.calls, 1);
    for (const status of [429, 400]) {
      const production = await invoke({ mode: "production", failures: [status], phase: "planning" });
      assert.equal(production.calls, 1, String(status));
    }
  });

  test("route: a 503 then success retries once and serves", async () => {
    const result = await routeCase({ fault: { site: "validate", status: 503, failures: 1 } });
    assert.equal(result.counts.validate, 2);
    assert.equal(served(result.done), true);
    assert.equal(result.done.fallbackCode, "none");
    assert.equal(String(result.done.answerText).includes(QUOTE), true);
    assert.deepEqual(retryLabels(result), [RETRY_LABEL]);
  });

  test("route: two 503s fail closed", async () => {
    const result = await routeCase({ fault: { site: "validate", status: 503, failures: 9 } });
    assert.equal(result.counts.validate, 2);
    assert.equal(served(result.done), false);
    assert.equal(result.done.answerState, "not_answered");
    assert.equal(result.done.abstained, true);
    assert.equal(result.done.fallbackCode, "validation_unavailable");
    const failure = failureOf(result.done);
    assert.equal(failure.phase, "claim_validation");
    assert.equal(failure.httpStatus, 503);
    assert.equal(failure.attempts, 2);
    assert.equal(failure.retryable, true);
    assert.deepEqual(retryLabels(result), [RETRY_LABEL]);
  });

  test("route: a 429 and a 4xx do not retry", async () => {
    for (const status of [429, 400, 404]) {
      const result = await routeCase({ fault: { site: "validate", status, failures: 9 } });
      assert.equal(result.counts.validate, 1, String(status));
      assert.equal(served(result.done), false, String(status));
      assert.equal(result.done.fallbackCode, "validation_unavailable", String(status));
      assert.equal(failureOf(result.done).attempts, 1, String(status));
      assert.equal(failureOf(result.done).httpStatus, status, String(status));
      assert.deepEqual(retryLabels(result), [], String(status));
    }
  });

  test("route: the claim appeal and the rebuilt line each stop at two attempts", async () => {
    const appealTwice = await routeCase({
      reject: ["claim-1"], fault: { site: "appeal", status: 503, failures: 9 },
    });
    assert.equal(appealTwice.counts.appeal, 2);
    assert.equal(appealTwice.counts.validate, 2);

    const appealDenied = await routeCase({
      reject: ["claim-1"], fault: { site: "appeal", status: 429, failures: 9 },
    });
    assert.equal(appealDenied.counts.appeal, 1);
    const appealClient = await routeCase({
      reject: ["claim-1"], fault: { site: "appeal", status: 400, failures: 9 },
    });
    assert.equal(appealClient.counts.appeal, 1);

    const appealThen = await routeCase({
      reject: ["claim-1"], fault: { site: "appeal", status: 502, failures: 1 },
    });
    assert.equal(appealThen.counts.appeal, 2);

    let validateCalls = 0;
    const generateJson = async <T,>(request: AiGenerateJsonRequest): Promise<T> => {
      request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
      const site = siteOf(request.systemInstruction);
      if (site === "validate") {
        validateCalls += 1;
        if (validateCalls > 1) throw statusError(503);
      }
      const ok = (value: unknown): T => {
        request.validate?.(value);
        request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
        return value as T;
      };
      if (site === "plan") return ok(plan("procedure"));
      if (site === "repair") return ok({ bottomLine: `${QUOTE} [SO 1]` });
      const found = [...request.prompt.matchAll(/^(claim-\d+)\nClaim: (.+)$/gm)];
      const rejected = site === "validate" ? new Set(["claim-1"]) : new Set<string>();
      return ok({
        claims: found.map((match) => ({ id: match[1], supported: !rejected.has(match[1]), reason: "checked" })),
        responsiveness: { answersUserQuestion: true, reason: "fits", unaddressedParts: [] as string[] },
      });
    };
    const streamText = async (request: AiStreamTextRequest): Promise<string> => {
      request.onProviderAttemptStart?.("gemini-3.5-flash-lite");
      request.onProviderAttempt?.({ model: "gemini-3.5-flash-lite", outcome: "ok" });
      return DRAFT;
    };
    const rebuilt = await askRoute({
      draft: DRAFT,
      reject: ["claim-1"],
      retryClock: { sleep: async () => undefined },
      providers: { generateJson, streamText },
    });
    assert.notEqual(rebuilt.done.fallbackCode, "validation_unavailable");
    // Primary check once, then the rebuilt-line check and its one 503 retry.
    assert.equal(validateCalls, 3);
  });

  test("route: planner and adjudication keep their existing attempt counts", async () => {
    const planned = await routeCase({ fault: { site: "plan", status: 503, failures: 9 } });
    assert.equal(planned.counts.plan, 2);
    assert.equal(planned.done.fallbackCode, "planning_unavailable");
    assert.equal(planned.counts.validate ?? 0, 0);

    const adjudicated = await routeCase({
      incident: true, fault: { site: "adjudication", status: 503, failures: 9 },
    });
    assert.ok((adjudicated.counts.adjudication ?? 0) >= 2);
    assert.equal(retryLabels(adjudicated).includes("Retrying source adjudication after a transient provider error"), true);
  });
});
