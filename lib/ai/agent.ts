import actors from "@/lib/ai/procedural-actors.json";
import complements from "@/lib/ai/ordinary-complement.json";

type ActorList = { heads: string[]; phrases: string[][] };
type ComplementList = { condition?: string[] };

const list = actors as ActorList;
const conditions = ((complements as ComplementList).condition ?? []);

/** Equal lemma, or the same lemma with a plural or verbal inflection. Not a prefix match. */
export function sameLemma(left: string, right: string): boolean {
  if (!left || !right) return false;
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (a === b) return true;
  if (`${a}s` === b || `${b}s` === a) return true;
  if (`${a}es` === b || `${b}es` === a) return true;
  if (`${a}ing` === b || `${b}ing` === a) return true;
  if (`${a}ed` === b || `${b}ed` === a) return true;
  if (a.endsWith("e") && `${a.slice(0, -1)}ed` === b) return true;
  if (b.endsWith("e") && `${b.slice(0, -1)}ed` === a) return true;
  if (a.endsWith("e") && `${a.slice(0, -1)}ing` === b) return true;
  if (b.endsWith("e") && `${b.slice(0, -1)}ing` === a) return true;
  if (a.length > 4 && a.endsWith("ies") && `${a.slice(0, -3)}y` === b) return true;
  if (b.length > 4 && b.endsWith("ies") && `${b.slice(0, -3)}y` === a) return true;
  return false;
}

export function actorHead(lemma: string): boolean {
  return list.heads.some((head) => sameLemma(head, lemma));
}

/** A compound office is the whole phrase. A bare trailing word of that phrase is not an actor. */
export function actorPhrase(words: string[]): boolean {
  if (words.length < 2) return false;
  return list.phrases.some((phrase) => phrase.every((part) => words.some((word) => sameLemma(word, part))));
}

export function proceduralActor(words: string[]): boolean {
  if (words.length === 1) return actorHead(words[0] || "");
  return matchingOffice(words);
}

/** Words of a stored or asked phrase, with a hyphenated office split, in surface order. */
export function officeWords(text: string): string[] {
  return text.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 2);
}

/** A compound office matches only in the stored phrase's order. */
export function matchingOffice(words: string[]): boolean {
  if (words.length < 2) return false;
  return list.phrases.some((phrase) => {
    if (phrase.length < 2) return false;
    let index = 0;
    for (const word of words) {
      if (sameLemma(word, phrase[index] || "")) index += 1;
      if (index === phrase.length) return true;
    }
    return false;
  });
}

export function limitingCondition(lemma: string): boolean {
  return conditions.some((word) => sameLemma(word, lemma));
}
