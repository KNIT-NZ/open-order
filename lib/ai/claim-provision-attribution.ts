/**
 * Deterministic claim-to-provision attribution check.
 *
 * Pure and synchronous: zero model calls, zero I/O, zero question-specific
 * word lists. Checks that each cited claim sentence's operative prohibition
 * (deontic negative operator + clause-scoped governed main verb) is attested
 * by the specific provision(s) cited on that sentence — not merely by
 * bag-of-words overlap across subordinate clauses or other provisions.
 */

import { resolveCitation } from "@/lib/citations/grammar";
import { extractInlineCitations, normalizeAnswerFormatting, isStructuralHeading, lineRequiresClaimVerification, splitSentences } from "@/lib/procedural-reasoning";

export type AttributionAuthority = {
  citationLabel: string;
  sectionContent: string;
  heading?: string | null;
};

export type DeonticPredicate = {
  kind: "prohibition";
  operator: string;
  verb: string;
};

export type AttributionFailure = {
  code: "unattributed_prohibition";
  sentence: string;
  citations: string[];
  unattributedVerbs: string[];
  attestedVerbs: string[];
};

const IRREGULAR_VERBS: Readonly<Record<string, string>> = {
  am: "be", is: "be", are: "be", was: "be", were: "be", been: "be", being: "be",
  has: "have", had: "have", having: "have",
  does: "do", did: "do", done: "do", doing: "do",
  sought: "seek",
  made: "make",
  gave: "give", given: "give",
  took: "take", taken: "take",
  spoke: "speak", spoken: "speak",
  wrote: "write", written: "write",
  held: "hold",
  kept: "keep",
  left: "leave",
  brought: "bring",
  sent: "send",
  went: "go", gone: "go",
  came: "come",
  saw: "see", seen: "see",
  heard: "hear",
  knew: "know", known: "know",
  told: "tell",
  said: "say",
  paid: "pay",
  laid: "lay",
  ran: "run",
  sat: "sit",
  stood: "stand",
  won: "win",
  lost: "lose",
  found: "find",
  met: "meet",
  led: "lead",
  drew: "draw", drawn: "draw",
  chosen: "choose", chose: "choose",
  begun: "begin", began: "begin",
  broken: "break", broke: "break",
  built: "build",
  caught: "catch",
  dealt: "deal",
  fallen: "fall", fell: "fall",
  felt: "feel",
  forgotten: "forget", forgot: "forget",
  got: "get", gotten: "get",
  grown: "grow", grew: "grow",
  meant: "mean",
  risen: "rise", rose: "rise",
  shown: "show", showed: "show",
  spent: "spend",
  struck: "strike",
  understood: "understand",
  withdrawn: "withdraw", withdrew: "withdraw",
  withheld: "withhold",
  put: "put",
  set: "set",
  let: "let",
  cut: "cut",
  read: "read",
};

const SILENT_E_STEMS = new Set([
  "mov", "mak", "tak", "giv", "writ", "us", "rais", "vot", "not", "stat",
  "cit", "decid", "provid", "requir", "includ", "exclud", "preclud", "continu",
  "resum", "releas", "exercis", "refus", "propos", "oppos", "dispos", "impos",
  "compos", "declar", "prepar", "leav", "receiv", "achiev", "believ",
  "serv", "observ", "preserv", "reserv", "deserv", "chang", "arrang", "engag",
  "manag", "charg", "urg", "judg", "lodg", "pledg", "acknowledg", "tabul",
  "regulat", "delegat", "nominat", "indicat", "initi", "participat", "terminat",
  "determin", "examin", "defin", "confin", "declin", "combin", "outlin",
  "introduc", "produc", "reduc", "induc", "enforc", "announc", "pronounc",
  "commenc", "advanc", "balanc", "substantiat", "appropriat", "negoti",
  "waiv", "revok", "invok", "overrul", "rul", "fil", "compil",
  "schedul", "entitl", "settl", "handl", "enabl", "disabl", "tabl",
  "complet", "delet", "compet", "relat", "debat", "creat", "violat", "operat",
  "separat", "interven", "conven", "superven", "su", "issu",
  "pursu", "argu", "valu", "rescind",
]);

