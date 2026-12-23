// Synthetic scratchpad lines only. No provider, database, or network call is made.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { Q04_INSTRUCTION_LINES } from "../lib/p807cq/q04-instructions";
import {
  SCOPE_PROSE_KEEP_ENV,
  extractPart3Answer,
  scopeProseKeepFromEnv,
  stripPartScratchpad,
} from "../lib/p807cq/q04-prompt";

/** Line test and joiner from 4b55d1763ebbefaeea5f939b8b6c0ceab7b26134. */
function stripPartScratchpadAtBase(text: string): string {
  const scratchpadLine = /^\s*(?:part\s+[12]\s*,|part\s+3\s*,\s*answer\b|condition\s+\d+\s*:|placement\s+question_conditions\b|question-act\s+|scope\s+|sweep\s+)/i;
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !scratchpadLine.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const DIFFERENT_ACT = "SCOPE <Speaker ruling label>: source ACTOR <...> | ACTION <...> | OBJECT <...> | PROCEEDING <...> || different act | condition the ruling attaches: none";
const UNKNOWN_ACT = "SCOPE <Speaker ruling label>: source ACTOR <...> | ACTION <...> | OBJECT <...> | PROCEEDING <...> || ACTOR match <yes or no> | ACTION match <yes or no> || <same act or different act; if the words differ and you write same act, add one clause why they are the same act in substance> | condition the ruling attaches: <the condition, or none>";
const SPEAKER_RULING = "SCOPE Speaker ruling 4/8: source ACTOR the Speaker | ACTION order | OBJECT a seat | PROCEEDING debate || different act | condition the ruling attaches: none";
const BRACKET_LABEL = "SCOPE [Speaker ruling 20/1]: source ACTOR the member | ACTION move | OBJECT the motion | PROCEEDING question time || ACTOR match yes | ACTION match no || different act | condition the ruling attaches: leave";
const SAME_ACT = "SCOPE Speaker ruling 20/1: source ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING debate || same act | condition the ruling attaches: leave of the House";
const COPIED_VERDICT = "SCOPE [Speaker ruling 20/1]: same act";

const PROSE = [
  "Scope note for the draft.",
  "   Scope note for the draft.",
  " Scope note for the draft.",
  "Scope of the sitting is the Chamber.",
  "Scope test: your act-identity verdict for that source is same act.",
  "Scope of the rule: the sitting may be suspended.",
  "Scope 2/3 of the House agrees.",
  "Scope series remains open.",
];

const LABEL_LINES = [
  DIFFERENT_ACT,
  UNKNOWN_ACT,
  SPEAKER_RULING,
  BRACKET_LABEL,
  SAME_ACT,
  COPIED_VERDICT,
  `   ${SPEAKER_RULING}`,
  SPEAKER_RULING.toLowerCase(),
  "SCOPE Speaker's ruling 4/8: source ACTOR the Speaker | ACTION order | OBJECT a seat | PROCEEDING debate || different act | condition the ruling attaches: none",
  "SCOPE Speakers\u2019 ruling 4/8:",
  "SCOPE <Speaker ruling 20/1>:",
  "SCOPE SR 20/1: source ACTOR the Speaker | ACTION order | OBJECT a seat | PROCEEDING debate",
  "SCOPE 20/1: source ACTOR the Speaker | ACTION order | OBJECT a seat | PROCEEDING debate",
  "SCOPE 20/1",
  "SCOPE Speaker ruling",
  "SCOPE custom: source ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING debate || different act | condition the ruling attaches: none",
  "SCOPE note: condition the ruling attaches: none",
];

const UNCHANGED_LINES = [
  "This falls within the SCOPE of the rule.",
  "SCOPE-VERDICT [Speaker ruling 20/1]: same act",
  "Scope: the sitting may be suspended.",
  "Scoped to the Chamber.",
  "The sentence stays. [SO 1]",
  "Part 1, CONDITIONS.",
  "Part 2, PLACEMENT.",
  "Part 3, ANSWER.",
  "Part 3, ANSWER. The inline sentence stays. [SO 1]",
  "CONDITION 1: a violet lantern vote | matching sources: [SO 1]",
  "PLACEMENT question_conditions: a violet lantern | source_conditions: the Speaker decides [SO 1]",
  "QUESTION-ACT ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING debate",
  "SWEEP SO 1: LIMBS \"none\" | BEARING 1=whole applies | ACTS 1 same act",
  "  sweep so 2: limbs none",
  "",
  "   ",
];

const OFF_VALUES: (string | undefined)[] = [
  undefined,
  "",
  "0",
  "false",
  "true",
  "TRUE",
  "yes",
  "on",
  "1 ",
  " 1",
  "01",
  "11",
  "2",
];

function selectorEnv(value: string | undefined): NodeJS.ProcessEnv {
  const env = { ...process.env };
  if (value === undefined) delete env[SCOPE_PROSE_KEEP_ENV];
  else env[SCOPE_PROSE_KEEP_ENV] = value;
  return env;
}

function withSelector(value: string | undefined, run: () => void): void {
  const saved = process.env[SCOPE_PROSE_KEEP_ENV];
  if (value === undefined) delete process.env[SCOPE_PROSE_KEEP_ENV];
  else process.env[SCOPE_PROSE_KEEP_ENV] = value;
  try {
    run();
  } finally {
    if (saved === undefined) delete process.env[SCOPE_PROSE_KEEP_ENV];
    else process.env[SCOPE_PROSE_KEEP_ENV] = saved;
  }
}

function promptScopeLines(): string[] {
  return Q04_INSTRUCTION_LINES.flatMap((line) => {
    const at = line.indexOf("SCOPE <Speaker ruling label>:");
    return at < 0 ? [] : [line.slice(at)];
  });
}

describe("scope prose keep", { concurrency: 1 }, () => {
  test("the selector is active only for the exact value 1", () => {
    assert.equal(SCOPE_PROSE_KEEP_ENV, "OPEN_ORDER_SCOPE_PROSE_KEEP");
    assert.equal(scopeProseKeepFromEnv(selectorEnv(undefined)), false);
    assert.equal(scopeProseKeepFromEnv(selectorEnv("1")), true);
    for (const value of OFF_VALUES) {
      assert.equal(scopeProseKeepFromEnv(selectorEnv(value)), false, String(value));
    }
  });

  test("the off line test is the scratchpad pattern from 4b55d176", () => {
    const source = readFileSync(new URL("../lib/p807cq/q04-prompt.ts", import.meta.url), "utf8");
    const pattern = "const SCRATCHPAD_LINE = /^\\s*(?:part\\s+[12]\\s*,|part\\s+3\\s*,\\s*answer\\b|condition\\s+\\d+\\s*:|placement\\s+question_conditions\\b|question-act\\s+|scope\\s+|sweep\\s+)/i;";
    assert.equal(source.includes(pattern), true);
  });

  test("off stripping matches 4b55d176", () => {
    const samples = [
      ...PROSE,
      ...LABEL_LINES,
      ...UNCHANGED_LINES,
      [PROSE[0], SPEAKER_RULING, UNCHANGED_LINES[0], "", "", "", "Kept sentence."].join("\n"),
      ["Part 3, ANSWER.", PROSE[3], SPEAKER_RULING, "The House may suspend the sitting. [SO 1]"].join("\r\n"),
      "Kept.\n\n\n\nAlso kept.",
    ];
    let compared = 0;
    let identity = "";
    for (const value of OFF_VALUES) {
      withSelector(value, () => {
        const digest = createHash("sha256");
        for (const sample of samples) {
          const actual = stripPartScratchpad(sample);
          const expected = stripPartScratchpadAtBase(sample);
          assert.equal(actual, expected);
          digest.update(expected);
          digest.update("\0");
          compared += 1;
        }
        const hex = digest.digest("hex");
        if (identity === "") identity = hex;
        assert.equal(hex, identity);
      });
    }
    assert.equal(compared, samples.length * OFF_VALUES.length);
    assert.equal(identity, "6a8942eadc21cda5edc954132816a4a7acbc39adb0ac8f36d85187e46e133e77");
  });

  test("on keeps ordinary Scope prose and still strips scratchpad scope labels", () => {
    const written = promptScopeLines();
    assert.deepEqual(written, [DIFFERENT_ACT, UNKNOWN_ACT]);

    withSelector("1", () => {
      for (const line of PROSE) {
        assert.equal(stripPartScratchpad(line), line.trim(), line);
      }
      for (const line of LABEL_LINES) {
        assert.equal(stripPartScratchpad(line), "", line);
      }
      for (const line of UNCHANGED_LINES) {
        assert.equal(stripPartScratchpad(line), stripPartScratchpadAtBase(line), line);
      }

      const mixed = [
        "Kept sentence.",
        "   Scope note for the draft.",
        SPEAKER_RULING,
        "This falls within the SCOPE of the rule.",
        "SWEEP SO 1: LIMBS \"none\"",
      ].join("\n");
      assert.equal(stripPartScratchpad(mixed), [
        "Kept sentence.",
        "   Scope note for the draft.",
        "This falls within the SCOPE of the rule.",
      ].join("\n"));

      const draft = [
        "Part 1, CONDITIONS.",
        "CONDITION 1: a violet lantern vote | matching sources: [SO 1]",
        "Part 3, ANSWER.",
        "Scope of the sitting is the Chamber.",
        SPEAKER_RULING,
        "The House may suspend the sitting. [SO 1]",
      ].join("\n");
      const body = stripPartScratchpad(extractPart3Answer(draft) ?? "");
      assert.equal(body, [
        "Scope of the sitting is the Chamber.",
        "The House may suspend the sitting. [SO 1]",
      ].join("\n"));
      assert.equal(body.includes("SCOPE Speaker ruling"), false);
      assert.equal(body.includes("violet lantern"), false);
    });
  });
});
