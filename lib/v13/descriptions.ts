/**
 * Per-unit descriptions for candidate ranking, derived from corpus text. One file, checked against the
 * committed pin. OPEN_ORDER_V13_DESCRIPTIONS_FILE names a local file instead of the copy in the repository,
 * so the data can later live outside it. Errors never include file contents.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import expected from "@/data/v13/expected.json";
import type { Descriptions } from "./types";

export const DESCRIPTIONS_FILE_ENV = "OPEN_ORDER_V13_DESCRIPTIONS_FILE";
export type DescriptionsPin = { sha256: string; count: number };
export const DESCRIPTIONS_PIN: DescriptionsPin = { sha256: expected.sha256, count: expected.count };
/** Digest of the corpus the descriptions and the ranker were built on. */
export const CORPUS_PIN: string = expected.corpusSha256;
const MAX_BYTES = 16 * 1024 * 1024;

const refuse = (why: string) => new Error("descriptions_" + why);
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

export function verifyDescriptions(bytes: Uint8Array, pin: DescriptionsPin = DESCRIPTIONS_PIN): Descriptions {
  if (!/^[0-9a-f]{64}$/.test(pin.sha256)) throw refuse("bad_pin");
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw refuse("bad_size");
  if (createHash("sha256").update(bytes).digest("hex") !== pin.sha256) throw refuse("pin_mismatch");
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(bytes).toString("utf8")); } catch { throw refuse("bad_json"); }
  if (!isRecord(parsed)) throw refuse("bad_shape");
  const entries = Object.entries(parsed);
  if (entries.length !== pin.count || entries.length === 0) throw refuse("bad_count");
  for (const [label, v] of entries) {
    if (!label || !isRecord(v) || typeof v.d !== "string" || !Array.isArray(v.q) || !v.q.every((q) => typeof q === "string")) throw refuse("bad_shape");
  }
  return parsed as Descriptions;
}

export function readDescriptionsFile(file: string, pin: DescriptionsPin = DESCRIPTIONS_PIN): Descriptions {
  if (/^[a-z][a-z0-9+.-]*:/i.test(file) || file.startsWith("//")) throw refuse("not_local");
  let bytes: Buffer;
  try {
    const path = resolve(/* turbopackIgnore: true */ file);
    const stat = statSync(/* turbopackIgnore: true */ path);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw refuse("bad_size");
    bytes = readFileSync(/* turbopackIgnore: true */ path);
  } catch { throw refuse("unreadable"); }
  return verifyDescriptions(bytes, pin);
}

let cached: { source: string; value: Descriptions } | null = null;

export function loadDescriptions(env: { readonly [key: string]: string | undefined } = process.env): Descriptions {
  const source = env[DESCRIPTIONS_FILE_ENV] || "";
  if (cached?.source === source) return cached.value;
  let value: Descriptions;
  if (source) value = readDescriptionsFile(source);
  else {
    let bytes: Buffer;
    try { bytes = readFileSync(resolve(process.cwd(), "data/v13/descriptions.json")); } catch { throw refuse("unreadable"); }
    value = verifyDescriptions(bytes);
  }
  cached = { source, value };
  return value;
}
