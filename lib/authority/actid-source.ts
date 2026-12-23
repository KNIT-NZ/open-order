import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** File SHA-256 of the adopted act-id source. */
export const PINNED_ACTID_SOURCE_SHA256 = "ba3651cb338509709d2ca9b9b00168d47540d3de9a7125512c54cc6a1507243d";

/** Repo-relative path of the adopted act-id source. */
export const DEFAULT_ACTID_SOURCE_PATH = "data/authority/ACTID-SOURCE-v2-rev-c.json";

/** Repo-relative path of the committed standing-order text used to copy limiting words. */
const STANDING_ORDER_SECTIONS_PATH = "data/sources/standing-orders-2026-old-pack-sections.json";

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

const SHA256_HEX = /^[0-9a-f]{64}$/;
const RULING_KEY = /^\d+\/\d+$/;
const QUALIFICATION_FIELDS = ["limb_or_paragraph", "proviso_or_chapeau", "scope_text", "verdict_basis"] as const;

export type SplitLedger = {
  readonly placements: Readonly<Record<string, string>>;
  readonly splitLocators: readonly string[];
  readonly keepMultiLocators: readonly string[];
  readonly excludedRulings: readonly string[];
  readonly actSplitsSourceSha256: string;
  readonly supersedesFileSha256: string;
  readonly splitActCount: number;
};

export type SplitAttachmentSource = ActIdSource & {
  /** null when provenance.reviewed_splits is absent or fails ledger validation. */
  readonly splitLedger: SplitLedger | null;
};

/** Legal words copied from the public source. Review labels are not part of this object. */
export type SplitAttachmentQualifications = {
  /** Verbatim words that limit the act, including a consequence word and a proviso when the source has them. */
  readonly act: string;
  /** Verbatim words that limit the subject, including the antecedent trigger or the joined criteria when the source requires them. */
  readonly subject: string;
  /** Verbatim span that keeps the act, the subject, and any source limiter together. */
  readonly text: string;
  /** The ruling's own pinned words, carried whole. */
  readonly rulingText: string;
};

/**
 * Ruling key to that ruling's own public words.
 * The expected hash of these words is held by the resolver, not stored on this object.
 */
export type SplitRulingSource = Readonly<Record<string, string>>;

/** Absent until an approved public ruling source is pinned. A hash supplied with the rulings is not this pin. */
export const HELD_RULING_SOURCE_SHA256: string | null = null;

/** Internal review records. These are not legal qualifications. */
export type SplitAttachmentReview = {
  readonly limbOrParagraph: string;
  readonly provisoOrChapeau: string;
  readonly scopeText: string;
  readonly verdictBasis: string;
  readonly rulingNotes: readonly string[];
  readonly unitNotes: readonly string[];
  readonly align: string;
};

export type SplitAttachmentEvidence = {
  readonly placementActId: string;
  readonly splitLocator: string;
  readonly unitBasis: string;
  readonly actSplitsSourceSha256: string;
  readonly supersedesFileSha256: string;
  readonly sectionContentSha256: string;
};

export type SplitAttachment = {
  readonly rulingKey: string;
  readonly unitKey: string;
  readonly pinKey: string;
  readonly actId: string;
  readonly pinMulti: boolean;
  readonly qualifications: SplitAttachmentQualifications;
  readonly review: SplitAttachmentReview;
  readonly evidence: SplitAttachmentEvidence;
};

export type SplitAttachmentReason =
  | "SPLIT_ATTACHED"
  | "SPLIT_SOURCE_ABSENT"
  | "SPLIT_LEDGER_ABSENT"
  | "SPLIT_LEDGER_INVALID"
  | "SPLIT_LABEL_UNPARSED"
  | "SPLIT_NOT_A_RULING"
  | "SPLIT_RULING_MISSING"
  | "SPLIT_EXCLUDED"
  | "SPLIT_NOT_PLACED"
  | "SPLIT_PINS"
  | "SPLIT_ACT_INVALID"
  | "SPLIT_PLACEMENT_MISMATCH"
  | "SPLIT_BASIS_CONFLICT"
  | "SPLIT_UNIT_UNRESOLVED"
  | "SPLIT_UNIT_UNREVIEWED"
  | "SPLIT_KEEP_MULTI"
  | "SPLIT_LOCATOR_ABSENT"
  | "SPLIT_PIN_ABSENT"
  | "SPLIT_EXEMPT"
  | "SPLIT_ACT_ABSENT"
  | "SPLIT_AMBIGUOUS"
  | "SPLIT_PIN_INCONSISTENT"
  | "SPLIT_QUALIFICATION_MISSING"
  | "SPLIT_RESOLVER_FAILED";

export type SplitAttachmentResolution = {
  readonly reason: SplitAttachmentReason;
  readonly attachment: SplitAttachment | null;
};

function isSha256Hex(value: unknown): value is string {
  return typeof value === "string" && SHA256_HEX.test(value);
}

function nonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function covers(locator: string, pin: string): boolean {
  return pin === locator || pin.startsWith(`${locator}(`);
}

function overlaps(left: string, right: string): boolean {
  return covers(left, right) || covers(right, left);
}

function anySelfOverlap(locators: readonly string[]): boolean {
  for (let index = 0; index < locators.length; index += 1) {
    for (let later = index + 1; later < locators.length; later += 1) {
      if (overlaps(locators[index] ?? "", locators[later] ?? "")) return true;
    }
  }
  return false;
}

function anyCrossOverlap(left: readonly string[], right: readonly string[]): boolean {
  for (const locator of left) {
    for (const other of right) {
      if (overlaps(locator, other)) return true;
    }
  }
  return false;
}

