// Citation scan hygiene: linear scans, per-call custody, step counts, and opt-in emitter labels.
import assert from "node:assert/strict";
import test from "node:test";
import * as grammar from "../lib/citations/grammar";
import {
  assessCitations,
  countClaimFailure,
  isNumberRangeBracket,
  stripCountPhraseEdges,
  type GrammarOptions,
  type ScanSteps,
} from "../lib/citations/grammar";
import { checkWitnessCite, type WitnessGroundOptions } from "../lib/citations/witness-guards";
import { outageInlineHeadingParts, splitSentences } from "../lib/procedural-reasoning";

const SO = (label: string, sectionContent = "") => ({ citationLabel: label, sectionContent });
const ON = { extendedCitationChecks: true as const };

function visits(work: (steps: ScanSteps) => void): number {
  const steps: ScanSteps = { count: 0 };
  work(steps);
  return steps.count;
}

function proseOrders(input: string, extended = false): string[] {
  const assessed = assessCitations(input, [SO("SO 1")], extended ? ON : {});
  return assessed.mentions.filter((mention) => mention.where === "prose" && mention.kind === "standing_order").map((mention) => mention.ref);
}

test("pin-range openers keep the previous answers", () => {
  assert.equal(isNumberRangeBracket("so 1(a) - so 2"), true);
  assert.equal(isNumberRangeBracket("so 1(so 2(a) - so 3)"), true);
  assert.equal(isNumberRangeBracket("so 1(so 2(x))"), false);
  assert.equal(isNumberRangeBracket("so 1(so 1(so 1(a)"), false);
});

test("embedded cross-references stay liberal unless the 256 cap is on", () => {
  const closed = "Note (referred to in SO 2) [SO 1].";
  const asClosed = "Note (as referred to in SO 2) [SO 1].";
  const open = "Note (referred to in SO 2 (referred to in SO 3 [SO 1].";
  const long = `Note (referred to in ${"x ".repeat(140)}SO 2) [SO 1].`;
  for (const input of [closed, asClosed]) {
    assert.equal(assessCitations(input, [SO("SO 1")]).verdict, "partial");
    assert.deepEqual(proseOrders(input), []);
    assert.deepEqual(proseOrders(input, true), []);
  }
  assert.equal(assessCitations(open, [SO("SO 1")]).verdict, "partial");
  assert.deepEqual(proseOrders(open), ["SO 2", "SO 3"]);
  assert.deepEqual(proseOrders(open, true), ["SO 2", "SO 3"]);
  assert.equal(assessCitations(long, [SO("SO 1")]).verdict, "partial");
  assert.deepEqual(proseOrders(long), []);
  assert.equal(assessCitations(long, [SO("SO 1")], ON).verdict, "partial");
  assert.deepEqual(proseOrders(long, true), ["SO 2"]);
  const baseOrders = assessCitations(long, [SO("SO 1")]).mentions
    .filter((mention) => mention.kind === "standing_order")
    .map((mention) => mention.ref);
  const baseGuards = checkWitnessCite("[3/4 of members]").guards;
  const openGuards = checkWitnessCite("[SO 104 ff.]").guards;
  for (const value of [undefined, false, "true", 1, "1"] as const) {
    const readerOptions = (value === undefined ? {} : { extendedCitationChecks: value }) as GrammarOptions;
    const emitterOptions = (value === undefined ? undefined : { extendedCitationChecks: value }) as WitnessGroundOptions | undefined;
    assert.deepEqual(
      assessCitations(long, [SO("SO 1")], readerOptions).mentions.filter((mention) => mention.kind === "standing_order").map((mention) => mention.ref),
      baseOrders,
      `reader ${String(value)}`,
    );
    assert.deepEqual(checkWitnessCite("[3/4 of members]", null, emitterOptions).guards, baseGuards, `qty ${String(value)}`);
    assert.deepEqual(checkWitnessCite("[SO 104 ff.]", null, emitterOptions).guards, openGuards, `open ${String(value)}`);
  }
  assert.deepEqual(proseOrders(long, true), ["SO 2"]);
  assert.deepEqual(checkWitnessCite("[3/4 of members]", null, ON).guards, ["G-NO-QTY"]);
  assert.deepEqual(checkWitnessCite("[SO 104 ff.]", null, ON).guards, ["G-NO-OPEN"]);
});

