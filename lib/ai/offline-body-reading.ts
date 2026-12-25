import { existsSync, readFileSync, writeFileSync } from "node:fs";

/**
 * Offline body reading.
 *
 * The harness writes one request for every authored row. Each request carries
 * that row's own corpus body and nothing derived from it. A frozen reading is
 * the reply: decides, setting and actor for that same id. This module does not
 * call a model. Runtime derivation does not call a model either; it copies the
 * frozen reading.
 *
 * Supply the frozen reading by writing lib/ai/offline-body-reading.json :
 * {
 *   "format": "offline-body-reading",
 *   "version": 1,
 *   "readings": [
 *     {
 *       "id": "SO 335#0",
 *       "label": "SO 335",
 *       "index": 0,
 *       "act_id": "pa-70",
 *       "deontic": "must",
 *       "decides": "what a financial veto certificate must state",
 *       "actor": ["the Speaker", "the chairperson", "the House", "a committee of the whole House"]
 *     }
 *   ]
 * }
 * id is `${label}#${index}` from the request batch. decides and setting may be
 * a string or an array of strings. actor is every actor the body gives that
 * act to: one string, or an array with each actor. Omit a field the body does not give.
 * Until that file is present, derivation leaves decides, setting and actor off
 * the row, and the stored record is not rewritten.
 */

export type ReadingCorpus = { text: string; part: string };

export type OfflineReadingRequest = {
  id: string;
  label: string;
  index: number;
  act_id: string;
  deontic: string;
  /** The row's own corpus body: its part heading and its text. */
  body: string;
};

export type OfflineReadingBatch = {
  format: "offline-body-reading-request";
  version: 1;
  requests: OfflineReadingRequest[];
};

export type FrozenReadingRow = {
  id: string;
  label: string;
  index: number;
  act_id: string;
  deontic: string;
  decides?: string | readonly string[] | null;
  setting?: string | readonly string[] | null;
  actor?: string | readonly string[] | null;
  setting_restricts?: boolean;
};

export type FrozenBodyReading = {
  format: "offline-body-reading";
  version: 1;
  readings: FrozenReadingRow[];
};

const FROZEN_FILE = new URL("./offline-body-reading.json", import.meta.url);

export function frozenReadingFile(): URL {
  return FROZEN_FILE;
}

export function rowBody(unit: ReadingCorpus | undefined): string {
  return `${unit?.part ?? ""}\n${unit?.text ?? ""}`.trim();
}

export function buildOfflineReadingBatch(
  record: Record<string, readonly { act_id: string; deontic: string }[]>,
  corpus: Map<string, ReadingCorpus>,
): OfflineReadingBatch {
  const requests: OfflineReadingRequest[] = [];
  for (const [label, rows] of Object.entries(record)) {
    const body = rowBody(corpus.get(label));
    rows.forEach((row, index) => {
      requests.push({
        id: `${label}#${index}`,
        label,
        index,
        act_id: row.act_id,
        deontic: row.deontic,
        body,
      });
    });
  }
  return { format: "offline-body-reading-request", version: 1, requests };
}

export function writeOfflineReadingBatch(batch: OfflineReadingBatch, file: URL): void {
  writeFileSync(file, `${JSON.stringify(batch, null, 2)}\n`);
}

export function loadFrozenBodyReading(): FrozenBodyReading | null {
  if (!existsSync(FROZEN_FILE)) return null;
  const parsed = JSON.parse(readFileSync(FROZEN_FILE, "utf8")) as FrozenBodyReading;
  if (parsed.format !== "offline-body-reading" || parsed.version !== 1 || !Array.isArray(parsed.readings)) {
    throw new Error("offline body reading must be format offline-body-reading version 1");
  }
  return parsed;
}

export function loadFrozenReadings(
  record: Record<string, readonly unknown[]>,
  corpus: Map<string, ReadingCorpus>,
): Map<string, FrozenReadingRow> {
  const frozen = loadFrozenBodyReading();
  const readings = new Map<string, FrozenReadingRow>();
  if (!frozen) return readings;
  for (const reading of frozen.readings) {
    if (!corpus.has(reading.label) && !Object.prototype.hasOwnProperty.call(record, reading.label)) continue;
    readings.set(reading.id, reading);
  }
  return readings;
}

function given(value: string | readonly string[] | null | undefined): value is string | readonly string[] {
  if (value == null) return false;
  if (typeof value === "string") return value.length > 0;
  return value.length > 0;
}

/**
 * act_id and deontic stay the authored row's. decides, setting and actor are
 * the frozen reading of that row's body, or absent when no reading was supplied.
 */
export function deriveFromReading<Deontic extends string>(
  row: { act_id: string; deontic: Deontic },
  reading: FrozenReadingRow | null,
): { act_id: string; deontic: Deontic; setting?: string | readonly string[]; decides?: string | readonly string[]; actor?: string | readonly string[]; setting_restricts?: boolean } {
  const next: { act_id: string; deontic: Deontic; setting?: string | readonly string[]; decides?: string | readonly string[]; actor?: string | readonly string[]; setting_restricts?: boolean } = {
    act_id: row.act_id,
    deontic: row.deontic,
  };
  if (!reading || reading.act_id !== row.act_id) return next;
  if (given(reading.setting)) next.setting = reading.setting;
  if (given(reading.decides)) next.decides = reading.decides;
  if (reading.actor) next.actor = reading.actor;
  if (typeof reading.setting_restricts === "boolean") next.setting_restricts = reading.setting_restricts;
  return next;
}
