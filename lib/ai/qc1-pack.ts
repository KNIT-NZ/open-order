/**
 * Spike pack builder. Pure: units and edges are passed in (the runner reads them from paths); no edge is built in.
 *
 * Rank key (planner off), in order: (1) explicit SO-number match, (2) max over obligations of planner-off lexicalFit,
 * (3) routeFit, (4) count of eligibility flags passed (a boost, never a filter), (5) search maxRank, (6) sectionId in
 * code-unit order. Pool: Standing Orders units with a plain SO number, not revoked by the pack marker.
 * Signals (2)-(5) are supplied per question by the caller (computed by a separate planner-off build); this module
 * computes only (1) and (6). A pool unit with no supplied signals stops the build (fail closed): no default ranking.
 *
 * Budget rule, in order: (1) ranked units whole, in rank order, until the next one does not fit; (2) remaining budget
 * to one-hop closure groups of the included ranked units, in rank order, every usable edge type except defined_term;
 * (3) defined_term targets only for terms that occur in included text, as individual entries, never a whole order;
 * (4) over budget: defined_term entries go first, then the lowest-ranked closure groups; a ranked unit is never
 * displaced.
 */
import { citedSubitemText } from "./claim-appeal";
import type { VerifierUnit } from "./claim-support-verifier";

export const QC1_PACK_BUDGET = 30_000;

export type PackUnit = VerifierUnit & { revoked: boolean; path: string[] };
/** Per-unit planner-off ranking signals for one question. */
export type RankSignals = { lexicalFit: number; routeFit: number; flags: number; searchRank: number };
export type EdgeRow = {
  src: string; dst: string; type: string; anchor: string; dstAnchor: string; evidence: string; confidence: string; status: string; flags: string[];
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
/** Subject-to types after the split; the unsplit draft type is refused. */
export const SUBJECT_TO_TYPES = new Set(["overridden_by", "qualified_by"]);
const TYPE_PRIORITY = (type: string) => (type === "overridden_by" ? 0 : type === "qualified_by" ? 1 : 2);

/** Units from a JSON value: a pack file ({ sections: [...] }, snake case) or an array of camel or snake rows. */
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
      revoked: meta.revokedHeading === true || row.revoked === true,
      path: Array.isArray(row.path) ? row.path.map(String) : [],
    };
  });
}

/** Edges TSV, by header: the 7-column form or the v2 9-column form. Any other header fails closed. */
export function parseEdges(tsv: string): EdgeRow[] {
  const lines = String(tsv ?? "").split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length === 0) throw new Error("edges_empty");
  const header = lines[0].split("\t");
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

export function estimateTokens(text: string): number {
  return Math.ceil(String(text ?? "").length / 4);
}

function unitTokens(unit: VerifierUnit): number {
  return estimateTokens(`${unit.sectionId} | ${unit.citationLabel} | ${unit.heading ?? ""}\n${unit.sectionContent}`) + 1;
}

const PLAIN_SO = /^SO\s+(\d+)$/;

function explicitNumbers(question: string): Set<string> {
  const out = new Set<string>();
  for (const match of String(question ?? "").matchAll(/\b(?:SO|Standing\s+Orders?)\s+(\d+[A-Z]*)\b/gi)) out.add(match[1].toUpperCase());
  return out;
}

export type RankedUnit = { unit: PackUnit; explicit: number } & RankSignals;

/** Rank the SO pool by the planner-off key over supplied signals. Missing signals throw rank_signals_missing. */
export function rankPool(question: string, units: readonly PackUnit[], signals: ReadonlyMap<string, RankSignals>): RankedUnit[] {
  const pool = units.filter((unit) => unit.documentCorpus === "standing_orders" && PLAIN_SO.test(unit.citationLabel.trim()) && !unit.revoked);
  const asked = explicitNumbers(question);
  const ranked = pool.map((unit) => {
    const signal = signals.get(unit.sectionId);
    if (!signal || ![signal.lexicalFit, signal.routeFit, signal.flags, signal.searchRank].every(Number.isFinite)) throw new Error("rank_signals_missing");
    return { unit, explicit: asked.has(String(PLAIN_SO.exec(unit.citationLabel.trim())?.[1] ?? "")) ? 1 : 0, ...signal };
  });
  return ranked.sort((a, b) => {
    if (a.explicit !== b.explicit) return b.explicit - a.explicit;
    if (Math.abs(b.lexicalFit - a.lexicalFit) > 1e-9) return b.lexicalFit - a.lexicalFit;
    if (Math.abs(b.routeFit - a.routeFit) > 1e-9) return b.routeFit - a.routeFit;
    if (a.flags !== b.flags) return b.flags - a.flags;
    if (a.searchRank !== b.searchRank) return b.searchRank - a.searchRank;
    return a.unit.sectionId < b.unit.sectionId ? -1 : a.unit.sectionId > b.unit.sectionId ? 1 : 0;
  });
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
};

export function buildPack(input: BuildPackInput): PackResult {
  const budget = input.budget ?? QC1_PACK_BUDGET;
  const byKey = new Map(input.units.map((unit) => [unit.sectionId, unit] as const));
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
  const entries: PackEntry[] = [];
  const units: VerifierUnit[] = [];
  const included = new Set<string>();
  let tokens = 0;
  const ranked = rankPool(input.question, input.units, input.signals);
  for (const [index, item] of ranked.entries()) {
    const cost = unitTokens(item.unit);
    if (tokens + cost > budget) break;
    tokens += cost;
    included.add(item.unit.sectionId);
    units.push(item.unit);
    entries.push({ key: item.unit.sectionId, role: "ranked", rank: index + 1, tokens: cost, via: null, flags: [] });
  }
  const rankedIncluded = entries.filter((entry) => entry.role === "ranked");
  const definedEdges: EdgeRow[] = [];
  for (const source of rankedIncluded) {
    const group: Array<{ unit: PackUnit; edge: EdgeRow; flags: string[] }> = [];
    let previousPin: string | null = null;
    const outgoing = input.edges.filter((edge) => edge.src === source.key);
    for (const edge of outgoing) {
      const rawPin = /:((?:\([0-9A-Za-z]+\))+)$/.exec(edge.evidence)?.[1] ?? null;
      const pin = resolveEvidencePin(edge.evidence, previousPin);
      if (rawPin) previousPin = pin;
      if (edge.type === "defined_term") { definedEdges.push(edge); continue; }
      const rejection = edgeRejection(edge, byKey, input.edgeOptions);
      if (rejection) { skip(rejection); continue; }
      const target = byKey.get(edge.dst) as PackUnit;
      if (included.has(target.sectionId) || group.some((item) => item.unit.sectionId === target.sectionId)) continue;
      const flags: string[] = [];
      // Continuation pins resolve against the preceding pin; failing that, the pin as written; failing both, the
      // whole unit is kept and marked xref_unread. Closure targets are always read whole.
      if (pin && citedSubitemText(target.sectionContent, `${target.citationLabel}${pin}`) === null &&
          (rawPin === null || citedSubitemText(target.sectionContent, `${target.citationLabel}${rawPin}`) === null)) flags.push("xref_unread");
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
    const term = /^dt:(.+)$/.exec(edge.evidence)?.[1]?.replace(/_/g, " ") ?? "";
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
