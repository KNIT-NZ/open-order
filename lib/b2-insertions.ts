import { applyHierarchyGuard, HIERARCHY_FALLBACK_SENTENCE, type GuardOptions } from "@/lib/guard";
import { stripModelNotes } from "@/lib/guard/model-notes";
import { rulingNumber } from "@/lib/procedural-mechanisms";
import { pointerBulletFor } from "@/lib/procedural-reasoning";
import { revokedNotesFor, softNotesFor, type SrFlag } from "@/lib/authority-instrument";
import {
  NOTE_PREFIX_PATTERN,
  NOTE_REVOKED,
  NOTE_REVOKED_NO_POINTER,
  NOTE_SOFT_AMENDED,
  SOFT_NOTES_ENABLED,
  SOFT_NOTE_PATTERN,
  fillAuthorityTemplate,
} from "@/lib/open-order/authority-strings";

const BEST = "Best authorities to inspect or cite:";
const SECTIONS = new Set([
  "Bottom line:",
  "What this means:",
  "Your options:",
  "Risks or constraints:",
  BEST,
]);

export type B2Insertion = {
  kind: "revoked_note" | "soft_note" | "pointer_bullet";
  ruling: string;
  so?: string;
  line: string;
};

type NoteAuthority = { citationLabel: string; documentCorpus: string; heading?: string | null; path?: string[] };

function rulingOf(token: string): string | null {
  return rulingNumber(token);
}

function lineCites(line: string, ruling: string): boolean {
  return [...line.matchAll(/\[([^\]]+)\]/g)].some((match) => rulingOf(match[1]) === ruling);
}

function noteFor(flag: SrFlag, ruling: string): string {
  const template = flag.kind === "revoked" ? NOTE_REVOKED : NOTE_REVOKED_NO_POINTER;
  return fillAuthorityTemplate(template, { ruling, ref: flag.ref, pointerDisplay: flag.pointerDisplay ?? "" });
}

function softLine(so: string): string {
  return fillAuthorityTemplate(NOTE_SOFT_AMENDED, { so });
}

function notesAlreadyFollow(lines: string[], index: number, noteLines: string[]): boolean {
  const following: string[] = [];
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    const line = (lines[cursor] ?? "").trim();
    if (!line) continue;
    if (NOTE_PREFIX_PATTERN.test(line) || SOFT_NOTE_PATTERN.test(line)) {
      following.push(lines[cursor] ?? "");
      continue;
    }
    break;
  }
  return noteLines.every((note) => following.includes(note));
}

function rulingsIn(lines: string[]): string[] {
  const rulings = new Set<string>();
  for (const line of lines) {
    for (const match of line.matchAll(/\[([^\]]+)\]/g)) {
      const ruling = rulingOf(match[1]);
      if (ruling) rulings.add(ruling);
    }
  }
  return [...rulings];
}

function withRevokedNotes(lines: string[], inserted: B2Insertion[]): string[] {
  const flagged = rulingsIn(lines).filter((ruling) => revokedNotesFor(ruling).length > 0);
  const noted = new Set<string>();
  const out: string[] = [];
  let section = "";
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (trimmed.endsWith(":") && trimmed.length < 80) section = SECTIONS.has(trimmed) ? trimmed : "";
    out.push(line);
    if (!section) continue;
    for (const ruling of flagged) {
      const key = `${section}:${ruling}`;
      if (noted.has(key) || !lineCites(line, ruling)) continue;
      const flags = revokedNotesFor(ruling);
      const noteLines = flags.map((flag) => noteFor(flag, ruling));
      noted.add(key);
      if (notesAlreadyFollow(lines, index, noteLines)) continue;
      for (const flag of flags) {
        const note = noteFor(flag, ruling);
        out.push(note);
        inserted.push({ kind: "revoked_note", ruling, so: flag.ref, line: note });
      }
    }
  }
  return out;
}

export function insertServerNotes(text: string, authorities: readonly NoteAuthority[]): { text: string; inserted: B2Insertion[] } {
  const inserted: B2Insertion[] = [];
  const lines = text.split("\n");
  const rulings = rulingsIn(lines);
  let next = lines;
  if (SOFT_NOTES_ENABLED) for (const ruling of rulings) {
    const notes = softNotesFor(ruling);
    if (notes.length === 0) continue;
    const authority = authorities.find((item) => rulingNumber(item.citationLabel) === ruling);
    const bullet = authority ? pointerBulletFor(authority) : `- [${ruling}]`;
    const noteLines = notes.map((note) => softLine(note.so));
    let at = next.findIndex((line) => line.trim() === bullet);
    if (at === -1) {
      if (!next.some((line) => line.trim() === BEST)) next = [...next, "", BEST];
      next = [...next, bullet];
      inserted.push({ kind: "pointer_bullet", ruling, line: bullet });
      at = next.length - 1;
    }
    const already = notesAlreadyFollow(next, at, noteLines);
    if (already) continue;
    next = [...next.slice(0, at + 1), ...noteLines, ...next.slice(at + 1)];
    for (const note of notes) {
      const line = softLine(note.so);
      inserted.push({ kind: "soft_note", ruling, so: note.so, line });
    }
  }
  next = withRevokedNotes(next, inserted);
  return { text: next.join("\n"), inserted };
}

export type ServedAnswer = { text: string; swaps: number; withheld: boolean };

/** Drop a model copy of a note, insert the real notes, then guard the draft. */
export function finishServedAnswer(
  text: string,
  authorities: readonly NoteAuthority[],
  options?: Pick<GuardOptions, "lexiconPin"> & { guardAuthorities?: readonly NoteAuthority[] },
): ServedAnswer {
  try {
    const stripped = stripModelNotes(text).text;
    const guarded = applyHierarchyGuard(insertServerNotes(stripped, authorities).text, {
      authorities: options?.guardAuthorities ?? authorities,
      lexiconPin: options?.lexiconPin,
    });
    const servedHolds = guarded.interventions.filter((item) => item.served);
    let servedText = guarded.text;
    for (const hold of [...servedHolds].sort((left, right) => right.start - left.start)) {
      const start = Math.max(0, Math.min(hold.start, servedText.length));
      const end = Math.max(start, Math.min(hold.end, servedText.length));
      const prefix = servedText.slice(0, start);
      servedText = `${prefix}${prefix.includes(HIERARCHY_FALLBACK_SENTENCE) ? "" : HIERARCHY_FALLBACK_SENTENCE}${servedText.slice(end)}`;
    }
    const swaps = guarded.interventions.filter((item) => !item.served).length + servedHolds.length;
    return { text: servedText, swaps, withheld: false };
  } catch {
    return { text: "", swaps: 0, withheld: true };
  }
}
