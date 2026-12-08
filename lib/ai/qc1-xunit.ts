/**
 * Loads the pinned unit-pair table used by the qc1 checks.
 *
 * A row says that a cited source unit (src) is governed by the general rule at gov_leaf of another unit (gov), and
 * lists the exception leaves of gov that a Bottom line asserting that general rule must carry. Structural rows map a
 * unit onto itself (sibling paragraphs). The table is a checked-in TSV beside this module, pinned by sha256: a table
 * that is missing, unparsable or off its pin fails closed, and the drafter withholds every row with verify_xunit_table.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { polarityKinds, type VerifierUnit } from "./claim-support-verifier";
import type { Qc1Draft, Qc1Item, Qc1ItemKind, VerifiedDraft } from "./qc1-drafter";
import { SO_KEY } from "./qc1-pack";
import { rowHolderCode } from "./qc1-row-holder";

export const XUNIT_TABLE_FILE = "qc1-xunit-table.tsv";
/** sha256 of the checked-in table bytes. Any edit to the table must update this pin in the same change. */
export const XUNIT_TABLE_SHA256 = "1975b9fc5197da771892231fad935abc17e987dbdee2379e9fb41336f05539fc";
export const XUNIT_TABLE_CODE = "verify_xunit_table";
export const XUNIT_HEADER = ["src_unit", "src_leaf", "gov_unit", "gov_leaf", "exception_leaves", "basis", "scope_class"] as const;

export type XunitBasis = "explicit_xref" | "lexical" | "structural";
export type XunitScope = "rules_of_debate" | "questions" | "information_on_proceedings";
const BASES: ReadonlySet<string> = new Set<XunitBasis>(["explicit_xref", "lexical", "structural"]);
const SCOPES: ReadonlySet<string> = new Set<XunitScope>(["rules_of_debate", "questions", "information_on_proceedings"]);

export type XunitRow = {
  src_unit: string;
  /** Paragraph pin of the source, or "" for the whole unit (written * in the table). */
  src_leaf: string;
  gov_unit: string;
  gov_leaf: string;
  exception_leaves: string[];
  basis: XunitBasis;
  scope_class: XunitScope;
};
export type XunitTable = { sha256: string; rows: XunitRow[] };

/** A table that may not be used. The reason is a short code, never table or source text. */
export class XunitTableError extends Error {
  readonly code = XUNIT_TABLE_CODE;
  readonly reason: string;
  constructor(reason: string) {
    super(`${XUNIT_TABLE_CODE}: ${reason}`);
    this.name = "XunitTableError";
    this.reason = reason;
  }
}

/** A paragraph pin such as (1), (3A), (2)(b) or (3)(b)(ii). */
const LEAF = /^(?:\((?:[0-9]+[A-Z]{0,2}|[a-z]{1,2}|[ivx]{1,5})\))+$/;

function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Parse table text. Strict: exact header, seven tab-separated fields, known keys, leaves, bases and scopes. */
export function parseXunitTable(text: string): XunitRow[] {
  if (text.includes("\r")) throw new XunitTableError("carriage_return");
  if (!text.endsWith("\n")) throw new XunitTableError("no_final_newline");
  const lines = text.slice(0, -1).split("\n");
  if (lines[0] !== XUNIT_HEADER.join("\t")) throw new XunitTableError("header");
  const rows: XunitRow[] = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.slice(1).entries()) {
    const fields = line.split("\t");
    const where = `line_${index + 2}`;
    if (fields.length !== XUNIT_HEADER.length) throw new XunitTableError(`${where}_fields`);
    const [src, srcLeaf, gov, govLeaf, exceptions, basis, scope] = fields;
    if (!SO_KEY.test(src) || !SO_KEY.test(gov)) throw new XunitTableError(`${where}_unit`);
    if (srcLeaf !== "*" && !LEAF.test(srcLeaf)) throw new XunitTableError(`${where}_src_leaf`);
    if (!LEAF.test(govLeaf)) throw new XunitTableError(`${where}_gov_leaf`);
    const leaves = exceptions === "-" ? [] : exceptions.split(",");
    if (leaves.some((leaf) => !LEAF.test(leaf)) || new Set(leaves).size !== leaves.length || leaves.includes(govLeaf)) throw new XunitTableError(`${where}_exception_leaves`);
    if (!BASES.has(basis)) throw new XunitTableError(`${where}_basis`);
    if (!SCOPES.has(scope)) throw new XunitTableError(`${where}_scope_class`);
    if ((basis === "structural") !== (src === gov)) throw new XunitTableError(`${where}_structural`);
    const key = `${src}\t${srcLeaf}\t${gov}`;
    if (seen.has(key)) throw new XunitTableError(`${where}_duplicate`);
    seen.add(key);
    rows.push({ src_unit: src, src_leaf: srcLeaf === "*" ? "" : srcLeaf, gov_unit: gov, gov_leaf: govLeaf, exception_leaves: leaves, basis: basis as XunitBasis, scope_class: scope as XunitScope });
  }
  if (rows.length === 0) throw new XunitTableError("empty");
  return rows;
}

