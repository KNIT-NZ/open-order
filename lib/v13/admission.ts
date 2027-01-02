/**
 * Admission for decision requests, on a counter of its own in the shared tester store.
 * Drafts keep the existing counter in lib/ai/admission-store.ts, which this file does not touch.
 * The counter holds only times, counts and token estimates. A missing store, a store error or an
 * exhausted window admits nothing.
 */
import { UpstashRedisAdmissionStore, defaultAdmissionStore } from "@/lib/ai/admission-store";
import { bundledCorpusEnabled } from "@/lib/corpus/selector";
import { testerModeEnabled } from "./switch";

/** Every limit of decision admission. The provider allows 50,000 tokens and 200 requests a minute and 10,000 a day. */
export const DECISION_ADMISSION = Object.freeze({
  minuteMs: 60_000,
  dayMs: 24 * 60 * 60 * 1000,
  pruneMs: 25 * 60 * 60 * 1000,
  minuteTokens: 45_000,
  minuteRequests: 60,
  dayRequests: 6_000,
  /** Room held with the choice request for the usual follow-up: the relation, one claim check, one responsiveness check. In charged tokens. */
  followUpRequests: 3,
  followUpTokens: 3_200,
  /** Longest total wait for room in the minute window, over all decisions of one question. */
  maxWaitMs: 10_000,
  /** Time that must remain after a wait. */
  afterWaitMs: 2_000,
  storeTimeoutMs: 1_500,
});

export const DECISION_ADMISSION_KEY = "open-order:test-decision-admissions";

/** Admitted, refused outright (waitMs null), or refused for now with the milliseconds until the minute window has room. */
export type AdmissionVerdict = { admitted: true } | { admitted: false; waitMs: number | null };

/** Atomic check and record of 'requests' requests and 'tokens' estimated tokens. Throws on store errors. */
export interface DecisionAdmissionStore {
  tryAdmit(requests: number, tokens: number): Promise<AdmissionVerdict>;
}

const L = DECISION_ADMISSION;
const storeError = () => new Error("decision admission store error");
const valid = (requests: number, tokens: number) => Number.isSafeInteger(requests) && requests >= 1 && Number.isSafeInteger(tokens) && tokens >= 0;

/**
 * One sorted set scored by Redis time, one member a request: "time:sequence:tokens". The first member of an
 * admission carries all its tokens. Returns 0 when admitted, -1 when waiting cannot help, otherwise the
 * milliseconds until enough of the minute window has passed.
 */
export const DECISION_ADMISSION_LUA = `
local key = KEYS[1]
local want = tonumber(ARGV[1])
local tokens = tonumber(ARGV[2])
if not want or not tokens or want < 1 or tokens < 0 then return -1 end
if want > ${L.minuteRequests} or tokens > ${L.minuteTokens} then return -1 end
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', key, '-inf', '(' .. (now - ${L.pruneMs}))
local last_day = tonumber(redis.call('ZCOUNT', key, now - ${L.dayMs}, '+inf'))
if last_day + want > ${L.dayRequests} then return -1 end
local rows = redis.call('ZRANGEBYSCORE', key, now - ${L.minuteMs}, '+inf', 'WITHSCORES')
local count = #rows / 2
local used = 0
local sizes = {}
for i = 1, count do
  local size = tonumber(string.match(rows[2 * i - 1], ':(%d+)$'))
  if not size then return redis.error_reply('bad member') end
  sizes[i] = size
  used = used + size
end
if count + want > ${L.minuteRequests} or used + tokens > ${L.minuteTokens} then
  local left = count
  for i = 1, count do
    left = left - 1
    used = used - sizes[i]
    if left + want <= ${L.minuteRequests} and used + tokens <= ${L.minuteTokens} then
      return math.max(1, tonumber(rows[2 * i]) + ${L.minuteMs} + 1 - now)
    end
  end
  return -1
end
local seq = redis.call('INCRBY', key .. ':n', want)
for i = 1, want do
  local size = 0
  if i == 1 then size = tokens end
  redis.call('ZADD', key, now, string.format('%d:%d:%d', now, seq - want + i, size))
end
redis.call('PEXPIRE', key, ${L.pruneMs})
redis.call('PEXPIRE', key .. ':n', ${L.pruneMs})
return 0
`.trim();

