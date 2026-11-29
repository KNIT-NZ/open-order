import { HIERARCHY_FALLBACK_SENTENCE } from "@/lib/guard/fallback";
import {
  citationUnits,
  citesSo2Bytes,
  expandToShells,
  type CitationUnit,
} from "@/lib/guard/citations";
import { lexiconPhraseAt, type Lexeme, type Relation } from "@/lib/guard/lexicon";
import type { GuardAuthority, InterventionKind, InterventionRecord, MeaningFlag } from "@/lib/guard/types";

type EntityType =
  | "RULING"
  | "SO_INSTRUMENT"
  | "SO_NUMBERED"
  | "SPEAKER_PERSON"
  | "HOUSE"
  | "MEMBER"
  | "COMMITTEE"
  | "PRACTICE"
  | "ACT"
  | "OTHER";

type Word = {
  text: string;
  norm: string;
  start: number;
  end: number;
  breakBefore: boolean;
};

type Clause = {
  words: Word[];
  start: number;
  end: number;
  /** Start of the comma/coordinator that attaches this clause, when it is not the sentence's first clause. */
  connectiveStart: number | null;
};

type Sentence = {
  clauses: Clause[];
  start: number;
  end: number;
};

type Verdict = "keep" | "intervene" | "uncertain";

const COPULA = new Set(["is", "are", "was", "were", "be", "am"]);
const COORD = new Set(["and", "but", "or", "yet"]);
const EXCEPT = new Set(["except", "though", "unless", "although", "whereas"]);
const NEGATORS = new Set([
  "not", "never", "no", "cannot", "can't", "dont", "don't", "doesn't", "isn't", "aren't",
  "wasn't", "weren't", "won't", "shouldn't", "couldn't", "wouldn't", "mustn't", "neither", "nor", "unable",
]);
const FUNCTION = new Set([
  "the", "a", "an", "this", "that", "these", "those", "of", "to", "by", "in", "on", "for", "with", "from",
  "under", "over", "and", "or", "but", "yet", "not", "no", "nor", "do", "does", "did", "is", "are", "was",
  "were", "be", "been", "being", "am", "can", "could", "will", "would", "may", "might", "must", "should",
  "have", "has", "had", "really", "strictly", "legally", "clearly", "directly", "formally", "generally",
  "necessarily", "actually", "truly", "even", "only", "rarely", "simply", "just", "still", "quite", "very",
  "also", "than", "as", "at", "into", "when", "where", "while", "if", "because", "which", "who", "whom",
  "their", "its", "his", "her", "long", "established", "convention", "so",
]);
const PRONOUNS = new Set(["they", "them", "it", "he", "she", "we", "those"]);

const FRAMES: Array<{ words: string[]; sign: 1 | -1 }> = [
  { words: ["it", "is", "not", "untrue", "that"], sign: 1 },
  { words: ["it", "is", "not", "true", "that"], sign: -1 },
  { words: ["it", "is", "not", "the", "case", "that"], sign: -1 },
  { words: ["it", "is", "false", "that"], sign: -1 },
  { words: ["it", "is", "untrue", "that"], sign: -1 },
  { words: ["there", "is", "no", "doubt", "that"], sign: 1 },
  { words: ["there", "is", "no", "question", "that"], sign: 1 },
  { words: ["there", "can", "be", "no", "doubt", "that"], sign: 1 },
  { words: ["without", "doubt"], sign: 1 },
  { words: ["it", "is", "true", "that"], sign: 1 },
  { words: ["it", "is", "clear", "that"], sign: 1 },
  { words: ["nobody", "denies", "that"], sign: 1 },
  { words: ["no", "one", "denies", "that"], sign: 1 },
];