/** Check table bytes against the pin, then parse. */
export function xunitTableFromBytes(bytes: Buffer | string, pin: string = XUNIT_TABLE_SHA256): XunitTable {
  const digest = sha256(bytes);
  if (digest !== pin) throw new XunitTableError("sha256_mismatch");
  return { sha256: digest, rows: parseXunitTable(Buffer.isBuffer(bytes) ? bytes.toString("utf8") : bytes) };
}

export function xunitTablePath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), XUNIT_TABLE_FILE);
}

/** Read and check the checked-in table. Throws XunitTableError when it is missing, unparsable or off its pin. */
export function loadXunitTable(read: () => Buffer = () => readFileSync(xunitTablePath())): XunitTable {
  let bytes: Buffer;
  try {
    bytes = read();
  } catch {
    throw new XunitTableError("missing");
  }
  return xunitTableFromBytes(bytes);
}

// ---------------------------------------------------------------------------------------------------------------
// Row gate: compares the served row with OTHER packed units and with sibling paragraphs of the cited unit. It runs
// only on a row the existing checks would serve, can only withhold, and never alters item verdicts or the Bottom line.

export const XUNIT_GOVERNING_UNCITED = "verify_xunit_governing_uncited";
export const XUNIT_SCOPE_OVERREACH = "verify_xunit_scope_overreach";
export const XUNIT_QUAL_DROPPED = "verify_xunit_qual_dropped";
/** Existing code for a check that could not be evaluated: the row is withheld. */
export const XUNIT_UNPARSED = "verify_unparsed";

/** Part headings whose rules govern only a forum (debate; questions and replies). Headings may only withhold. */
export const XUNIT_FORUM_PARTS: ReadonlySet<string> = new Set(["RULES OF DEBATE", "QUESTIONS TO MINISTERS AND MEMBERS"]);
const OBJECT_LEMMAS: ReadonlyArray<readonly [string, RegExp]> = [
  ["proceeding", /\bproceedings?\b/i],
  ["committee", /\bcommittees?\b/i],
  ["confidential", /\bconfidential(?:ity|ly)?\b/i],
  ["report", /\breport(?:s|ed|ing)?\b/i],
];
/** A prepositional forum limiter: in or during a debate, speech, question or reply. */
const FORUM_LIMITER = /\b(?:in|during)\s+(?:(?:a|an|the|any|that|this|their|his|her|its)\s+)?(?:[a-z]+\s+)?(?:debates?|speech(?:es)?|questions?|repl(?:y|ies))\b/i;
/** Communicate-class act verbs, inflected. */
const COMMUNICATE = /\b(?:(?:refer|disclose|divulge|reveal|publish|release|mention|discuss|talk|share|tell|leak)(?:s|es|d|ed|ing|red|ring)?|told)\b/i;
const CLAUSE_MODAL = /\b(?:may|must|shall|cannot|not)\b|\bconfidential/i;

export type XunitProposal = { src_unit: string; gov_unit: string };
export type XunitGateResult = { code: string | null; proposed: XunitProposal[] };
type ServedRef = { kind: Qc1ItemKind; index: number; unit: string; leaf: string };

/** Paragraph groups of a pin: "(2)(a)" gives ["(2)", "(a)"]; "" (whole unit) gives []. Unreadable pins throw. */
function pinGroups(pin: string): string[] {
  const value = String(pin ?? "").replace(/\s+/g, "");
  if (value === "") return [];
  const groups = value.match(/\([0-9A-Za-z]{1,6}\)/g) ?? [];
  if (groups.join("") !== value) throw new Error("pin_unparsed");
  return groups;
}

