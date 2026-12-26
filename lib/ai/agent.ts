import actors from "@/lib/ai/procedural-actors.json";
import complements from "@/lib/ai/ordinary-complement.json";
import duty from "@/lib/ai/responsibility.json";
import forms from "@/lib/ai/inflections.json";
import links from "@/lib/ai/office-links.json";
import markers from "@/lib/ai/role-markers.json";
import nominals from "@/lib/ai/nominal-forms.json";
import { storedPlaces as placeCatalog } from "@/lib/ai/forum-places";

type ActorList = { heads: string[]; phrases: string[][] };
type ComplementList = { condition?: string[] };
type MarkerList = { subsequent?: string[]; surface?: string[]; permission?: string[]; event?: string[] };

const list = actors as ActorList;
const conditions = (complements as ComplementList).condition ?? [];
const markerList = markers as MarkerList;

export type ProceduralActorCatalog = {
  heads: readonly string[];
  phrases: readonly (readonly string[])[];
};

export type DutyCatalog = {
  wrapper: readonly string[];
  fulfil: readonly string[];
  obligation: readonly string[];
};

export const proceduralActorCatalog = actors as ProceduralActorCatalog;
export const dutyCatalog = duty as DutyCatalog;
export const officeLinks = links as readonly (readonly string[])[];
export const storedPlaces: readonly string[] = placeCatalog;
export const proceduralActorHeads: readonly string[] = actors.heads;
export const proceduralActorPhrases: readonly (readonly string[])[] = actors.phrases;
export const subsequentMarkers: readonly string[] = markerList.subsequent ?? [];
export const surfaceMarkers: readonly string[] = markerList.surface ?? [];
export const permissionMarkers: readonly string[] = markerList.permission ?? [];
export const eventMarkers: readonly string[] = markerList.event ?? [];

/** Modifier kinds whose predicate is inside a relative clause. */
export const incidentalModifierKinds: readonly string[] = ["relative", "reduced_relative"];

/** Relations whose predicate is inside a time or conditional clause. */
export const incidentalRelations: readonly string[] = [
  "when",
  "whenever",
  "while",
  "whilst",
  "during",
  "after",
  "before",
  "until",
  "following",
  "once",
  "if",
  "unless",
  "except",
  "provided",
  "providing",
  "although",
  "though",
  "because",
  "since",
];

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

/** A compound office matches only in order, with no unrelated word between its parts. */
export function matchingOffice(words: string[]): boolean {
  if (words.length < 2) return false;
  return list.phrases.some((phrase) => {
    if (phrase.length < 2) return false;
    let index = 0;
    for (const word of words) {
      if (sameLemma(word, phrase[index] || "")) {
        index += 1;
        if (index === phrase.length) return true;
        continue;
      }
      if (index > 0) return false;
    }
    return false;
  });
}

export function proceduralActor(words: string[]): boolean {
  if (words.length === 1) return actorHead(words[0] || "");
  return matchingOffice(words);
}

/** Words of a stored or asked phrase, with a hyphenated office split, in surface order. */
export function officeWords(text: string): string[] {
  return text.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 3);
}

export function limitingCondition(lemma: string): boolean {
  return conditions.some((word) => sameLemma(word, lemma));
}

const irregular = forms as Record<string, string>;

export function inflectionOf(form: string): string {
  return irregular[form] || "";
}

const nominalForms = nominals as Record<string, string>;

export function nominalVerb(form: string): string {
  return nominalForms[form] || "";
}