function qualificationState(record: Record<string, unknown>): "absent" | "complete" | "partial" {
  let present = 0;
  let complete = 0;
  for (const field of QUALIFICATION_FIELDS) {
    if (!Object.hasOwn(record, field) || record[field] === undefined) continue;
    present += 1;
    if (nonBlank(record[field])) complete += 1;
  }
  if (present === 0) return "absent";
  if (present === QUALIFICATION_FIELDS.length && complete === QUALIFICATION_FIELDS.length) return "complete";
  return "partial";
}

function countCompleteSplitActs(units: Record<string, unknown>): number | null {
  let count = 0;
  for (const key of Object.keys(units)) {
    const unit = asRecord(units[key]);
    if (unit === null || !Array.isArray(unit.acts)) continue;
    for (const entry of unit.acts) {
      const record = asRecord(entry);
      if (record === null) continue;
      const state = qualificationState(record);
      if (state === "partial") return null;
      if (state === "complete") count += 1;
    }
  }
  return count;
}

function readPlacements(value: unknown, rulings: Record<string, unknown>): Record<string, string> | null {
  const raw = asRecord(value);
  if (raw === null) return null;
  const placements: Record<string, string> = {};
  for (const key of Object.keys(raw)) {
    if (!RULING_KEY.test(key)) return null;
    const actId = cleanActId(raw[key]);
    if (actId === null || !Object.hasOwn(rulings, key)) return null;
    placements[key] = actId;
  }
  return placements;
}

function readCanonicalPins(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const pins: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string" || !CANONICAL_PIN.test(entry) || seen.has(entry)) return null;
    seen.add(entry);
    pins.push(entry);
  }
  return pins;
}

function readRulingKeys(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string" || !RULING_KEY.test(entry) || seen.has(entry)) return null;
    seen.add(entry);
    keys.push(entry);
  }
  return keys;
}

