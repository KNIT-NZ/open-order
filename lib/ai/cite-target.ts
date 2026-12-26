/**
 * Cite target for actor-power questions.
 *
 * When a question asks who may perform an act, or whether a named actor may
 * perform it, the cited unit must be one whose own text grants or allocates
 * that act. A unit about a different aspect of the same procedure (a repeat
 * bar, a purpose or suitability statement, the scope of a body, or a grant of
 * a different act) is demoted: it is never the cited authority, alone or as
 * co-authority.
 *
 * Selection only. The rule acts on every item that was already served (spec
 * 2.3(4), literal). It keeps, swaps in or co-serves conferring units from the same code-admitted
 * candidate set, or it withholds. It never widens retrieval, never admits a
 * unit, never adds wording and never turns a non-serve into a serve. The
 * monitor record holds counts, codes and unit labels only: no question or
 * answer text, and no derived hash.
 */

export type CiteTargetUnit = {
  sectionId: string;
  citationLabel: string;
  heading?: string | null;
  sectionContent?: string | null;
};

export type ActorPowerAct = {
  verbStem: string;
  objectStems: string[];
  namedActorStem: string | null;
  /** HN-1: stems of the asked actor phrase before its head (determiners and stop words dropped). */
  namedActorModifiers?: string[];
};

export type CiteTargetClass = "conferring" | "different_aspect" | "other";
export type CiteTargetReason =
  | "grant"
  | "verb_without_object"
  | "different_act"
  | "procedure_marker"
  | "revoked"
  | "passive_no_actor"
  | "unclean_split"
  | "unrelated";

export type CiteTargetClassification = {
  sectionId: string;
  citationLabel: string;
  class: CiteTargetClass;
  reason: CiteTargetReason;
  /** Label of the paragraph that holds the best clause, when there is one. */
  paragraph: string | null;
  cover: number;
  sentenceCover: number;
  extras: number;
  granteeMatch: boolean;
};

export type CiteTargetFlag =
  | "sibling_form"
  | "non_grantee"
  | "consent_split"
  | "condition_in_unit"
  | "sibling_condition"
  | "dropped_qualification";

export type CiteTargetLabel = "full" | "qualified" | "partial" | "withheld";

export type CiteTargetStop =
  | "stop1_different_aspect"
  | "stop2_verb_without_object"
  | "stop3_outside_candidates"
  | "stop4_guard_withhold"
  | "stop6_revoked"
  | "stop7_non_serve"
  | "coserve_outside_candidates"
  | "coserve_not_conferring"
  | "primary_not_conferring";

/** MON5 reasons: a pre-change serve withheld or trimmed by the rule. */
export type CiteTargetMon5Reason = "no_conferring" | "verb_without_object" | "trimmed_to_conferring" | "late_added_dropped";

/** Counts, codes and unit labels only. */
export type CiteTargetMonitor = {
  actorPower: 1;
  /** 1 when the rule acted on an already-served item. */
  acted: 0 | 1;
  servedConferring: 0 | 1;
  withheldNoConferring: 0 | 1;
  notServedBefore: 0 | 1;
  demoted: Record<string, number>;
  changed: { before: string[]; after: string[]; paragraph: string | null } | null;
  coServed: number;
  added: string[];
  flags: Partial<Record<CiteTargetFlag, number>>;
  stop: CiteTargetStop | null;
  /** MON5: unit label counts by reason. */
  mon5: Partial<Record<CiteTargetMon5Reason, Record<string, number>>>;
};

export type CiteTargetResult<T extends CiteTargetUnit> = {
  applies: boolean;
  act: ActorPowerAct | null;
  authorities: T[];
  label: CiteTargetLabel | null;
  primaryId: string | null;
  demotedIds: string[];
  monitor: CiteTargetMonitor | null;
  /** Offline qualified-condition trial: true only when the serve came from the stepped-over reading. Absent otherwise. */
  qualified?: true;
};

import objectEquivalentsFixture from "./fixtures/cite-target-object-equivalents.json";
/**
 * Offline qualified-condition trial detector, kept in this module so the cite-target import pin holds.
 */

/** The named limiting phrases that identify the stepped-over shape. The matcher below is built from this list. */
const LIMITING_OPENER_CATALOG: readonly string[] = [
  "after consulting",
  "by leave",
  "with the leave of",
  "on advice",
  "with the consent of",
  "subject to",
];
/** The qualifier must open with one catalog phrase; any run of white space separates its words. */
const LIMITING_OPENER = new RegExp("^" + "(?:" + LIMITING_OPENER_CATALOG.map((phrase) => phrase.split(" ").join("\\s+")).join("|") + ")" + "\\b", "i");

