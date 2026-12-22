// Whitespace scans on the answer path stay equivalent to the patterns they replaced and stay linear.
import assert from "node:assert/strict";
import test from "node:test";
import { horizontalBrackets } from "../lib/citations/bracket-labels";
import { assessCitations, normalizeGrammarText, stripCountPhraseEdges } from "../lib/citations/grammar";
import { withoutTrailingColon, withoutTrailingHorizontalSpace } from "../lib/open-order/answer-route";
import {
  normalizeAnswerFormatting,
  outageInlineHeadingParts,
  outageWholeHeadingWords,
  withoutHorizontalSpaceBeforeNewline,
} from "../lib/procedural-reasoning";
import { answerDraft, askRoute, QUOTE } from "./answer-route-harness";

const JS_WHITESPACE = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680,
  0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
].map((code) => String.fromCharCode(code));

const FORMAT = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x180e, 0xfeff, 0xad]);

function isSep(cp: number): boolean {
  return cp === 0x20 || cp === 0xa0 || cp === 0x1680 || cp === 0x2028 || cp === 0x2029 || cp === 0x202f
    || cp === 0x205f || cp === 0x3000 || (cp >= 0x2000 && cp <= 0x200a);
}

function isSlash(cp: number): boolean {
  return cp === 0x2f || cp === 0x2044 || cp === 0xff0f;
}

function isDash(cp: number): boolean {
  return cp === 0x2d || cp === 0x2010 || cp === 0x2011 || cp === 0x2012
    || cp === 0x2013 || cp === 0x2014 || cp === 0x2212;
}

function isApos(cp: number): boolean {
  return cp === 0x27 || cp === 0x2019 || cp === 0x2bc;
}

function classOf(ch: string): "digit" | "upper" | "letter" | "other" {
  if (/[0-9]/.test(ch)) return "digit";
  if (/[A-Z]/.test(ch)) return "upper";
  if (/\p{L}/u.test(ch)) return "letter";
  return "other";
}

/** The previous separator scan, kept here so the linear pass can be compared on short strings. */
function previousGrammarNorm(input: string): { text: string; starts: number[] } {
  const out: string[] = [];
  const starts: number[] = [];
  let orig = 0;
  const chars = [...input];
  const cps = chars.map((ch) => ch.codePointAt(0) ?? 0);
  const nextSignificant = (from: number) => {
    for (let i = from; i < cps.length; i += 1) {
      if (!FORMAT.has(cps[i]) && !isSep(cps[i])) return cps[i];
    }
    return 0;
  };
  const nextSignificantChar = (from: number) => {
    for (let i = from; i < chars.length; i += 1) {
      if (!FORMAT.has(cps[i]) && !isSep(cps[i])) return chars[i];
    }
    return "";
  };
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const cp = cps[i];
    const start = orig;
    orig += ch.length;
    if (isSep(cp)) {
      const prev = out[out.length - 1] ?? "";
      const nextCp = nextSignificant(i + 1);
      if (isSlash(nextCp) || isSlash(prev.codePointAt(0) ?? 0)) continue;
      if (prev !== " ") {
        out.push(" ");
        starts.push(start);
      }
      continue;
    }
    if (FORMAT.has(cp)) {
      const prev = out[out.length - 1] ?? "";
      const nextCh = nextSignificantChar(i + 1);
      const prevClass = prev ? classOf(prev) : "other";
      const nextClass = nextCh ? classOf(nextCh) : "other";
      const bothLetters = (prevClass === "letter" || prevClass === "upper") && (nextClass === "letter" || nextClass === "upper");
      const bothDigits = prevClass === "digit" && nextClass === "digit";
      const digitUpper = prevClass === "digit" && nextClass === "upper";
      const letterDigit = ((prevClass === "letter" || prevClass === "upper") && nextClass === "digit")
        || (prevClass === "digit" && (nextClass === "letter" || nextClass === "upper"));
      if (bothLetters || bothDigits || digitUpper) continue;
      if (letterDigit && prev !== " ") {
        out.push(" ");
        starts.push(start);
      }
      continue;
    }
    let emitted = ch;
    if (isSlash(cp)) emitted = "/";
    else if (isDash(cp)) {
      if (out[out.length - 1] === "-") continue;
      emitted = "-";
    } else if (isApos(cp)) emitted = "'";
    if (emitted === "/" && out[out.length - 1] === " ") {
      out.pop();
      starts.pop();
    }
    out.push(emitted);
    starts.push(start);
  }
  if (out[0] === " ") { out.shift(); starts.shift(); }
  if (out[out.length - 1] === " ") { out.pop(); starts.pop(); }
  starts.push(input.length);
  return { text: out.join(""), starts };
}

let seed = 0x1234abcd;
function random(): number {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(random() * items.length)]!;
}

const ALPHABET = [
  ..."abcABC012 #*_:-.\n\t[](),;&/",
  "\u2014", "\u2013", "\u00a0", "\u2028",
  ...JS_WHITESPACE,
];

