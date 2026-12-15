/**
 * Salient phrases for the fixed fallback plan. Search runs websearch_to_tsquery, which ANDs every
 * word, so a whole sentence asked as one query rarely matches any unit. The fallback plan instead
 * searches short phrases read from the question, each as its own query, so any one of them can
 * retrieve. Pure text work: no model call, no corpus read, deterministic for a given question.
 */

/** PostgreSQL's english stopword list (the words to_tsvector('english') drops). */
const PG_ENGLISH_STOPWORDS = new Set((
  "i me my myself we our ours ourselves you your yours yourself yourselves he him his himself she her hers " +
  "herself it its itself they them their theirs themselves what which who whom this that these those am is are " +
  "was were be been being have has had having do does did doing a an the and but if or because as until while " +
  "of at by for with about against between into through during before after above below to from up down in out " +
  "on off over under again further then once here there when where why how all any both each few more most " +
  "other some such no nor not only own same so than too very s t can will just don should now"
).split(" "));

/** Modal verbs and question filler: they end a phrase and are never searched. */
const QUESTION_FILLER = new Set([
  "could", "would", "may", "might", "must", "shall", "ought", "need", "needs",
  "happen", "happens", "happened", "happening", "please", "tell", "explain", "know", "mean", "means",
  "actually", "exactly", "really", "also", "ever", "still", "usually", "generally",
  "cannot", "want", "wants", "going", "able", "allowed", "work", "works", "get", "gets", "got",
  "ask", "asks", "asked", "put", "puts", "make", "makes", "many", "much", "enough",
]);

/** Words too general to search alone; they still count inside a longer phrase. */
const GENERAL_SINGLE_WORDS = new Set([
  "house", "member", "members", "parliament", "question", "questions", "people", "someone", "something",
  "things", "thing", "whether",
]);

/** Phrases that name the whole corpus rather than a topic; never searched as a phrase of their own. */
const GENERAL_PHRASES = new Set(["standing orders", "standing order", "speakers rulings", "speaker rulings"]);

/** Linking words kept inside a phrase between two searched words: "point of order", "committee of the whole House". */
const LINK_FIRST = "of";
const LINK_SECOND = new Set(["the", "a", "an"]);

/** At most this many searched words per phrase. */
export const FALLBACK_PHRASE_WORDS = 3;
/** A phrase of one word must have at least this many letters. */
export const FALLBACK_SINGLE_WORD_LETTERS = 5;
/**
 * At most this many phrases. With the question itself that is 6 of the 8 query dimensions, which
 * leaves room for the canonical expansions (such as "differing views") the query plan adds after them.
 */
export const FALLBACK_PHRASE_LIMIT = 5;

/** Phrase breaks: sentence and clause punctuation, brackets, quotes, slashes and dashes. */
const SEGMENT_BREAK = /[,.;:?!()[\]{}"\u201c\u201d/\u2013\u2014]+|\s-+\s/;

type Word = { text: string; link: string };

/**
 * The searchable form of a word, or "" when it ends a phrase (stopword, modal, contraction, punctuation).
 * Any letter is kept, macrons included ("māori"), in NFC form like the corpus text: search uses the
 * english text-search configuration without unaccent, so a folded "maori" would not match "māori".
 */
function searchable(raw: string): string {
  const word = raw.normalize("NFC").toLowerCase().replace(/\u2019/g, "'").replace(/^'+|'+$/g, "").replace(/'s$/, "");
  if (word.includes("'")) return "";
  const bare = word.replace(/[^\p{L}\p{N}-]/gu, "").replace(/^-+|-+$/g, "");
  if (!bare || PG_ENGLISH_STOPWORDS.has(bare) || QUESTION_FILLER.has(bare)) return "";
  return bare;
}

/** Split a run of searched words into phrases of at most FALLBACK_PHRASE_WORDS, as evenly as possible. */
function chunkRun(run: Word[], out: string[]): void {
  if (run.length === 0) return;
  const count = Math.ceil(run.length / FALLBACK_PHRASE_WORDS);
  let start = 0;
  for (let index = 0; index < count; index += 1) {
    const size = Math.ceil((run.length - start) / (count - index));
    const chunk = run.slice(start, start + size);
    start += size;
    const phrase = chunk.map((word, at) => (at > 0 && word.link ? word.link + " " + word.text : word.text)).join(" ");
    if (chunk.length > 1) {
      if (!GENERAL_PHRASES.has(phrase)) out.push(phrase);
    } else if (
      [...chunk[0].text.replace(/[^\p{L}]/gu, "")].length >= FALLBACK_SINGLE_WORD_LETTERS &&
      !GENERAL_SINGLE_WORDS.has(chunk[0].text)
    ) {
      out.push(phrase);
    }
  }
}

/**
 * The salient phrases of a question, lower case, at most FALLBACK_PHRASE_LIMIT. A phrase is a run of
 * searched words between punctuation, stopwords and modal verbs, cut to at most three words. Phrases of
 * two or more words come first, then single words, each in question order; a single word already inside
 * a kept phrase, and any repeat, is dropped. A blank or stopword-only question gives none.
 */
export function fallbackSearchPhrases(question: string): string[] {
  const phrases: string[] = [];
  for (const segment of question.split(SEGMENT_BREAK)) {
    const tokens = segment.split(/\s+/).filter(Boolean);
    let run: Word[] = [];
    let link = "";
    for (let index = 0; index < tokens.length; index += 1) {
      const lower = tokens[index].toLowerCase();
      if (run.length > 0 && !link && lower === LINK_FIRST) {
        const next = tokens[index + 1]?.toLowerCase() ?? "";
        link = LINK_SECOND.has(next) ? LINK_FIRST + " " + next : LINK_FIRST;
        if (link !== LINK_FIRST) index += 1;
        continue;
      }
      const text = searchable(tokens[index]);
      if (text) {
        run.push({ text, link });
      } else {
        chunkRun(run, phrases);
        run = [];
      }
      link = "";
    }
    chunkRun(run, phrases);
  }

  const multi = phrases.filter((phrase) => phrase.includes(" "));
  const single = phrases.filter((phrase) => !phrase.includes(" "));
  const kept: string[] = [];
  const seen = new Set<string>();
  const inPhrase = new Set(multi.flatMap((phrase) => phrase.split(" ")));
  for (const phrase of [...multi, ...single.filter((word) => !inPhrase.has(word))]) {
    if (seen.has(phrase)) continue;
    seen.add(phrase);
    kept.push(phrase);
    if (kept.length === FALLBACK_PHRASE_LIMIT) break;
  }
  return kept;
}