/** Per-process window used by tests. Not selected by any environment value. */
export class MemoryDecisionAdmissionStore implements DecisionAdmissionStore {
  private rows: Array<{ at: number; tokens: number }> = [];
  constructor(private readonly now: () => number = Date.now) {}

  /** Requests and tokens now counted. */
  usage(): { minuteRequests: number; minuteTokens: number; dayRequests: number } {
    const now = this.now();
    const minute = this.rows.filter((r) => r.at >= now - L.minuteMs);
    return { minuteRequests: minute.length, minuteTokens: minute.reduce((n, r) => n + r.tokens, 0), dayRequests: this.rows.filter((r) => r.at >= now - L.dayMs).length };
  }

  async tryAdmit(requests: number, tokens: number): Promise<AdmissionVerdict> {
    if (!valid(requests, tokens)) throw storeError();
    if (requests > L.minuteRequests || tokens > L.minuteTokens) return { admitted: false, waitMs: null };
    const now = this.now();
    this.rows = this.rows.filter((r) => r.at >= now - L.pruneMs);
    const u = this.usage();
    if (u.dayRequests + requests > L.dayRequests) return { admitted: false, waitMs: null };
    if (u.minuteRequests + requests > L.minuteRequests || u.minuteTokens + tokens > L.minuteTokens) {
      let left = u.minuteRequests, used = u.minuteTokens;
      for (const r of this.rows.filter((x) => x.at >= now - L.minuteMs)) {
        left--; used -= r.tokens;
        if (left + requests <= L.minuteRequests && used + tokens <= L.minuteTokens) return { admitted: false, waitMs: Math.max(1, r.at + L.minuteMs + 1 - now) };
      }
      return { admitted: false, waitMs: null };
    }
    for (let i = 0; i < requests; i++) this.rows.push({ at: now, tokens: i === 0 ? tokens : 0 });
    return { admitted: true };
  }
}

export class UpstashDecisionAdmissionStore implements DecisionAdmissionStore {
  constructor(private readonly url: string, private readonly token: string, private readonly fetchImpl: typeof fetch = (...a) => fetch(...a)) {}

  async tryAdmit(requests: number, tokens: number): Promise<AdmissionVerdict> {
    if (!valid(requests, tokens)) throw storeError();
    let result: unknown;
    try {
      const response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { Authorization: "Bearer " + this.token, "Content-Type": "application/json" },
        body: JSON.stringify(["EVAL", DECISION_ADMISSION_LUA, "1", DECISION_ADMISSION_KEY, String(requests), String(tokens)]),
        signal: AbortSignal.timeout(L.storeTimeoutMs),
      });
      if (!response.ok) throw storeError();
      result = ((await response.json()) as { result?: unknown } | null)?.result;
    } catch { throw storeError(); }
    const n = typeof result === "string" && /^-?\d{1,9}$/.test(result) ? Number(result) : result;
    if (typeof n !== "number" || !Number.isInteger(n)) throw storeError();
    if (n === 0) return { admitted: true };
    if (n === -1) return { admitted: false, waitMs: null };
    if (n > 0) return { admitted: false, waitMs: n };
    throw storeError();
  }
}

/** The store the tester counter uses, with the same credentials. Null when it is not configured. */
export function defaultDecisionAdmissionStore(env: NodeJS.ProcessEnv = process.env): DecisionAdmissionStore | null {
  if (!(defaultAdmissionStore(env) instanceof UpstashRedisAdmissionStore)) return null;
  return new UpstashDecisionAdmissionStore(env.UPSTASH_REDIS_REST_URL!.trim(), env.UPSTASH_REDIS_REST_TOKEN!.trim());
}

/** Decisions have a counter only in tester mode with the bundled corpus on. */
export const decisionAdmissionAvailable = (): boolean => testerModeEnabled() && bundledCorpusEnabled();

export class NotAdmitted extends Error { constructor() { super("decision_not_admitted"); } }

/** Resolves after ms, or at once when the signal aborts. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => { clearTimeout(t); signal?.removeEventListener("abort", done); resolve(); };
    const t = setTimeout(done, Math.max(0, ms));
    signal?.addEventListener("abort", done, { once: true });
  });
}

export type QuestionAdmissionOptions = {
  store: DecisionAdmissionStore | null;
  /** Absolute time by which the question must end. */
  deadlineAt: number;
  signal?: AbortSignal;
  /** The whole choice step, when it may take more than the first request. */
  choice?: () => { requests: number; tokens: number };
  /**
   * True once, for the attempt that starts the full choice after a first stage. While the follow-up room held
   * at the start is untouched, that attempt is admitted alone and the room is kept for what follows. Otherwise
   * it is admitted as a first one is, with fresh follow-up room. Either way the same wait budget applies.
   */
  reopen?: () => boolean;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

