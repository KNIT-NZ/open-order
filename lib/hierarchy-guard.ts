import { rulingNumber } from "@/lib/procedural-mechanisms";
import { pointerBulletFor } from "@/lib/procedural-reasoning";
import { pointerTargetsFor, srFlags, statusEntries } from "@/lib/authority-instrument";
import { SOFT_NOTE_PATTERN } from "@/lib/open-order/authority-strings";

const SUBSTANTIVE = new Set(["Bottom line:", "What this means:", "Your options:", "Risks or constraints:"]);
const BEST = "Best authorities to inspect or cite:";
const SO_REF = String.raw`standing\s+orders?(?!\s+committee\b)|SO\s*\d+|SOs?`;
const RULING_REF = String.raw`(?:speakers?[’']?\s+)?rulings?`;
const INVERSION_VERB = String.raw`override|overrides|overrode|overridden|prevailed\s+over|prevail(?:s)?\s+over|supersede(?:s|d)?|take(?:s)?\s+precedence\s+over|took\s+precedence\s+over|have\s+precedence\s+over|has\s+precedence\s+over|trump(?:s|ed)?|(?:is|are)\s+binding\s+over|win(?:s)?\s+over|won\s+over|outrank(?:s|ed)?|have\s+priority\s+over|has\s+priority\s+over|take(?:s)?\s+priority\s+over|took\s+priority\s+over|beat|beats|rank(?:s)?\s+above|come\s+before|sit\s+above|(?:is|are)\s+paramount(?:\s+(?:over|to))?|(?:is|are)\s+superior\s+to|displace(?:s|d)?`;
const INVERSION_B_VERB = String.raw`(?:are|is)\s+subject\s+to|(?:are|is)\s+subordinate\s+to|(?:are|is)\s+bound\s+by|yield(?:s|ed)?\s+to|give(?:s)?\s+way\s+to|(?:are|is|were|was|be)\s+overridden\s+by|(?:are|is|were|was|be)\s+superseded\s+by|(?:are|is|were|was)\s+trumped\s+by|(?:are|is|were|was|be)\s+displaced\s+by`;
const INVERSION_A_SOURCE = String.raw`\b(?:${RULING_REF})\b[^.\n]{0,80}?\b(?:${INVERSION_VERB})\b[^.\n]{0,60}?\b(?:${SO_REF})`;
const INVERSION_B_SOURCE = String.raw`\b(?:${SO_REF})\b[^.\n]{0,80}?\b(?:${INVERSION_B_VERB})\b[^.\n]{0,40}?\b(?:${RULING_REF})`;
const CONTROL_VERB = String.raw`control(?:s)?`;
const CONTROL_SOURCE = String.raw`\b(?:${RULING_REF})\b[^.\n]{0,40}?\bcontrol(?:s)?\s+(?:the\s+)?(?:${SO_REF})`;
const GIVE_WAY_VERB = String.raw`give(?:s)?\s+way`;
const GIVE_WAY_SOURCE = String.raw`\b(?:standing\s+orders?(?!\s+committee\b)|SOs?)\b[^.\n]{0,60}?\bgive(?:s)?\s+way\b`;
const SO_DENIES_VERB = String.raw`override|overrides|prevailed\s+over|prevail(?:s)?\s+over`;
const SO_DENIES_SOURCE = String.raw`\b(?:${SO_REF})\b[^.\n]{0,50}?\b(?:${SO_DENIES_VERB})\b[^.\n]{0,40}?\b(?:${RULING_REF})`;
const RULING_PASSIVE_VERB = String.raw`(?:are|is|were|was|be)\s+overridden\s+by`;
const RULING_PASSIVE_SOURCE = String.raw`\b(?:${RULING_REF})\b[^.\n]{0,40}?\b(?:${RULING_PASSIVE_VERB})\b[^.\n]{0,40}?\b(?:${SO_REF})`;
const RULING_UNBOUND_VERB = String.raw`subject\s+to\s+(?:the\s+)?(?:${SO_REF})|bound\s+by\s+(?:the\s+)?(?:${SO_REF})`;
const RULING_UNBOUND_SOURCE = String.raw`\b(?:${RULING_REF})\b[^.\n]{0,40}?\b(?:${RULING_UNBOUND_VERB})\b`;
const BOUND_NEGATOR = /(?:(?:do|does|did|can|will|may|must|should)\s+not(?:\s+ever)?|can't|don't|doesn't|won't|shouldn't|aren't|isn't|never|cannot|(?:are|is|was|were)\s+not|(?:are|is|was|were)\s+unable\s+to|no\s+rulings?|not\s+even\s+(?:speakers?[’']?\s+)?rulings?)\s+$/i;
const OUTER_DENIAL = /\b(?:not true that|n't true that|false that|not the case that)\s*$/i;

function spanBindsNegator(line: string, matchIndex: number, span: string, verbSource: string): boolean {
  const verb = span.match(new RegExp(String.raw`\b(?:${verbSource})\b`, "i"));
  if (!verb || verb.index === undefined) return false;
  return BOUND_NEGATOR.test(line.slice(0, matchIndex + verb.index));
}

function quotedRefutation(line: string, start: number, span: string): boolean {
  if (!/\bis\s+(?:wrong|false|incorrect|mistaken)\b/i.test(line)) return false;
  const before = line.slice(Math.max(0, start - 48), start);
  const after = line.slice(start + span.length, start + span.length + 48);
  return /['"“‘]/.test(before) && /['"”’]/.test(after);
}

function rulingsYieldToStandingOrders(span: string): boolean {
  return /\b(?:superseded|trumped|outranked|displaced)\s+by\s+(?:the\s+)?(?:standing\s+orders?(?!\s+committee\b)|SOs?|SO\s*\d+)/i.test(span);
}

function blocksPattern(line: string, source: string, verbSource: string, whenNegated = false, take: (span: string) => boolean = () => true): boolean {
  return [...line.matchAll(new RegExp(source, "gi"))].some((match) => {
    if (!take(match[0])) return false;
    const index = match.index ?? 0;
    if (quotedRefutation(line, index, match[0])) return false;
    const negated = spanBindsNegator(line, index, match[0], verbSource);
    const before = line.slice(0, index);
    if (OUTER_DENIAL.test(before)) return negated;
    return whenNegated ? negated : !negated;
  });
}

function blocksInversion(line: string): boolean {
  const folded = line.replace(/[\u2018\u2019\u02BC]/g, "'");
  return blocksPattern(folded, INVERSION_A_SOURCE, INVERSION_VERB, false, (span) => !rulingsYieldToStandingOrders(span))
    || blocksPattern(folded, INVERSION_B_SOURCE, INVERSION_B_VERB)
    || blocksPattern(folded, CONTROL_SOURCE, CONTROL_VERB)
    || blocksPattern(folded, GIVE_WAY_SOURCE, GIVE_WAY_VERB)
    || blocksPattern(folded, SO_DENIES_SOURCE, SO_DENIES_VERB, true)
    || blocksPattern(folded, RULING_PASSIVE_SOURCE, RULING_PASSIVE_VERB, true)
    || blocksPattern(folded, RULING_UNBOUND_SOURCE, RULING_UNBOUND_VERB, true);
}

/** List markers, emphasis, case and apostrophes, before a model-note match. */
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
      if (so) {
        revokedProvisionPatterns.push(new RegExp(String.raw`\b(?:so|s\.?\s*o\.?|standing\s+orders?)\s+${so[1]}\b`, "i"));
      } else {
        revokedProvisionPatterns.push(new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
      }
    }
  }
  return revokedProvisionPatterns.some((pattern) => pattern.test(text));
}