function randomText(maxLength: number): string {
  const length = Math.floor(random() * (maxLength + 1));
  let text = "";
  for (let index = 0; index < length; index += 1) text += pick(ALPHABET);
  return text;
}

function samples(): string[] {
  const out = ["", "a", " ", "\t", "\n", "Note", "Note:", "Note: rest", "A: B", "SO 1", "[SO 1]", "  [label]", "and or hello.", "(and, hello).", "AND more", "Or more", "android", "order", "AND,", "Or."];
  for (const space of JS_WHITESPACE) {
    out.push(space, space.repeat(4), `Note${space}`, `Note${space}:`, `${space}Note${space}x`, `A${space}B`, `## Note${space}x`);
    out.push(`Your options:${space}rest`, `**Bottom line**${space}`, `[${space}SO 1${space}]`, `and${space}or${space}hello${space}.`);
  }
  for (let index = 0; index < 1500; index += 1) out.push(randomText(28));
  return out;
}

function assertNearLinear(work: (count: number) => void, count: number, slackMs = 300): void {
  work(Math.min(count, 1_000));
  const elapsed = (size: number) => {
    const started = performance.now();
    work(size);
    return performance.now() - started;
  };
  const base = elapsed(count);
  const wider = Math.min(elapsed(count * 4), elapsed(count * 4));
  assert.ok(
    wider < base * 8 + slackMs && wider < 2_500,
    `${count} ${base.toFixed(1)} ms, ${count * 4} ${wider.toFixed(1)} ms`,
  );
}

test("trailing horizontal space matches the previous end pattern", () => {
  const previous = (text: string) => text.replace(/[ \t]+$/, "");
  for (const text of samples()) assert.equal(withoutTrailingHorizontalSpace(text), previous(text));
});

test("a trailing colon matches the previous end pattern", () => {
  const previous = (text: string) => text.replace(/\s*:\s*$/, "");
  for (const text of samples()) assert.equal(withoutTrailingColon(text), previous(text));
});

test("spaces and tabs before a newline match the previous pattern", () => {
  const previous = (text: string) => text.replace(/[ \t]+\n/g, "\n");
  for (const text of samples()) assert.equal(withoutHorizontalSpaceBeforeNewline(text), previous(text));
  const shaped = samples().map((text) => `## Note${text}\n${text}x\n`);
  for (const text of shaped) assert.equal(withoutHorizontalSpaceBeforeNewline(text), previous(text));
});

test("horizontal brackets match the previous pattern", () => {
  const pattern = /[ \t]*\[([^[\]\n]*)\]/g;
  for (const text of samples()) {
    const previous = [...text.matchAll(pattern)].map((match) => ({
      match: match[0], inner: match[1] ?? "", offset: match.index ?? 0,
    }));
    assert.deepEqual(horizontalBrackets(text), previous);
  }
});

test("a whole outage heading matches the previous pattern", () => {
  const pattern = /^([A-Za-z][A-Za-z ]*?)\s*[:\u2013\u2014-]?$/;
  for (const text of samples()) assert.equal(outageWholeHeadingWords(text), pattern.exec(text)?.[1] ?? null);
});

