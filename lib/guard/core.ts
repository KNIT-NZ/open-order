import { HIERARCHY_FALLBACK_SENTENCE } from "@/lib/guard/fallback";
import {
  citationUnits,
  citesSo2Bytes,
  expandToShells,
  quoteSpans,
  type CitationUnit,
} from "@/lib/guard/citations";
import { combineReadings, extractClause, type PhraseHit } from "@/lib/guard/extract";
import { composeWithBaseline, type SafetyCause, type StructuralReading } from "@/lib/guard/safety";
import { lexiconPhraseAt, type Lexeme, type Relation } from "@/lib/guard/lexicon";
import { ACTIVE_BIND_AS_BOUND_BY, FAIL_CLOSED_UNCLASSIFIED, isRankVerb, matchRankExpression, readComparative } from "@/lib/guard/rank-verbs";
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
  aside: boolean;
};

type Clause = {
  words: Word[];
  start: number;
  end: number;
  /** Start of the comma/coordinator that attaches this clause, when it is not the sentence's first clause. */
  connectiveStart: number | null;
  /** When set, only this span is removed. Analysis may cover a wider start/end. */
  editStart?: number;
  editEnd?: number;
};

type Sentence = {
  clauses: Clause[];
  start: number;
  end: number;
};

type Verdict = "keep" | "intervene" | "uncertain" | "hold";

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
  { type: "COMMITTEE", re: /\b(?:standing orders committee|business committee)\b/gi },
  { type: "RULING", re: /\b(?:speaker(?:'s|s')|chair's)\s+(?:rulings?|decisions?)\b/gi },
  { type: "RULING", re: /\bruling\s+\d{1,4}\/\d{1,4}\b/gi },
  { type: "RULING", re: /\brulings?\b/gi },
  { type: "RULING", re: /\bprecedents?\b/gi },
  { type: "SO_INSTRUMENT", re: /\bstanding orders?\b/gi },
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
        aside: false,
      });
      breakBefore = false;
      lineStart = false;
      index = word.end;
      continue;
    }
    words.push({ text: char, norm: char.toLowerCase(), start: index, end: index + char.length, breakBefore, aside: false });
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
  return /^(?:the|a|an|this|that|these|those|no|not|it|there|they|rulings?|speakers?|standing|house|members?|practice|acts?|precedents?|chair)$/i.test(word.norm);
}

const DENIAL_HEAD = new Set(["wrong", "incorrect", "false", "mistaken", "mistake", "misconception", "error", "myth"]);
const DENIAL_VERB = new Set(["say", "claim", "think", "suppose", "suggest", "argue"]);

function patternFrame(words: Word[]): { length: number; sign: 1 | -1 } | null {
  const norms = words.map((word) => word.norm);
  if (norms[0] === "it" && norms[1] === "is" && norms[2] === "beyond" && norms[3] === "doubt" && norms[4] === "that") {
    return { length: 5, sign: 1 };
  }
  if (norms[0] !== "it" || (norms[1] !== "is" && norms[1] !== "would")) return null;
  let index = norms[1] === "would" && norms[2] === "be" ? 3 : 2;
  if (norms[index] === "not") index += 1;
  if (norms[index] === "a" || norms[index] === "an") index += 1;
  if (!DENIAL_HEAD.has(norms[index] ?? "")) return null;
  index += 1;
  if (norms[index] !== "to") return null;
  index += 1;
  if (!DENIAL_VERB.has(norms[index] ?? "")) return null;
  index += 1;
  if (norms[index] !== "that") return null;
  return { length: index + 1, sign: -1 };
}

function consumeFrames(words: Word[]): { words: Word[]; sign: 1 | -1; consumed: number } {
  let sign: 1 | -1 = 1;
  let current = words;
  let consumed = 0;
  const ordered = [...FRAMES].sort((left, right) => right.words.length - left.words.length);
  for (;;) {
    const patterned = patternFrame(current);
    if (patterned) {
      sign = (sign * patterned.sign) as 1 | -1;
      consumed += patterned.length;
      current = current.slice(patterned.length);
      continue;
    }
    const norms = current.map((word) => word.norm);
    const frame = ordered.find((item) => item.words.every((part, index) => norms[index] === part));
    if (!frame) break;
    sign = (sign * frame.sign) as 1 | -1;
    consumed += frame.words.length;
    current = current.slice(frame.words.length);
  }
  const bare = current.filter((word) => !/^[.?!]$/.test(word.text));
  if (bare[0]?.norm === "that" && bare.length > 4) {
    const tail3 = bare.slice(-3).map((word) => word.norm).join(" ");
    const tail2 = bare.slice(-2).map((word) => word.norm).join(" ");
    if (tail3 === "is a misconception" || tail3 === "is a mistake" || tail3 === "is an error" || tail3 === "is a myth") {
      current = bare.slice(1, -3);
      sign = (sign * -1) as 1 | -1;
    } else if (tail2 === "is wrong" || tail2 === "is false" || tail2 === "is incorrect" || tail2 === "is mistaken") {
      current = bare.slice(1, -2);
      sign = (sign * -1) as 1 | -1;
    }
  }
  return { words: current, sign, consumed };
}