test("isListJoiner is not exported", () => {
  assert.equal(Object.hasOwn(grammar, "isListJoiner"), false);
});

test("a joiner word followed by a digit or underscore is not a joiner", () => {
  const rows = (input: string) => assessCitations(input, [SO("SO 1")]).mentions.map((mention) => [mention.where, mention.kind, mention.ref, mention.status]);
  for (const gap of ["and_", "or_", "plus_"]) {
    assert.deepEqual(rows(`[SO 1 ${gap} (note)]`), [
      ["bracket", "standing_order", "SO 1", "grounded"],
    ], gap);
  }
  for (const gap of ["and1", "or2", "plus3"]) {
    assert.deepEqual(rows(`[SO 1 ${gap} (note)]`), [
      ["bracket", "standing_order", "SO 1", "grounded"],
      ["bracket", "residue", `${gap} (note)`, "ungrounded"],
    ], gap);
  }
  assert.deepEqual(rows("[SO 1 and (note)]"), [
    ["bracket", "standing_order", "SO 1", "grounded"],
    ["bracket", "residue", "(note)", "ungrounded"],
  ]);
});

test("a joiner that ends at the following group still splits that group", () => {
  const rows = (input: string) => assessCitations(input, [SO("SO 1")]).mentions.map((mention) => [mention.where, mention.kind, mention.ref, mention.status]);
  for (const word of ["and", "or", "plus"]) {
    assert.deepEqual(rows(`[SO 1 ${word}(note)]`), [
      ["bracket", "standing_order", "SO 1", "grounded"],
      ["bracket", "residue", "(note)", "ungrounded"],
    ], word);
  }
  assert.deepEqual(rows("[SO 1 andx(note)]"), [
    ["bracket", "standing_order", "SO 1", "grounded"],
  ]);
});

test("a one-level group after a joiner is residue and an unclosed tail stays linear", () => {
  const rows = (input: string) => assessCitations(input, [SO("SO 1")]).mentions.map((mention) => [mention.where, mention.kind, mention.ref, mention.status]);
  assert.deepEqual(rows("[SO 1, (note)]"), [
    ["bracket", "standing_order", "SO 1", "grounded"],
    ["bracket", "residue", "(note)", "ungrounded"],
  ]);
  assert.deepEqual(rows("[SO 1, (note) (aside)]"), [
    ["bracket", "standing_order", "SO 1", "grounded"],
    ["bracket", "residue", "(note)", "ungrounded"],
    ["bracket", "residue", "(aside)", "ungrounded"],
  ]);
  // One nested pair is still one group. The recorded span stops at the inner closer.
  assert.deepEqual(rows("[SO 1, (note (inner))]"), [
    ["bracket", "standing_order", "SO 1", "grounded"],
    ["bracket", "residue", "(note (inner)", "ungrounded"],
  ]);
  assert.deepEqual(rows("[SO 1, (unclosed note"), [
    ["bracket", "standing_order", "SO 1", "grounded"],
  ]);
  const bound = (n: number) => {
    const steps: ScanSteps = { count: 0 };
    assessCitations(`[SO 1, (note ${"x".repeat(n)}]`, [SO("SO 1")], { steps });
    return steps.count;
  };
  const base = bound(1_000);
  const wider = bound(4_000);
  const widest = bound(16_000);
  const k = 8;
  const c = 256;
  assert.ok(base <= k * 1_000 + c, `group 1k ${base}`);
  assert.ok(wider <= k * 4_000 + c, `group 4k ${wider}`);
  assert.ok(widest <= k * 16_000 + c, `group 16k ${widest}`);
  assert.ok(wider <= base * 4.5 + c, `group 1k ${base} 4k ${wider}`);
  assert.ok(widest <= wider * 4.5 + c, `group 4k ${wider} 16k ${widest}`);
});

