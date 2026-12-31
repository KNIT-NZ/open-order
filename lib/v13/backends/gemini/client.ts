/**
 * Client for the Gemini decision model. Opens only with the decision pipeline switch on and in tester mode.
 * It logs nothing and keeps nothing about a request. Error codes are fixed strings.
 */
import { decisionPipelineEnabled, testerModeEnabled } from "../../switch";
import { DecisionClientError, MAX_DECISION_REQUEST_TOKENS, estimateDecisionTokens, isRecord, spacedJson, validDecisionRequest, type DecisionError } from "../../decision";
import { retryableHttp } from "../../retry";
import type { Decide, DecisionOpenOptions, DecisionQuestions, DecisionReply } from "../../types";

export const DECISION_MODEL = "gemini-decision-2";
export const DECISION_URL = "https://generativelanguage.googleapis.com/v1beta/decisions";

export type DecisionBody = { model: typeof DECISION_MODEL; input: string; questions: DecisionQuestions };

export function decisionBody(input: string, questions: DecisionQuestions): DecisionBody {
  return { model: DECISION_MODEL, input, questions };
}

/** Read one HTTP reply. */
export function readDecisionReply(status: number, text: string, questions: DecisionQuestions): DecisionReply {
  let j: unknown = null;
  try { j = text ? JSON.parse(text) : null; } catch { j = null; }
  if (Array.isArray(j) && j.length) j = j[0];
  const fail = (error: DecisionError, tokens = 0): DecisionReply => ({ ok: false, answers: null, tokens, requests: 1, error, status });
  if (status === 200 && isRecord(j) && isRecord(j.answers)) {
    const usage = isRecord(j.usage) ? j.usage : {};
    const raw = usage.total_input_tokens || usage.total_tokens;
    const tokens = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
    const answers = j.answers;
    if (Object.keys(questions).some((k) => !isRecord(answers[k]))) return fail("missing_answers", tokens);
    return { ok: true, answers, tokens, requests: 1, error: null, status };
  }
  const e = isRecord(j) && isRecord(j.error) ? j.error : {};
  const code = String(e.code ?? "");
  if (status === 429 || e.status === "RESOURCE_EXHAUSTED" || ["429", "too_many_requests", "rate_limit_exceeded", "quota_exceeded"].includes(code)) return fail("rate_limited");
  if (status === 200) return fail("malformed");
  if (status === 0 || status >= 500) return fail("unavailable");
  if (status === 401 || status === 402 || status === 403 || status === 404) return fail("refused");
  return fail("rejected");
}

export type DecisionClientOptions = DecisionOpenOptions & { apiKey: string };

export function createDecisionClient(options: DecisionClientOptions): Decide {
  if (!decisionPipelineEnabled()) throw new DecisionClientError("disabled");
  if (!testerModeEnabled()) throw new DecisionClientError("not_configured");
  const apiKey = options.apiKey?.trim();
  if (!apiKey) throw new DecisionClientError("not_configured");
  const send = options.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxTokens = options.maxRequestTokens ?? MAX_DECISION_REQUEST_TOKENS;
  const none = (error: DecisionError): DecisionReply => ({ ok: false, answers: null, tokens: 0, requests: 0, error, status: 0 });

  const attempt = async (body: string, questions: DecisionQuestions): Promise<DecisionReply> => {
    if (!decisionPipelineEnabled()) return none("disabled");
    if (options.signal?.aborted) return none("timeout");
    if (options.admit) { try { await options.admit(); } catch { return none("not_admitted"); } }
    const timer = new AbortController();
    const abort = () => timer.abort();
    const t = setTimeout(abort, timeoutMs);
    options.signal?.addEventListener("abort", abort, { once: true });
    let reply: DecisionReply;
    try {
      const res = await send(DECISION_URL, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
        body,
        signal: timer.signal,
      });
      const text = await res.text();
      reply = readDecisionReply(res.status, text, questions);
      if (options.retryOwned && !reply.ok) {
        const transient = (reply.error === "unavailable" || res.status === 408) && reply.error !== "rate_limited" && retryableHttp("decision", res.status, text);
        reply = { ...reply, ...(res.status === 408 && reply.error === "rejected" ? { error: "timeout" } : {}), transient };
      }
    } catch {
      reply = { ok: false, answers: null, tokens: 0, requests: 1, error: timer.signal.aborted ? "timeout" : "unavailable", status: 0 };
      if (options.retryOwned) reply.transient = !options.signal?.aborted;
    } finally {
      clearTimeout(t);
      options.signal?.removeEventListener("abort", abort);
    }
    options.onAttempt?.(reply.ok ? "ok" : reply.error === "rate_limited" ? "429" : reply.error === "timeout" ? "timeout" : (reply.status ?? 0) >= 500 ? "5xx" : "other");
    return reply;
  };

  return async (input, questions) => {
    if (!validDecisionRequest(input, questions)) return none("bad_request");
    const body = decisionBody(input, questions);
    if (estimateDecisionTokens(body) > maxTokens) return none("too_large");
    const wire = spacedJson(body);
    const first = await attempt(wire, questions);
    if (options.retryOwned) return first;
    if (first.ok || first.status !== 503 || first.error !== "unavailable") return first;
    options.onRetry?.();
    await new Promise((r) => setTimeout(r, options.retryDelayMs ?? 1000));
    const second = await attempt(wire, questions);
    return { ...second, requests: (first.requests ?? 1) + (second.requests ?? 1) };
  };
}
