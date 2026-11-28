// B2 user-visible wording. The soft-note sentence is this one constant.
// Brendan approved this sentence as worded on 2026-11-29 (NZDT). Do not edit it.
export const SOURCE_TYPE_SO = "Source type: Standing Orders 2026 (in force 2 Oct 2026), governing text";
export const SOURCE_TYPE_APPENDIX = "Source type: Standing Orders 2026, Appendix {letter} (in force 2 Oct 2026), governing text";
export const SOURCE_TYPE_SR =
  "Source type: Speakers’ Rulings 2023, précis of a ruling applying the 2023 Standing Orders; guidance under SO 2, not itself an authoritative source";
export const SOURCE_TYPE_SR_REVOKED = "; applies {ref}, now revoked (see {pointerDisplay})";
export const SOURCE_TYPE_SR_REVOKED_NO_POINTER = "; applies {ref}, now revoked with no replacement";

export const DRAFTER_RULE =
  "- Speakers’ rulings guide the Speaker under SO 2; they do not override the Standing Orders. State current procedure from the Standing Orders; cite a ruling only for how the Chair has applied them. If a ruling's Source type says it applies a revoked Standing Order, state the current procedure from the replacement provision and cite that provision on the same line.";
export const VALIDATOR_RULE =
  "- A claim about current procedure is supported only if Standing Orders text supports it, or a ruling supports it and no Standing Orders text shown here contradicts it. A ruling marked as applying a revoked Standing Order does not by itself support a claim about current procedure.";
export const ADJUDICATOR_RULE =
  "- A Speakers’ ruling may be nominated as \"implementation\" or \"qualification\", not \"governing\", when any Standing Order or Appendix source is among the sources.";

export const NOTE_REVOKED = "Note: Speakers’ ruling {ruling} applied {ref} (2023 edition), which is revoked. The current provision is {pointerDisplay}.";
export const NOTE_REVOKED_NO_POINTER =
  "Note: Speakers’ ruling {ruling} applied {ref} (2023 edition), which is revoked with no replacement. It is not a basis for current procedure.";
export const NOTE_AMENDED = "Note: Speakers’ ruling {ruling} applied {ref} as worded in 2023; {ref} has since been amended.";
export const AMENDED_NOTES_ENABLED = false;
export const NOTE_PREFIX_PATTERN = /^Note: Speakers[’'] ruling\b/;

export const NOTE_SOFT_AMENDED = "This ruling applied the 2023 text of {so}, which has since been amended.";
export const SOFT_NOTE_PATTERN = /^\s*(?:[-*•]\s*)?This ruling applied the 2023 text of\b/i;
export let SOFT_NOTES_ENABLED = true;
export function setSoftNotesEnabled(enabled: boolean): void {
  SOFT_NOTES_ENABLED = enabled;
}
export const SO_CLASSES_SHA256 = "4dc18d7957ce17617440819147dac241ac5e9acc0d74be5825408443bfc631fd";

export const BADGE_REVOKED = "Applies revoked {ref} → {pointerDisplay}";
export const BADGE_REVOKED_NO_POINTER = "Applies revoked {ref}";

export function fillAuthorityTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? "");
}