/** A negator, a prohibition or an exception inside the stepped-over text. */
const NEGATING = /\b(?:not|no|nor|never|none|neither|without|unless|except|excluding|other\s+than|save|cannot|prohibit\w*|forbid\w*|barred)\b|n['\u2019]t\b/i;

/**
 * Structure that narrows which act or which holder the clause governs: a relative clause, a further
 * condition, a restriction, a second modal, a bracket or a list.
 */
const NARROWING = /\b(?:who|whom|whose|which|that|if|when|whenever|where|wherever|while|whilst|provided|only|solely|merely|in\s+the\s+case\s+of|as\s+to|in\s+respect\s+of|may|can|must|shall|will|should|or|and)\b|[()\[\];:\u2014\u2013]/i;

/** A digit or a citation token: the read never crosses a citation. */
const CITATION = /\d|\b(?:so|sr|cl|standing\s+orders?|clauses?|paragraphs?|sub-?paragraphs?|appendix|schedule|sections?|rulings?)\b/i;

const ACTOR = "(?:members?|sponsors?|movers?|chair(?:person)?s?|speakers?|ministers?|officers?|clerks?|bod(?:y|ies)|committees?|panels?|boards?|house|assembly|chamber|government|leaders?|whips?|part(?:y|ies)|conveners?|presidents?|secretar(?:y|ies))";
const SUBJECT_START = new RegExp("^(?:the|a|an|each|every|any|" + ACTOR + ")\\b", "i");
const OFFICE = new RegExp("\\b(?:(?:deputy|assistant|temporary|acting|prime|vice|under|associate|junior|presiding)\\s+)?" + ACTOR + "\\b", "gi");
const SUBJECT_UNSAFE = /\b(?:and|or|nor|either|neither|no|not|who|which|that|if|when|where|it|this|these|those|they|he|she)\b|[()\[\];:\u2014\u2013]/i;

const MODAL_AFTER = /^\s*(may|can|is\s+entitled\s+to|are\s+entitled\s+to|is\s+able\s+to|are\s+able\s+to)\b\s*/i;

export type SteppedOver = {
  /** The holder piece on the far side of the qualifier, verbatim. */
  subject: string;
  /** The stepped-over qualifier, copied verbatim from the source unit. */
  condition: string;
  /** The modal that follows the qualifier, verbatim. */
  modal: string;
  /** The whole source sentence that holds the grant, verbatim, without its paragraph marker. */
  sentence: string;
  /** The text after the modal in that sentence, verbatim. */
  after: string;
};

export type SteppedOverRefusal =
  | "no_shape"
  | "not_named_qualifier"
  | "negated"
  | "narrowing"
  | "citation"
  | "unsafe_subject"
  | "passive"
  | "negated_modal"
  | "other_grant";

/** Splits a unit body into sentences, keeping each sentence's raw text. Paragraph markers are dropped from the copy. */
function rawSentences(body: string): string[] {
  const out: string[] = [];
  for (const line of String(body ?? "").replace(/\r/g, "").split(String.fromCharCode(10))) {
    const trimmed = line.trim().replace(/^\(\w{1,4}\)\s+/, "");
    if (!trimmed) continue;
    for (const part of trimmed.split(/(?<=[.;])\s+(?=[A-Z(\u201c\u0022])/)) {
      const sentence = part.trim();
      if (sentence) out.push(sentence);
    }
  }
  return out;
}

/**
 * Reads the stepped-over shape in one sentence. Returns the reading, or the reason it is refused.
 * Only the first modal of the sentence is read: a later modal belongs to another grant.
 */
export function readSteppedOver(sentence: string): SteppedOver | SteppedOverRefusal {
  const modalMatch = /\b(?:may|can|must|shall|is\s+entitled\s+to|are\s+entitled\s+to|is\s+able\s+to|are\s+able\s+to)\b/i.exec(sentence);
  if (!modalMatch) return "no_shape";
  const at = modalMatch.index;
  const before = sentence.slice(0, at);
  // The qualifier is bounded by a comma on both sides and sits directly before the modal.
  const shape = /^(.*?)([^,]*),\s*([^,]+),\s*$/.exec(before);
  if (!shape) return "no_shape";
  const lead = shape[1];
  const subject = shape[2].trim();
  const condition = shape[3].trim();
  if (!LIMITING_OPENER.test(condition)) return "not_named_qualifier";
  const modalText = sentence.slice(at);
  const modal = MODAL_AFTER.exec(modalText);
  if (!modal) return "negated_modal";
  const after = modalText.slice(modal[0].length);
  if (/^(?:not|never)\b/i.test(after)) return "negated_modal";
  if (/^be\s+[a-z]/i.test(after)) return "passive";
  if (NEGATING.test(condition)) return "negated";
  if (CITATION.test(condition) || CITATION.test(subject)) return "citation";
  if (NARROWING.test(condition)) return "narrowing";
  if (!subject || !SUBJECT_START.test(subject) || SUBJECT_UNSAFE.test(subject)) return "unsafe_subject";
  const offices = subject.match(OFFICE) ?? [];
  if (offices.length !== 1) return "unsafe_subject";
  // A lead-in before the subject may be a fronted condition of this same grant. It may not hold a grant of
  // its own, and it may not be a "Subject to" companion opening.
  if (lead.trim() !== "") {
    if (/^\s*subject\s+to\b/i.test(lead)) return "other_grant";
    if (/\b(?:may|can|must|shall)\b/i.test(lead)) return "other_grant";
    if (!/,\s*$/.test(lead)) return "other_grant";
  }
  // A second modal later in the sentence is another grant: the read stays on this one only.
  return { subject, condition, modal: modal[1], sentence, after };
}

/** Every safe stepped-over grant in a unit body. */
export function steppedOverGrants(body: string): SteppedOver[] {
  const out: SteppedOver[] = [];
  for (const sentence of rawSentences(body)) {
    const read = readSteppedOver(sentence);
    if (typeof read !== "string") out.push(read);
  }
  return out;
}

/** The same sentence with the stepped-over qualifier taken out. Used only to re-run the holder check; never served. */
export function withoutCondition(grant: SteppedOver): string {
  const at = grant.sentence.indexOf(grant.condition);
  if (at < 0) return grant.sentence;
  const head = grant.sentence.slice(0, at).replace(/,\s*$/, " ");
  const tail = grant.sentence.slice(at + grant.condition.length).replace(/^\s*,\s*/, " ");
  return `${head}${tail}`.replace(/\s+/g, " ").trim();
}



/**
 * Offline qualified-condition trial. When true, a grant whose subject sits before one comma-bounded limiting qualifier is
 * read with that subject. Set only inside applyCiteTargetRule after the baseline reading withheld, and only
 * with OPEN_ORDER_QUALIFIED_CONDITION=1. Later checks of the same request pass the option explicitly.
 */
/** Qualified condition: the reading mode of one call. true reads the far-side holder; false is the baseline reading. */
type ReadingMode = boolean;

const ACTOR_NOUN = "(?:member|members|sponsor|sponsors|mover|chair|chairperson|speaker|deputy|minister|ministers|officer|officers|clerk|body|bodies|committee|committees|panel|panels|board|boards|house|assembly|chamber|government|leader|whip|party|parties|convener|president|secretary)";
const WHO_FORM = new RegExp(
  "(?:^|[\\s,;:])(?:who|which\\s+(?:[a-z-]+\\s+){0,2}?" + ACTOR_NOUN + ")\\s+"
  + "(?:(?:is entitled to|are entitled to|is able to|are able to|may|can|could|might|is|are|was|were)\\s+)?"
  + "([a-z-]+)\\b\\s*(.*)$",
);
const WHETHER_FORM = new RegExp(
  "^(?:can|may|could|might|does|do|did|is|are)\\s+((?:[a-z-]+\\s+){0,4}?" + ACTOR_NOUN + ")\\s+"
  + "(?:(?:be entitled to|be able to|entitled to|able to|permitted to|allowed to)\\s+)?"
  + "([a-z-]+)\\b\\s*(.*)$",
);
/** Repetition, timing, purpose, suitability, effect and scope questions are not actor-power questions. */
const NOT_ACTOR_POWER = /^(?:after|once|when|if|what|why|how)\b|\b(?:again|another|second|repeat\w*|renew\w*|how long|how soon|how many|time limit|purpose|what happens|effect of|effects of)\b/;
const NON_VERB = new Set(["be", "being", "been", "have", "has", "had", "not", "the", "a", "an", "to", "also", "only", "there", "it"]);
const STOP = new Set([
  "the", "a", "an", "of", "to", "that", "and", "or", "is", "are", "be", "been", "being", "it", "its", "at", "on", "in",
  "for", "with", "by", "as", "from", "into", "this", "these", "those", "their", "them", "they", "there", "who", "which",
  "whether", "may", "can", "could", "might", "does", "do", "did", "any", "some", "each", "every", "all", "itself",
  "themselves", "not", "no", "if", "when", "while", "than", "so", "also", "only", "has", "have", "had", "was", "were",
  "will", "would", "shall", "should", "must", "such", "other", "one",
]);
const MODAL = /\b(?:may|can|is entitled to|are entitled to|is able to|are able to)\s+/g;
const CONSENT = /\b(?:by|with)\s+(?:the\s+)?(?:leave|consent)\s+of\b/;
const CONDITION = /\b(?:before or after|at any stage|for any stage|any or all|within)\b/;
const DIFFERENT_ASPECT_MARKER = /\b(?:no further|no second|not in order|out of order|is meant to|are meant to|is intended to|is designed to|should not|should avoid|must not be|unsuitable|not suitable|in scrutinising|in considering|consideration of|scope of)\b/;
const REVOKED = /\[\s*revoked\b|^\s*revoked\b|\(\s*revoked\s*\)/;
/** A paragraph marker counts only at the start of a line, never inside running text (C10-R, S1, S2). */
const LINE_MARKER = /(?:^|\n)[ \t]*\((\d{1,3}[a-z]{0,3})\)[ \t]+/gi;
const PINPOINT = /\((\d{1,3}[a-z]{0,3})\)$/i;
/** Passive participle after a modal: the act that may be done. */
const PARTICIPLE = /^(?:[a-z]+ed|[a-z]+en|made|held|set|put|laid|led|met|read|sent|sought|brought|kept|told|paid|done)$/;
const BY_ACTOR_END = /\s(?:if|when|where|unless|before|after|within|at|on|in|for|with|and|or)\s/;

function normalise(text: string): string {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "\u0027")
    .replace(/\u0027s\b/g, "")
    .replace(/[^a-z0-9\s().,;:/-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Inflection-aware stem: move, moves, moving and moved share one stem. */
export function citeTargetStem(word: string): string {
  const w = word.toLowerCase();
  if (w.length <= 3) return w;
  const cut = w.replace(/(?:ings|ing|ed|es|s|e)$/, "");
  return cut.length >= 3 ? cut : w;
}

/**
 * Closed list of object equivalents, each pinned by a synthetic fixture test. A stem
 * on the list covers its listed equivalents only; nothing else is expanded.
 */
const OBJECT_EQUIVALENTS: ReadonlyMap<string, readonly string[]> = new Map(
  (objectEquivalentsFixture.entries as Array<{ object: string; equivalents: string[] }>).map((entry) => [
    citeTargetStem(entry.object),
    entry.equivalents.map((word) => citeTargetStem(word)),
  ]),
);

function contentStems(text: string): string[] {
  return normalise(text)
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0 && !STOP.has(word))
    .map(citeTargetStem);
}

function buildAct(actorPhrase: string | null, verb: string, rest: string): ActorPowerAct | null {
  if (!verb || NON_VERB.has(verb) || verb.includes("-")) return null;
  const objectStems = [...new Set(contentStems(rest))];
  if (objectStems.length === 0) return null;
  const actorWords = actorPhrase ? actorPhrase.trim().split(/\s+/) : [];
  const head = actorWords.length > 0 ? actorWords[actorWords.length - 1] : null;
  const modifiers = actorWords.slice(0, -1).map((word) => word.toLowerCase()).filter((word) => /^[a-z]/.test(word) && !STOP.has(word)).map(citeTargetStem);
  return {
    verbStem: citeTargetStem(verb),
    objectStems,
    namedActorStem: head ? citeTargetStem(head) : null,
    namedActorModifiers: modifiers,
  };
}

/** Reads the asked act from an actor-power question; null for any other question shape. */
export function parseActorPowerQuestion(question: string): ActorPowerAct | null {
  const q = normalise(question).replace(/[?.!]+$/, "").trim();
  if (!q || NOT_ACTOR_POWER.test(q)) return null;
  const whether = WHETHER_FORM.exec(q);
  if (whether) return buildAct(whether[1], whether[2], whether[3]);
  const who = WHO_FORM.exec(q);
  if (who) return buildAct(null, who[1], who[2]);
  return null;
}

type Paragraph = { label: string; text: string };

/**
 * Splits a unit into its numbered paragraphs. Markers count only at the start of a line.
 * The split is clean when there are no markers, or when the first marker opens the text
 * and no marker repeats. A pinpoint label reads only its own paragraph; a pinpoint into a
 * unit that does not split cleanly, or that lacks the paragraph, has nothing to read.
 */
function paragraphsOf(unit: CiteTargetUnit): { paragraphs: Paragraph[]; clean: boolean } {
  const content = String(unit.sectionContent ?? "");
  const markers = [...content.matchAll(LINE_MARKER)];
  const pinpoint = PINPOINT.exec(unit.citationLabel);
  if (markers.length === 0) return { paragraphs: [{ label: unit.citationLabel, text: content }], clean: true };
  const names = markers.map((marker) => marker[1].toLowerCase());
  const clean = (markers[0].index ?? -1) === 0 && new Set(names).size === names.length;
  if (!clean) {
    return pinpoint ? { paragraphs: [], clean: false } : { paragraphs: [{ label: unit.citationLabel, text: content }], clean: false };
  }
  const paragraphs = markers.map((marker, index) => {
    const start = (marker.index ?? 0) + marker[0].length;
    const end = index + 1 < markers.length ? (markers[index + 1].index ?? content.length) : content.length;
    return { label: `${unit.citationLabel}(${marker[1]})`, text: content.slice(start, end).trim(), name: names[index] };
  });
  if (pinpoint) {
    const own = paragraphs.find((paragraph) => paragraph.name === pinpoint[1].toLowerCase());
    return own ? { paragraphs: [{ label: unit.citationLabel, text: own.text }], clean: true } : { paragraphs: [], clean: false };
  }
  if (paragraphs.length < 2) return { paragraphs: [{ label: unit.citationLabel, text: paragraphs[0].text }], clean: true };
  return { paragraphs: paragraphs.map(({ label, text }) => ({ label, text })), clean: true };
}

type Clause = { verbStem: string; phrase: string; sentence: string; grantee: string; passive: boolean; steppedOver?: SteppedOver };

function grantClauses(text: string, mode: ReadingMode): Clause[] {
  const clauses: Clause[] = [];
  const stepped = mode ? steppedOverGrants(text) : [];
  for (const sentence of normalise(text).split(/(?<=[.;:])\s+/)) {
    let lastGrantee = "";
    for (const match of sentence.matchAll(MODAL)) {
      const at = match.index ?? 0;
      const before = sentence.slice(0, at).trim();
      let rest = sentence.slice(at + match[0].length);
      rest = rest.replace(/^,[^,]{0,120},\s*/, "");
      rest = rest.replace(/^(?:(?:also|only|then|nevertheless)\s+)+/, "");
      const pieces = before.split(/,/);
      let subject = (pieces[pieces.length - 1] ?? "").trim().replace(/^(?:only|but|then)\s+/, "");
      // Qualified condition: the baseline reads an empty subject here; the stepped-over reading takes the far-side holder.
      let steppedOver: SteppedOver | undefined;
      if (stepped.length > 0 && subject === "" && pieces.length >= 3) {
        const qualifier = (pieces[pieces.length - 2] ?? "").trim();
        const grant = stepped.find((item) => normalise(item.condition) === qualifier && normalise(item.sentence).includes(before));
        if (grant) {
          subject = normalise(grant.subject);
          steppedOver = grant;
        }
      }
      // A passive grant: the act may be done, by a named actor when a by-phrase follows.
      const passive = /^be\s+([a-z-]+)\b(.*)$/.exec(rest);
      if (passive && PARTICIPLE.test(passive[1])) {
        const after = passive[2];
        const by = /\sby\s+(.+)$/.exec(after);
        let byActor = "";
        let object = after;
        if (by) {
          const tail = by[1];
          const end = tail.search(BY_ACTOR_END);
          byActor = (end >= 0 ? tail.slice(0, end) : tail).replace(/[.;:,]+$/, "").trim();
          object = after.slice(0, by.index) + (end >= 0 ? tail.slice(end) : "");
        }
        clauses.push({ verbStem: citeTargetStem(passive[1]), phrase: `${subject} ${object}`, sentence, grantee: byActor, passive: true });
        continue;
      }
      const verb = (/^([a-z-]+)/.exec(rest) ?? [])[1] ?? "";
      let grantee = subject;
      if (/(?:^|\s)(?:and|or)$/.test(grantee)) grantee = lastGrantee;
      if (!grantee || /^(?:it|there|this|that|which|who)$/.test(grantee)) continue;
      if (!verb || NON_VERB.has(verb)) continue;
      lastGrantee = grantee;
      const tail = rest.slice(verb.length);
      const stopAt = tail.search(/\s(?:and|or)\s+(?:may|can)\b/);
      const phrase = stopAt >= 0 ? tail.slice(0, stopAt) : tail;
      clauses.push(steppedOver ? { verbStem: citeTargetStem(verb), phrase, sentence, grantee, passive: false, steppedOver } : { verbStem: citeTargetStem(verb), phrase, sentence, grantee, passive: false });
    }
  }
  return clauses;
}

/** Object cover: an exact stem, or an equivalent from the closed fixture list. */
function overlap(stems: Set<string>, wanted: string[]): number {
  return wanted.filter((stem) => stems.has(stem) || (OBJECT_EQUIVALENTS.get(stem) ?? []).some((equivalent) => stems.has(equivalent))).length;
}

function isObjectWord(stem: string, act: ActorPowerAct): boolean {
  return act.objectStems.some((wanted) => wanted === stem || (OBJECT_EQUIVALENTS.get(wanted) ?? []).includes(stem));
}

/** HN-1 office words, compared exactly. */
const HN_OFFICE = new Set(["deputy", "assistant", "temporary", "acting", "prime", "vice", "under", "associate", "junior", "presiding"].map(citeTargetStem));
/**
 * HN-1: a grantee conjunct covers the asked actor when its head is the asked head and its modifiers are the asked
 * modifiers. A bare grantee head ("the committee", "a member") covers an asked phrase with no office word, as before.
 */
function granteeCovers(grantee: string, act: ActorPowerAct): boolean {
  const asked = act.namedActorModifiers ?? [];
  for (const conjunct of normalise(grantee).split(/,|;|\s(?:or|and)\s/)) {
    const stems = conjunct.split(/[^a-z0-9-]+/).filter((word) => /^[a-z]/.test(word) && !STOP.has(word)).map(citeTargetStem);
    const at = stems.lastIndexOf(act.namedActorStem as string);
    if (at < 0) continue;
    const mods = stems.slice(Math.max(0, at - 3), at);
    if (mods.length === 0 && !asked.some((word) => HN_OFFICE.has(word))) return true;
    if (mods.length === asked.length && mods.every((word) => asked.includes(word))) return true;
  }
  return false;
}

type ParagraphReading = {
  label: string;
  text: string;
  class: CiteTargetClass;
  reason: CiteTargetReason;
  cover: number;
  sentenceCover: number;
  extras: number;
  granteeMatch: boolean;
  clause: Clause | null;
  /** The paragraph speaks of the asked act (its verb and an object word): a qualification if dropped. */
  carriesAct: boolean;
};

function readParagraph(paragraph: Paragraph, act: ActorPowerAct, revoked: boolean, mode: ReadingMode): ParagraphReading {
  const paragraphStems = new Set(contentStems(paragraph.text));
  const carriesAct = paragraphStems.has(act.verbStem) && overlap(paragraphStems, act.objectStems) > 0;
  const base = { label: paragraph.label, text: paragraph.text, cover: 0, sentenceCover: 0, extras: 0, granteeMatch: false, clause: null, carriesAct };
  if (revoked) return { ...base, class: "other", reason: "revoked" };
  let best: ParagraphReading | null = null;
  let differentAct = false;
  let verbOnly = false;
  let passiveNoActor = false;
  for (const clause of grantClauses(paragraph.text, mode)) {
    const clauseStems = new Set(contentStems(clause.phrase));
    const cover = overlap(clauseStems, act.objectStems);
    const sentenceCover = overlap(new Set(contentStems(clause.sentence)), act.objectStems);
    if (clause.passive && !clause.grantee && clause.verbStem === act.verbStem && cover >= 1) {
      // A passive with no named actor confers no power on anyone; it can still qualify the grant.
      passiveNoActor = true;
    } else if (clause.verbStem === act.verbStem && cover >= 1) {
      const extras = [...clauseStems].filter((stem) => !isObjectWord(stem, act)).length;
      const granteeMatch = act.namedActorStem === null || granteeCovers(clause.grantee, act);
      const reading: ParagraphReading = {
        ...base, class: "conferring", reason: "grant", cover, sentenceCover, extras, granteeMatch, clause,
      };
      if (!best || reading.sentenceCover > best.sentenceCover
        || (reading.sentenceCover === best.sentenceCover && reading.extras < best.extras)) best = reading;
    } else if (clause.verbStem === act.verbStem) {
      verbOnly = true;
    } else if (sentenceCover >= 1 && sentenceCover < act.objectStems.length) {
      // The grant sentence itself is on the asked procedure but grants another act.
      differentAct = true;
    }
  }
  if (best) return best;
  // A grant of a different act, or a repeat, purpose, suitability or scope clause on the same
  // procedure, is a different aspect. The same verb with none of the asked object is not a
  // grant of the asked act; it is never served as one (STOP2) but on its own it is not demoted.
  if (differentAct) return { ...base, class: "different_aspect", reason: "different_act" };
  const markerSentence = normalise(paragraph.text).split(/(?<=[.;:])\s+/)
    .some((sentence) => DIFFERENT_ASPECT_MARKER.test(sentence) && overlap(new Set(contentStems(sentence)), act.objectStems) > 0);
  if (markerSentence) {
    return { ...base, class: "different_aspect", reason: "procedure_marker" };
  }
  if (verbOnly) return { ...base, class: "other", reason: "verb_without_object" };
  if (passiveNoActor) return { ...base, class: "other", reason: "passive_no_actor" };
  return { ...base, class: "other", reason: "unrelated" };
}

function isRevoked(unit: CiteTargetUnit): boolean {
  return [unit.heading, unit.sectionContent, unit.citationLabel].some((part) => REVOKED.test(normalise(String(part ?? ""))));
}

function readUnit(unit: CiteTargetUnit, act: ActorPowerAct, mode: ReadingMode): { classification: CiteTargetClassification; readings: ParagraphReading[] } {
  const revoked = isRevoked(unit);
  const split = paragraphsOf(unit);
  const readings = split.paragraphs.map((paragraph) => readParagraph(paragraph, act, revoked, mode));
  if (readings.length === 0) {
    // A pinpoint into a unit that does not split cleanly is never CONFERRING (C10-R (iii)).
    readings.push({
      label: unit.citationLabel, text: "", class: "other", reason: revoked ? "revoked" : "unclean_split",
      cover: 0, sentenceCover: 0, extras: 0, granteeMatch: false, clause: null, carriesAct: false,
    });
  }
  const conferring = readings.filter((reading) => reading.class === "conferring")
    .sort((a, b) => b.sentenceCover - a.sentenceCover || a.extras - b.extras);
  const pick = conferring[0]
    ?? readings.find((reading) => reading.reason === "verb_without_object")
    ?? readings.find((reading) => reading.class === "different_aspect")
    ?? readings[0];
  return {
    readings,
    classification: {
      sectionId: unit.sectionId,
      citationLabel: unit.citationLabel,
      class: pick.class,
      reason: pick.reason,
      paragraph: pick.class === "conferring" ? pick.label : null,
      cover: pick.cover,
      sentenceCover: pick.sentenceCover,
      extras: pick.extras,
      granteeMatch: pick.granteeMatch,
    },
  };
}

/** Classifies one unit by its own body text for the asked act (paragraph by paragraph). */
export function classifyCiteTarget(unit: CiteTargetUnit, act: ActorPowerAct, qualified = false): CiteTargetClassification {
  return readUnit(unit, act, qualified === true).classification;
}

/** Qualified condition: the stepped-over grant a unit's chosen clause was read through, or null. Off unless qualified is true. */
export function steppedOverOf(unit: CiteTargetUnit, act: ActorPowerAct, qualified = false): SteppedOver | null {
  if (qualified !== true) return null;
  const { classification, readings } = readUnit(unit, act, true);
  if (classification.class !== "conferring" || !classification.granteeMatch) return null;
  const chosen = readings.find((reading) => reading.label === classification.paragraph);
  return chosen?.clause?.steppedOver ?? null;
}

/**
 * STOP guards over a proposed serve. Fail closed: any hit means the item is withheld.
 * The primary is the first unit of the proposal unless an id is given.
 */
export function citeTargetStop(input: {
  act: ActorPowerAct;
  before: readonly CiteTargetUnit[];
  candidates: readonly CiteTargetUnit[];
  after: readonly CiteTargetUnit[];
  primaryId?: string | null;
  qualified?: boolean;
}): CiteTargetStop | null {
  const mode: ReadingMode = input.qualified === true;
  if (input.before.length === 0 && input.after.length > 0) return "stop7_non_serve";
  if (input.after.length === 0) return null;
  const candidateIds = new Set(input.candidates.map((unit) => unit.sectionId));
  const primary = input.after.find((unit) => unit.sectionId === input.primaryId) ?? input.after[0];
  if (!candidateIds.has(primary.sectionId)) return "stop3_outside_candidates";
  const primaryClass = classifyCiteTarget(primary, input.act, mode);
  if (primaryClass.reason === "revoked") return "stop6_revoked";
  if (primaryClass.reason === "verb_without_object") return "stop2_verb_without_object";
  if (primaryClass.class === "different_aspect") return "stop1_different_aspect";
  if (primaryClass.class !== "conferring") return "primary_not_conferring";
  for (const unit of input.after) {
    if (unit.sectionId === primary.sectionId) continue;
    if (!candidateIds.has(unit.sectionId)) return "coserve_outside_candidates";
    const unitClass = classifyCiteTarget(unit, input.act, mode);
    if (unitClass.reason === "revoked") return "stop6_revoked";
    if (unitClass.class === "different_aspect") return "stop1_different_aspect";
    if (unitClass.class !== "conferring") return "coserve_not_conferring";
  }
  return null;
}

function baseLabel(label: string): string {
  return label.replace(PINPOINT, "").trim().toLowerCase();
}

function emptyMonitor(): CiteTargetMonitor {
  return {
    actorPower: 1, acted: 0, servedConferring: 0, withheldNoConferring: 0, notServedBefore: 0,
    demoted: {}, changed: null, coServed: 0, added: [], flags: {}, stop: null, mon5: {},
  };
}

function countMon5(monitor: CiteTargetMonitor, reason: CiteTargetMon5Reason, label: string): void {
  const row = monitor.mon5[reason] ?? {};
  row[label] = (row[label] ?? 0) + 1;
  monitor.mon5[reason] = row;
}

/**
 * True when a unit that is not CONFERRING still speaks of the asked act (its verb and an object
 * word) in an OTHER paragraph: dropping it drops a qualification. A DIFFERENT-ASPECT or revoked
 * paragraph is demoted, not a qualification.
 */
function carriesQualification(unit: CiteTargetUnit, act: ActorPowerAct, mode: ReadingMode): boolean {
  return readUnit(unit, act, mode).readings.some((reading) => reading.class === "other" && reading.reason !== "revoked" && reading.carriesAct);
}

/**
 * L1: after a route fail-closed the item is withheld, so the monitor no longer describes
 * the withdrawn proposal: no after list, no added or co-served units, no flags, no trims.
 */
export function citeTargetFailClosed(monitor: CiteTargetMonitor, stop: CiteTargetStop): void {
  monitor.stop = stop;
  monitor.servedConferring = 0;
  if (monitor.changed) monitor.changed = { ...monitor.changed, after: [] };
  monitor.coServed = 0;
  monitor.added = [];
  monitor.flags = {};
  delete monitor.mon5.trimmed_to_conferring;
  delete monitor.mon5.late_added_dropped;
}

/**
 * Applies the cite-target rule to an item that was already served.
 * served: the pre-change serve set. candidates: the code-admitted candidate set.
 * allowSwapIn false keeps the choice inside the served set.
 */
export function applyCiteTargetRule<T extends CiteTargetUnit>(input: {
  question: string;
  served: readonly T[];
  candidates: readonly T[];
  allowSwapIn?: boolean;
  /** Offline qualified-condition trial: the caller's request-scoped selector. Off when absent. */
  qualifiedCondition?: boolean;
}): CiteTargetResult<T> {
  const baseline = applyCiteTargetRuleOnce(input, false);
  // Qualified condition: only a baseline withhold is tried again with the stepped-over reading. A baseline serve is returned as is.
  if (input.qualifiedCondition !== true || !baseline.applies || baseline.authorities.length > 0 || !baseline.act) return baseline;
  const act = baseline.act;
  if (act.namedActorStem === null) return baseline;
  const recovered = applyCiteTargetRuleOnce(input, true);
  if (recovered.authorities.length === 0 || !recovered.primaryId) return baseline;
  const primary = recovered.authorities.find((unit) => unit.sectionId === recovered.primaryId);
  if (!primary || !steppedOverOf(primary, act, true)) return baseline;
  // Every recovered unit must be the far-side holder of the asked act; nothing else is carried in.
  if (recovered.authorities.some((unit) => !steppedOverOf(unit, act, true))) return baseline;
  return { ...recovered, label: "qualified", qualified: true };
}

function applyCiteTargetRuleOnce<T extends CiteTargetUnit>(input: {
  question: string;
  served: readonly T[];
  candidates: readonly T[];
  allowSwapIn?: boolean;
}, mode: ReadingMode): CiteTargetResult<T> {
  const act = parseActorPowerQuestion(input.question);
  const served = [...input.served];
  if (!act) {
    return { applies: false, act: null, authorities: served, label: null, primaryId: null, demotedIds: [], monitor: null };
  }
  const monitor = emptyMonitor();
  if (served.length === 0) {
    // A non-serve of any origin is never acted on.
    monitor.notServedBefore = 1;
    return { applies: false, act, authorities: served, label: null, primaryId: null, demotedIds: [], monitor };
  }
  const servedIds = new Set(served.map((unit) => unit.sectionId));
  const pool: T[] = [];
  for (const unit of [...input.candidates, ...served]) {
    if (!pool.some((item) => item.sectionId === unit.sectionId)) pool.push(unit);
  }
  const candidateIds = new Set(input.candidates.map((unit) => unit.sectionId));
  const read = new Map(pool.map((unit) => [unit.sectionId, readUnit(unit, act, mode)]));
  const classOf = (unit: T) => (read.get(unit.sectionId) as ReturnType<typeof readUnit>).classification;
  const demoted = pool.filter((unit) => classOf(unit).class === "different_aspect");
  for (const unit of demoted) monitor.demoted[unit.citationLabel] = (monitor.demoted[unit.citationLabel] ?? 0) + 1;
  // Spec 2.3(4), literal: the rule acts on every already-served actor-power item.
  monitor.acted = 1;
  const withhold = (stop: CiteTargetStop | null): CiteTargetResult<T> => {
    monitor.stop = stop;
    if (!stop) {
      monitor.withheldNoConferring = 1;
      // MON5: every pre-change served unit is withheld, by the reason its own text gives.
      for (const unit of served) countMon5(monitor, classOf(unit).reason === "verb_without_object" ? "verb_without_object" : "no_conferring", unit.citationLabel);
    }
    monitor.changed = { before: served.map((unit) => unit.citationLabel), after: [], paragraph: null };
    return { applies: true, act, authorities: [], label: "withheld", primaryId: null, demotedIds: demoted.map((unit) => unit.sectionId), monitor };
  };
  const eligible = pool.filter((unit) => classOf(unit).class === "conferring"
    && candidateIds.has(unit.sectionId)
    && (input.allowSwapIn !== false || servedIds.has(unit.sectionId)));
  if (eligible.length === 0) return withhold(null);
  const order = (unit: T) => pool.indexOf(unit);
  const ranked = [...eligible].sort((a, b) => {
    const x = classOf(a);
    const y = classOf(b);
    return y.sentenceCover - x.sentenceCover
      || x.extras - y.extras
      || Number(y.granteeMatch) - Number(x.granteeMatch)
      || Number(servedIds.has(b.sectionId)) - Number(servedIds.has(a.sectionId))
      || order(a) - order(b);
  });
  const primary = ranked[0];
  const coServed = served.filter((unit) => unit.sectionId !== primary.sectionId && eligible.includes(unit));
  const keep = new Set([primary.sectionId, ...coServed.map((unit) => unit.sectionId)]);
  const authorities = servedIds.has(primary.sectionId)
    ? served.filter((unit) => keep.has(unit.sectionId))
    : [primary, ...coServed];
  const stop = citeTargetStop({ act, before: served, candidates: input.candidates, after: authorities, primaryId: primary.sectionId, qualified: mode });
  if (stop) return withhold(stop);

  // Qualifications. Carried ones travel in a served unit; any other one labels the answer partial.
  const primaryReadings = (read.get(primary.sectionId) as ReturnType<typeof readUnit>).readings;
  const primaryParagraph = classOf(primary).paragraph;
  const chosen = primaryReadings.find((reading) => reading.label === primaryParagraph) ?? null;
  const servedNow = new Set(authorities.map((unit) => unit.sectionId));
  const flags = new Map<CiteTargetFlag, boolean>();
  const raise = (flag: CiteTargetFlag, carried: boolean) => flags.set(flag, (flags.get(flag) ?? true) && carried);
  const primaryBase = baseLabel(primaryParagraph ?? primary.citationLabel);
  // A sibling form is another CONFERRING paragraph of the same numbered unit (2.3(1)). Another
  // unit that confers the same act is a co-authority candidate, not a qualification.
  for (const unit of pool) {
    for (const reading of (read.get(unit.sectionId) as ReturnType<typeof readUnit>).readings) {
      if (reading.class !== "conferring" || reading.label === primaryParagraph) continue;
      if (baseLabel(reading.label) !== primaryBase) continue;
      raise("sibling_form", servedNow.has(unit.sectionId));
    }
  }
  if (chosen && !chosen.granteeMatch) raise("non_grantee", false);
  if (chosen?.clause && CONSENT.test(chosen.clause.sentence)) raise("consent_split", true);
  if (chosen && CONDITION.test(normalise(chosen.text))) raise("condition_in_unit", true);
  for (const unit of pool) {
    if (servedNow.has(unit.sectionId) && unit.sectionId !== primary.sectionId) continue;
    for (const reading of (read.get(unit.sectionId) as ReturnType<typeof readUnit>).readings) {
      if (reading.class === "conferring" || reading.label === primaryParagraph) continue;
      if (baseLabel(reading.label) !== primaryBase) continue;
      const stems = new Set(contentStems(reading.text));
      if (!stems.has(act.verbStem) || overlap(stems, act.objectStems) === 0) continue;
      raise("sibling_condition", servedNow.has(unit.sectionId));
    }
  }
  // Trims: a served unit that is not kept is dropped. If it speaks of the asked act, the
  // answer loses a qualification and is labelled partial (2.3(4), 2.4).
  for (const unit of served) {
    if (servedNow.has(unit.sectionId)) continue;
    countMon5(monitor, "trimmed_to_conferring", unit.citationLabel);
    if (baseLabel(unit.citationLabel) !== primaryBase && carriesQualification(unit, act, mode)) raise("dropped_qualification", false);
  }
  for (const flag of flags.keys()) monitor.flags[flag] = 1;
  const label: CiteTargetLabel = flags.size === 0 ? "full" : [...flags.values()].every(Boolean) ? "qualified" : "partial";
  monitor.servedConferring = 1;
  monitor.coServed = authorities.length - 1;
  monitor.added = authorities.filter((unit) => !servedIds.has(unit.sectionId)).map((unit) => unit.citationLabel);
  const before = served.map((unit) => unit.citationLabel);
  const after = authorities.map((unit) => unit.citationLabel);
  const pickedBefore = served[0]?.sectionId === primary.sectionId;
  if (!pickedBefore || before.join("\n") !== after.join("\n")) {
    monitor.changed = { before, after, paragraph: primaryParagraph };
  }
  return { applies: true, act, authorities, label, primaryId: primary.sectionId, demotedIds: demoted.map((unit) => unit.sectionId), monitor };
}

/**
 * STOP4: the existing withhold-only guard runs after the rule, unchanged. If that
 * guard would have withheld the pre-change set, the item stays withheld.
 */
export function citeTargetGuardStop<T extends CiteTargetUnit>(input: {
  before: readonly T[];
  guardedAfter: readonly T[];
  keep: (unit: T) => boolean;
}): CiteTargetStop | null {
  if (input.guardedAfter.length === 0) return null;
  return input.before.filter(input.keep).length === 0 ? "stop4_guard_withhold" : null;
}

/**
 * Spec 2.3(9): units added after the rule by a later route step. A late unit that is not
 * CONFERRING is dropped and the item stays served; the item is withheld only when the primary
 * or a CONFERRING unit fails a STOP guard. A dropped unit that speaks of the act sets partial.
 */
export function citeTargetLatePass<T extends CiteTargetUnit>(input: {
  act: ActorPowerAct;
  before: readonly T[];
  ruled: readonly T[];
  candidates: readonly T[];
  after: readonly T[];
  primaryId: string | null;
  qualified?: boolean;
}): { authorities: T[]; dropped: T[]; partial: boolean; stop: CiteTargetStop | null } {
  const mode: ReadingMode = input.qualified === true;
  const ruledIds = new Set(input.ruled.map((unit) => unit.sectionId));
  const dropped: T[] = [];
  const kept: T[] = [];
  for (const unit of input.after) {
    if (!ruledIds.has(unit.sectionId) && classifyCiteTarget(unit, input.act, mode).class !== "conferring") dropped.push(unit);
    else kept.push(unit);
  }
  const partial = dropped.some((unit) => carriesQualification(unit, input.act, mode));
  if (kept.length === 0) return { authorities: [], dropped, partial, stop: null };
  const stop = citeTargetStop({ act: input.act, before: input.before, candidates: input.candidates, after: kept, primaryId: input.primaryId, qualified: mode });
  return stop ? { authorities: [], dropped, partial, stop } : { authorities: kept, dropped, partial, stop: null };
}

/** MON5 for units the late pass dropped. */
export function citeTargetCountLateDrops(monitor: CiteTargetMonitor, dropped: readonly CiteTargetUnit[]): void {
  for (const unit of dropped) countMon5(monitor, "late_added_dropped", unit.citationLabel);
}
