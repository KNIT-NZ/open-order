/**
 * Spike pack builder. Pure: units and edges are passed in (the runner reads them from paths); no edge is built in.
 *
 * Rank key (planner off), in order: (1) explicit SO (or ruling) match desc, (2) lexicalFit desc (eps 1e-9), (3) routeFit desc
 * (eps 1e-9), (4) eligibility flags passed desc (a boost, never a filter), (5) dvd_match desc, (6) search rank desc,
 * (7) sectionId asc in code-unit order. Pool: every live Standing Orders unit keyed so-<n> or so-<n><letters> (lettered
 * SOs included), not revoked by the pack marker; appendix keys are excluded; any other key shape in the Standing
 * Orders corpus fails closed (units_unknown_key_shape). Signals (2)-(6) are supplied per question by the caller
 * (computed by a separate planner-off build; dvd_match is read, never recomputed); this module computes only (1) and
 * (7). A pool unit with no valid supplied signals stops the build (fail closed): no default ranking.
 *
 * Budget rule, in order: (1) ranked units whole, in rank order, until the next one does not fit; (2) remaining budget
 * to one-hop closure groups of the included ranked units, in rank order, every usable edge type except defined_term;
 * (3) defined_term targets only for terms that occur in included text, as individual entries, never a whole order;
 * (4) over budget: defined_term entries go first, then the lowest-ranked closure groups; a ranked unit is never
 * displaced.
 *
 * Reserve fill (fill "reserve"; the runner default for the ranked arm): before a ranked unit is admitted, budget is
 * reserved for its own one-hop closure group and its used defined-term leaves, and the unit is admitted only with
 * them (a bundle); a bundle that does not fit is skipped and the next ranked unit is tried (skip-and-continue,
 * ranked_unfit_skipped). Closure and leaves therefore never misfit. The legacy fill (stop at the first unfit ranked
 * unit, then closure and leaves in the remaining budget) stays the library default.
 *
 * Wide arm (arm "wide"): the whole live SO pool in rank order with no ranked cutoff, then the same one-hop closure and
 * defined_term steps, under its own budget (QC1_WIDE_PACK_BUDGET by default). A pool larger than that budget fails
 * closed with pack_wide_over_budget.
 *
 * Rulings (rankRulings, set by the runner only when the rulings corpus is loaded): speakers_rulings units keyed
 * sr-<n>-<m> join the ranked pool of the ranked arm alongside the SO units, under the same rank key, and need supplied
 * signals like any pool unit; any other key shape in the rulings corpus fails closed (units_unknown_key_shape). A
 * ruling named in the question ("SR 84/2") is an explicit match. Without the flag the pool is the live SO pool only.
 * The wide arm keeps the SO pool; rulings reach it, as they reach any pack, through closure edges.
 */
import { citedSubitemText } from "./claim-appeal";
import type { VerifierUnit } from "./claim-support-verifier";
import { SR_CORPUS, SR_KEY } from "./qc1-sr-corpus";

export const QC1_PACK_BUDGET = 30_000;
/** Default budget of the wide arm: the live pool (about 64.5K estimated tokens on units v2) plus closure and leaves. */
export const QC1_WIDE_PACK_BUDGET = 100_000;
export type PackArm = "ranked" | "wide";
export type PackFill = "legacy" | "reserve";

export type PackUnit = VerifierUnit & { revoked: boolean; path: string[] };
/** Per-unit planner-off ranking signals for one question. */
export type RankSignals = { lexicalFit: number; routeFit: number; flags: number; dvd_match: number; searchRank: number };
export type EdgeRow = {
  src: string; dst: string; type: string; anchor: string; dstAnchor: string; evidence: string; confidence: string; status: string; flags: string[];
  /** Pins already resolved by joinIdsEvidence (each with the pin as written). Absent: resolve from evidence in order. */
  pins?: Array<{ pin: string | null; raw: string | null }>;
  /** An ids-file edge with no evidence row: the pin is unknown, so the target is read whole and marked xref_unread. */
  idsOnly?: boolean;
};
export type PackEntry = {
  key: string;
  role: "ranked" | "closure" | "defined_term";
  rank: number | null;
  tokens: number;
  via: { src: string; type: string } | null;
  flags: string[];
};
export type PackResult = {
  units: VerifierUnit[];
  entries: PackEntry[];
  tokens: number;
  budget: number;
  skipped: Record<string, number>;
};

