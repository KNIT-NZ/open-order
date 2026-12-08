/**
 * Speakers Rulings corpus for the offline spike, loaded at run time only. No ruling text is stored in the repository:
 * the runner reads the pinned pack bytes (by git blob id or by path), this module checks them against the repository
 * pins (SR-PACK-MANIFEST.sha256 and sr-fingerprints.json) and fails closed on any mismatch, then builds the ruling
 * units and the ruling edges in memory.
 *
 * Units: one unit per ruling, keyed sr-<n>-<m>, citation "SR n/m", corpus speakers_rulings, content verbatim (its
 * metadata.contentSha256 must verify), revoked false, path from the pack. Leaves are the trimmed non-blank lines,
 * 0-based: 0 is the ruling body, 1..n the precedent notes.
 *
 * Edges (all derived from the pinned blobs; none is stored):
 * - sr_cites, ruling to SO: in-text mentions "SO n", "SOs n and m", "Standing Order(s) n(pin)"; a list contributes each
 *   order named, a range contributes its two printed endpoints. The first pin written for a pair is kept as evidence.
 * - interpreted_by, SO to ruling: the reverse of each sr_cites row whose target is live. Default closure.
 * - redirect, ruling to SO: an sr_cites mention of a revoked SO is dropped and replaced by its pointer target(s).
 * - sr_topic, SO to ruling: every SO listed under the printed heading of the ruling, flagged scope_expansion, so it is
 *   refused by default closure. Rows into revoked SOs are dropped.
 *
 * Concordance: SO numbers in the 2023 rulings map to the current SO keys by identity, except revoked entries, which
 * redirect via the pointer recorded in the SO status file (a revoked SO with no pointer has no target).
 */
import { createHash } from "node:crypto";
import type { EdgeRow, PackUnit } from "./qc1-pack";

/** Git blob ids of the pinned inputs (read with git cat-file; never copied into the tree). */
export const SR_PACK_BLOB = "cea902a8949a2969c78cf9ce333399af17006fb9";
export const SR_STATUS_BLOB = "26b14fcfef1904329c846cc16f946ddaab73572a";
export const SR_REFS_BLOB = "054cc2ff2ee00e603a3e8d21f54b2a7ecd4cf69d";
/** sha256 of the SO status and heading-reference blobs; the pack itself is checked against the repository manifest. */
export type SrSidePins = { status: string; refs: string };
export const SR_SIDE_PINS: SrSidePins = {
  status: "197772c25744e70a6ee8ca78193a5512d95965b55348188eedbe84e09830459a",
  refs: "e9146e6f6abdb34dfb8c65692003cf9540868c0069ba3dbb4d3911b7cbf16c86",
};
export const SR_CORPUS = "speakers_rulings";
/** Ruling unit keys: sr-<n>-<m> for ruling n/m. */
export const SR_KEY = /^sr-(\d{1,3})-(\d{1,2})$/;

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

/**
 * Check the pack bytes against the repository pins: the manifest lists sr-pack.json and sr-fingerprints.json; the
 * fingerprints file must hash to its manifest entry, its packSha256 must equal the manifest pack entry, and the pack
 * bytes must hash to both. Anything else throws sr_pack_manifest_mismatch.
 */
export function assertSrPackPinned(pack: Buffer, manifestText: string, fingerprints: Buffer): { packSha256: string; rulingCount: number } {
  const entries = new Map<string, string[]>();
  for (const line of String(manifestText ?? "").split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})\s+(\S+)$/.exec(line.trim());
    if (!match) continue;
    const name = match[2].split("/").pop() as string;
    entries.set(name, [...(entries.get(name) ?? []), match[1]]);
  }
  const packPins = entries.get("sr-pack.json") ?? [];
  const fpPins = entries.get("sr-fingerprints.json") ?? [];
  if (packPins.length !== 1 || fpPins.length !== 1) throw new Error("sr_pack_manifest_mismatch");
  if (sha256(fingerprints) !== fpPins[0]) throw new Error("sr_pack_manifest_mismatch");
  let record: { packSha256?: unknown; rulingCount?: unknown };
  try {
    record = JSON.parse(fingerprints.toString("utf8"));
  } catch {
    throw new Error("sr_pack_manifest_mismatch");
  }
  if (record.packSha256 !== packPins[0] || sha256(pack) !== packPins[0]) throw new Error("sr_pack_manifest_mismatch");
  if (!Number.isInteger(record.rulingCount) || (record.rulingCount as number) <= 0) throw new Error("sr_pack_manifest_mismatch");
  return { packSha256: packPins[0], rulingCount: record.rulingCount as number };
}