function readNonNegativeInteger(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

function freezeLedger(ledger: SplitLedger): SplitLedger {
  Object.freeze(ledger.placements);
  Object.freeze(ledger.splitLocators);
  Object.freeze(ledger.keepMultiLocators);
  Object.freeze(ledger.excludedRulings);
  return Object.freeze(ledger);
}

function readSplitLedger(parsed: unknown, source: ActIdSource): SplitLedger | null {
  const document = asRecord(parsed);
  if (document === null || !Object.hasOwn(document, "provenance")) return null;
  const provenance = asRecord(document.provenance);
  if (provenance === null || !Object.hasOwn(provenance, "reviewed_splits")) return null;
  const reviewed = asRecord(provenance.reviewed_splits);
  if (reviewed === null) return null;
  const placements = readPlacements(reviewed.ruling_placements, source.rulings);
  const splitLocators = readCanonicalPins(reviewed.split_sos);
  const keepMultiLocators = readCanonicalPins(reviewed.keep_multi_sos);
  const excludedRulings = readRulingKeys(reviewed.ruling_excluded_general_practice);
  if (placements === null || splitLocators === null || keepMultiLocators === null || excludedRulings === null) return null;
  if (anySelfOverlap(splitLocators) || anyCrossOverlap(splitLocators, keepMultiLocators)) return null;
  if (excludedRulings.some((key) => Object.hasOwn(placements, key))) return null;
  if (!isSha256Hex(reviewed.act_splits_source_sha256) || !isSha256Hex(reviewed.supersedes_file_sha256)) return null;
  const splitActCount = readNonNegativeInteger(reviewed.split_act_count);
  const actualCount = countCompleteSplitActs(source.units);
  if (splitActCount === null || actualCount === null || actualCount !== splitActCount) return null;
  return freezeLedger({
    placements,
    splitLocators,
    keepMultiLocators,
    excludedRulings,
    actSplitsSourceSha256: reviewed.act_splits_source_sha256,
    supersedesFileSha256: reviewed.supersedes_file_sha256,
    splitActCount,
  });
}

/**
 * JSON.parse keeps the last duplicate key. Any duplicate object key, at any depth,
 * makes the split ledger untrusted.
 */
function hasDuplicateObjectKey(text: string): boolean {
  let index = 0;
  let duplicate = false;
  const length = text.length;

  function skipWhitespace(): void {
    while (index < length) {
      const char = text[index];
      if (char !== " " && char !== "\n" && char !== "\r" && char !== "\t") return;
      index += 1;
    }
  }

  function parseString(): string | null {
    index += 1;
    let out = "";
    while (index < length) {
      const char = text[index];
      if (char === "\"") {
        index += 1;
        return out;
      }
      if (char === "\\") {
        index += 1;
        const escaped = text[index];
        index += 1;
        if (escaped === "\"" || escaped === "\\" || escaped === "/") out += escaped;
        else if (escaped === "b") out += "\b";
        else if (escaped === "f") out += "\f";
        else if (escaped === "n") out += "\n";
        else if (escaped === "r") out += "\r";
        else if (escaped === "t") out += "\t";
        else if (escaped === "u") {
          const hex = text.slice(index, index + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
          index += 4;
          out += String.fromCharCode(Number.parseInt(hex, 16));
        } else return null;
        continue;
      }
      if (char === undefined || char.charCodeAt(0) < 0x20) return null;
      out += char;
      index += 1;
    }
    return null;
  }

  function parseNumber(): boolean {
    const start = index;
    if (text[index] === "-") index += 1;
    if (text[index] === "0") index += 1;
    else if (text[index] !== undefined && text[index] >= "1" && text[index] <= "9") {
      while (index < length && text[index] >= "0" && text[index] <= "9") index += 1;
    } else return false;
    if (text[index] === ".") {
      index += 1;
      if (text[index] === undefined || text[index] < "0" || text[index] > "9") return false;
      while (index < length && text[index] >= "0" && text[index] <= "9") index += 1;
    }
    if (text[index] === "e" || text[index] === "E") {
      index += 1;
      if (text[index] === "+" || text[index] === "-") index += 1;
      if (text[index] === undefined || text[index] < "0" || text[index] > "9") return false;
      while (index < length && text[index] >= "0" && text[index] <= "9") index += 1;
    }
    return index > start;
  }

  function parseValue(): boolean {
    skipWhitespace();
    const char = text[index];
    if (char === "{") return parseObject();
    if (char === "[") return parseArray();
    if (char === "\"") return parseString() !== null;
    if (char === "t" && text.startsWith("true", index)) {
      index += 4;
      return true;
    }
    if (char === "f" && text.startsWith("false", index)) {
      index += 5;
      return true;
    }
    if (char === "n" && text.startsWith("null", index)) {
      index += 4;
      return true;
    }
    if (char === "-" || (char !== undefined && char >= "0" && char <= "9")) return parseNumber();
    return false;
  }

  function parseObject(): boolean {
    index += 1;
    skipWhitespace();
    const keys = new Set<string>();
    if (text[index] === "}") {
      index += 1;
      return true;
    }
    while (index < length) {
      skipWhitespace();
      if (text[index] !== "\"") return false;
      const key = parseString();
      if (key === null) return false;
      if (keys.has(key)) duplicate = true;
      keys.add(key);
      skipWhitespace();
      if (text[index] !== ":") return false;
      index += 1;
      if (!parseValue()) return false;
      skipWhitespace();
      if (text[index] === "}") {
        index += 1;
        return true;
      }
      if (text[index] !== ",") return false;
      index += 1;
    }
    return false;
  }

  function parseArray(): boolean {
    index += 1;
    skipWhitespace();
    if (text[index] === "]") {
      index += 1;
      return true;
    }
    while (index < length) {
      if (!parseValue()) return false;
      skipWhitespace();
      if (text[index] === "]") {
        index += 1;
        return true;
      }
      if (text[index] !== ",") return false;
      index += 1;
    }
    return false;
  }

  const parsed = parseValue();
  skipWhitespace();
  if (!parsed || index !== length) return true;
  return duplicate;
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isUsableLedger(value: unknown): value is SplitLedger {
  if (!isPlainObject(value)) return false;
  if (!isPlainObject(value.placements)) return false;
  if (!isStringArray(value.splitLocators) || !isStringArray(value.keepMultiLocators) || !isStringArray(value.excludedRulings)) return false;
  if (!isSha256Hex(value.actSplitsSourceSha256) || !isSha256Hex(value.supersedesFileSha256)) return false;
  return typeof value.splitActCount === "number" && Number.isInteger(value.splitActCount);
}

function unitKeyOfPin(pinKey: string): string | null {
  const match = CANONICAL_PIN.exec(pinKey);
  if (match === null) return null;
  return match[1] ?? null;
}

function actBelongsToUnit(actId: string, unitKey: string): boolean {
  const prefix = `act.${unitKey}`;
  if (!actId.startsWith(prefix)) return false;
  const next = actId.charAt(prefix.length);
  if (next !== "." && next !== "(") return false;
  return /\.a\d+$/.test(actId);
}

function splitRefusal(reason: SplitAttachmentReason): SplitAttachmentResolution {
  return Object.freeze({ reason, attachment: null });
}

function copyNonBlankNotes(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const notes: string[] = [];
  for (const entry of value) {
    if (!nonBlank(entry)) return null;
    notes.push(entry);
  }
  return notes;
}

/** A missing notes field matches null: the public source omits unit notes. */
function copyUnitNotes(unit: Record<string, unknown>): string[] | null {
  if (!Object.hasOwn(unit, "notes") || unit.notes === null || unit.notes === undefined) return [];
  return copyNonBlankNotes(unit.notes);
}

function isCompleteSplitAct(record: Record<string, unknown>): boolean {
  for (const field of QUALIFICATION_FIELDS) {
    if (!nonBlank(record[field])) return false;
  }
  return cleanActId(record.act_id) !== null && record.exemption === false;
}

/**
 * Verify an act-id source, then read provenance.reviewed_splits.
 * Integrity failures throw. A missing or invalid split ledger is stored as null.
 */
export function verifyAndParseSplitAttachmentSource(
  raw: Uint8Array,
  expectedSha256: string = PINNED_ACTID_SOURCE_SHA256,
): SplitAttachmentSource {
  const base = verifyAndParseActIdSource(raw, expectedSha256);
  let splitLedger: SplitLedger | null = null;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    if (!hasDuplicateObjectKey(text)) {
      const parsed: unknown = JSON.parse(text);
      splitLedger = readSplitLedger(parsed, base);
    }
  } catch {
    splitLedger = null;
  }
  return {
    format: base.format,
    source_sha256: base.source_sha256,
    units: base.units,
    rulings: base.rulings,
    splitLedger,
  };
}

/** Read a split-attachment source from disk. A missing, unreadable, or invalid file returns null. */
export function loadSplitAttachmentSource(
  filePath?: string,
  expectedSha256: string = PINNED_ACTID_SOURCE_SHA256,
): SplitAttachmentSource | null {
  try {
    const selected = filePath ?? defaultActIdSourcePath();
    if (selected === null) return null;
    return verifyAndParseSplitAttachmentSource(readFileSync(selected), expectedSha256);
  } catch {
    return null;
  }
}

const CONSEQUENCE_WORD = /\b(?:must|shall|may|will)\s+(?:then|accordingly|therefore)\b|(?:^|\s)(?:Then|Accordingly|Therefore)\b/;
const LIMITER_WORD = /\b(?:only|unless|except|whenever|relating to|provided that|subject to|if|when|where)\b/i;
const LETTER_ITEM = /\(([a-z])\)/g;
type Span = { start: number; end: number };

let packByHash: Map<string, string> | null = null;

function textSha256(value: string): string {
  return sha256Hex(new TextEncoder().encode(value));
}

function standingOrderSectionsPath(): string | null {
  const modulePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", STANDING_ORDER_SECTIONS_PATH);
  if (existsSync(modulePath)) return modulePath;
  const cwdPath = path.resolve(process.cwd(), STANDING_ORDER_SECTIONS_PATH);
  if (existsSync(cwdPath)) return cwdPath;
  return null;
}

function loadPackByHash(): Map<string, string> {
  const found = new Map<string, string>();
  const selected = standingOrderSectionsPath();
  if (selected === null) return found;
  try {
    const parsed: unknown = JSON.parse(readFileSync(selected, "utf8"));
    const document = asRecord(parsed);
    if (document === null || !Array.isArray(document.sections)) return found;
    for (const entry of document.sections) {
      const section = asRecord(entry);
      if (section === null || typeof section.content !== "string") continue;
      const hash = textSha256(section.content);
      if (!found.has(hash)) found.set(hash, section.content);
    }
  } catch {
    return found;
  }
  return found;
}

function packSection(hash: string): string | null {
  if (packByHash === null) packByHash = loadPackByHash();
  return packByHash.get(hash) ?? null;
}

/**
 * Public section text whose bytes match the unit pin.
 * An embedded section_content is used only when its hash matches that pin.
 * Otherwise the committed standing-order pack is used.
 */
function sectionContent(unit: Record<string, unknown>): string | null {
  const pinned = unit.section_content_sha256;
  if (!isSha256Hex(pinned)) return null;
  if (Object.hasOwn(unit, "section_content") && unit.section_content !== undefined && unit.section_content !== null) {
    if (typeof unit.section_content !== "string") return null;
    if (textSha256(unit.section_content) !== pinned) return null;
    return unit.section_content;
  }
  return packSection(pinned);
}

function rulingSourcePin(rulings: Readonly<Record<string, string>>): string | null {
  const body: Record<string, string> = {};
  const keys = Object.keys(rulings);
  if (keys.length === 0) return null;
  for (const key of keys) {
    if (!RULING_KEY.test(key)) return null;
    const text = rulings[key];
    if (typeof text !== "string" || text.length === 0) return null;
    body[key] = text;
  }
  return textSha256(canonicalJson(body));
}

const REVIEW_LABEL = /\b(?:UNIT_[A-Z0-9_]+|SAME_PAGE_[A-Z0-9_]+|RANGE_REFERENCE|SPLIT BY)\b|\bkept whole\b|\bchapeau:/i;

const SPELLED_STANDING_ORDER = new RegExp(`^Standing Order (\\d+[A-Za-z]*)(${PIN_TAIL})$`);

/** A bracket is operative when it cites a Standing Order, abbreviated or spelled out. */
function isBracketedStandingOrder(bracket: string): boolean {
  const parsed = parseLabel(bracket);
  if (parsed !== null && parsed.kind === "pin" && parsed.unit.startsWith("so-")) return true;
  if (!bracket.startsWith("[") || !bracket.endsWith("]")) return false;
  const body = bracket.slice(1, -1);
  if (body.length === 0 || body !== body.trim() || body.includes("[") || body.includes("]")) return false;
  return SPELLED_STANDING_ORDER.test(body);
}

function bracketsAreStandingOrderReferences(text: string): boolean {
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf("[", index);
    const close = text.indexOf("]", index);
    if (open === -1 && close === -1) return true;
    if (open === -1 || close === -1 || close < open) return false;
    if (!isBracketedStandingOrder(text.slice(open, close + 1))) return false;
    index = close + 1;
  }
  return true;
}

function inTestRunner(): boolean {
  const context = process.env.NODE_TEST_CONTEXT;
  return typeof context === "string" && context.startsWith("child");
}

/**
 * Carry the ruling's own words only when they match the held pin and are copied whole.
 * A bracketed Standing Order reference in those words is kept. A review-note bracket or other review label is refused.
 * `heldPin` is the resolver constant, or the synthetic pin supplied by the test runner. A hash on `rulings` is ignored.
 */
function acceptedRulingText(
  ruling: Record<string, unknown>,
  rulingKey: string,
  rulings: SplitRulingSource | null | undefined,
  heldPin: string | null | undefined,
): string | null {
  const expected = heldPin === undefined ? HELD_RULING_SOURCE_SHA256 : heldPin;
  if (!isSha256Hex(expected)) return null;
  if (rulings === null || rulings === undefined || !isPlainObject(rulings)) return null;
  const pin = rulingSourcePin(rulings);
  if (pin === null || pin !== expected) return null;
  const own = rulings[rulingKey];
  if (typeof own !== "string" || own.length === 0) return null;
  if (ruling.public_text !== own) return null;
  if (!bracketsAreStandingOrderReferences(own) || REVIEW_LABEL.test(own)) return null;
  return own;
}

function trimSpan(source: string, span: Span): Span {
  let start = span.start;
  let end = span.end;
  while (start < end && /\s/.test(source[start] ?? "")) start += 1;
  while (end > start && /\s/.test(source[end - 1] ?? "")) end -= 1;
  return { start, end };
}

function cut(source: string, span: Span): string {
  const trimmed = trimSpan(source, span);
  return source.slice(trimmed.start, trimmed.end);
}

function sentenceBounds(source: string): Span[] {
  const spans: Span[] = [];
  let start = 0;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const boundary = char === "." || char === "!" || char === "?";
    if (!boundary) continue;
    if (index + 1 !== source.length && !/\s/.test(source[index + 1] ?? "")) continue;
    if (source.slice(start, index + 1).trim().length > 0) spans.push({ start, end: index + 1 });
    let next = index + 1;
    while (next < source.length && /\s/.test(source[next] ?? "")) next += 1;
    start = next;
    index = next - 1;
  }
  if (start < source.length && source.slice(start).trim().length > 0) spans.push({ start, end: source.length });
  return spans;
}