test("an unclosed group followed by tabs stays inside the one-level watermark bound", () => {
  const stepsFor = (tabs: number) => {
    const steps: ScanSteps = { count: 0 };
    const graded = assessCitations(`[SO 1, (${"\t".repeat(tabs)}x]`, [SO("SO 1")], { steps });
    assert.deepEqual(graded.mentions.map((mention) => mention.ref), ["SO 1"], String(tabs));
    return steps.count;
  };
  const small = stepsFor(80);
  const mid = stepsFor(160);
  const large = stepsFor(320);
  // Eight steps per tab, plus a small fixed cost. Dropping the watermark entry check or its store adds one step per tab.
  assert.ok(small <= 8 * 80 + 64, `80 ${small}`);
  assert.ok(mid <= 8 * 160 + 64, `160 ${mid}`);
  assert.ok(large <= 8 * 320 + 64, `320 ${large}`);
  assert.ok(mid - small <= 8 * 80 + 16, `80 ${small} 160 ${mid}`);
  assert.ok(large - mid <= 8 * 160 + 16, `160 ${mid} 320 ${large}`);
});

test("list gaps bind a shared edition only when they are joiners", () => {
  const admitted = [SO("SO 1", "The House sits."), SO("SO 2", "The House sits.")];
  const positive = [" ", ",", ";", " and ", " AND ", " or ", " OR ", " & ", ", and ", "; or ", "\t", "\u00a0", " \t \u00a0 "];
  for (const gap of positive) {
    const graded = assessCitations(`SO 1${gap}SO 2 (1990).`, admitted);
    assert.equal(graded.mentions.find((mention) => mention.ref === "SO 1")?.code, "ungrounded-edition", JSON.stringify(gap));
  }
  for (const gap of [" x ", ", x ", " andor ", ",,"]) {
    const graded = assessCitations(`SO 1${gap}SO 2 (1990).`, admitted);
    assert.equal(graded.mentions.find((mention) => mention.ref === "SO 1")?.code, "grounded", JSON.stringify(gap));
  }
});

