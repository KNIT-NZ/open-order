import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  BADGE_REVOKED,
  BADGE_REVOKED_NO_POINTER,
  SO_CLASSES_SHA256,
  SOURCE_TYPE_APPENDIX,
  SOURCE_TYPE_SO,
  SOURCE_TYPE_SR,
  SOURCE_TYPE_SR_REVOKED,
  SOURCE_TYPE_SR_REVOKED_NO_POINTER,
  fillAuthorityTemplate,
} from "@/lib/open-order/authority-strings";

export type Instrument = "SO" | "APPENDIX" | "SR";
export const instrumentRank = { SO: 1, APPENDIX: 1, SR: 2 } as const;
export type SrFlag = {
  kind: "revoked" | "revoked_no_pointer";
  ref: string;
  pointer: string[];
  pointerDisplay: string | null;
  fromRange?: boolean;
};
export type SoftNote = { ruling: string; so: string };

type SoRef = { label: string; raw?: string; editorial?: boolean; fromRange?: boolean; fromHeading?: boolean };
type CompactRuling = {
  soRefs?: SoRef[];
  headingRefs?: SoRef[];
  appendixRefs?: SoRef[];
  linkage?: string;
  topic?: string;
  heading?: string;
};
type RulingRecord = CompactRuling;
type StatusEntry = { status: string; pointer?: string[]; pointerDisplay?: string | null; textChanged?: boolean | null };
type ClassesFile = { classes: Record<string, string>; noteFlags?: Record<string, string> };
type SrRefFile = { headings: Record<string, string[]>; rulings: Record<string, CompactRuling> };

export const SR2023_EXTRACT_SHA256 = "e9146e6f6abdb34dfb8c65692003cf9540868c0069ba3dbb4d3911b7cbf16c86";

export function loadVerifiedSrRefs(bytes: Buffer): SrRefFile {
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== SR2023_EXTRACT_SHA256) {
    throw new Error(`sr2023 extract sha256 ${hash} does not match ${SR2023_EXTRACT_SHA256}`);
  }
  return JSON.parse(bytes.toString("utf8")) as SrRefFile;
}

const referenceDir = fileURLToPath(new URL("../data/reference/", import.meta.url));
const statusTable = JSON.parse(readFileSync(`${referenceDir}so-status-2026.json`, "utf8")) as { entries: Record<string, StatusEntry> };
const srRefs = loadVerifiedSrRefs(readFileSync(`${referenceDir}sr2023-so-refs.json`));

export function loadVerifiedClasses(bytes: Buffer): ClassesFile {
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== SO_CLASSES_SHA256) {
    throw new Error(`classes file sha256 ${hash} does not match ${SO_CLASSES_SHA256}`);
  }
  return JSON.parse(bytes.toString("utf8")) as ClassesFile;
}

const pinnedClasses = loadVerifiedClasses(readFileSync(`${referenceDir}so-amended-classes-r2.json`));

let refOverlay: Record<string, RulingRecord> | null = null;
let classOverlay: ClassesFile | null = null;

export function setSrRefOverlay(value: Record<string, RulingRecord> | null): void {
  refOverlay = value;
}

export function setClassOverlay(value: ClassesFile | null): void {
  classOverlay = value;
}

function classesFile(): ClassesFile {
  return classOverlay ?? pinnedClasses;
}

function headingRefsFor(row: CompactRuling): SoRef[] {
  if (row.headingRefs) return row.headingRefs;
  if (!row.heading) return [];
  const numbers = srRefs.headings[row.heading] ?? [];
  return numbers.map((number) => ({
    label: number.startsWith("SO ") ? number : `SO ${number}`,
    raw: row.heading,
    editorial: false,
    fromRange: true,
    fromHeading: true,
  }));
}

function rulingRecord(label: string): RulingRecord | undefined {
  const overlaid = refOverlay?.[label];
  if (overlaid) return overlaid;
  const raw = srRefs.rulings[label];
  if (!raw) return undefined;
  return {
    ...raw,
    topic: raw.topic ?? raw.heading,
    headingRefs: headingRefsFor(raw),
  };
}

export function instrumentOf(authority: { documentCorpus: string; citationLabel: string }): Instrument {
  if (authority.documentCorpus === "speakers_rulings") return "SR";
  if (authority.documentCorpus === "standing_orders" && /^Appendix\s+[A-F]\b/i.test(authority.citationLabel)) return "APPENDIX";
  return "SO";
}

export function parentLabel(label: string): string {
  const standing = label.match(/^(SO\s+\d+[A-Z]*)/i);
  if (standing) return standing[1].replace(/\s+/g, " ").replace(/^so/i, "SO");
  const appendix = label.match(/^(Appendix\s+[A-F]\s+cl\s+\d+)/i);
  if (appendix) return appendix[1].replace(/\s+/g, " ");
  return label;
}

function parentNumber(label: string): string | null {
  const match = label.match(/^SO\s+(\d+[A-Z]*)/i);
  return match ? match[1] : null;
}

function statusOf(label: string): StatusEntry | undefined {
  return statusTable.entries[label] ?? statusTable.entries[parentLabel(label)];
}

