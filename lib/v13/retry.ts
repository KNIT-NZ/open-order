/**
 * Which failures the route retries once: HTTP 500, 502, 503 or 504, the statuses the repository's own retry
 * uses. A timeout, a network error, a 429, a billing signal, a safety or blocking code, a 4xx and a malformed
 * reply are never retried. Error text is read here only to decide that, and is not kept.
 */
import { NONRETRYABLE_CODES } from "@/lib/ai/provider-resilience";
import type { DecisionReply } from "./types";

/** Wait before the one retry, and the least time that must remain after it. */
export const ROUTE_RETRY = Object.freeze({ decisionDelayMs: 1_000, draftDelayMs: 2_000, minLeftMs: 1_000 });

const RETRY_STATUSES = new Set([500, 502, 503, 504]);
const DECISION_BILLING = /billing|payment|paid[ _-]?tier|upgrade your plan|prepay|spend|credits?\b|insufficient funds|cost|charge/i;
const DRAFT_BILLING = /billing|payment|paid[ _-]?tier|upgrade your plan|prepay|credits?\b|insufficient funds|spend(ing)? (cap|limit)/i;
const QUOTA_CODES = new Set(["429", "TOO_MANY_REQUESTS", "RATE_LIMIT_EXCEEDED", "QUOTA_EXCEEDED", "RESOURCE_EXHAUSTED"]);
/** Safety and blocking codes, such as safety, prohibited_content, blocklist, image_safety, content_blocked. */
const BLOCKING_CODE = /SAFETY|BLOCK|PROHIBITED|RECITATION|SPII|JAILBREAK|MODERATION|CONTENT_(?:FILTER|POLICY)/;

const rec = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const codeOf = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim().toUpperCase().replace(/[\s.-]+/g, "_") : "");
const final = (v: unknown) => { const c = codeOf(v); return c !== "" && (QUOTA_CODES.has(c) || NONRETRYABLE_CODES.has(c) || BLOCKING_CODE.test(c)); };

export const retryableStatus = (status: unknown): boolean => typeof status === "number" && RETRY_STATUSES.has(status);

/** Whether an HTTP failure may be retried. 'text' is the reply body. */
export function retryableHttp(kind: "decision" | "draft", status: unknown, text: string): boolean {
  if (!retryableStatus(status)) return false;
  let j: unknown = null;
  try { j = text ? JSON.parse(text) : null; } catch { j = null; }
  if (Array.isArray(j)) j = j[0] ?? null;
  const e = rec(j) && rec(j.error) ? j.error : null;
  if (rec(j) && rec(j.promptFeedback) && j.promptFeedback.blockReason) return false;
  if (rec(j) && (final(j.code) || (typeof j.error === "string" && final(j.error)))) return false;
  if (e) {
    const reasons = Array.isArray(e.details) ? e.details.map((d) => (rec(d) ? d.reason : null)) : [];
    if ([e.code, e.status, e.reason, e.type, ...reasons].some(final)) return false;
  }
  const body = e ? JSON.stringify(e) : String(text ?? "").slice(0, 500);
  return !(kind === "decision" ? DECISION_BILLING : DRAFT_BILLING).test(body);
}

/** Whether a failed decision may be retried. A backend that read the reply says so in 'transient'. */
export function retryableDecision(r: DecisionReply | null | undefined): boolean {
  if (!r || r.ok || r.error !== "unavailable" || !retryableStatus(r.status)) return false;
  if ((r.requests ?? 1) !== 1) return false;
  return r.transient === undefined || r.transient === true;
}

/** Whether a failed draft call may be retried. */
export function retryableDraft(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const top = error as Record<string, unknown>;
  if (top.halt || top.fatal || top.pending) return false;
  if (top.kind === "parse" || top.kind === "cut" || top.kind === "rate_limited" || top.kind === "configuration" || top.kind === "timeout") return false;
  const chain: Array<Record<string, unknown>> = [];
  for (let c: unknown = error; c && typeof c === "object" && chain.length < 5 && !chain.includes(c as Record<string, unknown>); c = (c as Record<string, unknown>).cause) chain.push(c as Record<string, unknown>);
  if (chain.some((c) => c.name === "SyntaxError" || c.name === "ZodError" || c.name === "AbortError" || c.name === "TimeoutError")) return false;
  if (chain.some((c) => final(c.code) || (typeof c.error === "string" && final(c.error)) || (rec(c.error) && (final(c.error.code) || final(c.error.status))))) return false;
  const raw = chain.find((c) => typeof (c.statusCode ?? c.status) === "number" && ((c.statusCode ?? c.status) as number) >= 100);
  if (!raw) return false;
  const text = typeof top.rawMessage === "string" ? top.rawMessage : String((chain[1] ?? top).message ?? "");
  return retryableHttp("draft", raw.statusCode ?? raw.status, text);
}