/** General English inflectional lemmatiser for main verbs. */
export function verbLemma(raw: string): string {
  const word = raw.toLowerCase().replace(/[^a-z]/g, "");
  if (!word) return "";
  // Own keys only: a plain object lookup would return an inherited value such as constructor.
  if (Object.hasOwn(IRREGULAR_VERBS, word)) return IRREGULAR_VERBS[word];
  if (word.length <= 3) return word;

  if (word.endsWith("ies") && word.length > 4) {
    return word.slice(0, -3) + "y";
  }
  if (word.endsWith("ied") && word.length > 4) {
    return word.slice(0, -3) + "y";
  }
  if (word.endsWith("ing") && word.length > 5) {
    let stem = word.slice(0, -3);
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2] && !/[lsz]$/.test(stem)) {
      stem = stem.slice(0, -1);
    }
    if (SILENT_E_STEMS.has(stem)) return stem + "e";
    return stem;
  }
  if (word.endsWith("ed") && word.length > 4) {
    let stem = word.slice(0, -2);
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2] && !/[lsz]$/.test(stem)) {
      stem = stem.slice(0, -1);
    }
    if (SILENT_E_STEMS.has(stem)) return stem + "e";
    return stem;
  }
  if (word.endsWith("sses") || word.endsWith("shes") || word.endsWith("ches") || word.endsWith("xes") || word.endsWith("zes")) {
    return word.slice(0, -2);
  }
  if (word.endsWith("es") && word.length > 4) {
    const stem = word.slice(0, -2);
    if (SILENT_E_STEMS.has(stem)) return stem + "e";
  }
  if (word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us") && !word.endsWith("is") && word.length > 3) {
    return word.slice(0, -1);
  }
  return word;
}

/** Closed-class English auxiliaries and adverbs that may intervene between a modal and its main verb. */
const SKIP_BEFORE_MAIN_VERB = new Set([
  "be", "been", "being", "have", "has", "had", "to", "not", "n't",
  "only", "also", "never", "ever", "merely", "simply", "just", "even",
  "directly", "indirectly", "normally", "generally", "usually", "ordinarily",
  "otherwise", "further", "again", "still", "already", "properly", "validly",
  "lawfully", "effectively", "expressly", "implicitly", "automatically",
  "then", "thereafter", "immediately", "simultaneously", "subsequently",
  "either", "neither", "both",
]);

/** Clause boundaries beyond which a modal operator does not govern verbs. */
const CLAUSE_BOUNDARY_WORDS = new Set([
  "that", "which", "who", "whom", "whose", "where", "when", "whenever",
  "if", "unless", "although", "though", "while", "whereas", "because",
  "since", "until", "before", "after", "provided", "except", "save",
  "whether", "lest", "once",
]);

