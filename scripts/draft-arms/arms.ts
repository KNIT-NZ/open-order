import { parseQuestionAct } from "@/lib/ai/question-act";
import { CLOSED_CLASS } from "@/lib/closed-class.js";
import { Q04_INSTRUCTION_LINES } from "@/lib/p807cq/q04-instructions";
import { frozenSourceHeader } from "@/lib/p807cq/source-body";
import {
  beforeAfterCueOnly,
  hasConditionCue,
  indexSources,
  type ConditionAuthority,
  type ConditionBasis,
  type ConditionClause,
  type ConditionSet,
} from "./condition-set";
import type { DraftArmName } from "./flag";

export type DraftArm = Exclude<DraftArmName, "baseline">;

type AnchorResult =
  | { readonly ok: true; readonly lines: readonly string[] }
  | { readonly ok: false; readonly reason: "anchor_missing" };

const REQUIRED_ANCHORS = [
  "Question:",
  "Sources:",
  "Standing Orders 2026 excerpts:",
  "Speakers rulings excerpts:",
  "Instructions for your answer.",
  "Part 1, CONDITIONS.",
  "Part 2, PLACEMENT.",
  "Then write the QUESTION-ACT line, then the SCOPE lines,",
  "Before you apply a Speaker's ruling,",
  "QUESTION-ACT ACTOR",
  "Write the QUESTION-ACT line first, before any SCOPE line",
  "For a ruling whose supplied verdict is different act:",
  "For a ruling whose supplied verdict is unknown:",
  "Write exactly one SCOPE line for every supplied Speaker's ruling",
  "SUPPLIED SCOPE VERDICTS.",
  "SWEEP <Standing Order label>:",
  "- When a ruling or rule attaches a condition to its outcome,",
  "Part 3, ANSWER.",
  "- State each condition kept under the rules above in full in the closing sentence",
  "- Do not make the outcome depend on leave of the House,",
  "- Build the closing sentence only from",
  "- End with one sentence that states the overall outcome",
  "Stop after the answer.",
] as const;

const DELETE_PREFIXES = [
  "Before you apply a Speaker's ruling,",
  "For a ruling whose supplied verdict is different act:",
  "For a ruling whose supplied verdict is unknown:",
  "Write exactly one SCOPE line for every supplied Speaker's ruling",
  "SUPPLIED SCOPE VERDICTS.",
  "- State each condition kept under the rules above in full in the closing sentence",
  "- Do not make the outcome depend on leave of the House,",
  "- Build the closing sentence only from",
  "- End with one sentence that states the overall outcome",
] as const;

const SHARED_RULES = [
  "- Do not write a condition on the asked act in the answer body.",
  "- Do not label any source as governing the same act or a different act.",
  "- An empty checked-source list does not mean the act is unconditional.",
  "- Prefer a partial answer that states what is settled over declining to answer.",
  "- Do not write a closing sentence.",
] as const;

const ARM_RULES: Record<DraftArm, readonly string[]> = {
  code_closing: [
    "- Code will append the conditions. Do not restate, reword, extend, or add to them.",
  ],
  separate_closing: [
    "- Do not write the closing.",
  ],
  structured_holdings: [
    "- After the answer body, write a line that contains only HOLDINGS: and then one JSON array.",
    "- Each object has the keys header, actor, verb, object, quote and conditions.",
    "- header is an exact supplied source header. actor, verb and object are copied from that source, or empty. verb is one word. quote is a contiguous verbatim passage of at least 24 characters.",
    "- conditions is an array of objects with kind and quote. kind is leave, consent, permission, notice, time, stage or manner. quote is a verbatim clause from the same source.",
    "- Do not state whether a source governs the asked act.",
  ],
};

const CONDITION_RULE = "- When a ruling or rule attaches a condition to its outcome, such as leave of the House, consent, the chair's permission, a setting or a time, do not write that condition on the asked act in the answer body. If the facts do not say whether a stated requirement is met, do not say that it applies or does not apply.";

