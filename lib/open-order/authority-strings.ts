export const NOTE_REVOKED = "Note: Speakers’ ruling {ruling} applied {ref} (2023 edition), which is revoked. The current provision is {pointerDisplay}.";
export const NOTE_REVOKED_NO_POINTER =
  "Note: Speakers’ ruling {ruling} applied {ref} (2023 edition), which is revoked with no replacement. It is not a basis for current procedure.";
export const NOTE_PREFIX_PATTERN = /^Note: Speakers[’'] ruling\b/;
export const SOFT_NOTE_PATTERN = /(?:^|\n)\s*(?:[-*•]\s*|\d+\.\s*)?(?:note:\s*)?(?:this ruling|(?:speakers?'?\s+rulings?\s+)?\d{1,4}\/\d{1,4})\s+applied the 2023 (?:text|wording) of\s+\S[^.\n]*?\bwhich has since been amended\b/i;
// Approved by the project owner, 29 Nov 2026. Do not edit it.
export const NOTE_SOFT_AMENDED = "This ruling applied the 2023 text of {so}, which has since been amended.";
export const SOFT_NOTES_ENABLED = true;
export const SO_CLASSES_SHA256 = "7376fde99beaa0f208949e50c3fca4ee4f48c357f7235adc16c956acf28beed7";

export function fillAuthorityTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? "");
}
