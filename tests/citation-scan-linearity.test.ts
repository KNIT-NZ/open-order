// Citation scans stay equivalent to the patterns they replaced and stay linear.
import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations, isNumberRangeBracket, stripCountPhraseEdges, type ScanSteps } from "../lib/citations/grammar";
import { outageInlineHeadingParts, splitSentences } from "../lib/procedural-reasoning";

const JS_WHITESPACE = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680,
  0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
].map((code) => String.fromCharCode(code));

const FRACTION_TAIL = /^\s*\d+\s*\/\s*\d+\s+(?:majority|of|members?|mps?|people|persons?|seats?|ministers?|part(?:y|ies)|electorates?|seconds?|minutes?|hours?|days?|(?:sitting|working|calendar)\s+days?|weeks?|months?|years?)\b/i;
const PAREN_RANGE = /\([^)]+\)\s*(?:-|to|through)\s*\(/i;
const SO_PIN_RANGE = /\bso\s*\d+[a-z]*\([^)]+\)\s*(?:-|to|through)\s*so\s*\d+/i;
const NUMBER_RANGE = /\d+[A-Za-z]*(?:\s*\/\s*\d+)?\s*(?:-|to|through)\s*\d+/i;
const RANGE_DASH = /--|[‐‑‒–—−-]/g;
const INLINE_HEADING = /^\s*(?:#{1,6}\s*)?(?:\*\*|__|\*)?\s*([A-Za-z][A-Za-z ]*?)\s*(?:\*\*|__|\*)?\s*[:\u2013\u2014-]\s*(?:\*\*|__|\*)?\s*(\S.*)$/;
const COUNT_EDGES = /^(?:[\s(,;&]|and\b|or\b)+|[\s),;.]+$/gi;

let seed = 0x6d2b79f5;
function random(): number {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(random() * items.length)]!;
}

const SHORT_ALPHABET = [
  ..."abcorAndORx,;&()[]/- \t\n",
  "\u2014", "\u2013",
  ...JS_WHITESPACE,
];

function randomText(maxLength: number): string {
  const length = Math.floor(random() * (maxLength + 1));
  let text = "";
  for (let index = 0; index < length; index += 1) text += pick(SHORT_ALPHABET);
  return text;
}

function shortStrings(): string[] {
  const out = ["", "a", " ", "(", ")", "[", "]", "so", "SO 1", "so 1(2) - so 3", "(a) - (", "(a) to (", "() - (", "1-2", "1 to 2"];
  for (const space of JS_WHITESPACE) {
    out.push(space, space.repeat(3), `${space}and${space}`, `,${space}or`, `${space},${space}&${space}`);
    out.push(`(${space}a${space}) - (`, `so 1(${space}2) - so 4`, `Note${space}: rest`);
    out.push(`(a)${space}-${space}(`, `(a)${space}to${space}(`, `(a)${space}through${space}(`);
  }
  for (let index = 0; index < 400; index += 1) out.push(randomText(12));
  return out;
}

function previousRange(text: string): boolean {
  const flat = text.replace(RANGE_DASH, "-").replace(/\s+/g, " ");
  return PAREN_RANGE.test(flat) || SO_PIN_RANGE.test(flat) || NUMBER_RANGE.test(flat);
}

function boundary(text: string, index: number): boolean {
  if (index <= 0) return true;
  return !/[A-Za-z0-9]/.test(text[index - 1] ?? "");
}

/** Per-character fraction scan. Ordinary spaces are skipped first, as the region scan does. */
function fractionStarts(text: string): number[] {
  const starts: number[] = [];
  let index = 0;
  while (index < text.length) {
    while (text[index] === " ") index += 1;
    if (index >= text.length) break;
    if (boundary(text, index)) {
      const match = FRACTION_TAIL.exec(text.slice(index));
      if (match) {
        starts.push(index);
        index += match[0].length;
        continue;
      }
    }
    index += 1;
  }
  return starts;
}

function counted(work: (steps: ScanSteps) => void): number {
  const steps: ScanSteps = { count: 0 };
  work(steps);
  return steps.count;
}