const ENTITY_PATTERNS: Array<{ type: EntityType; re: RegExp }> = [
  { type: "COMMITTEE", re: /\bstanding orders committee\b/gi },
  { type: "RULING", re: /\b(?:speakers?'|chair's)\s+(?:rulings?|decisions?)\b/gi },
  { type: "RULING", re: /\bruling\s+\d{1,4}\/\d{1,4}\b/gi },
  { type: "RULING", re: /\brulings?\b/gi },
  { type: "RULING", re: /\bprecedents?\b/gi },
  { type: "SO_INSTRUMENT", re: /\bstanding orders\b/gi },
  { type: "SO_NUMBERED", re: /\b(?:standing order|so)\s+\d+[a-z]?(?:\(\d+\))?\b/gi },
  { type: "SPEAKER_PERSON", re: /\bthe speaker\b/gi },
  { type: "SPEAKER_PERSON", re: /\bthe chair\b/gi },
  { type: "HOUSE", re: /\bthe house\b/gi },
  { type: "MEMBER", re: /\b(?:a |the )?members?\b/gi },
  { type: "PRACTICE", re: /\b(?:the |a )?practice\b/gi },
  { type: "ACT", re: /\b(?:an |the )act\b/gi },
];

function fold(text: string): string {
  return text.replace(/[’‘\u02BC]/g, "'");
}