const KEPT_ANCHORS = [
  "Question:",
  "Sources:",
  "Standing Orders 2026 excerpts:",
  "Speakers rulings excerpts:",
  "Instructions for your answer.",
  "Part 1, CONDITIONS.",
  "Part 2, PLACEMENT.",
  "QUESTION-ACT ACTOR",
  "SWEEP <Standing Order label>:",
  "Part 3, ANSWER.",
  "Stop after the answer.",
  ...SHARED_RULES,
] as const;

function uniquePrefix(lines: readonly string[], prefix: string): number | null {
  let found = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].startsWith(prefix)) continue;
    if (found >= 0) return null;
    found = index;
  }
  return found >= 0 ? found : null;
}

function anchorsHold(lines: readonly string[], prefixes: readonly string[]): boolean {
  return prefixes.every((prefix) => uniquePrefix(lines, prefix) !== null);
}

function withoutActs(line: string): string {
  const at = line.indexOf(" | ACTS ");
  return at >= 0 ? line.slice(0, at) : line;
}

function scrub(line: string): string {
  return line
    .replaceAll(" and the closing sentence", "")
    .replaceAll(", including the closing sentence,", ",")
    .replaceAll(" and in the closing sentence", "")
    .replaceAll(", as decided by your scope and act-identity tests above", "")
    .replaceAll("the same act", "that act")
    .replaceAll("same act", "that act")
    .replaceAll("different act", "another procedure");
}

function editLine(line: string): string | null {
  if (DELETE_PREFIXES.some((prefix) => line.startsWith(prefix))) return null;
  if (line.startsWith("Then write the QUESTION-ACT line, then the SCOPE lines,")) {
    return "Then write the QUESTION-ACT line, then the SWEEP lines, one per line, after the PLACEMENT line.";
  }
  if (line.startsWith("Write the QUESTION-ACT line first, before any SCOPE line")) {
    return "Write the QUESTION-ACT line first, and fill it from the question alone.";
  }
  if (line.startsWith("- When a ruling or rule attaches a condition to its outcome,")) return CONDITION_RULE;
  if (line.startsWith("SWEEP <Standing Order label>:")) return withoutActs(line);
  return scrub(line);
}

/** A harness-owned copy of the frozen instruction lines, with arm anchors applied. */
export function transformInstructions(lines: readonly string[], arm: DraftArm): AnchorResult {
  if (!anchorsHold(lines, REQUIRED_ANCHORS)) return { ok: false, reason: "anchor_missing" };
  const next: string[] = [];
  for (const line of lines) {
    const edited = editLine(line);
    if (edited !== null) next.push(edited);
  }
  const stopAt = uniquePrefix(next, "Stop after the answer.");
  if (stopAt === null) return { ok: false, reason: "anchor_missing" };
  next.splice(stopAt, 0, ...SHARED_RULES, ...ARM_RULES[arm]);
  if (!anchorsHold(next, KEPT_ANCHORS)) return { ok: false, reason: "anchor_missing" };
  return { ok: true, lines: next };
}

function sourceBlocks(authorities: readonly ConditionAuthority[], kind: "so" | "sr" | "app"): string[] {
  const blocks: string[] = [];
  for (const authority of authorities) {
    const header = frozenSourceHeader(authority.citationLabel);
    if (!header) continue;
    const isSo = header.startsWith("[SO ");
    const isSr = header.startsWith("[Speaker ruling ");
    const isApp = header.startsWith("[Appendix ");
    if (kind === "so" && !isSo) continue;
    if (kind === "sr" && !isSr) continue;
    if (kind === "app" && !isApp) continue;
    const content = String(authority.sectionContent ?? "").replace(/\r\n/g, "\n").trim();
    blocks.push(content ? `${header}\n${content}` : header);
  }
  return blocks;
}