const HEADER_V1 = ["src_key", "dst_key", "type", "anchor", "evidence", "confidence", "status"];
const HEADER_V2 = ["src_key", "dst_key", "type", "anchor", "dst_anchor", "evidence", "confidence", "status", "flags"];
/** The ids file: one row per (src, dst, type), resolved edges only; defined_term rows list their entry ranges. */
const HEADER_IDS = ["src_key", "dst_key", "type", "flags"];
const IDS_FLAGS = new Set(["low_precision", "scope_expansion", "dst_has_revoked_leaf", "src_has_revoked_leaf"]);
const RANGE = /^\d+(?:-\d+)?$/;
/** Subject-to types after the split; the unsplit draft type is refused. */
export const SUBJECT_TO_TYPES = new Set(["overridden_by", "qualified_by"]);
const REVOKED_HEADING = /\brevoked\b/i;

/**
 * Fail closed when Standing Orders units carry no revoked marker at all: a revoked read of 0 would silently widen the
 * pool to every unit, revoked ones included.
 */
export function requireRevokedMarker(units: readonly PackUnit[]): void {
  const corpus = units.filter((unit) => unit.documentCorpus === "standing_orders");
  if (corpus.length > 0 && !corpus.some((unit) => unit.revoked)) throw new Error("units_revoked_marker_missing");
}
const TYPE_PRIORITY = (type: string) => (type === "overridden_by" ? 0 : type === "qualified_by" ? 1 : 2);

/**
 * Units from a JSON value: a pack file ({ sections: [...] }, snake case) or an array of camel or snake rows. A unit is
 * revoked when metadata.revokedHeading or row.revoked is true, or when its heading says revoked, so the exclusion does
 * not depend on which shape the file uses.
 */
export function loadUnits(value: unknown): PackUnit[] {
  const record = value as { sections?: unknown; units?: unknown } | null;
  const rows = Array.isArray(value) ? value : (record?.units ?? record?.sections);
  if (!Array.isArray(rows)) throw new Error("units_unreadable");
  return rows.map((raw) => {
    const row = raw as Record<string, unknown>;
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const sectionId = String(row.sectionId ?? row.section_key ?? "");
    const citationLabel = String(row.citationLabel ?? row.citation_label ?? "");
    const type = String(row.section_type ?? "");
    const documentCorpus = String(row.documentCorpus ?? row.document_corpus ?? (type === "standing_order" || type.startsWith("appendix") ? "standing_orders" : ""));
    if (!sectionId || !citationLabel) throw new Error("units_row_unreadable");
    return {
      sectionId, citationLabel, documentCorpus,
      heading: row.heading === null || row.heading === undefined ? null : String(row.heading),
      sectionContent: String(row.sectionContent ?? row.content ?? ""),
      revoked: meta.revokedHeading === true || row.revoked === true || REVOKED_HEADING.test(String(row.heading ?? "")),
      path: Array.isArray(row.path) ? row.path.map(String) : [],
    };
  });
}

/**
 * Edges TSV, by header: the 7-column form or the v2 9-column form. The ids file is never edges: its header stops the
 * parse with edges_is_ids_file (read it with parseIds). Any other header fails closed.
 */
export function parseEdges(tsv: string): EdgeRow[] {
  const lines = String(tsv ?? "").split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length === 0) throw new Error("edges_empty");
  const header = lines[0].split("\t");
  if (header.join("\t") === HEADER_IDS.join("\t")) throw new Error("edges_is_ids_file");
  const v2 = header.join("\t") === HEADER_V2.join("\t");
  if (!v2 && header.join("\t") !== HEADER_V1.join("\t")) throw new Error("edges_header");
  return lines.slice(1).map((line) => {
    const cells = line.split("\t");
    if (cells.length !== header.length) throw new Error("edges_row_width");
    const cell = (name: string) => cells[header.indexOf(name)] ?? "";
    const status = cell("status");
    const flags = v2 ? cell("flags").split(";").map((flag) => flag.trim()).filter((flag) => flag && flag !== "-") : [];
    if (!v2) {
      for (const token of status.split(/[;:,\s]+/)) if (["revoked", "low_precision", "draft", "xref_unread", "scope_expansion"].includes(token)) flags.push(token);
    }
    return {
      src: cell("src_key"), dst: cell("dst_key"), type: cell("type"), anchor: cell("anchor"), dstAnchor: v2 ? cell("dst_anchor") : "null",
      evidence: cell("evidence"), confidence: cell("confidence"), status, flags,
    };
  });
}

