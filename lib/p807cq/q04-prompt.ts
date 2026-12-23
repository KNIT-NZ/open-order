import { corpusVocabulary } from "@/lib/corpus-vocabulary-data";
import { Q04_INSTRUCTION_LINES } from "@/lib/p807cq/q04-instructions";
import { frozenSourceHeader, type P807SourceAuthority } from "@/lib/p807cq/source-body";
import { deriveScopeVerdicts, type ScopeVerdict } from "@/lib/p807cq/scope-verdicts";

export type P807Exchange = {
  systemInstruction: string;
  prompt: string;
  /** The text the guard reads. It contains the same sources as the prompt. */
  body: string;
  verdicts: Record<string, ScopeVerdict>;
};

function lineIndex(prefix: string): number {
  const index = Q04_INSTRUCTION_LINES.findIndex((line) => line.startsWith(prefix));
  if (index < 0) throw new Error("p807cq_prompt_unavailable");
  return index;
}

function sourceBlocks(authorities: readonly P807SourceAuthority[], kind: "so" | "sr" | "app"): string[] {
  const blocks: string[] = [];
  for (const authority of authorities) {
    const header = frozenSourceHeader(authority.citationLabel);
    if (!header) continue;
    const isSo = header.startsWith("[SO ");
    const isSr = header.startsWith("[Speaker ruling ");
    const isApp = header.startsWith("[Appendix ");
    if (kind === "so" && !isSo) continue;
    if (kind === "sr" && !isSr) continue;
    if (kind === "app" && !isApp) continue;
    const content = String(authority.sectionContent ?? "").replace(/\r\n/g, "\n").trim();
    blocks.push(content ? `${header}\n${content}` : header);
  }
  return blocks;
}

function checklist(authorities: readonly P807SourceAuthority[]): string[] {
  const lines: string[] = [];
  for (const authority of authorities) {
    const header = frozenSourceHeader(authority.citationLabel);
    const match = header ? /^\[SO (\d+[A-Za-z]?)\]$/.exec(header) : null;
    if (!match) continue;
    const pins = [...String(authority.sectionContent ?? "").matchAll(/\(\d+[A-Za-z]?\)(?:\([0-9A-Za-z]+\))*/g)]
      .map((item) => item[0]);
    const unique: string[] = [];
    for (const pin of pins) {
      if (!unique.includes(pin)) unique.push(pin);
    }
    const items = unique.length === 0
      ? ["1=whole"]
      : unique.map((pin, index) => `${index + 1}=${pin}`);
    lines.push(`SO ${match[1]}: ${items.join(" ")}`);
  }
  return lines;
}

function verdictLines(verdicts: Record<string, ScopeVerdict>): string[] {
  return Object.entries(verdicts).map(([label, verdict]) => `SCOPE-VERDICT [Speaker ruling ${label}]: ${verdict}`);
}

/**
 * The Q04 instructions, with this question and these retrieved sources in the
 * slots the shared instructions leave for them. The per-record evaluation
 * bodies are not used.
 */
export function buildP807Exchange(input: {
  question: string;
  authorities: readonly P807SourceAuthority[];
}): P807Exchange {
  const lines = Q04_INSTRUCTION_LINES;
  const questionAt = lineIndex("Question:");
  const sourcesAt = lineIndex("Sources:");
  const ordersAt = lineIndex("Standing Orders 2026 excerpts:");
  const rulingsAt = lineIndex("Speakers rulings excerpts:");
  const instructionsAt = lineIndex("Instructions for your answer.");
  const sweepAt = lineIndex("SWEEP <Standing Order label>:");
  const part3At = lineIndex("Part 3, ANSWER.");
  const verdicts = deriveScopeVerdicts(input.question, input.authorities);
  const promptLines = [
    ...lines.slice(questionAt, sourcesAt),
    input.question.trim(),
    ...lines.slice(sourcesAt, ordersAt + 1),
    ...sourceBlocks(input.authorities, "so"),
    ...lines.slice(rulingsAt, rulingsAt + 1),
    ...sourceBlocks(input.authorities, "sr"),
    ...sourceBlocks(input.authorities, "app"),
    ...lines.slice(instructionsAt, sweepAt),
    ...verdictLines(verdicts),
    ...lines.slice(sweepAt, part3At),
    ...checklist(input.authorities),
    ...lines.slice(part3At),
  ];
  const systemInstruction = lines.slice(0, questionAt).filter((line) => line.trim()).join("\n");
  const prompt = promptLines.join("\n");
  return {
    systemInstruction,
    prompt,
    body: `${systemInstruction}\n${prompt}`,
    verdicts,
  };
}

const PART3_HEADING = /^\s*part\s+3\s*,\s*answer\b\.?\s*/i;
const PART1_HEADING = /^\s*part\s+1\s*,\s*conditions\b/i;
const PART2_HEADING = /^\s*part\s+2\s*,/i;
/** Scratchpad lines that must not be shown or checked as the answer. */
const SCRATCHPAD_LINE = /^\s*(?:part\s+[12]\s*,|part\s+3\s*,\s*answer\b|condition\s+\d+\s*:|placement\s+question_conditions\b|question-act\s+|scope\s+|sweep\s+)/i;

/** Active only when the value is exactly "1". Any other value leaves stripping unchanged. */
export const SCOPE_PROSE_KEEP_ENV = "OPEN_ORDER_SCOPE_PROSE_KEEP";

export function scopeProseKeepFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[SCOPE_PROSE_KEEP_ENV] === "1";
}

/**
 * A ruling id such as 20/1 in the label head of a SCOPE line.
 * A fraction later in a sentence, such as 2/3, is not this prefix.
 */
const RULING_ID_PREFIX = /^\s*scope\s+(?:(?!of\b)\S+\s+){0,6}\d+\/\d+\b\s*(?::|$)/i;