function assertStepLinear(work: (steps: ScanSteps, count: number) => void, count: number, k: number, c: number): void {
  const base = counted((steps) => work(steps, count));
  const wider = counted((steps) => work(steps, count * 4));
  assert.ok(base <= k * count + c, `${count} took ${base} steps, bound ${k * count + c}`);
  assert.ok(wider <= base * 4.5 + c, `${count} ${base} steps, ${count * 4} ${wider} steps`);
}

test("a list gap of whitespace, a comma and and or an ampersand binds a shared edition", () => {
  const admitted = ["SO 1", "SO 2"].map((citationLabel) => ({ citationLabel, sectionContent: "The House sits." }));
  for (const gap of [" ", ",", ";", " and ", " or ", " & ", "\t", "\u00a0"]) {
    const graded = assessCitations(`SO 1${gap}SO 2 (1990).`, admitted);
    const first = graded.mentions.find((mention) => mention.ref === "SO 1");
    assert.equal(first?.code, "ungrounded-edition", JSON.stringify(gap));
  }
  for (const gap of [" x ", ", x ", " andor ", ",,"]) {
    const graded = assessCitations(`SO 1${gap}SO 2 (1990).`, admitted);
    const first = graded.mentions.find((mention) => mention.ref === "SO 1");
    assert.equal(first?.code, "grounded", JSON.stringify(gap));
  }
});

test("a bracket joiner matches the base rule, including a following digit, underscore or letter", () => {
  const rule = /(?:^|[^A-Za-z])(?:and|or|plus)\b|[,;&+]/i;
  const admitted = [{ citationLabel: "SO 1", sectionContent: "" }];
  const alphabet = [..."andorplusx _"];
  const gaps = [""];
  for (const word of ["and", "or", "plus", "AND", "Or", "PLUS"]) {
    for (const suffix of ["", " ", "_", "1", "2", "9", "a", "b", "x", "A", "0"]) {
      gaps.push(word + suffix, ` ${word}${suffix}`, `x${word}${suffix}`, `_${word}${suffix}`);
    }
  }
  for (const mark of [",", ";", "&", "+", " ,", ", ", " and", " or", " plus"]) gaps.push(mark);
  let seed = 0x6d2b79f5;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  for (let index = 0; index < 400; index += 1) {
    const length = 1 + Math.floor(next() * 8);
    let gap = "";
    for (let cursor = 0; cursor < length; cursor += 1) gap += alphabet[Math.floor(next() * alphabet.length)]!;
    gaps.push(gap);
  }
  for (const gap of gaps) {
    const prefix = `SO 1 ${gap}`;
    const graded = assessCitations(`[${prefix} (note)]`, admitted);
    const split = graded.mentions.some((mention) => mention.ref === "(note)");
    assert.equal(split, rule.test(`${prefix} `), JSON.stringify(gap));
  }
});

test("range brackets match the previous opener patterns", () => {
  for (const text of shortStrings()) assert.equal(isNumberRangeBracket(text), previousRange(text), JSON.stringify(text));
});

test("inline headings match the previous pattern, including line breaks", () => {
  const cases = [
    ...shortStrings(),
    "**Your options:** Seek leave.",
    "Risks - the Speaker decides.",
    "## Your options: more text",
    `Note${"\r".repeat(4)}: kept`,
    `Note: kept${"\u2028"}tail`,
    `Note: kept${"\u2029"}tail`,
    `A${"-".repeat(12)}\r`,
    "Hello * : rest",
    "Hello**: rest",
  ];
  for (const text of cases) {
    const found = outageInlineHeadingParts(text);
    const previous = INLINE_HEADING.exec(text);
    assert.deepEqual(
      found ? [found.words, found.rest] : null,
      previous ? [previous[1], previous[2]] : null,
      JSON.stringify(text),
    );
  }
});

test("and and or keep a word boundary and ignore case", () => {
  const previous = (text: string) => text.replace(COUNT_EDGES, "");
  for (const text of ["AND more", "Or more", "android", "order", "AND,", "Or.", "  AND\tand more", "orderly", "ANDY", "OR"]) {
    assert.equal(stripCountPhraseEdges(text), previous(text), text);
  }
  assert.equal(stripCountPhraseEdges("AND more"), "more");
  assert.equal(stripCountPhraseEdges("Or more"), "more");
  assert.equal(stripCountPhraseEdges("android"), "android");
  assert.equal(stripCountPhraseEdges("order"), "order");
});

