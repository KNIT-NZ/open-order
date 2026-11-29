export const NOTE_REVOKED = "Note: Speakers’ ruling {ruling} applied {ref} (2023 edition), which is revoked. The current provision is {pointerDisplay}.";
export const NOTE_REVOKED_NO_POINTER =
  "Note: Speakers’ ruling {ruling} applied {ref} (2023 edition), which is revoked with no replacement. It is not a basis for current procedure.";
export const NOTE_PREFIX_PATTERN = /^Note: Speakers[’'] ruling\b/;
export const SOFT_NOTE_PATTERN = /(?:^|\n)\s*(?:[-*•]\s*)?This ruling applied the 2023 text of [^,\n]+, which has since been amended\b/i;
// Approved by the project owner, 29 Nov 2026. Do not edit it.
export const NOTE_SOFT_AMENDED = "This ruling applied the 2023 text of {so}, which has since been amended.";
export const SOFT_NOTES_ENABLED = true;
export const SO_CLASSES_SHA256 = "351651e8cbe503749b1fe10620a3a7f556387752597fe3cfe90303bd5625eaac";

export function fillAuthorityTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? "");
}
