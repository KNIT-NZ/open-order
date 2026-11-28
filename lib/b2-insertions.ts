import { pointerBulletFor } from "@/lib/procedural-reasoning";
import { softNotesFor, srFlags, type SrFlag } from "@/lib/authority-instrument";
import {
  AMENDED_NOTES_ENABLED,
  NOTE_AMENDED,
  NOTE_REVOKED,
  NOTE_REVOKED_NO_POINTER,
  NOTE_SOFT_AMENDED,
  fillAuthorityTemplate,
} from "@/lib/open-order/authority-strings";

const BEST = "Best authorities to inspect or cite:";
const SR_LABEL = /^(?:Speakers[’']\s+ruling\s+)?(\d{1,3}\/\d{1,2})$/i;

export type B2Insertion = {
  kind: "revoked_note" | "soft_note" | "pointer_bullet";
  ruling: string;
  so?: string;
  line: string;
};

type NoteAuthority = { citationLabel: string; documentCorpus: string; heading?: string | null; path?: string[] };

function rulingOf(token: string): string | null {
  return token.trim().match(SR_LABEL)?.[1] ?? null;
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

export function insertServerNotes(text: string, authorities: readonly NoteAuthority[]): { text: string; inserted: B2Insertion[] } {
  const inserted: B2Insertion[] = [];
  const lines = text.split("\n");
  const rulings = new Set<string>();
  for (const line of lines) {
    for (const match of line.matchAll(/\[([^\]]+)\]/g)) {
      const ruling = rulingOf(match[1]);
      if (ruling) rulings.add(ruling);
    }
  }
  const flagged = [...rulings].filter((ruling) => srFlags(ruling).length > 0);
  const noted = new Set<string>();
  const withRevoked: string[] = [];
  let section = "";
  for (const line of lines) {
    const trimmed = line.trim();
    if (/:$/.test(trimmed) && trimmed.length < 80) section = trimmed;
    withRevoked.push(line);
    for (const ruling of flagged) {
      const key = `${section}:${ruling}`;
      if (noted.has(key) || !lineCites(line, ruling)) continue;
      noted.add(key);
      for (const flag of srFlags(ruling)) {
        const note = noteFor(flag, ruling);
        withRevoked.push(note);
        inserted.push({ kind: "revoked_note", ruling, so: flag.ref, line: note });
      }
    }
  }
  let next = withRevoked;
  for (const ruling of rulings) {
    const notes = softNotesFor(ruling);
    if (notes.length === 0) continue;
    const authority = authorities.find((item) => item.citationLabel === ruling || item.citationLabel.endsWith(ruling));
    const bullet = authority ? pointerBulletFor(authority) : `- [${ruling}]`;
    const noteLines = notes.map((note) => softLine(note.so));
    const index = next.findIndex((line) => line.trim() === bullet);
    if (index === -1) {
      if (!next.some((line) => line.trim() === BEST)) next = [...next, "", BEST];
      next = [...next, bullet];
      inserted.push({ kind: "pointer_bullet", ruling, line: bullet });
    }
    const at = next.findIndex((line) => line.trim() === bullet);
    const already = noteLines.every((note, offset) => next[at + 1 + offset] === note);
    if (already) continue;
    next = [...next.slice(0, at + 1), ...noteLines, ...next.slice(at + 1)];
    for (const note of notes) {
      const line = softLine(note.so);
      inserted.push({ kind: "soft_note", ruling, so: note.so, line });
    }
  }
  if (AMENDED_NOTES_ENABLED) {
    void NOTE_AMENDED;
  }
  return { text: next.join("\n"), inserted };
}