/** Ruling units from the parsed pack. Every row must be a ruling with a well-formed key, label and verified content. */
export function srUnitsFromPack(value: unknown, expectedCount: number): PackUnit[] {
  const record = value as { sections?: unknown; rulingCount?: unknown } | null;
  const rows = record?.sections;
  if (!Array.isArray(rows)) throw new Error("sr_pack_unreadable");
  if (rows.length !== expectedCount || record?.rulingCount !== expectedCount) throw new Error("sr_pack_count_mismatch");
  const seen = new Set<string>();
  return rows.map((raw) => {
    const row = raw as Record<string, unknown>;
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const key = String(row.section_key ?? "");
    const label = String(row.citation_label ?? "");
    const content = row.content;
    const shape = SR_KEY.exec(key);
    if (row.section_type !== "ruling" || !shape || label !== `SR ${shape[1]}/${shape[2]}` || typeof content !== "string") throw new Error("sr_pack_row_unreadable");
    if (seen.has(key)) throw new Error("sr_pack_duplicate_key");
    seen.add(key);
    if (typeof meta.contentSha256 !== "string" || sha256(content) !== meta.contentSha256) throw new Error("sr_content_sha_mismatch");
    return {
      sectionId: key, citationLabel: label, documentCorpus: SR_CORPUS,
      heading: row.heading === null || row.heading === undefined ? null : String(row.heading),
      sectionContent: content, revoked: false, path: Array.isArray(row.path) ? row.path.map(String) : [],
    };
  });
}

/** Leaves of a ruling: trimmed non-blank lines, 0-based (0 the body, 1..n the precedent notes). */
export function srLeaves(content: string): string[] {
  return String(content ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
}

/** Unit key of an SO label as written ("SO 263A", "SO 134(5)"), pin dropped; null for anything else. */
function soUnitKey(label: string): string | null {
  const match = /^SO\s+(\d{1,3}[A-Za-z]{0,2})(?:\([0-9A-Za-z]+\))*$/.exec(label.trim());
  return match ? `so-${match[1].toLowerCase()}` : null;
}

export type SrConcordance = {
  /** Revoked whole SO units and the unit keys their pointers name (empty when the pointer names none). */
  redirects: Map<string, string[]>;
  /** Revoked entries in the status file (whole units, sub-paragraphs and appendix clauses). */
  revokedEntries: number;
  entries: number;
};

/**
 * The concordance from the SO status file: identity for every carried or new entry; a revoked whole SO unit redirects
 * to the unit keys of its pointer. Revoked sub-paragraphs and appendix clauses leave unit keys unchanged.
 */
export function srConcordance(status: unknown): SrConcordance {
  const entries = (status as { entries?: unknown } | null)?.entries;
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) throw new Error("sr_status_unreadable");
  const redirects = new Map<string, string[]>();
  let revokedEntries = 0;
  const all = Object.entries(entries as Record<string, { status?: unknown; pointer?: unknown }>);
  for (const [label, entry] of all) {
    if (entry?.status !== "revoked") continue;
    revokedEntries += 1;
    const key = /^SO\s+\d{1,3}[A-Za-z]{0,2}$/.test(label) ? soUnitKey(label) : null;
    if (!key) continue;
    const pointer = Array.isArray(entry.pointer) ? entry.pointer.map(String) : [];
    redirects.set(key, [...new Set(pointer.map(soUnitKey).filter((target): target is string => target !== null))]);
  }
  return { redirects, revokedEntries, entries: all.length };
}

/** Map an SO unit key named in a 2023 ruling to current keys: identity, or the redirect targets when revoked. */
export function concordSo(key: string, concordance: SrConcordance): { revoked: boolean; targets: string[] } {
  const redirect = concordance.redirects.get(key);
  return redirect ? { revoked: true, targets: redirect } : { revoked: false, targets: [key] };
}

const ITEM = String.raw`\d{1,3}[A-Z]{0,2}(?:\([0-9A-Za-z]{1,4}\))*`;
const MENTION = new RegExp(String.raw`\b(?:SOs?|Standing\s+Orders?)\s+(${ITEM}(?:\s*(?:,|and|or|to|[\u2013\u2014-])\s*${ITEM})*)`, "g");

/** SO mentions in ruling text, in order: one per order named (a range gives its two endpoints), with any pin written. */
export function srMentions(text: string): Array<{ so: string; pin: string }> {
  const out: Array<{ so: string; pin: string }> = [];
  for (const match of String(text ?? "").matchAll(MENTION)) {
    for (const part of match[1].split(/\s*(?:,|\band\b|\bor\b|\bto\b|[\u2013\u2014-])\s*/)) {
      const item = /^(\d{1,3}[A-Z]{0,2})((?:\([0-9A-Za-z]{1,4}\))*)$/.exec(part.trim());
      if (item) out.push({ so: `so-${item[1].toLowerCase()}`, pin: item[2] });
    }
  }
  return out;
}

export type SrEdgeCounts = {
  srCitesDerived: number; srCitesPinned: number; srCitesIntoRevoked: number; srCitesLive: number; redirect: number;
  interpretedBy: number; srTopicDerived: number; srTopicIntoRevoked: number; srTopicKept: number;
};

const edge = (src: string, dst: string, type: string, evidence: string, flags: string[] = []): EdgeRow => ({
  src, dst, type, anchor: "null", dstAnchor: "null", evidence, confidence: "derived", status: "resolved", flags,
});