/** Two pins overlap when one is a group prefix of the other; a whole-unit pin overlaps every paragraph. */
function pinsOverlap(left: string, right: string): boolean {
  const a = pinGroups(left);
  const b = pinGroups(right);
  const n = Math.min(a.length, b.length);
  for (let index = 0; index < n; index++) if (a[index] !== b[index]) return false;
  return true;
}

function partOf(unit: VerifierUnit): string | null {
  const path = (unit as { path?: unknown }).path;
  if (!Array.isArray(path)) return null;
  const part = path.find((step): step is string => typeof step === "string" && /[A-Z]/.test(step) && step === step.toUpperCase() && !/^(?:SO|SR)\s/.test(step));
  return part ?? null;
}

function objectLemmas(text: string): Set<string> {
  return new Set(OBJECT_LEMMAS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name));
}

function unitText(unit: VerifierUnit | undefined): string {
  if (!unit || typeof unit.sectionContent !== "string" || unit.sectionContent.trim() === "") throw new Error("unit_text_missing");
  return unit.sectionContent;
}

function itemList(draft: Qc1Draft, kind: Qc1ItemKind): Qc1Item[] {
  return kind === "claim" ? draft.claims : kind === "qualification" ? draft.qualifications : draft.partials;
}

function servedRefs(draft: Qc1Draft, verified: VerifiedDraft): ServedRef[] {
  const refs: ServedRef[] = [];
  for (const verdict of verified.items.filter((item) => item.ok)) {
    const item = itemList(draft, verdict.kind)[verdict.index];
    if (!item) throw new Error("item_missing");
    refs.push({ kind: verdict.kind, index: verdict.index, unit: item.unit_id, leaf: item.leaf_id });
    if (item.second) refs.push({ kind: verdict.kind, index: verdict.index, unit: item.second.unit_id, leaf: item.second.leaf_id });
  }
  return refs;
}

/** Prohibition or confidentiality polarity: the shape of a general rule such as so-243(1) or so-115. */
function generalPolarity(text: string): boolean {
  const kinds = polarityKinds(text);
  return kinds.has("prohibition") || kinds.has("negative") || /\bconfidential/i.test(text);
}

/**
 * The cross-unit gate, in order: T1 table edge, T2 forum scope, T3 communicate-class overlap (withholds only for a
 * forum-scoped cited unit; otherwise it proposes table rows, unit keys only), then the governing exceptions. Any
 * exception, missing unit text or unreadable pin withholds with verify_unparsed.
 */
export function xunitGate(draft: Qc1Draft, verified: VerifiedDraft, pack: readonly VerifierUnit[], question: string, table: XunitTable): XunitGateResult {
  try {
    return xunitGateInner(draft, verified, pack, question, table);
  } catch {
    return { code: XUNIT_UNPARSED, proposed: [] };
  }
}