function checklist(authorities: readonly ConditionAuthority[]): string[] {
  const lines: string[] = [];
  for (const authority of authorities) {
    const header = frozenSourceHeader(authority.citationLabel);
    const match = header ? /^\[SO (\d+[A-Za-z]?)\]$/.exec(header) : null;
    if (!match) continue;
    const pins = [...String(authority.sectionContent ?? "").matchAll(/\(\d+[A-Za-z]?\)(?:\([0-9A-Za-z]+\))*/g)]
      .map((item) => item[0]);
    const unique: string[] = [];
    for (const pin of pins) {
      if (!unique.includes(pin)) unique.push(pin);
    }
    const items = unique.length === 0
      ? ["1=whole"]
      : unique.map((pin, index) => `${index + 1}=${pin}`);
    lines.push(`SO ${match[1]}: ${items.join(" ")}`);
  }
  return lines;
}

function askedActLine(question: string): string {
  const act = parseQuestionAct(question).act;
  return act ? `Asked act (context only): ${act}` : "Asked act (context only):";
}

function contextLines(arm: DraftArm, question: string, conditionSet: ConditionSet): string[] {
  const lines = [
    askedActLine(question),
    "Checked sources for the asked act:",
    ...conditionSet.checkedHeaders,
  ];
  if (arm === "code_closing") {
    lines.push("Checked conditions for the asked act:");
    for (const clause of conditionSet.clauses) {
      lines.push(`${clause.header}: "${clause.clause}"`);
    }
  }
  lines.push("Other retrieved sources:", ...conditionSet.otherHeaders);
  return lines;
}

export function buildArmPrompt(input: {
  readonly arm: DraftArm;
  readonly question: string;
  readonly authorities: readonly ConditionAuthority[];
  readonly conditionSet: ConditionSet;
}): { readonly ok: true; readonly systemInstruction: string; readonly prompt: string } | { readonly ok: false; readonly reason: "anchor_missing" } {
  const transformed = transformInstructions(Q04_INSTRUCTION_LINES, input.arm);
  if (!transformed.ok) return transformed;
  const lines = transformed.lines;
  const questionAt = uniquePrefix(lines, "Question:");
  const sourcesAt = uniquePrefix(lines, "Sources:");
  const ordersAt = uniquePrefix(lines, "Standing Orders 2026 excerpts:");
  const rulingsAt = uniquePrefix(lines, "Speakers rulings excerpts:");
  const instructionsAt = uniquePrefix(lines, "Instructions for your answer.");
  const sweepAt = uniquePrefix(lines, "SWEEP <Standing Order label>:");
  const part3At = uniquePrefix(lines, "Part 3, ANSWER.");
  if (
    questionAt === null || sourcesAt === null || ordersAt === null || rulingsAt === null
    || instructionsAt === null || sweepAt === null || part3At === null
  ) {
    return { ok: false, reason: "anchor_missing" };
  }
  const prompt = [
    ...lines.slice(questionAt, sourcesAt),
    input.question.trim(),
    ...lines.slice(sourcesAt, ordersAt + 1),
    ...sourceBlocks(input.authorities, "so"),
    ...lines.slice(rulingsAt, rulingsAt + 1),
    ...sourceBlocks(input.authorities, "sr"),
    ...sourceBlocks(input.authorities, "app"),
    ...contextLines(input.arm, input.question, input.conditionSet),
    ...lines.slice(instructionsAt, sweepAt),
    ...lines.slice(sweepAt, part3At),
    ...checklist(input.authorities),
    ...lines.slice(part3At),
  ].join("\n");
  const systemInstruction = lines.slice(0, questionAt).filter((line) => line.trim()).join("\n");
  return { ok: true, systemInstruction, prompt };
}

const CITATION_SOURCE = String.raw`\[(SO\s+\d+[A-Za-z]?(?:\([^)\]]*\))*|Speaker ruling\s+\d+\/\d+|SR\s+\d+\/\d+)\]`;