/** The ids file (src_key, dst_key, type, flags): closure ids and flags only. Any other header fails closed. */
export function parseIds(tsv: string): EdgeRow[] {
  const lines = String(tsv ?? "").split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length === 0) throw new Error("ids_empty");
  if (lines[0] !== HEADER_IDS.join("\t")) throw new Error("ids_header");
  return parseIdsRows(lines.slice(1));
}

/**
 * Ids-file rows. A defined_term row becomes one edge per entry range: entries=... plain, lp_entries=... low precision
 * (the row-level low_precision flag is an aggregate and is not copied). Unknown flags or a defined_term row with no
 * entries fail closed.
 */
function parseIdsRows(lines: readonly string[]): EdgeRow[] {
  const out: EdgeRow[] = [];
  for (const line of lines) {
    const cells = line.split("\t");
    if (cells.length !== HEADER_IDS.length) throw new Error("edges_row_width");
    const [src, dst, type, rawFlags] = cells;
    const flags: string[] = [];
    const entries: Array<{ range: string; low: boolean }> = [];
    for (const token of rawFlags.split(";").map((flag) => flag.trim()).filter((flag) => flag && flag !== "-")) {
      const listed = /^(entries|lp_entries)=(.+)$/.exec(token);
      if (listed) {
        for (const range of listed[2].split(",")) {
          if (!RANGE.test(range)) throw new Error("edges_ids_entries");
          entries.push({ range, low: listed[1] === "lp_entries" });
        }
      } else if (IDS_FLAGS.has(token)) {
        flags.push(token);
      } else {
        throw new Error("edges_ids_flag");
      }
    }
    const base = { src, dst, type, anchor: "null", evidence: "", confidence: "ids", status: "resolved", idsOnly: true };
    if (type === "defined_term") {
      if (entries.length === 0) throw new Error("edges_ids_entries");
      for (const entry of entries) {
        out.push({ ...base, dstAnchor: entry.range, flags: [...flags.filter((flag) => flag !== "low_precision"), ...(entry.low ? ["low_precision"] : [])] });
      }
    } else {
      if (entries.length > 0) throw new Error("edges_ids_entries");
      out.push({ ...base, dstAnchor: "null", flags });
    }
  }
  return out;
}

const PIN_SUFFIX = /:((?:\([0-9A-Za-z]+\))+)$/;

/**
 * Join the ids file (the edge set) with the full edges file (the evidence). The ids file decides which edges exist;
 * the edges file supplies pins and term names only. Pins are resolved over the full edges file in its own order per
 * source, so a continuation pin resolves against the pin before it even when that edge is not in the ids file.
 * An ids edge with no evidence row keeps idsOnly (whole unit, xref_unread). Matching evidence rows that are all
 * unresolved or dropped carry their status, so the edge is refused. Flags are the union of both files.
 */
export function joinIdsEvidence(ids: readonly EdgeRow[], evidence: readonly EdgeRow[]): EdgeRow[] {
  const resolvedPins = new Map<EdgeRow, { pin: string | null; raw: string | null }>();
  const previous = new Map<string, string | null>();
  for (const edge of evidence) {
    const raw = PIN_SUFFIX.exec(edge.evidence)?.[1] ?? null;
    const pin = resolveEvidencePin(edge.evidence, previous.get(edge.src) ?? null);
    if (raw) previous.set(edge.src, pin);
    resolvedPins.set(edge, { pin, raw });
  }
  const byKey = new Map<string, EdgeRow[]>();
  for (const edge of evidence) {
    const key = `${edge.src}\t${edge.dst}\t${edge.type}`;
    byKey.set(key, [...(byKey.get(key) ?? []), edge]);
  }
  return ids.map((edge) => {
    const matches = byKey.get(`${edge.src}\t${edge.dst}\t${edge.type}`) ?? [];
    if (edge.type === "defined_term") {
      const named = matches.find((match) => match.dstAnchor === edge.dstAnchor && match.status === "resolved");
      return named ? { ...edge, evidence: named.evidence, idsOnly: false } : edge;
    }
    if (matches.length === 0) return edge;
    const resolved = matches.filter((match) => match.status === "resolved");
    if (resolved.length === 0) return { ...edge, status: matches[0].status, idsOnly: false };
    const flags = [...new Set([...edge.flags, ...resolved.flatMap((match) => match.flags)])];
    return { ...edge, anchor: resolved[0].anchor, evidence: resolved[0].evidence, confidence: resolved[0].confidence, flags, idsOnly: false,
      pins: resolved.map((match) => resolvedPins.get(match) ?? { pin: null, raw: null }) };
  });
}