function findVerbatim(source: string, needle: string): Span | null {
  const wanted = needle.replace(/\s+/g, " ").trim();
  if (wanted.length === 0) return null;
  let norm = "";
  const map: number[] = [];
  let pending = -1;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? "";
    if (/\s/.test(char)) {
      if (norm.length > 0 && pending < 0) pending = index;
      continue;
    }
    if (pending >= 0) {
      norm += " ";
      map.push(pending);
      pending = -1;
    }
    norm += char;
    map.push(index);
  }
  const at = norm.indexOf(wanted);
  if (at < 0) return null;
  const start = map[at];
  const last = map[at + wanted.length - 1];
  if (start === undefined || last === undefined) return null;
  return { start, end: last + 1 };
}

function findScopeSpan(source: string, scope: string): Span | null {
  const cleaned = scope.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
  const words = cleaned.split(" ").filter((word) => word.length > 0);
  if (words.length === 0) return null;
  const minimum = Math.min(3, words.length);
  for (let drop = 0; drop <= words.length - minimum; drop += 1) {
    const span = findVerbatim(source, words.slice(drop).join(" "));
    if (span) return span;
  }
  return null;
}

function joinerBefore(source: string, index: number): "and" | "or" | null {
  const match = /\b(and|or)\b\s*$/.exec(source.slice(0, index));
  if (match === null) return null;
  if (match[1] === "and" || match[1] === "or") return match[1];
  return null;
}

