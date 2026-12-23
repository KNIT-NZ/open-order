import { emissionLabel } from "@/lib/citations/emission-label";
import { isRevokedCitation } from "@/lib/citations/grammar";

/** Parents whose children are not minted. Hosts stay at the paragraph key. */
const AMBIGUOUS_PARENTS = ["so-3(1)", "appendix-b-cl-2(1)", "appendix-f-cl-2"] as const;

const KEY_CHARS = /^[a-z0-9()~-]+$/;
const PIN = /^\(([1-9]\d*[a-z]{0,2}|[a-z]{1,2})\)$/;
const SO_HEAD = /^so-([1-9]\d*)([a-z]{0,2})$/;
const SR_HEAD = /^sr-([1-9]\d*)-([1-9]\d*)$/;
const SR_PART_HEAD = /^sr-([1-9]\d*)-([1-9]\d*)-([1-9]\d*)$/;
const APP_NOTE = /^appendix-a-note$/;
const APP_TABLE = /^appendix-a-table-([1-9]\d*)-row-([1-9]\d*)$/;
const APP_EPART = /^appendix-e-part-([1-9]\d*)-row-([1-9]\d*)$/;
const APP_CL = /^appendix-([a-f])-cl-([1-9]\d*)([a-z]{0,2})$/;

export type KeySlice = "lead" | "close" | "title";
export type KeyKind = "so" | "sr" | "sr_part" | "appendix_fixed" | "appendix_clause";

export type ParsedKey = {
  raw: string;
  unit: string;
  stripped: string;
  slice: KeySlice | null;
  kind: KeyKind;
  pins: string;
  cpk: string;
  number: string;
  suffix: string;
  rulingMajor: string;
  rulingMinor: string;
  part: string;
};

export type KeyParse = { ok: true; key: ParsedKey } | { ok: false };

export type ScopeMode = "subtree" | "node";

export type RefRelation =
  | "self"
  | "ancestor"
  | "descendant"
  | "sibling"
  | "in_unit"
  | "slice_of"
  | "cross_unit"
  | "sr_to_so_as_cited"
  | "revoked_see";

export type KeyOptions = {
  confirmedParts?: readonly string[];
  /** Extra revoked keys for a synthetic test. Production calls leave this empty. */
  revokedKeys?: readonly string[];
};

function splitPins(base: string): { head: string; pins: string } | null {
  const at = base.indexOf("(");
  if (at < 0) return { head: base, pins: "" };
  const head = base.slice(0, at);
  const rest = base.slice(at);
  let index = 0;
  while (index < rest.length) {
    if (rest[index] !== "(") return null;
    const close = rest.indexOf(")", index);
    if (close < 0) return null;
    const group = rest.slice(index, close + 1);
    if (!PIN.test(group)) return null;
    index = close + 1;
  }
  return { head, pins: rest };
}

function emptyParts(): Pick<ParsedKey, "number" | "suffix" | "rulingMajor" | "rulingMinor" | "part"> {
  return { number: "", suffix: "", rulingMajor: "", rulingMinor: "", part: "" };
}

/**
 * Parse one condition-data key. Comparison elsewhere is exact string equality.
 * An uppercase letter is unparsed: this function does not lowercase it.
 * Ruling-part keys are accepted only when listed in confirmedParts. The default list is empty.
 */