export function citationHeaders(line: string): string[] {
  const headers: string[] = [];
  for (const match of line.matchAll(new RegExp(CITATION_SOURCE, "gi"))) {
    const header = frozenSourceHeader(match[1].replace(/\s+/g, " "));
    if (header) headers.push(header);
  }
  return headers;
}

export type BodyMigration = {
  readonly body: string;
  readonly dropped: number;
  readonly uncited: number;
  readonly outsideChecked: number;
  readonly beforeAfterOnly: number;
};

export function applyBodyMigration(body: string, checkedHeaders: readonly string[]): BodyMigration {
  const checked = new Set(checkedHeaders);
  const kept: string[] = [];
  let dropped = 0;
  let uncited = 0;
  let outsideChecked = 0;
  let beforeAfterOnly = 0;
  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    if (!hasConditionCue(line)) {
      kept.push(line);
      continue;
    }
    const headers = citationHeaders(line);
    const uncitedLine = headers.length === 0;
    const outsideLine = headers.some((header) => !checked.has(header));
    if (!uncitedLine && !outsideLine) {
      kept.push(line);
      continue;
    }
    dropped += 1;
    if (uncitedLine) uncited += 1;
    else outsideChecked += 1;
    if (beforeAfterCueOnly(line)) beforeAfterOnly += 1;
  }
  return {
    body: kept.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
    dropped,
    uncited,
    outsideChecked,
    beforeAfterOnly,
  };
}

export function assembleClosing(
  clauses: readonly ConditionClause[],
  sources: ReadonlyMap<string, string>,
  checkedHeaders: readonly string[],
): { readonly ok: true; readonly text: string } | { readonly ok: false } {
  if (clauses.length === 0) return { ok: true, text: "" };
  const checked = new Set(checkedHeaders);
  const lines = ["Closing:"];
  for (const clause of clauses) {
    const source = sources.get(clause.header);
    if (!checked.has(clause.header) || source === undefined || !source.includes(clause.clause)) return { ok: false };
    lines.push(`- Under ${clause.header}: "${clause.clause}"`);
  }
  return { ok: true, text: lines.join("\n") };
}

