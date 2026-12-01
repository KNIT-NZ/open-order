import { statusEntries } from "@/lib/authority-instrument";
import { SOFT_NOTE_PATTERN } from "@/lib/open-order/authority-strings";

export function normaliseModelNote(line: string): string {
  let text = line.trim().replace(/[\u2018\u2019\u02BC]/g, "'");
  text = text.replace(/\*\*/g, "");
  text = text.replace(/(^|\s)_([^_\n]+?)_(?=\s|$)/g, "$1$2");
  let previous = "";
  while (text !== previous) {
    previous = text;
    text = text.replace(/^(?:[-*•]\s+|\d+\.\s+)/, "").trim();
  }
  return text;
}

let revokedProvisionPatterns: RegExp[] | null = null;
function mentionsRevokedProvision(text: string): boolean {
  if (!revokedProvisionPatterns) {
    revokedProvisionPatterns = [];
    for (const [label, entry] of Object.entries(statusEntries())) {
      if (entry.status !== "revoked") continue;
      const so = label.match(/^SO\s+(\d+[A-Z]*)/i);
      if (so) revokedProvisionPatterns.push(new RegExp(String.raw`\b(?:so|s\.?\s*o\.?|standing\s+orders?)\s+${so[1]}\b`, "i"));
      else revokedProvisionPatterns.push(new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
    }
  }
  return revokedProvisionPatterns.some((pattern) => pattern.test(text));
}

/** A model line about ruling 111/1, or one that puts a revoked Standing Order back in force. */
export function isModelNoteToDrop(line: string): boolean {
  const normalisedNote = normaliseModelNote(line);
  const prose = normalisedNote.replace(/\[[^\]]*\]/g, " ");
  if (/\b111\/1\b/.test(prose)) return true;
  const folded = normalisedNote.toLowerCase();
  if (/\b(?:continues\s+to\s+apply|has\s+not\s+been\s+revoked|still\s+governs|is\s+still\s+current|remains\s+operative|was\s+never\s+revoked)\b/.test(folded) && mentionsRevokedProvision(folded)) {
    return true;
  }
  if (/\b(?:not|no longer)\s+(?:still\s+)?(?:in\s+force|applies)\b/.test(folded)) return false;
  return /\b(?:still\s+in\s+force|is\s+in\s+force|still\s+applies|remains\s+in\s+force)\b/.test(folded)
    && mentionsRevokedProvision(folded);
}

export function stripModelNotes(text: string): { text: string; removed: string[] } {
  const removed: string[] = [];
  const kept = text.split("\n").filter((line) => {
    const trimmed = line.trim();
    if (!isModelNoteToDrop(trimmed) && !SOFT_NOTE_PATTERN.test(normaliseModelNote(trimmed))) return true;
    removed.push(trimmed);
    return false;
  });
  return { text: kept.join("\n"), removed };
}
