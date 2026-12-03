import {
  assessCitations,
  citationLabelToCpk,
  emissionLabel,
  isCountOnlyBracket,
  isNumberRangeBracket,
  type GrammarAuthority,
} from "@/lib/citations/grammar";

const PLACEHOLDER = /citation\s+not\s+verified/i;
const LABEL_KINDS = new Set(["standing_order", "speakers_ruling", "appendix"]);
const WRAP = "Noted [";

/**
 * Emit-side bracket form. A bracket whose every member is grounded to a distinct
 * unit and joined only by commas or semicolons becomes one bracket per member, and
 * a ruling member is shown as "SR n/m": [SO 39, 40] gives [SO 39] [SO 40], and
 * [48/2] gives [SR 48/2]. Pins stay as written. A range, a pin continuation, a
 * count, an ungrounded or repeated member, any other joiner and any bracket holding
 * the placeholder are left exactly as they are. Pure and idempotent.
 */
export function canonicalCitationBrackets(text: string, authorities: GrammarAuthority[]): string {
  const source = String(text ?? "");
  if (authorities.length === 0) return source;
  return source.replace(/\[([^[\]\n]+)\]/g, (match, inner: string) => canonicalBracket(match, inner, authorities));
}

function canonicalBracket(match: string, inner: string, authorities: GrammarAuthority[]): string {
  if (PLACEHOLDER.test(inner)) return match;
  if (isNumberRangeBracket(inner) || isCountOnlyBracket(inner)) return match;
  const assessed = assessCitations(`${WRAP}${inner}].`, authorities);
  if (assessed.brackets.length !== 1 || assessed.brackets[0].class !== "grounded") return match;
  const mentions = assessed.mentions
    .filter((mention) => mention.where === "bracket")
    .sort((a, b) => a.start - b.start);
  if (mentions.length === 0) return match;
  const labels: string[] = [];
  const units = new Set<string>();
  let cursor = 0;
  for (const mention of mentions) {
    if (mention.status !== "grounded" || !mention.cpk || !LABEL_KINDS.has(mention.kind) || mention.spanMembers) return match;
    if (units.has(mention.cpk)) return match;
    units.add(mention.cpk);
    const start = mention.start - WRAP.length;
    const end = mention.end - WRAP.length;
    if (start < cursor || end > inner.length) return match;
    const gap = inner.slice(cursor, start);
    if (labels.length === 0 ? gap.trim() !== "" : !/^\s*[,;]\s*$/.test(gap)) return match;
    const raw = inner.slice(start, end).trim();
    if (raw.startsWith("(")) return match;
    labels.push(mention.kind === "speakers_ruling" || citationLabelToCpk(raw) === null
      ? emissionLabel(mention.ref)
      : emissionLabel(raw));
    cursor = end;
  }
  if (inner.slice(cursor).trim() !== "") return match;
  if (labels.length === 1 && labels[0] === inner.trim()) return match;
  return labels.map((label) => `[${label}]`).join(" ");
}