const FAMILIES: Array<{
  name: string;
  k: number;
  c: number;
  run: (n: number, steps: ScanSteps) => unknown;
  expect: (n: number) => unknown;
}> = [
  {
    name: "sopin",
    k: 4,
    c: 64,
    run: (n, steps) => isNumberRangeBracket(`${"so 1(".repeat(Math.floor(n / 5))})`, steps),
    expect: () => false,
  },
  {
    name: "xref",
    k: 6,
    c: 128,
    run: (n, steps) => assessCitations("(referred to in ".repeat(Math.floor(n / 16)), [], { steps }),
    expect: (n) => {
      const graded = assessCitations("(referred to in ".repeat(Math.floor(n / 16)), []);
      return { verdict: graded.verdict, brackets: graded.brackets.length };
    },
  },
  {
    name: "brc",
    k: 8,
    c: 128,
    run: (n, steps) => assessCitations(`[SO 1${"(a)-(".repeat(Math.floor(n / 5))}]`, [], { steps }),
    expect: (n) => assessCitations(`[SO 1${"(a)-(".repeat(Math.floor(n / 5))}]`, []).brackets.length,
  },
  {
    name: "ws",
    k: 4,
    c: 64,
    run: (n, steps) => outageInlineHeadingParts(`## Note${"\u00a0".repeat(n)}x`, steps),
    expect: (n) => outageInlineHeadingParts(`## Note${"\u00a0".repeat(n)}x`),
  },
  {
    name: "memo",
    k: 6,
    c: 128,
    run: (n, steps) => assessCitations(`[SO 1${" x".repeat(Math.floor(n / 2))}]`, [], { steps }),
    expect: (n) => assessCitations(`[SO 1${" x".repeat(Math.floor(n / 2))}]`, []).brackets.length,
  },
  {
    name: "ws-run",
    k: 4,
    c: 64,
    run: (n, steps) => assessCitations(`[SO 1${" ".repeat(n)}x]`, [], { steps }),
    expect: (n) => assessCitations(`[SO 1${" ".repeat(n)}x]`, []).brackets.length,
  },
  {
    name: "ws-hit",
    k: 6,
    c: 128,
    run: (n, steps) => assessCitations(`[SO 1${" ".repeat(n)}, SO 2]`, [], { steps }),
    expect: (n) => assessCitations(`[SO 1${" ".repeat(n)}, SO 2]`, []).brackets.length,
  },
  {
    name: "skip",
    k: 6,
    c: 128,
    run: (n, steps) => assessCitations(`[SO 1 ${"see  ".repeat(Math.floor(n / 5))}x]`, [], { steps }),
    expect: (n) => assessCitations(`[SO 1 ${"see  ".repeat(Math.floor(n / 5))}x]`, []).brackets.length,
  },
  {
    name: "end",
    k: 6,
    c: 128,
    run: (n, steps) => assessCitations(`[SO 1${"a".repeat(n)}]`, [], { steps }),
    expect: (n) => assessCitations(`[SO 1${"a".repeat(n)}]`, []).brackets.length,
  },
  {
    name: "numfree",
    k: 8,
    c: 128,
    run: (n, steps) => assessCitations(`[SO 1, 3 members${", and".repeat(Math.floor(n / 5))}]`, [], { steps }),
    expect: (n) => assessCitations(`[SO 1, 3 members${", and".repeat(Math.floor(n / 5))}]`, []).brackets.length,
  },
  {
    name: "itemseq",
    k: 8,
    c: 128,
    run: (n, steps) => assessCitations("SO 1 and ".repeat(Math.floor(n / 9)), [], { steps }),
    expect: (n) => assessCitations("SO 1 and ".repeat(Math.floor(n / 9)), []).brackets.length,
  },
  {
    name: "apostrophe",
    k: 4,
    c: 64,
    run: (n, steps) => splitSentences(`${"a'".repeat(Math.floor(n / 2))}x`, steps),
    expect: (n) => splitSentences(`${"a'".repeat(Math.floor(n / 2))}x`).length,
  },
  {
    name: "xref-closed",
    k: 4,
    c: 128,
    run: (n, steps) => assessCitations("(referred to in SO 1) ".repeat(Math.floor(n / 24)), [], { steps }),
    expect: (n) => {
      const graded = assessCitations("(referred to in SO 1) ".repeat(Math.floor(n / 24)), []);
      return { verdict: graded.verdict, brackets: graded.brackets.length };
    },
  },
];

test("linearity families stay inside the step bounds", () => {
  for (const family of FAMILIES) {
    const base = visits((steps) => family.run(1_000, steps));
    const wider = visits((steps) => family.run(4_000, steps));
    const widest = visits((steps) => family.run(16_000, steps));
    assert.ok(base <= family.k * 1_000 + family.c, `${family.name} 1k ${base}`);
    assert.ok(wider <= family.k * 4_000 + family.c, `${family.name} 4k ${wider}`);
    assert.ok(widest <= family.k * 16_000 + family.c, `${family.name} 16k ${widest}`);
    assert.ok(wider <= base * 4.5 + family.c, `${family.name} 1k ${base} 4k ${wider}`);
    assert.ok(widest <= wider * 4.5 + family.c, `${family.name} 4k ${wider} 16k ${widest}`);
    if (family.name === "sopin") assert.equal(family.expect(1_000), false);
    if (family.name === "xref" || family.name === "xref-closed") assert.deepEqual(family.expect(1_000), { verdict: "no", brackets: 0 });
    if (family.name === "ws") assert.equal(family.expect(1_000), null);
    if (family.name === "apostrophe") assert.equal(family.expect(1_000), 1);
    if (["brc", "memo", "ws-run", "ws-hit", "skip", "end", "numfree"].includes(family.name)) assert.equal(family.expect(1_000), 1);
    if (family.name === "itemseq") assert.equal(family.expect(1_000), 0);
  }
});

