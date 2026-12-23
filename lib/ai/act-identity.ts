import { CLOSED_CLASS } from "@/lib/closed-class.js";
import inventoryData from "@/lib/ai/procedural-act-inventory.json";
import provisions from "@/lib/ai/operative-provision-data.json";

type AskedAct = { verb?: string | null; action?: string | null; object?: string | null };

/**
 * One procedural act. act_id is assigned. It is not built from a verb or an object spelling.
 * terms are the phrases that name that act.
 */
export type ProceduralAct = {
  act_id: string;
  terms: readonly string[];
  /** The broader inventory act this act is a kind of, when one is authored. */
  containing_act?: string;
};

export type Deontic = "must" | "must_not" | "may" | "may_not" | "nothing_requires" | "is" | "is_not";

export type OperativeProvision = {
  act_id: string;
  deontic: Deontic;
};

export type ProvisionCarrier = {
  sectionId?: string;
  sectionKey?: string;
  citationLabel?: string;
  sectionContent?: string | null;
  operativeProvisions?: readonly { act_id: string; deontic: string }[] | null;
};

const INVENTORY = inventoryData as ProceduralAct[];
const STORED = provisions as Record<string, OperativeProvision[]>;

/** Verbs whose infinitive ends in e, so the past drops that e. Used only to match a stored term. */
const E_FINAL = new Set([
  "move", "name", "state", "note", "close", "use", "require", "notice", "revoke", "include",
  "provide", "decide", "vote", "divide", "continue", "determine", "propose", "oppose",
  "prescribe", "approve", "observe", "declare", "become", "revise", "debate", "introduce",
  "conclude", "receive", "agree", "resume", "recognise", "recognize", "raise", "serve",
  "cause", "change", "exercise", "convene", "entitle", "leave", "require", "authorise", "authorize", "issue",
  "nominate", "contribute", "circulate", "authenticate", "involve", "create", "relate",
  "allocate", "disclose", "postpone", "exclude", "damage", "lodge", "discharge", "house",
]);

const IRREGULAR: Record<string, string> = {
  made: "make", held: "hold", left: "leave", given: "give", gave: "give", taken: "take", took: "take",
  sat: "sit", sits: "sit", laid: "lay", lay: "lie", found: "find", kept: "keep", meant: "mean", sent: "send",
  built: "build", felt: "feel", heard: "hear", lost: "lose", told: "tell", paid: "pay", said: "say",
  met: "meet", led: "lead", done: "do", seen: "see", known: "know", shown: "show", written: "write",
  spoke: "speak", spoken: "speak", began: "begin", begun: "begin", became: "become", came: "come",
  ran: "run", sought: "seek", taught: "teach", thought: "think", brought: "bring", caught: "catch",
  bought: "buy", stood: "stand", understood: "understand", withdrawn: "withdraw",
};

export function verbLemma(word: string): string {
  let value = word.toLowerCase().replace(/[^a-z]/g, "");
  if (IRREGULAR[value]) return IRREGULAR[value];
  if (value.endsWith("wn") && value.length > 5) value = value.slice(0, -1);
  let stripped = false;
  if (value.endsWith("ies") && value.length > 4) value = `${value.slice(0, -3)}y`;
  else if (value.endsWith("ied") && value.length > 4) value = `${value.slice(0, -3)}y`;
  else if (value.endsWith("ing") && value.length > 5) {
    value = value.slice(0, -3);
    stripped = true;
  } else if (value.endsWith("ed") && value.length > 4) {
    value = value.slice(0, -2);
    stripped = true;
  } else if (/(?:ches|shes|ses|xes|zes|ces)$/.test(value) && value.length > 4) {
    value = value.slice(0, -2);
  } else if (value.endsWith("s") && !value.endsWith("ss") && value.length > 4) {
    const minusS = value.slice(0, -1);
    const doubledS = minusS.endsWith("e") && minusS.at(-2) === "s" && minusS.at(-3) === "s";
    value = doubledS ? value.slice(0, -2) : minusS;
  }
  if (stripped) {
    const doubled = value.length > 3 ? value.at(-1) : "";
    if (doubled && doubled === value.at(-2) && !"aeioul".includes(doubled)) value = value.slice(0, -1);
  }
  if (E_FINAL.has(`${value}e`)) value = `${value}e`;
  return value;
}

