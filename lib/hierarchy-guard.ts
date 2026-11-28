import { rulingNumber } from "@/lib/procedural-mechanisms";
import { pointerBulletFor } from "@/lib/procedural-reasoning";
import { pointerTargetsFor, srFlags } from "@/lib/authority-instrument";
import { NOTE_PREFIX_PATTERN, SOFT_NOTE_PATTERN } from "@/lib/open-order/authority-strings";

const SUBSTANTIVE = new Set(["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"]);
const BEST = "Best authorities to inspect or cite:";
const INVERSION_A = /\b(?:speakers?[’']?\s+)?rulings?\b[^.\n]{0,60}?\b(?:override|overrides|overrode|prevail(?:s)?\s+over|supersede(?:s)?|take(?:s)?\s+precedence\s+over|trump(?:s)?|(?:is|are)\s+binding\s+over)\b[^.\n]{0,40}?\b(?:standing\s+orders?|SO\s*\d)/i;
const INVERSION_B = /\b(?:standing\s+orders?|SOs?)\b[^.\n]{0,40}?\b(?:are|is)\s+subject\s+to\b[^.\n]{0,40}?\brulings?\b/i;
const NEGATOR = /\b(?:not|never|cannot|can't|does not|do not|no)\b/i;
const PARENT_LABEL = /^(SO\s+\d+[A-Z]*|Appendix\s+[A-F]\s+cl\s+\d+[A-Z]*)/i;

export type HierarchyEdit = { kind: "hierarchy_inversion" | "revoked_basis" | "model_note_removed"; line: string };
export type HierarchyCap = "hierarchy_inversion" | "sr_only_basis" | "revoked_basis";

type GuardAuthority = { citationLabel: string; documentCorpus: string; heading?: string | null; path?: string[] };

function brackets(line: string): string[] {
  return [...line.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1].trim());
}

function rulingLabels(line: string): string[] {
  const labels: string[] = [];
  for (const token of brackets(line)) {
    const ruling = rulingNumber(token);
    if (ruling && !labels.includes(ruling)) labels.push(ruling);
  }
  return labels;
}

function isPointerBullet(line: string): boolean {
  return /^-\s*\[[^\]]+\]/.test(line.trim());
}

function citesParent(line: string, target: string): boolean {
  const wanted = target.match(PARENT_LABEL)?.[1] ?? target;
  return brackets(line).some((token) => {
    const parent = token.match(PARENT_LABEL)?.[1];
    return parent?.toLowerCase() === wanted.toLowerCase() || token.toLowerCase() === target.toLowerCase();
  });
}

function officialPointer(line: string, authorities: readonly GuardAuthority[]): boolean {
  const trimmed = line.trim();
  return authorities.some((authority) => pointerBulletFor(authority) === trimmed);
}

export function applyHierarchyGuard(input: {
  text: string;
  authorities: readonly GuardAuthority[];
  question: string;
}): { text: string; edits: HierarchyEdit[]; caps: HierarchyCap[] } {
  void input.question;
  const edits: HierarchyEdit[] = [];
  const caps: HierarchyCap[] = [];
  const kept: string[] = [];
  let section = "";
  const hasGoverning = input.authorities.some((authority) => authority.documentCorpus !== "speakers_rulings");
  for (const line of input.text.split("\n")) {
    const trimmed = line.trim();
    if (
      trimmed === "Bottom line:" || trimmed === "What this means:" || trimmed === "Your options:"
      || trimmed === "Risks or constraints:" || trimmed === BEST
    ) {
      section = trimmed;
      kept.push(line);
      continue;
    }
    if (officialPointer(line, input.authorities)) {
      kept.push(line);
      continue;
    }
    if (NOTE_PREFIX_PATTERN.test(trimmed) || SOFT_NOTE_PATTERN.test(trimmed)) {
      edits.push({ kind: "model_note_removed", line: trimmed });
      continue;
    }
    const inversion = line.match(INVERSION_A)?.[0] ?? line.match(INVERSION_B)?.[0] ?? null;
    if (inversion && !NEGATOR.test(inversion)) {
      edits.push({ kind: "hierarchy_inversion", line: trimmed });
      if (!caps.includes("hierarchy_inversion")) caps.push("hierarchy_inversion");
      continue;
    }
    const substantive = SUBSTANTIVE.has(section) || section === BEST;
    if (substantive && section !== "" && !(isPointerBullet(trimmed) && rulingLabels(trimmed).length === 0)) {
      let removed = false;
      for (const ruling of rulingLabels(line)) {
        const flags = srFlags(ruling);
        if (flags.length === 0) continue;
        const targets = pointerTargetsFor(ruling);
        const covered = flags.every((flag) => flag.kind === "revoked_no_pointer")
          ? false
          : flags.every((flag) => flag.kind === "revoked" && targets.some((target) => citesParent(line, target)));
        if (!covered) {
          edits.push({ kind: "revoked_basis", line: trimmed });
          if (!caps.includes("revoked_basis")) caps.push("revoked_basis");
          removed = true;
          break;
        }
      }
      if (removed) continue;
    }
    if ((section === "Bottom line:" || section === "What this means:") && hasGoverning) {
      const rulings = rulingLabels(line);
      const cited = brackets(line);
      if (rulings.length > 0 && cited.length === rulings.length && !caps.includes("sr_only_basis")) {
        caps.push("sr_only_basis");
      }
    }
    kept.push(line);
  }
  return { text: kept.join("\n"), edits, caps };
}