export function estimateTokens(text: string): number {
  return Math.ceil(String(text ?? "").length / 4);
}

function unitTokens(unit: VerifierUnit): number {
  return estimateTokens(`${unit.sectionId} | ${unit.citationLabel} | ${unit.heading ?? ""}\n${unit.sectionContent}`) + 1;
}

/** Standing Order unit keys: so-<n>, or so-<n> with one or two lower-case letters (lettered SOs such as so-14a). */
export const SO_KEY = /^so-(\d+)([a-z]{0,2})$/;
/** Known non-SO key prefix in the Standing Orders corpus (appendix units); excluded from the pool. */
const NON_SO_KEY = /^appendix-[a-z0-9-]+$/;

/** The rank pool: live SO units by key. Fails closed on a Standing Orders key of unknown shape. */
export function poolUnits(units: readonly PackUnit[]): PackUnit[] {
  const pool: PackUnit[] = [];
  for (const unit of units) {
    if (unit.documentCorpus !== "standing_orders") continue;
    if (SO_KEY.test(unit.sectionId)) {
      if (!unit.revoked) pool.push(unit);
    } else if (!NON_SO_KEY.test(unit.sectionId)) {
      throw new Error("units_unknown_key_shape");
    }
  }
  return pool;
}

/**
 * Ruling units for the ranked pool when the rulings corpus is loaded: every ruling keyed sr-<n>-<m>. Any other key
 * shape in the rulings corpus fails closed (units_unknown_key_shape).
 */
export function rulingPool(units: readonly PackUnit[]): PackUnit[] {
  const pool: PackUnit[] = [];
  for (const unit of units) {
    if (unit.documentCorpus !== SR_CORPUS) continue;
    if (!SR_KEY.test(unit.sectionId)) throw new Error("units_unknown_key_shape");
    if (!unit.revoked) pool.push(unit);
  }
  return pool;
}

/** Keys named in the question ("SO 14A", "Standing Order 14a"), as unit keys so-14a; rulings ("SR 84/2") as sr-84-2. */
function explicitKeys(question: string): Set<string> {
  const out = new Set<string>();
  for (const match of String(question ?? "").matchAll(/\b(?:SO|Standing\s+Orders?)\s+(\d+[A-Z]{0,2})\b/gi)) out.add(`so-${match[1].toLowerCase()}`);
  for (const match of String(question ?? "").matchAll(/\b(?:SR|Speakers?[\u0027\u2019]?s?\s+Rulings?)\s+(\d{1,3})\/(\d{1,2})\b/gi)) out.add(`sr-${match[1]}-${match[2]}`);
  return out;
}

export type RankedUnit = { unit: PackUnit; explicit: number } & RankSignals;
/**
 * K1 (default): explicit SO match, lexicalFit, routeFit, flags, dvd_match, searchRank, sectionId.
 * K2: flags first, then lexicalFit, routeFit, searchRank (the max rank), sectionId; no explicit match or dvd_match step.
 */
export type RankKey = "K1" | "K2";
const EPS = 1e-9;
const bySectionId = (a: RankedUnit, b: RankedUnit) => (a.unit.sectionId < b.unit.sectionId ? -1 : a.unit.sectionId > b.unit.sectionId ? 1 : 0);
function compareK1(a: RankedUnit, b: RankedUnit): number {
  if (a.explicit !== b.explicit) return b.explicit - a.explicit;
  if (Math.abs(b.lexicalFit - a.lexicalFit) > EPS) return b.lexicalFit - a.lexicalFit;
  if (Math.abs(b.routeFit - a.routeFit) > EPS) return b.routeFit - a.routeFit;
  if (a.flags !== b.flags) return b.flags - a.flags;
  if (a.dvd_match !== b.dvd_match) return b.dvd_match - a.dvd_match;
  if (a.searchRank !== b.searchRank) return b.searchRank - a.searchRank;
  return bySectionId(a, b);
}
function compareK2(a: RankedUnit, b: RankedUnit): number {
  if (a.flags !== b.flags) return b.flags - a.flags;
  if (Math.abs(b.lexicalFit - a.lexicalFit) > EPS) return b.lexicalFit - a.lexicalFit;
  if (Math.abs(b.routeFit - a.routeFit) > EPS) return b.routeFit - a.routeFit;
  if (a.searchRank !== b.searchRank) return b.searchRank - a.searchRank;
  return bySectionId(a, b);
}