function lemmas(text: string): string[] {
  const out: string[] = [];
  const words = String(text ?? "").toLowerCase().replace(/['’]/g, "").split(/[^a-z]+/).filter((word) => word.length > 0);
  words.forEach((raw, index) => {
    if (raw === "be") {
      out.push("be");
      return;
    }
    if (raw.length < 3 || CLOSED_CLASS.has(raw)) return;
    const lemma = verbLemma(raw);
    if (lemma.length >= 3 && !CLOSED_CLASS.has(lemma)) out.push(lemma);
  });
  return out;
}

const CONTAINING = new Map<string, string>();
for (const entry of INVENTORY) {
  if (entry.containing_act) CONTAINING.set(entry.act_id, entry.containing_act);
}

type ActHit = { id: string; score: number; lemmas: readonly string[] };

function actHits(phrase: string): ActHit[] {
  const words = new Set(lemmas(phrase));
  if (words.size === 0) return [];
  const found: ActHit[] = [];
  for (const entry of INVENTORY) {
    let best: ActHit | null = null;
    for (const term of entry.terms) {
      const termWords = lemmas(term);
      if (termWords.length < 1 || !termWords.every((word) => words.has(word))) continue;
      if (!best || termWords.length > best.score) best = { id: entry.act_id, score: termWords.length, lemmas: termWords };
    }
    if (best) found.push(best);
  }
  return found;
}

/** A stored act is a kind of a broader act when the authored relation says so. Downward only. */
function isKindOf(kind: string, broader: string): boolean {
  const seen = new Set<string>();
  let current = CONTAINING.get(kind);
  while (current && !seen.has(current)) {
    if (current === broader) return true;
    seen.add(current);
    current = CONTAINING.get(current);
  }
  return false;
}

const CIRCUMSTANCE = /^(if|when|while|where|after|before|during|once)\b([^,]*),\s*(.+)$/i;
const CIRCUMSTANCE_MARKER = /\b(?:if|when|while|where|after|before|during|once|to avoid)\b/gi;

const ASKING_AFTER_COMMA = /,\s*((?:does|do|did|is|are|was|were|may|might|must|can|could|should|shall|will|would|has|have|had)\b.+)$/i;

/** The clause that asks the question, when a leading circumstance leaves that clause after a comma. */
function askingClause(question: string): string | null {
  const found = question.match(ASKING_AFTER_COMMA);
  const clause = found?.[1]?.trim();
  return clause && clause.length < question.length ? clause : null;
}

function circumstanceSplits(question: string): Array<{ main: string; circumstance: string }> {
  const splits: Array<{ main: string; circumstance: string }> = [];
  const leading = question.match(CIRCUMSTANCE);
  if (leading?.[3]) splits.push({ circumstance: question.slice(0, question.length - leading[3].length), main: leading[3] });
  for (const marker of question.matchAll(CIRCUMSTANCE_MARKER)) {
    const index = marker.index ?? 0;
    if (index === 0) continue;
    const main = question.slice(0, index).trim();
    const circumstance = question.slice(index).trim();
    if (main && circumstance) splits.push({ main, circumstance });
  }
  return splits;
}

function chooseAct(candidates: readonly ActHit[]): string | null {
  const present = new Set(candidates.map((hit) => hit.id));
  const narrowed = candidates.filter((hit) => !candidates.some((other) => other.id !== hit.id && present.has(other.id) && isKindOf(other.id, hit.id)));
  let best: ActHit | null = null;
  for (const hit of narrowed) if (!best || hit.score > best.score) best = hit;
  return best?.id ?? null;
}

/**
 * The inventory act named by a phrase. A term that occurs only in a circumstance
 * or a condition does not decide the act when the rest of the phrase names one.
 * A named kind of a broader act is that kind. The broader act is used when the
 * phrase names only the broader act.
 */
export function resolveActId(phrase: string): string | null {
  const asking = askingClause(phrase);
  const focus = asking ?? phrase;
  let candidates = actHits(focus);
  if (candidates.length === 0) candidates = actHits(phrase);
  if (candidates.length === 0) return null;
  if (asking) {
    const whole = actHits(phrase);
    const extra = whole.filter((hit) => candidates.some((mainHit) =>
      mainHit.lemmas.every((word) => hit.lemmas.includes(word)) && hit.score > mainHit.score)
      && !candidates.some((hitOnFocus) => hitOnFocus.id === hit.id));
    candidates = [...candidates, ...extra];
  }
  for (const split of circumstanceSplits(focus)) {
    const mainHits = actHits(split.main);
    if (mainHits.length === 0) continue;
    const extendsMain = candidates.filter((hit) => mainHits.some((mainHit) =>
      mainHit.lemmas.every((word) => hit.lemmas.includes(word)) && hit.score > mainHit.score));
    const seen = new Set(mainHits.map((hit) => hit.id));
    candidates = [...mainHits, ...extendsMain.filter((hit) => !seen.has(hit.id))];
  }
  return chooseAct(candidates);
}

/**
 * The asked act, resolved from the act the question itself asks about.
 * A planner act does not override the question.
 */
export function askedActId(_planner: AskedAct, question: string): string | null {
  return resolveActId(question);
}

/** True when the stored act is the asked act, or a kind of the asked act. Not the reverse, and not a sibling. */
export function actContainsAskedAct(storedActId: string, asked: string): boolean {
  return storedActId === asked || isKindOf(storedActId, asked);
}

/** Provisions that carry a stored act identity. Each section is counted once. */
export function storedProvisionCount(): number {
  let count = 0;
  for (const [key, rows] of Object.entries(STORED)) {
    if (!key.startsWith("so-") && !key.startsWith("appendix-") && !/^\d+\/\d+$/.test(key)) continue;
    count += rows.length;
  }
  return count;
}

export function provisionsFor(unit: ProvisionCarrier): readonly { act_id: string; deontic: string }[] {
  if (unit.operativeProvisions && unit.operativeProvisions.length > 0) return unit.operativeProvisions;
  for (const key of [unit.sectionKey, unit.sectionId, unit.citationLabel]) {
    if (!key) continue;
    const found = STORED[key];
    if (found && found.length > 0) return found;
  }
  return [];
}

/** True when one of the unit's own operative provisions has the asked inventory act. */
export function provisionGovernsAskedAct(unit: ProvisionCarrier, planner: AskedAct, question: string): boolean {
  const id = askedActId(planner, question);
  if (!id) return false;
  return provisionsFor(unit).some((item) => actContainsAskedAct(item.act_id, id));
}
