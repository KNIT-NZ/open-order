import { Q04_INSTRUCTION_LINES } from "@/lib/p807cq/q04-instructions";
import { frozenSourceHeader, type P807SourceAuthority } from "@/lib/p807cq/source-body";
import { deriveScopeVerdicts, type ScopeVerdict } from "@/lib/p807cq/scope-verdicts";

export type P807Exchange = {
  systemInstruction: string;
  prompt: string;
  /** The text the guard reads. It contains the same sources as the prompt. */
  body: string;
  verdicts: Record<string, ScopeVerdict>;
};

function lineIndex(prefix: string): number {
  const index = Q04_INSTRUCTION_LINES.findIndex((line) => line.startsWith(prefix));
  if (index < 0) throw new Error("p807cq_prompt_unavailable");
  return index;
}

function sourceBlocks(authorities: readonly P807SourceAuthority[], kind: "so" | "sr" | "app"): string[] {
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

function checklist(authorities: readonly P807SourceAuthority[]): string[] {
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

function verdictLines(verdicts: Record<string, ScopeVerdict>): string[] {
  return Object.entries(verdicts).map(([label, verdict]) => `SCOPE-VERDICT [Speaker ruling ${label}]: ${verdict}`);
}

/**
 * The Q04 instructions, with this question and these retrieved sources in the
 * slots the shared instructions leave for them. The per-record evaluation
 * bodies are not used.
 */
export function buildP807Exchange(input: {
  question: string;
  authorities: readonly P807SourceAuthority[];
}): P807Exchange {
  const lines = Q04_INSTRUCTION_LINES;
  const questionAt = lineIndex("Question:");
  const sourcesAt = lineIndex("Sources:");
  const ordersAt = lineIndex("Standing Orders 2026 excerpts:");
  const rulingsAt = lineIndex("Speakers rulings excerpts:");
  const instructionsAt = lineIndex("Instructions for your answer.");
  const sweepAt = lineIndex("SWEEP <Standing Order label>:");
  const part3At = lineIndex("Part 3, ANSWER.");
  const verdicts = deriveScopeVerdicts(input.question, input.authorities);
  const promptLines = [
    ...lines.slice(questionAt, sourcesAt),
    input.question.trim(),
    ...lines.slice(sourcesAt, ordersAt + 1),
    ...sourceBlocks(input.authorities, "so"),
    ...lines.slice(rulingsAt, rulingsAt + 1),
    ...sourceBlocks(input.authorities, "sr"),
    ...sourceBlocks(input.authorities, "app"),
    ...lines.slice(instructionsAt, sweepAt),
    ...verdictLines(verdicts),
    ...lines.slice(sweepAt, part3At),
    ...checklist(input.authorities),
    ...lines.slice(part3At),
  ];
  const systemInstruction = lines.slice(0, questionAt).filter((line) => line.trim()).join("\n");
  const prompt = promptLines.join("\n");
  return {
    systemInstruction,
    prompt,
    body: `${systemInstruction}\n${prompt}`,
    verdicts,
  };
}

const PART3_HEADING = /^\s*part\s+3\s*,\s*answer\b\.?\s*/i;
const PART1_HEADING = /^\s*part\s+1\s*,\s*conditions\b/i;
const PART2_HEADING = /^\s*part\s+2\s*,/i;
/** Scratchpad lines that must not be shown or checked as the answer. */
const SCRATCHPAD_LINE = /^\s*(?:part\s+[12]\s*,|part\s+3\s*,\s*answer\b|condition\s+\d+\s*:|placement\s+question_conditions\b|question-act\s+|scope\s+|sweep\s+)/i;

function partHeadingKind(line: string): 1 | 2 | 3 | null {
  if (PART1_HEADING.test(line)) return 1;
  if (PART2_HEADING.test(line)) return 2;
  if (PART3_HEADING.test(line)) return 3;
  return null;
}

/** True when the draft uses the three-part Q04 headings, including "Part 3, ANSWER." */
export function isThreePartDraft(draft: string): boolean {
  const lines = String(draft ?? "").replace(/\r\n/g, "\n").split("\n");
  return lines.some((line) => partHeadingKind(line) === 1) && lines.some((line) => partHeadingKind(line) === 3);
}

/**
 * True when a Part 1, Part 2, or Part 3 heading is present, including a partial
 * draft that has only one of them. A standalone "Part 2," heading counts.
 * A complete three-part draft is also matched.
 */
export function hasThreePartHeading(draft: string): boolean {
  const lines = String(draft ?? "").replace(/\r\n/g, "\n").split("\n");
  return lines.some((line) => partHeadingKind(line) !== null);
}

/**
 * Part 3 body lines only, or null when that heading is absent or has no body.
 * A Part 1 or Part 2 section, including its unprefixed continuation lines, ends
 * at the next part heading and is left out. Heading lines themselves are not
 * part of the answer, including a later "Part 3, ANSWER." line.
 */
export function extractPart3Answer(draft: string): string | null {
  const lines = String(draft ?? "").replace(/\r\n/g, "\n").split("\n");
  const body: string[] = [];
  let inPart3 = false;
  let sawPart3 = false;
  for (const line of lines) {
    const kind = partHeadingKind(line);
    if (kind !== null) {
      inPart3 = kind === 3;
      if (kind === 3) {
        sawPart3 = true;
        const inline = line.replace(PART3_HEADING, "").trim();
        if (inline) body.push(inline);
      }
      continue;
    }
    if (inPart3) body.push(line);
  }
  if (!sawPart3) return null;
  const text = body.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return text || null;
}

/** Drop part headings and Part 1 or Part 2 scratchpad lines so they cannot be checked or served. */
export function stripPartScratchpad(text: string): string {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !SCRATCHPAD_LINE.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const SLOT_WORD = /^(?:LIMBS|BEARING|ACTS|ACTOR|ACTION|OBJECT|PROCEEDING)\b/;
const SOURCE_LABEL = /^(?:SO|SR|Speaker ruling|Appendix)\s+[0-9A-Za-z]+(?:\/[0-9A-Za-z]+)?/;
const LIST_MARKER = /^(?:-(?!\*)|\*(?!\*)|[(]\d+[)]|\d+\.)[ \t]+/;

function skipSpaces(line: string, index: number): number {
  let cursor = index;
  while (cursor < line.length && (line[cursor] === " " || line[cursor] === "\t")) cursor += 1;
  return cursor;
}

/** A line whose first non-space character is a pipe is a markdown table row. */
function isMarkdownTableRow(line: string): boolean {
  return /^\s*\|/.test(line);
}

function hasCheckedSentence(value: string): boolean {
  return /[.!?]/.test(value) || value.split(/\s+/).filter(Boolean).length >= 8;
}

/**
 * Remove one scaffold label at a field position. SCOPE and SWEEP may carry a
 * source label and a colon, and a SCOPE line may then say "source".
 * Returns the index after the label, or -1 when the token is not a label.
 */
function consumeScaffoldLabel(line: string, index: number, midLineScope: boolean): number {
  let cursor = index;
  const bold = line.startsWith("**", cursor);
  if (bold) cursor += 2;
  const slice = line.slice(cursor);
  let end = cursor;
  let kind: "scope" | "question-act" | "slot" | "other" | null = null;
  if (/^CONDITION\s+\d+\b/.test(slice)) {
    const matched = /^CONDITION\s+\d+\s*:?/.exec(slice);
    if (!matched) return -1;
    if (midLineScope) return -1;
    if (!matched[0].includes(":") && midLineScope) return -1;
    end = cursor + matched[0].length;
    kind = "other";
  } else if (/^PLACEMENT\s+question_conditions\s*:/.test(slice)) {
    if (midLineScope) return -1;
    end = cursor + /^PLACEMENT\s+question_conditions\s*:/.exec(slice)![0].length;
    kind = "other";
  } else if (/^QUESTION-ACT\b/.test(slice)) {
    if (midLineScope) return -1;
    end = cursor + "QUESTION-ACT".length;
    kind = "question-act";
  } else if (/^(?:SCOPE|SWEEP)\b/.test(slice)) {
    end = cursor + /^(?:SCOPE|SWEEP)\b/.exec(slice)![0].length;
    kind = "scope";
  } else if (SLOT_WORD.test(slice)) {
    if (midLineScope) return -1;
    end = cursor + SLOT_WORD.exec(slice)![0].length;
    kind = "slot";
  } else if (/^matching sources\s*:/i.test(slice) || /^source_conditions\s*:/i.test(slice)) {
    if (midLineScope) return -1;
    const matched = /^(?:matching sources|source_conditions)\s*:/i.exec(slice);
    if (!matched) return -1;
    end = cursor + matched[0].length;
    kind = "other";
  } else {
    return -1;
  }
  if (kind === "scope") {
    let probe = skipSpaces(line, end);
    const source = SOURCE_LABEL.exec(line.slice(probe));
    if (source) {
      probe += source[0].length;
      probe = skipSpaces(line, probe);
      if (line[probe] === ":") probe += 1;
      else if (midLineScope) return -1;
      end = probe;
      probe = skipSpaces(line, end);
      if (/^source\b/.test(line.slice(probe))) end = probe + "source".length;
    } else if (midLineScope) {
      return -1;
    } else if (line[end] === ":") {
      end += 1;
    }
  }
  if (bold && line.startsWith("**", skipSpaces(line, end))) end = skipSpaces(line, end) + 2;
  if (kind === "slot") {
    const probe = skipSpaces(line, end);
    if (/^none\b/i.test(line.slice(probe))) end = probe + "none".length;
  }
  return end;
}

/** Remove internal labels that open a scaffold field. A table row is left unchanged. */
function stripScaffoldLine(line: string): string {
  if (isMarkdownTableRow(line)) return line;
  let index = 0;
  let kept = "";
  let scaffold = false;
  let field = true;
  const indent = line.length - line.trimStart().length;
  const marker = LIST_MARKER.exec(line.slice(indent));
  if (marker) {
    kept += line.slice(0, indent + marker[0].length);
    index = indent + marker[0].length;
    field = true;
  }
  while (index < line.length) {
    if (field) {
      const at = skipSpaces(line, index);
      const next = consumeScaffoldLabel(line, at, false);
      if (next > at) {
        scaffold = true;
        const opener = line.slice(at, next);
        index = next;
        field = /QUESTION-ACT|(?:SCOPE|SWEEP)\b/.test(opener);
        continue;
      }
      field = false;
    }
    if (/^(?:SCOPE|SWEEP)\b/.test(line.slice(index))) {
      const next = consumeScaffoldLabel(line, index, true);
      if (next > index) {
        scaffold = true;
        index = next;
        field = true;
        continue;
      }
    }
    if (/^CONDITION\s+\d+\s*:/.test(line.slice(index))) {
      const next = consumeScaffoldLabel(line, index, false);
      if (next > index) {
        scaffold = true;
        index = next;
        field = false;
        continue;
      }
    }
    if (/^(?:matching sources|source_conditions)\s*:/i.test(line.slice(index)) || /^PLACEMENT\s+question_conditions\s*:/.test(line.slice(index)) || /^QUESTION-ACT\b/.test(line.slice(index))) {
      const next = consumeScaffoldLabel(line, index, false);
      if (next > index) {
        scaffold = true;
        const opener = line.slice(index, next);
        index = next;
        field = /QUESTION-ACT/.test(opener);
        continue;
      }
    }
    if (scaffold && (line.startsWith("||", index) || line[index] === "|")) {
      const width = line.startsWith("||", index) ? 2 : 1;
      const after = skipSpaces(line, index + width);
      const opensField = width === 2 || consumeScaffoldLabel(line, after, false) > after;
      if (opensField) {
        index = index + width;
        field = true;
        continue;
      }
    }
    kept += line[index];
    index += 1;
    field = false;
  }
  if (!scaffold) return line;
  const cleaned = kept
    .replace(/\*\*\s*\*\*/g, " ")
    .replace(/^\s*:\s*/, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  const cited = /\[[^\]]+\]/.test(line);
  if (!cited && !hasCheckedSentence(cleaned)) return "";
  return cleaned;
}

/**
 * Remove internal draft labels from served answer text. A token is a label
 * only when it opens a scaffold field. Checked prose and bracket citations stay.
 * A line with none of these labels is returned unchanged.
 */
export function stripServedDraftLabels(text: string): string {
  const source = String(text ?? "").replace(/\r\n/g, "\n");
  let changed = false;
  const lines = source.split("\n").map((line) => {
    const next = stripScaffoldLine(line);
    if (next !== line) changed = true;
    return next;
  });
  if (!changed) return text;
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
