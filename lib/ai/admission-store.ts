/**
 * Shared quota for the opt-in zero-billed tester lane.
 * No session, prompt, IP, identifier or user data is stored.
 * The counter is not the corpus database. A missing store, a store error,
 * or an exhausted window does not admit an attempt.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRUNE_MS = 25 * 60 * 60 * 1000;
const MINUTE_CAP = 9;
const DAY_CAP = 480;

export const ADMISSION_KEY = "open-order:test-model-admissions";

/** Atomic check of 9 admissions in 60 seconds and 480 in 24 hours. Throws on store errors. */
export interface AdmissionStore {
  tryAdmit(): Promise<boolean>;
}

export class UnconfiguredAdmissionStore implements AdmissionStore {
  async tryAdmit(): Promise<boolean> {
    throw new Error("admission store is not configured");
  }
}

/** Per-process window used by tests. Not selected by any environment value. */
export class MemoryAdmissionStore implements AdmissionStore {
  private times: number[] = [];

  constructor(private readonly now: () => number = Date.now) {}

  async tryAdmit(): Promise<boolean> {
    const now = this.now();
    this.times = this.times.filter((time) => time >= now - PRUNE_MS);
    const lastMinute = this.times.filter((time) => time >= now - MINUTE_MS).length;
    const lastDay = this.times.filter((time) => time >= now - DAY_MS).length;
    if (lastMinute >= MINUTE_CAP || lastDay >= DAY_CAP) return false;
    this.times.push(now);
    return true;
  }
}

/**
 * One shared clock (Redis TIME) and one atomic script. The window matches
 * open_order_try_admit_inference: prune rows older than 25 hours, refuse at
 * 9 in 60 seconds or 480 in 24 hours, then record the admission.
 */
export const ADMISSION_LUA = `
local key = KEYS[1]
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local prune_before = now - ${PRUNE_MS}
redis.call('ZREMRANGEBYSCORE', key, '-inf', '(' .. prune_before)
local last_minute = tonumber(redis.call('ZCOUNT', key, now - ${MINUTE_MS}, '+inf'))
local last_day = tonumber(redis.call('ZCOUNT', key, now - ${DAY_MS}, '+inf'))
if last_minute >= ${MINUTE_CAP} or last_day >= ${DAY_CAP} then
  return 0
end
local seq = redis.call('INCR', key .. ':n')
redis.call('ZADD', key, now, tostring(now) .. ':' .. seq)
redis.call('PEXPIRE', key, ${PRUNE_MS})
redis.call('PEXPIRE', key .. ':n', ${PRUNE_MS})
return 1
`.trim();

export class UpstashRedisAdmissionStore implements AdmissionStore {
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async tryAdmit(): Promise<boolean> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(["EVAL", ADMISSION_LUA, "1", ADMISSION_KEY]),
        signal: AbortSignal.timeout(1500),
      });
    } catch {
      throw new Error("admission store error");
    }
    if (!response.ok) throw new Error("admission store error");
    let body: { result?: unknown };
    try {
      body = await response.json() as { result?: unknown };
    } catch {
      throw new Error("admission store error");
    }
    if (body.result === 1 || body.result === "1") return true;
    if (body.result === 0 || body.result === "0") return false;
    throw new Error("admission store error");
  }
}

export function defaultAdmissionStore(env: NodeJS.ProcessEnv = process.env): AdmissionStore {
  if (env.OPEN_ORDER_ADMISSION_STORE !== "upstash-redis") return new UnconfiguredAdmissionStore();
  const url = env.UPSTASH_REDIS_REST_URL?.trim() ?? "";
  const token = env.UPSTASH_REDIS_REST_TOKEN?.trim() ?? "";
  let protocol = "";
  try {
    protocol = new URL(url).protocol;
  } catch {
    protocol = "";
  }
  if (protocol !== "https:" || !token) return new UnconfiguredAdmissionStore();
  return new UpstashRedisAdmissionStore(url, token);
}