function revokedFlags(rulingLabel: string, includeRanges: boolean): SrFlag[] {
  const row = rulingRecord(rulingLabel);
  if (!row) return [];
  const flags: SrFlag[] = [];
  for (const ref of row.soRefs ?? []) {
    if (!includeRanges && ref.fromRange) continue;
    const exact = statusTable.entries[ref.label] ?? statusTable.entries[parentLabel(ref.label)];
    if (!exact || exact.status !== "revoked") continue;
    const pointer = exact.pointer ?? [];
    flags.push({
      kind: pointer.length > 0 ? "revoked" : "revoked_no_pointer",
      ref: ref.label,
      pointer,
      pointerDisplay: exact.pointerDisplay ?? null,
      fromRange: ref.fromRange === true,
    });
  }
  return flags;
}

/** Explicit revoked citations. A range member does not drop the line or raise the badge. */
export function srFlags(rulingLabel: string): SrFlag[] {
  return revokedFlags(rulingLabel, false);
}

/** Revoked notes, including a revoked SO named inside the ruling's own citation range. */
export function revokedNotesFor(rulingLabel: string): SrFlag[] {
  return revokedFlags(rulingLabel, true);
}

export function pointerTargetsFor(rulingLabel: string): string[] {
  const targets = new Set<string>();
  for (const flag of srFlags(rulingLabel)) {
    for (const pointer of flag.pointer) {
      targets.add(pointer);
      targets.add(parentLabel(pointer));
    }
  }
  return [...targets];
}

function inSoftSet(number: string, file: ClassesFile): boolean {
  const klass = file.classes[number];
  if (klass === "SUBSTANTIVE") return true;
  return klass === "UNSURE" && file.noteFlags?.[number] === "soft_note";
}

export function softNotesFor(rulingLabel: string): SoftNote[] {
  const row = rulingRecord(rulingLabel);
  if (!row) return [];
  const file = classesFile();
  const sources = (row.soRefs ?? []).filter((ref) => ref.fromHeading !== true);
  const seen = new Set<string>();
  const notes: SoftNote[] = [];
  for (const ref of sources) {
    const number = parentNumber(ref.label);
    if (!number || seen.has(number) || !inSoftSet(number, file)) continue;
    const status = statusOf(ref.label);
    if (status?.status === "revoked") continue;
    seen.add(number);
    notes.push({ ruling: rulingLabel, so: `SO ${number}` });
  }
  notes.sort((a, b) => a.so.localeCompare(b.so, undefined, { numeric: true }));
  return notes;
}

export function companionLabelsFor(rulingLabel: string): string[] {
  const row = rulingRecord(rulingLabel);
  const labels = new Set(pointerTargetsFor(rulingLabel));
  for (const ref of row?.soRefs ?? []) {
    const parent = parentLabel(ref.label);
    const status = statusTable.entries[ref.label] ?? statusTable.entries[parent];
    if (status?.status === "revoked") continue;
    labels.add(parent);
  }
  return [...labels];
}

export function sourceTypeLine(authority: { documentCorpus: string; citationLabel: string }): string {
  const instrument = instrumentOf(authority);
  if (instrument === "APPENDIX") {
    const letter = authority.citationLabel.match(/Appendix\s+([A-F])/i)?.[1] ?? "";
    return fillAuthorityTemplate(SOURCE_TYPE_APPENDIX, { letter });
  }
  if (instrument === "SR") {
    const ruling = authority.citationLabel.match(/(\d{1,3}\/\d{1,2})/)?.[1] ?? authority.citationLabel;
    const extras = srFlags(ruling).map((flag) => fillAuthorityTemplate(
      flag.kind === "revoked" ? SOURCE_TYPE_SR_REVOKED : SOURCE_TYPE_SR_REVOKED_NO_POINTER,
      { ref: flag.ref, pointerDisplay: flag.pointerDisplay ?? "" },
    ));
    return `${SOURCE_TYPE_SR}${extras.join("")}`;
  }
  return SOURCE_TYPE_SO;
}

export function badgeText(flag: SrFlag): string {
  if (flag.kind === "revoked" && flag.pointerDisplay) {
    return fillAuthorityTemplate(BADGE_REVOKED, { ref: flag.ref, pointerDisplay: flag.pointerDisplay });
  }
  return fillAuthorityTemplate(BADGE_REVOKED_NO_POINTER, { ref: flag.ref });
}

export function orderAuthoritiesForPrompt<T extends { documentCorpus: string; citationLabel: string }>(items: readonly T[]): T[] {
  return items.map((item, index) => ({ item, index }))
    .sort((a, b) => instrumentRank[instrumentOf(a.item)] - instrumentRank[instrumentOf(b.item)] || a.index - b.index)
    .map((row) => row.item);
}

export function statusEntries(): Record<string, StatusEntry> {
  return statusTable.entries;
}

export function committedRulings(): Record<string, RulingRecord> {
  const resolved: Record<string, RulingRecord> = {};
  for (const label of Object.keys(srRefs.rulings)) {
    const row = rulingRecord(label);
    if (row) resolved[label] = row;
  }
  return resolved;
}
