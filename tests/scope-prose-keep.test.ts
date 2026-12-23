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
const CHAMBER = "Scope of the sitting is the Chamber.";

const PROSE = [
  CHAMBER,
  `   ${CHAMBER}`,
  ` ${CHAMBER}`,
  `${CHAMBER} `,
  "Scope note for the draft.",
  "Scope series remains open.",
  "Scope of the House's sitting is the Chamber.",
];

const LABEL_LINES = [
  DIFFERENT_ACT,
  UNKNOWN_ACT,
  SPEAKER_RULING,
  "SCOPE [Speaker ruling 20/1]: source ACTOR the member | ACTION move | OBJECT the motion | PROCEEDING question time || ACTOR match yes | ACTION match no || different act | condition the ruling attaches: leave",
  "SCOPE Speaker ruling 20/1: source ACTOR the House | ACTION suspend | OBJECT the sitting | PROCEEDING debate || same act | condition the ruling attaches: leave of the House",
  "SCOPE [Speaker ruling 20/1]: same act",
  `   ${SPEAKER_RULING}`,
  SPEAKER_RULING.toLowerCase(),
  "SCOPE placemat: none",
  "SCOPE other: the sitting may be suspended",
  "SCOPE custom: source ACTOR the House | ACTION suspend",
  "SCOPE custom: PROCEEDING debate | OBJECT the sitting | ACTION suspend | source ACTOR the House",
  "SCOPE (Speaker ruling 20/1): different act",
  "SCOPE {Speaker ruling 20/1}: different act",
  "SCOPE **Speaker ruling 20/1**: same act",
  "SCOPE [Speaker ruling 20/1: different act",
  "SCOPE Speaker-ruling 20/1: different act",
  "SCOPE S.R. 20/1: different act",
  "SCOPE Sp. ruling 4/8: different act",
  "SCOPE SO 85: applies",
  "SCOPE Standing Order 85: applies",
  "SCOPE [SO 1]: whole",
  "SCOPE 20/1",
  "SCOPE 4/8: different act",
  "Scope 20/1 is cited.",
  "SCOPE \uFF3BSpeaker ruling 20/1\uFF3D\uFF1A different act",
  "SCOPE Speaker ruling 20/1\uFF1A source ACTOR the Speaker | ACTION order | OBJECT a seat | PROCEEDING debate",
  "SCOPE",
  "SCOPE ",
  "   SCOPE",
  "Scope",
  "Scope of ruling 20/1 is the Chamber.",
  "Scope test: your act-identity verdict for that source is same act.",
  "Scope of the rule: the sitting may be suspended.",
  "Scope 2/3 of the House agrees.",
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

function decisionSource(): string {
  const source = readFileSync(new URL("../lib/p807cq/q04-prompt.ts", import.meta.url), "utf8");
  const start = source.indexOf("function scopeScratchpadLabel");
  const end = source.indexOf("function scratchpadLine");
  assert.equal(start > 0 && end > start, true);
  return source.slice(start, end);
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

  test("the ruling-id prefix and the slot body are both applied", () => {
    const source = readFileSync(new URL("../lib/p807cq/q04-prompt.ts", import.meta.url), "utf8");
    const decision = decisionSource();
    assert.equal(decision.includes("RULING_ID_PREFIX.test(line)"), true);
    assert.equal(decision.includes("SCOPE_SLOT_BODY.test(line)"), true);
    assert.equal(
      source.includes("const RULING_ID_PREFIX = /^\\s*scope\\s+\\S.*\\b\\d+\\/\\d+\\b/i;"),
      true,
    );
    assert.equal(
      source.includes("const SCOPE_SLOT_BODY = /\\|[\\s\\S]*\\b(?:source\\s+actor|action|object|proceeding)\\b|\\b(?:source\\s+actor|action|object|proceeding)\\b[\\s\\S]*\\|/i;"),
      true,
    );
    assert.equal(
      source.includes("const ORDINARY_SCOPE_PROSE = /^\\s*Scope\\s+[a-z][A-Za-z0-9'\\u2019/]*(?:\\s+[A-Za-z0-9][A-Za-z0-9'\\u2019/]*)*[.?!]?\\s*$/;"),
      true,
    );
    const sentence = "Scope of ruling 20/1 is the Chamber.";
    const prose = /^\s*Scope\s+[a-z][A-Za-z0-9'\u2019/]*(?:\s+[A-Za-z0-9][A-Za-z0-9'\u2019/]*)*[.?!]?\s*$/;
    const slots = /\|[\s\S]*\b(?:source\s+actor|action|object|proceeding)\b|\b(?:source\s+actor|action|object|proceeding)\b[\s\S]*\|/i;
    assert.equal(prose.test(sentence), true);
    assert.equal(slots.test(sentence), false);
    const broken = "SCOPE custom: source ACTOR the House | ACTION suspend";
    assert.equal(prose.test(broken), false);
    assert.equal(slots.test(broken), true);
    const reordered = "Scope of the PROCEEDING is debate | OBJECT the sitting | ACTION suspend | source ACTOR the House.";
    assert.equal(/^\s*scope\s+\S.*\b\d+\/\d+\b/i.test(reordered), false);
    assert.equal(slots.test(reordered), true);
  });

  test("off stripping matches 4b55d176", () => {
    const samples = [
      ...PROSE,
      ...LABEL_LINES,
      ...UNCHANGED_LINES,
      [CHAMBER, SPEAKER_RULING, "This falls within the SCOPE of the rule.", "", "", "", "Kept sentence."].join("\n"),
      ["Part 3, ANSWER.", CHAMBER, SPEAKER_RULING, "The House may suspend the sitting. [SO 1]"].join("\r\n"),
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
          assert.equal(actual, expected, sample);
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
    assert.equal(identity, "0a9634bb385ba5a7ab7dd59c9b9b2f6fde9cf69ea1a909f7edb2f07447a14325");
  });

  test("on keeps ordinary Scope prose and strips labels and ambiguous lines", () => {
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
        `   ${CHAMBER}`,
        "SCOPE placemat: none",
        "SCOPE (Speaker ruling 20/1): different act",
        "SCOPE custom: PROCEEDING debate | ACTION suspend | source ACTOR the House | OBJECT the sitting",
        "SCOPE",
        "This falls within the SCOPE of the rule.",
        "SWEEP SO 1: LIMBS \"none\"",
      ].join("\n");
      assert.equal(stripPartScratchpad(mixed), [
        "Kept sentence.",
        `   ${CHAMBER}`,
        "This falls within the SCOPE of the rule.",
      ].join("\n"));

      const draft = [
        "Part 1, CONDITIONS.",
        "CONDITION 1: a violet lantern vote | matching sources: [SO 1]",
        "Part 3, ANSWER.",
        CHAMBER,
        "SCOPE placemat: none",
        "SCOPE {Speaker ruling 20/1}: different act",
        "SCOPE Speaker-ruling 4/8: different act",
        "SCOPE 20/1",
        "SCOPE SO 85: applies",
        "SCOPE \uFF3BSpeaker ruling 20/1\uFF3D\uFF1A different act",
        SPEAKER_RULING,
        "The House may suspend the sitting. [SO 1]",
      ].join("\n");
      const body = stripPartScratchpad(extractPart3Answer(draft) ?? "");
      assert.equal(body, [
        CHAMBER,
        "The House may suspend the sitting. [SO 1]",
      ].join("\n"));
      assert.equal(body.includes("placemat"), false);
      assert.equal(body.includes("Speaker"), false);
      assert.equal(body.includes("20/1"), false);
      assert.equal(body.includes("SO 85"), false);
    });
  });
});
