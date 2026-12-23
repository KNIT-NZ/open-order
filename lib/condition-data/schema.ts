import { createHash } from "node:crypto";
import {
  covers,
  keyIsRevoked,
  keyRejected,
  parseKey,
  relationOf,
  structuralParent,
  stripSlice,
  unitOf,
  type KeyOptions,
  type RefRelation,
  type ScopeMode,
} from "@/lib/condition-data/keys";

export type ScopeEndKind =
  | "node_end"
  | "list_end"
  | "closing_words"
  | "but"
  | "unless"
  | "provided_that"
  | "except"
  | "sentence_end"
  | "unit_end"
  | "ref_target";

export type RefForm = "absolute" | "relative" | "structural" | "inferred";

export type Ref = {
  target: string | null;
  relation: RefRelation;
  form: RefForm;
};

export type PointerBlock = {
  rec: string;
  host: string;
  host_role: "body" | "lead" | "close" | "heading" | "revoked_note" | "sr_note";
  attaches_to: string[];
  scope_mode: ScopeMode;
  scope_end: { kind: ScopeEndKind; at: string };
  narrowed: boolean;
  refs: Ref[];
  revoked_hit: boolean;
};

export type Span = [number, number];

export type Node = { key: string; ord: number; parent: string | null };

export type ItemRole = "limb" | "term" | "consequent" | "act_part" | "record";

export type LeadIn = {
  key: string;
  lead_in_type: "consequent_gate" | "provision";
  close_key: string | null;
  close_role: "qualifier" | "connective_setter" | "provision" | null;
  item_roles: Record<string, ItemRole>;
};

export type Deontic = "must" | "must_not" | "may" | "may_not" | "nothing_requires" | "is" | "is_not";

export type Limb = {
  id: string;
  key: string | null;
  span: Span;
  span_sha: string;
  carry_forms: string[];
  fixed_forms: string[];
  lemmas: string[][];
};

export type Entailment = {
  id: string;
  cond_id: string;
  basis: "carried_by_consequence" | "fixed_by_reference";
  form_ref: string;
  establishes_all_limbs: true;
  requires: string[];
  reviewed_by: ["doctrine", "keys"];
};

export type Condition = PointerBlock & {
  id: string;
  placement: "lead_in" | "inline" | "cross_ref";
  polarity: "if" | "only_if" | "once" | "where";
  connective: "all" | "any" | "single";
  opinion_holder: string | null;
  span: Span;
  span_sha: string;
  limbs: Limb[];
  entailed_by: Entailment[];
};

export type ExceptionRecord = PointerBlock & {
  id: string;
  by_pin: string | null;
  effect: "disapplies" | "limits";
  targets: string[];
  polarity: "if" | "only_if" | "once" | "where";
  connective: "all" | "any" | "single";
  opinion_holder: string | null;
  span: Span;
  span_sha: string;
  limbs: Limb[];
};

export type Qualifier = PointerBlock & {
  id: string;
  attaches_to_cond: string | null;
  type: "modality" | "opinion" | "time" | "manner" | "extent";
  holder_id: string | null;
  span: Span;
  span_sha: string;
  carry_forms: string[];
};

export type Provision = {
  pin_key: string;
  host: string;
  span: Span;
  span_sha: string;
  kind: "duty" | "permission" | "prohibition" | "exclusion" | "power" | "statement";
  holder_id: string | null;
  act_id: string;
  act_terms: string[];
  deontic: Deontic;
  source: "so" | "appendix" | "ruling";
  conditions: string[];
  exceptions: string[];
  qualifiers: string[];
  complement: string | null;
};

export type Provenance = {
  generator: string;
  corpus_blob: string;
  section_sha256: string;
};

export type ReviewSignature = {
  role: "doctrine" | "keys";
  verdict: "accept" | "reject";
  field_set_sha256: string;
  section_sha256: string;
  open_annotations: number;
};

export type FieldSet = {
  schema_version: "condition-data/1";
  unit_key: string;
  citation_label: string;
  section_sha256: string;
  corpus_blob: string;
  field_set_sha256: string;
  nodes: Node[];
  lead_ins: LeadIn[];
  provisions: Provision[];
  conditions: Condition[];
  exceptions: ExceptionRecord[];
  qualifiers: Qualifier[];
  provenance: Provenance;
  review: ReviewSignature[];
};

export type SchemaReason = "schema_invalid" | "key_invalid" | "pointer_invalid";

export type SchemaResult = { ok: true; fieldSet: FieldSet } | { ok: false; reason: SchemaReason };

const HEX64 = /^[0-9a-f]{64}$/;
const HEX8 = /^[0-9a-f]{8}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,64}$/;
const ORDINAL = /^(?:0|[1-9]\d*)$/;

const HOST_ROLES = ["body", "lead", "close", "heading", "revoked_note", "sr_note"] as const;
const SCOPE_END = ["node_end", "list_end", "closing_words", "but", "unless", "provided_that", "except", "sentence_end", "unit_end", "ref_target"] as const;
const RELATIONS: readonly RefRelation[] = ["self", "ancestor", "descendant", "sibling", "in_unit", "slice_of", "cross_unit", "sr_to_so_as_cited", "revoked_see"];
const FORMS = ["absolute", "relative", "structural", "inferred"] as const;
const IN_NODE_ENDS = new Set<ScopeEndKind>(["node_end", "but", "unless", "provided_that", "except", "sentence_end", "unit_end", "ref_target"]);

const FIELD_KEYS = ["schema_version", "unit_key", "citation_label", "section_sha256", "corpus_blob", "field_set_sha256", "nodes", "lead_ins", "provisions", "conditions", "exceptions", "qualifiers", "provenance", "review"] as const;
const POINTER_KEYS = ["rec", "host", "host_role", "attaches_to", "scope_mode", "scope_end", "narrowed", "refs", "revoked_hit"] as const;

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function spanSha(text: string): string {
  return sha256Hex(text).slice(0, 8);
}