export function parseKey(raw: string, options: KeyOptions = {}): KeyParse {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 200 || !KEY_CHARS.test(raw)) return { ok: false };
  const tilde = raw.indexOf("~");
  if (tilde !== raw.lastIndexOf("~")) return { ok: false };
  let slice: KeySlice | null = null;
  let base = raw;
  if (tilde >= 0) {
    const name = raw.slice(tilde + 1);
    if (name !== "lead" && name !== "close" && name !== "title") return { ok: false };
    slice = name;
    base = raw.slice(0, tilde);
    if (base.length === 0) return { ok: false };
  }
  const pins = splitPins(base);
  if (!pins) return { ok: false };
  if (pins.head.includes("~") || pins.head.includes("(") || pins.head.includes(")")) return { ok: false };
  const confirmed = options.confirmedParts ?? [];
  const parts = emptyParts();
  let kind: KeyKind;
  let cpk: string;
  let unit: string;

  if (SO_HEAD.test(pins.head)) {
    const match = SO_HEAD.exec(pins.head);
    if (!match) return { ok: false };
    kind = "so";
    unit = pins.head;
    parts.number = match[1];
    parts.suffix = match[2];
    cpk = `SO ${match[1]}${match[2].toUpperCase()}${pins.pins}`;
  } else if (SR_PART_HEAD.test(pins.head)) {
    if (pins.pins !== "") return { ok: false };
    const match = SR_PART_HEAD.exec(pins.head);
    if (!match) return { ok: false };
    if (!confirmed.includes(pins.head)) return { ok: false };
    kind = "sr_part";
    unit = `sr-${match[1]}-${match[2]}`;
    parts.rulingMajor = match[1];
    parts.rulingMinor = match[2];
    parts.part = match[3];
    cpk = `R ${match[1]}/${match[2]}`;
  } else if (SR_HEAD.test(pins.head)) {
    if (pins.pins !== "") return { ok: false };
    const match = SR_HEAD.exec(pins.head);
    if (!match) return { ok: false };
    kind = "sr";
    unit = pins.head;
    parts.rulingMajor = match[1];
    parts.rulingMinor = match[2];
    cpk = `R ${match[1]}/${match[2]}`;
  } else if (APP_NOTE.test(pins.head) || APP_TABLE.test(pins.head) || APP_EPART.test(pins.head)) {
    if (pins.pins !== "" || slice !== null) return { ok: false };
    kind = "appendix_fixed";
    unit = pins.head;
    const table = APP_TABLE.exec(pins.head);
    const epart = APP_EPART.exec(pins.head);
    if (pins.head === "appendix-a-note") cpk = "APP A note";
    else if (table) cpk = `APP A table ${table[1]} row ${table[2]}`;
    else if (epart) cpk = `APP E part ${epart[1]} row ${epart[2]}`;
    else return { ok: false };
  } else if (APP_CL.test(pins.head)) {
    const match = APP_CL.exec(pins.head);
    if (!match) return { ok: false };
    kind = "appendix_clause";
    unit = pins.head;
    parts.number = match[2];
    parts.suffix = match[3];
    cpk = `APP ${match[1].toUpperCase()} cl ${match[2]}${match[3]}${pins.pins}`;
  } else {
    return { ok: false };
  }

  if (slice === "title") {
    const unitShaped = pins.pins === "" && (kind === "so" || kind === "sr" || kind === "appendix_clause");
    if (!unitShaped) return { ok: false };
  }
  if (kind === "sr_part" && slice === "title") return { ok: false };

  return {
    ok: true,
    key: {
      raw,
      unit,
      stripped: base,
      slice,
      kind,
      pins: pins.pins,
      cpk,
      ...parts,
    },
  };
}

export function stripSlice(key: string): string {
  const at = key.indexOf("~");
  return at < 0 ? key : key.slice(0, at);
}

export function unitOf(key: string, options: KeyOptions = {}): string | null {
  const parsed = parseKey(key, options);
  return parsed.ok ? parsed.key.unit : null;
}

/** True when descendant is strictly under ancestor after slices are stripped. */
export function isDescendant(ancestor: string, descendant: string, options: KeyOptions = {}): boolean {
  const a = parseKey(stripSlice(ancestor), options);
  const d = parseKey(stripSlice(descendant), options);
  if (!a.ok || !d.ok || a.key.unit !== d.key.unit) return false;
  return d.key.stripped.startsWith(`${a.key.stripped}(`);
}

/**
 * Node scope matches the unstripped key only.
 * Subtree scope matches the stripped key, its descendants, and its own slices.
 * A child does not cover a parent's slices. Scope does not leave the unit.
 */
export function covers(scopeKey: string, scopeMode: ScopeMode, targetKey: string, options: KeyOptions = {}): boolean {
  const scope = parseKey(scopeKey, options);
  const target = parseKey(targetKey, options);
  if (!scope.ok || !target.ok || scope.key.unit !== target.key.unit) return false;
  if (scopeMode === "node") return scopeKey === targetKey;
  if (scope.key.stripped === target.key.stripped) return true;
  return isDescendant(scope.key.stripped, target.key.stripped, options);
}

