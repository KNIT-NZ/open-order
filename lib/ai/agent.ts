import actors from "@/lib/ai/procedural-actors.json";
import forms from "@/lib/ai/inflections.json";
import nominals from "@/lib/ai/nominal-forms.json";

export const proceduralActorHeads: readonly string[] = actors.heads;
export const proceduralActorPhrases: readonly (readonly string[])[] = actors.phrases;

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

const irregular = forms as Record<string, string>;

export function inflectionOf(form: string): string {
  return irregular[form] || "";
}

const nominalForms = nominals as Record<string, string>;

export function nominalVerb(form: string): string {
  return nominalForms[form] || "";
}
