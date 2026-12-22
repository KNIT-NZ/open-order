import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** File SHA-256 of the adopted act-id source. */
export const PINNED_ACTID_SOURCE_SHA256 = "ba3651cb338509709d2ca9b9b00168d47540d3de9a7125512c54cc6a1507243d";

/** Repo-relative path of the adopted act-id source. */
export const DEFAULT_ACTID_SOURCE_PATH = "data/authority/ACTID-SOURCE-v2-rev-c.json";

const FORMAT = "actid-source-v2-rev-c";

export type ActIdSource = {
  format: string;
  source_sha256: string;
  units: Record<string, unknown>;
  rulings: Record<string, unknown>;
};

export type ActIdResolution = {
  actId: string | null;
  reason: string;
};

export type ActComparison = "same" | "different" | "code-unknown";

type ParsedLabel =
  | { kind: "pin"; unit: string; pin: string }
  | { kind: "ruling"; key: string };

const PIN_TAIL = "(?:\\([^()\\s]+\\))*";
const RULING_LABEL = new RegExp(`^(?:SR|Speaker ruling) (\\d+/\\d+)$`);
const RULING_PREFIX = /^(?:SR|Speaker ruling)\b|^\d+\/\d+/;
const STANDING_ORDER_LABEL = new RegExp(`^SO (\\d+[A-Za-z]*)(${PIN_TAIL})$`);
const APPENDIX_LABEL = new RegExp(`^Appendix ([A-F]) (note|cl (\\d+[A-Za-z]*))(${PIN_TAIL})$`);
const CANONICAL_PIN = new RegExp(`^(so-\\d+[a-z]*|appendix-[a-f]-(?:note|cl-\\d+[a-z]*))(${PIN_TAIL})$`);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isPlainObject(value) ? value : null;
}

function recordAt(map: Record<string, unknown>, key: string): Record<string, unknown> | null {
  return asRecord(map[key]);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function encodeString(value: string): string {
  let out = "\"";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "\"") out += "\\\"";
    else if (char === "\\") out += "\\\\";
    else if (char === "\b") out += "\\b";
    else if (char === "\f") out += "\\f";
    else if (char === "\n") out += "\\n";
    else if (char === "\r") out += "\\r";
    else if (char === "\t") out += "\\t";
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += char;
  }
  return `${out}"`;
}

