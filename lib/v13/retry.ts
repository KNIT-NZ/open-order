/**
 * Which failures the route retries once: a timeout, a network error, 408, 500, 502, 503 or 504.
 * A 429, a billing signal, a 400 and a malformed reply are never retried. Error text is read here only
 * to decide that, and is not kept.
 */
import type { DecisionReply } from "./types";

/** Wait before the one retry, and the least time that must remain after it. */
export const ROUTE_RETRY = Object.freeze({ decisionDelayMs: 1_000, draftDelayMs: 2_000, minLeftMs: 1_000 });

const RETRY_STATUSES = new Set([408, 500, 502, 503, 504]);
const DECISION_BILLING = /billing|payment|paid[ _-]?tier|upgrade your plan|prepay|spend|credits?\b|insufficient funds|cost|charge/i;
const DRAFT_BILLING = /billing|payment|paid[ _-]?tier|upgrade your plan|prepay|credits?\b|insufficient funds|spend(ing)? (cap|limit)/i;
const QUOTA_CODES = new Set(["429", "too_many_requests", "rate_limit_exceeded", "quota_exceeded"]);
const SAFETY_CODES = new Set(["safety", "prohibited_content", "blocklist", "image_safety", "content_blocked"]);

const rec = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

export const retryableStatus = (status: unknown): boolean => typeof status === "number" && RETRY_STATUSES.has(status);

/** Whether an HTTP failure may be retried. 'text' is the reply body. */
export function retryableHttp(kind: "decision" | "draft", status: unknown, text: string): boolean {
  if (!retryableStatus(status)) return false;
  let j: unknown = null;
  try { j = text ? JSON.parse(text) : null; } catch { j = null; }
  if (Array.isArray(j)) j = j[0] ?? null;
  const e = rec(j) && rec(j.error) ? j.error : null;
  const code = String(e?.code ?? "");
  if (String(e?.status ?? "") === "RESOURCE_EXHAUSTED" || QUOTA_CODES.has(code)) return false;
  if (SAFETY_CODES.has(code)) return true;
  const body = e ? JSON.stringify(e) : String(text ?? "").slice(0, 500);
  return !(kind === "decision" ? DECISION_BILLING : DRAFT_BILLING).test(body);
}

/** Whether a failed decision may be retried. A backend that read the reply says so in 'transient'. */
export function retryableDecision(r: DecisionReply | null | undefined): boolean {
  if (!r || r.ok || r.status === 429 || r.status === 400 || r.status === 402) return false;
  if (r.error !== "timeout" && r.error !== "unavailable") return false;
  if ((r.requests ?? 1) !== 1) return false;
  const status = r.status ?? 0;
  if (status !== 0 && !retryableStatus(status)) return false;
  return r.transient === undefined || r.transient === true;
}

const NETWORK_CODES = /^(?:ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|UND_ERR_[A-Z_]+)$/;
const NETWORK_TEXT = /^(?:fetch failed|failed to fetch|terminated|network error|network request failed|socket hang up|other side closed)$/i;

/** Whether a failed draft call may be retried. Only recognised transport failures and statuses qualify. */
export function retryableDraft(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const top = error as Record<string, unknown>;
  if (top.halt || top.fatal || top.pending) return false;
  if (top.kind === "parse" || top.kind === "cut" || top.kind === "rate_limited" || top.kind === "configuration") return false;
  const chain: Array<Record<string, unknown>> = [];
  for (let c: unknown = error; c && typeof c === "object" && chain.length < 5 && !chain.includes(c as Record<string, unknown>); c = (c as Record<string, unknown>).cause) chain.push(c as Record<string, unknown>);
  if (chain.some((c) => c.name === "SyntaxError" || c.name === "ZodError")) return false;
  const raw = chain.find((c) => typeof (c.statusCode ?? c.status) === "number" && ((c.statusCode ?? c.status) as number) >= 100);
  if (raw) {
    const text = typeof top.rawMessage === "string" ? top.rawMessage : String((chain[1] ?? top).message ?? "");
    return retryableHttp("draft", raw.statusCode ?? raw.status, text);
  }
  if (top.kind === "timeout") return true;
  return chain.some((c) => c.name === "TimeoutError" || c.name === "AbortError"
    || (typeof c.code === "string" && NETWORK_CODES.test(c.code))
    || (typeof c.message === "string" && NETWORK_TEXT.test(c.message.trim()))
    || (typeof c.rawMessage === "string" && NETWORK_TEXT.test(c.rawMessage.trim())));
}