export function mergeClauses(
  base: readonly ConditionClause[],
  extra: readonly ConditionClause[],
  sourceOrder: readonly string[],
  sources: ReadonlyMap<string, string>,
): ConditionClause[] {
  const seen = new Set<string>();
  const merged: ConditionClause[] = [];
  for (const clause of [...base, ...extra]) {
    const key = `${clause.header}\u0000${clause.clause}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(clause);
  }
  merged.sort((left, right) => {
    const order = sourceOrder.indexOf(left.header) - sourceOrder.indexOf(right.header);
    if (order !== 0) return order;
    const text = sources.get(left.header) ?? "";
    return text.indexOf(left.clause) - text.indexOf(right.clause);
  });
  return merged;
}

function paragraphsOf(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split(/\n[ \t]*\n/).map((item) => item.trim()).filter(Boolean);
}

export function paragraphsForClauses(text: string, clauses: readonly string[]): string[] {
  const paragraphs = paragraphsOf(text);
  const matched = paragraphs.filter((paragraph) => clauses.some((clause) => paragraph.includes(clause)));
  if (matched.length > 0) return matched;
  const normalised = text.replace(/\r\n/g, "\n").trim();
  return clauses.some((clause) => normalised.includes(clause)) ? [normalised] : [];
}

export function firstParagraph(body: string): string {
  return paragraphsOf(body)[0] ?? "";
}

export function citedParagraphs(conditionSet: ConditionSet, sources: ReadonlyMap<string, string>): Map<string, string> {
  const paragraphs = new Map<string, string>();
  for (const header of conditionSet.checkedHeaders) {
    const clauses = conditionSet.clauses.filter((clause) => clause.header === header).map((clause) => clause.clause);
    paragraphs.set(header, paragraphsForClauses(sources.get(header) ?? "", clauses).join("\n"));
  }
  return paragraphs;
}

const CLOSING_SYSTEM = [
  "Write either exactly NONE, or a closing in this form:",
  "Closing:",
  "- <condition> <header>",
  "End each condition line with the header of a source in the prompt.",
  "Do not add a source, and do not write an answer body.",
].join("\n");

export function buildClosingRequest(input: {
  readonly question: string;
  readonly body: string;
  readonly conditionSet: ConditionSet;
  readonly sources: ReadonlyMap<string, string>;
}): { readonly systemInstruction: string; readonly prompt: string } {
  const paragraphs = citedParagraphs(input.conditionSet, input.sources);
  const lines = [askedActLine(input.question), "Answer opening:", firstParagraph(input.body)];
  for (const header of input.conditionSet.checkedHeaders) {
    const paragraph = paragraphs.get(header) ?? "";
    if (!paragraph) continue;
    lines.push(header, paragraph);
  }
  return { systemInstruction: CLOSING_SYSTEM, prompt: lines.join("\n") };
}

const ALLOWED_MODALS = new Set(["must", "may", "should", "shall", "cannot"]);
const OTHER_MODALS = new Set(["can", "could", "might", "will", "would"]);
const ACTORS = new Set([
  "speaker", "house", "member", "members", "minister", "ministers", "clerk", "chairperson", "chair",
  "committee", "leader", "whip", "government", "officer", "officers", "president", "secretary", "assembly",
]);
const CUE_TOKENS = new Set([
  "leave", "consent", "permission", "notice", "provided", "unless", "requires", "deadline",
  "before", "after", "only", "if", "subject", "to", "first",
]);

function wordTokens(text: string): string[] {
  return String(text ?? "")
    .toLowerCase()
    .split(/[^a-z-]+/)
    .map((word) => word.replace(/^-+|-+$/g, ""))
    .filter(Boolean);
}

function stem(word: string): string {
  if (word.endsWith("ing") && word.length > 6) return word.slice(0, -3);
  if (word.endsWith("ed") && word.length > 5) return word.slice(0, -2);
  if (word.endsWith("es") && word.length > 5) return word.slice(0, -2);
  if (word.endsWith("s") && word.length > 4 && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function isProceduralActVerb(word: string): boolean {
  if (!/^[a-z]{4,}$/.test(word)) return false;
  if (word.endsWith("ly")) return false;
  if (CLOSED_CLASS.has(word) || CUE_TOKENS.has(word) || ACTORS.has(word)) return false;
  if (ALLOWED_MODALS.has(word) || OTHER_MODALS.has(word)) return false;
  if (/(?:tion|sion|ment|ness|ity|ance|ence|ship|hood|ous|ful|less)s?$/.test(word)) return false;
  return true;
}

function modalRejected(condition: string, paragraph: string): boolean {
  const present = new Set(wordTokens(paragraph));
  for (const word of wordTokens(condition)) {
    if (OTHER_MODALS.has(word)) return true;
    if (ALLOWED_MODALS.has(word) && !present.has(word)) return true;
  }
  return false;
}

function verbRejected(condition: string, paragraph: string, askedAct: string): boolean {
  const allowed = new Set<string>();
  for (const word of wordTokens(`${paragraph}\n${askedAct}`)) {
    allowed.add(word);
    allowed.add(stem(word));
  }
  for (const word of wordTokens(condition)) {
    if (!isProceduralActVerb(word)) continue;
    if (!allowed.has(word) && !allowed.has(stem(word))) return true;
  }
  return false;
}

function parseClosingLine(line: string, headers: readonly string[]): { readonly condition: string; readonly header: string } | null {
  if (!line.startsWith("- ")) return null;
  const rest = line.slice(2).trim();
  const matches = headers.filter((header) => rest.endsWith(header) && rest.length > header.length);
  if (matches.length === 0) return null;
  matches.sort((left, right) => right.length - left.length);
  const header = matches[0];
  const condition = rest.slice(0, rest.length - header.length).trim();
  if (!condition) return null;
  return { condition, header };
}

export function validateModelClosing(
  raw: string,
  input: {
    readonly checkedHeaders: readonly string[];
    readonly paragraphs: ReadonlyMap<string, string>;
    readonly askedAct: string;
  },
): { readonly ok: true; readonly text: string } | { readonly ok: false } {
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (text === "NONE") return { ok: false };
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines[0] !== "Closing:" || lines.length < 2) return { ok: false };
  const rendered = ["Closing:"];
  for (const line of lines.slice(1)) {
    const parsed = parseClosingLine(line, input.checkedHeaders);
    if (!parsed || !hasConditionCue(parsed.condition)) return { ok: false };
    const paragraph = input.paragraphs.get(parsed.header) ?? "";
    if (modalRejected(parsed.condition, paragraph) || verbRejected(parsed.condition, paragraph, input.askedAct)) {
      return { ok: false };
    }
    rendered.push(`- ${parsed.condition} ${parsed.header}`);
  }
  return { ok: true, text: rendered.join("\n") };
}

const CONDITION_KINDS = new Set(["leave", "consent", "permission", "notice", "time", "stage", "manner"]);

export type HoldingCondition = { readonly kind: string; readonly quote: string };

export type HoldingRecord = {
  readonly header: string;
  readonly actor: string;
  readonly verb: string;
  readonly object: string;
  readonly quote: string;
  readonly conditions: readonly HoldingCondition[];
};

export type HoldingsParse = {
  readonly ok: boolean;
  readonly body: string;
  readonly records: readonly HoldingRecord[];
};

function readHolding(value: unknown): HoldingRecord | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.header !== "string" || typeof row.quote !== "string") return null;
  const conditions: HoldingCondition[] = [];
  if (Array.isArray(row.conditions)) {
    for (const item of row.conditions) {
      if (!item || typeof item !== "object") continue;
      const condition = item as Record<string, unknown>;
      if (typeof condition.kind !== "string" || typeof condition.quote !== "string") continue;
      if (!CONDITION_KINDS.has(condition.kind) || condition.quote.length === 0) continue;
      conditions.push({ kind: condition.kind, quote: condition.quote });
    }
  }
  return {
    header: row.header,
    actor: typeof row.actor === "string" ? row.actor.trim() : "",
    verb: typeof row.verb === "string" ? row.verb.trim() : "",
    object: typeof row.object === "string" ? row.object.trim() : "",
    quote: row.quote,
    conditions,
  };
}

export function parseHoldings(part3: string): HoldingsParse {
  const lines = part3.replace(/\r\n/g, "\n").split("\n");
  const index = lines.findIndex((line) => line.trim() === "HOLDINGS:");
  if (index < 0) return { ok: false, body: part3.replace(/\r\n/g, "\n").trim(), records: [] };
  const body = lines.slice(0, index).join("\n").trim();
  const raw = lines.slice(index + 1).join("\n").trim();
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return { ok: false, body, records: [] };
    const records: HoldingRecord[] = [];
    for (const item of value) {
      const record = readHolding(item);
      if (record) records.push(record);
    }
    return { ok: true, body, records };
  } catch {
    return { ok: false, body, records: [] };
  }
}

function occursInQuote(quote: string, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/\s/.test(trimmed)) return quote.includes(trimmed);
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^A-Za-z])${escaped}(?=$|[^A-Za-z])`).test(quote);
}

