import { readFileSync } from "node:fs";
import { join } from "node:path";
import { conditionDataCalls } from "@/lib/condition-data/flag";
import {
  codePointSlice,
  reviewDigest,
  spanSha,
  sha256Hex,
  validateFieldSet,
  fieldSetDigest,
  type FieldSet,
  type ReviewSignature,
} from "@/lib/condition-data/schema";
import type { KeyOptions } from "@/lib/condition-data/keys";

export type Manifest = {
  schema_version: "condition-data/1";
  units: Record<string, {
    file: string;
    section_sha256: string;
    field_set_sha256: string;
    review_sha256: { doctrine: string; keys: string };
  }>;
};

export type ConditionSource = {
  readManifest(): string | null;
  readUnit(file: string): string | null;
};

export type UnsealedReason =
  | "manifest_missing"
  | "manifest_invalid"
  | "unit_missing"
  | "file_missing"
  | "schema_invalid"
  | "section_sha_mismatch"
  | "field_set_sha_mismatch"
  | "review_missing"
  | "review_rejected"
  | "review_sha_mismatch"
  | "open_annotation"
  | "span_mismatch"
  | "key_invalid"
  | "pointer_invalid";

export type LoadResult =
  | { status: "sealed"; fieldSet: FieldSet }
  | { status: "unsealed"; unit_key: string; reason: UnsealedReason };

let productionFileReads = 0;

/** How many times the production directory was read. Importing this module does not increment it. */
export function conditionDataProductionReads(): number {
  return productionFileReads;
}

function productionSource(): ConditionSource {
  const dir = join(process.cwd(), "data", "conditions");
  const read = (path: string): string | null => {
    productionFileReads += 1;
    try {
      return readFileSync(path, "utf8");
    } catch {
      return null;
    }
  };
  return {
    readManifest() {
      return read(join(dir, "MANIFEST.json"));
    },
    readUnit(file: string) {
      if (!/^[a-z0-9][a-z0-9.-]*\.json$/.test(file) || file.includes("..")) return null;
      return read(join(dir, file));
    },
  };
}

function unsealed(unitKey: string, reason: UnsealedReason): LoadResult {
  return { status: "unsealed", unit_key: unitKey, reason };
}

function spansMatch(fieldSet: FieldSet, unitText: string): boolean {
  const check = (span: [number, number], sha: string): boolean => {
    const text = codePointSlice(unitText, span);
    return text !== null && spanSha(text) === sha;
  };
  for (const provision of fieldSet.provisions) {
    if (!check(provision.span, provision.span_sha)) return false;
  }
  for (const condition of fieldSet.conditions) {
    if (!check(condition.span, condition.span_sha)) return false;
    for (const limb of condition.limbs) if (!check(limb.span, limb.span_sha)) return false;
  }
  for (const exception of fieldSet.exceptions) {
    if (!check(exception.span, exception.span_sha)) return false;
    for (const limb of exception.limbs) if (!check(limb.span, limb.span_sha)) return false;
  }
  for (const qualifier of fieldSet.qualifiers) {
    if (!check(qualifier.span, qualifier.span_sha)) return false;
  }
  return true;
}

function reviewsSeal(fieldSet: FieldSet, entry: Manifest["units"][string]): UnsealedReason | null {
  const doctrine = fieldSet.review.filter((item) => item.role === "doctrine");
  const keys = fieldSet.review.filter((item) => item.role === "keys");
  if (doctrine.length !== 1 || keys.length !== 1) return "review_missing";
  const pair: ReviewSignature[] = [doctrine[0], keys[0]];
  for (const signature of pair) {
    if (signature.verdict !== "accept") return "review_rejected";
    if (signature.open_annotations !== 0) return "open_annotation";
    if (signature.field_set_sha256 !== fieldSet.field_set_sha256 || signature.section_sha256 !== fieldSet.section_sha256) {
      return "review_sha_mismatch";
    }
  }
  if (reviewDigest(doctrine[0]) !== entry.review_sha256.doctrine || reviewDigest(keys[0]) !== entry.review_sha256.keys) {
    return "review_sha_mismatch";
  }
  return null;
}

function loadInner(unitKey: string, unitText: string, source: ConditionSource, options: KeyOptions): LoadResult {
  if (typeof unitText !== "string") return unsealed(unitKey, "section_sha_mismatch");
  const rawManifest = source.readManifest();
  if (rawManifest === null) return unsealed(unitKey, "manifest_missing");
  let manifest: Manifest;
  try {
    manifest = JSON.parse(rawManifest) as Manifest;
  } catch {
    return unsealed(unitKey, "manifest_invalid");
  }
  if (!manifest || manifest.schema_version !== "condition-data/1" || !manifest.units || typeof manifest.units !== "object" || Array.isArray(manifest.units)) {
    return unsealed(unitKey, "manifest_invalid");
  }
  const entry = manifest.units[unitKey];
  if (!entry) return unsealed(unitKey, "unit_missing");
  if (entry.file !== `${unitKey}.json` || typeof entry.section_sha256 !== "string" || typeof entry.field_set_sha256 !== "string") {
    return unsealed(unitKey, "manifest_invalid");
  }
  if (!entry.review_sha256 || typeof entry.review_sha256.doctrine !== "string" || typeof entry.review_sha256.keys !== "string") {
    return unsealed(unitKey, "manifest_invalid");
  }
  const rawUnit = source.readUnit(entry.file);
  if (rawUnit === null) return unsealed(unitKey, "file_missing");
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawUnit);
  } catch {
    return unsealed(unitKey, "schema_invalid");
  }
  const schema = validateFieldSet(parsed, options);
  if (!schema.ok) return unsealed(unitKey, schema.reason);
  const fieldSet = schema.fieldSet;
  if (fieldSet.unit_key !== unitKey) return unsealed(unitKey, "schema_invalid");
  const textSha = sha256Hex(unitText);
  if (fieldSet.section_sha256 !== textSha || entry.section_sha256 !== textSha || fieldSet.provenance.section_sha256 !== textSha) {
    return unsealed(unitKey, "section_sha_mismatch");
  }
  if (fieldSet.field_set_sha256 !== fieldSetDigest(fieldSet) || entry.field_set_sha256 !== fieldSet.field_set_sha256) {
    return unsealed(unitKey, "field_set_sha_mismatch");
  }
  const reviewReason = reviewsSeal(fieldSet, entry);
  if (reviewReason) return unsealed(unitKey, reviewReason);
  if (!spansMatch(fieldSet, unitText)) return unsealed(unitKey, "span_mismatch");
  return { status: "sealed", fieldSet };
}

/**
 * Load one unit. Never throws. Reads nothing until called.
 * An injected source keeps tests off the production directory.
 */
export function loadConditionUnit(
  unitKey: string,
  unitText: string,
  source?: ConditionSource,
  confirmedParts: readonly string[] = [],
): LoadResult {
  conditionDataCalls.load += 1;
  try {
    return loadInner(unitKey, unitText, source ?? productionSource(), { confirmedParts });
  } catch {
    return unsealed(typeof unitKey === "string" ? unitKey : "", "schema_invalid");
  }
}