/**
 * The prompt slot line, with pipes in any order, or the same slot names written in capitals without pipes.
 */
const SCOPE_SLOT_BODY = /\|[\s\S]*\b(?:[Ss]ource\s+[Aa]ctor|[Aa]ction|[Oo]bject|[Pp]roceeding)\b|\b(?:[Ss]ource\s+[Aa]ctor|[Aa]ction|[Oo]bject|[Pp]roceeding)\b[\s\S]*\||\b(?:ACTOR|ACTION|OBJECT|PROCEEDING)\b[\s\S]*\b(?:ACTOR|ACTION|OBJECT|PROCEEDING)\b/;

const COPULA_OR_MODAL = /^(?:is|are|was|were|be|been|being|am|remains?|appears?|seems?|looks?|stays?|may|might|must|shall|should|can|could|will|would|do|does|did|has|have|had)$/i;
const PROSE_CHAR = /[^\p{L}\p{M}\p{N}\s.,;:!?()'"\u2018\u2019\u201C\u201D\u201E\u201F\u00AB\u00BB\u2026\u2010\u2011\u2012\u2013\u2014\u2015\u2212/|\-\[\] ]/u;
/** A kept Scope sentence has at least this many words. Dropping it keeps label fragments. */
const SCOPE_SENTENCE_MIN_WORDS = 3;
/** Extent of a scope. A bare comparison adjective is not this predicate. */
const EXTENT_WORD = /^(?:narrow|wide|broad|few|open|closed|limited|small|large|tight|general|restricted|specific)$/i;
/** A noun that does not refer to a place, body, or proceeding. */
const DUMMY_NOUN = /^(?:thing|things|one|ones|act|acts|fours|substance|kind|kinds|sort|sorts|type|types)$/i;
/** Other scratchpad kinds, and a later Scope word judged by the same prose decision. */
const LATER_SCRATCHPAD = /\s+(?:part\s+[12]\s*,|part\s+3\s*,\s*answer\b|condition\s+\d+\s*:|placement\s+question_conditions\b|question-act\s+|sweep\b|scope\b)/ig;
const SENTENCE_CITATION = /\s*\[(?:so|s\.?\s*o\.?|standing\s+orders?|sr|s\.?\s*r\.?|speakers?'?s?\s+rulings?)\s+[\d/]+\](?=\s*(?:[.)]|$))/gi;

function plainWord(token: string): string {
  return token.replace(/^[^\p{L}\p{N}/]+|[^\p{L}\p{N}/]+$/gu, "");
}

/** Compatibility forms: fullwidth digits, dotted or glued codes, and hyphenated verdicts. */
function normalizeScopeLine(line: string): string {
  return line.normalize("NFKC")
    .replace(/\p{Pd}/gu, "-")
    .replace(/\b(same|different)\s*-\s*(acts?)\b/gi, "$1 $2")
    .replace(/\b(same|different)(acts?)\b/gi, "$1 $2")
    .replace(/\b((?:[A-Za-z]\.){1,4})(?=\s*\d)/g, (code) => code.replace(/\./g, ""))
    .replace(/\b(so|sr)(?=\d)/gi, "$1 ")
    .replace(/\(\s*(\d+\/\d+|[A-Za-z.]{1,6}\s*\d+(?:\/\d+)?)\s*\)/g, " $1 ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Sentence-final citations. A bracket used as the label, before the predicate, stays. */
function withoutSentenceCitations(line: string): string {
  return line.replace(SENTENCE_CITATION, " ").replace(/\s+/g, " ").trim();
}

function wordIsVerb(token: string): boolean {
  const word = plainWord(token);
  if (!word || !/\p{L}/u.test(word)) return false;
  if (COPULA_OR_MODAL.test(word)) return true;
  if (/^[\p{L}]{4,}(?:ies|es|ed|s)$/iu.test(word)) return true;
  return /^[\p{L}]{3}s$/iu.test(word) && !/^(?:this|thus|plus)$/i.test(word);
}

function instrumentWord(word: string): boolean {
  return /^(?:orders?|rulings?|rules?|appendices|appendix|standing|speakers?)$/i.test(word);
}

function contentTokens(text: string): string[] {
  return text.split(/\s+/).map(plainWord).filter((word) => /\p{L}|\p{N}/u.test(word));
}

function verbIndex(tokens: string[]): number {
  let weak = -1;
  let finite = -1;
  let later = -1;
  for (let i = 0; i < tokens.length; i += 1) {
    const word = plainWord(tokens[i] ?? "");
    if (!word || instrumentWord(word)) continue;
    if (COPULA_OR_MODAL.test(word)) {
      finite = i;
      break;
    }
    if (!wordIsVerb(tokens[i] ?? "")) continue;
    if (weak < 0) weak = i;
    else later = i;
  }
  if (finite >= 0 && weak >= 0 && weak < finite) {
    const between = tokens.slice(weak + 1, finite).map(plainWord).join(" ");
    if (!/\b(?:when|that|which|who|whom|whose|if|because|while|where|before|after)\b/i.test(between)) return finite;
  }
  if (weak >= 0 && later >= 0) {
    const word = plainWord(tokens[weak] ?? "");
    const between = tokens.slice(weak + 1, later).map(plainWord).join(" ");
    const plural = /s$/i.test(word) && !/(?:ies|es|ed)$/i.test(word);
    if (plural && !/\b(?:when|that|which|who|whom|whose|if|because|while|where|before|after)\b/i.test(between)) return later;
  }
  if (weak >= 0) return weak;
  return finite;
}

function textBeforePredicate(rest: string): string {
  const tokens = rest.split(/\s+/);
  const verbAt = verbIndex(tokens);
  return verbAt < 0 ? rest : tokens.slice(0, verbAt).join(" ");
}

/** The prompt's same-act or different-act verdict, in any hyphen, spacing, or position. */
function sameOrDifferentActLabel(bare: string): boolean {
  if (/\b(?:same|different)\b/i.test(bare)) return true;
  const complement = predicateComplement(bare);
  return /\bacts?\b/i.test(complement) && !/\b(?:of|to|between|when|while|where)\b/i.test(complement);
}

/** A code, a ruling id, a bracketed identifier, or a bare authority noun used as the label. */
function authorityLabelHead(head: string): boolean {
  if (/\[[^\]]*\d[^\]]*\]/.test(head)) return true;
  const ruling = /\d+\/\d+\b/g;
  let found = ruling.exec(head);
  while (found) {
    const after = head.slice(found.index + found[0].length);
    if (!/^\s+of\s+(?:the|a|an|this|that)\b/i.test(after)) return true;
    found = ruling.exec(head);
  }
  if (/(?:^|\s)[A-Za-z]{1,4}\s+\d+\b/.test(head)) return true;
  if (/\b(?:orders?|rulings?|rules?|appendices|appendix)\s+\d/i.test(head)) return true;
  const words = head.split(/\s+/).map(plainWord).filter(Boolean);
  if (!words.some((word) => /^(?:orders?|rulings?|rules?|appendices|appendix)$/i.test(word))) return false;
  return !words.some((word) => /^(?:of|and|the|a|an|this|that|on|in|for|about|at|from|with|by)$/i.test(word));
}

/** Slot names used as labels. "the action and the object of the motion" is one noun phrase. */
function slotList(bare: string): boolean {
  const names = /\b(actors?|actions?|objects?|proceedings?)\b/gi;
  let count = 0;
  let found = names.exec(bare);
  while (found) {
    const before = bare.slice(Math.max(0, found.index - 4), found.index);
    const after = bare.slice(found.index + found[0].length);
    const ordinaryNoun = /^\s+(?:of|and)\b/i.test(after) || /\bto\s+$/i.test(before);
    if (!ordinaryNoun) count += 1;
    found = names.exec(bare);
  }
  return count >= 2;
}

/** A scratchpad field, including a plural or shortened condition field. */
function scratchpadField(bare: string): boolean {
  if (/\bthe ruling attaches\b/i.test(bare) || /\battached\s*:/i.test(bare)) return true;
  const colon = bare.indexOf(":");
  if (colon < 0) return false;
  const left = bare.slice(0, colon).replace(/^scope\s+/i, "");
  const right = bare.slice(colon + 1);
  if (right.includes(":")) return true;
  const ordinaryLeft = /\b(?:of|the|a|an|this|that)\b/i.test(left) && left.split(/\s+/).filter(Boolean).length >= 2;
  const rightClause = /\b(?:is|are|was|were|may|might|can|could|shall|should|will|would|must)\b/i.test(right);
  return !ordinaryLeft || !rightClause;
}

function predicateComplement(bare: string): string {
  const rest = bare.replace(/^scope\s+/i, "");
  const tokens = rest.split(/\s+/);
  const verbAt = verbIndex(tokens);
  return verbAt < 0 ? "" : tokens.slice(verbAt + 1).join(" ");
}

function headWord(text: string): string {
  const skip = /^(?:the|a|an|of|to|into|within|between|among|across|in|on|at|for|from|with|by|and|or|not|very|so|too|still|its|this|that|these|those|any|all|be|been|being|as|earlier|later|same|different)$/i;
  for (const word of contentTokens(text)) {
    if (skip.test(word) || /^\d/.test(word)) continue;
    return word;
  }
  return "";
}

function sameNoun(left: string, right: string): boolean {
  const stem = (word: string) => word.toLowerCase().replace(/s$/, "");
  return !!left && !!right && stem(left) === stem(right);
}

/** The noun the Scope phrase is about, as in "of the ruling" or "of the sitting". */
function subjectNoun(before: string): string {
  const found = before.match(/\bof\s+(?:the|a|an|this|that)\s+((?:\p{L}+\s+){0,3}\p{L}+)/iu);
  if (!found) return "";
  const words = found[1].split(/\s+/);
  return words[words.length - 1] ?? "";
}

function clauseTokens(clause: string, first: boolean): string[] {
  const rest = first ? clause.replace(/^scope\s+/i, "") : clause;
  return contentTokens(rest);
}

function verbStem(verb: string): string {
  return verb.toLowerCase().replace(/(?:ies|es|ed|ing|s)$/u, "");
}

/**
 * Nouns that name a likeness, imitation, reflection, substitution or coincidence.
 * A verb carries that relation when its stem is the start of one of these nouns.
 */
const RELATION_NOUN = ["imitation", "reflection", "coincidence", "substitution", "replacement"];

/** A verb that says one proceeding is the same as another, with or without a preposition. */
function sharesRelation(stem: string): boolean {
  if (/^equa/.test(stem)) return true;
  if (stem.length < 5) return false;
  return RELATION_NOUN.some((noun) => {
    const n = Math.min(stem.length, noun.length);
    let i = 0;
    while (i < n && stem[i] === noun[i]) i += 1;
    return i >= 5;
  });
}

function likenessVerb(verb: string, complement: string): boolean {
  const stem = verbStem(verb);
  if (/^(?:resembl|correspond|equat|mirror|cop|duplicat|parallel|echo|match)$/.test(stem)) return true;
  if (sharesRelation(stem)) return true;
  return /^(?:stand|serv)$/.test(stem) && /^(?:for|as|up)\b/i.test(complement);
}

/** A straight or curly apostrophe, including the modifier letter apostrophe. */
const POSSESSIVE = /['’ʼ]s\s+/u;
/** A single word that locates the scope: a place, body, proceeding or time. */
const ORDINARY_PLACE = /^(?:committees?|motions?|debates?|sittings?|parliaments?|chambers?|procedures?|members?|adjournments?|lobbies|lobby|floors?|readings?|times?|orders?|questions?)$/i;
/** Parliamentary words. An ordinary topic of a proceeding is one of these, read as business of the House. */
const PARLIAMENTARY_TOPIC = new Set(corpusVocabulary.map((word) => word.toLowerCase()));

function withoutDegree(text: string): string {
  let rest = text.trim();
  const degree = /^(?:very|still|quite|more|most|so|too|rather|fairly|somewhat|even|just|only)\s+/iu;
  while (degree.test(rest)) rest = rest.replace(degree, "");
  return rest;
}

/** Prepositions. "about" topics; beside/as/like compare. The rest locate or measure. */
const LOCATIVE_PREP = /^(?:in|on|at|during|within|between|among|amongst|across|under|over|through|throughout|before|after|from|by|for|to|into|onto|upon|inside|outside|near|around|via|toward|towards|with|against|beyond|regarding|alongside)$/i;
/** A copula followed directly by one of these places the scope. for, by, via, with, against and regarding do not. */
const COPULA_LOCATIVE = /^(?:in|on|at|over|under|through|across|between|among|amongst|from|to|into|onto|upon|inside|outside|near|around|before|after|within|during|throughout|beyond)$/i;
const TOPIC_PREP = /^(?:about)$/i;
const COMPARATIVE_PREP = /^(?:as|beside|besides|like|unlike|versus|vs)$/i;

function knownPreposition(word: string): boolean {
  return LOCATIVE_PREP.test(word) || TOPIC_PREP.test(word) || COMPARATIVE_PREP.test(word);
}

function possessiveHead(np: string): string | null {
  const owned = np.match(POSSESSIVE);
  if (!owned || owned.index === undefined) return null;
  return np.slice(owned.index + owned[0].length);
}

function bareHouse(np: string): boolean {
  return /^houses?$/i.test(headWord(np)) && !/\bof\s+\p{L}/iu.test(np);
}

/** A modifier already used to name an ordinary body, time or instrument. Not a likeness. */
const PLACE_SPECIFIER = /^(?:select|standing|whole|first|second|third|fourth|fifth|next|last|previous)$/i;
const PROCEEDING_HEAD = /^(?:debates?|motions?|sittings?|proceedings?|questions?|readings?)$/i;

function placeWords(np: string): string[] {
  return contentTokens(np).filter((token) => !/^(?:the|a|an|this|that|these|those|its|of|for)$/i.test(token));
}

function wordPlaces(word: string): boolean {
  return ORDINARY_PLACE.test(word) || PLACE_SPECIFIER.test(word) || /^houses?$/i.test(word);
}

function knownWord(word: string): boolean {
  return wordPlaces(word) || asTopic(word);
}

/** "debating" is the participle of a place word. "oral" is an adjective the standing orders use. */
function ordinaryAdjective(word: string): boolean {
  if (PLACE_SPECIFIER.test(word)) return true;
  if (timeOfDay(word)) return true;
  if (/ing$/i.test(word)) {
    const stem = word.replace(/ing$/i, "");
    return knownWord(stem) || knownWord(`${stem}e`) || knownWord(word);
  }
  if (knownWord(`${word}r`) || knownWord(`${word}er`)) return true;
  return /(?:al|ic|ous|ive|ary|en|ish|ful|less|ent|ly)$/i.test(word) && knownWord(word);
}

/** The owner of a place is itself a place or a body, as in "the committee's lobby". */
function ordinaryOwner(np: string): boolean {
  return knownWord(headWord(np));
}

/**
 * The noun phrase is a likeness, imitation, reflection, substitution or coincidence
 * of another proceeding. That includes "X of Y", "X for Y", and a likeness that
 * modifies the proceeding. A content role is not this relation. The House of
 * Representatives is a body, not a likeness of one.
 */
function npCarriesLikeness(np: string): boolean {
  const owned = np.match(POSSESSIVE);
  if (owned && owned.index !== undefined) {
    const owner = np.slice(0, owned.index);
    const rest = np.slice(owned.index + owned[0].length);
    if (!ordinaryOwner(owner)) return true;
    return npCarriesLikeness(rest);
  }
  if (/\b(?:replicas?|counterparts?|correspondings?)\b/i.test(np)) return true;
  const word = headWord(np);
  if (DUMMY_NOUN.test(word)) return true;
  if (/^(?:copies|copy|equivalents?|substitutes?)$/i.test(word)) return true;
  const ofPhrase = np.match(/\b(?:of|for)\s+(?:(?:the|a|an|this|that)\s+)?(.+)$/iu);
  if (ofPhrase) {
    if (/^(?:subjects?|matters?|questions?)$/i.test(word)) return false;
    if (/^houses?$/i.test(word)) return false;
    const complement = ofPhrase[1] ?? "";
    if (wordPlaces(word) && positivelyAPlace(complement)) return false;
    return true;
  }
  return false;
}

/**
 * A noun that is not a place modifies a proceeding, so the phrase is a likeness of that proceeding.
 * An ordinary adjective or participle of a place is not this relation.
 */
function likenessCompound(np: string): boolean {
  const words = placeWords(np);
  if (words.length < 2) return false;
  const head = words[words.length - 1] ?? "";
  if (!PROCEEDING_HEAD.test(head)) return false;
  return words.slice(0, -1).some((token) => !wordPlaces(token) && !ordinaryAdjective(token) && !sittingOccasion(token, head));
}

/** The object can be read as a place, body, proceeding or time the scope occupies. */
function positivelyAPlace(np: string): boolean {
  if (npCarriesLikeness(np)) return false;
  if (/^houses?$/i.test(headWord(np)) && /\bof\s+\p{L}/iu.test(np)) return true;
  const owned = np.match(POSSESSIVE);
  if (owned && owned.index !== undefined) {
    const owner = np.slice(0, owned.index);
    const rest = np.slice(owned.index + owned[0].length);
    return ordinaryOwner(owner) && (positivelyAPlace(rest) || asTopic(headWord(rest)));
  }
  const ofPhrase = np.match(/\b(?:of|for)\s+(?:(?:the|a|an|this|that)\s+)?(.+)$/iu);
  if (ofPhrase && wordPlaces(headWord(np)) && positivelyAPlace(ofPhrase[1] ?? "")) return true;
  const words = placeWords(np);
  if (words.length === 0) return false;
  if (words.length === 1) return wordPlaces(words[0] ?? "");
  const head = words[words.length - 1] ?? "";
  const sitting = /^sittings?$/i.test(head);
  if (words.every((token) => wordPlaces(token))) return !sitting || words.slice(0, -1).every(sittingTime);
  if (!wordPlaces(head) && !asTopic(head)) return false;
  return words.slice(0, -1).every((token) => sitting ? sittingTime(token) : wordPlaces(token) || ordinaryAdjective(token) || sittingOccasion(token, head));
}

/** A parliamentary topic, including the plural of a word the standing orders use in the singular. */
function asTopic(word: string): boolean {
  const token = word.toLowerCase();
  if (!token || /^(?:copies|copy|equivalents?|substitutes?)$/i.test(token)) return false;
  if (PARLIAMENTARY_TOPIC.has(token)) return true;
  const singular = /ies$/i.test(token) ? `${token.slice(0, -3)}y` : token.replace(/(?:es|s)$/i, "");
  return singular.length >= 3 && singular !== token && PARLIAMENTARY_TOPIC.has(singular);
}

/** "about the bill" places the scope on that business. A likeness of another proceeding does not. */
function ordinaryTopic(np: string): boolean {
  if (npCarriesLikeness(np)) return false;
  if (positivelyAPlace(np) || bareHouse(np)) return true;
  if (likenessCompound(np)) return false;
  return asTopic(headWord(np));
}

/** Forms of one verb, without treating a longer word that merely begins the same way as the same verb. */
function verbForms(verb: string): string[] {
  const word = verb.toLowerCase();
  const forms = new Set<string>([word, verbStem(word)]);
  if (word.endsWith("ies") && word.length > 4) forms.add(`${word.slice(0, -3)}y`);
  if (word.endsWith("ied") && word.length > 4) forms.add(`${word.slice(0, -3)}y`);
  if (word.endsWith("es") && word.length > 3) forms.add(word.slice(0, -2));
  if (word.endsWith("s") && word.length > 3) forms.add(word.slice(0, -1));
  if (word.endsWith("ed") && word.length > 3) {
    forms.add(word.slice(0, -2));
    forms.add(word.slice(0, -1));
  }
  if (word.endsWith("ing") && word.length > 4) forms.add(word.slice(0, -3));
  return [...forms];
}

/** A part of the day. Twilight, dawn and dusk are that class, as morning and evening are. */
function timeOfDay(word: string): boolean {
  return /^(?:morning|afternoon|evening|night|noon|midday|twilight|dawn|dusk)s?$/i.test(word);
}

/**
 * The finite verb, or the participle after the copula, places or measures the scope.
 * The lemma must be that verb. A vocabulary word is not a placement merely by being one,
 * and a longer word that only shares a prefix is not that verb.
 */
function verbPlacesOrMeasures(verb: string): boolean {
  const forms = verbForms(verb);
  if (forms.some((item) => /^(?:follow|follows|following)$/i.test(item))) return false;
  if (forms.some((item) => EXTENT_WORD.test(`${item}ed`))) return true;
  const placed = /^(?:cover|concern|allow|apply|appl|extend|reach|govern|include|includ|span|sit|lie|fall|permit|object|encompass|embrace|embrac|rest|confine|confin|locate|locat|run|bound|base|measure|occupy|comprise|fill|hold|limit|contain|place)$/i;
  return forms.some((item) => placed.test(item));
}

/** "any member to object" measures what the scope permits. "to the debate" is a preposition, not this. */
function infinitiveMeasure(text: string): boolean {
  const found = text.match(/\bto\s+(?!the\b|a\b|an\b|this\b|that\b)(\p{L}+)/iu);
  if (!found || npCarriesLikeness(text)) return false;
  const action = found[1] ?? "";
  if (likenessVerb(action, "")) return false;
  return verbPlacesOrMeasures(action);
}

function isLikenessWord(word: string): boolean {
  if (/^(?:copies|copy|copied|equivalents?|substitutes?|replicas?|counterparts?|correspondings?|duplicates?)$/i.test(word)) return true;
  if (/^duplicat/i.test(word)) return true;
  return sharesRelation(word.toLowerCase()) || likenessVerb(word, "");
}

/**
 * "sunrise" is the sun plus a word the standing orders use. "sundry" only begins the same way.
 * A trailing "fast" does not make a word a time.
 */
function sunCompound(word: string): boolean {
  const token = word.toLowerCase();
  if (!token.startsWith("sun") || token.length <= 3) return false;
  const rest = token.slice(3);
  return rest.length >= 3 && PARLIAMENTARY_TOPIC.has(rest) && !isLikenessWord(rest);
}

/** The other part of a time compound is itself a time: a day, a night, a week, or a meal. */
function timeHead(word: string): boolean {
  return /^(?:day|night|week|meal)s?$/i.test(word) || timeOfDay(word) || seasonWord(word) || mealOccasion(word);
}

/**
 * The head of the compound is the time. daytime and lunchtime qualify.
 * bedtime, playtime and wartime do not, because bed, play and war are not times.
 */
function timeCompound(word: string): boolean {
  const token = word.toLowerCase();
  if (token === "weekend") return true;
  if (token.endsWith("night") && token.slice(0, -"night".length) === "over") return true;
  if (token.endsWith("time") && token.length > 4) return timeHead(token.slice(0, -"time".length));
  return sunCompound(token);
}

function seasonWord(word: string): boolean {
  return /^(?:winter|summer|autumn|spring)$/i.test(word);
}

/** A meal of the day is an occasion of a sitting, as a season is. */
function mealOccasion(word: string): boolean {
  return /^(?:breakfast|brunch|lunch|luncheon|tea|dinner|supper)s?$/i.test(word);
}

/** A day the standing orders name. */
function dayOfWeek(word: string): boolean {
  return /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(word);
}

/**
 * A time of a sitting. A vocabulary word that is not such a time, such as budget or bill, is not.
 * An unknown word is not.
 */
function sittingTime(word: string): boolean {
  if (timeOfDay(word) || seasonWord(word) || mealOccasion(word) || timeCompound(word) || dayOfWeek(word)) return true;
  if (/^(?:early|late)$/i.test(word) || PLACE_SPECIFIER.test(word)) return true;
  return /^(?:current|extended|opening|weekly|holidays?|recess)$/i.test(word);
}

/** A time of a sitting. A likeness of that sitting is not one, and neither is a bare vocabulary word. */
function sittingOccasion(word: string, head: string): boolean {
  if (!/^sittings?$/i.test(head) || isLikenessWord(word)) return false;
  return sittingTime(word);
}

/** "referred" undoubles to "refer". The doubled stem is not the verb the orders use. */
function participleBases(participle: string): string[] {
  const surface = participle.toLowerCase();
  const bases = verbForms(participle).filter((item) => item !== surface);
  const undoubled = bases
    .filter((item) => /(.)\1$/u.test(item))
    .map((item) => item.slice(0, -1));
  return [...bases, ...undoubled];
}

/** A noun of place or position in the standing orders. A business act is not one. */
function positionNoun(word: string): boolean {
  if (PROCEEDING_HEAD.test(word) || isLikenessWord(word)) return false;
  if (wordPlaces(word) && !/^orders?$/i.test(word)) return true;
  return PARLIAMENTARY_TOPIC.has(word) && /^(?:position|lodge|seat|ground|establish|centre|center|focus)$/i.test(word);
}

/**
 * Locative-state construction: a non-event participle places its subject in the object.
 * An act the orders conjugate, such as debated or passed, is an event even before "in".
 */
function participleLocates(participle: string): boolean {
  if (isLikenessWord(participle) || likenessVerb(participle, "")) return false;
  const surface = participle.toLowerCase();
  const bases = participleBases(participle);
  const known = (item: string) => item.length >= 3 && PARLIAMENTARY_TOPIC.has(item);
  if (bases.some((item) => PROCEEDING_HEAD.test(item) || isLikenessWord(item))) return false;
  if (known(surface) && bases.some((item) => known(item) && !positionNoun(item))) return false;
  if (known(surface) || bases.some((item) => known(item) && positionNoun(item))) return true;
  // A spatial-configuration state the orders do not record: stationed in, nested in, rooted in.
  return bases.some(spatialConfiguration);
}

/** Verbs of spatial configuration: the subject is put in a place. Not an event passive. */
function spatialConfiguration(word: string): boolean {
  return /^(?:stations?|installs?|plants?|nests?|roots?|anchors?|embeds?)$/i.test(word);
}

/** "confined to the debate" bounds the scope. A likeness participle does not. */
function participleBound(text: string): boolean {
  const found = text.match(/^(\p{L}+ed)\s+(\p{L}+)\s+(.+)$/iu);
  if (!found) return false;
  const participle = found[1] ?? "";
  const prep = found[2] ?? "";
  const object = found[3] ?? "";
  if (COMPARATIVE_PREP.test(prep) || !LOCATIVE_PREP.test(prep)) return false;
  if (likenessVerb(participle, object)) return false;
  if (bareHouse(object) && EXTENT_WORD.test(participle)) return false;
  if (!positivelyAPlace(object)) return false;
  if (/^(?:with|for)$/i.test(prep) && !EXTENT_WORD.test(participle) && !verbPlacesOrMeasures(participle)) return false;
  if (EXTENT_WORD.test(participle) || verbPlacesOrMeasures(participle)) return true;
  if (!/^(?:in|on|at|within|into|onto|by|to)$/i.test(prep)) return false;
  return participleLocates(participle);
}

/** The noun phrase after an extent word or at the start of the complement. Any preposition counts. */
function prepositionalObject(text: string): string | null {
  let body = withoutDegree(text);
  if (EXTENT_WORD.test(headWord(body))) body = body.replace(/^\S+\s+/, "");
  const found = body.match(/^(\p{L}+)\s+(.+)$/u);
  if (!found || !knownPreposition(found[1] ?? "")) return null;
  return found[2] ?? "";
}

/**
 * The object is another proceeding.
 * A possessive owner is skipped: the place or the copy is the head, with either apostrophe.
 * A direct object "the House" is that body. A prepositional "the House" equates with it.
 */
function objectIsOtherProceeding(np: string, direct = false): boolean {
  const owned = np.match(POSSESSIVE);
  if (owned && owned.index !== undefined) {
    return objectIsOtherProceeding(np.slice(owned.index + owned[0].length), direct);
  }
  if (/\b(?:replicas?|counterparts?|correspondings?)\b/i.test(np)) return true;
  const head = headWord(np);
  if (DUMMY_NOUN.test(head)) return true;
  if (direct) return false;
  return /^houses?$/i.test(head) && !/\bof\s+\p{L}/iu.test(np);
}

/** "the subject of the sitting" places the scope. "the subject of the replica" does not. */
function isContentRole(text: string): boolean {
  const found = text.match(/^(?:the|a|an)\s+(?:subjects?|matters?|questions?)\s+of\s+(?:the|a|an|this|that)\s+(.+)$/iu);
  if (!found) return false;
  const inner = found[1] ?? "";
  if (objectIsOtherProceeding(inner) || npCarriesLikeness(inner)) return false;
  return positivelyAPlace(inner) || bareHouse(inner) || PARLIAMENTARY_TOPIC.has(headWord(inner).toLowerCase());
}

/**
 * Scope of a proceeding is kept only when this complement places or measures that scope.
 * A likeness of another proceeding is neither, whether the verb or the governed noun carries it.
 * A locative preposition does not make that noun a place. An ordinary topic does place the scope.
 */
function positivelyPlacesOrMeasures(text: string, verb: string, copular: boolean, subject: string): boolean {
  if (likenessVerb(verb, text)) return false;
  const body = withoutDegree(text);
  if (/\blike\b/i.test(body)) return false;
  if (/\b(?:treated|considered|regarded|deemed)\b/i.test(body)) return false;
  const extent = EXTENT_WORD.test(headWord(body));
  const rest = extent ? body.replace(/^\S+\s+/, "") : body;
  const found = rest.match(/^(\p{L}+)\s+(.+)$/u);
  const prep = found?.[1] ?? "";
  if (found && knownPreposition(prep)) {
    const object = found[2] ?? "";
    if (COMPARATIVE_PREP.test(prep)) return false;
    if (extent && bareHouse(object)) return false;
    if (TOPIC_PREP.test(prep)) return copular && ordinaryTopic(object);
    if (copular) return COPULA_LOCATIVE.test(prep) && positivelyAPlace(object);
    if (!verbPlacesOrMeasures(verb)) return false;
    if (LOCATIVE_PREP.test(prep)) return positivelyAPlace(object);
    return false;
  }
  if (extent) return true;
  if (participleBound(body)) return true;
  if (isContentRole(body)) return true;
  if (/^\d+\s*\/\s*\d+\s+of\s+(?:the|a|an)\b/i.test(body)) return true;
  if (copular) return false;
  if (npCarriesLikeness(body) || objectIsOtherProceeding(body, true)) return false;
  if (infinitiveMeasure(body)) return true;
  if (verbPlacesOrMeasures(verb) && (positivelyAPlace(body) || ordinaryTopic(body))) return true;
  return false;
}

/**
 * Scope of a proceeding is equated with another proceeding.
 * Used when a later clause supplies the copula. A placement is not this relation.
 */
function equatesProceeding(subject: string, text: string, copular: boolean): boolean {
  if (!subject || !copular) return false;
  return !positivelyPlacesOrMeasures(text, "is", true, subject);
}

/** The complement places the scope in an ordinary place, body, proceeding or time. */
function locatingPhrase(text: string): boolean {
  const body = withoutDegree(text);
  const object = prepositionalObject(body);
  return !!object && !objectIsOtherProceeding(object) && !EXTENT_WORD.test(headWord(body));
}

/**
 * The complement itself is ordinary prose.
 * A participle, a likeness, or a complement that only repeats the subject is a verdict.
 * A following noun does not rescue that verdict. Location is not a fixed list of nouns.
 */
function ordinaryComplement(complement: string, copular: boolean, subject: string, verb: string): boolean {
  const text = withoutDegree(complement.replace(/^(?:be|been|being)\s+/i, "").trim());
  if (!text || /^(?:who|what|which|whom|whose)\b/i.test(text)) return false;
  if (subject) return positivelyPlacesOrMeasures(text, verb, copular, subject);
  if (likenessVerb(verb, text)) return false;
  if (equatesProceeding(subject, text, copular)) return false;
  const head = headWord(text);
  if (EXTENT_WORD.test(head)) return true;
  if (locatingPhrase(text)) return true;
  if (/^\d+\s*\/\s*\d+\s+of\s+(?:the|a|an)\b/i.test(text)) return true;
  if (isContentRole(text)) return true;
  const linked = text.match(/^(?:the|a|an)\s+\p{L}+\s+(?:of|for)\s+(?:the|a|an|this|that)\s+\p{L}+/iu);
  if (!subject && linked) return true;
  if (!subject && /^(?:may|might|can|could|shall|should|will|would)$/i.test(verb) && /^[\p{L}]{4,}ed$/iu.test(text)) return true;
  const single = text.match(/^(?:the|a|an)\s+(\p{L}+)$/iu);
  if (single && copular && !subject) {
    return !DUMMY_NOUN.test(single[1] ?? "");
  }
  if (/^(?:object|suspend|apply|agree|differ|cite|sit|remain)$/i.test(head) && !/^(?:the|a|an)\s/i.test(text)) return true;
  if (copular) return false;
  const last = contentTokens(text).filter((word) => !/^(?:the|a|an|of|to|and|as|earlier|later)$/i.test(word)).at(-1) ?? "";
  if (subject && sameNoun(last, subject)) return false;
  return /^when\b/i.test(text) || (!!last && !DUMMY_NOUN.test(last));
}

/** The predicate locates scope, measures its extent, or is an ordinary intransitive verb. */
function ordinaryPredicate(bare: string): boolean {
  const clauses = bare.split(/\s*[.;]\s*/).map((part) => part.trim()).filter(Boolean);
  const first = clauses[0] ?? "";
  if (!first) return false;
  const tokens = clauseTokens(first, true);
  const verbAt = verbIndex(tokens);
  if (verbAt < 0) {
    const continuation = clauses.slice(1).find((clause) => /^(?:is|are|was|were)\b/i.test(clause));
    if (continuation && /^scope\s+of\s+/i.test(first)) {
      const subject = subjectNoun(first.replace(/^scope\s+/i, ""));
      const complement = continuation.replace(/^(?:is|are|was|were)\s+/i, "");
      if (equatesProceeding(subject, complement, true)) return false;
    }
    const last = plainWord(tokens[tokens.length - 1] ?? "");
    const prev = plainWord(tokens[tokens.length - 2] ?? "");
    if (/^[\p{L}]{4,}$/u.test(last) && !instrumentWord(last) && !/^(?:the|a|an|of|and|this|that)$/i.test(prev)) return true;
    const nounPhrase = /^scope\s+of\s+(?:the|a|an|this|that)\b/i.test(first) || /^scope\s+and\s+\p{L}/iu.test(first);
    return nounPhrase && clauses.slice(1).some((clause) => verbIndex(clauseTokens(clause, false)) >= 0);
  }
  const colon = first.indexOf(":");
  if (colon >= 0 && /^scope\s+of\s+(?:the|a|an|this|that)\b/i.test(first.slice(0, colon))) {
    return clauseOrdinary(first.slice(colon + 1).trim());
  }
  return clauseOrdinary(first.replace(/^scope\s+/i, ""));
}

/** A clause is ordinary only when its own predicate is. A colon does not skip that judgment. */
function clauseOrdinary(clause: string): boolean {
  const tokens = contentTokens(clause);
  const verbAt = verbIndex(tokens);
  if (verbAt < 0) return false;
  const verb = plainWord(tokens[verbAt] ?? "");
  const complement = tokens.slice(verbAt + 1).join(" ");
  if (!complement) return true;
  const copular = /^(?:is|are|was|were|be|been|being|am|remains?|appears?|seems?|looks?|stays?|may|might|must|shall|should|can|could|will|would)$/i.test(verb);
  const before = tokens.slice(0, verbAt).join(" ");
  return ordinaryComplement(complement, copular, subjectNoun(before), verb);
}

/**
 * Kept only when the whole line, including its predicate, is ordinary prose.
 * A scratchpad class, or a line that is not positively that sentence, is not kept.
 */
function readsAsScopeProse(line: string): boolean {
  const bare = withoutSentenceCitations(normalizeScopeLine(line));
  if (!/^scope\s+\S/i.test(bare)) return false;
  if (PROSE_CHAR.test(bare) || bare.includes("|")) return false;
  const rest = bare.replace(/^scope\s+/i, "");
  const head = textBeforePredicate(rest);
  if (authorityLabelHead(head) || sameOrDifferentActLabel(bare) || slotList(bare) || scratchpadField(bare)) return false;
  const words = contentTokens(bare);
  return words.length >= SCOPE_SENTENCE_MIN_WORDS && ordinaryPredicate(bare);
}

/** True when the selector keeps this line: ordinary Scope prose, not a scratchpad label. */
export function scopeProseLineKept(line: string): boolean {
  if (!/^\s*scope(?:\s|$)/i.test(line)) return false;
  if (RULING_ID_PREFIX.test(line)) return false;
  if (SCOPE_SLOT_BODY.test(line)) return false;
  return readsAsScopeProse(line);
}

function scratchpadLine(line: string, keepScopeProse: boolean): boolean {
  if (!keepScopeProse) return SCRATCHPAD_LINE.test(line);
  if (/^\s*scope(?:\s|$)/i.test(line)) return !scopeProseLineKept(line);
  return SCRATCHPAD_LINE.test(line);
}

/** Cut a later piece only when that piece is itself a scratchpad label. */
function withoutLaterScratchpad(line: string): string {
  const pattern = new RegExp(LATER_SCRATCHPAD.source, LATER_SCRATCHPAD.flags);
  let match = pattern.exec(line);
  while (match) {
    if (match.index > 0) {
      const keyword = match[0];
      const structural = !/\bscope\b/i.test(keyword);
      const segment = line.slice(match.index).trim();
      if (structural || !readsAsScopeProse(segment)) {
        const head = line.slice(0, match.index).trimEnd();
        return readsAsScopeProse(head) ? head : line;
      }
    }
    match = pattern.exec(line);
  }
  return line;
}

function partHeadingKind(line: string): 1 | 2 | 3 | null {
  if (PART1_HEADING.test(line)) return 1;
  if (PART2_HEADING.test(line)) return 2;
  if (PART3_HEADING.test(line)) return 3;
  return null;
}

/** True when the draft uses the three-part Q04 headings, including "Part 3, ANSWER." */
export function isThreePartDraft(draft: string): boolean {
  const lines = String(draft ?? "").replace(/\r\n/g, "\n").split("\n");
  return lines.some((line) => partHeadingKind(line) === 1) && lines.some((line) => partHeadingKind(line) === 3);
}

/**
 * True when a Part 1, Part 2, or Part 3 heading is present, including a partial
 * draft that has only one of them. A standalone "Part 2," heading counts.
 * A complete three-part draft is also matched.
 */
export function hasThreePartHeading(draft: string): boolean {
  const lines = String(draft ?? "").replace(/\r\n/g, "\n").split("\n");
  return lines.some((line) => partHeadingKind(line) !== null);
}

/**
 * Part 3 body lines only, or null when that heading is absent or has no body.
 * A Part 1 or Part 2 section, including its unprefixed continuation lines, ends
 * at the next part heading and is left out. Heading lines themselves are not
 * part of the answer, including a later "Part 3, ANSWER." line.
 */
export function extractPart3Answer(draft: string): string | null {
  const lines = String(draft ?? "").replace(/\r\n/g, "\n").split("\n");
  const body: string[] = [];
  let inPart3 = false;
  let sawPart3 = false;
  for (const line of lines) {
    const kind = partHeadingKind(line);
    if (kind !== null) {
      inPart3 = kind === 3;
      if (kind === 3) {
        sawPart3 = true;
        const inline = line.replace(PART3_HEADING, "").trim();
        if (inline) body.push(inline);
      }
      continue;
    }
    if (inPart3) body.push(line);
  }
  if (!sawPart3) return null;
  const text = body.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return text || null;
}

/** Drop part headings and Part 1 or Part 2 scratchpad lines so they cannot be checked or served. */
export function stripPartScratchpad(text: string): string {
  const keepScopeProse = scopeProseKeepFromEnv();
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (keepScopeProse ? withoutLaterScratchpad(line) : line))
    .filter((line) => !scratchpadLine(line, keepScopeProse))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