function encode(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Act-id source canonical JSON rejected a value");
    return JSON.stringify(value);
  }
  if (typeof value === "string") return encodeString(value);
  if (Array.isArray(value)) return `[${value.map((item) => encode(item)).join(",")}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${encodeString(key)}:${encode(value[key])}`).join(",")}}`;
  }
  throw new Error("Act-id source canonical JSON rejected a value");
}

/** Compact JSON with recursively sorted keys, matching a sorted dump with no extra whitespace. */
export function canonicalJson(value: unknown): string {
  return encode(value);
}

function invalidSource(): Error {
  return new Error("Act-id source is not valid");
}

/**
 * Check the file bytes, then the canonical hash of the document with `source_sha256` removed.
 * Throws when either hash disagrees or the document is not the adopted format.
 */
export function verifyAndParseActIdSource(raw: Uint8Array, expectedSha256: string = PINNED_ACTID_SOURCE_SHA256): ActIdSource {
  const actualSha256 = sha256Hex(raw);
  if (actualSha256 !== expectedSha256) throw new Error("Act-id source file hash does not match");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    throw invalidSource();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalidSource();
  }
  if (!isPlainObject(parsed)) throw invalidSource();
  if (typeof parsed.format !== "string" || parsed.format !== FORMAT) throw invalidSource();
  if (!isPlainObject(parsed.units) || !isPlainObject(parsed.rulings)) throw invalidSource();
  if (typeof parsed.source_sha256 !== "string") throw invalidSource();
  const copy: Record<string, unknown> = { ...parsed };
  delete copy.source_sha256;
  const innerSha256 = sha256Hex(new TextEncoder().encode(canonicalJson(copy)));
  if (innerSha256 !== parsed.source_sha256) throw new Error("Act-id source inner hash does not match");
  return {
    format: parsed.format,
    source_sha256: parsed.source_sha256,
    units: parsed.units,
    rulings: parsed.rulings,
  };
}

function defaultActIdSourcePath(): string | null {
  const modulePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", DEFAULT_ACTID_SOURCE_PATH);
  if (existsSync(modulePath)) return modulePath;
  const cwdPath = path.resolve(process.cwd(), DEFAULT_ACTID_SOURCE_PATH);
  if (existsSync(cwdPath)) return cwdPath;
  return null;
}

/**
 * Read an act-id source from disk. A missing, unreadable, or invalid file returns null.
 * The default path is resolved beside this module, then from the current working directory.
 */
export function loadActIdSource(filePath?: string, expectedSha256: string = PINNED_ACTID_SOURCE_SHA256): ActIdSource | null {
  try {
    const selected = filePath ?? defaultActIdSourcePath();
    if (selected === null) return null;
    return verifyAndParseActIdSource(readFileSync(selected), expectedSha256);
  } catch {
    return null;
  }
}

function cleanActId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.trim() !== value) return null;
  return value;
}

function parseLabel(label: string): ParsedLabel | null {
  if (label.length === 0 || label !== label.trim()) return null;
  let body = label;
  if (body.startsWith("[") && body.endsWith("]")) {
    body = body.slice(1, -1);
    if (body.length === 0 || body !== body.trim() || body.includes("[") || body.includes("]")) return null;
  }
  const ruling = RULING_LABEL.exec(body);
  if (ruling) return { kind: "ruling", key: ruling[1] };
  if (RULING_PREFIX.test(body)) return null;
  const standingOrder = STANDING_ORDER_LABEL.exec(body);
  if (standingOrder) {
    const unit = `so-${standingOrder[1].toLowerCase()}`;
    return { kind: "pin", unit, pin: `${unit}${standingOrder[2].toLowerCase()}` };
  }
  const appendix = APPENDIX_LABEL.exec(body);
  if (appendix) {
    const slug = appendix[2].toLowerCase() === "note" ? "note" : `cl-${appendix[3].toLowerCase()}`;
    const unit = `appendix-${appendix[1].toLowerCase()}-${slug}`;
    return { kind: "pin", unit, pin: `${unit}${appendix[4].toLowerCase()}` };
  }
  const canonical = CANONICAL_PIN.exec(body);
  if (canonical) return { kind: "pin", unit: canonical[1], pin: body };
  return null;
}

function resolveUnitPin(source: ActIdSource, unitKey: string, pinKey: string): ActIdResolution {
  const unit = recordAt(source.units, unitKey);
  if (unit === null || unit.found !== true) return { actId: null, reason: "UNIT_UNRESOLVED" };
  const pins = asRecord(unit.pins);
  const pinPresent = pins !== null && Object.hasOwn(pins, pinKey);
  if (pinKey === unitKey && !pinPresent) {
    const unitAct = cleanActId(unit.unit_act);
    if (unitAct === null) return { actId: null, reason: "UNIT_ACT_ABSENT" };
    return { actId: unitAct, reason: "UNIT_ACT" };
  }
  if (!pinPresent || pins === null) return { actId: null, reason: "PIN_ABSENT" };
  const pin = asRecord(pins[pinKey]);
  if (pin === null) return { actId: null, reason: "PIN_ABSENT" };
  if (pin.exemption === true) return { actId: null, reason: "PIN_EXEMPT" };
  if (pin.multi === true) return { actId: null, reason: "PIN_MULTI" };
  if (!Array.isArray(pin.acts) || pin.acts.length !== 1) return { actId: null, reason: "PIN_ACTS_INVALID" };
  const actId = cleanActId(pin.acts[0]);
  if (actId === null) return { actId: null, reason: "PIN_ACTS_INVALID" };
  return { actId, reason: "PIN_ACT" };
}

function resolveAttachment(source: ActIdSource, actId: string, namedPin: string, review: unknown): ActIdResolution {
  if (typeof review !== "string" || review.trim() === "") return { actId: null, reason: "RULING_ATTACHMENT_REJECTED" };
  const parsed = parseLabel(namedPin);
  if (parsed === null || parsed.kind !== "pin") return { actId: null, reason: "RULING_ATTACHMENT_REJECTED" };
  const unit = recordAt(source.units, parsed.unit);
  if (unit === null || unit.found !== true) return { actId: null, reason: "RULING_ATTACHMENT_REJECTED" };
  const acts = unit.acts;
  if (!Array.isArray(acts)) return { actId: null, reason: "RULING_ATTACHMENT_REJECTED" };
  const matched = acts.some((entry: unknown) => {
    const record = asRecord(entry);
    if (record === null) return false;
    return record.act_id === actId && record.pin === parsed.pin && record.exemption !== true;
  });
  if (!matched) return { actId: null, reason: "RULING_ATTACHMENT_REJECTED" };
  return { actId, reason: "RULING_ATTACHMENT" };
}

function resolveRuling(source: ActIdSource, key: string): ActIdResolution {
  const ruling = recordAt(source.rulings, key);
  if (ruling === null) return { actId: null, reason: "RULING_MISSING" };
  const named = ruling.named_pins;
  if (!Array.isArray(named) || named.length !== 1 || typeof named[0] !== "string") {
    return { actId: null, reason: "RULING_PINS" };
  }
  const actId = cleanActId(ruling.act_id);
  if (actId === null) return { actId: null, reason: "RULING_ACT_INVALID" };
  if (ruling.basis === "REVIEWED_SPLIT_ATTACHMENT") {
    return resolveAttachment(source, actId, named[0], ruling.review_record_sha256);
  }
  const parsed = parseLabel(named[0]);
  if (parsed === null || parsed.kind !== "pin") return { actId: null, reason: "RULING_MISMATCH" };
  const resolved = resolveUnitPin(source, parsed.unit, parsed.pin);
  if (resolved.actId !== actId) return { actId: null, reason: "RULING_MISMATCH" };
  return { actId, reason: "RULING_ACT" };
}

/** Resolve one standing-order, appendix, or ruling label to a single act id, or refuse. */
export function resolveActId(source: ActIdSource | null, label: string): ActIdResolution {
  if (source === null) return { actId: null, reason: "SOURCE_ABSENT" };
  const parsed = typeof label === "string" ? parseLabel(label) : null;
  if (parsed === null) return { actId: null, reason: "LABEL_UNPARSED" };
  if (parsed.kind === "ruling") return resolveRuling(source, parsed.key);
  return resolveUnitPin(source, parsed.unit, parsed.pin);
}

/** The resolved act id, or null when the label or the source does not resolve. */
export function actIdOf(source: ActIdSource | null, label: string): string | null {
  return resolveActId(source, label).actId;
}

function compareActIds(left: string | null, right: string | null): ActComparison {
  const a = cleanActId(left);
  const b = cleanActId(right);
  if (a === null || b === null) return "code-unknown";
  if (a === b) return "same";
  return "different";
}

/** Compare a resolved label with an asked act id. Unresolved, empty, or padded input is code-unknown. */
export function sameAct(source: ActIdSource | null, label: string, askedActId: string | null): ActComparison {
  return compareActIds(actIdOf(source, label), askedActId);
}

/** Compare two labels. Exact act-id equality is same, two distinct act ids are different, and anything else is code-unknown. */
export function compareActs(source: ActIdSource | null, labelA: string, labelB: string): ActComparison {
  return compareActIds(actIdOf(source, labelA), actIdOf(source, labelB));
}