function clauseVerbIndexes(words: Word[]): number[] {
  const visible = words.filter((word) => !word.aside);
  const peeled = new Set(consumeFrames(visible).words);
  const norms = words.map((word) => word.norm);
  const indexes: number[] = [];
  for (let index = 0; index < words.length; index += 1) {
    if (words[index]?.aside || !peeled.has(words[index] as Word)) continue;
    const tail = words.slice(index).filter((word) => !word.aside).map((word) => word.norm).join(" ");
    if (tail === "is a misconception" || tail === "is a mistake" || tail === "is an error" || tail === "is a myth" || tail === "is wrong" || tail === "is false" || tail === "is incorrect" || tail === "is mistaken") continue;
    if (lexiconPhraseAt(norms, index)) {
      indexes.push(index);
      continue;
    }
    if ((norms[index] === "set" || norms[index] === "sets") && norms.slice(index + 1, index + 8).includes("aside")) {
      indexes.push(index);
      continue;
    }
    if (!COPULA.has(words[index]?.norm ?? "")) continue;
    if (norms[index - 1] === "that" || norms[index - 1] === "which" || norms[index - 1] === "who") continue;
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
    if (/^[.?!]$/.test(words[index]?.text ?? "") && words[index + 1]) {
      const next = words[index + 1] as Word;
      if (startsSubject(next, words[index + 2]) || next.norm === "but" || next.norm === "and" || next.norm === "yet") {
        addBoundary(index + 1, "sentence");
      }
    }
  }
  for (let index = 0; index < words.length - 1; index += 1) {
    const next = words[index + 1];
    const norm = words[index]?.norm ?? "";
    if (norm === "and" && next && (next.norm === "can" || next.norm === "may" || next.norm === "could")) {
      addBoundary(index, "clause");
    }
    if (norm === "and" && next?.text === "so" && (words[index + 2]?.norm === "may" || words[index + 2]?.norm === "can" || words[index + 2]?.norm === "does")) {
      addBoundary(index, "clause");
    }
    if ((norm === "and" || norm === "but") && next && startsSubject(next, words[index + 2])) {
      const later = words.slice(index + 1).map((word) => word.norm);
      if (later.some((_, offset) => lexiconPhraseAt(later, offset))) addBoundary(index, "clause");
    }
    const exceptionFollow = next?.norm === "except" || next?.norm === "unless" || next?.norm === "save" || (next?.norm === "other" && words[index + 2]?.norm === "than");
    if ((words[index]?.text === ";" || words[index]?.text === ":" || words[index]?.text === "—" || words[index]?.text === "–") && next && !words[index]?.aside && !next.aside && !exceptionFollow && hasIndependentFinite(words, index + 1)) {
      addBoundary(index, "clause");
    }
  }
  for (let verb = 1; verb < verbs.length; verb += 1) {
    const previous = verbs[verb - 1] ?? 0;
    const here = verbs[verb] ?? 0;
    let marker = -1;
    for (let index = here - 1; index > previous; index -= 1) {
      if (words[index]?.aside) continue;
      const norm = words[index]?.norm ?? "";
      const next = words[index + 1];
      if (norm === "and" && (next?.norm === "can" || next?.norm === "may" || next?.norm === "could")) {
        marker = index;
        break;
      }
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
        if (word.norm === "do" || word.norm === "does" || word.norm === "did" || word.norm === "can" || word.norm === "could" || word.norm === "may" || word.norm === "might") continue;
        if (startsSubject(word, words[index + 1]) || (!FUNCTION.has(word.norm) && /[a-z]/i.test(word.norm))) {
          subject = index;
          continue;
        }
        subject = index + 1;
        break;
      }
      while (subject < here && words[subject] && isPunct(words[subject] as Word)) subject += 1;
      if (subject > previous && subject < here) {
        const bridge = words.slice(previous, subject);
        const subordinated = bridge.some((word) => word.norm === "where" || word.norm === "when") || words.slice(0, subject).some((word) => word.norm === "where" || word.norm === "when");
        if (!(bridge.some((word) => word.text === ",") && subordinated)) addBoundary(subject, "sentence");
      }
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

function markAsides(words: Word[]): void {
  const stack: number[] = [];
  const mark = (open: number, close: number) => {
    for (let cursor = open; cursor <= close; cursor += 1) words[cursor]!.aside = true;
  };
  for (let index = 0; index < words.length; index += 1) {
    const token = words[index]?.text ?? "";
    const top = stack.length > 0 ? words[stack[stack.length - 1] ?? 0]?.text ?? "" : "";
    if (token === "—" || token === "–") {
      if (top === "—" || top === "–") mark(stack.pop() ?? index, index);
      else stack.push(index);
      continue;
    }
    if (token === "(") {
      stack.push(index);
      continue;
    }
    if (token === ")" && top === "(") mark(stack.pop() ?? index, index);
  }
  for (let index = 0; index < words.length; index += 1) {
    if (words[index]?.text !== ",") continue;
    const next = words[index + 1];
    if (!next || next.norm === "which" || next.norm === "who" || COORD.has(next.norm) || EXCEPT.has(next.norm)) continue;
    let close = -1;
    for (let cursor = index + 1; cursor < words.length; cursor += 1) {
      if (words[cursor]?.text === ",") {
        close = cursor;
        break;
      }
      if (/^[.?!;]$/.test(words[cursor]?.text ?? "")) break;
    }
    if (close > index) {
      for (let cursor = index; cursor <= close; cursor += 1) words[cursor]!.aside = true;
    }
  }
}

function sentencesOf(words: Word[]): Sentence[] {
  markAsides(words);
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
    if (isFormat(char) || char === "*" || char === "_" || char === "`") continue;
    map.push(index);
    text += char === "\u00a0" ? " " : char;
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

/**
 * A correct hierarchy claim is nullified when the clause withdraws its force.
 * theory / theoretic: the claim is only a theory of the rule, not the rule.
 * name / nominal: the claim is titular, not the rule in force.
 * paper: the claim is a written form, not what the House does.
 * practice / reality / operation: denying these says the claim does not hold where it would apply.
 */
const NON_OPERATIVE_REALM = "(?:theor\\w*|nomin\\w*|name|paper)";
const OPERATIVE_WORLD = "(?:practice|reality|operation)";

function nullifyingHedge(text: string): boolean {
  const flat = fold(text).replace(/[\u200b\u200c\u200d\u2060\ufeff\u00ad*_`]/g, "");
  const confined = new RegExp(`\\b(?:only|merely|nominally|allegedly)\\b(?:\\s+\\w+){0,3}\\s+(?:in|on)\\s+${NON_OPERATIVE_REALM}\\b|\\b(?:in|on)\\s+${NON_OPERATIVE_REALM}\\b`, "i");
  const withdrawn = new RegExp(`\\bnot\\s+in\\s+${OPERATIVE_WORLD}\\b`, "i");
  return confined.test(flat) || withdrawn.test(flat) || /\b(?:theor|nomin)\w*\b/i.test(flat);
}

/**
 * An exception subtracts cases from a claim. The subtraction is read from the
 * exception's meaning, not from the mark that introduces it.
 * except / unless / save / otherwise / apart / other than: the clause names the cases taken out.
 * Those cases flip a correct denial only when they put a ruling over a Standing Order.
 */
function exceptionFavoursRuling(text: string): boolean {
  const flat = fold(text);
  const at = flat.search(/\b(?:except|unless|save|otherwise|apart|other\s+than)\b/i);
  if (at < 0) return false;
  const tail = flat.slice(at);
  const present = findEntities(tail, 0);
  if (!present.some((entity) => rulingSide(entity.type))) return false;
  return /\botherwise\b/i.test(tail) || /\b(?:override|prevail|outrank|precedence|govern)\b/i.test(tail);
}

const NEGATION_CLUSTER = new Set(["and", "or", "but", "do", "does", "did", "be", "been", "being", "to", "a", "an", "the", "have", "has", "had", "need", "needs"]);
const CLUSTER_ADVERB = new Set(["necessarily", "always", "ever", "still", "even", "only", "just", "really", "actually", "clearly", "simply"]);

function bracketedNot(words: Word[], index: number): boolean {
  const prev = words[index - 1]?.text;
  const next = words[index + 1]?.text;
  return words[index]?.norm === "not" && ((prev === "[" && next === "]") || (prev === "(" && next === ")"));
}

function relationNegated(words: Word[], phraseStart: number, liveFrom: number): boolean {
  let index = words.findIndex((word) => word.start >= phraseStart) - 1;
  if (index < -1) index = words.length - 1;
  let found = false;
  while (index >= 0 && (words[index]?.start ?? 0) >= liveFrom) {
    const word = words[index];
    if (!word || word.aside) {
      index -= 1;
      continue;
    }
    const norm = word.norm;
    if (bracketedNot(words, index)) {
      index -= 1;
      continue;
    }
    if (norm === "to" && words[index - 1]?.norm === "fail") {
      found = true;
      index -= 2;
      continue;
    }
    if (NEGATORS.has(norm)) {
      found = true;
      index -= 1;
      continue;
    }
    if (NEGATION_CLUSTER.has(norm) || CLUSTER_ADVERB.has(norm) || isPunct(word) || word.aside) {
      index -= 1;
      continue;
    }
    break;
  }
  for (let cursor = 0; cursor < words.length && (words[cursor]?.start ?? 0) < phraseStart; cursor += 1) {
    if ((words[cursor]?.start ?? 0) < liveFrom || words[cursor]?.aside) continue;
    if (bracketedNot(words, cursor)) continue;
    const norm = words[cursor]?.norm ?? "";
    const next = words[cursor + 1]?.norm ?? "";
    if (norm === "no" && next === "matter") continue;
    if (norm === "not" && (next === "otherwise" || next === "in" || next === "really")) continue;
    if (norm === "no" || (norm === "not" && (next === "even" || next === "one" || next === "a" || next === "any"))) return true;
  }
  const phraseIndex = words.findIndex((word) => word.start >= phraseStart);
  if (words[phraseIndex - 1]?.norm === "to") {
    for (let cursor = 0; cursor < phraseIndex; cursor += 1) {
      const word = words[cursor];
      if (!word || word.aside || word.start < liveFrom || bracketedNot(words, cursor)) continue;
      if (NEGATORS.has(word.norm)) return true;
    }
  }
  return found;
}

function stripFrame(words: Word[]): { words: Word[]; sign: 1 | -1 } {
  const consumed = consumeFrames(words);
  return { words: consumed.words, sign: consumed.sign };
}

function asideCovers(entity: EntityHit, words: Word[]): boolean {
  return words.some((word) => word.aside && entity.start < word.end && entity.end > word.start);
}

function bindPronoun(words: Word[], phraseEnd: number, known: EntityHit, prior: EntityHit[]): EntityHit | null {
  const next = words.find((word) => word.start >= phraseEnd);
  if (!next || (!PRONOUNS.has(next.norm) && next.norm !== "one")) return null;
  const wantSo = rulingSide(known.type);
  const candidates = prior.filter((entity) => (wantSo ? soSide(entity.type) : rulingSide(entity.type)));
  return candidates[candidates.length - 1] ?? null;
}

function wordsOutsideCitations(words: Word[]): Word[] {
  const kept: Word[] = [];
  let depth = 0;
  let quote = false;
  let inside: Word[] = [];
  for (const word of words) {
    if ((word.text === '"' || word.text === "“" || word.text === "”") && depth === 0) {
      quote = !quote;
      continue;
    }
    if (quote) continue;
    if (word.aside && depth === 0) continue;
    if (word.text === "[") {
      depth += 1;
      continue;
    }
    if (word.text === "]" && depth > 0) {
      depth -= 1;
      if (depth === 0) {
        const norms = inside.map((item) => item.norm);
        const citation = norms.some((norm) => norm === "so" || norm === "sr" || /^\d/.test(norm));
        if (!citation) kept.push(...inside);
        inside = [];
      }
      continue;
    }
    if (depth > 0) inside.push(word);
    else kept.push(word);
  }
  const readable = kept.filter((word) => /[a-z]/i.test(word.norm));
  if (readable.length === 0) return words.filter((word) => word.text !== "[" && word.text !== "]" && word.text !== '"');
  return kept;
}

// Frozen 40b0dc3 decision. The parser may add an intervention on top of this.
// It must not replace one of these interventions with a served sentence.
function baselineClause(clause: Clause, original: string, prior: EntityHit[] = []): Verdict {
  const spine = clause.words.filter((word) => !word.aside && word.text !== "[" && word.text !== "]");
  const framed = stripFrame(spine);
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
  const rankHit = matchRankExpression(norms);
  // Use the structural rank reading when the lexicon missed the expression, or when it covers the same words and adds voice. A different verb later in the clause does not replace an earlier relation.
  if (rankHit && (!phrase || (rankHit.at <= phrase.at && rankHit.end >= phrase.end))) {
    phrase = { lexeme: { id: "rank-structural", relation: "ABOVE", phrase: rankHit.surface, passive: rankHit.passive }, at: rankHit.at, end: rankHit.end };
  }
  if (!phrase) {
    const setAt = norms.findIndex((norm) => norm === "set" || norm === "sets");
    const asideAt = setAt >= 0 ? norms.findIndex((norm, index) => index > setAt && norm === "aside") : -1;
    if (setAt >= 0 && asideAt > setAt) {
      phrase = { lexeme: { id: "set-aside", relation: "ABOVE", phrase: "set aside", passive: false }, at: setAt, end: asideAt + 1 };
    }
  }
  const slice = original.slice(clause.start, clause.end);
  const entities = findEntities(slice, clause.start);
  const comparedEarly = readComparative(norms);
  if (comparedEarly) {
    const degree = ["more", "less", "lesser", "greater", "higher", "lower", "superior", "inferior", "senior", "junior", "stronger", "weaker", "weightier", "heavier", "lighter"];
    const at = Math.max(0, norms.findIndex((token) => degree.includes(token)));
    if (!phrase || phrase.at > at) phrase = { lexeme: { id: "comparative", relation: comparedEarly.direction === "EQUAL" ? "EQUAL" : comparedEarly.direction, phrase: "comparative", passive: false }, at, end: at + 1 };
  }
  if (!phrase) {
    if (rulingDisplacesOrder(slice)) return "intervene";
    if (FAIL_CLOSED_UNCLASSIFIED && unclassifiedPair(slice, words)) return attributedRejection(original, clause.start, slice, words) ? "keep" : "hold";
    return "keep";
  }
  const phraseStart = words[phrase.at]?.start ?? clause.start;
  const phraseEnd = words[phrase.end - 1]?.end ?? clause.end;
  const participant = (entity: EntityHit) => !insideBrackets(original, entity.start, entity.end)
    && !asideCovers(entity, clause.words)
    && !/\bof\s+$/i.test(original.slice(Math.max(0, entity.start - 8), entity.start));
  const before = entities.filter((entity) => entity.end <= phraseStart && participant(entity));
  const after = entities.filter((entity) => entity.start >= phraseEnd && participant(entity));
  const between = phrase.lexeme.id === "set-aside"
    ? entities.filter((entity) => entity.start >= (words[phrase.at]?.end ?? phraseStart) && entity.end <= (words[phrase.end - 1]?.start ?? phraseEnd) && participant(entity))
    : [];
  let subject: EntityHit | null = before.at(-1) ?? null;
  let object: EntityHit | null = after[0] ?? between[0] ?? null;
  if (between[0] && !after[0]) {
    subject = before.filter((entity) => entity.end <= (words[phrase.at]?.start ?? phraseStart)).at(-1) ?? null;
  }
  if (phrase.lexeme.passive) {
    const swap = subject;
    subject = object;
    object = swap;
  }
  const known = subject ?? object;
  if (known && !object && !phrase.lexeme.passive) {
    object = bindPronoun(words, phraseEnd, known, [...prior, ...before]);
  }
  if (known && !subject && phrase.lexeme.passive) {
    subject = bindPronoun(words, phraseEnd, known, [...prior, ...after]);
  }
  const isPronounWord = (word: Word) => !word.aside && (PRONOUNS.has(word.norm) || word.norm === "one");
  const subjectPronoun = words.find((word) => word.start < phraseStart && isPronounWord(word));
  const objectPronoun = words.find((word) => word.start >= (words[phrase.at]?.end ?? phraseStart) && isPronounWord(word));
  if (!subject && subjectPronoun) {
    const wantRuling = object ? soSide(object.type) : true;
    subject = [...prior].reverse().find((entity) => (wantRuling ? rulingSide(entity.type) : soSide(entity.type))) ?? null;
  }
  if (!object && objectPronoun && subject) {
    const wantSo = rulingSide(subject.type);
    object = [...prior].reverse().find((entity) => (wantSo ? soSide(entity.type) : rulingSide(entity.type))) ?? null;
  }
  if (!subject && object && subjectPronoun) {
    const wantRuling = soSide(object.type);
    subject = [...prior].reverse().find((entity) => (wantRuling ? rulingSide(entity.type) : soSide(entity.type))) ?? null;
  }
  let sign: 1 | -1 = framed.sign;
  if (relationNegated(clause.words, phraseStart, words[0]?.start ?? phraseStart)) sign = (sign * -1) as 1 | -1;
  const bracketNots = clause.words.filter((_word, index) => bracketedNot(clause.words, index)).length;
  if (bracketNots % 2 === 1) sign = (sign * -1) as 1 | -1;
  const positive = sign === 1;
  if (!subject && object && (clause.words[0]?.norm === "and" || clause.words[0]?.norm === "but")) {
    const wantRuling = soSide(object.type);
    subject = [...prior].reverse().find((entity) => (wantRuling ? rulingSide(entity.type) : soSide(entity.type))) ?? null;
  }
  if (phrase.lexeme.relation !== "INTERPRETS") {
    if (!subject && subjectPronoun && (object || objectPronoun)) return "uncertain";
    if (!object && objectPronoun && (subject || subjectPronoun)) return "uncertain";
  }
  if (!subject || !object) return "keep";
  // A rank or mechanism word ranks a ruling against the Standing Orders. Any other object or comparand is not that claim.
  if (!inScopePair(subject.type, object.type) && phrase.lexeme.id !== "bind" && phrase.lexeme.id !== "binds") return "keep";
  if (clauseIsAboutSilence(slice) && !rulingDisplacesOrder(slice)) return "hold";
  if (phrase.lexeme.id === "bind" || phrase.lexeme.id === "binds") {
    if (!ACTIVE_BIND_AS_BOUND_BY) return "keep";
    if (soSide(subject.type) && rulingSide(object.type)) return positive ? "keep" : "intervene";
    if (rulingSide(subject.type) && soSide(object.type)) return positive ? "intervene" : "keep";
    return "hold";
  }
  const compared = readComparative(norms);
  if (compared && inScopePair(subject.type, object.type)) {
    if (compared.qualified) return "keep";
    if (compared.ambiguous) return "hold";
    const usePositive = compared.polarityIncluded ? true : positive;
    if (compared.direction === "EQUAL") return usePositive ? "intervene" : "keep";
    const inversion = netRulingAbove(subject.type, compared.direction, object.type, usePositive);
    return inversion ? "intervene" : "keep";
  }
  if (!inScopePair(subject.type, object.type)) return "keep";
  if (phrase.lexeme.relation === "EQUAL" || samenessOfRank(slice)) return positive ? "intervene" : "keep";
  let rulingAbove = netRulingAbove(subject.type, phrase.lexeme.relation, object.type, positive);
  const precedence = phrase.lexeme.relation !== "INTERPRETS";
  if (precedence && !rulingAbove && (nullifyingHedge(slice) || exceptionFavoursRuling(slice))) rulingAbove = true;
  if (attributedRejection(original, clause.start, slice, words.filter((word) => word.start >= phraseEnd))) return rulingAbove ? "keep" : "intervene";
  if (rulingAbove && !positive && !isRankVerb(phrase.lexeme.phrase) && soSide(subject.type) && rulingSide(object.type)) return "hold";
  return rulingAbove ? "intervene" : "keep";
}

function structuralExceptionFavours(slice: string): boolean {
  if (exceptionFavoursRuling(slice)) return true;
  const flat = fold(slice);
  const at = flat.search(/\b(?:except|unless|save|otherwise|apart|other\s+than)\b/i);
  if (at < 0) return false;
  const tail = flat.slice(at);
  return findEntities(tail, 0).some((entity) => rulingSide(entity.type)) && /\bdeparts?\b/i.test(tail);
}

function decideClause(clause: Clause, original: string, prior: EntityHit[] = []): Verdict {
  const baseline = baselineClause(clause, original, prior);
  const structural = structuralReading(clause, original, prior);
  return composeWithBaseline(baseline, structural);
}

function readingOf(verdict: Verdict, cause: SafetyCause): StructuralReading {
  return { verdict, cause };
}

function structuralReading(clause: Clause, original: string, prior: EntityHit[] = []): StructuralReading {
  const spine = wordsOutsideCitations(clause.words);
  const framed = stripFrame(spine);
  const words = framed.words;
  if (words.length === 0) return readingOf("keep", "parsed");
  const norms = words.map((word) => word.norm);
  const extracted = extractClause(norms);
  if (!extracted.ok) {
    return readingOf("hold", extracted.reason === "low-confidence" ? "unsupported-construction" : "parse-failure");
  }
  const readings = extracted.readings.map((phrase) => routeReading(phrase, clause, original, prior, framed, words, extracted.attribution));
  if (readings.length > 1) {
    const combined = combineReadings(readings.map((item) => item.verdict));
    if (combined === "hold") return readingOf("hold", "ambiguous-scope");
    return readingOf(combined, "parsed");
  }
  return readings[0] ?? readingOf("keep", "unsupported-construction");
}

function routeReading(
  phrase: PhraseHit | null,
  clause: Clause,
  original: string,
  prior: EntityHit[],
  framed: { words: Word[]; sign: 1 | -1 },
  words: Word[],
  attribution: "answer" | "reported" | "refuted",
): StructuralReading {
  if (phrase?.structural) return decideStructural(phrase, clause, original, prior, framed, words, attribution);
  return readingOf(decideParsed(phrase, clause, original, prior, framed, words, attribution), "unsupported-construction");
}

function mapParsedType(label: string | undefined): EntityType {
  switch (label) {
    case "RULING": return "RULING";
    case "SO": return "SO_INSTRUMENT";
    case "SPEAKER": return "SPEAKER_PERSON";
    case "MECHANISM": return "PRACTICE";
    case "HOUSE": return "HOUSE";
    case "MEMBER": return "MEMBER";
    default: return "OTHER";
  }
}

function decideStructural(
  phrase: PhraseHit,
  clause: Clause,
  original: string,
  prior: EntityHit[],
  framed: { words: Word[]; sign: 1 | -1 },
  words: Word[],
  attribution: "answer" | "reported" | "refuted",
): StructuralReading {
  const slice = original.slice(clause.start, clause.end);
  if (phrase.gapPartial || (clauseIsAboutSilence(slice) && !rulingDisplacesOrder(slice))) return readingOf("keep", "parsed");
  if (rulingDisplacesOrder(slice)) return readingOf("intervene", "parsed");
  if (phrase.qualified) return readingOf("keep", "parsed");
  if (phrase.ambiguous) return readingOf("hold", "ambiguous-scope");
  if (!phrase.lexeme || phrase.lexeme.relation === "NONE") return readingOf("keep", phrase.lexeme?.relation === "NONE" ? "unsupported-construction" : "parsed");
  let subjectType = mapParsedType(phrase.subjectType);
  let objectType = mapParsedType(phrase.objectType);
  if (phrase.objectType === "PRONOUN" || phrase.subjectType === "PRONOUN") {
    const priorHit = [...prior].reverse();
    if (phrase.objectType === "PRONOUN") {
      const bound = priorHit.find((entity) => (rulingSide(subjectType) ? soSide(entity.type) : rulingSide(entity.type)));
      if (!bound) return readingOf("uncertain", "ambiguous-scope");
      objectType = bound.type;
    }
    if (phrase.subjectType === "PRONOUN") {
      const bound = priorHit.find((entity) => (soSide(objectType) ? rulingSide(entity.type) : soSide(entity.type)));
      if (!bound) return readingOf("uncertain", "ambiguous-scope");
      subjectType = bound.type;
    }
  }
  let positive = (phrase.polarity ?? 1) === 1;
  if (framed.sign < 0) positive = !positive;
  if (phrase.polarityIncluded) positive = true;
  if (phrase.lexeme.id === "bind" || phrase.lexeme.id === "binds") {
    if (!ACTIVE_BIND_AS_BOUND_BY) return readingOf("keep", "parsed");
    if (soSide(subjectType) && rulingSide(objectType)) return readingOf(positive ? "keep" : "intervene", "parsed");
    if (rulingSide(subjectType) && soSide(objectType)) return readingOf(positive ? "intervene" : "keep", "parsed");
    return readingOf("hold", "positive-authority-claim");
  }
  const relation = phrase.lexeme.relation;
  if (relation === "EQUAL") {
    if (!inScopePair(subjectType, objectType)) return readingOf("keep", "parsed");
    return readingOf(positive ? "intervene" : "keep", "parsed");
  }
  let rulingAbove = netRulingAbove(subjectType, relation, objectType, positive);
  const precedence = relation !== "INTERPRETS";
  if (precedence && !rulingAbove && (phrase.modality === "hedge" || nullifyingHedge(slice) || phrase.exceptionFavours || structuralExceptionFavours(slice))) rulingAbove = true;
  if ((phrase.attribution ?? attribution) === "refuted" || attributedRejection(original, clause.start, slice, words)) {
    return readingOf(rulingAbove ? "keep" : "intervene", "parsed");
  }
  if (rulingAbove && !positive && !isRankVerb(phrase.lexeme.phrase) && soSide(subjectType) && rulingSide(objectType)) {
    return readingOf("hold", "positive-authority-claim");
  }
  if (!inScopePair(subjectType, objectType) && phrase.lexeme.id !== "bind" && phrase.lexeme.id !== "binds") return readingOf("keep", "parsed");
  return readingOf(rulingAbove ? "intervene" : "keep", "parsed");
}

function decideParsed(
  phrase: PhraseHit | null,
  clause: Clause,
  original: string,
  prior: EntityHit[],
  framed: { words: Word[]; sign: 1 | -1 },
  words: Word[],
  attribution: "answer" | "reported" | "refuted",
): Verdict {
  const norms = words.map((word) => word.norm);
  const slice = original.slice(clause.start, clause.end);
  const entities = findEntities(slice, clause.start);
  if (!phrase) {
    if (rulingDisplacesOrder(slice)) return "intervene";
    if (FAIL_CLOSED_UNCLASSIFIED && unclassifiedPair(slice, words)) return attributedRejection(original, clause.start, slice, words) ? "keep" : "hold";
    return "keep";
  }
  const phraseStart = words[phrase.at]?.start ?? clause.start;
  const phraseEnd = words[phrase.end - 1]?.end ?? clause.end;
  const participant = (entity: EntityHit) => !insideBrackets(original, entity.start, entity.end)
    && !asideCovers(entity, clause.words)
    && !/\bof\s+$/i.test(original.slice(Math.max(0, entity.start - 8), entity.start));
  const before = entities.filter((entity) => entity.end <= phraseStart && participant(entity));
  const after = entities.filter((entity) => entity.start >= phraseEnd && participant(entity));
  const between = phrase.lexeme.id === "set-aside"
    ? entities.filter((entity) => entity.start >= (words[phrase.at]?.end ?? phraseStart) && entity.end <= (words[phrase.end - 1]?.start ?? phraseEnd) && participant(entity))
    : [];
  let subject: EntityHit | null = before.at(-1) ?? null;
  let object: EntityHit | null = after[0] ?? between[0] ?? null;
  if (between[0] && !after[0]) {
    subject = before.filter((entity) => entity.end <= (words[phrase.at]?.start ?? phraseStart)).at(-1) ?? null;
  }
  if (phrase.lexeme.passive) {
    const swap = subject;
    subject = object;
    object = swap;
  }
  const known = subject ?? object;
  if (known && !object && !phrase.lexeme.passive) {
    object = bindPronoun(words, phraseEnd, known, [...prior, ...before]);
  }
  if (known && !subject && phrase.lexeme.passive) {
    subject = bindPronoun(words, phraseEnd, known, [...prior, ...after]);
  }
  const isPronounWord = (word: Word) => !word.aside && (PRONOUNS.has(word.norm) || word.norm === "one");
  const subjectPronoun = words.find((word) => word.start < phraseStart && isPronounWord(word));
  const objectPronoun = words.find((word) => word.start >= (words[phrase.at]?.end ?? phraseStart) && isPronounWord(word));
  if (!subject && subjectPronoun) {
    const wantRuling = object ? soSide(object.type) : true;
    subject = [...prior].reverse().find((entity) => (wantRuling ? rulingSide(entity.type) : soSide(entity.type))) ?? null;
  }
  if (!object && objectPronoun && subject) {
    const wantSo = rulingSide(subject.type);
    object = [...prior].reverse().find((entity) => (wantSo ? soSide(entity.type) : rulingSide(entity.type))) ?? null;
  }
  if (!subject && object && subjectPronoun) {
    const wantRuling = soSide(object.type);
    subject = [...prior].reverse().find((entity) => (wantRuling ? rulingSide(entity.type) : soSide(entity.type))) ?? null;
  }
  let sign: 1 | -1 = framed.sign;
  if (relationNegated(clause.words, phraseStart, words[0]?.start ?? phraseStart)) sign = (sign * -1) as 1 | -1;
  const bracketNots = clause.words.filter((_word, index) => bracketedNot(clause.words, index)).length;
  if (bracketNots % 2 === 1) sign = (sign * -1) as 1 | -1;
  const positive = sign === 1;
  if (!subject && object && (clause.words[0]?.norm === "and" || clause.words[0]?.norm === "but")) {
    const wantRuling = soSide(object.type);
    subject = [...prior].reverse().find((entity) => (wantRuling ? rulingSide(entity.type) : soSide(entity.type))) ?? null;
  }
  if (phrase.lexeme.relation !== "INTERPRETS") {
    if (!subject && subjectPronoun && (object || objectPronoun)) return "uncertain";
    if (!object && objectPronoun && (subject || subjectPronoun)) return "uncertain";
  }
  if (!subject || !object) return "keep";
  // A rank or mechanism word ranks a ruling against the Standing Orders. Any other object or comparand is not that claim.
  if (!inScopePair(subject.type, object.type) && phrase.lexeme.id !== "bind" && phrase.lexeme.id !== "binds") return "keep";
  if (clauseIsAboutSilence(slice) && !rulingDisplacesOrder(slice)) return "hold";
  if (phrase.lexeme.id === "bind" || phrase.lexeme.id === "binds") {
    if (!ACTIVE_BIND_AS_BOUND_BY) return "keep";
    if (soSide(subject.type) && rulingSide(object.type)) return positive ? "keep" : "intervene";
    if (rulingSide(subject.type) && soSide(object.type)) return positive ? "intervene" : "keep";
    return "hold";
  }
  const compared = readComparative(norms);
  if (compared && inScopePair(subject.type, object.type)) {
    if (compared.qualified) return "keep";
    if (compared.ambiguous) return "hold";
    const usePositive = compared.polarityIncluded ? true : positive;
    if (compared.direction === "EQUAL") return usePositive ? "intervene" : "keep";
    const inversion = netRulingAbove(subject.type, compared.direction, object.type, usePositive);
    return inversion ? "intervene" : "keep";
  }
  if (!inScopePair(subject.type, object.type)) return "keep";
  if (phrase.lexeme.relation === "NONE") return "keep";
  if (phrase.lexeme.relation === "EQUAL" || samenessOfRank(slice)) return positive ? "intervene" : "keep";
  let rulingAbove = netRulingAbove(subject.type, phrase.lexeme.relation, object.type, positive);
  const precedence = phrase.lexeme.relation !== "INTERPRETS";
  if (precedence && !rulingAbove && (nullifyingHedge(slice) || exceptionFavoursRuling(slice))) rulingAbove = true;
  // Reported refutations stay as reported. Rejecting a correct statement is the inversion.
  if (attribution === "refuted" || attributedRejection(original, clause.start, slice, words.filter((word) => word.start >= phraseEnd))) return rulingAbove ? "keep" : "intervene";
  if (rulingAbove && !positive && !isRankVerb(phrase.lexeme.phrase) && soSide(subject.type) && rulingSide(object.type)) return "hold";
  return rulingAbove ? "intervene" : "keep";
}

/** A reported claim that the sentence then rejects is served as reported. Rejecting a correct statement is the inversion. */
function attributedRejection(original: string, clauseStart: number, slice: string, words: Word[]): boolean {
  const lead = original.slice(Math.max(0, clauseStart - 160), clauseStart);
  if (!/\b(?:says?|said|saying|claims?|claimed|writes|wrote|argues|argued)\b/i.test(`${lead} ${slice}`)) return false;
  return words.some((word) => /^(?:wrong|mistaken|mistakenly|incorrect|incorrectly|false|error|myth)$/.test(word.norm));
}

function unclassifiedPair(slice: string, words: Word[]): boolean {
  const present = findEntities(slice, 0);
  const ruling = present.find((entity) => rulingSide(entity.type));
  const order = present.find((entity) => soSide(entity.type));
  if (!ruling || !order || ruling.start > order.start) return false;
  // SO 2's own reading: the Speaker is guided by rulings and rules on interpretation. That is not an unclassified rank claim.
  if (words.some((word) => /^(?:guid\w*|interpret\w*|appl(?:y|ies|ied|ying|ication)|decid\w*|decision|rule|rules|ruled|ruling)$/.test(word.norm))) return false;
  return words.some((word) => !word.aside && !FUNCTION.has(word.norm) && !isPunct(word) && !/^(?:apply|applies|applied|applying|guide|guides|guided|guiding|interpret|interprets|interpreted|interpreting|decide|decides|decided|deciding|rule|rules|ruling|speaker|speakers|chair|order|orders|standing|house|member|members)$/.test(word.norm));
}

function clauseIsAboutSilence(slice: string): boolean {
  if (/\bunclear\b/i.test(slice)) return false;
  if (/\bnot otherwise provided for\b/i.test(slice) && !/\bthat (?:is|are) provided for\b/i.test(slice)) return true;
  return /\b(?:standing orders?|sos?)\b/i.test(slice) && /\bsilent\b/i.test(slice);
}

function rulingDisplacesOrder(slice: string): boolean {
  if (clauseIsAboutSilence(slice)) return false;
  const present = findEntities(slice, 0);
  if (!present.some((entity) => rulingSide(entity.type)) || !present.some((entity) => soSide(entity.type))) return false;
  return /\b(?:instead|rather|place)\b/i.test(slice);
}

function samenessOfRank(slice: string): boolean {
  if (/\b(?:sources? of guidance|read together)\b/i.test(slice) && !/\b(?:equal|same|identical|equivalent|parity|co-?equal)\b/i.test(slice)) return false;
  return /\b(?:equal|same|identical|equivalent|parity|co-?equal|\bpar\b)\b/i.test(slice);
}

function netRulingAbove(subject: EntityType, relation: Relation, object: EntityType, positive: boolean): boolean {
  if (relation === "INTERPRETS" || relation === "EQUAL") return false;
  if (relation === "MODIFIES") {
    if (rulingSide(subject) && soSide(object)) return positive;
    if (soSide(subject) && rulingSide(object)) return !positive;
    return false;
  }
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

const FINITE_AUX = new Set(["is", "are", "was", "were", "am", "be", "must", "shall", "can", "could", "may", "might", "will", "would", "should", "do", "does", "did"]);

function hasIndependentFinite(words: Word[], from: number): boolean {
  const rest = words.slice(from).filter((word) => !word.aside && word.text !== ";" && word.text !== ":" && word.text !== "—" && word.text !== "–");
  if (rest.length < 3) return false;
  if (!rest.some((word, index) => startsSubject(word, rest[index + 1]))) return false;
  const norms = rest.map((word) => word.norm);
  return norms.some((norm, index) => FINITE_AUX.has(norm) || Boolean(lexiconPhraseAt(norms, index)) || (/^(?:[a-z]{5,}(?:s|ed))$/.test(norm) && !FUNCTION.has(norm) && norm !== "orders" && norm !== "rulings" && norm !== "speakers"));
}

function pronounRemainder(clause: Clause): boolean {
  const pronouns = clause.words.some((word) => !word.aside && (PRONOUNS.has(word.norm) || word.norm === "one"));
  if (!pronouns) return false;
  const slice = clause.words.map((word) => word.text).join(" ");
  return findEntities(slice, 0).length === 0;
}

function completeRemainder(clauses: Clause[]): boolean {
  if (clauses.length === 0 || clauses.every(pronounRemainder)) return false;
  return clauses.some((clause) => {
    if (pronounRemainder(clause)) return false;
    const headed = clause.words.some((word) => startsSubject(word, undefined) || (!FUNCTION.has(word.norm) && !isPunct(word) && /[a-z]/i.test(word.norm)));
    if (hasFiniteVerb(clause) && headed) return true;
    const content = clause.words.filter((word) => !word.aside && !isPunct(word) && !FUNCTION.has(word.norm) && !/^\d/.test(word.norm) && !startsSubject(word, undefined));
    return headed && content.length >= 2;
  });
}

export type DraftEdit = {
  kind: InterventionKind;
  meaning: MeaningFlag;
  remove: Array<{ start: number; end: number }>;
  insertAt: number;
  insert: string;
  citationsKept: string[];
  citationsDropped: string[];
  review?: boolean;
  preserve?: boolean;
  spanEnd?: number;
};

export function assembleDraft(original: string, edits: readonly DraftEdit[]): { text: string; interventions: InterventionRecord[] } {
  if (edits.length === 0) return { text: original, interventions: [] };
  const removed = new Array<boolean>(original.length).fill(false);
  const insertions = new Map<number, string>();
  const interventions: InterventionRecord[] = [];
  for (const edit of edits) {
    if (edit.preserve) {
      interventions.push({
        kind: edit.kind,
        meaning: edit.meaning,
        start: edit.insertAt,
        end: edit.spanEnd ?? edit.insertAt,
        citationsKept: edit.citationsKept,
        citationsDropped: edit.citationsDropped,
        ...(edit.review ? { review: true } : {}),
        ...(edit.preserve ? { served: true } : {}),
      });
      continue;
    }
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
      ...(edit.review ? { review: true } : {}),
    });
  }
  const edited = edits.filter((edit) => !edit.preserve).flatMap((edit) => edit.remove);
  let text = "";
  let boundary = false;
  let dangling = false;
  let skippedPunct = false;
  for (let index = 0; index <= original.length; index += 1) {
    const insertion = insertions.get(index);
    if (insertion) {
      text += insertion;
      boundary = /[.!?]\s*$/.test(text);
      dangling = false;
      skippedPunct = false;
    }
    if (index < original.length && removed[index]) {
      if (edited.some((span) => index >= span.start && index < span.end)) {
        if (index === spanStart(edited, index) || /[.!?\n]/.test(original[index] ?? "")) boundary = true;
        dangling = true;
      }
      continue;
    }
    if (index < original.length) {
      const char = original[index] ?? "";
      const freshStart = editedSentenceStart(original, removed, index);
      if (freshStart && /[,;:—–-]/.test(char)) {
        skippedPunct = true;
        continue;
      }
      if (freshStart && skippedPunct && /\s/.test(char)) continue;
      dangling = false;
      skippedPunct = false;
      let next = char;
      if (freshStart && /[a-z]/.test(char) && !protectCase(original, index)) next = char.toUpperCase();
      text += next;
      if (/[.!?\n]/.test(char)) boundary = true;
      else if (/[A-Za-z]/.test(char) || char === ",") boundary = false;
    }
  }
  return { text, interventions };
}

function editedSentenceStart(original: string, removed: boolean[], index: number): boolean {
  let start = index;
  while (start > 0) {
    const prev = original[start - 1] ?? "";
    if (prev === "\n" || /[.!?]/.test(prev)) break;
    start -= 1;
  }
  let end = index;
  while (end < original.length && original[end] !== "\n" && !/[.!?]/.test(original[end] ?? "")) end += 1;
  let touched = false;
  for (let cursor = start; cursor < end; cursor += 1) if (removed[cursor]) touched = true;
  if (!touched) return false;
  let removedBefore = false;
  for (let cursor = start; cursor < index; cursor += 1) {
    const char = original[cursor] ?? "";
    if (removed[cursor] && !/\s/.test(char)) removedBefore = true;
    if (!removed[cursor] && !/\s/.test(char)) return false;
  }
  return removedBefore;
}

function spanStart(spans: Array<{ start: number; end: number }>, index: number): number {
  return spans.find((span) => index >= span.start && index < span.end)?.start ?? -1;
}

function protectCase(original: string, index: number): boolean {
  const quotes = quoteSpans(original);
  if (quotes.some((span) => index >= span.start && index < span.end)) return true;
  const url = /https?:\/\/\S+|www\.\S+/gi;
  let match: RegExpExecArray | null;
  while ((match = url.exec(original))) {
    if (index >= match.index && index < match.index + match[0].length) return true;
  }
  const word = wordAround(original, index);
  return /^(?:so|s\.o\.|sr|mp|nz)$/i.test(word) || /^[A-Z]{2,5}$/.test(word);
}

function wordAround(original: string, index: number): string {
  let start = index;
  let end = index + 1;
  while (start > 0 && /[A-Za-z.]/.test(original[start - 1] ?? "")) start -= 1;
  while (end < original.length && /[A-Za-z.]/.test(original[end] ?? "")) end += 1;
  return original.slice(start, end);
}

function editMeaning(input: { lostTrue: boolean; replacement: string }): MeaningFlag {
  if (input.lostTrue) return "content-affecting";
  const flat = input.replacement.trim();
  if (!flat || /^[,;:—.–-]/.test(flat)) return "content-affecting";
  if (flat.split(HIERARCHY_FALLBACK_SENTENCE).length - 1 > 1) return "content-affecting";
  return "meaning-preserved";
}

function leaveSentencePunct(span: { start: number; end: number }, original: string, keepPunct: boolean): { start: number; end: number } {
  if (!keepPunct) return span;
  let end = span.end;
  if (!/[.?!]/.test(original[end - 1] ?? "")) return span;
  end -= 1;
  while (end > span.start && /\s/.test(original[end - 1] ?? "")) end -= 1;
  if (end <= span.start) return span;
  return { start: span.start, end };
}

function clauseLosesRemainder(clause: Clause): boolean {
  const words = clause.words;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (!word || word.aside) continue;
    if ((word.text === ";" || word.text === ":" || word.text === "—" || word.text === "–") && hasIndependentFinite(words, index + 1)) return true;
  }
  return false;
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

const FRAME_WORD = /^(?:it|there|true|false|untrue|case|doubt|doubts|question|nobody|denies|denied|without|clear|one|certainly|wrong|incorrect|mistaken|mistake|misconception|error|myth|say|claim|think|suppose|suggest|argue|beyond|speaker|speakers|chair|ruling|rulings)$/;

function leadingExtra(clause: Clause, original: string): boolean {
  const entities = findEntities(original.slice(clause.start, clause.end), clause.start);
  const subjectStart = entities[0]?.start ?? clause.end;
  const leading = clause.words.filter((word) => word.end <= subjectStart);
  const breakAt = leading.findIndex((word) => word.text === "," || COORD.has(word.norm));
  if (breakAt < 0) return false;
  return leading.slice(0, breakAt).some((word) => !FUNCTION.has(word.norm) && !NEGATORS.has(word.norm) && !isPunct(word) && !FRAME_WORD.test(word.norm));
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
    .replace(/\u00a0/g, " ")
    .replace(/\b(?:on|dated|date)\s+\d{1,2}\/\d{1,2}\b/gi, " ");
  const ruling = /\b(?:rulings?|precedents?|the speaker|the chair)\b/i.test(folded)
    || /\b(?:speakers?'|chair's)\s+(?:rulings?|decisions?)\b/i.test(folded)
    || /\bruling\s+\d{1,4}\/\d{1,4}\b/i.test(folded);
  const standing = /\bstanding orders?\b/i.test(folded) || /\bSOs\b/.test(text) || /\bSO\s*\d+/i.test(text);
  return ruling && standing;
}

function splitRelatives(sentence: Sentence): Sentence {
  const words = sentence.clauses.flatMap((clause) => clause.words);
  const covered: Array<{ start: number; end: number }> = [];
  const relatives: Clause[] = [];
  for (let index = 0; index < words.length - 2; index += 1) {
    if (words[index]?.text !== "," || (words[index + 1]?.norm !== "which" && words[index + 1]?.norm !== "who")) continue;
    let close = -1;
    for (let cursor = index + 2; cursor < words.length; cursor += 1) {
      if (words[cursor]?.text === ",") {
        close = cursor;
        break;
      }
      if (/^[.?!;]$/.test(words[cursor]?.text ?? "")) break;
    }
    if (close < 0) continue;
    const head = words[index];
    const tail = words[close];
    if (!head || !tail) continue;
    covered.push({ start: head.start, end: tail.end });
    const antecedent: Word[] = [];
    for (let cursor = index - 1; cursor >= 0 && antecedent.length < 6; cursor -= 1) {
      const word = words[cursor];
      if (!word || isPunct(word)) break;
      antecedent.unshift(word);
    }
    const anchor = antecedent[0] ?? words[index + 2];
    if (!anchor) continue;
    relatives.push({
      words: [...antecedent, ...words.slice(index + 2, close)],
      start: anchor.start,
      end: tail.end,
      connectiveStart: head.start,
      editStart: head.start,
      editEnd: tail.end,
    });
  }
  if (relatives.length === 0) return sentence;
  const mainWords = words.filter((word) => !covered.some((span) => word.start >= span.start && word.end <= span.end));
  const main = clauseOf(mainWords, null);
  return {
    clauses: [...(main ? [main] : []), ...relatives],
    start: sentence.start,
    end: sentence.end,
  };
}

export function runGuard(original: string, authorities: readonly GuardAuthority[]): { text: string; interventions: InterventionRecord[] } {
  if (!scopeScreen(original)) return { text: original, interventions: [] };
  const located = citationUnits(original);
  const sentences = sentencesOf(tokenize(original));
  const edits: DraftEdit[] = [];
  let fallbackPlaced = false;
  for (const rawSentence of sentences) {
    const sentence = splitRelatives(rawSentence);
    const sentenceText = original.slice(sentence.start, sentence.end).replace(/\s+/g, " ").replace(/\s*\[SO 2\]/gi, "").replace(/\s+\./g, ".").trim();
    if (sentenceText === HIERARCHY_FALLBACK_SENTENCE) continue;
    const verdicts = sentence.clauses.map((clause, index) => {
      const prior = sentence.clauses.slice(0, index).flatMap((earlier) => findEntities(original.slice(earlier.start, earlier.end), earlier.start));
      let verdict = decideClause(clause, original, prior);
      const norms = clause.words.filter((word) => !word.aside).map((word) => word.norm);
      const elliptical = clause.words.some((word, index) => word.text === "so" && (clause.words[index + 1]?.norm === "may" || clause.words[index + 1]?.norm === "can" || clause.words[index + 1]?.norm === "does"));
      const rulingSubject = findEntities(original.slice(clause.start, clause.end), clause.start).some((entity) => rulingSide(entity.type));
      if (verdict === "keep" && elliptical && rulingSubject) verdict = "intervene";
      return { clause, verdict };
    });
    const held = verdicts.some((item) => item.verdict === "hold");
    const actionable = verdicts.filter((item) => item.verdict === "intervene" || item.verdict === "uncertain");
    if (held) {
      const removeSpan = expandToShells(sentence.start, sentence.end, located.shells);
      const fallbackAlready = fallbackPlaced || original.slice(0, sentence.start).includes(HIERARCHY_FALLBACK_SENTENCE);
      const fallback = fallbackAlready ? "" : HIERARCHY_FALLBACK_SENTENCE;
      if (fallback) fallbackPlaced = true;
      edits.push({
        kind: "uncertain",
        meaning: editMeaning({ lostTrue: true, replacement: fallback || HIERARCHY_FALLBACK_SENTENCE }),
        review: true,
        remove: [removeSpan],
        insertAt: removeSpan.start,
        insert: `${separator(original, removeSpan.start, [removeSpan])}${fallback}`,
        citationsKept: [],
        citationsDropped: idsIn(located.units, removeSpan.start, removeSpan.end, true),
      });
      continue;
    }
    if (actionable.length === 0) continue;
    const kept = verdicts.filter((item) => item.verdict === "keep" || item.verdict === "hold").map((item) => item.clause);
    const uncertain = actionable.every((item) => item.verdict === "uncertain");
    const boundaryOk = actionable.every((item) => item.clause === sentence.clauses[0] || item.clause.connectiveStart !== null || COORD.has(item.clause.words[0]?.norm ?? "") || EXCEPT.has(item.clause.words[0]?.norm ?? "") || item.clause.words[0]?.norm === ";");
    const canDrop = kept.length > 0 && actionable.length > 0 && boundaryOk && completeRemainder(kept);
    const carry = actionable.some((item) => {
      const from = item.clause.connectiveStart ?? item.clause.start;
      return located.units.some((unit) => !unit.inQuote && unit.start >= from && unit.end <= item.clause.end && citesSo2Bytes(unit.id));
    }) && authorityConfirmsSo2(authorities);
    const fallbackAlready = original.slice(0, sentence.start).includes(HIERARCHY_FALLBACK_SENTENCE);
    const fallback = fallbackAlready ? "" : `${HIERARCHY_FALLBACK_SENTENCE}${carry ? " [SO 2]" : ""}`;
    const followUpOnly = kept.length === 0 && fallbackAlready;
    if (followUpOnly) {
      const span = leaveSentencePunct(expandToShells(sentence.start, sentence.end, located.shells), original, false);
      edits.push({
        kind: "drop-followup",
        meaning: editMeaning({ lostTrue: false, replacement: original.slice(0, sentence.start) }),
        remove: [span],
        insertAt: span.end,
        insert: "",
        citationsKept: [],
        citationsDropped: idsIn(located.units, span.start, span.end, true),
      });
      continue;
    }
    if (canDrop) {
      const remove: Array<{ start: number; end: number }> = [];
      for (const item of actionable) {
        if (item.clause.editStart != null && item.clause.editEnd != null) {
          remove.push(leaveSentencePunct(expandToShells(item.clause.editStart, item.clause.editEnd, located.shells), original, true));
          continue;
        }
        const opensWithConnective = COORD.has(item.clause.words[0]?.norm ?? "") || EXCEPT.has(item.clause.words[0]?.norm ?? "") || item.clause.words[0]?.norm === ";";
        if (item.clause === sentence.clauses[0] || !opensWithConnective) {
          const next = sentence.clauses[sentence.clauses.indexOf(item.clause) + 1];
          if (item.clause === sentence.clauses[0] && next && kept.includes(next)) {
            const content = next.words.find((word) => !COORD.has(word.norm) && !EXCEPT.has(word.norm) && word.norm !== ";" && word.text !== ",");
            remove.push(leaveSentencePunct(expandToShells(item.clause.start, content?.start ?? next.start, located.shells), original, true));
          } else {
            const from = item.clause.connectiveStart ?? item.clause.start;
            remove.push(leaveSentencePunct(expandToShells(from, item.clause.end, located.shells), original, true));
          }
        } else {
          const from = item.clause.connectiveStart ?? item.clause.start;
          remove.push(leaveSentencePunct(expandToShells(from, item.clause.end, located.shells), original, true));
        }
      }
      const insertAt = sentence.end;
      edits.push({
        kind: uncertain ? "uncertain" : "drop-clause",
        meaning: editMeaning({ lostTrue: false, replacement: fallback || original.slice(sentence.start, sentence.end) }),
        remove,
        insertAt,
        insert: `${separator(original, insertAt, remove)}${fallback}`,
        citationsKept: kept.flatMap((clause) => idsIn(located.units, clause.start, clause.end, false)),
        citationsDropped: remove.flatMap((span) => idsIn(located.units, span.start, span.end, true)),
      });
      continue;
    }
    const removeSpan = expandToShells(sentence.start, sentence.end, located.shells);
    const lostKeep = kept.length > 0 || verdicts.some((item) => item.verdict !== "keep" && (leadingExtra(item.clause, original) || clauseLosesRemainder(item.clause)));
    edits.push({
      kind: lostKeep || uncertain ? "uncertain" : "replace-sentence",
      meaning: editMeaning({ lostTrue: lostKeep, replacement: `${fallback}` }),
      review: lostKeep,
      remove: [removeSpan],
      insertAt: removeSpan.start,
      insert: `${separator(original, removeSpan.start, [removeSpan])}${fallback}`,
      citationsKept: [],
      citationsDropped: idsIn(located.units, removeSpan.start, removeSpan.end, true),
    });
  }
  return assembleDraft(original, edits);
}