function letterItems(source: string): Array<{ mark: string; index: number }> {
  const items: Array<{ mark: string; index: number }> = [];
  LETTER_ITEM.lastIndex = 0;
  let match = LETTER_ITEM.exec(source);
  while (match) {
    const index = match.index;
    if (index === 0 || /\s/.test(source[index - 1] ?? "")) items.push({ mark: match[0], index });
    match = LETTER_ITEM.exec(source);
  }
  return items;
}

function provisionStart(source: string, firstItemIndex: number): number {
  const before = source.slice(0, firstItemIndex);
  const marker = /\((\d+[A-Za-z]*)\)/g;
  let start = 0;
  let match = marker.exec(before);
  while (match) {
    if (match.index === 0 || /\s/.test(source[match.index - 1] ?? "")) start = match.index;
    match = marker.exec(before);
  }
  return start;
}

function provisionEnd(source: string, lastItemIndex: number): number {
  const after = source.slice(lastItemIndex);
  const next = /\n\s*\(\d+[A-Za-z]*\)/.exec(after);
  if (next === null || next.index === undefined || next.index === 0) return source.length;
  return lastItemIndex + next.index;
}

type ListCarry = { kind: "and" | "or"; provision: Span; item: Span };

function listCarry(source: string, marker: string): ListCarry | null {
  const items = letterItems(source);
  const placed = items.find((item) => item.mark === marker);
  if (placed === undefined) return null;
  const run: Array<{ mark: string; index: number }> = [placed];
  const placedAt = items.indexOf(placed);
  const joiners: Array<"and" | "or"> = [];
  for (let index = placedAt - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item === undefined) break;
    const joiner = joinerBefore(source, items[index + 1]?.index ?? placed.index);
    if (joiner === null) break;
    run.unshift(item);
    joiners.unshift(joiner);
  }
  for (let index = placedAt + 1; index < items.length; index += 1) {
    const item = items[index];
    if (item === undefined) break;
    const joiner = joinerBefore(source, item.index);
    if (joiner === null) break;
    run.push(item);
    joiners.push(joiner);
  }
  if (run.length < 2 || joiners.length === 0) return null;
  if (joiners.some((joiner) => joiner !== joiners[0])) return null;
  const kind = joiners[0];
  if (kind !== "and" && kind !== "or") return null;
  const first = run[0];
  const last = run[run.length - 1];
  if (first === undefined || last === undefined) return null;
  const next = items[items.indexOf(last) + 1];
  const itemEnd = next === undefined ? provisionEnd(source, last.index) : next.index;
  return {
    kind,
    provision: { start: provisionStart(source, first.index), end: provisionEnd(source, last.index) },
    item: { start: placed.index, end: itemEnd },
  };
}