export function structuralParent(key: string, options: KeyOptions = {}): string | null {
  const parsed = parseKey(key, options);
  if (!parsed.ok) return null;
  if (parsed.key.slice) return parsed.key.stripped;
  if (parsed.key.pins) {
    const groups = parsed.key.pins.match(/\([^)]*\)/g) ?? [];
    if (groups.length <= 1) return parsed.key.unit;
    return parsed.key.unit + groups.slice(0, -1).join("");
  }
  if (parsed.key.kind === "sr_part") return `sr-${parsed.key.rulingMajor}-${parsed.key.rulingMinor}`;
  return null;
}

export function keyIsRevoked(key: string, options: KeyOptions = {}): boolean {
  const stripped = stripSlice(key);
  if ((options.revokedKeys ?? []).includes(stripped) || (options.revokedKeys ?? []).includes(key)) return true;
  const parsed = parseKey(stripped, options);
  if (!parsed.ok) return false;
  return isRevokedCitation(parsed.key.cpk);
}

/** A key under a revoked key, other than that revoked key itself. */
export function sitsBelowRevoked(key: string, options: KeyOptions = {}): boolean {
  const parent = structuralParent(stripSlice(key), options);
  if (parent === null) return false;
  return keyIsRevoked(parent, options);
}

/** Children and slices under SO 3(1), APP B cl 2(1) and APP F cl 2 are not minted. */
export function mintedUnderAmbiguous(key: string, options: KeyOptions = {}): boolean {
  const parsed = parseKey(key, options);
  if (!parsed.ok) return false;
  for (const parent of AMBIGUOUS_PARENTS) {
    if (parsed.key.stripped.startsWith(`${parent}(`)) return true;
    if (parsed.key.stripped === parent && key !== parent) return true;
  }
  return false;
}

export function keyRejected(key: string, options: KeyOptions = {}): boolean {
  const parsed = parseKey(key, options);
  if (!parsed.ok) return true;
  if (key.includes("~def")) return true;
  if (sitsBelowRevoked(key, options)) return true;
  if (mintedUnderAmbiguous(key, options)) return true;
  if (parsed.key.slice === "title" && parsed.key.pins !== "") return true;
  return false;
}

/**
 * Structural relation of target as seen from host.
 * revoked_see is not structural; callers accept it only on a revoked note.
 */
export function relationOf(host: string, target: string, options: KeyOptions = {}): RefRelation | null {
  const left = parseKey(host, options);
  const right = parseKey(target, options);
  if (!left.ok || !right.ok) return null;
  if (left.key.unit !== right.key.unit) {
    if ((left.key.kind === "sr" || left.key.kind === "sr_part") && right.key.kind === "so") return "sr_to_so_as_cited";
    return "cross_unit";
  }
  if (host === target) return "self";
  if (left.key.stripped === right.key.stripped) return "slice_of";
  if (isDescendant(right.key.stripped, left.key.stripped, options)) return "ancestor";
  if (isDescendant(left.key.stripped, right.key.stripped, options)) return "descendant";
  const leftParent = structuralParent(left.key.stripped, options);
  const rightParent = structuralParent(right.key.stripped, options);
  if (leftParent !== null && leftParent === rightParent) return "sibling";
  return "in_unit";
}

/** Display label from the existing emission generator. One key, never a handwritten range. */
export function keyDisplayLabel(key: string, options: KeyOptions = {}): string {
  const parsed = parseKey(key, options);
  if (!parsed.ok) return emissionLabel(key);
  let label: string;
  if (parsed.key.kind === "sr" || parsed.key.kind === "sr_part") {
    const part = parsed.key.kind === "sr_part" ? `-${parsed.key.part}` : "";
    label = emissionLabel(`SR ${parsed.key.rulingMajor}/${parsed.key.rulingMinor}${part}`);
  } else if (parsed.key.kind === "appendix_fixed" || parsed.key.kind === "appendix_clause") {
    label = emissionLabel(parsed.key.cpk);
  } else {
    label = emissionLabel(`SO ${parsed.key.number}${parsed.key.suffix.toUpperCase()}${parsed.key.pins}`);
  }
  return parsed.key.slice ? `${label}~${parsed.key.slice}` : label;
}