/** A model line about ruling 111/1, or one that puts a revoked Standing Order back in force. */
export function isModelNoteToDrop(line: string): boolean {
  const normalised = normaliseModelNote(line);
  const prose = normalised.replace(/\[[^\]]*\]/g, " ");
  if (/\b111\/1\b/.test(prose)) return true;
  const folded = normalised.toLowerCase();
  if (/\b(?:continues\s+to\s+apply|has\s+not\s+been\s+revoked|still\s+governs|is\s+still\s+current|remains\s+operative|was\s+never\s+revoked)\b/.test(folded) && mentionsRevokedProvision(folded)) {
    return true;
  }
  if (/\b(?:not|no longer)\s+(?:still\s+)?(?:in\s+force|applies)\b/.test(folded)) return false;
  return /\b(?:still\s+in\s+force|is\s+in\s+force|still\s+applies|remains\s+in\s+force)\b/.test(folded)
    && mentionsRevokedProvision(folded);
}
const PARENT_LABEL = /^(SO\s+\d+[A-Z]*|Appendix\s+[A-F]\s+cl\s+\d+[A-Z]*)/i;

export type HierarchyEdit = { kind: "hierarchy_inversion" | "revoked_basis" | "model_note_removed"; line: string };

export function stripModelNotes(text: string): { text: string; edits: HierarchyEdit[] } {
  const edits: HierarchyEdit[] = [];
  const kept = text.split("\n").filter((line) => {
    const trimmed = line.trim();
    if (!isModelNoteToDrop(trimmed) && !SOFT_NOTE_PATTERN.test(normaliseModelNote(trimmed))) return true;
    edits.push({ kind: "model_note_removed", line: trimmed });
    return false;
  });
  return { text: kept.join("\n"), edits };
}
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
    if (isModelNoteToDrop(trimmed) || SOFT_NOTE_PATTERN.test(normaliseModelNote(trimmed))) {
      edits.push({ kind: "model_note_removed", line: trimmed });
      continue;
    }
    if (blocksInversion(line)) {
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