const EMITTER_ON: Array<[string, string[]]> = [
  ["[3/4 of members]", ["G-NO-QTY"]],
  ["[¾ of members]", ["G-NO-QTY"]],
  ["[SO 27 (2/3 of members)]", ["G-NO-QTY"]],
  ["[two-thirds of members]", ["G-NO-SPELLED"]],
  ["[SO 104 ff.]", ["G-NO-OPEN"]],
  ["[SO 104 et seqq.]", ["G-NO-OPEN"]],
  ["[SR 75/2 et seq.]", ["G-NO-OPEN"]],
  ["[Appendix B cl 7 ff]", ["G-NO-OPEN"]],
  ["[SO 27", ["G-BRACKET-BALANCE"]],
  ["The House sits [SR 75/2", ["G-BRACKET-BALANCE"]],
  ["SO 27]", ["G-BRACKET-BALANCE"]],
  ["[SO 27]]", ["G-BRACKET-BALANCE"]],
  ["] [SO 27]", ["G-BRACKET-BALANCE"]],
  ["[SO 27[SO 28]]", ["G-BRACKET-BALANCE"]],
  ["[[SO 27]]", ["G-BRACKET-BALANCE"]],
  ["[Appendix B cl 7(a) & (b)]", ["G-NO-AMP"]],
  ["[SO 27 & SO 28]", ["G-ONE-UNIT-PER-BRACKET"]],
  ["The House & the Speaker [SO 27]", []],
];

const EMITTER_OFF: Array<[string, string[]]> = [
  ["[3/4 of members]", ["G-SR-CUE", "G-UNPARSED"]],
  ["[¾ of members]", ["G-UNPARSED"]],
  ["[SO 27 (2/3 of members)]", ["G-SPACE", "G-UNPARSED"]],
  ["[two-thirds of members]", ["G-NO-SPELLED"]],
  ["[SO 104 ff.]", ["G-UNPARSED"]],
  ["[SO 104 et seqq.]", ["G-UNPARSED"]],
  ["[SR 75/2 et seq.]", ["G-NO-OPEN"]],
  ["[Appendix B cl 7 ff]", ["G-UNPARSED"]],
  ["[SO 27", ["G-BRACKET-BALANCE"]],
  ["The House sits [SR 75/2", ["G-BRACKET-BALANCE"]],
  ["SO 27]", ["G-BRACKET-BALANCE"]],
  ["[SO 27]]", ["G-BRACKET-BALANCE"]],
  ["] [SO 27]", ["G-BRACKET-BALANCE"]],
  ["[SO 27[SO 28]]", ["G-BRACKET-BALANCE"]],
  ["[[SO 27]]", ["G-BRACKET-BALANCE"]],
  ["[Appendix B cl 7(a) & (b)]", ["G-NO-AMP"]],
  ["[SO 27 & SO 28]", ["G-ONE-UNIT-PER-BRACKET"]],
  ["The House & the Speaker [SO 27]", []],
];

test("emitter labels change only when extendedCitationChecks is exactly true", () => {
  for (const [input, guards] of EMITTER_ON) {
    assert.deepEqual(checkWitnessCite(input, null, ON).guards, guards, input);
  }
  for (const [input, guards] of EMITTER_OFF) {
    assert.deepEqual(checkWitnessCite(input).guards, guards, input);
  }
  assert.deepEqual(checkWitnessCite("[198/2]", null, ON).guards, ["G-SR-CUE"]);
  assert.deepEqual(checkWitnessCite("[SR 75/2]", null, ON).guards, []);
  assert.deepEqual(checkWitnessCite("[Appendix A table 1 Row 1]").guards, ["G-APP-CANON"]);
  assert.deepEqual(checkWitnessCite("[Appendix A table 1 Row 1]", null, ON).guards, ["G-APP-CANON"]);
  assert.deepEqual(checkWitnessCite("[Appendix A Table 1 Row 1]").guards, ["G-CASE"]);
  assert.deepEqual(checkWitnessCite("[Appendix A Table 1 Row 1]", null, ON).guards, ["G-CASE"]);
  for (const input of ["[½ of members]", "[¼ of votes]", "[⅓ of majority]", "[⅔ members]"]) {
    assert.deepEqual(checkWitnessCite(input, null, ON).guards, ["G-NO-QTY"], input);
  }
  for (const input of ["[SO 104 f.]", "[SO 104 f.f.]", "[SO 104 et seq]", "[SO 104et seq.]"]) {
    assert.deepEqual(checkWitnessCite(input, null, ON).guards, ["G-NO-OPEN"], input);
  }
});