function xunitGateInner(draft: Qc1Draft, verified: VerifiedDraft, pack: readonly VerifierUnit[], question: string, table: XunitTable): XunitGateResult {
  const byKey = new Map(pack.map((unit) => [unit.sectionId, unit]));
  const refs = servedRefs(draft, verified);
  const cites = (unit: string, leaf: string) => refs.some((ref) => ref.unit === unit && pinsOverlap(ref.leaf, leaf));
  const citesSrc = (row: XunitRow) => refs.some((ref) => ref.unit === row.src_unit && (row.src_leaf === "" || pinsOverlap(ref.leaf, row.src_leaf)));
  const bottom = draft.bottom_line;

  // T1: a served item cites src, gov is packed, and gov_leaf is cited by no verified served item.
  for (const row of table.rows) {
    if (row.basis === "structural" || !byKey.has(row.gov_unit)) continue;
    if (citesSrc(row) && !cites(row.gov_unit, row.gov_leaf)) return { code: XUNIT_GOVERNING_UNCITED, proposed: [] };
  }

  // T2: a forum-scoped cited unit, no forum limiter in the Bottom line, and a packed uncited unit in another part
  // sharing at least two object lemmas with the cited unit.
  const cited = [...new Set(refs.map((ref) => ref.unit))];
  const citedSet = new Set(cited);
  const limited = FORUM_LIMITER.test(bottom);
  const forumCited = cited.filter((key) => {
    const unit = byKey.get(key);
    if (!unit) throw new Error("cited_unit_missing");
    unitText(unit);
    const part = partOf(unit);
    return part !== null && XUNIT_FORUM_PARTS.has(part);
  });
  const uncited = pack.filter((unit) => !citedSet.has(unit.sectionId));
  if (!limited) {
    for (const key of forumCited) {
      const unit = byKey.get(key) as VerifierUnit;
      const part = partOf(unit);
      const have = objectLemmas(unitText(unit));
      for (const other of uncited) {
        const otherPart = partOf(other);
        if (otherPart === null || otherPart === part || typeof other.sectionContent !== "string") continue;
        const shared = [...objectLemmas(other.sectionContent)].filter((name) => have.has(name));
        if (shared.length >= 2) return { code: XUNIT_SCOPE_OVERREACH, proposed: [] };
      }
    }
  }

  // T3: the asked act or Bottom-line verb is communicate-class, and a packed uncited unit has a modal or
  // confidentiality clause in the same class sharing an object lemma with the served text.
  const proposed: XunitProposal[] = [];
  if (COMMUNICATE.test(question) || COMMUNICATE.test(bottom)) {
    const servedText = [bottom, ...refs.filter((ref) => ref.unit === itemList(draft, ref.kind)[ref.index].unit_id).map((ref) => itemList(draft, ref.kind)[ref.index].claim)].join(" ");
    const servedLemmas = objectLemmas(servedText);
    const overlapping = uncited.filter((other) => typeof other.sectionContent === "string" && other.sectionContent.split(/(?<=[.;:])\s+|\n+/).some((clause) =>
      COMMUNICATE.test(clause) && CLAUSE_MODAL.test(clause) && [...objectLemmas(clause)].some((name) => servedLemmas.has(name))));
    if (overlapping.length > 0) {
      if (forumCited.length > 0) {
        if (!limited) return { code: XUNIT_SCOPE_OVERREACH, proposed: [] };
      } else {
        const known = new Set(table.rows.map((row) => `${row.src_unit}>${row.gov_unit}`));
        const primary = [...new Set(refs.filter((ref) => ref.unit === itemList(draft, ref.kind)[ref.index].unit_id).map((ref) => ref.unit))];
        for (const src of primary) for (const other of overlapping) {
          const key = `${src}>${other.sectionId}`;
          if (src === other.sectionId || known.has(key)) continue;
          known.add(key);
          proposed.push({ src_unit: src, gov_unit: other.sectionId });
        }
        proposed.sort((left, right) => `${left.src_unit}>${left.gov_unit}`.localeCompare(`${right.src_unit}>${right.gov_unit}`));
      }
    }
  }

  // Exceptions: a Bottom line asserting gov general rule must have every exception leaf carried by a verified served
  // qualification, unless the Bottom line itself rests on an exception of gov.
  if (generalPolarity(bottom)) {
    const support = verified.bottomLine.support ?? (verified.bottomLine.via === null ? [] : [verified.bottomLine.via]);
    const supportRefs = refs.filter((ref) => ref.kind === "claim" && support.includes(ref.index));
    for (const row of table.rows) {
      if (!byKey.has(row.gov_unit)) continue;
      const reached = cites(row.gov_unit, row.gov_leaf) || (row.basis !== "structural" && citesSrc(row));
      if (!reached) continue;
      const assertsException = supportRefs.some((ref) => ref.unit === row.gov_unit && pinGroups(ref.leaf).length > 0 && !pinsOverlap(ref.leaf, row.gov_leaf) &&
        row.exception_leaves.some((leaf) => pinsOverlap(ref.leaf, leaf)));
      if (assertsException) continue;
      const carried = (leaf: string) => refs.some((ref) => ref.kind === "qualification" && ref.unit === row.gov_unit && pinGroups(ref.leaf).length > 0 && pinsOverlap(ref.leaf, leaf));
      if (!row.exception_leaves.every(carried)) return { code: XUNIT_QUAL_DROPPED, proposed };
    }
  }

  // Holder widening, holder shift, dropped limiters and exclusivity, in that order (qc1-row-holder.ts).
  return { code: rowHolderCode(draft, verified, pack, question), proposed };
}