test("an inline outage heading matches the previous pattern", () => {
  const pattern = /^\s*(?:#{1,6}\s*)?(?:\*\*|__|\*)?\s*([A-Za-z][A-Za-z ]*?)\s*(?:\*\*|__|\*)?\s*[:\u2013\u2014-]\s*(?:\*\*|__|\*)?\s*(\S.*)$/;
  const cases = [
    ...samples(),
    "**Your options:** Seek leave [SO 991].",
    "Risks - the Speaker decides [SO 992].",
    "## Your options: more text",
    "*Your options:* rest",
    "__Your options:__ rest",
    "Your options — rest",
    "####### Heading: rest",
    "***Your options***: body",
  ];
  for (const text of cases) {
    const found = outageInlineHeadingParts(text);
    const previous = pattern.exec(text);
    assert.deepEqual(
      found ? [found.words, found.rest] : null,
      previous ? [previous[1], previous[2]] : null,
    );
  }
});

test("count phrase edges match the previous pattern", () => {
  const previous = (text: string) => text.replace(/^(?:[\s(,;&]|and\b|or\b)+|[\s),;.]+$/gi, "");
  for (const text of samples()) assert.equal(stripCountPhraseEdges(text), previous(text));
});

test("grammar normalisation matches the previous separator scan", () => {
  const cases = [
    ...samples(),
    `SO${" ".repeat(40)}1`,
    `Note${"\u00a0".repeat(30)}x`,
    `A${"\u200b".repeat(10)}B`,
    "SO\t1\n(2)",
  ];
  for (const text of cases) {
    const next = normalizeGrammarText(text);
    const previous = previousGrammarNorm(text);
    assert.equal(next.text, previous.text);
    assert.deepEqual(next.starts, previous.starts);
  }
});

test("citation grading of a spaced bracket stays on the previous result", () => {
  const authorities = [{ citationLabel: "SO 1", sectionContent: "The House may suspend the sitting." }];
  const plain = assessCitations("The House may suspend the sitting [SO 1].", authorities);
  const tabbed = assessCitations("The House may suspend the sitting [\tSO\t1\t].", authorities);
  assert.deepEqual(plain.brackets.map((bracket) => bracket.class), ["grounded"]);
  assert.deepEqual(plain.groundedCpk, ["SO 1"]);
  assert.deepEqual(tabbed.brackets.map((bracket) => [bracket.class, bracket.text]), [["ungrounded", "\tSO\t1\t"]]);
  assert.deepEqual(tabbed.groundedCpk, []);
});

test("answer formatting is unchanged apart from the linear newline scan", () => {
  const previous = (text: string) => {
    const normalized = text
      .replace(/^\*\s+/gm, "- ")
      .replace(/^\*\*\s+/gm, "- ")
      .replace(/^\*\s{2,}/gm, "- ")
      .replace(/[ \t]+\n/g, "\n")
      .trim();
    const headingMap: Array<[RegExp, string]> = [
      [/^Bottom line\s*:?$/im, "Bottom line:"],
      [/^What this means\s*:?$/im, "What this means:"],
      [/^Your options\s*:?$/im, "Your options:"],
      [/^Risks(?: or)? constraints\s*:?$/im, "Risks or constraints:"],
      [/^Best authorities to inspect(?: or cite)?\s*:?$/im, "Best authorities to inspect or cite:"],
    ];
    return headingMap.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), normalized);
  };
  const cases = samples().concat(samples().map((text) => `* item${text}\nBottom line${text}\n## Note${text}x`));
  for (const text of cases) assert.equal(normalizeAnswerFormatting(text), previous(text));
});

test("trailing horizontal space stays linear when the line does not end in a space", () => {
  assertNearLinear((count) => {
    withoutTrailingHorizontalSpace(`${" ".repeat(count)}x`);
  }, 20_000);
});

test("a trailing colon stays linear on a long whitespace run", () => {
  assertNearLinear((count) => {
    withoutTrailingColon(`Note${" \t\u00a0".repeat(count)}x`);
  }, 12_000);
});

test("spaces before a missing newline stay linear", () => {
  assertNearLinear((count) => {
    withoutHorizontalSpaceBeforeNewline(`## Note${" ".repeat(count)}x`);
  }, 20_000);
});

test("a horizontal bracket scan stays linear on a long space run", () => {
  assertNearLinear((count) => {
    horizontalBrackets(`${" \t".repeat(count)}x`);
  }, 20_000);
});

test("a whole heading line stays linear on a long space run", () => {
  assertNearLinear((count) => {
    outageWholeHeadingWords(`Note${" ".repeat(count)}x`);
  }, 20_000);
});

test("an inline heading line stays linear on a long space run", () => {
  assertNearLinear((count) => {
    outageInlineHeadingParts(`## Note${" ".repeat(count)}x`);
  }, 2_000, 200);
});

test("count phrase edges stay linear on a long space run", () => {
  assertNearLinear((count) => {
    stripCountPhraseEdges(`Note${" ".repeat(count)}x`);
  }, 20_000);
});

test("grammar normalisation stays linear on a long space run", () => {
  assertNearLinear((count) => {
    normalizeGrammarText(`Note${" \u00a0".repeat(count)}x`);
  }, 20_000);
});

test("citation scan stays linear on tabs and newlines", () => {
  assertNearLinear((count) => {
    assessCitations(`## Note${"\t".repeat(count)}${"\n".repeat(count)}x`, []);
  }, 12_000);
});

test("the answer route stays linear on a long run of spaces, tabs and newlines", async () => {
  const cited = `${QUOTE} [SO 1].`;
  const serve = async (count: number) => {
    const spaces = " ".repeat(count);
    const tabs = "\t".repeat(count);
    const breaks = "\n".repeat(Math.min(count, 4_000));
    const text = `${answerDraft([["Bottom line:", [`* ${cited}`]]])}\n## Note${spaces}${tabs}x\n${breaks}Kept`;
    const started = performance.now();
    const result = await askRoute({
      draft: text,
      applyAnswerCheck: async () => ({ status: "clean", text }),
    });
    return { elapsed: performance.now() - started, result, text };
  };
  const smaller = await serve(20_000);
  const larger = await serve(80_000);
  assert.equal(larger.result.done.abstained, false);
  assert.equal(larger.result.done.answerText, larger.text);
  assert.ok(
    larger.elapsed < smaller.elapsed * 8 + 2_000 && larger.elapsed < 8_000,
    `20k ${smaller.elapsed.toFixed(0)} ms, 80k ${larger.elapsed.toFixed(0)} ms`,
  );
});
