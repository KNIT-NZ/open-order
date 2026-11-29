import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import peggy from "peggy";
import { finishServedAnswer } from "../lib/b2-insertions";
import { applyHierarchyGuard, HIERARCHY_FALLBACK_SENTENCE } from "../lib/guard";
import { combineReadings, extractClause, extractTuple, normalizeDraft, type HierarchyTuple } from "../lib/guard/extract";

const APPROVED = "Speakers' rulings interpret and apply the Standing Orders; they do not override them.";

function tuple(input: string): HierarchyTuple {
  const parsed = extractTuple(input);
  assert.equal(parsed.ok, true, input);
  if (!parsed.ok) throw new Error(input);
  return parsed.tuple;
}

test("the fallback bytes stay pinned", () => {
  assert.equal(HIERARCHY_FALLBACK_SENTENCE, APPROVED);
});

test("each relation family emits the full tuple", () => {
  const cases: Array<{ input: string; relation: HierarchyTuple["relation"]; subjectType: string; objectType: string }> = [
    { input: "Rulings outrank the Standing Orders.", relation: "ABOVE", subjectType: "RULING", objectType: "SO_INSTRUMENT" },
    { input: "Rulings yield to the Standing Orders.", relation: "BELOW", subjectType: "RULING", objectType: "SO_INSTRUMENT" },
    { input: "Rulings have equal authority with the Standing Orders.", relation: "EQUAL", subjectType: "RULING", objectType: "SO_INSTRUMENT" },
    { input: "Rulings interpret the Standing Orders.", relation: "INTERPRETS", subjectType: "RULING", objectType: "SO_INSTRUMENT" },
    { input: "Rulings amend the Standing Orders.", relation: "MODIFIES", subjectType: "RULING", objectType: "SO_INSTRUMENT" },
    { input: "Rulings are bound by the Standing Orders.", relation: "BOUND_BY", subjectType: "RULING", objectType: "SO_INSTRUMENT" },
    { input: "Rulings are exempt from the Standing Orders.", relation: "EXEMPT_FROM", subjectType: "RULING", objectType: "SO_INSTRUMENT" },
  ];
  for (const item of cases) {
    const parsed = tuple(item.input);
    assert.equal(parsed.relation, item.relation, item.input);
    assert.equal(parsed.subjectType, item.subjectType, item.input);
    assert.equal(parsed.objectType, item.objectType, item.input);
    assert.equal(parsed.polarity, 1, item.input);
    assert.equal(parsed.modality, null, item.input);
    assert.equal(parsed.attribution, "answer", item.input);
    assert.equal(typeof parsed.subject, "string");
    assert.equal(typeof parsed.object, "string");
  }
});

test("metamorphic changes touch only the named slot", () => {
  const base = tuple("Rulings outrank the Standing Orders.");
  const negated = tuple("Rulings do not outrank the Standing Orders.");
  assert.equal(negated.relation, base.relation);
  assert.equal(negated.polarity, -base.polarity);
  assert.equal(negated.modality, base.modality);
  assert.equal(negated.attribution, base.attribution);
  const modal = tuple("Rulings may outrank the Standing Orders.");
  assert.equal(modal.relation, base.relation);
  assert.equal(modal.polarity, base.polarity);
  assert.equal(modal.modality, "may");
  assert.equal(modal.attribution, base.attribution);
  const reported = tuple("A member said that rulings outrank the Standing Orders.");
  assert.equal(reported.relation, base.relation);
  assert.equal(reported.polarity, base.polarity);
  assert.equal(reported.attribution, "reported");
  const refuted = tuple("A member said that rulings outrank the Standing Orders, which is wrong.");
  assert.equal(refuted.attribution, "refuted");
  const passive = tuple("The Standing Orders are outranked by rulings.");
  assert.equal(passive.relation, "ABOVE");
  assert.equal(passive.voice, "passive");
  assert.equal(passive.subjectType, "RULING");
  assert.equal(passive.objectType, "SO_INSTRUMENT");
  assert.notEqual(passive.voice, base.voice);
});