function splitAtLimiter(text: string): { act: string; subject: string } | null {
  const match = LIMITER_WORD.exec(text);
  if (match === null || match.index === undefined) return null;
  if (match.index === 0) {
    const fronted = /^(whenever|if|when|where|only)\b[^,]*,\s+/i.exec(text);
    if (fronted === null) return null;
    const subject = text.slice(0, fronted[0].length).trim();
    const act = text.slice(fronted[0].length).trim();
    if (act.length === 0 || subject.length === 0) return null;
    return { act, subject };
  }
  const act = text.slice(0, match.index).trim();
  const subject = text.slice(match.index).trim();
  if (act.length === 0 || subject.length === 0) return null;
  return { act, subject };
}

function withRulingText(qualifications: Omit<SplitAttachmentQualifications, "rulingText">): Omit<SplitAttachmentQualifications, "rulingText"> | null {
  if (/\bonly\b/.test(qualifications.text) && !/\bonly\b/.test(qualifications.act) && !/\bonly\b/.test(qualifications.subject)) {
    return null;
  }
  if (!qualifications.text.includes(qualifications.act) || !qualifications.text.includes(qualifications.subject)) return null;
  return qualifications;
}

function carryConsequence(source: string, limb: Span): Omit<SplitAttachmentQualifications, "rulingText"> | null {
  const sentences = sentenceBounds(source);
  const duty = sentences.find((span) => span.end > limb.start && span.start < limb.end && CONSEQUENCE_WORD.test(cut(source, span)));
  if (duty === undefined) return null;
  const previous = [...sentences].reverse().find((span) => span.end <= duty.start);
  if (previous === undefined) return null;
  const act = cut(source, duty);
  const subject = cut(source, previous);
  const text = cut(source, { start: previous.start, end: duty.end });
  if (!CONSEQUENCE_WORD.test(act) || !text.includes(subject) || !text.includes(act)) return null;
  return withRulingText({ act, subject, text });
}

function carryList(source: string, list: ListCarry): Omit<SplitAttachmentQualifications, "rulingText"> | null {
  const text = cut(source, list.provision);
  const item = cut(source, list.item);
  if (list.kind === "and") {
    const split = splitAtLimiter(text);
    if (split === null) return null;
    if (!/\band\b/.test(split.subject) && !/\band\b/.test(split.act)) return null;
    if (!split.subject.includes(item.trim()) && !split.act.includes(item.trim()) && !text.includes(item.trim())) return null;
    return withRulingText({ act: split.act, subject: split.subject, text });
  }
  const chapeau = cut(source, { start: list.provision.start, end: list.item.start });
  const limiter = LIMITER_WORD.exec(chapeau);
  const act = limiter === null || limiter.index === undefined ? chapeau.trim() : chapeau.slice(0, limiter.index + limiter[0].length).trim();
  const subject = item.trim();
  if (act.length === 0 || subject.length === 0) return null;
  if (!text.includes(act) || !text.includes(subject)) return null;
  return withRulingText({ act, subject, text });
}

function carryLimb(source: string, limb: Span): Omit<SplitAttachmentQualifications, "rulingText"> | null {
  const before = source.slice(0, limb.start);
  const joiner = /\b(and|or)\b\s*$/.exec(before);
  const start = joiner === null || joiner.index === undefined ? limb.start : joiner.index;
  const text = cut(source, { start, end: limb.end });
  const split = splitAtLimiter(text);
  if (split === null) return null;
  if (joiner !== null && joiner[1] === "and" && !/\band\b/.test(text)) return null;
  return withRulingText({ act: split.act, subject: split.subject, text });
}

function markerOf(label: string): string | null {
  const match = /^\(([a-z])\)$/.exec(label.trim());
  if (match === null) return null;
  return match[0];
}

/**
 * Copy the placed limb's limiting words from the public section.
 * A following-consequence duty keeps the previous sentence.
 * A limb joined to its siblings by "and" keeps that conjunctive marker.
 * Returns null when those words cannot be copied verbatim.
 */
function carryQualifications(source: string, limbLabel: string, scopeText: string): Omit<SplitAttachmentQualifications, "rulingText"> | null {
  const marker = markerOf(limbLabel);
  if (marker !== null) {
    const list = listCarry(source, marker);
    if (list !== null) {
      const carried = carryList(source, list);
      if (carried !== null) return carried;
    }
  }
  const limb = findScopeSpan(source, scopeText);
  if (limb === null) return null;
  if (CONSEQUENCE_WORD.test(cut(source, limb))) return carryConsequence(source, limb);
  return carryLimb(source, limb);
}