export function codePointSlice(text: string, span: Span): string | null {
  if (!Array.isArray(span) || span.length !== 2) return null;
  const [start, end] = span;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) return null;
  const chars = Array.from(text);
  if (end > chars.length) return null;
  return chars.slice(start, end).join("");
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(src).sort()) out[key] = sortValue(src[key]);
    return out;
  }
  return value;
}

/** Canonical JSON: keys sorted by code unit, no insignificant whitespace, array order kept. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

export function fieldSetCanonical(fieldSet: FieldSet): string {
  const clone = structuredClone(fieldSet) as unknown as Record<string, unknown>;
  delete clone.review;
  delete clone.field_set_sha256;
  return canonicalJson(clone);
}

export function fieldSetDigest(fieldSet: FieldSet): string {
  return sha256Hex(fieldSetCanonical(fieldSet));
}

export function reviewDigest(signature: ReviewSignature): string {
  return sha256Hex(canonicalJson(signature));
}

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function no(reason: SchemaReason): SchemaResult {
  return { ok: false, reason };
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const got = Object.keys(value);
  if (got.length !== keys.length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function overlaps(left: Span, right: Span): boolean {
  return left[0] < right[1] && right[0] < left[1];
}

function inside(inner: Span, outer: Span): boolean {
  return inner[0] >= outer[0] && inner[1] <= outer[1];
}

class Ctx {
  reason: SchemaReason | null = null;
  nodes = new Map<string, Node>();
  unit = "";
  options: KeyOptions;

  constructor(options: KeyOptions) {
    this.options = options;
  }

  bad(reason: SchemaReason): null {
    if (this.reason === null) this.reason = reason;
    return null;
  }
}

function readSpan(value: unknown, ctx: Ctx): Span | null {
  if (!Array.isArray(value) || value.length !== 2 || !Number.isInteger(value[0]) || !Number.isInteger(value[1])) return null;
  if ((value[0] as number) < 0 || (value[1] as number) < (value[0] as number)) return null;
  return [value[0] as number, value[1] as number];
}

function readSha8(value: unknown): value is string {
  return typeof value === "string" && HEX8.test(value);
}

function readId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

function readForms(value: unknown, ctx: Ctx): string[] | null {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.length > 0 && item.length <= 200)) {
    ctx.bad("schema_invalid");
    return null;
  }
  return [...value];
}

function readLemmas(value: unknown, ctx: Ctx): string[][] | null {
  if (!Array.isArray(value)) return ctx.bad("schema_invalid") ? null : null;
  const groups: string[][] = [];
  for (const group of value) {
    if (!Array.isArray(group) || group.length === 0) return ctx.bad("schema_invalid") ? null : null;
    const forms: string[] = [];
    for (const form of group) {
      if (typeof form !== "string" || form.length === 0 || form.length > 200) return ctx.bad("schema_invalid") ? null : null;
      forms.push(form);
    }
    groups.push(forms);
  }
  return groups;
}

function usableKey(key: string, ctx: Ctx): boolean {
  if (keyRejected(key, ctx.options)) {
    ctx.bad("key_invalid");
    return false;
  }
  const parsed = parseKey(key, ctx.options);
  if (!parsed.ok || parsed.key.unit !== ctx.unit) {
    ctx.bad("key_invalid");
    return false;
  }
  return true;
}

function readPointer(value: Record<string, unknown>, ctx: Ctx, ids: Set<string>): PointerBlock | null {
  if (!POINTER_KEYS.every((key) => Object.prototype.hasOwnProperty.call(value, key))) return ctx.bad("schema_invalid") ? null : null;
  const rec = value.rec;
  const host = value.host;
  if (typeof rec !== "string" || typeof host !== "string" || !usableKey(host, ctx)) return null;
  const bar = rec.lastIndexOf("|");
  if (bar <= 0 || rec.slice(0, bar) !== host || !ORDINAL.test(rec.slice(bar + 1))) return ctx.bad("pointer_invalid");
  if (!oneOf(value.host_role, HOST_ROLES)) return ctx.bad("schema_invalid") ? null : null;
  if (value.scope_mode !== "subtree" && value.scope_mode !== "node") return ctx.bad("schema_invalid") ? null : null;
  if (typeof value.narrowed !== "boolean" || typeof value.revoked_hit !== "boolean") return ctx.bad("schema_invalid") ? null : null;
  if (!Array.isArray(value.attaches_to)) return ctx.bad("schema_invalid") ? null : null;
  const attaches: string[] = [];
  let previousOrd: number | null = null;
  for (const key of value.attaches_to) {
    if (typeof key !== "string" || !usableKey(key, ctx)) return null;
    if (attaches.includes(key)) return ctx.bad("pointer_invalid");
    if (key.endsWith("~title") || keyIsRevoked(key, ctx.options)) return ctx.bad("pointer_invalid");
    const node = ctx.nodes.get(key);
    if (!node) return ctx.bad("pointer_invalid");
    if (previousOrd !== null && node.ord <= previousOrd) return ctx.bad("pointer_invalid");
    previousOrd = node.ord;
    attaches.push(key);
  }
  const hostNode = ctx.nodes.get(host);
  if (!hostNode) return ctx.bad("pointer_invalid");
  const hostParsed = parseKey(host, ctx.options);
  if (!hostParsed.ok) return ctx.bad("key_invalid");
  const role = value.host_role;
  if (hostParsed.key.slice === "lead" && role !== "lead") return ctx.bad("pointer_invalid");
  if (hostParsed.key.slice === "close" && role !== "close") return ctx.bad("pointer_invalid");
  if (hostParsed.key.slice === "title" && role !== "heading") return ctx.bad("pointer_invalid");
  if (hostParsed.key.slice === null && (role === "lead" || role === "close" || role === "heading")) return ctx.bad("pointer_invalid");
  if (role === "heading" && hostParsed.key.slice !== "title") return ctx.bad("pointer_invalid");
  if (host.endsWith("~title")) return ctx.bad("pointer_invalid");
  const revokedHost = keyIsRevoked(host, ctx.options);
  if (revokedHost && role !== "revoked_note") return ctx.bad("pointer_invalid");
  if (!revokedHost && role === "revoked_note") return ctx.bad("pointer_invalid");
  if (!isObj(value.scope_end) || !exactKeys(value.scope_end, ["kind", "at"])) return ctx.bad("schema_invalid") ? null : null;
  if (!oneOf(value.scope_end.kind, SCOPE_END) || typeof value.scope_end.at !== "string") return ctx.bad("schema_invalid") ? null : null;
  const endKind = value.scope_end.kind;
  const endAt = value.scope_end.at;
  if (role === "revoked_note") {
    if (attaches.length !== 0) return ctx.bad("pointer_invalid");
  } else if (attaches.length === 0) {
    return ctx.bad("pointer_invalid");
  }
  if (endKind === "list_end" || endKind === "closing_words") {
    if (attaches.length === 0 || endAt !== attaches[attaches.length - 1]) return ctx.bad("pointer_invalid");
  } else if (IN_NODE_ENDS.has(endKind)) {
    if (endAt !== host) return ctx.bad("pointer_invalid");
  }
  if (!Array.isArray(value.refs)) return ctx.bad("schema_invalid") ? null : null;
  const refs: Ref[] = [];
  let sawRevokedSee = false;
  for (const ref of value.refs) {
    if (!isObj(ref) || !exactKeys(ref, ["target", "relation", "form"])) return ctx.bad("schema_invalid") ? null : null;
    if (!oneOf(ref.relation, RELATIONS) || !oneOf(ref.form, FORMS)) return ctx.bad("schema_invalid") ? null : null;
    if (ref.target !== null && (typeof ref.target !== "string" || keyRejected(ref.target, ctx.options))) return ctx.bad("key_invalid");
    if (ref.target === null) {
      if (ref.relation !== "sr_to_so_as_cited" && ref.relation !== "cross_unit") return ctx.bad("pointer_invalid");
    } else if (ref.relation === "revoked_see") {
      if (role !== "revoked_note") return ctx.bad("pointer_invalid");
      sawRevokedSee = true;
    } else {
      const expected = relationOf(host, ref.target, ctx.options);
      if (expected === null || ref.relation !== expected) return ctx.bad("pointer_invalid");
      if (unitOf(ref.target, ctx.options) === ctx.unit && !ctx.nodes.has(ref.target) && !keyIsRevoked(ref.target, ctx.options)) {
        return ctx.bad("pointer_invalid");
      }
    }
    const targetRevoked = ref.target !== null && keyIsRevoked(ref.target, ctx.options);
    if (value.revoked_hit !== targetRevoked && refs.length === 0 && value.refs.length === 1) {
      // revoked_hit is about the record, checked after the loop against any revoked target.
    }
    refs.push({ target: ref.target, relation: ref.relation, form: ref.form });
  }
  const anyRevokedTarget = refs.some((ref) => ref.target !== null && keyIsRevoked(ref.target, ctx.options));
  if (value.revoked_hit !== anyRevokedTarget) return ctx.bad("pointer_invalid");
  if (role === "revoked_note" && !sawRevokedSee) return ctx.bad("pointer_invalid");
  if (ids.has(rec)) return ctx.bad("pointer_invalid");
  ids.add(rec);
  return {
    rec,
    host,
    host_role: role,
    attaches_to: attaches,
    scope_mode: value.scope_mode,
    scope_end: { kind: endKind, at: endAt },
    narrowed: value.narrowed,
    refs,
    revoked_hit: value.revoked_hit,
  };
}

function readLimb(value: unknown, ctx: Ctx, ids: Set<string>): Limb | null {
  if (!isObj(value) || !exactKeys(value, ["id", "key", "span", "span_sha", "carry_forms", "fixed_forms", "lemmas"])) {
    return ctx.bad("schema_invalid") ? null : null;
  }
  if (!readId(value.id) || ids.has(value.id)) return ctx.bad("schema_invalid");
  if (value.key !== null && (typeof value.key !== "string" || !usableKey(value.key, ctx))) return null;
  const span = readSpan(value.span, ctx);
  if (!span || !readSha8(value.span_sha)) return ctx.bad("schema_invalid");
  const carry = readForms(value.carry_forms, ctx);
  const fixed = readForms(value.fixed_forms, ctx);
  const lemmas = readLemmas(value.lemmas, ctx);
  if (!carry || !fixed || !lemmas) return null;
  if (value.key !== null && !ctx.nodes.has(value.key)) return ctx.bad("key_invalid");
  ids.add(value.id);
  return { id: value.id, key: value.key, span, span_sha: value.span_sha, carry_forms: carry, fixed_forms: fixed, lemmas };
}

function checkLimbs(connective: "all" | "any" | "single", id: string, span: Span, spanShaValue: string, limbs: Limb[], ctx: Ctx, typeBChildren: string[] | null): boolean {
  if (connective === "single") {
    if (limbs.length !== 1) return ctx.bad("schema_invalid") ?? false;
    const limb = limbs[0];
    if (limb.id !== `${id}.1` || limb.key !== null) return ctx.bad("schema_invalid") ?? false;
    if (limb.span[0] !== span[0] || limb.span[1] !== span[1] || limb.span_sha !== spanShaValue) return ctx.bad("schema_invalid") ?? false;
    if (!sameStrings(limb.carry_forms, limb.fixed_forms)) return ctx.bad("schema_invalid") ?? false;
    return true;
  }
  if (limbs.length < 2) return ctx.bad("schema_invalid") ?? false;
  if (typeBChildren) {
    const keys = limbs.map((limb) => limb.key);
    if (keys.some((key) => key === null || !typeBChildren.includes(key))) return ctx.bad("schema_invalid") ?? false;
    if (new Set(keys).size !== keys.length) return ctx.bad("schema_invalid") ?? false;
    if (typeBChildren.some((key) => !keys.includes(key))) return ctx.bad("schema_invalid") ?? false;
  } else if (limbs.some((limb) => limb.key !== null)) {
    return ctx.bad("schema_invalid") ?? false;
  }
  return true;
}

function readEntailment(value: unknown, ctx: Ctx, condId: string, ids: Set<string>): Entailment | null {
  if (!isObj(value) || !exactKeys(value, ["id", "cond_id", "basis", "form_ref", "establishes_all_limbs", "requires", "reviewed_by"])) {
    return ctx.bad("schema_invalid") ? null : null;
  }
  if (!readId(value.id) || ids.has(value.id) || value.cond_id !== condId) return ctx.bad("schema_invalid");
  if (value.basis !== "carried_by_consequence" && value.basis !== "fixed_by_reference") return ctx.bad("schema_invalid");
  if (typeof value.form_ref !== "string" || keyRejected(value.form_ref, ctx.options)) return ctx.bad("key_invalid");
  if (value.establishes_all_limbs !== true) return ctx.bad("schema_invalid");
  if (!Array.isArray(value.reviewed_by) || value.reviewed_by.length !== 2 || value.reviewed_by[0] !== "doctrine" || value.reviewed_by[1] !== "keys") {
    return ctx.bad("schema_invalid");
  }
  if (!Array.isArray(value.requires) || !value.requires.every((item) => typeof item === "string")) return ctx.bad("schema_invalid");
  ids.add(value.id);
  return {
    id: value.id,
    cond_id: condId,
    basis: value.basis,
    form_ref: value.form_ref,
    establishes_all_limbs: true,
    requires: [...value.requires],
    reviewed_by: ["doctrine", "keys"],
  };
}

function attached(record: PointerBlock, pin: string, host: string): boolean {
  return record.attaches_to.some((key) => covers(key, record.scope_mode, pin) || covers(key, record.scope_mode, host));
}

export function validateFieldSet(value: unknown, options: KeyOptions = {}): SchemaResult {
  const ctx = new Ctx(options);
  if (!isObj(value) || !exactKeys(value, FIELD_KEYS)) return no("schema_invalid");
  if (value.schema_version !== "condition-data/1") return no("schema_invalid");
  if (typeof value.unit_key !== "string" || keyRejected(value.unit_key, options)) return no("key_invalid");
  const unitParsed = parseKey(value.unit_key, options);
  if (!unitParsed.ok || unitParsed.key.pins !== "" || unitParsed.key.slice !== null || unitParsed.key.unit !== value.unit_key) {
    return no("key_invalid");
  }
  ctx.unit = value.unit_key;
  if (typeof value.citation_label !== "string" || value.citation_label.length === 0 || value.citation_label.length > 200) {
    return no("schema_invalid");
  }
  if (typeof value.section_sha256 !== "string" || !HEX64.test(value.section_sha256)) return no("schema_invalid");
  if (typeof value.corpus_blob !== "string" || value.corpus_blob.length === 0 || value.corpus_blob.length > 200) {
    return no("schema_invalid");
  }
  if (typeof value.field_set_sha256 !== "string" || !HEX64.test(value.field_set_sha256)) return no("schema_invalid");
  if (!Array.isArray(value.nodes) || value.nodes.length === 0) return no("schema_invalid");

  const nodes: Node[] = [];
  const ords = new Set<number>();
  let sawUnit = false;
  for (const item of value.nodes) {
    if (!isObj(item) || !exactKeys(item, ["key", "ord", "parent"])) return no("schema_invalid");
    if (typeof item.key !== "string" || keyRejected(item.key, options)) return no("key_invalid");
    const parsed = parseKey(item.key, options);
    if (!parsed.ok || parsed.key.unit !== ctx.unit) return no("key_invalid");
    if (!Number.isInteger(item.ord) || ords.has(item.ord as number)) return no("schema_invalid");
    if (item.parent !== null && typeof item.parent !== "string") return no("schema_invalid");
    ords.add(item.ord as number);
    if (item.key === ctx.unit) sawUnit = true;
    const node: Node = { key: item.key, ord: item.ord as number, parent: item.parent };
    nodes.push(node);
    ctx.nodes.set(node.key, node);
  }
  if (!sawUnit) return no("key_invalid");
  for (const node of nodes) {
    const expected = structuralParent(node.key, options);
    if (node.parent !== expected) return no("key_invalid");
    if (node.parent !== null && !ctx.nodes.has(node.parent)) return no("key_invalid");
    const seen = new Set<string>();
    let cursor: string | null = node.key;
    while (cursor) {
      if (seen.has(cursor)) return no("key_invalid");
      seen.add(cursor);
      cursor = ctx.nodes.get(cursor)?.parent ?? null;
    }
  }

  if (!Array.isArray(value.lead_ins)) return no("schema_invalid");
  const leadIns: LeadIn[] = [];
  for (const item of value.lead_ins) {
    if (!isObj(item) || !exactKeys(item, ["key", "lead_in_type", "close_key", "close_role", "item_roles"])) {
      return no("schema_invalid");
    }
    if (typeof item.key !== "string" || !item.key.endsWith("~lead") || !ctx.nodes.has(item.key)) return no("key_invalid");
    if (item.lead_in_type !== "consequent_gate" && item.lead_in_type !== "provision") return no("schema_invalid");
    if (item.close_key !== null && (typeof item.close_key !== "string" || !ctx.nodes.has(item.close_key))) return no("key_invalid");
    const closeRole = item.close_role;
    const closeRoleOk = closeRole === null || closeRole === "qualifier" || closeRole === "connective_setter" || closeRole === "provision";
    if (!closeRoleOk) return no("schema_invalid");
    if ((item.close_key === null) !== (closeRole === null)) return no("schema_invalid");
    const base = stripSlice(item.key);
    if (item.close_key !== null && item.close_key !== `${base}~close`) return no("key_invalid");
    if (!isObj(item.item_roles)) return no("schema_invalid");
    const roles: Record<string, ItemRole> = {};
    const pinChildren = nodes.filter((node) => node.parent === base && !node.key.includes("~")).sort((a, b) => a.ord - b.ord);
    for (const [key, role] of Object.entries(item.item_roles)) {
      if (!usableKey(key, ctx) || !ctx.nodes.has(key)) return no("key_invalid");
      if (role !== "limb" && role !== "term" && role !== "consequent" && role !== "act_part" && role !== "record") {
        return no("schema_invalid");
      }
      roles[key] = role;
    }
    const liveChildren = pinChildren.filter((node) => !keyIsRevoked(node.key, options));
    const roleValues = Object.values(roles);
    const contentArm = roleValues.length > 0 && roleValues.every((role) => role === "record" || role === "term");
    if (!contentArm && item.lead_in_type === "consequent_gate") {
      for (const child of liveChildren) {
        const role = roles[child.key];
        if (role !== "consequent" && role !== "act_part") return no("schema_invalid");
      }
      for (const child of pinChildren) {
        if (keyIsRevoked(child.key, options) && roles[child.key]) return no("pointer_invalid");
      }
      if (Object.keys(roles).some((key) => !liveChildren.some((child) => child.key === key))) return no("schema_invalid");
    } else if (!contentArm) {
      for (const child of pinChildren) {
        if (roles[child.key] !== "limb") return no("schema_invalid");
      }
      if (Object.keys(roles).length !== pinChildren.length) return no("schema_invalid");
    }
    if (Object.values(roles).some((role) => role === "record" || role === "term")
      && Object.values(roles).some((role) => role === "consequent")) {
      return no("schema_invalid");
    }
    leadIns.push({
      key: item.key,
      lead_in_type: item.lead_in_type,
      close_key: item.close_key,
      close_role: closeRole,
      item_roles: roles,
    });
  }
  const leadKeys = new Set(leadIns.map((lead) => lead.key));
  if (leadKeys.size !== leadIns.length) return no("schema_invalid");
  for (const node of nodes) {
    if (node.key.endsWith("~lead") && !leadKeys.has(node.key)) return no("schema_invalid");
    if (node.key.endsWith("~close")) {
      const base = stripSlice(node.key);
      const lead = leadIns.find((item) => item.key === `${base}~lead`);
      if (!lead || lead.close_key !== node.key || lead.close_role === null) return no("schema_invalid");
    }
  }

  const recs = new Set<string>();
  const ids = new Set<string>();
  if (!Array.isArray(value.provisions) || !Array.isArray(value.conditions) || !Array.isArray(value.exceptions) || !Array.isArray(value.qualifiers)) {
    return no("schema_invalid");
  }

  const provisions: Provision[] = [];
  for (const item of value.provisions) {
    if (!isObj(item) || !exactKeys(item, ["pin_key", "host", "span", "span_sha", "kind", "holder_id", "act_id", "act_terms", "deontic", "source", "conditions", "exceptions", "qualifiers", "complement"])) {
      return no("schema_invalid");
    }
    if (typeof item.pin_key !== "string" || typeof item.host !== "string" || !usableKey(item.pin_key, ctx) || !usableKey(item.host, ctx)) return { ok: false, reason: ctx.reason ?? "key_invalid" };
    if (!ctx.nodes.has(item.pin_key) || !ctx.nodes.has(item.host)) return no("key_invalid");
    if (item.pin_key.endsWith("~title") || item.host.endsWith("~title")) return no("pointer_invalid");
    const span = readSpan(item.span, ctx);
    if (!span || !readSha8(item.span_sha)) return no("schema_invalid");
    if (!oneOf(item.kind, ["duty", "permission", "prohibition", "exclusion", "power", "statement"])) return no("schema_invalid");
    if (!oneOf(item.deontic, ["must", "must_not", "may", "may_not", "nothing_requires", "is", "is_not"])) return no("schema_invalid");
    if (!oneOf(item.source, ["so", "appendix", "ruling"])) return no("schema_invalid");
    if (item.holder_id !== null && (typeof item.holder_id !== "string" || item.holder_id.length === 0 || item.holder_id.length > 80)) {
      return no("schema_invalid");
    }
    if (typeof item.act_id !== "string" || item.act_id.length === 0 || item.act_id.length > 80) return no("schema_invalid");
    if (!Array.isArray(item.act_terms) || !item.act_terms.every((term) => typeof term === "string" && term.length > 0 && term.length <= 80)) {
      return no("schema_invalid");
    }
    if (item.complement !== null && (typeof item.complement !== "string" || item.complement.length === 0)) return no("schema_invalid");
    if (!Array.isArray(item.conditions) || !item.conditions.every((id) => typeof id === "string")) return no("schema_invalid");
    if (!Array.isArray(item.exceptions) || !item.exceptions.every((id) => typeof id === "string")) return no("schema_invalid");
    if (!Array.isArray(item.qualifiers) || !item.qualifiers.every((id) => typeof id === "string")) return no("schema_invalid");
    const conditionIds = item.conditions;
    const exceptionIds = item.exceptions;
    const qualifierIds = item.qualifiers;
    provisions.push({
      pin_key: item.pin_key,
      host: item.host,
      span,
      span_sha: item.span_sha,
      kind: item.kind,
      holder_id: item.holder_id,
      act_id: item.act_id,
      act_terms: [...item.act_terms],
      deontic: item.deontic,
      source: item.source,
      conditions: [...conditionIds],
      exceptions: [...exceptionIds],
      qualifiers: [...qualifierIds],
      complement: item.complement,
    });
  }
  if (new Set(provisions.map((item) => item.pin_key)).size !== provisions.length) return no("schema_invalid");

  function typeBChildren(host: string): string[] | null {
    const lead = leadIns.find((item) => item.key === host && item.lead_in_type === "provision");
    if (!lead) return null;
    const limbs = Object.entries(lead.item_roles).filter(([, role]) => role === "limb").map(([key]) => key);
    return limbs.length === 0 ? null : limbs;
  }

  const conditions: Condition[] = [];
  for (const item of value.conditions) {
    if (!isObj(item)) return no("schema_invalid");
    const pointerKeys = POINTER_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(item, key));
    if (pointerKeys.length !== POINTER_KEYS.length) return no("schema_invalid");
    const extra = ["id", "placement", "polarity", "connective", "opinion_holder", "span", "span_sha", "limbs", "entailed_by"] as const;
    if (!exactKeys(item, [...POINTER_KEYS, ...extra])) return no("schema_invalid");
    const pointer = readPointer(item, ctx, recs);
    if (!pointer) return { ok: false, reason: ctx.reason ?? "pointer_invalid" };
    if (!readId(item.id) || ids.has(item.id)) return no("schema_invalid");
    if (!oneOf(item.placement, ["lead_in", "inline", "cross_ref"])) return no("schema_invalid");
    if (!oneOf(item.polarity, ["if", "only_if", "once", "where"])) return no("schema_invalid");
    if (!oneOf(item.connective, ["all", "any", "single"])) return no("schema_invalid");
    if (item.opinion_holder !== null && (typeof item.opinion_holder !== "string" || item.opinion_holder.length === 0)) {
      return no("schema_invalid");
    }
    const span = readSpan(item.span, ctx);
    if (!span || !readSha8(item.span_sha)) return no("schema_invalid");
    if (!Array.isArray(item.limbs) || !Array.isArray(item.entailed_by)) return no("schema_invalid");
    ids.add(item.id);
    const limbs: Limb[] = [];
    for (const limb of item.limbs) {
      const read = readLimb(limb, ctx, ids);
      if (!read) return { ok: false, reason: ctx.reason ?? "schema_invalid" };
      limbs.push(read);
    }
    const children = typeBChildren(pointer.host);
    if (!checkLimbs(item.connective, item.id, span, item.span_sha, limbs, ctx, children)) return { ok: false, reason: ctx.reason ?? "schema_invalid" };
    const entailed: Entailment[] = [];
    for (const pair of item.entailed_by) {
      const read = readEntailment(pair, ctx, item.id, ids);
      if (!read) return { ok: false, reason: ctx.reason ?? "schema_invalid" };
      entailed.push(read);
    }
    conditions.push({
      ...pointer,
      id: item.id,
      placement: item.placement,
      polarity: item.polarity,
      connective: item.connective,
      opinion_holder: item.opinion_holder,
      span,
      span_sha: item.span_sha,
      limbs,
      entailed_by: entailed,
    });
  }

  const exceptions: ExceptionRecord[] = [];
  for (const item of value.exceptions) {
    if (!isObj(item)) return no("schema_invalid");
    const extra = ["id", "by_pin", "effect", "targets", "polarity", "connective", "opinion_holder", "limbs", "span", "span_sha"] as const;
    if (!exactKeys(item, [...POINTER_KEYS, ...extra])) return no("schema_invalid");
    const pointer = readPointer(item, ctx, recs);
    if (!pointer) return { ok: false, reason: ctx.reason ?? "pointer_invalid" };
    if (!readId(item.id) || ids.has(item.id)) return no("schema_invalid");
    if (item.by_pin !== null && (typeof item.by_pin !== "string" || !usableKey(item.by_pin, ctx) || !ctx.nodes.has(item.by_pin))) {
      return { ok: false, reason: ctx.reason ?? "key_invalid" };
    }
    if (!oneOf(item.effect, ["disapplies", "limits"])) return no("schema_invalid");
    if (!Array.isArray(item.targets) || item.targets.length === 0) return no("schema_invalid");
    const targets: string[] = [];
    for (const target of item.targets) {
      if (typeof target !== "string" || !provisions.some((provision) => provision.pin_key === target)) return no("key_invalid");
      targets.push(target);
    }
    if (!oneOf(item.polarity, ["if", "only_if", "once", "where"])) return no("schema_invalid");
    if (!oneOf(item.connective, ["all", "any", "single"])) return no("schema_invalid");
    if (item.opinion_holder !== null && (typeof item.opinion_holder !== "string" || item.opinion_holder.length === 0)) {
      return no("schema_invalid");
    }
    const span = readSpan(item.span, ctx);
    if (!span || !readSha8(item.span_sha)) return no("schema_invalid");
    if (!Array.isArray(item.limbs)) return no("schema_invalid");
    ids.add(item.id);
    const limbs: Limb[] = [];
    for (const limb of item.limbs) {
      const read = readLimb(limb, ctx, ids);
      if (!read) return { ok: false, reason: ctx.reason ?? "schema_invalid" };
      limbs.push(read);
    }
    if (!checkLimbs(item.connective, item.id, span, item.span_sha, limbs, ctx, null)) return { ok: false, reason: ctx.reason ?? "schema_invalid" };
    exceptions.push({
      ...pointer,
      id: item.id,
      by_pin: item.by_pin,
      effect: item.effect,
      targets,
      polarity: item.polarity,
      connective: item.connective,
      opinion_holder: item.opinion_holder,
      span,
      span_sha: item.span_sha,
      limbs,
    });
  }

  const qualifiers: Qualifier[] = [];
  for (const item of value.qualifiers) {
    if (!isObj(item)) return no("schema_invalid");
    const extra = ["id", "attaches_to_cond", "type", "holder_id", "span", "span_sha", "carry_forms"] as const;
    if (!exactKeys(item, [...POINTER_KEYS, ...extra])) return no("schema_invalid");
    const pointer = readPointer(item, ctx, recs);
    if (!pointer) return { ok: false, reason: ctx.reason ?? "pointer_invalid" };
    if (!readId(item.id) || ids.has(item.id)) return no("schema_invalid");
    if (item.attaches_to_cond !== null && typeof item.attaches_to_cond !== "string") return no("schema_invalid");
    if (!oneOf(item.type, ["modality", "opinion", "time", "manner", "extent"])) return no("schema_invalid");
    if (item.holder_id !== null && (typeof item.holder_id !== "string" || item.holder_id.length === 0)) return no("schema_invalid");
    const span = readSpan(item.span, ctx);
    if (!span || !readSha8(item.span_sha)) return no("schema_invalid");
    const carry = readForms(item.carry_forms, ctx);
    if (!carry) return { ok: false, reason: ctx.reason ?? "schema_invalid" };
    ids.add(item.id);
    qualifiers.push({
      ...pointer,
      id: item.id,
      attaches_to_cond: item.attaches_to_cond,
      type: item.type,
      holder_id: item.holder_id,
      span,
      span_sha: item.span_sha,
      carry_forms: carry,
    });
  }

  for (const pair of conditions.flatMap((condition) => condition.entailed_by)) {
    for (const required of pair.requires) {
      if (!ids.has(required)) return no("schema_invalid");
    }
    if (unitOf(pair.form_ref, options) === ctx.unit && !ctx.nodes.has(pair.form_ref)) return no("key_invalid");
  }
  for (const qualifier of qualifiers) {
    if (qualifier.attaches_to_cond !== null && !conditions.some((condition) => condition.id === qualifier.attaches_to_cond) && !exceptions.some((exception) => exception.id === qualifier.attaches_to_cond)) {
      return no("schema_invalid");
    }
  }
  for (const provision of provisions) {
    for (const id of provision.conditions) if (!conditions.some((condition) => condition.id === id)) return no("schema_invalid");
    for (const id of provision.exceptions) if (!exceptions.some((exception) => exception.id === id)) return no("schema_invalid");
    for (const id of provision.qualifiers) if (!qualifiers.some((qualifier) => qualifier.id === id)) return no("schema_invalid");
    if (provision.complement !== null && !provisions.some((other) => other.pin_key === provision.complement)) return no("schema_invalid");
    for (const condition of conditions) {
      if (!attached(condition, provision.pin_key, provision.host)) continue;
      if (condition.opinion_holder !== null && provision.holder_id !== null && condition.opinion_holder !== provision.holder_id) {
        return no("schema_invalid");
      }
    }
    for (const qualifier of qualifiers) {
      if (!attached(qualifier, provision.pin_key, provision.host)) continue;
      if (qualifier.holder_id !== null && provision.holder_id !== null && qualifier.holder_id !== provision.holder_id) {
        return no("schema_invalid");
      }
    }
    for (const exception of exceptions) {
      if (!attached(exception, provision.pin_key, provision.host)) continue;
      if (exception.opinion_holder !== null && provision.holder_id !== null && exception.opinion_holder !== provision.holder_id) {
        return no("schema_invalid");
      }
    }
  }

  const topSpans: Array<{ span: Span; kind: string }> = [];
  for (const condition of conditions) topSpans.push({ span: condition.span, kind: condition.id });
  for (const exception of exceptions) topSpans.push({ span: exception.span, kind: exception.id });
  for (const qualifier of qualifiers) topSpans.push({ span: qualifier.span, kind: qualifier.id });
  for (let i = 0; i < topSpans.length; i += 1) {
    for (let j = i + 1; j < topSpans.length; j += 1) {
      if (overlaps(topSpans[i].span, topSpans[j].span)) return no("schema_invalid");
    }
  }
  const limbParents: Array<{ limb: Limb; span: Span }> = [];
  for (const condition of conditions) for (const limb of condition.limbs) limbParents.push({ limb, span: condition.span });
  for (const exception of exceptions) for (const limb of exception.limbs) limbParents.push({ limb, span: exception.span });
  for (const entry of limbParents) {
    if (!inside(entry.limb.span, entry.span)) return no("schema_invalid");
    for (const other of topSpans) {
      if (other.span === entry.span) continue;
      if (overlaps(entry.limb.span, other.span)) return no("schema_invalid");
    }
  }
  for (let i = 0; i < limbParents.length; i += 1) {
    for (let j = i + 1; j < limbParents.length; j += 1) {
      if (overlaps(limbParents[i].limb.span, limbParents[j].limb.span) && limbParents[i].span !== limbParents[j].span) {
        return no("schema_invalid");
      }
      if (limbParents[i].span === limbParents[j].span && overlaps(limbParents[i].limb.span, limbParents[j].limb.span)
        && (limbParents[i].limb.span[0] !== limbParents[j].limb.span[0] || limbParents[i].limb.span[1] !== limbParents[j].limb.span[1])) {
        return no("schema_invalid");
      }
    }
  }

  for (const condition of conditions) {
    const lead = leadIns.find((item) => item.key === condition.host);
    if (!lead) continue;
    const base = stripSlice(lead.key);
    const children = nodes.filter((node) => node.parent === base && !node.key.includes("~") && !keyIsRevoked(node.key, options));
    const defaultAttaches = lead.lead_in_type === "consequent_gate"
      ? [...children.map((node) => node.key), ...(lead.close_key ? [lead.close_key] : [])]
      : [lead.key];
    const defaultMode: ScopeMode = lead.lead_in_type === "consequent_gate" ? "subtree" : "node";
    const same = condition.scope_mode === defaultMode && sameStrings(condition.attaches_to, defaultAttaches);
    if (!same && !condition.narrowed) return no("schema_invalid");
    if (same && condition.narrowed) return no("schema_invalid");
    if (lead.lead_in_type !== "consequent_gate") {
      const childKeys = new Set(children.map((node) => node.key));
      if (condition.attaches_to.some((key) => childKeys.has(key))) return no("schema_invalid");
    }
    if (Object.values(lead.item_roles).some((role) => role === "record" || role === "term")) {
      if (condition.scope_mode !== "node" || condition.attaches_to.length !== 1 || condition.attaches_to[0] !== condition.host) {
        return no("schema_invalid");
      }
    }
  }

  if (!isObj(value.provenance) || !exactKeys(value.provenance, ["generator", "corpus_blob", "section_sha256"])) {
    return no("schema_invalid");
  }
  if (typeof value.provenance.generator !== "string" || value.provenance.generator.length === 0) return no("schema_invalid");
  if (value.provenance.corpus_blob !== value.corpus_blob || value.provenance.section_sha256 !== value.section_sha256) {
    return no("schema_invalid");
  }
  if (!Array.isArray(value.review)) return no("schema_invalid");
  const review: ReviewSignature[] = [];
  for (const item of value.review) {
    if (!isObj(item) || !exactKeys(item, ["role", "verdict", "field_set_sha256", "section_sha256", "open_annotations"])) {
      return no("schema_invalid");
    }
    if (item.role !== "doctrine" && item.role !== "keys") return no("schema_invalid");
    if (item.verdict !== "accept" && item.verdict !== "reject") return no("schema_invalid");
    if (typeof item.field_set_sha256 !== "string" || !HEX64.test(item.field_set_sha256)) return no("schema_invalid");
    if (typeof item.section_sha256 !== "string" || !HEX64.test(item.section_sha256)) return no("schema_invalid");
    if (!Number.isInteger(item.open_annotations) || (item.open_annotations as number) < 0) return no("schema_invalid");
    review.push({
      role: item.role,
      verdict: item.verdict,
      field_set_sha256: item.field_set_sha256,
      section_sha256: item.section_sha256,
      open_annotations: item.open_annotations as number,
    });
  }
  const inferred = [...conditions, ...exceptions, ...qualifiers].some((record) => record.refs.some((ref) => ref.form === "inferred"));
  if (inferred) {
    const doctrine = review.find((item) => item.role === "doctrine");
    const keys = review.find((item) => item.role === "keys");
    if (!doctrine || !keys || doctrine.verdict !== "accept" || keys.verdict !== "accept" || doctrine.open_annotations !== 0 || keys.open_annotations !== 0) {
      return no("pointer_invalid");
    }
  }

  const fieldSet: FieldSet = {
    schema_version: "condition-data/1",
    unit_key: ctx.unit,
    citation_label: value.citation_label,
    section_sha256: value.section_sha256,
    corpus_blob: value.corpus_blob,
    field_set_sha256: value.field_set_sha256,
    nodes,
    lead_ins: leadIns,
    provisions,
    conditions,
    exceptions,
    qualifiers,
    provenance: {
      generator: value.provenance.generator,
      corpus_blob: value.corpus_blob,
      section_sha256: value.section_sha256,
    },
    review,
  };
  return { ok: true, fieldSet };
}

function stamp(span: Span, unitText: string): string | null {
  const text = codePointSlice(unitText, span);
  return text === null ? null : spanSha(text);
}

/** Recompute span and section digests and attach two accepting reviews. Used by fixture builders. */
export function sealFieldSet(draft: FieldSet, unitText: string): FieldSet {
  const next = structuredClone(draft);
  const section = sha256Hex(unitText);
  next.section_sha256 = section;
  next.provenance.section_sha256 = section;
  next.provenance.corpus_blob = next.corpus_blob;
  for (const provision of next.provisions) {
    const sha = stamp(provision.span, unitText);
    if (sha) provision.span_sha = sha;
  }
  for (const condition of next.conditions) {
    const sha = stamp(condition.span, unitText);
    if (sha) condition.span_sha = sha;
    for (const limb of condition.limbs) {
      const limbSha = stamp(limb.span, unitText);
      if (limbSha) limb.span_sha = limbSha;
    }
  }
  for (const exception of next.exceptions) {
    const sha = stamp(exception.span, unitText);
    if (sha) exception.span_sha = sha;
    for (const limb of exception.limbs) {
      const limbSha = stamp(limb.span, unitText);
      if (limbSha) limb.span_sha = limbSha;
    }
  }
  for (const qualifier of next.qualifiers) {
    const sha = stamp(qualifier.span, unitText);
    if (sha) qualifier.span_sha = sha;
  }
  next.field_set_sha256 = sha256Hex(fieldSetCanonical(next));
  const sign = (role: "doctrine" | "keys"): ReviewSignature => ({
    role,
    verdict: "accept",
    field_set_sha256: next.field_set_sha256,
    section_sha256: section,
    open_annotations: 0,
  });
  next.review = [sign("doctrine"), sign("keys")];
  return next;
}