function mentionRows(input: string, authorities: Array<{ citationLabel: string; sectionContent?: string }>) {
  return assessCitations(input, authorities).mentions.map((mention) => [mention.where, mention.kind, mention.ref, mention.status]);
}

test("killing rows pin the current reader", () => {
  const both = [SO("SO 1"), SO("SO 2")];
  assert.deepEqual(mentionRows("[SO 1 with 2]", both), [
    ["bracket", "standing_order", "SO 1", "grounded"],
    ["bracket", "residue", "with 2", "ungrounded"],
  ]);
  assert.deepEqual(mentionRows("[SO 1, leave with SO 2]", both), [
    ["bracket", "standing_order", "SO 1", "grounded"],
    ["bracket", "residue", ", leave with SO 2", "ungrounded"],
  ]);
  assert.equal(assessCitations("[SO 1, first_ members]", [SO("SO 1")]).verdict, "yes");
  assert.deepEqual(mentionRows("[SO 1, first_ members]", [SO("SO 1")]), [
    ["bracket", "standing_order", "SO 1", "grounded"],
  ]);
  assert.deepEqual(mentionRows("[Appendix B cl 7, and (note (x))]", [SO("Appendix B cl 7")]), [
    ["bracket", "appendix", "APP B cl 7", "grounded"],
    ["bracket", "residue", "(note (x))", "ungrounded"],
  ]);
  assert.deepEqual(mentionRows("[SR 75/2 and (note (x))]", [SO("SR 75/2")]), [
    ["bracket", "speakers_ruling", "SR 75/2", "grounded"],
    ["bracket", "residue", "(note (x))", "ungrounded"],
  ]);
  assert.equal(countClaimFailure("Quorum is 20 members, or more [SO 1].", [SO("SO 1", "A quorum is 20 members, or more.")]), null);
  assert.equal(countClaimFailure("Held for 5 days [SO 1].", [SO("SO 1", "Held for 5 days, since the last sitting.")]), "qualification");
  const sits = [SO("SO 1", "The House sits for 20 members.")];
  assert.equal(assessCitations("[SO 1 or-20 members]", sits).verdict, "partial");
  assert.deepEqual(mentionRows("[SO 1 or-20 members]", sits), [
    ["bracket", "standing_order", "SO 1", "grounded"],
    ["bracket", "quantity", "QTY", "ungrounded"],
  ]);
  assert.equal(stripCountPhraseEdges("or-20 members"), "-20 members");
  assert.equal(assessCitations("[SO 1 or 20 members]", sits).verdict, "yes");
  assert.deepEqual(mentionRows("[SO 1 or 20 members]", sits), [
    ["bracket", "standing_order", "SO 1", "grounded"],
    ["bracket", "quantity", "QTY", "not_citation"],
  ]);
  assert.equal(stripCountPhraseEdges("or 20 members"), "20 members");
  assert.deepEqual(splitSentences("Member's one two\nthree four. Five six' end. Next."), [
    "Member's one two\nthree four.",
    "Five six' end.",
    "Next.",
  ]);
  // Three words after an apostrophe open a quote, so the period inside it does not split.
  // One word does not, so the period does split. The threshold stays at three.
  assert.deepEqual(splitSentences("Members' one two. three' end. Next."), [
    "Members' one two. three' end.",
    "Next.",
  ]);
  assert.deepEqual(splitSentences("Members' one. two' end. Next."), [
    "Members' one.",
    "two' end.",
    "Next.",
  ]);
  assert.deepEqual(outageInlineHeadingParts("Note  **: kept"), { words: "Note", rest: "kept" });
  assert.equal(outageInlineHeadingParts("1Note: kept"), null);
});