function resolveSplitAttachmentInner(
  source: SplitAttachmentSource | ActIdSource | null,
  label: string,
  rulings: SplitRulingSource | null | undefined,
  heldRulingSourceSha256: string | null | undefined,
): SplitAttachmentResolution {
  if (source === null) return splitRefusal("SPLIT_SOURCE_ABSENT");
  if (!Object.hasOwn(source, "splitLedger")) return splitRefusal("SPLIT_LEDGER_ABSENT");
  const ledger = (source as SplitAttachmentSource).splitLedger;
  if (!isUsableLedger(ledger)) return splitRefusal("SPLIT_LEDGER_INVALID");
  if (typeof label !== "string") return splitRefusal("SPLIT_LABEL_UNPARSED");
  const parsed = parseLabel(label);
  if (parsed === null) return splitRefusal("SPLIT_LABEL_UNPARSED");
  if (parsed.kind !== "ruling") return splitRefusal("SPLIT_NOT_A_RULING");
  const rulingKey = parsed.key;
  if (!isPlainObject(source.rulings) || !Object.hasOwn(source.rulings, rulingKey)) return splitRefusal("SPLIT_RULING_MISSING");
  const ruling = asRecord(source.rulings[rulingKey]);
  if (ruling === null) return splitRefusal("SPLIT_RULING_MISSING");
  if (ledger.excludedRulings.includes(rulingKey)) return splitRefusal("SPLIT_EXCLUDED");
  if (!Object.hasOwn(ledger.placements, rulingKey)) return splitRefusal("SPLIT_NOT_PLACED");
  const named = ruling.named_pins;
  if (!Array.isArray(named) || named.length !== 1 || typeof named[0] !== "string") return splitRefusal("SPLIT_PINS");
  const pinKey = named[0];
  const unitKey = unitKeyOfPin(pinKey);
  if (unitKey === null) return splitRefusal("SPLIT_PINS");
  const actId = cleanActId(ruling.act_id);
  if (actId === null) return splitRefusal("SPLIT_ACT_INVALID");
  const placementActId = ledger.placements[rulingKey];
  if (placementActId !== actId) return splitRefusal("SPLIT_PLACEMENT_MISMATCH");
  if (Object.hasOwn(ruling, "basis") && ruling.basis !== "REVIEWED_SPLIT_ATTACHMENT") return splitRefusal("SPLIT_BASIS_CONFLICT");
  if (Object.hasOwn(ruling, "review_record_sha256") && !isSha256Hex(ruling.review_record_sha256)) {
    return splitRefusal("SPLIT_BASIS_CONFLICT");
  }
  if (!isPlainObject(source.units) || !Object.hasOwn(source.units, unitKey)) return splitRefusal("SPLIT_UNIT_UNRESOLVED");
  const unit = asRecord(source.units[unitKey]);
  if (unit === null || unit.found !== true) return splitRefusal("SPLIT_UNIT_UNRESOLVED");
  if (Object.hasOwn(unit, "revoked") && unit.revoked !== null && unit.revoked !== false) return splitRefusal("SPLIT_UNIT_UNRESOLVED");
  const sectionContentSha256 = unit.section_content_sha256;
  if (!isSha256Hex(sectionContentSha256)) return splitRefusal("SPLIT_UNIT_UNRESOLVED");
  const unitBasis = unit.unit_basis;
  if (unit.split !== "RULE_V1" || typeof unitBasis !== "string") return splitRefusal("SPLIT_UNIT_UNREVIEWED");
  if (unitBasis !== "UNIT_ONLY_ACT_MULTI" && unitBasis !== "UNIT_LABEL_MULTI_ACT") return splitRefusal("SPLIT_UNIT_UNREVIEWED");
  if (ledger.keepMultiLocators.some((locator) => overlaps(locator, pinKey))) return splitRefusal("SPLIT_KEEP_MULTI");
  const covering = ledger.splitLocators.filter((locator) => covers(locator, pinKey));
  if (covering.length === 0) return splitRefusal("SPLIT_LOCATOR_ABSENT");
  if (covering.length !== 1) return splitRefusal("SPLIT_AMBIGUOUS");
  const splitLocator = covering[0];
  if (splitLocator === undefined) return splitRefusal("SPLIT_AMBIGUOUS");
  const pins = asRecord(unit.pins);
  if (pins === null || !Object.hasOwn(pins, pinKey)) return splitRefusal("SPLIT_PIN_ABSENT");
  const pin = asRecord(pins[pinKey]);
  if (pin === null) return splitRefusal("SPLIT_PIN_ABSENT");
  if (pin.exemption === true) return splitRefusal("SPLIT_EXEMPT");
  if (pin.exemption !== false) return splitRefusal("SPLIT_PIN_INCONSISTENT");
  if (typeof pin.multi !== "boolean") return splitRefusal("SPLIT_PIN_INCONSISTENT");
  if (!Array.isArray(unit.acts)) return splitRefusal("SPLIT_ACT_ABSENT");
  const acts: Record<string, unknown>[] = [];
  for (const entry of unit.acts) {
    const record = asRecord(entry);
    if (record === null) return splitRefusal("SPLIT_ACT_ABSENT");
    acts.push(record);
  }
  const matched = acts.filter((record) => record.act_id === actId);
  if (matched.length === 0) return splitRefusal("SPLIT_ACT_ABSENT");
  if (matched.length !== 1) return splitRefusal("SPLIT_AMBIGUOUS");
  const chosen = matched[0];
  if (chosen === undefined) return splitRefusal("SPLIT_ACT_ABSENT");
  if (chosen.pin !== pinKey) return splitRefusal("SPLIT_ACT_ABSENT");
  if (chosen.exemption === true) return splitRefusal("SPLIT_EXEMPT");
  if (chosen.exemption !== false) return splitRefusal("SPLIT_PIN_INCONSISTENT");
  if (typeof chosen.multi !== "boolean" || chosen.multi !== pin.multi) return splitRefusal("SPLIT_PIN_INCONSISTENT");
  if (!actBelongsToUnit(actId, unitKey)) return splitRefusal("SPLIT_ACT_INVALID");
  const onPin = acts.filter((record) => record.pin === pinKey);
  if (pin.multi === false) {
    if (!Array.isArray(pin.acts) || pin.acts.length !== 1 || pin.acts[0] !== actId || onPin.length !== 1) {
      return splitRefusal("SPLIT_PIN_INCONSISTENT");
    }
  } else if (pin.acts !== null || onPin.length < 2 || onPin.some((record) => !isCompleteSplitAct(record))) {
    return splitRefusal("SPLIT_PIN_INCONSISTENT");
  }
  if (acts.some((record) => record !== chosen && record.pin === pinKey && record.limb_or_paragraph === chosen.limb_or_paragraph)) {
    return splitRefusal("SPLIT_AMBIGUOUS");
  }
  const limbOrParagraph = chosen.limb_or_paragraph;
  const provisoOrChapeau = chosen.proviso_or_chapeau;
  const scopeText = chosen.scope_text;
  const verdictBasis = chosen.verdict_basis;
  const align = ruling.align;
  if (!nonBlank(limbOrParagraph) || !nonBlank(provisoOrChapeau) || !nonBlank(scopeText) || !nonBlank(verdictBasis) || !nonBlank(align)) {
    return splitRefusal("SPLIT_QUALIFICATION_MISSING");
  }
  const rulingNotes = copyNonBlankNotes(ruling.notes);
  const unitNotes = copyUnitNotes(unit);
  if (rulingNotes === null || unitNotes === null) return splitRefusal("SPLIT_QUALIFICATION_MISSING");
  const section = sectionContent(unit);
  if (section === null) return splitRefusal("SPLIT_QUALIFICATION_MISSING");
  const carried = carryQualifications(section, limbOrParagraph, scopeText);
  const rulingText = acceptedRulingText(ruling, rulingKey, rulings, heldRulingSourceSha256);
  if (carried === null || rulingText === null) return splitRefusal("SPLIT_QUALIFICATION_MISSING");
  if (carried.act.trim().length === 0 || carried.subject.trim().length === 0 || carried.text.trim().length === 0) {
    return splitRefusal("SPLIT_QUALIFICATION_MISSING");
  }
  if (carried.act === actId || carried.subject === actId || carried.text === actId || rulingText === actId) {
    return splitRefusal("SPLIT_QUALIFICATION_MISSING");
  }
  const qualifications: SplitAttachmentQualifications = Object.freeze({
    act: carried.act,
    subject: carried.subject,
    text: carried.text,
    rulingText,
  });
  const attachment: SplitAttachment = Object.freeze({
    rulingKey,
    unitKey,
    pinKey,
    actId,
    pinMulti: pin.multi,
    qualifications,
    review: Object.freeze({
      limbOrParagraph,
      provisoOrChapeau,
      scopeText,
      verdictBasis,
      rulingNotes: Object.freeze(rulingNotes),
      unitNotes: Object.freeze(unitNotes),
      align,
    }),
    evidence: Object.freeze({
      placementActId,
      splitLocator,
      unitBasis,
      actSplitsSourceSha256: ledger.actSplitsSourceSha256,
      supersedesFileSha256: ledger.supersedesFileSha256,
      sectionContentSha256,
    }),
  });
  return Object.freeze({ reason: "SPLIT_ATTACHED", attachment });
}