/**
 * Rank the SO pool (plus the ruling units when options.rulings is set) by the planner-off key over supplied signals.
 * Missing signals throw rank_signals_missing.
 */
export function rankPool(question: string, units: readonly PackUnit[], signals: ReadonlyMap<string, RankSignals>, key: RankKey = "K1", options: { rulings?: boolean } = {}): RankedUnit[] {
  if (key !== "K1" && key !== "K2") throw new Error("rank_key_unknown");
  requireRevokedMarker(units);
  const pool = options.rulings === true ? [...poolUnits(units), ...rulingPool(units)] : poolUnits(units);
  const asked = explicitKeys(question);
  const ranked = pool.map((unit) => {
    const signal = signals.get(unit.sectionId);
    if (!signal || ![signal.lexicalFit, signal.routeFit, signal.flags, signal.searchRank].every(Number.isFinite) ||
        (signal.dvd_match !== 0 && signal.dvd_match !== 1)) throw new Error("rank_signals_missing");
    return { unit, explicit: asked.has(unit.sectionId) ? 1 : 0, ...signal };
  });
  return ranked.sort(key === "K2" ? compareK2 : compareK1);
}

export type EdgeOptions = { includeLowPrecision?: boolean };

/** Why an edge is not usable for closure, or null. Fail closed on anything unresolved, revoked or unsplit. */
export function edgeRejection(edge: EdgeRow, units: ReadonlyMap<string, PackUnit>, options: EdgeOptions = {}): string | null {
  if (!edge.dst || edge.dst === "null") return "edge_unresolved";
  if (edge.type === "subject_to") return "edge_type_unsplit";
  if (edge.status.startsWith("dropped") || edge.flags.includes("revoked_target") || edge.flags.includes("revoked")) return "edge_revoked";
  if (edge.status !== "resolved" && edge.status !== "accepted") return "edge_status";
  if (edge.flags.includes("draft")) return "edge_draft";
  if (edge.flags.includes("xref_unread")) return "edge_xref_unread";
  if (edge.flags.includes("low_precision") && !options.includeLowPrecision) return "edge_low_precision";
  if (edge.type === "scope_expansion" || edge.flags.includes("scope_expansion")) return "edge_scope_expansion_carrier_words_kept";
  const target = units.get(edge.dst);
  if (!target) return "edge_target_missing";
  if (target.revoked) return "edge_target_revoked_marker";
  return null;
}

/** Pin named in the edge evidence (":(1A)" suffix), resolved against the preceding pin when it is a continuation. */
export function resolveEvidencePin(evidence: string, previousPin: string | null): string | null {
  const match = /:((?:\([0-9A-Za-z]+\))+)$/.exec(evidence);
  if (!match) return null;
  const pin = match[1];
  if (/^\([a-z]{1,2}\)|^\([ivx]+\)/.test(pin) && previousPin && /^\([0-9]+[A-Z]*\)/.test(previousPin)) {
    return `${previousPin.match(/^\([0-9]+[A-Z]*\)/)?.[0] ?? ""}${pin}`;
  }
  return pin;
}

function definedEntry(edge: EdgeRow, target: PackUnit): VerifierUnit | null {
  const lines = target.sectionContent.split("\n").map((line) => line.trim()).filter(Boolean);
  const range = /^(\d+)(?:-(\d+))?$/.exec(edge.dstAnchor);
  if (!range) return null;
  const from = Number(range[1]);
  const to = Number(range[2] ?? range[1]);
  if (from > to || to >= lines.length) return null;
  return {
    sectionId: `${target.sectionId}#${from}-${to}`, citationLabel: target.citationLabel, documentCorpus: target.documentCorpus,
    heading: target.heading, sectionContent: lines.slice(from, to + 1).join("\n"),
  };
}

