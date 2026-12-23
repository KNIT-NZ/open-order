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
    if (index === 0 && raw === "be") {
      out.push("be");
      return;
    }
    if (raw.length < 3 || CLOSED_CLASS.has(raw)) return;
    const lemma = verbLemma(raw);
    if (lemma.length >= 3 && !CLOSED_CLASS.has(lemma)) out.push(lemma);
  });
  return out;
}

/** The inventory act named by a phrase, through the terms stored on each entry. */
export function resolveActId(phrase: string): string | null {
  const words = new Set(lemmas(phrase));
  if (words.size === 0) return null;
  let best: { id: string; score: number } | null = null;
  for (const entry of INVENTORY) {
    for (const term of entry.terms) {
      const termWords = lemmas(term);
      if (termWords.length < 2 || !termWords.every((word) => words.has(word))) continue;
      if (!best || termWords.length > best.score) best = { id: entry.act_id, score: termWords.length };
    }
  }
  return best?.id ?? null;
}

/**
 * The act a question names, through the stored terms. A question may use fewer
 * words than the stored term. The term's verb and at least one other word must
 * be in the question. The closest term wins: more of its words present, then
 * fewer of its words missing.
 */
function resolveQuestionAct(question: string): string | null {
  const words = new Set(lemmas(question));
  if (words.size === 0) return null;
  let best: { id: string; matched: number; missing: number } | null = null;
  for (const entry of INVENTORY) {
    for (const term of entry.terms) {
      const termWords = lemmas(term);
      if (termWords.length < 2 || !words.has(termWords[0])) continue;
      const matched = termWords.filter((word) => words.has(word)).length;
      if (matched < 2) continue;
      const missing = termWords.length - matched;
      if (!best || matched > best.matched || (matched === best.matched && missing < best.missing)) {
        best = { id: entry.act_id, matched, missing };
      }
    }
  }
  return best?.id ?? null;
}

/**
 * The asked act, resolved from the question itself through the stored terms.
 * A planner act does not override the question.
 */
export function askedActId(_planner: AskedAct, question: string): string | null {
  return resolveQuestionAct(question);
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
  return provisionsFor(unit).some((item) => item.act_id === id);
}