/**
 * Admission for the decisions of one question. Call it once for every attempt.
 *
 * The first attempt records, in one step, the choice request and room for the usual follow-up checks. Later
 * attempts draw on that room while it lasts and while it is still inside the minute window. After that each
 * attempt is admitted on its own. Any admission may wait briefly for room in the minute window; when room
 * will not free in that time it is refused at once. Unused room is not given back.
 * 'reopen' marks one later attempt that never draws on the held room. Untouched room is kept for the attempts
 * after it; room already drawn on or lapsed is dropped and that attempt is admitted as a first one.
 */
export function questionAdmission(o: QuestionAdmissionOptions): (tokens?: number) => Promise<void> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? pause;
  let state: "new" | "open" | "closed" = "new";
  let held = { requests: 0, tokens: 0, at: 0 };
  let waitLeft: number = L.maxWaitMs;

  const usable = (): DecisionAdmissionStore => {
    if (state === "closed" || !o.store || !decisionAdmissionAvailable() || o.signal?.aborted || now() >= o.deadlineAt) throw new NotAdmitted();
    return o.store;
  };
  const ask = async (requests: number, tokens: number): Promise<AdmissionVerdict> => {
    const store = usable();
    let v: AdmissionVerdict;
    try { v = await store.tryAdmit(requests, tokens); } catch { throw new NotAdmitted(); }
    if (v?.admitted === true) return v;
    if (v?.admitted === false) return { admitted: false, waitMs: typeof v.waitMs === "number" && v.waitMs > 0 ? v.waitMs : null };
    throw new NotAdmitted();
  };

  /** Records the charge, waiting briefly for room. Returns the time before the admitted call. */
  const take = async (requests: number, tokens: number): Promise<number> => {
    for (;;) {
      const at = now();
      const v = await ask(requests, tokens);
      if (v.admitted) return at;
      const wait = v.waitMs;
      if (wait === null || wait > waitLeft || o.deadlineAt - now() - wait < L.afterWaitMs) throw new NotAdmitted();
      waitLeft -= wait;
      await sleep(wait, o.signal);
    }
  };

  const one = async (estimate: number | undefined): Promise<void> => {
    usable();
    if (typeof estimate !== "number" || !Number.isFinite(estimate) || estimate < 0) throw new NotAdmitted();
    const tokens = Math.ceil(estimate);

    if (state === "open" && o.reopen?.() === true) {
      if (held.requests === L.followUpRequests && held.tokens === L.followUpTokens && now() - held.at < L.minuteMs) {
        try { await take(1, tokens); } catch { state = "closed"; throw new NotAdmitted(); }
        usable();
        return;
      }
      state = "new"; held = { requests: 0, tokens: 0, at: 0 };
    }
    if (state === "new") {
      let choice = { requests: 1, tokens };
      let at = 0, requests = 0, total = 0;
      try {
        const c = o.choice?.();
        if (c && Number.isInteger(c.requests) && c.requests >= 1 && Number.isFinite(c.tokens)) choice = { requests: c.requests, tokens: Math.max(tokens, Math.ceil(c.tokens)) };
        requests = choice.requests + L.followUpRequests;
        total = choice.tokens + L.followUpTokens;
        at = await take(requests, total);
      } catch { state = "closed"; throw new NotAdmitted(); }
      held = { requests: requests - 1, tokens: total - tokens, at };
      state = "open";
      usable();
      return;
    }

    if (held.requests > 0 && held.tokens >= tokens && now() - held.at < L.minuteMs) {
      held.requests--; held.tokens -= tokens;
      return;
    }
    // Once an attempt goes past the held room, what is left of it is dropped.
    held = { requests: 0, tokens: 0, at: 0 };
    await take(1, tokens);
    usable();
  };

  // One attempt at a time, so two attempts cannot share the same room.
  let queue: Promise<void> = Promise.resolve();
  return (tokens) => {
    const turn = queue.then(() => one(tokens));
    queue = turn.catch(() => {});
    return turn;
  };
}
