/**
 * Rows of a few fixed queries over the bundled snapshot, recorded at build time so that a fresh process
 * can answer them without starting the in-process Postgres. The file is bound to the exact snapshot bytes
 * and carries a digest of its own body. It holds corpus rows only.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

type Row = Record<string, unknown>;
export type RecordedQuery = (sql: string, params?: unknown[]) => Promise<{ rows: Row[] }>;
type Entry = { key: string; rows: Row[]; dates: Array<[number, string]> };

const VERSION = 1;
const sha256 = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");
const keyOf = (sql: string, params: unknown[] = []): string => JSON.stringify([sql, params]);

export type RecordedReads = { has(sql: string, params?: unknown[]): boolean; query: RecordedQuery };

function decode(entry: Entry): Row[] {
  const rows = structuredClone(entry.rows);
  for (const [i, column] of entry.dates) {
    const value = rows[i]?.[column];
    if (typeof value !== "string") throw new Error("recorded reads: bad date");
    rows[i][column] = new Date(value);
  }
  return rows;
}

function readsOf(entries: Entry[]): RecordedReads {
  const held = new Map<string, Entry>();
  for (const e of entries) {
    if (typeof e?.key !== "string" || !Array.isArray(e.rows) || !Array.isArray(e.dates) || held.has(e.key)) throw new Error("recorded reads: bad entry");
    held.set(e.key, e);
  }
  return {
    has: (sql, params) => held.has(keyOf(sql, params)),
    // Each caller gets rows of its own, as from the database.
    query: async (sql, params) => {
      const e = held.get(keyOf(sql, params));
      if (!e) throw new Error("recorded reads: query not recorded");
      return { rows: decode(e) };
    },
  };
}

/** Collects what 'source' answers, then seals it for 'snapshot'. */
export function recordReads(source: RecordedQuery) {
  const seen = new Map<string, { sql: string; params: unknown[]; rows: Row[] }>();
  const query: RecordedQuery = async (sql, params = []) => {
    const key = keyOf(sql, params);
    const { rows } = await source(sql, params);
    seen.set(key, { sql, params, rows: structuredClone(rows) });
    return { rows };
  };
  /** The file's text. Throws when any row would not come back exactly as the source gave it. */
  const seal = async (snapshot: Uint8Array): Promise<string> => {
    const entries: Entry[] = [...seen].map(([key, { rows }]) => ({
      key, rows,
      dates: rows.flatMap((row, i) => Object.keys(row).filter((c) => row[c] instanceof Date).map((c): [number, string] => [i, c])),
    }));
    const body = JSON.stringify(entries);
    const text = JSON.stringify({ version: VERSION, snapshotSha256: sha256(snapshot), bodySha256: sha256(body) }) + "\n" + body;
    const back = openRecordedReads(text, snapshot);
    if (!back) throw new Error("recorded reads: unreadable");
    for (const { sql, params, rows } of seen.values()) {
      if (!isDeepStrictEqual((await back.query(sql, params)).rows, rows)) throw new Error("recorded reads: rows differ");
    }
    return text;
  };
  return { query, seal };
}

/** The recorded reads, or null when the text is malformed, altered or made for another snapshot. */
export function openRecordedReads(text: string, snapshot: Uint8Array): RecordedReads | null {
  try {
    const at = text.indexOf("\n");
    if (at < 0) return null;
    const head = JSON.parse(text.slice(0, at)) as { version?: unknown; snapshotSha256?: unknown; bodySha256?: unknown };
    const body = text.slice(at + 1);
    if (head?.version !== VERSION || head.bodySha256 !== sha256(body) || head.snapshotSha256 !== sha256(snapshot)) return null;
    const entries: unknown = JSON.parse(body);
    if (!Array.isArray(entries) || entries.length === 0) return null;
    const reads = readsOf(entries as Entry[]);
    for (const e of entries as Entry[]) for (const [i, c] of e.dates) if (typeof e.rows[i]?.[c] !== "string") return null;
    return reads;
  } catch { return null; }
}