function isSpace(char: string): boolean {
  return /[\t\f\v \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/.test(char);
}

function isFormat(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code === 0x200b || code === 0x200c || code === 0x200d || code === 0x2060 || code === 0xfeff || code === 0xad
    || (code >= 0x2061 && code <= 0x2064);
}

function isWordChar(char: string): boolean {
  return /[A-Za-z0-9]/u.test(char);
}

function skipPrefix(text: string, index: number): number {
  let cursor = index;
  while (cursor < text.length && isSpace(text[cursor] ?? "")) cursor += 1;
  const rest = text.slice(cursor);
  const heading = /^(#{1,6})[ \t]+/.exec(rest);
  if (heading) return cursor + heading[0].length;
  const quote = /^(>)[ \t]+/.exec(rest);
  if (quote) return cursor + quote[0].length;
  const bullet = /^([-*•])[ \t]+/.exec(rest);
  if (bullet) return cursor + bullet[0].length;
  const numbered = /^(\d+\.)[ \t]+/.exec(rest);
  if (numbered) return cursor + numbered[0].length;
  const lettered = /^(\([A-Za-z0-9]+\))[ \t]+/.exec(rest);
  if (lettered) return cursor + lettered[0].length;
  return index;
}

function readWord(text: string, index: number): { text: string; end: number } | null {
  const slice = text.slice(index);
  const number = /^(\d+\/\d+|\d+)/.exec(slice);
  if (number && (index === 0 || !isWordChar(text[index - 1] ?? ""))) {
    return { text: number[0], end: index + number[0].length };
  }
  if (!/[A-Za-z]/.test(text[index] ?? "")) return null;
  let end = index;
  let raw = "";
  while (end < text.length) {
    const char = text[end] ?? "";
    if (isFormat(char)) {
      end += 1;
      continue;
    }
    if (/[A-Za-z]/.test(char)) {
      raw += char;
      end += 1;
      continue;
    }
    if ((char === "'" || char === "’" || char === "\u02bc") && /[A-Za-z]/.test(text[end + 1] ?? "")) {
      raw += char;
      end += 1;
      continue;
    }
    break;
  }
  if (!raw) return null;
  return { text: raw, end };
}

export function tokenize(original: string): Word[] {
  const words: Word[] = [];
  let index = 0;
  let lineStart = true;
  let breakBefore = false;
  while (index < original.length) {
    const char = original[index] ?? "";
    if (char === "\n") {
      breakBefore = breakBefore || original[index + 1] === "\n";
      index += 1;
      lineStart = true;
      continue;
    }
    if (isSpace(char) || isFormat(char)) {
      index += 1;
      continue;
    }
    if (lineStart) {
      const skipped = skipPrefix(original, index);
      if (skipped > index) {
        breakBefore = true;
        index = skipped;
        continue;
      }
    }
    if (original.startsWith("**", index) || original.startsWith("__", index)) {
      index += 2;
      lineStart = false;
      continue;
    }
    if (char === "*" || char === "_") {
      index += 1;
      lineStart = false;
      continue;
    }
    const word = readWord(original, index);
    if (word) {
      words.push({
        text: word.text,
        norm: fold(word.text).toLowerCase(),
        start: index,
        end: word.end,
        breakBefore,
      });
      breakBefore = false;
      lineStart = false;
      index = word.end;
      continue;
    }
    words.push({ text: char, norm: char.toLowerCase(), start: index, end: index + char.length, breakBefore });
    breakBefore = false;
    lineStart = false;
    index += char.length;
  }
  return words;
}

function isPunct(word: Word): boolean {
  return word.text.length === 1 && ".,;:?!—–-[]()\"".includes(word.text);
}

function startsSubject(word: Word, next: Word | undefined): boolean {
  if (word.norm === "so") return Boolean(next && /^\d/.test(next.text));
  return /^(?:the|a|an|this|that|these|those|no|not|it|there|rulings?|speakers?|standing|house|members?|practice|acts?|precedents?|chair)$/i.test(word.norm);
}

function consumeFrames(words: Word[]): { words: Word[]; sign: 1 | -1; consumed: number } {
  let sign: 1 | -1 = 1;
  let current = words;
  let consumed = 0;
  const ordered = [...FRAMES].sort((left, right) => right.words.length - left.words.length);
  for (;;) {
    const norms = current.map((word) => word.norm);
    const frame = ordered.find((item) => item.words.every((part, index) => norms[index] === part));
    if (!frame) break;
    sign = (sign * frame.sign) as 1 | -1;
    consumed += frame.words.length;
    current = current.slice(frame.words.length);
  }
  return { words: current, sign, consumed };
}

function leadingFrameLength(words: Word[]): number {
  return consumeFrames(words).consumed;
}

function clauseVerbIndexes(words: Word[]): number[] {
  const norms = words.map((word) => word.norm);
  const frame = leadingFrameLength(words);
  const indexes: number[] = [];
  for (let index = 0; index < words.length; index += 1) {
    if (index < frame && COPULA.has(words[index]?.norm ?? "")) continue;
    if (lexiconPhraseAt(norms, index)) {
      indexes.push(index);
      continue;
    }
    if (!COPULA.has(words[index]?.norm ?? "")) continue;
    let auxiliary = false;
    for (let look = index + 1; look < Math.min(words.length, index + 6); look += 1) {
      if (lexiconPhraseAt(norms, look)) {
        auxiliary = true;
        break;
      }
      const norm = words[look]?.norm ?? "";
      if (!FUNCTION.has(norm) && !isPunct(words[look] as Word) && !NEGATORS.has(norm)) break;
    }
    if (!auxiliary) indexes.push(index);
  }
  return indexes;
}

function clauseOf(words: Word[], connectiveStart: number | null): Clause | null {
  if (words.length === 0) return null;
  return {
    words,
    start: words[0]?.start ?? 0,
    end: words[words.length - 1]?.end ?? 0,
    connectiveStart,
  };
}

function splitItem(words: Word[]): Sentence[] {
  if (words.length === 0) return [];
  const verbs = clauseVerbIndexes(words);
  const boundaryAt = new Map<number, "clause" | "sentence">();
  const addBoundary = (at: number, kind: "clause" | "sentence") => {
    if (at <= 0 || at >= words.length) return;
    const existing = boundaryAt.get(at);
    if (!existing || kind === "sentence") boundaryAt.set(at, kind);
  };
  for (let index = 0; index < words.length - 1; index += 1) {
    if (/^[.?!]$/.test(words[index]?.text ?? "") && words[index + 1] && startsSubject(words[index + 1] as Word, words[index + 2])) {
      addBoundary(index + 1, "sentence");
    }
  }
  for (let verb = 1; verb < verbs.length; verb += 1) {
    const previous = verbs[verb - 1] ?? 0;
    const here = verbs[verb] ?? 0;
    let marker = -1;
    for (let index = here - 1; index > previous; index -= 1) {
      const norm = words[index]?.norm ?? "";
      const next = words[index + 1];
      if (norm === ";" || COORD.has(norm) || EXCEPT.has(norm)) {
        if (norm === ";" || (next && (startsSubject(next, words[index + 2]) || next.norm === "which" || next.norm === "who"))) {
          marker = index;
          break;
        }
      }
    }
    if (marker >= 0) addBoundary(marker, "clause");
    else {
      let subject = here;
      for (let index = here - 1; index > previous; index -= 1) {
        const word = words[index];
        if (!word) break;
        if (isPunct(word)) {
          subject = index + 1;
          break;
        }
        if (startsSubject(word, words[index + 1]) || (!FUNCTION.has(word.norm) && /[a-z]/i.test(word.norm))) {
          subject = index;
          continue;
        }
        subject = index + 1;
        break;
      }
      while (subject < here && words[subject] && isPunct(words[subject] as Word)) subject += 1;
      if (subject > previous && subject < here) addBoundary(subject, "sentence");
    }
  }
  const boundaries = [...boundaryAt.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([at, kind]) => ({ at, kind }));
  const sentences: Sentence[] = [];
  let sentenceClauses: Clause[] = [];
  let cursor = 0;
  let pendingConnective: number | null = null;
  const flushSentence = () => {
    if (sentenceClauses.length === 0) return;
    sentences.push({
      clauses: sentenceClauses,
      start: sentenceClauses[0]?.start ?? 0,
      end: sentenceClauses[sentenceClauses.length - 1]?.end ?? 0,
    });
    sentenceClauses = [];
  };
  const pushSlice = (from: number, to: number, connective: number | null) => {
    const clause = clauseOf(words.slice(from, to), connective);
    if (clause) sentenceClauses.push(clause);
  };
  for (const boundary of boundaries) {
    pushSlice(cursor, boundary.at, pendingConnective);
    pendingConnective = boundary.kind === "clause" ? commaBefore(words, boundary.at) : null;
    if (boundary.kind === "sentence") {
      flushSentence();
      pendingConnective = null;
    }
    cursor = boundary.at;
  }
  pushSlice(cursor, words.length, pendingConnective);
  flushSentence();
  return sentences;
}

function commaBefore(words: Word[], index: number): number | null {
  const previous = words[index - 1];
  if (previous?.text === ",") return previous.start;
  return words[index]?.start ?? null;
}

function sentencesOf(words: Word[]): Sentence[] {
  const items: Word[][] = [];
  let current: Word[] = [];
  for (const word of words) {
    if (word.breakBefore && current.length > 0) {
      items.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length > 0) items.push(current);
  return items.flatMap((item) => splitItem(item));
}

type EntityHit = { type: EntityType; start: number; end: number };

function withoutFormat(slice: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  for (let index = 0; index < slice.length; index += 1) {
    const char = slice[index] ?? "";
    if (isFormat(char)) continue;
    map.push(index);
    text += char;
  }
  map.push(slice.length);
  return { text, map };
}

function findEntities(slice: string, base: number): EntityHit[] {
  const stripped = withoutFormat(slice);
  const folded = fold(stripped.text);
  const found: Array<EntityHit & { len: number }> = [];
  for (const pattern of ENTITY_PATTERNS) {
    pattern.re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.re.exec(folded))) {
      const at = match.index;
      if (pattern.type === "PRACTICE" && /\bin\s+$/i.test(folded.slice(Math.max(0, at - 4), at))) continue;
      if (pattern.type === "SPEAKER_PERSON" && /^['’]?s\s+(?:rulings?|decisions?)/i.test(folded.slice(at + match[0].length))) continue;
      if (pattern.type === "RULING" && match[0].toLowerCase() === "ruling" && /^\s+\d{1,4}\/\d{1,4}/.test(folded.slice(at + match[0].length))) {
        continue;
      }
      const startInSlice = stripped.map[at] ?? 0;
      const endInSlice = stripped.map[at + match[0].length] ?? slice.length;
      found.push({ type: pattern.type, start: base + startInSlice, end: base + endInSlice, len: endInSlice - startInSlice });
      if (match[0].length === 0) pattern.re.lastIndex += 1;
    }
  }
  found.sort((left, right) => right.len - left.len || left.start - right.start);
  const kept: EntityHit[] = [];
  for (const hit of found) {
    if (kept.some((item) => hit.start < item.end && hit.end > item.start)) continue;
    kept.push(hit);
  }
  kept.sort((left, right) => left.start - right.start);
  return kept;
}

function rulingSide(type: EntityType): boolean {
  return type === "RULING" || type === "SPEAKER_PERSON";
}

function soSide(type: EntityType): boolean {
  return type === "SO_INSTRUMENT" || type === "SO_NUMBERED";
}

function inScopePair(left: EntityType, right: EntityType): boolean {
  return (rulingSide(left) && soSide(right)) || (soSide(left) && rulingSide(right));
}

function insideBrackets(text: string, start: number, end: number): boolean {
  const open = text.lastIndexOf("[", Math.max(0, start - 1));
  if (open < 0) return false;
  const closerBefore = text.lastIndexOf("]", Math.max(0, start - 1));
  if (closerBefore > open) return false;
  const close = text.indexOf("]", end);
  return close >= end;
}

function theoryOnly(text: string): boolean {
  const flat = fold(text).replace(/[\u200b\u200c\u200d\u2060\ufeff\u00ad]/g, "");
  return /\b(?:in theory only|in name only|only in theory|only in name|on paper only|in theory|nominally)\b/i.test(flat);
}

function stripFrame(words: Word[]): { words: Word[]; sign: 1 | -1 } {
  const consumed = consumeFrames(words);
  return { words: consumed.words, sign: consumed.sign };
}

function pronounIn(words: Word[]): boolean {
  return words.some((word) => PRONOUNS.has(word.norm));
}

function decideClause(clause: Clause, original: string): Verdict {
  const framed = stripFrame(clause.words.filter((word) => word.text !== "[" && word.text !== "]"));
  const words = framed.words;
  if (words.length === 0) return "keep";
  const norms = words.map((word) => word.norm);
  let phrase: { lexeme: Lexeme; end: number; at: number } | null = null;
  for (let index = 0; index < norms.length; index += 1) {
    const found = lexiconPhraseAt(norms, index);
    if (!found) continue;
    if (!phrase || found.lexeme.phrase.length > phrase.lexeme.phrase.length) {
      phrase = { lexeme: found.lexeme, end: found.end, at: index };
    }
  }
  const slice = original.slice(clause.start, clause.end);
  const entities = findEntities(slice, clause.start);
  const hedged = theoryOnly(slice);
  if (!phrase) return "keep";
  const phraseStart = words[phrase.at]?.start ?? clause.start;
  const phraseEnd = words[phrase.end - 1]?.end ?? clause.end;
  const participant = (entity: EntityHit) => !insideBrackets(original, entity.start, entity.end)
    && !/\bof\s+$/i.test(original.slice(Math.max(0, entity.start - 8), entity.start));
  const before = entities.filter((entity) => entity.end <= phraseStart && participant(entity));
  const after = entities.filter((entity) => entity.start >= phraseEnd && participant(entity));
  // The subject is the entity nearest the relation. A leading citation is not the subject.
  let subject = before[before.length - 1] ?? null;
  let object = after[0] ?? null;
  if (phrase.lexeme.passive) {
    const swap = subject;
    subject = object;
    object = swap;
  }
  const beforeWords = words.slice(0, phrase.at);
  const afterWords = words.slice(phrase.end);
  const negations = words.filter((word) => NEGATORS.has(word.norm)).length;
  let sign: 1 | -1 = framed.sign;
  if (negations % 2 === 1) sign = (sign * -1) as 1 | -1;
  const polarity = sign === 1 ? "positive" : "negative";
  if (!subject || !object) {
    const known = subject ?? object;
    const missingBefore = !phrase.lexeme.passive ? !before.length : !after.length;
    const missingAfter = !phrase.lexeme.passive ? !after.length : !before.length;
    const pronoun = (missingBefore && pronounIn(beforeWords)) || (missingAfter && pronounIn(afterWords));
    if (pronoun && known && (rulingSide(known.type) || soSide(known.type))) return "uncertain";
    return "keep";
  }
  if (!inScopePair(subject.type, object.type)) return "keep";
  // Equal authority is unseeded and its doctrine is open, so it fails closed.
  if (phrase.lexeme.relation === "EQUAL") return "uncertain";
  let rulingAbove = netRulingAbove(subject.type, phrase.lexeme.relation, object.type, polarity === "positive");
  if (hedged && !rulingAbove) rulingAbove = true;
  return rulingAbove ? "intervene" : "keep";
}

function netRulingAbove(subject: EntityType, relation: Relation, object: EntityType, positive: boolean): boolean {
  if (relation === "INTERPRETS" || relation === "EQUAL" || relation === "MODIFIES") return false;
  if (relation === "ABOVE") {
    if (rulingSide(subject) && soSide(object)) return positive;
    if (soSide(subject) && rulingSide(object)) return !positive;
  }
  if (relation === "BELOW") {
    if (soSide(subject) && rulingSide(object)) return positive;
    if (rulingSide(subject) && soSide(object)) return !positive;
  }
  if (relation === "EXEMPT_FROM") {
    if (rulingSide(subject) && soSide(object)) return positive;
    if (soSide(subject) && rulingSide(object)) return !positive;
  }
  if (relation === "BOUND_BY") {
    if (rulingSide(subject) && soSide(object)) return !positive;
    if (soSide(subject) && rulingSide(object)) return positive;
  }
  return false;
}

function hasFiniteVerb(clause: Clause): boolean {
  return clauseVerbIndexes(clause.words).length > 0;
}

function completeRemainder(clauses: Clause[]): boolean {
  return clauses.some((clause) => hasFiniteVerb(clause) && clause.words.some((word) => startsSubject(word, undefined) || (!FUNCTION.has(word.norm) && !isPunct(word) && /[a-z]/i.test(word.norm))));
}

export type DraftEdit = {
  kind: InterventionKind;
  meaning: MeaningFlag;
  remove: Array<{ start: number; end: number }>;
  insertAt: number;
  insert: string;
  citationsKept: string[];
  citationsDropped: string[];
};

export function assembleDraft(original: string, edits: readonly DraftEdit[]): { text: string; interventions: InterventionRecord[] } {
  if (edits.length === 0) return { text: original, interventions: [] };
  const removed = new Array<boolean>(original.length).fill(false);
  const insertions = new Map<number, string>();
  const interventions: InterventionRecord[] = [];
  for (const edit of edits) {
    for (const span of edit.remove) {
      const from = Math.max(0, span.start);
      const to = Math.min(original.length, span.end);
      for (let index = from; index < to; index += 1) removed[index] = true;
    }
    if (edit.insert && !insertions.has(edit.insertAt)) insertions.set(edit.insertAt, edit.insert);
    const start = edit.remove.reduce((min, span) => Math.min(min, span.start), edit.insertAt);
    const end = edit.remove.reduce((max, span) => Math.max(max, span.end), edit.insertAt);
    interventions.push({
      kind: edit.kind,
      meaning: edit.meaning,
      start,
      end,
      citationsKept: edit.citationsKept,
      citationsDropped: edit.citationsDropped,
    });
  }
  let text = "";
  for (let index = 0; index <= original.length; index += 1) {
    const insertion = insertions.get(index);
    if (insertion) text += insertion;
    if (index < original.length && !removed[index]) text += original[index];
  }
  return { text, interventions };
}

function authorityConfirmsSo2(authorities: readonly GuardAuthority[]): boolean {
  return authorities.some((authority) => /^SO\s*2(?!\d)\b/i.test(authority.citationLabel.trim()));
}

function separator(original: string, at: number, removed: Array<{ start: number; end: number }>): string {
  let cursor = at - 1;
  while (cursor >= 0 && removed.some((span) => cursor >= span.start && cursor < span.end)) cursor -= 1;
  if (cursor < 0) return "";
  const char = original[cursor] ?? "";
  if (char === "\n" || isSpace(char) || /[*_>#]/.test(char)) return "";
  return " ";
}

function leadingExtra(clause: Clause, original: string): boolean {
  const entities = findEntities(original.slice(clause.start, clause.end), clause.start);
  const subjectStart = entities[0]?.start ?? clause.end;
  return clause.words.some((word) => word.end <= subjectStart
    && !FUNCTION.has(word.norm)
    && !NEGATORS.has(word.norm)
    && !isPunct(word)
    && !/^(?:it|there|true|false|untrue|case|doubt|question|nobody|denies|without|clear|one)$/.test(word.norm));
}

function idsIn(units: CitationUnit[], start: number, end: number, dropped: boolean): string[] {
  return units.filter((unit) => {
    const inside = unit.start >= start && unit.end <= end;
    const overlaps = unit.start < end && unit.end > start;
    return dropped ? overlaps : inside;
  }).map((unit) => unit.id);
}

export function scopeScreen(text: string): boolean {
  const folded = fold(text)
    .replace(/[\u200b\u200c\u200d\u2060\ufeff\u00ad_*`]/g, "")
    .replace(/\b(?:on|dated|date)\s+\d{1,2}\/\d{1,2}\b/gi, " ");
  const ruling = /\b(?:rulings?|precedents?|the speaker|the chair)\b/i.test(folded)
    || /\b(?:speakers?'|chair's)\s+(?:rulings?|decisions?)\b/i.test(folded)
    || /\bruling\s+\d{1,4}\/\d{1,4}\b/i.test(folded);
  const standing = /\bstanding orders?\b/i.test(folded) || /\bSOs\b/.test(text) || /\bSO\s*\d+/i.test(text);
  return ruling && standing;
}

export function runGuard(original: string, authorities: readonly GuardAuthority[]): { text: string; interventions: InterventionRecord[] } {
  if (!scopeScreen(original)) return { text: original, interventions: [] };
  const located = citationUnits(original);
  const sentences = sentencesOf(tokenize(original));
  const edits: DraftEdit[] = [];
  for (const sentence of sentences) {
    const verdicts = sentence.clauses.map((clause) => ({ clause, verdict: decideClause(clause, original) }));
    const actionable = verdicts.filter((item) => item.verdict !== "keep");
    if (actionable.length === 0) continue;
    const kept = verdicts.filter((item) => item.verdict === "keep").map((item) => item.clause);
    const uncertain = actionable.every((item) => item.verdict === "uncertain");
    const boundaryOk = actionable.every((item) => item.clause === sentence.clauses[0] || item.clause.connectiveStart !== null || COORD.has(item.clause.words[0]?.norm ?? "") || EXCEPT.has(item.clause.words[0]?.norm ?? "") || item.clause.words[0]?.norm === ";");
    const canDrop = kept.length > 0 && actionable.length > 0 && boundaryOk && completeRemainder(kept);
    const carry = actionable.some((item) => {
      const from = item.clause.connectiveStart ?? item.clause.start;
      return located.units.some((unit) => !unit.inQuote && unit.start >= from && unit.end <= item.clause.end && citesSo2Bytes(unit.id));
    }) && authorityConfirmsSo2(authorities);
    const fallback = `${HIERARCHY_FALLBACK_SENTENCE}${carry ? " [SO 2]" : ""}`;
    if (canDrop) {
      const remove: Array<{ start: number; end: number }> = [];
      for (const item of actionable) {
        const opensWithConnective = COORD.has(item.clause.words[0]?.norm ?? "") || EXCEPT.has(item.clause.words[0]?.norm ?? "") || item.clause.words[0]?.norm === ";";
        if (item.clause === sentence.clauses[0] || !opensWithConnective) {
          const next = sentence.clauses[sentence.clauses.indexOf(item.clause) + 1];
          if (item.clause === sentence.clauses[0] && next && kept.includes(next)) {
            const content = next.words.find((word) => !COORD.has(word.norm) && !EXCEPT.has(word.norm) && word.norm !== ";" && word.text !== ",");
            remove.push(expandToShells(item.clause.start, content?.start ?? next.start, located.shells));
          } else {
            const from = item.clause.connectiveStart ?? item.clause.start;
            remove.push(expandToShells(from, item.clause.end, located.shells));
          }
        } else {
          const from = item.clause.connectiveStart ?? item.clause.start;
          remove.push(expandToShells(from, item.clause.end, located.shells));
        }
      }
      const insertAt = sentence.end;
      edits.push({
        kind: uncertain ? "uncertain" : "drop-clause",
        meaning: "meaning-preserved",
        remove,
        insertAt,
        insert: `${separator(original, insertAt, remove)}${fallback}`,
        citationsKept: kept.flatMap((clause) => idsIn(located.units, clause.start, clause.end, false)),
        citationsDropped: remove.flatMap((span) => idsIn(located.units, span.start, span.end, true)),
      });
      continue;
    }
    const removeSpan = expandToShells(sentence.start, sentence.end, located.shells);
    const lostKeep = kept.length > 0 || verdicts.some((item) => item.verdict !== "keep" && leadingExtra(item.clause, original));
    edits.push({
      kind: uncertain ? "uncertain" : "replace-sentence",
      meaning: lostKeep ? "content-affecting" : "meaning-preserved",
      remove: [removeSpan],
      insertAt: removeSpan.start,
      insert: `${separator(original, removeSpan.start, [removeSpan])}${fallback}`,
      citationsKept: [],
      citationsDropped: idsIn(located.units, removeSpan.start, removeSpan.end, true),
    });
  }
  return assembleDraft(original, edits);
}