/**
 * Attach a ruling label using the public split ledger, or refuse.
 * An incomplete attachment returns no act id and does not use the ordinary resolver.
 * The held ruling-source pin is `HELD_RULING_SOURCE_SHA256`. A caller cannot replace it.
 */
export function resolveSplitAttachment(
  source: SplitAttachmentSource | ActIdSource | null,
  label: string,
  rulings?: SplitRulingSource | null,
): SplitAttachmentResolution {
  try {
    return resolveSplitAttachmentInner(source, label, rulings, HELD_RULING_SOURCE_SHA256);
  } catch {
    return splitRefusal("SPLIT_RESOLVER_FAILED");
  }
}

/**
 * Same attachment check with a synthetic held pin. Available only while the Node test runner is executing this process.
 */
export function resolveSplitAttachmentForTest(
  source: SplitAttachmentSource | ActIdSource | null,
  label: string,
  rulings: SplitRulingSource | null | undefined,
  heldPin: string,
): SplitAttachmentResolution {
  if (!inTestRunner()) throw new Error("The held ruling-source pin cannot be replaced");
  try {
    return resolveSplitAttachmentInner(source, label, rulings, heldPin);
  } catch {
    return splitRefusal("SPLIT_RESOLVER_FAILED");
  }
}

/** Compare two ruling labels by split-attachment act id. A refusal on either side is code-unknown. */
export function compareSplitAttachments(
  source: SplitAttachmentSource | ActIdSource | null,
  labelA: string,
  labelB: string,
  rulings?: SplitRulingSource | null,
): ActComparison {
  const left = resolveSplitAttachment(source, labelA, rulings);
  const right = resolveSplitAttachment(source, labelB, rulings);
  if (left.reason !== "SPLIT_ATTACHED" || right.reason !== "SPLIT_ATTACHED") return "code-unknown";
  const leftAct = left.attachment?.actId ?? null;
  const rightAct = right.attachment?.actId ?? null;
  if (leftAct === null || rightAct === null) return "code-unknown";
  if (leftAct === rightAct) return "same";
  return "different";
}

/** Same comparison with a synthetic held pin. Available only while the Node test runner is executing this process. */
export function compareSplitAttachmentsForTest(
  source: SplitAttachmentSource | ActIdSource | null,
  labelA: string,
  labelB: string,
  rulings: SplitRulingSource | null | undefined,
  heldPin: string,
): ActComparison {
  if (!inTestRunner()) throw new Error("The held ruling-source pin cannot be replaced");
  const left = resolveSplitAttachmentForTest(source, labelA, rulings, heldPin);
  const right = resolveSplitAttachmentForTest(source, labelB, rulings, heldPin);
  if (left.reason !== "SPLIT_ATTACHED" || right.reason !== "SPLIT_ATTACHED") return "code-unknown";
  const leftAct = left.attachment?.actId ?? null;
  const rightAct = right.attachment?.actId ?? null;
  if (leftAct === null || rightAct === null) return "code-unknown";
  if (leftAct === rightAct) return "same";
  return "different";
}