/** Term named by the first line of a defined_term entry ("X means ..."), for ids-file edges with no term name. */
function definedTermOf(edge: EdgeRow, target: PackUnit | undefined): string {
  if (!target) return "";
  const lines = target.sectionContent.split("\n").map((line) => line.trim()).filter(Boolean);
  const from = Number(/^(\d+)/.exec(edge.dstAnchor)?.[1] ?? NaN);
  const line = Number.isInteger(from) ? lines[from] ?? "" : "";
  return /^(.+?)\s+(?:means|includes|has the (?:same )?meaning)\b/i.exec(line)?.[1]?.trim() ?? "";
}

function termUsed(term: string, texts: readonly string[]): boolean {
  if (!term) return false;
  const pattern = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}\\b`, "i");
  return texts.some((text) => pattern.test(text));
}

export type BuildPackInput = {
  question: string;
  units: readonly PackUnit[];
  edges: readonly EdgeRow[];
  budget?: number;
  signals: ReadonlyMap<string, RankSignals>;
  edgeOptions?: EdgeOptions;
  /** Rank key, K1 by default. */
  rankKey?: RankKey;
  /** Pack arm: "ranked" (default) or "wide" (whole pool, no ranked cutoff; budget defaults to QC1_WIDE_PACK_BUDGET). */
  arm?: PackArm;
  /** Ranked-arm fill: "legacy" (default) or "reserve" (closure and leaves reserved per ranked unit, skip-and-continue). */
  fill?: PackFill;
  /** Rulings corpus loaded: ruling units join the ranked pool of the ranked arm under the same key. Off by default. */
  rankRulings?: boolean;
};

type ClosureItem = { unit: PackUnit; edge: EdgeRow; flags: string[] };

/** One-hop closure group of a source (every usable edge type except defined_term), and its defined_term edges. */
function closureOf(sourceKey: string, input: BuildPackInput, byKey: ReadonlyMap<string, PackUnit>, isIn: (key: string) => boolean, skip: (reason: string) => void): { group: ClosureItem[]; defined: EdgeRow[] } {
  const group: ClosureItem[] = [];
  const defined: EdgeRow[] = [];
  let previousPin: string | null = null;
  for (const edge of input.edges.filter((item) => item.src === sourceKey)) {
    const rawPin: string | null = edge.pins ? null : PIN_SUFFIX.exec(edge.evidence)?.[1] ?? null;
    const pin: string | null = edge.pins ? null : resolveEvidencePin(edge.evidence, previousPin);
    if (rawPin) previousPin = pin;
    if (edge.type === "defined_term") { defined.push(edge); continue; }
    const rejection = edgeRejection(edge, byKey, input.edgeOptions);
    if (rejection) { skip(rejection); continue; }
    const target = byKey.get(edge.dst) as PackUnit;
    if (isIn(target.sectionId) || group.some((item) => item.unit.sectionId === target.sectionId)) continue;
    const flags: string[] = [];
    const unread = (resolved: string | null, written: string | null) => resolved !== null &&
      citedSubitemText(target.sectionContent, `${target.citationLabel}${resolved}`) === null &&
      (written === null || citedSubitemText(target.sectionContent, `${target.citationLabel}${written}`) === null);
    if (edge.pins ? edge.pins.some((item) => unread(item.pin, item.raw)) : edge.idsOnly ? true : unread(pin, rawPin)) flags.push("xref_unread");
    for (const marker of ["dst_has_revoked_leaf", "src_has_revoked_leaf"]) if (edge.flags.includes(marker)) flags.push(marker);
    group.push({ unit: target, edge, flags });
  }
  group.sort((a, b) => TYPE_PRIORITY(a.edge.type) - TYPE_PRIORITY(b.edge.type));
  return { group, defined };
}

/** Reserve fill for the ranked arm: each ranked unit is admitted only together with its closure group and leaves. */
function buildReservePack(input: BuildPackInput, budget: number, byKey: ReadonlyMap<string, PackUnit>): PackResult {
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
  const ranked: Array<{ unit: VerifierUnit; entry: PackEntry }> = [];
  const closure: Array<{ unit: VerifierUnit; entry: PackEntry }> = [];
  const leaves: Array<{ unit: VerifierUnit; entry: PackEntry }> = [];
  const included = new Set<string>();
  const packed: VerifierUnit[] = [];
  let tokens = 0;
  for (const [index, item] of rankPool(input.question, input.units, input.signals, input.rankKey, { rulings: input.rankRulings === true }).entries()) {
    const key = item.unit.sectionId;
    const local: Record<string, number> = {};
    const localSkip = (reason: string) => { local[reason] = (local[reason] ?? 0) + 1; };
    const self = included.has(key) ? [] : [item.unit];
    const { group, defined } = closureOf(key, input, byKey, (target) => included.has(target) || target === key, localSkip);
    const bundleLeaves: Array<{ entry: VerifierUnit; edge: EdgeRow }> = [];
    for (const edge of defined) {
      const rejection = edgeRejection({ ...edge, type: "defined_term_entry" }, byKey, input.edgeOptions);
      if (rejection) { localSkip(`defined_${rejection}`); continue; }
      const term = /^dt:(.+)$/.exec(edge.evidence)?.[1]?.replace(/_/g, " ") ?? definedTermOf(edge, byKey.get(edge.dst));
      const usedIn = [...packed, ...self, ...group.map((entry) => entry.unit)]
        .filter((unit) => unit.sectionId !== edge.dst && !unit.sectionId.startsWith(`${edge.dst}#`)).map((unit) => unit.sectionContent);
      if (!termUsed(term, usedIn)) { localSkip("defined_term_unused"); continue; }
      const entry = definedEntry(edge, byKey.get(edge.dst) as PackUnit);
      if (!entry) { localSkip("defined_term_whole_order_refused"); continue; }
      if (included.has(entry.sectionId) || bundleLeaves.some((leaf) => leaf.entry.sectionId === entry.sectionId)) continue;
      bundleLeaves.push({ entry, edge });
    }
    const cost = [...self, ...group.map((entry) => entry.unit), ...bundleLeaves.map((leaf) => leaf.entry)].reduce((sum, unit) => sum + unitTokens(unit), 0);
    if (cost === 0) continue;
    if (tokens + cost > budget) { skip("ranked_unfit_skipped"); continue; }
    for (const [reason, count] of Object.entries(local)) skipped[reason] = (skipped[reason] ?? 0) + count;
    tokens += cost;
    for (const unit of self) {
      included.add(unit.sectionId);
      packed.push(unit);
      ranked.push({ unit, entry: { key: unit.sectionId, role: "ranked", rank: index + 1, tokens: unitTokens(unit), via: null, flags: [] } });
    }
    for (const member of group) {
      included.add(member.unit.sectionId);
      packed.push(member.unit);
      closure.push({ unit: member.unit, entry: { key: member.unit.sectionId, role: "closure", rank: index + 1, tokens: unitTokens(member.unit), via: { src: key, type: member.edge.type }, flags: member.flags } });
    }
    for (const leaf of bundleLeaves) {
      included.add(leaf.entry.sectionId);
      packed.push(leaf.entry);
      leaves.push({ unit: leaf.entry, entry: { key: leaf.entry.sectionId, role: "defined_term", rank: null, tokens: unitTokens(leaf.entry), via: { src: leaf.edge.src, type: leaf.edge.type }, flags: [] } });
    }
  }
  const all = [...ranked, ...closure, ...leaves];
  return { units: all.map((item) => item.unit), entries: all.map((item) => item.entry), tokens, budget, skipped };
}