export function blankSlots(record: HoldingRecord): HoldingRecord {
  const verb = record.verb.split(/\s+/).length === 1 ? record.verb : "";
  return {
    ...record,
    actor: occursInQuote(record.quote, record.actor) ? record.actor : "",
    verb: verb && occursInQuote(record.quote, verb) ? verb : "",
    object: occursInQuote(record.quote, record.object) ? record.object : "",
  };
}

function regionSpans(text: string, kind: "so" | "sr"): Array<{ readonly start: number; readonly end: number }> {
  if (kind === "sr") {
    const spans: Array<{ start: number; end: number }> = [];
    const gaps = /\n[ \t]*\n/g;
    let start = 0;
    for (const match of text.matchAll(gaps)) {
      const at = match.index ?? 0;
      spans.push({ start, end: at });
      start = at + match[0].length;
    }
    spans.push({ start, end: text.length });
    return spans.filter((span) => text.slice(span.start, span.end).trim().length > 0);
  }
  const pins = [...text.matchAll(/\(\d+[A-Za-z]?\)(?:\([0-9A-Za-z]+\))*/g)].map((match) => match.index ?? 0);
  if (pins.length === 0) return [{ start: 0, end: text.length }];
  const spans: Array<{ start: number; end: number }> = [];
  if (pins[0] > 0) spans.push({ start: 0, end: pins[0] });
  for (let index = 0; index < pins.length; index += 1) {
    spans.push({ start: pins[index], end: index + 1 < pins.length ? pins[index + 1] : text.length });
  }
  return spans;
}

