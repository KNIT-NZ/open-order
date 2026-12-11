import { bottomLineText } from "@/lib/ai/act-actor";
import { citedSubitemText } from "@/lib/ai/claim-appeal";
import { normaliseQuoteStrict } from "@/lib/ai/claim-support-verifier";

/**
 * Conditional list item: a bottom line that answers No by restating a list item of a cited unit, where the item stands
 * under a lead-in that sets a condition ("If ...,—", "... if, in the Registrar's opinion,—"), and carries none of
 * that condition, states the item as unconditional. That is false authority, and the answer is withheld.
 *
 * Withhold only, and scoped to the units in CONDITIONAL_ITEM_WITNESSES. The table is the single point where the scope
 * widens: an entry names a citation label and the pin of one list item, and the lead-in, the condition and the item
 * text are read from the cited unit body itself, so an entry fires only while that body still sets the condition. The
 * check runs on every serve path (rule, options, adjudicated, recovery and the qualification-only pack): no mode is
 * exempt. It reads the bottom line and the cited unit bodies and never adds, restores or rewrites anything.
 *
 * Exact by design: the item must be restated in its own words (after quote, dash and whitespace folding and case), so
 * a paraphrase of the item is not read and serves as before. The condition counts as carried when the bottom line
 * says the lead-in's "if" or any content word of the condition the item does not already use.
 */

/** Internal code recorded when the bottom line drops the condition its cited list item stands under. */
export const CONDITION_DROPPED_CODE = "verify_bottom_line_open_condition";

/** The units read: a citation label and the pin of a list item under a conditional lead-in. */
export const CONDITIONAL_ITEM_WITNESSES: ReadonlyArray<{ label: string; pin: string }> = [
  // SO 296A(4)(d): no written notice, only if the House does not agree to the paragraph (1) motion or none is moved.
  { label: "SO 296A", pin: "(4)(d)" },
  // Appendix B cl 18(2)(a): the Registrar may exclude it, if in the Registrar's opinion (a) and (b) both hold.
  { label: "Appendix B cl 18", pin: "(2)(a)" },
];

type Unit = { citationLabel?: string | null; sectionContent?: string | null };

const fold = (text: string) => normaliseQuoteStrict(text).toLowerCase();
const wordsOf = (text: string) => new Set(fold(text).split(/[^a-z]+/));

/** The pins a citation of the item may carry and still reach it: none (the whole unit), each ancestor, the item. */
function reachingPins(pin: string): string[] {
  const groups = pin.match(/\([^)]+\)/g) ?? [];
  return groups.map((_group, index) => groups.slice(0, index + 1).join("")).concat("");
}

/** The item text and the words that carry its condition, read from the unit body; null when the shape is absent. */
export function conditionalItemRead(content: string, label: string, pin: string): { item: string; carriers: Set<string> } | null {
  const groups = pin.match(/\([^)]+\)/g) ?? [];
  if (groups.length < 2) return null;
  const leadText = citedSubitemText(content, label + groups.slice(0, -1).join(""));
  const itemText = citedSubitemText(content, label + pin);
  if (!leadText || !itemText) return null;
  const lead = fold(leadText.split(/\n/)[0] ?? "");
  if (!/[-:]$/.test(lead)) return null;
  const at = /(?:^|[^a-z])if(?![a-z])/.exec(lead);
  if (!at) return null;
  const item = fold(itemText).replace(/^\([^)]+\)\s*/, "").replace(/(?:[,;]?\s+(?:and|or))?[.,;:]?$/, "").trim();
  if (item.length === 0) return null;
  const itemWords = wordsOf(item);
  const condition = lead.slice(at.index + at[0].length);
  const carriers = new Set(["if", ...[...wordsOf(condition)].filter((word) => word.length >= 4 && !itemWords.has(word))]);
  return { item, carriers };
}

/** The citation tokens of a sentence, pins joined to their label. */
const tokensOf = (sentence: string) => [...sentence.matchAll(/\[([^\]]+)\]/g)].flatMap((match) => match[1].split(/[;,]/))
  .map((token) => token.trim().replace(/\s+(?=\()/g, ""));
const unbracketed = (text: string) => fold(text.replace(/\[[^\]]*\]/g, " "));

/**
 * True when the bottom line opens with a plain No, a sentence of it restates the witness item and cites the witness
 * unit at a pin that reaches the item, and no word of the item's condition is said anywhere in the bottom line.
 */
export function conditionalItemDropped(answerText: string, units: readonly Unit[]): boolean {
  const bottom = bottomLineText(String(answerText ?? ""));
  if (!/^no\s*[.,]/i.test(bottom)) return false;
  const sentences = bottom.split(/(?<=[.;])\s+(?![^[]*\])/);
  const saidWords = wordsOf(unbracketed(bottom));
  for (const witness of CONDITIONAL_ITEM_WITNESSES) {
    const pins = reachingPins(witness.pin).map((pin) => witness.label + pin);
    for (const unit of units) {
      if (unit.citationLabel !== witness.label) continue;
      const read = conditionalItemRead(String(unit.sectionContent ?? ""), witness.label, witness.pin);
      if (!read) continue;
      const restated = sentences.some((sentence) => unbracketed(sentence).includes(read.item)
        && tokensOf(sentence).some((token) => pins.includes(token)));
      if (!restated || [...read.carriers].some((word) => saidWords.has(word))) continue;
      return true;
    }
  }
  return false;
}