export function buildPack(input: BuildPackInput): PackResult {
  const arm = input.arm ?? "ranked";
  if (arm !== "ranked" && arm !== "wide") throw new Error("pack_arm_unknown");
  const wide = arm === "wide";
  const budget = input.budget ?? (wide ? QC1_WIDE_PACK_BUDGET : QC1_PACK_BUDGET);
  const byKey = new Map(input.units.map((unit) => [unit.sectionId, unit] as const));
  if (input.fill !== undefined && input.fill !== "legacy" && input.fill !== "reserve") throw new Error("pack_fill_unknown");
  if (!wide && input.fill === "reserve") return buildReservePack(input, budget, byKey);
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
  const entries: PackEntry[] = [];
  const units: VerifierUnit[] = [];
  const included = new Set<string>();
  let tokens = 0;
  const ranked = rankPool(input.question, input.units, input.signals, input.rankKey, { rulings: !wide && input.rankRulings === true });
  for (const [index, item] of ranked.entries()) {
    const cost = unitTokens(item.unit);
    if (!wide && tokens + cost > budget) break;
    tokens += cost;
    included.add(item.unit.sectionId);
    units.push(item.unit);
    entries.push({ key: item.unit.sectionId, role: "ranked", rank: index + 1, tokens: cost, via: null, flags: [] });
  }
  if (wide && tokens > budget) throw new Error("pack_wide_over_budget");
  const rankedIncluded = entries.filter((entry) => entry.role === "ranked");
  const definedEdges: EdgeRow[] = [];
  for (const source of rankedIncluded) {
    const group: Array<{ unit: PackUnit; edge: EdgeRow; flags: string[] }> = [];
    let previousPin: string | null = null;
    const outgoing = input.edges.filter((edge) => edge.src === source.key);
    for (const edge of outgoing) {
      const rawPin: string | null = edge.pins ? null : PIN_SUFFIX.exec(edge.evidence)?.[1] ?? null;
      const pin: string | null = edge.pins ? null : resolveEvidencePin(edge.evidence, previousPin);
      if (rawPin) previousPin = pin;
      if (edge.type === "defined_term") { definedEdges.push(edge); continue; }
      const rejection = edgeRejection(edge, byKey, input.edgeOptions);
      if (rejection) { skip(rejection); continue; }
      const target = byKey.get(edge.dst) as PackUnit;
      if (included.has(target.sectionId) || group.some((item) => item.unit.sectionId === target.sectionId)) continue;
      const flags: string[] = [];
      // Continuation pins resolve against the preceding pin; failing that, the pin as written; failing both, the
      // whole unit is kept and marked xref_unread. Closure targets are always read whole.
      const unread = (resolved: string | null, written: string | null) => resolved !== null &&
        citedSubitemText(target.sectionContent, `${target.citationLabel}${resolved}`) === null &&
        (written === null || citedSubitemText(target.sectionContent, `${target.citationLabel}${written}`) === null);
      if (edge.pins ? edge.pins.some((item) => unread(item.pin, item.raw)) : edge.idsOnly ? true : unread(pin, rawPin)) flags.push("xref_unread");
      // A revoked leaf inside a live unit does not drop the unit (the pack marker decides); the marker travels.
      for (const marker of ["dst_has_revoked_leaf", "src_has_revoked_leaf"]) if (edge.flags.includes(marker)) flags.push(marker);
      group.push({ unit: target, edge, flags });
    }
    group.sort((a, b) => TYPE_PRIORITY(a.edge.type) - TYPE_PRIORITY(b.edge.type));
    const cost = group.reduce((sum, item) => sum + unitTokens(item.unit), 0);
    if (group.length === 0) continue;
    if (tokens + cost > budget) { skip("closure_group_over_budget"); continue; }
    for (const item of group) {
      const itemCost = unitTokens(item.unit);
      tokens += itemCost;
      included.add(item.unit.sectionId);
      units.push(item.unit);
      entries.push({ key: item.unit.sectionId, role: "closure", rank: source.rank, tokens: itemCost, via: { src: source.key, type: item.edge.type }, flags: item.flags });
    }
  }
  for (const edge of definedEdges) {
    const rejection = edgeRejection({ ...edge, type: "defined_term_entry" }, byKey, input.edgeOptions);
    if (rejection) { skip(`defined_${rejection}`); continue; }
    const term = /^dt:(.+)$/.exec(edge.evidence)?.[1]?.replace(/_/g, " ") ?? definedTermOf(edge, byKey.get(edge.dst));
    const usedIn = units.filter((unit) => unit.sectionId !== edge.dst && !unit.sectionId.startsWith(`${edge.dst}#`)).map((unit) => unit.sectionContent);
    if (!termUsed(term, usedIn)) { skip("defined_term_unused"); continue; }
    const entry = definedEntry(edge, byKey.get(edge.dst) as PackUnit);
    if (!entry) { skip("defined_term_whole_order_refused"); continue; }
    if (included.has(entry.sectionId)) continue;
    const cost = unitTokens(entry);
    if (tokens + cost > budget) { skip("defined_term_over_budget"); continue; }
    tokens += cost;
    included.add(entry.sectionId);
    units.push(entry);
    entries.push({ key: entry.sectionId, role: "defined_term", rank: null, tokens: cost, via: { src: edge.src, type: edge.type }, flags: [] });
  }
  return { units, entries, tokens, budget, skipped };
}
