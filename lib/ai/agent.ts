import actors from "@/lib/ai/procedural-actors.json";

type ActorList = { heads: string[]; phrases: string[][] };

const list = actors as ActorList;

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
  return actorPhrase(words) || words.some((word) => actorHead(word));
}
