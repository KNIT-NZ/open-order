import { actAttributions, sameAct } from "@/lib/ai/act-actor";

/** The three verdict words the frozen guard reads for each Speaker ruling. */
export type ScopeVerdict = "same act" | "different act" | "unknown";

export type VerdictSource = {
  citationLabel?: string | null;
  sectionContent?: string | null;
};

const LANG = /\b(?:translat\w*|interpreters?|interpret|interprets|interpreted|interpreting|interpretations?|languages?|bilingual|pronounc\w*|pronunciations?)\b/i;
const FORMAT = /\b(?:formats?|formatted|formatting|layouts?|typograph\w*|spelling|spelt|transcripts?)\b/i;

function rulingLabel(label: string | null | undefined): string | null {
  const match = /^(?:(?:SR|Speakers?['\u2019]?s? rulings?)\s+)?(\d+\/\d+)$/i.exec(
    String(label ?? "").replace(/\s+/g, " ").trim(),
  );
  return match ? match[1].toLowerCase() : null;
}

function families(text: string): Set<"LANG" | "FORMAT"> {
  const plain = text.replace(/\[[^\]]*\]/g, " ");
  const found = new Set<"LANG" | "FORMAT">();
  if (LANG.test(plain)) found.add("LANG");
  if (FORMAT.test(plain)) found.add("FORMAT");
  return found;
}

/**
 * One ruling's verdict, the same three words the live test passed from its
 * verdict table.
 *
 * The question and the ruling are read with the application's act attribution.
 * When either side names no actor and act, the verdict is unknown. When both
 * do, it is "same act" only if some pair shares the act and the actor role,
 * and "different act" otherwise. A "different act" pair whose question and
 * ruling share the language/interpretation family or the document-format
 * family becomes unknown. That last step is verdict-rules v3 rule X8: a
 * shared incident subject is not treated as a positive act mismatch.
 */
export function deriveScopeVerdict(question: string, rulingText: string): ScopeVerdict {
  const asked = actAttributions(question);
  const given = actAttributions(rulingText);
  let verdict: ScopeVerdict = "unknown";
  if (asked.length > 0 && given.length > 0) {
    const matched = asked.some((item) => given.some((entry) =>
      sameAct(entry.act, item.act) && entry.actor === item.actor));
    verdict = matched ? "same act" : "different act";
  }
  if (verdict === "different act") {
    const shared = [...families(question)].some((family) => families(rulingText).has(family));
    if (shared) verdict = "unknown";
  }
  return verdict;
}

/** Label to verdict, keyed the way the frozen guard looks up a Speaker ruling. */
export function deriveScopeVerdicts(question: string, sources: readonly VerdictSource[]): Record<string, ScopeVerdict> {
  const verdicts: Record<string, ScopeVerdict> = {};
  for (const source of sources) {
    const label = rulingLabel(source.citationLabel);
    if (!label || Object.hasOwn(verdicts, label)) continue;
    verdicts[label] = deriveScopeVerdict(question, String(source.sectionContent ?? ""));
  }
  return verdicts;
}