/**
 * Ruling edges from the ruling units, the heading references and the concordance. Every target must be a known SO unit
 * key and every ruling must have a heading entry; anything else fails closed.
 */
export function deriveSrEdges(input: { rulings: readonly PackUnit[]; refs: unknown; concordance: SrConcordance; soKeys: ReadonlySet<string> }): { edges: EdgeRow[]; counts: SrEdgeCounts } {
  const refs = input.refs as { headings?: Record<string, unknown>; rulings?: Record<string, { heading?: unknown }> } | null;
  if (!refs?.headings || !refs.rulings) throw new Error("sr_refs_unreadable");
  const cites: EdgeRow[] = [];
  const reverse: EdgeRow[] = [];
  const redirects: EdgeRow[] = [];
  const topic: EdgeRow[] = [];
  const counts: SrEdgeCounts = { srCitesDerived: 0, srCitesPinned: 0, srCitesIntoRevoked: 0, srCitesLive: 0, redirect: 0, interpretedBy: 0, srTopicDerived: 0, srTopicIntoRevoked: 0, srTopicKept: 0 };
  const known = (key: string) => { if (!input.soKeys.has(key)) throw new Error("sr_edges_unknown_target"); };
  for (const ruling of input.rulings) {
    const shape = SR_KEY.exec(ruling.sectionId);
    if (!shape) throw new Error("sr_pack_row_unreadable");
    const pairs = new Map<string, string>();
    for (const mention of srMentions(ruling.sectionContent)) {
      known(mention.so);
      if (!pairs.has(mention.so)) pairs.set(mention.so, mention.pin);
      else if (!pairs.get(mention.so) && mention.pin) pairs.set(mention.so, mention.pin);
    }
    for (const [so, pin] of pairs) {
      counts.srCitesDerived += 1;
      if (pin) counts.srCitesPinned += 1;
      const mapped = concordSo(so, input.concordance);
      if (mapped.revoked) {
        counts.srCitesIntoRevoked += 1;
        for (const target of mapped.targets) {
          known(target);
          redirects.push(edge(ruling.sectionId, target, "redirect", `revoked:${so}`));
          counts.redirect += 1;
        }
        continue;
      }
      cites.push(edge(ruling.sectionId, so, "sr_cites", pin ? `mention:${pin}` : "mention"));
      reverse.push(edge(so, ruling.sectionId, "interpreted_by", "mention_reverse"));
      counts.srCitesLive += 1;
      counts.interpretedBy += 1;
    }
    const heading = refs.rulings[`${shape[1]}/${shape[2]}`]?.heading;
    const listed = typeof heading === "string" ? refs.headings[heading] : undefined;
    if (!Array.isArray(listed)) throw new Error("sr_refs_heading_missing");
    for (const number of listed) {
      const so = `so-${String(number).toLowerCase()}`;
      known(so);
      counts.srTopicDerived += 1;
      if (concordSo(so, input.concordance).revoked) { counts.srTopicIntoRevoked += 1; continue; }
      topic.push(edge(so, ruling.sectionId, "sr_topic", "heading", ["scope_expansion"]));
      counts.srTopicKept += 1;
    }
  }
  return { edges: [...cites, ...redirects, ...reverse, ...topic], counts };
}

export type SrCorpus = { units: PackUnit[]; edges: EdgeRow[]; counts: SrEdgeCounts; packSha256: string; concordance: SrConcordance };
export type SrPins = { manifest: string; fingerprints: Buffer; side: SrSidePins };

/**
 * Load the rulings corpus from the pinned bytes: the pack is checked against the manifest and fingerprints, the status
 * and heading files against their sha256 pins; any mismatch throws before anything is built.
 */
export function loadSrCorpus(input: { pack: Buffer; status: Buffer; refs: Buffer; soUnits: readonly PackUnit[]; pins: SrPins }): SrCorpus {
  const { packSha256, rulingCount } = assertSrPackPinned(input.pack, input.pins.manifest, input.pins.fingerprints);
  if (sha256(input.status) !== input.pins.side.status) throw new Error("sr_status_sha_mismatch");
  if (sha256(input.refs) !== input.pins.side.refs) throw new Error("sr_refs_sha_mismatch");
  const units = srUnitsFromPack(JSON.parse(input.pack.toString("utf8")), rulingCount);
  const existing = new Set(input.soUnits.map((unit) => unit.sectionId));
  if (units.some((unit) => existing.has(unit.sectionId))) throw new Error("sr_key_collision");
  const soKeys = new Set(input.soUnits.filter((unit) => unit.documentCorpus === "standing_orders").map((unit) => unit.sectionId));
  const concordance = srConcordance(JSON.parse(input.status.toString("utf8")));
  const { edges, counts } = deriveSrEdges({ rulings: units, refs: JSON.parse(input.refs.toString("utf8")), concordance, soKeys });
  return { units, edges, counts, packSha256, concordance };
}