function sameRegion(text: string, quote: string, condition: string, kind: "so" | "sr"): boolean {
  return regionSpans(text, kind).some((span) => {
    const slice = text.slice(span.start, span.end);
    return slice.includes(quote) && slice.includes(condition);
  });
}

function sourceKind(header: string): "so" | "sr" | "other" {
  if (header.startsWith("[SO ")) return "so";
  if (header.startsWith("[Speaker ruling ")) return "sr";
  return "other";
}

function basisFor(kind: "so" | "sr"): ConditionBasis {
  return kind === "sr" ? "ruling_same_act" : "standing_order_attested";
}

export function pointedClauses(
  records: readonly HoldingRecord[],
  sources: ReadonlyMap<string, string>,
  checkedHeaders: readonly string[],
): ConditionClause[] {
  const checked = new Set(checkedHeaders);
  const clauses: ConditionClause[] = [];
  for (const record of records.map(blankSlots)) {
    const text = sources.get(record.header);
    const kind = sourceKind(record.header);
    if (text === undefined || kind === "other" || !checked.has(record.header)) continue;
    if (!text.includes(record.quote) || record.quote.length < 24) continue;
    for (const condition of record.conditions) {
      if (!sameRegion(text, record.quote, condition.quote, kind)) continue;
      clauses.push({ header: record.header, clause: condition.quote, basis: basisFor(kind) });
    }
  }
  return clauses;
}

function relatedLine(header: string, quote: string): string | null {
  if (header.startsWith("[Speaker ruling ")) return `Related ruling: ${header} holds: "${quote}"`;
  if (header.startsWith("[SO ")) return `Related rule: ${header} holds: "${quote}"`;
  return null;
}

export function relatedLines(
  records: readonly HoldingRecord[],
  sources: ReadonlyMap<string, string>,
  checkedHeaders: readonly string[],
  sourceOrder: readonly string[],
): string[] {
  const checked = new Set(checkedHeaders);
  const verified: Array<{ header: string; quote: string; at: number; line: string }> = [];
  for (const record of records.map(blankSlots)) {
    const text = sources.get(record.header);
    if (text === undefined || checked.has(record.header)) continue;
    if (!text.includes(record.quote) || record.quote.length < 24) continue;
    const line = relatedLine(record.header, record.quote);
    if (!line) continue;
    verified.push({ header: record.header, quote: record.quote, at: text.indexOf(record.quote), line });
  }
  verified.sort((left, right) => {
    const order = sourceOrder.indexOf(left.header) - sourceOrder.indexOf(right.header);
    return order !== 0 ? order : left.at - right.at;
  });
  return verified.slice(0, 3).map((item) => item.line);
}