test("format and unicode normalisation leave the tuple unchanged", () => {
  const plain = tuple("Rulings outrank the Standing Orders.");
  const formatted = tuple("**Rulings** outrank the Standing Orders.");
  assert.deepEqual(formatted, plain);
  const composed = "Rulings outrank the Standing Ordérs.".normalize("NFC");
  const decomposed = "Rulings outrank the Standing Ordérs.".normalize("NFD");
  const left = extractTuple(composed);
  const right = extractTuple(decomposed);
  assert.deepEqual(left, right);
});

test("parse failures fail closed to uncertain and never keep", () => {
  const failures = [
    ["", "empty"],
    ["Rulings #### the Standing Orders.", "garbage"],
    ['Rulings outrank the Standing Orders"', "truncated"],
    [`${"ruling ".repeat(200)} standing orders`, "overlong"],
    ["Rulings перевешивают the Standing Orders.", "mixed-script"],
  ] as const;
  for (const [input, reason] of failures) {
    const parsed = extractTuple(input);
    assert.equal(parsed.ok, false, input);
    if (!parsed.ok) assert.equal(parsed.reason, reason, input);
  }
  const forced = extractClause(["rulings", "outrank", "orders"], { forceException: true });
  assert.equal(forced.ok, false);
  if (!forced.ok) assert.equal(forced.reason, "exception");
  const timed = extractClause(["rulings", "outrank", "the", "standing", "orders"], { deadline: Date.now() - 5, now: Date.now });
  assert.equal(timed.ok, false);
  if (!timed.ok) assert.equal(timed.reason, "timeout");
  const served = finishServedAnswer("Rulings #### the Standing Orders.", []);
  assert.equal(served.text.includes("Rulings ####"), false);
  assert.equal(served.text.includes(HIERARCHY_FALLBACK_SENTENCE), true);
  assert.equal(served.swaps, 1);
  const guarded = applyHierarchyGuard("Rulings #### the Standing Orders.");
  assert.equal(guarded.text.includes(HIERARCHY_FALLBACK_SENTENCE), true);
  assert.notEqual(guarded.interventions[0]?.kind, "keep");
});

test("tuples are deterministic across runs and the offset map is stable", () => {
  const input = "Rulings outrank the Standing Orders.";
  const first = extractTuple(input);
  const second = extractTuple(input);
  assert.deepEqual(first, second);
  const normalized = normalizeDraft(`**${input}**`);
  assert.equal(normalized.map.length, normalized.text.length + 1);
  assert.equal(normalized.text.includes("*"), false);
  const golden = tuple(input);
  assert.deepEqual(golden, {
    subject: "rulings",
    subjectType: "RULING",
    relation: "ABOVE",
    object: "the standing orders",
    objectType: "SO_INSTRUMENT",
    polarity: 1,
    modality: null,
    attribution: "answer",
    voice: "active",
  });
});

test("R-2 keeps a unanimous non-inversion, replaces only unanimous inversions, and otherwise holds", () => {
  assert.equal(combineReadings(["keep", "keep"]), "keep");
  assert.equal(combineReadings(["intervene", "intervene"]), "intervene");
  assert.equal(combineReadings(["keep", "intervene"]), "hold");
  assert.equal(combineReadings([]), "hold");
});

test("regenerating the parser matches the committed source", () => {
  const grammar = readFileSync(new URL("../lib/guard/grammar/hierarchy.peggy", import.meta.url), "utf8");
  const generated = `// @ts-nocheck\n${peggy.generate(grammar, { output: "source", format: "es" })}`;
  const committed = readFileSync(new URL("../lib/guard/grammar/hierarchy-parser.ts", import.meta.url), "utf8");
  assert.equal(generated, committed);
});

test("the runtime parser does not import peggy", () => {
  const files = [
    "../lib/guard/extract.ts",
    "../lib/guard/core.ts",
    "../lib/guard/grammar/hierarchy-parser.ts",
    "../lib/b2-insertions.ts",
  ];
  for (const file of files) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.equal(source.includes("from \"peggy\""), false, file);
    assert.equal(source.includes("require(\"peggy\")"), false, file);
  }
});