/** Meta-discourse about what supplied sources cover, not a procedural rule prohibition. */
const SOURCE_META_SUBJECT_RE = /\b(?:supplied|provided|retrieved|cited|listed|available)?\s*(?:sources?|excerpts?|authorities|texts?|provisions?|standing orders|speakers['’]?\s+rulings)\s+do(?:es)?\s+not\b/i;

/** Deontic prohibition operators (closed English grammatical class). */
const PROHIBITION_OP_RE =
  /\b(cannot|can\s+not|can['’]t|may\s+not|must\s+not|mustn['’]t|shall\s+not|should\s+not|shouldn['’]t|prohibited\s+from|forbidden\s+from|barred\s+from|precluded\s+from|prevented\s+from|not\s+permitted\s+to|not\s+allowed\s+to|not\s+entitled\s+to|not\s+authorised\s+to|not\s+authorized\s+to|not\s+empowered\s+to|not\s+eligible\s+to|unable\s+to|does\s+not\s+apply|do\s+not\s+apply)\b/gi;

/** Negative-subject deontic clauses: "No member may ask...", "No supplementary question can be asked...". */
const NO_SUBJECT_MODAL_RE =
  /\bno\s+(?:[a-z'-]+\s+){1,5}?(may|can|shall|must)\b/gi;

const COORD_NON_VERB_STARTERS = new Set([
  "a", "an", "the", "this", "that", "these", "those", "any", "another",
  "other", "such", "each", "every", "some", "no", "his", "her", "their",
  "its", "it", "they", "he", "she", "member", "members", "speaker", "house",
  "minister", "committee",
]);

function stripParentheticalCommas(tail: string): string {
  const trimmed = tail.replace(/^\s+/, "");
  if (trimmed.startsWith(",")) {
    const close = trimmed.indexOf(",", 1);
    if (close > 0 && close < 140) {
      return trimmed.slice(close + 1);
    }
  }
  return tail;
}

function extractGovernedVerbsFromTail(rawTail: string): string[] {
  const cleaned = stripParentheticalCommas(rawTail)
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[—–]/g, " ");

  const clauseMatch = /^[^.?!;:]+/.exec(cleaned);
  const clause = clauseMatch ? clauseMatch[0] : cleaned;

  const tokens: string[] = clause.match(/[A-Za-z]+(?:['’][A-Za-z]+)?|,/g) ?? [];
  const verbs: string[] = [];

  let i = 0;
  let primaryIdx = -1;
  while (i < tokens.length) {
    const tok = tokens[i]!.toLowerCase();
    if (tok === ",") {
      const nextComma = tokens.indexOf(",", i + 1);
      if (nextComma > i && nextComma - i <= 16) {
        i = nextComma + 1;
        continue;
      }
      break;
    }
    if (CLAUSE_BOUNDARY_WORDS.has(tok)) break;
    if (SKIP_BEFORE_MAIN_VERB.has(tok)) {
      i += 1;
      continue;
    }
    const lemma = verbLemma(tok);
    if (lemma) {
      verbs.push(lemma);
      primaryIdx = i;
    }
    i += 1;
    break;
  }

  // Coordinated verb immediately adjacent to primary verb ("seek or ask", "asked or answered")
  if (primaryIdx >= 0 && i < tokens.length) {
    const tok = tokens[i]!.toLowerCase();
    if (tok === "and" || tok === "or" || tok === "nor") {
      let j = i + 1;
      while (j < tokens.length && SKIP_BEFORE_MAIN_VERB.has(tokens[j]!.toLowerCase())) {
        j += 1;
      }
      if (j < tokens.length) {
        const nextTok = tokens[j]!.toLowerCase();
        if (nextTok !== "," && !CLAUSE_BOUNDARY_WORDS.has(nextTok) && !COORD_NON_VERB_STARTERS.has(nextTok)) {
          const lemma = verbLemma(nextTok);
          if (lemma && !verbs.includes(lemma)) verbs.push(lemma);
        }
      }
    }
  }

  return verbs;
}

/**
 * Extract all clause-scoped prohibition predicates from a text (either a claim sentence
 * or a provision's body text).
 */
export function extractProhibitionPredicates(text: string): DeonticPredicate[] {
  const normalized = String(text ?? "")
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return [];

  const predicates: DeonticPredicate[] = [];
  const seen = new Set<string>();

  const add = (operator: string, verb: string) => {
    if (!verb || seen.has(verb)) return;
    seen.add(verb);
    predicates.push({ kind: "prohibition", operator, verb });
  };

  for (const match of normalized.matchAll(PROHIBITION_OP_RE)) {
    const op = match[1]!.toLowerCase().replace(/\s+/g, " ");
    const idx = match.index ?? 0;

    const prefix = normalized.slice(Math.max(0, idx - 60), idx + op.length);
    if (SOURCE_META_SUBJECT_RE.test(prefix)) continue;

    if (op === "does not apply" || op === "do not apply") {
      add(op, "apply");
      continue;
    }

    const tail = normalized.slice(idx + match[0].length);
    for (const verb of extractGovernedVerbsFromTail(tail)) {
      add(op, verb);
    }
  }

  for (const match of normalized.matchAll(NO_SUBJECT_MODAL_RE)) {
    const op = "no ... " + match[1]!.toLowerCase();
    const idx = match.index ?? 0;
    const between = normalized.slice(idx + 2, idx + match[0].length - match[1]!.length);
    const betweenWords = between.toLowerCase().match(/[a-z']+/g) ?? [];
    // "No member may" is one clause. "no rule on whether a member may" crosses a subordinate boundary.
    if (betweenWords.some((word) => CLAUSE_BOUNDARY_WORDS.has(word))) continue;
    const tail = normalized.slice(idx + match[0].length);
    for (const verb of extractGovernedVerbsFromTail(tail)) {
      add(op, verb);
    }
  }

  return predicates;
}

/**
 * Check a single claim sentence against ONLY the specific provision(s) it cites.
 * Returns null if attributed (or if the sentence makes no prohibition claim),
 * or an AttributionFailure if any prohibition predicate is not attested in the
 * specific cited provision(s).
 */
export function checkClaimSentenceAttribution(input: {
  sentence: string;
  authorities: readonly AttributionAuthority[];
  inheritedCitations?: readonly string[];
}): AttributionFailure | null {
  const inline = extractInlineCitations(input.sentence);
  const citations = inline.length > 0 ? inline : [...(input.inheritedCitations ?? [])];
  if (citations.length === 0) return null;

  const claimPredicates = extractProhibitionPredicates(input.sentence);
  if (claimPredicates.length === 0) return null;

  const citedAuthorities: AttributionAuthority[] = [];
  const seenLabels = new Set<string>();
  for (const cite of citations) {
    const resolved = resolveCitation(cite, input.authorities.map((a) => ({
      citationLabel: a.citationLabel,
      sectionContent: a.sectionContent,
    })));
    for (const item of resolved.resolved) {
      if (seenLabels.has(item.citationLabel)) continue;
      const full = input.authorities.find((a) => a.citationLabel === item.citationLabel);
      if (full) {
        seenLabels.add(item.citationLabel);
        citedAuthorities.push(full);
      }
    }
  }

  if (citedAuthorities.length === 0) return null;

  const attestedSet = new Set<string>();
  for (const auth of citedAuthorities) {
    for (const pred of extractProhibitionPredicates(auth.sectionContent)) {
      attestedSet.add(pred.verb);
    }
  }

  const unattributed = claimPredicates
    .map((p) => p.verb)
    .filter((v) => !attestedSet.has(v));

  if (unattributed.length === 0) return null;

  return {
    code: "unattributed_prohibition",
    sentence: input.sentence,
    citations,
    unattributedVerbs: [...new Set(unattributed)],
    attestedVerbs: [...attestedSet],
  };
}

/**
 * Sentence-level deterministic pruning for claim-to-provision attribution.
 * Removes only the unattributed sentence(s) from a line while preserving
 * supported sentence(s). If every sentence on a line fails, drops the line.
 */
export function pruneUnattributedClaimSentences(input: {
  answerText: string;
  authorities: readonly AttributionAuthority[];
  part3?: boolean;
}): {
  prunedText: string;
  removedSentences: AttributionFailure[];
  keptSentenceCount: number;
  checkedSentenceCount: number;
} {
  const lines = normalizeAnswerFormatting(input.answerText).split("\n");
  const hasBottomLine = lines.some((line) => line.trim() === "Bottom line:");
  const part3 = input.part3 === true;
  const removedSentences: AttributionFailure[] = [];
  let keptSentenceCount = 0;
  let checkedSentenceCount = 0;
  let section: string | null = null;

  const out: string[] = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push(rawLine);
      continue;
    }
    if (isStructuralHeading(trimmed)) {
      section = trimmed;
      out.push(rawLine);
      continue;
    }
    if (section === null && !hasBottomLine && !part3) {
      out.push(rawLine);
      continue;
    }
    if (!lineRequiresClaimVerification(section, trimmed)) {
      out.push(rawLine);
      continue;
    }

    const lineCitations = extractInlineCitations(trimmed);
    const sentences = splitSentences(trimmed);
    const kept: string[] = [];

    for (const sentence of sentences) {
      const ownCites = extractInlineCitations(sentence);
      const effectiveCites = ownCites.length > 0 ? ownCites : lineCitations;
      if (effectiveCites.length === 0) {
        kept.push(sentence);
        continue;
      }
      checkedSentenceCount += 1;
      const failure = checkClaimSentenceAttribution({
        sentence,
        authorities: input.authorities,
        inheritedCitations: lineCitations,
      });
      if (failure) {
        removedSentences.push(failure);
      } else {
        kept.push(sentence);
        keptSentenceCount += 1;
      }
    }

    if (kept.length > 0) {
      out.push(kept.join(" "));
    }
  }

  return {
    prunedText: out.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
    removedSentences,
    keptSentenceCount,
    checkedSentenceCount,
  };
}
