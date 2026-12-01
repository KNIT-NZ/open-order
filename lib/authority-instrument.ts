import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SO_CLASSES_SHA256 } from "@/lib/open-order/authority-strings";
import classesFileJson from "../data/reference/so-amended-classes-r2.json";
import soStatusFileJson from "../data/reference/so-status-2026.json";
import srRefsFileJson from "../data/reference/sr2023-so-refs.json";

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

export const SO_STATUS_2026_SHA256 = "197772c25744e70a6ee8ca78193a5512d95965b55348188eedbe84e09830459a";
export const SO2023_SHA256 = "131fa3edf4118b2fd9c950e43c7148f96227fef06b44a71a1161bcd17c8ba5e1";

type StatusFile = { generatedFrom?: { pack?: string; so2023?: string }; entries: Record<string, StatusEntry> };

export function loadVerifiedStatus(bytes: Buffer): StatusFile {
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== SO_STATUS_2026_SHA256) {
    throw new Error(`so-status-2026 sha256 ${hash} does not match ${SO_STATUS_2026_SHA256}`);
  }
  const parsed = JSON.parse(bytes.toString("utf8")) as StatusFile;
  if (parsed.generatedFrom?.so2023 !== SO2023_SHA256) {
    throw new Error(`so-status-2026 so2023 ${parsed.generatedFrom?.so2023 ?? "missing"} does not match ${SO2023_SHA256}`);
  }
  return parsed;
}

export const bundledReferenceFiles = [soStatusFileJson, srRefsFileJson, classesFileJson];

const statusTable = loadVerifiedStatus(readFileSync(fileURLToPath(new URL("../data/reference/so-status-2026.json", import.meta.url))));
const srRefs = loadVerifiedSrRefs(readFileSync(fileURLToPath(new URL("../data/reference/sr2023-so-refs.json", import.meta.url))));

export function loadVerifiedClasses(bytes: Buffer): ClassesFile {
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== SO_CLASSES_SHA256) {
    throw new Error(`classes file sha256 ${hash} does not match ${SO_CLASSES_SHA256}`);
  }
  return JSON.parse(bytes.toString("utf8")) as ClassesFile;
}

const pinnedClasses = loadVerifiedClasses(readFileSync(fileURLToPath(new URL("../data/reference/so-amended-classes-r2.json", import.meta.url))));

function classesFile(): ClassesFile {
  return pinnedClasses;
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
  const raw = srRefs.rulings[label];
  if (!raw) return undefined;
  return {
    ...raw,
    topic: raw.topic ?? raw.heading,
    headingRefs: headingRefsFor(raw),
  };
}

function parentLabel(label: string): string {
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

/** Revoked notes, including a revoked SO named inside the ruling's own citation range. */
export function revokedNotesFor(rulingLabel: string): SrFlag[] {
  return revokedFlags(rulingLabel, true);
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

export function statusEntries(): Record<string, StatusEntry> {
  return statusTable.entries;
}