test("prose fraction quantities start where a word boundary accepts", () => {
  const cases: Array<[string, number, string]> = [
    ["The vote needs 2/3 of members.", 15, "2/3 of"],
    ["The vote needs\t2/3 of members.", 15, "2/3 of"],
    ["The vote needs\t\t2/3 of members.", 15, "\t2/3 of"],
    ["The vote needs\t\t\t2/3 of members.", 15, "\t\t2/3 of"],
    ["2/3 of members sit.", 0, "2/3 of"],
    ["\t\t2/3 of members sit.", 0, "\t\t2/3 of"],
  ];
  for (const [text, start, slice] of cases) {
    const mention = assessCitations(text, []).mentions.find((item) => item.kind === "quantity");
    assert.ok(mention, text);
    assert.equal(mention.start, start, text);
    assert.equal(text.slice(mention.start, mention.end), slice, text);
  }
});

test("a fraction in whitespace-heavy bracket text matches a per-character scan", () => {
  const kept = ["\t", "\v", "\f", " "];
  const bodies = ["Note", "See the vote", "Members", "[SO 1]", "[SO 1, SO 2]", "and", ""];
  const texts = ["2/3 of members."];
  for (const space of kept) {
    texts.push(`Note${space.repeat(3)}2/3 of members.`);
    texts.push(`${space}2/3 of members sit [SO 1].`);
  }
  for (let index = 0; index < 80; index += 1) {
    const lead = pick(bodies);
    const gap = pick(kept).repeat(Math.floor(random() * 6));
    const tail = pick([".", " [SO 1].", " today."]);
    texts.push(`${lead}${gap}2/3 of members${tail}`);
  }
  for (const text of texts) {
    if (/[\n\r\u2028\u2029]/.test(text)) continue;
    const expected = fractionStarts(text);
    const actual = assessCitations(text, []).mentions
      .filter((item) => item.kind === "quantity" && FRACTION_TAIL.test(text.slice(item.start, item.end)))
      .map((item) => item.start);
    assert.deepEqual(actual, expected, JSON.stringify(text));
  }
});

test("repeated openers without a closer stay linear", () => {
  assertStepLinear((steps, count) => {
    isNumberRangeBracket(`(${"(".repeat(count)}`, steps);
    assessCitations(`[SO 1${"(".repeat(count)}]`, [], { steps });
    splitSentences(`${"a'".repeat(count)}x`, steps);
    assessCitations("[".repeat(count), [], { steps });
    assessCitations(`${"[".repeat(count)}]`, [], { steps });
  }, 1_000, 24, 512);
});

test("bracket items separated by tabs and newlines stay linear", () => {
  assertStepLinear((steps, count) => {
    const gap = `${"\t".repeat(count)}${"\n".repeat(Math.min(count, 20))}`;
    assessCitations(`[SO 1${gap}SO 2]`, [], { steps });
    assessCitations(`SO 1${"\t".repeat(count)}SO 2 (1990).`, [], { steps });
  }, 1_000, 16, 256);
});

test("a long letter run and a chained provision stay linear", () => {
  assertStepLinear((steps, count) => {
    assessCitations("a".repeat(count), [], { steps });
    assessCitations(`[SO 1, three members${", and".repeat(Math.floor(count / 20))}]`, [], { steps });
    assessCitations(("SO 1 and ").repeat(Math.floor(count / 4)), [], { steps });
  }, 1_000, 24, 512);
});

test("an inline heading with a line separator stays linear", () => {
  assertStepLinear((steps, count) => {
    outageInlineHeadingParts(`${"A".repeat(Math.floor(count / 2))}${"-".repeat(Math.ceil(count / 2))}\r`, steps);
    outageInlineHeadingParts(`Note${"\u2028".repeat(count)}x`, steps);
    outageInlineHeadingParts(`Note${"\u2029".repeat(count)}: kept`, steps);
  }, 1_000, 12, 256);
});
