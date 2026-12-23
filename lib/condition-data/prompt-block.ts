import { conditionDataCalls } from "@/lib/condition-data/flag";
import { keyDisplayLabel } from "@/lib/condition-data/keys";
import { loadConditionUnit, type ConditionSource, type LoadResult } from "@/lib/condition-data/loader";

const INSTRUCTION = [
  "After the answer, append exactly one trailing block and no other text after it.",
  "<<<CONDITION_DECLARATION>>>",
  "{\"sentences\":[],\"claims\":[]}",
  "<<<END_CONDITION_DECLARATION>>>",
].join("\n");

/** Model-input block for one unit. An unsealed unit renders a fixed line and no records. */
export function renderConditionBlock(load: LoadResult): string {
  conditionDataCalls.render += 1;
  if (load.status !== "sealed") return "Conditions: unsealed";
  const lines: string[] = [`Unit ${keyDisplayLabel(load.fieldSet.unit_key)}`];
  for (const condition of load.fieldSet.conditions) {
    const scope = condition.attaches_to.map((key) => keyDisplayLabel(key)).join("; ");
    lines.push(`Condition ${condition.id} polarity=${condition.polarity} connective=${condition.connective} scope=${scope}`);
  }
  for (const qualifier of load.fieldSet.qualifiers) {
    const scope = qualifier.attaches_to.map((key) => keyDisplayLabel(key)).join("; ");
    lines.push(`Qualifier ${qualifier.id} type=${qualifier.type} scope=${scope}`);
  }
  for (const exception of load.fieldSet.exceptions) {
    const scope = exception.attaches_to.map((key) => keyDisplayLabel(key)).join("; ");
    lines.push(`Exception ${exception.id} effect=${exception.effect} polarity=${exception.polarity} connective=${exception.connective} scope=${scope}`);
  }
  return lines.join("\n");
}

export function conditionDeclarationInstruction(): string {
  return INSTRUCTION;
}

/** Render one block per unit, then the declaration instruction. Called only when the flag is on. */
export function renderConditionPrompt(
  units: readonly { unitKey: string; unitText: string }[],
  source?: ConditionSource,
): string {
  const blocks = units.map((unit) => renderConditionBlock(loadConditionUnit(unit.unitKey, unit.unitText, source)));
  const body = blocks.length > 0 ? blocks.join("\n") : "Conditions: unsealed";
  return `${body}\n${INSTRUCTION}`;
}
